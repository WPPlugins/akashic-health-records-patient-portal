import plugin from "tailwindcss/plugin";

/**
 * Card 598 — the enter/exit utilities every Radix overlay in this app asks for, and which nothing was
 * generating.
 *
 * 🔴 THE CAUSE IS THE SAME v4-IN-A-v3-PROJECT TRAP THE `darkMode` NOTE BELOW DESCRIBES. `tw-animate-css`
 * is installed and is **Tailwind v4 only** — it is authored in `@theme inline` / `@utility` / `@property`
 * / `--value()`, none of which v3 understands. So `animate-in`, `fade-in-0`, `zoom-in-95` and the
 * slide-ins resolved to **nothing at all**, and every dialog, popover, dropdown and tooltip appeared and
 * vanished with no transition.
 *
 * ⚖️ WHY THIS IS HAND-ROLLED RATHER THAN `tailwindcss-animate`, and it is a smaller call than the card
 * assumed: the app uses **ten** utilities in total — `animate-in`/`animate-out`, `fade-in-0`/`fade-out-0`,
 * `zoom-in-95`/`zoom-out-95` and four `slide-in-from-*-2`. That is a handful of keyframes, not a library,
 * and it avoids a dependency add that would have to be coordinated across every session's worktree.
 * ⛔ It is deliberately NOT a general implementation: there is no `spin`, no `duration-*` variants, no
 * arbitrary values. ▶️ If a component ever needs one, ADD IT HERE rather than reaching for the package —
 * and if the list ever grows past a screenful, that is the signal to reconsider the dependency.
 *
 * 🚨 THIS CHANGES WHEN RADIX UNMOUNTS. `Presence` keeps a closing element mounted while
 * `getComputedStyle(...).animationName !== 'none'`, waiting for `animationend`. With no CSS these
 * elements unmounted instantly; now the exit animation actually runs first. That is the intended
 * behaviour and it is why the utilities matter beyond looks — but it means anything asserting on
 * immediate removal is now asserting on a race.
 * ⚠️ And for whoever browser-tests this: animations may sit frozen at their pre-enter frame in an
 * automated browser exactly as transitions do ⇒ [[reference-frozen-transitions-hide-a-working-toast]].
 * **A dialog measured at `opacity: 0` there is not necessarily a broken dialog.**
 */
const enterExitAnimations = plugin(({ addUtilities, matchUtilities }) => {
    addUtilities({
        "@keyframes akashic-enter": {
            from: {
                opacity: "var(--tw-enter-opacity, 1)",
                transform:
                    "translate3d(var(--tw-enter-translate-x, 0), var(--tw-enter-translate-y, 0), 0)"
                    + " scale3d(var(--tw-enter-scale, 1), var(--tw-enter-scale, 1), 1)",
            },
        },
        "@keyframes akashic-exit": {
            to: {
                opacity: "var(--tw-exit-opacity, 1)",
                transform:
                    "translate3d(var(--tw-exit-translate-x, 0), var(--tw-exit-translate-y, 0), 0)"
                    + " scale3d(var(--tw-exit-scale, 1), var(--tw-exit-scale, 1), 1)",
            },
        },
        // ⛔ The custom properties are reset to `initial` on every `animate-in`/`animate-out`. Without
        // that, a dialog that slid in from the top keeps `--tw-enter-translate-y` set, and the NEXT
        // element to animate inside it inherits a translation nobody asked for.
        ".animate-in": {
            animationName: "akashic-enter",
            animationDuration: "150ms",
            "--tw-enter-opacity": "initial",
            "--tw-enter-scale": "initial",
            "--tw-enter-translate-x": "initial",
            "--tw-enter-translate-y": "initial",
        },
        ".animate-out": {
            animationName: "akashic-exit",
            animationDuration: "150ms",
            "--tw-exit-opacity": "initial",
            "--tw-exit-scale": "initial",
            "--tw-exit-translate-x": "initial",
            "--tw-exit-translate-y": "initial",
        },
    });

    // `matchUtilities` rather than fixed classes so `fade-in-0` and a later `fade-in-50` both work — the
    // numbers are percentages, which is the convention the call sites were already written against.
    matchUtilities(
        { "fade-in": (value) => ({ "--tw-enter-opacity": String(Number(value) / 100) }) },
        { values: { 0: "0", 50: "50", 100: "100" } },
    );
    matchUtilities(
        { "fade-out": (value) => ({ "--tw-exit-opacity": String(Number(value) / 100) }) },
        { values: { 0: "0", 50: "50", 100: "100" } },
    );
    matchUtilities(
        { "zoom-in": (value) => ({ "--tw-enter-scale": String(Number(value) / 100) }) },
        { values: { 50: "50", 75: "75", 90: "90", 95: "95", 100: "100" } },
    );
    matchUtilities(
        { "zoom-out": (value) => ({ "--tw-exit-scale": String(Number(value) / 100) }) },
        { values: { 50: "50", 75: "75", 90: "90", 95: "95", 100: "100" } },
    );

    // The suffix is a Tailwind spacing step, so `-2` is 0.5rem. ⚠️ Sign matters and it is easy to get
    // backwards: sliding IN *from the top* starts ABOVE its resting place, so the offset is negative.
    const slide = (axis, sign) => (value) => ({
        [`--tw-enter-translate-${axis}`]: `${sign}${Number(value) * 0.25}rem`,
    });
    const slideOut = (axis, sign) => (value) => ({
        [`--tw-exit-translate-${axis}`]: `${sign}${Number(value) * 0.25}rem`,
    });
    const steps = { values: { 1: "1", 2: "2", 4: "4", 8: "8" } };

    matchUtilities({ "slide-in-from-top": slide("y", "-") }, steps);
    matchUtilities({ "slide-in-from-bottom": slide("y", "") }, steps);
    matchUtilities({ "slide-in-from-left": slide("x", "-") }, steps);
    matchUtilities({ "slide-in-from-right": slide("x", "") }, steps);
    matchUtilities({ "slide-out-to-top": slideOut("y", "-") }, steps);
    matchUtilities({ "slide-out-to-bottom": slideOut("y", "") }, steps);
    matchUtilities({ "slide-out-to-left": slideOut("x", "-") }, steps);
    matchUtilities({ "slide-out-to-right": slideOut("x", "") }, steps);
});

/** @type {import('tailwindcss').Config} */
export default {
  // 🔴 'class', NOT the Tailwind DEFAULT of 'media' — and this is a bug fix, not a preference.
  //
  // With the default, every `dark:` variant in the codebase activates from the VIEWER'S OS setting
  // (`prefers-color-scheme: dark`). This app has no dark theme: nothing anywhere adds a `.dark` class,
  // there is no toggle, and the WordPress chrome, the portal shell and the sidebar carry no `dark:`
  // variants at all. So on a machine in dark mode the result was a HALF-DARK UI — the ~30 files that do
  // carry `dark:` (the clinician overview cards, the video surfaces) flipped to dark backgrounds while
  // everything around them stayed light, and any element whose background got a `dark:` variant but
  // whose TEXT colour did not rendered dark-on-dark. Reported by Spencer 2026-08-02: "all of the cards
  // black and I'm unable to see some of the information with black text on black cards."
  //
  // Setting 'class' makes all ~188 `dark:` occurrences INERT — they need a `.dark` ancestor, and nothing
  // adds one — so the app renders light and consistent for every viewer regardless of their OS.
  //
  // ⚠️ Deliberately does NOT strip the `dark:` classes. They are harmless now, they are the convention
  // the existing components were written in, and keeping them means a real theme toggle later is
  // "add `.dark` to the root" rather than re-authoring 188 call sites. If that toggle is ever built,
  // the gap this exposed still has to be closed first: several components style a dark BACKGROUND
  // without a matching dark TEXT colour, which is what made the text unreadable.
  darkMode: "class",
  theme: {
    extend: {
      // 🚨 THE WARM RAMP AND THE TYPE SCALE LIVE HERE BECAUSE `@theme` IS TAILWIND v4 AND THIS IS v3.
      //
      // Card 271 registered the ramp and card 281 the type scale, both inside an `@theme inline { … }`
      // block in src/index.css. That is v4 syntax. Under v3 it is an unknown at-rule: PostCSS passes it
      // straight through and the browser ignores the whole block, so every `--color-*` / `--text-*` alias
      // in it never registered and Tailwind never generated a utility for any of them.
      //
      // 📏 Measured in the CSS the account was serving, not inferred: ZERO occurrences of
      // `.text-ink-strong` in any form, while `.text-muted-foreground` and `.border-border` were present.
      // The shadcn tokens work because they are ALSO hand-written into the `@layer utilities` block
      // further down index.css; the ramp names had no such fallback and were pure no-ops. Seven call
      // sites in three files were rendering inherited colour with nothing anywhere reporting it —
      // exactly the silent failure index.css's own comment predicted ("compile to NOTHING and a
      // repointed surface renders colourless with no error anywhere").
      //
      // ⛔ THIS FILE DOES NOT DECIDE WHAT ANY TOKEN EQUALS. Every entry points at the `var(--…)` already
      // defined in src/index.css, so the values stay where they were settled and a change there still
      // flows through. Adding a NEW name here, or pointing one at a literal, is a palette change and is
      // not this file's business.
      colors: {
        paper: "var(--paper)",
        surface: "var(--surface)",
        sunken: "var(--sunken)",
        line: "var(--line)",
        "line-soft": "var(--line-soft)",
        ink: "var(--ink)",
        "ink-strong": "var(--ink-strong)",
        "ink-muted": "var(--ink-muted)",
        faint: "var(--faint)",
        // Dark notice copy on amber surfaces.
        "amber-ink": "var(--amber-ink)",
        // Sage as TEXT on a tint. --success is a fill and 2.64:1 here; this is 4.73:1.
        "sage-ink": "var(--sage-ink)",
        // 🔴 `success` AND `warning` WERE MISSING, AND THREE SHIPPED COMPONENTS WERE COLOURLESS BECAUSE
        // OF IT. `text-success` and `text-warning` are written in `ui/alert.tsx`, `ui/status.tsx` and
        // the portal header — and none of them existed as a utility, so the class did nothing and the
        // text rendered as ordinary body copy. Verified in the built stylesheet rather than inferred:
        // `text-success` and `text-warning` appear ZERO times across all four CSS bundles, while
        // `text-destructive` appears twice.
        //
        // ⚠️ THE CAUSE IS THE v4-IN-A-v3-PROJECT TRAP THIS FILE ALREADY DOCUMENTS TWICE. `index.css`
        // declares `--color-success` / `--color-warning` inside an `@theme inline` block, which is
        // Tailwind v4 syntax; this project builds with v3, where `@theme` is inert and the palette is
        // read from HERE. ⇒ The tokens were defined, mapped, and generated nothing.
        //
        // ⭐ index.css predicted this defect in as many words next to those very lines: a status that
        // loses its colour is "indistinguishable from a neutral one — silently". It was right, and the
        // warning outlived the mechanism that was supposed to prevent it.
        success: "var(--success)",
        warning: "var(--warning)",
        "blue-soft": "var(--blue-soft)",
        "green-soft": "var(--green-soft)",
        "green-line": "var(--green-line)",
        "amber-soft": "var(--amber-soft)",
        "red-soft": "var(--red-soft)",
        info: "var(--info)",
        // THE SHADCN NAMES, AND WITHOUT THESE LINES EVERY VARIANT ON THEM IS DEAD.
        //
        // The base classes look like they work: index.css hand-writes `.bg-card`, `.border-border`,
        // `.hover` has nothing to do with it - as plain rules scoped to the mount id. But a
        // hand-written rule is one rule. Tailwind generates `hover:`, `focus-visible:` and
        // `data-[state=...]:` from its OWN palette, and none of these names were in it, so every one
        // of those compiled to nothing.
        //
        // Measured in the built stylesheet rather than reasoned about: `hover:bg-muted` is written in
        // 38 files, `hover:bg-accent` in 34, `focus-visible:ring-ring` in 20, and all three appear
        // ZERO times in build/main.tsx.css. 292 uses of 63 distinct variant classes, none of them on
        // screen. The rows had no hover and the fields had no focus ring in the app's own colour.
        //
        // Same mechanism, same file, as the `success` / `warning` note above - which was written
        // about three components and turned out to be about the whole shadcn half of the palette.
        background: "var(--background)",
        foreground: "var(--foreground)",
        card: "var(--card)",
        "card-foreground": "var(--card-foreground)",
        popover: "var(--popover)",
        "popover-foreground": "var(--popover-foreground)",
        primary: "var(--primary)",
        "primary-foreground": "var(--primary-foreground)",
        secondary: "var(--secondary)",
        "secondary-foreground": "var(--secondary-foreground)",
        muted: "var(--muted)",
        "muted-foreground": "var(--muted-foreground)",
        accent: "var(--accent)",
        "accent-foreground": "var(--accent-foreground)",
        destructive: "var(--destructive)",
        // Legacy palette reds and greens resolve to the danger and success tokens.
        red: { 50: "var(--red-soft)", 100: "var(--red-soft)", 200: "var(--red-line)", 300: "var(--red-line)", 400: "var(--danger)", 500: "var(--danger)", 600: "var(--danger)", 700: "var(--danger-hover)", 800: "var(--danger-active)", 900: "var(--danger-active)" },
        green: { 50: "var(--green-soft)", 100: "var(--green-soft)", 200: "var(--green-line)", 300: "var(--green-line)", 400: "var(--success)", 500: "var(--success)", 600: "var(--success)", 700: "var(--sage-ink)", 800: "var(--sage-ink)", 900: "var(--sage-ink)" },
        emerald: { 50: "var(--green-soft)", 100: "var(--green-soft)", 200: "var(--green-line)", 300: "var(--green-line)", 400: "var(--success)", 500: "var(--success)", 600: "var(--success)", 700: "var(--sage-ink)", 800: "var(--sage-ink)", 900: "var(--sage-ink)" },
        border: "var(--border)",
        input: "var(--input)",
        ring: "var(--ring)",
      },
      // ⛔ These are the ONLY eight, and the constraint is card 281's, not this file's: a ninth name is a
      // scale change and belongs to Spencer. Named for the VALUE on purpose — the t-shirt names
      // (`--ak-font-xs/sm/…`) already carry the ramp's meaning, and two vocabularies for one scale is the
      // collision card 271 spent a commit untangling.
      fontSize: {
        "step-9": "var(--ak-font-9)",
        "step-10": "var(--ak-font-10)",
        "step-11-5": "var(--ak-font-11-5)",
        "step-12": "var(--ak-font-12)",
        "step-13": "var(--ak-font-13)",
        "step-15": "var(--ak-font-15)",
        "step-17": "var(--ak-font-17)",
        "step-18": "var(--ak-font-18)",
      },
      // The sliding bar `ui/progress-bar` shows while a fetch is running, which is the only mode any
      // of its five call sites uses. It reproduces WordPress's own indeterminate ProgressBar: a
      // half-width indicator travelling from -50% to 100%.
      //
      // It lives here for the reason the enter/exit plugin above already gives - Tailwind v3 has no
      // `@theme`, so a component that needs a keyframe registers it in this file or gets nothing, and
      // a missing animation is silent rather than an error.
      keyframes: {
        "progress-indeterminate": {
          "0%": { left: "-50%" },
          "100%": { left: "100%" },
        },
      },
      animation: {
        "progress-indeterminate": "progress-indeterminate 1.5s ease-in-out infinite",
      },
    },
  },
  plugins: [enterExitAnimations],
  content: ["./src/**/*.{js,ts,jsx,tsx}"],
};
