import {Camera, ImagePlus, Plus, Search, ShieldAlert, Trash2, UserPlus, X} from 'lucide-react';
import React, {useMemo, useState} from 'react';
import {ContactTypeFilter} from '../../types/knowledgeHub';
import {WhatsappContactMemory} from '../../types/noaWorkspace';
import {
  formatDisplayPhone,
  isHarelContactKey,
  isValidAvatarUrlInput,
  normalizePhoneKey,
  sanitizeContactAvatarUrl,
} from '../../services/firestoreWorkspace';
import {NoaRoutingConfig} from '../../types/noaServer';
import {ContactAvatar} from '../ContactAvatar';

interface ContactsScreenProps {
  contacts: WhatsappContactMemory[];
  selectedPhoneKey: string;
  pendingPhoneKeys: Set<string>;
  routingConfig: NoaRoutingConfig;
  onSelectContact: (phoneKey: string) => void;
  onCreateContact: (payload: {
    displayName: string;
    phone: string;
    role: 'business' | 'family' | 'friend';
    companyName?: string;
    notes?: string;
    avatarUrl?: string;
  }) => Promise<{ok: boolean; message: string}>;
  onUpdateContactAvatar: (
    phoneKey: string,
    avatarUrl: string,
  ) => Promise<{ok: boolean; message: string}>;
}

const FILTER_OPTIONS: Array<{id: ContactTypeFilter; label: string}> = [
  {id: 'all', label: 'הכל'},
  {id: 'business', label: 'עסקי'},
  {id: 'friend', label: 'חבר'},
  {id: 'family', label: 'משפחה'},
  {id: 'pending', label: 'ממתינים'},
];

function getRoleLabel(contact: WhatsappContactMemory, isHarel: boolean): string {
  if (isHarel || contact.identity.role === 'blocked') return 'חסום';
  if (contact.identity.isMom || contact.identity.role === 'family') return 'משפחה';
  if (contact.identity.isFriend || contact.identity.role === 'friend') return 'חבר';
  if (contact.identity.role === 'owner') return 'בעלים';
  return 'עסקי';
}

function getStageLabel(stage: string): string {
  switch (stage) {
    case 'PRODUCT_CARD':
      return 'כרטיס מוצר';
    case 'ORDER_CONFIRM':
      return 'אישור הזמנה';
    case 'DELIVERY_TRACKING':
      return 'מעקב הובלה';
    case 'HANDOFF_RAMI':
      return 'ממתין לראמי';
    case 'PERSONAL':
      return 'שיחה אישית';
    case 'BLOCKED':
      return 'חסום ברזל';
    default:
      return stage || 'ראשי';
  }
}

function formatShortTime(ts?: string | number): string {
  if (!ts) return 'עכשיו';
  const d = typeof ts === 'number' ? new Date(ts) : new Date(ts);
  if (Number.isNaN(d.getTime())) return 'עכשיו';
  return d.toLocaleTimeString('he-IL', {hour: '2-digit', minute: '2-digit'});
}

export const ContactsScreen: React.FC<ContactsScreenProps> = ({
  contacts,
  selectedPhoneKey,
  pendingPhoneKeys,
  routingConfig,
  onSelectContact,
  onCreateContact,
  onUpdateContactAvatar,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<ContactTypeFilter>('all');
  const [createOpen, setCreateOpen] = useState(false);

  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newRole, setNewRole] = useState<'business' | 'family' | 'friend'>('business');
  const [newCompany, setNewCompany] = useState('');
  const [newAvatarUrl, setNewAvatarUrl] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [avatarModalContact, setAvatarModalContact] = useState<WhatsappContactMemory | null>(null);
  const [avatarInput, setAvatarInput] = useState('');
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [isSavingAvatar, setIsSavingAvatar] = useState(false);

  const filteredContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return contacts.filter((c) => {
      const isPending = pendingPhoneKeys.has(c.phoneKey);
      const isFam = c.identity.isMom || c.identity.role === 'family';
      const isFriend = c.identity.isFriend || c.identity.role === 'friend';
      const isBiz = !isFam && !isFriend;

      if (filter === 'business' && !isBiz) return false;
      if (filter === 'family' && !isFam) return false;
      if (filter === 'friend' && !isFriend) return false;
      if (filter === 'pending' && !isPending && c.conversation_state.stage !== 'HANDOFF_RAMI') {
        return false;
      }

      if (!q) return true;
      const haystack = [
        c.identity.displayName,
        c.phoneKey,
        formatDisplayPhone(c.phoneKey),
        ...(c.rawIdentifiers || []),
        ...(c.identity.rawIdentifiers || []),
        c.business_context.companyName,
        c.business_context.customerNo,
        ...(c.business_context.sites || []),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [contacts, filter, pendingPhoneKeys, searchQuery]);

  const handleSubmitNew = async () => {
    setCreateError(null);
    const cleanPhone = normalizePhoneKey(newPhone);
    if (!newName.trim()) {
      setCreateError('יש להזין שם איש קשר');
      return;
    }
    if (!cleanPhone) {
      setCreateError('יש להזין מספר טלפון תקין (למשל 050-1234567)');
      return;
    }
    if (newAvatarUrl.trim() && !isValidAvatarUrlInput(newAvatarUrl)) {
      setCreateError('קישור התמונה חייב להתחיל ב-https:// או http:// (או נתיב /)');
      return;
    }

    setIsCreating(true);
    const result = await onCreateContact({
      displayName: newName.trim(),
      phone: cleanPhone,
      role: newRole,
      companyName: newRole === 'business' ? newCompany.trim() : '',
      notes: newNotes.trim(),
      avatarUrl: sanitizeContactAvatarUrl(newAvatarUrl),
    });
    setIsCreating(false);

    if (!result.ok) {
      setCreateError(result.message);
      return;
    }

    setNewName('');
    setNewPhone('');
    setNewCompany('');
    setNewAvatarUrl('');
    setNewNotes('');
    setCreateOpen(false);
  };

  const openAvatarEditor = (contact: WhatsappContactMemory) => {
    setAvatarModalContact(contact);
    setAvatarInput(contact.identity.avatarUrl || '');
    setAvatarError(null);
  };

  const handleSaveAvatar = async (overrideUrl?: string) => {
    if (!avatarModalContact) return;
    const raw = overrideUrl !== undefined ? overrideUrl : avatarInput;
    if (raw.trim() && !isValidAvatarUrlInput(raw)) {
      setAvatarError('קישור לא תקין — הזן לינק המתחיל ב-https://, http:// או / (עד 1024 תווים)');
      return;
    }
    setAvatarError(null);
    setIsSavingAvatar(true);
    const sanitized = sanitizeContactAvatarUrl(raw);
    const result = await onUpdateContactAvatar(avatarModalContact.phoneKey, sanitized);
    setIsSavingAvatar(false);
    if (!result.ok) {
      setAvatarError(result.message || 'שמירת תמונת הפרופיל נכשלה');
      return;
    }
    setAvatarModalContact(null);
  };

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-3 px-3 pb-24 pt-3">
      {/* Header + Add CTA */}
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-[#0F172A]">אנשי קשר</h1>
          <p className="text-xs text-[#475569] tabular-nums">
            {filteredContacts.length} מתוך {contacts.length} אנשי קשר שמורים
          </p>
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setCreateError(null);
            setCreateOpen(true);
          }}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[#075E54] px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#064e46] whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>איש קשר חדש</span>
        </button>
      </div>

      {/* Search Box (16px to prevent Android auto-zoom) */}
      <div className="relative">
        <Search
          className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#475569]"
          aria-hidden="true"
        />
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="חפש שם, טלפון, חברה או אתר..."
          className="min-h-12 w-full rounded-xl border border-[#CBD5E1] bg-white pr-10 pl-3 text-base text-[#0F172A] placeholder:text-[#475569] focus:border-[#075E54] focus:outline-none"
        />
      </div>

      {/* Segmented Filter Row */}
      <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
        {FILTER_OPTIONS.map((item) => {
          const active = filter === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setFilter(item.id);
              }}
              className={`min-h-10 rounded-xl border px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'border-[#075E54] bg-[#075E54] text-white'
                  : 'border-[#CBD5E1] bg-white text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Contact Cards List */}
      {filteredContacts.length === 0 ? (
        <div className="rounded-2xl border border-[#CBD5E1] bg-white p-6 text-center">
          <p className="text-sm font-semibold text-[#0F172A]">לא נמצאו אנשי קשר תואמים</p>
          <p className="mt-1 text-xs text-[#475569]">
            הוסף איש קשר חדש או נקה את שדה החיפוש כדי לראות את כל הרשימה.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {filteredContacts.map((contact) => {
            const isSelected = contact.phoneKey === selectedPhoneKey;
            const isHarel =
              contact.identity.isHarel || isHarelContactKey(contact.phoneKey, routingConfig);
            const isPending = pendingPhoneKeys.has(contact.phoneKey);
            const roleLabel = getRoleLabel(contact, isHarel);
            const stageLabel = getStageLabel(contact.conversation_state.stage);
            const lastSeenLabel = formatShortTime(
              contact.conversation_state.lastSeenAt || contact.updatedAtMs,
            );
            const syncText = isPending ? 'ממתין לסנכרון' : 'מסונכרן';

            const displayName =
              contact.identity.displayName || formatDisplayPhone(contact.phoneKey);
            const hasAvatar = Boolean(sanitizeContactAvatarUrl(contact.identity.avatarUrl));

            return (
              <div
                key={contact.phoneKey}
                className={`flex w-full items-center gap-2.5 rounded-2xl border bg-white p-3 transition-colors ${
                  isSelected
                    ? 'border-[#075E54] ring-1 ring-[#075E54]'
                    : 'border-[#CBD5E1] hover:border-slate-400'
                }`}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    openAvatarEditor(contact);
                  }}
                  title={hasAvatar ? 'עדכון תמונת פרופיל מלינק' : 'הוספת תמונת פרופיל מלינק'}
                  aria-label={`ערוך תמונת פרופיל של ${displayName}`}
                  className="group relative shrink-0 rounded-full focus:outline-none focus:ring-2 focus:ring-[#075E54]"
                >
                  <ContactAvatar
                    name={displayName}
                    avatarUrl={contact.identity.avatarUrl}
                    sizeClass="h-12 w-12 text-base"
                  />
                  <span className="absolute -bottom-0.5 -left-0.5 inline-flex h-5 w-5 items-center justify-center rounded-full border border-white bg-[#075E54] text-white shadow-sm transition-transform group-hover:scale-105">
                    <Camera className="h-2.5 w-2.5" aria-hidden="true" />
                  </span>
                </button>

                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onSelectContact(contact.phoneKey);
                  }}
                  className="flex min-w-0 flex-1 flex-col gap-1 text-right focus:outline-none"
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-base font-bold text-[#0F172A]">
                        {displayName}
                      </span>
                      {isHarel && (
                        <ShieldAlert className="h-4 w-4 shrink-0 text-[#B91C1C]" aria-hidden="true" />
                      )}
                    </div>
                    <span
                      className="shrink-0 font-mono text-xs font-medium text-[#475569] tabular-nums"
                      dir="ltr"
                    >
                      {formatDisplayPhone(contact.phoneKey)}
                    </span>
                  </div>

                  {contact.business_context.companyName && roleLabel === 'עסקי' && (
                    <p className="truncate text-xs font-medium text-[#475569]">
                      {contact.business_context.companyName}
                    </p>
                  )}

                  {(() => {
                    const linkedLid = (contact.rawIdentifiers || []).find((id) =>
                      id.toLowerCase().endsWith('@lid'),
                    );
                    if (!linkedLid || contact.phoneKey.startsWith('lid_')) return null;
                    return (
                      <p className="truncate font-mono text-[11px] text-[#64748B]" dir="ltr">
                        {linkedLid}
                      </p>
                    );
                  })()}

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#475569]">
                    <span className="font-medium">
                      {roleLabel} · {stageLabel} · {lastSeenLabel}
                    </span>
                    <span
                      className={`font-semibold ${
                        isPending ? 'text-[#B45309]' : 'text-[#15803D]'
                      }`}
                    >
                      {syncText}
                    </span>
                  </div>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* New Contact Modal (Mobile Bottom Sheet) */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-3 sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-contact-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#CBD5E1] bg-white p-5 shadow-xl pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <UserPlus className="h-5 w-5 text-[#075E54]" aria-hidden="true" />
                <h2 id="new-contact-title" className="text-base font-bold text-[#0F172A]">
                  הוספת איש קשר חדש
                </h2>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setCreateOpen(false);
                }}
                aria-label="סגור"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-[#475569] hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 flex flex-col gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#475569]">
                  שם מלא / כינוי
                </label>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="למשל: אבי כהן קבלן"
                  className="min-h-12 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-base text-[#0F172A] focus:border-[#075E54] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[#475569]">
                  טלפון נייד
                </label>
                <input
                  type="tel"
                  dir="ltr"
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  placeholder="0501234567"
                  className="min-h-12 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-left font-mono text-base text-[#0F172A] focus:border-[#075E54] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[#475569]">
                  סוג איש קשר (הפרדת הקשרים)
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      {id: 'business', label: 'עסקי'},
                      {id: 'friend', label: 'חבר'},
                      {id: 'family', label: 'משפחה'},
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setNewRole(opt.id);
                      }}
                      className={`min-h-11 rounded-xl border text-xs font-semibold transition-colors ${
                        newRole === opt.id
                          ? 'border-[#075E54] bg-[#075E54] text-white'
                          : 'border-[#CBD5E1] bg-white text-[#475569]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {newRole === 'business' && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#475569]">
                    חברה / שם עסק (אופציונלי)
                  </label>
                  <input
                    type="text"
                    value={newCompany}
                    onChange={(e) => setNewCompany(e.target.value)}
                    placeholder="למשל: אבי בנייה ואיטום"
                    className="min-h-12 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-base text-[#0F172A] focus:border-[#075E54] focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-[#475569]">
                  לינק לתמונת פרופיל (אופציונלי)
                </label>
                <div className="flex items-center gap-2.5">
                  <ContactAvatar
                    name={newName || newPhone || '?'}
                    avatarUrl={newAvatarUrl}
                    sizeClass="h-12 w-12 text-base"
                  />
                  <input
                    type="url"
                    dir="ltr"
                    value={newAvatarUrl}
                    onChange={(e) => setNewAvatarUrl(e.target.value)}
                    placeholder="https://... או קישור Google Drive"
                    className="min-h-12 flex-1 rounded-xl border border-[#CBD5E1] bg-white px-3 text-left text-sm text-[#0F172A] focus:border-[#075E54] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[#475569]">
                  הערת פתיחה לנועה
                </label>
                <textarea
                  rows={2}
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                  placeholder="פרט חשוב שנועה תזכור מהרגע הראשון..."
                  className="w-full rounded-xl border border-[#CBD5E1] bg-white p-3 text-base text-[#0F172A] focus:border-[#075E54] focus:outline-none"
                />
              </div>

              {createError && (
                <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-[#B91C1C]">
                  {createError}
                </p>
              )}

              <button
                type="button"
                disabled={isCreating}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  void handleSubmitNew();
                }}
                className="mt-1 min-h-12 w-full rounded-xl bg-[#075E54] px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#064e46] disabled:opacity-60"
              >
                {isCreating ? 'שומר במכשיר ובענן...' : 'שמור איש קשר'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Contact Avatar Link Editor Modal */}
      {avatarModalContact && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-3 sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-avatar-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#CBD5E1] bg-white p-5 shadow-xl pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <ImagePlus className="h-5 w-5 text-[#075E54]" aria-hidden="true" />
                <h2 id="edit-avatar-title" className="text-base font-bold text-[#0F172A]">
                  תמונת פרופיל מלינק
                </h2>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setAvatarModalContact(null);
                }}
                aria-label="סגור"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-[#475569] hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 flex flex-col gap-3">
              <div className="flex items-center gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                <ContactAvatar
                  name={
                    avatarModalContact.identity.displayName ||
                    formatDisplayPhone(avatarModalContact.phoneKey)
                  }
                  avatarUrl={avatarInput}
                  sizeClass="h-16 w-16 text-xl"
                />
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-[#0F172A]">
                    {avatarModalContact.identity.displayName ||
                      formatDisplayPhone(avatarModalContact.phoneKey)}
                  </p>
                  <p className="font-mono text-xs text-[#475569]" dir="ltr">
                    {formatDisplayPhone(avatarModalContact.phoneKey)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#64748B]">
                    תצוגה מקדימה · נשמר במאגר המקומי ובענן
                  </p>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[#475569]">
                  כתובת תמונה (URL ישיר או קישור Google Drive)
                </label>
                <input
                  type="url"
                  dir="ltr"
                  value={avatarInput}
                  onChange={(e) => {
                    setAvatarInput(e.target.value);
                    if (avatarError) setAvatarError(null);
                  }}
                  placeholder="https://example.com/photo.jpg"
                  className="min-h-12 w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-left text-sm text-[#0F172A] focus:border-[#075E54] focus:outline-none"
                />
              </div>

              {avatarError && (
                <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-[#B91C1C]">
                  {avatarError}
                </p>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={isSavingAvatar}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    void handleSaveAvatar();
                  }}
                  className="min-h-12 flex-1 rounded-xl bg-[#075E54] px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#064e46] disabled:opacity-60"
                >
                  {isSavingAvatar ? 'שומר במאגר...' : 'שמור תמונה במאגר'}
                </button>

                {(avatarModalContact.identity.avatarUrl || avatarInput.trim()) && (
                  <button
                    type="button"
                    disabled={isSavingAvatar}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setAvatarInput('');
                      if (avatarModalContact.identity.avatarUrl) {
                        void handleSaveAvatar('');
                      }
                    }}
                    className="inline-flex min-h-12 items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 text-xs font-semibold text-[#B91C1C] hover:bg-red-100 disabled:opacity-60"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    <span>הסר</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
