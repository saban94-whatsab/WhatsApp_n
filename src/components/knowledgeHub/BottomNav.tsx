import {
  Activity,
  Bot,
  ContactRound,
  Layers,
  MessageSquare,
  RefreshCw,
  Users,
} from 'lucide-react';
import React from 'react';
import {KnowledgeHubScreenId} from '../../types/knowledgeHub';

interface BottomNavProps {
  activeScreen: KnowledgeHubScreenId;
  pendingCount: number;
  isOnline: boolean;
  onSelectScreen: (screen: KnowledgeHubScreenId) => void;
}

const NAV_ITEMS: Array<{
  id: KnowledgeHubScreenId;
  label: string;
  Icon: React.ComponentType<{className?: string; 'aria-hidden'?: boolean}>;
}> = [
  {id: 'contacts', label: 'אנשי קשר', Icon: Users},
  {id: 'rami_room', label: 'ראמי', Icon: MessageSquare},
  {id: 'card', label: 'כרטיס', Icon: ContactRound},
  {id: 'simulator', label: 'סימולטור', Icon: Bot},
  {id: 'group_intake', label: 'קבוצות', Icon: Layers},
  {id: 'knowledge', label: 'ידע', Icon: Activity},
  {id: 'sync', label: 'סנכרון', Icon: RefreshCw},
];

export const BottomNav: React.FC<BottomNavProps> = ({
  activeScreen,
  pendingCount,
  isOnline,
  onSelectScreen,
}) => {
  return (
    <nav
      aria-label="ניווט ראשי במובייל"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-[#CBD5E1] bg-white pb-[env(safe-area-inset-bottom)]"
    >
      <div className="mx-auto grid max-w-xl grid-cols-7">
        {NAV_ITEMS.map(({id, label, Icon}) => {
          const active = activeScreen === id;
          const showPendingDot = id === 'sync' && (pendingCount > 0 || !isOnline);
          return (
            <button
              key={id}
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onSelectScreen(id);
              }}
              className={`relative flex min-h-14 flex-col items-center justify-center gap-1 px-0.5 py-1.5 text-[10px] font-semibold transition-colors ${
                active
                  ? 'text-[#075E54]'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
              aria-current={active ? 'page' : undefined}
            >
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute top-0 h-0.5 w-8 rounded-full bg-[#075E54]"
                />
              )}
              <span className="relative inline-flex items-center justify-center">
                <Icon className="h-5 w-5" aria-hidden={true} />
                {showPendingDot && (
                  <span
                    className={`absolute -top-1 -left-2 flex min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold leading-4 text-white tabular-nums ${
                      !isOnline ? 'bg-[#B45309]' : 'bg-[#075E54]'
                    }`}
                  >
                    {pendingCount > 0 ? pendingCount : '!'}
                  </span>
                )}
              </span>
              <span className="whitespace-nowrap leading-none">{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
