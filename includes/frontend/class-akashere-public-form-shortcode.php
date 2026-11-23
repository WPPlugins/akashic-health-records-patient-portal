<?php

defined('ABSPATH') || exit;

class AKASHERE_Public_Form_Shortcode {

    /**
     * ═══════════════════════════════════════════════════════════════════════════════════════════════
     * THE PUBLIC FORM IS SERVED FROM OUR ORIGIN, IN A FRAME, AND THERE IS NO OTHER WAY TO EMBED IT.
     *
     * 🔬 THE DEFECT (card 485), measured on a real practice page: the form's 6 fields rendered in the
     * PRACTICE'S OWN document, reachable by every one of the 29 external scripts sharing it, with no
     * iframe and no CSP. ⛔ Nothing the server does can mitigate that — origin binding, single-use
     * tokens, Turnstile and rate limits all defend the ENDPOINT, and this is capture BEFORE the request
     * exists. Spencer: *"there is a chance that a patient could be submitting phi which would include
     * simply filling out their name and contact info."*
     *
     * 🔒 SO THERE IS NO `mode` ATTRIBUTE AND NO IN-PAGE RENDER (card 571). Spencer: *"That is the ONLY
     * way a form can be embedded now… there is no 'legacy' form embed shortcode option here."*
     * ⭐ **An opt-in security fix is not a fix.** A reachable in-page mode leaves the hole available to
     * anyone who types it, and a boundary with a documented bypass is a suggestion — taken by whoever
     * is debugging something at the time.
     *
     * 🔻 AND THE IN-PAGE PATH WAS NOT WORKING ANYWAY, which inverted the risk of removing it. Watched
     * in a browser: the plain shortcode rendered *"This form is unavailable."* with **0 inputs** while
     * the same handle in a frame rendered **6**. The handle reached the page empty, because the enqueue
     * this class registered on `wp_enqueue_scripts` takes no arguments and localized an empty one over
     * the shortcode's. ⇒ Deleting the path removed that defect rather than repairing it.
     *
     * ⚠️ STILL TRUE AND NOT FIXED HERE: the framed form cannot SUBMIT yet — the single-use token mint
     * still runs through this site's `admin-ajax.php`, which is cross-origin from the frame. That is a
     * separate piece with its own sequence. ⇒ Today the form RENDERS, which it did not before.
     * ═══════════════════════════════════════════════════════════════════════════════════════════════
     */
    /** Handle for the tiny parent-side script that sizes the frame. Deliberately NOT the portal bundle. */
    const EMBED_SCRIPT_HANDLE = 'akashere-public-form-embed';

    /**
     * First height for the frame, in pixels, before it has told us its real one.
     *
     * A cross-origin frame cannot size itself, so it starts at the browser's default (150px in most) and
     * jumps. Starting near a typical short intake form makes the correction small rather than dramatic —
     * and the parent script delays SHRINKS so the loading state never flashes as a sliver.
     */
    const INITIAL_FRAME_HEIGHT = 480;

    public function __construct() {
        add_shortcode(AKASHERE_PUBLIC_FORM_SHORTCODE, array($this, 'render_public_form'));
        // Keep WP's wptexturize from curling the straight quotes in the shortcode's
        // handle="..." attribute into smart quotes — that breaks attribute parsing and
        // leaves the form with an empty handle ("This form is unavailable").
        add_filter('no_texturize_shortcodes', array($this, 'exclude_from_texturize'));
    }

    public function exclude_from_texturize($shortcodes) {
        $shortcodes[] = AKASHERE_PUBLIC_FORM_SHORTCODE;
        return $shortcodes;
    }

    public function render_public_form($atts) {
        $attributes = shortcode_atts(
            array(
                'handle' => '',
                'class' => '',
            ),
            $atts
        );

        // Defensive: strip any stray quote characters (straight OR smart) and whitespace a
        // mangled paste could leave in the value. Handles are lowercase letters, digits and single hyphens,
        // so this never removes a legitimate character — it only recovers a mangled handle.
        $smart_quotes = array("\u{201C}", "\u{201D}", "\u{2018}", "\u{2019}");
        $handle = trim(str_replace(array_merge(array('"', "'"), $smart_quotes), '', $attributes['handle']));

        return $this->render_root($handle, $attributes['class']);
    }

    /**
     * Shared render for a given form handle. Used by BOTH the [akashere_public_form] shortcode and the
     * akashere/public-form block's render_callback, so the block feeds a mangle-proof handle into the same
     * pipeline without duplicating the enqueue/localize logic.
     *
     * 🔒 CARD 348 — THE http GATE LIVES HERE NOW, and moving it down from the shortcode is a FIX rather
     * than a refactor: the block called this method directly, so a form embedded with the BLOCK rendered
     * over plain http with no gate at all. Both callers pass through it now, which is the only arrangement
     * where adding a third caller cannot reopen the hole.
     * ⛔ Deliberately not a client-side check: by the time JS runs the origin is already insecure and the
     * records are already on the wire.
     *
     * @param string $handle Public form handle.
     * @param string $class  Extra class names from the shortcode/block.
     * @return string
     */
    public function render_root($handle, $class = '') {
        if (!AKASHERE_Secure_Transport::is_secure_context()) {
            return AKASHERE_Secure_Transport::insecure_notice_html();
        }

        return $this->render_iframe($handle, $class);
    }

    /**
     * The cross-origin frame, plus the tiny script that sizes it.
     *
     * 🚨 IT FAILS CLOSED. If the handle is not a handle, or the API base is missing or is not a
     * trustworthy origin, this renders a notice — it NEVER falls back to the in-page mount. Falling back
     * would silently restore the exact exposure the frame exists to remove, on the day some option went
     * missing, with nothing anywhere to notice. Same posture as the server's `frame-ancestors 'none'`:
     * uncertainty closes the frame, it never opens it.
     *
     * 🔴 THE PRECONDITION THE CUTOVER DEPENDS ON: the server sends `frame-ancestors 'none'` for an
     * organization that has registered no domains — correct, and fail-closed — but the browser then
     * refuses the frame SILENTLY. Two of four staging orgs were in that state when this was written. The
     * parent script's no-contact notice is what stops that presenting as unexplained blank space.
     *
     * @param string $handle
     * @param string $class
     * @return string
     */
    private function render_iframe($handle, $class) {
        $src = $this->embed_url($handle);

        if (null === $src) {
            return $this->unavailable_html($class);
        }

        $origin = $this->origin_of($src);

        if (null === $origin) {
            return $this->unavailable_html($class);
        }

        $this->enqueue_embed_script();

        $title = (string) AKASHERE_Public_Forms::get_title_for_handle($handle);

        if ('' === $title) {
            $title = __('Form', 'akashic-health-records-patient-portal');
        }

        return sprintf(
            '<div class="akashere-public-form-embed %s">'
            . '<iframe src="%s" title="%s" data-akashere-public-form="1" data-embed-origin="%s"'
            . ' data-handle="%s" height="%d" style="display:block;width:100%%;border:0;height:%dpx"></iframe>'
            . '<div class="akashere-public-form-embed-notice" hidden style="display:none">'
            . '<p>%s</p>%s</div>'
            . '</div>',
            esc_attr($class),
            esc_url($src),
            esc_attr($title),
            esc_attr($origin),
            esc_attr($handle),
            self::INITIAL_FRAME_HEIGHT,
            self::INITIAL_FRAME_HEIGHT,
            esc_html__('This form could not be loaded.', 'akashic-health-records-patient-portal'),
            $this->misconfiguration_hint()
        );
    }

    /**
     * What the PRACTICE is told when the frame never loads, shown to them and to nobody else.
     *
     * 🔴 CARD 571 REQUIRED THIS, and it became required precisely BECAUSE the in-page fallback was
     * removed. The browser refuses a frame against `frame-ancestors 'none'` SILENTLY — no error, no
     * console message a practice would ever find — so the one legitimate misconfiguration, an empty
     * authorized-domain list, turns into an unexplained blank box and the first report is "the form is
     * broken". With nothing left to fall back to there is nothing else to notice it.
     *
     * ⭐ WHY IT IS GATED ON THE CAPABILITY RATHER THAN JUST PRINTED. The person reading a public form is a
     * PATIENT. Telling them to open Questionnaires → Public forms is both useless and a small disclosure
     * about how the practice's site is put together. ⇒ The visitor gets the plain sentence above; the
     * administrator previewing their own page gets the instruction and the exact address to paste.
     *
     * ⚠️ It is inside the same hidden container, so the parent script reveals both together — it fires on
     * "no height ever arrived", which is what a refused frame looks like from the outside.
     *
     * @return string
     */
    private function misconfiguration_hint() {
        if (!function_exists('current_user_can') || !current_user_can('manage_options')) {
            return '';
        }

        return sprintf(
            '<p class="akashere-public-form-embed-admin-hint">%s</p>',
            sprintf(
                /* translators: %s is this website's address. */
                esc_html__(
                    'Only the website addresses registered for this form may display it. Add %s under Questionnaires, Public forms.',
                    'akashic-health-records-patient-portal'
                ),
                esc_html(home_url())
            )
        );
    }

    /**
     * The URL of the framed document on our own origin.
     *
     * ⚠️ NO `referrerpolicy` ATTRIBUTE ON THE FRAME, AND THAT IS DELIBERATE — do not "harden" it to
     * `no-referrer`. The browser default (`strict-origin-when-cross-origin`) sends our server the
     * practice's ORIGIN and not the path, which is exactly what the served-form signal records.
     * `no-referrer` would look tidier and would silently stop that signal, with nothing failing.
     *
     * ⚠️ AND NO `scrolling="no"`. A frame whose height handshake never arrives — several registered
     * domains, so the server cannot name one parent — is DESIGNED to degrade to an inner scrollbar.
     * Suppressing the scrollbar converts that graceful degradation into a clipped, unusable form.
     *
     * @param string $handle
     * @return string|null
     */
    private function embed_url($handle) {
        $handle = (string) $handle;

        // The server's handle shape: a generated hex id or a readable name. Anything else never named a real
        // form, and it is about to be pasted into a URL — so it is refused here rather than escaped downstream.
        if (!preg_match('/^[a-z0-9](?:-?[a-z0-9]){0,63}$/', $handle)) {
            return null;
        }

        $api_base = AKASHERE_Public_Forms::get_embed_api_base($handle);

        // ⛔ No `empty($api_base) ||` in front of this, deliberately: `is_trustworthy_url('')` is already
        // false, so the extra clause would only add a branch nothing can observe — and an unobservable
        // branch is one a later edit can break with every test still green.
        if (!AKASHERE_Secure_Transport::is_trustworthy_url($api_base)) {
            return null;
        }

        return untrailingslashit($api_base) . '/public-form/' . $handle . '/embed';
    }

    /**
     * The exact origin the frame's height messages must come from — scheme, host and port, nothing else.
     *
     * 🔑 THIS IS THE PARENT HALF OF THE ORIGIN CHECK. The listener runs on the practice's own page, and a
     * `postMessage` handler without an exact-origin check is a cross-site scripting surface on their site.
     * It is computed here, from the configured API base, rather than guessed in the browser.
     *
     * @param string $url
     * @return string|null
     */
    private function origin_of($url) {
        $parts = wp_parse_url($url);

        if (empty($parts['scheme']) || empty($parts['host'])) {
            return null;
        }

        $origin = $parts['scheme'] . '://' . $parts['host'];

        if (!empty($parts['port'])) {
            $origin .= ':' . (int) $parts['port'];
        }

        return $origin;
    }

    /**
     * What a visitor sees when the frame cannot be addressed at all. Plain, themed by the practice's own
     * stylesheet, and it never says why — the reason is a configuration detail of ours and belongs in the
     * console line the parent script writes, not on a patient's screen.
     *
     * @param string $class
     * @return string
     */
    private function unavailable_html($class) {
        return sprintf(
            '<div class="akashere-public-form-embed %s"><p>%s</p></div>',
            esc_attr($class),
            esc_html__('This form could not be loaded.', 'akashic-health-records-patient-portal')
        );
    }

    /**
     * ⭐ THE FRAMED PATH ENQUEUES A COUPLE OF KILOBYTES OF PLAIN JS AND NOT THE PORTAL BUNDLE, which is a
     * security property rather than an optimisation: the whole point of the frame is that the practice's
     * page no longer runs the form's code. Shipping the portal alongside it would put that code straight
     * back on the page it was just removed from.
     */
    private function enqueue_embed_script() {
        wp_enqueue_script(
            self::EMBED_SCRIPT_HANDLE,
            AKASHERE_URL . 'assets/js/public-form-embed.js',
            array(),
            AKASHERE_VERSION . '-url-fields',
            true
        );
    }

}
