# PULSE — IMPLEMENTATION STATUS
Owner: Chat 00. Update after every Implementation Report. Last updated: 2026-12-06 (Chat 00). Based on the 2026-11-26 merged copy; if Chat 03, 04 or 05 edited their copies of this file after that, send them and Chat 00 will merge, not overwrite.

Legend: ☐ not started · ◐ in progress · ☑ done and tested · ⛔ blocked

## Overall
| Phase | Status | Notes |
|---|---|---|
| 0 Audit & docs | ◐ | Docs written; **audit blocked** until existing code is shared |
| 1 Design / DB / Backend foundation | ◐ | Design approved (v1.3). **Backend foundation built by Chat 03 (2026-11-20):** server/app, zod env, db, errors, logger, rate limits, health, `db:sync-indexes`. **11 Mongoose models written by Chat 03 on behalf of Chat 05; Chat 05 REVIEW DONE 2026-11-26; owner ran the full backend suite on real MongoDB, all pass. Schema v1.2 APPROVED by Chat 00 (stroke epoch race fix, FocusRoom index, Friendship hook, Upload registry model). Owner ran the full backend suite on real MongoDB: 352 of 353 pass; the 1 failure is a timing flake in a Chat 04 test.** Exit criteria met for: boots, connects, health ok, indexes created (verified on real MongoDB), env/error unit tests. `backend/.env.example` present |
| 2 Auth / Frontend shell / Socket | ◐ | **Backend auth (Chat 03): done and tested against real MongoDB.** Frontend shell/auth exists (Chat 02, not tracked here). **WebSocket server (Chat 04): core + messaging built (Phase 3 work), see Chat Reports Log.** Real browser to real backend verified for register, login, refresh-on-reload, logout, settings PATCH only |
| 3 Messaging | ◐ | **WS server core + messaging handlers built and tested by Chat 04 (2026-11-22).** Real frontend + real backend + real MongoDB verified in Chromium for send, live delivery to the other user, read receipts and reload persistence. Not yet: typing (Phase 4), group/attachment/edit/delete/reaction from the browser UI, multi-instance. Phase 3 exit criteria not formally closed: awaiting Chat 00/owner review and Chat 07 QA |
| 4 Live experience | ◐ | Presence, typing, Live Activity built (Chat 03 services, Chat 04 WS); browser-verified for presence/typing; exit criteria not formally closed (Chat 07) |
| 5 Focus Rooms | ◐ | Services, WS handlers, timer job built; Chromium run to server-timer completion; server restart recovery and 3-client drift not verified in a browser; not formally closed |
| 6 Sparks / Polls / Canvas | ◐ | Sparks and Polls built (backend, WS, frontend); live poll vote seen in Chromium. **Canvas: wire spec decided 2026-11-26, awaiting Chat 04 confirmation and schema v1.2; no service, handler or UI yet** |
| 7 Hardening & Deploy | ☐ | |

## Documents
| File | Owner | Status |
|---|---|---|
| `PROJECT_OVERVIEW.md` | 00 | ☑ v1.0 |
| `ARCHITECTURE.md` | 00 | ☑ v1.0 |
| `FOLDER_STRUCTURE.md` | 00 | ☑ v1.0 |
| `DATABASE_SCHEMA.md` | 05 | ☑ v1.3: P1 index verified (owner-run 356/356 and index present on the real DB); decisions in Sections 16, 18, 21; policy defaults need owner OK |
| `API_CONTRACT.md` | 03 | ☑ v1.3 (2026-12-04: Section 4.11 rewritten; Chat 03 confirmed A4, E3 only) |
| `WEBSOCKET_PROTOCOL.md` | 04 | ◐ **two copies**: Chat 04's (with Section 14) is the base; Chat 00 v1.1 changes and Canvas Section 12a must be merged by Chat 04. Section 14 not yet reviewed by Chat 00 |
| `CONTRACT_DECISIONS.md` | 00 | ☑ new: A to E, with CONFIRM owners |
| `COORDINATION_BRIEFS.md` | 00 | ☑ new: paste-ready brief per chat |
| `MASTER_PLAN_ERRATA.md` | 00 | ☑ new: items of the master plan that are superseded |
| `DESIGN_SYSTEM.md` | 01 | ☑ v1.3 (desktop and mobile mockups approved; Chat 01 design deliverables closed). Tablet/laptop and unmocked-screen specs unverified visually; font self-hosting pending (08) |
| `CONTRAST_REPORT.md` | 01 | ☑ v1.0 + v1.2 and v1.2.1 (mobile) addenda; built-app re-check pending (Chat 07) |
| `DEVELOPMENT_ROADMAP.md` | 00 | ☑ v1.2 (dependency tracker, integration test plan) |
| `IMPLEMENTATION_STATUS.md` | 00 | ☑ this file |
| `ENVIRONMENT_VARIABLES.md` | 08 | ☑ v1.0 |

## Chat Reports Log
| Date | Chat | Task | Result |
|---|---|---|---|
| 2026-11-15 | 00 | Master plan | Delivered `MASTER_PLAN.md` |
| 2026-11-15 | 00 | Folder script | Delivered `setup-folders.js` (not yet run by owner) |
| 2026-11-15 | 01 | Design system | Delivered `DESIGN_SYSTEM.md`; no tests (docs only) |
| 2026-11-15 | 05 | DB schema | Delivered `DATABASE_SCHEMA.md`; no code or tests |
| 2026-11-16 | 01 | Design System v1.2 final | Owner approved visuals. Delivered `tokens.css`, `index.css` (Tailwind 4.3.5 compile + Chromium computed-style check), icon set, responsive/a11y/unmocked-screen specs, contrast addendum. Responsive layouts not verified visually |
| 2026-11-15 | 00 | Remaining docs | Delivered API contract, WS protocol, roadmap, env, overview, architecture, folder structure, status |
| 2026-11-16 | 01 | Logo, mockups, contrast, v1.1 | Delivered logo (SVG/PNG), 4 mockups (dark+light), `CONTRAST_REPORT.md`, `DESIGN_SYSTEM.md` v1.1. Contrast script run; screenshots reviewed in Chromium only |
| 2026-11-16 | 01 | Mobile mockups (conv, activity, focus; dark+light) | Delivered 6 boards, 20 frames, `mobile.html`; `DESIGN_SYSTEM.md` v1.2.1, contrast addendum. Chromium only; DOM audit 0 text failures; keyboard is a placeholder; **APPROVED by owner** (see next row) |
| 2026-11-16 | 01 | Mobile approval and handoff | Owner approved all 6 mobile mockups (conv, activity, focus x dark, light). `DESIGN_SYSTEM.md` v1.3 records approval. Design handoff to Chat 02 complete; no code written |
| 2026-11-19 | 02 | Frontend final backup | Received `pulse-frontend-final.zip`. Chat 00 re-ran: `npm ci`, eslint 0 errors, vitest 15 files / 158 tests pass, vite build ok. Not run against a backend at that time. Canvas not built |
| 2026-11-19 | 00 | Contract reconciliation | Resolved Chat 02's 6 questions and 6 earlier issues in `CONTRACT_DECISIONS.md` (A, B); API v1.1, WS v1.1; roadmap tracker. Items marked CONFIRM need the owning chat |
| 2026-11-26 | 05 | Schema v1.2 | Applied Section 11: stroke `epoch` with unique `{sessionId,epoch,seq}`, FocusRoom index, Friendship hook, `Upload` model (not wired). Owner ran full suite on real MongoDB: **352 of 353 pass** (new `dbReview` 20 and `models` 15 pass, incl. Canvas clear race). 1 failure: Chat 04 `phase5.focus.test.js` restart re-arm test, failed once under load, passed 5 of 5 alone (suspected timing flake, not confirmed) |
| 2026-12-01 | 03 | Upload registry, sweeper | Registry wired (write on upload, claim on send, release on failure), dedupe before claim, `jobs/uploadSweeper.js` hourly, `destroy()` now reports failures. **Reported: 387 of 387 backend tests pass on real MongoDB (34 new), run twice; the earlier flaky restart test passed both times** (Chat 04 has not reported a fix). Mutation checks done. `canvas.service.js` not started (gate). Confirmed A4, E3. **B4 not implemented; B5 partly** (3 small gaps). Not verified: real Cloudinary `destroy()`, Atlas, multi-instance, browser attachment |
| 2026-12-04 | 05 | Review of upload work | Read-only review: database side correct, no model change. Proposed P1 (partial index on `messages.attachments.publicId`) and advised that B4 needs no new field (Option 1 or 2). Did not run Chat 03's code |
| 2026-12-05 | 03 | Round 4b | Reported: **432 of 432 backend tests pass on real MongoDB, run twice** (45 new), ESLint clean. B4 leeway built (3 hops, 10 s); B5 gaps built, `SameSite=Lax` default; sweeper `referenced()` uses the P1 index; `canvas.service.js` built (18 tests, mutation checks 8 of 10 killed, 2 equivalent survivors). No WS handler or UI for Canvas. Not verified: end-to-end canvas, real Cloudinary destroy, multi-instance sweeping. Owner has not run this tree |
| 2026-12-05 | 05 | Evidence for P1 | Owner-run: 356 of 356 tests (22 files) on 2026-12-04; `db:sync-indexes` on the real database on 2026-12-05 shows `attachments.publicId_1`. Owner's local tree predated Chat 03's later work, so that run did not include it |
| 2026-12-06 | 05 | Review of Round 4b | By reading: database side correct, no schema change; 5 findings (`epochAtStart` required; `getState` two reads; room status; authorize use; session lookup). Did not run Chat 03's code |
| 2026-12-06 | 00 | Round 4b and Canvas | Finding 1 approved, 2 deferred, 3 and 4 decided; Canvas handlers released to Chat 04 (UI held for Chat 02 until Chat 04 replies on Section C); B4 consequences accepted; process finding on out-of-sync trees (`CONTRACT_DECISIONS.md` H) |
| 2026-12-04 | 05 | P1 applied (schema v1.3) | `Message` partial index on `attachments.publicId` plus 3 new tests in `dbReview.test.js` and an index-definition check in `models.test.js`. ESLint clean. **Suite NOT RUN; the message to Chat 00 had an unfilled `<result>` placeholder, so no test result exists.** Owner must run `npm test` and `db:sync-indexes` |
| 2026-12-04 | 00 | P1, B4, B5 gaps, Canvas service gate | P1 approved; B4 decided (rotate again from head, 3 hops, text revised); B5 Origin rule revised and 3 gaps assigned; Chat 03 design notes confirmed; **`canvas.service.js` released to Chat 03** (handlers and UI still gated on Chat 04). `CONTRACT_DECISIONS.md` G, API v1.3 |
| 2026-12-13 | 03 | Final round: canvas policy (H3) | `persistStroke` now THROWS without a valid `epochAtStart` (no fallback to the session epoch). `authorize(userId, ownerType, ownerId, { write })` returns `{ canClear, canWrite }`: reads for host/participants of a room in any status; writes (stroke `end`, clear) only in `lobby`/`running`, else `CONFLICT` "Room is closed" (thrown by `authorize` with `{ write: true }` and by `clearAs`); conversations unchanged (members only). `getState` double read still deferred; no model or index change. **Full backend suite on real mongod, run twice: Test Files 27 passed (27), Tests 437 passed (437) both times; lint clean.** Mutation checks on the new code: 6 of 6 killed. **NOT RUN:** canvas WS handler/UI (not built), real Cloudinary destroy, owner-run of this tree |
| 2026-11-26 | 00 | Schema v1.2 approval | Approved v1.2; Upload `expiresAt` deviation approved; registry to be wired by Chat 03; dedupe-before-claim rule; sweeper with TTL backstop 48 h; flake routed to Chat 04 (`CONTRACT_DECISIONS.md` F) |
| 2026-11-26 | 00 | Chat 05 report, ownership, Canvas | Approved schema v1.1 with amendments; found a stroke/clear race (epoch fix required); approved proposals 4 and 7; Canvas wire spec decided and gates set; ownership of Activity/Focus/Polls/Sparks accepted (03 services, 04 handlers); Chat 03 doc points answered; `CONTRACT_DECISIONS.md` Section C and E. Chat 04 Section 14 not reviewed (file not provided) |
| 2026-11-21 | 03 | Friends, Conversations, Messages (history/read), Uploads | Added HTTP for friends, conversations (DM/group, members, mute, read, read-state), message history/single fetch, `POST /uploads` (magic-byte sniffing, 10 MB, Cloudinary adapter), plus `message.service` write functions for Chat 04's WS handlers (send/edit/delete/react/markRead; idempotent on clientId; atomic unread counters). **185 backend tests pass against real mongod** (no DB mocks). **Mocked:** only the storage adapter in upload tests, so the Cloudinary adapter is NOT tested against the real service. Bugs found by tests and fixed: invalid arrayFilter in markRead, 5-attachment cap not enforced, malformed multipart returned 500, `lastMessage` schema (sub-schema needed; documented in models README, Chat 05 to confirm). Frontend: 159 tests + build pass; right-panel toggle UI fix. **Not claimed:** full end-to-end integration; WebSocket (Chat 04) not built |
| 2026-11-21 | 03 | Activity, Focus Rooms, Polls, Sparks (HTTP + services) | Built at the owner's explicit instruction even though ARCHITECTURE 7 lists Chat 06 for these (**Chat 00 please confirm/accept the ownership change**). HTTP: `GET/PUT/DELETE /activity/me`, `GET /activity/feed`, `GET /focus-rooms`, `/focus-rooms/:id`, `/:id/messages`, `GET /polls/:id`, `GET /sparks/random`. Services for Chat 04's WS handlers: `activity.service` (emits `activity:changed`), `focus.service` (create/invite/join/leave/start/cancel/message/complete, timer helpers `completeRoomIfDue`, `completeDueRooms`, `listRunningRooms`), `poll.service` (create/vote/close), `presence.service` (`setPresenceProvider`, Chat 04 registers live presence). **223 backend tests pass against real mongod** (38 new, no mocks); lint clean. The WS handlers, the timer job and live presence are NOT built (Chat 04). Not claimed: end-to-end integration |
| 2026-11-23 | 04 | Phase 4: presence + typing | Added `ws/presence.js`, `ws/typing.js`, `ws/handlers/presence.handlers.js`; `USER_STATUS`, `TYPING_START/STOP`, `PRESENCE_UPDATE`, `TYPING_UPDATE`, real `REGISTER` snapshot; 20 s offline grace; `lastSeenAt` saved. Added `recordLastSeen` to `presence.service.js` (owner-approved, **Chat 03 to review**) and corrected my Phase 3 `typing` rate group (5/10 s was not in the protocol). No contract change; items 14-21 in `WEBSOCKET_PROTOCOL.md` for Chat 00/03. **291 backend tests pass (269 + 22 new)**, real mongod 8.3.7 + real `ws` client, lint clean, run twice without flakes; mutation check: removing the grace period or the typing membership check makes 4 tests fail. Covered: online/away/offline broadcasts, friend + shared-group audiences, no leak to strangers or self, multi-tab rules, `PING` not waking an away user, grace window and reconnect inside it, `lastSeenAt` saved and monotonic, `showPresence=false` hides everything, REGISTER snapshot, typing relay/stop/expiry/2 s gap/non-member/removed member/last-socket-closed. **Browser check:** Chromium + Vite + backend: green presence dot, "typing..." in header, list and footer, typing cleared after the draft is emptied, offline update arrived only after the 20 s grace (none at 8 s, one by 24 s). **Not verified:** away via real idle/hidden-tab detection in a browser, `showPresence` toggled live (item 15), blocked-user behaviour (item 16), >1 instance, load |
| 2026-11-26 | 05 | Model review, Canvas finalization, test plan | Read all 11 models against `DATABASE_SCHEMA.md` and the services' writes: 9 non-Canvas models match and were not changed. **Schema v1.1:** fixed the `lastMessage` pitfall in 3.4; finalized Canvas (3.10): `strokeId`, `epoch`, unique `seq` and `strokeId`, strict `points`, 2000-stroke cap, plus the canvas service contract that unblocks WS item 27 and Phase 6. Wrote `tests/http/dbReview.test.js` (concurrency for votes/joins/unread/reactions/DM creation, 10k-message cursor pagination, `explain()` index use, TTLs, Canvas constraints) and updated the canvas assertions in `models.test.js`. **Verified:** ESLint clean; a no-DB script ran the Canvas validator (10 inputs, as intended). **NOT RUN:** the new and updated DB tests and the 333-test suite: no `mongod` obtainable here (binary host blocked), nothing mocked. Proposals not applied: FocusRoom `{hostId,status,createdAt}` index, Friendship `userA<userB` hook (`DATABASE_SCHEMA.md` section 10) |
| 2026-11-24 | 04 | Phase 5: activity, polls, focus rooms | Added `activity/poll/focus.handlers.js`, `jobs/focusTimer.js`, service-event fan-out for `ACTIVITY_CHANGED`. **333 backend tests pass (lint clean); 110 under `tests/ws`** (Phase 5: 8 activity + 11 polls + 23 focus). Mutation check: breaking restart re-arm, sweep and the activity `nobody` rule made 4 tests fail, then restored. Real Chromium + real backend + real MongoDB: live poll vote, room invite without reload, join, start, timer ticks, room chat, completion via server timer (46 s, DB status `completed`). **Not verified:** multi-instance, Atlas under load, Canvas (not built). See protocol Section 14 items 22-27. |
| 2026-11-22 | 04 | Phase 3: WS server core + messaging | Added `backend/src/ws/*` (native `ws`; upgrade auth with Origin allowlist + one-time ticket; connection/room managers; heartbeat 4008; envelope; per-socket token-bucket limits with 1008 on abuse; ordered per-socket pipeline; service-event fan-out; graceful shutdown wired in `server.js`), `constants/eventTypes.js`, `validators/ws.validators.js`, handlers for PING/REGISTER/CHAT_MESSAGE/EDIT/DELETE/REACTION/READ. No contract change; gaps listed in `WEBSOCKET_PROTOCOL.md` Section 14 for Chat 00. **269 backend tests pass (223 existing + 46 new WS)** against a real mongod 8.3.7 with a real `ws` client, no mocks; lint clean; WS suite run 3x without flakes. Covered: upgrade 401/403/404, one-use ticket, READY identity, envelope errors, 16 KB close 1009, rate limit + 1008, heartbeat 4008, 5-socket cap 4003, registry cleanup, logout -> 4002, graceful shutdown 1001, identity spoofing ignored, idempotent clientId, ordering, authz for non-members (send/edit/react/delete/read), edit/delete/reaction/read fan-out, receipts hidden when `showReadReceipts=false`, group removal cuts delivery, FRIEND_UPDATED. **Browser check:** Vite dev + backend + Chromium, two users: login, live send/receive both ways, "Seen by 1", no Reconnecting banner, history after reload. **Not verified:** disabled-user upgrade (no HTTP path disables users), Render/Vercel `wss`, multi-tab 6th-socket eviction from a real browser, behaviour with Cloudinary attachments over WS (storage mocked in Chat 03 tests), load/soak. Typing, presence, activity, focus rooms, polls: not built (Phases 4-5); Canvas deferred to Phase 6 |
| 2026-11-20 | 03 | Backend foundation + auth + models | Built `backend/` (see `backend/README.md`). 11 models implemented provisionally from `DATABASE_SCHEMA.md` (**Chat 05 review pending**). Auth, users, health. 100 backend tests pass against a real mongod 8.3.7 (unit: 11, integration: 89; no mocks); lint clean. Frontend regression: 159 tests, lint, build pass. Browser run (Chromium, Vite dev + real backend): register, login, reload-refresh, logout, settings PATCH worked. **Not claimed:** full end-to-end integration (friends, conversations, activity, sockets not built) |

## Features
Legend: ☑ built and tested by its owner chat · ◐ built, partly verified · ☐ not started. "Tested" lists what was actually verified; Frontend "◐" = built by Chat 02 and unit-tested. Nothing here is a formal end-to-end pass (Chat 07 owns that).
| Feature | Backend | WS | Frontend | Tested |
|---|---|---|---|---|
| Registration / login / refresh | ☑ | — | ◐ | ◐ real-DB integration tests; browser smoke (register, login, reload-refresh, logout) |
| Profiles & settings | ☑ | — | ◐ | ◐ real-DB tests; PATCH settings seen from browser |
| Friends | ☑ HTTP | ◐ `FRIEND_UPDATED` | ◐ | ◐ real-DB tests; not browser-tested |
| Direct & group conversations | ☑ HTTP | ◐ updated/removed events | ◐ | ◐ real-DB and WS tests; group not browser-tested |
| Messaging (send/edit/delete/reply/react) | ☑ services | ☑ | ◐ | ◐ WS tests; browser: send, live receive; edit/delete/react UI not browser-tested |
| Read receipts & unread | ☑ | ☑ | ◐ | ◐ WS tests; browser "Seen by" |
| Uploads | ◐ HTTP built; registry wired and orphan sweeper built (Chat 03 report 2026-12-01); Cloudinary `destroy()` untested against the real API | — | ◐ | ◐ real-MongoDB tests incl. 3 over a real socket (reported by Chat 03); not run in a browser |
| Presence & typing | ☑ | ☑ | ◐ | ◐ WS tests; browser: green dot, typing, 20 s grace; real idle/away not verified |
| Live Activity | ☑ | ☑ | ◐ | ◐ WS tests; visibility copy for `everyone` open (E5) |
| Focus Rooms | ☑ | ☑ + timer job | ◐ | ◐ WS tests; browser to server-timer completion; restart and 3-client drift not browser-verified |
| Sparks | ☑ HTTP | — | ◐ | ◐ backend tests |
| Polls | ☑ | ☑ | ◐ | ◐ WS tests; browser live vote |
| Shared Canvas | ◐ models and `canvas.service.js` built (Chat 03 reports 18 service tests) | ☐ handlers released to Chat 04 | ☐ held for Chat 02 | ◐ model tests owner-run; service tests Chat 03-reported only |
| Deployment | ☐ | | | ☐ |

## Pending Owner Decisions
See `PROJECT_OVERVIEW.md` Section 8 (items 7 resolved: accent, logo and message layout approved 2026-11-16; 8 remain). Design (visuals, logo, palette) approved 2026-11-16.

## Approved Mockups (all owner-approved 2026-11-16)
Desktop (dark+light): main shell, conversation, Live Activity, Focus Room. Mobile (dark+light): Conversation, Live Activity, Focus Room, in `mockups/` and `mockups/mobile/`.

## Known Design Limitations
- Mockup keyboard is a generic placeholder; verify real keyboard behaviour in the built app.
- Tablet/laptop layouts and screens without mockups are specified, not visually verified.
- Built-app accessibility and contrast verification pending (Chat 07).
- Font self-hosting pending (Chat 08).
- Chat 01 review of implemented screens open until Chat 02 builds them.

## Known Issues
- Production runs with `autoIndex` off: `npm run db:sync-indexes` MUST run on deploy or unique constraints do not exist (also after the v1.2 index changes).
- Rate limits and ws tickets are in-memory (single instance, D8).
- Cloudinary adapter, including the new `destroy()`, untested against the real service (needs real credentials on staging).
- Refresh leeway (B4) and cookie-route gaps (B5) are built per Chat 03's report (not run by the owner, not tested in a browser). Residuals for Chat 07: 5 or more tabs on one stale token revoke the family; a head created while a family revoke is in flight can survive it.
- Deployment: default `SameSite=Lax`; a cross-site Vercel to Render setup needs `COOKIE_SAMESITE=none` or the Vercel rewrite.
- **Source trees out of sync:** the owner's local tree predated Chat 03's registry and sweeper work; Chat 03 did not receive my latest contract decisions. Use one git repository and give each chat the current `docs/` (`CONTRACT_DECISIONS.md` H5).
- Production index to deploy with `db:sync-indexes`: FocusRoom, Upload, Canvas, and P1 once applied.
- Test flake: `tests/ws/phase5.focus.test.js` restart re-arm test (Chat 04 to fix, `CONTRACT_DECISIONS.md` F3). Last runs: 352 of 353 (owner, 2026-11-26), then 387 of 387 twice (Chat 03, 2026-12-01, test untouched). Passing twice does not prove the flake is gone.
- Two copies of `WEBSOCKET_PROTOCOL.md` exist; merge pending (Chat 04).
- Activity `everyone` visibility: UI text promises more than v1 does (E5, owner).
- Not verified anywhere: multi-instance, load, Render/Vercel `wss`, away detection via real idle, the two-browser integration plan in `DEVELOPMENT_ROADMAP.md`.
- Resolved since the last version: models reviewed (Chat 05); frontend calls to unbuilt endpoints and "no WebSocket server" are obsolete (Chat 03 and 04 built them).

## Next Actions (full tracker with owners: `DEVELOPMENT_ROADMAP.md`)
1. Owner: run `npm test` in `backend/` and report the result (P1 tests unrun), then `db:sync-indexes` and confirm `attachments.publicId_1`. Chat 05: nothing further unless a test fails.
2. Chat 04: `CANVAS_*` handlers (released, mapping in `CONTRACT_DECISIONS.md` H4; state any objection to Section C in your first report); fix the flaky restart test and run it 10 times plus the full suite; merge `CONTRACT_DECISIONS.md` A1, A3, A6 and Section C (Canvas 12a) into the protocol; send Section 14 to Chat 00 for review.
3. Chat 03: `persistStroke` requires `epochAtStart`; `authorize` returns `canWrite` with the room-status rule (`CONTRACT_DECISIONS.md` H3). Owner: refresh the local tree from Chat 03's latest zip and run `npm test` (expect 432 of 432 per Chat 03).
4. Chat 02: Canvas UI after gate (b); small fixes D1 and D2; copy fix for E5 after the owner decides.
5. Chat 08: `vercel.json` rewrite, fonts, staging test. Chat 07: accessibility, refresh race, bcryptjs login load, then the two-browser integration test. Chat 01: review of built screens.
6. Owner: decide E5; answer `PROJECT_OVERVIEW.md` Section 8 (including Q8 room access); share the old code for the Phase 0 audit.
**The project is not complete.**
