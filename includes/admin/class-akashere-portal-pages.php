<?php

defined('ABSPATH') || exit;

class AKASHERE_Portal_Pages {
    public function __construct() {
        add_action('wp_ajax_akashere_get_portal_pages', array($this, 'get_portal_pages'));
        add_action('wp_ajax_akashere_save_portal_page', array($this, 'save_portal_page'));
        add_action('wp_ajax_nopriv_akashere_get_portal_pages', array($this, 'get_portal_pages'));
        add_action('wp_ajax_nopriv_akashere_save_portal_page', array($this, 'save_portal_page'));
        // Every update of a portal page claims the next revision before it is written, whichever way it is made:
        // the editor, the REST API, quick edit or this handler.
        add_action('pre_post_update', array($this, 'before_page_update'), 10, 1);
        add_action('post_updated', array($this, 'after_page_update'), 10, 1);
        add_action('shutdown', array(__CLASS__, 'release_fences'));
    }

    // The portal type whose save holds its lock in this request, if any, the page it is writing, and the revision that
    // save was admitted at (until its write claims it).
    private static $saving = null;
    private static $writing = null;
    private static $admitted = null;
    // Pages whose updates in this request have claimed revisions, by page id: the revisions claimed, innermost last.
    private static $claims = array();
    // Page fences this request holds, by page id: how many updates in this request hold it.
    private static $fences = array();

    // An Akashic session is authorized by the Akashic API alone; otherwise this is a WordPress user
    // acting with their own WordPress capability.
    private static function authorize($action, $target, $wp_capability) {
        if (AKASHERE_Publishing_Authority::presents_akashic_session()) {
            AKASHERE_Publishing_Authority::require_for($action, $target);
            return;
        }

        check_ajax_referer('akashere_portal_pages');

        if (!current_user_can($wp_capability)) {
            wp_send_json_error('insufficient_permissions', 403);
        }
    }

    // Config for the portal types this plugin owns pages for. Any other $type is rejected.
    private static function portal_config($type) {
        if ('patient' === $type) {
            return array(
                'option' => 'akashere_patient_portal_page_id',
                'shortcode' => AKASHERE_PATIENT_PORTAL_SHORTCODE,
            );
        }

        if ('staff' === $type) {
            return array(
                'option' => 'akashere_staff_portal_page_id',
                'shortcode' => AKASHERE_STAFF_PORTAL_SHORTCODE,
            );
        }

        return null;
    }

    // A portal page as one completed write left it: read under the page's fence, so no write is between its claim and
    // its publication. The page itself is read with a locking read, the same current view as its revision, even inside
    // a caller's transaction whose ordinary reads still see an older snapshot; its title, address and URL are made from
    // that one row, never fetched again by id. It counts only while it is still this portal's (current_holder) and
    // still a page that is not in the trash. Under the fence no write is in progress, so an ordinary read that differs
    // from the locking one means this request reads inside a transaction that still sees an older page; nothing is
    // said about the page then. Null when no such snapshot can be had now (a read failed, the page or holder is seen
    // older, the portal names another page); false only when the page is proved gone, retyped or in the trash.
    private static function page_state($post_id, $type) {
        if (!self::hold_fence($post_id)) {
            return null;
        }
        $state = null;
        $page = self::current_post($post_id);
        if (self::current_holder($type) !== (int) $post_id || null === $page || self::view_is_older($post_id, $page)) {
            $state = null;
        } elseif (!self::usable_page($page)) {
            $state = false;
        } else {
            $record = self::settle_record($post_id);
            if (null !== $record) {
                $state = self::owned_state($page, $record);
            }
        }
        self::free_fence($post_id);
        return $state;
    }

    private static function owned_state($page, $record) {
        return array(
            'status' => 'owned',
            'id' => (int) $page->ID,
            'title' => get_the_title($page),
            'slug' => get_post_field('post_name', $page),
            'url' => get_permalink($page),
            'revision' => $record['revision'],
        );
    }

    // Detection's adoption of a page as a portal's: under the portal's own lock (one holder decision at a time) and the
    // page's fence, the page as stored now must still be a published-or-usable page carrying the portal's shortcode,
    // with its revision record started from that current row, and the portal must still be held by the page this
    // decision started from; only then is the holder moved. Null when that cannot be proved now; false when the page
    // does not qualify.
    private static function adopt($post_id, $type, $from) {
        $locked = $type !== self::$saving;
        if ($locked && !self::lock_type($type)) {
            return null;
        }
        $state = null;
        if (self::hold_fence($post_id)) {
            $page = self::current_post($post_id);
            if (null === $page || ($page instanceof WP_Post && self::view_is_older($post_id, $page))) {
                $state = null;
            } elseif (!self::usable_page($page) || !has_shortcode($page->post_content, self::portal_config($type)['shortcode'])) {
                $state = false;
            } else {
                $record = self::settle_record($post_id);
                if (null !== $record && self::move_holder($type, $from, $post_id)) {
                    $state = self::owned_state($page, $record);
                }
            }
            self::free_fence($post_id);
        }
        if ($locked) {
            self::unlock_type($type);
        }
        return $state;
    }

    // Moves a portal's holder from the page this decision started from to another, only if it is still that page: one
    // conditional statement, read back. False when the holder moved meanwhile or the write cannot be proved.
    private static function move_holder($type, $from, $to) {
        global $wpdb;
        $option = self::portal_config($type)['option'];
        $raw = $wpdb->get_var($wpdb->prepare("SELECT option_value FROM {$wpdb->options} WHERE option_name = %s FOR UPDATE", $option));
        if (self::failed()) {
            return false;
        }
        if (null === $raw) {
            $moved = 0 === (int) $from ? $wpdb->query($wpdb->prepare(
                "INSERT IGNORE INTO {$wpdb->options} (option_name, option_value, autoload) VALUES (%s, %s, 'yes')",
                $option,
                (string) (int) $to
            )) : 0;
        } else {
            $moved = (int) $raw === (int) $from ? $wpdb->query($wpdb->prepare(
                "UPDATE {$wpdb->options} SET option_value = %s WHERE option_name = %s AND option_value = %s",
                (string) (int) $to,
                $option,
                $raw
            )) : 0;
        }
        wp_cache_delete($option, 'options');
        wp_cache_delete('alloptions', 'options');
        return 1 === $moved && self::current_holder($type) === (int) $to;
    }

    // Whether the statement just run failed. A read that failed says nothing, never that a row is absent.
    private static function failed() {
        global $wpdb;
        return !empty($wpdb->last_error);
    }

    // The page as stored now, by a locking read (current even inside a caller's transaction): the page, false when it
    // is proved absent, or null when it cannot be read.
    private static function current_post($post_id) {
        global $wpdb;
        $row = $wpdb->get_row($wpdb->prepare("SELECT * FROM {$wpdb->posts} WHERE ID = %d FOR UPDATE", (int) $post_id));
        if (self::failed()) {
            return null;
        }
        return is_object($row) ? new WP_Post($row) : false;
    }

    // The page this portal's option names now, by a locking read: 0 when it names none. Null when it cannot be read, or
    // when this request's ordinary read names another (a transaction that still sees an older holder).
    private static function current_holder($type) {
        global $wpdb;
        $sql = "SELECT option_value FROM {$wpdb->options} WHERE option_name = %s";
        $option = self::portal_config($type)['option'];
        $current = $wpdb->get_var($wpdb->prepare($sql . ' FOR UPDATE', $option));
        if (self::failed()) {
            return null;
        }
        $seen = $wpdb->get_var($wpdb->prepare($sql, $option));
        if (self::failed() || (int) $seen !== (int) $current) {
            return null;
        }
        return (int) $current;
    }

    // Whether this request's ordinary read of the page differs from the page as stored now, or cannot be made.
    private static function view_is_older($post_id, $page) {
        global $wpdb;
        $seen = $wpdb->get_row($wpdb->prepare("SELECT * FROM {$wpdb->posts} WHERE ID = %d", (int) $post_id));
        if (self::failed()) {
            return true;
        }
        if (!is_object($seen) || false === $page) {
            return is_object($seen) !== ($page instanceof WP_Post);
        }
        foreach (array('post_title', 'post_name', 'post_content', 'post_status', 'post_type') as $field) {
            if ($seen->$field !== $page->$field) {
                return true;
            }
        }
        return false;
    }

    // Whether this page, as stored now, carries a portal's shortcode (so detection could adopt it); null when it cannot be
    // read.
    private static function is_candidate($post_id) {
        $page = self::current_post($post_id);
        if (null === $page) {
            return null;
        }
        if (!($page instanceof WP_Post) || 'page' !== $page->post_type) {
            return false;
        }
        foreach (array('patient', 'staff') as $type) {
            if (has_shortcode($page->post_content, self::portal_config($type)['shortcode'])) {
                return true;
            }
        }
        return false;
    }

    private static function usable_page($page) {
        return $page instanceof WP_Post && 'page' === $page->post_type && 'trash' !== $page->post_status;
    }

    // Each portal page's revision and the title and address it had at recent revisions, in one option row. Content
    // can come back (A, then B, then A); a revision does not, so it is what orders an edit that arrives late. A page
    // from before this has revision 0, its content when first recorded. `complete` says the history still reaches back
    // to revision 0; once older entries are dropped, or one was never recorded, it cannot show that content stood only
    // at the current revision.
    //
    // Every write of a portal page holds the page's fence, a MySQL named lock, from claiming its revision until it is
    // written, and every read of a portal page's state holds it too. A claim is `pending` until the write is done; only
    // then is it published as the page's `revision`, with the content written. A read never sees a claim, so the
    // revision it hands out is always the one of the content it read. A portal save claims only at the revision it was
    // admitted at, so an update that claimed first refuses it; an update that cannot have the fence is refused before
    // it writes. No transaction is started or ended here,
    // so a caller's own transaction is left as it is; the record is read with FOR UPDATE, so a write still
    // uncommitted in such a transaction is waited for, never read past. The record is read and written with SQL, not
    // the option cache, and every statement's result is checked: a claim counts only once it is read back stored.
    private static function revision_key($post_id) {
        return 'akashere_portal_revision_' . (int) $post_id;
    }

    // A page's first record, from the page as stored now; null when that row cannot be read (no history is invented).
    private static function fresh_record($post_id) {
        $page = self::current_post($post_id);
        if (!($page instanceof WP_Post)) {
            return null;
        }
        return array('revision' => 0, 'pending' => null, 'history' => array(0 => self::content_of($page)), 'complete' => true);
    }

    // The record, or null when it is missing or cannot be read.
    private static function read_record($post_id, $for_update = false) {
        global $wpdb;
        $raw = $wpdb->get_var($wpdb->prepare(
            "SELECT option_value FROM {$wpdb->options} WHERE option_name = %s" . ($for_update ? ' FOR UPDATE' : ''),
            self::revision_key($post_id)
        ));
        $record = is_string($raw) ? @unserialize($raw, array('allowed_classes' => false)) : null;
        return is_array($record) && isset($record['revision'], $record['history']) ? $record + array('complete' => true, 'pending' => null) : null;
    }

    // Whether the record was stored: an UPDATE that changed exactly its row.
    private static function write_record($post_id, $record) {
        global $wpdb;
        $changed = $wpdb->query($wpdb->prepare(
            "UPDATE {$wpdb->options} SET option_value = %s WHERE option_name = %s",
            serialize($record),
            self::revision_key($post_id)
        ));
        wp_cache_delete(self::revision_key($post_id), 'options');
        return 1 === $changed;
    }

    // Starts a page's record at revision 0 with its content now if it has none. False only when the statement failed.
    private static function ensure_record($post_id) {
        global $wpdb;
        if (null !== self::read_record($post_id)) {
            return true;
        }
        $fresh = self::fresh_record($post_id);
        if (null === $fresh) {
            return false;
        }
        $inserted = $wpdb->query($wpdb->prepare(
            "INSERT IGNORE INTO {$wpdb->options} (option_name, option_value, autoload) VALUES (%s, %s, 'no')",
            self::revision_key($post_id),
            serialize($fresh)
        ));
        wp_cache_delete(self::revision_key($post_id), 'options');
        return false !== $inserted;
    }

    // Under the fence, the page's record with no claim left over: a claim still pending when nobody holds the fence was
    // made by a write that did not finish, which may or may not have changed the page, so it is published as a revision
    // whose content is unknown. Null when the record cannot be started, read or settled.
    private static function settle_record($post_id) {
        if (!self::ensure_record($post_id)) {
            return null;
        }
        $record = self::read_record($post_id, true);
        if (null === $record || null === $record['pending']) {
            return $record;
        }
        $settled = $record['pending'];
        $record['revision'] = $settled;
        $record['pending'] = null;
        $record['complete'] = false;
        self::write_record($post_id, $record);
        $stored = self::read_record($post_id, true);
        return null !== $stored && $stored['revision'] === $settled && null === $stored['pending'] ? $stored : null;
    }

    // The page's record, or the one it would start with; null when neither can be read.
    private static function revision_of($post_id) {
        $record = self::read_record($post_id);
        return null === $record ? self::fresh_record($post_id) : $record;
    }

    // `$post`: a page id, or the page as it was.
    private static function content_of($post) {
        return get_the_title($post) . "\n" . get_post_field('post_name', $post);
    }

    // The portal type this page is the page of now (current_holder), null when it is none, or false when that cannot
    // be told.
    private static function portal_type_of($post_id) {
        $known = true;
        foreach (array('patient', 'staff') as $type) {
            $holder = self::current_holder($type);
            if ((int) $post_id === $holder) {
                return $type;
            }
            $known = $known && null !== $holder;
        }
        return $known ? null : false;
    }

    // A page's fence, held once per request however many of its updates nest; freed when the last of them is done.
    private static function hold_fence($post_id) {
        global $wpdb;
        $id = (int) $post_id;
        if (isset(self::$fences[$id])) {
            self::$fences[$id]++;
            return true;
        }
        if (1 !== (int) $wpdb->get_var($wpdb->prepare('SELECT GET_LOCK(%s, %d)', 'akashere_portal_page_' . $id, 5))) {
            return false;
        }
        self::$fences[$id] = 1;
        return true;
    }

    private static function free_fence($post_id) {
        global $wpdb;
        $id = (int) $post_id;
        if (!isset(self::$fences[$id]) || --self::$fences[$id] > 0) {
            return;
        }
        unset(self::$fences[$id]);
        $wpdb->query($wpdb->prepare('SELECT RELEASE_LOCK(%s)', 'akashere_portal_page_' . $id));
    }

    // At the end of the request, any fence a failed write left held is freed.
    public static function release_fences() {
        foreach (array_keys(self::$fences) as $id) {
            self::$fences[$id] = 1;
            self::free_fence($id);
        }
        self::$claims = array();
    }

    // The page as this request's update read it differs from the page stored now (a locking read, current even inside
    // a caller's transaction): a write landed after that read.
    private static function read_since_written($post_id) {
        $read = get_post($post_id);
        $stored = self::current_post($post_id);
        if (!($read instanceof WP_Post) || !($stored instanceof WP_Post)) {
            return true;
        }
        return $read->post_title !== $stored->post_title || $read->post_name !== $stored->post_name || $read->post_content !== $stored->post_content
            || $read->post_status !== $stored->post_status;
    }

    // Before any portal page is written: hold its fence and claim its next revision. This handler's own save claims
    // only at the revision it was admitted at. Any update is refused before it writes when the fence cannot be had,
    // the record cannot be read or stored, or (an update from elsewhere) the page changed after that update read it;
    // a save answers with a refusal, an update from elsewhere through WordPress's own failure path. An update nested
    // inside another of the same page in this request is part of that one's write: it claims nothing of its own.
    public function before_page_update($post_id) {
        $id = (int) $post_id;
        if (!empty(self::$claims[$id])) {
            self::hold_fence($post_id);
            self::$claims[$id][] = null;
            return;
        }
        // This handler's own write is of the page it admitted; it goes on only while that page is still its portal's.
        $own = null !== self::$saving && $id === self::$writing && null !== self::$admitted;
        $type = $own ? self::$saving : self::portal_type_of($post_id);
        if (null === $type) {
            // A page no portal holds yet, but carrying a portal's shortcode, can be adopted at any moment: its writes are
            // ordered on its fence as a portal page's are, so none lands while an adoption holds that fence.
            $candidate = self::is_candidate($post_id);
            if (false === $candidate) {
                return;
            }
            $type = null === $candidate ? false : 'candidate';
        }
        $refuse = function ($code) use ($post_id, $type, $own) {
            if ($own) {
                self::finish($type, false, $code, 409);
            }
            self::free_fence($post_id);
            wp_die(esc_html__('This portal page is being changed elsewhere, so this change was not saved. Reload it and try again.', 'akashic-health-records'), '', array('response' => 409));
        };
        if (false === $type) {
            // Whether this page is a portal's cannot be read now.
            $refuse('operation_busy');
        }
        if (!self::hold_fence($post_id)) {
            $refuse('operation_busy');
        }
        if ($own) {
            $holder = self::current_holder($type);
            if (null === $holder) {
                $refuse('operation_busy');
            }
            if ($holder !== $id) {
                $refuse('page_changed');
            }
        }
        $record = self::settle_record($post_id);
        if (null === $record) {
            $refuse('revision_unavailable');
        }
        if ($own ? $record['revision'] !== self::$admitted : self::read_since_written($post_id)) {
            $refuse('page_changed');
        }
        $claimed = $record['revision'] + 1;
        $record['pending'] = $claimed;
        $stored = self::write_record($post_id, $record) ? self::read_record($post_id, true) : null;
        if (null === $stored || $stored['pending'] !== $claimed || $stored['revision'] !== $record['revision']) {
            $refuse('revision_unavailable');
        }
        if ($own) {
            // The admission is spent: an update nested inside this save is ordered as part of it.
            self::$admitted = null;
        }
        self::$claims[$id][] = $claimed;
    }

    // Once the page is written: the outermost update of it publishes its claim as the page's revision, with the content
    // now stored, then frees the fence. One that cannot be published stays pending, and the next holder of the fence
    // settles it as a revision of unknown content.
    public function after_page_update($post_id) {
        $id = (int) $post_id;
        if (empty(self::$claims[$id])) {
            return;
        }
        $claimed = array_pop(self::$claims[$id]);
        if (self::$claims[$id]) {
            self::free_fence($post_id);
            return;
        }
        unset(self::$claims[$id]);
        $record = self::read_record($post_id, true);
        $page = self::current_post($post_id);
        if (null !== $record && $page instanceof WP_Post && $record['pending'] === $claimed) {
            $record['revision'] = $claimed;
            $record['pending'] = null;
            $record['history'][$claimed] = self::content_of($page);
            if (!isset($record['history'][$claimed - 1]) || count($record['history']) > 20) {
                $record['complete'] = false;
            }
            if (count($record['history']) > 20) {
                $record['history'] = array_slice($record['history'], -20, null, true);
            }
            self::write_record($post_id, $record);
        }
        self::free_fence($post_id);
    }

    // A slug already used by another page is a conflict to resolve, never one WordPress silently renames.
    private static function slug_taken_by_other($slug, $own_id) {
        if ('' === $slug) {
            return false;
        }

        $other = get_page_by_path($slug, OBJECT, 'page');

        return $other instanceof WP_Post && (int) $other->ID !== (int) $own_id && 'trash' !== $other->post_status;
    }

    // Current state for one portal type: owned page (by stored option), else auto-detect + adopt
    // an existing page that already carries the shortcode, else none.
    private static function resolve_type($type) {
        $config = self::portal_config($type);

        if (null === $config) {
            return array('status' => 'none');
        }

        $stored_id = self::current_holder($type);
        if (null === $stored_id) {
            return null;
        }

        // The page the portal names is judged only by its checked snapshot (page_state). Only a page proved gone,
        // retyped or in the trash there is passed over for detection; anything that cannot be read is said so.
        if ($stored_id > 0) {
            $state = self::page_state($stored_id, $type);
            if (false !== $state) {
                return $state;
            }
        }

        // Detection reads the published pages itself, checked and current (a locking read, not a caller's older view): a
        // failed read is not a site without a portal page. A candidate is adopted only as adopt() proves it now.
        global $wpdb;
        $pages = $wpdb->get_results("SELECT ID, post_content FROM {$wpdb->posts} WHERE post_type = 'page' AND post_status = 'publish' ORDER BY ID FOR UPDATE");
        if (self::failed() || !is_array($pages)) {
            return null;
        }
        foreach ($pages as $page) {
            if ((int) $page->ID !== $stored_id && has_shortcode($page->post_content, $config['shortcode'])) {
                $state = self::adopt((int) $page->ID, $type, $stored_id);
                if (false !== $state) {
                    return $state;
                }
            }
        }

        // No page qualifies: the portal has none only while it is still held as this decision found it.
        return self::current_holder($type) === $stored_id ? array('status' => 'none') : null;
    }

    public function get_portal_pages() {
        self::authorize('portal-pages.read', '', 'edit_pages');

        $pages = array('patient' => self::resolve_type('patient'), 'staff' => self::resolve_type('staff'));
        if (null === $pages['patient'] || null === $pages['staff']) {
            // A page being written, or a record that cannot be read: nothing is said about it until it can be.
            wp_send_json_error('operation_busy', 409);
        }
        wp_send_json_success($pages);
    }

    // One save at a time per portal type: a MySQL named lock, held from reading the stored page to recording the
    // result. A request that cannot have it within a few seconds is told to try again, having changed nothing.
    private static function lock_type($type) {
        global $wpdb;
        return 1 === (int) $wpdb->get_var($wpdb->prepare('SELECT GET_LOCK(%s, %d)', 'akashere_portal_' . $type, 5));
    }

    private static function unlock_type($type) {
        global $wpdb;
        $wpdb->query($wpdb->prepare('SELECT RELEASE_LOCK(%s)', 'akashere_portal_' . $type));
    }

    // Each answer frees the lock first: wp_send_json_* ends the request.
    private static function finish($type, $ok, $data, $status = null) {
        // A claim whose write did not finish keeps its raised revision (the history shows the gap) and frees its fence.
        self::release_fences();
        self::$saving = null;
        self::$writing = null;
        self::$admitted = null;
        self::unlock_type($type);
        if ($ok) {
            wp_send_json_success($data);
        }
        wp_send_json_error($data, $status);
    }

    // A save that has written is answered with the page as it now stands. When that cannot be read now, the save is
    // answered as unknown (a 5xx, never a refusal): the client keeps it and asks again with the same operation.
    private static function answer_written($type, $post_id) {
        $state = self::page_state($post_id, $type);
        if (!is_array($state)) {
            self::finish($type, false, 'snapshot_unavailable', 503);
        }
        self::finish($type, true, $state);
    }

    // What one client operation did, kept so the same operation sent again (its answer lost) is answered with what
    // it did rather than done twice. Only the page id is kept.
    private static function operation_key($operation) {
        return 'akashere_portal_op_' . $operation;
    }

    public function save_portal_page() {
        $type = isset($_POST['type']) ? sanitize_key(wp_unslash($_POST['type'])) : '';
        $mode = isset($_POST['mode']) ? sanitize_key(wp_unslash($_POST['mode'])) : '';
        $title = isset($_POST['title']) ? sanitize_text_field(wp_unslash($_POST['title'])) : '';
        $slug = isset($_POST['slug']) ? sanitize_title(wp_unslash($_POST['slug'])) : '';
        // Sent by a current client: the operation this save is, and for an edit, the page it is for and the title and
        // address that client saw. An older client sends none of them and is answered as before.
        $operation = isset($_POST['operation']) ? sanitize_key(wp_unslash($_POST['operation'])) : '';
        $page_id = isset($_POST['page_id']) ? (int) $_POST['page_id'] : 0;
        $expected_title = isset($_POST['expected_title']) ? sanitize_text_field(wp_unslash($_POST['expected_title'])) : null;
        $expected_slug = isset($_POST['expected_slug']) ? sanitize_title(wp_unslash($_POST['expected_slug'])) : null;
        $expected_revision = isset($_POST['expected_revision']) && ctype_digit((string) $_POST['expected_revision'])
            ? (int) $_POST['expected_revision'] : null;

        self::authorize(
            'create' === $mode ? 'portal-page.create' : 'portal-page.edit',
            $type . ' portal page, slug ' . $slug,
            'publish_pages'
        );

        $config = self::portal_config($type);
        if (null === $config) {
            wp_send_json_error('invalid_type', 400);
        }

        if (!in_array($mode, array('create', 'edit'), true)) {
            wp_send_json_error('invalid_mode', 400);
        }

        if ('' === $title) {
            wp_send_json_error('title_required', 400);
        }

        if ('' !== $operation && (strlen($operation) < 8 || strlen($operation) > 64)) {
            wp_send_json_error('invalid_operation', 400);
        }

        if (!self::lock_type($type)) {
            wp_send_json_error('operation_busy', 409);
        }
        self::$saving = $type;

        // The same operation again: never done twice. Its page is answered only while it still holds this portal, as it
        // is now; once another page holds the portal, the operation is reported as overtaken rather than its old page as
        // the current one.
        if ('' !== $operation) {
            // Read with SQL, not the option cache: a read that failed says nothing, never "not done yet".
            global $wpdb;
            $raw = $wpdb->get_var($wpdb->prepare("SELECT option_value FROM {$wpdb->options} WHERE option_name = %s", self::operation_key($operation)));
            if (self::failed()) {
                self::finish($type, false, 'operation_busy', 409);
            }
            $done = is_string($raw) ? @unserialize($raw, array('allowed_classes' => false)) : null;
            if (is_array($done) && isset($done['page_id'])) {
                $holder = self::current_holder($type);
                if (null === $holder) {
                    // Which page holds the portal cannot be read now: the operation stays as it is.
                    self::finish($type, false, 'operation_busy', 409);
                }
                // Its page still holds the portal: answered with its checked snapshot, or as unknown when that cannot be
                // had. Only another page holding the portal is reported as overtaking it.
                if ($holder === (int) $done['page_id']) {
                    self::answer_written($type, (int) $done['page_id']);
                }
                if (0 === $holder) {
                    // No page holds the portal now: what became of this one is not known from here.
                    self::finish($type, false, 'snapshot_unavailable', 503);
                }
                self::finish($type, false, 'page_superseded', 409);
            }
        }

        if ('create' === $mode) {
            // A portal of this type already has its page: a create (one delayed past another save, say) adds no second.
            $current = self::resolve_type($type);
            if (null === $current) {
                // Its page is being written, or cannot be read: nothing has been made.
                self::finish($type, false, 'operation_busy', 409);
            }
            if ('owned' === $current['status']) {
                self::finish($type, false, 'page_exists', 409);
            }
            // The holder this create starts from, read under the portal's lock; the new page replaces only that.
            $created_from = self::current_holder($type);
            if (null === $created_from) {
                self::finish($type, false, 'operation_busy', 409);
            }

            if (self::slug_taken_by_other($slug, 0)) {
                self::finish($type, false, 'slug_conflict', 409);
            }

            $new_id = wp_insert_post(
                array(
                    'post_type' => 'page',
                    'post_status' => 'publish',
                    'post_title' => $title,
                    'post_name' => $slug,
                    'post_content' => '[' . $config['shortcode'] . ']',
                ),
                true
            );

            if (is_wp_error($new_id)) {
                self::finish($type, false, $new_id->get_error_message(), 500);
            }

            if (!self::move_holder($type, $created_from, $new_id)) {
                // The page is made but could not be made this portal's page: its outcome is not known from here.
                self::finish($type, false, 'snapshot_unavailable', 503);
            }
            self::ensure_record($new_id);
            if ('' !== $operation) {
                add_option(self::operation_key($operation), array('page_id' => (int) $new_id), '', 'no');
            }
            // The page as WordPress made it: a blank address comes back as the one it generated.
            self::answer_written($type, $new_id);
        }

        // mode === 'edit', of the page that holds the portal now, never one this request's option cache still names.
        $existing_id = self::current_holder($type);
        if (null === $existing_id) {
            self::finish($type, false, 'operation_busy', 409);
        }
        // The page itself, by the checked current read: a page that cannot be read is busy, never "not found".
        $existing_post = $existing_id > 0 ? self::current_post($existing_id) : false;
        if (null === $existing_post) {
            self::finish($type, false, 'operation_busy', 409);
        }
        if (!self::usable_page($existing_post)) {
            self::finish($type, false, 'page_not_found', 404);
        }

        // Only the page that still holds this portal is edited here; any other page needs its own access.
        if (!has_shortcode($existing_post->post_content, $config['shortcode'])) {
            self::finish($type, false, 'page_not_portal', 409);
        }

        // An edit is for the page its client saw, at the revision it saw. Another page now holding the portal, or this
        // page updated since by any path, is not overwritten. A client that sent only the title and address it saw is
        // admitted only when the page's whole history is kept and those stand at the current revision and nowhere else
        // in it: content that came back after a change cannot tell an old edit from a new one, and a history whose
        // older entries were dropped cannot show the content never stood earlier.
        if ($page_id > 0 && $page_id !== $existing_id) {
            self::finish($type, false, 'page_changed', 409);
        }
        $current_title = get_the_title($existing_post);
        $current_slug = get_post_field('post_name', $existing_post);
        $already = $current_title === $title && ('' === $slug || $current_slug === $slug);
        $revision = self::revision_of($existing_id);
        if (null === $revision) {
            // The page's revision cannot be established now: nothing about this edit is proved.
            self::finish($type, false, 'operation_busy', 409);
        }
        if (!$already && null !== $expected_revision && $expected_revision !== $revision['revision']) {
            self::finish($type, false, 'page_changed', 409);
        }
        if (!$already && null === $expected_revision && null !== $expected_title && null !== $expected_slug) {
            $seen_at = array_keys($revision['history'], $expected_title . "\n" . $expected_slug, true);
            if (!$revision['complete'] || $seen_at !== array($revision['revision'])) {
                self::finish($type, false, 'page_changed', 409);
            }
        }

        if (!$already) {
            if (self::slug_taken_by_other($slug, $existing_id)) {
                self::finish($type, false, 'slug_conflict', 409);
            }

            // The write claims its revision at the one admitted here, atomically with writing (before_page_update).
            self::$admitted = $revision['revision'];
            self::$writing = $existing_id;
            $updated = wp_update_post(
                array(
                    'ID' => $existing_id,
                    'post_title' => $title,
                    'post_name' => $slug,
                ),
                true
            );

            if (is_wp_error($updated)) {
                self::finish($type, false, $updated->get_error_message(), 500);
            }
        }

        if ('' !== $operation) {
            add_option(self::operation_key($operation), array('page_id' => $existing_id), '', 'no');
        }
        self::answer_written($type, $existing_id);
    }
}
