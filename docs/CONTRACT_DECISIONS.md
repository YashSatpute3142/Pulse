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

### B4. Multi-tab refresh and token-reuse detection — DECIDED (CONFIRM: Chat 03)
Problem: rotation with reuse detection logs the user out when two refreshes carry the same cookie, or when a response is lost after the server already rotated.
- **Client (built):** single-flight per tab plus a cross-tab Web Lock (`pulse-refresh`), so tabs take turns and each sends the newest cookie. `TOKEN_REUSED` or 401 ends the session. Tested in unit tests only.
- **Server (required, new):** a **reuse leeway of 10 s** (`REFRESH_REUSE_LEEWAY_SEC=10`). If the presented token is the immediately previous token of its family and was rotated ≤ 10 s ago, treat it as a benign race: issue a new access token and the family's current refresh token, do not revoke. Older reuse, or reuse of any token other than the immediate predecessor → revoke the family and return `401 TOKEN_REUSED` (and close that user's sockets with `4002`).
- Trade-off, accepted: an attacker who steals a token has at most a 10 s window to replay the immediate predecessor; the legitimate user's next refresh then makes the stolen one stale. Chat 07 must test both paths (race inside the window, replay outside it).
- Refresh tokens are stored hashed; the family record keeps `currentHash`, `previousHash`, `rotatedAt`.

### B5. Cross-site cookie, CORS and CSRF — DECIDED (CONFIRM: Chat 03 for flags and checks, Chat 08 for hosting)
Why `SameSite=None` is not the default: Safari blocks third-party cookies and Chrome is restricting them, so a Vercel-origin page talking to a Render-origin API with a cross-site refresh cookie is unreliable.
**Preference order**
1. **Vercel rewrite** `/api/*` to the Render API. The browser sees one origin, so the cookie is first party: `HttpOnly; Secure; SameSite=Lax; Path=/api/v1/auth`. Frontend: `VITE_API_URL` empty (see B6).
2. **Custom domains on one registrable domain** (`app.<domain>` and `api.<domain>`): same-site, so `SameSite=Lax` still works; cookie `Domain` set explicitly.
3. **`SameSite=None; Secure`** only as a last resort, documented as unreliable on Safari.
**WebSocket:** a Vercel rewrite cannot carry the socket. The socket connects directly to `wss://<api-host>/ws` using the one-time ticket from `POST /auth/ws-ticket` (obtained through the rewrite with the Bearer token). No cookie is needed on the socket, so the cookie strategy does not affect it. The server checks the `Origin` header against `CLIENT_ORIGINS` on upgrade (already in protocol).
**CORS** (matters for options 2 and 3, and for local dev): exact-origin allowlist from `CLIENT_ORIGINS`, `credentials: true`, no wildcard, `Vary: Origin`.
**CSRF** (the only cookie-authenticated routes are `POST /auth/refresh` and `POST /auth/logout`; every other route uses the Bearer token and is not CSRF-able):
- `SameSite=Lax` blocks the cookie on cross-site POST.
- Defence in depth: both routes **require an `Origin` header present in `CLIENT_ORIGINS`** (fall back to `Referer` origin; neither present → 403). Browsers always send `Origin` on fetch POST, so **no frontend change is needed**.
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
10. **Clear:** `CANVAS_CLEAR` (room host, or conversation admin or owner) ACKs and broadcasts `CANVAS_CLEARED { ownerType, ownerId, userId, epoch }`.
11. **Access:** conversation members or room participants, verified through services at `CANVAS_JOIN`; leaving the conversation or room removes the socket from the canvas room.
12. **Cursors:** the design shows collaborator cursors but the protocol has no cursor event. v1 shows a collaborator's dot only while they draw, taken from the last point of their `CANVAS_UPDATED` frames. No new event.
13. **Out of v1:** undo; stroke selection; late joiners receiving the early part of a stroke that is still in flight (they see it only after reload or rejoin). Accepted limitation.
**Release gates:** (a) Chat 04 confirms Section 12a and Chat 05 ships schema v1.2: then Chat 03 builds `canvas.service.js`, Chat 04 the handlers. (b) Chat 04 confirms Section 12a: Chat 02 may build the Canvas UI against it (mock transport until the backend lands). Chat 00 gives the release; nobody starts before that.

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
