<?php

defined('ABSPATH') || exit;

/**
 * Keeps third-party JavaScript off the Akashic portal pages.
 *
 * WHY THIS EXISTS
 * ---------------
 * The portal mounts a React app into an ordinary WordPress page, so it shares a document — and therefore
 * an ORIGIN — with every other script enqueued on that page. Browser security is scoped to the origin,
 * not to "which plugin put this script here", so any co-resident script can read the Cognito tokens the
 * app keeps in localStorage. Same-origin policy is not a boundary here; it is the reason there isn't one.
 *
 * WHAT THIS DOES AND DOES NOT ACHIEVE — read this before relying on it
 * -------------------------------------------------------------------
 * ✅ It reliably stops ACCIDENTAL co-residency: a web designer adding a chat widget, analytics, a slider
 *    or a page builder to the portal page. That is the realistic common case.
 * ⛔ It is NOT a defence against malicious code. A hostile plugin runs in the same PHP process with equal
 *    privileges: it can hook later than this, re-enqueue, print inline <script> straight into wp_head or
 *    wp_footer without touching the enqueue system at all, or simply unhook this class. Nothing running
 *    inside WordPress can win that fight. The only real boundary is origin separation.
 *
 * Treat this as raising the floor, never as a control that makes the page safe.
 *
 * STYLES ARE TREATED DIFFERENTLY FROM SCRIPTS, AND DELIBERATELY SO
 * ----------------------------------------------------------------
 * A stylesheet cannot read localStorage, so the threat model above simply does not apply to CSS.
 * PLUGIN styles are still dequeued — if a plugin's JS is gone there is no reason to pay for its CSS —
 * but WordPress core and ACTIVE THEME styles are kept, because the practice's own header, footer and
 * menu render around the portal and stripping their stylesheet left that chrome visibly broken on the
 * one page they send patients to. See is_core_or_theme_style().
 *
 * ESCAPE HATCHES — deliberate, because a defensive filter that white-screens a customer's page with no way
 * out is worse than the risk it mitigates:
 *   - define('AKASHERE_DISABLE_PORTAL_ISOLATION', true) in wp-config.php turns it off entirely.
 *   - the `akashere_portal_allowed_scripts` / `akashere_portal_allowed_styles` filters add handles back.
 */
class AKASHERE_Portal_Isolation {

    /**
     * Handles that must survive, beyond our own and their dependency closure.
     * Deliberately tiny — anything WordPress genuinely needs is reached via the dependency walk below.
     */
    const CORE_KEEP = array(
        'jquery-core',
        'jquery-migrate',
        'jquery',
        'wp-polyfill',
    );

    /**
     * Core styles that carry no `src` because they are printed inline, and which the theme's
     * header/footer depend on to render at all: `global-styles` is the site's theme.json palette,
     * typography and spacing; `core-block-supports` is the per-block CSS core generates for the
     * blocks a block theme builds its header and footer out of.
     *
     * Kept as an explicit list rather than "any src-less handle", so that a PLUGIN registering a
     * src-less handle purely to hang inline CSS on does not get waved through by the shape of its
     * registration.
     */
    const CORE_STYLE_KEEP = array(
        'global-styles',
        'core-block-supports',
    );

    public function __construct() {
        // PHP_INT_MAX so we run after every other plugin has had its turn to enqueue. This is a priority
        // race we win against well-behaved plugins and cannot guarantee against hostile ones.
        add_action('wp_enqueue_scripts', array($this, 'strip_foreign_assets'), PHP_INT_MAX);

        // `template_redirect`, NOT `wp_enqueue_scripts`, and the ordering is the whole reason this works —
        // see suppress_core_emoji_printers(). It fires well before `wp_head`, and the queried object is
        // already resolved, so is_portal_page() answers correctly.
        add_action('template_redirect', array($this, 'suppress_core_emoji_printers'));
    }

    /**
     * CARD 285 — stop WordPress core rewriting our rendered text into images fetched from wordpress.org.
     *
     * 🔴 THE DEFECT THIS CLOSES WAS MEASURED, NOT IMAGINED. A literal `⚠` in
     * `ProviderReadinessAlert.tsx` was replaced by core's `wp-emoji-release.min.js` with
     * `<img class="emoji" src="https://s.w.org/images/core/emoji/…">`, rendering at **120x120px** — which
     * pushed ten of the eleven guided setup tasks outside a 260px card and clipped them. The lucide icon
     * beside it was a correct 16px, which is what made it unmistakable on screen.
     *
     * ── 🚨 WHY THE DEQUEUE ABOVE DOES NOT ALREADY HANDLE THIS ─────────────────────────────────────────
     *
     * `strip_foreign_assets()` walks the SCRIPT AND STYLE REGISTRIES. **Core never enqueues the emoji
     * script.** `print_emoji_detection_script` is hooked straight onto `wp_head` at priority 7 and
     * `print_emoji_styles` onto `wp_print_styles`, so both are printed inline and the registry walk cannot
     * see them.
     * ⭐ That is exactly the hole this class's own header warns about — *"print inline `<script>` straight
     * into wp_head or wp_footer without touching the enqueue system at all"*. It was written about hostile
     * plugins; **core does it too.** ⇒ Removing a printer needs `remove_action`, not `wp_dequeue_script`.
     *
     * ── SCOPE, AND WHY IT IS NOT SITE-WIDE ────────────────────────────────────────────────────────────
     *
     * ⛔ Portal pages ONLY. Emoji in the practice's own posts and pages are none of our business, and a
     * plugin that silently changed how the rest of a customer's site renders would be overreach — the same
     * judgement the style/script split above already makes.
     *
     * ⚠️ This is NOT the fix on its own, and must not be treated as one. The React side no longer emits
     * literal emoji, which is what protects a customer who has disabled this isolation (there is a
     * documented constant for exactly that) or reaches our markup by some path this does not cover. This
     * half stops the NEXT literal emoji anyone types from re-opening it, and closes the `s.w.org` request.
     */
    public function suppress_core_emoji_printers() {
        if (!$this->is_portal_page()) {
            return;
        }

        // The printers. Both are hooked LATER in the request than `template_redirect`, which is why
        // removing them here is early enough: `wp_head` has not run, so priority 7 has not fired.
        remove_action('wp_head', 'print_emoji_detection_script', 7);
        remove_action('wp_print_styles', 'print_emoji_styles');

        // The feed/mail staticizers. They cannot affect a rendered portal page, and are removed for
        // completeness only while we are on one of our own pages — a portal page is not a feed.
        remove_filter('the_content_feed', 'wp_staticize_emoji');
        remove_filter('comment_text_rss', 'wp_staticize_emoji');

        // 🚨 THE THIRD-PARTY REQUEST, WHICH IS THE HALF THAT OUTLIVES THE LAYOUT BUG. Core adds a
        // dns-prefetch for `s.w.org` to every page. With the script gone the prefetch has nothing to
        // prefetch FOR, and leaving it would keep an outbound hint to a host we do not control on a page
        // rendering PHI ⇒ the same class card 281 refused a font CDN for.
        add_filter('wp_resource_hints', array($this, 'drop_emoji_resource_hint'), 10, 2);
    }

    /**
     * Remove wordpress.org's emoji CDN from the dns-prefetch hints.
     *
     * Matched on the HOST rather than on an exact string: core has written this hint as both
     * `//s.w.org` and `https://s.w.org` across versions, and an exact-match filter that silently stops
     * matching is worse than none — it would read as removed while still being emitted.
     */
    public function drop_emoji_resource_hint($urls, $relation_type) {
        if ('dns-prefetch' !== $relation_type || !is_array($urls)) {
            return $urls;
        }

        return array_values(array_filter($urls, function ($url) {
            $value = is_array($url) && isset($url['href']) ? $url['href'] : $url;

            if (!is_string($value)) {
                return true;
            }

            $host = parse_url(
                (strpos($value, '//') === 0 ? 'https:' . $value : $value),
                PHP_URL_HOST
            );

            return $host !== 's.w.org';
        }));
    }

    /**
     * True when the page currently being rendered is one of ours that holds an authenticated session.
     *
     * Public forms are deliberately NOT included: they are anonymous, hold no token, and are the surface
     * most likely to be embedded in a real marketing page alongside other content.
     */
    private function is_portal_page() {
        if (defined('AKASHERE_DISABLE_PORTAL_ISOLATION') && AKASHERE_DISABLE_PORTAL_ISOLATION) {
            return false;
        }

        if (is_admin() || !is_singular()) {
            return false;
        }

        // get_the_content() needs the loop, which has not started during wp_enqueue_scripts — read the
        // queried post directly instead so this is correct rather than incidentally working.
        $post = get_queried_object();

        if (!($post instanceof WP_Post)) {
            return false;
        }

        return has_shortcode($post->post_content, AKASHERE_PATIENT_PORTAL_SHORTCODE)
            || has_shortcode($post->post_content, AKASHERE_STAFF_PORTAL_SHORTCODE);
    }

    /**
     * Every handle our bundle needs, including transitive dependencies.
     *
     * The dependency walk is the load-bearing part: our script declares WordPress packages (wp-element,
     * wp-i18n, …) as dependencies, and dequeuing one of those would break the app rather than protect it.
     */
    private function allowed_handles($registry, array $seeds) {
        $allowed = array();
        $queue = $seeds;

        while (!empty($queue)) {
            $handle = array_shift($queue);

            if (isset($allowed[$handle])) {
                continue;
            }

            $allowed[$handle] = true;

            if (isset($registry->registered[$handle]) && !empty($registry->registered[$handle]->deps)) {
                foreach ($registry->registered[$handle]->deps as $dep) {
                    if (!isset($allowed[$dep])) {
                        $queue[] = $dep;
                    }
                }
            }
        }

        return $allowed;
    }

    /**
     * True when a style handle belongs to WordPress core or to the ACTIVE THEME.
     *
     * Spencer, 2026-08-11: *"If we strip plugin js then there's no reason for their css to load
     * either but we need to retain theme stylesheets for headers/footers/menus."*
     *
     * The portal renders inside the practice's own page, so their header, footer and menu are on
     * screen above and below it. Sweeping every style handle took the theme's own stylesheet and
     * `global-styles` with it, and the practice's chrome rendered UNSTYLED on the one page they
     * send patients to. Scripts are the actual threat model here — a stylesheet cannot read the
     * Cognito token out of localStorage — so styles are classified by ORIGIN instead of swept.
     *
     * Origin, not an allowlist of names, because a hardcoded list only works on the theme it was
     * written against; every customer runs a different one.
     */
    private function is_core_or_theme_style($handle, $styles) {
        if (!isset($styles->registered[$handle])) {
            return false;
        }

        $src = $styles->registered[$handle]->src;

        if (empty($src)) {
            return in_array($handle, self::CORE_STYLE_KEEP, true);
        }

        // Compare PATHS, not full URLs: src may be scheme-relative, protocol-mismatched against
        // the site URL, or already relative, and any of those breaks a naive string compare.
        $path = wp_parse_url($src, PHP_URL_PATH);

        if (!is_string($path) || $path === '') {
            $path = (string) $src;
        }

        if (strpos($path, '/wp-includes/') !== false) {
            return true;
        }

        // get_stylesheet_* is the active theme, get_template_* its parent — a child theme needs both.
        foreach (array(get_stylesheet_directory_uri(), get_template_directory_uri()) as $theme_uri) {
            $theme_path = wp_parse_url($theme_uri, PHP_URL_PATH);

            if (is_string($theme_path) && $theme_path !== '' && strpos($path, $theme_path) === 0) {
                return true;
            }
        }

        return false;
    }

    public function strip_foreign_assets() {
        if (!$this->is_portal_page()) {
            return;
        }

        $scripts = wp_scripts();
        $styles = wp_styles();

        $script_seeds = array_merge(
            array('akashere-patient-portal-script', 'akashere-staff-portal-script'),
            self::CORE_KEEP
        );
        // Seed the style closure with our own handles PLUS every core/theme style already queued,
        // so the dependency walk pulls in whatever they rely on too. Only plugin styles are left out.
        $style_seeds = array_merge(
            array('akashere-patient-portal-style', 'akashere-staff-portal-style'),
            self::CORE_KEEP,
            array_values(array_filter(
                (array) $styles->queue,
                function ($handle) use ($styles) {
                    return $this->is_core_or_theme_style($handle, $styles);
                }
            ))
        );

        $allowed_scripts = $this->allowed_handles($scripts, $script_seeds);
        $allowed_styles = $this->allowed_handles($styles, $style_seeds);

        /**
         * Add handles back when a site genuinely needs one on the portal page.
         *
         * @param string[] $handles Handle names to keep, in addition to the Akashic closure.
         */
        foreach ((array) apply_filters('akashere_portal_allowed_scripts', array()) as $handle) {
            $allowed_scripts[$handle] = true;
        }

        foreach ((array) apply_filters('akashere_portal_allowed_styles', array()) as $handle) {
            $allowed_styles[$handle] = true;
        }

        // `array_values` here is for the reader, not for correctness: PHP's foreach already iterates a
        // COPY when the array is taken by value, so wp_dequeue_* reindexing the live queue mid-loop
        // cannot skip an entry. (Verified by mutation — removing this changes no behaviour. An earlier
        // version of this comment claimed it prevented a real skip bug; that was wrong.)
        foreach (array_values((array) $scripts->queue) as $handle) {
            if (!isset($allowed_scripts[$handle])) {
                wp_dequeue_script($handle);
            }
        }

        foreach (array_values((array) $styles->queue) as $handle) {
            if (!isset($allowed_styles[$handle])) {
                wp_dequeue_style($handle);
            }
        }
    }
}
