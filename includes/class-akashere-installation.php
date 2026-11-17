<?php

defined('ABSPATH') || exit;

class AKASHERE_Installation {
    /**
     * The shape the SERVER mints when a contractor enrols a practice:
     * `contractor-enrolled:<contractorId>:<uuid>`.
     *
     * 🔻 CORRECTED 2026-08-30. This read `contractor:` and the server has never minted that. A real code
     * captured from a live enrolment is
     * `contractor-enrolled:63cfa399-62e4-460d-b9cb-cada1fc00fc1:e640b6f7-ce6e-4cc4-a840-35e4087be962`,
     * so every genuine handover was refused here as `malformed` - the one input this whole mechanism
     * exists to accept.
     *
     * ⛔ THE FIX BELONGS ON THIS SIDE, and the server says why in its own words: the prefix is
     * `CONTRACTOR_INSTALLATION_PREFIX` in `utils/contractorInstallationId.ts`, marked "Do not change it.
     * It is stored on live resources as a tag value and matched exactly; a new prefix would orphan every
     * organization already carrying the old one."
     *
     * ⚠️ AND THE TEST AGREED WITH THE BUG. `thePluginAcceptsTheInstallationCode` built its fixtures from
     * the same wrong prefix, so it exercised the real PHP against an input the product never produces
     * and passed ⇒ [[reference-tests-that-cannot-fail]]. Its fixtures are now a code observed on the
     * wire, so a drift between the two ends fails rather than agreeing with itself.
     *
     * Matching the shape is not security theatre and it is not validation of the code itself - only the
     * server can say whether a code names a real organization. It is here to separate a TYPO from a
     * handover, before anything is written. Pasting a mistyped code must change nothing, and the cheapest
     * honest way to refuse most mistakes is to notice the value could not have been minted.
     */
    const HANDOVER_CODE_PATTERN =
        '/^contractor-enrolled:[A-Za-z0-9-]{1,64}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/';

    public static function get_installation_id() {
        $installation_id = get_option('akashere_installation_id');

        if (!$installation_id) {
            $installation_id = self::generate_installation_id();

            update_option('akashere_installation_id', $installation_id);
        }

        return $installation_id;
    }

    /**
     * What an id looks like for a site nobody has claimed.
     *
     * ONE PLACE DECIDES IT, because two now need it - a fresh install, and a site that has just detached
     * from a practice. A second copy would be the thing that drifts: `has_adopted_a_code()` tells the two
     * kinds of id apart by SHAPE, so a generator that produced something else would quietly make a
     * detached site read as still attached.
     */
    private static function generate_installation_id() {
        return md5(get_site_url() . wp_generate_uuid4());
    }

    /**
     * Could this string have been minted by enrolment?
     *
     * A self-generated id is an md5 and can never match, which is what makes `has_adopted_a_code()`
     * below able to tell the two apart without storing a second flag that could drift out of step.
     */
    public static function looks_like_handover_code($code) {
        return is_string($code) && preg_match(self::HANDOVER_CODE_PATTERN, trim($code)) === 1;
    }

    /**
     * Has this site already been pointed at a practice by a handover code?
     *
     * READ OFF THE ID ITSELF, rather than a separate "attached" flag. A flag would have to be written by
     * whoever confirms the lookup succeeded, and until something does that it is a gate that can never
     * fire - the id is the only fact PHP actually holds. A locally generated md5 means nobody has handed
     * this site anything; a handover-shaped value means somebody has.
     */
    public static function has_adopted_a_code() {
        return self::looks_like_handover_code(get_option('akashere_installation_id'));
    }

    /**
     * Point this site at the practice a contractor already set up on akashic.health.
     *
     * WHY THIS EXISTS AT ALL. Enrolment mints a code, stamps it on the Organization and hands it back
     * "so the contractor can hand it to the practice" - and the plugin only ever generated its own, so
     * the code had nowhere to go. The lookup was already BY CODE, so writing the option is the whole
     * mechanism; the missing part was any way to be told.
     *
     * ⛔ NOT BY DOMAIN, and the question was asked so the answer lives here. Domains change, a staging
     * clone shares one, and a wrong code match is a typo while a wrong domain match is a disclosure.
     *
     * IT RETURNS A REASON RATHER THAN A BOOLEAN, because all three refusals need different words on the
     * screen and a caller that can only see false would have to guess which happened.
     *
     * @return string one of 'adopted' | 'malformed' | 'already-adopted' | 'unchanged'
     */
    public static function adopt_handover_code($code) {
        $code = is_string($code) ? trim($code) : '';

        if (!self::looks_like_handover_code($code)) {
            return 'malformed';
        }

        $current = get_option('akashere_installation_id');

        // Idempotent: pasting the code this site already uses is not an error, and reporting one would
        // make a double submit look like a failure.
        if ($current === $code) {
            return 'unchanged';
        }

        /*
         * THE ONE REFUSAL THAT PROTECTS SOMEBODY ELSE'S PRACTICE.
         *
         * Replacing a generated md5 is the ordinary case - that is a site nobody has claimed. Replacing a
         * code that was already adopted is different: this site is pointed at a practice, and the value
         * being pasted names a DIFFERENT one. Silently re-pointing would move a working install onto
         * another organization's record, which is the disclosure this whole mechanism is arranged to
         * avoid. -> Detaching first is a deliberate act and belongs behind its own door.
         */
        if (self::has_adopted_a_code() || is_array(get_option('akashere_wordpress_connection_pending'))
            || (is_string($current) && 0 === strpos($current, 'practice-connected:'))) {
            return 'already-adopted';
        }

        update_option('akashere_installation_id', $code);

        return 'adopted';
    }

    /**
     * Let go of the practice this site was pointed at, so it can be pointed at another one.
     *
     * THE DELIBERATE ACT THE ADOPT REFUSAL POINTS AT. `adopt_handover_code` refuses to re-point a site
     * that already holds a code, because silently moving a working install onto another organization's
     * record is the disclosure this whole mechanism is arranged to avoid. That refusal is only honest if
     * there is a separate door - otherwise a practice that pasted the wrong code once is stuck forever
     * and the only way out is editing the database.
     *
     * IT IS NEVER A SIDE EFFECT. Nothing calls this on the way to adopting; the two are separate acts and
     * a caller has to mean each one.
     *
     * WHAT IT ACTUALLY DOES, and it is smaller than it sounds: it forgets the code. The organization on
     * the server is untouched - it keeps its tag, its data and anyone already signed in - and this site
     * simply stops resolving to it. -> Detaching is not deleting, and a site detached by mistake is
     * recovered by pasting the same code again, which is why the previous value is kept.
     *
     * THE PREVIOUS CODE IS PRESERVED rather than overwritten into nothing. A code is handed over once,
     * on a screen the contractor has since navigated away from; somebody who detaches the wrong site and
     * cannot produce it again would otherwise have to go back to the agency for it.
     *
     * @return string one of 'detached' | 'not-adopted'
     */
    public static function detach_handover_code() {
        if (!self::has_adopted_a_code()) {
            // A site running its own generated md5 has nothing to let go of. Reporting success would
            // suggest something happened, and the caller would tell somebody it had.
            return 'not-adopted';
        }

        update_option('akashere_installation_id_previous', get_option('akashere_installation_id'));

        /*
         * OVERWRITTEN, NEVER DELETED, AND THE DISTINCTION IS ENFORCED RATHER THAN PREFERRED.
         *
         * `uninstallingDoesNotDisconnectThePractice` names `akashere_installation_id` as one of the
         * things a practice cannot get back and asserts that NO php file deletes it, anywhere - because
         * losing it on uninstall means the plugin mints a fresh id, matches nothing, and offers to create
         * a SECOND organization beside the real one.
         *
         * -> This produces that same unclaimed state ON PURPOSE, which is the whole feature. Writing a
         * fresh id rather than removing the option gets there without putting a `delete_option` for this
         * key into the codebase at all, so the guard keeps meaning what it says and uninstall still
         * cannot do this by accident. My first version deleted it and that guard caught it.
         */
        update_option('akashere_installation_id', self::generate_installation_id());

        return 'detached';
    }

    /**
     * The code this site held before it was last detached, if it ever was.
     *
     * Exists so a screen can offer it back. Detaching the wrong site is recoverable only if the value is
     * still somewhere, and the person who did it is the least likely to have kept a copy.
     */
    public static function previously_adopted_code() {
        $previous = get_option('akashere_installation_id_previous');

        return self::looks_like_handover_code($previous) ? $previous : null;
    }
}
