# PULSE — WEBSOCKET PROTOCOL v1.1 + Section 14 (Chat 04 implementation notes)
> Merged 2026-12-14 by Chat 04: Chat 00's v1.1 text (which already carries `CONTRACT_DECISIONS.md` A1, A3, A6) plus Section C as Section 12a, plus Chat 04's Section 14 (Phases 3 to 6). Section 14 was not overwritten.
Owner: Chat 04 (WebSocket). Consumers: Chat 02, Chat 06. Approved by Chat 00.
Native `ws` only. **No Socket.IO.**

## 1. Connection
1. Client `POST /api/v1/auth/ws-ticket` (authenticated) → `{ ticket }` (one-time, 30 s).
2. Client opens `wss://<host>/ws?ticket=<ticket>`.
3. Server verifies origin (allowlist `CLIENT_ORIGINS`) and ticket on HTTP upgrade. Failure → reject upgrade (401/403), no socket.
4. Server binds `userId` to the socket and sends `READY`.
5. Client sends `REGISTER` (optional resume info).

Close codes: `1000` normal, `1001` going away, `1008` policy violation (rate limit abuse), `1009` message too big, `1011` server error while setting up the connection (for example the database failed while loading memberships; the client reconnects with backoff), `4001` unauthenticated, `4002` session revoked (logout/password change), `4003` too many connections, `4008` heartbeat timeout.

Reconnect (client): exponential backoff 1 s → 30 s with jitter; fresh ticket each attempt; on success invalidate cached queries (see `ARCHITECTURE.md` Section 4). Do not reconnect on `4001`/`4002` (go to login).

## 2. Envelope
All frames are UTF-8 JSON text, max **16 KB** (canvas batches ≤ 8 KB).
```json
{ "v": 1, "type": "CHAT_MESSAGE", "id": "uuid", "ts": 1731700000000, "payload": {} }
```
| Field | Rule |
|---|---|
| `v` | must be `1` |
| `type` | one of the types below; unknown → `ERROR UNKNOWN_TYPE` |
| `id` | client-generated UUID for client→server events; used for ack correlation |
| `ts` | sender clock, informational only (server uses its own time) |
| `payload` | object validated by the zod schema for `type` |

**Identity is never taken from the payload.** Any `userId`, `senderId`, or `sender` field sent by the client is ignored and stripped.

### Server replies
```json
{ "v":1, "type":"ACK",   "ts":..., "payload": { "replyTo":"<id>", "ok":true, "data":{} } }
{ "v":1, "type":"ERROR", "ts":..., "payload": { "replyTo":"<id>|null", "code":"FORBIDDEN", "message":"..." } }
```
Every client→server event except `PING`, `TYPING_*`, `CANVAS_UPDATE` gets exactly one `ACK` or `ERROR`.

Error codes: `INVALID_JSON`, `INVALID_ENVELOPE`, `UNKNOWN_TYPE`, `VALIDATION_ERROR`, `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `RATE_LIMITED`, `PAYLOAD_TOO_LARGE`, `CONFLICT`, `INTERNAL`.

## 3. Pipeline (every client event)
`parse JSON → size check → envelope check → rate limit → type lookup → zod payload validation → service call (authorization inside) → ACK → broadcast to authorized sockets only`.
Handlers contain no business logic and no direct DB access.

## 4. Rate Limits (token bucket per socket)
| Group | Limit |
|---|---|
| Default | 30 events / 10 s |
| `CHAT_MESSAGE`, `ROOM_MESSAGE` | 10 / 10 s |
| `TYPING_START` | 1 / 2 s per conversation |
| `CANVAS_UPDATE` | 30 / s sustained, burst 40 (clients batch `move` frames at 60 ms or more; Section 15) |
| `MESSAGE_REACTION` | 15 / 10 s |
Sustained abuse (3 violations in 60 s) → close `1008`.

## 5. Client → Server Events
| Type | Payload | Notes |
|---|---|---|
| `PING` | `{}` | optional app-level ping; server replies `PONG` |
| `REGISTER` | `{ activeConversationId?, activeRoomId? }` | server (re)joins socket to the user's conversations/rooms via services, replies `ACK` with `data: { presence: [ { userId, status, lastSeenAt? } ] }` (full snapshot of users the caller may see; client replaces its cache) |
| `USER_STATUS` | `{ status: 'online'\|'away' }` | client idle detection; `offline` is derived by server |
| `CHAT_MESSAGE` | `{ conversationId, clientId, text?, attachments?: Attachment[], replyTo? }` | text or attachments required, text ≤ 4000, attachments ≤ 5. `attachments` are the objects returned by `POST /uploads`, unchanged; the server verifies them against its uploads registry. Idempotent on `clientId`. ACK `data: { message }` |
| `MESSAGE_EDIT` | `{ messageId, text }` | sender only, text messages, within 24 h |
| `MESSAGE_DELETE` | `{ messageId }` | sender, or group admin/owner |
| `MESSAGE_REACTION` | `{ messageId, emoji, action: 'add'\|'remove' }` | emoji must be a single emoji grapheme, ≤ 20 distinct per message |
| `MESSAGE_READ` | `{ conversationId, messageId }` | updates pointer, zeroes unread |
| `TYPING_START` / `TYPING_STOP` | `{ conversationId }` | no ACK |
| `ACTIVITY_UPDATE` | `{ type, label?, visibility?, expiresInMin? }` | `type` ∈ `studying coding gaming music working break available`; `label` ≤ 60; `expiresInMin` 1–1440 |
| `ACTIVITY_CLEAR` | `{}` | |
| `ROOM_CREATE` | `{ title, durationSec, inviteUserIds? }` | host = caller and first participant (status `lobby`). ACK `data: { room }`. Socket joins `focus:<id>` only via `ROOM_JOIN` |
| `ROOM_INVITE` | `{ roomId, userIds[] }` | host only |
| `ROOM_JOIN` | `{ roomId }` | access check; joins socket to `focus:<id>`; ACK `data: { room, messages (last 50, oldest first), serverNow }`; idempotent |
| `ROOM_LEAVE` | `{ roomId }` | |
| `ROOM_START` | `{ roomId }` | host only, lobby → running |
| `ROOM_CANCEL` | `{ roomId }` | host only |
| `ROOM_MESSAGE` | `{ roomId, text }` | ≤ 500, participants only |
| `POLL_CREATE` | `{ conversationId, question, options: string[2..8], multiple?, anonymous?, closesInMin? }` | creates message + poll. ACK `data: { poll, message }` |
| `POLL_VOTE` | `{ pollId, optionIds: string[] }` | empty array retracts vote. ACK `data: { pollId, counts, myVote, closedAt }`. Closed → `CONFLICT`; non-member → `NOT_FOUND`; bad option or too many for single choice → `VALIDATION_ERROR` |
| `POLL_CLOSE` | `{ pollId }` | creator only. ACK `data: { pollId, counts, closedAt }` |
| `CANVAS_JOIN` | `{ ownerType: 'conversation'\|'room', ownerId }` | ACK `data: { ownerType, ownerId, strokes: [{ strokeId, authorId, seq, tool, color, size, points }], seq, epoch }` (Section 12a item 9) |
| `CANVAS_LEAVE` | `{ ownerType, ownerId }` | |
| `CANVAS_UPDATE` | `{ ownerType, ownerId, strokeId, phase: 'start'\|'move'\|'end', tool, color, size, points }` | `points` flat normalized `[x,y,...]`, ≤ 100 points per frame; stroke persisted on `end` only. No ACK; failures are an `ERROR` with `replyTo` = the frame id (Section 12a item 8) |
| `CANVAS_CLEAR` | `{ ownerType, ownerId }` | room host / conversation admin or owner (Section 12a item 10; see Section 14 item 38 for the direct-conversation conflict). ACK `data: { epoch }` |

## 6. Server → Client Events
| Type | Payload | Sent to |
|---|---|---|
| `READY` | `{ userId, serverNow, heartbeatSec: 30 }` | the socket |
| `PONG` | `{}` | the socket |
| `ACK` / `ERROR` | see Section 2 | the socket |
| `SESSION_REVOKED` | `{}` | then close `4002` |
| `PRESENCE_UPDATE` | `{ userId, status: 'online'\|'away'\|'offline', lastSeenAt? }` | friends and shared-conversation members who may see presence (`showPresence`) |
| `MESSAGE_NEW` | `{ message }` | conversation members (including sender's other tabs) |
| `MESSAGE_EDITED` | `{ conversationId, messageId, text, editedAt }` | members |
| `MESSAGE_DELETED` | `{ conversationId, messageId, deletedAt }` | members |
| `MESSAGE_REACTION_UPDATED` | `{ conversationId, messageId, reactions }` | members |
| `MESSAGE_READ_UPDATED` | `{ conversationId, userId, lastReadMessageId }` | members (respects `showReadReceipts`) |
| `CONVERSATION_UPDATED` | `{ conversation }` | members (created, renamed, members changed, unread changed) |
| `CONVERSATION_REMOVED` | `{ conversationId }` | removed member |
| `TYPING_UPDATE` | `{ conversationId, userId, typing: boolean }` | other members; server auto-expires after 5 s |
| `FRIEND_UPDATED` | `{ userId, friendship }` | both users |
| `ACTIVITY_CHANGED` | `{ userId, activity\|null }` | users allowed to see it (visibility filtered per recipient) |
| `ROOM_INVITED` | `{ room, invitedBy }` | invited users |
| `ROOM_STATE` | `{ room, serverNow }` | participants (full state on any change) |
| `ROOM_PARTICIPANT_JOINED` / `ROOM_PARTICIPANT_LEFT` | `{ roomId, user, at }` | participants |
| `ROOM_MESSAGE_NEW` | `{ roomId, message: RoomMessage }` | participants (includes system lines). `RoomMessage { id, roomId, senderId\|null, sender: User\|null, kind: 'text'\|'join'\|'leave'\|'start'\|'complete', text, createdAt }`; `senderId: null` = system line and the server writes `text` |
| `ROOM_TIMER_UPDATE` | `{ roomId, status, endsAt, serverNow }` | participants; on start and every 15 s as drift correction |
| `ROOM_COMPLETED` | `{ roomId, completedAt, durationSec }` | participants and invited users |
| `ROOM_CANCELLED` | `{ roomId }` | participants |
| `POLL_CREATED` | `{ poll, message }` | conversation members |
| `POLL_UPDATED` | `{ pollId, counts, closedAt }` (+ `myVote: string[]` only in the copy sent to the voter's own sockets) | members; voters list never sent for anonymous polls |
| `CANVAS_STATE` | `{ ownerType, ownerId, strokes, seq, epoch }` (same as the `CANVAS_JOIN` ACK) | joiner only |
| `CANVAS_UPDATED` | same shape as `CANVAS_UPDATE` plus `userId` | other canvas participants |
| `CANVAS_CLEARED` | `{ ownerType, ownerId, userId, epoch }` | canvas participants |

All `serverNow` values are ISO 8601 strings.

## 7. Rooms (server-side membership)
| Room key | Members | Joined |
|---|---|---|
| `user:<id>` | all sockets of the user | on connect |
| `conv:<id>` | members' sockets | on connect/`REGISTER` and when added to a conversation |
| `focus:<id>` | participants' sockets | `ROOM_JOIN` |
| `canvas:<type>:<id>` | participants who sent `CANVAS_JOIN` | access verified through services |
Removal from a conversation or room immediately removes the user's sockets from that room.

## 8. Presence & Typing
- Online when ≥ 1 socket. When the last socket closes, wait **20 s**; if none reconnects, broadcast `offline` and persist `lastSeenAt`.
- `away` set by `USER_STATUS`; any user event returns to `online`.
- Typing is ephemeral (never persisted), keyed `userId+conversationId`, auto-stop after 5 s without `TYPING_START`.
- Users with `showPresence=false` always appear `offline` to others.

## 9. Focus Timer Contract
- Server is the only authority. Start sets `endsAt = now + durationSec`.
- Clients compute remaining = `endsAt − (Date.now() + offset)` where `offset = serverNow − Date.now()` measured when the event arrived. Display only; never decide completion locally.
- `ROOM_TIMER_UPDATE` every 15 s corrects drift. Server timer fires `ROOM_COMPLETED` at `endsAt`; after a restart `jobs/focusTimer.js` re-arms from MongoDB.

## 10. Idempotency & Ordering
- `CHAT_MESSAGE` dedupes on `(conversationId, clientId)`; a retry returns the original message in `ACK`.
- Messages are ordered by `_id`. Clients insert by `_id`, replacing optimistic rows matched by `clientId`.
- No server replay. After reconnect the client refetches via HTTP.

## 11. Heartbeat
Server sends WebSocket `ping` frames every 30 s; a socket that has not answered `pong` by the next cycle is terminated with `4008`. Browsers answer automatically. Application-level `PING`/`PONG` is optional for latency display.

## 12. Limits
Max sockets per user: 5 (oldest closed with `4003`). Max frame 16 KB. Max room participants 20. Max conversation fan-out 50. **Slow consumers:** a socket with more than 2 MB of unsent data (`bufferedAmount`) is terminated instead of being buffered further; the client reconnects and refetches (Section 1).

## 12a. Canvas
_Copied from `CONTRACT_DECISIONS.md` Section C (DECIDED 2026-11-26, Chat 00); the numbered items below are the wire contract. Chat 04's handler notes and its response to this section are in Section 14, items 28 to 41._
Supersedes the earlier "blocked" note. Storage and the service steps are in `DATABASE_SCHEMA.md` 3.10 (v1.1) plus the epoch amendment (Section 11, item 1). This section fixes what travels on the wire. Chat 04 pastes it into `WEBSOCKET_PROTOCOL.md` as Section 12a (their copy, which also has Section 14, is the base).
1. **Ids:** `strokeId` is client-generated (UUID or similar), matches `^[A-Za-z0-9_-]{8,64}$`, unique per canvas.
2. **Coordinates:** x and y normalised 0..1. The canvas has a fixed **4:3** logical area; every client letterboxes it inside the pane so strokes align on all screens. (Decision made here because the design spec has no ratio; Chat 01 may veto before Chat 02 builds.)
3. **`size`:** integer 1..32, in units where canvas width = 1000. Rendered width = `size × canvasWidthPx / 1000`.
4. **`tool`:** `pen | eraser | line | rect | ellipse`. For `line`, `rect`, `ellipse`, `points` is `[x0,y0,x1,y1]` (start and current end); each frame replaces the previous end, and the stored stroke is the last frame. `eraser` is stored like a pen stroke and drawn with destination-out; its `color` is ignored.
5. **`color`:** `#RRGGBB`, required except for `eraser`. The server checks only the format; the six-ink palette is UI.
6. **Frames:** `CANVAS_UPDATE { ownerType, ownerId, strokeId, phase: start|move|end, tool, color, size, points }`, ≤ 100 points per frame, ≤ 1000 points per stroke (a point is an x,y pair: 200 and 2000 numbers), `points` may be empty only on `end`. Client batches `move` frames at ≥ 60 ms; `start` and `end` go at once (limit 30 frames/s, burst 40, per socket).
7. **Relay:** other participants receive `CANVAS_UPDATED` (same payload plus `userId`) for every phase. Not persisted until `end`. No ACK for `CANVAS_UPDATE`.
8. **Errors for `CANVAS_UPDATE`:** an `ERROR` whose `replyTo` is the frame id: `FORBIDDEN` (not a participant), `VALIDATION_ERROR`, `CONFLICT` with message "Canvas is full" when the 2000-stroke cap is hit on `end`. A stroke dropped because a clear happened mid-stroke is dropped silently; clients discard in-flight strokes when `CANVAS_CLEARED` arrives.
9. **Join:** `CANVAS_JOIN` ACK and `CANVAS_STATE` both carry `{ ownerType, ownerId, strokes: [{ strokeId, authorId, seq, tool, color, size, points }], seq, epoch }`, ordered by `seq` (`epoch` is additive).
10. **Clear:** `CANVAS_CLEAR` (room host; in a group conversation the admin or owner; **in a direct conversation either member**, decided 2026-12-14, Section 15 item 4; the service change is with Chat 03) ACKs and broadcasts `CANVAS_CLEARED { ownerType, ownerId, userId, epoch }`.
11. **Access:** conversation members or room participants, verified through services at `CANVAS_JOIN`; leaving the conversation or room removes the socket from the canvas room.
12. **Cursors:** the design shows collaborator cursors but the protocol has no cursor event. v1 shows a collaborator's dot only while they draw, taken from the last point of their `CANVAS_UPDATED` frames. No new event.
13. **Out of v1:** undo; stroke selection; late joiners receiving the early part of a stroke that is still in flight (they see it only after reload or rejoin). Accepted limitation.
**Release gates (updated 2026-12-06):** `canvas.service.js` is built (Chat 03). The `CANVAS_*` handlers are **released to Chat 04 now**, on the condition that Chat 04's first report states any objection to this Section C (changes go through Chat 00). The Canvas UI stays **held for Chat 02** until Chat 04 has replied on Section C, so the UI is not built on a wire format that is still being questioned; then Chat 00 releases it (mock transport until the handlers land).

## 13. Change Process
New or changed events require: proposal to Chat 00, update of this file, then implementation in `backend/src/ws/handlers` and `frontend/src/socket/handlers`. Event type constants live in `constants/eventTypes.js` on both sides and must match this file.

## 14. Implementation Notes — Phase 3 (Chat 04, 2026-11-22)
Built: server core, session (`PING`, `REGISTER`) and messaging (`CHAT_MESSAGE`, `MESSAGE_EDIT/DELETE/REACTION/READ`). No event name, envelope or payload above was changed. The items below fill gaps the protocol left open; **each is reported to Chat 00 for confirmation**.

| # | Topic | What the server does | Needs Chat 00 |
|---|---|---|---|
| 1 | ACK `data` for `MESSAGE_EDIT/DELETE/REACTION/READ` | Section 5 gives none: sends `data: {}` (the broadcast carries the result). `CHAT_MESSAGE` ACK is `{ message }`; `REGISTER` ACK is `{ presence }` (shape: item 2) | confirm |
| 2 | `REGISTER` presence snapshot | **Phase 4:** friends + online members of the user's conversations; offline users are omitted (frontend treats absent as offline). **Since 2026-12-14 (CONTRACT_DECISIONS A1): an array `{ presence: [ { userId, status } ] }`**; Phases 4 and 5 had sent an object map `{ <userId>: { status } }`, which the frontend also accepts. `lastSeenAt` is never included (item 17) | none |
| 3 | Who gets `MESSAGE_NEW/EDITED/DELETED/REACTION_UPDATED` | Every socket of the `memberIds` the service returns for that write, **except the sending socket** (it has the ACK). Delivery does not depend on `conv:<id>` room state, so it is correct the moment membership changes | confirm |
| 4 | `CONVERSATION_UPDATED` after a new message | **Not** sent per message (a 50-member group would cost 50 reads per message). Sent when a conversation is created/renamed/members change/mute. The frontend already refetches the list (debounced) for unread counts. Protocol text says "unread changed" | **decide**: per-message push or not |
| 5 | `MESSAGE_READ_UPDATED` audience | Sockets in `conv:<id>`; if the reader has `showReadReceipts=false`, only the reader's own sockets. Needs one `auth.service.me()` read per event | Chat 03 could add `memberIds` + `showReadReceipts` to the `message:read` event to save that read |
| 6 | Upgrade rejection | HTTP `401` bad/used/expired ticket or inactive user, `403` Origin not in `CLIENT_ORIGINS`, `404` path other than `/ws`, `503` while shutting down. **No `Origin` header is accepted** (non-browser clients, same as HTTP CORS); the ticket is still required | confirm |
| 7 | `id` on client frames | Required (non-empty string, max 64) on every client frame including `PING` and `TYPING_*`; missing → `ERROR INVALID_ENVELOPE` | confirm |
| 8 | Not-yet-implemented types | Phase 4+ types get `ERROR UNKNOWN_TYPE`, except no-reply types (`PING`, `TYPING_*`, `CANVAS_UPDATE`) which are dropped silently. `CANVAS_*` is registered since Phase 6 (items 28 to 41); `CANVAS_UPDATE` still has no ACK | none |
| 9 | Close code `1011` | Used if connect-time setup fails (DB error loading memberships). **Added to Section 1 on 2026-12-15** | none |
| 10 | Per-socket ordering | Events of one socket are processed strictly in order; at most 50 queued, extra → `ERROR RATE_LIMITED` | confirm |
| 11 | Frames > 16 KB | `ws` closes the socket with `1009` (before any parsing) | none |
| 12 | Rate limiter | Token bucket per socket and group as Section 4. Phase 3 had set a 5/10 s `typing` bucket that Section 4 does not contain; **corrected in Phase 4** to a 30/10 s outer abuse bound, with Section 4's rule (1 `TYPING_START` per 2 s per conversation) enforced in `ws/typing.js` | none |
| 13 | Slow consumers | A socket with > 2 MB unsent is terminated. **Added to Section 12 on 2026-12-15** | none |

Registered handlers live in `backend/src/ws/handlers/*.handlers.js`; `ws/index.js` lists them in `ALL_HANDLERS`.

### Phase 4 notes — presence and typing (Chat 04, 2026-11-23)
Built: `USER_STATUS`, `TYPING_START/STOP`, `PRESENCE_UPDATE`, `TYPING_UPDATE`, the `REGISTER` snapshot, the 20 s offline grace and `lastSeenAt` persistence. No event name, envelope or payload was changed.

| # | Topic | What the server does | Needs Chat 00 / 03 |
|---|---|---|---|
| 14 | `lastSeenAt` persistence | No service wrote `User.lastSeenAt`. With the owner's approval Chat 04 added `recordLastSeen(userId, at)` to `presence.service.js` (one atomic `$max` update, so it can never move backwards). It is saved when the grace period ends, even for users with `showPresence=false` | **Chat 03: review/adopt** |
| 15 | `showPresence` changed while connected | Takes effect at the user's next presence change (connect, away, offline). No service event announces a settings change | **Chat 03: emit e.g. `user:settings`** so the change is instant |
| 16 | Blocked users | Presence goes to friends and to online members of shared conversations; typing to members of the conversation. A block does not (yet) hide presence or typing between two members of the same group or DM | **decide** the rule; needs a block check from a service |
| 17 | `lastSeenAt` for users already offline | Only sent inside the offline `PRESENCE_UPDATE`. No HTTP serializer exposes `lastSeenAt` and the snapshot omits offline users, so "last seen" cannot be shown for someone who was offline before you connected | **decide** whether Chat 03 should expose it |
| 18 | Status model | Per socket: `online`/`away`. User: `online` if any tab is online, `away` if all are, offline after the 20 s grace. Any client event except `PING` and `USER_STATUS` returns that socket to `online` | confirm |
| 19 | `PRESENCE_UPDATE` audience | Friends (`listFriends`) + online members of the conversations the user is in (socket rooms), never the user. Costs one friends read per presence change, none per message | confirm |
| 20 | Typing | Every accepted `TYPING_START` is relayed (the client resends every 3 s and expires entries after 6 s), re-arms the 5 s auto-stop and is limited to one relay per 2 s per socket and conversation (extra STARTs only re-arm). Typing stops at once when the user's last socket closes. Sender's own tabs never receive it. A socket that is not in `conv:<id>` is ignored without an ERROR | confirm |
| 21 | Scale | Presence and typing state is in memory (single instance, D8) | none |

### Phase 5 notes — activity, polls, focus rooms, timer (Chat 04, 2026-11-24)

| # | Topic | What the server does | Needs Chat 00 / 03 |
|---|---|---|---|
| 22 | Phase 5 delivery model | Room events (`ROOM_*`, `POLL_*`) go to the audience user ids returned by the service, i.e. all tabs of those users, **including the sender's other tabs and the sender** for room events (the frontend updates state from events). `focus:<id>` sockets are used for timer drift ticks only. | none |
| 23 | Polls | `POLL_CREATE` ACK `{poll, message}`; `POLL_CREATED` to members except the sender socket. `POLL_VOTE` ACK `{pollId, counts, myVote, closedAt}`; `POLL_UPDATED {pollId, counts, closedAt}` to others. **Since 2026-12-14 (A6):** the voter's other sockets also get a `POLL_UPDATED` copy with `myVote`; everyone else gets counts only. `POLL_CLOSE` ACK + `POLL_UPDATED` to all including the closer. Expiry by time emits no event (the frontend hides it locally). | Chat 00: confirm |
| 24 | Activity | `ACTIVITY_UPDATE` ACK `{activity}`, `ACTIVITY_CLEAR` ACK `{}`. `ACTIVITY_CHANGED` (service event) fans out: visibility `nobody` gives friends `null` and the owner the real value; clear gives everyone `null`. Time expiry emits no event. | none |
| 25 | Focus rooms | Handlers: `ROOM_CREATE/INVITE/JOIN/LEAVE/START/CANCEL/MESSAGE`; events `ROOM_INVITED`, `ROOM_STATE {room, serverNow}`, `ROOM_PARTICIPANT_JOINED/LEFT`, `ROOM_MESSAGE_NEW`, `ROOM_TIMER_UPDATE`, `ROOM_COMPLETED`, `ROOM_CANCELLED` (also sent to invited users). `ROOM_JOIN` ACK `{room, messages (oldest first), serverNow}` with `serverNow` an ISO 8601 string since 2026-12-14 (A3; Phases 5 had sent epoch ms in `READY`, `ROOM_STATE`, `ROOM_TIMER_UPDATE` and the ACKs). The service returns the last 50 messages newest first; the handler reverses them to oldest first (A3). Authorization, limits (3 open rooms per host, 20 participants, provisional) come from Chat 03 services. Disconnect does not remove a participant. User objects are picked so email is not leaked. | Chat 00/03: confirm limits |
| 26 | Server timer | `jobs/focusTimer.js`: one precise timeout per running room, 15 s drift ticks, sweep every 4th tick (60 s), re-armed from MongoDB at startup, atomic `completeRoomIfDue` so completion fires once. Single instance (D8). | none |
| 27 | Canvas | Built in Phase 6, see below. | see items 28 to 41 |

### Phase 6 notes — canvas, and conformance fixes (Chat 04, 2026-12-14)
Built: `CANVAS_JOIN`, `CANVAS_LEAVE`, `CANVAS_UPDATE` (start, move, end), `CANVAS_CLEAR`; events `CANVAS_STATE`, `CANVAS_UPDATED`, `CANVAS_CLEARED`. Wire format exactly as Section 12a; no event name, envelope or payload was changed. Handlers: `backend/src/ws/handlers/canvas.handlers.js`; shape checks in `validators/ws.validators.js`; persistence and authorization only through `services/canvas.service.js` (H3, H4).

| # | Topic | What the server does | Needs |
|---|---|---|---|
| 28 | Authorization points | `CANVAS_JOIN`: `authorize` (read). Stroke `end`: `authorize(..., { write: true })` before `persistStroke`. `CANVAS_CLEAR`: `clearAs`. `start` and `move`: only check that the socket is already in `canvas:<type>:<id>` (otherwise `ERROR FORBIDDEN` "Join the canvas first.") | none |
| 29 | Stroke state | Per socket and canvas, in memory: `{ epoch, tool, color, size, points }` per stroke being drawn. `start` calls `currentEpoch()` and remembers it; `end` calls `persistStroke(userId, ownerType, ownerId, stroke, epochAtStart)`. Max 8 strokes in flight per socket and canvas (oldest dropped), 32 finished strokeIds remembered | none |
| 30 | Frame checks | Shape and size by zod (colour `#RRGGBB` unless eraser, size 1..32, coordinates 0..1, at most 200 numbers per frame); then in the handler: empty `points` only on `end`, an even count, shapes exactly 4 numbers, tool/colour/size cannot change within a stroke, at most 1000 points (2000 numbers) per stroke. Pen and eraser frames append points, shape frames replace them, so a shape stores the last frame's four numbers. Failures: `ERROR VALIDATION_ERROR` with `replyTo` = the frame id | see item 34 |
| 31 | Relay | `start`, `move` and a successful `end` go to every other socket in the canvas room (including the author's other tabs), never to the sender, as `CANVAS_UPDATED` = the frame plus `userId`. `end` is relayed only after it was stored (`created`) | none |
| 32 | Outcomes of `end` | `created`: relayed. `duplicate` (a retried `end`): silent. `dropped` (a clear happened since the stroke started): silent. `CONFLICT` "Canvas is full" and "Room is closed", and any validation error: `ERROR` with `replyTo` = the `end` frame id, nothing relayed | none |
| 33 | Clear | `CANVAS_CLEAR` ACK `{ epoch }`; `CANVAS_CLEARED { ownerType, ownerId, userId, epoch }` to every socket in the canvas room including the clearing one. All strokes being drawn on that canvas by sockets of this server are voided: their later frames are dropped silently and not relayed (the service also drops them at `end` by epoch, which covers other instances) | none |
| 34 | Rate limit | `CANVAS_UPDATE` is limited to **30 frames/s sustained, burst 40** per socket (since 2026-12-15, CONTRACT_DECISIONS I2; it was 20/s). The bucket has a separate `refill` rate (`ws/rateLimiter.js`). A frame over the limit gets no reply (it has no ACK) and three violations in 60 s close the socket with `1008`. Clients send `start`/`end` at once and batch `move` at 60 ms or more | none |
| 35 | Join order | The socket joins the canvas room first, then the state is read, so a stroke that ends in between is in the state and relayed rather than missed. A client must ignore a relayed `end` for a `strokeId` it already has | **Chat 02: client rule** |
| 36 | Leaving | `CANVAS_LEAVE` is idempotent. `CONVERSATION_REMOVED` removes the user's sockets from `canvas:conversation:<id>`. `ROOM_LEAVE` removes them from `canvas:room:<id>`. A room that is completed or cancelled keeps read access for its participants (H3) | none |
| 37 | Leaving a room (WS or HTTP) | **Resolved 2026-12-15.** `focus.service.leaveRoom` emits `room:membership { roomId, userId, change: 'left' }` once when a participant actually leaves (not on an idempotent repeat), for every caller. `ws/events.js` removes that user's sockets from `focus:<id>` and `canvas:room:<id>`, so a leaver can no longer relay `start`/`move`. No HTTP route calls `leaveRoom` yet; the service is the path one will take. There is no kick function, so "removed" has no separate path | none |
| 38 | Clear in a direct conversation | **Resolved 2026-12-15 (CONTRACT_DECISIONS I3).** `canvas.service.authorize` gives `canClear` to either active member of a direct conversation; groups unchanged (admin or owner); rooms unchanged (host while lobby/running); strangers and members who left still get `NOT_FOUND`. The handler is unchanged: it follows the service | none |
| 39 | Conformance fixes (A1, A3, A6) | Found while merging this file and fixed with tests: presence snapshot as an array (item 2), `serverNow` as ISO 8601 everywhere (item 25), `myVote` copy to the voter's other sockets (item 23), `ROOM_JOIN` messages oldest first (item 25) | confirm |
| 40 | Chat 04's response to Section 12a | **Objections and requests (wire format NOT changed by Chat 04):** (a) items 1 to 8, 13 leave peers with a stroke that never ends when `end` fails, when the author disconnects, or when a stroke is voided: no cancel event exists, so clients need a rule (for example drop an in-flight stroke after 10 s without a frame). (b) Item 6 says "100 points per frame, 1000 per stroke" while Section 5 says flat `[x,y,...]`: Chat 04 reads a point as an x,y pair (200 and 2000 numbers), which is also what `CanvasStroke` validates; please confirm. (c) Item 6 asks for batching at 50 ms, which is the 20 frames/s limit with no room for `start` and `end` frames, and a frame over the limit is dropped silently (item 34): ask for batching at 60 ms or more, or a limit of 30/s with a burst of 40. (d) Item 35: clients must ignore an `end` for a known `strokeId`. (e) Item 10 conflicts with the service (item 38). Everything else in Section 12a is built as written | **Chat 00** |
| 41 | Scale | Stroke buffers and canvas rooms are in memory (single instance, D8). Strokes are stored in MongoDB, so a restart loses only strokes being drawn at that moment | none |

## 15. Chat 00 Answers to Section 14 (2026-12-14)
Source: `CONTRACT_DECISIONS.md` Section I. Answers to items 34, 37, 38 and 40 and to the rest of the table (by reading the table, not the code).
1. **Items 34 and 40(c):** clients batch `move` frames at 60 ms or more and send `start`/`end` at once. Server limit for `CANVAS_UPDATE`: 30 frames/s sustained, burst 40 (Chat 04 changes the bucket). Three violations in 60 s still close with `1008`.
2. **Item 40(a), strokes that never end:** a client drops a remote in-flight stroke from the display after 10 s without a frame; it was never stored. On `CANVAS_CLEARED` it discards all in-flight strokes. On an `ERROR` for its own `end` frame it removes its own stroke. After a reconnect it sends `CANVAS_JOIN` again and replaces its canvas state. No cancel event is added in v1.
3. **Item 40(b):** a point is an x,y pair (100 points = 200 numbers per frame; 1000 points = 2000 numbers per stroke). Confirmed. Item 40(d) (ignore a relayed `end` for a known `strokeId`, item 35): confirmed as a client rule.
4. **Items 38 and 40(e), clear in a direct conversation: either member.** Chat 00's earlier note that this matched the service was wrong. Chat 03 changes `canvas.service.authorize` and its test; Chat 04 changes nothing (the handler follows the service).
5. **Item 37:** Chat 03 emits a room-membership event when a participant leaves or is removed over HTTP; Chat 04 then removes that user's sockets from `canvas:room:<id>`.
6. **Other items:** confirmed as built except: items 9 and 13 (add close code 1011 to Section 1 and the 2 MB slow-consumer rule to Section 12; Chat 04), item 16 (a block hides presence and typing between the pair; Chat 03 and Chat 04), items 5 and 15 (deferred), item 17 (not exposed in v1). Details in `CONTRACT_DECISIONS.md` I6.

## Changelog
- **v1.1 (2026-11-19, Chat 00):** clarifications only, no event renamed or removed. Presence snapshot, ROOM_JOIN/`RoomMessage` shape, poll ACKs and `myVote` copy, attachment verification, activity limits, ISO `serverNow`. Canvas format still open (Section 12a). Details in `CONTRACT_DECISIONS.md`.
- **2026-12-14 (Chat 00):** Section 15 added; Section 4 canvas limit 30/s burst 40; Section 12a items 6 and 10 clarified (point = x,y pair; direct-conversation clear by either member). No event renamed or removed.
- **2026-12-14 (Chat 04):** merged A1, A3, A6 (already in v1.1 text) and Section C (as 12a) with Chat 04's Section 14; the canvas handlers and conformance fixes are described in Section 14 items 22 to 41. No event renamed or removed.
- **2026-12-15 (Chat 04):** items of `PROMPT_CHAT04_ALL_REMAINING`: Section 1 close code `1011`; Section 12 slow-consumer rule (2 MB); Section 4 canvas bucket implemented as 30/s sustained, burst 40 (text unchanged since 2026-12-14); service event `room:membership` handled in `ws/events.js` (Section 14 item 37); direct-conversation clear implemented in `canvas.service` (item 38). No event renamed or removed; no wire format changed.
