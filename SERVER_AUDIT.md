# SERVER_AUDIT — NOA AI Enterprise Server Audit

תאריך ביקורת: 2026-12-18  
מטרה: מיפוי מלא של שרת NOA AI הקיים, זיהוי פערים, סיכוני אבטחה ואובדן מידע, והגדרת הארכיטקטורה המודולרית החדשה תחת `server/src/`.

---

## 1. תמונת מצב כללית (מה קיים בפועל)

1. **אין שרת עצמאי רץ בשורש הפרויקט**: הקוד המלא של שרת נועה (`noa_server_v2_3_2.mjs` / `noa_server_2.mjs`) קיים היום אך ורק כמחרוזת ענק בתוך `src/data/noaServerGenerator.ts` (9,504 שורות).
2. **פונקציות Serverless תחת `api/` (לפריסה ב-Vercel)**:
   - `api/noa/config.ts` — קריאת קונפיגורציה דינמית מ-Firestore (`noa_server_main`).
   - `api/noa/contacts.ts` — קריאה ושמירה של `whatsapp_contacts` ב-Firestore עם איחוד `@lid` ואימות `NOA_SERVER_SECRET`.
   - `api/push/onesignal.ts` — שליחת התראות Push דרך OneSignal.
   - `api/whatsapp/{health,send,templates,webhook}.ts` — נקודות קצה ל-Meta WhatsApp Cloud API.
3. **מודול זיכרון סמנטי חיצוני**: `semantic_conversation_memory.mjs` בשורש הפרויקט — תומך ב-embedding והשוואה סמנטית עם שמירה לדיסק.
4. **צד לקוח (React + Vite)**: מתקשר עם השרת המקומי/מנהרת Cloudflare דרך ה-endpoints המפורטים מטה (`src/services/firestoreWorkspace.ts`, `src/components/knowledgeHub/*`, `src/components/MessageThread.tsx`).

---

## 2. בדיקת מנגנוני ליבה נדרשים

| מנגנון | מצב לפני השדרוג | ממצאים ופעולה בשדרוג |
|---|---|---|
| `runBrainLoop` | קיים רק בתוך המונולית (`noaServerGenerator.ts`) | הועבר למודול `server/src/brain/brain-loop.ts` עם סבבי קריאת כלים מוגבלים, הגנת הרשאות לכל מעגל ו-fallback מקומי דטרמיניסטי. |
| בחירת ספק Gemini / Claude | משתמש בברירת מחדל ישנה ל-Claude (`claude-sonnet-5-5` לא תקין) | פוצל ל-`gemini-provider.ts`, `claude-provider.ts` ו-`provider-router.ts`. Gemini משתמש ב-`@google/genai` (`ai.interactions.create()`, `store: false`, `gemini-4-hydrogen`). Claude נטען רק דרך `ANTHROPIC_API_KEY` + `CLAUDE_MODEL`. |
| Brain Tools Registry | מבוסס `BRAIN_TOOL_PROPS` ו-`LIVE_CONFIG.toolsConfig` במונולית | נבנה רישום כלים מודולרי עם סכמת קלט מוקשחת, אימות פרמטרים, לוג הרצה ובקרת הרשאות (`server/src/tools/`). |
| הרשאות כלים לפי `circle` | מופרד חלקית (`customer` / `owner`), ללא אכיפה אחידה בכל הכניסות | הוגדרה מטריצת הרשאות קשיחה (`server/src/tools/permissions.ts`): `blocked` (0 כלים), `family`/`friend` (אישי בלבד, ללא קומקס/קטלוג), `customer` (עסקי בלבד), `owner` (הרשאות מלאות). |
| `semanticMemoryStore` | מסתמך על מודלים ישנים (`gemini-embedding-001`, `text-embedding-004`) | הוחלף ב-`server/src/memory/semantic-store.ts` עם `gemini-embedding-2` אופציונלי, fallback וקטורי מקומי (n-grams + L2 normalization), נרמול עברית/ערבית/אנגלית, והפרדת קטגוריות `business`/`personal`. |
| `semantic-search` / `semantic-save` | חסר נתיב ממודול מסודר ואימות קלט | מומשו `GET/POST /api/memory/semantic-search` ו-`POST /api/memory/semantic-save` עם כתיבה אטומית וסינון הרשאות. |
| Contact Memory | שמירה ב-JSON מקומי + איחוד ידני (`reconcileJulieContactOnDisk`) | מומש `server/src/memory/contact-memory.ts` עם נרמול נייד (`972XXXXXXXXX`), איחוד `@lid` (כולל ג'ולי `174921535742203@lid` -> `972508898001`), בידוד אישי/עסקי וכתיבה אטומית. |
| `matchProductFromCatalog` | משובץ במונולית ללא הפרדה מהשכבה העסקית | פוצל ל-`server/src/integrations/catalog-matcher.ts` ול-`order-normalizer.ts` כולל מניעת לולאת ניתוח עצמי, סינון שורות מטא-דאטה (`👤`, `📱`, `@lid`, `@g.us`), פיקדונות (`60060`) ומנוף (`18075`). |
| `noaTasks` | נשמר בקובץ מקומי ללא מניעת כפילויות/נעילה אטומית | עבר ל-`server/src/memory/task-store.ts` עם כתיבה אטומית (`tmp` -> `rename`), CRUD מלא ושמירת מצב אחרי restart. |
| שליחת הודעות וואטסאפ & Cloud API & `whatsapp-web.js` | מצומד ללוגיקת המונולית | הופרד ל-`whatsapp-cloud.ts` (Meta Graph API) ו-`whatsapp-bridge.ts` (מתאם נקי ל-`whatsapp-web.js` / bridge חיצוני עם תמיכה ב-QR ומצב חיבור). |
| OneSignal Push | קיים ב-`api/push/onesignal.ts` עם fallback קשיח | מומש `server/src/integrations/onesignal.ts` מונע סודות (env בלבד) עם מנגנון dedup TTL. |
| Dynamic Config | ללא הגנת SSRF מלאה, כתובות קשיחות במונולית | מומש `server/src/integrations/dynamic-config.ts` עם אימות פרוטוקול, חסימת כתובות פנימיות (SSRF guard) ו-timeout קשיח. |
| Health endpoints | כפילות לא עקבית בין `/health`, `/api/health` ו-`/api/live-snapshot` | אוחדו תחת `server/src/api/health.ts` עם דיווח מסודר ללא חשיפת סודות או stack traces. |

---

## 3. מטריצת נתיבי API (38 נתיבים קיימים שנשמרו לתאימות מלאה)

- **Health & Status**: `GET /health`, `GET /api/health`, `GET /api/qr`, `GET /api/live-snapshot`
- **Contacts & Identity**: `GET /api/contacts`, `GET /api/contacts/:key`, `POST /api/contacts/:key`, `POST /api/contacts/reconcile-julie`
- **Inquiries & Knowledge**: `POST /api/inquiries/resolve`, `POST /api/knowledge/inject`
- **Mute Control**: `POST /api/mute`, `POST /api/unmute`, `GET /api/unmute` (תאימות לאחור, מסומן כ-deprecated), `POST /api/chat-mute`
- **Order Monitors**: `GET /api/order-monitors`, `POST /api/order-monitors/ingest`, `POST /api/order-monitors/:id/approve`, `POST /api/order-monitors/:id/match-item`, `POST /api/order-monitors/:id/comax`, `POST /api/order-monitors/:id/inquiry`
- **Messages & SSE**: `GET /api/messages`, `GET /api/messages/history`, `GET /api/chats/:chatId/messages`, `GET /api/messages/stream`
- **Tasks**: `GET /api/tasks`, `POST /api/tasks`, `POST /api/tasks/test-run`, `POST /api/tasks/:id/test`, `POST /api/tasks/:id/activate`
- **Push, Config & Routes**: `POST /api/push/test`, `POST /api/reload-config`, `POST /api/routes/update`
- **Catalog, Reports & Outbound**: `GET /api/catalog`, `GET /api/ituran`, `GET /api/daily-report`, `POST /api/daily-report/send`, `POST /api/send`
- **Semantic Memory**: `GET /api/memory/semantic-search`, `POST /api/memory/semantic-search`, `POST /api/memory/semantic-save`
- **חדשים במבנה האנטרפרייז**: `POST /api/chat` (כניסה מאוחדת ל-Orchestrator + Brain Loop), `GET/POST /api/webhooks/whatsapp` (Meta Cloud webhook מאומת).

---

## 4. סיכוני אבטחה, יציבות ואובדן מידע שאותרו

1. **כתובת Google Apps Script קשיחה** במונולית (`src/data/noaServerGenerator.ts` שורות 96 ו-1504) — בשרת החדש כל ה-URLs נקראים מ-`process.env` בלבד.
2. **מודלים שהוצאו משימוש / שגויים**: `gemini-embedding-001`, `text-embedding-004` (`semantic_conversation_memory.mjs`), ו-`claude-sonnet-5-5` במונולית — הוחלפו ב-`gemini-4-hydrogen`, `gemini-embedding-2` ו-`CLAUDE_MODEL` מהסביבה.
3. **ערכי fallback קשיחים** ב-`api/noa/config.ts` ו-`api/push/onesignal.ts` — הוסרו לחלוטין מהשרת החדש.
4. **CORS מתירני** במונולית — הוחלף ב-allowlist קשיח (`NOA_ALLOWED_ORIGINS` + loopback לפיתוח) ללא `*` בשילוב הרשאות.
5. **אימות בקשות רגישות**: `api/noa/contacts.ts` השווה סוד ב-`!==` רגיל — השרת החדש משתמש ב-`crypto.timingSafeEqual` (constant-time).
6. **נתיב `GET /api/unmute` משנה מצב** — נשמר זמנית לתאימות לאחור אך הוסף `POST /api/unmute` מוגן כנתיב התקני.
7. **אובדן מידע בעת קריסה / Restart**: המונולית מחזיק היסטוריית שיחות, `noaTasks`, `orderMonitors` ו-`semanticMemoryStore` בזיכרון או בכתיבת `writeFileSync` לא אטומית. השרת החדש מבצע כתיבה אטומית (`write tmp` + `fs.rename`) עם הגנת path traversal.
8. **היעדר הגבלת קצב (Rate Limiting) וחשיפת שגיאות**: נוספו rate-limiter עם חלון גולש בזיכרון ו-error-handler מרכזי שמחזיר `requestId` והודעה בטוחה ללא stack trace.

---

## 5. חוקי בטיחות קריטיים שאסור לשבור

- **חסימה מוחלטת (`blocked`)**: הראל (`261572232536250`, `*505227724`) וקבוצות `@g.us` לא מקבלים מענה אוטומטי ולא מקבלים גישה לשום כלי.
- **בידוד אישי/משפחתי (`family` / `friend`)**: ג'ולי (`972508898001` / `174921535742203@lid`), אמא (`972523402355`) וחברים אישיים מסווגים אישית בלבד — לעולם לא מערבבים הזמנות/קומקס/פריקה, לא חושפים מיקום של ראמי, ושומרים על כלל הטון הרגוע של ג'ולי בימי שישי.
- **נרמול הזמנות וסגירת מעגל קומקס**: שמירה על נרמול ל-`972XXXXXXXXX`, מניעת לולאת ניתוח עצמי על פלטי מערכת, סינון שורות מטא-דאטה ושמירת שורות מוצר/פיקדון/מנוף.
- **תאימות ל-Vite Frontend**: שמירת פורט `3000` ל-`npm run dev`, שמירת `npm run build` ו-`npm run lint` (`tsc --noEmit`).

---

## 6. ארכיטקטורת השרת החדש (`server/src/`)

```text
server/
  src/
    types/index.ts
    app/          config.ts, lifecycle.ts, bootstrap.ts, server.ts
    middleware/   cors.ts, auth.ts, rate-limit.ts, error-handler.ts
    memory/       json-atomic.ts, semantic-store.ts, contact-memory.ts, task-store.ts, order-monitor-store.ts
    integrations/ catalog-matcher.ts, order-normalizer.ts, whatsapp-cloud.ts, whatsapp-bridge.ts, onesignal.ts, dynamic-config.ts
    tools/        permissions.ts, registry.ts, builtin-tools.ts
    brain/        system-prompt.ts, gemini-provider.ts, claude-provider.ts, provider-router.ts, brain-loop.ts
    core/         circle-policy.ts, intent-router.ts, orchestrator.ts, noa-engine.ts
    api/          health.ts, chat.ts, memory.ts, contacts.ts, orders.ts, tasks.ts, inquiries.ts, config.ts, webhooks.ts, routes.ts
  tests/
    run-tests.ts
```

הרצה ובדיקה:
- פיתוח שרת: `npm run server:dev`
- בדיקות אינטגרציה אוטומטיות: `npm run server:test`
