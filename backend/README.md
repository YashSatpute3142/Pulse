# Pulse backend (Chat 03)

Node 20+ · Express 5 (ESM) · Mongoose 8 · zod · JWT + rotating refresh tokens. HTTP only: `src/ws/*` belongs to Chat 04.

```
cp .env.example .env     # set a real MONGODB_URI and two different secrets
npm install
npm run dev              # http://localhost:8080  (GET /health)
npm run lint && npm test
npm run db:sync-indexes  # REQUIRED in production (autoIndex is off there)
```

## Implemented so far (Steps 1-4)
`/health`, `/api/v1/health`, `/api/v1/time`, `/api/v1/auth/{register,login,refresh,logout,ws-ticket,me}`,
`/api/v1/users/{search,:id}`, `PATCH /users/me`, `PATCH /users/me/settings`, `POST /users/me/password`.
`/friends` (list, requests, request/accept/decline, remove, block/unblock), `/conversations` (list, direct, group, patch, members, mute, `:id/messages`, `messages/:mid`, `:id/read`, `:id/read-state`), `POST /uploads`.
`/activity/{me,feed}`, `/focus-rooms` (list, `:id`, `:id/messages`), `/polls/:id`, `/sparks/random`. (Built at the owner's instruction; ARCHITECTURE section 7 lists Chat 06, pending Chat 00.)

## Upload registry and sweeper (DATABASE_SCHEMA 3.11, CONTRACT_DECISIONS A5/F2)
- `POST /uploads` inserts `{ uploaderId, kind, url, publicId }` after the storage upload (if the insert fails, the file is removed from storage).
- `CHAT_MESSAGE` attachments are **claimed** atomically (`attachment.service.claimAttachments`); unknown url, someone else's file, or an already-used file is `FORBIDDEN`. `publicId` and `kind` come from the registry row. The `pulse/<userId>/` path check stays as a second, cheap check.
- `(conversationId, clientId)` dedupe runs **before** the claim, so a replay after a lost ACK returns the original message. If the insert fails after the claim, the claim is released.
- `jobs/uploadSweeper.js` (started in `server.js`, hourly, first run 60 s after boot): destroys unused uploads older than 24 h, then deletes the row; also cleans orphans (claimed, no message). Storage failures are logged and retried next run. `UPLOAD_UNUSED_TTL_SEC` (48 h) is only a backstop.
- Storage adapters' `destroy()` now returns `[{ publicId, ok }]` (never throws) so failures are visible to the sweeper.
- **Deploy:** run `npm run db:sync-indexes` (FocusRoom index changed; `Upload` and canvas stroke indexes are new).

## Tests
`npm test` starts a **real mongod** (`$MONGOD_BIN`, else `mongod` on PATH, else downloads one through `mongodb-memory-server`), or uses
`$MONGODB_TEST_URI` if set. Each test file gets its own database. `tests/unit/*` need no database; `tests/http/*` are
integration tests (supertest -> Express -> real MongoDB). Only file storage is faked in upload/message/sweeper tests (`createFakeStorage`); the database is always real.

## For Chat 04 (WebSocket)
- `services/ticket.service.js` -> `consumeTicket(ticket)` returns `{ userId }` once, or `null`. Use it in the upgrade handler.
- `utils/events.js` -> subscribe to `EVENTS.SESSION_REVOKED` `{ userId }` (logout / password change) and close that user's sockets.
- `services/message.service.js` write functions for handlers: `sendMessage`, `editMessage`, `deleteMessage`, `setReaction`, `markRead` (return data to broadcast; they do not emit). `utils/events.js` also emits `FRIEND_UPDATED`, `CONVERSATION_UPDATED`, `CONVERSATION_REMOVED`, `MESSAGE_READ`.
- Services for WS handlers: `activity.service` (`setActivity`/`clearActivity` EMIT `activity:changed`; `activityAudience` says who to broadcast to), `focus.service` (`createRoom`, `inviteUsers`, `joinRoom`, `leaveRoom`, `startRoom`, `cancelRoom`, `sendRoomMessage`, `completeRoomIfDue`, `completeDueRooms`, `listRunningRooms`; each returns the new room plus an `audience: { participantIds, invitedIds }` to broadcast to), `poll.service` (`createPoll`, `vote`, `closePoll`, each returns `memberIds`).
- Presence: call `setPresenceProvider(fn)` from `services/presence.service.js` at startup; `GET /activity/feed` then reports live presence (default: everyone offline).
- Attach point: `src/server.js` (marked comment). Do not import `ws/` from services.

## Models
`src/models/*` are provisional: see `src/models/README.md` (Chat 05 review pending).

## Canvas service
`src/services/canvas.service.js` (schema 3.10 v1.2): `authorize`, `getState`, `currentEpoch`, `persistStroke`, `clear`, `clearAs`. WS handlers (Chat 04) call it; tests in `tests/http/canvas.test.js`.
