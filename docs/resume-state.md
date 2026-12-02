# Resume state: Cloudflare hosting (handoff, 2 December 2026)

## 1. Where things stand

- `main` holds all the work and is the only local branch. **Nothing has been pushed.** `main` is ahead of `origin/main`.
- **Already live in production:**
  - Subdomain router version `1581f71d` (HTTP to HTTPS redirect). Roll back to `cc3befb0`.
  - Sandbox gateway image (`seltra-sandbox-gateway-dev`), last built from `fb49551`.
  - Orphaned routes `trotro-rush` and `ledgerline` removed.
- **Only reaches production after push and deploy:**
  - Frontend: unknown-store 404, publish progress view, "Viewed/Edited 12 minutes ago", first-build tips fix, short photo names.
  - Backend: app version and published status, deleting a project takes its site offline.
  - Core server: one durability save at a time per workspace (the "Needs attention" fix).
- **Local checks at handoff, all passing:** `typecheck`, core globals lint, backend tests (313 passed, 61 skipped), backend build, core `ts`, core blueprint and prompt tests (104), core server typecheck and tests, sandbox gateway tests (24), router tests (27), frontend unit tests (127), frontend production build. The full core test suite was not run.

## 2. Finish the final test (project "Orbita Launch Systems")

Orbita is a fictional launch company modelled on the layout of modern launch sites. Project id `3ddd6e89-48a0-4cb9-b735-39ae063bb1d1`. It is built but **not published**.

Done:

- Build: first preview about 7.5 minutes after sending, finished at about 11 to 12 minutes.
- Video-banner edit: completed (crossfading photo banner with a pause control; no video file was available).
- All routes at 390px: no sideways scroll, styled 404, unknown vehicle and mission slugs show the 404.
- Launch filters, metric/imperial toggle, sign-up form validation and success message.
- Broken Kestrel Cargo 7 image: fixed by an edit in 49 s, with the app visible the whole time. Cause fixed in code.

To do, in order:

- [x] Publish: live at https://orbita-launch-systems.seltra.co, 56 s from click to "Your website is live". The security line read "No security findings" before publishing; check it again.
- [x] Live site: HTTP to HTTPS 301, br/zstd compression, immutable assets with ETag 304, deep links 200, no source map or secret in the bundle, 15 photos (1033 KB total, largest 127 KB), none broken.
- [ ] The home HTML has no ETag (assets do). Decide whether that matters. Check the live 404 page in a browser (unknown paths answer 200 with the app shell).
- [ ] Submit one real sign-up on the live site (**ask first**), and confirm it is stored and visible in the admin view.
- [ ] Small edit, then publish the update. Compare edit time with Lovable (about 35 s).
- [ ] Roll back, then restore forward.
- [ ] Plant a build error, publish, confirm the live site is unchanged and Retry works after restoring the file.
- [ ] Write the final report (`docs/INFRA/Local-test.md` section 13) with timings, browser results, costs and the cutover plan.

## 3. Fix next session: stuck "Thinking" after a reload or lost connection

**Symptom.** A merchant reloads, or loses connection, while a turn is running. The screen stays on "Thinking" / "Updating your preview", and publishing can be refused (`AGENT_RUN_ACTIVE`) until the stale-run reaper runs, 15 minutes later. The work itself completes and is saved.

**Cause.**

1. In `seltra-web/core/server/src/main.ts`, the `/api/events` websocket proxy closes the runtime socket when the browser socket closes (`closeBoth`).
2. `run.worker.completed` is recorded, and `durability.scheduleSave` is called, only while a `chat:response:end` frame passes through to an open browser (the forwarding handler returns early when the browser is gone).
3. After a reload, the dashboard reattaches to a run still marked `running`. Its watcher (the `inspectRun` effect in `seltra-web/frontend/app/(dashboard)/dashboard/page.tsx`) only reacts to a backend state change, so nothing ends the spinner.

**Plan.**

1. Gateway: when the browser disconnects during an active turn, keep the runtime socket open (bounded by the resume window) and keep processing `chat:response:end` / `chat:response:error`, so the run is closed and the save is scheduled. A reconnecting browser must take over cleanly.
2. Dashboard: in the run watcher, apply `isRunSilent` (`lib/builder/run-silence.ts`, 180 s) so a reattached silent run shows the resume action instead of "Thinking".
3. Backend `assertNoActiveRun` already lets a finished run through once `run.worker.completed` exists; no change expected there.

**Done when:** reload during an edit, and within a few seconds of the turn ending the screen shows the final reply, the run is closed, and Publish works. Add a gateway test for "browser disconnects before the turn ends".

Until fixed: **do not edit frontend files while a build is running** (hot reload disconnects the stream).

## 4. Other open findings (not fixed)

- The publish request takes about 16 s to answer, because it saves to GitHub first. The spec target is under 2 s.
- Seltra's own browser check reported no broken images while one mission page had one.
- Deleting a missing app record answers 404 before the permission check.
- A reopened project once showed a blurred placeholder that looked like another app's screenshot (not verified).
- Some unit tests in `core/server/src/durability/sandbox_git.test.ts` failed once on this machine and passed in the later full run.

## 5. Production push checklist

Run the publish tests in section 2 first. Then:

- [ ] `git push origin main`. This triggers `frontend-checks`, and may auto-deploy the frontend on Vercel.
- [ ] Database migration `20261201000000_cloudflare_hosting` (adds columns only) is the only one pending on production (checked 2 December). The backend applies it by itself on start (`prestart`, `NODE_ENV=production`); confirm it in the deploy log.
- [ ] Render backend: it showed "Service Suspended". Restore it, or backend changes will not go live.
- [ ] Production Core env for Cloudflare publishing: `PUBLISH_PROVIDER=cloudflare`, `PUBLISH_ENABLED=true`, `R2_BUCKET_SITES`, `R2_BUCKET_ROUTES`, R2 credentials, and `PUBLISH_PUBLIC_API_URL`. Without `PUBLISH_PROVIDER` it stays on Vercel. Keep `VERCEL_TOKEN` during the migration window.
- [ ] Frontend env (optional): `NEXT_PUBLIC_WHATSAPP_COMMUNITY_URL`.
- [ ] Rebuild the sandbox image if Core runtime files change (push a branch named `ci/core-sandbox-gateway/<name>`, then delete it).
- [ ] After deploy: an unknown store address returns 404, the live stores load, and one publish and rollback work.
- [ ] Move the 7 stores still on Vercel (section 5a), set billing alerts, retire Vercel.

Remote branch `origin/ci/core-sandbox-gateway/screenshot-and-name-fix` still exists. Its commits are merged into `main`; delete it with:

```
git push origin --delete ci/core-sandbox-gateway/screenshot-and-name-fix
```

## 5a. The 7 stores still on Vercel

act-as-experienced-project, act-as-world-project, bloomnbrew, can-split-bills-project, glow-circle-beauty, storefront-selling-gaming-project, vespera.

- They live in the **production** database, so the local dev stack cannot migrate them ("App not found for this address").
- Checked read-only: all 7 are PUBLISHED and LIVE with private source repositories. Their bundles call no Seltra API, so a rebuild cannot repoint them.
- Not migrated yet; nothing changed for them. Applying the schema change to production by hand was blocked by Claude Code's permission check.
- The push does not need them migrated: the router keeps serving them from Vercel.
- After the backend and Core are deployed, run from `seltra-web/core` against **production** Core, with `CORE_SERVICE_SECRET` and the Cloudflare token and account id set:

```
node scripts/web/migrate-hosting.mjs --core <production core url> --slugs vespera --execute
node scripts/web/migrate-hosting.mjs --core <production core url> --all --execute --batch 2
```

- Do not start the full local backend against the production database: its scheduled jobs would run there (billing reminders, order emails, workspace cleanup).
- Rotate the production database password: it was pasted into a chat session.

## 5b. Status after the 2 December push

- Pushed up to `a32560e`. **Later commits on `main` are not pushed** (fixes, security upgrades, this report). Push them once the first deployment is confirmed.
- Router `253ebc3b` is live (ETag fix). Roll back to `1581f71d`.
- Done on Orbita: publish, update, rollback, restore, failed build and recovery. Report: `docs/INFRA/LOCAL-TEST-REPORT.md`.
- Still to do: live sign-up on Orbita (by hand), upgrade Core runtime and scaffold dependencies with a sandbox image rebuild, then the major upgrades listed in the report.
- Migrate the 7 stores after the user confirms the deployment.

## 6. Run the stack yourself

Two terminals (PowerShell), both left open.

Terminal 1: frontend, Core and backend together.

```powershell
cd "c:\Users\Jenny\Desktop\P.O.WILLIAM\Software Engineering\2026\engineering-at-seltra\seltra-v5"
npm run web:dev:stable
```

Terminal 2: the Cloudflare tunnel (`core-dev.seltra.co` and `api-dev.seltra.co`).

```powershell
cloudflared tunnel run seltra-core-dev
```

- Open `http://localhost:3000/dashboard`. Core takes about a minute to start.
- Check: `https://api-dev.seltra.co/api/v5/health` returns 200.
- Logs: `.logs\next.log`, `.logs\core.log`, `.logs\backend.log`.
- Stop with Ctrl+C in each terminal.
- Stable mode does not watch backend or Core files: restart after changing them. The frontend reloads by itself. `npm run web:dev` watches the backend too.
- If a port is already taken: `Get-NetTCPConnection -LocalPort 3000,3001,8080 -State Listen | Select-Object LocalPort,OwningProcess`, then `Stop-Process -Id <id>`.

## 7. Account limit

The test account is limited in projects (Orbita Launch Systems and Farmgate are the newest). Delete one before a new build if refused. New test prompts are in `prompts.md` (root, not tracked by git).
