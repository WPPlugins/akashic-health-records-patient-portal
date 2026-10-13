<?php

defined('ABSPATH') || exit;

/**
 * Where the organization setup token lives between creating the practice and signing up its first admin.
 *
 * IT USED TO LIVE ONLY IN sessionStorage, WHICH IS PER-TAB AND DIES WITH THE TAB.
 *
 * The organization is created and tagged with this site's installation id, and the app then routes past
 * the setup form forever - it finds the org and goes straight to admin signup, which needs the token.
 * So closing the tab in between left the practice with an organization, no admin, and a screen telling
 * them to restart a setup that can never happen again. A closed tab is a phone call, a lunch break or a
 * browser crash; it is not an unusual event, and it happened on the very first real onboarding run.
 *
 * WORDPRESS OPTIONS ARE THE RIGHT PLACE, and the reason is not merely that they outlive the tab.
 *
 * The token is the ONLY proof that whoever is signing up is entitled to become this practice's first
 * admin - the signup endpoint has no other gate. So it must not be re-mintable by anyone who can read
 * the installation id, which is public in the page source of every site running the plugin. Storing it
 * here keeps it behind the one credential that genuinely means "this practice": an administrator login
 * on the site the organization is tagged to.
 *
 * ⇒ It also fixes the case sessionStorage could never reach - finishing setup from a different browser,
 * a different machine, or by a different person at the practice.
 *
 * AUTOLOAD IS OFF. This is read on exactly one screen and is a credential; there is no reason for it to
 * ride along on every page load of the site.
 *
 * THE CAPABILITY IS `manage_options`, matching the handover-code door beside it rather than the
 * portal-page routes: deciding who administers the practice is a site-owner act, not an editor's.
 *
 * THE NONCE IS SHARED WITH THE OTHER ADMIN ROUTES for the same reason they share it - a second nonce
 * would need a second value threaded to the client, and the two would drift into an intermittent 403.
 */
class AKASHERE_Setup_Token {
    const OPTION = 'akashere_setup_token';

    public function __construct() {
        add_action('wp_ajax_akashere_store_setup_token', array($this, 'store'));
        add_action('wp_ajax_akashere_get_setup_token', array($this, 'read'));
        add_action('wp_ajax_akashere_clear_setup_token', array($this, 'clear'));
    }

    private function require_admin() {
        check_ajax_referer('akashere_portal_pages');

        if (!current_user_can('manage_options')) {
            wp_send_json_error('insufficient_permissions', 403);
        }
    }

    public function store() {
        $this->require_admin();

        $organization_id = isset($_POST['organization_id']) ? sanitize_text_field(wp_unslash($_POST['organization_id'])) : '';
        $token = isset($_POST['token']) ? sanitize_text_field(wp_unslash($_POST['token'])) : '';

        if ('' === $organization_id || '' === $token) {
            wp_send_json_error('invalid_request', 400);
        }

        update_option(
            self::OPTION,
            array(
                'organizationId' => $organization_id,
                'token' => $token,
                'storedAt' => time(),
            ),
            false
        );

        wp_send_json_success(array('stored' => true));
    }

    /*
     * READ RETURNS THE ORGANIZATION ID ALONGSIDE THE TOKEN, and the caller is expected to check it.
     *
     * A site can be pointed at a different practice - that is exactly what the handover code does - and a
     * token left behind by the previous one is not merely useless, it names the wrong organization. The
     * signup endpoint would refuse it, but the message a practice would then read is about a token when
     * the truth is about which practice this site belongs to.
     */
    public function read() {
        $this->require_admin();

        $stored = get_option(self::OPTION);

        if (!is_array($stored) || empty($stored['token']) || empty($stored['organizationId'])) {
            wp_send_json_success(array('token' => null, 'organizationId' => null));
        }

        wp_send_json_success(array(
            'token' => $stored['token'],
            'organizationId' => $stored['organizationId'],
        ));
    }

    public function clear() {
        $this->require_admin();

        delete_option(self::OPTION);

        wp_send_json_success(array('cleared' => true));
    }
}
