# PULSE — COORDINATION BRIEFS (Chat 00, 2026-11-19)
Paste each brief into the named chat with the listed files. Each chat must answer in its next Implementation Report. Source of truth: `CONTRACT_DECISIONS.md`.

## Chat 03 (Backend)
Files: `CONTRACT_DECISIONS.md`, `API_CONTRACT.md` v1.1, `ENVIRONMENT_VARIABLES.md`.
Confirm or object, item by item: A4 upload field `file`; A5 uploads registry and attachment verification (with Chat 05); B4 refresh reuse leeway 10 s (`REFRESH_REUSE_LEEWAY_SEC`), predecessor-only; B5 cookie `HttpOnly; Secure; SameSite=Lax; Path=/api/v1/auth`, Origin check on `/auth/refresh` and `/auth/logout`, `no-store`, CORS exact allowlist. Report: which of the above is implemented and tested.

## Chat 04 (WebSocket)
Files: `CONTRACT_DECISIONS.md`, `WEBSOCKET_PROTOCOL.md` v1.1.
Confirm: A1 presence snapshot array in `REGISTER` ACK; A3 `ROOM_JOIN` ACK, `RoomMessage` shape, ISO `serverNow`; A6 poll ACKs and `myVote` copy to the voter's own sockets. **Deliver (blocking Canvas):** the final Canvas section for the protocol, answering the five points in Section C. Do not change other events without Chat 00.

## Chat 05 (Database)
Add the `uploads` registry collection (A5): `{ uploaderId, url, publicId, createdAt, usedAt|null }`, unique on `url`, TTL 24 h on rows with `usedAt: null`. Confirm the `RoomMessage.kind` values and `Activity.label` 60 match A2 and A3. Report the schema change to Chat 00.

## Chat 06 (Features)
Confirm A3 (room system line texts: who writes them, exact wording list) and A6 (poll behaviour and errors, anonymous polls never expose voters). Activity limits A2.

## Chat 08 (DevOps)
Files: `CONTRACT_DECISIONS.md` B5 and B6, `ENVIRONMENT_VARIABLES.md`.
Do: `vercel.json` rewrite of `/api/*` to the Render API; production `VITE_API_URL` empty and `VITE_WS_URL=wss://<api-host>/ws`; self-host the three fonts (X8); on staging test login persistence in Chrome and Safari, `wss` through Render, and the upload size through the rewrite (not yet verified). If the rewrite cannot work, use custom domains on one registrable domain before considering `SameSite=None`.

## Chat 07 (Security and QA)
Files: `CONTRAST_REPORT.md` Sections 8 and 9, `DEVELOPMENT_ROADMAP.md` integration test plan.
Own: accessibility and contrast on the built app (X7); refresh race test inside and outside the 10 s window (B4); CSRF Origin check test (B5); empty `VITE_API_URL` regression (B6); then run the two-browser, two-user integration test (X9) when Chat 00 declares the backend ready.

## Chat 01 (Design)
Review the built Focus Room, Live Activity and poll screens, tablet and laptop layouts, and the Settings layout deviation (D3) against the approved mockups, at 390 / 820 / 1280 / 1440, both themes. Needs the app running and screenshots from Chat 02 or the owner. Do not redesign; report deviations.

## Chat 02 (Frontend)
Apply D1 (`MAX_LABEL` 60) and optionally D2. Do not build Canvas until Chat 00 releases it. After integration starts, fix frontend-side shape mismatches only; contract changes go through Chat 00.

---
## Round 2 (2026-11-26): new or changed asks
**Chat 05:** apply `DATABASE_SCHEMA.md` Section 11 (stroke `epoch` with test of the clear/allocate/create race, FocusRoom index, Friendship hook, room-access wording). Say how attachment ownership is verified (A5) and document it. Run the full suite and report.
**Chat 04:** merge `CONTRACT_DECISIONS.md` A1, A3, A6 and Section C into your protocol file as Section 12a (keep your Section 14). Send the current `WEBSOCKET_PROTOCOL.md` to Chat 00 so Section 14 can be answered. After Chat 00's release: `CANVAS_*` handlers.
**Chat 03:** answer the CONFIRM items (A4, A5, B4, B5); `API_CONTRACT.md` v1.2 matches what you built, tell Chat 00 if not. After gate (a) in Section C: `canvas.service.js` exactly per `DATABASE_SCHEMA.md` 3.10 plus the epoch amendment. `bcryptjs` approved at cost 12 or more.
**Chat 02:** Canvas UI only after Chat 00's release (gate b). Apply D1 and D2. Wait for the owner on E5 before changing the activity visibility text.
**Chat 07:** add to your list: login concurrency vs event-loop lag with `bcryptjs`; the stroke/clear race test; the refresh leeway tests.
**Chat 06:** not engaged; no action.

---
## Round 3 (2026-11-26, evening)
**Chat 03:** schema v1.2 is approved. Wire the `Upload` registry: insert in `POST /uploads`, claim in `CHAT_MESSAGE`; **run the `clientId` dedupe before the claim**, with a test (same `clientId` replayed with an attachment returns the original message); release the claim if the message insert fails. Write `jobs/uploadSweeper.js` as in `DATABASE_SCHEMA.md` 13.4. Report test results.
**Chat 05:** v1.2 approved. One follow-up: `UPLOAD_UNUSED_TTL_SEC` to 48 h, update the 3.11 text, re-run the suite.
**Chat 04:** fix `tests/ws/phase5.focus.test.js` restart re-arm test (cause is suspected, not confirmed): make it independent of connection time; run it 10 times and then the full suite; report. Still owed: merge A1, A3, A6, Section C into the protocol and send the protocol file with Section 14.
**Chat 08:** deploy checklist gets `npm run db:sync-indexes`; schedule the upload sweeper.

---
## Round 4 (2026-12-04)
**Chat 03:** thank you for the report; your six design notes are confirmed. Now: (1) implement B4 as revised in `CONTRACT_DECISIONS.md` (rotate again from the head, up to 3 hops, all within 10 s; retry once on a lost head-claim race; tests listed there); (2) the three B5 gaps as revised (Referer fallback, `Origin: null` rejected, no-header non-browser clients allowed; `no-store`; default `SameSite=Lax`); (3) `canvas.service.js` per `DATABASE_SCHEMA.md` 3.10 v1.2 (released); (4) after Chat 05's P1 index is deployed, simplify `referenced()`. API contract is now v1.3; tell Chat 00 if it does not match what you build.
**Chat 05:** P1 approved: add the index and your two tests, update 3.5, report. No B4 work. The `usedAt` index is rejected.
**Chat 04:** still owed since 2026-11-26: fix and repeat the focus restart test, merge A1, A3, A6 and Section C, send the protocol file (Section 14), and confirm Section C for the Canvas handlers.
**Chat 07:** add the B4 tests (concurrent refresh 2 and 5, replay after 11 s, lost-response retry, logged-out token) and measure the residual reordering risk.
**Chat 08 / owner:** staging check of the real Cloudinary `destroy()` and the cookie strategy.

## Round 4b (2026-12-04)
**Owner, then Chat 03:** do not change `referenced()` yet. First run `npm test` in `backend/` (the P1 tests have not been run) and report the count and any failure; run `npm run db:sync-indexes`; confirm `attachments.publicId_1` exists. Then Chat 03 simplifies `referenced()`. **Chat 05:** if the `explain()` or `totalKeysExamined` test fails, send the output.

---
## Round 5 (2026-12-06)
**Chat 03:** thank you. (1) `persistStroke` must require `epochAtStart` (throw if missing) with a test; (2) `authorize` also returns `canWrite`: false for a `completed` or `cancelled` room (reads stay allowed), and the write path returns `CONFLICT` "Room is closed"; (3) `getState` retry is deferred. Everything else you reported is accepted as reported. You did not receive `CONTRACT_DECISIONS.md` G and H: use the copy attached to this round.
**Chat 04:** the Canvas handlers are released. Read `CONTRACT_DECISIONS.md` Section C and H3, H4. Your first report must say whether you object to anything in Section C. Call `authorize` on join, on `end` before persisting, and on clear; `start` and `move` only need the socket to be in the canvas room. Still owed: the flaky restart test, the protocol merge, and the protocol file with Section 14.
**Chat 02:** hold the Canvas UI until Chat 00 releases it (after Chat 04 replies on Section C). D1 and D2 are still yours.
**Chat 07:** add the B4 residuals from `CONTRACT_DECISIONS.md` H2 (5 tabs on one stale token; late head vs. family revoke).
**Chat 08:** `COOKIE_SAMESITE=none` is now explicit; the Vercel rewrite remains the preferred route.
**Owner:** put the code in one git repository and commit each chat's zip in order; refresh the local tree from Chat 03's latest zip; run `npm test` and tell Chat 00 the result; give every chat the current `docs/` folder.

---
## Round 6 (2026-12-13)
**Chat 03:** done. Nothing further is owed. Stand by for bug reports from integration.
**Chat 04:** order: (1) `CANVAS_*` handlers (H3, H4, H7) and your reply on Section C; (2) fix `phase5.activity.test.js` (3 tests got an earlier `ACTIVITY_CHANGED`; match the specific event) and the restart re-arm test: 10 runs of each file plus the full suite, report the counts; (3) merge A1, A3, A6, Section C into the protocol; send Section 14. Backend now is Chat 03's final tree (437 tests).
**Chat 02:** small fixes now (`MAX_LABEL` 60, optional `VITE_WS_URL` warning); Canvas UI after Chat 00 releases it.

---
## Round 7 (2026-12-14)
**Chat 03 (small round):** (1) `authorize`: in a **direct** conversation either active member has `canClear` (groups unchanged: admin or owner); change the test that asserts DM members cannot clear, and keep the stranger and removed-member cases. (2) `focus.service` emits a room-membership event when a participant leaves or is removed over HTTP (name it, tell Chat 04). Report test counts as usual.
**Chat 04:** (1) `phase5.activity.test.js` is still the 2026-12-13 file: make its three tests wait for the specific event (type and payload), then 10 runs of that file plus the full suite. (2) Canvas bucket: 30 frames/s sustained, burst 40. (3) Add close code 1011 and the 2 MB slow-consumer rule to Sections 1 and 12. (4) Remove sockets from `canvas:room:<id>` on Chat 03's new event. Section 15 of the protocol has the answers to items 34, 37, 38, 40 and confirms the rest.
**Chat 02:** the Canvas UI is released. Read `WEBSOCKET_PROTOCOL.md` Sections 12a, 14 (items 28 to 41) and 15, and `CONTRACT_DECISIONS.md` I5. Keep the 4:3 ratio in one constant.
**Chat 05:** nothing further on the canvas. When the owner asks: a production index and retention checklist for Chat 08 (indexes per model, TTLs, `db:sync-indexes` steps), and the migration script if the Phase 0 audit finds old data.
