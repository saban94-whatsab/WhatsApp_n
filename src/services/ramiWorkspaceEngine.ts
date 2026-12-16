import {
  JULIE_CANONICAL_PHONE,
  evaluateJulieCardReadiness,
} from '../data/julieContactProfile';
import {upsertContactKnowledgeItemInFirestore} from './firestoreKnowledgeHub';
import {
  buildBridgeHeaders,
  collectChatIdentifierKeys,
  createNoaInquiryInFirestore,
  formatDisplayPhone,
  isGroupIdentifier,
  isHarelContactKey,
  isJulieContactKey,
  normalizePhoneKey,
  resolveLocalBridgeUrl,
  upsertWhatsappContactState,
} from './firestoreWorkspace';
import {getLiveSabanCatalog} from './noaSimulatorEngine';
import {putLocalContact, putLocalKnowledgeItem} from './offlineSyncEngine';
import {triggerOneSignalPushViaServer} from './oneSignalClient';
import {formatIsraelClock, isStickerOrMediaOnlyText} from './orderMonitoringService';
import {ContactKnowledgeItemDoc, KnowledgeCategory} from '../types/knowledgeHub';
import {NoaServerConfig, NoaTaskItem} from '../types/noaServer';
import {
  NoaInquiryDoc,
  OrderMonitorDoc,
  WhatsappContactMemory,
} from '../types/noaWorkspace';

export type RamiQuickActionId =
  | 'update_knowledge'
  | 'ask_knowledge'
  | 'send_to_task'
  | 'who_contacted'
  | 'conversation_score';

export interface ContactCandidateChoice {
  choiceId: string;
  phoneKey: string;
  displayName: string;
  companyName: string;
  customerNo: string;
  site: string;
  formattedPhone: string;
  scope: 'business' | 'personal';
  contact: WhatsappContactMemory;
}

export interface ConversationFlowAudit {
  phoneKey: string;
  displayName: string;
  formattedPhone: string;
  scope: 'business' | 'personal';
  stage: string;
  lastMessagePreview: string;
  lastTimestampIL: string;
  score: number;
  needsImprovement: boolean;
  statusLabel: 'טוב' | 'תקין' | 'טעון שיפור';
  reasons: string[];
  suggestedTrainingRule: string;
  contact: WhatsappContactMemory;
}

export type RamiHtmlBlock =
  | {
      type: 'paragraph';
      text: string;
    }
  | {
      type: 'kv_card';
      title: string;
      subtitle?: string;
      rows: Array<{label: string; value: string}>;
    }
  | {
      type: 'flow_item';
      audit: ConversationFlowAudit;
    }
  | {
      type: 'sync_receipt';
      firebaseOk: boolean;
      localServerOk: boolean;
      localTimeIL: string;
      detail: string;
    };

export type RamiBubbleAction =
  | {
      id: string;
      label: string;
      variant?: 'primary' | 'secondary' | 'warning';
      kind: 'select_candidate';
      candidate: ContactCandidateChoice;
      nextIntent?: 'update' | 'ask';
    }
  | {
      id: string;
      label: string;
      variant?: 'primary' | 'secondary' | 'warning';
      kind: 'save_training_rule';
      phoneKey: string;
      displayName: string;
      suggestedRule?: string;
    }
  | {
      id: string;
      label: string;
      variant?: 'primary' | 'secondary' | 'warning';
      kind: 'send_task';
      title: string;
      place?: string;
      phoneKey?: string;
    }
  | {
      id: string;
      label: string;
      variant?: 'primary' | 'secondary' | 'warning';
      kind: 'open_contact';
      phoneKey: string;
    }
  | {
      id: string;
      label: string;
      variant?: 'primary' | 'secondary' | 'warning';
      kind: 'quick_action';
      actionId: RamiQuickActionId;
    }
  | {
      id: string;
      label: string;
      variant?: 'primary' | 'secondary' | 'warning';
      kind: 'confirm_suggested_rule';
      phoneKey: string;
      displayName: string;
      ruleText: string;
      site?: string;
    };

export interface RamiWorkspaceMessage {
  id: string;
  sender: 'rami' | 'noa';
  headline?: string;
  text: string;
  htmlBlocks?: RamiHtmlBlock[];
  actions?: RamiBubbleAction[];
  timestampMs: number;
  localTimeIL: string;
  syncState?: {
    firebaseOk: boolean;
    localServerOk: boolean;
    localTimeIL: string;
  };
}

export type RamiPendingFlowState =
  | {mode: 'idle'}
  | {mode: 'awaiting_update_target'; prefilledContent?: string}
  | {mode: 'awaiting_update_content'; target: ContactCandidateChoice}
  | {mode: 'awaiting_query_target'; prefilledQuestion?: string}
  | {mode: 'awaiting_query_question'; target: ContactCandidateChoice}
  | {
      mode: 'awaiting_disambiguation';
      intent: 'update_knowledge' | 'ask_knowledge' | 'save_training_rule';
      originalQuery: string;
      pendingPayload?: string;
      candidates: ContactCandidateChoice[];
    }
  | {mode: 'awaiting_task_text'; phoneKey?: string; place?: string}
  | {
      mode: 'awaiting_training_rule';
      phoneKey: string;
      displayName: string;
      suggestedRule?: string;
    };

export function formatIsraelTimeOnly(tsInput: number | string | Date = Date.now()): string {
  const date = tsInput instanceof Date ? tsInput : new Date(tsInput);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('he-IL', {
      timeZone: 'Asia/Jerusalem',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
  } catch {
    return date.toTimeString().slice(0, 5);
  }
}

function buildSearchableTextForContact(
  contact: WhatsappContactMemory,
  monitors: OrderMonitorDoc[],
): string {
  const relatedMonitors = monitors.filter((m) => m.contactPhoneKey === contact.phoneKey);
  return [
    contact.identity.displayName,
    contact.phoneKey,
    formatDisplayPhone(contact.phoneKey),
    contact.business_context.companyName,
    contact.business_context.customerNo,
    ...(contact.business_context.sites || []),
    contact.business_context.preferredBranch,
    contact.business_context.openOrdersSummary,
    ...relatedMonitors.map((m) => `${m.customerNo} ${m.targetSite} ${m.contactName}`),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

export function findContactMatches(params: {
  query: string;
  contacts: WhatsappContactMemory[];
  orderMonitors: OrderMonitorDoc[];
  routingConfig: NoaServerConfig['routingConfig'];
}): ContactCandidateChoice[] {
  const clean = params.query.trim().toLowerCase();
  if (!clean) return [];

  const tokens = clean
    .split(/[\s,.\-:/]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 || /^\d+$/.test(t));

  const scored: Array<{score: number; contact: WhatsappContactMemory; matchedSites: string[]}> = [];

  for (const contact of params.contacts) {
    if (!contact.phoneKey || isGroupIdentifier(contact.phoneKey)) continue;
    if (isHarelContactKey(contact.phoneKey, params.routingConfig)) continue;

    const hay = buildSearchableTextForContact(contact, params.orderMonitors);
    const nameLower = (contact.identity.displayName || '').toLowerCase();
    const companyLower = (contact.business_context.companyName || '').toLowerCase();
    const custNo = (contact.business_context.customerNo || '').toLowerCase();
    const sites = contact.business_context.sites || [];

    let score = 0;
    if (nameLower && (nameLower === clean || nameLower.includes(clean))) score += 60;
    if (companyLower && companyLower.includes(clean)) score += 45;
    if (custNo && (custNo === clean || custNo.includes(clean))) score += 70;
    if (contact.phoneKey.includes(clean.replace(/\D/g, '')) && clean.replace(/\D/g, '').length >= 4) {
      score += 75;
    }

    let tokenHits = 0;
    for (const tok of tokens) {
      if (hay.includes(tok)) {
        tokenHits += 1;
        score += 20;
      }
    }

    if (score === 0 && tokenHits === 0) continue;

    const matchedSites = sites.filter((s) => {
      const sl = s.toLowerCase();
      return sl.includes(clean) || tokens.some((t) => sl.includes(t));
    });

    scored.push({
      score,
      contact,
      matchedSites: matchedSites.length > 0 ? matchedSites : sites,
    });
  }

  scored.sort((a, b) => b.score - a.score);

  const candidates: ContactCandidateChoice[] = [];
  for (const entry of scored.slice(0, 6)) {
    const c = entry.contact;
    const isPersonal =
      c.identity.role === 'family' ||
      c.identity.role === 'friend' ||
      c.identity.isMom ||
      c.identity.isFriend;
    const scope: 'business' | 'personal' = isPersonal ? 'personal' : 'business';
    const baseName = c.identity.displayName || formatDisplayPhone(c.phoneKey);
    const custNo = c.business_context.customerNo || '';
    const sites = entry.matchedSites.filter(Boolean);

    // If a single contact has multiple distinct sites (e.g. דודי -> ויצמן רעננה vs שיבת ציון), surface each site as an explicit disambiguation choice
    if (!isPersonal && sites.length > 1 && scored.length <= 2) {
      sites.slice(0, 4).forEach((site, idx) => {
        candidates.push({
          choiceId: `${c.phoneKey}::site_${idx}`,
          phoneKey: c.phoneKey,
          displayName: baseName,
          companyName: c.business_context.companyName || '',
          customerNo: custNo,
          site,
          formattedPhone: formatDisplayPhone(c.phoneKey),
          scope,
          contact: c,
        });
      });
    } else {
      candidates.push({
        choiceId: `${c.phoneKey}::main`,
        phoneKey: c.phoneKey,
        displayName: baseName,
        companyName: c.business_context.companyName || '',
        customerNo: custNo,
        site: sites[0] || '',
        formattedPhone: formatDisplayPhone(c.phoneKey),
        scope,
        contact: c,
      });
    }
  }

  return candidates.slice(0, 6);
}

export function formatCandidateChoiceLabel(choice: ContactCandidateChoice): string {
  const parts = [choice.displayName];
  if (choice.site) parts.push(choice.site);
  if (choice.customerNo) parts.push(`לקוח ${choice.customerNo}`);
  if (!choice.site && !choice.customerNo && choice.companyName) parts.push(choice.companyName);
  parts.push(choice.formattedPhone);
  return parts.join(' · ');
}

export function computeConversationFlowAudits(params: {
  contacts: WhatsappContactMemory[];
  knowledgeItems: ContactKnowledgeItemDoc[];
  inquiries: NoaInquiryDoc[];
  orderMonitors: OrderMonitorDoc[];
  routingConfig: NoaServerConfig['routingConfig'];
}): ConversationFlowAudit[] {
  const audits: ConversationFlowAudit[] = [];

  for (const contact of params.contacts) {
    if (!contact.phoneKey || isGroupIdentifier(contact.phoneKey)) continue;
    if (isHarelContactKey(contact.phoneKey, params.routingConfig)) continue;
    if (contact.identity.role === 'owner' || contact.phoneKey === '972508861080') continue;

    const contactAliasSet = new Set(
      collectChatIdentifierKeys([
        contact.phoneKey,
        ...(contact.rawIdentifiers || []),
        ...(contact.identity?.rawIdentifiers || []),
      ]).map((k) => normalizePhoneKey(k) || k),
    );
    contactAliasSet.add(contact.phoneKey);

    const isJulie = isJulieContactKey(contact, contact.phoneKey);
    const isPersonal =
      isJulie ||
      contact.identity.role === 'family' ||
      contact.identity.role === 'friend' ||
      contact.identity.isMom ||
      contact.identity.isFriend;
    const scope: 'business' | 'personal' = isPersonal ? 'personal' : 'business';

    const turns = contact.recent_turns || [];
    const lastTurn = turns[turns.length - 1] || null;
    const isStickerOrMediaOnlyTurn = (turn: {text?: string; mediaSummary?: string} | null): boolean => {
      if (!turn) return false;
      if (isStickerOrMediaOnlyText(turn.text || '')) return true;
      const ms = String(turn.mediaSummary || '').trim();
      return Boolean(ms && /sticker|סטיקר|מדבקה/i.test(ms));
    };

    const contactInquiries = params.inquiries.filter((i) => {
      if (i.status === 'done') return false;
      const inqKey = normalizePhoneKey(i.contactPhoneKey) || i.contactPhoneKey;
      return (
        contactAliasSet.has(i.contactPhoneKey) ||
        contactAliasSet.has(inqKey) ||
        (isJulie && (isJulieContactKey(null, i.contactPhoneKey) || /ג[׳']?ולי|julie/i.test(i.contactName || '')))
      );
    });
    const contactMonitors = params.orderMonitors.filter((m) => {
      const mKey = normalizePhoneKey(m.contactPhoneKey) || m.contactPhoneKey;
      return contactAliasSet.has(m.contactPhoneKey) || contactAliasSet.has(mKey);
    });
    const pendingMonitors = contactMonitors.filter(
      (m) => m.status === 'pending_rami_approval',
    );
    const unrecognizedCount = contactMonitors.reduce(
      (sum, m) => sum + m.unrecognizedItems.filter((u) => u.status !== 'matched').length,
      0,
    );
    const contactRules = params.knowledgeItems.filter((k) => {
      const kKey = normalizePhoneKey(k.contactPhoneKey) || k.contactPhoneKey;
      return (
        contactAliasSet.has(k.contactPhoneKey) ||
        contactAliasSet.has(kKey) ||
        (isJulie && k.contactPhoneKey === JULIE_CANONICAL_PHONE)
      );
    });

    const isMediaOnlyContact =
      !isPersonal &&
      (contact.conversation_state.stage === 'MEDIA_ONLY' ||
        String(contact.identity.tier || '').toUpperCase() === 'MEDIA_ONLY' ||
        (turns.length > 0 &&
          turns.every((t) => isStickerOrMediaOnlyTurn(t)) &&
          !contact.business_context.customerNo &&
          contactMonitors.length === 0) ||
        (Boolean(lastTurn && isStickerOrMediaOnlyTurn(lastTurn)) &&
          !contact.business_context.customerNo &&
          pendingMonitors.length === 0 &&
          unrecognizedCount === 0));

    let score = 100;
    const reasons: string[] = [];

    if (isJulie) {
      const readiness = evaluateJulieCardReadiness({
        contact,
        allContacts: params.contacts,
        knowledgeItems: contactRules,
        inquiries: contactInquiries,
      });
      if (readiness.hasOpenInquiry) {
        score -= 15;
        reasons.push(`פנייה פתוחה להמתנת ראמי (${contactInquiries[0]?.summary?.slice(0, 48) || 'פנייה מהשרת המקומי'})`);
      }
      if (!readiness.hasLidUnified) {
        score -= 6;
        reasons.push('נדרש איחוד סופי של @lid לנייד המנורמל (+174921535742203 -> 972508898001)');
      }
      if (!readiness.hasPersonalLock) {
        score -= 5;
        reasons.push('נדרשת נעילת מצב אישי בלבד בכרטיס (ללא דרישת קומקס או פריקה)');
      }
      if (!readiness.hasPinnedRules && readiness.hasPersonalLock && !readiness.hasOpenInquiry && readiness.hasLidUnified) {
        score -= 0;
      }
    } else if (isPersonal) {
      if (contactInquiries.length > 0) {
        score -= 15;
        reasons.push(`פנייה פתוחה להמתנת ראמי (${contactInquiries[0].summary.slice(0, 48)})`);
      }
      if (contact.phoneKey.startsWith('lid_')) {
        score -= 6;
        reasons.push('מזהה @lid ממתין לאיחוד לנייד מנורמל');
      }
      if (
        contact.conversation_state.stage !== 'PERSONAL' ||
        Boolean(contact.business_context.customerNo) ||
        (contact.business_context.sites || []).length > 0 ||
        Boolean(contact.business_context.defaultUnloading)
      ) {
        score -= 5;
        reasons.push('נדרשת נעילת מצב אישי בלבד בכרטיס (ללא דרישת קומקס או פריקה)');
      }
    } else if (isMediaOnlyContact) {
      if (contactInquiries.length > 0) {
        score -= 15;
        reasons.push(`פנייה פתוחה להמתנת ראמי (${contactInquiries[0].summary.slice(0, 48)})`);
      }
      if (contact.phoneKey.startsWith('lid_')) {
        score -= 6;
        reasons.push('מזהה @lid ממתין לאיחוד לנייד מנורמל');
      }
    } else {
      if (contactInquiries.length > 0) {
        score -= 22;
        reasons.push(`פנייה פתוחה להמתנת ראמי (${contactInquiries[0].summary.slice(0, 48)})`);
      }
      if (lastTurn?.role === 'user') {
        score -= 18;
        reasons.push('הודעה אחרונה מהלקוח ללא תשובת המשך מתועדת');
      }
      if (pendingMonitors.length > 0) {
        score -= 16;
        reasons.push(`${pendingMonitors.length} הזמנות ממתינות לאישור לקומקס`);
      }
      if (unrecognizedCount > 0) {
        score -= 14;
        reasons.push(`${unrecognizedCount} פריטים לא מזוהים מחכים לשיוך מק״ט`);
      }
      if (!contact.business_context.customerNo && !(contact.business_context.sites || []).length) {
        score -= 12;
        reasons.push('חסר מספר לקוח או אתר אספקה קבוע בכרטיס');
      }
      if (!contact.business_context.defaultUnloading) {
        score -= 5;
        reasons.push('לא הוגדר אופן פריקה ברירת מחדל (מנוף/רמפה)');
      }
      if (contactRules.length === 0) {
        score -= 6;
        reasons.push('אין עדיין כללי ידע צבורים בכרטיס');
      }
      if (turns.length === 0) {
        score -= 8;
        reasons.push('אין תיעוד תורות שיחה אחרונים');
      }
    }

    const boundedScore = Math.max(25, Math.min(100, Math.round(score)));
    const needsImprovement = boundedScore < 78 || contactInquiries.length > 0 || unrecognizedCount > 0;
    const statusLabel: ConversationFlowAudit['statusLabel'] = needsImprovement
      ? 'טעון שיפור'
      : boundedScore >= 88
        ? 'טוב'
        : 'תקין';

    const displayName = contact.identity.displayName || formatDisplayPhone(contact.phoneKey);
    let suggestedTrainingRule = `עבור ${displayName}: לוודא תמיד פרטי אתר ואופן פריקה לפני העברה לקומקס.`;
    if (isJulie) {
      suggestedTrainingRule =
        'עבור Julie 🌸 (ג׳ולי): אישי בלבד / משפחה — חסימה עסקית מוחלטת, זמני שהות שני 15:00 וסופ״ש עד שבת 19:00, רגישות בימי שישי וכספים/משפטי לראמי.';
    } else if (isMediaOnlyContact) {
      suggestedTrainingRule = `עבור ${displayName}: הודעת מדיה/סטיקר בלבד (MEDIA_ONLY) — מוחרגת מדרישת קומקס ופריקה אלא אם יש טקסט הזמנה.`;
    } else if (unrecognizedCount > 0) {
      suggestedTrainingRule = `עבור ${displayName}: למפות כינויי שטח של חומרים ישירות למק״ט קומקס מאומת לפני אישור.`;
    } else if (contactInquiries.length > 0) {
      suggestedTrainingRule = `עבור ${displayName}: במקרה לוגיסטי חריג לפתוח התראה מידית לראמי עם סיכום הזמנה ברור.`;
    } else if (isPersonal) {
      suggestedTrainingRule = `עבור ${displayName}: לשמור על טון חם, קצר ואישי בלי הצעות מק״טים עסקיות.`;
    }

    const lastSeenRaw = lastTurn?.timestamp || contact.conversation_state.lastSeenAt || '';
    const parsedLastSeenMs = lastSeenRaw ? Date.parse(lastSeenRaw) : Number.NaN;
    const lastTimestampIL = Number.isFinite(parsedLastSeenMs)
      ? formatIsraelClock(parsedLastSeenMs)
      : formatIsraelClock(contact.updatedAtMs || Date.now());

    audits.push({
      phoneKey: contact.phoneKey,
      displayName,
      formattedPhone: formatDisplayPhone(contact.phoneKey),
      scope,
      stage: contact.conversation_state.stage || (isPersonal ? 'PERSONAL' : 'ROOT'),
      lastMessagePreview:
        lastTurn?.text ||
        contact.business_context.openOrdersSummary ||
        contact.personal_context.relationshipNotes ||
        'שיחה רשומה בזיכרון',
      lastTimestampIL,
      score: boundedScore,
      needsImprovement,
      statusLabel,
      reasons: reasons.length > 0 ? reasons : ['זרימת שיחה נקייה, מזוהה ומגובה בזיכרון'],
      suggestedTrainingRule,
      contact,
    });
  }

  audits.sort((a, b) => {
    if (a.needsImprovement !== b.needsImprovement) {
      return a.needsImprovement ? -1 : 1;
    }
    return (b.contact.updatedAtMs || 0) - (a.contact.updatedAtMs || 0);
  });

  return audits;
}

export async function injectKnowledgeDual(params: {
  uid: string;
  contact: WhatsappContactMemory;
  title: string;
  content: string;
  category: KnowledgeCategory;
  site?: string;
  customerNo?: string;
  bridgeUrl?: string;
  bridgeReachable: boolean;
  noaConfig: NoaServerConfig;
}): Promise<{
  firebaseOk: boolean;
  localServerOk: boolean;
  localTimeIL: string;
  savedItem: ContactKnowledgeItemDoc;
  updatedContact: WhatsappContactMemory;
}> {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const localTimeIL = formatIsraelClock(now);
  const isPersonal =
    params.contact.identity.role === 'family' ||
    params.contact.identity.role === 'friend' ||
    params.contact.identity.isMom ||
    params.contact.identity.isFriend;
  const scope: 'business' | 'personal' = isPersonal ? 'personal' : 'business';

  const savedItem: ContactKnowledgeItemDoc = {
    id: `know_rami_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    ownerId: params.uid,
    contactPhoneKey: params.contact.phoneKey,
    scope,
    category: params.category,
    title: params.title.trim().slice(0, 140) || 'עדכון ידע מראמי',
    content: params.content.trim().slice(0, 1500),
    source: 'manual',
    pinned: true,
    createdAtMs: now,
    updatedAtMs: now,
  };

  let firebaseOk = false;
  let updatedContact = params.contact;

  const siteList = params.site
    ? Array.from(new Set([...(params.contact.business_context.sites || []), params.site]))
    : params.contact.business_context.sites || [];

  const nextSummaryLine = `[${savedItem.title} · ${localTimeIL}] ${savedItem.content}`;
  const mergedOpenOrders =
    scope === 'business'
      ? [nextSummaryLine, params.contact.business_context.openOrdersSummary || '']
          .filter(Boolean)
          .join(' | ')
          .slice(0, 1400)
      : params.contact.business_context.openOrdersSummary;

  const nextToneRules =
    scope === 'personal' && params.category === 'tone_rule'
      ? [savedItem.content, params.contact.personal_context.toneRules]
          .filter(Boolean)
          .join(' · ')
          .slice(0, 580)
      : params.contact.personal_context.toneRules;
  const nextPreferences =
    scope === 'personal' && params.category !== 'tone_rule'
      ? [savedItem.content, params.contact.personal_context.preferences]
          .filter(Boolean)
          .join(' · ')
          .slice(0, 980)
      : params.contact.personal_context.preferences;

  updatedContact = {
    ...params.contact,
    business_context:
      scope === 'business'
        ? {
            ...params.contact.business_context,
            sites: siteList,
            customerNo: params.customerNo || params.contact.business_context.customerNo,
            openOrdersSummary: mergedOpenOrders,
          }
        : params.contact.business_context,
    personal_context:
      scope === 'personal'
        ? {
            ...params.contact.personal_context,
            toneRules: nextToneRules,
            preferences: nextPreferences,
            lastPersonalNoteAt: nowIso,
          }
        : params.contact.personal_context,
    recent_turns: [
      ...(params.contact.recent_turns || []).slice(-29),
      {
        role: 'assistant',
        text: `הוזרק כלל ידע מחדר ראמי (${savedItem.title}): ${savedItem.content}`,
        timestamp: nowIso,
      },
    ],
    updatedAtMs: now,
  };

  try {
    await upsertWhatsappContactState({
      uid: params.uid,
      phoneKey: params.contact.phoneKey,
      existing: params.contact,
      displayName: params.contact.identity.displayName,
      scope,
      isMom: params.contact.identity.isMom,
      isFriend: params.contact.identity.isFriend,
      isHarel: params.contact.identity.isHarel,
      businessPatch:
        scope === 'business'
          ? {
              sites: siteList,
              customerNo: params.customerNo || params.contact.business_context.customerNo,
              openOrdersSummary: mergedOpenOrders,
            }
          : undefined,
      personalPatch:
        scope === 'personal'
          ? params.category === 'tone_rule'
            ? {toneRules: nextToneRules}
            : {preferences: nextPreferences}
          : undefined,
      appendTurn: {
        role: 'assistant',
        text: `הוזרק כלל ידע מחדר ראמי (${savedItem.title}): ${savedItem.content}`,
        timestamp: nowIso,
      },
    });

    await upsertContactKnowledgeItemInFirestore({
      uid: params.uid,
      item: savedItem,
    });
    firebaseOk = true;
  } catch {
    firebaseOk = false;
  }

  // Always update local IndexedDB cache immediately so mobile Hub stays current offline/online
  await Promise.all([
    putLocalContact(updatedContact).catch(() => {}),
    putLocalKnowledgeItem(savedItem).catch(() => {}),
  ]);

  // Dual-inject in real time to local Noa server
  let localServerOk = false;
  const resolvedUrl = resolveLocalBridgeUrl(params.bridgeUrl);
  if (resolvedUrl) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const injectRes = await fetch(`${resolvedUrl}/api/knowledge/inject`, {
        method: 'POST',
        headers: buildBridgeHeaders(resolvedUrl, true),
        body: JSON.stringify({
          phoneKey: params.contact.phoneKey,
          displayName: params.contact.identity.displayName,
          scope,
          category: savedItem.category,
          title: savedItem.title,
          content: savedItem.content,
          site: params.site || '',
          customerNo: params.customerNo || params.contact.business_context.customerNo || '',
          source: 'rami_workspace',
        }),
        signal: controller.signal,
        cache: 'no-store',
      });
      clearTimeout(timer);

      if (injectRes.ok) {
        localServerOk = true;
      } else if (injectRes.status === 404) {
        // Backward-compatible fallback for older local server builds
        const [contactRes, semRes] = await Promise.all([
          fetch(`${resolvedUrl}/api/contacts/${encodeURIComponent(params.contact.phoneKey)}`, {
            method: 'POST',
            headers: buildBridgeHeaders(resolvedUrl, true),
            body: JSON.stringify({
              phoneKey: params.contact.phoneKey,
              identity: updatedContact.identity,
              business_context: updatedContact.business_context,
              personal_context: updatedContact.personal_context,
              recent_turns: updatedContact.recent_turns,
            }),
          }),
          fetch(`${resolvedUrl}/api/memory/semantic-save`, {
            method: 'POST',
            headers: buildBridgeHeaders(resolvedUrl, true),
            body: JSON.stringify({
              chatId: params.contact.phoneKey,
              senderName: params.contact.identity.displayName,
              role: 'assistant',
              text: `[${savedItem.title}] ${savedItem.content}`,
              replyText: savedItem.content,
              category: scope,
              metadata: {
                source: 'rami_workspace',
                site: params.site || '',
                customerNo: params.customerNo || '',
              },
            }),
          }),
        ]);
        localServerOk = contactRes.ok || semRes.ok;
      }
    } catch {
      localServerOk = false;
    }
  }

  return {
    firebaseOk,
    localServerOk,
    localTimeIL,
    savedItem,
    updatedContact,
  };
}

function answerQuestionAboutContact(params: {
  choice: ContactCandidateChoice;
  question: string;
  knowledgeItems: ContactKnowledgeItemDoc[];
  orderMonitors: OrderMonitorDoc[];
  inquiries: NoaInquiryDoc[];
}): {headline: string; blocks: RamiHtmlBlock[]; actions: RamiBubbleAction[]} {
  const {choice, question} = params;
  const c = choice.contact;
  const isPersonal = choice.scope === 'personal';

  const contactRules = params.knowledgeItems.filter(
    (k) => k.contactPhoneKey === choice.phoneKey,
  );
  const contactMonitors = params.orderMonitors.filter(
    (m) => m.contactPhoneKey === choice.phoneKey,
  );
  const openInq = params.inquiries.find(
    (i) => i.contactPhoneKey === choice.phoneKey && i.status !== 'done',
  );

  const qLower = question.toLowerCase();
  const blocks: RamiHtmlBlock[] = [];

  if (isPersonal) {
    blocks.push({
      type: 'kv_card',
      title: `${choice.displayName} (אישי / פרטי)`,
      subtitle: `${choice.formattedPhone} · הפרדה מלאה ממידע עסקי`,
      rows: [
        {
          label: 'הקשר והיכרות',
          value: c.personal_context.relationshipNotes || 'לא תועדו הערות עדיין',
        },
        {
          label: 'העדפות קבועות',
          value: c.personal_context.preferences || 'לא הוגדרו',
        },
        {
          label: 'סגנון וטון לנועה',
          value: c.personal_context.toneRules || 'חם, קצר ומכבד',
        },
      ],
    });
  } else {
    const matchedRules = contactRules.filter(
      (r) =>
        !qLower ||
        r.title.toLowerCase().includes(qLower) ||
        r.content.toLowerCase().includes(qLower) ||
        (choice.site && r.content.toLowerCase().includes(choice.site.toLowerCase())),
    );
    const rulesPreview = (matchedRules.length > 0 ? matchedRules : contactRules)
      .slice(0, 4)
      .map((r) => `• ${r.title}: ${r.content}`)
      .join('\n');

    const latestOrder = contactMonitors[0];
    const lastTurn = c.recent_turns[c.recent_turns.length - 1];

    blocks.push({
      type: 'kv_card',
      title: `${choice.displayName}${choice.site ? ` · ${choice.site}` : ''}`,
      subtitle: `${choice.customerNo ? `מס׳ לקוח ${choice.customerNo} · ` : ''}${choice.formattedPhone}`,
      rows: [
        {
          label: 'חברה / קבלן',
          value: c.business_context.companyName || choice.displayName,
        },
        {
          label: 'אתרים רשומים',
          value: (c.business_context.sites || []).join(' | ') || 'טרם הוזן אתר קבוע',
        },
        {
          label: 'סניף ופריקה',
          value: `${c.business_context.preferredBranch || 'התעש / התלמיד'} · ${
            c.business_context.defaultUnloading || 'לא הוגדרה פריקה'
          }`,
        },
        {
          label: 'הזמנות ויתרות',
          value:
            latestOrder
              ? `${latestOrder.comaxOrderNumber ? `קומקס #${latestOrder.comaxOrderNumber}` : 'ממתין לאישור'} — ${latestOrder.rawRequestText.slice(0, 90)}`
              : c.business_context.openOrdersSummary || 'אין הזמנות פתוחות כרגע',
        },
        ...(rulesPreview
          ? [{label: `כללי ידע שמורים (${contactRules.length})`, value: rulesPreview}]
          : []),
        ...(lastTurn
          ? [
              {
                label: 'שיחה אחרונה',
                value: `${lastTurn.role === 'assistant' ? 'נועה' : 'לקוח'}: ${lastTurn.text.slice(0, 120)}`,
              },
            ]
          : []),
        ...(openInq
          ? [{label: 'פנייה פתוחה לראמי', value: openInq.summary.slice(0, 120)}]
          : []),
      ],
    });
  }

  return {
    headline: `הנה המידע המדויק עבור ${choice.displayName}${choice.site ? ` (${choice.site})` : ''}:`,
    blocks,
    actions: [
      {
        id: `act_upd_${choice.phoneKey}`,
        label: 'עדכן ידע לכרטיס זה',
        kind: 'select_candidate',
        variant: 'primary',
        candidate: choice,
        nextIntent: 'update',
      },
      {
        id: `act_rule_${choice.phoneKey}`,
        label: 'שמור כלל אימון חדש',
        kind: 'save_training_rule',
        variant: 'secondary',
        phoneKey: choice.phoneKey,
        displayName: choice.displayName,
      },
      {
        id: `act_open_${choice.phoneKey}`,
        label: 'פתח כרטיס מלא',
        kind: 'open_contact',
        variant: 'secondary',
        phoneKey: choice.phoneKey,
      },
    ],
  };
}

export async function processRamiFreeFormTurn(params: {
  rawInput: string;
  pendingState: RamiPendingFlowState;
  uid: string;
  contacts: WhatsappContactMemory[];
  knowledgeItems: ContactKnowledgeItemDoc[];
  inquiries: NoaInquiryDoc[];
  orderMonitors: OrderMonitorDoc[];
  noaConfig: NoaServerConfig;
  bridgeUrl?: string;
  bridgeReachable: boolean;
  onCreateTask: (input: {
    title: string;
    kind: 'work' | 'private';
    place?: string;
  }) => Promise<{task: NoaTaskItem; savedToCalendar: boolean; bridgeOk: boolean}>;
  onKnowledgeInjected?: (updatedContact: WhatsappContactMemory, item: ContactKnowledgeItemDoc) => void;
}): Promise<{
  reply: RamiWorkspaceMessage;
  nextState: RamiPendingFlowState;
  shouldPlayChime: boolean;
}> {
  const input = params.rawInput.trim();
  const lower = input.toLowerCase();
  const now = Date.now();
  const localTimeIL = formatIsraelClock(now);
  const makeMsg = (partial: Omit<RamiWorkspaceMessage, 'id' | 'sender' | 'timestampMs' | 'localTimeIL'>): RamiWorkspaceMessage => ({
    id: `noa_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    sender: 'noa',
    timestampMs: now,
    localTimeIL,
    ...partial,
  });

  // 1. Handle explicit conversational flows in progress first
  if (params.pendingState.mode === 'awaiting_update_target') {
    const matches = findContactMatches({
      query: input,
      contacts: params.contacts,
      orderMonitors: params.orderMonitors,
      routingConfig: params.noaConfig.routingConfig,
    });

    if (matches.length === 0) {
      return {
        reply: makeMsg({
          text: `לא מצאתי כרטיס תואם ל-"${input}". כתוב שם לקוח, מספר טלפון או מספר לקוח (למשל "דודי" או "052-4404222") כדי שאשייך אליו את העדכון.`,
          actions: [
            {
              id: 'retry_who',
              label: 'מי פנה / זרימות',
              kind: 'quick_action',
              actionId: 'who_contacted',
              variant: 'secondary',
            },
          ],
        }),
        nextState: {mode: 'awaiting_update_target', prefilledContent: params.pendingState.prefilledContent},
        shouldPlayChime: false,
      };
    }

    if (matches.length > 1) {
      return {
        reply: makeMsg({
          headline: `מצאתי כמה התאמות עבור "${input}" — לאיזה מהם התכוונת?`,
          text: 'בחר את הכרטיס המדויק כדי שאשמור את הידע רק עליו בלי לערבב אתרים או כרטיסים:',
          actions: matches.map((m) => ({
            id: `pick_${m.choiceId}`,
            label: formatCandidateChoiceLabel(m),
            kind: 'select_candidate',
            variant: 'primary',
            candidate: m,
          })),
        }),
        nextState: {
          mode: 'awaiting_disambiguation',
          intent: 'update_knowledge',
          originalQuery: input,
          pendingPayload: params.pendingState.prefilledContent,
          candidates: matches,
        },
        shouldPlayChime: false,
      };
    }

    const chosen = matches[0];
    if (params.pendingState.prefilledContent) {
      const injected = await injectKnowledgeDual({
        uid: params.uid,
        contact: chosen.contact,
        title: `עדכון ידע${chosen.site ? ` · ${chosen.site}` : ''}`,
        content: params.pendingState.prefilledContent,
        category: chosen.site ? 'site' : 'preference',
        site: chosen.site || undefined,
        customerNo: chosen.customerNo || undefined,
        bridgeUrl: params.bridgeUrl,
        bridgeReachable: params.bridgeReachable,
        noaConfig: params.noaConfig,
      });
      params.onKnowledgeInjected?.(injected.updatedContact, injected.savedItem);
      return {
        reply: makeMsg({
          headline: `הידע עודכן עבור ${chosen.displayName}${chosen.site ? ` (${chosen.site})` : ''}`,
          text: `"${params.pendingState.prefilledContent}" נשמר בכרטיס הלקוח והוזרק ישירות לזיכרון של נועה.`,
          htmlBlocks: [
            {
              type: 'sync_receipt',
              firebaseOk: injected.firebaseOk,
              localServerOk: injected.localServerOk,
              localTimeIL: injected.localTimeIL,
              detail: `${chosen.displayName} · ${chosen.formattedPhone}`,
            },
          ],
          syncState: {
            firebaseOk: injected.firebaseOk,
            localServerOk: injected.localServerOk,
            localTimeIL: injected.localTimeIL,
          },
          actions: [
            {
              id: `open_after_${chosen.phoneKey}`,
              label: 'פתח כרטיס לקוח',
              kind: 'open_contact',
              phoneKey: chosen.phoneKey,
            },
          ],
        }),
        nextState: {mode: 'idle'},
        shouldPlayChime: true,
      };
    }

    return {
      reply: makeMsg({
        headline: `נבחר: ${formatCandidateChoiceLabel(chosen)}`,
        text: 'מה בדיוק תרצה שאעדכן ואזכור בכרטיס הזה? (למשל: שעות פריקה, אתר חדש, רגישות מחיר, או כלל אספקה)',
      }),
      nextState: {mode: 'awaiting_update_content', target: chosen},
      shouldPlayChime: false,
    };
  }

  if (params.pendingState.mode === 'awaiting_update_content') {
    const chosen = params.pendingState.target;
    const category: KnowledgeCategory = /אתר|כתובת|פריקה|מנוף|כניסה/i.test(input)
      ? 'site'
      : /טון|סגנון|דבר|רשמי|קצר/i.test(input)
        ? 'tone_rule'
        : /מק״ט|מחיר|מוצר|דבק|מכולה|שק/i.test(input)
          ? 'product_rule'
          : 'preference';

    const injected = await injectKnowledgeDual({
      uid: params.uid,
      contact: chosen.contact,
      title: `עדכון מחדר ראמי${chosen.site ? ` · ${chosen.site}` : ''}`,
      content: input,
      category,
      site: chosen.site || undefined,
      customerNo: chosen.customerNo || undefined,
      bridgeUrl: params.bridgeUrl,
      bridgeReachable: params.bridgeReachable,
      noaConfig: params.noaConfig,
    });
    params.onKnowledgeInjected?.(injected.updatedContact, injected.savedItem);

    return {
      reply: makeMsg({
        headline: `נשמר והוזרק עבור ${chosen.displayName}${chosen.site ? ` (${chosen.site})` : ''}`,
        text: `עדכנתי את הכרטיס של ${chosen.displayName} בפרט החדש: "${input}". מעכשיו אשתמש בזה בכל שיחה איתו.`,
        htmlBlocks: [
          {
            type: 'sync_receipt',
            firebaseOk: injected.firebaseOk,
            localServerOk: injected.localServerOk,
            localTimeIL: injected.localTimeIL,
            detail: `כרטיס ${chosen.displayName}${chosen.customerNo ? ` · מס׳ ${chosen.customerNo}` : ''}`,
          },
        ],
        syncState: {
          firebaseOk: injected.firebaseOk,
          localServerOk: injected.localServerOk,
          localTimeIL: injected.localTimeIL,
        },
        actions: [
          {
            id: `open_upd_${chosen.phoneKey}`,
            label: 'צפה בכרטיס הידע',
            kind: 'open_contact',
            phoneKey: chosen.phoneKey,
          },
          {
            id: `task_upd_${chosen.phoneKey}`,
            label: 'צור מזה משימה לראמי',
            kind: 'send_task',
            title: `${chosen.displayName}: ${input.slice(0, 70)}`,
            place: chosen.site || chosen.companyName,
            phoneKey: chosen.phoneKey,
          },
        ],
      }),
      nextState: {mode: 'idle'},
      shouldPlayChime: true,
    };
  }

  if (params.pendingState.mode === 'awaiting_query_target') {
    const matches = findContactMatches({
      query: input,
      contacts: params.contacts,
      orderMonitors: params.orderMonitors,
      routingConfig: params.noaConfig.routingConfig,
    });

    if (matches.length === 0) {
      // Check Saban live catalog as fallback knowledge search
      const catalog = await getLiveSabanCatalog(false).catch(() => ({items: []}));
      const hit = catalog.items.find(
        (item) =>
          item.name.toLowerCase().includes(lower) ||
          item.sku.toLowerCase().includes(lower) ||
          item.keywords.toLowerCase().includes(lower) ||
          (item.slangKeywords || '').toLowerCase().includes(lower),
      );
      if (hit) {
        return {
          reply: makeMsg({
            headline: `מידע מקטלוג ח. סבן: ${hit.name}`,
            text: `מק״ט מאומת: ${hit.sku}. ${hit.usage || hit.techSpec || ''}`,
            htmlBlocks: [
              {
                type: 'kv_card',
                title: hit.name,
                subtitle: `מק״ט ${hit.sku}${hit.packaging ? ` · ${hit.packaging}` : ''}`,
                rows: [
                  {label: 'יצרן', value: hit.manufacturer || 'ח. סבן'},
                  {label: 'ייעוד / שימוש', value: hit.usage || 'חומרי בניין'},
                  ...(hit.consumption ? [{label: 'צריכה מומלצת', value: hit.consumption}] : []),
                  ...(hit.techSpec ? [{label: 'מפרט טכני', value: hit.techSpec}] : []),
                ],
              },
            ],
          }),
          nextState: {mode: 'idle'},
          shouldPlayChime: false,
        };
      }

      return {
        reply: makeMsg({
          text: `לא מצאתי איש קשר או מוצר שתואם ל-"${input}". תוכל לנסות שם לקוח, מספר לקוח או שם אתר (למשל "דודי" או "שיבת ציון").`,
        }),
        nextState: params.pendingState,
        shouldPlayChime: false,
      };
    }

    if (matches.length > 1) {
      return {
        reply: makeMsg({
          headline: `מצאתי כמה התאמות עבור "${input}" — לאיזה מהם התכוונת?`,
          text: 'בחר את הכרטיס המתאים ואשלוף לך את כל ההקשר, ההזמנות והכללים שלו:',
          actions: matches.map((m) => ({
            id: `pick_q_${m.choiceId}`,
            label: formatCandidateChoiceLabel(m),
            kind: 'select_candidate',
            variant: 'primary',
            candidate: m,
          })),
        }),
        nextState: {
          mode: 'awaiting_disambiguation',
          intent: 'ask_knowledge',
          originalQuery: input,
          pendingPayload: params.pendingState.prefilledQuestion,
          candidates: matches,
        },
        shouldPlayChime: false,
      };
    }

    const answer = answerQuestionAboutContact({
      choice: matches[0],
      question: params.pendingState.prefilledQuestion || input,
      knowledgeItems: params.knowledgeItems,
      orderMonitors: params.orderMonitors,
      inquiries: params.inquiries,
    });
    return {
      reply: makeMsg({
        headline: answer.headline,
        text: `פרטי ידע עבור ${matches[0].displayName}`,
        htmlBlocks: answer.blocks,
        actions: answer.actions,
      }),
      nextState: {mode: 'idle'},
      shouldPlayChime: false,
    };
  }

  if (params.pendingState.mode === 'awaiting_query_question') {
    const answer = answerQuestionAboutContact({
      choice: params.pendingState.target,
      question: input,
      knowledgeItems: params.knowledgeItems,
      orderMonitors: params.orderMonitors,
      inquiries: params.inquiries,
    });
    return {
      reply: makeMsg({
        headline: answer.headline,
        text: `מענה מתוך הכרטיס של ${params.pendingState.target.displayName}`,
        htmlBlocks: answer.blocks,
        actions: answer.actions,
      }),
      nextState: {mode: 'idle'},
      shouldPlayChime: false,
    };
  }

  if (params.pendingState.mode === 'awaiting_disambiguation') {
    // Allow Rami to type the site/customerNo/phone naturally instead of tapping a button
    const subMatches = params.pendingState.candidates.filter((cand) => {
      const label = formatCandidateChoiceLabel(cand).toLowerCase();
      return label.includes(lower) || cand.site.toLowerCase().includes(lower) || cand.customerNo === input;
    });
    if (subMatches.length === 1) {
      const picked = subMatches[0];
      if (params.pendingState.intent === 'ask_knowledge') {
        const answer = answerQuestionAboutContact({
          choice: picked,
          question: params.pendingState.pendingPayload || input,
          knowledgeItems: params.knowledgeItems,
          orderMonitors: params.orderMonitors,
          inquiries: params.inquiries,
        });
        return {
          reply: makeMsg({
            headline: answer.headline,
            text: `נבחר ${formatCandidateChoiceLabel(picked)}`,
            htmlBlocks: answer.blocks,
            actions: answer.actions,
          }),
          nextState: {mode: 'idle'},
          shouldPlayChime: false,
        };
      }
      if (params.pendingState.intent === 'update_knowledge') {
        return {
          reply: makeMsg({
            headline: `מצוין, נבחר: ${formatCandidateChoiceLabel(picked)}`,
            text: 'מה העדכון שתרצה שאוסיף לכרטיס הזה?',
          }),
          nextState: {mode: 'awaiting_update_content', target: picked},
          shouldPlayChime: false,
        };
      }
    }

    return {
      reply: makeMsg({
        headline: 'כדאי לבחור כרטיס אחד מהאפשרויות שלמעלה',
        text: 'לחץ על הכפתור של הלקוח/האתר שאליו התכוונת או הקלד את שם האתר/מספר הלקוח.',
        actions: params.pendingState.candidates.map((m) => ({
          id: `repick_${m.choiceId}`,
          label: formatCandidateChoiceLabel(m),
          kind: 'select_candidate',
          variant: 'primary',
          candidate: m,
        })),
      }),
      nextState: params.pendingState,
      shouldPlayChime: false,
    };
  }

  if (params.pendingState.mode === 'awaiting_task_text') {
    const res = await params.onCreateTask({
      title: input,
      kind: 'work',
      place: params.pendingState.place || 'חדר עבודה ראמי · ח. סבן',
    });

    void triggerOneSignalPushViaServer({
      title: `📌 משימה חדשה מראמי: ${res.task.title}`,
      message: `${res.task.place || 'ח. סבן'} · ${localTimeIL}`,
      category: 'task',
      dedupKey: `rami_task_${res.task.id}`,
      url: '/?screen=rami_room',
      bridgeUrl: params.bridgeUrl,
      bridgeReachable: params.bridgeReachable,
    });

    return {
      reply: makeMsg({
        headline: 'המשימה נשמרה ונשלחה לסנכרון מלא',
        text: `"${res.task.title}" נוספה לרשימת המשימות, ליומן של ראמי ולשרת המקומי.`,
        htmlBlocks: [
          {
            type: 'sync_receipt',
            firebaseOk: true,
            localServerOk: res.bridgeOk,
            localTimeIL,
            detail: `משימה #${res.task.id}${res.savedToCalendar ? ' · תואמה ביומן' : ''}`,
          },
        ],
        syncState: {
          firebaseOk: true,
          localServerOk: res.bridgeOk,
          localTimeIL,
        },
      }),
      nextState: {mode: 'idle'},
      shouldPlayChime: true,
    };
  }

  if (params.pendingState.mode === 'awaiting_training_rule') {
    const ruleState = params.pendingState;
    const contact =
      params.contacts.find((c) => c.phoneKey === ruleState.phoneKey) || null;
    if (!contact) {
      return {
        reply: makeMsg({
          text: 'הכרטיס כבר לא נמצא בזיכרון הפעיל. בחר שוב לקוח מ"מי פנה / זרימות".',
        }),
        nextState: {mode: 'idle'},
        shouldPlayChime: false,
      };
    }

    const injected = await injectKnowledgeDual({
      uid: params.uid,
      contact,
      title: 'כלל אימון חדש מראמי',
      content: input,
      category: 'tone_rule',
      bridgeUrl: params.bridgeUrl,
      bridgeReachable: params.bridgeReachable,
      noaConfig: params.noaConfig,
    });
    params.onKnowledgeInjected?.(injected.updatedContact, injected.savedItem);

    return {
      reply: makeMsg({
        headline: `כלל האימון החדש נשמר ל-${params.pendingState.displayName}`,
        text: `הטמעתי את הכלל "${input}" ישירות ב-Firebase ובשרת המקומי של נועה.`,
        htmlBlocks: [
          {
            type: 'sync_receipt',
            firebaseOk: injected.firebaseOk,
            localServerOk: injected.localServerOk,
            localTimeIL: injected.localTimeIL,
            detail: `כלל אימון קבוע · ${params.pendingState.displayName}`,
          },
        ],
        syncState: {
          firebaseOk: injected.firebaseOk,
          localServerOk: injected.localServerOk,
          localTimeIL: injected.localTimeIL,
        },
        actions: [
          {
            id: `open_trained_${contact.phoneKey}`,
            label: 'צפה בכלל בכרטיס הידע',
            kind: 'open_contact',
            phoneKey: contact.phoneKey,
          },
        ],
      }),
      nextState: {mode: 'idle'},
      shouldPlayChime: true,
    };
  }

  // 2. Idle free-form intent parsing
  if (/^(מי פנה|זרימות|זרימות שיחה|מי דיבר|פניות אחרונות|שיחות חיות)/i.test(input) || /מי פנה/i.test(input)) {
    const audits = computeConversationFlowAudits({
      contacts: params.contacts,
      knowledgeItems: params.knowledgeItems,
      inquiries: params.inquiries,
      orderMonitors: params.orderMonitors,
      routingConfig: params.noaConfig.routingConfig,
    });
    const topAudits = audits.slice(0, 5);
    const needsCount = audits.filter((a) => a.needsImprovement).length;

    if (topAudits.length === 0) {
      return {
        reply: makeMsg({
          headline: 'עדיין אין שיחות מתועדות מהיום',
          text: 'ברגע שיכנסו הודעות לשרת המקומי או ל-Firebase, אציג לך כאן את הזרימות ואת מדד השיחה של כל לקוח.',
        }),
        nextState: {mode: 'idle'},
        shouldPlayChime: false,
      };
    }

    const actions: RamiBubbleAction[] = [];
    const needImprovementItem = topAudits.find((a) => a.needsImprovement) || topAudits[0];
    if (needImprovementItem) {
      actions.push({
        id: `train_top_${needImprovementItem.phoneKey}`,
        label: `שמור כלל אימון חדש (${needImprovementItem.displayName})`,
        kind: 'save_training_rule',
        variant: 'primary',
        phoneKey: needImprovementItem.phoneKey,
        displayName: needImprovementItem.displayName,
        suggestedRule: needImprovementItem.suggestedTrainingRule,
      });
      actions.push({
        id: `task_top_${needImprovementItem.phoneKey}`,
        label: `שלח למשימה (${needImprovementItem.displayName})`,
        kind: 'send_task',
        variant: 'secondary',
        title: `חזרה ל-${needImprovementItem.displayName}: ${needImprovementItem.reasons[0]}`,
        place: needImprovementItem.contact.business_context.sites?.[0] || '',
        phoneKey: needImprovementItem.phoneKey,
      });
    }

    return {
      reply: makeMsg({
        headline: `זרימות שיחה חיות (${audits.length} אנשי קשר · ${needsCount} מסומנים "טעון שיפור")`,
        text: 'חישבתי את מדד השיחה לכל פנייה לפי סגירת מעגל, זיהוי מק״טים ושלמות הכרטיס:',
        htmlBlocks: topAudits.map((audit) => ({type: 'flow_item', audit})),
        actions,
      }),
      nextState: {mode: 'idle'},
      shouldPlayChime: false,
    };
  }

  if (/^(מדד שיחה|ציון שיחה|ביקורת שיחות|איכות מענה)/i.test(input)) {
    const audits = computeConversationFlowAudits({
      contacts: params.contacts,
      knowledgeItems: params.knowledgeItems,
      inquiries: params.inquiries,
      orderMonitors: params.orderMonitors,
      routingConfig: params.noaConfig.routingConfig,
    });
    const avgScore = audits.length
      ? Math.round(audits.reduce((sum, a) => sum + a.score, 0) / audits.length)
      : 100;
    const focusList = audits.filter((a) => a.needsImprovement).slice(0, 4);
    const displayList = focusList.length > 0 ? focusList : audits.slice(0, 4);

    return {
      reply: makeMsg({
        headline: `מדד שיחה ממוצע: ${avgScore}/100`,
        text:
          focusList.length > 0
            ? `איתרתי ${focusList.length} שיחות שמסומנות "טעון שיפור" וכדאי להוסיף להן כלל אימון קבוע:`
            : 'כל השיחות האחרונות במצב תקין וטוב. הנה 4 השיחות המובילות:',
        htmlBlocks: displayList.map((audit) => ({type: 'flow_item', audit})),
        actions: displayList[0]
          ? [
              {
                id: `score_rule_${displayList[0].phoneKey}`,
                label: `שמור כלל אימון חדש (${displayList[0].displayName})`,
                kind: 'save_training_rule',
                variant: 'primary',
                phoneKey: displayList[0].phoneKey,
                displayName: displayList[0].displayName,
                suggestedRule: displayList[0].suggestedTrainingRule,
              },
            ]
          : undefined,
      }),
      nextState: {mode: 'idle'},
      shouldPlayChime: false,
    };
  }

  if (/^(עדכון ידע|עדכן ידע|הוסף ידע|תעדכן|שמור ידע)/i.test(input)) {
    const remainder = input
      .replace(/^(עדכון ידע|עדכן ידע|הוסף ידע|תעדכן|שמור ידע)[:\s-]*/i, '')
      .trim();
    if (remainder) {
      return processRamiFreeFormTurn({
        ...params,
        rawInput: remainder,
        pendingState: {mode: 'awaiting_update_target'},
      });
    }
    return {
      reply: makeMsg({
        headline: 'עדכון ידע חופשי',
        text: 'איזה לקוח או נושא תרצה לעדכן? אפשר לכתוב שם, מספר לקוח או טלפון (למשל "דודי" או "שיבת ציון"), ואם יש כפילויות אראה לך לבחור.',
      }),
      nextState: {mode: 'awaiting_update_target'},
      shouldPlayChime: false,
    };
  }

  if (/^(שאל על ידע|שאילתת ידע|מה יודעים על|חפש לקוח|בדוק על)/i.test(input)) {
    const remainder = input
      .replace(/^(שאל על ידע|שאילתת ידע|מה יודעים על|חפש לקוח|בדוק על)[:\s-]*/i, '')
      .trim();
    if (remainder) {
      return processRamiFreeFormTurn({
        ...params,
        rawInput: remainder,
        pendingState: {mode: 'awaiting_query_target'},
      });
    }
    return {
      reply: makeMsg({
        headline: 'שאילתת ידע מהירה',
        text: 'על איזה לקוח, אתר או מוצר תרצה לשאול? כתוב שם או מספר ונמשוך ישר מהכרטיס והזיכרון.',
      }),
      nextState: {mode: 'awaiting_query_target'},
      shouldPlayChime: false,
    };
  }

  if (/^(שלח למשימה|משימה חדשה|צור משימה|תזכיר לי|משימה:)/i.test(input)) {
    const remainder = input
      .replace(/^(שלח למשימה|משימה חדשה|צור משימה|תזכיר לי|משימה)[:\s-]*/i, '')
      .trim();
    if (remainder) {
      return processRamiFreeFormTurn({
        ...params,
        rawInput: remainder,
        pendingState: {mode: 'awaiting_task_text'},
      });
    }
    return {
      reply: makeMsg({
        headline: 'פתיחת משימה מסונכרנת',
        text: 'מה המשימה שתרצה שאפתח עכשיו? היא תישמר מיד ביומן, בשרת המקומי ותשלח אליך פוש.',
      }),
      nextState: {mode: 'awaiting_task_text'},
      shouldPlayChime: false,
    };
  }

  // Direct lookup by contact name / customerNo / site in free-form input (e.g. "דודי", "602100", "ויצמן רעננה")
  const directMatches = findContactMatches({
    query: input,
    contacts: params.contacts,
    orderMonitors: params.orderMonitors,
    routingConfig: params.noaConfig.routingConfig,
  });

  if (directMatches.length > 1) {
    return {
      reply: makeMsg({
        headline: `מצאתי כמה התאמות עבור "${input}" — לאיזה מהם התכוונת?`,
        text: 'בחר את הכרטיס הרצוי כדי שאוכל להציג את הידע או לעדכן אותו בצורה מדויקת:',
        actions: directMatches.map((m) => ({
          id: `direct_${m.choiceId}`,
          label: formatCandidateChoiceLabel(m),
          kind: 'select_candidate',
          variant: 'primary',
          candidate: m,
        })),
      }),
      nextState: {
        mode: 'awaiting_disambiguation',
        intent: 'ask_knowledge',
        originalQuery: input,
        candidates: directMatches,
      },
      shouldPlayChime: false,
    };
  }

  if (directMatches.length === 1) {
    const answer = answerQuestionAboutContact({
      choice: directMatches[0],
      question: input,
      knowledgeItems: params.knowledgeItems,
      orderMonitors: params.orderMonitors,
      inquiries: params.inquiries,
    });
    return {
      reply: makeMsg({
        headline: answer.headline,
        text: `שלפתי את כל הפרטים העדכניים עבור ${directMatches[0].displayName}`,
        htmlBlocks: answer.blocks,
        actions: answer.actions,
      }),
      nextState: {mode: 'idle'},
      shouldPlayChime: false,
    };
  }

  // Fallback free-form natural response summarizing current operational snapshot
  const openOrdersCount = params.orderMonitors.filter(
    (m) => m.status === 'pending_rami_approval',
  ).length;
  const openInqCount = params.inquiries.filter((i) => i.status !== 'done').length;
  const activeTasksCount = params.noaConfig.tasks.filter((t) => t.status !== 'done').length;

  return {
    reply: makeMsg({
      headline: 'שומעת ראמי, כאן נועה',
      text: `לא זיהיתי שם לקוח ספציפי בתוך "${input}". כרגע יש במערכת ${openInqCount} פניות פתוחות, ${openOrdersCount} הזמנות ממתינות לאישור קומקס, ו-${activeTasksCount} משימות פעילות. אפשר לבחור פעולה מהכפתורים למטה או לכתוב ישר שם לקוח (למשל "דודי").`,
      actions: [
        {
          id: 'fallback_who',
          label: 'מי פנה / זרימות',
          kind: 'quick_action',
          actionId: 'who_contacted',
          variant: 'primary',
        },
        {
          id: 'fallback_upd',
          label: 'עדכון ידע',
          kind: 'quick_action',
          actionId: 'update_knowledge',
          variant: 'secondary',
        },
        {
          id: 'fallback_task',
          label: `הפוך "${input.slice(0, 26)}" למשימה`,
          kind: 'send_task',
          variant: 'secondary',
          title: input,
        },
      ],
    }),
    nextState: {mode: 'idle'},
    shouldPlayChime: false,
  };
}

export function buildCandidateSelectionTurn(params: {
  candidate: ContactCandidateChoice;
  pendingState: RamiPendingFlowState;
  nextIntent?: 'update' | 'ask';
  knowledgeItems: ContactKnowledgeItemDoc[];
  orderMonitors: OrderMonitorDoc[];
  inquiries: NoaInquiryDoc[];
}): {
  reply: RamiWorkspaceMessage;
  nextState: RamiPendingFlowState;
} {
  const now = Date.now();
  const localTimeIL = formatIsraelClock(now);
  const label = formatCandidateChoiceLabel(params.candidate);

  const isUpdateFlow =
    params.nextIntent === 'update' ||
    (params.pendingState.mode === 'awaiting_disambiguation' &&
      params.pendingState.intent === 'update_knowledge');

  if (isUpdateFlow) {
    return {
      reply: {
        id: `noa_pick_${now.toString(36)}`,
        sender: 'noa',
        headline: `נבחר לעדכון: ${label}`,
        text: 'מה בדיוק תרצה שאעדכן ואשמור בכרטיס הזה? (ההזרקה תרוץ רק לכרטיס זה בענן ובשרת המקומי)',
        timestampMs: now,
        localTimeIL,
      },
      nextState: {mode: 'awaiting_update_content', target: params.candidate},
    };
  }

  const answer = answerQuestionAboutContact({
    choice: params.candidate,
    question:
      params.pendingState.mode === 'awaiting_disambiguation'
        ? params.pendingState.pendingPayload || label
        : label,
    knowledgeItems: params.knowledgeItems,
    orderMonitors: params.orderMonitors,
    inquiries: params.inquiries,
  });

  return {
    reply: {
      id: `noa_ans_${now.toString(36)}`,
      sender: 'noa',
      headline: answer.headline,
      text: `מידע מדויק מתוך ${label}`,
      htmlBlocks: answer.blocks,
      actions: answer.actions,
      timestampMs: now,
      localTimeIL,
    },
    nextState: {mode: 'idle'},
  };
}

export async function dispatchRamiRuleWithInquiry(params: {
  uid: string;
  phoneKey: string;
  contactName: string;
  summary: string;
}): Promise<void> {
  await createNoaInquiryInFirestore({
    uid: params.uid,
    contactPhoneKey: params.phoneKey,
    contactName: params.contactName,
    scope: 'business',
    category: 'callback',
    summary: params.summary,
    status: 'open',
    assignee: 'ראמי',
  }).catch(() => {});
}
