<?php

defined('ABSPATH') || exit;

class AKASHERE_Public_Forms {
    public function __construct() {
        add_action('wp_ajax_akashere_save_public_form', array($this, 'save_public_form'));
        add_action('wp_ajax_akashere_get_public_forms', array($this, 'get_public_forms'));
        add_action('wp_ajax_akashere_delete_public_form', array($this, 'delete_public_form'));
        add_action('wp_ajax_nopriv_akashere_save_public_form', array($this, 'save_public_form'));
        add_action('wp_ajax_nopriv_akashere_get_public_forms', array($this, 'get_public_forms'));
        add_action('wp_ajax_nopriv_akashere_delete_public_form', array($this, 'delete_public_form'));
    }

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

    public function save_public_form() {
        self::authorize('public-form.save', 'public form', 'publish_pages');

        $questionnaire_id = isset($_POST['questionnaire_id']) ? sanitize_text_field(wp_unslash($_POST['questionnaire_id'])) : '';
        $handle = isset($_POST['handle']) ? sanitize_text_field(wp_unslash($_POST['handle'])) : '';
        $secret = isset($_POST['secret']) ? sanitize_text_field(wp_unslash($_POST['secret'])) : '';
        $public_url = isset($_POST['public_url']) ? esc_url_raw(wp_unslash($_POST['public_url'])) : '';
        $api_base = isset($_POST['api_base']) ? esc_url_raw(wp_unslash($_POST['api_base'])) : '';
        $title = isset($_POST['title']) ? sanitize_text_field(wp_unslash($_POST['title'])) : '';
        $captcha_required = isset($_POST['captcha_required']) && '1' === $_POST['captcha_required'];

        if ('' === $questionnaire_id || '' === $handle || '' === $secret) {
            wp_send_json_error('invalid_request', 400);
        }

        $forms = get_option('akashere_public_forms', array());
        $forms[$questionnaire_id] = array(
            'handle' => $handle,
            'secret' => $secret,
            'publicUrl' => $public_url,
            'title' => $title,
            'captchaRequired' => $captcha_required,
        );
        update_option('akashere_public_forms', $forms);

        if ('' !== $api_base) {
            update_option('akashere_api_base', $api_base);
        }

        wp_send_json_success(array('handle' => $handle));
    }

    public function get_public_forms() {
        self::authorize('public-forms.read', 'public forms', 'edit_pages');

        $forms = get_option('akashere_public_forms', array());
        $forms = is_array($forms) ? $forms : array();

        $public = array();
        foreach ($forms as $questionnaire_id => $form) {
            $public[$questionnaire_id] = array(
                'handle'    => isset($form['handle']) ? $form['handle'] : '',
                'title'     => isset($form['title']) ? $form['title'] : '',
                'publicUrl' => isset($form['publicUrl']) ? $form['publicUrl'] : '',
                'captchaRequired' => isset($form['captchaRequired']) ? (bool) $form['captchaRequired'] : false,
            );
        }

        wp_send_json_success(array(
            'forms'            => $public,
            'questionnaireIds' => array_keys($public),
            'count'            => count($public),
        ));
    }

    public function delete_public_form() {
        self::authorize('public-form.delete', 'public form', 'publish_pages');

        $questionnaire_id = isset($_POST['questionnaire_id']) ? sanitize_text_field(wp_unslash($_POST['questionnaire_id'])) : '';
        if ('' === $questionnaire_id) {
            wp_send_json_error('invalid_request', 400);
        }

        $forms = get_option('akashere_public_forms', array());
        if (is_array($forms) && isset($forms[$questionnaire_id])) {
            unset($forms[$questionnaire_id]);
            update_option('akashere_public_forms', $forms);
        }

        wp_send_json_success(array('questionnaireId' => $questionnaire_id));
    }

    public static function get_secret_for_handle($handle) {
        $forms = get_option('akashere_public_forms', array());

        foreach ($forms as $form) {
            if (isset($form['handle']) && $form['handle'] === $handle) {
                return isset($form['secret']) ? $form['secret'] : null;
            }
        }

        return null;
    }

    /**
     * The stored title for a published form, for the framed embed's `title` attribute.
     *
     * ⭐ An iframe with no accessible name is announced as "frame" and nothing else, so a screen-reader
     * user meets the practice's intake form as an unlabelled region. Forms published before titles were
     * captured have none — the caller falls back to a generic label rather than echoing the handle, which
     * is a 32-character hex string and worse than saying nothing.
     *
     * @param string $handle
     * @return string
     */
    public static function get_title_for_handle($handle) {
        $forms = get_option('akashere_public_forms', array());
        $forms = is_array($forms) ? $forms : array();

        foreach ($forms as $form) {
            if (is_array($form) && isset($form['handle']) && $form['handle'] === $handle) {
                return isset($form['title']) ? (string) $form['title'] : '';
            }
        }

        return '';
    }

    public static function get_api_base() {
        return get_option('akashere_api_base', '');
    }
}
