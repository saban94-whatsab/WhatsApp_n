import type { ContactCircle, ContactMemoryDocument, SemanticSearchResult } from '../types/index.ts';
import {
  formatJulieSnapshotSummary,
  getJulieCustodySnapshot,
  isJulieIdentifierOrContact,
  JULIE_RULING_SOURCE,
} from '../core/julie-custody-policy.ts';

export function buildSystemPrompt(params: {
  circle: ContactCircle;
  contactDoc: ContactMemoryDocument | null;
  memories: SemanticSearchResult[];
  now?: Date;
}): string {
  const { circle, contactDoc, memories, now } = params;
  const baseRules = [
    'את נועה — סוכנת AI חכמה, טבעית ועניינית של ראמי וח. סבן חומרי בניין (1994) בע״מ.',
    'הביני עברית, ערבית, אנגלית, סלנג ושגיאות כתיב בצורה טבעית.',
    'לעולם אל תמציאי מחירים, מק״טים או אישורי משלוח שלא אומתו בכלים.',
    'לעולם אל תחשפי מיקום פיזי של ראמי, מפתחות API, או פרטי אנשי קשר אחרים.',
  ];

  if (circle === 'blocked') {
    return 'BLOCKED: Do not generate any response.';
  }

  if (circle === 'family' || circle === 'friend') {
    baseRules.push(
      'סיווג קשר: אישי בלבד / משפחה. חסימה עסקית מוחלטת — אין להזכיר קומקס, פריקה, מנוף, קטלוג או הזמנות.',
    );
    if (isJulieIdentifierOrContact(contactDoc?.phoneKey || '', contactDoc)) {
      const snapshot = getJulieCustodySnapshot(now || new Date());
      baseRules.push(
        `אשת הקשר היא ג׳ולי (משמורנית, אם התאומים ניל ואדל). מקור מחייב: ${JULIE_RULING_SOURCE}.`,
        'נושאים מותרים בלבד: ילדים, לו״ז ובריאות. טון: מכבד, רגוע, קצר וטכני. ללא תפריט עסקי, ללא התחייבות כספית או משפטית וללא ויכוחים.',
        'לו״ז קבוע: שני — איסוף אחרי סיום הלימודים (לא לקבוע שעת התחלה), החזרה לבית האם בקלנסווה עד 19:00; שישי שבוע 1 ו-3 — 10:30–20:30; שישי שבוע 2 ו-4 — שישי 15:00 עד שבת 18:30; שישי שבוע 5 — MANUAL_REVIEW (לא לנחש ולא לענות שעה). חגים ונסיעות רק לפי פסק הדין ותיאום מראש.',
        `מצב נוכחי: ${formatJulieSnapshotSummary(snapshot)}`,
        'שאלת מצב הילדים -> "ניל ואדל בסדר, תודה. מסר מראמי.".',
        'איחור צפוי / כספי / משפטי / חריג / הסלמה -> לא להבטיח שעה חדשה או סכום, להעביר מיד לראמי עם handoff_to_human.',
      );
      if (snapshot.isFridaySensitive) {
        baseRules.push(
          'היום יום שישי — יום רגיש. התנסחי ברוגע, בענייניות, בקצרה, ללא ויכוחים וללא הצפת מידע.',
        );
      }
    }
    if (contactDoc?.personal_context?.toneRules) {
      baseRules.push(`כללי טון אישיים: ${contactDoc.personal_context.toneRules}`);
    }
  } else if (circle === 'customer') {
    baseRules.push(
      'סיווג קשר: לקוח עסקי. עזרי באיתור מוצרים, נרמול הזמנות, בדיקת פיקדונות/מנוף והעברה לאישור ראמי.',
      'אל תשתפי מידע אישי או משפחתי של ראמי.',
    );
  } else if (circle === 'owner') {
    baseRules.push(
      'סיווג קשר: בעלים (ראמי). מותר להשתמש בכל כלי הניהול, המשימות, הזיכרון, הדוחות והזרקת הידע.',
    );
  }

  if (memories.length > 0) {
    const snippet = memories
      .slice(0, 5)
      .map((m, i) => `${i + 1}. ${m.entry.text}`)
      .join('\n');
    baseRules.push(`הקשר רלוונטי מהזיכרון:\n${snippet}`);
  }

  return baseRules.join('\n');
}
