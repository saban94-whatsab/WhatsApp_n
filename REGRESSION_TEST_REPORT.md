# Regression & Build Test Report

**Test Suite:** `server/tests/run-tests.ts` (`npm run server:test`), TypeScript check (`tsc --noEmit`), Vite production build (`npm run build`), dependency audit (`bun audit`).

---

## Regression Matrix

| Area | Verification Case | Test Command | Actual Result | Status |
|---|---|---|---|---|
| Julie identity unification | Merges `174921535742203@lid` into `972508898001`, sets `isPersonalOnly: true`, `role: 'family'`, forces `knowledge/inject` `scope: 'business'` → `personal` | `npm run server:test` | Matched `972508898001`, `isPersonalOnly: true`, `role: 'family'`, `entry.category === 'personal'` | **PASS** |
| Harel hard block | Chat blocked (`blocked: true`); semantic save blocked (`403`) even before contact card exists | `npm run server:test` | `blocked: true`, HTTP `403` | **PASS** |
| Group hard block | Unsolicited group message (`@g.us`) blocked | `npm run server:test` | `blocked: true` | **PASS** |
| Circle tool permission guard | Personal contact (`Julie`) denied owner tool `manage_task` | `npm run server:test` | `ok: false, error: 'not_allowed'` | **PASS** |
| Stage 6 `unknown` policy unchanged | Unknown sender (`972599000111`) remains denied `normalize_order` | `npm run server:test` | `ok: false, error: 'not_allowed'` | **PASS** |
| Order normalization (`60060` / `18075`) & metadata strip | Normalizes `052-659-6565` → `972526596565`, strips icon/phone/`@lid` metadata lines (`unrecognizedItems.length === 0`), extracts `10101`, `60060`, `18075` | `npm run server:test` | Matched all 3 SKUs, deposits & transport summaries populated, `0` unrecognized lines | **PASS** |
| Self-echo loop guard | Normalized output (`מס׳ לקוח קומקס: / פריטים מאומתים:`) ignored | `npm run server:test` | `200`, `ignored: true` | **PASS** |
| Comax loop closure | Recording Comax order `6217037` transitions monitor to `comax_recorded` | `npm run server:test` | `200`, `status: 'comax_recorded'` | **PASS** |
| Owner daily report | Owner request `תני לי דוח יומי` returns live summary | `npm run server:test` | `200`, `blocked: false`, reply includes `סיכום מצב` | **PASS** |
| Webhook GET verify challenge | Valid `hub.mode=subscribe` + matching token returns challenge | `npm run server:test` | `200`, body `123456` | **PASS** |
| Restart persistence | Tasks, routes/menuConfig, quarantined memory record, and webhook idempotency survive stop + restart | `npm run server:test` | Task persisted; replayed webhook returned `duplicate: true, reason: 'already_completed'`; legacy record stayed quarantined on disk | **PASS** |
| Path traversal guard | `resolveSafePath(tempDataDir, '../../etc/passwd')` throws | `npm run server:test` | Threw as expected | **PASS** |
| Auth protection | Unauthenticated / wrong Bearer token on `/api/contacts` rejected | `npm run server:test` | `401` / `401` | **PASS** |

---

## Build, Lint & Audit Results

| Command | Actual Result | Status |
|---|---|---|
| `npm run server:test` | `ALL_NOA_SERVER_TESTS_PASSED` (`exit 0`) | **PASS** |
| `npx tsc --noEmit` | `Linting completed successfully` (`exit 0`) | **PASS** |
| `npm run build` (`vite build`) | `Build succeeded - the applet is compiled` (`exit 0`) | **PASS** |
| `bun audit` | `6 vulnerabilities (1 high, 4 moderate, 1 low)` — transitive in `@grpc/grpc-js <1.13.6`, `glob 11.1.0`, `minimatch` (`exit 1`) | **FAIL (transitive root deps)** |

## Bug Caught & Fixed During Verification
- Initial run of the expanded test suite caught `201 !== 403` when saving semantic memory for an Harel identifier (`972505227724`) prior to a contact card existing in `contact_memory.json`.
- Fixed by enforcing `isHarelIdentifier(phoneKey)` directly inside `server/src/api/memory.ts`, `server/src/api/inquiries.ts`, and `server/src/tools/builtin-tools.ts`. Re-ran `npm run server:test` → `ALL_NOA_SERVER_TESTS_PASSED`.
