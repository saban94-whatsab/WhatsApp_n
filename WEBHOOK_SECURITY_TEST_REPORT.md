# WhatsApp Webhook Security Test Report

**Objective:** Enforce official Meta Cloud API HMAC-SHA256 signature verification over raw request bytes and durable disk-persisted atomic idempotency by source message ID (`wamid`).

---

## 1. Raw-Body HMAC-SHA256 Signature Verification (`server/src/app/bootstrap.ts`, `server/src/api/webhooks.ts`)
- **BEFORE:** `POST /api/webhooks/whatsapp` accepted unsigned JSON payloads without validating `X-Hub-Signature-256`, and raw request bytes were discarded by `express.json()`.
- **CHANGE:**
  - Captured exact raw request bytes in `express.json({ verify })` as `req.rawBody` (`Buffer`).
  - Added `WHATSAPP_APP_SECRET` to `server/src/app/config.ts` and empty placeholder to `.env.example` (no secret values committed).
  - Implemented `verifyMetaWebhookSignature()` using `crypto.createHmac('sha256', appSecret).update(rawBody)` and constant-time `crypto.timingSafeEqual`.
  - Fails closed with HTTP `503` when `WHATSAPP_APP_SECRET` is unset; rejects missing, malformed, or mismatched signatures with HTTP `403`.
- **AFTER:** Unsigned/forged webhooks cannot trigger orchestration, order creation, or outbound messages.
- **TEST COMMAND:** `npm run server:test`
- **ACTUAL RESULT:**
  - Missing `X-Hub-Signature-256` → `403`
  - Wrong `X-Hub-Signature-256` → `403`
  - Unset `WHATSAPP_APP_SECRET` → `503`
  - Valid signature over raw body → `200`
- **STATUS:** **PASS**

## 2. Durable Atomic Idempotency State Machine (`server/src/memory/webhook-idempotency-store.ts`)
- **BEFORE:** No deduplication existed for `wamid`; duplicate or retried webhook deliveries re-executed `orchestrator.handleMessage()`.
- **CHANGE:**
  - Created `WebhookIdempotencyStore` persisted atomically via `writeJsonAtomic` to `webhook_idempotency.json`.
  - Serialized all lock/state transitions via an internal promise queue to eliminate concurrent TOCTOU races.
  - State machine: `in_progress` (with `leaseUntilMs` for crash recovery) → `completed` (persisted **only after** `orchestrator.handleMessage()` succeeds) / `failed` (allows safe retry).
  - Bounded retention (max `5000` records, `7`-day TTL on completed entries).
  - Threaded `sourceMessageId` through `orchestrator.ts` → `brain-loop.ts` → `normalize_order` → `OrderMonitorStore.upsertMonitor()` so even a crash after monitor creation cannot create a duplicate monitor on retry.
- **AFTER:** Duplicate deliveries (sequential, concurrent, or post-restart) execute at most once; failed or crashed deliveries recover safely.
- **TEST COMMAND:** `npm run server:test`
- **ACTUAL RESULT:**
  - 5 concurrent identical signed webhook deliveries (`wamid.TEST_UNIQUE_001`) → total `processed === 1` across all 5 responses.
  - `failed` → re-acquired cleanly on retry (`attempts === 2`) → `completed` blocks subsequent acquires (`already_completed`).
  - Active `in_progress` lease blocks duplicate (`in_progress_active`); expired lease recovers cleanly.
  - Duplicate `sourceMessageId` (`wamid.ORDER_DEDUP_1`) returned identical monitor ID (`m1.id === m2.id`).
  - After full server stop + restart, replay of `wamid.TEST_UNIQUE_001` returned `processed: 0, duplicate: true, reason: 'already_completed'`.
- **STATUS:** **PASS**

## Notes / Staging Requirements
- `WHATSAPP_APP_SECRET` must be configured in the Staging runtime environment before live Meta webhook delivery tests.
- Multi-instance horizontal scaling across separate processes/containers would require migrating the file-backed lock store to a shared transactional store (single-process durable atomic file matches the current architecture).
