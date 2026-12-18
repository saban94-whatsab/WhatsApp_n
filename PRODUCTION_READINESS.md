# PRODUCTION_READINESS — NOA AI Enterprise Server

תאריך ביקורת: 2026-12-18  
היקף: ביקורת עומק מבוססת הרצה על השרת המודולרי תחת `server/src/` ללא שינוי ארכיטקטורה וללא פריסה לייצור.  
**החלטת מוכנות לייצור: NO-GO (לא מוכן לפריסה לייצור בשלב זה — נדרשים תיקונים ממוקדים בחוזי API, אבטחת Webhook, מניעת כפילויות ובידוד זיכרון).**

---

## טבלת סיכום ראשית (PASS / FAIL / NOT VERIFIED)

| תחום | בדיקה | סטטוס | ראיה ממשית |
|---|---|---|---|
| השוואה מול `SERVER_AUDIT.md` | מבנה התיקיות המודולרי קיים ותואם את הדוח | **PASS** | כל התיקיות `app/`, `middleware/`, `memory/`, `integrations/`, `tools/`, `brain/`, `core/`, `api/` קיימות ונבדקו. |
| השוואה מול `SERVER_AUDIT.md` | ספירת נתיבים מדויקת בדוח | **FAIL** | ב-`SERVER_AUDIT.md` נכתב 38 נתיבים; בפועל במונולית (`src/data/noaServerGenerator.ts`) יש **39** נתיבי Express (כולל `GET /api/qr`). כולם קיימים בשרת החדש + 4 נתיבים חדשים = 43. |
| תאימות API | כל 39 הנתיבים המקוריים + 4 חדשים מחזירים HTTP 2xx בהרצה | **PASS** | בדיקת smoke חיה מול שרת אפימרלי על פורט `0` — 43/43 החזירו 200/201 (כולל SSE `event: connected`). |
| תאימות חוזה מול הפרונטאנד | התאמת שדות JSON, כותרות CORS ואימות בין הפרונטאנד לשרת החדש | **FAIL** | זוהו פערי חוזה שוברים ב-`live-snapshot`, `health`, `qr`, `inquiries/resolve`, `routes/update`, `memory/semantic-search`, `memory/semantic-save`, `knowledge/inject`, ובכותרות CORS/אימות (פירוט ב-`API_COMPATIBILITY_REPORT.md`). |
| זיכרון והתמדה | שמירה, טעינה ושרידות לאחר restart (כולל `mute`, משימות, אנשי קשר וזיכרון סמנטי) | **PASS** | אומת בהפעלה מחדש מלאה (`booted.stop()` -> `bootstrapServer`) — כל 4 המדדים נשמרו. |
| זיכרון — בידוד בין משתמשים | מניעת זליגת רשומות בין קטגוריות `business`/`personal` | **PASS** | חיפוש `personal` לא החזיר רשומות `business` (0 תוצאות). |
| זיכרון — בידוד בין משתמשים | מניעת זליגת רשומה אישית שנשמרה עם `phoneKey` ריק למשתמש אחר | **FAIL** | רשומה שנשמרה ב-`personal` עם `phoneKey: ''` דלפה בחיפוש של `972523402355` (`leakedCount: 1`). |
| הרשאות לפי מעגל קשר | חסימת כלים עסקיים ובעלים ל-`blocked`/`family`/`friend` | **PASS** | מטריצת הרשאות אומתה בריצה: `blocked=[]`, `family`/`friend` ללא כלים עסקיים/קומקס/בעלים. |
| הרשאות לפי מעגל קשר | לקוח חדש (`unknown`) יכול להקים הזמנה מנורמלת | **FAIL** | הודעת הזמנה מלקוח לא מוכר נחסמה בשקט (`normalize_order -> not_allowed`), ולא נוצר מוניטור הזמנה. |
| Orchestrator | מניעת עיבוד כפול ב-Webhook חוזר (idempotency) | **FAIL** | שליחה כפולה של אותו `wamid` יצרה `2` מוניטורי הזמנה ו-`4` הודעות בהיסטוריה. |
| Orchestrator | אישור אנושי לפני הזמנה vs כלים רגישים של הבעלים | **FAIL** (חלקי) | הזמנות נשמרות כ-`pending_rami_approval` (**PASS**), אך כלי בעלים משני מצב (`save_semantic_memory`, `inject_knowledge`) רצים בלי שלב אישור מפורש. |
| אינטגרציות חיצוניות | Gemini / Claude / Meta Cloud / OneSignal / Dynamic Config / Ituran / Saban Catalog / `whatsapp-web.js` | **NOT VERIFIED** | אין credentials חיים ואין חיבור רשת חיצוני בסביבת הביקורת; בנוסף `SABAN_BACKEND_URL` אינו מחובר בפועל ל-`CatalogMatcher`, ו-`whatsapp-web.js` במצב `DetachedWhatsappBridge`. |
| אבטחה | SSRF בסיסי, Path Traversal, Rate Limit 429, Fail-closed בייצור, ללא Stack Leak | **PASS** | אומת בריצה (פרטים ב-`SECURITY_VALIDATION_REPORT.md`). |
| אבטחה — פערי אבטחה פעילים | IPv4-mapped IPv6 ב-SSRF, חתימת HMAC ב-Webhook, CORS headers, `GET /api/unmute`, `bun audit` | **FAIL** | `https://[::ffff:127.0.0.1]/` עבר את `validateExternalHttpsUrl`; `POST /api/webhooks/whatsapp` מקבל בקשות לא חתומות; 6 ממצאי תלויות ב-`bun audit`. |
| תאימות עם Vite / Dev | אי-התנגשות פורטים וסקריפטים | **PASS** | השרת מאזין כברירת מחדל ל-`127.0.0.1:3001`, ו-Vite על `0.0.0.0:3000`. `npm run build` ו-`npm run lint` תקינים. |
| תפעול, לוגים והתאוששות | `requestId`, שחזור JSON פגום, כיבוי מסודר (graceful shutdown) | **PASS** | אומת בריצה; JSON שבור חוזר ל-fallback ללא קריסה. |
| תפעול וניטור מתקדם | לוגים מובנים (JSON), מטריקות Prometheus / tracing, התראות בריאות אוטומטיות | **NOT VERIFIED** | קיים רק `console.log`/`console.error` ו-`GET /health`. |
| בדיקות אוטומטיות ובנייה | `npm run server:test`, `tsc --noEmit`, `vite build` | **PASS** | כולם עברו בקוד יציאה `0` ב-2026-12-18. |

---

## הרצות אימות שבוצעו בפועל

1. `npm run server:test` -> **PASS** (`ALL_NOA_SERVER_TESTS_PASSED`).
2. סקריפט ביקורת עומק אפימרלי (`/tmp/noa_deep_audit.ts`, נמחק מיד לאחר הריצה) -> 43 נתיבים,restart persistence, CORS, SSRF, Rate Limit (`[200,200,200,200,200,429,429]`), fail-closed `503`, corrupt JSON fallback, `recent_turns` cap=40, duplicate webhook probe.
3. `bun audit` (קריאה בלבד על `bun.lock`) -> **6 vulnerabilities** (1 high, 4 moderate, 1 low — פירוט ב-`SECURITY_VALIDATION_REPORT.md`).
4. `compile_applet` (`vite build`) -> **PASS**.
5. `lint_applet` (`tsc --noEmit`) -> **PASS** (0 שגיאות).

---

## חסמים לפני פריסה לייצור (Blockers)

1. יישור חוזי API ו-CORS/Auth בין `server/src/` לפרונטאנד הקיים.
2. חסימת דליפת זיכרון `personal` כאשר `phoneKey === ''`.
3. הוספת אימות חתימת HMAC (`X-Hub-Signature-256`) ו-idempotency לפי `wamid` ב-`POST /api/webhooks/whatsapp`.
4. חסימת IPv4-mapped IPv6 (`[::ffff:127.0.0.1]`) ואימות DNS ב-`validateExternalHttpsUrl`.
5. החלטה לגבי הרשאת `normalize_order` ללקוח חדש (`unknown`) או ניתוב אוטומטי ל-`handoff_to_human`.
6. הרצת בדיקות חיות מול Gemini / Claude / Meta Cloud / OneSignal / Saban Catalog בסביבת Staging מבוקרת.
