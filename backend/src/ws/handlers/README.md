# ws/handlers

One file per area, each exporting an array of `{ type, schema, ack?, reportErrors?, run(ctx, payload, env) }` (see `ws/router.js`).
`ws/index.js` lists them in `ALL_HANDLERS`.

| File | Phase | Status |
|---|---|---|
| `session.handlers.js` (PING, REGISTER) | 3 | built |
| `message.handlers.js` (CHAT_MESSAGE, MESSAGE_EDIT/DELETE/REACTION/READ) | 3 | built |
| `presence.handlers.js` (USER_STATUS, TYPING_START/STOP); state in `ws/presence.js`, `ws/typing.js` | 4 | built |
| activity, focusRoom, poll | 5 | built (activity, focus, poll) + tested |
| `canvas.handlers.js` (CANVAS_JOIN, LEAVE, UPDATE, CLEAR) | 6 | built + tested; wire format `WEBSOCKET_PROTOCOL.md` 12a, notes in Section 14 items 28 to 41 |

## Canvas
Access and persistence go only through `services/canvas.service.js` (`authorize`, `getState`, `currentEpoch`, `persistStroke`, `clearAs`).
`CANVAS_UPDATE` has no ACK but sets `reportErrors: true`, so failures reach the client as an `ERROR` with `replyTo` = the frame id.
Stroke buffers live on `socket.meta.canvas` (per canvas key); room keys come from `roomKey.canvas(ownerType, ownerId)`.
`ws/events.js` (`CONVERSATION_REMOVED`) and `focus.handlers.js` (`ROOM_LEAVE`) take the user's sockets out of the canvas room via `leaveCanvas`.
