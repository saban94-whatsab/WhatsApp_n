import {IntakeClassification} from '../types/noaWorkspace';

export interface WatchedOrderGroup {
  id: string;
  name: string;
  shortLabel: string;
  roleHint: string;
  defaultIntakeType: IntakeClassification;
  accent: 'emerald' | 'blue' | 'amber' | 'violet' | 'teal' | 'slate';
  sampleText: string;
}

export const WATCHED_ORDER_GROUPS: WatchedOrderGroup[] = [
  {
    id: '120363134593065960@g.us',
    name: 'ד.ניב הזמנות',
    shortLabel: 'ד.ניב הזמנות',
    roleHint: 'הזמנות קבלן וייעודי לד. ניב',
    defaultIntakeType: 'order',
    accent: 'emerald',
    sampleText: `ד.ניב הזמנות
איש קשר: דודו 050-4455120
אתר: הוד השרון - מתחם 1200
1. 25 שקים מלט אפור 25 קג [56030]
2. 4 בלות חול ים סבן
3. 2 משטחים בלוק 10 איטונג
פריקה במנוף לבוקר 07:30`,
  },
  {
    id: '972505227724-1495359481@g.us',
    name: 'סידור+רכש ₪₪₪',
    shortLabel: 'סידור+רכש ₪₪₪',
    roleHint: 'תיאום סידור עבודה, רכש והשלמות מלאי',
    defaultIntakeType: 'inquiry',
    accent: 'amber',
    sampleText: `סידור+רכש ₪₪₪
שלחתי הצעת רכש — צריך לבדוק מלאי ומתי נכנסת אספקה של סופר 7 לבן ודבק C2 מחר בבוקר.`,
  },
  {
    id: '120363425596690234@g.us',
    name: 'סידור+תמיר',
    shortLabel: 'סידור+תמיר',
    roleHint: 'סידור הובלות, מנופים ותיאום מול תמיר',
    defaultIntakeType: 'inquiry',
    accent: 'blue',
    sampleText: `תמיר עדכון סידור — נהג יצא עם מנוף לכפר סבא רח׳ ויצמן 84, האם להוסיף באלה חול שומשום לפריקה שנייה?`,
  },
  {
    id: '972505227724-1444274028@g.us',
    name: 'סידור+איציק',
    shortLabel: 'סידור+איציק',
    roleHint: 'סידור קו אספקה ותיאום מול איציק',
    defaultIntakeType: 'inquiry',
    accent: 'violet',
    sampleText: `איציק — בודק זמינות משאית להחלפת מכולה באתר רעננה רח׳ אחוזה 110 למחר בשעה 08:00`,
  },
  {
    id: '120363390702096083@g.us',
    name: 'הזמנות לקוחות בלבד ח.סבן',
    shortLabel: 'הזמנות לקוחות ח.סבן',
    roleHint: 'קליטת הזמנות ופניות ישירות מלקוחות ח. סבן',
    defaultIntakeType: 'order',
    accent: 'emerald',
    sampleText: `פראנה הולדינג/כללי (6217037)
איש קשר: איתן 052-6596565
1. 30 שקים מלט אפור 25 קג [56030]
2. 10 פח AD700 איטום ביטומני
3. 6 בלות שומשום
אתר: התלמיד 6 הוד השרון`,
  },
  {
    id: '120363151639755211@g.us',
    name: 'הזמנות',
    shortLabel: 'הזמנות (כללי)',
    roleHint: 'ערוץ קליטת הזמנות חומרי בניין כללי',
    defaultIntakeType: 'order',
    accent: 'teal',
    sampleText: `054-8123490 אבי כהן
צריך למחר ברעננה:
- 40 שק דבק קרמיקה גמיש C2
- 3 בלות חול ים
- 2 משטח בלוק שחור 20`,
  },
  {
    id: '120363239019649670@g.us',
    name: 'זבולון עדירן הזמנות',
    shortLabel: 'זבולון עדירן',
    roleHint: 'הזמנות קבלן ואיסוף/הובלה לזבולון עדירן',
    defaultIntakeType: 'order',
    accent: 'blue',
    sampleText: `זבולון עדירן הזמנות
053-7789012 יוסי
1. 15 שקים טיט מוכן לחיפוי
2. 8 סופר 7 היי-טק שקוף
3. 1 בלה מצע מהודק
משלוח לאתר פתח תקווה אם המושבות`,
  },
  {
    id: '120363029681391313@g.us',
    name: 'שיתוף /נסיעה🚛צילום 📸תעודה',
    shortLabel: 'שיתוף נסיעה / תעודה',
    roleHint: 'שיתופי מיקום נסיעה, צילומי תעודות משלוח והוכחת מסירה',
    defaultIntakeType: 'inquiry',
    accent: 'slate',
    sampleText: `יצאתי לנסיעה לאתר הוד השרון, צורף צילום תעודה #621740 + שיתוף מיקום הגעה משוער 11:20`,
  },
];

export function normalizeGroupTitleForMatch(raw = ''): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/["'׳״._+\-\u20AA🚛📸/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function findWatchedOrderGroup(
  groupId?: string | null,
  groupName?: string | null,
): WatchedOrderGroup | null {
  const cleanId = String(groupId || '').trim();
  if (cleanId) {
    const byId = WATCHED_ORDER_GROUPS.find((g) => g.id === cleanId);
    if (byId) return byId;
  }
  const cleanName = normalizeGroupTitleForMatch(String(groupName || ''));
  if (!cleanName) return null;

  const exactByNorm = WATCHED_ORDER_GROUPS.find(
    (g) => normalizeGroupTitleForMatch(g.name) === cleanName,
  );
  if (exactByNorm) return exactByNorm;

  return (
    WATCHED_ORDER_GROUPS.find((g) => {
      const targetNorm = normalizeGroupTitleForMatch(g.name);
      return (
        Boolean(targetNorm) &&
        (cleanName.includes(targetNorm) || targetNorm.includes(cleanName))
      );
    }) || null
  );
}

export function isWatchedOrderGroupId(groupId?: string | null): boolean {
  const clean = String(groupId || '').trim();
  if (!clean || !clean.includes('@g.us')) return false;
  return WATCHED_ORDER_GROUPS.some((g) => g.id === clean);
}
