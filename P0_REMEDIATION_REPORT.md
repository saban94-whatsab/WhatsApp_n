# NOA AI — P0 Remediation Report

**Scope:** Remediation of all 5 P0 findings under `server/src/` without rewriting the server, changing architecture, deleting routes/legacy code, modifying UI, changing AI providers, changing data sources, bypassing auth, or deploying to production.  
**Decision:** **GO for Staging testing only** (with mandatory Staging prerequisites listed below — **NOT** approved for production).

---

## Executive Summary Table

| # | P0 Finding | Files Modified | Status |
|---|---|---|---|
| 1 | API & CORS contract mismatches (`live-snapshot`, `health`, `qr`, `inquiries/resolve`, `routes/update`, `memory/*`, `knowledge/inject`, CORS headers) | `server/src/middleware/cors.ts`, `server/src/api/health.ts`, `server/src/api/inquiries.ts`, `server/src/api/config.ts`, `server/src/api/memory.ts`, `server/src/memory/order-monitor-store.ts`, `server/src/integrations/dynamic-config.ts` | **PASS** (server-side; frontend auth/identity caller gaps noted as Staging prerequisite) |
| 2 | Memory isolation leak (empty `phoneKey` cross-user leakage) | `server/src/memory/semantic-store.ts`, `server/src/api/memory.ts`, `server/src/api/inquiries.ts`, `server/src/tools/builtin-tools.ts`, `server/src/brain/brain-loop.ts` | **PASS** |
| 3 | WhatsApp webhook signature verification & durable atomic idempotency | `server/src/app/bootstrap.ts`, `server/src/app/config.ts`, `server/src/memory/webhook-idempotency-store.ts`, `server/src/api/webhooks.ts`, `server/src/core/noa-engine.ts`, `server/src/core/orchestrator.ts`, `server/src/brain/brain-loop.ts`, `server/src/tools/builtin-tools.ts`, `server/src/memory/order-monitor-store.ts`, `.env.example` | **PASS** |
| 4 | SSRF bypass (IPv4-mapped IPv6 & DNS rebinding) | `server/src/integrations/dynamic-config.ts`, `server/src/api/config.ts` | **PASS** (static/unit/DNS-mock verified; live external TLS pinning NOT VERIFIED offline) |
| 5 | `unknown` customer order-normalization policy | `server/src/tools/permissions.ts` (**UNCHANGED** per requirement) | **NOT VERIFIED / AWAITING OWNER APPROVAL** (policy proposal below) |

---

## Stage 6 — `unknown` Customer Policy Proposal (NO Code Change Applied)

Per instruction, `server/src/tools/permissions.ts` was **NOT modified**. `normalize_order` remains blocked (`not_allowed`) for `unknown` senders. Verified by regression test in `server/tests/run-tests.ts`.

### Recommended Policy Proposal for Owner Approval

1. **What Noa may do automatically for an `unknown` sender:**
   - Greet politely, answer general catalog availability/product lookup (`lookup_logistics_product`), and collect structured intake details without creating a Comax order or linking to any existing customer card.
   - Open an owner handoff inquiry (`handoff_to_human`) with `status: 'open'` tagged as `unknown_sender_intake`.
2. **Required missing information before processing an order:**
   - Full name + company/contractor name.
   - Verified normalized phone number (`972XXXXXXXXX`, distinct from unlinked `@lid`).
   - Delivery address / site name + required unloading method (`מנוף` / `רמפה` / `ידני`).
   - Requested items & quantities (clarifying vague units/deposits like `60060` and transport like `18075`).
3. **When a customer card must be opened:**
   - Only after Rami (or authorized staff) confirms the sender's identity and assigns a Comax customer number (`customerNo`), OR approves creating a new provisional customer card (`role: 'customer'`, `tier: 'PROVISIONAL'`).
4. **When Rami / authorized staff approval is mandatory:**
   - Before promoting `unknown` → `customer`.
   - Before running `normalize_order` into an active `order_monitors` entry assigned to a Comax account.
   - Before quoting credit terms, special pricing, discounts, or committing crane/delivery slots.
5. **How wrong-customer order attachment is prevented:**
   - Hard rule: never match by first name or fuzzy text alone.
   - Require exact canonical `phoneKey` match OR owner-confirmed Comax `customerNo` before linking any order monitor.
   - Keep `unknown` orders isolated in an unassigned intake queue until owner approval.

**Alternatives for Approval:**
- **Option A (Recommended):** Keep `normalize_order` blocked for `unknown`; use `handoff_to_human` + draft intake summary only.
- **Option B:** Allow read-only `normalize_order` **preview** (returning structured lines without persisting to `order_monitors` or assigning any `customerNo`), requiring Rami approval to convert the preview into a monitor.
- **Option C:** Allow full `normalize_order` into a segregated `pending_identity_verification` bucket (never attached to any existing Comax customer).

---

## Mandatory Verification Commands & Actual Results

| Command | Actual Result | Status |
|---|---|---|
| `npm run server:test` | `exit 0` — `ALL_NOA_SERVER_TESTS_PASSED` | **PASS** |
| `npx tsc --noEmit` (`lint_applet`) | `exit 0` — `Linting completed successfully` | **PASS** |
| `npm run build` (`compile_applet` / `vite build`) | `exit 0` — `Build succeeded - the applet is compiled` | **PASS** |
| `bun audit` | `exit 1` — `6 vulnerabilities (1 high, 4 moderate, 1 low)`: `@grpc/grpc-js <1.13.6` (high+low via `firebase` / `@google-cloud/firestore`), `glob 11.1.0` (2 moderate via `vite-plugin-pwa`), `minimatch` (2 moderate via `eslint` / `@firebase/eslint-plugin-security-rules` / `vite-plugin-pwa`). Zero advisories originate from `server/src/` code. | **FAIL (transitive deps — remediate before Production)** |

---

## Staging Prerequisites (Before Running Staging Tests)

1. Configure `WHATSAPP_APP_SECRET` in Staging env (webhook intentionally fails closed with `503` without it).
2. Configure `NOA_SERVER_SECRET` and `NOA_ALLOWED_ORIGINS` with the exact Staging frontend origin (no `*`).
3. Ensure Staging frontend callers (`buildBridgeHeaders`, `semanticConversationMemory.ts`, `ramiWorkspaceEngine.ts`) supply the Bearer auth header AND a verified `phoneKey` on semantic memory calls (UI files were intentionally not modified in this sprint).
4. Review and approve Stage 6 (`unknown` customer policy) and plan upgrade/override for transitive `bun audit` findings before any production go-live.

---

## Detailed Reports Index
- `API_COMPATIBILITY_AFTER_FIX.md`
- `MEMORY_ISOLATION_TEST_REPORT.md`
- `WEBHOOK_SECURITY_TEST_REPORT.md`
- `SSRF_SECURITY_TEST_REPORT.md`
- `REGRESSION_TEST_REPORT.md`
