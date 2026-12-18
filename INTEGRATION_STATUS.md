# INTEGRATION_STATUS — סטטוס אינטגרציות ומקורות נתונים

תאריך בדיקה: 2026-12-18

| אינטגרציה | קוד מומש | בדיקה חיה | סטטוס | פרטים וחסרים |
|---|---|---|---|---|
| Gemini API (`@google/genai`, `gemini-4-hydrogen`, `store: false`) | כן (`server/src/brain/gemini-provider.ts`) | לא | **NOT VERIFIED** | אין `GEMINI_API_KEY` בסביבת הבדיקה. `interaction.steps` מתאים לטיפוס `@google/genai@2.4.0` ועובר `tsc --noEmit`. |
| Gemini Embeddings (`gemini-embedding-2`) | כן (`server/src/memory/semantic-store.ts`) | לא | **NOT VERIFIED** | נבדק fallback וקטורי מקומי (`local-ngram-v2`) בלבד; קריאה חיה לא אומתה. |
| Anthropic Claude Messages API | כן (`server/src/brain/claude-provider.ts`) | לא | **NOT VERIFIED** | דורש `ANTHROPIC_API_KEY` ו-`CLAUDE_MODEL` מהסביבה; לא אומת חי. |
| Local Deterministic Brain Fallback | כן (`brain-loop.ts`) | כן | **PASS** | אומת בריצה (דוח יומי לבעלים, נרמול הזמנה, תגובה אישית). |
| Meta WhatsApp Cloud API (Send) | כן (`server/src/integrations/whatsapp-cloud.ts`) | לא | **NOT VERIFIED** | ללא `WHATSAPP_ACCESS_TOKEN` / `WHATSAPP_PHONE_NUMBER_ID` השרת מחזיר מצב `preview` בלבד. |
| Meta WhatsApp Cloud API (Webhook) | כן (`server/src/api/webhooks.ts`) | חלקי | **FAIL** | אימות `GET` (`verify_token`) עבד (**PASS**), אך חסר אימות HMAC ב-`POST` וחסרה מניעת כפילויות (`wamid`). |
| `whatsapp-web.js` Bridge | ממשק בלבד (`DetachedWhatsappBridge`) | לא | **NOT VERIFIED** | טרם חובר client אמיתי של `whatsapp-web.js` — השרת במצב `detached` (`connected: false`, `qr: null`). |
| OneSignal Push (`OneSignalClient`) | כן (`server/src/integrations/onesignal.ts`) | לא | **NOT VERIFIED** | ללא `ONESIGNAL_REST_API_KEY` מחזיר `skipped: true, reason: 'onesignal_not_configured'`. |
| Dynamic Cloud Config (`/api/noa/config`) | כן (`dynamic-config.ts`) | לא | **NOT VERIFIED** | נבדק `validateExternalHttpsUrl`; סנכרון חי לא הורץ (דורש `NOA_DYNAMIC_CONFIG_URL` + `NOA_SERVER_SECRET`). |
| קטלוג מוצרים חי (`SABAN_BACKEND_URL` / Google Sheets) | לא מחובר (`catalog-matcher.ts`) | לא | **FAIL** | `server/src/app/config.ts` טוען `sabanBackendUrl`, אך `CatalogMatcher` קורא רק מ-10 פריטי ברירת מחדל (`DEFAULT_LOGISTICS_CATALOG`). |
| Ituran API Proxy (`GET /api/ituran`) | כן (`server/src/api/config.ts`) | לא | **NOT VERIFIED** | ללא `ITURAN_API_URL` מחזיר `configured: false`. |
| Firestore (`api/noa/*`, `api/whatsapp/webhook.ts`) | לא נשבר (קבצי `api/` קיימים) | לא בשרת החדש | **NOT VERIFIED** | קבצי `api/` נשארו ללא שינוי; השרת המודולרי החדש (`server/src/`) שומר לקבצים מקומיים וטרם מחובר ל-Firestore. |
| Vite Dev Server (`port 3000`) & Build | כן | כן | **PASS** | אין התנגשות: שרת נועה על `127.0.0.1:3001`, Vite על `0.0.0.0:3000`; `npm run build` ו-`tsc --noEmit` ירוקים. |
