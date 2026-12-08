import {Plus} from 'lucide-react';
import React, {useEffect, useMemo, useState} from 'react';
import {CloudApiSettingsView} from './components/CloudApiSettingsView';
import {ContactDetailsPanel} from './components/ContactDetailsPanel';
import {ConversationList} from './components/ConversationList';
import {MessageThread} from './components/MessageThread';
import {NewConversationModal} from './components/NewConversationModal';
import {OfflineIndicator} from './components/OfflineIndicator';
import {PWAInstallButton} from './components/PWAInstallButton';
import {TemplatesView} from './components/TemplatesView';
import {APPROVED_TEMPLATES, INITIAL_CONVERSATIONS} from './data/initialData';
import {fetchCloudApiHealth, fetchMetaTemplates, sendWhatsAppMessage} from './services/whatsappApi';
import {
  CloudApiHealth,
  ConversationStatus,
  WhatsAppConversation,
  WhatsAppTemplate,
} from './types/whatsapp';

const STORAGE_KEY = 'kapso_wa_conversations_v1';

type ActiveTab = 'inbox' | 'templates' | 'settings';

function formatNowTime(): string {
  const now = new Date();
  return now.toLocaleTimeString('he-IL', {hour: '2-digit', minute: '2-digit'});
}

function interpolateTemplate(template: WhatsAppTemplate, params: string[]): string {
  let text = template.body;
  for (let i = 0; i < template.variablesCount; i++) {
    text = text.replace(`{{${i + 1}}}`, params[i]?.trim() || `{{${i + 1}}}`);
  }
  return text;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('inbox');
  const [conversations, setConversations] = useState<WhatsAppConversation[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as WhatsAppConversation[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // Fallback to initial workspace data
    }
    return INITIAL_CONVERSATIONS;
  });

  const [selectedId, setSelectedId] = useState<string>(() => conversations[0]?.id || '');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ConversationStatus>('all');
  const [mobileShowThread, setMobileShowThread] = useState(false);
  const [mobileDetailsOpen, setMobileDetailsOpen] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [newConvOpen, setNewConvOpen] = useState(false);
  const [presetTemplate, setPresetTemplate] = useState<WhatsAppTemplate | null>(null);
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>(APPROVED_TEMPLATES);
  const [templateSource, setTemplateSource] = useState<'meta' | 'default'>('default');

  const [health, setHealth] = useState<CloudApiHealth>({
    reachable: false,
    platform: 'local-preview',
    configured: false,
    apiVersion: 'v21.0',
    checks: {accessToken: false, phoneNumberId: false, verifyToken: false},
  });
  const [isCheckingHealth, setIsCheckingHealth] = useState(false);

  const refreshHealth = async () => {
    setIsCheckingHealth(true);
    const result = await fetchCloudApiHealth();
    setHealth(result);
    setIsCheckingHealth(false);
  };

  const refreshTemplates = async () => {
    const result = await fetchMetaTemplates();
    setTemplateSource(result.source);
    if (result.source === 'meta') {
      setTemplates(result.templates);
    }
  };

  useEffect(() => {
    void refreshHealth();
    void refreshTemplates();
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(conversations));
    } catch {
      // Ignore storage quota errors
    }
  }, [conversations]);

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return conversations.filter((conv) => {
      const matchesStatus = statusFilter === 'all' || conv.status === statusFilter;
      const matchesQuery =
        !q ||
        conv.contactName.toLowerCase().includes(q) ||
        conv.phone.toLowerCase().includes(q);
      return matchesStatus && matchesQuery;
    });
  }, [conversations, searchQuery, statusFilter]);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === selectedId) || null,
    [conversations, selectedId],
  );

  const handleSelectConversation = (id: string) => {
    setSelectedId(id);
    setMobileShowThread(true);
    setSendError(null);
    setConversations((prev) =>
      prev.map((c) => (c.id === id ? {...c, unreadCount: 0} : c)),
    );
  };

  const handleSendText = async (text: string) => {
    if (!activeConversation) return;
    setIsSending(true);
    setSendError(null);

    const res = await sendWhatsAppMessage({
      to: activeConversation.phone,
      type: 'text',
      text,
    });

    const timestamp = formatNowTime();

    if (!res.ok) {
      setSendError(res.error || 'שליחת ההודעה נכשלה');
      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeConversation.id
            ? {
                ...c,
                logs: [
                  {
                    id: `log-${Date.now()}`,
                    timestamp,
                    event: 'messages.send.error',
                    status: 'error',
                    detail: res.error || 'שגיאה בשליחה ל-Meta Cloud API',
                  },
                  ...c.logs,
                ],
              }
            : c,
        ),
      );
      setIsSending(false);
      return;
    }

    setConversations((prev) =>
      prev.map((c) =>
        c.id === activeConversation.id
          ? {
              ...c,
              lastMessageAt: timestamp,
              messages: [
                ...c.messages,
                {
                  id: `msg-${Date.now()}`,
                  wamid: res.wamid,
                  direction: 'outbound',
                  type: 'text',
                  text,
                  timestamp,
                  status: res.mode === 'live' ? 'sent' : 'queued',
                },
              ],
              logs: [
                {
                  id: `log-${Date.now()}`,
                  timestamp,
                  event: res.mode === 'live' ? 'messages.send.live' : 'messages.send.preview',
                  status: res.mode === 'live' ? 'ok' : 'pending',
                  detail:
                    res.mode === 'live'
                      ? `נשלח דרך Meta Graph API (${res.wamid})`
                      : 'נרשם בתור תצוגה מקומית (הגדר מפתחות Meta ב-Vercel לשליחה חיה)',
                },
                ...c.logs,
              ],
            }
          : c,
      ),
    );
    setIsSending(false);
  };

  const handleSendTemplate = async (template: WhatsAppTemplate, params: string[]) => {
    if (!activeConversation) return;
    setIsSending(true);
    setSendError(null);

    const res = await sendWhatsAppMessage({
      to: activeConversation.phone,
      type: 'template',
      templateName: template.name,
      languageCode: template.language,
      parameters: params,
    });

    const timestamp = formatNowTime();
    const renderedBody = interpolateTemplate(template, params);

    if (!res.ok) {
      setSendError(res.error || 'שליחת התבנית נכשלה');
      setIsSending(false);
      return;
    }

    setConversations((prev) =>
      prev.map((c) =>
        c.id === activeConversation.id
          ? {
              ...c,
              lastMessageAt: timestamp,
              messages: [
                ...c.messages,
                {
                  id: `msg-${Date.now()}`,
                  wamid: res.wamid,
                  direction: 'outbound',
                  type: 'template',
                  templateName: template.name,
                  text: renderedBody,
                  timestamp,
                  status: res.mode === 'live' ? 'sent' : 'queued',
                },
              ],
              logs: [
                {
                  id: `log-${Date.now()}`,
                  timestamp,
                  event: `template.${template.name}`,
                  status: res.mode === 'live' ? 'ok' : 'pending',
                  detail:
                    res.mode === 'live'
                      ? `תבנית נשלחה בהצלחה (${res.wamid})`
                      : 'תבנית נשמרה בתור תצוגה מקומית',
                },
                ...c.logs,
              ],
            }
          : c,
      ),
    );
    setIsSending(false);
  };

  const handleCreateConversation = async (payload: {
    contactName: string;
    phone: string;
    template: WhatsAppTemplate;
    params: string[];
  }) => {
    const timestamp = formatNowTime();
    const res = await sendWhatsAppMessage({
      to: payload.phone,
      type: 'template',
      templateName: payload.template.name,
      languageCode: payload.template.language,
      parameters: payload.params,
    });

    const newId = `conv-${Date.now()}`;
    const newConv: WhatsAppConversation = {
      id: newId,
      contactName: payload.contactName,
      phone: payload.phone,
      status: 'open',
      unreadCount: 0,
      windowOpen: false,
      windowExpiresLabel: 'ממתין למענה לקוח (תבנית נשלחה)',
      lastMessageAt: timestamp,
      notes: '',
      channelLabel: 'WhatsApp Cloud',
      messages: [
        {
          id: `msg-${Date.now()}`,
          wamid: res.wamid,
          direction: 'outbound',
          type: 'template',
          templateName: payload.template.name,
          text: interpolateTemplate(payload.template, payload.params),
          timestamp,
          status: res.ok ? (res.mode === 'live' ? 'sent' : 'queued') : 'failed',
        },
      ],
      logs: [
        {
          id: `log-${Date.now()}`,
          timestamp,
          event: `template.${payload.template.name}`,
          status: res.ok ? (res.mode === 'live' ? 'ok' : 'pending') : 'error',
          detail: res.ok
            ? res.mode === 'live'
              ? `שיחה נפתחה ונשלחה תבנית (${res.wamid})`
              : 'שיחה נפתחה במצב תצוגה מקומית'
            : res.error || 'שגיאה בשליחת תבנית פתיחה',
        },
      ],
    };

    setConversations((prev) => [newConv, ...prev]);
    setSelectedId(newId);
    setActiveTab('inbox');
    setMobileShowThread(true);
    setSendError(res.ok ? null : res.error || 'שגיאה בשליחת תבנית פתיחה');
  };

  return (
    <div className="flex h-dvh flex-col bg-slate-50 text-slate-900">
      {/* Top Navigation Bar (3-zone contract) */}
      <header className="flex h-16 shrink-0 items-center justify-between gap-8 border-b border-slate-200 bg-white px-4 sm:px-6">
        {/* Zone 1: Brand wordmark */}
        <div className="flex items-center gap-2.5 shrink-0">
          <img
            src="/icon.svg"
            alt="לוגו Kapso WA"
            className="h-8 w-8 rounded-lg shrink-0"
            width={32}
            height={32}
          />
          <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            Kapso WA
          </span>
        </div>

        {/* Zone 2: Concise navigation */}
        <nav
          aria-label="ניווט ראשי"
          className="hidden md:flex items-center gap-6 text-sm font-medium"
        >
          {(
            [
              {id: 'inbox', label: 'שיחות'},
              {id: 'templates', label: 'תבניות Meta'},
              {id: 'settings', label: 'חיבור Vercel ו-Cloud API'},
            ] as const
          ).map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`border-b-2 py-5 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-emerald-600 text-slate-900'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: PWA Install & Primary Action */}
        <div className="flex items-center gap-2.5 shrink-0">
          <PWAInstallButton />
          <button
            type="button"
            onClick={() => {
              setPresetTemplate(null);
              setNewConvOpen(true);
            }}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-emerald-700 whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>הודעה חדשה</span>
          </button>
        </div>
      </header>

      {/* Mobile Tab Strip */}
      <div className="flex border-b border-slate-200 bg-white px-4 md:hidden">
        {(
          [
            {id: 'inbox', label: 'שיחות'},
            {id: 'templates', label: 'תבניות'},
            {id: 'settings', label: 'הגדרות'},
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setActiveTab(item.id)}
            className={`flex-1 border-b-2 py-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
              activeTab === item.id
                ? 'border-emerald-600 text-slate-900'
                : 'border-transparent text-slate-500'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Main Workspace */}
      {activeTab === 'inbox' ? (
        <main className="flex min-h-0 flex-1 overflow-hidden">
          <div
            className={`${
              mobileShowThread ? 'hidden lg:flex' : 'flex'
            } h-full w-full lg:w-auto shrink-0`}
          >
            <ConversationList
              conversations={filteredConversations}
              selectedId={selectedId}
              onSelect={handleSelectConversation}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              statusFilter={statusFilter}
              onStatusFilterChange={setStatusFilter}
              isLoading={false}
            />
          </div>

          <div
            className={`${
              mobileShowThread ? 'flex' : 'hidden lg:flex'
            } min-w-0 flex-1`}
          >
            <MessageThread
              conversation={activeConversation}
              templates={templates}
              isSending={isSending}
              sendError={sendError}
              onClearError={() => setSendError(null)}
              onSendText={handleSendText}
              onSendTemplate={handleSendTemplate}
              onStatusChange={(status) => {
                if (!activeConversation) return;
                setConversations((prev) =>
                  prev.map((c) => (c.id === activeConversation.id ? {...c, status} : c)),
                );
              }}
              onBackToList={() => setMobileShowThread(false)}
              onOpenDetails={() => setMobileDetailsOpen(true)}
            />
          </div>

          <ContactDetailsPanel
            conversation={activeConversation}
            health={health}
            onUpdateNotes={(notes) => {
              if (!activeConversation) return;
              setConversations((prev) =>
                prev.map((c) => (c.id === activeConversation.id ? {...c, notes} : c)),
              );
            }}
            mobileOpen={mobileDetailsOpen}
            onCloseMobile={() => setMobileDetailsOpen(false)}
          />
        </main>
      ) : activeTab === 'templates' ? (
        <TemplatesView
          templates={templates}
          source={templateSource}
          onRefresh={() => void refreshTemplates()}
          onUseTemplate={(tpl) => {
            setPresetTemplate(tpl);
            setNewConvOpen(true);
          }}
        />
      ) : (
        <CloudApiSettingsView
          health={health}
          isChecking={isCheckingHealth}
          onRefreshHealth={() => void refreshHealth()}
        />
      )}

      <NewConversationModal
        open={newConvOpen}
        templates={templates}
        initialTemplate={presetTemplate}
        onClose={() => setNewConvOpen(false)}
        onCreate={handleCreateConversation}
      />

      <OfflineIndicator />
    </div>
  );
}
