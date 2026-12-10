import {User, onAuthStateChanged, signOut} from 'firebase/auth';
import {LogOut, Plus} from 'lucide-react';
import React, {useEffect, useMemo, useState} from 'react';
import {AuthGate} from './components/AuthGate';
import {CloudApiSettingsView} from './components/CloudApiSettingsView';
import {ContactDetailsPanel} from './components/ContactDetailsPanel';
import {ConversationList} from './components/ConversationList';
import {MessageThread} from './components/MessageThread';
import {NewConversationModal} from './components/NewConversationModal';
import {NoaServerStudioView} from './components/NoaServerStudioView';
import {OfflineIndicator} from './components/OfflineIndicator';
import {PWAInstallButton} from './components/PWAInstallButton';
import {TemplatesView} from './components/TemplatesView';
import {APPROVED_TEMPLATES} from './data/initialData';
import {DEFAULT_NOA_SERVER_CONFIG} from './data/noaServerDefaults';
import {auth} from './firebase';
import {
  PRIMARY_NOA_CONFIG_ID,
  saveNoaServerConfig,
  subscribeNoaServerConfig,
} from './services/firestoreNoaConfig';
import {
  ConversationSummaryDoc,
  appendMessageInFirestore,
  createConversationInFirestore,
  markConversationReadInFirestore,
  seedStarterConversations,
  subscribeConversationLogs,
  subscribeConversationMessages,
  subscribeConversations,
  updateConversationNotesInFirestore,
  updateConversationStatusInFirestore,
} from './services/firestoreWhatsApp';
import {fetchCloudApiHealth, fetchMetaTemplates, sendWhatsAppMessage} from './services/whatsappApi';
import {
  CloudApiHealth,
  ConversationStatus,
  DeliveryLogEntry,
  WhatsAppConversation,
  WhatsAppMessage,
  WhatsAppTemplate,
} from './types/whatsapp';
import {NoaServerConfig} from './types/noaServer';

type ActiveTab = 'inbox' | 'templates' | 'studio' | 'settings';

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
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [firestoreError, setFirestoreError] = useState<Error | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('inbox');
  const [conversations, setConversations] = useState<ConversationSummaryDoc[]>([]);
  const [loadingConversations, setLoadingConversations] = useState(true);
  const [selectedId, setSelectedId] = useState<string>('');
  const [activeMessages, setActiveMessages] = useState<WhatsAppMessage[]>([]);
  const [activeLogs, setActiveLogs] = useState<DeliveryLogEntry[]>([]);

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

  const [noaConfig, setNoaConfig] = useState<NoaServerConfig>(DEFAULT_NOA_SERVER_CONFIG);
  const [noaConfigExistsInDb, setNoaConfigExistsInDb] = useState(false);
  const [noaConfigDocId, setNoaConfigDocId] = useState(PRIMARY_NOA_CONFIG_ID);
  const [isSavingNoaConfig, setIsSavingNoaConfig] = useState(false);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
      if (!currentUser) {
        setConversations([]);
        setSelectedId('');
        setActiveMessages([]);
        setActiveLogs([]);
      }
    });
    return unsubscribe;
  }, []);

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

  const uid = user?.uid || null;
  const isAdminUser = Boolean(
    user?.emailVerified && user?.email === 'saban94.ituran@gmail.com',
  );

  // Real-time Firestore listener for conversations list
  useEffect(() => {
    if (!authReady || !uid) return;
    setLoadingConversations(true);
    const unsubscribe = subscribeConversations(
      uid,
      isAdminUser,
      (items) => {
        setConversations(items);
        setLoadingConversations(false);
        setSelectedId((prev) => {
          if (prev && items.some((i) => i.id === prev)) return prev;
          return items[0]?.id || '';
        });
      },
      (err) => {
        setLoadingConversations(false);
        setFirestoreError(err);
      },
    );
    return unsubscribe;
  }, [authReady, uid, isAdminUser]);

  // Real-time Firestore listeners for active conversation messages & logs
  useEffect(() => {
    if (!authReady || !uid || !selectedId) {
      setActiveMessages([]);
      setActiveLogs([]);
      return;
    }

    const unsubMessages = subscribeConversationMessages(
      uid,
      isAdminUser,
      selectedId,
      setActiveMessages,
      (err) => setFirestoreError(err),
    );
    const unsubLogs = subscribeConversationLogs(
      uid,
      isAdminUser,
      selectedId,
      setActiveLogs,
      (err) => setFirestoreError(err),
    );

    return () => {
      unsubMessages();
      unsubLogs();
    };
  }, [authReady, uid, isAdminUser, selectedId]);

  // Real-time Firestore listener for dynamic Noa server config
  useEffect(() => {
    if (!authReady || !uid) return;
    const unsubscribe = subscribeNoaServerConfig(
      uid,
      isAdminUser,
      ({config, existsInDb, docId}) => {
        setNoaConfig(config);
        setNoaConfigExistsInDb(existsInDb);
        setNoaConfigDocId(docId);
      },
      (err) => setFirestoreError(err),
    );
    return unsubscribe;
  }, [authReady, uid, isAdminUser]);

  const filteredConversations: WhatsAppConversation[] = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return conversations
      .filter((conv) => {
        const matchesStatus = statusFilter === 'all' || conv.status === statusFilter;
        const matchesQuery =
          !q ||
          conv.contactName.toLowerCase().includes(q) ||
          conv.phone.toLowerCase().includes(q);
        return matchesStatus && matchesQuery;
      })
      .map((c) => ({
        ...c,
        messages: c.id === selectedId ? activeMessages : [],
        logs: c.id === selectedId ? activeLogs : [],
      }));
  }, [conversations, searchQuery, statusFilter, selectedId, activeMessages, activeLogs]);

  const activeConversation: WhatsAppConversation | null = useMemo(() => {
    const found = conversations.find((c) => c.id === selectedId);
    if (!found) return null;
    return {
      ...found,
      messages: activeMessages,
      logs: activeLogs,
    };
  }, [conversations, selectedId, activeMessages, activeLogs]);

  if (firestoreError) {
    throw firestoreError;
  }

  if (!authReady) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-slate-50 text-sm text-slate-500">
        טוען חיבור מאובטח ל-Firebase...
      </div>
    );
  }

  if (!user) {
    return <AuthGate />;
  }

  const handleSelectConversation = (id: string) => {
    setSelectedId(id);
    setMobileShowThread(true);
    setSendError(null);
    const target = conversations.find((c) => c.id === id);
    if (target && target.unreadCount > 0) {
      void markConversationReadInFirestore(id).catch((err) =>
        setFirestoreError(err instanceof Error ? err : new Error(String(err))),
      );
    }
  };

  const handleSendText = async (text: string) => {
    if (!activeConversation || !uid) return;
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
    }

    try {
      await appendMessageInFirestore({
        uid,
        conversationId: activeConversation.id,
        direction: 'outbound',
        messageType: 'text',
        text,
        wamid: res.wamid,
        status: res.ok ? (res.mode === 'live' ? 'sent' : 'queued') : 'failed',
        timestampLabel: timestamp,
        windowOpen: activeConversation.windowOpen,
        windowExpiresLabel: activeConversation.windowExpiresLabel,
        unreadCount: activeConversation.unreadCount,
        logEvent: res.ok
          ? res.mode === 'live'
            ? 'messages.send.live'
            : 'messages.send.preview'
          : 'messages.send.error',
        logStatus: res.ok ? (res.mode === 'live' ? 'ok' : 'pending') : 'error',
        logDetail: res.ok
          ? res.mode === 'live'
            ? `נשלח דרך Meta Graph API (${res.wamid})`
            : 'נשמר ב-Firestore במצב תצוגה מקומית'
          : res.error || 'שגיאה בשליחה ל-Meta Cloud API',
      });
    } catch (err) {
      setFirestoreError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setIsSending(false);
    }
  };

  const handleSendTemplate = async (template: WhatsAppTemplate, params: string[]) => {
    if (!activeConversation || !uid) return;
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

    try {
      await appendMessageInFirestore({
        uid,
        conversationId: activeConversation.id,
        direction: 'outbound',
        messageType: 'template',
        templateName: template.name,
        text: renderedBody,
        wamid: res.wamid,
        status: res.mode === 'live' ? 'sent' : 'queued',
        timestampLabel: timestamp,
        windowOpen: activeConversation.windowOpen,
        windowExpiresLabel: activeConversation.windowExpiresLabel,
        unreadCount: activeConversation.unreadCount,
        logEvent: `template.${template.name}`,
        logStatus: res.mode === 'live' ? 'ok' : 'pending',
        logDetail:
          res.mode === 'live'
            ? `תבנית נשלחה בהצלחה (${res.wamid})`
            : 'תבנית נשמרה ב-Firestore במצב תצוגה',
      });
    } catch (err) {
      setFirestoreError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setIsSending(false);
    }
  };

  const handleSimulateInbound = async (text: string) => {
    if (!activeConversation || !uid) return;
    const timestamp = formatNowTime();
    try {
      await appendMessageInFirestore({
        uid,
        conversationId: activeConversation.id,
        direction: 'inbound',
        messageType: 'text',
        text,
        wamid: `wamid.inbound.${Date.now()}`,
        status: 'read',
        timestampLabel: timestamp,
        windowOpen: true,
        windowExpiresLabel: 'חלון 24ש׳ פתוח (עודכן כעת)',
        unreadCount: activeConversation.unreadCount + 1,
        logEvent: 'webhook.messages.inbound',
        logStatus: 'ok',
        logDetail: 'התקבלה הודעה נכנסת בזמן אמת ל-Firestore',
      });
    } catch (err) {
      setFirestoreError(err instanceof Error ? err : new Error(String(err)));
    }
  };

  const handleCreateConversation = async (payload: {
    contactName: string;
    phone: string;
    template: WhatsAppTemplate;
    params: string[];
  }) => {
    if (!uid) return;
    const timestamp = formatNowTime();
    const res = await sendWhatsAppMessage({
      to: payload.phone,
      type: 'template',
      templateName: payload.template.name,
      languageCode: payload.template.language,
      parameters: payload.params,
    });

    try {
      const newId = await createConversationInFirestore({
        uid,
        contactName: payload.contactName,
        phone: payload.phone,
        messageText: interpolateTemplate(payload.template, payload.params),
        messageType: 'template',
        templateName: payload.template.name,
        wamid: res.wamid,
        status: res.ok ? (res.mode === 'live' ? 'sent' : 'queued') : 'failed',
        timestampLabel: timestamp,
        windowOpen: false,
        windowExpiresLabel: 'ממתין למענה לקוח (תבנית נשלחה)',
        logEvent: `template.${payload.template.name}`,
        logStatus: res.ok ? (res.mode === 'live' ? 'ok' : 'pending') : 'error',
        logDetail: res.ok
          ? res.mode === 'live'
            ? `שיחה נפתחה ונשלחה תבנית (${res.wamid})`
            : 'שיחה נפתחה ב-Firestore במצב תצוגה'
          : res.error || 'שגיאה בשליחת תבנית פתיחה',
      });

      setSelectedId(newId);
      setActiveTab('inbox');
      setMobileShowThread(true);
      setSendError(res.ok ? null : res.error || 'שגיאה בשליחת תבנית פתיחה');
    } catch (err) {
      setFirestoreError(err instanceof Error ? err : new Error(String(err)));
    }
  };

  const handleSeedDemo = async () => {
    if (!uid) return;
    try {
      const firstId = await seedStarterConversations(uid);
      setSelectedId(firstId);
    } catch (err) {
      setFirestoreError(err instanceof Error ? err : new Error(String(err)));
    }
  };

  return (
    <div className="flex h-dvh flex-col bg-slate-50 text-slate-900">
      {/* Top Navigation Bar */}
      <header className="flex h-16 shrink-0 items-center justify-between gap-8 border-b border-slate-200 bg-white px-4 sm:px-6">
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

        <nav
          aria-label="ניווט ראשי"
          className="hidden md:flex items-center gap-6 text-sm font-medium"
        >
          {(
            [
              {id: 'inbox', label: 'שיחות'},
              {id: 'templates', label: 'תבניות Meta'},
              {id: 'studio', label: 'עיצוב ושרת נועה'},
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

        <div className="flex items-center gap-2 shrink-0">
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
          <button
            type="button"
            onClick={() => void signOut(auth)}
            title={user.email || 'התנתקות'}
            aria-label="התנתקות מחשבון"
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 shrink-0"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Mobile Tab Strip */}
      <div className="flex border-b border-slate-200 bg-white px-4 md:hidden">
        {(
          [
            {id: 'inbox', label: 'שיחות'},
            {id: 'templates', label: 'תבניות'},
            {id: 'studio', label: 'שרת נועה'},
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
              isLoading={loadingConversations}
              onSeedDemo={() => void handleSeedDemo()}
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
                void updateConversationStatusInFirestore(activeConversation.id, status).catch(
                  (err) => setFirestoreError(err instanceof Error ? err : new Error(String(err))),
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
              void updateConversationNotesInFirestore(activeConversation.id, notes).catch((err) =>
                setFirestoreError(err instanceof Error ? err : new Error(String(err))),
              );
            }}
            onSimulateInbound={handleSimulateInbound}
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
      ) : activeTab === 'studio' ? (
        <NoaServerStudioView
          serverConfig={noaConfig}
          existsInDb={noaConfigExistsInDb}
          docId={noaConfigDocId}
          isSaving={isSavingNoaConfig}
          onSaveConfig={async (next) => {
            if (!uid) return;
            setIsSavingNoaConfig(true);
            try {
              await saveNoaServerConfig({
                docId: noaConfigDocId,
                uid,
                userEmail: user.email || '',
                existsInDb: noaConfigExistsInDb,
                config: next,
              });
            } catch (err) {
              setFirestoreError(err instanceof Error ? err : new Error(String(err)));
            } finally {
              setIsSavingNoaConfig(false);
            }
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
