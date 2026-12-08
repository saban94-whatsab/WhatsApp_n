import {MessageSquare, Search} from 'lucide-react';
import React from 'react';
import {ConversationStatus, WhatsAppConversation} from '../types/whatsapp';

interface ConversationListProps {
  conversations: WhatsAppConversation[];
  selectedId: string;
  onSelect: (id: string) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  statusFilter: 'all' | ConversationStatus;
  onStatusFilterChange: (status: 'all' | ConversationStatus) => void;
  isLoading: boolean;
  onSeedDemo?: () => void;
}

const STATUS_LABELS: Record<ConversationStatus, string> = {
  open: 'פתוח',
  pending: 'ממתין',
  closed: 'סגור',
};

const FILTER_OPTIONS: Array<{value: 'all' | ConversationStatus; label: string}> = [
  {value: 'all', label: 'הכל'},
  {value: 'open', label: 'פתוח'},
  {value: 'pending', label: 'ממתין'},
  {value: 'closed', label: 'סגור'},
];

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2);
  return `${parts[0][0] || ''}${parts[1][0] || ''}`;
}

export const ConversationList: React.FC<ConversationListProps> = ({
  conversations,
  selectedId,
  onSelect,
  searchQuery,
  onSearchChange,
  statusFilter,
  onStatusFilterChange,
  isLoading,
  onSeedDemo,
}) => {
  return (
    <aside className="flex h-full w-full flex-col border-l border-slate-200 bg-white lg:w-80 xl:w-88 shrink-0">
      <div className="border-b border-slate-200 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">שיחות נכנסות</h2>
          <span className="text-xs font-medium text-slate-500 tabular-nums">
            {conversations.length} שיחות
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
            placeholder="חיפוש שם או מספר טלפון..."
            aria-label="חיפוש שיחות"
            className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 pr-9 pl-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white focus:outline-none"
          />
        </div>

        <div
          role="tablist"
          aria-label="סינון לפי סטטוס שיחה"
          className="grid grid-cols-4 gap-1 rounded-lg bg-slate-100 p-1"
        >
          {FILTER_OPTIONS.map((opt) => {
            const active = statusFilter === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onStatusFilterChange(opt.value)}
                className={`min-h-8 rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
        {isLoading ? (
          <div className="p-4 space-y-3" aria-busy="true" aria-label="טוען שיחות">
            {[1, 2, 3, 4].map((row) => (
              <div key={row} className="flex items-start gap-3 py-2">
                <div className="h-10 w-10 rounded-lg bg-slate-100 shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 w-2/3 rounded bg-slate-100" />
                  <div className="h-3 w-full rounded bg-slate-100" />
                </div>
              </div>
            ))}
          </div>
        ) : conversations.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center">
            <MessageSquare className="h-8 w-8 text-slate-300" aria-hidden="true" />
            <p className="mt-3 text-sm font-medium text-slate-900">לא נמצאו שיחות תואמות</p>
            <p className="mt-1 text-xs text-slate-500">
              {searchQuery || statusFilter !== 'all'
                ? 'נסה לשנות את מילות החיפוש או לאפס את מסנן הסטטוס.'
                : 'פתח שיחה חדשה או טען שיחות דוגמה ראשוניות ל-Firestore.'}
            </p>
            {(searchQuery || statusFilter !== 'all') ? (
              <button
                type="button"
                onClick={() => {
                  onSearchChange('');
                  onStatusFilterChange('all');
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
                  טען שיחות דוגמה ל-Firestore
                </button>
              )
            )}
          </div>
        ) : (
          conversations.map((conv) => {
            const isSelected = conv.id === selectedId;
            const lastMsg = conv.messages[conv.messages.length - 1];

            return (
              <button
                key={conv.id}
                type="button"
                onClick={() => onSelect(conv.id)}
                className={`flex w-full items-start gap-3 px-4 py-3.5 text-right transition-colors focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-emerald-600 ${
                  isSelected ? 'bg-emerald-50/70' : 'hover:bg-slate-50'
                }`}
              >
                <div
                  className={`flex h-10 w-10 items-center justify-center rounded-lg text-xs font-semibold shrink-0 ${
                    isSelected
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {getInitials(conv.contactName)}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-semibold text-slate-900">
                      {conv.contactName}
                    </span>
                    <span className="text-xs text-slate-500 tabular-nums shrink-0">
                      {conv.lastMessageAt}
                    </span>
                  </div>

                  <p className="mt-1 truncate text-xs text-slate-600">
                    {conv.lastMessagePreview || lastMsg?.text || 'אין הודעות עדיין'}
                  </p>

                  <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                    <div className="flex items-center gap-1.5 truncate">
                      <span>{STATUS_LABELS[conv.status]}</span>
                      <span aria-hidden="true">·</span>
                      <span className={conv.windowOpen ? 'text-emerald-700' : 'text-amber-700'}>
                        {conv.windowOpen ? 'חלון 24ש׳ פתוח' : 'נדרשת תבנית'}
                      </span>
                    </div>
                    {conv.unreadCount > 0 && (
                      <span className="font-mono text-xs font-semibold text-emerald-700 tabular-nums shrink-0">
                        {conv.unreadCount} חדשות
                      </span>
                    )}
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
