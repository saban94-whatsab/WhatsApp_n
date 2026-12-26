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
  'גרושתו של ראמי (משמורנית) ואם התאומים ניל ואדל (נולדו 27/01/2021). מקור מחייב: בית הדין השרעי בטייבה, תיק 3122/2025, פסק דין 28/10/2026, קאדי ד"ר עסאם סעיד אבו עלו. זמני שהות לפי פסק הדין בלבד: יום שני — איסוף אחרי סיום הלימודים (שעת התחלה טרם ניתנה, לא לקבוע שעת התחלה), החזרה לבית האם בקלנסווה עד 19:00; שישי שבוע 1 ו-3 בכל חודש — 10:30–20:30; שישי שבוע 2 ו-4 בכל חודש — שישי 15:00 עד שבת 18:30; שישי שבוע 5 — MANUAL_REVIEW (לא לנחש ולא לענות שעה). מספר השבוע נקבע לפי מספר יום השישי בחודש. חגים ונסיעות: רק לפי פסק הדין ותיאום מראש; בלי ניחוש. היומן של ראמי מכיל 48 אירועי שישי תקינים לשנה קדימה. פרטיות: מידע על הילדים וזמני השהות נמסר רק לג׳ולי; לעולם לא לחשוף היכן ראמי נמצא.';

export const JULIE_PREFERENCES_TEXT =
  'חסימה עסקית מוחלטת: בלי תפריט עסקי, בלי כפתורי הזמנה ובלי חומרי בניין — גם על "שלום". נושאים מותרים בלבד: ילדים, לו״ז ובריאות. שאלת חזרה: יום שני -> "שלום ג\'ולי, אחזיר את ניל ואדל היום עד 19:00 לפי פסק הדין." (ללא קביעת שעת איסוף התחלתית); שישי שבוע 1/3 -> "שלום ג\'ולי, אחזיר את ניל ואדל היום עד 20:30 לפי פסק הדין."; שישי שבוע 2/4 -> "שלום ג\'ולי, אחזיר את ניל ואדל מחר (שבת) עד 18:30 לפי פסק הדין."; שבת אחרי שישי שבוע 2/4 -> "שלום ג\'ולי, אחזיר את ניל ואדל היום (שבת) עד 18:30 לפי פסק הדין."; שישי שבוע 5 -> MANUAL_REVIEW ללא ציון שעה והעברה לראמי. שאלת מצב הילדים -> "ניל ואדל בסדר, תודה. מסר מראמי.". איחור צפוי -> אין להבטיח שעה חדשה בלי אישור ראמי, להעביר מיד לראמי. כספים/משפטי/חריג/הסלמה/חגים ונסיעות -> ללא מענה אוטונומי והתחייבות, העברה לראמי (handoff_to_human).';

export const JULIE_TONE_RULES =
  'מול ג׳ולי: מכבד, רגוע, קצר וטכני בלבד (לשון נקבה). רק ילדים, לו״ז ובריאות. ללא תפריט עסקי, ללא התחייבות כספית או משפטית וללא ויכוחים. לא לחשוף מיקום פיזי של ראמי. בשישי שבוע 5 — MANUAL_REVIEW בלי שעה.';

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
      title: 'תסריטים מאושרים לפי פסק דין 3122/2025',
      content:
        'שאלת חזרה: יום שני -> "שלום ג\'ולי, אחזיר את ניל ואדל היום עד 19:00 לפי פסק הדין." (האיסוף אחרי סיום הלימודים, שעת התחלה טרם ניתנה — לא לקבוע שעה) | שישי שבוע 1/3 -> "שלום ג\'ולי, אחזיר את ניל ואדל היום עד 20:30 לפי פסק הדין." (10:30–20:30) | שישי שבוע 2/4 -> "שלום ג\'ולי, אחזיר את ניל ואדל מחר (שבת) עד 18:30 לפי פסק הדין." (שישי 15:00 עד שבת 18:30) | שבת אחרי שבוע 2/4 -> "שלום ג\'ולי, אחזיר את ניל ואדל היום (שבת) עד 18:30 לפי פסק הדין." | שישי שבוע 5 -> MANUAL_REVIEW ללא ציון שעה והעברה לראמי | מצב הילדים -> "ניל ואדל בסדר, תודה. מסר מראמי."',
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
      title: 'כללי טון (מכבד, רגוע, קצר וטכני)',
      content: `${JULIE_TONE_RULES} בימי שישי: תגובות רגועות, קצרות וענייניות ללא ויכוחים וללא הצפת מידע.`,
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
      title: 'חסימה עסקית מוחלטת והעברת איחור/כספי/משפטי לראמי',
      content:
        'עבור Julie 🌸 (ג׳ולי): אישי בלבד / משפחה — פסק דין 3122/2025 (28/10/2026). חסימה עסקית מוחלטת: בלי תפריט עסקי, בלי כפתורי הזמנה ובלי חומרי בניין גם על "שלום". רק ילדים, לו״ז ובריאות. איחור צפוי -> לא להבטיח שעה חדשה בלי אישור ראמי, להעביר מיד לראמי. כספי/משפטי/חריג/הסלמה/חגים ונסיעות -> ללא מענה אוטונומי וללא התחייבות, להעביר לראמי.',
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
