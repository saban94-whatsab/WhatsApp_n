import type { ContactCircle, ContactMemoryDocument, SemanticSearchResult } from '../types/index.ts';
import { JULIE_CANONICAL_PHONE } from '../memory/contact-memory.ts';

function isIsraelFriday(date = new Date()): boolean {
  const weekday = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jerusalem',
    weekday: 'short',
  }).format(date);
  return weekday === 'Fri';
}

export function buildSystemPrompt(params: {
  circle: ContactCircle;
  contactDoc: ContactMemoryDocument | null;
  memories: SemanticSearchResult[];
}): string {
  const { circle, contactDoc, memories } = params;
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
    if (contactDoc?.phoneKey === JULIE_CANONICAL_PHONE) {
      baseRules.push(
        'אשת הקשר היא ג׳ולי (אישי בלבד / משפחה). ענייני כספים ומשפטי יש להעביר לראמי עם handoff_to_human.',
      );
      if (isIsraelFriday()) {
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
