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
  Sparkles,
} from 'lucide-react';
import React, {useEffect, useMemo, useState} from 'react';
import {
  queryBridgeSemanticMemory,
  searchWorkspaceConversationsSemantic,
  SemanticSearchMatch,
} from '../services/semanticConversationMemory';
import {UnifiedChatFilter, UnifiedChatSummary} from '../types/noaWorkspace';
import {ContactAvatar} from './ContactAvatar';

interface ConversationListProps {
  chats: UnifiedChatSummary[];
  allChats?: UnifiedChatSummary[];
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
  bridgeUrl?: string;
  bridgeReachable?: boolean;
  onSeedDemo?: () => void;
}

const FILTER_OPTIONS: Array<{value: UnifiedChatFilter; label: string}> = [
  {value: 'all', label: 'הכול'},
  {value: 'business', label: 'עסקי'},
  {value: 'personal', label: 'אישי'},
  {value: 'open_inquiries', label: 'פניות פתוחות'},
];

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
  allChats,
  selectedKey,
  onSelect,
  searchQuery,
  onSearchChange,
  filter,
  onFilterChange,
  isLoading,
  counts,
  bridgeUrl = '',
  bridgeReachable = false,
  onSeedDemo,
}) => {
  const [semanticMode, setSemanticMode] = useState(false);
  const [bridgeSemanticHits, setBridgeSemanticHits] = useState<SemanticSearchMatch[]>([]);
  const [isSearchingBridge, setIsSearchingBridge] = useState(false);

  const sourceChats = allChats || chats;
  const hasSemanticQuery = semanticMode && searchQuery.trim().length >= 2;

  const localSemanticHits = useMemo(() => {
    if (!hasSemanticQuery) return [];
    return searchWorkspaceConversationsSemantic(searchQuery, sourceChats, {
      filter,
      topK: 15,
      minScore: 0.11,
    });
  }, [hasSemanticQuery, searchQuery, sourceChats, filter]);

  useEffect(() => {
    if (!hasSemanticQuery || !bridgeReachable || !bridgeUrl) {
      setBridgeSemanticHits([]);
      setIsSearchingBridge(false);
      return;
    }

    let cancelled = false;
    setIsSearchingBridge(true);
    const timer = window.setTimeout(() => {
      const category =
        filter === 'business' ? 'business' : filter === 'personal' ? 'personal' : 'all';
      void queryBridgeSemanticMemory(bridgeUrl, searchQuery, {
        category,
        topK: 10,
        minScore: 0.12,
      })
        .then((hits) => {
          if (!cancelled) {
            setBridgeSemanticHits(hits);
            setIsSearchingBridge(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setBridgeSemanticHits([]);
            setIsSearchingBridge(false);
          }
        });
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [hasSemanticQuery, bridgeReachable, bridgeUrl, searchQuery, filter]);

  const mergedSemanticHits = useMemo(() => {
    if (!hasSemanticQuery) return [];
    const byKey = new Map<string, SemanticSearchMatch>();
    for (const hit of [...bridgeSemanticHits, ...localSemanticHits]) {
      const dedupeKey = `${hit.chatKey}::${hit.text.slice(0, 48)}`;
      const existing = byKey.get(dedupeKey);
      if (!existing || hit.score > existing.score) {
        byKey.set(dedupeKey, hit);
      }
    }
    return Array.from(byKey.values())
      .sort((a, b) => b.score - a.score)
      .slice(0, 15);
  }, [hasSemanticQuery, bridgeSemanticHits, localSemanticHits]);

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
            {hasSemanticQuery ? `${mergedSemanticHits.length} התאמות` : `${chats.length} פעילות`}
          </span>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <div className="relative flex-1">
              {semanticMode ? (
                <Sparkles
                  className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-emerald-600"
                  aria-hidden="true"
                />
              ) : (
                <Search
                  className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
              )}
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder={
                  semanticMode
                    ? 'חיפוש סמנטי... (למשל: איך אדל מרגישה היום)'
                    : 'חיפוש שם, טלפון, חברה או אתר...'
                }
                aria-label={semanticMode ? 'חיפוש סמנטי בשיחות' : 'חיפוש שיחות'}
                className={`h-10 w-full rounded-lg border pr-9 pl-3 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none ${
                  semanticMode
                    ? 'border-emerald-300 bg-emerald-50/40 focus:border-emerald-600'
                    : 'border-slate-200 bg-slate-50 focus:border-emerald-600'
                }`}
              />
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setSemanticMode((prev) => !prev);
              }}
              aria-pressed={semanticMode}
              title="מעבר לחיפוש סמנטי חכם לפי משמעות והטיות בעברית"
              className={`inline-flex h-10 shrink-0 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                semanticMode
                  ? 'border-emerald-600 bg-emerald-600 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>סמנטי</span>
            </button>
          </div>
          {semanticMode && (
            <p className="text-[11px] text-emerald-800">
              {isSearchingBridge
                ? 'מחפש בזיכרון הסמנטי המקומי ובשיחות...'
                : 'חיפוש לפי משמעות, שורשים והטיות בעברית בכל היסטוריית השיחות'}
            </p>
          )}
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
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onFilterChange(opt.value);
                }}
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
        ) : hasSemanticQuery ? (
          mergedSemanticHits.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center p-6 text-center">
              <Sparkles className="h-8 w-8 text-emerald-300" aria-hidden="true" />
              <p className="mt-3 text-sm font-medium text-slate-900">
                לא נמצאו תוצאות סמנטיות תואמות
              </p>
              <p className="mt-1 text-xs text-slate-500">
                נסה לנסח שאלה קצרה אחרת או לעבור לתצוגת "הכול".
              </p>
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onSearchChange('');
                }}
                className="mt-4 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                ניקוי חיפוש
              </button>
            </div>
          ) : (
            mergedSemanticHits.map((hit) => {
              const isSelected = hit.chatKey === selectedKey;
              const isPersonal = hit.category === 'personal';
              const matchedChat = sourceChats.find((c) => c.key === hit.chatKey);
              return (
                <button
                  key={hit.id}
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onSelect(hit.chatKey);
                  }}
                  className={`flex w-full items-start gap-3 px-4 py-3.5 text-right transition-colors focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-emerald-600 ${
                    isSelected ? 'bg-emerald-50/75' : 'hover:bg-slate-50'
                  }`}
                >
                  <ContactAvatar
                    name={hit.senderName}
                    avatarUrl={matchedChat?.avatarUrl}
                    sizeClass="h-10 w-10 text-xs"
                    roundedClass="rounded-lg"
                    toneClass={
                      isSelected
                        ? 'border-emerald-700 bg-emerald-600 text-white'
                        : isPersonal
                          ? 'border-amber-200/80 bg-amber-50 text-amber-800'
                          : 'border-slate-200 bg-slate-100 text-slate-700'
                    }
                  />

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold text-slate-900">
                        {hit.senderName}
                      </span>
                      <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-700 tabular-nums shrink-0">
                        {hit.matchPercent}% התאמה
                      </span>
                    </div>

                    <p className="mt-1 line-clamp-2 text-xs text-slate-700">
                      {hit.text || hit.replyText}
                    </p>

                    {hit.replyText && hit.text && (
                      <p className="mt-1 truncate text-[11px] text-slate-500">
                        נועה: {hit.replyText}
                      </p>
                    )}

                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span
                        className={`inline-flex items-center gap-1 ${
                          isPersonal ? 'text-amber-800' : 'text-slate-600'
                        }`}
                      >
                        {isPersonal ? (
                          <Heart className="h-3 w-3 shrink-0" aria-hidden="true" />
                        ) : (
                          <Briefcase className="h-3 w-3 shrink-0" aria-hidden="true" />
                        )}
                        <span>{isPersonal ? 'אישי' : 'עסקי'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{hit.source === 'bridge' ? 'מאגר שרת' : 'שיחה פעילה'}</span>
                      </span>
                      <span className="font-mono text-[10px] text-slate-400 tabular-nums shrink-0">
                        {hit.timestamp ? hit.timestamp.slice(0, 16).replace('T', ' ') : ''}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })
          )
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
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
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
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onSeedDemo();
                  }}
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
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onSelect(chat.key);
                }}
                className={`flex w-full items-start gap-3 px-4 py-3.5 text-right transition-colors focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-emerald-600 ${
                  isSelected ? 'bg-emerald-50/75' : 'hover:bg-slate-50'
                }`}
              >
                <ContactAvatar
                  name={chat.contactName}
                  avatarUrl={chat.avatarUrl}
                  sizeClass="h-10 w-10 text-xs"
                  roundedClass="rounded-lg"
                  toneClass={
                    chat.isHarel
                      ? 'border-red-200 bg-red-100 text-red-700'
                      : isSelected
                        ? 'border-emerald-700 bg-emerald-600 text-white'
                        : isPersonal
                          ? 'border-amber-200/80 bg-amber-50 text-amber-800'
                          : 'border-slate-200 bg-slate-100 text-slate-700'
                  }
                />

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
