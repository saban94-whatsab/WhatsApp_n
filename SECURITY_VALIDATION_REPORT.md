# SECURITY_VALIDATION_REPORT — ביקורת אבטחה מבוססת הרצה

תאריך בדיקה: 2026-12-18  
היקף: `server/src/`, השוואה נקודתית מול `api/`, ובדיקת תלויות (`bun audit`). ללא חשיפת סודות.

---

## 1. מטריצת בדיקות אבטחה

| בדיקה | סטטוס | ראיה ממשית |
|---|---|---|
| אימות סודות ב-constant-time (`crypto.timingSafeEqual`) | **PASS** | מומש ב-`server/src/middleware/auth.ts` וב-`webhooks.ts`; טוקן חסר או שגוי מחזיר `401`. |
| מצב Fail-closed בייצור ללא `NOA_SERVER_SECRET` | **PASS** | אומת בריצה: `NODE_ENV=production` ללא סוד החזיר `503`. |
| אין סודות / כתובות GAS / מודלים ישנים קשיחים ב-`server/` | **PASS** | `grep` על `server/` החזיר רק את regex ההגנה החוסם מודלים שהוצאו משימוש. |
| הגנת Path Traversal ותווים אסורים (`\0`) | **PASS** | `../escape.json` ו-`bad\0name.json` נזרקו ונדחו ע"י `resolveSafePath`. |
| כתיבה אטומית לקבצים עם הרשאות `0600` | **PASS** | `fs.open(..., 'w', 0o600)` + `sync()` + `rename()` ב-`json-atomic.ts`. |
| Rate Limiting (חלון גולש חסום בגודל) | **PASS** | אומת בריצה עם `maxRequests=5`: סטטוסים `[200,200,200,200,200,429,429]`. |
| כותרות אבטחה והסתרת Stack Traces | **PASS** | `X-Content-Type-Options: nosniff`, `X-Request-Id` קיים, אין `X-Powered-By`, JSON שגוי החזיר `400` ללא stack trace. |
| CORS — חסימת origin זר ואישור origin מותר | **PASS** | `https://app.example.com` -> `204`, `https://evil.attacker.com` -> `403`. |
| CORS — התאמה לכותרות הפרונטאנד (`ngrok-skip-browser-warning`, `bypass-tunnel-reminder`) | **FAIL** | `corsAllowsNgrokHeader: false`, `corsAllowsBypassTunnelHeader: false` — יחסום בקשות preflight דרך מנהרה. |
| SSRF — חסימת `http://`, `127.0.0.1`, `169.254.169.254`, `10/8`, `172.16/12`, `192.168/16`, IP דצימלי והקסה | **PASS** | כולם החזירו `null` מ-`validateExternalHttpsUrl`. |
| SSRF — חסימת IPv4-mapped IPv6 (`https://[::ffff:127.0.0.1]/`) ו-DNS rebinding | **FAIL** | `validateExternalHttpsUrl('https://[::ffff:127.0.0.1]/')` החזיר URL תקין (`ssrfIpv4MappedIpv6Blocked: false`)! ואין אימות IP לאחר פתרון DNS. |
| Webhook `GET` — דחיית `verify_token` שגוי | **PASS** | החזיר `403`. |
| Webhook `POST` — אימות חתימת HMAC (`X-Hub-Signature-256`) | **FAIL** | בקשת `POST /api/webhooks/whatsapp` לא חתומה התקבלה עם `200` (`webhookUnsignedPostAccepted: true`) — סכנת זיוף הודעות וואטסאפ! |
| נתיב `GET /api/unmute` משנה מצב | **FAIL** | עדיין חשוף כ-`GET` שמשנה state (סיכון CSRF/prefetch); יש להשאיר `POST /api/unmute` בלבד לאחר מעבר הפרונטאנד. |
| אימות ב-`api/whatsapp/send.ts` (Vercel legacy) | **FAIL** | בדיקת קוד: אין אימות caller ב-`api/whatsapp/send.ts` וחסימת SSRF חסרה טווחי RFC1918 (`10/8`, `172.16/12`, `192.168/16`). |
| כתובת GAS קשיחה ב-`api/whatsapp/webhook.ts` | **FAIL** | שורה 1282 עדיין מכילה כתובת `script.google.com` כ-fallback (לא בתוך `server/src/`). |
| הזיכרון הסמנטי — מניעת זליגה בין משתמשים | **FAIL** | רשומות עם `phoneKey: ''` גלויות לכל משתמש באותה קטגוריה (כולל `personal`). |
| ביקורת תלויות (`bun audit` על `bun.lock`) | **FAIL** (6 ממצאים) | **1 high** (`@grpc/grpc-js <1.13.6` דרך `firebase`/`@google-cloud/firestore`), **4 moderate** (`glob`, `minimatch` דרך `vite-plugin-pwa`/`eslint`), **1 low** (`@grpc/grpc-js`). *(לא בוצע שדרוג אוטומטי כדי לא לשבור תלויות ללא אישור.)* |

---

## 2. דירוג סיכונים עיקרי

- **קריטי / גבוה**: קבלת `POST /api/webhooks/whatsapp` ללא אימות `X-Hub-Signature-256`; חוסר אימות ב-`api/whatsapp/send.ts` (legacy); דליפת זיכרון `personal` עם `phoneKey: ''`; תלות `@grpc/grpc-js` בדרגת high (לבדוק גרסה מותקנת/הצעת עדכון).
- **בינוני**: מעקף SSRF דרך `[::ffff:127.0.0.1]` וחוסר בדיקת DNS; חסימת CORS לכותרות מנהרה; `GET /api/unmute` משנה מצב.
- **נמוך**: ממצאי `glob`/`minimatch` בתלויות dev/build (`eslint`, `vite-plugin-pwa`).
