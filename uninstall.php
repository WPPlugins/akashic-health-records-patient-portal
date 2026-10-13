<?php
/**
 * 🔌 CARD 519 — THIS FILE DELETES NOTHING, AND THAT IS THE DECISION IT EXISTS TO RECORD.
 *
 * 🚨 READ THIS BEFORE ADDING CLEANUP HERE. Every WordPress plugin guide tells you an uninstall routine
 * should tidy up after itself, and doing that here would **delete a practice's connection to their own
 * organization** — while looking like good hygiene in the diff. This file sits in the exact place that
 * mistake gets made, so the decision is found before it is made rather than after.
 *
 * 🗣️ Spencer, 2026-08-18: *"ensure an org that uninstalls/reinstalls the plugin doesn't lose anything and
 * everything continues running as expected."*
 *
 * ⭐ IT ALREADY BEHAVED CORRECTLY — BY ACCIDENT. Before this file existed there was no uninstall hook at
 * all, so WordPress removed the plugin's FILES and left every row in `wp_options` untouched, and
 * reinstalling reconnected the practice exactly as before. **An absent hook and a deliberately-absent hook
 * look identical**, which is precisely what made it fragile: nothing recorded that the behaviour was
 * wanted, so the first well-meaning cleanup commit would have looked like an improvement.
 *
 * ── WHAT IS KEPT, AND WHY EACH ONE IS NOT DISPOSABLE ────────────────────────────────────────────────
 *
 * · `akashere_installation_id` — 🔴 THE PRACTICE'S LINK TO THEIR ORGANIZATION. The server finds an
 *   Organization by matching this against a tag on the resource. Delete it and the plugin mints a fresh
 *   one on the next page load, which matches nothing ⇒ the practice is shown the FIRST-TIME SETUP flow and
 *   invited to create a SECOND organization beside the real one, with no path back.
 *
 * · `akashere_public_forms` — 🔴 PUBLISHED FORMS **AND THEIR MINT SECRETS**. The mint secret is the
 *   credential the anonymous public-form flow uses, and the server side still believes in it. Losing it is
 *   not "reconfigure a setting", it is losing a live credential while its counterpart stays valid.
 *
 * · the created **page IDs** — 🟠 the pages the portal and form shortcodes live on. Deleting them orphans
 *   real published pages on the practice's public website.
 *
 * · `akashere_api_base` — 🟠 which environment this install talks to. Recoverable, but silently WRONG if
 *   it falls back to a default, which is worse than missing.
 *
 * ── ⛔ AND WHAT THIS FILE MUST NEVER BECOME ──────────────────────────────────────────────────────────
 *
 * ⛔ Not an "uninstall also removes your data" option. A checkbox does not make the outcome recoverable,
 *    and the person clicking Delete is often not the person who owns the account.
 * ⛔ Not a partial cleanup that keeps "just the important ones". The four above ARE the whole set; there is
 *    nothing else the plugin stores, so a selective version has nothing to select.
 *
 * ── ⚠️ WHAT UNINSTALLING IS *NOT* A DEFENCE AGAINST, stated so nobody assumes it is ─────────────────
 *
 * A DUPLICATED SITE. A staging copy cloned from production carries the SAME `akashere_installation_id`,
 * because it is a database row like any other ⇒ two WordPress installs resolve to ONE organization, and the
 * clone writes to the real practice's live records. Nothing here prevents that and nothing here could:
 * the id is not a secret — the plugin publishes it into the page for the app to read — so it identifies an
 * installation and never authorizes one.
 *
 * @package akashic-health-records-patient-portal
 */

// The constant WordPress defines when it runs this file. Anything else calling it is not an uninstall.
defined('WP_UNINSTALL_PLUGIN') || exit;

/*
 * 🔒 DELIBERATELY EMPTY.
 *
 * Deleting the plugin removes its files. The practice's organization link, their published forms and the
 * credentials behind them survive, so reinstalling reconnects them to the same organization with the same
 * pages and the same live forms.
 *
 * ⚠️ Deleting the plugin therefore does NOT reset a site for testing. A genuinely new site has none of
 * these options and gets the first-time setup flow on its own — which is the property that keeps one site
 * from inheriting another's organization, and the reason "clean up on uninstall" is not a shortcut to it.
 */
