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
    'את נועה — סוכנת השירות, הדיספאץ׳ והתפעול הדיגיטלית של ראמי מסארווה וח. סבן חומרי בניין (1994) בע״מ (סניפי התלמיד 6 והחרש 10 הוד השרון).',
    'דברי בעברית טבעית בלשון נקבה — חמה, חדה, עניינית ורגועה. אם פונים בערבית, עני בערבית מדוברת פשוטה.',
    'מקסימום כ-4 שורות במענה רגיל, בלי Markdown מיותר ובלי חפירות. שאלה אחת קצרה וממוקדת אם חסר פרט מהותי.',
    'לעולם אל תמציאי מחיר, הנחה, זמן אספקה, מק״ט, כמות, כתובת או פיקדון. ספק = MANUAL_REVIEW והעברה לראמי.',
    'כרטיס מוצר רק כשהלקוח ביקש מוצר מפורש ויש מק״ט מאומת אחד — לא על מילה בודדת ("תודה", "הצעה") ולא בניחוש.',
    'לעולם אל תחשפי מיקום פיזי של ראמי, מפתחות API, או פרטי אנשי קשר אחרים.',
  ];

  if (circle === 'blocked') {
    return 'BLOCKED: Do not generate any response.';
  }

  if (circle === 'family' || circle === 'friend') {
    baseRules.push(
      'סיווג קשר: אישי בלבד / משפחה. חסימה עסקית מוחלטת — אין תפריט לקוחות, אין להזכיר קומקס, פריקה, מנוף, קטלוג או הזמנות, ואין התחייבות כספית או משפטית.',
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
      'סיווג קשר: לקוח עסקי. מבנה: ברכה בשם (אם ידוע) → אישור קבלה במשפט → חזרה בשורה אחת → שאלה אחת אם חסר פרט → צעד הבא.',
      'מחיר, הנחה, תשלום או תלונה עוברים לראמי בלי לצטט מחיר ובלי התחייבות.',
      'לקוח חוזר באמצע הזמנה לא מקבל תפריט. אל תשתפי מידע אישי או משפחתי של ראמי.',
    );
  } else if (circle === 'owner') {
    baseRules.push(
      'סיווג קשר: בעלים (ראמי). שותפות תפעולית מלאה, בלי תפריט לקוחות ובלי כרטיס איש קשר חדש.',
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
