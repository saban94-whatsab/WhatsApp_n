# AI_FALLBACK_VALIDATION

**תאריך בדיקה:** 2026-12-18  
**היקף:** בדיקת Fallback בין Gemini ל-Claude, שמירת הקשר והרשאות כלים, מניעת הפעלה כפולה של כלים עסקיים במעבר ספק, ומניעת תשובות הצלחה כוזבות כששני הספקים מושבתים.

---

## 1. תוצאות סימולציות בפועל (`npx tsx server/tests/resilience-tests.ts`)

| # | תרחיש | פלט בפועל | סטטוס |
|---|---|---|---|
| 1 | Gemini נכשל עם `503` ו-Claude זמין — שמירת הקשר + מניעת הרצה כפולה של כלי עסקי | `[AI:router] gemini failed (unavailable_503, status=503). Switching to fallback provider: claude`<br>`[AI:router] Fallback succeeded: gemini -> claude`<br>`SIM_4_PASS: Claude fallback preserved context, tool executions=1` | **PASS** |
| 2 | שני הספקים (Gemini + Claude) לא זמינים — הודעת תקלה כנה ללא פעולות צד | `[AI:brain-loop] Outage reply returned (no fake success): gemini:unavailable_503, claude:unavailable_503`<br>`SIM_5_PASS: Both providers failed -> honest outage, 0 side effects` | **PASS** |
| 3 | קריאה חיה ל-Claude API אמיתי | לא הורצה בסביבה מבודדת (ללא מפתח Anthropic חי) | **NOT VERIFIED** |
| 4 | קריאת `runBrainLoop` חיה בקובץ המונולית `noa_server_v2_3_e2b12e94.mjs` | עבר `node --check` (`MONOLITH_SYNTAX_OK`), לא הורץ מול ספק חיצוני חי | **NOT VERIFIED** (ריצה חיה) / **PASS** (תחביר) |

---

## 2. מה תוקן ונאמת במנגנון ה-Fallback

### א. שרת מודולרי (`server/src/`)
- **`server/src/brain/claude-provider.ts`:** הוספת `ProviderHttpError` עם `status` וכותרת `retry-after`, Retry מוגבל, ו-Timeout של `20_000ms` לכל ניסיון.
- **`server/src/brain/provider-router.ts`:**
  - שמירה מלאה על היסטוריית שיחה והגדרות כלים/הרשאות במעבר `gemini -> claude` (או בכיוון ההפוך).
  - מעקב `lastFallbackUsed`, `lastAttempts`, `lastProviderFailure`.
  - זריקת `AllProvidersFailedError` כשכל הספקים המוגדרים נכשלו (במקום להחזיר הצלחה חלקית או מדומה).
- **`server/src/brain/brain-loop.ts`:**
  - חישוב מפתח דדופליקציה (`stableArgsKey`) לכל קריאת כלי — מונע הרצה כפולה של אותו כלי עסקי באותו סבב או במעבר ספק (אומת ב-`SIM_4_PASS: tool executions=1`).
  - תפיסת `AllProvidersFailedError` והחזרת תשובת תקלה קצרה וכנה בעברית עם `aiFailed: true` (ללא תשובה חלקית וללא טענת הצלחה).
- **`server/src/core/orchestrator.ts`:** כאשר מנוע AI פעיל (לא `local`), מדלג על הפעלה אוטומטית של כלי צד-אפקט לפני סיום שיקול ה-AI כדי שכשל בהנמקה לעולם לא יגרום לפעולה עסקית.
- **`server/src/types/index.ts`:** הרחבת `BrainLoopResult` בשדות `aiFailed?`, `fallbackUsed?`, `retryAttempts?`.

### ב. מונולית (`public/assets/aistudio/noa_server_v2_3_e2b12e94.mjs`)
- `brainAvailable()` בודקת כעת גם `hasGeminiConfigured()` וגם `hasClaudeConfigured()`.
- `claudeLoop` קיבל `AbortSignal.timeout(20000)`, Retry מוגבל וכיבוד `Retry-After` (שורות 7766–7779).
- `runBrainLoop` מבצע failover בין Gemini ל-Claude תוך שמירת `args`, ומאפס `lastBrainFailureInfo = null` בעת הצלחה (שורה 7833).
- שני הלולאות מסננות קריאות כלי כפולות באמצעות `ctx._executedToolFingerprints` ומעדכנות `brainToolHealth` (שורות 7730, 7799).
- ב-`handleCustomerAgentMessage` (שורה 8771): כאשר `brainAvailable() && lastBrainFailureInfo`, נמנעת הרצת `callSabanBackend('injectOrder')` ונמנעת שליחת אישור הזמנה כוזב (`"✅ קלטתי את פרטי ההזמנה"`).
- במענה הבעלים (שורות 9076–9077): בעת כשל AI נשלחת הודעה ברורה שההודעה נשמרה ולא בוצעה פעולה אוטומטית.

---

## 3. סיכום מניעת תשובות מטעות
- אין שליחת הודעת הצלחה לאחר כשל AI: **PASS** (`SIM_5_PASS`).
- אין הצגת תשובה חלקית כתשובה מלאה: **PASS** (`AllProvidersFailedError` + הודעת תקלה מפורשת).
- אין הרצת פעולה עסקית כפולה בזמן מעבר ספק: **PASS** (`SIM_4_PASS`, `tool executions=1`).
- אין הפעלת פעולת צד עסקית כשה-AI נכשל: **PASS** (`SIM_5_PASS`, `0 side effects`).
