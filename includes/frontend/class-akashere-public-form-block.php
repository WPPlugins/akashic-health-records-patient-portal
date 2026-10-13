<?php

defined('ABSPATH') || exit;

/**
 * Registers the `akashere/public-form` Gutenberg block — the mangle-proof (Tier-2) way to embed a public
 * intake form. The form handle is picked from a dropdown and stored in the block-delimiter JSON, so it is
 * immune to the smart-quote texturization that breaks the [akashere_public_form] shortcode (AHR-268).
 *
 * Dynamic block: the front end is rendered by {@see render_block}, which delegates to the shortcode's shared
 * render/enqueue (`AKASHERE_Public_Form_Shortcode::render_root`) — no duplicated enqueue/localize logic. The
 * editor UI is a hand-written plain-JS script (blocks/public-form/editor.js) against the wp.* globals, so the
 * block needs no build step. The shortcode remains the legacy/fallback path.
 */
class AKASHERE_Public_Form_Block {

    const EDITOR_SCRIPT_HANDLE = 'akashere-public-form-block-editor';

    /** @var AKASHERE_Public_Form_Shortcode */
    private $shortcode;

    public function __construct(AKASHERE_Public_Form_Shortcode $shortcode) {
        $this->shortcode = $shortcode;
        add_action('init', array($this, 'register_block'));
        add_action('enqueue_block_editor_assets', array($this, 'enqueue_editor_assets'));
    }

    public function register_block() {
        if (!function_exists('register_block_type')) {
            return;
        }

        register_block_type(
            AKASHERE_PLUGIN_DIR . 'blocks/public-form',
            array('render_callback' => array($this, 'render_block'))
        );
    }

    /**
     * Server render for the block. Delegates to the shortcode's shared render for the selected handle.
     * Nothing is emitted until a form is picked (the editor shows a picker placeholder in the meantime).
     *
     * @param array $attributes Block attributes ({ handle, className }).
     * @return string
     */
    public function render_block($attributes) {
        $handle = isset($attributes['handle']) ? trim((string) $attributes['handle']) : '';
        if ('' === $handle) {
            return '';
        }

        $class = isset($attributes['className']) ? $attributes['className'] : '';
        return $this->shortcode->render_root($handle, $class);
    }

    public function enqueue_editor_assets() {
        wp_enqueue_script(
            self::EDITOR_SCRIPT_HANDLE,
            AKASHERE_URL . 'blocks/public-form/editor.js',
            array('wp-blocks', 'wp-element', 'wp-block-editor', 'wp-components', 'wp-i18n'),
            AKASHERE_VERSION,
            true
        );

        wp_localize_script(
            self::EDITOR_SCRIPT_HANDLE,
            'akasherePublicFormBlock',
            array('forms' => $this->get_form_options())
        );
    }

    /**
     * The org's published public forms as picker options: { handle, label }. Label is the stored form title,
     * falling back to the handle for forms published before titles were captured.
     *
     * @return array<int, array{handle: string, label: string}>
     */
    private function get_form_options() {
        $forms = get_option('akashere_public_forms', array());
        $forms = is_array($forms) ? $forms : array();

        $options = array();
        foreach ($forms as $form) {
            if (!is_array($form) || !isset($form['handle']) || '' === $form['handle']) {
                continue;
            }

            $title = isset($form['title']) ? trim((string) $form['title']) : '';
            $options[] = array(
                'handle' => $form['handle'],
                'label'  => '' !== $title ? $title : $form['handle'],
            );
        }

        return $options;
    }
}
