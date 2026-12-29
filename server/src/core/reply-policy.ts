import type { SenderRole } from '../types/index.ts';

export type NoaSingleIntent =
  | 'order'
  | 'quote'
  | 'inventory'
  | 'delivery_status'
  | 'complaint'
  | 'price_discount_payment'
  | 'general_inquiry'
  | 'internal_ops'
  | 'family'
  | 'unclear';

export interface ReplyPolicyDecision {
  intent: NoaSingleIntent;
  action:
    | 'silent_log'
    | 'ack_only'
    | 'clarify_once'
    | 'clarify_then_menu'
    | 'ask_single_missing'
    | 'handoff_rami'
    | 'product_card_allowed'
    | 'continue_order'
    | 'driver_event'
    | 'family_boundary';
  allowProductCard: boolean;
  allowCustomerMenu: boolean;
  allowAutonomousPrice: boolean;
  needsRamiApproval: boolean;
  createProductCardOrOrder: boolean;
  missingField: string;
  replyText: string;
  menuButtons?: Array<{ id: string; label: string }>;
  reason: string;
}

export type OwnerLearningCommand =
  | { kind: 'mute'; target: string; rawText: string }
  | { kind: 'unmute'; target: string; rawText: string }
  | {
      kind: 'set_identity';
      target: string;
      role: 'customer' | 'family' | 'staff' | 'driver';
      doNotReply?: boolean;
      rawText: string;
    }
  | { kind: 'set_style'; target: string; styleText: string; rawText: string }
  | { kind: 'handle_myself'; target: string; rawText: string }
  | { kind: 'none' };

export const CUSTOMER_ACTION_MENU_BUTTONS: Array<{ id: string; label: string }> = [
  { id: 'new_order', label: 'הזמנה חדשה' },
  { id: 'inventory', label: 'בדיקת מלאי' },
  { id: 'delivery_status', label: 'סטטוס אספקה' },
  { id: 'talk_rami', label: 'לדבר עם ראמי' },
];

const GRATITUDE_OR_ACK_RE =
  /^(?:תודה(?:\s+רבה|\s+לכם|\s+לך|\s+ראמי|\s+נועה|\s+מאוד)?|תנקס|thanks|thank\s*you|شكرا|يعطيك\s*العافية|מעולה|אחלה|סבבה|בסדר|אוקיי|אוקי|ok|okay|👍|🙏|✅|❤️)+[!?.،,\s]*$/i;

const SINGLE_GREETING_RE =
  /^(?:שלום|היי|הי|אהלן|בוקר\s*טוב|צהריים\s*טובים|ערב\s*טוב|שבוע\s*טוב|مرحبا|صباح\s*الخير|مساء\s*الخير)[!?.،,\s]*$/i;

const ARABIC_CHAR_RE = /[\u0600-\u06FF]/;

const EXPLICIT_PRICE_OR_PAYMENT_RE =
  /(?:מחיר|כמה\s+עולה|הנחה|הוזלה|תשלום|שולם|העברה\s*בנקאית|חוב|כרטסת|חשבונית|קבלה|אשראי|צ['׳]?ק|הצעת\s*מחיר|להוריד\s+מחיר|سعر|كم\s+سعر|خصم|دفع)/i;

const COMPLAINT_RE =
  /(?:תלונה|בעיה\s+רצינית|פגם|שבור|פגום|לא\s+הגיע|איחור\s+חמור|מאכזב|חוצפה|כעס|החזר|זיכוי|טעות\s+במשלוח|مشكل[ةه]|شكوى)/i;

const INVENTORY_RE = /(?:יש\s+במלאי|במלאי|זמינות|זמין|קיים\s+אצלכם|موجود|متوفر)/i;

const DELIVERY_STATUS_RE =
  /(?:איפה\s+המשלוח|איפה\s+ההזמנה|מתי\s+מגיע|מתי\s+הנהג|סטטוס\s+אספקה|סטטוס\s+הזמנה|הגיע\s+כבר|יצא\s+המשאית|وين\s+الطلب)/i;

const EXPLICIT_ORDER_VERB_RE =
  /(?:להזמין|הזמנה|מזמין|מזמינה|תשלח|תשלחו|שלחו|תביא|תביאו|צריך|צריכה|צריכים|תוציא|תוציאו|תוסיף|תוסיפו|عايز|بدي|اطلب)/i;

const MATERIAL_KEYWORD_RE =
  /(?:מלט|חול|שומשום|סומסום|חצץ|מצע|טיט|גבס|דבק|פריימר|סיקה|sika|ad\s*700|תרמוקיר|בלוק|בלוקים|איטונג|קלסימו|קרה\s*קולור|רובה|אלסטוסיל|צינור|צינורות|ברזל|עץ|צבע|בורג|ברגים|פלטה|משטח|בלה|שק|ג['׳]?ריקן|קרטון|ملاط|اسمنت|رمل|بلوك)/i;

const EXPLICIT_QTY_RE = /(?:^|\s)\d+(?:\.\d+)?(?:\s*(?:שק|שקים|בלה|בלות|משטח|משטחים|פלטה|פלטות|דלי|דליים|ג['׳]?ריקן|קרטון|קרטונים|גליל|חבילה|חבילות|פח|מכולה|לוח|לוחות|טון|קוב|יח['׳]?|יחידות|יחידה))?(?=\s|$|[,.!?])/i;

const EXPLICIT_CITY_OR_ADDR_RE =
  /(?:רחוב|רח['׳]|כתובת|אתר|הוד\s*השרון|כפר\s*סבא|רעננה|הרצליה|פתח\s*תקווה|נתניה|תל\s*אביב|רמת\s*גן|גבעתיים|בני\s*ברק|חולון|בת\s*ים|ראשון\s*לציון|ירושלים|חיפה|חדרה|טייבה|טירה|קלנסווה|כפר\s*קאסם|ראש\s*העין|מודיעין|אשדוד|אשקלון|באר\s*שבע)/i;

const NOISY_SINGLE_FRAGMENT_RE = /^(?:הצעה|295\s*לפני|לפני|\d{1,5}|כן|לא|אולי|מחר|היום|רגע|חכה|תבדוק|בדיקה)[!?.،,\s]*$/i;

export function isGratitudeOrAckOnly(text: string): boolean {
  const s = String(text || '').trim();
  return Boolean(s && GRATITUDE_OR_ACK_RE.test(s));
}

export function isArabicText(text: string): boolean {
  return ARABIC_CHAR_RE.test(String(text || ''));
}

export function isNonOrderFragment(text: string): boolean {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return true;
  if (GRATITUDE_OR_ACK_RE.test(s)) return true;
  if (NOISY_SINGLE_FRAGMENT_RE.test(s)) return true;
  const words = s.split(' ').filter(Boolean);
  if (words.length === 1 && !MATERIAL_KEYWORD_RE.test(s) && !EXPLICIT_ORDER_VERB_RE.test(s) && !INVENTORY_RE.test(s) && !DELIVERY_STATUS_RE.test(s)) {
    return true;
  }
  return false;
}

export function classifySingleIntent(params: {
  text: string;
  senderRole: SenderRole | 'family' | 'friend' | 'unknown' | 'blocked';
  isGroup?: boolean;
}): NoaSingleIntent {
  const clean = String(params.text || '').replace(/\s+/g, ' ').trim();
  const role = String(params.senderRole || '').toLowerCase();

  if (role === 'personal_family' || role === 'family' || role === 'friend') return 'family';
  if (role === 'owner' || role === 'management' || role === 'staff' || role === 'driver') return 'internal_ops';
  if (!clean) return 'unclear';
  if (COMPLAINT_RE.test(clean)) return 'complaint';
  if (EXPLICIT_PRICE_OR_PAYMENT_RE.test(clean)) return 'price_discount_payment';
  if (DELIVERY_STATUS_RE.test(clean)) return 'delivery_status';
  if (INVENTORY_RE.test(clean)) return 'inventory';
  if (GRATITUDE_OR_ACK_RE.test(clean) || SINGLE_GREETING_RE.test(clean)) return 'general_inquiry';
  if (NOISY_SINGLE_FRAGMENT_RE.test(clean)) return 'unclear';

  const hasOrderVerb = EXPLICIT_ORDER_VERB_RE.test(clean);
  const hasMaterial = MATERIAL_KEYWORD_RE.test(clean);
  const hasWordCount = clean.split(' ').filter(Boolean).length >= 2;
  if ((hasOrderVerb && hasMaterial) || (hasMaterial && hasWordCount && EXPLICIT_QTY_RE.test(clean))) {
    return 'order';
  }
  if (/הצעת\s*מחיר/i.test(clean)) return 'quote';
  if (hasOrderVerb) return 'order';
  return 'unclear';
}

export function shouldSendVerifiedProductCard(params: {
  text: string;
  matchedSkuCount: number;
  verifiedSku?: string | null;
  explicitProductRequest?: boolean;
  intent: NoaSingleIntent;
}): boolean {
  if (params.matchedSkuCount !== 1) return false;
  if (!params.verifiedSku || params.verifiedSku === 'GEN') return false;
  if (params.intent === 'family' || params.intent === 'internal_ops' || params.intent === 'unclear') return false;
  if (params.intent === 'complaint' || params.intent === 'price_discount_payment') return false;
  if (isNonOrderFragment(params.text)) return false;
  return Boolean(params.explicitProductRequest || (MATERIAL_KEYWORD_RE.test(params.text) && params.text.trim().split(/\s+/).length >= 2));
}

export function buildCustomerClarifyLine(params: {
  name?: string;
  arabic?: boolean;
  includeMenuIntro?: boolean;
}): string {
  const first = String(params.name || '').trim().split(/\s+/)[0];
  if (params.arabic) {
    const greet = first ? `صباح الخير ${first}` : 'أهلاً وسهلاً';
    return params.includeMenuIntro
      ? `${greet}، أنا نوعا من ח. سابن. كيف بقدر أساعدك — طلب، توفر مخزون أو حالة توصيل؟`
      : `${greet}، أنا نوعا من ח. سابن. كيف بقدر أساعدك — طلب، سعر أو فحص مخزون؟`;
  }
  const greet = first ? `שלום ${first}` : 'שלום';
  return params.includeMenuIntro
    ? `${greet}, אני נועה מח. סבן. במה אפשר לעזור — הזמנה, בדיקת מלאי או סטטוס אספקה?`
    : `${greet}, אני נועה מח. סבן. במה אפשר לעזור — הזמנה, מחיר או בדיקת מלאי?`;
}

export function evaluateReplyPolicy(params: {
  text: string;
  senderRole: SenderRole | 'family' | 'friend' | 'unknown' | 'blocked';
  senderName?: string;
  isGroup?: boolean;
  isReturningMidOrder?: boolean;
  isNewPrivateInquiry?: boolean;
  matchedSkuCount?: number;
  verifiedSku?: string | null;
  explicitProductRequest?: boolean;
}): ReplyPolicyDecision {
  const text = String(params.text || '').replace(/\s+/g, ' ').trim();
  const role = String(params.senderRole || '').toLowerCase();
  const arabic = isArabicText(text);
  const firstName = String(params.senderName || '').trim().split(/\s+/)[0] || '';
  const intent = classifySingleIntent({ text, senderRole: params.senderRole, isGroup: params.isGroup });

  // Group chats are strictly passive listeners — never reply inside group.
  if (params.isGroup) {
    return {
      intent: role === 'driver' ? 'internal_ops' : intent,
      action: role === 'driver' ? 'driver_event' : 'silent_log',
      allowProductCard: false,
      allowCustomerMenu: false,
      allowAutonomousPrice: false,
      needsRamiApproval: intent === 'order' || intent === 'price_discount_payment' || intent === 'complaint',
      createProductCardOrOrder: false,
      missingField: '',
      replyText: '',
      reason: 'group_passive_listen_only',
    };
  }

  // Owner / Management / Staff / Driver: NEVER customer menu, NEVER new_contact card.
  if (role === 'owner' || role === 'management' || role === 'staff') {
    return {
      intent: 'internal_ops',
      action: 'silent_log',
      allowProductCard: false,
      allowCustomerMenu: false,
      allowAutonomousPrice: false,
      needsRamiApproval: false,
      createProductCardOrOrder: false,
      missingField: '',
      replyText: '',
      reason: `internal_role_${role}`,
    };
  }
  if (role === 'driver') {
    return {
      intent: 'internal_ops',
      action: 'driver_event',
      allowProductCard: false,
      allowCustomerMenu: false,
      allowAutonomousPrice: false,
      needsRamiApproval: false,
      createProductCardOrOrder: false,
      missingField: '',
      replyText: '',
      reason: 'driver_operational_event_only',
    };
  }

  // Family boundary: respectful calm tone, NEVER business menu, escalate sensitive topics to Rami.
  if (role === 'personal_family' || role === 'family' || role === 'friend') {
    return {
      intent: 'family',
      action: 'family_boundary',
      allowProductCard: false,
      allowCustomerMenu: false,
      allowAutonomousPrice: false,
      needsRamiApproval: /(?:כסף|מזונות|עו["״]?ד|משפטי|בית\s*משפט|איחור|חריג|תשלום)/i.test(text),
      createProductCardOrOrder: false,
      missingField: '',
      replyText: 'קיבלתי את ההודעה שלך. אני כאן והעברתי לראמי לעדכון רגוע ומסודר.',
      reason: 'family_boundary_enforced',
    };
  }

  // Gratitude / simple ack from known customer -> short warm ack, NO order, NO product card, NO menu.
  if (isGratitudeOrAckOnly(text)) {
    return {
      intent: 'general_inquiry',
      action: 'ack_only',
      allowProductCard: false,
      allowCustomerMenu: false,
      allowAutonomousPrice: false,
      needsRamiApproval: false,
      createProductCardOrOrder: false,
      missingField: '',
      replyText: arabic
        ? `على الرحب والسعة${firstName ? ' ' + firstName : ''}! إذا احتجت أي شيء أنا هنا.`
        : `בשמחה${firstName ? ' ' + firstName : ''}! אם צריך עוד משהו אני כאן.`,
      reason: 'gratitude_no_order_or_card',
    };
  }

  // Price / Discount / Payment / Quote / Complaint -> ALWAYS handoff to Rami, NEVER quote price autonomously.
  if (intent === 'price_discount_payment' || intent === 'quote' || intent === 'complaint') {
    const label = intent === 'complaint' ? 'את הפנייה שלך' : 'את בקשת המחיר';
    return {
      intent,
      action: 'handoff_rami',
      allowProductCard: false,
      allowCustomerMenu: false,
      allowAutonomousPrice: false,
      needsRamiApproval: true,
      createProductCardOrOrder: false,
      missingField: '',
      replyText: arabic
        ? `${firstName ? `مرحباً ${firstName}، ` : 'مرحباً، '}استلمت طلبك بخصوص السعر/الخدمة ومررته لرامي ليرد عليك شخصياً.`
        : `${firstName ? `היי ${firstName}, ` : 'היי, '}קיבלתי ${label} והעברתי ישירות לראמי. הוא יחזור אליך אישית עם תשובה מדויקת.`,
      reason: `handoff_${intent}`,
    };
  }

  // New private inquiry (greeting or general opener): clarify need in 1 line + 4-button action menu.
  if (params.isNewPrivateInquiry && !params.isReturningMidOrder && (SINGLE_GREETING_RE.test(text) || text.length >= 3)) {
    if (NOISY_SINGLE_FRAGMENT_RE.test(text)) {
      return {
        intent: 'unclear',
        action: 'clarify_once',
        allowProductCard: false,
        allowCustomerMenu: false,
        allowAutonomousPrice: false,
        needsRamiApproval: false,
        createProductCardOrOrder: false,
        missingField: 'מהות הפנייה',
        replyText: buildCustomerClarifyLine({ name: firstName, arabic, includeMenuIntro: false }),
        reason: 'ambiguous_single_word_clarify_only',
      };
    }
    return {
      intent: intent === 'unclear' ? 'general_inquiry' : intent,
      action: 'clarify_then_menu',
      allowProductCard: false,
      allowCustomerMenu: true,
      allowAutonomousPrice: false,
      needsRamiApproval: true,
      createProductCardOrOrder: false,
      missingField: 'סיבת פנייה',
      replyText: buildCustomerClarifyLine({ name: firstName, arabic, includeMenuIntro: true }),
      menuButtons: CUSTOMER_ACTION_MENU_BUTTONS,
      reason: 'new_private_clarify_then_menu',
    };
  }

  // Unclear or single noisy word from existing customer -> 1 human clarifying sentence, NO menu, NO card.
  if (intent === 'unclear' || isNonOrderFragment(text)) {
    return {
      intent: 'unclear',
      action: 'clarify_once',
      allowProductCard: false,
      allowCustomerMenu: false,
      allowAutonomousPrice: false,
      needsRamiApproval: false,
      createProductCardOrOrder: false,
      missingField: 'מהות הפנייה',
      replyText: buildCustomerClarifyLine({ name: firstName, arabic, includeMenuIntro: false }),
      reason: 'unclear_single_question_no_menu',
    };
  }

  // Order request -> check ONE missing essential field (qty first, then address), ask 1 short question.
  if (intent === 'order') {
    const hasMaterial = MATERIAL_KEYWORD_RE.test(text);
    const hasQty = EXPLICIT_QTY_RE.test(text);
    const hasAddr = EXPLICIT_CITY_OR_ADDR_RE.test(text);
    const cardAllowed = shouldSendVerifiedProductCard({
      text,
      matchedSkuCount: params.matchedSkuCount ?? 0,
      verifiedSku: params.verifiedSku,
      explicitProductRequest: params.explicitProductRequest,
      intent,
    });

    if (hasMaterial && !hasQty) {
      return {
        intent: 'order',
        action: 'ask_single_missing',
        allowProductCard: false,
        allowCustomerMenu: false,
        allowAutonomousPrice: false,
        needsRamiApproval: true,
        createProductCardOrOrder: true,
        missingField: 'כמות',
        replyText: `${firstName ? `היי ${firstName}, ` : ''}קיבלתי את בקשת ההזמנה. איזו כמות תרצה?`,
        reason: 'order_missing_qty_single_question',
      };
    }

    if (hasMaterial && hasQty && !hasAddr && !params.isReturningMidOrder) {
      return {
        intent: 'order',
        action: 'ask_single_missing',
        allowProductCard: cardAllowed,
        allowCustomerMenu: false,
        allowAutonomousPrice: false,
        needsRamiApproval: true,
        createProductCardOrOrder: true,
        missingField: 'כתובת אספקה',
        replyText: `${firstName ? `היי ${firstName}, ` : ''}רשמתי את ההזמנה שלך. לאיזו כתובת (ועיר) לאספק?`,
        reason: 'order_missing_address_single_question',
      };
    }

    return {
      intent: 'order',
      action: cardAllowed ? 'product_card_allowed' : 'continue_order',
      allowProductCard: cardAllowed,
      allowCustomerMenu: false,
      allowAutonomousPrice: false,
      needsRamiApproval: true,
      createProductCardOrOrder: true,
      missingField: '',
      replyText: `${firstName ? `היי ${firstName}, ` : ''}קיבלתי את פרטי ההזמנה שלך.\nהעברתי לאישור ראמי לפני פתיחה בקומקס — אעדכן אותך מיד.`,
      reason: cardAllowed ? 'order_with_single_verified_sku' : 'order_forwarded_for_rami_approval',
    };
  }

  // Inventory or delivery status -> concise feminine Hebrew ack, NO menu if returning mid-order.
  return {
    intent,
    action: 'continue_order',
    allowProductCard: shouldSendVerifiedProductCard({
      text,
      matchedSkuCount: params.matchedSkuCount ?? 0,
      verifiedSku: params.verifiedSku,
      explicitProductRequest: params.explicitProductRequest,
      intent,
    }),
    allowCustomerMenu: false,
    allowAutonomousPrice: false,
    needsRamiApproval: true,
    createProductCardOrOrder: false,
    missingField: '',
    replyText:
      intent === 'delivery_status'
        ? `${firstName ? `היי ${firstName}, ` : ''}בודקת מול הסידור את סטטוס האספקה שלך ומעבירה לעדכון ראמי.`
        : `${firstName ? `היי ${firstName}, ` : ''}בודקת את הזמינות במחסן ומעבירה את השאלה לראמי.`,
    reason: `intent_${intent}`,
  };
}

/**
 * Parses Rami-only WhatsApp learning commands.
 * Caller MUST verify sender is Rami's verified phone number before executing!
 */
export function parseOwnerLearningCommand(text: string): OwnerLearningCommand {
  const s = String(text || '').trim();
  if (!s) return { kind: 'none' };

  // Handle myself / stop drafting for this inquiry
  const handleSelf = s.match(/^(?:אטפל\s+בעצמי|מטפל\s+בעצמי)(?:\s*,?\s*בלי\s+נוסח)?(?:\s+(?:ב|ל)?(.+))?$/i);
  if (handleSelf) {
    return {
      kind: 'handle_myself',
      target: String(handleSelf[1] || 'current').trim(),
      rawText: s,
    };
  }

  // Unmute command
  const unmuteMatch = s.match(/^(?:בטלי|בטל|שחררי|שחרר|הפסיקי)\s+השתקה(?:\s+(?:ל|של|על|את)\s*|\s+)(.+)$/i);
  if (unmuteMatch && unmuteMatch[1]) {
    return { kind: 'unmute', target: unmuteMatch[1].trim(), rawText: s };
  }

  // Mute command
  const muteMatch = s.match(/^(?:השתקי|השתק|שתיקה|אל\s+תעני)\s+(?:ל|על|את)\s*(.+)$/i) || s.match(/^(?:השתקי|השתק)\s+(.+)$/i);
  if (muteMatch && muteMatch[1]) {
    return { kind: 'mute', target: muteMatch[1].trim(), rawText: s };
  }

  // Style/template dictation
  const styleMatch = s.match(/^תעני\s+ככה(?:\s+ל\s*([^:]+))?\s*[:\-]\s*([\s\S]{2,500})$/i);
  if (styleMatch && styleMatch[2]) {
    return {
      kind: 'set_style',
      target: String(styleMatch[1] || 'general').trim(),
      styleText: styleMatch[2].trim(),
      rawText: s,
    };
  }

  // Identity dictation ("זה לקוח / זו משפחה / זה צוות / זה נהג [שם/טלפון]")
  const idMatch = s.match(/^(?:זה|זו|זאת)\s+(לקוח|משפחה|צוות|נהג)(?:\s*[:\-]?\s*(.*))?$/i);
  if (idMatch && idMatch[1]) {
    const label = idMatch[1].trim();
    const roleMap: Record<string, 'customer' | 'family' | 'staff' | 'driver'> = {
      לקוח: 'customer',
      משפחה: 'family',
      צוות: 'staff',
      נהג: 'driver',
    };
    const rest = String(idMatch[2] || '').trim();
    const doNotReply = /אל\s+תעני/i.test(rest);
    const target = rest.replace(/[,.\-–—]*\s*אל\s+תעני(?:\s+לו|\s+לה)?/i, '').trim() || 'current';
    return {
      kind: 'set_identity',
      target,
      role: roleMap[label] || 'customer',
      doNotReply,
      rawText: s,
    };
  }

  return { kind: 'none' };
}
