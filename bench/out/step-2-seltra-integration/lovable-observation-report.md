# Lovable agent experience: observation report and Seltra adoption plan

Date: 2026-11-22. Same prompt as the Seltra PawCare Vet build (veterinary clinic booking site, Kumasi). Lovable build mode, owner's signed-in account, observed with Claude in Chrome. Screenshots: `docs/Image evidence/lovable-pawcare-2026-11-22/` (00 to 23, numbered in capture order).

## What could and could not be observed
- Observed: submit, first response, questions, narration, side panels, preview loading, preview with generated image, code view.
- **Not observed: the build's completion state and any completion sound.** About 5 minutes in, Lovable paused ("out of credits", later "5 free credits arrive in 11 hours"). The owner chose not to spend credits, so I did not click Resume/Finish up. Audio check: no `<audio>` elements and no audio file requests during the build; the page bundle names a `voiceSoundCues` module (appears tied to the voice prompt, unconfirmed; a deeper read was blocked). Lovable also offers a "Get notified when Lovable finishes" opt-in card (I did not enable it). A completion chime cannot be confirmed or copied from this evidence.

## Lifecycle as seen (with screenshot numbers)
| t | What the merchant sees |
|---|---|
| 0 s | Submit (01) navigates at once to the project page and names the project (02, 03). User prompt bubble, collapsed with "Show more". |
| ~8 s | One shimmering status line, "Clarifying the PawCare Vet website", then a question card pinned above the composer (04). |
| questions | One question at a time. Each option has a description and the first is preselected with a "Lovable's pick" badge; "Write your own…" is always available; "Skip" and "Submit". A counter shows how many questions there are. A label says **"Working in the background"**: the agent keeps working while a question is open (04, 05). |
| after answer | The answer becomes a small card (question in small text, answer in bold, "Sending to Lovable") (07, 11). The agent replies in one bold sentence that acknowledges it ("Thanks, staff-confirmed requests it is. Setting up the database…") and, while a question is unanswered, states the assumption it is using ("Until you answer, I'll use sample prices in cedis…") (07, 09, 11). |
| build | The thread is a calm vertical rhythm: **bold sentences** for narrative; **dim past-tense lines** for finished work ("Enabled Supabase…", "Set up PawCare's calm visual style", "Built the PawCare Vet website and booking experience"); **one shimmering present-tense line** at the bottom for the current step, reworded in plain language ("Choosing a calm look and welcoming homepage image", "Building the homepage and services page", "Building the pet owner account area…"), with the colour sweep moving across the words (08 to 14, 20). Technical wording ("Running command") appears briefly, then is replaced. |
| detail on demand | Clicking a dim line opens a **Details** panel beside the chat (15 to 17): header with Back to latest, **elapsed time (3m 0s) and credit cost (2.30)**, a Timeline/Changes toggle; timeline items such as "Thought for 33s", "Noted sample pricing", "Ran command" (expands to the real command), "Building the homepage…", with live durations on the running step. "Changes" stays disabled ("No changes made") until there are changes. |
| preview | After "Back to latest" the layout is a narrow chat column plus the preview area (18). While building it shows the logo, rotating tips with a pager and pause ("Annotate uploaded images", "Keep secrets out of your code") (18, 19) and a pill **"Applying changes…"** (20). Toolbar: Preview/files/code/layers, device toggle, refresh, route selector ("Homepage"), open in new tab, Share, Upgrade, Publish. |
| result | The preview renders the generated site with a **generated 3D dog illustration in the hero** (21, 22). Images are not shown in the chat at all; the chat only says "Choosing a calm look and welcoming homepage image". Code view is read-only on this plan (23). |
| pause | A card replaces the composer area: "Ready to continue / Add credits to keep going" with Finish up and Resume/Add credits (21, 22). |

What Lovable does not show in the main chat: phases, plan checklist, step counters, file names, tool rows, agent names, infrastructure steps, image attempts. All of that is behind the Details panel.

## Gap analysis against Seltra (without changing v5-core)
| Lovable behaviour | Seltra now | Can Seltra do it without Core changes? |
|---|---|---|
| Instant project page + first status line | Page opens at once; panel shows "Understanding your business" | Already close |
| Calm grammar: bold narrative, dim past-tense lines, one shimmering current line | One current-activity line (now shimmering), plan checklist, phase line, "Agent notes" collapse; no bold/dim narrative grammar | Yes (frontend) |
| Plain-language current step | Grouped labels ("Creating application components") from `merchant-view.ts` | Done; could be richer by also using the agent's own narration text |
| Details panel with elapsed + cost, Timeline/Changes | Technical activity (collapsed, now shows elapsed) | Partly; a side panel with timeline and per-step durations is a UI task; "Changes" needs file diffs (the dashboard has no diff data; Core `tool.finished` inputs include search/replace) |
| "Working in the background" during a question | Run waits for the answer (Core blocks on the question) | **No** (Core behaviour) |
| Recommended answer preselected with description | Options are plain strings, nothing preselected | Partly: could mark the first option "Seltra's pick" in the UI; descriptions would need Core to send them |
| States its assumption while a question is open | Not available (Core blocks) | No |
| Preview loading pill "Applying changes…" and tips | Tips already exist; preview status line | Yes (small) |
| Generated hero/images shown in the preview, none in chat | Seltra shows a "Visual assets" gallery in the thread (now collapsed) | Yes: could drop the gallery from the thread entirely |
| Completion notification and sound | None | Frontend only if we choose to add one, but Lovable's sound is **unverified**; a browser notification opt-in is the observable analogue |
| Credit cost in the header | Not shown | Needs a credits source in the dashboard (a Backend endpoint exists: `/api/v5/builder/credits`) |

## Done in this session (Seltra, frontend only)
- The single current-activity line now shimmers while the run is working (existing `agent-thinking-text` style, respects reduced motion).
- Technical activity header shows elapsed time with the event count (the analogue of Lovable's Details header).
- Everything from the earlier restructure stays (phases, one plan, grouped activities, collapsed Technical activity). Checks: tsc clean, 23 activity tests pass. Not yet seen in the browser (the page reloaded when the file changed).

## Proposed next steps (need your call)
1. Add the Lovable-style narrative grammar to the thread: bold agent sentences, dim past-tense completed lines, one shimmering present line; clicking a dim line opens the technical timeline.
2. Details side panel: Timeline with expandable items, live durations, plus elapsed (and credit cost if wanted).
3. Mark the first question option as the recommended pick in the UI; drop the "Visual assets" gallery from the thread (images stay in the preview).
4. "Applying changes…" pill in the preview area while the build is writing files.
5. Completion: a finish notification opt-in; whether to add a completion chime is your decision, since Lovable's could not be verified. Resume the Lovable build later (credits return in about 11 hours) if you want the real completion state and sound captured.
Items that need Core and are out of scope here: working in the background while a question is open, option descriptions, and stating assumptions while waiting.
