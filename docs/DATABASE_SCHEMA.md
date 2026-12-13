# PULSE — DATABASE SCHEMA v1.3 (APPROVED by Chat 00 2026-11-26; Sections 16, 18, 21 hold Chat 00's decisions; no schema change since v1.3)
Owner: Chat 05 (Database Architect). Consumers: Chat 03 (Backend), 04 (WebSocket), 06 (Features).
Place in `docs/DATABASE_SCHEMA.md`. MongoDB (Atlas) + Mongoose 8, ESM.

Changes to this file require Chat 00 approval. Backend/WS chats must not add fields or indexes without updating it.

---

## 1. Principles

1. **Reference, don't embed unbounded data.** Messages, room messages and canvas strokes are their own collections. Embedded arrays are used only when bounded (conversation members ≤ 50, room participants ≤ 20, poll votes ≤ 50, reactions ≤ 20 emoji per message).
2. **IDs:** native `ObjectId`. API returns them as strings. Client-generated `clientId` (UUID) is used for idempotent sends.
3. **Cursor pagination only** (by `_id`), never `skip`.
4. **Soft delete** for messages (`deletedAt`); content is blanked on delete so it cannot leak.
5. **Atomic updates** (`$inc`, `$addToSet`, `$pull`, arrayFilters, unique indexes) instead of read-modify-write. Race conditions (double vote, double join) are prevented at the DB level, not just in service code.
6. **Presence is in memory** (WebSocket connection manager). Only `lastSeenAt` is persisted, on last-socket disconnect.
7. **Timestamps:** `{ timestamps: true }` on every schema.
8. **Hide secrets:** `passwordHash` has `select: false`; `toJSON` transform removes `__v` and `passwordHash`.
9. Read paths use `.lean()` and field projection.

---

## 2. Collections Overview

| Collection | Purpose | Approx. growth |
|---|---|---|
| `users` | Accounts and profile/preferences | low |
| `refreshtokens` | Hashed refresh tokens, rotation families | medium, TTL cleaned |
| `friendships` | Friend requests, accepted friends, blocks | low–medium |
| `conversations` | Direct and group conversations + per-member read state | medium |
| `messages` | All conversation messages | **high** |
| `activities` | One live-activity doc per user | = users |
| `focusrooms` | Focus sessions + participants | medium |
| `roommessages` | Chat inside focus rooms | medium |
| `polls` | Polls with votes | low–medium |
| `canvassessions` | Shared canvas metadata | low |
| `canvasstrokes` | Individual strokes | medium, TTL cleaned |
| `uploads` | Registry of uploaded files, to verify ownership and single use (v1.2, A5) | = uploads, unused rows TTL cleaned |

Sparks (conversation starters) are a static array in backend code (`constants/sparks.js`), not a collection.

---

## 3. Schemas

### 3.1 User
```js
const userSchema = new Schema({
  username:      { type: String, required: true, trim: true, minlength: 3, maxlength: 24 },
  usernameLower: { type: String, required: true },          // set in pre-validate; unique
  email:         { type: String, required: true, trim: true, lowercase: true },
  passwordHash:  { type: String, required: true, select: false },
  displayName:   { type: String, required: true, trim: true, maxlength: 40 },
  displayNameLower: { type: String, required: true },
  avatarUrl:     { type: String, default: null },
  bio:           { type: String, default: '', maxlength: 160 },
  settings: {
    theme:              { type: String, enum: ['system', 'dark', 'light'], default: 'system' },
    activityVisibility: { type: String, enum: ['everyone', 'friends', 'nobody'], default: 'friends' },
    showPresence:       { type: Boolean, default: true },   // false => always appears offline to others
    showReadReceipts:   { type: Boolean, default: true },
  },
  lastSeenAt:    { type: Date, default: null },
  tokenVersion:  { type: Number, default: 0 },              // bump to invalidate all access tokens
  disabledAt:    { type: Date, default: null },
}, { timestamps: true });

userSchema.index({ usernameLower: 1 }, { unique: true });
userSchema.index({ email: 1 },         { unique: true });
userSchema.index({ displayNameLower: 1 });                  // prefix search
```
Search: `GET /users/search?q=` uses an anchored, escaped prefix regex on `usernameLower` / `displayNameLower` (index-friendly), limit 20.

### 3.2 RefreshToken
```js
const refreshTokenSchema = new Schema({
  userId:     { type: ObjectId, ref: 'User', required: true },
  tokenHash:  { type: String, required: true },             // SHA-256 of the token
  familyId:   { type: String, required: true },             // rotation chain id
  replacedBy: { type: ObjectId, ref: 'RefreshToken', default: null },
  revokedAt:  { type: Date, default: null },
  expiresAt:  { type: Date, required: true },
  userAgent:  { type: String, default: '' },
  ip:         { type: String, default: '' },
}, { timestamps: true });

refreshTokenSchema.index({ tokenHash: 1 }, { unique: true });
refreshTokenSchema.index({ userId: 1, familyId: 1 });
refreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });   // TTL
```
Reuse of a revoked token ⇒ revoke the whole `familyId` (auth service, Chat 03).

### 3.3 Friendship
Normalized so a pair has exactly one document.
```js
const friendshipSchema = new Schema({
  userA:       { type: ObjectId, ref: 'User', required: true },   // lexicographically smaller id
  userB:       { type: ObjectId, ref: 'User', required: true },   // larger id
  requestedBy: { type: ObjectId, ref: 'User', required: true },
  status:      { type: String, enum: ['pending', 'accepted', 'blocked'], default: 'pending' },
  blockedBy:   { type: ObjectId, ref: 'User', default: null },
  respondedAt: { type: Date, default: null },
}, { timestamps: true });

friendshipSchema.index({ userA: 1, userB: 1 }, { unique: true });
friendshipSchema.index({ userA: 1, status: 1 });
friendshipSchema.index({ userB: 1, status: 1 });
```
Helper `pairKey(idX, idY)` in `utils/ids.js` returns `[userA, userB]`, used everywhere. Friend list = query both indexes with `$or`.

### 3.4 Conversation
```js
const memberSchema = new Schema({
  user:              { type: ObjectId, ref: 'User', required: true },
  role:              { type: String, enum: ['owner', 'admin', 'member'], default: 'member' },
  joinedAt:          { type: Date, default: Date.now },
  lastReadMessageId: { type: ObjectId, default: null },
  lastReadAt:        { type: Date, default: null },
  unreadCount:       { type: Number, default: 0, min: 0 },
  mutedUntil:        { type: Date, default: null },
  leftAt:            { type: Date, default: null },            // soft leave keeps history readable to admins
}, { _id: false });

const conversationSchema = new Schema({
  type:      { type: String, enum: ['direct', 'group'], required: true },
  directKey: { type: String, default: undefined },             // "idA:idB" sorted; direct only
  title:     { type: String, trim: true, maxlength: 60 },      // group only
  avatarUrl: { type: String, default: null },
  createdBy: { type: ObjectId, ref: 'User', required: true },
  members:   { type: [memberSchema], validate: [v => v.length >= 2 && v.length <= 50, 'members 2-50'] },
  // MUST be a sub-schema. A nested plain object with a key named `type` is read by Mongoose as a type declaration
  // and silently turns the whole field into a String (found by Chat 03's tests, fixed in code, doc corrected in v1.1).
  lastMessage: { type: new Schema({
    messageId: ObjectId,
    senderId:  ObjectId,
    preview:   String,            // max 120 chars; "Photo", "Document", "Poll" for non-text
    type:      String,
    at:        Date,
  }, { _id: false }), default: undefined },
}, { timestamps: true });

conversationSchema.index({ 'members.user': 1, updatedAt: -1 });          // inbox list
conversationSchema.index({ directKey: 1 },
  { unique: true, partialFilterExpression: { type: 'direct' } });        // one DM per pair
```
- **Unread counts:** on message create, one atomic update increments `unreadCount` for every member except the sender: `updateOne({_id}, {$inc:{'members.$[o].unreadCount':1}, $set:{lastMessage, updatedAt}}, {arrayFilters:[{'o.user':{$ne:senderId}}]})`. On read: set `lastReadMessageId`, `lastReadAt`, `unreadCount: 0` for that member.
- **Read receipts** are derived: "seen by" for message M = members whose `lastReadMessageId >= M._id` (ObjectIds are time-ordered). No per-message receipt writes.
- Conversation search: `q` matches `title` (prefix, case-insensitive) or the other member's display name via the `users` prefix index (service performs the user lookup first, then filters conversations by those ids).

### 3.5 Message
```js
const attachmentSchema = new Schema({
  kind:     { type: String, enum: ['image', 'file'], required: true },
  url:      { type: String, required: true },
  publicId: { type: String, required: true },     // storage id, for deletion
  name:     { type: String, maxlength: 200 },
  mime:     { type: String },
  size:     { type: Number },                     // bytes
  width: Number, height: Number,
}, { _id: false });

const messageSchema = new Schema({
  conversationId: { type: ObjectId, ref: 'Conversation', required: true },
  senderId:       { type: ObjectId, ref: 'User', default: null },     // null for system
  type:           { type: String, enum: ['text', 'image', 'file', 'poll', 'system'], default: 'text' },
  text:           { type: String, default: '', maxlength: 4000 },
  attachments:    { type: [attachmentSchema], default: [], validate: [v => v.length <= 5, 'max 5'] },
  replyTo:        { type: ObjectId, ref: 'Message', default: null },
  pollId:         { type: ObjectId, ref: 'Poll', default: null },
  reactions: [{ _id: false, emoji: { type: String, maxlength: 16 }, users: [{ type: ObjectId, ref: 'User' }] }],
  clientId:       { type: String, default: undefined },               // idempotency key
  editedAt:       { type: Date, default: null },
  deletedAt:      { type: Date, default: null },
}, { timestamps: true });

messageSchema.index({ conversationId: 1, _id: -1 });                  // history pagination
messageSchema.index({ conversationId: 1, clientId: 1 },
  { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } });   // dedupe retries
messageSchema.index({ 'attachments.publicId': 1 },
  { partialFilterExpression: { 'attachments.publicId': { $exists: true } } });     // v1.3 (P1): "is this file referenced?"
```
- History query: `find({ conversationId, _id: { $lt: before } }).sort({ _id: -1 }).limit(limit+1)`; `hasMore` from the extra row.
- **File-reference lookup (v1.3, P1; upload sweeper):** `Message.exists({ 'attachments.publicId': publicId })`. The index is partial, so only messages with at least one attachment have entries (text-only messages and empty `attachments` arrays have none); the lookup is exact and does not depend on message time. Chat 03 simplifies `referenced()` to this query **after** the index is deployed (`npm run db:sync-indexes`; production has `autoIndex` off); until then the `_id` time window stays.
- Reply preview is populated on read (`replyTo` lookup, projected to `senderId, text(first 120), type, deletedAt`).
- Edit: only sender, only `type: text`, within 24 h of creation (policy, enforced by service). Sets `editedAt`.
- Delete: sender (or group admin), sets `deletedAt`, blanks `text`, empties `attachments`, removes files from storage.
- Reactions: add `$addToSet` to the matching emoji entry (or `$push` new entry); remove `$pull`; remove empty entries. One user may react with several different emoji, once each.

### 3.6 Activity
One document per user; upserted.
```js
const activitySchema = new Schema({
  userId:     { type: ObjectId, ref: 'User', required: true },
  type:       { type: String, enum: ['studying','coding','gaming','music','working','break','available'], required: true },
  label:      { type: String, trim: true, maxlength: 60, default: '' },   // "Organic Chem"
  visibility: { type: String, enum: ['everyone','friends','nobody'], default: 'friends' },
  startedAt:  { type: Date, default: Date.now },
  expiresAt:  { type: Date, default: null },
}, { timestamps: true });                                                  // updatedAt = "updated 12m ago"

activitySchema.index({ userId: 1 }, { unique: true });
activitySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });         // docs with null are not expired
```
Clearing = delete the doc. Because TTL deletion is silent and runs about once a minute, a server job also sweeps expired activities and broadcasts `ACTIVITY_CHANGED` (cleared); TTL is only the backstop. `visibility` is copied from the user's default at publish time and can be overridden per activity.
Feed query: friends' ids (from Friendship) + `visibility in (everyone, friends)` + `everyone` for non-friends if allowed; the service enforces this, never the client.

### 3.7 FocusRoom
```js
const focusRoomSchema = new Schema({
  title:       { type: String, required: true, trim: true, maxlength: 60 },
  hostId:      { type: ObjectId, ref: 'User', required: true },
  durationSec: { type: Number, required: true, min: 300, max: 14400 },     // 5 min - 4 h
  status:      { type: String, enum: ['lobby','running','completed','cancelled'], default: 'lobby' },
  startedAt:   { type: Date, default: null },
  endsAt:      { type: Date, default: null },                              // timer authority
  completedAt: { type: Date, default: null },
  invited:     [{ type: ObjectId, ref: 'User' }],
  participants: [{
    _id: false,
    user:     { type: ObjectId, ref: 'User', required: true },
    joinedAt: { type: Date, default: Date.now },
    leftAt:   { type: Date, default: null },                               // null = currently in room
  }],
}, { timestamps: true });

focusRoomSchema.index({ status: 1, endsAt: 1 });                           // timer recovery on restart
focusRoomSchema.index({ 'participants.user': 1, status: 1 });
focusRoomSchema.index({ invited: 1, status: 1 });
focusRoomSchema.index({ hostId: 1, createdAt: -1 });
```
- Access (v1.2): **invite-only**. Host and users in `invited` may join; friends of the host may not join uninvited. This is the v1 default built by Chat 03 and accepted by Chat 00, pending the owner's answer to `PROJECT_OVERVIEW.md` Q8 (changing it to "friends of host" is a service change only, no schema change). Join is rejected otherwise.
- Join/leave use atomic updates with `arrayFilters` (a user cannot appear twice as active).
- Start (host only): atomic `findOneAndUpdate({_id, status:'lobby', hostId}, {status:'running', startedAt: now, endsAt: now+duration})`.
- On boot, `jobs/focusTimer.js` loads `status:'running'` rooms and re-arms timers; rooms whose `endsAt` has passed are completed immediately.
- If a running room has had zero active participants for 5 minutes, it is cancelled (job).

### 3.8 RoomMessage
```js
const roomMessageSchema = new Schema({
  roomId:   { type: ObjectId, ref: 'FocusRoom', required: true },
  senderId: { type: ObjectId, ref: 'User', default: null },                // null = system line
  kind:     { type: String, enum: ['text', 'join', 'leave', 'start', 'complete'], default: 'text' },
  text:     { type: String, default: '', maxlength: 500 },
}, { timestamps: true });

roomMessageSchema.index({ roomId: 1, _id: -1 });
roomMessageSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 });   // 30-day retention
```

### 3.9 Poll
```js
const pollSchema = new Schema({
  conversationId: { type: ObjectId, ref: 'Conversation', required: true },
  messageId:      { type: ObjectId, ref: 'Message', default: null },
  creatorId:      { type: ObjectId, ref: 'User', required: true },
  question:       { type: String, required: true, trim: true, maxlength: 200 },
  options: { type: [{ _id: false, id: { type: String, required: true }, text: { type: String, maxlength: 80 } }],
             validate: [v => v.length >= 2 && v.length <= 8, '2-8 options'] },
  multiple:       { type: Boolean, default: false },
  anonymous:      { type: Boolean, default: false },
  votes: [{ _id: false, user: { type: ObjectId, ref: 'User' }, optionIds: [String], at: { type: Date, default: Date.now } }],
  closesAt:       { type: Date, default: null },
  closedAt:       { type: Date, default: null },
}, { timestamps: true });

pollSchema.index({ conversationId: 1, createdAt: -1 });
```
One vote per user: vote = atomic "replace my entry" (`$pull` my entry then `$push`) guarded by the filter `{ closedAt: null, 'options.id': { $all: optionIds } }`, or `bulkWrite` of both ops. For `anonymous`, the API returns counts only, never voters (the data is still stored for dedupe).
Results are computed in the service from `votes`; sent as `{ optionId: count }` plus `myVote`.

### 3.10 CanvasSession and CanvasStroke (v1.2, finalized by Chat 05; models implemented, no consumers yet)
```js
const canvasSessionSchema = new Schema({
  ownerType: { type: String, enum: ['conversation', 'room'], required: true },
  ownerId:   { type: ObjectId, required: true },
  seq:       { type: Number, default: 0, min: 0, max: 2000 },   // strokes persisted since the last clear; hard cap 2000
  epoch:     { type: Number, default: 0, min: 0 },              // +1 on every clear (NEW in v1.1)
  clearedAt: { type: Date, default: null },
}, { timestamps: true });
canvasSessionSchema.index({ ownerType: 1, ownerId: 1 }, { unique: true });

const canvasStrokeSchema = new Schema({
  sessionId: { type: ObjectId, ref: 'CanvasSession', required: true },
  authorId:  { type: ObjectId, ref: 'User', required: true },
  strokeId:  { type: String, required: true, match: /^[A-Za-z0-9_-]{8,64}$/ },   // NEW: client id from CANVAS_UPDATE; idempotent `end`
  epoch:     { type: Number, required: true, min: 0 },   // v1.2: CanvasSession.epoch when the slot was allocated
  seq:       { type: Number, required: true, min: 1 },
  tool:      { type: String, enum: ['pen','eraser','line','rect','ellipse'], default: 'pen' },
  color:     { type: String, match: /^#[0-9a-fA-F]{6}$/ },
  size:      { type: Number, min: 1, max: 32 },
  points:    { type: [Number], validate: validPoints },   // flat [x0,y0,...], even length, 1..1000 points, each 0..1
}, { timestamps: true });
canvasStrokeSchema.index({ sessionId: 1, epoch: 1, seq: 1 }, { unique: true });   // v1.0 non-unique; v1.1 {sessionId,seq} unique; v1.2 per epoch
canvasStrokeSchema.index({ sessionId: 1, strokeId: 1 }, { unique: true });   // NEW
canvasStrokeSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 14 });   // 14-day retention
```
**v1.2 (Chat 00 amendment 1, applied):** `CanvasStroke.epoch` (required) and the unique index `{sessionId, epoch, seq}` replace v1.1's `{sessionId, seq}`. Reason: a stroke could allocate slot *k* in epoch *e*, lose to a clear (epoch *e+1*, `seq` reset to 0), and still be created afterwards; it would then show in replay and collide with a legitimate stroke reaching `seq` *k*. Now the stale stroke keeps epoch *e*, is never replayed, and cannot collide. Covered by the "RACE" test in `tests/http/dbReview.test.js`.

**Changes from v1.0 (all additive or tightening; need Chat 00 approval, no running code depends on them):** `strokeId`, `CanvasSession.epoch`, unique `seq`, unique `strokeId`, stricter `points` validation (v1.0 allowed odd length and values outside 0..1), `seq` cap.

**Canvas service contract (for Chat 03/04/06; the "canvas service and stroke format" that WEBSOCKET_PROTOCOL item 27 is blocked on):**
- **Get or create session:** `CanvasSession.findOneAndUpdate({ ownerType, ownerId }, { $setOnInsert: { seq: 0, epoch: 0 } }, { upsert: true, new: true })`. The unique index makes concurrent first joins safe (retry once on E11000).
- **Live drawing** (`CANVAS_UPDATE` phases `start`/`move`) is relayed in memory only. The server buffers the points of an in-flight stroke per socket, keyed by `strokeId`, and remembers the session `epoch` seen at `start`.
- **Persist on `end`:** (1) allocate a slot atomically: `CanvasSession.findOneAndUpdate({ _id, epoch: epochAtStart, seq: { $lt: 2000 } }, { $inc: { seq: 1 } }, { new: true })`. `null` means the canvas was cleared meanwhile or is full: drop the stroke (and tell the author if full). (2) `CanvasStroke.create({ sessionId, authorId, strokeId, epoch: updated.epoch, seq: updated.seq, ... })` (**use the epoch returned by step 1, never a cached one**). On E11000 for `strokeId` it is a retry: ACK and ignore. If step 2 fails after step 1, the slot is lost (a gap in `seq`); gaps are harmless because replay orders by `seq`.
- **Replay on `CANVAS_JOIN`:** read the session, then `CanvasStroke.find({ sessionId, epoch: session.epoch }).sort({ seq: 1 }).limit(2000).lean()`; the response carries the session `seq` and `epoch`.
- **Clear:** `const c = await CanvasSession.findOneAndUpdate({ _id }, { $inc: { epoch: 1 }, $set: { seq: 0, clearedAt: now } }, { new: true })`, then `CanvasStroke.deleteMany({ sessionId, epoch: { $lt: c.epoch } })`; broadcast `CANVAS_CLEARED` with `c.epoch`. Order matters: bumping the epoch first stops allocation for strokes that started before the clear. A stroke that had already allocated its slot may still be written into the old epoch after the `deleteMany`; it is invisible to replay and is removed by the next clear or by the 14-day TTL.
- **Retention:** strokes expire after 14 days (TTL). Empty sessions are tiny and are not cleaned in v1.1; a sweeper can delete sessions with `seq: 0` older than 30 days later (Chat 08).

### 3.11 Upload (v1.2; CONTRACT_DECISIONS A5)
```js
const uploadSchema = new Schema({
  uploaderId: { type: ObjectId, ref: 'User', required: true },
  kind:       { type: String, enum: ['image', 'file'], required: true },
  url:        { type: String, required: true },
  publicId:   { type: String, required: true },     // storage id; never sent to clients
  usedAt:     { type: Date, default: null },        // set atomically by the message that claims the file
  expiresAt:  { type: Date, default: now + 48 h },  // $unset when claimed; TTL backstop, only sees unused rows
}, { timestamps: { createdAt: true, updatedAt: false } });
uploadSchema.index({ url: 1 }, { unique: true });
uploadSchema.index({ uploaderId: 1, createdAt: -1 });
uploadSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
```
- **Deviation from the A5 text:** A5 says "TTL 24 h on rows with `usedAt: null`". A TTL index cannot be conditional on `usedAt: null` portably (a partial index cannot express `$exists: false`, and a TTL on `createdAt` would also delete used rows), so the row carries an `expiresAt` that the claim removes. Same effect. Extra fields vs A5: `kind` (needed for storage deletion) and `expiresAt`.
- **Write:** `POST /uploads` inserts the row after the storage upload succeeds.
- **Claim (CHAT_MESSAGE):** per attachment, atomically `Upload.findOneAndUpdate({ url, uploaderId: actor, usedAt: null }, { $set: { usedAt: now }, $unset: { expiresAt: 1 } }, { new: true })`. `null` means unknown url, another user's file, or already used: `FORBIDDEN`. `publicId` and `kind` come from the row. If the message insert then fails, release the claim (`usedAt: null`, restore `expiresAt`).
- **Orphans and TTL (decided by Chat 00, 13.4):** a TTL alone deletes the row but not the file in storage, so an unattached upload would be orphaned. The sweeper (`jobs/uploadSweeper.js`, Chat 03, hourly) takes unused rows older than **24 h**, destroys the file, then deletes the row. `expiresAt` is a **48 h** backstop (`UPLOAD_UNUSED_TTL_SEC` in `Upload.js`), deliberately longer than the sweeper's cutoff so the evidence is never deleted before the file.
- **How ownership is verified TODAY (v1.1 code, `attachment.service.js`, answers E7):** no registry. `verifyAttachments` accepts an attachment only if its `url` matches `https://res.cloudinary.com/<cloud>/<image|raw>/upload/[v123/]pulse/<actorId>/<12-byte random>[.ext]`. The storage adapter builds `pulse/<userId>/<random>` server-side at upload time, so the path proves the uploader; `publicId` is derived from the URL, never trusted from the client. This is sound against using **another user's** file. It does **not** enforce single use: the same own URL can be attached to several messages, and deleting one message destroys the file for the others. It also needs a configured Cloudinary cloud name. The registry above closes both gaps; until Chat 03 wires it, nothing else in the system depends on `uploads`, and the model is not written to by any code.

---

## 4. Relationships

```
User 1─* RefreshToken
User *─* User            (Friendship, normalized pair)
User *─* Conversation    (Conversation.members[].user)
Conversation 1─* Message
Message *─1 Message      (replyTo)
Message 1─0..1 Poll      (pollId <-> Poll.messageId)
User 1─0..1 Activity
User 1─* FocusRoom       (host);  User *─* FocusRoom (participants / invited)
FocusRoom 1─* RoomMessage
Conversation|FocusRoom 1─0..1 CanvasSession 1─* CanvasStroke
```

## 5. Authorization Queries (service layer, used by HTTP and WS identically)

| Check | Query |
|---|---|
| Is member of conversation | `Conversation.exists({ _id, 'members': { $elemMatch: { user, leftAt: null } } })` |
| Are friends | `Friendship.exists({ userA, userB, status: 'accepted' })` using `pairKey` |
| Blocked | `Friendship.exists({ userA, userB, status: 'blocked' })`; DMs cannot be created and activity is hidden |
| Can see activity | owner, or visibility `everyone`, or `friends` and accepted friendship |
| Can join room | host, or in `invited` (invite-only in v1; see 3.7) |
| Can vote | member of poll's conversation, poll not closed |

Membership results may be cached per socket (invalidated on `CONVERSATION_UPDATED`), never trusted from client input.

## 6. Retention & Cleanup

| Data | Rule |
|---|---|
| Refresh tokens | TTL on `expiresAt` |
| Room messages | 30 days after creation |
| Canvas strokes | 14 days |
| Activities | TTL on optional `expiresAt` + sweeper job |
| Upload registry rows | Unused: the sweeper (Chat 03, hourly) destroys the file and deletes the row after 24 h; `expiresAt` TTL at 48 h is only a backstop (3.11, 13.4). Used: kept |
| Orphaned uploads | Weekly job compares storage ids to `messages.attachments.publicId` (Chat 08, later) |

## 7. Connection & Operational Settings (`config/db.js`)
`mongoose.set('strictQuery', true)`, `autoIndex: true` in dev, **false in production** (indexes synced by `npm run db:sync-indexes` during deploy), `maxPoolSize: 20`, `serverSelectionTimeoutMS: 8000`, retry-writes on. Connection string only from `MONGODB_URI`. Graceful `mongoose.disconnect()` on SIGTERM.

## 8. Migration from the Existing App
Unknown until the audit (Phase 0). If the current app stores chat data in memory or a different shape, no data migration is assumed; if it already uses MongoDB, Chat 05 writes a one-off script mapping old collections into Section 3 and proposes it to Chat 00 before running.

## 9. Test Plan (Chat 07 + Chat 05)
- Unique constraints: duplicate username/email, duplicate DM for one pair (race with two concurrent creates), duplicate `clientId`.
- Concurrency: 20 simultaneous votes by the same user → exactly one vote; double join → one active participant; two concurrent reads/unread increments are consistent.
- Pagination: 10k messages, no duplicates or gaps across pages; `explain()` shows index use on every list query.
- TTL and cleanup behaviour; refresh-token family revocation.

---

## 10. Chat 05 Review of the Chat 03 Models (2026-11-26, v1.1)
Method: every model file read against sections 3.1-3.10, and every service write that touches them (`message`, `conversation`, `poll`, `focus`, `friend`, `activity` services) read for atomicity. **No MongoDB binary could be obtained in this environment, so none of the database-level checks in the new `tests/http/dbReview.test.js` have been run yet** (see Implementation Report).

**Result: the 9 non-Canvas models match v1.0 field for field, enum for enum and index for index.** Only additions: `User` lowercase hook and `toJSON` transform (both intended by the schema). No change made to them.

| # | Finding | Severity | Status |
|---|---|---|---|
| 1 | Doc 3.4 `lastMessage` shows the form that breaks in Mongoose (key named `type`) | bug in doc | **Fixed in v1.1** |
| 2 | Canvas: no `strokeId` although `CANVAS_UPDATE` carries one; `seq` index not unique; stroke could be persisted into a canvas cleared in the meantime; odd or out-of-range `points` accepted; no per-session cap | blocks Phase 6 | **Fixed in v1.1** (3.10 and service contract) |
| 3 | Poll vote, room join/leave, reactions, unread counters, DM creation, `clientId` dedupe are atomic in the services (single-document conditional updates plus unique indexes) | verified by reading | Tests written, not yet run |
| 4 | `FocusRoom` index `{ hostId, createdAt }` does not cover the "open rooms hosted" count (`hostId` + `status`). Index is selective enough at 3 rooms per host; changing it is optional | low | **Proposal** (replace by `{ hostId: 1, status: 1, createdAt: -1 }`), not applied |
| 5 | Room participant cap (20) is checked then written, so a race can overshoot by a few; the doc says "bounded". The document stays small, so this is safe | low | Accepted; documented in `limits.js` already |
| 6 | Poll `votes` and Conversation `members` caps are enforced by conversation size (50) and a validator, not by a poll-level validator | none | Accepted |
| 7 | `Friendship` does not enforce `userA < userB` in the model (only `pairKey` does). A caller that skips `pairKey` could create two documents for one pair | low | **Proposal**: pre-validate hook that throws if `userA >= userB`. Not applied (cannot run the 333 existing tests here) |
| 8 | Unread uses a stored counter, not a computed one (the MASTER_PLAN left this to Chat 05). Counter is cheap and atomic; drift is only possible if an increment is skipped, and `read` resets it to 0 | decision | **Confirmed: stored counter** |
| 9 | `CanvasSession` documents are never cleaned | low | Deferred (Chat 08 sweeper) |

Rule applied: nothing consumed by running code was changed, because it cannot be re-tested here. Items 4 and 7 are ready to apply by the next chat that can run the suite.

---

## IMPLEMENTATION REPORT
### Chat 05, 2026-11-26 (review + Canvas finalization)
1. Task: review the 11 provisional models, close the DATABASE_SCHEMA test plan, finalize Canvas
2. Role: Chat 05 Database Architect
3. Files inspected: all 11 models, `models/README.md`, `limits.js`, `ids.js`, poll/focus/message/conversation/friend/activity services (writes only), `tests/http/models.test.js`, `ws/handlers/README.md` and WEBSOCKET_PROTOCOL canvas items
4. Files created: `backend/tests/http/dbReview.test.js`
5. Files modified: `docs/DATABASE_SCHEMA.md` (v1.1), `backend/src/models/CanvasSession.js`, `backend/src/models/CanvasStroke.js`, `backend/tests/http/models.test.js` (canvas assertions), `backend/src/models/README.md`, `docs/IMPLEMENTATION_STATUS.md`
6. Features implemented: Canvas persistence model (no service or handler yet)
7. API changes: none
8. WebSocket event changes: none. Service contract for `CANVAS_*` is in 3.10 (answers item 27's "stroke format")
9. Database changes: `CanvasSession.epoch`; `CanvasStroke.strokeId`; unique `{sessionId, seq}`; unique `{sessionId, strokeId}`; stricter `points`. Needs `db:sync-indexes` on any database that already has the old non-unique `{sessionId, seq}` index (none expected: canvas was never written)
10. Dependencies added: none (installed existing deps with `npm ci --ignore-scripts` for linting)
11. Tests executed: ESLint on the new and changed files (clean); `node --check`; a no-database script that ran the Canvas stroke validator on 10 inputs (1 accepted, 9 rejected as intended)
12. Test results: lint clean; validator check as expected. **NOT RUN: `dbReview.test.js` (about 20 tests: concurrency, 10k pagination, explain(), TTL, canvas) and the updated `models.test.js`, and the existing 333-test suite.** No `mongod` is installed and the download host is blocked in this environment. Nothing was mocked to get around that
13. Known issues: see section 10 items 4, 5, 7, 9. Written tests may need small adjustments on first run (for example explain() plan shapes differ between MongoDB versions)
14. Pending work: run `npm test` on a machine with MongoDB (`MONGOD_BIN` or `MONGODB_TEST_URI`); apply proposals 4 and 7 if wanted; Chat 00 to approve v1.1; Chat 06/03 to build the canvas service from 3.10
15. Integration requirements: Chat 04 registers `CANVAS_*` handlers per the 3.10 contract (buffer in memory, persist on `end`, epoch guard, replay by `seq`); Chat 03/06 to write `canvas.service.js` with those exact update filters

### Chat 05, 2026-11-15 (initial design, v1.0)
1. Task: Design MongoDB architecture for Pulse. 2. Role: Chat 05 Database Architect. 3. Files inspected: `MASTER_PLAN.md`, `DESIGN_SYSTEM.md`, master prompt (no codebase available). 4. Files created: `docs/DATABASE_SCHEMA.md`. 5. Files modified: none. 6. Implemented: schema design only. 7. API changes: none. 8. WebSocket changes: none (Chat 04 uses `clientId` for idempotent `CHAT_MESSAGE`). 9. Database changes: 11 collections with indexes. 10. Dependencies: none. 11-12. Tests: none. 13. Known issues: existing data shape unknown; room-access policy and 24 h edit window need owner OK. 14. Pending: implement models (done provisionally by Chat 03). 15. Integration: `pairKey` in `utils/ids.js`, auth queries from section 5, unread/read semantics from 3.4.


---

## 11. Chat 00 Approval and Required Amendments (2026-11-26)
**Approved: v1.1** (Section 3.4 fix, Section 3.10 Canvas, Section 10 review). The 9 non-Canvas models are unchanged and stay as built. Review was by reading the diff and `CanvasStroke.js`; the DB tests were run by the owner (all pass), nothing else was executed by Chat 00.

**Amendments for v1.2 (Chat 05 to apply and re-run the suite before anyone builds `canvas.service.js`):**
1. **Canvas stroke epoch (defect found in review).** The persist and clear steps in 3.10 can race: a stroke allocates a slot (epoch *e*, `seq` *k*), the canvas is cleared (epoch *e+1*, `seq` reset to 0, `deleteMany`), then the stroke is created. That stale stroke survives the clear, appears in the next replay, and later collides with the unique `{sessionId, seq}` index when new strokes reach `seq` *k*, which drops a legitimate stroke. Fix: add `epoch: Number (required)` to `CanvasStroke`; unique indexes become `{sessionId, epoch, seq}` and keep `{sessionId, strokeId}`; replay is `find({ sessionId, epoch: session.epoch })`; clear deletes `{ sessionId, epoch: { $lt: newEpoch } }`. No code uses Canvas yet, so this is cheap now. Add a test that runs the clear between allocate and create.
2. **Proposal 4 (FocusRoom index): approved.** Replace `{ hostId: 1, createdAt: -1 }` with `{ hostId: 1, status: 1, createdAt: -1 }` (matches the "open rooms hosted" count). Deploy note: run `db:sync-indexes`.
3. **Proposal 7 (Friendship hook): approved.** Pre-validate hook throws if `userA >= userB` using the same comparison as `pairKey`. Run the full suite; fix any test that bypassed `pairKey`.
4. **Uploads registry (from `CONTRACT_DECISIONS.md` A5) is still missing from this schema.** Chat 05 and Chat 03 must say whether the attachment ownership check was implemented another way, and then document it here either way.
5. **Room access policy:** Chat 03 built focus rooms **invite-only** (host and invited), stricter than 3.7 and Section 5 ("or friends of host"). Chat 00 accepts invite-only as the v1 default pending owner answer to `PROJECT_OVERVIEW.md` Q8. Update 3.7 and Section 5 to say so.

---

## 12. Chat 05 Report on Section 11 (2026-11-26, v1.2)
**Done (all in `backend/`; schema doc is this file):**
1. Canvas epoch: `CanvasStroke.epoch`, unique `{sessionId, epoch, seq}`, replay and clear rewritten in 3.10. New test "RACE" runs allocate, clear, create, then new strokes, then replay, then the next clear.
2. FocusRoom index replaced by `{ hostId: 1, status: 1, createdAt: -1 }`. **Deploy: run `npm run db:sync-indexes`** (the old index is dropped by `syncIndexes`; production has `autoIndex` off).
3. Friendship hook: `pre('validate')` throws unless `userA < userB`, using `pairKey()` itself, so the comparison cannot diverge. All existing tests and services already go through `pairKey`; none bypassed it.
4. Uploads: answered (3.11). Ownership today is proven by the storage path, not a registry; single use is not enforced. Added the `Upload` model per A5 (not used by any service yet). Chat 03 wires it.
5. Room access: 3.7 and Section 5 now say invite-only.
6. Confirmed: `RoomMessage.kind` enum is `text|join|leave|start|complete` and system lines have `senderId: null` (A3); `Activity.label` `maxlength: 60` and the seven activity types match A2.

**Verified:** ESLint clean; a no-database script ran the validators (Friendship normalized/reversed/self, stroke with and without epoch, Upload defaults and enum) and printed the final index lists, all as intended. **NOT RUN here: the full backend suite and the new tests** (no MongoDB in this environment). Owner must run `npm test` in `backend/` and report.

**Risks to watch on that first run:** (a) the existing `models.test.js` index assertions were updated for the new FocusRoom and Canvas indexes; (b) the `explain()` assertion for the hosted-rooms count checks the index name `hostId_1_status_1_createdAt_-1` and may need adjusting if the planner picks another plan on a small collection; (c) on a database that already has the old `{ hostId, createdAt }` or `{ sessionId, seq }` indexes, `syncIndexes()` replaces them.

**Open for others:** Chat 03: wire the `Upload` registry (write on upload, claim on send) or decide to keep path-proof only; decide on the orphan sweeper. Chat 00: confirm the `expiresAt` deviation from A5.


---

## 13. Chat 00 Decisions on v1.2 (2026-11-26)
**Approved: v1.2** (stroke epoch, FocusRoom index, Friendship hook, Upload model). Evidence: the owner ran the full backend suite on real MongoDB: 352 of 353 pass; the one failure is a timing flake in Chat 04's test (see `IMPLEMENTATION_STATUS.md`), and the Chat 05 tests (`dbReview` 20, `models` 15) pass, including the Canvas clear race. Chat 00 read the schema and the Upload model; Chat 00 did not run anything.
1. **Upload `expiresAt` deviation from A5: approved.** A TTL index cannot be conditional on `usedAt: null`, so the claim removes `expiresAt`. Same effect.
2. **Wire the registry: decided.** Chat 03 writes the row in `POST /uploads` and claims it in `CHAT_MESSAGE`, exactly as 3.11 says. Reason: the path-proof check does not enforce single use, and deleting one message would destroy a file that another message still shows. The path check may stay as a second, cheap check; the registry claim is the authority.
3. **Retry rule (new):** `CHAT_MESSAGE` dedupes on `(conversationId, clientId)` and returns the original message. That dedupe check must run **before** the attachment claim. Otherwise a retry after a lost ACK finds the files already used and fails with `FORBIDDEN`. Chat 03 needs a test: send with an attachment, replay the same `clientId`, expect the same message and no error.
4. **Orphan sweeper: decided, with a change to the TTL.** A TTL that deletes the row at 24 h would remove the evidence before any sweeper could destroy the file in storage. So: the sweeper (`jobs/uploadSweeper.js`, written by Chat 03, scheduled with the other jobs) runs hourly, takes unused rows older than 24 h, destroys the file in storage, then deletes the row; the TTL becomes a backstop at **48 h** (`UPLOAD_UNUSED_TTL_SEC`, a one-line change in `Upload.js` by Chat 05 or 03). The sweeper also deletes rows with `usedAt` set that no message references (a claim whose message insert crashed after the claim, before the release). It must log, not throw, when storage deletion fails, and retry next hour. Needed before real users, not before development testing.
5. **Deploy:** `npm run db:sync-indexes` (FocusRoom index changed; Upload and stroke indexes are new). Chat 08 adds it to the deploy checklist.

---

## 14. Chat 05 Follow-up to Section 13 (2026-11-26)
**Done:** `UPLOAD_UNUSED_TTL_SEC` is now 48 h (`Upload.js`); 3.11 and the Section 6 retention row rewritten to match (sweeper at 24 h, TTL backstop at 48 h); the Upload default-expiry test now expects about 48 h. ESLint clean; a no-database check confirmed the default `expiresAt` is 48.00 h ahead.
**Not run here (no MongoDB):** the suite. Owner: `npm test` in `backend/`; only the "Upload registry" test in `dbReview.test.js` is affected by this change.
**For Chat 03 (from 13.2 to 13.4, nothing for Chat 05 to build):** the claim in `CHAT_MESSAGE` runs after the `(conversationId, clientId)` dedupe; the sweeper must also treat `usedAt`-set rows that no message references as orphans. Both need tests on their side. Index note: the sweeper query `{ usedAt: null, createdAt: { $lt: cutoff } }` has no dedicated index; at v1 registry sizes a scan is fine. If the registry grows, Chat 05 adds `{ usedAt: 1, createdAt: 1 }` on request.

---

## 15. Chat 05 Review of Chat 03's Upload Registry Work (2026-12-04)
Method: read `Upload.js` and the other models (byte-identical to v1.2), `attachment.service.js` and `jobs/uploadSweeper.js` against Sections 3.11 and 13, and Chat 03's report (387 of 387 tests on real MongoDB, reported by Chat 03). **I did not run Chat 03's code or tests** (no MongoDB in this environment), so this is a review by reading, not a test result.

**Verdict: the database side is correct. No model change is required.** Checked and found right:
- Claim filter `{ url, uploaderId, usedAt: null }` is served by the unique `{ url }` index; one document, one atomic update, so exactly one claimer wins. `$unset: { expiresAt }` takes the row out of the TTL.
- Release restores `expiresAt = createdAt + 48 h` using the real `createdAt`; restoring only if `usedAt` still equals the claimer's own timestamp stops a release from undoing someone else's claim.
- Sweeper Rule A: `expiresAt < runAt + 24 h` is exactly "unused for more than 24 h" (`expiresAt = createdAt + 48 h`), and it uses the `expiresAt` index. It claims before destroying, so a file cannot be both sent and destroyed. The constructor refuses `unusedAfterMs >= TTL`, which protects the "TTL is only a backstop" rule.
- Sweeper Rule B: the `_id` lower bound (`since - 48 h - 1 min`) is safe because an unused row is claimed at most 48 h after creation. A failed destroy bumps `usedAt`, so the row re-enters the next window.
- Message `_id` is created after the claim (order: dedupe, replyTo, claim, insert), so the message id time is never earlier than `usedAt`; the 5 s margin covers clock skew between instances.
- Edge, accepted: if a release happens for a row older than 48 h, the restored `expiresAt` is in the past and the TTL deletes the row at once. That row would normally be gone already; the file is then left to the weekly job.

**Findings**
| # | Finding | Severity | Status |
|---|---|---|---|
| 1 | Rule B calls `referenced()` for **every used upload in the 26 h window**, not only orphans. Each call scans all messages created within a 2-minute window around the claim, filtering on `attachments.publicId`, which has no index. Cost grows as (used uploads per day) x (messages per 2 minutes). Negligible at v1, a real cost at scale. It also assumes the message insert happens within 120 s of the claim; a database stall longer than that could make a live attachment look orphaned. | low now, grows with traffic | **Proposal P1** |
| 2 | Chat 03 suggested an index on `uploads.usedAt`. That would only make the Rule B candidate scan exact; it does not touch finding 1 and adds a write cost to every upload. | none | **Not recommended; P1 is the better index** |
| 3 | Rule A filters on `expiresAt` but sorts on `_id`; the planner may choose a scan of the `_id` index over used rows. At v1 sizes either plan is fine. | low | Check `explain()` if the registry grows; fix by cursoring on `(expiresAt, _id)` |

**Proposal P1 (needs Chat 00 approval; not applied, because `Message` is used by running code and I cannot re-run the suite here):**
```js
messageSchema.index({ 'attachments.publicId': 1 },
  { partialFilterExpression: { 'attachments.publicId': { $exists: true } } });
```
Only messages that have at least one attachment are indexed (text-only messages and empty `attachments` arrays are excluded), so the index is small. With it, "is this file referenced by a message" becomes one exact index lookup, and Chat 03 can drop the `_id` time window and the 120 s assumption in `referenced()`. It also serves any future lookup of a message by file. Needs `npm run db:sync-indexes` on deploy. Test to add on approval: an `explain()` assertion that `Message.exists({ 'attachments.publicId': x })` uses this index, and a test that text-only messages are not in it.

### B4 (refresh-token reuse leeway): database facts for Chat 00
Chat 03 asked whether B4 needs a `RefreshToken` field. **It does not.** The existing chain already holds what the leeway rule needs: rotation sets `revokedAt` on the old token (that is the rotation time) and `replacedBy` on it (that is its successor). So "the presented token is the immediate predecessor of the family's head and was rotated at most 10 s ago" is: presented token has `revokedAt > now - 10 s` and `replacedBy` set, and the token it points to is unrevoked and has no `replacedBy` of its own. The `currentHash / previousHash / rotatedAt` family record in B4 is therefore unnecessary. A token revoked by logout or revoke-all has no `replacedBy` or a revoked head, so it can never use the leeway (correct).

What the leeway **cannot** do is the part of B4 that says "issue the family's current refresh token": tokens are stored only as hashes, so an earlier-issued raw token cannot be returned. Options, with their database cost:
- **Option 1, rotate again from the head (recommended; no schema change).** Inside the leeway, atomically claim the head (`findOneAndUpdate({ _id: head, revokedAt: null }, { $set: { revokedAt: now } })`), insert a new head, and set `replacedBy` on the claimed head. The other tab's token then becomes the head's predecessor and gets its own 10 s leeway. Each leeway use needs a fresh head claim, so a replay cannot extend its window beyond 10 s per legitimate rotation. Cost: a request that loses the head-claim race must re-read and retry once instead of treating the loss as theft; otherwise two stale tabs refreshing together log the user out.
- **Option 2, keep the successor's raw token for 10 s.** Needs a small separate collection (`{ tokenId, enc, expiresAt }` with a 15 s TTL, value encrypted with a server key), because a TTL cannot unset a field inside the token document. More moving parts and a new secret to manage; only worth it if returning the same token matters.
Chat 00 decides the option; Chat 05 will write the schema section if Option 2 is chosen. Under Option 1, no database work is needed from Chat 05.

### Open / next
- Chat 00: decide P1; decide B4 option; B5 gaps and Canvas gate (a) are not database items.
- Chat 03: nothing further from Chat 05; canvas service stays blocked on Chat 00's release.


---

## 16. Chat 00 Decisions on Sections 14 and 15 (2026-12-04)
1. **P1 approved: add to `Message`** `messageSchema.index({ 'attachments.publicId': 1 }, { partialFilterExpression: { 'attachments.publicId': { $exists: true } } })`. Chat 05 applies it with the two tests it proposed (explain uses the index; text-only messages are not in it) and updates 3.5. Deploy order: index first (`npm run db:sync-indexes`), then Chat 03 simplifies `referenced()` (drops the `_id` window and the 120 s assumption). Until the index exists in production, the window stays.
2. **The `uploads.usedAt` index: rejected.** Finding 3 (sweeper Rule A sort): deferred; check `explain()` if the registry grows.
3. **B4 needs no `RefreshToken` field: confirmed.** Option 1 chosen (`CONTRACT_DECISIONS.md` B4, G2). Chat 05 writes nothing for B4.
4. Section 15's review is by reading; Chat 03 reports 387 of 387 tests on real MongoDB. Chat 00 ran nothing.

---

## 17. Chat 05 Report on Section 16 (2026-12-04, v1.3)
**Done:** P1 applied to `Message` (index above, 3.5 updated). Tests added: in `dbReview.test.js` a "P1" group with three tests (the reference lookup is true for referenced files and null for unknown ids; `explain()` of the lookup shows the `attachments.publicId_1` index and no COLLSCAN; text-only messages and empty arrays are not in the index, checked by hinting the index and requiring `totalKeysExamined <= number of attachment entries` with 40 text-only messages in the collection); in `models.test.js` the index definition (partial filter exact, not sparse). No B4 work (Section 16 item 3).

**Verified:** ESLint clean on the models and both test files; the three Message index definitions printed from the schema as intended. **NOT RUN here: the suite** (no MongoDB in this environment). Owner: `npm test` in `backend/`.

**Risks on that first run:** the third P1 test relies on MongoDB's index statistics for a hinted partial-index scan (`totalKeysExamined`); if a server version reports it differently the assertion may need a small adjustment, but the model itself is a plain partial index. If the `explain()` test fails because the planner prefers another plan on a tiny collection, tell me the output.

**Deploy order (Chat 00 / Chat 08):** 1) deploy this change and run `npm run db:sync-indexes`; 2) confirm the index exists (`db.messages.getIndexes()` shows `attachments.publicId_1`); 3) then Chat 03 simplifies `referenced()`. Nobody removes the `_id` window before step 2.


---

## 18. Chat 00 Note on Section 17 (2026-12-04)
**Accepted as written, not yet verified.** The report's test result line was left as a blank placeholder (`<result>`), and Section 17 itself says the suite was NOT RUN. So there is **no test result** for v1.3. Before anything depends on the P1 index: the owner runs `npm test` in `backend/` and reports the full count and any failure (the `explain()` and `totalKeysExamined` assertions are the likely ones, per Section 17), then `npm run db:sync-indexes`, then confirms `attachments.publicId_1` in `db.messages.getIndexes()`. Only after both does Chat 03 simplify `referenced()`. Chat 00 read the new index line in `Message.js`; it matches Section 16 item 1. Chat 00 ran nothing.

---

## 19. Chat 05 Evidence for Section 17 (2026-12-05)
**Test result (owner-run, pasted output, real MongoDB, `npm test` in `backend/`, 2026-12-04 14:18 local):**
```
 Test Files  22 passed (22)
      Tests  356 passed (356)
   Duration  19.84s
```
No failures. This includes the three P1 tests in `dbReview.test.js` (reference lookup, `explain()` uses `attachments.publicId_1`, text-only messages not in the index) and the index-definition check in `models.test.js`, so the `totalKeysExamined` risk named in Section 17 did not materialize on the owner's MongoDB version. The test database builds its indexes from the models, so this verifies the model and the index definition.

**Closed: index sync on the owner's real database (owner-run, pasted output, 2026-12-05 13:04-13:05 local).**
`npm run db:sync-indexes` connected and synced all 12 models; it dropped exactly the two superseded indexes (`CanvasStroke`: `sessionId_1_seq_1`; `FocusRoom`: `hostId_1_createdAt_-1`) and printed `Message: indexes synced`. A second connection through the backend's own `db.js` then listed the `messages` indexes:
```
_id_
conversationId_1__id_-1
conversationId_1_clientId_1
attachments.publicId_1
```
So `attachments.publicId_1` exists in the real database, and **Section 16's condition for Chat 03 to simplify `referenced()` is met** (suite green on 2026-12-04 and index present on 2026-12-05); the decision to proceed is Chat 00's.

**Notes from getting the evidence:** (1) two earlier attempts failed only because Chat 05's instructions led to a placeholder being typed as the connection string; (2) a plain Node script could not resolve the Atlas SRV address (`querySrv ECONNREFUSED`) because the owner's network needs the backend's `DNS_SERVERS` setting, which `config/db.js` applies; scripts that touch the real database should connect through `connectDb()` rather than raw `mongoose.connect()`. (3) The partial-filter definition itself was not printed from the real database (only the index name); it is covered by the `models.test.js` assertion, which passed in the 356-test run.


---

## 20. Chat 05 Review of Chat 03 Round 4b: `canvas.service.js` and the sweeper (2026-12-06)
Method: read `canvas.service.js`, `jobs/uploadSweeper.js` and all models of the round-4b zip against 3.10 (v1.2) and Section 16. The models are byte-identical to the previous Chat 03 tree, so there is no schema or index change. **I did not run Chat 03's code or tests** (no MongoDB in this environment). The 432 of 432 figure is Chat 03's own report, not mine. This is a review by reading.

**Verdict: the database side is correct. No model or index change is needed.** One hardening (finding 1) is recommended before the WebSocket handler is wired.

**Confirmed correct**
- Slot allocation filter is exactly `{ _id, epoch: startEpoch, seq: { $lt: 2000 } }` with `$inc seq` and `new: true`; the stroke takes `epoch` and `seq` from the returned document, never from a cached session.
- The stroke is validated by the model before a slot is allocated, so an invalid stroke burns no slot.
- Duplicate `strokeId` pre-check plus the unique `{ sessionId, strokeId }` index (E11000 means retry, ACK and ignore).
- A double `end` can burn a slot (gap in `seq`); harmless, replay orders by `seq`.
- Replay `find({ sessionId, epoch: session.epoch }).sort({ seq: 1 }).limit(2000)` is served by the unique `{ sessionId, epoch, seq }` index (prefix plus sort).
- Clear order: bump epoch and reset `seq` first, then `deleteMany({ sessionId, epoch: { $lt: newEpoch } })`, served by the same index prefix. A stale stroke that already allocated can still be written into the old epoch; it is invisible to replay and bounded (removed by the next clear or the 14-day TTL).
- Sweeper `referenced()` is now `Message.exists({ 'attachments.publicId': row.publicId })`, the exact P1 lookup. This satisfies Section 16 item 1 and removes the `_id` window and the 120 s assumption from Section 15 finding 1.

**Findings**
| # | Finding | Severity | Recommendation |
|---|---|---|---|
| 1 | `persistStroke` uses `epochAtStart ?? session.epoch`. If a caller forgets the argument, the epoch is read at persist time and the clear-race protection is silently void. | medium (latent) | Make `epochAtStart` required (throw if undefined). Chat 04 passes the epoch remembered at `start`. |
| 2 | `getState` reads the session, then the strokes, in two reads. A clear between them returns a stale `epoch` with no strokes (or new strokes with an old epoch). | low | Re-read the session after the strokes; if `epoch` changed, retry once. Not required for v1. |
| 3 | `authorize` does not check `FocusRoom.status` (a completed or cancelled room can still be drawn on). | policy | Chat 00/04 decide; no schema impact. |
| 4 | `getOrCreateSession` upserts. If a handler skips `authorize`, junk sessions for arbitrary `ownerId` can be created. | low | The handler must call `authorize` on join, start, end and clear. It need not on every `move` frame (memory only). |
| 5 | `getOrCreateSession` runs on every stroke `end` (one extra indexed write-capable read). | minor | Accept at v1; the handler may cache the session id per socket. |

Not required: cleanup of empty `CanvasSession` documents (Chat 08, only if asked) and the sweeper Rule A sort check (only when the registry grows).

**Deploy notes (for Chat 08/00)**
1. Run `npm run db:sync-indexes` before enabling the new sweeper. For `messages` this is already done on the owner's real database (Section 19).
2. Round 4b changes the default cookie to `SameSite=Lax`. A cross-site Vercel to Render deployment needs `COOKIE_SAMESITE=none`.
3. The owner's local `D:\python programs\pulse` tree predates Chat 03's registry and sweeper work. It must be refreshed from `pulse-chat03-round4b.zip` before running `npm test` (expect 432 of 432 per Chat 03).


---

## 21. Chat 00 Decisions on Sections 19 and 20 (2026-12-06)
1. **Section 19 accepted.** Evidence is owner-run pasted output: 356 of 356 tests (22 files) on 2026-12-04, and `db:sync-indexes` on the owner's real database on 2026-12-05 with `attachments.publicId_1` present. Section 16 item 1's condition is met and Chat 03 has already simplified `referenced()`. Caveat: the owner's local tree predated Chat 03's registry and sweeper work (Section 20, deploy note 3), so the 356 run did not include Chat 03's later code. Chat 03's 432 of 432 is Chat 03's own report on its own tree and has not been run by the owner.
2. **Finding 1 (make `epochAtStart` required): approved.** Chat 03 changes `persistStroke` to throw when it is missing (no fallback to the session epoch). Test: calling without it fails.
3. **Finding 2 (`getState` two reads): deferred.** Not needed for v1; revisit if a visible glitch appears.
4. **Finding 3 (room status): decided.** Reading (join, state) is allowed to the host and participants of a room in any status; writing (`end`, clear) is allowed only while the room is `lobby` or `running`. A write to a `completed` or `cancelled` room returns `CONFLICT` "Room is closed". See `CONTRACT_DECISIONS.md` H3.
5. **Finding 4 (authorize): decided.** The handler calls `authorize` on join, on stroke `end` (before `persistStroke`) and on clear. `start` and `move` frames need only that the socket is already in the canvas room (an in-memory check), because those frames are not persisted.
6. **Finding 5** (session lookup on every `end`): accepted; Chat 04 may cache the session id per socket.
7. **Deploy:** `db:sync-indexes` before the new sweeper (done for `messages` on the owner's real DB). The cookie default is now `SameSite=Lax`; a cross-site Vercel to Render deployment needs `COOKIE_SAMESITE=none` or the rewrite (`CONTRACT_DECISIONS.md` B5).
8. Chat 05 owes nothing further. Empty-session cleanup and the sweeper Rule A sort check stay deferred.
