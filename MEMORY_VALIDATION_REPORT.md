# MEMORY_VALIDATION_REPORT — אימות זיכרון והתמדה

תאריך בדיקה: 2026-12-18  
מודולים שנבדקו: `server/src/memory/json-atomic.ts`, `semantic-store.ts`, `contact-memory.ts`, `task-store.ts`, `order-monitor-store.ts`.

---

## 1. טבלת בדיקות זיכרון

| קטגוריה | בדיקה | סטטוס | ראיה ממשית |
|---|---|---|---|
| שמירה וטעינה מחדש | כתיבה אטומית (`tmp` + `fsync` + `rename`) וקריאה דרך `writeJsonAtomic` / `readJsonFile` | **PASS** | אומת בתור כתיבה סדרתי ומבנה הקובץ תחת `server/src/memory/json-atomic.ts`. |
| שרידות לאחר הפעלה מחדש | `allMuted`, `tasks`, `contact.recent_turns`, `semanticMemory` לאחר `stop()` + `bootstrapServer()` | **PASS** | בדיקת עומק: `allMutedPersisted: true`, `taskPersisted: true`, `contactTurnsPersisted: true`, `semanticMemoryPersisted: true`. |
| התאוששות מקובץ JSON פגום | קובץ `corrupt_test.json` עם תחביר שבור | **PASS** | `corruptJsonFallbackOk: true` (נרשמה אזהרה והוחזר fallback ללא קריסה). |
| זיכרון אישי מול עסקי (אנשי קשר) | חסימת שדות `business_context` עבור ג'ולי ואנשי קשר `isPersonalOnly` | **PASS** | `reconcileJulie()` מנקה `business_context`, מאחד `174921535742203@lid` אל `972508898001` ונועל `isPersonalOnly: true`. |
| זיכרון אפיזודי (`recent_turns`) | שמירת היסטוריית תורות שיחה והגבלת נפח (cap) | **PASS** | נשלחו 45 תורות — נשמרו בדיוק `40` האחרונים (`recentTurnsCap40: true`). |
| זיכרון סמנטי — עברית ונרמול | חיפוש עם `מנוף גבעתיים` מוצא רשומה `הובלת מנוף רמת גן-גבעתיים מק״ט 18075` | **PASS** | `npm run server:test` החזיר `count >= 1`. |
| זיכרון סמנטי — הפרדת קטגוריות | חיפוש `business` מתוך `personal` | **PASS** | `crossCategorySearch.count === 0`. |
| זיכרון סמנטי — מניעת זליגה בין משתמשים | רשומה עם `phoneKey: ''` בקטגוריית `personal` אינה נחשפת למשתמש אחר (`972523402355`) | **FAIL** | `semantic-store.ts:224` (`if (targetPhone && entry.phoneKey && entry.phoneKey !== targetPhone) continue;`) מאפשר לרשומה עם `phoneKey` ריק לחזור לכל משתמש באותה קטגוריה (`leakedCount: 1`). |
| זיכרון סמנטי — `gemini-embedding-2` חי | קריאת `embedContent` אמיתית מול Gemini API | **NOT VERIFIED** | אין `GEMINI_API_KEY` חי בסביבת הבדיקה; נבדק רק fallback מקומי (`local-ngram-v2`). |
| אינטגרציית `whatsapp_contacts` ב-Firestore | סנכרון דו-כיווני מהשרת החדש ל-Firestore | **NOT VERIFIED** | `server/src/` שומר לקבצים מקומיים בלבד; אין חיבור Firestore מובנה תחת `server/src/` (שכבת הענן קיימת רק ב-`api/noa/contacts.ts`). |
| אפיזודיות לטווח ארוך / דחיסה (Compaction) | סיכום אוטומטי של שיחות ישנות מעבר ל-40 תורות | **FAIL** | הודעות מעבר ל-40 האחרונות נחתכות (`slice(-40)`) ללא סיכום אפיזודי אוטומטי. |

---

## 2. הרשאות כלים לפי מעגל קשר (אומת בריצה)

| מעגל (`circle`) | כלים מורשים בפועל | סטטוס |
|---|---|---|
| `blocked` (הראל / קבוצות `@g.us`) | *(ריק — 0 כלים)* | **PASS** |
| `family` (ג'ולי / אמא) | `find_customer`, `search_semantic_memory`, `handoff_to_human` | **PASS** |
| `friend` | `find_customer`, `search_semantic_memory`, `handoff_to_human` | **PASS** |
| `unknown` | `find_customer`, `lookup_logistics_product`, `handoff_to_human` | **FAIL** (חוסם `normalize_order` ללקוח חדש שמזמין בפעם הראשונה — הוכח בריצה: `error: "not_allowed"`) |
| `customer` | `find_customer`, `lookup_logistics_product`, `normalize_order`, `search_semantic_memory`, `handoff_to_human` | **PASS** |
| `owner` (ראמי) | כל 9 הכלים (`+ save_semantic_memory`, `manage_task`, `inject_knowledge`, `get_daily_report`) | **PASS** |

---

## 3. בדיקות Orchestrator (`server/src/core/orchestrator.ts`)

| בדיקה | סטטוס | ראיה |
|---|---|---|
| הבנת בקשות בשפה חופשית (regex/intent router ללא LLM) | **PASS** (בסיסי) | מזהה דוח יומי, משימות, נושאים רגישים אישיים, הזמנות ומוצרי קטלוג בסיסיים. |
| הבנת שפה חופשית / סלנג / שגיאות כתיב עמוקות עם LLM (`gemini-4-hydrogen` / Claude) | **NOT VERIFIED** | לא הורצה קריאה חיה מול מודל AI (אין API key בסביבה). |
| ניהול הקשר בין הודעות | **PASS** (חלקי) | `recent_turns.slice(-8)` מועבר ל-LLM ונשמר ב-`contact_memory.json`. |
| מניעת הפעלה כפולה (Webhook / messageId idempotency) | **FAIL** | שליחה כפולה של אותו `wamid.DUP1` עבור לקוח יצרה **`customerDupMonitors: 2`** ו-**`customerDupMessages: 4`**. |
| בקשת אישור לפני הזמנה | **PASS** | `normalize_order` יוצר מוניטור עם `status: 'pending_rami_approval'`. |
| בקשת אישור לפני פעולות בעלים רגישות (`save_semantic_memory`, `inject_knowledge`, `manage_task`) | **FAIL** | מופעלות מיידית ללא אישור דו-שלבי (two-step confirmation). |
| בחירת כלים ללקוח חדש (`unknown`) | **FAIL** | `intent-router.ts` מציע `normalize_order`, אך `permissions.ts` חוסם אותו בשקט. |
