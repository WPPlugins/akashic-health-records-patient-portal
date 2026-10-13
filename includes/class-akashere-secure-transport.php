<?php

/**
 * The app refuses to run over http. Card 348 — Spencer, 2026-08-15.
 *
 * > "https needs to be forced in this app... for the entire app, not just telehealth. Our current hipaa
 * > forms plugin does a check on this and won't let anything work at all under http and gives the
 * > wordpress admin a warning message about this in the hipaa forms dashboard."
 *
 * THIS IS A COMPLIANCE FAILURE, NOT A BROKEN FEATURE. The portal serves PHI — charts, messages,
 * appointments, invoices — and over http it serves all of it in CLEAR TEXT, with the session token
 * travelling the same way. Before this file the plugin had nothing at all: no `is_ssl`, no `force_ssl`,
 * no `$_SERVER['HTTPS']`, and no client-side `isSecureContext` guard anywhere.
 *
 * THE TELEHEALTH BREAKAGE WAS THE LEAST OF IT, and it is also the only reason anyone noticed. Camera and
 * microphone are secure-context-only, so video failed loudly; EVERYTHING ELSE WORKS PERFECTLY OVER HTTP,
 * which is exactly why an insecure install could serve records for months in silence.
 *
 * SERVER-SIDE AND BEFORE THE APP RENDERS, deliberately. A client-side check is too late by definition:
 * by the time JavaScript runs, the origin is already insecure and the PHI is already on the wire.
 *
 * @package akashic-health-records-patient-portal
 */

defined('ABSPATH') || exit;

final class AKASHERE_Secure_Transport {

    /**
     * Is this request being served over a context a browser considers trustworthy?
     *
     * THE ONE THING TO GET RIGHT, OR THIS BREAKS EVERY DEV LOOP: `localhost` IS a secure context by
     * definition, and a `.local` host over plain http is NOT. This is not a convenience exception for
     * developers — it is the SAME rule the browser itself applies (the "potentially trustworthy origin"
     * definition), which is why `isSecureContext` is true on http://localhost and false on
     * http://mysite.local. A naive `is_ssl()` gate would lock out local development while ALSO being
     * wrong about what the browser had already decided.
     *
     * The hostname list is therefore a loopback test, not a hostname allowlist: a real deployment can
     * never match it, because a practice's site is never served from the visitor's own machine.
     *
     * @return bool
     */
    public static function is_secure_context() {
        if (is_ssl()) {
            return true;
        }

        $host = isset($_SERVER['HTTP_HOST']) ? wp_unslash($_SERVER['HTTP_HOST']) : '';

        return self::is_loopback_host($host);
    }

    /**
     * The loopback half of the "potentially trustworthy origin" rule, shared by the request check above
     * and the configured-URL check below so the two can never disagree about what counts as secure.
     *
     * @param string $host
     * @return bool
     */
    private static function is_loopback_host($host) {
        // Strip the port: `localhost:8080` is as trustworthy as `localhost`.
        $host = strtolower(preg_replace('/:\d+$/', '', trim((string) $host)));

        return in_array($host, array('localhost', '127.0.0.1', '::1', '[::1]'), true);
    }

    /**
     * Is a CONFIGURED URL one a browser will treat as secure?
     *
     * 🚨 THIS IS A DIFFERENT QUESTION FROM `is_secure_context()`, AND THAT IS THE WHOLE POINT OF IT.
     * `is_secure_context()` asks about THE REQUEST IN FRONT OF US. A practice whose site answers on BOTH
     * schemes — the common case, because almost nobody configures the redirect — passes that check
     * whenever the admin happens to have typed https, while every link WordPress generates for a patient
     * still says http. The portal is then dark for patients and green for the person setting it up.
     *
     * @param string $url
     * @return bool
     */
    public static function is_trustworthy_url($url) {
        $url = trim((string) $url);
        if ('' === $url) {
            return false;
        }

        $scheme = strtolower((string) wp_parse_url($url, PHP_URL_SCHEME));
        if ('https' === $scheme) {
            return true;
        }

        // Same reasoning as the request check: a loopback URL is trustworthy to the browser AND can
        // never be a real deployment, because a practice's site is not served from the visitor's machine.
        return self::is_loopback_host((string) wp_parse_url($url, PHP_URL_HOST));
    }

    /**
     * How the site's own addresses are configured, for the onboarding checklist.
     *
     * 🚨 `get_option`, NEVER `home_url()`/`site_url()`, AND THE CHECK IS VACUOUS THE MOMENT ANYONE
     * "TIDIES" THAT. `get_home_url()` contains `if ( is_ssl() ) { $scheme = 'https'; }` — it rewrites the
     * stored value to match the CURRENT REQUEST. So on the https request an admin is always making when
     * they see onboarding, `home_url()` returns https no matter what the practice has configured, and
     * this step would report a pass for every site on earth. The raw option is the only thing that
     * carries the practice's actual setting.
     *
     * ⛔ Returns booleans only — never the URLs. Nothing downstream needs them, and the checklist copy
     * names the SETTING rather than echoing a value.
     *
     * @return array
     */
    public static function site_transport() {
        return array(
            // "Site Address" — what WordPress builds patient-facing links from.
            'homeSecure' => self::is_trustworthy_url(get_option('home')),
            // "WordPress Address" — where wp-admin and the login form live.
            'siteUrlSecure' => self::is_trustworthy_url(get_option('siteurl')),
        );
    }

    public function __construct() {
        add_action('admin_notices', array($this, 'render_admin_notice'));
    }

    /**
     * What a visitor sees where the portal would have been.
     *
     * IT SAYS WHAT IS WRONG AND WHO CAN FIX IT, and it names neither a setting nor a workaround. A
     * patient cannot do anything about this, so the copy must not read as an instruction to them — it
     * exists so the page is not blank and so whoever reports it says something useful to the practice.
     *
     * NO PHI, NO SESSION, NO APP. Returning this string INSTEAD of the mount is the whole gate: nothing
     * is enqueued, no token is read, and the React app never starts.
     *
     * @return string
     */
    public static function insecure_notice_html() {
        return '<div class="akashere-insecure-transport" role="alert" style="padding:1rem;border:1px solid #b32d2e;border-radius:.5rem;background:#fcf0f1;color:#3c434a;">'
            . '<p style="margin:0 0 .5rem;font-weight:600;">This page is not available over an insecure connection.</p>'
            . '<p style="margin:0;">Health records are only served over a secure (https) connection. Please contact the practice and let them know their website is not using https.</p>'
            . '</div>';
    }

    /**
     * What the practice's own admin sees where the app would have been.
     *
     * A SEPARATE STRING FROM `insecure_notice_html()`, AND NOT DUPLICATION. That one is written for a
     * VISITOR — "please contact the practice and let them know" — which is exactly wrong here, because
     * in wp-admin the reader IS the practice. Handing an admin a message telling them to contact
     * themselves reads as a broken page rather than an instruction.
     *
     * IT MUST NOT BE AN EMPTY PAGE EITHER. An admin who opens the menu and finds nothing has no way to
     * tell a gate from a crash, and the plugin's own settings become unreachable with no explanation.
     * The red banner at the top of every admin screen already says what is wrong; this says why THIS
     * screen is empty and repeats the one action that fixes it, because the two are read together.
     *
     * NO PHI, NO SESSION, NO APP — the same contract as the visitor notice: returning this INSTEAD of
     * the mount is the gate, and the React app never starts.
     *
     * @return string
     */
    public static function insecure_admin_page_html() {
        return '<div class="wrap"><div class="notice notice-error" role="alert" style="padding:1rem;">'
            . '<p style="margin:0 0 .5rem;font-weight:600;">'
            . esc_html__('Organization setup is unavailable until this site uses https.', 'akashic-health-records-patient-portal')
            . '</p><p style="margin:0;">'
            . esc_html__('This screen collects your practice’s details and creates your first administrator account, so it will not load over an insecure connection. Install an SSL certificate and set your WordPress Address and Site Address to https, then reload this page.', 'akashic-health-records-patient-portal')
            . '</p></div></div>';
    }

    /**
     * The warning in wp-admin — the HIPAA Forms behaviour, ported.
     *
     * IT REACHES THE ONE PERSON WHO CAN ACTUALLY FIX IT, which no in-portal message does. A patient
     * seeing "this site is insecure" can do nothing; the practice's WordPress admin — or the web person
     * they forward it to — can.
     *
     * Shown on EVERY admin screen rather than only ours, on purpose: an admin who never opens the
     * Akashic menu is exactly the one who would not otherwise learn that their patient portal is dark.
     */
    public function render_admin_notice() {
        if (self::is_secure_context()) {
            return;
        }

        if (!current_user_can('manage_options')) {
            return;
        }

        echo '<div class="notice notice-error"><p><strong>'
            . esc_html__('Akashic Health Records is disabled: this site is not using https.', 'akashic-health-records-patient-portal')
            . '</strong></p><p>'
            . esc_html__('The patient and staff portals serve protected health information, so they will not load over an insecure connection. Install an SSL certificate and set your WordPress Address and Site Address to https to restore them.', 'akashic-health-records-patient-portal')
            . '</p></div>';
    }
}
