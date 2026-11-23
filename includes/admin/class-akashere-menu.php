<?php

defined('ABSPATH') || exit;

class AKASHERE_Menu {

    const ACTIVATED_FLAG = 'akashere_just_activated';
    const SLUG = 'akashic-health-records-patient-portal';

    public function __construct() {
        add_action('admin_menu', array($this, 'register_menu'));
        add_action('admin_notices', array($this, 'render_activated_notice'));
    }

    private function menu_label() {
        return esc_html__('Akashic Health Records Patient Portal', 'akashic-health-records-patient-portal');
    }

    // WordPress says only "Plugin activated", so the first admin screen after it points to setup. Shown once.
    public function render_activated_notice() {
        if (!get_transient(self::ACTIVATED_FLAG) || !current_user_can('manage_options')) {
            return;
        }
        delete_transient(self::ACTIVATED_FLAG);

        $screen = function_exists('get_current_screen') ? get_current_screen() : null;
        if ($screen && strpos((string) $screen->id, self::SLUG) !== false) {
            return;
        }

        $menu_label = $this->menu_label();
        printf(
            '<div class="notice notice-success is-dismissible"><p><strong>%s</strong> %s</p><p><a class="button button-primary" href="%s">%s</a></p></div>',
            /* translators: %s is the plugin menu label. */
            sprintf(esc_html__('%s is installed.', 'akashic-health-records-patient-portal'), $menu_label),
            /* translators: %s is the plugin menu label. */
            sprintf(esc_html__('Next, set up your practice. Open %s in the menu on the left, or use the button below.', 'akashic-health-records-patient-portal'), $menu_label),
            esc_url(admin_url('admin.php?page=' . self::SLUG)),
            esc_html__('Set up your practice', 'akashic-health-records-patient-portal')
        );
    }

    public function register_menu() {
        $capability = 'manage_options';
        $slug = self::SLUG;

        $menu_label = $this->menu_label();
        add_menu_page(
            $menu_label,
            $menu_label,
            $capability,
            $slug,
            [ $this, 'menu_page_template' ],
            'dashicons-buddicons-replies'
        );
    }

    /**
     * 🚨 THIS MOUNT IS GATED LIKE THE THREE SHORTCODES, AND IT WAS NOT.
     *
     * 🔬 Watched 2026-08-20 on a fresh install answering on http: the red admin banner said *"Akashic
     * Health Records is disabled: this site is not using https … they will not load over an insecure
     * connection"*, and the organization-setup form rendered directly underneath it — five inputs, none
     * disabled, an enabled **Create Organization** button.
     *
     * ⚠️ AND IT IS THE WORST SCREEN TO MISS. Setup is the first thing a practice ever does, it is not
     * read-only, and it is the state a practice is genuinely in while their certificate is still being
     * sorted out: it posts their name, work phone and work email, and receives the setup token that
     * creates their first ADMINISTRATOR account. All of it in clear text, under a banner promising
     * otherwise.
     *
     * ⛔ A missing gate is a bug; a missing gate underneath a notice asserting the gate exists actively
     * misleads the one person who could fix it — which `render_admin_notice()`'s own comment says is its
     * entire purpose.
     */
    public function menu_page_template() {
        if (!AKASHERE_Secure_Transport::is_secure_context()) {
            // ⛔ Deliberately NOT a blank `wrap`: an admin who opens the menu and finds nothing cannot
            // tell a gate from a crash. The message is admin-voiced rather than the visitor notice.
            echo AKASHERE_Secure_Transport::insecure_admin_page_html();
            return;
        }

        /**
         * 🏷️ CARD 644 — THE SCREEN TITLE, and this mount is the reason it has to exist HERE.
         *
         * 📏 Measured 2026-08-23 across all three hosts. The right heading level for our pages depends
         * entirely on what the host document has already supplied, and the hosts disagree:
         *
         *     the patient / staff shortcode pages   the THEME renders <main> and an <h1> ("Staff Portal")
         *     THIS wp-admin page                    the chrome renders NO <h1> at all, and `.wrap` has none
         *
         * ⇒ So when the app's pages were demoted from `h1` to `h2` — correct on the two theme-hosted
         * mounts, where they were producing a SECOND top-level heading — this mount was left with **zero**.
         *
         * ⭐ The fix belongs here rather than in the app, because `.wrap > h1` is exactly what a WordPress
         * admin screen is supposed to render, and it is the piece this template was missing. The app then
         * nests correctly under it on every host without knowing which host it is on.
         *
         * ⚠️ THE HEADING MUST SIT OUTSIDE THE MOUNT ELEMENT. React replaces the root's children on first
         * render, so an `<h1>` inside it would be wiped the moment the app boots — which is why `wrap`
         * moves to a parent rather than the heading moving in.
         *
         * 🔬 AND MOVING `wrap` OFF THE ROOT IS SAFE, measured rather than assumed: the root computed
         * `margin: 0px` and `padding: 0px` in this mount, so the class was contributing nothing to its
         * box — our own scoped styles already owned the layout. ⛔ Had it been carrying margins, the
         * heading would have had to go elsewhere.
         */
        printf(
            '<div class="wrap"><h1 class="wp-heading-inline">%s</h1><div id="akashic-health-records-patient-portal-root">%s</div></div>',
            esc_html__('Akashic Health Records', 'akashic-health-records-patient-portal'),
            esc_html__('Loading…', 'akashic-health-records-patient-portal')
        );
    }
}
