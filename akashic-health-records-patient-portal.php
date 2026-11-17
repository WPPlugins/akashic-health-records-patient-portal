<?php

/**
 * Plugin Name: Akashic Health Records Patient Portal
 * Plugin URI: https://akashic.health
 * Description: Patient and staff portals for appointments, health records, forms, and messaging through Akashic.
 * Version: 1.1.6
 * Requires at least: 6.6
 * Requires PHP: 7.4
 * Author: Code Monkeys LLC
 * Author URI: https://codemonkeysllc.com
 * License: GPL-2.0+
 * License URI: http://www.gnu.org/licenses/gpl-2.0.txt
 * Text Domain: akashic-health-records-patient-portal
 */

defined('ABSPATH') || exit;

define('AKASHERE_VERSION', '1.1.6');
define('AKASHERE_PLUGIN_DIR', plugin_dir_path(__FILE__));
define('AKASHERE_PLUGIN_URL', plugin_dir_url(__FILE__));
define('AKASHERE_PLUGIN_BASENAME', plugin_basename(__FILE__));
define('AKASHERE_ABSPATH', dirname(__FILE__) . '/');
define('AKASHERE_URL', plugins_url('/', __FILE__));
define('AKASHERE_PATIENT_PORTAL_SHORTCODE', 'akashere_patient_portal');
define('AKASHERE_STAFF_PORTAL_SHORTCODE', 'akashere_staff_portal');
define('AKASHERE_PUBLIC_FORM_SHORTCODE', 'akashere_public_form');

final class AKASHERE_Plugin {

    public function __construct() {
        $this->load_dependencies();
        $this->init_components();

        register_activation_hook(__FILE__, array($this, 'activate'));
        register_deactivation_hook(__FILE__, array($this, 'deactivate'));
    }

    private function load_dependencies() {
        require_once AKASHERE_PLUGIN_DIR . 'includes/admin/class-akashere-assets.php';
        require_once AKASHERE_PLUGIN_DIR . 'includes/admin/class-akashere-menu.php';
        require_once AKASHERE_PLUGIN_DIR . 'includes/frontend/class-akashere-shortcode.php';
        require_once AKASHERE_PLUGIN_DIR . 'includes/frontend/class-akashere-staff-shortcode.php';
        require_once AKASHERE_PLUGIN_DIR . 'includes/frontend/class-akashere-public-form-shortcode.php';
        require_once AKASHERE_PLUGIN_DIR . 'includes/frontend/class-akashere-public-form-block.php';
        require_once AKASHERE_PLUGIN_DIR . 'includes/frontend/class-akashere-public-form-mint.php';
        require_once AKASHERE_PLUGIN_DIR . 'includes/frontend/class-akashere-portal-isolation.php';
        require_once AKASHERE_PLUGIN_DIR . 'includes/frontend/class-akashere-portal-frame.php';
        require_once AKASHERE_PLUGIN_DIR . 'includes/frontend/class-akashere-portal-freshness.php';
        require_once AKASHERE_PLUGIN_DIR . 'includes/frontend/class-akashere-portal-arrival.php';
        require_once AKASHERE_PLUGIN_DIR . 'includes/class-akashere-installation.php';
        require_once AKASHERE_PLUGIN_DIR . 'includes/class-akashere-secure-transport.php';
        require_once AKASHERE_PLUGIN_DIR . 'includes/class-akashere-publishing-authority.php';
        require_once AKASHERE_PLUGIN_DIR . 'includes/admin/class-akashere-portal-pages.php';
        require_once AKASHERE_PLUGIN_DIR . 'includes/admin/class-akashere-public-forms.php';
        require_once AKASHERE_PLUGIN_DIR . 'includes/admin/class-akashere-installation-code.php';
        require_once AKASHERE_PLUGIN_DIR . 'includes/admin/class-akashere-wordpress-connection.php';
        require_once AKASHERE_PLUGIN_DIR . 'includes/admin/class-akashere-setup-token.php';
    }

    private function init_components() {
        // 🔒 Card 348 — constructed unconditionally, INCLUDING in wp-admin, because the notice it shows
        // there is half the point: it reaches the one person who can actually fix an insecure site.
        // The shortcode gate itself is static and needs no instance.
        new AKASHERE_Secure_Transport();

        new AKASHERE_Installation();

        if (is_admin()) {
            new AKASHERE_Assets();
            new AKASHERE_Menu();
            new AKASHERE_Portal_Pages();
            new AKASHERE_Public_Forms();
            new AKASHERE_Installation_Code();
            new AKASHERE_WordPress_Connection();
            new AKASHERE_Setup_Token();
        }

        new AKASHERE_Shortcode();
        new AKASHERE_Staff_Shortcode();
        $public_form_shortcode = new AKASHERE_Public_Form_Shortcode();
        new AKASHERE_Public_Form_Block($public_form_shortcode);
        new AKASHERE_Public_Form_Mint();
        // Must be constructed on the FRONT END too — it hooks wp_enqueue_scripts, which only fires there.
        new AKASHERE_Portal_Isolation();
        // Card 251 — reclaims the template's vertical spend above the app, but ONLY when the auth-hint
        // cookie says a session exists. Logged out, this does nothing and the practice's own header,
        // menu and page title render exactly as they do today.
        new AKASHERE_Portal_Frame();
        // Card 654 - a cached portal page names the PREVIOUS bundle, so the browser legitimately runs
        // old code after a deploy with no visible symptom. Portal pages only.
        new AKASHERE_Portal_Freshness();
        new AKASHERE_Portal_Arrival();
    }

    public function activate() {
        flush_rewrite_rules();
        set_transient(AKASHERE_Menu::ACTIVATED_FLAG, 1, HOUR_IN_SECONDS);
    }

    public function deactivate() {
        flush_rewrite_rules();
    }
}

new AKASHERE_Plugin();
