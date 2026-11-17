<?php

defined('ABSPATH') || exit;

/**
 * The door the handover code comes through.
 *
 * Enrolment mints `contractor-enrolled:<contractorId>:<uuid>`, stamps it on the Organization and hands it to the
 * contractor to pass on. The lookup was already BY CODE, so `AKASHERE_Installation::adopt_handover_code`
 * is the whole mechanism - what was missing was any way for a human to supply one. This is that way.
 *
 * ADMIN-ONLY, AND THE CAPABILITY IS THE PRACTICE-DEFINING ONE
 *
 * `manage_options` rather than `edit_pages`: pointing this site at a healthcare organization decides
 * whose patient records appear on it. That is a site-owner act, not an editor's, and it is a stricter
 * capability than the portal-page routes beside it deliberately.
 *
 * THE NONCE IS SHARED WITH THE OTHER ADMIN ROUTES, and that is not laziness
 *
 * `akashere_portal_pages` is already localized to this mount as `wpNonce`. A second nonce would need a
 * second value threaded to the client, and the two would drift - one refreshed, one stale - which
 * surfaces as an intermittent 403 nobody can reproduce.
 */
class AKASHERE_Installation_Code {
    public function __construct() {
        add_action('wp_ajax_akashere_adopt_installation_code', array($this, 'adopt'));
        add_action('wp_ajax_akashere_detach_installation_code', array($this, 'detach'));
    }

    public function adopt() {
        check_ajax_referer('akashere_portal_pages');

        if (!current_user_can('manage_options')) {
            wp_send_json_error('insufficient_permissions', 403);
        }

        $code = isset($_POST['code']) ? sanitize_text_field(wp_unslash($_POST['code'])) : '';
        $result = AKASHERE_Installation::adopt_handover_code($code);

        if ('adopted' === $result || 'unchanged' === $result) {
            wp_send_json_success(array('result' => $result));
        }

        /*
         * A REFUSAL IS A 409, NOT A 400, AND THE DIFFERENCE IS WHAT THE SCREEN SAYS NEXT.
         *
         * `malformed` is the caller's mistake and 400 is right for it. `already-adopted` is not: the
         * request is well formed and the code may be perfectly valid - it is the SITE that is not in a
         * state where it can be accepted, because it already points at a practice. Telling somebody to
         * check for a typo when the real answer is "this site already belongs to somebody" sends them
         * looking in the wrong place.
         */
        wp_send_json_error($result, 'already-adopted' === $result ? 409 : 400);
    }

    /**
     * The other half of the refusal above.
     *
     * `adopt` refuses to re-point a site that already holds a code, because doing it silently would move
     * a working install onto another organization's record. That refusal is only honest if there is a way
     * to let go on purpose - otherwise a practice that pasted the wrong code once has no route back that
     * does not involve the database.
     *
     * ITS OWN ACTION, NOT A FLAG ON `adopt`. A caller has to name this one, so re-pointing can never
     * happen as a side effect of a single request somebody thought was an adopt.
     *
     * SAME CAPABILITY AND SAME NONCE, for the same reasons the adopt door states: deciding which practice
     * a site belongs to is a site-owner act, and a second nonce would drift out of step with the first.
     */
    public function detach() {
        check_ajax_referer('akashere_portal_pages');

        if (!current_user_can('manage_options')) {
            wp_send_json_error('insufficient_permissions', 403);
        }

        $result = AKASHERE_Installation::detach_handover_code();

        if ('detached' === $result) {
            // The code is handed back so the screen can offer it again. Somebody who detaches the wrong
            // site is the least likely person to still have it, and it was shown once on a console they
            // have since navigated away from.
            wp_send_json_success(array(
                'result' => $result,
                'previous' => AKASHERE_Installation::previously_adopted_code(),
            ));
        }

        /*
         * 409 rather than 400, on the same reasoning as the adopt refusal: nothing is wrong with the
         * request. The SITE is not in a state where there is anything to detach - it is running its own
         * generated id and belongs to nobody - and telling somebody to check what they sent would send
         * them looking for a mistake they did not make.
         */
        wp_send_json_error($result, 409);
    }
}
