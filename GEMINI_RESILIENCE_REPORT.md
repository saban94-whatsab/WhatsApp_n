# GEMINI_RESILIENCE_REPORT

**תאריך בדיקה:** 2026-12-18  
**היקף:** אבחון מקור הפעלה, עמידות Gemini ל-HTTP 503/429, Retry מוגבל עם Exponential Backoff + Jitter, כיבוד `Retry-After`, Timeout לכל ניסיון, מניעת תשובות כפולות ומניעת דיווח הצלחה שגוי.  
**הערת אימות סביבה:** בדיקות הסימולציה הורצו בפועל מול שרת המודולרי (`server/src/`) באמצעות `npx tsx server/tests/resilience-tests.ts`. קובץ המונולית `public/assets/aistudio/noa_server_v2_3_e2b12e94.mjs` עבר בדיקת תחביר (`node --check`). קריאות חיות ל-Gemini API / Claude API / WhatsApp לא הורצו בסביבה המבודדת ולכן מסומנות כ-`NOT VERIFIED`.

---

## 1. אבחון מקור ההפעלה והתאמת גרסאות (Entrypoint Diagnosis)

| רכיב | נתיב | מה מופעל בפועל | באנר הפעלה / גרסה | ספק AI / מודל |
|---|---|---|---|---|
| **שרת פעיל ב-`package.json`** | `server/src/app/server.ts` (`npm run server:dev`) | **כן — זהו נתיב ההרצה הפעיל ב-Workspace** | `[NOA AI Server v3.0.0] Listening on http://...` (שורה 16) | `@google/genai` Interactions API (`gemini-4-hydrogen`) + Claude Fallback |
| **עותק מונולית מיוצא (מעודכן)** | `public/assets/aistudio/noa_server_v2_3_e2b12e94.mjs` | לא מופעל ע"י `package.json`; קובץ נכס לייצוא/הרצה חיצונית | `🚀 שרת נועה AI מאוחד (noa_server_v2_3_2.mjs) פעיל על פורט ${PORT} (v${LIVE_CONFIG.version})` (שורה 10340) | REST ישיר ל-Gemini + Claude (`brainAvailable` תוקן לבדוק את שניהם) |
| **עותק מונולית ישן** | `public/assets/aistudio/noa_server_v2_3_e1c6cc62.mjs` | ארכיון ישן (`v1`), **לא שונה** | גרסת עבר | לא בשימוש |
| **מחולל הקובץ בפרונטאנד** | `src/data/noaServerGenerator.ts` | לא שונה (הקפאת פרונטאנד) | מייצר מחדש `noa_server_v2_3_2.mjs` בתוך הממשק | תבנית לקובץ חיצוני |

### מדוע באנר ההפעלה מציג שם/גרסה שונה?
1. הקובץ המיוצא (`noa_server_v2_3_e2b12e94.mjs`) נבנה היסטורית בשם `noa_server_v2_3_2.mjs` עם גרסה דינמית `LIVE_CONFIG.version` המוזרקת לבאנר בשורה 10340.
2. במקביל, בסביבת הפיתוח הנוכחית קיים שרת מודולרי חדש יותר ב-`server/src/app/server.ts` המוגדר ב-`package.json` תחת `"server:dev": "tsx server/src/app/server.ts"` ומדפיס `[NOA AI Server v3.0.0]`.
3. מודול חיצוני הנטען ע"י המונולית: `./semantic_conversation_memory.mjs` (שורה 7250–7255, טעינה דינמית באמצעות `import()`).
4. לא שונו שמות קבצים ולא שונתה הארכיטקטורה.

---

## 2. בדיקות התאוששות וטיפול ב-HTTP 503 / 429

| # | בדיקה / תרחיש | קומפוננטה | תוצאה בפועל | סטטוס |
|---|---|---|---|---|
| 1 | Gemini זמין (תשובה תקינה בניסיון ראשון) | `server/src/brain/gemini-provider.ts` + `brain-loop.ts` | `SIM_1_PASS: Gemini available` | **PASS** |
| 2 | Gemini מחזיר `HTTP 503 / UNAVAILABLE` ואז מתאושש | `server/src/brain/resilience.ts` + `gemini-provider.ts` | `SIM_2_PASS: Gemini 503 recovery (calls=3, delays=[150,300])` — Retry מוגבל עם Exponential Backoff | **PASS** |
| 3 | Gemini מחזיר `HTTP 429 / RESOURCE_EXHAUSTED` עם כותרת `Retry-After` | `server/src/brain/resilience.ts` + `gemini-provider.ts` | `SIM_3_PASS: Gemini 429 Retry-After respected (delay=2000ms)` | **PASS** |
| 4 | Timeout לכל ניסיון API ומניעת לולאת Retry אינסופית | `gemini-provider.ts` (`15_000ms`), `claude-provider.ts` (`20_000ms`), מונולית (`AbortSignal.timeout(20000)` + max retries) | מוגבל בקוד ב-`resilience.ts` ובמונולית; נבדק תחבירית במונולית | **PASS** (יחידה/קוד) |
| 5 | תחביר קובץ המונולית לאחר תיקון Retry/Backoff/Timeout | `public/assets/aistudio/noa_server_v2_3_e2b12e94.mjs` | `node --check` החזיר `MONOLITH_SYNTAX_OK` | **PASS** |
| 6 | תאימות לאחור של כלל בדיקות השרת | `npm run server:test` | `ALL_NOA_SERVER_TESTS_PASSED` | **PASS** |
| 7 | TypeScript & Build | `npm run lint` (`tsc --noEmit`) + `vite build` | שני הבדיקות עברו בהצלחה ללא שגיאות | **PASS** |
| 8 | קריאת Gemini API חיה מול שרתי Google | רשת חיצונית | לא הורץ בסביבה מבודדת (ללא מפתח חי) | **NOT VERIFIED** |

---

## 3. עיקרי התיקונים שבוצעו לעמידות Gemini

- **`server/src/brain/resilience.ts` (חדש):**
  - `classifyAiError` לזיהוי `503`/`UNAVAILABLE`, `429`/`RESOURCE_EXHAUSTED`, שגיאות `5xx`, שגיאות רשת/timeout.
  - `parseRetryAfterMs` לכיבוד כותרת `Retry-After` (שניות או HTTP-date) עם תקרת מקסימום.
  - `computeBackoffDelayMs` לחישוב Exponential Backoff + Jitter (מונע סופת ניסיונות חוזרים).
  - `withTimeout` ו-`runWithRetry` עם מגבלת ניסיונות קשיחה.
  - `ProviderHttpError` ו-`AllProvidersFailedError` למניעת הסתרת כשל מאחורי תשובת דמה.
- **`server/src/brain/gemini-provider.ts`:** שילוב `runWithRetry`, Timeout של `15_000ms` לכל ניסיון, מעקב `lastRetryCount`, והזרקה לבדיקות (`createInteractionFn`, `retry`).
- **`public/assets/aistudio/noa_server_v2_3_e2b12e94.mjs`:** הוספת `parseRetryAfterMsNoa` (שורה 7282), `computeBackoffMsNoa` (שורה 7297), `isRetryableHttpStatusNoa` (שורה 7305), ותיקון `geminiLoop` לביצוע Retry מבוקר עבור `503`/`UNAVAILABLE`/`429`/`RESOURCE_EXHAUSTED`/`5xx` עם `Retry-After`, Jitter ורישום `lastBrainFailureInfo` (שורות 7702–7707).

---

## 4. מגבלות פתוחות וצעדי אימות נדרשים בייצור
- בדיקת עומס/503 אמיתית מול Gemini API חי (`NOT VERIFIED`).
- בדיקת זמן ריצה של `public/assets/aistudio/noa_server_v2_3_e2b12e94.mjs` על שרת היעד המריץ `noa_server_v2_3_2.mjs` (`NOT VERIFIED`).
- `src/data/noaServerGenerator.ts` לא עודכן עקב הקפאת פרונטאנד; ייצוא עתידי מהממשק יכלול את התבנית הישנה עד לעדכון נפרד ומאושר.
