<?php

defined('ABSPATH') || exit;

class AKASHERE_Public_Forms {
    public function __construct() {
        add_action('wp_ajax_akashere_save_public_form', array($this, 'save_public_form'));
        add_action('wp_ajax_akashere_get_public_forms', array($this, 'get_public_forms'));
        add_action('wp_ajax_akashere_delete_public_form', array($this, 'delete_public_form'));
        add_action('wp_ajax_akashere_sync_public_form_picker', array($this, 'sync_picker'));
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
        $installation = get_option('akashere_installation_id');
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
            'installation' => $installation,
            'pickerChangedAt' => (int) floor(microtime(true) * 1000),
            'pickerApiBase' => $api_base,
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
        $installation = get_option('akashere_installation_id');
        foreach ($forms as $questionnaire_id => $form) {
            if (empty($form['handle']) || (self::is_connected_installation($installation)
                && ($form['installation'] ?? null) !== $installation)) {
                continue;
            }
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
        $installation = get_option('akashere_installation_id');
        self::authorize('public-form.delete', 'public form', 'publish_pages');

        $questionnaire_id = isset($_POST['questionnaire_id']) ? sanitize_text_field(wp_unslash($_POST['questionnaire_id'])) : '';
        $api_base = isset($_POST['api_base']) ? esc_url_raw(wp_unslash($_POST['api_base'])) : '';
        if ('' === $questionnaire_id) {
            wp_send_json_error('invalid_request', 400);
        }

        $forms = get_option('akashere_public_forms', array());
        if (is_array($forms) && '' !== $questionnaire_id) {
            if (self::is_connected_installation($installation)) {
                // A local unpublish must also hide a form supplied by the synced catalog.
                $forms[$questionnaire_id] = array(
                    'installation' => $installation,
                    'pickerChangedAt' => (int) floor(microtime(true) * 1000),
                    'pickerApiBase' => $api_base,
                );
            } else {
                unset($forms[$questionnaire_id]);
            }
            update_option('akashere_public_forms', $forms);
        }

        wp_send_json_success(array('questionnaireId' => $questionnaire_id));
    }

    private static function is_connected_installation($installation) {
        return is_string($installation) && 0 === strpos($installation, 'practice-connected:');
    }

    private static function picker_key($installation) {
        return 'akashere_form_picker_' . hash('sha256', $installation);
    }

    private static function picker_api_base() {
        return str_replace('https://fhir-base.', 'https://api.', AKASHERE_Publishing_Authority::api_base());
    }

    public function sync_picker() {
        check_ajax_referer('akashere_portal_pages');
        if (!current_user_can('manage_options') || !AKASHERE_Publishing_Authority::presents_akashic_session()) {
            wp_send_json_error('not_authorized', 403);
        }

        $installation = get_option('akashere_installation_id');
        $expected = isset($_POST['installation_id']) && is_string($_POST['installation_id']) ? wp_unslash($_POST['installation_id']) : '';
        if (!self::is_connected_installation($installation) || $expected !== $installation) {
            wp_send_json_error('wrong_site', 409);
        }
        $floor = isset($_POST['read_floor']) && is_string($_POST['read_floor']) ? wp_unslash($_POST['read_floor']) : '';
        if (!preg_match('/^[0-9]{13}$/D', $floor) || (int) $floor > (int) floor(microtime(true) * 1000)) {
            wp_send_json_error('invalid_request', 400);
        }
        AKASHERE_Publishing_Authority::require_for('public-forms.read', 'WordPress form picker');

        $raw = isset($_POST['forms']) && is_string($_POST['forms']) ? wp_unslash($_POST['forms']) : '';
        $forms = json_decode($raw, false);
        if (!is_array($forms)) {
            wp_send_json_error('invalid_request', 400);
        }
        $picker = array();
        foreach ($forms as $form) {
            if (!is_object($form) || !isset($form->questionnaireId, $form->handle)
                || !is_string($form->questionnaireId) || !preg_match('/^[A-Za-z0-9.\-]{1,64}$/D', $form->questionnaireId)
                || !is_string($form->handle) || !preg_match('/^[a-z0-9](?:-?[a-z0-9]){0,63}$/D', $form->handle)
                || isset($picker[$form->questionnaireId])) {
                wp_send_json_error('invalid_request', 400);
            }
            $picker[$form->questionnaireId] = array(
                'handle' => $form->handle,
                'title' => isset($form->title) && is_string($form->title) ? sanitize_text_field($form->title) : '',
            );
        }
        $key = self::picker_key($installation);
        $existing = get_option($key, array());
        if (($existing['readFloor'] ?? 0) > (int) $floor) {
            wp_send_json_success(array('count' => count($existing['forms'])));
        }
        $catalog = array('readFloor' => (int) $floor, 'forms' => $picker);
        if (!update_option($key, $catalog, false) && get_option($key) !== $catalog) {
            wp_send_json_error('verification_unavailable', 503);
        }
        wp_send_json_success(array('count' => count($picker)));
    }

    public static function get_picker_forms() {
        $installation = get_option('akashere_installation_id');
        $local = get_option('akashere_public_forms', array());
        $local = is_array($local) ? $local : array();
        if (!self::is_connected_installation($installation)) {
            return $local;
        }
        $catalog = get_option(self::picker_key($installation), array());
        $picker = $catalog['forms'] ?? array();
        $floor = $catalog['readFloor'] ?? 0;
        $api_base = self::picker_api_base();
        foreach ($local as $id => $form) {
            if (($form['installation'] ?? null) !== $installation || ($form['pickerChangedAt'] ?? 0) < $floor
                || ($form['pickerApiBase'] ?? null) !== $api_base) {
                continue;
            }
            if (empty($form['handle'])) {
                unset($picker[$id]);
            } else {
                $picker[$id] = array('handle' => $form['handle'], 'title' => $form['title'] ?? '');
            }
        }
        return $picker;
    }

    public static function get_embed_api_base($handle) {
        $installation = get_option('akashere_installation_id');
        if (self::is_connected_installation($installation)) {
            foreach (self::get_picker_forms() as $form) {
                if (($form['handle'] ?? null) === $handle) {
                    return self::picker_api_base();
                }
            }
        }
        return self::get_api_base();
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
        foreach (self::get_picker_forms() as $form) {
            if (($form['handle'] ?? null) === $handle) {
                return (string) ($form['title'] ?? '');
            }
        }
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
