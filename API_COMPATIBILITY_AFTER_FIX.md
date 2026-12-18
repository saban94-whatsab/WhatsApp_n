# API Compatibility Report (After P0 Fix)

**Route Inventory Preserved:** All 39 original reference routes + 4 modular routes (`POST /api/unmute`, `POST /api/chat`, `GET /api/webhooks/whatsapp`, `POST /api/webhooks/whatsapp`) = **43 routes** preserved without deletion or auth bypass.

---

## 1. CORS Preflight & Headers (`server/src/middleware/cors.ts`)
- **BEFORE:** `ALLOWED_HEADERS` only allowed `Content-Type,Authorization,X-Request-Id,X-Noa-Secret`, blocking browser tunnel requests sending `Accept`, `Last-Event-ID`, `ngrok-skip-browser-warning`, and `bypass-tunnel-reminder`.
- **CHANGE:** Extended `ALLOWED_HEADERS` to `Content-Type,Authorization,Accept,Last-Event-ID,X-Request-Id,X-Noa-Secret,ngrok-skip-browser-warning,bypass-tunnel-reminder`. Added `Access-Control-Allow-Private-Network: true` **only** when the request origin is in the strict allowlist and the request includes `Access-Control-Request-Private-Network: true`. Kept wildcard `*` disabled.
- **AFTER:** Allowed origins pass preflight `204` with exact echoed origin and `Vary: Origin`; disallowed origins receive `403`.
- **TEST COMMAND:** `npm run server:test`
- **ACTUAL RESULT:** `http://localhost:3000` preflight returned `204` with all required headers and exact origin (not `*`); `https://evil.example` returned `403`.
- **STATUS:** **PASS**

## 2. `GET /health` & `GET /api/health` (`server/src/api/health.ts`)
- **BEFORE:** Missing v71 fields expected by `NoaServerStudioView`: `isNoaReady`, `whatsappConnected`, `toolsCount`, `mediaPoolCount`, `configVersion`, `messagesCount`, `chatsCount`, `orderMonitorsCount`, `memoryEngine`.
- **CHANGE:** Added all v71 fields while preserving existing modular fields (`service`, `version`, `brain`, `bridge`, `stores`, `allMuted`, plus `stores.quarantinedMemories`).
- **AFTER:** Both endpoints return the unified payload with accurate live counts.
- **TEST COMMAND:** `npm run server:test`
- **ACTUAL RESULT:** `200 OK`, all v71 fields present with expected types.
- **STATUS:** **PASS**

## 3. `GET /api/qr` (`server/src/api/health.ts`)
- **BEFORE:** Returned `{ ok, connected, qr }`, missing `ready` and `qrDataUrl`.
- **CHANGE:** Added `ready` and `qrDataUrl` while keeping `connected` and `qr`.
- **AFTER:** Matches `NoaServerStudioView` QR polling contract (`qrJson.qrDataUrl`).
- **TEST COMMAND:** `npm run server:test`
- **ACTUAL RESULT:** `200 OK`, `ready` boolean and `qrDataUrl` key present; unauthenticated requests still blocked with `401`.
- **STATUS:** **PASS**

## 4. `GET /api/live-snapshot` (`server/src/api/health.ts`, `server/src/memory/order-monitor-store.ts`)
- **BEFORE:** Missing `isNoaReady`, `chatMutes`, normalized `inquiries` (`status: 'done' | 'handed_off'`, `phone`, `contactName`, `scope`, `summary`, `timestamp`), `chatSummaries`, and `recentMessages`.
- **CHANGE:** Added `buildChatSummariesAndRecent(limit)` in `OrderMonitorStore` and included all expected v71 fields alongside existing modular fields (`openInquiries`, `contacts`, `orderMonitors`, `tasks`, `stats`).
- **AFTER:** Compatible with `fetchLocalBridgeSnapshot()`.
- **TEST COMMAND:** `npm run server:test`
- **ACTUAL RESULT:** `200 OK` with `isNoaReady`, `chatMutes`, `inquiries[]`, `chatSummaries[]`, `recentMessages[]`.
- **STATUS:** **PASS**

## 5. `POST /api/inquiries/resolve` (`server/src/api/inquiries.ts`, `server/src/memory/order-monitor-store.ts`)
- **BEFORE:** Ignored array payloads `{ inquiryIds, phoneKeys, status }` and omitted `updatedCount`.
- **CHANGE:** Updated `resolveInquiries()` to accept `inquiryIds`, `phoneKeys`, and `targetStatus` (`done`/`resolved`/`open`), returning both `updatedCount` and `resolvedCount`.
- **AFTER:** Compatible with both legacy single-id requests and frontend `resolveInquiriesOnLocalBridge()`.
- **TEST COMMAND:** `npm run server:test`
- **ACTUAL RESULT:** Array payload `{ inquiryIds, phoneKeys, status: 'done' }` returned `200`, `updatedCount: 1`, `resolvedCount: 1`.
- **STATUS:** **PASS**

## 6. `POST /api/routes/update` (`server/src/api/config.ts`, `server/src/integrations/dynamic-config.ts`)
- **BEFORE:** Only read `body.routes`; sending frontend `{ menuConfig, mediaPool, version }` wiped `routes` to `[]`.
- **CHANGE:** Added `updateMenuConfig()` preserving/updating `routes`, `mediaPool`, and `version` atomically. Returns `400` if neither `menuConfig` nor `routes` array is provided. Returns `{ ok, routes, routesCount, version, updatedAt }`.
- **AFTER:** Compatible with `syncRoutesToLocalBridge()` without data loss.
- **TEST COMMAND:** `npm run server:test`
- **ACTUAL RESULT:** `{ menuConfig, mediaPool, version: 72 }` returned `200`, `routesCount: 2`, `version: 72`, and persisted across restart.
- **STATUS:** **PASS**

## 7. `POST /api/knowledge/inject` (`server/src/api/inquiries.ts`)
- **BEFORE:** Ignored `scope`, `title`, `content`, `site`, `customerNo`, `displayName`; did not update contact card; allowed empty `phoneKey`.
- **CHANGE:** Requires valid canonical `phoneKey` (`400` if missing), blocks Harel/blocked contacts unconditionally (`403`), forces `category: 'personal'` for personal-only contacts (`family`/`friend`/`isPersonalOnly`), updates contact card while respecting personal isolation, and saves semantic memory bound to canonical `phoneKey`.
- **AFTER:** Returns `{ ok: true, entry, contact }`.
- **TEST COMMAND:** `npm run server:test`
- **ACTUAL RESULT:** Empty `phoneKey` → `400`; Julie with `scope: 'business'` → `201` forced to `category: 'personal'`.
- **STATUS:** **PASS**

## 8. `GET/POST /api/memory/semantic-search` & `POST /api/memory/semantic-save` (`server/src/api/memory.ts`)
- **BEFORE:** Ignored `topK`, returned nested `{ entry, score }` instead of flat fields (`id`, `chatId`, `phoneKey`, `senderName`, `role`, `category`, `text`, `replyText`, `timestamp`, `score`), and allowed empty `phoneKey`.
- **CHANGE:** Supports `topK` and `limit`, returns flat v71 fields plus nested `entry`, and strictly requires verified `phoneKey` (never falls back to `chatId`).
- **AFTER:** Strict owner isolation enforced on both save and search.
- **TEST COMMAND:** `npm run server:test`
- **ACTUAL RESULT:** Verified `phoneKey` + `topK` returned `200` with flat fields + `score`; missing `phoneKey` (even with `chatId`) returned `400`.
- **STATUS:** **PASS**

## Known Frontend Caller Gaps (Intentionally Unchanged — UI Freeze)
- Existing browser callers (`src/services/firestoreWorkspace.ts`, `src/services/semanticConversationMemory.ts`, `src/services/ramiWorkspaceEngine.ts`) do **not** yet send Bearer/secret headers when `NOA_SERVER_SECRET` is enforced, and `semanticConversationMemory.ts` does **not** send `phoneKey` on search. Per sprint rules, **no auth bypass and no UI changes** were applied. Tracked as a mandatory Staging integration task before browser E2E testing against an authenticated server.
