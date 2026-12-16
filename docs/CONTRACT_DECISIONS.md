# PULSE — CONTRACT DECISIONS LOG
Owner: Chat 00. Date: 2026-11-19. Applies to: `API_CONTRACT.md` v1.1, `WEBSOCKET_PROTOCOL.md` v1.1, `ARCHITECTURE.md`, `ENVIRONMENT_VARIABLES.md`.
Status words: **DECIDED** (Chat 00 decision, binding for all chats) · **CONFIRM** (the named chat must confirm or object in its next report; silence is not agreement, and no code may depend on it until confirmed) · **OPEN** (needs owner).
Every change below is **additive or a clarification of a gap**. No existing field, event or endpoint was renamed or removed. Where the frontend (Chat 02) already built to an assumption, the decision matches it unless stated.

Evidence: `pulse-frontend-final.zip` was unpacked and run on 2026-11-19: `npm ci`, `eslint` (0 errors), `vitest` (15 files, 158 tests pass), `vite build` (ok). The frontend was NOT run against a real backend (none exists yet), so nothing below is integration-tested.

---

## A. Chat 02's six open questions

### A1. Presence snapshot shape — DECIDED (CONFIRM: Chat 04)
`REGISTER` ACK: `data: { presence: [ { userId, status: 'online'|'away'|'offline', lastSeenAt? } ] }`.
- Contains only users the caller is allowed to see (friends and members of shared conversations), after applying their `showPresence` setting (hidden users are listed as `offline` without `lastSeenAt`, or omitted; the client treats absent = offline).
- It is a **full snapshot**: the client replaces its presence cache. Later changes arrive as `PRESENCE_UPDATE`.
- Frontend already accepts this array form (`presenceCache.applySnapshot`). No frontend change.

### A2. Activity type IDs — DECIDED (already in `DATABASE_SCHEMA.md` 3.6)
Wire ids are exactly: `studying`, `coding`, `gaming`, `music`, `working`, `break`, `available`. Unknown id → `VALIDATION_ERROR`. Chat 02's list matches.
Additional limits, now in the contract: `label` ≤ **60** chars (schema `maxlength: 60`), `expiresInMin` integer 1–1440, `visibility` ∈ `everyone|friends|nobody`.
**Frontend defect found:** `features/activity/constants.js` has `MAX_LABEL = 80`. Must be **60**. Owner: Chat 02 (one-line fix).

### A3. ROOM_JOIN reply and system lines — DECIDED (CONFIRM: Chat 04, Chat 06)
- `ROOM_JOIN` ACK `data: { room: FocusRoom, messages: RoomMessage[], serverNow }`; `messages` = last 50, **oldest first**.
- `serverNow` is an ISO 8601 string everywhere (`READY`, `ROOM_STATE`, `ROOM_TIMER_UPDATE`, ACK). The client also tolerates epoch ms, but the server must send ISO.
- `RoomMessage { id, roomId, senderId|null, sender: User|null, kind: 'text'|'join'|'leave'|'start'|'complete', text, createdAt }`.
  - `senderId: null` and `sender: null` mean a **system line**. The frontend renders any message with `!senderId` as a system line.
  - For system lines the **server writes the final `text`** (for example `Meera joined`, `Session started · 25:00`, `Session complete`). The client prints `text` as is and never builds system text.
  - `sender` is an embedded summary `User` so the client does not need a participant lookup (the frontend already reads `m.sender?.displayName`).
- System lines are delivered by `ROOM_MESSAGE_NEW` like normal lines and are stored (schema 3.8 `kind`).
- `ROOM_CREATE` ACK `data: { room }`. The host is a participant from creation (status `lobby`); the socket joins `focus:<id>` only through `ROOM_JOIN` (idempotent, safe to call twice).

### A4. Upload field name — DECIDED (CONFIRM: Chat 03)
Multipart field name is **`file`**. If `conversationId` is sent it must be appended **before** `file` (multer reads fields in order). The frontend sends only `file`.

### A5. `attachments` in `CHAT_MESSAGE` — DECIDED; registry built (Chat 05, schema 3.11), wiring and sweeper: Chat 03 (see `DATABASE_SCHEMA.md` Section 13)
The contract had a gap: the upload response hides `publicId`, yet the server must "re-verify the descriptor belongs to the uploader".
Decision:
- Client sends the `Attachment` object **exactly as returned by `POST /uploads`** (`kind, url, name, mime, size, width?, height?`). Frontend already does this.
- Server ignores any extra field and verifies `url` against an **uploads registry** `{ uploaderId, url, publicId, createdAt, usedAt }` written at upload time. Unknown url, other uploader, or already used in another message → `FORBIDDEN`. `publicId` is taken from the registry, never from the client.
- **New collection `uploads`** (TTL 24 h on unused rows) must be added to `DATABASE_SCHEMA.md` by Chat 05. Until then, nothing may be built that relies on client-supplied `publicId`.
- Limits unchanged: ≤ 5 attachments, text or attachments required, text ≤ 4000.
- `Message.type` for attachment-only messages: `image` if all attachments are images, otherwise `file`; with text it stays `text`. The frontend renders from `attachments[]` and does not branch on this.

### A6. Poll events — DECIDED (CONFIRM: Chat 06, Chat 04)
- `POLL_CREATE` ACK `data: { poll, message }` (same objects as `POLL_CREATED`). Frontend uses both.
- `POLL_VOTE` ACK `data: { pollId, counts, myVote, closedAt }`. Vote on a closed or expired poll → `CONFLICT`; non-member → `NOT_FOUND`; option not in poll → `VALIDATION_ERROR`; single-choice poll with more than one id → `VALIDATION_ERROR`. `optionIds: []` retracts.
- `POLL_UPDATED` stays `{ pollId, counts, closedAt }` to all conversation members. **Additive:** the voter's own *other* sockets also receive a copy with `myVote: string[]` so their tabs stay in sync. Never any voter list for anonymous polls. `closedAt` is `null` while open.
- `POLL_CLOSE` ACK `data: { pollId, counts, closedAt }`, then `POLL_UPDATED` to members.
- `GET /polls/:id` returns the full `Poll` including `myVote` (already in the shape).
- Frontend applies optimistic votes and rolls back on error: compatible.

---

## B. Six previously reported issues

### B1. `PATCH /users/me/privacy` vs `/users/me/settings` — DECIDED
`API_CONTRACT.md` 4.2 wins: **`PATCH /users/me/settings`**. `/privacy` is a planning-time name only. Chat 02 already uses `/settings`. `MASTER_PLAN.md` gets an erratum (see `MASTER_PLAN_ERRATA.md`).

### B2. CSS Modules vs Tailwind v4 — DECIDED
**Tailwind CSS v4** (owner instruction 2026-11-15, `PROJECT_OVERVIEW.md` Section 4, `DESIGN_SYSTEM.md` Section 5). No CSS Modules. The master plan line is superseded (erratum).

### B3. Handoff README says v1.2, package is v1.3 — DECIDED, FIXED
Package README renamed to v1.3 and now lists the mobile mockups. Verified: Chat 02's `tokens.css` and `index.css` are byte-identical to the v1.3 package files (no drift).

### B4. Multi-tab refresh and token-reuse detection — DECIDED 2026-12-04 (revised; CONFIRM: Chat 03 implements, Chat 07 tests)
Problem: rotation with reuse detection logs the user out when two refreshes carry the same cookie, or when a response is lost after the server already rotated.
- **Client (built):** single flight per tab plus a cross-tab Web Lock (`pulse-refresh`), so tabs normally take turns. `TOKEN_REUSED` or 401 ends the session. Unit-tested only.
- **Server (not yet built; Chat 03 report 2026-12-01 confirms today any re-presented rotated token revokes the family):** a **reuse leeway of 10 s** (`REFRESH_REUSE_LEEWAY_SEC=10`), implemented as **"rotate again from the head" (Chat 05's Option 1)**. No new `RefreshToken` field is needed: `revokedAt` (the rotation time) and `replacedBy` already encode the chain. The earlier text that asked for `currentHash/previousHash/rotatedAt` and for returning "the family's current refresh token" is **withdrawn**: tokens are stored only as hashes, so an earlier-issued raw token cannot be returned.
- **Rule.** A presented token that is already revoked is a benign race only if all of these hold: it was revoked by rotation (it has `replacedBy`); following `replacedBy` reaches an unrevoked head with no `replacedBy` of its own within **at most 3 hops**; and **every** revocation along that path happened within the last 10 s. The three-hop walk is needed because several simultaneous requests with the same old token each rotate the head again. Then: atomically claim the head (`findOneAndUpdate({ _id: head, revokedAt: null }, { $set: { revokedAt: now } })`), insert a new head, set `replacedBy` on the claimed head, return a new access token and set the new cookie. A request that loses the head-claim race re-reads the chain and retries **once**; it must not treat that loss as theft.
- **Anything else is reuse:** an older revoked token, a token revoked by logout or revoke-all (no `replacedBy`, or a revoked head), or a path longer than 3 hops or older than 10 s revokes the whole family, returns `401 TOKEN_REUSED`, and closes that user's sockets with `4002`.
- **Residual risk, accepted:** if two simultaneous responses reach the browser in the opposite order from the server's, the cookie can end up holding the older of the two tokens; the next refresh after more than 10 s then looks like reuse and the user is signed out once. This needs a browser without Web Locks, near-simultaneous refreshes and network reordering, so it should be rare; the lost-response case (the more likely one) is handled. Chat 07 measures it; if it shows up, the alternative is to keep the raw successor encrypted for 15 s in a small TTL collection (Chat 05's Option 2: a new secret and collection), or to derive tokens from the family id with an HMAC (weaker if the secret leaks). Neither is chosen now.
- **Trade-off, accepted:** an attacker who steals a token has at most 10 s per legitimate rotation to replay it; the legitimate user's next refresh makes the stolen one stale.
- **Tests (Chat 03 unit/integration, Chat 07 attack paths):** two simultaneous refreshes with one token both succeed and the user stays signed in; five simultaneous (the 4th and 5th exceed the hop limit and must be handled deliberately, not silently); replay after 11 s fails with `TOKEN_REUSED` and revokes the family; lost-response retry with the old token succeeds; a logged-out token never uses the leeway.

### B5. Cross-site cookie, CORS and CSRF — DECIDED (CONFIRM: Chat 03 for flags and checks, Chat 08 for hosting)
Why `SameSite=None` is not the default: Safari blocks third-party cookies and Chrome is restricting them, so a Vercel-origin page talking to a Render-origin API with a cross-site refresh cookie is unreliable.
**Preference order**
1. **Vercel rewrite** `/api/*` to the Render API. The browser sees one origin, so the cookie is first party: `HttpOnly; Secure; SameSite=Lax; Path=/api/v1/auth`. Frontend: `VITE_API_URL` empty (see B6).
2. **Custom domains on one registrable domain** (`app.<domain>` and `api.<domain>`): same-site, so `SameSite=Lax` still works; cookie `Domain` set explicitly.
3. **`SameSite=None; Secure`** only as a last resort, documented as unreliable on Safari.
**WebSocket:** a Vercel rewrite cannot carry the socket. The socket connects directly to `wss://<api-host>/ws` using the one-time ticket from `POST /auth/ws-ticket` (obtained through the rewrite with the Bearer token). No cookie is needed on the socket, so the cookie strategy does not affect it. The server checks the `Origin` header against `CLIENT_ORIGINS` on upgrade (already in protocol).
**CORS** (matters for options 2 and 3, and for local dev): exact-origin allowlist from `CLIENT_ORIGINS`, `credentials: true`, no wildcard, `Vary: Origin`.
**CSRF** (the only cookie-authenticated routes are `POST /auth/refresh` and `POST /auth/logout`; every other route uses the Bearer token and is not CSRF-able):
- `SameSite=Lax` blocks the cookie on cross-site POST. **The production default is `Lax`** (revised 2026-12-04; Chat 03 had `None`); `COOKIE_SAMESITE=none` is an explicit, documented last-resort choice.
- Defence in depth (**revised 2026-12-04**; the earlier "neither present → 403" was too strict and gave no CSRF benefit, because a cross-site browser request always carries `Origin`): both routes check, in order: `Origin` present → must be in `CLIENT_ORIGINS`, and the literal `Origin: null` is rejected; else `Referer` present → its origin must be in `CLIENT_ORIGINS`; else if `Sec-Fetch-Site` is present and is not `same-origin` or `none` → reject; else (a client with none of these headers, i.e. not a browser: curl, tests) → allow. **No frontend change is needed.** Chat 03 already does the `Origin` and `Sec-Fetch-Site` parts; the `Referer` fallback and `Origin: null` rejection are still to add.
- Responses to these routes are never cacheable (`Cache-Control: no-store`).
**Chat 08 must test on the deployed staging:** login persists across reload in Chrome and Safari; the upload size through the rewrite (hosting limits can differ from the API's 10 MB, so this is unverified); `wss` works through the host's proxy.

### B6. Empty `VITE_API_URL` — DECIDED (already supported)
Verified in code: `API_BASE = trimSlash(VITE_API_URL) + '/api/v1'`, so empty gives `/api/v1` (same-origin; Vite dev proxy or Vercel rewrite). **Must keep working** (Chat 07 regression check).
**Rule:** `VITE_API_URL` may be empty. **`VITE_WS_URL` must be an explicit `wss://` URL in every production build**, because the socket cannot go through the rewrite; empty is for the dev proxy only. `.env.example` and `ENVIRONMENT_VARIABLES.md` updated. Suggested for Chat 02 (small, optional): warn at build time if a production build has an empty or `ws://` `VITE_WS_URL`.

---

## C. Shared Canvas: wire spec (2026-11-26, DECIDED; CONFIRM: Chat 04, Chat 02, Chat 05)
Supersedes the earlier "blocked" note. Storage and the service steps are in `DATABASE_SCHEMA.md` 3.10 (v1.1) plus the epoch amendment (Section 11, item 1). This section fixes what travels on the wire. Chat 04 pastes it into `WEBSOCKET_PROTOCOL.md` as Section 12a (their copy, which also has Section 14, is the base).
1. **Ids:** `strokeId` is client-generated (UUID or similar), matches `^[A-Za-z0-9_-]{8,64}$`, unique per canvas.
2. **Coordinates:** x and y normalised 0..1. The canvas has a fixed **4:3** logical area; every client letterboxes it inside the pane so strokes align on all screens. (Decision made here because the design spec has no ratio; Chat 01 may veto before Chat 02 builds.)
3. **`size`:** integer 1..32, in units where canvas width = 1000. Rendered width = `size × canvasWidthPx / 1000`.
4. **`tool`:** `pen | eraser | line | rect | ellipse`. For `line`, `rect`, `ellipse`, `points` is `[x0,y0,x1,y1]` (start and current end); each frame replaces the previous end, and the stored stroke is the last frame. `eraser` is stored like a pen stroke and drawn with destination-out; its `color` is ignored.
5. **`color`:** `#RRGGBB`, required except for `eraser`. The server checks only the format; the six-ink palette is UI.
6. **Frames:** `CANVAS_UPDATE { ownerType, ownerId, strokeId, phase: start|move|end, tool, color, size, points }`, ≤ 100 points per frame, ≤ 1000 points per stroke, `points` may be empty only on `end`. Client batches at ≥ 50 ms (limit 20 frames/s per socket).
7. **Relay:** other participants receive `CANVAS_UPDATED` (same payload plus `userId`) for every phase. Not persisted until `end`. No ACK for `CANVAS_UPDATE`.
8. **Errors for `CANVAS_UPDATE`:** an `ERROR` whose `replyTo` is the frame id: `FORBIDDEN` (not a participant), `VALIDATION_ERROR`, `CONFLICT` with message "Canvas is full" when the 2000-stroke cap is hit on `end`. A stroke dropped because a clear happened mid-stroke is dropped silently; clients discard in-flight strokes when `CANVAS_CLEARED` arrives.
9. **Join:** `CANVAS_JOIN` ACK and `CANVAS_STATE` both carry `{ ownerType, ownerId, strokes: [{ strokeId, authorId, seq, tool, color, size, points }], seq, epoch }`, ordered by `seq` (`epoch` is additive).
10. **Clear:** `CANVAS_CLEAR` (room host; in a group conversation the admin or owner; **in a direct conversation either member**, clarified 2026-12-06 to match Chat 03's `canClear`) ACKs and broadcasts `CANVAS_CLEARED { ownerType, ownerId, userId, epoch }`.
11. **Access:** conversation members or room participants, verified through services at `CANVAS_JOIN`; leaving the conversation or room removes the socket from the canvas room.
12. **Cursors:** the design shows collaborator cursors but the protocol has no cursor event. v1 shows a collaborator's dot only while they draw, taken from the last point of their `CANVAS_UPDATED` frames. No new event.
13. **Out of v1:** undo; stroke selection; late joiners receiving the early part of a stroke that is still in flight (they see it only after reload or rejoin). Accepted limitation.
**Release gates (updated 2026-12-06):** `canvas.service.js` is built (Chat 03). The `CANVAS_*` handlers are **released to Chat 04 now**, on the condition that Chat 04's first report states any objection to this Section C (changes go through Chat 00). The Canvas UI stays **held for Chat 02** until Chat 04 has replied on Section C, so the UI is not built on a wire format that is still being questioned; then Chat 00 releases it (mock transport until the handlers land).

## D. Chat 02 follow-ups (frontend side, small)
| # | Item | Owner |
|---|---|---|
| D1 | `MAX_LABEL` 80 → 60 | 02 |
| D2 | Optional build-time warning for empty or `ws://` `VITE_WS_URL` in production | 02 |
| D3 | Settings page layout deviates from `DESIGN_SYSTEM.md` Section 9 (sub-list + detail); flagged by Chat 02 for Chat 01 review | 01 decides |
| D4 | Fix any shape mismatch found when the real backend exists (integration) | 02 |

---

## E. Decisions of 2026-11-26 (Chat 05 report, Chat 03 and Chat 04 open items)
**E1. Schema v1.1 approved**, with amendments (v1.2) listed in `DATABASE_SCHEMA.md` Section 11: stroke `epoch` (a real race found in review), FocusRoom index (proposal 4, approved), Friendship `userA < userB` hook (proposal 7, approved), uploads registry still missing (A5).
**E2. Ownership (DECIDED):** Activity, Focus Rooms, Polls, Sparks: HTTP and services stay with Chat 03, WS handlers and the timer job with Chat 04, frontend with Chat 02. `ARCHITECTURE.md` Section 7 updated. Chat 03 recorded that the owner asked for this; the owner may override. Canvas: service to Chat 03, handlers to Chat 04, frontend to Chat 02. Chat 06 is not engaged.
**E3. Chat 03's doc points:** `/health` raw shape accepted; strict 10/min/IP limiter on register, login and password change only accepted (refresh and ws-ticket are called by every tab, so a per-IP limit of 10 would lock out shared networks); `bcryptjs` accepted as a dependency (pure JS, no native build) provided cost stays ≥ 12, and Chat 07 load-tests concurrent logins for event-loop lag (the socket server shares the process) and reports; Cloudinary variables required in production now that uploads exist.
**E4. Chat 03's provisional defaults accepted** (all in `constants/limits.js`): invite-only focus rooms (pending owner Q8), ≤ 20 participants, ≤ 20 invitations, ≤ 3 open hosted rooms per user, host leaving a lobby cancels it, activity expiry ≤ 24 h, poll auto-close ≤ 7 days, room chat history readable only by host and people who joined.
**E5. OPEN (owner):** the activity visibility option "Everyone" is shown as "Anyone on Pulse can see this", but v1 as built only shows activities to friends (the feed has no discovery surface). Choose: (a) keep the behaviour and change the helper text and the option so it is not misleading (Chat 01 and Chat 02), or (b) build a way for non-friends to see it (needs a design). Until decided, `everyone` behaves like `friends`.
**E6. Not decided here:** Chat 04's `WEBSOCKET_PROTOCOL.md` Section 14 (items 4 and 14 to 27) was not attached, so Chat 00 has not reviewed it. Send that file and Chat 00 will answer item by item. Two copies of the protocol now exist (Chat 04's with Section 14, Chat 00's v1.1); Chat 04's is the base and must receive A1, A3, A6 and Section C.
**E7. Still open from 2026-11-19:** A5 (uploads registry). The schema Chat 05 sent does not have it and Chat 03's report does not say how the attachment ownership check was done. Chat 03 and Chat 05 must answer.

## F. Decisions of 2026-11-26 (evening): Chat 05 schema v1.2
**F1.** Schema v1.2 approved (details in `DATABASE_SCHEMA.md` Section 13). Canvas race fix accepted; gate (a) for the backend Canvas work is now half open: it still needs Chat 04's confirmation of Section C.
**F2.** A5 and E7 are resolved: registry deviation (`expiresAt`) approved; Chat 03 wires the registry; dedupe-before-claim rule; sweeper with TTL backstop at 48 h.
**F3. Test flake:** `tests/ws/phase5.focus.test.js` "after a server restart the timer is re-armed from MongoDB and the room still completes" failed once in the full run and passed 5 of 5 alone. Chat 05's explanation (endsAt +900 ms; the member connects after the second server starts) is plausible but is an inference, not a confirmed cause. Chat 04 owns the fix: use `endsAt` +3000 ms and a 6000 ms wait as suggested, or better, connect the member before the restart and make the test not depend on connection time, then run the file repeatedly (10 runs) and the full suite. It is a test timing problem, not evidence of a product defect, but the timer recovery behaviour matters (protocol Section 9), so the test must stay and be made reliable, not skipped.

---

## G. Decisions of 2026-12-04 (Chat 05 review of the upload work; Chat 03 report of 2026-12-01)
**G1. P1 approved:** partial index `messageSchema.index({ 'attachments.publicId': 1 }, { partialFilterExpression: { 'attachments.publicId': { $exists: true } } })`. Reason: it makes "is this file referenced by a message" an exact lookup. Sequence matters (autoIndex is off in production): Chat 05 adds it with its explain and text-only tests, the index is deployed with `db:sync-indexes`, **then** Chat 03 drops the `_id` time window and the 120 s assumption in `referenced()`. Nobody removes the window before the index exists. The `uploads.usedAt` index Chat 03 suggested is **rejected** (Chat 05's reasoning accepted: it adds write cost to every upload and does not fix the real cost). Finding 3 (Rule A sort) deferred until the registry is large.
**G2. B4 decided: Option 1, rotate again from the head,** with the clarifications and withdrawn text in B4 above. Chat 03 had asked for a `RefreshToken` field: not needed (Chat 05).
**G3. B5 gaps:** (a) Origin/Referer rule revised in B5 (Referer fallback, `Origin: null` rejected, no-header non-browser clients allowed); (b) add `Cache-Control: no-store` to `/auth/refresh` and `/auth/logout`; (c) production default `COOKIE_SAMESITE=lax`. All three are small changes for Chat 03; each needs a test.
**G4. Chat 03's six design notes: confirmed** (sweeper claims before destroying; `expiresAt` restored as `createdAt + 48 h`; failed deletes retried; registry row removed once the file is destroyed; sweeper runs 60 s after boot then hourly, safe with several instances). Note 3 is superseded by G1.
**G5. Canvas gate (a), changed for the service only.** Chat 03 and Chat 05 are both waiting on it. `canvas.service.js` is persistence only and is fully specified by the approved schema 3.10 (v1.2): it does not depend on the wire details still waiting for Chat 04's confirmation. **Chat 03 is released to build `canvas.service.js` now.** The `CANVAS_*` handlers (Chat 04) and the Canvas UI (Chat 02) stay gated on Chat 04 confirming Section C; Chat 00 has received nothing from Chat 04 since 2026-11-26.
**G6. New verification items:** the Cloudinary adapter's `destroy()` changed and is untested against the real API (owner or Chat 08, on staging with real credentials); an attachment sent from the real browser UI (integration test X9).

---

## H. Decisions of 2026-12-06 (Chat 03 report of 2026-12-05, Chat 05 review Section 20)
**H1. Accepted as reported by Chat 03 (not run by Chat 00 or the owner):** B4 leeway built as decided (3 hops, 10 s, rotate again from the head, one retry), B5 gaps built, `Cache-Control: no-store`, default `SameSite=Lax`, sweeper `referenced()` uses the P1 index, `canvas.service.js` built. Chat 03 reports 432 of 432 tests on real MongoDB, run twice, 45 new; the owner has not yet run this tree.
**H2. B4 consequences accepted:** five or more tabs racing on the **same** stale token exceed the hop cap and the family is revoked (the client's Web Lock normally prevents this); a reuse revoke closes all of that user's sockets with `4002`. Two residuals go to Chat 07 to measure, not to block: a second lost head-claim returns plain 401 without revoking, and a head inserted by a request that is racing a family revoke can survive that revoke (a revoked family could briefly keep one usable token; closing it needs a family-level revoke marker, a schema change that is not worth making unless Chat 07 shows it is reachable).
**H3. Canvas service policy:**
- `persistStroke` requires `epochAtStart` (Chat 05 finding 1; throws if missing).
- `authorize` returns `canWrite` as well as `canClear`: read access for host and participants of a room in any status; write only while the room is `lobby` or `running`, else `CONFLICT` "Room is closed". Conversations: members only, as built.
- Handler: `authorize` on join, on `end` before persisting, and on clear; `start` and `move` only check that the socket is already in the canvas room.
- `getState` double read: deferred.
**H4. Mapping for Chat 04 (from Chat 03's report):** the `start` frame calls `currentEpoch()` and the socket remembers it with the buffered points; `end` calls `persistStroke(authorId, ownerType, ownerId, stroke, epochAtStart)`; status `created` relays/does nothing more, `duplicate` is acknowledged silently, `dropped` is silent, CONFLICT "Canvas is full" becomes an `ERROR` with `replyTo` the `end` frame id; `getState` is the `CANVAS_JOIN` ACK and `CANVAS_STATE` payload; `clearAs` returns `{ epoch }` for `CANVAS_CLEARED`. For shape tools the stored points are the last frame's four numbers (Section C item 4).
**H5. Process finding (needs the owner):** Chat 03 reports that it did not receive my latest `CONTRACT_DECISIONS.md` (G1 to G5) and had to work from the task message; Chat 05 reports the owner's local tree predated Chat 03's registry and sweeper work; the "r2" zip lacked earlier work. Several chats are editing copies of the same files and the pieces are being merged by hand. Recommendation: put the backend and frontend in one git repository, commit each chat's delivery separately in the order received, and give every chat the current `docs/` folder with each task. Chat 00 cannot enforce this and is only seeing what is attached.
**H6. Deployment note for Chat 08:** with `SameSite=Lax` as the default, a cross-site Vercel to Render setup needs `COOKIE_SAMESITE=none` (explicit) or the Vercel rewrite, which remains the preferred route.

**H7 (2026-12-13).** Chat 03's final round implements H3 as decided (see `IMPLEMENTATION_STATUS.md`). One clarification from its report: `authorize(..., { write: true })` throws `CONFLICT` "Room is closed"; `clearAs` returns FORBIDDEN to a non-host before it checks status. Both are accepted. For Chat 04: `ERROR` with `replyTo` = the `end` frame id covers "Canvas is full" and "Room is closed". Test-flake rule for Chat 04: a test that waits for an event must match the specific event (type and payload), never "the next message".

---
## I. Decisions of 2026-12-14 (Chat 04 final round; protocol Section 14 items 34, 37, 38, 40)
Basis: Chat 04's merged `WEBSOCKET_PROTOCOL.md`, its report, and Chat 03's code (`canvas.service.js` read for item I3). The owner ran the combined tree: 28 files, 461 of 461 passed. Chat 00 ran nothing.
**I1. A point is an x,y pair** (Section C item 6, confirmed). A frame has at most 100 points (200 numbers); a stroke at most 1000 points (2000 numbers). Chat 04's validators are correct.
**I2. Batching and rate limit.** Clients send `start` and `end` at once and batch `move` frames at 60 ms or more (about 16 per second). The server limit for `CANVAS_UPDATE` is **30 frames per second sustained, burst 40** (Chat 04 changes the bucket; Section 4 row updated). This leaves room for `start` and `end`, so a lost `end` (stroke never stored) does not happen with a well-behaved client. Three violations in 60 s still close the socket with `1008`.
**I3. Clearing in a direct conversation: either member.** My note of 2026-12-06 (Section C item 10, "to match Chat 03's `canClear`") was wrong: `canvas.service.authorize` gives `canClear` only to owner or admin, both members of a direct conversation have role `member`, and Chat 03's test asserts they cannot clear. I wrote that without reading the code. The decision is on the product: a direct conversation has no admin, so otherwise nobody could ever clear it. Chat 03 changes `authorize` (direct: any active member; group: admin or owner, as built) and the test. The UI asks for confirmation before clearing because there is no undo.
**I4. HTTP leave of a focus room (item 37):** Chat 03 emits a room-membership event from `focus.service` when a participant leaves or is removed over HTTP; Chat 04 removes that user's sockets from `canvas:room:<id>` (and `focus:<id>`). Until then a leaver can only relay unstored `start`/`move` frames; `end` already fails with `FORBIDDEN`.
**I5. Client rules; Canvas UI released to Chat 02.** No blocking objection remains. Chat 02 builds against `WEBSOCKET_PROTOCOL.md` Section 12a with these rules:
- Ignore a relayed `end` for a `strokeId` already held (item 35).
- Drop a remote in-flight stroke from the display after **10 s** without a frame (author disconnected or `end` lost). It was never stored.
- On `CANVAS_CLEARED`, discard every in-flight stroke, remote and own.
- On an `ERROR` whose `replyTo` is the own `end` frame id, remove the own stroke and show the message ("Canvas is full", "Room is closed").
- After a reconnect, send `CANVAS_JOIN` again and replace all local canvas state with the returned strokes.
- Keep the 4:3 ratio in one constant (Chat 01 has not yet replied on the ratio; a veto would change one constant). Collaborator dots only while drawing (item 12). Clear needs a confirmation dialog; in a group conversation show it only to admins and owners, in a direct conversation to both members, and in a room to the host.
**I6. Other items of Section 14 (answered by reading Chat 04's table, not by reviewing the code):**
- Confirmed as built: 1, 3, 6, 7, 10, 18, 19, 20, 22 to 26, 28 to 33, 35, 36, 39, 41.
- Item 2: array snapshot confirmed. Item 4: no per-message `CONVERSATION_UPDATED`; the debounced refetch stays.
- Items 9 and 13: add close code 1011 to Section 1 and the 2 MB slow-consumer rule to Section 12 (Chat 04 edits the file).
- Item 5 (extra read per read event): optimisation, deferred. Item 15 (`showPresence` changes only take effect at the next presence change): deferred until after the integration test.
- Item 16 (blocked users): **decided**: a block hides presence and typing between the two users in every shared conversation. Needs a block check from a service (Chat 03) and the filter in Chat 04 (X28); before launch, not before the integration test.
- Item 17 (`lastSeenAt` for users who were already offline): not exposed in v1; the UI shows "Offline" until an offline event arrives. Chat 01 and Chat 02 may ask for it later.
- Item 14: `recordLastSeen` stays; Chat 03 has not yet reported a review of it (low risk, one atomic `$max`).
- Item 25 limits (3 open rooms per host, 20 participants, 20 invitations) remain provisional pending the owner.
**I7. Activity test flake (X25) is not fixed.** `phase5.activity.test.js` is byte-identical in Chat 03's and Chat 04's final zips. A clean owner run does not close it.
