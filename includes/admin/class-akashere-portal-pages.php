<?php

defined('ABSPATH') || exit;

class AKASHERE_Portal_Pages {
    public function __construct() {
        add_action('wp_ajax_akashere_get_portal_pages', array($this, 'get_portal_pages'));
        add_action('wp_ajax_akashere_save_portal_page', array($this, 'save_portal_page'));
        add_action('wp_ajax_nopriv_akashere_get_portal_pages', array($this, 'get_portal_pages'));
        add_action('wp_ajax_nopriv_akashere_save_portal_page', array($this, 'save_portal_page'));
    }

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

    private static function page_state($post_id) {
        return array(
            'status' => 'owned',
            'id' => (int) $post_id,
            'title' => get_the_title($post_id),
            'slug' => get_post_field('post_name', $post_id),
            'url' => get_permalink($post_id),
        );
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

        $stored_id = (int) get_option($config['option']);

        if ($stored_id > 0) {
            $post = get_post($stored_id);
            if ($post instanceof WP_Post && 'page' === $post->post_type && 'trash' !== $post->post_status) {
                return self::page_state($stored_id);
            }
        }

        $pages = get_pages(array('post_status' => 'publish'));
        foreach ($pages as $page) {
            if (has_shortcode($page->post_content, $config['shortcode'])) {
                update_option($config['option'], $page->ID);
                return self::page_state($page->ID);
            }
        }

        return array('status' => 'none');
    }

    public function get_portal_pages() {
        self::authorize('portal-pages.read', '', 'edit_pages');

        wp_send_json_success(
            array(
                'patient' => self::resolve_type('patient'),
                'staff' => self::resolve_type('staff'),
            )
        );
    }

    public function save_portal_page() {
        $type = isset($_POST['type']) ? sanitize_key(wp_unslash($_POST['type'])) : '';
        $mode = isset($_POST['mode']) ? sanitize_key(wp_unslash($_POST['mode'])) : '';
        $title = isset($_POST['title']) ? sanitize_text_field(wp_unslash($_POST['title'])) : '';
        $slug = isset($_POST['slug']) ? sanitize_title(wp_unslash($_POST['slug'])) : '';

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

        if ('create' === $mode) {
            if (self::slug_taken_by_other($slug, 0)) {
                wp_send_json_error('slug_conflict', 409);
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
                wp_send_json_error($new_id->get_error_message(), 500);
            }

            update_option($config['option'], $new_id);
            wp_send_json_success(self::page_state($new_id));
        }

        // mode === 'edit'
        $existing_id = (int) get_option($config['option']);
        $existing_post = $existing_id > 0 ? get_post($existing_id) : null;

        if (!($existing_post instanceof WP_Post) || 'page' !== $existing_post->post_type || 'trash' === $existing_post->post_status) {
            wp_send_json_error('page_not_found', 404);
        }

        // Only the page that still holds this portal is edited here; any other page needs its own access.
        if (!has_shortcode($existing_post->post_content, $config['shortcode'])) {
            wp_send_json_error('page_not_portal', 409);
        }

        if (self::slug_taken_by_other($slug, $existing_id)) {
            wp_send_json_error('slug_conflict', 409);
        }

        $updated = wp_update_post(
            array(
                'ID' => $existing_id,
                'post_title' => $title,
                'post_name' => $slug,
            ),
            true
        );

        if (is_wp_error($updated)) {
            wp_send_json_error($updated->get_error_message(), 500);
        }

        wp_send_json_success(self::page_state($existing_id));
    }
}
