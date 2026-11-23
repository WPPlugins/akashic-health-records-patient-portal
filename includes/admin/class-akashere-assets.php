<?php

defined('ABSPATH') || exit;

class AKASHERE_Assets {
    public function __construct() {
        add_action('admin_enqueue_scripts', array($this, 'admin_enqueue_scripts'), 10, 1);
    }

    public function admin_enqueue_scripts($admin_page) {
        if ('toplevel_page_akashic-health-records-patient-portal' !== $admin_page) {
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
                'context' => 'admin',
                'isLoggedIn' => is_user_logged_in(),
                'userRoles' => $this->get_user_roles(),
                'installationId' => AKASHERE_Installation::get_installation_id(),
                'pluginUrl' => AKASHERE_PLUGIN_URL,
                'wpAjaxUrl' => admin_url('admin-ajax.php'),
                'wpNonce' => wp_create_nonce('akashere_portal_pages'),
                // Use the website's clock so a local publish during the registry read stays visible.
                'formPickerReadFloor' => (int) floor(microtime(true) * 1000),
                // Card 348 — the onboarding step. Localized rather than fetched: this mount has a nonce
                // but the staff-portal one does not, and a checklist item that only works in wp-admin
                // would be missing exactly where onboarding is usually done.
                'siteTransport' => AKASHERE_Secure_Transport::site_transport()
            )
        );
    }

    private function get_user_roles() {
        $user = wp_get_current_user();
        return $user->roles;
    }
}
