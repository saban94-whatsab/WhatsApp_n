import type { ControlChannelConfig, ControlSupervisorKnowledge, ServerConfig } from '../types/index.ts';
import { normalizePhoneKey } from '../memory/contact-memory.ts';

export const CONTROL_CHANNEL_CONFIG: ControlChannelConfig = {
  ownerName: 'ראמי מסארווה',
  ownerPhone: '+972508861080',
  role: 'rami_control_and_training',
  chameleonMode: true,
  purposes: [
    'normalization_approval',
    'style_correction',
    'exception_review',
    'training_simulation',
  ],
  requiresExplicitApprovalForWrites: true,
};

export const CONTROL_SUPERVISOR_KNOWLEDGE: ControlSupervisorKnowledge = {
  name: 'Muse / נועה — מפקדת בקרה',
  role: 'control_supervisor',
  responsibilities: [
    'exception_review',
    'normalization_audit',
    'duplicate_detection',
    'style_training',
    'correction_drafting',
    'rami_approval_gate',
  ],
  writePolicy: 'explicit_rami_approval_only',
  customerFacing: false,
  approvalChannel: '+972508861080',
};

export const CONTROL_SUPERVISOR_RULE_TEXT =
  'Muse היא מפקדת הבקרה על שרת נועה. היא בודקת חריגים ונרמול הזמנות מול הקטלוג והמילון הלוגיסטי, מזהה טעויות וכפילויות ומכינה תיקונים לאישור ראמי. שרת נועה לא שולח תיקון ללקוח, לא מאשר הזמנה ולא משנה נרמול, מילון, סגנון או תצורה בעקבות בקרת Muse בלי אישור מפורש של ראמי לפעולה המדויקת. קו התקשורת הפרטי לאישור נרמול ותיקון סגנון הוא +972508861080.';

export const ROLE_HIERARCHY = [
  { role: 'owner_authority', name: 'ראמי מסארווה', channel: '+972508861080', summary: 'סמכות עליונה לאישור פעולות, תיקוני נרמול, שינויי סגנון, שליחות והתחייבויות' },
  { role: 'control_supervisor', name: 'Muse / נועה — מפקדת בקרה', customerFacing: false, summary: 'קריאה ובקרה בלבד, איתור טעויות/כפילויות/חוסרים והכנת תיקונים לאישור ראמי' },
  { role: 'frontline_operator', name: 'שרת נועה', customerFacing: true, summary: 'תפריט, קטלוג, קליטת הזמנות, נרמול ראשוני, קבוצות, משימות, דוחות והתראות — לא עוקף את ראמי במקרה של ספק' },
  { role: 'executive_ceo', name: 'הראל אידלסון', title: 'מנכ״ל ובעלים', summary: 'מענה הנהלה בכירה ישיר ללא תפריט לקוחות וללא handoff רגיל' },
  { role: 'it_payroll_control', name: 'ורד אידלסון', title: 'מנהלת IT, שכר ובקרה', summary: 'בקרת תעודות, פקדונות ודוחות ללא תפריט לקוחות' },
  { role: 'family_boundary', name: 'ג׳ולי / ניל ואדל', summary: 'טון מכבד ומרגיע, ללא ויכוחים, ללא תפריט עסקי וללא התחייבות כספית או משפטית' },
] as const;

export interface OrderGroupPolicy {
  id: string;
  name: string;
  isOrderGroup: boolean;
  classification: 'customer_order' | 'dispatch_coordination' | 'delivery_photo_share' | 'internal_report';
  passiveOnly?: boolean;
}

export const WATCHED_ORDER_GROUPS_SERVER: OrderGroupPolicy[] = [
  { id: '120363134593065960@g.us', name: 'ד.ניב הזמנות', isOrderGroup: true, classification: 'customer_order' },
  { id: '972505227724-1495359481@g.us', name: 'סידור+רכש ₪₪₪', isOrderGroup: true, classification: 'dispatch_coordination' },
  { id: '120363425596690234@g.us', name: 'סידור+תמיר', isOrderGroup: true, classification: 'dispatch_coordination' },
  { id: '972505227724-1444274028@g.us', name: 'סידור+איציק', isOrderGroup: true, classification: 'dispatch_coordination' },
  { id: '120363390702096083@g.us', name: 'הזמנות לקוחות בלבד ח.סבן', isOrderGroup: true, classification: 'customer_order' },
  { id: '120363151639755211@g.us', name: 'הזמנות', isOrderGroup: true, classification: 'customer_order' },
  { id: '120363239019649670@g.us', name: 'זבולון עדירן הזמנות', isOrderGroup: true, classification: 'customer_order' },
  { id: '120363029681391313@g.us', name: 'שיתוף /נסיעה🚛צילום 📸תעודה', isOrderGroup: false, classification: 'delivery_photo_share' },
  {
    id: String(process.env.MORNING_REPORT_GROUP_ID || '').trim(),
    name: 'דוח בוקר',
    isOrderGroup: false,
    classification: 'internal_report',
    passiveOnly: true,
  },
];

export const KNOWN_ORDER_GROUPS: OrderGroupPolicy[] = WATCHED_ORDER_GROUPS_SERVER;

export function normalizeGroupTitleForMatch(raw = ''): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/["'׳״._+\-\u20AA🚛📸/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isMorningReportGroupName(groupName = ''): boolean {
  const norm = normalizeGroupTitleForMatch(groupName);
  return Boolean(norm && norm.includes('דוח בוקר'));
}

export function findWatchedOrderGroupServer(chatId = '', groupName = ''): OrderGroupPolicy | null {
  const cleanId = String(chatId || '').trim();
  const normName = normalizeGroupTitleForMatch(groupName);
  // Exact chatId match MUST always win first.
  if (cleanId) {
    const byId = WATCHED_ORDER_GROUPS_SERVER.find((g) => g.id && g.id === cleanId);
    if (byId) return byId;
    // Allow name match for monitored passive groups without a configured @g.us ID (e.g. "דוח בוקר").
    if (cleanId.endsWith('@g.us')) {
      if (normName) {
        const byUnpinnedName = WATCHED_ORDER_GROUPS_SERVER.find(
          (g) => !g.id && normalizeGroupTitleForMatch(g.name) && (normName === normalizeGroupTitleForMatch(g.name) || normName.includes(normalizeGroupTitleForMatch(g.name))),
        );
        if (byUnpinnedName) return byUnpinnedName;
      }
      return null;
    }
  }
  if (!normName) return null;
  const exact = WATCHED_ORDER_GROUPS_SERVER.find((g) => normalizeGroupTitleForMatch(g.name) === normName);
  if (exact) return exact;
  return (
    WATCHED_ORDER_GROUPS_SERVER.find((g) => {
      const target = normalizeGroupTitleForMatch(g.name);
      return Boolean(target) && (normName.includes(target) || target.includes(normName));
    }) || null
  );
}

export const CHAMELEON_CONTEXT_LABELS = ['הנהלה', 'לקוח חוזר', 'פונה חדש', 'פרופיל משפחתי'] as const;

export function isControlChannelSender(phoneRaw: string, config: ServerConfig): boolean {
  const norm = normalizePhoneKey(phoneRaw);
  if (!norm) return false;
  const controlNorm = normalizePhoneKey(CONTROL_CHANNEL_CONFIG.ownerPhone);
  const ownerNorm = normalizePhoneKey(config.ownerPhone);
  return norm === controlNorm || (Boolean(ownerNorm) && norm === ownerNorm);
}

export function detectDeclaredTrainingContext(text: string): string | null {
  const s = String(text || '').trim();
  const match = s.match(/(?:הקשר(?:\s+מוצהר)?|מצב\s+זיקית|סימולציה)\s*[:\-]\s*(הנהלה|לקוח\s+חוזר|פונה\s+חדש|פרופיל\s+משפחתי)/i);
  if (match) return match[1].replace(/\s+/g, ' ').trim();
  return null;
}

export function parseExplicitApprovalIntent(text: string):
  | { kind: 'approve'; correctionId: string }
  | { kind: 'reject'; correctionId: string }
  | { kind: 'ambiguous_yes' }
  | { kind: 'propose_correction'; type: 'normalization' | 'style' | 'duplicate' | 'missing_info'; targetId: string; proposedText: string }
  | { kind: 'none' } {
  const s = String(text || '').trim();
  if (!s) return { kind: 'none' };

  const approveMatch = s.match(/(?:מאשר|אשר|אישור|approve)\s+(?:תיקון\s+)?(corr_[a-zA-Z0-9_-]{4,40})/i);
  if (approveMatch) {
    return { kind: 'approve', correctionId: approveMatch[1] };
  }
  const rejectMatch = s.match(/(?:דוחה|בטל|דחייה|reject)\s+(?:תיקון\s+)?(corr_[a-zA-Z0-9_-]{4,40})/i);
  if (rejectMatch) {
    return { kind: 'reject', correctionId: rejectMatch[1] };
  }

  // Reject vague standalone confirmations ("כן", "סבבה", "אוקיי", "מאשר") without an explicit ID
  if (/^(?:כן|מאשר|אוקיי|סבבה|בסדר|תאשר|ok|yes)[.!?\s]*$/i.test(s)) {
    return { kind: 'ambiguous_yes' };
  }

  const styleProp = s.match(/תיקון\s+סגנון\s*[:\-]\s*([\s\S]{3,500})/i);
  if (styleProp) {
    return { kind: 'propose_correction', type: 'style', targetId: 'style_profile', proposedText: styleProp[1].trim() };
  }

  const normProp = s.match(/תיקון\s+נרמול(?:\s+ל?(?:הזמנה\s+)?([a-zA-Z0-9_-]{4,40}))?\s*[:\-]\s*([\s\S]{3,500})/i);
  if (normProp) {
    return {
      kind: 'propose_correction',
      type: 'normalization',
      targetId: normProp[1] || 'pending_order',
      proposedText: normProp[2].trim(),
    };
  }

  return { kind: 'none' };
}

export function maskPhoneForAudit(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length <= 4) return '****';
  return `***${digits.slice(-4)}`;
}
