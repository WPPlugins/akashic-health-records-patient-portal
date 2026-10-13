<?php

defined('ABSPATH') || exit;

class AKASHERE_Public_Form_Mint {

    public function __construct() {
        add_action('wp_ajax_akashere_mint_form_token', array($this, 'mint'));
        add_action('wp_ajax_nopriv_akashere_mint_form_token', array($this, 'mint'));
    }

    public function mint() {
        check_ajax_referer('akashere_public_form');

        $handle = isset($_POST['handle']) ? sanitize_text_field(wp_unslash($_POST['handle'])) : '';

        if ('' === $handle) {
            wp_send_json_error('invalid_request', 400);
        }

        $secret = AKASHERE_Public_Forms::get_secret_for_handle($handle);

        if (empty($secret)) {
            wp_send_json_error('unknown_form', 404);
        }

        $api_base = AKASHERE_Public_Forms::get_api_base();

        if (empty($api_base)) {
            wp_send_json_error('not_configured', 500);
        }

        $response = wp_remote_post(
            untrailingslashit($api_base) . '/public-form/token',
            array(
                'timeout' => 10,
                'headers' => array(
                    'Content-Type' => 'application/json',
                    'X-Akashic-Form-Secret' => $secret,
                    'Origin' => home_url(),
                ),
                'body' => wp_json_encode(array('handle' => $handle)),
            )
        );

        if (is_wp_error($response)) {
            wp_send_json_error('mint_failed', 502);
        }

        $code = wp_remote_retrieve_response_code($response);
        $body = json_decode(wp_remote_retrieve_body($response), true);

        if ($code < 200 || $code >= 300 || !is_array($body) || empty($body['token'])) {
            wp_send_json_error('mint_failed', 502);
        }

        wp_send_json_success(
            array(
                'token' => $body['token'],
                'captchaRequired' => isset($body['captchaRequired']) ? (bool) $body['captchaRequired'] : false,
            )
        );
    }
}
