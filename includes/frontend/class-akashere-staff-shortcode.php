<?php

defined('ABSPATH') || exit;

class AKASHERE_Staff_Shortcode {

    public function __construct() {
        add_shortcode(AKASHERE_STAFF_PORTAL_SHORTCODE, array($this, 'render_staff_portal'));
        add_action('wp_enqueue_scripts', array($this, 'enqueue_staff_assets'));
    }

    public function render_staff_portal($atts) {
        // 🔒 CARD 348 — THE GATE, and it returns BEFORE anything is enqueued or rendered. The portal
        // serves PHI, and over http it serves all of it in clear text with the session token alongside.
        // ⛔ Deliberately not a client-side check: by the time JS runs the origin is already insecure
        // and the records are already on the wire.
        if (!AKASHERE_Secure_Transport::is_secure_context()) {
            return AKASHERE_Secure_Transport::insecure_notice_html();
        }
        $attributes = shortcode_atts(
            array(
                'class' => '',
            ),
            $atts
        );

        $this->enqueue_staff_assets(true);

        return sprintf(
            '<div class="wrap %s" id="akashic-health-records-patient-portal-root">%s</div>',
            esc_attr($attributes['class']),
            esc_html__('Loading Staff Portal...', 'akashic-health-records-patient-portal')
        );
    }

    public function enqueue_staff_assets($force_enqueue = false) {
        if (!$force_enqueue && !has_shortcode(get_the_content(), AKASHERE_STAFF_PORTAL_SHORTCODE)) {
            return;
        }

        $asset_file = AKASHERE_ABSPATH . 'build/main.tsx.asset.php';

        if (!file_exists($asset_file)) {
            return;
        }

        $asset = include $asset_file;

        wp_enqueue_script(
            'akashere-patient-portal-script',
            AKASHERE_URL . 'build/main.tsx.js',
            $asset['dependencies'],
            $asset['version'],
            true
        );

        wp_enqueue_style(
            'akashere-patient-portal-style',
            AKASHERE_URL . 'build/main.tsx.css',
            array_filter(
                $asset['dependencies'],
                function ($style) {
                    return wp_style_is($style, 'registered');
                }
            ),
            $asset['version']
        );

        wp_localize_script(
            'akashere-patient-portal-script',
            'akasherePatientPortalData',
            array(
                'context' => 'staff',
                'isLoggedIn' => is_user_logged_in(),
                'userRoles' => $this->get_user_roles(),
                'installationId' => AKASHERE_Installation::get_installation_id(),
                'pluginUrl' => AKASHERE_PLUGIN_URL,
                // No nonce here: page changes from this mount are authorized by the Akashic session.
                'wpAjaxUrl' => admin_url('admin-ajax.php'),
                // Card 348 — the onboarding step reads this. It is present on EVERY mount so that
                // "absent" means one thing only: the app is not running inside WordPress at all.
                'siteTransport' => AKASHERE_Secure_Transport::site_transport()
            )
        );
    }

    private function get_user_roles() {
        $user = wp_get_current_user();
        return $user->roles;
    }
}
