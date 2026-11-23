/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════════════
 * THE PARENT HALF OF THE PUBLIC-FORM FRAME — card 485.
 *
 * A cross-origin iframe cannot size itself to its content, so the framed form measures itself and posts
 * its height out; this listens on the practice's page and applies it. That handshake is the whole
 * acceptance test for the frame, because Spencer's ruling was conditional:
 *
 *     "as long as it can be embedded within the wordpress site seamlessly and not have issues
 *      loading/rendering in devices"
 *
 * ⇒ A scrollbar inside a contact form is exactly the "not seamless" that excludes.
 *
 * ── 🚨 WHY THIS IS PLAIN JS AND NOT PART OF THE PORTAL BUNDLE ───────────────────────────────────────
 * The point of the frame is that the practice's page STOPS running the form's code. Enqueuing the portal
 * to size the frame would put that code straight back on the page it was just removed from. This file has
 * no dependencies and no build step.
 *
 * ── ⛔ AND WHY EVERY MESSAGE IS CHECKED THREE WAYS ──────────────────────────────────────────────────
 * This listener runs on the PRACTICE'S OWN page, alongside whatever else they load. A `postMessage`
 * handler that trusts its input is a cross-site scripting surface on somebody else's site. Every message
 * must come from the exact window we framed, from the exact origin our server was configured with, and
 * carry the shape we defined — and the origin is written into the markup by PHP rather than derived here,
 * so a script on the page cannot influence what this accepts.
 * ═══════════════════════════════════════════════════════════════════════════════════════════════════
 */
(function (root) {
    'use strict';

    if (!root || !root.document || !root.addEventListener) {
        return;
    }

    /** The one message shape the frame ever sends. Mirrors `reportHeight.ts` in the infra repo. */
    var MESSAGE_TYPE = 'akashic:public-form:height';

    /**
     * 🔴 THE INTRODUCTION, AND IT IS NOT A NICETY — without it the ordinary practice never gets a height.
     *
     * The server can name this page's exact origin only when the organization registered exactly one
     * domain AND the site sits on it exactly. But `frame-ancestors` also allows `https://*.clinic.com`,
     * and a `postMessage` target is an EXACT origin — so a practice at `https://www.clinic.com` is allowed
     * to frame the form and could never be told its height. The frame loads, nothing sizes it, and the
     * result is the scrollbar the ruling excludes.
     *
     * ⇒ This page says who it is; the frame checks the browser-stamped origin against the organization's
     * registered domains and answers there. ⛔ It cannot name an origin — only BE one.
     */
    var HELLO_TYPE = 'akashic:public-form:hello';
    var URL_REQUEST_TYPE = 'akashic:public-form:url-request';
    var URL_VALUES_TYPE = 'akashic:public-form:url-values';

    /**
     * The introduction is retried, because there is no way to know the frame's script has run yet.
     * `postMessage` to a document that has not loaded is dropped silently, the iframe's `load` event may
     * already have fired before this script binds, and there is no cross-origin way to ask. Retries stop
     * the moment the frame answers, which is almost always the first one.
     */
    var HELLO_RETRY_MS = 400;
    var HELLO_ATTEMPTS = 10;

    /**
     * Bounds on an applied height. Not paranoia about our own frame — a bound is what stops ANY accepted
     * message turning into a page-destroying layout, and the checks above are the thing standing between
     * this and an arbitrary sender.
     */
    var MIN_HEIGHT = 80;
    var MAX_HEIGHT = 20000;

    /**
     * 🔑 GROWTH IS IMMEDIATE; SHRINKING WAITS. This is the difference between "seamless" and a form that
     * visibly flinches on load.
     *
     * The frame posts a height on FIRST LAYOUT — before the form definition has arrived — so the honest
     * sequence is tall (our initial guess) → tiny (the loading state) → tall again (the real form). Applied
     * literally that is a collapse and a jump, which is precisely the tell the ruling excludes. Delaying
     * only the shrink lets the real height overtake it, so the flash never happens; a genuine shrink (the
     * success message replacing a long form) still lands, a quarter-second later, where nobody minds it.
     */
    var SHRINK_SETTLE_MS = 250;

    /**
     * How long a frame may stay silent before the visitor is told something is wrong.
     *
     * 🔴 THE CASE THIS EXISTS FOR: the server sends `frame-ancestors 'none'` for an organization that has
     * registered no domains. That is correct and fail-closed — but the browser then refuses the frame
     * SILENTLY, leaving blank space on the practice's page with nothing anywhere to explain it. There is no
     * event for "CSP refused this frame" (a blocked frame still fires `load`), so silence is the only
     * available signal. Generous, because a slow connection must never trip it.
     */
    var NO_CONTACT_MS = 8000;

    /** Marker so a double enqueue, or a second init pass, cannot bind two listeners to one frame. */
    var READY_ATTRIBUTE = 'data-akashere-embed-ready';

    function clampHeight(value) {
        var height = Math.ceil(Number(value));

        if (typeof height !== 'number' || !isFinite(height) || height <= 0) {
            return null;
        }

        return Math.min(Math.max(height, MIN_HEIGHT), MAX_HEIGHT);
    }

    function attach(frame) {
        if (frame.getAttribute(READY_ATTRIBUTE) === '1') {
            return;
        }

        var expectedOrigin = frame.getAttribute('data-embed-origin');
        var handle = frame.getAttribute('data-handle');

        // ⛔ No origin to check against means no listener at all. Accepting messages from anywhere
        // "so the height still works" is the trade this file exists not to make.
        if (!expectedOrigin) {
            return;
        }

        frame.setAttribute(READY_ATTRIBUTE, '1');

        var container = frame.parentNode;
        var notice = container && container.querySelector
            ? container.querySelector('.akashere-public-form-embed-notice')
            : null;

        var currentHeight = parseInt(frame.getAttribute('height'), 10) || 0;
        var pendingShrink = null;
        var shrinkTimer = null;
        var heardFromFrame = false;

        function setHeight(height) {
            currentHeight = height;
            frame.style.height = height + 'px';
            frame.setAttribute('height', String(height));
        }

        function applyHeight(height) {
            if (height > currentHeight) {
                if (shrinkTimer) {
                    root.clearTimeout(shrinkTimer);
                    shrinkTimer = null;
                    pendingShrink = null;
                }
                setHeight(height);
                return;
            }

            if (height === currentHeight) {
                return;
            }

            pendingShrink = height;

            if (shrinkTimer) {
                return;
            }

            shrinkTimer = root.setTimeout(function () {
                shrinkTimer = null;

                if (pendingShrink !== null && pendingShrink < currentHeight) {
                    setHeight(pendingShrink);
                }

                pendingShrink = null;
            }, SHRINK_SETTLE_MS);
        }

        function showNotice() {
            if (!notice) {
                return;
            }
            notice.removeAttribute('hidden');
            notice.style.display = '';
        }

        function hideNotice() {
            if (!notice) {
                return;
            }
            notice.setAttribute('hidden', 'hidden');
            notice.style.display = 'none';
        }

        var helloAttempts = 0;

        function sayHello() {
            if (heardFromFrame || !frame.contentWindow) {
                return;
            }

            // ⛔ Targeted at the embed origin, never '*'. This message names nothing secret, but a
            // wildcard target is the habit that later carries something that does.
            frame.contentWindow.postMessage({ type: HELLO_TYPE, handle: handle }, expectedOrigin);

            helloAttempts += 1;

            if (helloAttempts < HELLO_ATTEMPTS) {
                root.setTimeout(sayHello, HELLO_RETRY_MS);
            }
        }

        var silenceTimer = root.setTimeout(function () {
            if (heardFromFrame) {
                return;
            }

            showNotice();

            if (root.console && root.console.warn) {
                root.console.warn(
                    'Akashic: the public form frame at ' + expectedOrigin + ' never reported its height. '
                    + 'The usual cause is that this site\'s domain is not registered for the organization, '
                    + 'so the form refuses to be embedded here.'
                );
            }
        }, NO_CONTACT_MS);

        root.addEventListener('message', function (event) {
            // ① The exact window we framed. A second frame on the page cannot answer for this one.
            if (!frame.contentWindow || event.source !== frame.contentWindow) {
                return;
            }

            // ② The exact origin PHP wrote into the markup. Never a prefix match, never a wildcard.
            if (event.origin !== expectedOrigin) {
                return;
            }

            // ③ The shape we defined, and this form's handle. `handle` only disambiguates two forms on
            // one page — it is never the thing that makes a message trustworthy; ① and ② are.
            var data = event.data;

            if (!data || (handle && data.handle !== handle)) {
                return;
            }

            if (data.type === URL_REQUEST_TYPE && handle) {
                if (typeof data.requestId !== 'string' || data.requestId.length > 64
                    || !Array.isArray(data.names) || data.names.length > 60) return;
                var query = new URLSearchParams(root.location.search);
                var values = Object.create(null);
                data.names.forEach(function (name) {
                    if (typeof name !== 'string' || !/^[A-Za-z0-9_.-]{1,64}$/.test(name)) return;
                    var value = query.get(name);
                    if (value && value.trim() && value.length <= 5000) values[name] = value;
                });
                frame.contentWindow.postMessage({
                    type: URL_VALUES_TYPE, handle: handle, requestId: data.requestId, values: values
                }, expectedOrigin);
                return;
            }

            if (data.type !== MESSAGE_TYPE) return;

            var height = clampHeight(data.height);

            if (height === null) {
                return;
            }

            // ⭐ ONE flag stops the introductions, checked inside `sayHello` — not a second `clearTimeout`
            // here as well. A pending timer that fires once and returns is harmless; a guard that nothing
            // can observe because another guard always gets there first is a guard a later edit breaks
            // with every test still green.
            heardFromFrame = true;
            root.clearTimeout(silenceTimer);
            hideNotice();
            applyHeight(height);
        });

        // Straight away — the frame's script may already be running — and again when the frame reports
        // loaded, which covers the opposite race.
        sayHello();
        frame.addEventListener('load', sayHello);
    }

    /**
     * Bind every public-form frame in `scope` that is not already bound.
     *
     * Exposed on `window` as well as run automatically, so a page that injects a form after load (a tabbed
     * layout, a modal, a block editor preview) has a way to bind it.
     */
    function initPublicFormEmbeds(scope) {
        var doc = scope || root.document;
        var frames = doc.querySelectorAll('iframe[data-akashere-public-form]');

        for (var index = 0; index < frames.length; index += 1) {
            attach(frames[index]);
        }
    }

    root.akashereInitPublicFormEmbeds = initPublicFormEmbeds;

    if (root.document.readyState === 'loading') {
        root.document.addEventListener('DOMContentLoaded', function () {
            initPublicFormEmbeds();
        });
    } else {
        initPublicFormEmbeds();
    }
}(typeof window !== 'undefined' ? window : undefined));
