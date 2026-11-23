<?php

defined('ABSPATH') || exit;

class AKASHERE_WordPress_Connection {
    const PENDING = 'akashere_wordpress_connection_pending';

    public function __construct() {
        add_action('wp_ajax_akashere_connect_wordpress', array($this, 'connect'));
        add_action('wp_ajax_akashere_wordpress_connection_status', array($this, 'status'));
    }

    private function admit() {
        check_ajax_referer('akashere_portal_pages');
        if (!current_user_can('manage_options')) {
            wp_send_json_error(array('message' => 'Only a WordPress administrator can connect this site.'), 403);
        }
        if (!AKASHERE_Secure_Transport::is_secure_context()) {
            wp_send_json_error(array('message' => 'Use HTTPS before connecting this website.'), 403);
        }
    }

    public function status() {
        $this->admit();
        wp_send_json_success(array('pending' => is_array(get_option(self::PENDING))));
    }

    public function connect() {
        $this->admit();
        $api = AKASHERE_Publishing_Authority::identity_api_base();
        if ('' === $api) {
            wp_send_json_error(array('message' => 'The plugin build could not be checked. Install the current Akashic plugin and try again.'), 503);
        }
        $code = isset($_POST['code']) && is_string($_POST['code']) ? trim(wp_unslash($_POST['code'])) : '';
        $canonical = strtoupper(preg_replace('/[\s-]/', '', $code));
        if (0 === strpos($canonical, 'AKWP')) {
            $canonical = substr($canonical, 4);
        }
        $canonical = strtr($canonical, array('O' => '0', 'I' => '1', 'L' => '1'));
        $pending = get_option(self::PENDING);
        $current = AKASHERE_Installation::get_installation_id();
        if (!is_array($pending)) {
            // A connected id may have been revoked; the server checks its current owner before accepting a new code.
            if (AKASHERE_Installation::looks_like_handover_code($current)) {
                wp_send_json_error(array('message' => 'This website is already connected to a practice. Contact Akashic support to move it.'), 409);
            }
            if (!preg_match('/^[0-9A-HJKMNP-TV-Z]{20}$/', $canonical)) {
                wp_send_json_error(array('message' => 'Enter the AKWP- connection code from Practice account.'), 400);
            }
            // Atomic creation keeps concurrent clicks on the same nonce. The raw code is never stored.
            add_option(self::PENDING, array(
                'codeHash' => hash('sha256', $canonical),
                'redemptionNonce' => bin2hex(random_bytes(32)),
                'currentInstallationId' => $current,
            ), '', false);
            $pending = get_option(self::PENDING);
        }
        if (!is_array($pending) || !isset($pending['codeHash'], $pending['redemptionNonce'], $pending['currentInstallationId'])) {
            wp_send_json_error(array('message' => 'The connection request could not be saved. Try again.'), 503);
        }
        if ('' !== $code && !hash_equals($pending['codeHash'], hash('sha256', $canonical))) {
            wp_send_json_error(array('message' => 'An earlier connection still needs checking. Finish that connection before entering another code.', 'pending' => true), 409);
        }
        $body = $pending;
        if ('' !== $code) {
            $body['code'] = $code;
        }
        $response = wp_remote_post($api . '/wordpress-connection', array(
            'timeout' => 20,
            'redirection' => 0,
            'headers' => array('Content-Type' => 'application/json'),
            'body' => wp_json_encode($body),
        ));
        if (is_wp_error($response)) {
            wp_send_json_error(array('message' => 'The connection could not be confirmed. Finish connecting to check the same request safely.', 'pending' => true), 503);
        }
        $status = wp_remote_retrieve_response_code($response);
        $answer = json_decode(wp_remote_retrieve_body($response), true);
        if (200 !== $status) {
            $reason = is_array($answer) ? ($answer['code'] ?? '') : '';
            // A live hash-only retry can need the code while the original request is still deciding.
            $final = in_array($reason, array('code_malformed', 'code_not_valid', 'nonce_malformed', 'practice_inactive', 'authority_withdrawn', 'site_already_connected', 'already_connected'), true);
            if ($final) {
                delete_option(self::PENDING);
            }
            // Only named protocol refusals are displayed; never relay an HTML/proxy/server dump.
            $messages = array(
                'code_malformed' => 'Enter the AKWP- connection code from Practice account.',
                'code_not_valid' => 'That code expired or was already used. Create a new one in Practice account.',
                'code_required' => 'Enter the connection code again to finish connecting.',
                'practice_inactive' => 'This practice is closed.',
                'authority_withdrawn' => 'Ask a current practice administrator for a new connection code.',
                'site_already_connected' => 'This website already serves a practice. Nothing was moved.',
                'already_connected' => 'This practice already has a WordPress connection. Contact Akashic support to move it.',
                'connection_unavailable' => 'Connecting WordPress sites is not available yet. Try again later.',
                'connection_maintenance' => 'Connecting WordPress sites is paused. Try again shortly.',
            );
            wp_send_json_error(array('message' => $messages[$reason] ?? 'The connection could not be confirmed. Finish connecting to check again.', 'pending' => !$final), $status >= 400 && $status < 600 ? $status : 503);
        }
        $installation = is_array($answer) ? ($answer['installationId'] ?? '') : '';
        $organization = is_array($answer) ? ($answer['organizationId'] ?? '') : '';
        if (!is_string($installation) || !preg_match('/^practice-connected:[0-9a-f-]{36}$/', $installation)
            || !is_string($organization) || !preg_match('/^[A-Za-z0-9.-]{1,64}$/', $organization)) {
            wp_send_json_error(array('message' => 'The connection answered without a usable practice. Finish connecting to check again.', 'pending' => true), 503);
        }
        // A retry may find our own prior save. A different local connection must never be overwritten.
        $now = get_option('akashere_installation_id');
        if ($now !== $pending['currentInstallationId'] && $now !== $installation) {
            wp_send_json_error(array('message' => 'This website changed while connecting. Contact Akashic support before continuing.', 'pending' => true), 409);
        }
        update_option('akashere_installation_id', $installation);
        if (get_option('akashere_installation_id') !== $installation) {
            wp_send_json_error(array('message' => 'The connection could not be saved on this website. Finish connecting to try the same request again.', 'pending' => true), 503);
        }
        delete_option(self::PENDING);
        $result = array('installationId' => $installation, 'organizationId' => $organization);
        $email = $answer['signInEmail'] ?? null;
        if (is_string($email) && strlen($email) <= 254 && filter_var($email, FILTER_VALIDATE_EMAIL)) {
            $result['signInEmail'] = $email;
        }
        wp_send_json_success($result);
    }
}
