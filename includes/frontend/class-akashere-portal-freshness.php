<?php

/**
 * CARD 654 — a portal page must never be served from a cache, because the HTML is what names the bundle.
 *
 * 📏 MEASURED, NOT REASONED FROM DOCUMENTATION. For about an hour after a deploy the mount ran the
 * PREVIOUS bundle while the current one sat correctly on disk:
 *
 *     deployed  build/main.tsx.asset.php   'version' => '6b660a6f11b754585709'
 *     the page's script tag                ?ver=207f15dd89ade78dd41c     <- the previous version
 *
 * Two shipped features were absent from the screen while present in the file, and both were nearly filed
 * as product defects.
 *
 * 🔑 THE VERSIONING MECHANISM WAS NEVER BROKEN, and that is the whole point of this class. `?ver=` is
 * derived from bundle content by wp-scripts and read back by `class-akashere-assets.php`; it changed
 * exactly as designed. **The stale thing was the HTML that carried it.** A cached document names the old
 * URL, and the browser then serves that URL from its own cache entirely legitimately — nothing is
 * misbehaving, and there is no visible symptom telling anyone to hard-reload.
 * ⇒ Cache-busting the DOCUMENT fixed it immediately (`decodedBodySize` 4,204,398 — the current bundle,
 * downloaded rather than a 304).
 *
 * ── WHY THIS IS A SEPARATE CLASS FROM AKASHERE_Portal_Isolation ────────────────────────────────────────
 *
 * ⛔ It would have been shorter to reuse that class's `is_portal_page()`. It is deliberately not reused:
 * that check returns false when `AKASHERE_DISABLE_PORTAL_ISOLATION` is set, and that constant is a
 * customer's opt-out of us touching their THEME'S STYLES. ⭐ Somebody who wants their own CSS left alone
 * has not asked to keep running last week's JavaScript. **Freshness is not isolation, and coupling them
 * would hide a correctness guarantee behind a cosmetic preference.**
 *
 * ── SCOPE ─────────────────────────────────────────────────────────────────────────────────────────────
 *
 * ⛔ PORTAL PAGES ONLY. Making a practice's whole site uncacheable to protect our two pages would be a
 * performance change to somebody else's website, and the same overreach the isolation class already
 * declines to commit. Everything without our shortcode is untouched.
 */
class AKASHERE_Portal_Freshness {

    public function __construct() {
        /*
         * `template_redirect` for two reasons, and both matter.
         *
         * Headers must go out before ANY output, and this fires well before `wp_head`. And the queried
         * object is already resolved by now, so the shortcode test below answers correctly — during
         * `wp_enqueue_scripts` the loop has not started and it would not.
         *
         * Priority 0: page-cache plugins decide early, so DONOTCACHEPAGE has to be defined before they
         * look at it rather than after.
         */
        add_action('template_redirect', array($this, 'keep_portal_pages_fresh'), 0);
    }

    public function keep_portal_pages_fresh() {
        if (!$this->is_portal_page()) {
            return;
        }

        /*
         * Two mechanisms because there are two caches, and neither one covers the other.
         *
         * `nocache_headers()` is core's own set (Cache-Control: no-cache, must-revalidate, max-age=0 plus
         * Expires) and speaks to the BROWSER and any intermediary. It is used rather than a hand-rolled
         * header so we inherit whatever core decides correct looks like, including the `Expires` value.
         *
         * `DONOTCACHEPAGE` is the de-facto constant every major page cache honours — WP Super Cache,
         * W3 Total Cache, LiteSpeed, WP Rocket. Those write a static copy on the SERVER, which never
         * reaches the code that sends headers, so the headers alone would not stop them.
         *
         * ⚠️ Neither can do anything about a CDN in front of WordPress that ignores origin headers. That
         * is outside the plugin, and it is the residual risk this leaves.
         */
        nocache_headers();

        if (!defined('DONOTCACHEPAGE')) {
            define('DONOTCACHEPAGE', true);
        }
    }

    /**
     * A page that mounts either portal.
     *
     * Deliberately the same shortcode test the isolation class makes, MINUS its opt-out constant — see the
     * class header for why that difference is the point rather than an oversight.
     */
    private function is_portal_page() {
        if (is_admin() || !is_singular()) {
            return false;
        }

        // The queried post is read directly rather than through the loop, which has not started here.
        $post = get_queried_object();

        if (!($post instanceof WP_Post)) {
            return false;
        }

        return has_shortcode($post->post_content, AKASHERE_PATIENT_PORTAL_SHORTCODE)
            || has_shortcode($post->post_content, AKASHERE_STAFF_PORTAL_SHORTCODE);
    }
}
