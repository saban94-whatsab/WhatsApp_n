import {
  BellOff,
  Briefcase,
  Calendar,
  Heart,
  Image as ImageIcon,
  MapPin,
  MessageSquare,
  Mic,
  Search,
  ShieldAlert,
} from 'lucide-react';
import React from 'react';
import {UnifiedChatFilter, UnifiedChatSummary} from '../types/noaWorkspace';

interface ConversationListProps {
  chats: UnifiedChatSummary[];
  selectedKey: string;
  onSelect: (key: string) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  filter: UnifiedChatFilter;
  onFilterChange: (filter: UnifiedChatFilter) => void;
  isLoading: boolean;
  counts: {
    all: number;
    business: number;
    personal: number;
    openInquiries: number;
  };
  onSeedDemo?: () => void;
}

const FILTER_OPTIONS: Array<{value: UnifiedChatFilter; label: string}> = [
  {value: 'all', label: 'הכול'},
  {value: 'business', label: 'עסקי'},
  {value: 'personal', label: 'אישי'},
  {value: 'open_inquiries', label: 'פניות פתוחות'},
];

function getInitials(name: string): string {
  const clean = name.trim();
  if (!clean) return '??';
  const parts = clean.split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2);
  return `${parts[0][0] || ''}${parts[1][0] || ''}`;
}

function getStatusMeta(chat: UnifiedChatSummary): {label: string; className: string} {
  if (chat.isHarel || chat.isGroupBlocked) {
    return {label: 'חסום בטיחותית', className: 'text-red-700 font-medium'};
  }
  if (chat.isMuted) {
    return {label: 'מושתק', className: 'text-slate-500 font-medium'};
  }
  if (chat.inquiryStatus === 'handed_off') {
    return {label: 'הועבר לראמי', className: 'text-amber-700 font-semibold'};
  }
  if (chat.inquiryStatus === 'done' || chat.conversationStatus === 'closed') {
    return {label: 'בוצע', className: 'text-emerald-700 font-medium'};
  }
  return {label: 'פתוח', className: 'text-slate-600'};
}

export const ConversationList: React.FC<ConversationListProps> = ({
  chats,
  selectedKey,
  onSelect,
  searchQuery,
  onSearchChange,
  filter,
  onFilterChange,
  isLoading,
  counts,
  onSeedDemo,
}) => {
  return (
    <aside className="flex h-full w-full flex-col border-l border-slate-200 bg-white lg:w-84 xl:w-92 shrink-0">
      <div className="border-b border-slate-200 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-[family-name:var(--font-display)] text-sm font-semibold text-slate-900">
              ווטסאפ ווב של נועה
            </h2>
            <p className="text-[11px] text-slate-500">
              ח. סבן (עסקי) · מעגל אישי מבודד
            </p>
          </div>
          <span className="text-xs font-medium text-slate-500 tabular-nums shrink-0">
            {chats.length} פעילות
          </span>
        </div>

        <div className="relative">
          <Search
            className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="חיפוש שם, טלפון, חברה או אתר..."
            aria-label="חיפוש שיחות"
            className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 pr-9 pl-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white focus:outline-none"
          />
        </div>

        <div
          role="tablist"
          aria-label="סינון שיחות נועה"
          className="grid grid-cols-4 gap-1 rounded-lg bg-slate-100 p-1"
        >
          {FILTER_OPTIONS.map((opt) => {
            const active = filter === opt.value;
            const countVal =
              opt.value === 'all'
                ? counts.all
                : opt.value === 'business'
                  ? counts.business
                  : opt.value === 'personal'
                    ? counts.personal
                    : counts.openInquiries;
            return (
              <button
                key={opt.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onFilterChange(opt.value)}
                className={`min-h-8 rounded-md px-1.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>{opt.label}</span>
                {countVal > 0 && (
                  <span className="mr-1 font-mono text-[10px] text-slate-400 tabular-nums">
                    {countVal}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
        {isLoading ? (
          <div className="p-4 space-y-3" aria-busy="true" aria-label="טוען שיחות">
            {[1, 2, 3, 4, 5].map((row) => (
              <div key={row} className="flex items-start gap-3 py-2">
                <div className="h-10 w-10 rounded-lg bg-slate-100 shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 w-2/3 rounded bg-slate-100" />
                  <div className="h-3 w-full rounded bg-slate-100" />
                </div>
              </div>
            ))}
          </div>
        ) : chats.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center">
            <MessageSquare className="h-8 w-8 text-slate-300" aria-hidden="true" />
            <p className="mt-3 text-sm font-medium text-slate-900">אין שיחות תואמות לסינון</p>
            <p className="mt-1 text-xs text-slate-500">
              {searchQuery || filter !== 'all'
                ? 'נסה לנקות את מילת החיפוש או לעבור לתצוגת "הכול".'
                : 'שיחות נכנסות מ-Firestore ומהשרת המקומי יופיעו כאן אוטומטית.'}
            </p>
            {searchQuery || filter !== 'all' ? (
              <button
                type="button"
                onClick={() => {
                  onSearchChange('');
                  onFilterChange('all');
                }}
                className="mt-4 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                איפוס סינון
              </button>
            ) : (
              onSeedDemo && (
                <button
                  type="button"
                  onClick={onSeedDemo}
                  className="mt-4 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  טען שיחות פתיחה ל-Firestore
                </button>
              )
            )}
          </div>
        ) : (
          chats.map((chat) => {
            const isSelected = chat.key === selectedKey;
            const statusMeta = getStatusMeta(chat);
            const isPersonal = chat.scope === 'personal';

            return (
              <button
                key={chat.key}
                type="button"
                onClick={() => onSelect(chat.key)}
                className={`flex w-full items-start gap-3 px-4 py-3.5 text-right transition-colors focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-emerald-600 ${
                  isSelected ? 'bg-emerald-50/75' : 'hover:bg-slate-50'
                }`}
              >
                <div
                  className={`flex h-10 w-10 items-center justify-center rounded-lg text-xs font-semibold shrink-0 ${
                    chat.isHarel
                      ? 'bg-red-100 text-red-700'
                      : isSelected
                        ? 'bg-emerald-600 text-white'
                        : isPersonal
                          ? 'bg-amber-50 text-amber-800 border border-amber-200/80'
                          : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {getInitials(chat.contactName)}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-sm font-semibold text-slate-900">
                        {chat.contactName}
                      </span>
                      {chat.isHarel && (
                        <ShieldAlert className="h-3.5 w-3.5 text-red-600 shrink-0" aria-label="חסום" />
                      )}
                      {chat.isMuted && !chat.isHarel && (
                        <BellOff className="h-3.5 w-3.5 text-slate-400 shrink-0" aria-label="מושתק" />
                      )}
                    </div>
                    <span className="font-mono text-[11px] text-slate-500 tabular-nums shrink-0">
                      {chat.lastMessageAt || '—'}
                    </span>
                  </div>

                  <p className="mt-1 truncate text-xs text-slate-600">
                    {chat.lastMessagePreview || 'אין הודעות מתועדות עדיין'}
                  </p>

                  <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                    <div className="flex min-w-0 items-center gap-1.5 truncate">
                      <span
                        className={`inline-flex items-center gap-1 shrink-0 ${
                          isPersonal ? 'text-amber-800' : 'text-slate-600'
                        }`}
                      >
                        {isPersonal ? (
                          <Heart className="h-3 w-3 shrink-0" aria-hidden="true" />
                        ) : (
                          <Briefcase className="h-3 w-3 shrink-0" aria-hidden="true" />
                        )}
                        <span>{chat.isMom ? 'משפחה' : isPersonal ? 'אישי' : 'עסקי'}</span>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className={`truncate ${statusMeta.className}`}>
                        {statusMeta.label}
                      </span>
                      {(chat.hasVoice || chat.hasImage || chat.hasLocation) && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-slate-400 shrink-0">
                            {chat.hasVoice && <Mic className="h-3 w-3" aria-label="הקלטה קולית" />}
                            {chat.hasImage && <ImageIcon className="h-3 w-3" aria-label="תמונה" />}
                            {chat.hasLocation && <MapPin className="h-3 w-3 text-emerald-600" aria-label="מיקום" />}
                          </span>
                        </>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {chat.upcomingMeetingsCount > 0 && (
                        <span
                          className="inline-flex items-center gap-0.5 text-[11px] font-medium text-emerald-700 tabular-nums"
                          title="פגישות קרובות ביומן ראמי"
                        >
                          <Calendar className="h-3 w-3" aria-hidden="true" />
                          <span>{chat.upcomingMeetingsCount}</span>
                        </span>
                      )}
                      {chat.unreadCount > 0 && (
                        <span className="font-mono text-[11px] font-semibold text-emerald-700 tabular-nums">
                          {chat.unreadCount} חדשות
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
};
