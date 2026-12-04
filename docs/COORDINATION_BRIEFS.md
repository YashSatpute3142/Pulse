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
