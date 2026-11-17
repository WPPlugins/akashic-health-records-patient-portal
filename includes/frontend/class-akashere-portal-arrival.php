<?php
defined('ABSPATH') || exit;

/** Public capability probe only: no account, session, organization or action is read. */
class AKASHERE_Portal_Arrival {
    public function __construct() {
        add_action('template_redirect', array($this, 'probe'), -100);
    }

    public function probe() {
        $nonce = isset($_GET['akashic_arrival_probe']) && is_string($_GET['akashic_arrival_probe'])
            ? wp_unslash($_GET['akashic_arrival_probe']) : '';
        if (!preg_match('/^[a-f0-9-]{36}$/D', $nonce) || !is_singular()) {
            return;
        }
        $post = get_queried_object();
        if (!$post || !isset($post->post_content)
            || (!has_shortcode($post->post_content, AKASHERE_PATIENT_PORTAL_SHORTCODE)
                && !has_shortcode($post->post_content, AKASHERE_STAFF_PORTAL_SHORTCODE))) {
            return;
        }
        nocache_headers();
        header('Content-Type: text/html; charset=utf-8');
        header('Referrer-Policy: no-referrer');
        echo '<!doctype html><meta charset="utf-8"><title>Portal availability</title><script>parent.postMessage({protocol:"akashic-arrival/v1",nonce:'
            . wp_json_encode($nonce, JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) . '},"*")</script>';
        exit;
    }
}
