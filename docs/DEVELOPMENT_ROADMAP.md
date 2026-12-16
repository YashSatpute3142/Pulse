# PULSE — DEVELOPMENT ROADMAP
Owner: Chat 00. Version 1.2 (2026-11-26: tracker updated after the Chat 03, 04, 05 reports; phase content unchanged). Rule: finish and test one phase before starting the next. Within a phase, chats work in parallel only after that phase's contract is in `/docs`.

## Phase 0 — Audit & Foundation Docs
**Lead:** 00 · **Output:** audit report, migration map, approved `/docs`
- Inspect existing frontend, backend, WebSocket code, dependencies, env/deploy config.
- List what works (keep), what is mocked (replace), what is missing.
- Map old files to the new structure (`FOLDER_STRUCTURE.md`) without breaking working features.
- Run `node setup-folders.js` (or merge into existing repo).
**Exit:** audit approved by owner, open questions answered (`PROJECT_OVERVIEW.md` Section 8).
**Status:** docs written; audit blocked on code access.

## Phase 1 — Design, Data, Backend Foundation
**Leads:** 01, 05, 03
- 01: finalize design tokens, logo mark, component visual mockups (needs owner decisions).
- 05: Mongoose models + indexes from `DATABASE_SCHEMA.md`, `db:sync-indexes` script.
- 03: `server.js`, `app.js`, `config/env.js` (zod), `db.js`, error handler, `ApiError`, `asyncHandler`, logger, `/health`, rate-limit and validate middleware.
**Exit:** server boots, connects to MongoDB, health returns ok, all indexes created, `.env.example` complete, unit tests for env/error handling pass.

## Phase 2 — Auth, Frontend Shell, Socket Connection
**Leads:** 03, 02, 04
- 03: register, login, refresh rotation, logout, `/auth/me`, `/auth/ws-ticket`, user search/profile endpoints.
- 02: Vite + Tailwind v4 setup, tokens, `components/ui` baseline, router, providers, `api/client` (401 → refresh → retry), `RequireAuth`, login/register pages, `AppShell` skeleton, `ConnectionBanner`.
- 04: ws server (upgrade auth, connectionManager, heartbeat, envelope, router, rate limiter), `READY`/`REGISTER`; 02: `SocketProvider` with backoff.
**Exit:** login persists across refresh; refresh-token reuse revokes family; authenticated socket connects and survives a forced disconnect; unauthenticated upgrade rejected.

## Phase 3 — Messaging
**Leads:** 03, 04, 05, 02
- Friends and requests; conversations (direct + group); history pagination; `CHAT_MESSAGE` (idempotent), edit, delete, replies, reactions, read receipts, unread counts; uploads (Cloudinary); conversation search.
- Frontend: conversation list, message list (infinite query), composer, reply/reaction UI, attachment preview, optimistic send with failure/retry state.
**Exit:** two browsers chat in real time; history persists after refresh; unread/read states correct; group works; unauthorized access to another's conversation fails over HTTP and WS.

## Phase 4 — Live Experience
**Leads:** 04, 06, 02
- Presence (grace period, multi-tab), typing indicators, Live Activity (publish, clear, expiry, visibility filtering), activity panel and feed.
**Exit:** friend sees activity change within ~1 s; `nobody` visibility hides it from everyone; expiry broadcasts clear; presence correct with 2 tabs.

## Phase 5 — Focus Rooms
**Leads:** 06, 04
- Create, invite, join/leave, host start/cancel, server timer, drift sync, room chat, system lines, completion event and notification, restart recovery job, empty-room cancellation.
**Exit:** timers match across 3 clients within 1 s; server restart mid-session still completes on time; non-invited stranger cannot join.

## Phase 6 — Advanced Modules
**Lead:** 06 (one module at a time, each fully separate)
1. Sparks (static list, `GET /sparks/random`, composer card).
2. Polls (create, vote atomically, live counts, close, anonymous).
3. Canvas (join, draw, throttled batches, persist on stroke end, clear).
**Exit:** 20 parallel votes by one user count once; two users draw simultaneously and see each other; late joiner receives current strokes.

## Phase 7 — Hardening & Deploy
**Leads:** 07, 08
- 07: full QA/security checklist, concurrency and reconnect tests, mobile viewports (360/768/1280), slop-table design review, contrast check in both themes, `npm audit`.
- 08: Vercel + Render config, cookie/CORS decision, `wss` verification, env docs, CI (lint, test, build), health check, log config, MongoDB Atlas production setup, self-hosted fonts.
**Exit:** production build passes, deployed staging works end to end, all Critical/High bugs closed.

## Definition of Done (every task)
Implemented · linted · tests run and results reported honestly · docs updated · Implementation Report delivered · no fake data presented as real.

## Risk Register
| Risk | Mitigation |
|---|---|
| Existing code conflicts with new structure | Phase 0 migration map, incremental moves |
| Cross-site cookie issues (Vercel ↔ Render) | Chat 08 decides rewrite vs `SameSite=None` early (Phase 2) |
| Render free tier sleeps, drops sockets | Reconnect logic + health ping; note in deploy docs |
| In-memory presence lost on restart | Clients reconnect, presence rebuilt from sockets; only `lastSeenAt` persisted |
| Canvas flooding | Throttle, batch, size limits, persist on stroke end |
| Contract drift between chats | All changes via Chat 00; doc first, code second |

## Dependency and Coordination Tracker (2026-11-19)
Chat 00 cannot message other chats: the owner relays them. "Brief" = text the owner pastes to that chat (see `COORDINATION_BRIEFS.md`).
| ID | Dependency | Blocks | Owner | Next action | Status |
|---|---|---|---|---|---|
| X1 | Backend and WS built to the contracts | All integration tests | 03, 04, 05 | Each chat confirms the CONFIRM items in `CONTRACT_DECISIONS.md` in its next report | Backend and WS built through Phase 5 (reports 2026-11-20 to 11-26); CONFIRM items not yet answered |
| X2 | Upload registry wired in `POST /uploads` and `CHAT_MESSAGE` (dedupe before claim) | Attachments end to end | 03 | Wire and test, per `DATABASE_SCHEMA.md` 3.11 and 13 | **Done** (Chat 03 report 2026-12-01; not run by Chat 00) |
| X3 | Refresh reuse leeway 10 s and Origin check on cookie routes | Multi-tab login safety | 03 | Implement; Chat 07 tests race and replay | Open |
| X4 | Cookie/hosting strategy on staging (rewrite, `wss`, upload size) | Deploy | 08 | `vercel.json` rewrite, env, staging test in Chrome and Safari | Open |
| X5 | Canvas wire spec (`CONTRACT_DECISIONS.md` C) | Canvas UI, handlers, service | 04 confirms; 00 releases | Merge as Section 12a | Decided 2026-11-26, awaiting Chat 04 |
| X12 | Schema v1.2: stroke epoch, index, hook | `canvas.service.js` | 05 | Done and approved 2026-11-26; follow-up: Upload TTL constant to 48 h | Done (one follow-up) |
| X13a | `canvas.service.js` | Canvas feature | 03 | Built; follow-ups H3 (`epochAtStart` required, `canWrite`) | **Built** (Chat 03-reported tests) |
| X13b | `CANVAS_*` handlers (04) | Canvas feature | 04 | Build per Section C and H4 | **Built** (Chat 04: 24 tests; owner-run 461 of 461); follow-ups X26, X27 |
| X13c | Canvas UI (02) | Canvas feature | 02 | Per `CONTRACT_DECISIONS.md` I5 | **Released 2026-12-14** |
| X14 | Review of protocol Section 14 (items 4, 14 to 27) | Protocol sign-off | 00 | Owner sends Chat 04's `WEBSOCKET_PROTOCOL.md` | Waiting on file |
| X15 | Owner decision E5 (activity `everyone` wording) and Q8 (room access) | Copy fix, policy | Owner | Decide | Open |
| X6 | Design review of Focus, Activity, poll screens, tablet and laptop layouts (and Settings layout deviation) | Design sign-off of built UI | 01 | Review screenshots at 390 / 820 / 1280 / 1440, both themes | Open (needs built app running) |
| X7 | Accessibility and contrast on the built app | Release | 07 | Run `CONTRAST_REPORT` Sections 8 and 9 checks plus keyboard, screen reader | Open |
| X8 | Font self-hosting | Production | 08 | Self-host Space Grotesk, Inter, JetBrains Mono (as in `DESIGN_SYSTEM` 3) | Open |
| X9 | Two-browser, two-user integration test | Phase 3 to 5 exit criteria | 07 runs, 02 fixes frontend, 03/04/06 fix backend | Start when X1 reports ready | Waiting on X1 |
| X10 | Frontend small fixes (`MAX_LABEL` 60, optional prod `VITE_WS_URL` warning) | None | 02 | Apply | Open |
| X11 | Phase 0 audit of the old codebase | Migration | 00 | Needs the owner to share the code | Blocked on owner |

## Integration test plan (X9), runs after X1
Two browsers (or one normal and one private window), users A and B who are friends.
1. Register A and B; reload each; stay logged in. Open A in two tabs; reload both at once (no logout).
2. A to B direct message; B sees it live, unread count, read receipt; reload shows history; reconnect after a forced socket drop; send while offline then retry.
3. Reply, react, edit, delete; attachment upload and send; unauthorised access to another conversation fails over HTTP and WS.
4. Presence (two tabs, 20 s grace), typing, Live Activity visibility `friends` vs `nobody`, expiry.
5. Focus Room: create, invite, join, start; timers within 1 s on three clients; server restart mid-session; stranger cannot join; system lines.
6. Poll: create, vote from both, 20 parallel votes count once, close; anonymous shows no voters.
7. Refresh-token race inside and outside the 10 s window.
Deliverable: Chat 07 report with each step pass/fail and screenshots; failures routed to the owning chat. Canvas is excluded until X5 is resolved.
| X16 | Upload orphan sweeper (`jobs/uploadSweeper.js`), TTL backstop 48 h | Production readiness (storage leaks) | 03 | Built hourly in `server.js` | **Done** (real Cloudinary destroy untested, see X21) |
| X17 | Flaky Chat 04 test (restart re-arm) | Reliable CI | 04 | Fix; 10 repeated runs plus full suite | Open (see X25) |
| X18 | B4 refresh leeway (rotate again from head, 3 hops) | Multi-tab login safety | 03 build, 07 test | Per `CONTRACT_DECISIONS.md` B4 | **Built** (Chat 03 report 2026-12-05); owner has not run; browser untested |
| X19 | B5 gaps: Referer fallback and `Origin: null`, `no-store`, default `SameSite=Lax` | Cookie safety | 03 | Three small changes with tests | **Built** (Chat 03 report 2026-12-05) |
| X20 | P1 index on `messages.attachments.publicId`, then simplify `referenced()` | Sweeper cost at scale | 05 then 03 | Apply, `db:sync-indexes`, then change the query (in that order) | **Done**: owner-run 356/356, index on the real DB, Chat 03 simplified `referenced()` |
| X21 | Cloudinary `destroy()` against the real API; attachment from the real browser UI | Uploads verified | 08 / owner, 07 | Staging with real credentials; part of X9 | Open |
| X22 | Canvas service follow-ups: `epochAtStart` required; `canWrite` and room status | Canvas handlers | 03 | Per `CONTRACT_DECISIONS.md` H3 | **Done** (Chat 03 report 2026-12-13; 23 canvas tests) |
| X23 | One git repository; each chat's delivery committed in order; current `docs/` given to every chat | Avoid lost or stale work | Owner | `CONTRACT_DECISIONS.md` H5 | Open |
| X24 | Owner runs the current backend tree (Chat 03's latest zip) and reports the count | Verification | Owner | `npm test`; expect 437 of 437 | **Done 2026-12-13**: 437 of 437 on the second run; the first run had 3 flaky activity failures (X25) |
| X25 | Flaky `tests/ws/phase5.activity.test.js` (3 tests got an earlier `ACTIVITY_CHANGED` than the one awaited) | Reliable CI | 04 | Wait for the specific event (match on payload), then 10 runs of that file plus the full suite | Open |
| X26 | DM canvas clear (either member) and an event when a participant leaves or is removed from a room over HTTP | Canvas correctness | 03 | `CONTRACT_DECISIONS.md` I3, I4; update the test that says DM members cannot clear | Open |
| X27 | Canvas rate limit 30/s burst 40; protocol edits (close code 1011, 2 MB slow-consumer rule); remove sockets from `canvas:room:<id>` on the new event | Canvas correctness | 04 | `CONTRACT_DECISIONS.md` I2, I4 | Open |
| X28 | Block rule for presence and typing (a block hides both between the pair) | Privacy | 03 + 04 | `CONTRACT_DECISIONS.md` I6; before launch, not before the integration test | Open |
