<?php

defined('ABSPATH') || exit;

/**
 * Reclaims the vertical space the host page template spends above the portal — but ONLY for a visitor
 * who is signed in.
 *
 * THE RULE THIS IMPLEMENTS (card 251, design-direction §1b/§1c — Spencer's decision)
 * ---------------------------------------------------------------------------------
 * The frame keys off AUTHENTICATION STATE, not off which page you are on:
 *   - LOGGED OUT (login, register, forgot password) → the practice's REAL header and menu. This is a
 *     public page on their website, and signing out must hand the visitor back to it. Nothing here runs.
 *   - LOGGED IN → this is the app. The space the template spends on decoration is ours to take.
 *
 * WHAT IS MEASURED, so nobody has to re-derive it (1024x768, Twenty Twenty-Five, 2026-08-13)
 * ------------------------------------------------------------------------------------------
 *   278px sat above the app — 36.2% of a point-of-care tablet's viewport.
 *     69px  the theme's own header      <- THEIRS. Not touched here. See the note at the bottom.
 *     49px  a duplicate page title      <- ours to remove: the app prints its own heading (finding P3)
 *    159px  ancestor margin and padding <- ours to remove: pure decoration around a single shortcode
 *   Applying only the two "ours" lines took it to 69px. 209px reclaimed, 36.2% -> 9%.
 *
 * WHY :has() RATHER THAN A JAVASCRIPT ANCESTOR WALK
 * -------------------------------------------------
 * `*:has(#our-root)` selects exactly the chain of elements that CONTAIN our root, whatever a given
 * theme happens to call them. That gives the theme-agnostic property the design asked for — we key on
 * OUR POSITION in the document, never on someone's class names, so it adapts to a theme it has never
 * seen. Verified live: it matched html, body, and the four wrappers between them, and no SIBLING of
 * our root was touched.
 *
 * 🚨 AND IT MUST BE CSS, NOT JS. Doing this walk in JavaScript means the theme's spacing paints first
 * and then collapses — a visible reflow on every load. Printed into <head> server-side, the page is
 * never laid out the wrong way at all. That is the same reason the auth hint is a cookie: the decision
 * has to be available before the first byte of markup.
 *
 * ⛔ SAFE ONLY BECAUSE PORTAL PAGES HOLD NOTHING ELSE. A portal page is a dedicated page containing our
 * shortcode, so there is no sibling content whose layout this could disturb. If that ever stops being
 * true, this rule must become narrower — it is scoped by is_portal_page(), not by good luck.
 */
class AKASHERE_Portal_Frame {

    /**
     * The auth-hint cookie written by the client (see src/utils/authHintCookie.ts).
     *
     * 🔒 PRESENTATION ONLY. It carries the single character "1" — no token, no identity, no org, no
     * PHI. It says "a session most likely exists", which is all a frame decision needs.
     * ⛔ NEVER treat it as authorisation. Forging it buys a differently-shaped empty page; every real
     * authorisation still happens at the API against a real token.
     */
    const AUTH_HINT_COOKIE = 'akashere_authed';

    /**
     * The class every frame rule is gated on — card 316.
     *
     * 🔻 THE CSS USED TO BE PRINTED ONLY WHEN THE COOKIE SAID SO, which made the whole decision a
     * one-shot guess taken before the browser had done anything. There was no way back from a wrong
     * answer: signing in without a reload left the theme's header on screen because nothing re-ran, and
     * a missing or stale cookie left it there through a FULL RELOAD too.
     *
     * ⭐ Now the CSS is always printed on a portal page and gated on this class, which this file still
     * stamps server-side when the cookie says so — so the cookie keeps its entire original job of
     * preventing a chrome FLASH before first paint, while the app can correct either direction
     * instantly. See src/utils/authHintCookie.ts.
     */
    const AUTH_FRAME_CLASS = 'akashere-authed';

    public function __construct() {
        // Late, so the theme has printed its own styles first and ours wins on order as well as on
        // !important. wp_head at 99 also runs before the block template renders its markup.
        add_action('wp_head', array($this, 'print_frame_styles'), 99);
        add_filter('body_class', array($this, 'add_auth_frame_class'));
    }

    /**
     * Print the rules at all? Only a question of whether this is our page — ⛔ NOT of auth state any
     * more. Inert CSS costs nothing; a decision the client cannot revisit cost this card.
     */
    private function should_reclaim() {
        if (defined('AKASHERE_DISABLE_PORTAL_FRAME') && AKASHERE_DISABLE_PORTAL_FRAME) {
            return false;
        }

        return $this->is_portal_page();
    }

    /** The pre-paint half: stamped from the cookie so a signed-in load never flashes the theme chrome. */
    public function add_auth_frame_class($classes) {
        if ($this->should_reclaim() && $this->looks_signed_in()) {
            $classes[] = self::AUTH_FRAME_CLASS;
        }

        return $classes;
    }

    private function looks_signed_in() {
        return isset($_COOKIE[self::AUTH_HINT_COOKIE]) && '1' === $_COOKIE[self::AUTH_HINT_COOKIE];
    }

    /**
     * Mirrors AKASHERE_Portal_Isolation::is_portal_page(). Duplicated deliberately rather than shared:
     * that class's copy is a private detail of the ASSET policy and answers "should we strip scripts
     * here", which is a security question. This one answers "is this the app's own page", which is a
     * layout question. Coupling them would mean a change to one silently re-scopes the other.
     */
    private function is_portal_page() {
        if (is_admin() || !is_singular()) {
            return false;
        }

        $post = get_queried_object();

        if (!($post instanceof WP_Post)) {
            return false;
        }

        return has_shortcode($post->post_content, AKASHERE_PATIENT_PORTAL_SHORTCODE)
            || has_shortcode($post->post_content, AKASHERE_STAFF_PORTAL_SHORTCODE);
    }

    public function print_frame_styles() {
        if (!$this->should_reclaim()) {
            return;
        }

        $root = 'akashic-health-records-patient-portal-root';

        // margin-block/padding-block rather than the four longhands: the shorthand cannot be partially
        // overridden by a leftover longhand from the theme.
        //
        // 🔻 IT NOW TAKES THE HORIZONTAL SPACING TOO, and the reason the old note gave for leaving it —
        // "what keeps the app aligned with the rest of the site" — stopped being true three rules below
        // this one. On a signed-in portal page we already hide the theme's header, its footer and its
        // page title: there is no rest of the site on screen to align with.
        //
        // 📏 MEASURED ON A PHONE, which is where it stopped being cosmetic. At a 390px viewport the app
        // root was 315px wide and inset 30px, because Twenty Twenty-Five puts 30px of padding on
        // `entry-content`, on the block group above it and on `main`. ⇒ We lost 60px — 19% of the
        // screen — before any of our own layout ran, and every mockup is drawn against the full 390.
        // The patient header could not fit its own contents in what was left.
        //
        // 🚨 BOTH SIDES OF THE PAIR, OR IT IS WORSE THAN LEAVING IT. Those wrappers are the block
        // theme's full-bleed idiom: `padding-inline: 30px` with `margin-inline: -30px` cancelling it.
        // Zeroing only the padding leaves the negative margin pulling the app 30px off the left edge
        // and overflowing the right. ⛔ Do not split these two declarations.
        //
        // ⭐ The app root itself is untouched: `*:has(#root)` matches ANCESTORS of the root, never the
        // root, so the portal's own gutters are still the portal's business.
        // 🚨 EVERY RULE IS GATED ON THE CLASS, and the three-part first selector is not redundancy:
        // `*:has(#root)` matched html and body as well as the wrappers between them, and a descendant
        // combinator under `body.<class>` would silently drop those two. The 159px of ancestor spacing
        // this reclaims lives in that chain.
        // 🔻 THE GATE IS THE PORTAL PAGE, NOT THE SESSION — and that is a reversal of this file's
        // original rule, so it is worth saying why rather than leaving a reader to wonder.
        //
        // It used to be `body.akashere-authed`, on the reasoning that logged OUT you are on the
        // practice's website and should keep their header and menu. That reasoning had a consequence
        // nobody had stated: the ONE screen an unauthenticated stranger can reach — the sign-in — was
        // the one screen still wearing the host site's chrome. Everything behind the login was clean and
        // the shop window was not.
        //
        // 📏 Walked signed out on the patient portal: the theme's menu sat directly above the sign-in
        // card, listing the site's other pages including three ZZTEST fixture pages BY NAME. On a
        // practice's own site that is whatever they happen to have — a draft page, an unfinished blog —
        // printed above the box where their patients type an email address.
        //
        // ⭐ A sign-in screen is as much the portal as the dashboard is. The frame already knew HOW to
        // strip the chrome; it was asking the wrong question about WHEN.
        //
        // 🚨 IT IS STILL NOT GLOBAL, AND THAT IS CONTROL ③. Every selector below requires the portal
        // ROOT to be present (`:has(#$root)`), and this whole block only prints on a portal page at all
        // — so the practice's own pages keep their menu, which they need. The scope narrowed from "a
        // portal page while signed in" to "a portal page", never to "the site".
        //
        // 📌 `AUTH_FRAME_CLASS` is still stamped, and still worth stamping: it is the pre-paint hint
        // that stops a chrome flash, and the app still corrects it either way. Nothing below reads it
        // any more, but a rule that needs to distinguish the two states in future has it ready.
        $gate = 'body';

        $css = sprintf(
            'html:has(%2$s #%1$s),%2$s:has(#%1$s),%2$s *:has(#%1$s)'
            . '{margin-block:0!important;padding-block:0!important'
            . ';margin-inline:0!important;padding-inline:0!important}'
            // The duplicate heading. Our app renders its own <h1>; the template printing a second one
            // is both 49px of waste and a real heading-structure defect (findings P3, B2, B10).
            . '%2$s .wp-site-blocks :is(h1.wp-block-post-title,.entry-title):has(~ * #%1$s),'
            . '%2$s:has(#%1$s) h1.wp-block-post-title,'
            . '%2$s:has(#%1$s) .entry-title{display:none!important}'
            // The theme's own header. Signed in, this is the APP, and the app renders its own header
            // (PortalFrameHeader) carrying the practice's logo. Leaving both would give a signed-in
            // patient two headers and — on a phone — the two-hamburger collision the auth-state rule
            // exists to dissolve.
            //
            // 🚨 `:not([data-akashic-frame])` IS LOAD-BEARING. Ours is a <header> too, so a bare
            // `header{display:none}` hides it as well and the portal ends up with no header at all.
            //
            // ⚠️ HONEST LIMIT: this is display:none, which is VISUAL suppression. It does remove the
            // element from the accessibility tree and from tab order — so it is not merely cosmetic —
            // but the markup is still delivered and theme JS can still act on it. §1c item 18 asks for
            // MARKUP suppression, and that remains to do: it differs for block vs classic themes and
            // needs its own prototype. This closes the double-header now without pretending to be that.
            . '%2$s:has(#%1$s) header:not([data-akashic-frame]){display:none!important}'
            // The theme's FOOTER, card 358. The header rule above shipped without one, so a signed-in
            // patient got 426px of the practice's marketing navigation — Blog, About, FAQs, Authors,
            // Events, Shop, Patterns, Themes — sitting under their own chart, every link leading OUT of
            // the app. Measured at 1440x900: viewport 900, our header 46, the shell 900, the footer 426,
            // document 1392. That is 492px of scroll on EVERY signed-in page, of which this is 426.
            //
            // 🚨 IT IS ALSO WHY A BOARD THAT CAPS ITSELF PERFECTLY STILL SCROLLS. The receptionist
            // redesign's headline invariant is "the page never scrolls"; nothing inside the app overflows
            // its own box (measured, zero elements), and the page scrolled anyway. Left unfixed, that
            // reads as the fault of whichever page you happen to be looking at.
            //
            // ⚠️ `:not([data-akashic-frame])` mirrors the header rule deliberately even though the app
            // renders NO <footer> of its own today (checked). The day it does, this rule already knows to
            // leave it alone — and a future reader sees one symmetric pair rather than two rules with an
            // unexplained difference between them.
            . '%2$s:has(#%1$s) footer:not([data-akashic-frame]){display:none!important}',
            esc_attr($root),
            $gate
        );

        printf(
            "<style id='akashere-portal-frame'>%s</style>\n",
            $css // phpcs:ignore WordPress.Security.EscapeOutput -- composed above from a literal template and an esc_attr'd id.
        );
    }
}
