# Memory Isolation Test Report

**Objective:** Eliminate cross-user leakage caused by empty `phoneKey` in `SemanticMemoryStore` and enforce strict owner/category/circle isolation on both save and retrieve without deleting historical records.

---

## 1. Empty `phoneKey` Leakage Fix (`server/src/memory/semantic-store.ts`)
- **BEFORE:** `search()` checked `if (targetPhone && entry.phoneKey && entry.phoneKey !== targetPhone) continue;` — any record with `phoneKey === ''` leaked to every user in the same category. `save()` accepted empty `phoneKey`.
- **CHANGE:**
  - `save()` throws if canonical `phoneKey` is empty/invalid.
  - `search()` returns `[]` if `targetPhone` is empty (no global search across `personal` or `business`).
  - `search()` skips any record where `entry.quarantined || !entry.phoneKey` and requires exact match `entry.phoneKey === targetPhone`.
- **AFTER:** Zero cross-user leakage and zero unscoped searches.
- **TEST COMMAND:** `npm run server:test`
- **ACTUAL RESULT:** Business user A (`972526596565`) searching `מנוף` received `count: 1` (only user A's `18075` record); user B's (`972541112233`) record was never returned.
- **STATUS:** **PASS**

## 2. Rejection of `chatId` as Owner Identity (`server/src/api/memory.ts`)
- **BEFORE:** API callers could omit `phoneKey` or attempt to substitute raw `chatId`.
- **CHANGE:** Both `POST /api/memory/semantic-save` and `GET/POST /api/memory/semantic-search` validate `normalizePhoneKey(String(params.phoneKey || ''))` directly and never fall back to `chatId`.
- **AFTER:** Missing `phoneKey` returns HTTP `400` even when `chatId` is supplied.
- **TEST COMMAND:** `npm run server:test`
- **ACTUAL RESULT:** Save with `{ chatId: '972526596565', text: '...' }` (no `phoneKey`) → `400`; search with `{ chatId: '972526596565', query: '...' }` (no `phoneKey`) → `400`.
- **STATUS:** **PASS**

## 3. Quarantine of Historical Empty-`phoneKey` Records (Zero Data Loss)
- **BEFORE:** Legacy records with `phoneKey === ''` remained live in search results.
- **CHANGE:** On `SemanticMemoryStore.init()`, any non-`system` record with empty `phoneKey` is tagged `quarantined: true, legacyNoOwner: true` and persisted atomically **without deleting it from `semantic_memory.json`**. Exposed `quarantinedCount()` in store and `/health` (`stores.quarantinedMemories`).
- **AFTER:** Historical records are preserved intact on disk for future migration review, yet completely excluded from every search.
- **TEST COMMAND:** `npm run server:test`
- **ACTUAL RESULT:** Seeded `mem_legacy_no_owner` (`phoneKey: ''`) was marked `quarantined: true, legacyNoOwner: true` on disk (`quarantinedCount() === 1`), remained present in `semantic_memory.json`, and search returned `count: 0`.
- **STATUS:** **PASS**

## 4. Permission Enforcement on Save & Retrieve (Personal-Only & Blocked Contacts)
- **BEFORE:** `api/memory.ts`, `api/inquiries.ts`, and `builtin-tools.ts` did not unconditionally check `isHarelIdentifier(phoneKey)` when no contact card existed yet, and did not force `personal` category for `isPersonalOnly` contacts. `brain-loop.ts` passed `phoneKey: undefined` for `owner` searches.
- **CHANGE:**
  - Enforced `isHarelIdentifier(phoneKey)` unconditionally (returns `403` on HTTP routes, throws in tools) — fixed after our new security test caught `201 !== 403` for an unseeded Harel record!
  - Forced `category: 'personal'` for `family`, `friend`, and `isPersonalOnly` contacts on both save and search (including `POST /api/knowledge/inject` when caller passes `scope: 'business'`).
  - Updated `brain-loop.ts` and `search_semantic_memory` to always scope to a non-empty `phoneKey`.
- **AFTER:** Blocked contacts are denied even prior to contact card creation; personal-only contacts cannot receive business memory.
- **TEST COMMAND:** `npm run server:test`
- **ACTUAL RESULT:** Harel (`972505227724`) save → `403`; Julie inject with `scope: 'business'` → `201` with `entry.category === 'personal'`; cross-category search → `0`.
- **STATUS:** **PASS**
