// Lightning / CXone Agent for Salesforce commitment detection.
//
// The classic detector (DetectKeywordsEngine.js) keys on a Visualforce URL
// (/apex/inContactCommitmentReminder) and an English chat sentence. Neither
// exists in Salesforce Lightning: there the CXone agent is an Open-CTI
// softphone in the utility bar, and a pending commitment surfaces as the
// softphone's STATE LABEL flipping to "PromisePending" in the TOP-LEVEL
// document -- no cross-origin iframe access needed.
//
// Idle:        <span class="... slds-utility-bar__text">Working Tickets</span>
// Commitment:  <span class="... slds-utility-bar__text">PromisePending</span>
//
// This file is a PURE DETECTOR, exactly like the classic one. It sends the
// same messages the service worker already understands --
//   { type: "ALERT", kind: "commitment" }  when a commitment appears
//   { type: "GONE" }                        when it clears
// -- and the worker owns the debounce, the sound-vs-window choice, playback,
// the badge and every stop path. Nothing here plays audio or opens a window.
//
// Full root cause, capture and selectors:
//   Work/Raptor/Projects/commitment-alert/docs/Lightning-Migration.md
//
// Kept deliberately separate from the (minified) classic engine: it has no
// jQuery dependency, cannot trip the KeywordSet.js two-keyword crash (B3), and
// can be removed wholesale once the team is fully off classic.

(function () {
    "use strict";

    // The CXone softphone state that means "a commitment/promise is pending".
    // A state token (camelCase), not a translated sentence, so it is expected
    // to be identical across the UK / PH / US locales the team runs in.
    var COMMITMENT_STATE = "PromisePending";

    // Where that label lives in the Lightning utility bar. The button text is
    // present even when the softphone panel is minimised; the docked panel
    // title is the fallback. Both are in the top-level lightning.force.com
    // document, scoped to the softphone so no other UI can false-trigger.
    var LABEL_SELECTORS = [
        '[data-component-id="opencti_softPhone"] .slds-utility-bar__text',
        '.oneUtilityBarPanel .panelTitle'
    ];

    function sendToWorker(message) {
        try {
            chrome.runtime.sendMessage(message, function () {
                // Reading lastError suppresses the "unchecked runtime.lastError"
                // noise while the worker is still starting.
                void chrome.runtime.lastError;
            });
        } catch (e) {
            // Extension context invalidated (reload / update). Nothing to do.
        }
    }

    // Current softphone state label, or "" if the softphone has not rendered.
    function currentState() {
        for (var i = 0; i < LABEL_SELECTORS.length; i++) {
            var el = document.querySelector(LABEL_SELECTORS[i]);
            if (el) {
                var text = (el.textContent || "").trim();
                if (text) return text;
            }
        }
        return "";
    }

    // Fire only on the transition INTO and OUT OF the commitment state, so a
    // steady "PromisePending" doesn't send a message on every DOM mutation.
    // (The worker also debounces, but there's no reason to make it work.)
    var alerting = false;

    function evaluate() {
        var pending = currentState() === COMMITMENT_STATE;
        if (pending && !alerting) {
            alerting = true;
            sendToWorker({ type: "ALERT", kind: "commitment" });
        } else if (!pending && alerting) {
            alerting = false;
            sendToWorker({ type: "GONE" });
        }
    }

    // The label flip is a text mutation, so a MutationObserver catches it.
    // Coalesce to once per frame so a busy Lightning page can't thrash, and
    // keep a slow interval as a backstop for any update path the observer
    // might miss (Lightning renders a lot asynchronously).
    var scheduled = false;
    function schedule() {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(function () {
            scheduled = false;
            evaluate();
        });
    }

    new MutationObserver(schedule).observe(document.documentElement, {
        subtree: true,
        childList: true,
        characterData: true
    });

    // ~1 Hz backstop. Cheap: currentState() is two querySelectors.
    setInterval(evaluate, 1500);

    // If the console tab is closed or navigated while a commitment is up, stop
    // the alert at once -- mirrors the classic pagehide -> GONE behaviour.
    window.addEventListener("pagehide", function () {
        if (alerting) {
            alerting = false;
            sendToWorker({ type: "GONE" });
        }
    });

    // In case a commitment is already pending when the page finishes loading.
    evaluate();
})();
