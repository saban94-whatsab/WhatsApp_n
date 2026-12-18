import {
  ArrowRight,
  Bot,
  CheckCircle2,
  CloudOff,
  Lock,
  MessageSquare,
  Pin,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import React, {useEffect, useMemo, useState} from 'react';
import {
  ContactCardTabId,
  ContactKnowledgeItemDoc,
  KnowledgeCategory,
  SyncStepStatus,
} from '../../types/knowledgeHub';
import {NoaRoutingConfig} from '../../types/noaServer';
import {
  ContactRole,
  NoaInquiryDoc,
  OrderMonitorDoc,
  WhatsappContactMemory,
} from '../../types/noaWorkspace';
import {
  JULIE_ALL_IDENTIFIERS,
  evaluateJulieCardReadiness,
} from '../../data/julieContactProfile';
import {
  formatDisplayPhone,
  isHarelContactKey,
  isJulieContactKey,
  isValidAvatarUrlInput,
  sanitizeContactAvatarUrl,
} from '../../services/firestoreWorkspace';
import {getOrderMonitorStatusLabel} from '../../services/orderMonitoringService';
import {ContactAvatar} from '../ContactAvatar';

interface ContactCardScreenProps {
  contact: WhatsappContactMemory | null;
  allContacts?: WhatsappContactMemory[];
  knowledgeItems: ContactKnowledgeItemDoc[];
  inquiries?: NoaInquiryDoc[];
  orderMonitors?: OrderMonitorDoc[];
  routingConfig: NoaRoutingConfig;
  activeTab: ContactCardTabId;
  isDirty: boolean;
  syncStep: SyncStepStatus;
  statusMessage: string | null;
  onChangeTab: (tab: ContactCardTabId) => void;
  onDirtyChange: (dirty: boolean) => void;
  onBackToContacts: () => void;
  onSaveDraft: (draft: WhatsappContactMemory) => Promise<boolean>;
  onSaveKnowledgeItem: (item: ContactKnowledgeItemDoc) => Promise<boolean>;
  onDeleteKnowledgeItem: (itemId: string) => Promise<boolean>;
  onOpenInSimulator: () => void;
  onOpenInRamiRoom?: (phoneKey: string) => void;
  onApproveOrderMonitor?: (monitor: OrderMonitorDoc) => Promise<void>;
  onRecordComaxOrder?: (monitor: OrderMonitorDoc, comaxOrderNumber: string) => Promise<void>;
  onOpenOrderInquiry?: (monitor: OrderMonitorDoc) => Promise<void>;
  onOpenOrderMonitoringTab?: () => void;
  onCreateHandoffReminder: () => Promise<void>;
  onReconcileJulie?: () => Promise<{ok: boolean; message: string}>;
}

const CARD_TABS: Array<{id: ContactCardTabId; label: string}> = [
  {id: 'identity', label: 'זהות'},
  {id: 'business', label: 'הקשר עסקי'},
  {id: 'personal', label: 'הקשר אישי'},
  {id: 'memory', label: 'זיכרון שיחה'},
  {id: 'knowledge', label: 'ידע שנצבר'},
  {id: 'actions', label: 'פעולות'},
];

const KNOWLEDGE_CATEGORIES: Array<{id: KnowledgeCategory; label: string}> = [
  {id: 'preference', label: 'העדפת לקוח'},
  {id: 'site', label: 'אתר ופריקה'},
  {id: 'product_rule', label: 'כלל מוצר'},
  {id: 'tone_rule', label: 'סגנון שיחה'},
  {id: 'general', label: 'כללי'},
];

function cloneContact(c: WhatsappContactMemory): WhatsappContactMemory {
  return {
    ...c,
    rawIdentifiers: [...(c.rawIdentifiers || [])],
    identity: {...c.identity, rawIdentifiers: [...(c.identity.rawIdentifiers || [])]},
    business_context: {
      ...c.business_context,
      sites: [...(c.business_context.sites || [])],
    },
    personal_context: {...c.personal_context},
    conversation_state: {...c.conversation_state},
    recent_turns: [...(c.recent_turns || [])],
  };
}

export const ContactCardScreen: React.FC<ContactCardScreenProps> = ({
  contact,
  allContacts = [],
  knowledgeItems,
  inquiries = [],
  orderMonitors = [],
  routingConfig,
  activeTab,
  isDirty,
  syncStep,
  statusMessage,
  onChangeTab,
  onDirtyChange,
  onBackToContacts,
  onSaveDraft,
  onSaveKnowledgeItem,
  onDeleteKnowledgeItem,
  onOpenInSimulator,
  onOpenInRamiRoom,
  onApproveOrderMonitor,
  onRecordComaxOrder,
  onOpenOrderInquiry,
  onOpenOrderMonitoringTab,
  onCreateHandoffReminder,
  onReconcileJulie,
}) => {
  const [draft, setDraft] = useState<WhatsappContactMemory | null>(() =>
    contact ? cloneContact(contact) : null,
  );
  const [sitesText, setSitesText] = useState(() =>
    (contact?.business_context.sites || []).join('\n'),
  );
  const [comaxDraftById, setComaxDraftById] = useState<Record<string, string>>({});

  // New knowledge item form state
  const [newRuleTitle, setNewRuleTitle] = useState('');
  const [newRuleContent, setNewRuleContent] = useState('');
  const [newRuleCategory, setNewRuleCategory] = useState<KnowledgeCategory>('preference');
  const [isSavingRule, setIsSavingRule] = useState(false);
  const [isReconcilingJulie, setIsReconcilingJulie] = useState(false);

  // Sync incoming snapshot ONLY when switching contacts or when user has NO unsaved local draft
  useEffect(() => {
    if (!contact) {
      setDraft(null);
      setSitesText('');
      return;
    }
    if (!isDirty || draft?.phoneKey !== contact.phoneKey) {
      setDraft(cloneContact(contact));
      setSitesText((contact.business_context.sites || []).join('\n'));
    }
  }, [contact, isDirty, draft?.phoneKey]);

  const isJulieCard = useMemo(() => {
    if (!draft) return false;
    return isJulieContactKey(draft, draft.phoneKey);
  }, [draft]);

  const julieReadiness = useMemo(() => {
    if (!isJulieCard || !draft) return null;
    return evaluateJulieCardReadiness({
      contact: draft,
      allContacts,
      knowledgeItems,
      inquiries,
    });
  }, [isJulieCard, draft, allContacts, knowledgeItems, inquiries]);

  const isPersonalOnly = useMemo(() => {
    if (!draft) return false;
    return (
      isJulieCard ||
      draft.identity.role === 'family' ||
      draft.identity.role === 'friend' ||
      draft.identity.isMom ||
      draft.identity.isFriend
    );
  }, [draft, isJulieCard]);

  const isHarelBlocked = useMemo(() => {
    if (!draft) return false;
    return (
      draft.identity.isHarel ||
      draft.identity.role === 'blocked' ||
      isHarelContactKey(draft.phoneKey, routingConfig)
    );
  }, [draft, routingConfig]);

  if (!draft) {
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-3 px-3 pb-24 pt-6">
        <div className="rounded-2xl border border-[#CBD5E1] bg-white p-6 text-center">
          <h2 className="text-base font-bold text-[#0F172A]">לא נבחר איש קשר</h2>
          <p className="mt-1 text-sm text-[#475569]">
            בחר איש קשר מספר הטלפונים כדי לערוך את הזהות, ההקשר והידע הקבוע שלו.
          </p>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onBackToContacts();
            }}
            className="mt-4 inline-flex min-h-12 items-center justify-center rounded-xl bg-[#075E54] px-5 py-3 text-sm font-semibold text-white"
          >
            עבור לאנשי קשר
          </button>
        </div>
      </div>
    );
  }

  const updateDraft = (updater: (prev: WhatsappContactMemory) => WhatsappContactMemory) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return updater(prev);
    });
    onDirtyChange(true);
  };

  const avatarInputInvalid = Boolean(
    draft.identity.avatarUrl?.trim() && !isValidAvatarUrlInput(draft.identity.avatarUrl),
  );

  const handleSaveCardClick = async () => {
    if (avatarInputInvalid) return;
    const parsedSites = sitesText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 30);

    const payload: WhatsappContactMemory = {
      ...draft,
      identity: {
        ...draft.identity,
        avatarUrl: sanitizeContactAvatarUrl(draft.identity.avatarUrl),
      },
      business_context: {
        ...draft.business_context,
        sites: parsedSites,
      },
    };
    await onSaveDraft(payload);
  };

  const handleAddKnowledge = async () => {
    if (!newRuleTitle.trim() || !newRuleContent.trim()) return;
    setIsSavingRule(true);
    const now = Date.now();
    const ok = await onSaveKnowledgeItem({
      id: `know_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      ownerId: draft.ownerId || '',
      contactPhoneKey: draft.phoneKey,
      scope: isPersonalOnly ? 'personal' : 'business',
      category: newRuleCategory,
      title: newRuleTitle.trim(),
      content: newRuleContent.trim(),
      source: 'manual',
      pinned: false,
      createdAtMs: now,
      updatedAtMs: now,
    });
    setIsSavingRule(false);
    if (ok) {
      setNewRuleTitle('');
      setNewRuleContent('');
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-3 px-3 pb-40 pt-3">
      {/* Compact Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onBackToContacts();
            }}
            aria-label="חזרה לאנשי קשר"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-slate-50"
          >
            <ArrowRight className="h-5 w-5" />
          </button>
          <ContactAvatar
            name={draft.identity.displayName || formatDisplayPhone(draft.phoneKey)}
            avatarUrl={draft.identity.avatarUrl}
            sizeClass="h-11 w-11 text-sm"
          />
          <div className="min-w-0">
            <h1 className="truncate text-base font-bold text-[#0F172A]">
              {draft.identity.displayName || formatDisplayPhone(draft.phoneKey)}
            </h1>
            <p className="text-xs text-[#475569]" dir="ltr">
              {formatDisplayPhone(draft.phoneKey)}
            </p>
          </div>
        </div>

        <span
          className={`shrink-0 rounded-lg border px-2.5 py-1 text-xs font-semibold ${
            isHarelBlocked
              ? 'border-red-200 bg-red-50 text-[#B91C1C]'
              : isPersonalOnly
                ? 'border-amber-200 bg-amber-50 text-[#B45309]'
                : 'border-emerald-200 bg-emerald-50 text-[#15803D]'
          }`}
        >
          {isHarelBlocked ? 'חסום ברזל' : isPersonalOnly ? 'אישי בלבד' : 'עסקי'}
        </span>
      </div>

      {/* Julie 🌸 100/100 Card Completeness & @lid Unification Banner */}
      {isJulieCard && julieReadiness && (
        <div
          className={`rounded-2xl border p-3.5 ${
            julieReadiness.score === 100
              ? 'border-emerald-200 bg-emerald-50/80'
              : 'border-amber-200 bg-amber-50/80'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-[#0F172A]">
                מדד שלמות כרטיס ג׳ולי (משפחה · אישי בלבד)
              </p>
              <p className="text-[11px] text-[#475569]" dir="ltr">
                972508898001 ↔ 174921535742203@lid
              </p>
            </div>
            <span
              className={`shrink-0 rounded-xl px-2.5 py-1 font-mono text-xs font-bold tabular-nums ${
                julieReadiness.score === 100
                  ? 'bg-[#15803D] text-white'
                  : 'bg-[#B45309] text-white'
              }`}
            >
              {julieReadiness.score}/100
            </span>
          </div>

          <div className="mt-2 grid grid-cols-1 gap-1 text-[11px] text-[#0F172A]">
            <div className="flex items-center justify-between">
              <span>1. סגירת פנייה פתוחה מהשרת המקומי</span>
              <span className={julieReadiness.hasOpenInquiry ? 'font-bold text-[#B45309]' : 'font-bold text-[#15803D]'}>
                {julieReadiness.hasOpenInquiry ? `פתוח (${julieReadiness.openInquiriesCount})` : 'סגור ✓'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>2. איחוד @lid (+174921535742203) אל 972508898001</span>
              <span className={julieReadiness.hasLidUnified ? 'font-bold text-[#15803D]' : 'font-bold text-[#B45309]'}>
                {julieReadiness.hasLidUnified ? 'מאוחד ✓' : 'ממתין לאיחוד'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>3. נעילת מצב אישי בלבד וכללי שיחה</span>
              <span className={julieReadiness.hasPersonalLock ? 'font-bold text-[#15803D]' : 'font-bold text-[#B45309]'}>
                {julieReadiness.hasPersonalLock ? 'נעול ✓' : 'חסר פירוט'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>4. כללי ידע קבועים מוצמדים ({knowledgeItems.length}/4)</span>
              <span className={julieReadiness.hasPinnedRules ? 'font-bold text-[#15803D]' : 'font-bold text-[#B45309]'}>
                {julieReadiness.hasPinnedRules ? 'מוכן ✓' : 'להשלמה'}
              </span>
            </div>
          </div>

          {julieReadiness.score < 100 && onReconcileJulie && (
            <button
              type="button"
              disabled={isReconcilingJulie}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsReconcilingJulie(true);
                void onReconcileJulie().finally(() => setIsReconcilingJulie(false));
              }}
              className="mt-3 inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#075E54] px-3 py-2 text-xs font-bold text-white hover:bg-[#064e46] disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>
                {isReconcilingJulie
                  ? 'מאחד @lid, משלים פרטים וסוגר פניות...'
                  : julieReadiness.hasOpenInquiry && julieReadiness.hasLidUnified && julieReadiness.hasPersonalLock
                    ? 'סגור פנייה / אישור משימה (100/100)'
                    : 'סגור פנייה / אישור משימה (איחוד @lid וסגירה ל-100/100)'}
              </span>
            </button>
          )}
        </div>
      )}

      {/* 6 Sub-Tabs Strip (Guarded by parent onChangeTab) */}
      <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-1">
        {CARD_TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onChangeTab(tab.id);
              }}
              className={`min-h-10 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'border-[#075E54] bg-[#075E54] text-white'
                  : 'border-[#CBD5E1] bg-white text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              {tab.label}
              {tab.id === 'knowledge' && knowledgeItems.length > 0 ? ` (${knowledgeItems.length})` : ''}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Identity */}
      {activeTab === 'identity' && (
        <div className="flex flex-col gap-3 rounded-2xl border border-[#CBD5E1] bg-white p-4">
          {isHarelBlocked && (
            <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-[#B91C1C]">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>חוק ברזל נעול: מספר הראל וקבוצות חסומים תמיד למענה אוטומטי.</span>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-semibold text-[#475569]">שם תצוגה</label>
            <input
              type="text"
              value={draft.identity.displayName}
              onChange={(e) =>
                updateDraft((prev) => ({
                  ...prev,
                  identity: {...prev.identity, displayName: e.target.value},
                }))
              }
              className="min-h-12 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-base text-[#0F172A] focus:border-[#075E54] focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[#475569]">
              לינק לתמונת פרופיל (URL ישיר / Google Drive)
            </label>
            <div className="flex items-center gap-2.5">
              <ContactAvatar
                name={draft.identity.displayName || formatDisplayPhone(draft.phoneKey)}
                avatarUrl={draft.identity.avatarUrl}
                sizeClass="h-12 w-12 text-base"
              />
              <input
                type="url"
                dir="ltr"
                value={draft.identity.avatarUrl || ''}
                onChange={(e) =>
                  updateDraft((prev) => ({
                    ...prev,
                    identity: {...prev.identity, avatarUrl: e.target.value},
                  }))
                }
                placeholder="https://... או קישור Google Drive"
                className="min-h-12 flex-1 rounded-xl border border-[#CBD5E1] bg-white px-3 text-left text-sm text-[#0F172A] focus:border-[#075E54] focus:outline-none"
              />
              {draft.identity.avatarUrl && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    updateDraft((prev) => ({
                      ...prev,
                      identity: {...prev.identity, avatarUrl: ''},
                    }));
                  }}
                  aria-label="הסר תמונת פרופיל"
                  className="inline-flex h-12 shrink-0 items-center justify-center rounded-xl border border-[#CBD5E1] bg-white px-3 text-xs font-semibold text-[#B91C1C] hover:bg-red-50"
                >
                  הסר
                </button>
              )}
            </div>
            {avatarInputInvalid && (
              <p className="mt-1 text-xs font-medium text-[#B91C1C]">
                קישור לא תקין — חייב להתחיל ב-https://, http:// או / (עד 1024 תווים).
              </p>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[#475569]">
              סיווג איש קשר
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  {id: 'business', label: 'לקוח / עסקי'},
                  {id: 'friend', label: 'חבר'},
                  {id: 'family', label: 'משפחה'},
                  {id: 'blocked', label: 'חסום למענה'},
                ] as const
              ).map((opt) => {
                const selected = draft.identity.role === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={isHarelBlocked && opt.id !== 'blocked'}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const nextRole: ContactRole = opt.id;
                      updateDraft((prev) => ({
                        ...prev,
                        identity: {
                          ...prev.identity,
                          role: nextRole,
                          isMom: nextRole === 'family' ? prev.identity.isMom : false,
                          isFriend: nextRole === 'friend',
                          tier:
                            nextRole === 'family'
                              ? 'FAMILY_CORE'
                              : nextRole === 'friend'
                                ? 'PERSONAL_FRIENDS'
                                : 'BUSINESS',
                        },
                      }));
                    }}
                    className={`min-h-11 rounded-xl border px-3 text-xs font-semibold transition-colors disabled:opacity-50 ${
                      selected
                        ? 'border-[#075E54] bg-[#075E54] text-white'
                        : 'border-[#CBD5E1] bg-white text-[#475569]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-3">
            <p className="text-xs font-semibold text-[#475569]">מזהים ו-@lid מקושרים לכרטיס</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5" dir="ltr">
              {Array.from(
                new Set([
                  draft.phoneKey,
                  ...(isJulieCard ? JULIE_ALL_IDENTIFIERS : []),
                  ...(draft.rawIdentifiers || []),
                ]),
              )
                .slice(0, 8)
                .map((idVal) => (
                  <span
                    key={idVal}
                    className="rounded-md border border-[#CBD5E1] bg-white px-2 py-0.5 font-mono text-[11px] text-[#0F172A]"
                  >
                    {idVal}
                  </span>
                ))}
            </div>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-[#CBD5E1] bg-[#F4F6F8] p-3">
            <div>
              <p className="text-sm font-semibold text-[#0F172A]">מענה אוטומטי מנועה</p>
              <p className="text-xs text-[#475569]">
                {draft.conversation_state.isMuted
                  ? 'מושהה כרגע — ראמי מטפל ידנית'
                  : 'פעיל — נועה משיבה לפי הכללים'}
              </p>
            </div>
            <button
              type="button"
              disabled={isHarelBlocked}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                updateDraft((prev) => ({
                  ...prev,
                  conversation_state: {
                    ...prev.conversation_state,
                    isMuted: !prev.conversation_state.isMuted,
                  },
                }));
              }}
              className={`min-h-11 rounded-xl px-4 text-xs font-bold text-white transition-colors disabled:opacity-50 ${
                draft.conversation_state.isMuted ? 'bg-[#B45309]' : 'bg-[#15803D]'
              }`}
            >
              {draft.conversation_state.isMuted ? 'מושהה' : 'פעיל'}
            </button>
          </div>
        </div>
      )}

      {/* Tab 2: Business Context */}
      {activeTab === 'business' && (
        <div className="flex flex-col gap-3 rounded-2xl border border-[#CBD5E1] bg-white p-4">
          {isPersonalOnly ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-5 text-center">
              <Lock className="h-6 w-6 text-[#B45309]" aria-hidden="true" />
              <p className="text-sm font-bold text-[#0F172A]">הפרדת הקשרים פעילה</p>
              <p className="text-xs leading-relaxed text-[#475569]">
                איש קשר זה מסווג כמשפחה/חבר. נתונים עסקיים חסומים לחלוטין כדי למנוע ערבוב בין שיחות פרטיות להזמנות ח. סבן.
              </p>
            </div>
          ) : (
            <>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#475569]">
                  שם חברה / קבלן
                </label>
                <input
                  type="text"
                  value={draft.business_context.companyName}
                  onChange={(e) =>
                    updateDraft((prev) => ({
                      ...prev,
                      business_context: {...prev.business_context, companyName: e.target.value},
                    }))
                  }
                  placeholder="למשל: אבי כהן בנייה בע״מ"
                  className="min-h-12 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-base text-[#0F172A] focus:border-[#075E54] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#475569]">
                    מספר לקוח
                  </label>
                  <input
                    type="text"
                    value={draft.business_context.customerNo}
                    onChange={(e) =>
                      updateDraft((prev) => ({
                        ...prev,
                        business_context: {...prev.business_context, customerNo: e.target.value},
                      }))
                    }
                    placeholder="למשל: 4481"
                    className="min-h-12 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-base text-[#0F172A] focus:border-[#075E54] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#475569]">
                    סניף מועדף
                  </label>
                  <input
                    type="text"
                    value={draft.business_context.preferredBranch}
                    onChange={(e) =>
                      updateDraft((prev) => ({
                        ...prev,
                        business_context: {
                          ...prev.business_context,
                          preferredBranch: e.target.value,
                        },
                      }))
                    }
                    placeholder="התעש / הטווס"
                    className="min-h-12 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-base text-[#0F172A] focus:border-[#075E54] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[#475569]">
                  פריקה מועדפת
                </label>
                <input
                  type="text"
                  value={draft.business_context.defaultUnloading}
                  onChange={(e) =>
                    updateDraft((prev) => ({
                      ...prev,
                      business_context: {
                        ...prev.business_context,
                        defaultUnloading: e.target.value,
                      },
                    }))
                  }
                  placeholder="מנוף / רמפה / הידראולי"
                  className="min-h-12 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-base text-[#0F172A] focus:border-[#075E54] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[#475569]">
                  אתרי בנייה קבועים (שורה לכל אתר)
                </label>
                <textarea
                  rows={3}
                  value={sitesText}
                  onChange={(e) => {
                    setSitesText(e.target.value);
                    onDirtyChange(true);
                  }}
                  placeholder="רעננה הרב קוק 18&#10;הוד השרון סוקולוב 40"
                  className="w-full rounded-xl border border-[#CBD5E1] bg-white p-3 text-base text-[#0F172A] focus:border-[#075E54] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[#475569]">
                  הזמנות פתוחות / הערה לוגיסטית
                </label>
                <textarea
                  rows={2}
                  value={draft.business_context.openOrdersSummary}
                  onChange={(e) =>
                    updateDraft((prev) => ({
                      ...prev,
                      business_context: {
                        ...prev.business_context,
                        openOrdersSummary: e.target.value,
                      },
                    }))
                  }
                  placeholder="סטטוס אספקה פתוח..."
                  className="w-full rounded-xl border border-[#CBD5E1] bg-white p-3 text-base text-[#0F172A] focus:border-[#075E54] focus:outline-none"
                />
              </div>

              {orderMonitors.length > 0 && (
                <div className="border-t border-slate-100 pt-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-[#0F172A]">
                      ניטור הזמנות וקומקס ללקוח ({orderMonitors.length})
                    </h3>
                    {onOpenOrderMonitoringTab && (
                      <button
                        type="button"
                        onClick={onOpenOrderMonitoringTab}
                        className="text-xs font-bold text-[#075E54] underline"
                      >
                        למסך הניטור המלא
                      </button>
                    )}
                  </div>
                  <div className="flex flex-col gap-2">
                    {orderMonitors.slice(0, 4).map((m) => (
                      <div
                        key={m.id}
                        className="rounded-xl border border-[#CBD5E1] bg-[#F4F6F8] p-2.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-[#0F172A]">
                            {getOrderMonitorStatusLabel(m.status)}
                          </span>
                          <span className="font-mono text-[11px] text-[#475569] tabular-nums">
                            {m.comaxOrderNumber
                              ? `קומקס #${m.comaxOrderNumber}`
                              : m.localTimeIL}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-[#475569]">
                          מאומתים: {m.verifiedItems.length} · לבדיקה:{' '}
                          {m.unrecognizedItems.filter((u) => u.status !== 'matched').length}
                        </p>
                        {m.status !== 'comax_recorded' && onRecordComaxOrder && (
                          <div className="mt-2 flex items-center gap-1.5">
                            <input
                              type="text"
                              dir="ltr"
                              value={comaxDraftById[m.id] || ''}
                              onChange={(e) =>
                                setComaxDraftById((prev) => ({
                                  ...prev,
                                  [m.id]: e.target.value,
                                }))
                              }
                              placeholder="מס׳ קומקס (621041)"
                              className="min-h-9 flex-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 font-mono text-xs text-[#0F172A] tabular-nums"
                            />
                            <button
                              type="button"
                              disabled={!String(comaxDraftById[m.id] || '').trim()}
                              onClick={() => {
                                const num = (comaxDraftById[m.id] || '').trim();
                                if (!num) return;
                                void onRecordComaxOrder(m, num).then(() => {
                                  setComaxDraftById((prev) => ({...prev, [m.id]: ''}));
                                });
                              }}
                              className="min-h-9 rounded-lg bg-[#075E54] px-2.5 text-[11px] font-bold text-white disabled:opacity-50 whitespace-nowrap"
                            >
                              תעד קומקס
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Tab 3: Personal Context */}
      {activeTab === 'personal' && (
        <div className="flex flex-col gap-3 rounded-2xl border border-[#CBD5E1] bg-white p-4">
          {!isPersonalOnly ? (
            <div className="rounded-xl border border-[#CBD5E1] bg-[#F4F6F8] p-4 text-xs leading-relaxed text-[#475569]">
              איש קשר זה מסווג כעסקי. כדי להזין הקשר אישי או משפחתי, סווג אותו כ״חבר״ או ״משפחה״ בלשונית ״זהות״.
            </div>
          ) : (
            <>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#475569]">
                  קשר והערות אישיות
                </label>
                <textarea
                  rows={3}
                  value={draft.personal_context.relationshipNotes}
                  onChange={(e) =>
                    updateDraft((prev) => ({
                      ...prev,
                      personal_context: {
                        ...prev.personal_context,
                        relationshipNotes: e.target.value,
                      },
                    }))
                  }
                  placeholder="פרטי היכרות והקשר משפחתי..."
                  className="w-full rounded-xl border border-[#CBD5E1] bg-white p-3 text-base text-[#0F172A] focus:border-[#075E54] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#475569]">
                  העדפות קבועות
                </label>
                <textarea
                  rows={2}
                  value={draft.personal_context.preferences}
                  onChange={(e) =>
                    updateDraft((prev) => ({
                      ...prev,
                      personal_context: {...prev.personal_context, preferences: e.target.value},
                    }))
                  }
                  placeholder="דברים שחשוב לזכור..."
                  className="w-full rounded-xl border border-[#CBD5E1] bg-white p-3 text-base text-[#0F172A] focus:border-[#075E54] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#475569]">
                  סגנון וטון מענה לנועה
                </label>
                <input
                  type="text"
                  value={draft.personal_context.toneRules}
                  onChange={(e) =>
                    updateDraft((prev) => ({
                      ...prev,
                      personal_context: {...prev.personal_context, toneRules: e.target.value},
                    }))
                  }
                  placeholder="חם, מכבד, קצר בלי תפריטי חומרי בניין"
                  className="min-h-12 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-base text-[#0F172A] focus:border-[#075E54] focus:outline-none"
                />
              </div>
            </>
          )}
        </div>
      )}

      {/* Tab 4: Conversation Memory */}
      {activeTab === 'memory' && (
        <div className="flex flex-col gap-3 rounded-2xl border border-[#CBD5E1] bg-white p-4">
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#475569]">שלב שיחה</label>
              <input
                type="text"
                value={draft.conversation_state.stage}
                onChange={(e) =>
                  updateDraft((prev) => ({
                    ...prev,
                    conversation_state: {...prev.conversation_state, stage: e.target.value},
                  }))
                }
                className="min-h-12 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-base text-[#0F172A] focus:border-[#075E54] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#475569]">כוונה אחרונה</label>
              <input
                type="text"
                value={draft.conversation_state.lastIntent}
                onChange={(e) =>
                  updateDraft((prev) => ({
                    ...prev,
                    conversation_state: {...prev.conversation_state, lastIntent: e.target.value},
                  }))
                }
                className="min-h-12 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-base text-[#0F172A] focus:border-[#075E54] focus:outline-none"
              />
            </div>
          </div>

          <div className="border-t border-[#CBD5E1] pt-3">
            <h3 className="text-xs font-bold text-[#0F172A]">
              פניות אחרונות ({draft.recent_turns.length})
            </h3>
            {draft.recent_turns.length === 0 ? (
              <p className="mt-2 text-xs text-[#475569]">טרם נרשמו תורות שיחה בכרטיס זה.</p>
            ) : (
              <div className="mt-2 flex flex-col gap-2">
                {draft.recent_turns.slice(-8).map((turn, idx) => (
                  <div
                    key={`${turn.timestamp}_${idx}`}
                    className={`rounded-xl border p-2.5 text-xs ${
                      turn.role === 'assistant'
                        ? 'border-emerald-200 bg-emerald-50/70 text-[#0F172A]'
                        : 'border-[#CBD5E1] bg-[#F4F6F8] text-[#0F172A]'
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between text-[11px] font-semibold text-[#475569]">
                      <span>{turn.role === 'assistant' ? 'נועה AI' : draft.identity.displayName}</span>
                      <span>{turn.timestamp ? turn.timestamp.slice(11, 16) : ''}</span>
                    </div>
                    <p className="whitespace-pre-line leading-relaxed">{turn.text}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 5: Accumulated Knowledge */}
      {activeTab === 'knowledge' && (
        <div className="flex flex-col gap-3">
          {/* Add Rule Card */}
          <div className="flex flex-col gap-2.5 rounded-2xl border border-[#CBD5E1] bg-white p-4">
            <h3 className="text-sm font-bold text-[#0F172A]">הוספת כלל ידע קבוע</h3>

            <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
              {KNOWLEDGE_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setNewRuleCategory(cat.id);
                  }}
                  className={`min-h-9 rounded-lg border px-2.5 text-xs font-semibold whitespace-nowrap shrink-0 ${
                    newRuleCategory === cat.id
                      ? 'border-[#075E54] bg-[#075E54] text-white'
                      : 'border-[#CBD5E1] bg-white text-[#475569]'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            <input
              type="text"
              value={newRuleTitle}
              onChange={(e) => setNewRuleTitle(e.target.value)}
              placeholder="כותרת קצרה (למשל: פורק רק אחרי 08:30 במנוף)"
              className="min-h-12 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-base text-[#0F172A] focus:border-[#075E54] focus:outline-none"
            />
            <textarea
              rows={2}
              value={newRuleContent}
              onChange={(e) => setNewRuleContent(e.target.value)}
              placeholder="פרט את ההנחיה שנועה חייבת ליישם עבור איש קשר זה..."
              className="w-full rounded-xl border border-[#CBD5E1] bg-white p-3 text-base text-[#0F172A] focus:border-[#075E54] focus:outline-none"
            />
            <button
              type="button"
              disabled={isSavingRule || !newRuleTitle.trim() || !newRuleContent.trim()}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                void handleAddKnowledge();
              }}
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#075E54] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#064e46] disabled:opacity-50"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{isSavingRule ? 'שומר במכשיר ובענן...' : 'הוסף לידע הקבוע'}</span>
            </button>

            {onOpenInRamiRoom && (
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onOpenInRamiRoom(draft.phoneKey);
                }}
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#075E54] bg-white px-4 py-2 text-xs font-bold text-[#075E54] hover:bg-emerald-50"
              >
                <MessageSquare className="h-4 w-4" aria-hidden="true" />
                <span>פתח בחדר עבודה ראמי (עדכון/שאילתת ידע מורחבת)</span>
              </button>
            )}
          </div>

          {/* Existing Knowledge Items */}
          {knowledgeItems.length === 0 ? (
            <div className="rounded-2xl border border-[#CBD5E1] bg-white p-5 text-center text-xs text-[#475569]">
              אין עדיין פריטי ידע שמורים לאיש קשר זה. הוסף כאן או לחץ ״שמור כידע קבוע״ בסימולטור.
            </div>
          ) : (
            knowledgeItems.map((item) => (
              <div
                key={item.id}
                className="flex flex-col gap-2 rounded-2xl border border-[#CBD5E1] bg-white p-3.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#0F172A]">{item.title}</p>
                    <p className="text-[11px] font-medium text-[#475569]">
                      {KNOWLEDGE_CATEGORIES.find((c) => c.id === item.category)?.label || 'כללי'} ·{' '}
                      {item.source === 'simulator' ? 'מהסימולטור' : 'ידני'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        void onSaveKnowledgeItem({...item, pinned: !item.pinned, updatedAtMs: Date.now()});
                      }}
                      aria-label={item.pinned ? 'בטל נעיצה' : 'נעץ למעלה'}
                      className={`inline-flex h-10 w-10 items-center justify-center rounded-xl border ${
                        item.pinned
                          ? 'border-[#075E54] bg-emerald-50 text-[#075E54]'
                          : 'border-[#CBD5E1] bg-white text-[#475569]'
                      }`}
                    >
                      <Pin className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        void onDeleteKnowledgeItem(item.id);
                      }}
                      aria-label="מחק פריט ידע"
                      className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#CBD5E1] bg-white text-[#B91C1C] hover:bg-red-50"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
                <p className="text-sm leading-relaxed text-[#475569]">{item.content}</p>
              </div>
            ))
          )}
        </div>
      )}

      {/* Tab 6: Quick Actions */}
      {activeTab === 'actions' && (
        <div className="flex flex-col gap-2.5 rounded-2xl border border-[#CBD5E1] bg-white p-4">
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onOpenInSimulator();
            }}
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#075E54] px-4 py-3 text-sm font-semibold text-white"
          >
            <Bot className="h-4 w-4" aria-hidden="true" />
            <span>בדוק איש קשר בסימולטור</span>
          </button>

          {onOpenInRamiRoom && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onOpenInRamiRoom(draft.phoneKey);
              }}
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-[#075E54] bg-emerald-50 px-4 py-3 text-sm font-bold text-[#075E54] hover:bg-emerald-100"
            >
              <MessageSquare className="h-4 w-4" aria-hidden="true" />
              <span>נהל בחדר עבודה ראמי</span>
            </button>
          )}

          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void onCreateHandoffReminder();
            }}
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-[#CBD5E1] bg-white px-4 py-3 text-sm font-semibold text-[#0F172A] hover:bg-slate-50"
          >
            <ShieldAlert className="h-4 w-4 text-[#B45309]" aria-hidden="true" />
            <span>פתח פניית חזרה לראמי</span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void handleSaveCardClick();
            }}
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-[#CBD5E1] bg-white px-4 py-3 text-sm font-semibold text-[#075E54] hover:bg-slate-50"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>אמת ושמור כרטיס לענן עכשיו</span>
          </button>

          {onOpenOrderMonitoringTab && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onOpenOrderMonitoringTab();
              }}
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-[#075E54] bg-white px-4 py-3 text-sm font-semibold text-[#075E54] hover:bg-emerald-50"
            >
              <span>פתח ניטור הזמנות וקומקס ({orderMonitors.length})</span>
            </button>
          )}

          {orderMonitors[0] &&
            orderMonitors[0].status === 'pending_rami_approval' &&
            onApproveOrderMonitor && (
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  void onApproveOrderMonitor(orderMonitors[0]);
                }}
                className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-amber-600 px-4 py-3 text-sm font-bold text-white hover:bg-amber-700"
              >
                <span>אישור משימה לקומקס ({orderMonitors[0].localTimeIL})</span>
              </button>
            )}

          {orderMonitors[0] && onOpenOrderInquiry && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                void onOpenOrderInquiry(orderMonitors[0]);
              }}
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold text-[#B45309] hover:bg-amber-100"
            >
              <span>התראה מחודשת לראמי על הזמנה פתוחה</span>
            </button>
          )}
        </div>
      )}

      {/* Sticky Save Bar Above BottomNav */}
      <div className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-30 border-t border-[#CBD5E1] bg-white/95 px-3 py-2.5 backdrop-blur">
        <div className="mx-auto flex max-w-xl items-center justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium">
            {syncStep === 'synced' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#15803D]" aria-hidden="true" />
            ) : syncStep === 'queued_offline' ? (
              <CloudOff className="h-4 w-4 shrink-0 text-[#B45309]" aria-hidden="true" />
            ) : (
              <RefreshCw
                className={`h-4 w-4 shrink-0 ${
                  syncStep === 'saving_local' || syncStep === 'uploading_cloud'
                    ? 'animate-spin text-[#075E54]'
                    : 'text-[#475569]'
                }`}
                aria-hidden="true"
              />
            )}
            <span className="truncate text-[#0F172A]">
              {statusMessage ||
                (isDirty
                  ? 'יש שינויים שלא נשמרו — שמור כדי להמשיך'
                  : 'הכרטיס מסונכרן')}
            </span>
          </div>

          <button
            type="button"
            disabled={syncStep === 'saving_local' || syncStep === 'uploading_cloud'}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void handleSaveCardClick();
            }}
            className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-bold text-white transition-colors whitespace-nowrap ${
              isDirty ? 'bg-[#075E54] hover:bg-[#064e46]' : 'bg-[#128C7E]'
            }`}
          >
            <Save className="h-4 w-4" aria-hidden="true" />
            <span>שמור עכשיו</span>
          </button>
        </div>
      </div>
    </div>
  );
};
