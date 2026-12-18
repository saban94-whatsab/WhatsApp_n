# API_COMPATIBILITY_REPORT — אימות 39 הנתיבים המקוריים + 4 חדשים

תאריך בדיקה: 2026-12-18  
שיטת אימות: השוואת `grep` של `src/data/noaServerGenerator.ts` מול `server/src/api/*.ts`, השוואת צרכני `fetch()` בפרונטאנד, והרצת smoke test חי מול שרת אפימרלי על פורט `0`.

> הערה: ב-`SERVER_AUDIT.md` דווחו 38 נתיבים מקוריים. ספירה מלאה של `app.(get|post|put|patch|delete)` ב-`src/data/noaServerGenerator.ts` מצאה **39** נתיבים (כולל `GET /api/qr`). **כל 39 הנתיבים קיימים ומגיבים בשרת החדש**, ובנוסף נוספו 4 נתיבים חדשים (`POST /api/unmute`, `POST /api/chat`, `GET/POST /api/webhooks/whatsapp`).

---

## 1. זמינות נתיבים (הרצה חיה מול פורט אפימרלי)

| # | נתיב | מקור | HTTP | סטטוס |
|---|---|---|---|---|
| 1 | `GET /health` | מקורי | 200 | **PASS** (קיים; פער שדות מול UI — ראה סעיף 2) |
| 2 | `GET /api/health` | מקורי | 200 | **PASS** |
| 3 | `GET /api/qr` | מקורי | 200 | **PASS** (קיים; פער שם שדה `qr` vs `qrDataUrl`) |
| 4 | `GET /api/live-snapshot` | מקורי | 200 | **PASS** (קיים; פער שדות מול UI — ראה סעיף 2) |
| 5 | `GET /api/contacts` | מקורי | 200 | **PASS** |
| 6 | `GET /api/contacts/:key` | מקורי | 200 | **PASS** |
| 7 | `POST /api/contacts/:key` | מקורי | 200 | **PASS** |
| 8 | `POST /api/contacts/reconcile-julie` | מקורי | 200 | **PASS** |
| 9 | `POST /api/inquiries/resolve` | מקורי | 200 | **PASS** (נתיב חי; פער payload מול UI — ראה סעיף 2) |
| 10 | `POST /api/knowledge/inject` | מקורי | 201 | **PASS** (נתיב חי; פער `scope`/עדכון כרטיס — ראה סעיף 2) |
| 11 | `POST /api/mute` | מקורי | 200 | **PASS** |
| 12 | `GET /api/unmute` | מקורי | 200 | **PASS** (מסומן deprecated — משנה מצב דרך GET) |
| 13 | `POST /api/chat-mute` | מקורי | 200 | **PASS** (תואם ל-`{ phoneKey, muted }`) |
| 14 | `GET /api/order-monitors` | מקורי | 200 | **PASS** |
| 15 | `POST /api/order-monitors/ingest` | מקורי | 201 | **PASS** |
| 16 | `POST /api/order-monitors/:id/approve` | מקורי | 200 | **PASS** |
| 17 | `POST /api/order-monitors/:id/match-item` | מקורי | 200 | **PASS** |
| 18 | `POST /api/order-monitors/:id/comax` | מקורי | 200 | **PASS** |
| 19 | `POST /api/order-monitors/:id/inquiry` | מקורי | 200 | **PASS** |
| 20 | `GET /api/messages` | מקורי | 200 | **PASS** |
| 21 | `GET /api/messages/history` | מקורי | 200 | **PASS** |
| 22 | `GET /api/chats/:chatId/messages` | מקורי | 200 | **PASS** |
| 23 | `GET /api/messages/stream` | מקורי | 200 | **PASS** (`text/event-stream`, החזיר `event: connected`) |
| 24 | `GET /api/tasks` | מקורי | 200 | **PASS** |
| 25 | `POST /api/tasks` | מקורי | 201 | **PASS** |
| 26 | `POST /api/tasks/test-run` | מקורי | 200 | **PASS** |
| 27 | `POST /api/tasks/:id/test` | מקורי | 200 | **PASS** |
| 28 | `POST /api/tasks/:id/activate` | מקורי | 200 | **PASS** |
| 29 | `POST /api/push/test` | מקורי | 200 | **PASS** |
| 30 | `POST /api/reload-config` | מקורי | 200 | **PASS** |
| 31 | `POST /api/routes/update` | מקורי | 200 | **PASS** (נתיב חי; פער payload מול UI — ראה סעיף 2) |
| 32 | `GET /api/catalog` | מקורי | 200 | **PASS** |
| 33 | `GET /api/ituran` | מקורי | 200 | **PASS** (מחזיר `configured: false` ללא `ITURAN_API_URL`) |
| 34 | `GET /api/daily-report` | מקורי | 200 | **PASS** |
| 35 | `POST /api/daily-report/send` | מקורי | 200 | **PASS** |
| 36 | `POST /api/send` | מקורי | 200 | **PASS** (מצב preview ללא Cloud API credentials) |
| 37 | `GET /api/memory/semantic-search` | מקורי | 200 | **PASS** |
| 38 | `POST /api/memory/semantic-search` | מקורי | 200 | **PASS** (פער צורת תשובה מול UI — ראה סעיף 2) |
| 39 | `POST /api/memory/semantic-save` | מקורי | 201 | **PASS** (פער `chatId` מול `phoneKey` — ראה סעיף 2) |
| 40 | `POST /api/unmute` | חדש | 200 | **PASS** |
| 41 | `POST /api/chat` | חדש | 200 | **PASS** |
| 42 | `GET /api/webhooks/whatsapp` | חדש | 200 | **PASS** (403 על verify token שגוי) |
| 43 | `POST /api/webhooks/whatsapp` | חדש | 200 | **PASS** (ראה אזהרת HMAC ו-idempotency) |

---

## 2. בדיקת תאימות חוזי JSON מול צרכני הפרונטאנד (Contract Diff)

| נקודת קצה וצרכן | מה הפרונטאנד שולח / מצפה | מה `server/src/` מחזיר / קורא | סטטוס |
|---|---|---|---|
| `GET /api/live-snapshot` (`firestoreWorkspace.ts:1196-1304`) | `inquiries`, `recentMessages`, `chatSummaries`, `chatMutes`, `isNoaReady`, `status: 'done' \| 'handed_off'` | `openInquiries` בלבד; חסרים `recentMessages`, `chatSummaries`, `chatMutes`, `isNoaReady` | **FAIL** |
| `GET /health` (`NoaServerStudioView.tsx:407-411`) | `isNoaReady`, `toolsCount`, `mediaPoolCount` | `bridge.connected`, `stores.*` — חסרים `isNoaReady`, `toolsCount`, `mediaPoolCount` | **FAIL** |
| `GET /api/qr` (`NoaServerStudioView.tsx:418`) | `qrDataUrl` | `qr` | **FAIL** |
| `POST /api/inquiries/resolve` (`firestoreWorkspace.ts:2160-2164`) | `{ inquiryIds: string[], phoneKeys: string[], status: 'done' }` | `{ id, phoneKey, phone, nameHint, note }` (בודד בלבד — מערך מתעלמים ממנו; מאומת: `inquiriesOpenCountAfterSingularBugCheck: 1`) | **FAIL** |
| `POST /api/routes/update` (`firestoreWorkspace.ts:2061-2065`) | `{ menuConfig, mediaPool, version }` | `body.routes` בלבד — קריאה מהפרונטאנד מאפסת את `routes` מ-`1` ל-`0`! | **FAIL** |
| `POST /api/memory/semantic-search` (`semanticConversationMemory.ts:210-237`) | שולח `topK`, קורא שדות שטוחים (`item.text`, `item.chatId`, `item.senderName`, `item.timestamp`) | קורא `limit` (מתעלם מ-`topK`), מחזיר `{ entry: {...}, score }` (`semanticResultHasTopLevelText: false`) | **FAIL** |
| `POST /api/memory/semantic-save` (`ramiWorkspaceEngine.ts:748-763`) | שולח `chatId`, `senderName`, `role`, `replyText`, `metadata` | מתעלם מ-`chatId` ושומר עם `phoneKey: ''` (מגביר סיכון זליגת מידע!) | **FAIL** |
| `POST /api/knowledge/inject` (`ramiWorkspaceEngine.ts:713-726`) | שולח `scope`, `title`, `content`, `site`, `customerNo` ומצפה לסנכרון כרטיס | מתעלם מ-`scope` (עלול לסווג ידע אישי כ-`business`!), מתעלם מ-`title`/`site`/`customerNo` ולא מעדכן כרטיס | **FAIL** |
| `POST /api/chat-mute` (`firestoreWorkspace.ts:2027-2030`) | `{ phoneKey, muted }` | קורא `body.chatId \|\| body.phoneKey` | **PASS** |
| כותרות CORS ואימות (`firestoreWorkspace.ts:1138-1148`) | שולח `ngrok-skip-browser-warning`, `bypass-tunnel-reminder`, וללא `Authorization` | CORS חוסם את שתי הכותרות (`false`/`false`), והשרת מחזיר `401` כשמוגדר `NOA_SERVER_SECRET` | **FAIL** |
