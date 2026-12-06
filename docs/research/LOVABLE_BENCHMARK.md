# Lovable benchmark (for Seltra v5)

Method: Lovable was used in Chrome on 2026-12-05, 08:30 to 08:45 UTC, on a **Free** workspace that had 5 credits. Items marked **observed** were seen or measured in that session. Items marked **public** come from Lovable's pricing page, docs and blog, read the same week. Those were not checked in the browser. One build and one edit is a sample of one: treat timings as indicative.

## 1. Modes (observed)

| Mode | Label in Lovable | Credits |
|---|---|---|
| Build | "Make changes directly" | Yes |
| Chat | "Ask anything, explore ideas", with a **Free** badge. Tooltip: "Free with your daily chat allowance." | **0** (observed: the balance stayed at 2.03 after a Chat answer) |
| Plan | "Detailed spec for complex builds" | 1 credit per message (public) |

- Alt+P cycles the modes.
- Chat answered a payments question with a "Compared Ghanaian payment providers and fees" step. It streamed in about 20 s and recommended Paystack at about 1.95%.

**Seltra now matches this:** Build, Plan and Chat, with Chat free on a low-cost model and limited per user (20 a minute, 300 a day).

## 2. First build (observed)

Prompt (same as Seltra's benchmark): a Kente Corner store in Accra with a hero section, 6 products priced in GHS, a cart, and a checkout page offering MoMo.

| Measure | Lovable |
|---|---|
| Time to a ready preview | **about 2 to 3 minutes** (submitted 08:37:55; "Response ready" 08:40) |
| Credits | **2.97** (5.00 to 2.03), shown to two decimals |
| Clarifying question | Asked first whether to set up **Shopify** (create a new store or connect one). I chose Skip, so no account was created. |
| Images | Generated 2 or more product and hero photos during the build |
| Self-test | "I tested it from start to finish: I added an item, went through checkout and reached the confirmation screen." |
| Honesty | Said checkout takes no real money yet, and that it invented the product names, prices, address and photos |
| Follow-ups offered | Publish your app, Set up MoMo payments, Match cloth to shopper requests, Add real product details, Save orders and alert me |
| MoMo | MTN MoMo, Telecel Cash and AirtelTigo Money options at checkout |

Seltra comparison: measured completed builds take p50 819 s and p90 1,014 s (13.7 and 16.9 minutes) on the ledger. **Lovable is about 5 times faster on first build.** Seltra's cost per build is low (p50 $0.012, p95 $0.171), so the gap is time, not money. See BEFORE-AFTER-REPORT.md.

## 3. Small edit (observed)

"Change the hero headline to 'Akwaaba to Kente Corner' and make the Shop the collection button green."

- Done in **under 20 seconds** for **0.80 credits** (2.03 to 1.23). Edits cost about 27% of the first build.
- Lovable then showed a banner in the chat: "1.23 free build credits left today", with an Upgrade now button.

Seltra comparison: edit p50 is $0.035 and p50 14 model calls, which is **more than a first build** (section 6 of the economics doc).

## 4. Credits UI (observed)

- The workspace menu shows "Credits: 5 left" with a bar and "Daily credits reset at midnight UTC", plus an Upgrade button next to "Turn Pro".
- Balances are shown to 2 decimals. Seltra shows 1 decimal.
- There is a low-balance banner in the chat with an upgrade call to action. Seltra now has a period-aware banner and a preflight toast with Upgrade.

## 5. Composer and attachments (observed)

- "+" menu: Import project to Lovable, Attach, Add context (Skills, Projects, Connectors, Manage connectors) and Databases.
- Attach uses one `<input type=file multiple>` with **no accept filter**, so any type and several files are allowed.
- The microphone button is labelled "Transcribe". It was not pressed, to avoid a browser permission prompt in the automated session, so its recording UI is **not verified**.
- The preview toolbar has select element, text edit, draw and comment tools (visual edits). Seltra has an annotator ("Pro Design Intelligence").
- The import dialog ("First import free") lists Replit, Manus, Bolt, Base44, v0, Website URL, Upload a ZIP, and Other platforms (Wix, Squarespace, Webflow, Framer). **There is no Figma import.**

## 6. Plans and credits (public, not checked in the browser)

| | Lovable |
|---|---|
| Free | 5 build credits a day, reset 00:00 UTC, capped at 30 a month |
| Pro | $25 a month for 100 credits; higher tiers up to 10,000; rollover while subscribed; top-ups on Pro and Business |
| Monthly grants | Cloud 20, AI 4, connector 1 (separate from build credits) |
| Plan mode | 1 credit per message |
| Example build costs | 0.50, 0.90, 1.20 and 2.00 credits (the pricing page shows 1.70 in one example) |

Seltra keeps its own offer: Free 5 a day capped at 30 a month, Pro $15 with 100 credits shared across 3 projects. Per the brief there is **no rollover and no top-ups**. Lovable's credit counts were not copied as costs: Seltra credits are sized from Seltra's own measured cost (SELTRA-CREDIT-ECONOMICS.md).

## 7. What Seltra should take from this

1. **Speed is the gap.** Lovable's first build took 2 to 3 minutes against Seltra's 14 to 17. Target: the 5-minute brief goal, through fewer model calls per build, parallel image generation and rate-limit headroom (DECISIONS.md, items 4 and 6).
2. **Edits must be cheap and fast.** Lovable: 0.8 credits in under 20 s. Seltra edits cost more than builds today.
3. **Say what was invented and what is not live yet** (demo checkout, placeholder products). Seltra's builder prompt should state this explicitly.
4. **Clarify before a large build, but don't block it.** Lovable asked one question and continued when skipped.
5. **Figma import is Seltra's advantage.** Lovable doesn't offer it; make it reliable (FIGMA-FIDELITY.md).
