# Step 3A cross-check: Seltra (Cloudflare sandbox) vs Lovable, same BeeJu prompt

2026-11-23. Not a counted gate run. Seltra project `34f09471-7936-49bf-b4cc-59d53dc6a3cd` (sandbox key `4c7d689e3f95`), Lovable project `e1706ac7-7d10-4807-b9e6-0bfe3681bcc5` (left in the owner's Lovable account).

## Timeline

| Moment | Seltra | Lovable |
|---|---|---|
| Submit -> project page with the user's message | after a "Preparing workspace" screen | immediate, title already renamed ("BeeJu Services") within 5 s |
| First question visible | 59 s (questionnaire emitted 923 s before the 982 s mark in the Technical activity log) | ~10 s |
| Agent busy while the user answers | no: "Waiting for answers", a Technical-activity card | yes: "Working in the background" under the question; answer sent in-line, agent continues |
| Question style | 5-question wizard (Next/Skip/Submit); Skip on the last question skipped all 5 | one question at a time, default marked "Lovable's pick", "Write your own..." |
| Homepage visuals | 1 image, 3 attempts failed, "0 of 1 ready" | generated and shown inline in the thread at ~2:37 |
| First preview | none (see below) | rendering the BeeJu homepage by ~5:00 (agent already "Checking the pages on a phone-sized screen" at ~3:50) |
| End | "Completed" at ~15 min, 202 events, plan "0 of 8 done", no preview | stopped at ~5 min: out of free credits ("5 free credits arrive in 23 hours"); not continued, credits not bought |

## Why Seltra shows nothing / is slow (measured)

1. **Not an event loop.** 202 events = ~13 files written, ~20 edits, reads and searches (all RPC to the sandbox 0.4-0.6 s, 0 failures). The red "Retrying edit" rows are rendered from tool results; the agent finished ("Verification pass done").
2. **No preview: dev server crashes in the sandbox.** `@swc/core` 1.16 refuses its cache root: `/` is owned by uid 2346 in the container, so its parent-writable check fails for `/workspace/.cache` and `/tmp` (`ERR_SWC_NATIVE_CACHE`). `vite` exits, `waitForAppReady` reports "exited before the preview became ready". Verified in the sandbox: `SWC_NATIVE_BINDING_CACHE=/workspace/.swc-cache` loads the binding (no security check disabled). Fix written in `edge/sandbox-gateway/image/Dockerfile` (ENV), **not deployed**.
3. **Plan "0 of 8 done" / never Ready**: the Step 2 evidence gap (v5-core emits no `agent-tool:file-written` / build / browser-QA evidence) - Step 3D, untouched.
4. **Slow initial prompt**: first events-socket upgrade waited 23.4 s (`websocket_runtime_ready elapsedMs`) although the sandbox create call itself took 6.6 s; a retried upgrade took 7.9 s. The extra ~16 s before the create is not yet explained (suspect: requests queued in the Worker's Durable Object). The first socket of an earlier project also dropped (code 1006 after 16.6 s) and the run was cancelled; not reproduced in the fresh run.
5. **Build duration**: ~15 min of agent turns for ~35 files vs Lovable's ~5 min to a working preview. Per-RPC sandbox latency (0.4-0.6 s) is not the bottleneck; the model turns and one-file-at-a-time writes are. Needs stage timings (planned, not yet measured).

## UX differences to act on (Seltra side)
- Navigate to the project and show the user's message and a renamed title immediately; no "Preparing workspace" blank stage.
- Show the first question in seconds and keep the agent working while the user answers.
- One question at a time with a default pick and free-text option; Skip on the last question must skip only that question.
- Show generated visuals inline as they arrive; open the preview pane as soon as the dev server is up, then QA it (Lovable does mobile checks automatically).
