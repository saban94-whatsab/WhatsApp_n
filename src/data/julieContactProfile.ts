import {ContactKnowledgeItemDoc} from '../types/knowledgeHub';
import {
  BridgeChatMessage,
  ContactMemoryTurn,
  NoaInquiryDoc,
  WhatsappContactMemory,
} from '../types/noaWorkspace';

export const JULIE_CANONICAL_PHONE = '972508898001';
export const JULIE_DISPLAY_PHONE = '050-889-8001';
export const JULIE_LID_DIGITS = '174921535742203';
export const JULIE_LID_DOC_KEY = `lid_${JULIE_LID_DIGITS}`;
export const JULIE_LID_JID = `${JULIE_LID_DIGITS}@lid`;

export const JULIE_ALL_IDENTIFIERS: string[] = [
  JULIE_CANONICAL_PHONE,
  '0508898001',
  JULIE_DISPLAY_PHONE,
  `${JULIE_CANONICAL_PHONE}@c.us`,
  JULIE_LID_DIGITS,
  `+${JULIE_LID_DIGITS}`,
  JULIE_LID_JID,
  JULIE_LID_DOC_KEY,
];

export const JULIE_RELATIONSHIP_NOTES =
  'גרושתו של ראמי ואם התאומים ניל ואדל (נולדו 27/01/2021). ניל (Neil): סקרן וחושב לעומק. אדל (Adele): נסיכה (اميره), קוראת לראמי "סוכר" (سكر), ואוהבת את נועה. זמני שהות קבועים: ימי שני — ראמי אוסף מהגן בשעה 15:00; סוף שבוע — מיום שישי עד שבת בשעה 19:00 אצל ראמי. רגישות מיוחדת בימי שישי: יום רגיש — תגובות רגועות, ענייניות, ללא ויכוחים וללא הצפת מידע מיותר. פרטיות: מידע על הילדים וזמני השהות נמסר אך ורק כשפרופיל find_customer הוא של ג׳ולי; לעולם לא לחשוף היכן ראמי נמצא.';

export const JULIE_PREFERENCES_TEXT =
  'חסימה עסקית מוחלטת: בלי תפריט עסקי, בלי כפתורי הזמנה ובלי חומרי בניין — גם על "שלום". שאלת "איפה הילדים?": סופ"ש (שישי–שבת 19:00) -> "היי ג׳ולי 🌸 ניל ואדל נמצאים כרגע עם ראמי כחלק מזמני השהות של סוף השבוע (אצלו עד שבת ב-19:00). הכל בסדר גמור והם נהנים יחד."; יום שני מ-15:00 -> "שלום ג׳ולי 🌸 הילדים עם ראמי, נאספו מהגן ב-15:00 כמתוכנן והכל מצוין."; כל זמן אחר -> "שלום ג׳ולי 🌸 לפי הלוז הקבוע הילדים אמורים להיות איתך, אלא אם תואם אחרת מול ראמי. תרצי שאעביר לו הודעה?". איסוף ימי שני: "בימי שני האיסוף של ניל ואדל מהגן מתוכנן כרגיל לשעה 15:00 על ידי ראמי.". כספים/משפטי (handoff_to_human): "רשמתי את ההודעה בדיוק כפי שביקשת, ואני מעבירה אותה ישירות לראמי שיחזור אלייך."';

export const JULIE_TONE_RULES =
  'מול ג׳ולי: חם, מכבד, רגוע ומרגיע (וברוח טובה כשהשיחה חיובית), לשון נקבה, ורגוע במיוחד בימי שישי ללא ויכוחים. מול ראמי: דיסקרטי, מסודר וברור, עם התראה מידית כשעולה נושא כספי/משפטי או שינוי בלו״ז איסוף.';

export function isJulieRawIdentifier(raw: string): boolean {
  const s = String(raw || '').trim();
  if (!s) return false;
  const digits = s.replace(/@.*/, '').replace(/[^\d]/g, '');
  if (!digits) return false;
  return digits.endsWith('508898001') || digits === JULIE_LID_DIGITS;
}

export function buildJulieKnowledgeItems(
  ownerId: string,
  now = Date.now(),
): ContactKnowledgeItemDoc[] {
  return [
    {
      id: 'know_julie_kids_custody',
      ownerId,
      contactPhoneKey: JULIE_CANONICAL_PHONE,
      scope: 'personal',
      category: 'general',
      title: 'פרטי התאומים (ניל ואדל), זמני שהות ופרטיות',
      content: JULIE_RELATIONSHIP_NOTES,
      source: 'manual',
      pinned: true,
      createdAtMs: now,
      updatedAtMs: now,
    },
    {
      id: 'know_julie_custody_scripts',
      ownerId,
      contactPhoneKey: JULIE_CANONICAL_PHONE,
      scope: 'personal',
      category: 'preference',
      title: 'תסריטים מאושרים: "איפה הילדים?" ואיסוף ימי שני',
      content:
        'איפה הילדים? (סופ"ש שישי–שבת 19:00): "היי ג׳ולי 🌸 ניל ואדל נמצאים כרגע עם ראמי כחלק מזמני השהות של סוף השבוע (אצלו עד שבת ב-19:00). הכל בסדר גמור והם נהנים יחד." | שני מ-15:00: "שלום ג׳ולי 🌸 הילדים עם ראמי, נאספו מהגן ב-15:00 כמתוכנן והכל מצוין." | זמן אחר: "שלום ג׳ולי 🌸 לפי הלוז הקבוע הילדים אמורים להיות איתך, אלא אם תואם אחרת מול ראמי. תרצי שאעביר לו הודעה?" | איסוף ימי שני: "בימי שני האיסוף של ניל ואדל מהגן מתוכנן כרגיל לשעה 15:00 על ידי ראמי."',
      source: 'manual',
      pinned: true,
      createdAtMs: now,
      updatedAtMs: now,
    },
    {
      id: 'know_julie_friday_tone',
      ownerId,
      contactPhoneKey: JULIE_CANONICAL_PHONE,
      scope: 'personal',
      category: 'tone_rule',
      title: 'רגישות ימי שישי וכללי טון (לשון נקבה)',
      content: `${JULIE_TONE_RULES} בימי שישי: תגובות רגועות וענייניות בלבד ללא ויכוחים וללא הצפת מידע מיותר.`,
      source: 'manual',
      pinned: true,
      createdAtMs: now,
      updatedAtMs: now,
    },
    {
      id: 'know_julie_finance_business_block',
      ownerId,
      contactPhoneKey: JULIE_CANONICAL_PHONE,
      scope: 'personal',
      category: 'preference',
      title: 'חסימה עסקית מוחלטת והעברת כספים/משפטי לראמי',
      content:
        'עבור Julie 🌸 (ג׳ולי): אישי בלבד / משפחה — חסימה עסקית מוחלטת, זמני שהות שני 15:00 וסופ״ש עד שבת 19:00, רגישות בימי שישי וכספים/משפטי לראמי. בלי תפריט עסקי, בלי כפתורי הזמנה ובלי חומרי בניין גם על "שלום" (ללא דרישת קומקס או פריקה). כספים/משפטי (handoff_to_human): "רשמתי את ההודעה בדיוק כפי שביקשת, ואני מעבירה אותה ישירות לראמי שיחזור אלייך."',
      source: 'manual',
      pinned: true,
      createdAtMs: now,
      updatedAtMs: now,
    },
  ];
}

function mergeTurnsUnique(lists: ContactMemoryTurn[][]): ContactMemoryTurn[] {
  const byKey = new Map<string, ContactMemoryTurn>();
  for (const list of lists) {
    for (const turn of list || []) {
      const text = String(turn?.text || '').trim();
      if (!text) continue;
      const ts = String(turn.timestamp || '');
      const key = `${turn.role}::${ts.slice(0, 19)}::${text.slice(0, 80)}`;
      if (!byKey.has(key)) {
        byKey.set(key, {
          ...turn,
          role: turn.role === 'assistant' ? 'assistant' : 'user',
          text,
        });
      }
    }
  }
  const merged = Array.from(byKey.values());
  merged.sort((a, b) => {
    const ta = a.timestamp ? Date.parse(a.timestamp) || 0 : 0;
    const tb = b.timestamp ? Date.parse(b.timestamp) || 0 : 0;
    return ta - tb;
  });
  return merged.slice(-30);
}

export function buildJulieCompleteContact(params: {
  ownerId: string;
  existingPrimary?: WhatsappContactMemory | null;
  existingLid?: WhatsappContactMemory | null;
  bridgeMessages?: BridgeChatMessage[];
}): WhatsappContactMemory {
  const {ownerId, existingPrimary, existingLid, bridgeMessages = []} = params;
  const nowIso = new Date().toISOString();

  const bridgeTurns: ContactMemoryTurn[] = bridgeMessages
    .filter((m) => {
      const candidates = [
        m.phoneKey,
        m.canonicalKey,
        m.chatId,
        m.rawChatId,
        m.lid,
        ...(m.aliases || []),
      ];
      return candidates.some((c) => isJulieRawIdentifier(String(c || '')));
    })
    .map((m) => ({
      role: m.direction === 'outbound' ? ('assistant' as const) : ('user' as const),
      text: m.text || m.caption || '',
      mediaSummary: m.type === 'image' || Boolean(m.imageUrl) ? 'מדיה' : '',
      timestamp: m.timestampMs ? new Date(m.timestampMs).toISOString() : m.timestamp || nowIso,
    }))
    .filter((t) => Boolean(t.text.trim()));

  const mergedTurns = mergeTurnsUnique([
    existingLid?.recent_turns || [],
    existingPrimary?.recent_turns || [],
    bridgeTurns,
  ]);

  const rawIdentifiers = Array.from(
    new Set([
      ...JULIE_ALL_IDENTIFIERS,
      ...(existingPrimary?.rawIdentifiers || []),
      ...(existingLid?.rawIdentifiers || []),
    ]),
  ).slice(0, 25);

  const messageCount = Math.max(
    existingPrimary?.conversation_state?.messageCount || 0,
    existingLid?.conversation_state?.messageCount || 0,
    mergedTurns.length,
  );

  const lastTurn = mergedTurns[mergedTurns.length - 1];
  const lastSeenAt =
    lastTurn?.timestamp ||
    existingPrimary?.conversation_state?.lastSeenAt ||
    existingLid?.conversation_state?.lastSeenAt ||
    nowIso;

  const avatarUrl =
    existingPrimary?.identity?.avatarUrl || existingLid?.identity?.avatarUrl || '';

  return {
    phoneKey: JULIE_CANONICAL_PHONE,
    ownerId: existingPrimary?.ownerId || existingLid?.ownerId || ownerId,
    rawIdentifiers,
    identity: {
      phoneKey: JULIE_CANONICAL_PHONE,
      rawIdentifiers,
      displayName: 'Julie 🌸 (ג׳ולי)',
      role: 'family',
      tier: 'FAMILY_CORE',
      isMom: false,
      isFriend: false,
      isHarel: false,
      avatarUrl,
    },
    business_context: {
      customerNo: '',
      companyName: '',
      sites: [],
      defaultUnloading: '',
      preferredBranch: '',
      openOrdersSummary: '',
      lastOrderAt: '',
    },
    personal_context: {
      relationshipNotes: JULIE_RELATIONSHIP_NOTES,
      preferences: JULIE_PREFERENCES_TEXT,
      toneRules: JULIE_TONE_RULES,
      lastPersonalNoteAt: nowIso,
    },
    conversation_state: {
      stage: 'PERSONAL',
      lastIntent:
        existingPrimary?.conversation_state?.lastIntent ||
        existingLid?.conversation_state?.lastIntent ||
        'JULIE_PERSONAL_VERIFIED',
      sharedLocation: null,
      lastSeenAt,
      messageCount,
      isMuted: Boolean(existingPrimary?.conversation_state?.isMuted),
    },
    recent_turns: mergedTurns,
    updatedAtMs: Date.now(),
    source: 'firestore',
  };
}

export interface JulieCardReadinessBreakdown {
  hasOpenInquiry: boolean;
  openInquiriesCount: number;
  hasLidUnified: boolean;
  hasPersonalLock: boolean;
  hasPinnedRules: boolean;
  score: number;
}

export function evaluateJulieCardReadiness(params: {
  contact: WhatsappContactMemory | null;
  allContacts?: WhatsappContactMemory[];
  knowledgeItems: ContactKnowledgeItemDoc[];
  inquiries: NoaInquiryDoc[];
}): JulieCardReadinessBreakdown {
  const {contact, allContacts = [], knowledgeItems, inquiries} = params;
  const openInquiries = inquiries.filter(
    (inq) =>
      inq.status !== 'done' &&
      (isJulieRawIdentifier(inq.contactPhoneKey) ||
        /ג[׳']?ולי|julie/i.test(inq.contactName || '')),
  );

  const hasDuplicateLidCard = allContacts.some(
    (c) =>
      c.phoneKey !== JULIE_CANONICAL_PHONE &&
      (c.phoneKey === JULIE_LID_DOC_KEY ||
        c.phoneKey === JULIE_LID_DIGITS ||
        isJulieRawIdentifier(c.phoneKey)),
  );

  const rawIds = contact?.rawIdentifiers || [];
  const hasLidInIdentifiers = rawIds.some(
    (id) => id.includes(JULIE_LID_DIGITS),
  );
  const hasLidUnified =
    Boolean(contact) &&
    contact?.phoneKey === JULIE_CANONICAL_PHONE &&
    hasLidInIdentifiers &&
    !hasDuplicateLidCard;

  const hasPersonalLock = Boolean(
    contact &&
      contact.identity.role === 'family' &&
      !contact.identity.isMom &&
      !contact.identity.isFriend &&
      !contact.identity.isHarel &&
      contact.conversation_state.stage === 'PERSONAL' &&
      !contact.business_context.customerNo &&
      (contact.business_context.sites || []).length === 0 &&
      !contact.business_context.defaultUnloading &&
      contact.personal_context.relationshipNotes.trim().length > 40 &&
      contact.personal_context.preferences.trim().length > 40 &&
      contact.personal_context.toneRules.trim().length > 15,
  );

  const julieRules = knowledgeItems.filter(
    (k) =>
      k.contactPhoneKey === JULIE_CANONICAL_PHONE ||
      isJulieRawIdentifier(k.contactPhoneKey),
  );
  const hasPinnedRules = julieRules.length >= 4;

  let score = 100;
  if (openInquiries.length > 0) score -= 15;
  if (!hasLidUnified) score -= 6;
  if (!hasPersonalLock) score -= 5;
  if (!hasPinnedRules && score > 74) score = Math.min(score, 94);

  return {
    hasOpenInquiry: openInquiries.length > 0,
    openInquiriesCount: openInquiries.length,
    hasLidUnified,
    hasPersonalLock,
    hasPinnedRules,
    score: Math.max(25, Math.min(100, score)),
  };
}
