# Lovable agent-stream evidence — Glow Circle Beauty run (2026-11-27, ~06:12–06:22 UTC)

Viewport 1280×576. Times are measured from the moment the prompt was sent (t=0).

| # | File | What it shows | Spec § |
|---|---|---|---|
| 01 | dashboard-initial-load-skeleton | Dashboard paints a skeleton (sidebar and composer) before the real content loads | 4 |
| 02 | prompt-typed | Simplified prompt in the composer (Vite + TanStack + Tailwind + shadcn, no Shopify) | — |
| 03 | send-pending-input-greyed-spinner | On send the input text greys out and the send button turns into a spinner | 2.1 |
| 04 | project-route-skeleton-optimistic-bubble | About 3s: route is /projects/:id, user bubble shown immediately, composer and title still skeletons, layout is chat only | 2.1 |
| 05 | title-and-composer-ready | Auto title "Glow Circle Beauty", sidebar collapsed, placeholder "Tell Lovable what to do instead…", small skeleton pill above the composer | 2.1 |
| 06 | first-phase-line-narration-thinking-status | Phase line "Planned the store…" with a chevron, one narration sentence, shimmering "Thinking…" status line, Stop button | 2.2, 2.4 |
| 07 | details-pane-generating-images | Clicking a phase line opens the Details pane: Back to preview, 26s, 0.30 credits, Timeline/Changes tabs, parallel "Generating image" rows | 3 |
| 08 | image-grid-inline-no-captions | Generated images shown inline as a 3-column grid with no header and no captions | 2.3 |
| 09 | image-grid-plus-3-more | Grid stops at 6 tiles; the last tile carries a "+3 more" overlay | 2.3 |
| 10 | phase-line-narration-running-command | Past-tense muted phase line, then "Now the design system and data.", then status "Running command" | 2.2, 2.4 |
| 11 | meta-popover-elapsed-and-credits | Hover menu on "…": Working for 1m 12s, credits used, image generation. Elapsed time appears only here | 2.2 |
| 12 | status-line-plain-language | Status line reads "Setting up the store's luxury colours and fonts" | 2.4 |
| 13 | status-line-holding-during-long-step | The same status line stays up during a long step and does not flicker | 2.4 |
| 14 | details-timeline-tool-summaries | Timeline: "Thought for Ns" rows, a one-sentence summary per tool call with a terminal icon and chevron | 3 |
| 15 | details-thought-expanded | An expanded thought shows a 1–2 sentence reasoning summary | 3 |
| 16 | details-raw-command-L3 | An expanded tool row shows the raw shell command and code; live per-step timer at 17s | 3 |
| 17 | details-changes-tab-disabled | Changes tab is disabled with a "No changes made" tooltip until a commit exists | 3 |
| 18 | details-closing-layout-shift | Panel width animating while the Details pane closes | 3 |
| 19 | back-to-chat-only-view | Back to the centred chat-only view; no preview yet at about 3m | 2.2 |
| 20 | preview-auto-opened-mid-build | About 3m56s: preview opens by itself after the first commit. Chat moves to a ~400px left panel and the preview toolbar appears. The app's own error page shows with no overlay | 2.5 |
| 21 | build-finished-final-message-chips | About 4m57s: plain-language final message, feedback row, suggestion chips, "Ask Lovable…" placeholder | 2.6 |
| 22 | phase-lines-history-scroll-to-bottom-btn | Finished history: alternating phase lines and narration, plus a floating ↓ scroll-to-bottom button | 2.2 |
| 23 | version-card | Version card "Built Glow Circle store" with [Details] and [Previewing] | 2.6 |
| 24 | version-card-zoom | Close-up of the version card and bookmark icon | 2.6 |
| 25 | followup-sent-thinking | Follow-up: optimistic bubble, "Thinking…", preview stays live, chips hidden | 2.7 |
| 26 | followup-preview-live-hmr | Preview hot-reloads during the edit with no overlay; header already fixed | 2.7 |
| 27 | followup-done-undo-icon | Done in about 55s: one phase line, a version card, the message, and an undo icon in the action row | 2.7 |
| 28 | dashboard-return | Back on the dashboard: skeleton load | 4 |
| 29 | reopen-inapp-history-loaded | Reopened from the sidebar: whole history shown at 5.4s with no replay, no "Thinking…" and no to-do list | 4 |
| 30 | reload-layout-skeleton | Hard reload: within 1.6s a full-layout skeleton matching the final layout | 4 |
| 31 | reload-blurred-preview-placeholder | About 5s: blurred last-preview screenshot fills the frame, chat shows a spinner, composer already usable | 4 |
| 32 | reload-final-state | About 9s live preview; about 13.7s history painted at once, scrolled to the bottom | 4 |
