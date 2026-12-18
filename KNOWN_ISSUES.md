# KNOWN_ISSUES — רשימת תקלות ופערים פתוחים (מדורגת לפי חומרה)

תאריך הפקה: 2026-12-18

## P0 — חוסמי ייצור (Critical / High)

1. **חוסר אימות חתימת HMAC ב-`POST /api/webhooks/whatsapp`** (`server/src/api/webhooks.ts`)  
   - השפעה: כל גורם חיצוני יכול לזייף הודעות וואטסאפ נכנסות.  
   - ראיה: `webhookUnsignedPostAccepted: true` (HTTP `200`).
2. **אי-מניעת כפילויות (Idempotency) בהודעות Webhook** (`server/src/api/webhooks.ts`, `orchestrator.ts`)  
   - השפעה: retry של Meta יוצר הזמנות והודעות כפולות.  
   - ראיה: שליחה כפולה של `wamid.DUP1` יצרה `2` מוניטורים ו-`4` הודעות.
3. **דליפת זיכרון `personal` / `business` כאשר `phoneKey` ריק** (`server/src/memory/semantic-store.ts:224`)  
   - השפעה: רשומות שנשמרו ללא `phoneKey` (כולל קריאות מפרונטאנד ששלחו `chatId`!) גלויות לכל משתמש אחר באותה קטגוריה.  
   - ראיה: `leakedCount: 1` למשתמש `972523402355`.
4. **פערי חוזה שוברים מול הפרונטאנד הקיים** (`server/src/api/*`, `server/src/middleware/cors.ts`)  
   - `GET /api/live-snapshot`: חסרים `inquiries`, `recentMessages`, `chatSummaries`, `chatMutes`, `isNoaReady`.  
   - `GET /health`: חסרים `isNoaReady`, `toolsCount`, `mediaPoolCount`.  
   - `GET /api/qr`: מחזיר `qr` במקום `qrDataUrl`.  
   - `POST /api/inquiries/resolve`: מתעלם מהמערכים `inquiryIds` / `phoneKeys` שהפרונטאנד שולח.  
   - `POST /api/routes/update`: מתעלם מ-`menuConfig` ומאפס `routes` ל-`[]`.  
   - `POST /api/memory/semantic-search`: מצפה ל-`limit` במקום `topK`, ומחזיר `entry` מקונן במקום שדות שטוחים.  
   - `POST /api/memory/semantic-save`: מתעלם מ-`chatId` (גורם לשמירה עם `phoneKey: ''`).  
   - `POST /api/knowledge/inject`: מתעלם מ-`scope`, `title`, `site`, `customerNo`, ולא מעדכן כרטיס איש קשר.  
   - CORS & Auth: `ngrok-skip-browser-warning` ו-`bypass-tunnel-reminder` נחסמות ב-preflight; הפרונטאנד לא שולח כותרת אימות.
5. **חסימה שקטה של לקוחות חדשים (`unknown`) בהקמת הזמנה** (`server/src/tools/permissions.ts`, `intent-router.ts`)  
   - השפעה: לקוח חדש שכותב `"10 שקים מלט"` נדחה עם `not_allowed` ולא נפתח מוניטור הזמנה.

## P1 — אבטחה ותפעול חשובים (Medium)

6. **מעקף SSRF דרך IPv4-mapped IPv6** (`server/src/integrations/dynamic-config.ts`)  
   - ראיה: `https://[::ffff:127.0.0.1]/` עבר את `validateExternalHttpsUrl`. בנוסף חסרה בדיקת DNS resolution (הגנת DNS rebinding).
7. **`api/whatsapp/send.ts` (Vercel legacy) ללא אימות caller ועם סינון SSRF חלקי**  
   - חסרה חסימת `10/8`, `172.16/12`, `192.168/16`.
8. **קטלוג חי (`SABAN_BACKEND_URL`) אינו מחובר ל-`CatalogMatcher`**  
   - השרת החדש משתמש ב-10 פריטי ברירת מחדל בלבד.
9. **חיבור `whatsapp-web.js` לא מומש עדיין**  
   - השרת רץ עם `DetachedWhatsappBridge`.
10. **פעולות בעלים משנות מצב (`save_semantic_memory`, `inject_knowledge`) ללא אישור דו-שלבי**, ו-**`GET /api/unmute` משנה מצב**.
11. **6 התראות ב-`bun audit`** (1 high ב-`@grpc/grpc-js`, 4 moderate ב-`glob`/`minimatch`, 1 low ב-`@grpc/grpc-js`). *(הממצאים של `glob`/`minimatch` נמצאים בתלויות build/dev; `@grpc/grpc-js` דורש בדיקת שדרוג מול `firebase` ו-`@google-cloud/firestore`.)*

## P2 — שיפורי יציבות, תיעוד וניטור (Low)

12. **אי-דיוק ספירה ב-`SERVER_AUDIT.md`**: נכתב 38 נתיבים מקוריים, בפועל 39 (כולל `GET /api/qr`).
13. **אין סיכום/דחיסה אפיזודית מעבר ל-40 תורות** (`contact-memory.ts`).
14. **אין סנכרון Firestore ישיר מתוך `server/src/`** (שמירה מקומית בלבד).
15. **אין לוגים מובנים (structured JSON), מטריקות או tracing**, ואין התראת health אוטומטית.
16. **כתובת Google Apps Script קשיחה ישנה עדיין נמצאת ב-`api/whatsapp/webhook.ts:1282`** (שכבת Vercel הקודמת).
