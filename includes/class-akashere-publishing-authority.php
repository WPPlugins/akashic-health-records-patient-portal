<?php

defined('ABSPATH') || exit;

/**
 * Lets a signed-in Akashic Administrator or Platform Manager change this site's Akashic pages without a
 * WordPress account. The Akashic API decides, for this site's own installation id; nothing the browser
 * sends can name another site or another API. Any answer but an explicit yes refuses.
 */
class AKASHERE_Publishing_Authority {
    // The authenticated API for each build's stack; the stack is fixed when the bundle is built.
    const STACK_APIS = array(
        'staging' => 'https://fhir-base.staging.akashichealthrecords.com/R4',
        'sandbox' => 'https://fhir-base.sandbox.akashichealthrecords.com/R4',
        'prod' => 'https://fhir-base.akashichealthrecords.com/R4',
    );

    const REFUSALS = array('site_not_connected', 'wrong_site', 'practice_inactive', 'not_authorized');

    public static function api_base() {
        $file = AKASHERE_ABSPATH . 'build/akashic-stack.php';
        if (!file_exists($file)) {
            return '';
        }

        $stack = include $file;

        if (!is_string($stack) || !isset(self::STACK_APIS[$stack])) {
            return '';
        }
        $base = self::STACK_APIS[$stack];
        $contract_file = AKASHERE_ABSPATH . 'build/akashic-api-contract.php';
        if (!file_exists($contract_file)) {
            return $base;
        }
        $contract = include $contract_file;
        return 1 === $contract ? preg_replace('#/R4$#', '/v1/R4', $base) : '';
    }

    public static function identity_api_base() {
        // Both hosts come from the build's fixed stack, never from request data.
        return str_replace('https://fhir-base.', 'https://fhir-identity.', self::api_base());
    }

    private static function header_value($name) {
        $key = 'HTTP_' . strtoupper(str_replace('-', '_', $name));

        return isset($_SERVER[$key]) ? trim(wp_unslash($_SERVER[$key])) : '';
    }

    public static function presents_akashic_session() {
        return '' !== self::header_value('X-Akashic-Token');
    }

    private static function refuse($reason, $status) {
        wp_send_json_error($reason, $status);
    }

    /**
     * Returns only when the API has said yes to this act on this site; otherwise sends the refusal.
     */
    public static function require_for($action, $target) {
        $token = self::header_value('X-Akashic-Token');
        $proof = self::header_value('X-Akashic-Proof');
        $organization_id = self::header_value('X-Organization-ID');

        $token_shape = '/^[A-Za-z0-9._~+\/=-]+$/';
        if (!preg_match($token_shape, $token) || !preg_match('/^[A-Za-z0-9.-]{1,64}$/', $organization_id)
            || ('' !== $proof && !preg_match($token_shape, $proof))) {
            self::refuse('not_authorized', 403);
        }

        if (!AKASHERE_Secure_Transport::is_secure_context()) {
            self::refuse('insecure_site', 403);
        }

        $api_base = self::api_base();
        if ('' === $api_base) {
            self::refuse('verification_unavailable', 503);
        }

        $headers = array(
            'Content-Type' => 'application/json',
            'Authorization' => 'Bearer ' . $token,
            'X-Organization-ID' => $organization_id,
            'X-Organization-Context' => 'wordpress',
            'X-Akashic-Client-Version' => AKASHERE_VERSION,
        );
        if ('' !== $proof) {
            $headers['DPoP'] = $proof;
        }

        $response = wp_remote_post(
            $api_base . '/website-publishing/authorize',
            array(
                'timeout' => 10,
                'redirection' => 0,
                'headers' => $headers,
                'body' => wp_json_encode(
                    array(
                        'wpInstallationId' => AKASHERE_Installation::get_installation_id(),
                        'action' => $action,
                        'target' => $target,
                    )
                ),
            )
        );

        if (is_wp_error($response)) {
            self::refuse('verification_unavailable', 503);
        }

        $code = (int) wp_remote_retrieve_response_code($response);
        $body = json_decode(wp_remote_retrieve_body($response), true);

        if (200 === $code && is_array($body) && true === ($body['authorized'] ?? null)) {
            return;
        }

        if (401 === $code || 403 === $code) {
            $reason = is_array($body) && in_array($body['reason'] ?? '', self::REFUSALS, true) ? $body['reason'] : 'not_authorized';
            self::refuse($reason, 403);
        }

        self::refuse('verification_unavailable', 503);
    }
}
