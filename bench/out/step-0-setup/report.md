# Gate 0 — Safety, repository identity and setup

Status: **PASS** (resumed BeeJu run; evidence recorded 2026-11-17 23:03 UTC)  
Root commit: `17855b125c7f4b19075859e8c193a53f6ecf0027` (`wip/2026-11-17-snapshot`)  
`v5-core`: `seltra-web/v5-core`, branch `main`, commit `667fb8bc76d1635af0d097268b9aff68d2de0a72`  
Browser: VS Code integrated browser, VS Code `1.146.0`; Copilot extension version unavailable  
Headless/external browser used: no  
Evidence: [browser-tool-preflight.json](./browser-tool-preflight.json)

## Gate 0 results

- The existing `v5-core` web-dev service is running at `http://localhost:8080`; port 8080 is owned by Node PID `15776`. Keep the service running for Step 1.
- The root repository remains dirty with pre-existing backend, `/core`, frontend, documentation, and benchmark changes. The nested `v5-core` checkout is on `main` at the recorded commit and contains an untracked architecture report. These changes were preserved; no `v5-core` source files were changed for Gate 0.
- The owner-approved Builder substitution remains in effect for browser-tool setting, extension-version, and organization-policy checks. These are exceptions, not verified technical passes.
- The same BeeJu project (`chat?id=30&appId=26`, preview host `app-26.localhost:8080`) was resumed with **Keep going**. The Builder reached its final response and showed Version 3, 24 modified files, and **3 of 3 current to-dos completed**. This is terminal for the current Builder run; it does not mean the earlier 8-item artifact plan was fully transitioned (the Builder reported artifact-plan transition errors and later replaced that list).
- The integrated-browser preview was inspected on desktop: BeeJu homepage, service catalog, a service-detail page, cart, and contact page. Navigation worked. The cart was empty. Contact offers WhatsApp, phone, email, and a message-preparation demo form; the page explicitly says it does not send email. No message, payment, or order was submitted.
- Mobile contact-page inspection used the integrated browser's shared-page viewport capability for read-only observation. A requested viewport of `260x563` yielded an effective CSS viewport of `390x845`; body client/scroll widths were both 367 CSS pixels (no horizontal overflow), and the mobile menu was present. The original viewport was restored (`390x844` requested).
- The latest preview browser observations showed no blocking runtime errors. Warnings observed: two React Router future-flag notices on the preview and a missing `DialogContent` description notice in the Builder UI. Historical 400/403 resource errors, an aborted preview request, and a cross-origin `postMessage` warning belong to the earlier blocked attempt; they were not reproduced as blocking failures in the resumed preview.
- The homepage recording is present in session storage (`beeju-gate0-preview-final3.webm`, 629,321 bytes) with its recording script. Screenshots from the integrated browser are inline-only; no screenshot file-save destination was available.
- Startup probes confirmed chat, run, and tool-call support for the configured DeepSeek V4.1 Flash, GLM-5.3, and GLM-4.7 Flash models. This is startup evidence only; the actual model selected for each request in the resumed Builder run has not been independently confirmed.
- An earlier attempt ended at `402 Insufficient unified billing credits` after prior 400/403/blank-preview behavior. That attempt remains historical evidence and is superseded for Gate 0 by the resumed run above; no earlier result was deleted.

## Gate decision and next gate

Gate 0 passes: the shared Builder reached a usable BeeJu-specific preview and a terminal/idle state, and the required desktop/mobile, navigation, service-detail, and contact-path checks were completed in the integrated browser. Live authentication, checkout/payment, and form submission were not tested.

Step 1 run 1 now tracks **BeeJu Service 3** (chat 34/app 28) as the owner's requested replacement for BeeJu Service 2 (chat 31/app 27). The replacement is **IN PROGRESS**: the Builder shows **Plan approved**, **2 of 6 to-dos complete**, a building response, and **Keep going** disabled. The attached page log contains 155 `ERR_INSUFFICIENT_RESOURCES` resource errors from 23:44:27Z–23:44:31Z and cross-origin `postMessage` warnings through 23:44:45Z; their impact is not established. No completed build, validated non-scaffold preview, or terminal/idle state has been observed.

The replacement's questionnaire differs from the superseded attempt: it selected websites-only and quote-request-only, rather than multiple service categories and fixed packages plus custom quotes. The replacement is counted as the active run per the owner's instruction, but this difference must be considered when judging baseline comparability. The earlier chat 31 failure and its evidence remain preserved under `supersededAttempt` in [run-1.json](../step-1-baseline/run-1.json).

For the superseded chat 31, source tracing maps its two errors to existing preconditions: [DyadAppBlueprintCard.tsx](../../../seltra-web/v5-core/src/components/chat/DyadAppBlueprintCard.tsx) calls `renameApp`, attempts to sync a collision-suffixed name through `editField`, then applies the template before its final approval call (around lines 425–495 and 569); [app_blueprint_handlers.ts](../../../seltra-web/v5-core/src/ipc/handlers/app_blueprint_handlers.ts) rejects edits when the in-memory plan is already approved (lines 92–96); [template_handlers.ts](../../../seltra-web/v5-core/src/ipc/handlers/template_handlers.ts) rejects template changes when uncommitted files exist (lines 199–203). The evidence does not establish why the plan was already approved or which local files were modified, so no source fix was made.

The superseded attempt's displayed rename result is not evidence of an `/api/rpc/rename-app` 504: no 504 message, request status, correlation ID, or server duration was captured. The historical 504 remains unreproduced. Continue observing the owner-designated replacement through the integrated browser; do not mark it PASS until a real app preview and genuine idle state are verified. Step 2 remains gated on a complete 3/3 Step 1 pass.
