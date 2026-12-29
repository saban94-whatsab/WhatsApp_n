import {User, onAuthStateChanged, signOut} from 'firebase/auth';
import {AlertCircle, LogOut, Plus} from 'lucide-react';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {AuthGate} from './components/AuthGate';
import {CloudApiSettingsView} from './components/CloudApiSettingsView';
import {ContactDetailsPanel} from './components/ContactDetailsPanel';
import {ConversationList} from './components/ConversationList';
import {GroupOrdersIntakeView} from './components/GroupOrdersIntakeView';
import {LiveInquiriesTasksView} from './components/LiveInquiriesTasksView';
import {MessageThread, UnifiedTimelineMessage} from './components/MessageThread';
import {NewConversationModal} from './components/NewConversationModal';
import {NoaServerStudioView} from './components/NoaServerStudioView';
import {OfflineIndicator} from './components/OfflineIndicator';
import {OrderMonitorIngestInput} from './components/OrderMonitoringPanel';
import {PWAInstallButton} from './components/PWAInstallButton';
import {RamiCalendarView} from './components/RamiCalendarView';
import {RamiWorkspaceChatView} from './components/RamiWorkspaceChatView';
import {TemplatesView} from './components/TemplatesView';
import {NoaKnowledgeHubApp} from './components/knowledgeHub/NoaKnowledgeHubApp';
import {NoaV3Dashboard} from './components/NoaV3Dashboard';
import {APPROVED_TEMPLATES} from './data/initialData';
import {DEFAULT_NOA_SERVER_CONFIG} from './data/noaServerDefaults';
import {findWatchedOrderGroup} from './data/watchedOrderGroups';
import {auth} from './firebase';
import {upsertContactKnowledgeItemInFirestore} from './services/firestoreKnowledgeHub';
import {playNoaAlertSound} from './services/noaAudioService';
import {getAllLocalKnowledgeItems} from './services/offlineSyncEngine';
import {
  PRIMARY_NOA_CONFIG_ID,
  saveNoaServerConfig,
  subscribeNoaServerConfig,
} from './services/firestoreNoaConfig';
import {
  approveOrderMonitorInFirestore,
  createOrderMonitorInFirestore,
  markOrderMonitorInquiryInFirestore,
  matchUnrecognizedItemInFirestore,
  recordComaxOrderInFirestore,
  subscribeOrderMonitors,
} from './services/firestoreOrderMonitors';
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
import {
  collectChatIdentifierKeys,
  createCalendarEventInFirestore,
  createNoaInquiryInFirestore,
  deleteWhatsappContactInFirestore,
  fetchAllBridgeMessages,
  fetchBridgeChatHistory,
  fetchLocalBridgeSnapshot,
  formatDisplayPhone,
  getBridgeConsecutiveFailures,
  getStoredBridgeUrl,
  isGroupIdentifier,
  isHarelContactKey,
  isPersonalContactKey,
  mergeContactsByCanonicalKey,
  mergeWhatsappContactMemory,
  normalizeBridgeUrlInput,
  normalizePhoneKey,
  getStoredBridgeUrlUpdatedAt,
  resetBridgeHealthCache,
  resolveInquiriesOnLocalBridge,
  resolveLocalBridgeUrl,
  sendViaLocalBridge,
  setStoredBridgeUrl,
  subscribeBridgeMessageStream,
  subscribeCalendarEvents,
  subscribeNoaInquiries,
  subscribeWhatsappContacts,
  toggleChatMuteOnLocalBridge,
  toWhatsAppChatJid,
  updateCalendarEventStatusInFirestore,
  updateNoaInquiryStatusInFirestore,
  upsertWhatsappContactState,
} from './services/firestoreWorkspace';
import {getLiveSabanCatalog} from './services/noaSimulatorEngine';
import {
  RAMI_ONESIGNAL_EXTERNAL_ID,
  syncOneSignalIfGranted,
  triggerOneSignalPushViaServer,
} from './services/oneSignalClient';
import {
  approveOrderMonitorOnBridge,
  buildOrderMonitorDraft,
  buildOrderMonitorWhatsAppAlert,
  extractOrderMetadataFromText,
  formatIsraelClock,
  getOrderMonitorStatusLabel,
  ingestOrderMonitorOnBridge,
  isNormalizedOutputSelfLoop,
  matchOrderUnrecognizedItemOnBridge,
  openOrderMonitorInquiryOnBridge,
  recordComaxOrderNumberOnBridge,
  resolveComaxClosingDetails,
} from './services/orderMonitoringService';
import {
  TaskChannelMode,
  TaskWhatsAppDispatchResult,
  dispatchOwnerTextToRamiWhatsApp,
  dispatchTaskToRamiWhatsApp,
} from './services/taskSyncService';
import {fetchCloudApiHealth, fetchMetaTemplates, sendWhatsAppMessage} from './services/whatsappApi';
import {NoaServerConfig, NoaTaskItem} from './types/noaServer';
import {
  BridgeChatMessage,
  BridgeChatSummary,
  BridgeLiveSnapshot,
  CalendarEventDoc,
  CalendarEventStatus,
  ContextScope,
  DeliveryChannelMode,
  InquiryCategory,
  InquiryStatus,
  NoaInquiryDoc,
  OrderMonitorDoc,
  OrderUnrecognizedItem,
  OrderVerifiedItem,
  UnifiedChatFilter,
  UnifiedChatSummary,
  WhatsappContactMemory,
} from './types/noaWorkspace';
import {
  CloudApiHealth,
  ConversationStatus,
  DeliveryLogEntry,
  WhatsAppMessage,
  WhatsAppTemplate,
} from './types/whatsapp';

type ActiveTab =
  | 'inbox'
  | 'rami_room'
  | 'group_intake'
  | 'inquiries'
  | 'calendar'
  | 'studio'
  | 'settings';

function formatNowTime(): string {
  const now = new Date();
  return now.toLocaleTimeString('he-IL', {hour: '2-digit', minute: '2-digit'});
}

function formatShortTime(isoOrLabel: string): string {
  if (!isoOrLabel) return '';
  if (/^\d{1,2}:\d{2}$/.test(isoOrLabel.trim())) return isoOrLabel.trim();
  const parsed = new Date(isoOrLabel);
  if (Number.isNaN(parsed.getTime())) return isoOrLabel.slice(0, 16);
  return parsed.toLocaleTimeString('he-IL', {hour: '2-digit', minute: '2-digit'});
}

function interpolateTemplate(template: WhatsAppTemplate, params: string[]): string {
  let text = template.body;
  for (let i = 0; i < template.variablesCount; i++) {
    text = text.replace(`{{${i + 1}}}`, params[i]?.trim() || `{{${i + 1}}}`);
  }
  return text;
}

function toParsedTimestampMs(isoOrLabel: string | undefined, fallbackMs = 0): number {
  const raw = String(isoOrLabel || '').trim();
  if (!raw) return fallbackMs;
  if (/^\d{1,2}:\d{2}$/.test(raw)) {
    const [h, m] = raw.split(':').map(Number);
    const d = new Date();
    d.setHours(h || 0, m || 0, 0, 0);
    return d.getTime();
  }
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? fallbackMs : parsed;
}

function mergeBridgeMessageIntoBucket(
  prevList: BridgeChatMessage[] | undefined,
  incoming: BridgeChatMessage,
): BridgeChatMessage[] {
  const list = prevList ? [...prevList] : [];
  const idx = list.findIndex(
    (m) =>
      m.id === incoming.id ||
      Boolean(incoming.waMessageId && m.waMessageId === incoming.waMessageId) ||
      Boolean(incoming.clientMsgId && m.clientMsgId === incoming.clientMsgId),
  );
  if (idx >= 0) {
    list[idx] = {...list[idx], ...incoming};
  } else {
    list.push(incoming);
  }
  list.sort((a, b) => a.timestampMs - b.timestampMs);
  return list.slice(-300);
}

const EMPTY_BRIDGE_SNAPSHOT: BridgeLiveSnapshot = {
  reachable: false,
  checkedAt: '',
  isNoaReady: false,
  allMuted: false,
  commandMode: 'unknown',
  contacts: [],
  inquiries: [],
  chatMutes: {},
  chatSummaries: [],
  recentMessages: [],
};

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [syncWarning, setSyncWarning] = useState<string | null>(null);

  const [workspaceMode, setWorkspaceMode] = useState<'v3_home' | 'knowledge_hub' | 'legacy_studio'>('v3_home');
  const [activeTab, setActiveTab] = useState<ActiveTab>('inbox');
  const [settingsSubTab, setSettingsSubTab] = useState<'api' | 'templates'>('api');

  const [conversations, setConversations] = useState<ConversationSummaryDoc[]>([]);
  const [loadingConversations, setLoadingConversations] = useState(true);
  const [whatsappContacts, setWhatsappContacts] = useState<WhatsappContactMemory[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEventDoc[]>([]);
  const [loadingCalendar, setLoadingCalendar] = useState(true);
  const [noaInquiries, setNoaInquiries] = useState<NoaInquiryDoc[]>([]);
  const [firestoreOrderMonitors, setFirestoreOrderMonitors] = useState<OrderMonitorDoc[]>([]);

  const [bridgeSnapshot, setBridgeSnapshot] = useState<BridgeLiveSnapshot>(EMPTY_BRIDGE_SNAPSHOT);
  const [isRefreshingBridge, setIsRefreshingBridge] = useState(false);
  const [deliveryChannel, setDeliveryChannel] = useState<DeliveryChannelMode>(() => {
    try {
      const saved = localStorage.getItem('noa_delivery_channel');
      if (saved === 'auto' || saved === 'local' || saved === 'cloud') return saved;
    } catch {
      // Ignore storage restrictions
    }
    return 'auto';
  });
  const [taskChannelMode, setTaskChannelMode] = useState<TaskChannelMode>('auto');
  const [optimisticMessagesByChat, setOptimisticMessagesByChat] = useState<
    Record<string, UnifiedTimelineMessage[]>
  >({});
  const [bridgeMessagesByChat, setBridgeMessagesByChat] = useState<
    Record<string, BridgeChatMessage[]>
  >({});
  const [bridgeHistoryLoadingKey, setBridgeHistoryLoadingKey] = useState<string | null>(null);
  const [bridgeStreamConnected, setBridgeStreamConnected] = useState(false);
  const [streamChatSummaries, setStreamChatSummaries] = useState<
    Record<string, BridgeChatSummary>
  >({});

  const [selectedChatKey, setSelectedChatKey] = useState<string>('');
  const [highlightedEvent, setHighlightedEvent] = useState<CalendarEventDoc | null>(null);
  const [activeMessages, setActiveMessages] = useState<WhatsAppMessage[]>([]);
  const [activeLogs, setActiveLogs] = useState<DeliveryLogEntry[]>([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [chatFilter, setChatFilter] = useState<UnifiedChatFilter>('all');
  const [mobileShowThread, setMobileShowThread] = useState(false);
  const [mobileDetailsOpen, setMobileDetailsOpen] = useState(false);
  const [ramiInitialContactKey, setRamiInitialContactKey] = useState<string | null>(null);
  const [studioKnowledgeItems, setStudioKnowledgeItems] = useState<
    import('./types/knowledgeHub').ContactKnowledgeItemDoc[]
  >([]);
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

  const [noaConfig, setNoaConfig] = useState<NoaServerConfig>(() => ({
    ...DEFAULT_NOA_SERVER_CONFIG,
    bridgeUrl: getStoredBridgeUrl() || DEFAULT_NOA_SERVER_CONFIG.bridgeUrl,
  }));
  const [noaConfigExistsInDb, setNoaConfigExistsInDb] = useState(false);
  const [noaConfigLoaded, setNoaConfigLoaded] = useState(() => Boolean(getStoredBridgeUrl()));
  const [noaConfigDocId, setNoaConfigDocId] = useState(PRIMARY_NOA_CONFIG_ID);
  const [isSavingNoaConfig, setIsSavingNoaConfig] = useState(false);
  const [bridgeUrlOverride, setBridgeUrlOverride] = useState<string>(() => getStoredBridgeUrl());
  const bridgeAbortRef = useRef<AbortController | null>(null);
  const bridgeRequestGenRef = useRef<number>(0);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
      if (currentUser) {
        void syncOneSignalIfGranted(RAMI_ONESIGNAL_EXTERNAL_ID, currentUser.uid);
      } else {
        setConversations([]);
        setWhatsappContacts([]);
        setCalendarEvents([]);
        setNoaInquiries([]);
        setFirestoreOrderMonitors([]);
        setSelectedChatKey('');
        setHighlightedEvent(null);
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
    void getAllLocalKnowledgeItems().then(setStudioKnowledgeItems).catch(() => {});
  }, []);

  const uid = user?.uid || null;
  const isAdminUser = Boolean(
    user?.emailVerified && user?.email === 'saban94.ituran@gmail.com',
  );

  // Real-time Firestore listener: conversations
  useEffect(() => {
    if (!authReady || !uid) return;
    setLoadingConversations(true);
    return subscribeConversations(
      uid,
      isAdminUser,
      (items) => {
        setConversations(items);
        setLoadingConversations(false);
      },
      () => {
        setLoadingConversations(false);
        setSyncWarning('שגיאה חלקית בסנכרון שיחות מ-Firestore — ניתן להמשיך לעבוד ולרענן.');
      },
    );
  }, [authReady, uid, isAdminUser]);

  // Real-time Firestore listener: whatsapp_contacts (Contact Memory Engine)
  useEffect(() => {
    if (!authReady || !uid) return;
    return subscribeWhatsappContacts(
      uid,
      isAdminUser,
      (contacts) => setWhatsappContacts(contacts),
      () => {
        setSyncWarning('לא ניתן להאזין כעת ל-whatsapp_contacts ב-Firestore — מציג נתונים זמינים.');
      },
    );
  }, [authReady, uid, isAdminUser]);

  // Real-time Firestore listener: calendar_events (Rami online calendar)
  useEffect(() => {
    if (!authReady || !uid) return;
    setLoadingCalendar(true);
    return subscribeCalendarEvents(
      uid,
      isAdminUser,
      (events) => {
        setCalendarEvents(events);
        setLoadingCalendar(false);
      },
      () => {
        setLoadingCalendar(false);
        setSyncWarning('לא ניתן לסנכרן את יומן ראמי מ-Firestore כרגע — בדוק חיבור והרשאות.');
      },
    );
  }, [authReady, uid, isAdminUser]);

  // Real-time Firestore listener: noa_inquiries
  useEffect(() => {
    if (!authReady || !uid) return;
    return subscribeNoaInquiries(
      uid,
      isAdminUser,
      (items) => setNoaInquiries(items),
      () => {
        setSyncWarning('סנכרון פניות חיות מ-Firestore הושהה זמנית.');
      },
    );
  }, [authReady, uid, isAdminUser]);

  // Real-time Firestore listener: order_monitors (Customer Order Monitoring & Comax Verification)
  useEffect(() => {
    if (!authReady || !uid) return;
    return subscribeOrderMonitors(
      uid,
      isAdminUser,
      (items) => setFirestoreOrderMonitors(items),
      () => {
        setSyncWarning('סנכרון ניטור הזמנות מ-Firestore הושהה זמנית.');
      },
    );
  }, [authReady, uid, isAdminUser]);

  // Real-time Firestore listener: dynamic Noa server config
  useEffect(() => {
    if (!authReady || !uid) return;
    return subscribeNoaServerConfig(
      uid,
      isAdminUser,
      ({config, existsInDb, docId}) => {
        const storedLocalUrl = getStoredBridgeUrl();
        const storedUpdatedAtMs = getStoredBridgeUrlUpdatedAt();
        const remoteNormalized = normalizeBridgeUrlInput(config.bridgeUrl);
        const remoteUpdatedAtMs = Number(config.updatedAtMs || 0);
        // Prefer Firestore when it has a newer saved tunnel URL than localStorage so stale
        // cached trycloudflare URLs are automatically replaced across reloads/devices.
        const remoteIsNewer = Boolean(
          remoteNormalized &&
            remoteNormalized !== storedLocalUrl &&
            (!storedLocalUrl || (remoteUpdatedAtMs > 0 && remoteUpdatedAtMs > storedUpdatedAtMs)),
        );
        const effectiveBridgeUrl = remoteIsNewer ? remoteNormalized : storedLocalUrl || remoteNormalized;
        if (remoteIsNewer) {
          setStoredBridgeUrl(remoteNormalized, remoteUpdatedAtMs || Date.now());
          setBridgeUrlOverride(remoteNormalized);
        }
        setNoaConfig({
          ...config,
          bridgeUrl: effectiveBridgeUrl,
        });
        setNoaConfigExistsInDb(existsInDb);
        setNoaConfigDocId(docId);
        setNoaConfigLoaded(true);
      },
      () => {
        setSyncWarning('הגדרות שרת נועה נטענו מערכי ברירת מחדל זמנית.');
        setNoaConfigLoaded(true);
      },
    );
  }, [authReady, uid, isAdminUser]);

  const resolvedBridgeUrl = useMemo(
    () => resolveLocalBridgeUrl(bridgeUrlOverride || noaConfig.bridgeUrl),
    [bridgeUrlOverride, noaConfig.bridgeUrl],
  );

  const [isStudioEditing, setIsStudioEditing] = useState(false);
  const [isContactEditing, setIsContactEditing] = useState(false);
  const isEditingPaused = isStudioEditing || isContactEditing;
  const isEditingPausedRef = useRef(false);
  isEditingPausedRef.current = isEditingPaused;

  const studioServerConfig = useMemo<NoaServerConfig>(
    () => ({...noaConfig, bridgeUrl: bridgeUrlOverride || noaConfig.bridgeUrl}),
    [noaConfig, bridgeUrlOverride],
  );

  // Safe local bridge polling with AbortController + generation guard + strict try/catch so network errors never crash React
  const refreshBridge = useCallback(
    async (overrideUrl?: string) => {
      const targetUrl =
        overrideUrl !== undefined
          ? resolveLocalBridgeUrl(overrideUrl)
          : resolvedBridgeUrl;

      bridgeAbortRef.current?.abort();
      const controller = new AbortController();
      bridgeAbortRef.current = controller;
      const requestGen = ++bridgeRequestGenRef.current;

      setIsRefreshingBridge(true);
      try {
        const snap = await fetchLocalBridgeSnapshot(targetUrl, controller.signal);
        if (requestGen !== bridgeRequestGenRef.current) {
          return;
        }
        setBridgeSnapshot(snap);
        let resolvedMessages = snap.recentMessages || [];
        if (snap.reachable && !snap.statusOnlyMode && resolvedMessages.length === 0 && targetUrl) {
          const allMsgRes = await fetchAllBridgeMessages(targetUrl, 250, controller.signal).catch(() => null);
          if (requestGen !== bridgeRequestGenRef.current) return;
          if (allMsgRes && allMsgRes.ok && allMsgRes.messages.length > 0) {
            resolvedMessages = allMsgRes.messages;
          }
        }
        if (resolvedMessages.length > 0) {
          setBridgeMessagesByChat((prev) => {
            let next: Record<string, BridgeChatMessage[]> | null = null;
            for (const msg of resolvedMessages) {
              const bucketKey = normalizePhoneKey(msg.canonicalKey || msg.phoneKey || msg.chatId) || msg.phoneKey;
              if (!bucketKey || isGroupIdentifier(bucketKey)) continue;
              const current = (next || prev)[bucketKey];
              const updated = mergeBridgeMessageIntoBucket(current, msg);
              if (!next) next = {...prev};
              next[bucketKey] = updated;
            }
            return next || prev;
          });
          setStreamChatSummaries((prev) => {
            let next: Record<string, BridgeChatSummary> | null = null;
            for (const msg of resolvedMessages) {
              const bucketKey = normalizePhoneKey(msg.canonicalKey || msg.phoneKey || msg.chatId) || msg.phoneKey;
              if (!bucketKey || isGroupIdentifier(bucketKey)) continue;
              const currentMap = next || prev;
              const prevSum = currentMap[bucketKey];
              if (!prevSum || msg.timestampMs >= prevSum.lastTimestampMs) {
                if (!next) next = {...prev};
                next[bucketKey] = {
                  key: bucketKey,
                  phoneKey: msg.phoneKey || bucketKey,
                  canonicalKey: msg.canonicalKey || bucketKey,
                  chatId: msg.chatId || toWhatsAppChatJid(bucketKey),
                  rawChatId: msg.rawChatId || prevSum?.rawChatId,
                  lid: msg.lid || prevSum?.lid,
                  displayName:
                    msg.direction === 'inbound' && msg.senderName
                      ? msg.senderName
                      : prevSum?.displayName,
                  lastMessagePreview: msg.text || msg.caption || msg.mediaSummary || '',
                  lastDirection: msg.direction,
                  lastTimestamp: msg.timestamp,
                  lastTimestampMs: msg.timestampMs,
                  messageCount: Math.max(prevSum?.messageCount || 0, 1),
                };
              }
            }
            return next || prev;
          });
        }
      } catch {
        // fetchLocalBridgeSnapshot handles network errors internally; extra guard prevents unhandled rejection
      } finally {
        if (requestGen === bridgeRequestGenRef.current) {
          setIsRefreshingBridge(false);
        }
      }
    },
    [resolvedBridgeUrl],
  );

  const handleUpdateBridgeUrl = useCallback(
    async (rawUrl: string) => {
      const normalized = setStoredBridgeUrl(rawUrl, Date.now());
      resetBridgeHealthCache(normalized);
      // Cancel any in-flight poll against the old trycloudflare URL immediately
      bridgeAbortRef.current?.abort();
      bridgeRequestGenRef.current += 1;

      setBridgeUrlOverride(normalized);
      const nextConfig: NoaServerConfig = {...noaConfig, bridgeUrl: normalized};
      setNoaConfig(nextConfig);
      setNoaConfigLoaded(true);
      setSendError(null);
      setBridgeSnapshot({
        reachable: false,
        checkedAt: '',
        isNoaReady: false,
        allMuted: false,
        commandMode: 'unknown',
        contacts: [],
        inquiries: [],
        chatMutes: {},
      });

      const probePromise = refreshBridge(normalized);
      if (uid) {
        await saveNoaServerConfig({
          docId: noaConfigDocId,
          uid,
          userEmail: user?.email || '',
          existsInDb: noaConfigExistsInDb,
          config: nextConfig,
        }).catch(() => {
          setSyncWarning('שמירת כתובת השרת המקומי ל-Firestore נתקלה בשגיאה זמנית (הכתובת נשמרה מקומית).');
        });
      }
      await probePromise;
    },
    [noaConfig, noaConfigDocId, noaConfigExistsInDb, refreshBridge, uid, user?.email],
  );

  const handleDeliveryChannelChange = useCallback(
    (nextChannel: DeliveryChannelMode) => {
      setDeliveryChannel(nextChannel);
      setSendError(null);
      try {
        localStorage.setItem('noa_delivery_channel', nextChannel);
      } catch {
        // Ignore storage restrictions
      }
      if (nextChannel === 'local' || nextChannel === 'auto') {
        void refreshBridge();
      }
    },
    [refreshBridge],
  );

  useEffect(() => {
    if (!authReady || !uid || !noaConfigLoaded) return;
    if (isEditingPaused) {
      // Pause background live-snapshot polling completely while the user is actively editing forms
      return;
    }

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const scheduleNext = (reachable?: boolean) => {
      if (cancelled) return;
      if (timer) clearTimeout(timer);
      const failures = getBridgeConsecutiveFailures(resolvedBridgeUrl);
      const delayMs = reachable
        ? bridgeStreamConnected
          ? 35000
          : 20000
        : Math.min(120000, 15000 * Math.pow(2, Math.max(0, Math.min(3, failures - 1))));
      timer = setTimeout(() => {
        if (cancelled || isEditingPausedRef.current) {
          scheduleNext(reachable);
          return;
        }
        void refreshBridge(resolvedBridgeUrl).then(() => {
          scheduleNext(getBridgeConsecutiveFailures(resolvedBridgeUrl) === 0);
        });
      }, delayMs);
    };

    const wakeAndRefresh = (preserveMode = false) => {
      if (cancelled || isEditingPausedRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      resetBridgeHealthCache(resolvedBridgeUrl, preserveMode);
      void refreshBridge(resolvedBridgeUrl).then(() => {
        scheduleNext(getBridgeConsecutiveFailures(resolvedBridgeUrl) === 0);
      });
    };

    const handleOnline = () => wakeAndRefresh(false);
    const handleVisibilityChange = () => wakeAndRefresh(true);

    void refreshBridge(resolvedBridgeUrl).then(() => {
      scheduleNext(getBridgeConsecutiveFailures(resolvedBridgeUrl) === 0);
    });

    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      bridgeAbortRef.current?.abort();
    };
  }, [authReady, uid, noaConfigLoaded, resolvedBridgeUrl, refreshBridge, isEditingPaused, bridgeStreamConnected]);

  // Merged live inquiries (Firestore + local bridge fallback)
  const mergedInquiries = useMemo(() => {
    const byKey = new Map<string, NoaInquiryDoc>();
    for (const item of noaInquiries) {
      byKey.set(item.id, item);
    }
    for (const bItem of bridgeSnapshot.inquiries) {
      if (!byKey.has(bItem.id)) {
        byKey.set(bItem.id, bItem);
      }
    }
    return Array.from(byKey.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  }, [noaInquiries, bridgeSnapshot.inquiries]);

  // Merged Order Monitors (Firestore + local bridge order_monitors.json)
  const mergedOrderMonitors = useMemo(() => {
    const byId = new Map<string, OrderMonitorDoc>();
    for (const item of firestoreOrderMonitors) {
      byId.set(item.id, item);
    }
    for (const bItem of bridgeSnapshot.orderMonitors || []) {
      const existing = byId.get(bItem.id);
      if (!existing || (bItem.updatedAtMs || 0) > (existing.updatedAtMs || 0)) {
        byId.set(bItem.id, bItem);
      }
    }
    return Array.from(byId.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  }, [firestoreOrderMonitors, bridgeSnapshot.orderMonitors]);

  // Merged Tasks (Firestore/Config + local bridge noaTasks opened by WhatsApp/Group inquiries)
  const mergedTasks = useMemo(() => {
    const byId = new Map<string, NoaTaskItem>();
    for (const t of noaConfig.tasks) {
      byId.set(t.id, t);
    }
    for (const bt of bridgeSnapshot.tasks || []) {
      const existing = byId.get(bt.id);
      if (!existing || bt.id.startsWith('om_')) {
        byId.set(bt.id, bt);
      }
    }
    return Array.from(byId.values());
  }, [noaConfig.tasks, bridgeSnapshot.tasks]);

  // Merged Contact Memory Map (Canonicalized so @lid merges seamlessly with phoneKey, Firestore takes precedence)
  const contactMemoryByPhoneKey = useMemo(() => {
    const map = new Map<string, WhatsappContactMemory>();
    const combined = mergeContactsByCanonicalKey([
      ...bridgeSnapshot.contacts,
      ...whatsappContacts,
    ]);
    for (const c of combined) {
      if (c.phoneKey && !isGroupIdentifier(c.phoneKey)) {
        const existing = map.get(c.phoneKey);
        map.set(c.phoneKey, existing ? mergeWhatsappContactMemory(existing, c) : c);
      }
    }
    return map;
  }, [whatsappContacts, bridgeSnapshot.contacts]);

  // Map of bridge chatSummaries + live SSE chatSummaries keyed by normalized phoneKey
  const bridgeChatSummaryByKey = useMemo(() => {
    const map = new Map<string, BridgeChatSummary>();
    for (const s of bridgeSnapshot.chatSummaries || []) {
      const pk = normalizePhoneKey(s.phoneKey || s.canonicalKey || s.chatId || s.key) || s.key;
      if (pk && !isGroupIdentifier(pk)) {
        map.set(pk, s);
      }
    }
    for (const [k, s] of Object.entries(streamChatSummaries)) {
      const pk = normalizePhoneKey(k || s.phoneKey || s.canonicalKey || s.chatId) || k;
      if (!pk || isGroupIdentifier(pk)) continue;
      const existing = map.get(pk);
      if (!existing || s.lastTimestampMs >= existing.lastTimestampMs) {
        map.set(pk, s);
      }
    }
    return map;
  }, [bridgeSnapshot.chatSummaries, streamChatSummaries]);

  // Unified Chats combining Firestore conversations + whatsapp_contacts + bridge contacts + live bridge chat summaries
  const unifiedChats: UnifiedChatSummary[] = useMemo(() => {
    const convByPhoneKey = new Map<string, ConversationSummaryDoc>();
    for (const conv of conversations) {
      if (isGroupIdentifier(conv.phone)) continue;
      const pk = normalizePhoneKey(conv.phone) || conv.id;
      if (!convByPhoneKey.has(pk)) {
        convByPhoneKey.set(pk, conv);
      }
    }

    const allKeys = new Set<string>([
      ...convByPhoneKey.keys(),
      ...contactMemoryByPhoneKey.keys(),
      ...bridgeChatSummaryByKey.keys(),
    ]);

    const today = new Date().toISOString().slice(0, 10);
    const list: UnifiedChatSummary[] = [];

    for (const key of allKeys) {
      if (!key || isGroupIdentifier(key)) continue;
      const conv = convByPhoneKey.get(key) || null;
      const mem = contactMemoryByPhoneKey.get(key) || null;
      const bridgeSum = bridgeChatSummaryByKey.get(key) || null;
      const phoneKey = mem?.phoneKey || normalizePhoneKey(conv?.phone || bridgeSum?.phoneKey || key) || key;

      const isHarel = Boolean(
        mem?.identity.isHarel || isHarelContactKey(phoneKey, noaConfig.routingConfig),
      );
      const personalInfo = isPersonalContactKey(mem, phoneKey, noaConfig.routingConfig);
      const scope: ContextScope = personalInfo.isPersonal ? 'personal' : 'business';

      const contactInquiries = mergedInquiries.filter(
        (inq) =>
          inq.contactPhoneKey === phoneKey ||
          (conv && inq.conversationId && inq.conversationId === conv.id),
      );
      const openInq = contactInquiries.find(
        (inq) => inq.status === 'handed_off' || inq.status === 'open',
      );
      const latestInq = openInq || contactInquiries[0] || null;

      const isMuted = Boolean(
        mem?.conversation_state.isMuted ||
          bridgeSnapshot.chatMutes[phoneKey] ||
          latestInq?.status === 'muted',
      );

      const lastTurn = mem?.recent_turns[mem.recent_turns.length - 1] || null;
      const convUpdated = conv?.updatedAtMs || 0;
      const memUpdated = mem?.updatedAtMs || 0;
      const bridgeUpdated = bridgeSum?.lastTimestampMs || 0;
      const latestUpdatedMs = Math.max(convUpdated, memUpdated, bridgeUpdated);

      const previewText =
        bridgeUpdated >= convUpdated && bridgeUpdated >= memUpdated && bridgeSum?.lastMessagePreview
          ? bridgeSum.lastMessagePreview
          : conv?.lastMessagePreview || lastTurn?.text || bridgeSum?.lastMessagePreview || '';
      const lastAt =
        bridgeUpdated >= convUpdated && bridgeUpdated >= memUpdated && bridgeSum?.lastTimestamp
          ? bridgeSum.lastTimestamp
          : conv?.lastMessageAt ||
            (lastTurn?.timestamp ? formatShortTime(lastTurn.timestamp) : '') ||
            bridgeSum?.lastTimestamp ||
            '';

      const allTurnText = [
        previewText,
        ...(mem?.recent_turns || []).map((t) => `${t.text} ${t.mediaSummary || ''}`),
      ].join(' ');

      const hasVoice = /🎤|\[תמלול|הקלטה קולית/i.test(allTurnText);
      const hasImage = /🖼️|\[פענוח תמונה/i.test(allTurnText);
      const hasLocation = Boolean(
        (!personalInfo.isPersonal && mem?.conversation_state.sharedLocation?.mapsUrl) ||
          /maps\.google\.com|google\.com\/maps/i.test(allTurnText),
      );

      const upcomingMeetingsCount = calendarEvents.filter(
        (ev) =>
          (ev.contactPhoneKey === phoneKey || (conv && ev.conversationId === conv.id)) &&
          (ev.status === 'scheduled' || ev.status === 'confirmed') &&
          ev.date >= today,
      ).length;

      const displayName =
        conv?.contactName ||
        mem?.identity.displayName ||
        bridgeSum?.displayName ||
        (!personalInfo.isPersonal && mem?.business_context.companyName) ||
        formatDisplayPhone(bridgeSum?.chatId || phoneKey);

      const sourceLabel = conv && mem
        ? 'Firestore + זיכרון'
        : conv
          ? 'WhatsApp Cloud'
          : mem?.source === 'bridge' || bridgeSum
            ? 'שרת מקומי'
            : 'זיכרון Firestore';

      list.push({
        key: phoneKey,
        phoneKey,
        conversationId: conv?.id || null,
        contactName: displayName,
        displayPhone: formatDisplayPhone(bridgeSum?.lid || conv?.phone || phoneKey),
        scope,
        role: isHarel
          ? 'blocked'
          : personalInfo.isMom
            ? 'family'
            : personalInfo.isFriend
              ? 'friend'
              : mem?.identity.role || 'business',
        isMom: personalInfo.isMom,
        isFriend: personalInfo.isFriend,
        isHarel,
        isGroupBlocked: isGroupIdentifier(phoneKey),
        isMuted,
        hasOpenInquiry: Boolean(openInq),
        inquiryStatus: latestInq?.status || null,
        conversationStatus: conv?.status || 'open',
        unreadCount: conv?.unreadCount || 0,
        windowOpen: conv ? conv.windowOpen : true,
        windowExpiresLabel: conv?.windowExpiresLabel || 'סנכרון זיכרון חי',
        lastMessagePreview: previewText,
        lastMessageAt: lastAt,
        updatedAtMs: latestUpdatedMs,
        hasLocation,
        hasVoice,
        hasImage,
        sourceLabel,
        contactMemory: mem,
        upcomingMeetingsCount,
        avatarUrl: mem?.identity.avatarUrl || '',
      });
    }

    list.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    return list;
  }, [
    conversations,
    contactMemoryByPhoneKey,
    bridgeChatSummaryByKey,
    mergedInquiries,
    bridgeSnapshot.chatMutes,
    calendarEvents,
    noaConfig.routingConfig,
  ]);

  // Keep a valid selected chat whenever list updates
  useEffect(() => {
    if (!unifiedChats.length) return;
    setSelectedChatKey((prev) => {
      if (prev && unifiedChats.some((c) => c.key === prev)) return prev;
      return unifiedChats[0].key;
    });
  }, [unifiedChats]);

  const activeChat = useMemo(
    () => unifiedChats.find((c) => c.key === selectedChatKey) || null,
    [unifiedChats, selectedChatKey],
  );

  const activeConversationSummary = useMemo(
    () =>
      activeChat?.conversationId
        ? conversations.find((c) => c.id === activeChat.conversationId) || null
        : null,
    [activeChat?.conversationId, conversations],
  );

  // Real-time Firestore listeners for active conversation's messages & logs
  useEffect(() => {
    const convId = activeChat?.conversationId;
    if (!authReady || !uid || !convId) {
      setActiveMessages([]);
      setActiveLogs([]);
      return;
    }

    const unsubMessages = subscribeConversationMessages(
      uid,
      isAdminUser,
      convId,
      setActiveMessages,
      () => setSyncWarning('טעינת הודעות שיחה נתקלה בעיכוב זמני.'),
    );
    const unsubLogs = subscribeConversationLogs(
      uid,
      isAdminUser,
      convId,
      setActiveLogs,
      () => {},
    );

    return () => {
      unsubMessages();
      unsubLogs();
    };
  }, [authReady, uid, isAdminUser, activeChat?.conversationId]);

  const unifiedChatsRef = useRef<UnifiedChatSummary[]>(unifiedChats);
  unifiedChatsRef.current = unifiedChats;

  // Real-time SSE stream from local server for all inbound/outbound WhatsApp messages (only when bridge is reachable)
  useEffect(() => {
    if (
      !authReady ||
      !uid ||
      !noaConfigLoaded ||
      !resolvedBridgeUrl ||
      !bridgeSnapshot.reachable ||
      bridgeSnapshot.statusOnlyMode
    ) {
      setBridgeStreamConnected(false);
      return;
    }

    return subscribeBridgeMessageStream(resolvedBridgeUrl, {
      onConnectionChange: (connected) => {
        setBridgeStreamConnected(connected);
      },
      onMessage: (msg) => {
        const msgIdKeys = collectChatIdentifierKeys([
          msg.canonicalKey,
          msg.phoneKey,
          msg.chatId,
          msg.rawChatId,
          msg.lid,
          ...(msg.aliases || []),
        ]);

        // Match existing conversation bucket if one already exists across aliases; otherwise normalize
        const existingChat = unifiedChatsRef.current.find((c) => {
          const chatKeys = collectChatIdentifierKeys([
            c.key,
            c.phoneKey,
            c.displayPhone,
            ...(c.contactMemory?.rawIdentifiers || []),
          ]);
          return chatKeys.some((k) => msgIdKeys.includes(k));
        });

        const bucketKey =
          existingChat?.phoneKey ||
          normalizePhoneKey(msg.canonicalKey || msg.phoneKey || msg.chatId) ||
          msg.phoneKey ||
          msg.chatId;
        if (!bucketKey || isGroupIdentifier(bucketKey)) return;

        setBridgeMessagesByChat((prev) => ({
          ...prev,
          [bucketKey]: mergeBridgeMessageIntoBucket(prev[bucketKey], msg),
        }));

        if (msg.clientMsgId) {
          setOptimisticMessagesByChat((prev) => {
            const list = prev[bucketKey];
            if (!list || !list.some((o) => o.clientMsgId === msg.clientMsgId || o.id === msg.clientMsgId)) {
              return prev;
            }
            return {
              ...prev,
              [bucketKey]: list.filter(
                (o) => o.clientMsgId !== msg.clientMsgId && o.id !== msg.clientMsgId,
              ),
            };
          });
        }

        setStreamChatSummaries((prev) => {
          const prevSum = prev[bucketKey];
          return {
            ...prev,
            [bucketKey]: {
              key: bucketKey,
              phoneKey: msg.phoneKey || bucketKey,
              canonicalKey: msg.canonicalKey || bucketKey,
              chatId: msg.chatId || toWhatsAppChatJid(bucketKey),
              rawChatId: msg.rawChatId || prevSum?.rawChatId,
              lid: msg.lid || prevSum?.lid,
              displayName:
                msg.direction === 'inbound' && msg.senderName
                  ? msg.senderName
                  : prevSum?.displayName,
              lastMessagePreview: msg.text || msg.caption || msg.mediaSummary || '',
              lastDirection: msg.direction,
              lastTimestamp: msg.timestamp,
              lastTimestampMs: msg.timestampMs,
              messageCount: (prevSum?.messageCount || 0) + 1,
            },
          };
        });

        if (
          msg.direction === 'inbound' &&
          !isHarelContactKey(bucketKey, noaConfig.routingConfig) &&
          !bridgeSnapshot.chatMutes[bucketKey]
        ) {
          void playNoaAlertSound();
        }
      },
      onOrderMonitor: (monitor) => {
        setBridgeSnapshot((prev) => {
          const existingList = Array.isArray(prev.orderMonitors) ? prev.orderMonitors : [];
          const idx = existingList.findIndex((item) => item.id === monitor.id);
          const nextMonitors =
            idx >= 0
              ? existingList.map((item, i) => (i === idx ? monitor : item))
              : [monitor, ...existingList];
          return {
            ...prev,
            orderMonitors: nextMonitors,
          };
        });
      },
      onTask: (task) => {
        setBridgeSnapshot((prev) => {
          const existingList = Array.isArray(prev.tasks) ? prev.tasks : [];
          const idx = existingList.findIndex((item) => item.id === task.id);
          const nextTasks =
            idx >= 0
              ? existingList.map((item, i) => (i === idx ? task : item))
              : [task, ...existingList];
          return {
            ...prev,
            tasks: nextTasks,
          };
        });
      },
    });
  }, [
    authReady,
    uid,
    noaConfigLoaded,
    resolvedBridgeUrl,
    bridgeSnapshot.reachable,
    bridgeSnapshot.statusOnlyMode,
    noaConfig.routingConfig,
    bridgeSnapshot.chatMutes,
  ]);

  // Fetch full conversation history from local server whenever activeChat changes or bridge reconnects
  const activeChatQueryTarget = useMemo(() => {
    if (!activeChat) return '';
    const lidIdent = (activeChat.contactMemory?.rawIdentifiers || []).find((id) =>
      String(id).toLowerCase().endsWith('@lid'),
    );
    if (lidIdent) return lidIdent;
    if (activeChat.displayPhone.toLowerCase().endsWith('@lid')) {
      return activeChat.displayPhone;
    }
    return toWhatsAppChatJid(activeChat.phoneKey) || activeChat.phoneKey;
  }, [activeChat]);

  useEffect(() => {
    const phoneKey = activeChat?.phoneKey;
    if (
      !authReady ||
      !uid ||
      !phoneKey ||
      !activeChatQueryTarget ||
      !resolvedBridgeUrl ||
      !bridgeSnapshot.reachable ||
      bridgeSnapshot.statusOnlyMode
    ) {
      setBridgeHistoryLoadingKey(null);
      return;
    }
    const controller = new AbortController();
    setBridgeHistoryLoadingKey(phoneKey);

    void fetchBridgeChatHistory(resolvedBridgeUrl, activeChatQueryTarget, 250, controller.signal)
      .then((res) => {
        if (controller.signal.aborted || !res.ok) return;
        setBridgeMessagesByChat((prev) => {
          let nextList = prev[phoneKey] ? [...prev[phoneKey]] : [];
          for (const item of res.messages) {
            nextList = mergeBridgeMessageIntoBucket(nextList, item);
          }
          return {
            ...prev,
            [phoneKey]: nextList,
          };
        });
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setBridgeHistoryLoadingKey((curr) => (curr === phoneKey ? null : curr));
        }
      });

    return () => {
      controller.abort();
    };
  }, [
    authReady,
    uid,
    activeChat?.phoneKey,
    activeChatQueryTarget,
    resolvedBridgeUrl,
    bridgeSnapshot.reachable,
    bridgeSnapshot.statusOnlyMode,
  ]);

  // Merge local bridge history/live stream + Firestore messages + Contact Memory recent_turns + optimistic sends
  const mergedTimelineMessages: UnifiedTimelineMessage[] = useMemo(() => {
    if (!activeChat) return [];
    const activeAliasKeys = collectChatIdentifierKeys([
      activeChat.key,
      activeChat.phoneKey,
      activeChat.displayPhone,
      activeChatQueryTarget,
      ...(activeChat.contactMemory?.rawIdentifiers || []),
    ]);
    const activeAliasSet = new Set(activeAliasKeys);

    type TimelineItemWithMs = UnifiedTimelineMessage & {_sortMs: number};
    const itemsById = new Map<string, TimelineItemWithMs>();
    const seenWaIds = new Set<string>();
    const seenClientMsgIds = new Set<string>();

    const upsertItem = (candidate: TimelineItemWithMs) => {
      if (candidate.wamid && seenWaIds.has(candidate.wamid)) return;
      if (candidate.clientMsgId && seenClientMsgIds.has(candidate.clientMsgId)) return;
      if (itemsById.has(candidate.id)) return;
      if (candidate.wamid) seenWaIds.add(candidate.wamid);
      if (candidate.clientMsgId) seenClientMsgIds.add(candidate.clientMsgId);
      itemsById.set(candidate.id, candidate);
    };

    // 1. Live bridge history + SSE stream (covers @lid and @c.us directly from server)
    const bridgeBucketMap = new Map<string, BridgeChatMessage>();
    for (const [bucketKey, list] of Object.entries(bridgeMessagesByChat)) {
      const bucketMatches =
        activeAliasSet.has(bucketKey) ||
        activeAliasSet.has(normalizePhoneKey(bucketKey)) ||
        list.some((m) =>
          collectChatIdentifierKeys([
            m.chatId,
            m.rawChatId,
            m.lid,
            m.phoneKey,
            m.canonicalKey,
            ...(m.aliases || []),
          ]).some((k) => activeAliasSet.has(k)),
        );
      if (!bucketMatches) continue;
      for (const m of list) {
        if (!bridgeBucketMap.has(m.id)) {
          bridgeBucketMap.set(m.id, m);
        }
      }
    }

    for (const bm of bridgeBucketMap.values()) {
      upsertItem({
        id: bm.id,
        clientMsgId: bm.clientMsgId,
        wamid: bm.waMessageId,
        direction: bm.direction,
        type: bm.type,
        text: bm.text,
        caption: bm.caption,
        imageUrl: bm.imageUrl,
        mediaUrl: bm.mediaUrl,
        base64: bm.base64,
        mimeType: bm.mimeType,
        productCard: bm.productCard,
        mediaSummary: bm.mediaSummary,
        timestamp: bm.timestamp,
        timestampMs: bm.timestampMs,
        status: bm.status,
        deliveryChannelUsed: bm.channel || 'local',
        origin: 'local_bridge',
        _sortMs: bm.timestampMs,
      });
    }

    // 2. Firestore messages (Cloud API + synced workspace sends)
    activeMessages.forEach((m, idx) => {
      const sortMs = m.timestampMs || toParsedTimestampMs(m.timestamp, Date.now() - (activeMessages.length - idx) * 100);
      const existingValues = Array.from(itemsById.values());
      const normText = m.text.trim();
      const overlapsBridge = existingValues.some(
        (ex) =>
          (m.wamid && ex.wamid === m.wamid) ||
          (m.clientMsgId && ex.clientMsgId === m.clientMsgId) ||
          (ex.direction === m.direction &&
            ex.text.trim() === normText &&
            Math.abs(ex._sortMs - sortMs) < 90000),
      );
      if (overlapsBridge) return;
      upsertItem({
        ...m,
        timestampMs: sortMs,
        origin: 'firestore',
        _sortMs: sortMs,
      });
    });

    // 3. Contact memory recent_turns fallback (only when not already covered by server history/Firestore)
    const turns = activeChat.contactMemory?.recent_turns || [];
    turns.forEach((turn, idx) => {
      const direction: 'inbound' | 'outbound' =
        turn.role === 'assistant' ? 'outbound' : 'inbound';
      const normText = turn.text.trim();
      const sortMs = toParsedTimestampMs(turn.timestamp, idx);
      const existingValues = Array.from(itemsById.values());
      const overlaps = existingValues.some(
        (ex) =>
          ex.direction === direction &&
          ex.text.trim() === normText &&
          Math.abs(ex._sortMs - sortMs) < 90000,
      );
      if (overlaps) return;

      const hasMedia = Boolean(
        turn.imageUrl ||
          turn.mediaUrl ||
          turn.base64 ||
          turn.attachment?.url ||
          turn.attachment?.imageUrl ||
          turn.productCard?.imageUrl,
      );
      upsertItem({
        id: `mem_turn_${idx}_${turn.timestamp || idx}`,
        direction,
        type: hasMedia ? 'image' : 'text',
        text: turn.text,
        caption: turn.caption,
        imageUrl: turn.imageUrl,
        mediaUrl: turn.mediaUrl,
        base64: turn.base64,
        mimeType: turn.mimeType,
        attachment: turn.attachment,
        productCard: turn.productCard,
        mediaSummary: turn.mediaSummary,
        timestamp: formatShortTime(turn.timestamp),
        timestampMs: sortMs,
        status: direction === 'outbound' ? 'delivered' : 'read',
        origin: 'memory',
        _sortMs: sortMs,
      });
    });

    // 4. Optimistic UI sends (kept if failed or until server confirms via id/clientMsgId)
    const optList = optimisticMessagesByChat[activeChat.phoneKey] || [];
    for (const opt of optList) {
      const sortMs = opt.timestampMs || Date.now();
      if (opt.status !== 'failed') {
        const existingValues = Array.from(itemsById.values());
        const normText = opt.text.trim();
        const confirmed = existingValues.some(
          (ex) =>
            (opt.clientMsgId && ex.clientMsgId === opt.clientMsgId) ||
            ex.id === opt.id ||
            (ex.direction === opt.direction &&
              ex.text.trim() === normText &&
              Math.abs(ex._sortMs - sortMs) < 45000),
        );
        if (confirmed) continue;
      }
      upsertItem({
        ...opt,
        timestampMs: sortMs,
        _sortMs: sortMs,
      });
    }

    return Array.from(itemsById.values())
      .sort((a, b) => a._sortMs - b._sortMs)
      .map(({_sortMs: _ignored, ...msg}) => msg);
  }, [
    activeChat,
    activeChatQueryTarget,
    bridgeMessagesByChat,
    activeMessages,
    optimisticMessagesByChat,
  ]);

  const activeLinkedEvents = useMemo(() => {
    if (!activeChat) return [];
    return calendarEvents.filter(
      (ev) =>
        ev.contactPhoneKey === activeChat.phoneKey ||
        (activeChat.conversationId && ev.conversationId === activeChat.conversationId),
    );
  }, [activeChat, calendarEvents]);

  const chatCounts = useMemo(
    () => ({
      all: unifiedChats.length,
      business: unifiedChats.filter((c) => c.scope === 'business').length,
      personal: unifiedChats.filter((c) => c.scope === 'personal').length,
      openInquiries: unifiedChats.filter((c) => c.hasOpenInquiry).length,
    }),
    [unifiedChats],
  );

  const filteredChats = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return unifiedChats.filter((chat) => {
      if (chatFilter === 'business' && chat.scope !== 'business') return false;
      if (chatFilter === 'personal' && chat.scope !== 'personal') return false;
      if (chatFilter === 'open_inquiries' && !chat.hasOpenInquiry) return false;
      if (!q) return true;
      const bizCompany =
        chat.scope === 'business' ? chat.contactMemory?.business_context.companyName || '' : '';
      const bizSites =
        chat.scope === 'business'
          ? (chat.contactMemory?.business_context.sites || []).join(' ')
          : '';
      return (
        chat.contactName.toLowerCase().includes(q) ||
        chat.displayPhone.toLowerCase().includes(q) ||
        chat.phoneKey.toLowerCase().includes(q) ||
        chat.lastMessagePreview.toLowerCase().includes(q) ||
        bizCompany.toLowerCase().includes(q) ||
        bizSites.toLowerCase().includes(q)
      );
    });
  }, [unifiedChats, searchQuery, chatFilter]);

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

  // Unified Order Monitoring & Comax Verification Handlers (used by both Mobile Hub & Studio)
  const handleIngestOrderMonitor = async (
    input: OrderMonitorIngestInput,
  ): Promise<OrderMonitorDoc | null> => {
    if (!uid) return null;
    if (isNormalizedOutputSelfLoop(input.rawRequestText, {allowComaxRawIngest: true})) {
      setSyncWarning('זוהתה הודעת פלט מנורמלת (מניעת לולאת ניתוח עצמי).');
      return null;
    }

    const extractedMeta = extractOrderMetadataFromText(input.rawRequestText);
    const matchedGroup = findWatchedOrderGroup(input.sourceGroupId, input.sourceGroupName);
    const resolvedGroupId = matchedGroup?.id || String(input.sourceGroupId || '').trim();
    const resolvedGroupName = matchedGroup?.name || String(input.sourceGroupName || '').trim();

    if (
      (input.rawPhone && isHarelContactKey(input.rawPhone, noaConfig.routingConfig)) ||
      (extractedMeta.normalizedPhone &&
        isHarelContactKey(extractedMeta.normalizedPhone, noaConfig.routingConfig))
    ) {
      setSyncWarning('מספר חסום לניטור הזמנה.');
      return null;
    }

    const resolvedRawPhone = input.rawPhone.trim() || extractedMeta.normalizedPhone;
    const groupDigits = resolvedGroupId.replace(/\D+/g, '').slice(-14);
    const groupFallbackKey = groupDigits ? `grp_${groupDigits}` : '';
    const phoneKey =
      (!isGroupIdentifier(resolvedRawPhone) ? normalizePhoneKey(resolvedRawPhone) : '') ||
      groupFallbackKey;

    if (!phoneKey) {
      setSyncWarning('יש להזין מספר טלפון או לבחור קבוצת מקור תקינה.');
      return null;
    }

    const catalogRes = await getLiveSabanCatalog(false).catch(() => ({items: []}));
    let existingContact = phoneKey.startsWith('grp_')
      ? null
      : contactMemoryByPhoneKey.get(phoneKey) || null;

    // Unify any @lid / alias contacts referenced in metadata into the canonical phoneKey card
    if (!phoneKey.startsWith('grp_') && !phoneKey.startsWith('lid_')) {
      const lidCandidateKeys = new Set(
        collectChatIdentifierKeys([
          ...extractedMeta.whatsappIds,
          input.rawPhone,
          phoneKey,
        ]).map((k) => normalizePhoneKey(k) || k),
      );
      const orphanLidDocs = whatsappContacts.filter(
        (c) =>
          c.phoneKey !== phoneKey &&
          c.phoneKey.startsWith('lid_') &&
          (lidCandidateKeys.has(c.phoneKey) ||
            (c.rawIdentifiers || []).some((id) => lidCandidateKeys.has(normalizePhoneKey(id) || id))),
      );
      for (const orphan of orphanLidDocs) {
        existingContact = existingContact
          ? mergeWhatsappContactMemory(existingContact, orphan)
          : mergeWhatsappContactMemory(
              {...orphan, phoneKey},
              orphan,
            );
        void deleteWhatsappContactInFirestore(orphan.phoneKey).catch(() => {});
      }
      if (extractedMeta.whatsappIds.length > 0 || orphanLidDocs.length > 0) {
        const mergedRawIds = Array.from(
          new Set([
            ...(existingContact?.rawIdentifiers || []),
            phoneKey,
            ...extractedMeta.whatsappIds,
          ].filter(Boolean)),
        );
        void upsertWhatsappContactState({
          uid,
          phoneKey,
          existing: existingContact,
          rawIdentifiers: mergedRawIds,
          displayName:
            existingContact?.identity.displayName ||
            input.customerName ||
            extractedMeta.accountName ||
            extractedMeta.senderName,
          scope: 'business',
        }).catch(() => {});
      }
    }

    const draft = buildOrderMonitorDraft({
      uid,
      rawPhone: isGroupIdentifier(resolvedRawPhone) ? '' : resolvedRawPhone,
      contact: existingContact,
      fallbackName: input.customerName || extractedMeta.senderName || extractedMeta.companyName,
      rawRequestText: input.rawRequestText,
      catalog: catalogRes.items,
      targetSite: input.targetSite || extractedMeta.targetSite,
      unloadingType: input.unloadingType || extractedMeta.unloadingType,
      requestedTime: input.requestedTime,
      sourceChannel: 'manual',
      sourceGroupId: resolvedGroupId || undefined,
      sourceGroupName: resolvedGroupName || undefined,
    });

    const created = await createOrderMonitorInFirestore({uid, monitor: draft});
    const intakeLabel = created.intakeType === 'inquiry' ? 'פניה' : 'הזמנה';

    // Save linked task for Rami (Comax & deposit balance verification / group intake action)
    const todayDate = new Date().toISOString().slice(0, 10);
    const linkedTask: NoaTaskItem = {
      id: `om_task_${created.id.slice(-8)}`,
      kind: 'work',
      title: created.sourceGroupName
        ? `[${intakeLabel}] ${created.sourceGroupName} · ${created.contactName}`
        : `ניטור קומקס: ${created.contactName} (${formatDisplayPhone(created.contactPhoneKey)})`,
      dueDate: todayDate,
      dueTime: formatNowTime(),
      place: created.targetSite || created.openDepositsSummary || 'בדיקת קומקס ופיקדונות',
      leadMin: 15,
      status: 'active',
    };
    const nextTasks = [linkedTask, ...noaConfig.tasks.filter((t) => t.id !== linkedTask.id)];
    setNoaConfig((prev) => ({...prev, tasks: nextTasks}));
    void handleSaveNoaConfigSafe({...noaConfig, tasks: nextTasks});

    if (created.inquiryOpened) {
      void createNoaInquiryInFirestore({
        uid,
        contactPhoneKey: created.contactPhoneKey,
        contactName: created.sourceGroupName
          ? `${created.contactName} · ${created.sourceGroupName}`
          : created.contactName,
        scope: 'business',
        category: created.intakeType === 'inquiry' ? 'handoff' : 'order',
        summary: `[${intakeLabel}] ${created.intakeTypeReason || created.exceptionReason || created.rawRequestText.slice(0, 160)}`,
        status: 'handed_off',
        assignee: 'ראמי',
      }).catch(() => {});
    }

    let bridgeNotified = false;
    if (bridgeSnapshot.reachable && resolvedBridgeUrl) {
      const bridgeRes = await ingestOrderMonitorOnBridge(resolvedBridgeUrl, created);
      bridgeNotified = bridgeRes.ok;
      if (bridgeRes.ok) {
        void refreshBridge();
      }
    }

    // Fallback to cloud WhatsApp + OneSignal Push when local bridge is unreachable
    if (!bridgeNotified) {
      const alertText = buildOrderMonitorWhatsAppAlert(created);
      void Promise.all([
        dispatchOwnerTextToRamiWhatsApp({
          text: alertText,
          ownerPhone: noaConfig.ownerPhone || '972508861080',
          bridgeUrl: resolvedBridgeUrl,
          bridgeReachable: bridgeSnapshot.reachable,
        }),
        triggerOneSignalPushViaServer({
          title: created.sourceGroupName
            ? `${created.intakeType === 'inquiry' ? '💬 פניה' : '📦 הזמנה'} מקבוצת ${created.sourceGroupName} · ${created.contactName}`
            : `📦 ממתין לאישור רמי: ${created.contactName}`,
          message:
            created.intakeTypeReason ||
            created.exceptionReason ||
            `${created.verifiedItems.length} מאומתים · ${created.unrecognizedItems.length} לבדיקה`,
          category: 'handoff',
          dedupKey: `om_ingest_${created.id}`,
          url: created.sourceGroupId ? '/?screen=group_intake' : '/?screen=knowledge',
          ignoreMute: true,
          bridgeUrl: resolvedBridgeUrl,
          bridgeReachable: bridgeSnapshot.reachable,
          data: {
            monitorId: created.id,
            phoneKey: created.contactPhoneKey,
            sourceGroupId: created.sourceGroupId || '',
            intakeType: created.intakeType || '',
          },
        }),
      ]);
    }

    return created;
  };

  const handleApproveOrderMonitor = async (monitor: OrderMonitorDoc): Promise<void> => {
    const existsInFirestore = firestoreOrderMonitors.some((m) => m.id === monitor.id);
    if (existsInFirestore) {
      await approveOrderMonitorInFirestore(monitor);
    } else if (uid) {
      await createOrderMonitorInFirestore({
        uid,
        monitor: {
          ...monitor,
          status: 'approved_for_comax',
          approvedAtIL: formatIsraelClock(Date.now()),
        },
      });
    }

    let bridgeNotified = false;
    if (bridgeSnapshot.reachable && resolvedBridgeUrl) {
      const res = await approveOrderMonitorOnBridge(resolvedBridgeUrl, monitor.id);
      bridgeNotified = res.ok;
      if (res.ok) void refreshBridge();
    }

    if (!bridgeNotified) {
      void dispatchOwnerTextToRamiWhatsApp({
        text: `✅ *אושר להזנה בקומקס* (${formatIsraelClock()})\n• לקוח: ${monitor.contactName} (${formatDisplayPhone(monitor.contactPhoneKey)})\n• פקודה לאחר הזנה: *קומקס ${monitor.contactPhoneKey} <מספר>*`,
        ownerPhone: noaConfig.ownerPhone || '972508861080',
        bridgeUrl: resolvedBridgeUrl,
        bridgeReachable: bridgeSnapshot.reachable,
      });
    }
  };

  const handleMatchOrderUnrecognizedItem = async (
    monitor: OrderMonitorDoc,
    itemId: string,
    sku: string,
    assignedName: string,
  ): Promise<void> => {
    const cleanSku = sku.trim().toUpperCase();
    const cleanName = assignedName.trim();
    const existsInFirestore = firestoreOrderMonitors.some((m) => m.id === monitor.id);
    let matchedRawText = '';

    if (existsInFirestore) {
      const targetItem = monitor.unrecognizedItems.find((u) => u.id === itemId);
      matchedRawText = targetItem?.rawText || '';
      await matchUnrecognizedItemInFirestore({
        monitor,
        itemId,
        sku: cleanSku,
        assignedName: cleanName,
      });
    } else if (uid) {
      const nowIL = formatIsraelClock(Date.now());
      let matchedItem: OrderUnrecognizedItem | null = null;
      const nextUnrecognized: OrderUnrecognizedItem[] = monitor.unrecognizedItems.map((u) => {
        if (u.id !== itemId) return u;
        matchedItem = u;
        matchedRawText = u.rawText;
        return {
          ...u,
          status: 'matched' as const,
          statusLabel: `שויך למק״ט ${cleanSku}`,
          assignedSku: cleanSku,
          assignedName: cleanName || u.rawText,
          matchedAtIL: nowIL,
        };
      });
      const nextVerified: OrderVerifiedItem[] = [...monitor.verifiedItems];
      if (matchedItem) {
        const hit = matchedItem as OrderUnrecognizedItem;
        nextVerified.push({
          id: `vi_match_${Date.now().toString(36)}`,
          sku: cleanSku,
          name: cleanName || hit.rawText,
          quantity: hit.requestedQty,
          unit: hit.requestedUnit || 'יחידה',
          rawText: hit.rawText,
          source: 'manual_match',
        });
      }
      await createOrderMonitorInFirestore({
        uid,
        monitor: {
          ...monitor,
          verifiedItems: nextVerified,
          unrecognizedItems: nextUnrecognized,
        },
      });
    }

    // Persist the SKU slang mapping into the contact's knowledge archive for future chats
    if (uid && monitor.contactPhoneKey && matchedRawText) {
      const existingContact = contactMemoryByPhoneKey.get(monitor.contactPhoneKey) || null;
      void upsertWhatsappContactState({
        uid,
        phoneKey: monitor.contactPhoneKey,
        existing: existingContact,
        displayName: monitor.contactName,
        scope: 'business',
      })
        .then(() =>
          upsertContactKnowledgeItemInFirestore({
            uid,
            item: {
              id: `know_sku_${cleanSku}_${Date.now().toString(36)}`,
              ownerId: uid,
              contactPhoneKey: monitor.contactPhoneKey,
              scope: 'business',
              category: 'product_rule',
              title: `שיוך מק״ט ידני: ${cleanSku}`,
              content: `ביטוי לקוח: "${matchedRawText}" -> מק״ט קומקס מאומת: [${cleanSku}] ${cleanName || matchedRawText} (${formatIsraelClock()})`,
              source: 'manual',
              pinned: true,
              createdAtMs: Date.now(),
              updatedAtMs: Date.now(),
            },
          }),
        )
        .catch(() => {});
    }

    if (bridgeSnapshot.reachable && resolvedBridgeUrl) {
      const res = await matchOrderUnrecognizedItemOnBridge(
        resolvedBridgeUrl,
        monitor.id,
        itemId,
        cleanSku,
        cleanName,
      );
      if (res.ok) void refreshBridge();
    }
  };

  const handleRecordComaxOrderNumber = async (
    monitor: OrderMonitorDoc,
    comaxOrderNumber: string,
  ): Promise<void> => {
    const cleanOrderNo = comaxOrderNumber.trim();
    if (!cleanOrderNo) return;
    const nowIL = formatIsraelClock(Date.now());
    const targetAliasSet = new Set(
      collectChatIdentifierKeys([monitor.contactPhoneKey, monitor.rawPhone]).map(
        (k) => normalizePhoneKey(k) || k,
      ),
    );
    targetAliasSet.add(monitor.contactPhoneKey);

    const existingContact =
      contactMemoryByPhoneKey.get(monitor.contactPhoneKey) ||
      Array.from(contactMemoryByPhoneKey.values()).find(
        (c) =>
          targetAliasSet.has(c.phoneKey) ||
          (c.rawIdentifiers || []).some((id) => targetAliasSet.has(normalizePhoneKey(id) || id)),
      ) ||
      null;

    const closingDetails = resolveComaxClosingDetails({
      monitor,
      comaxOrderNumber: cleanOrderNo,
      existingContact,
    });

    const existsInFirestore = firestoreOrderMonitors.some((m) => m.id === monitor.id);

    if (existsInFirestore && monitor.status !== 'comax_recorded') {
      await recordComaxOrderInFirestore({
        monitor,
        comaxOrderNumber: cleanOrderNo,
        targetSite: closingDetails.inferredSite,
        unloadingType: closingDetails.inferredUnloading,
      });
    } else if (!existsInFirestore && uid) {
      await createOrderMonitorInFirestore({
        uid,
        monitor: {
          ...monitor,
          status: 'comax_recorded',
          comaxOrderNumber: cleanOrderNo,
          targetSite: monitor.targetSite || closingDetails.inferredSite || '',
          unloadingType: monitor.unloadingType || closingDetails.inferredUnloading || '',
          inquiryOpened: false,
          unrecognizedItems: monitor.unrecognizedItems.map((u) =>
            u.status === 'matched'
              ? u
              : {
                  ...u,
                  status: 'matched' as const,
                  statusLabel: `נסגר עם קומקס #${cleanOrderNo}`,
                  assignedSku: u.assignedSku || `COMAX-${cleanOrderNo}`,
                  assignedName: u.assignedName || u.rawText,
                  matchedAtIL: nowIL,
                },
          ),
          approvedAtIL: monitor.approvedAtIL || nowIL,
          comaxRecordedAtIL: nowIL,
          inHistory: true,
        },
      });
    }

    // Auto-close sibling pending/approved monitors belonging to the same inquiry/order/customer
    const siblingMonitors = firestoreOrderMonitors.filter((m) => {
      if (m.id === monitor.id) return false;
      if (m.status !== 'pending_rami_approval' && m.status !== 'approved_for_comax') return false;
      const mKey = normalizePhoneKey(m.contactPhoneKey) || m.contactPhoneKey;
      if (!targetAliasSet.has(m.contactPhoneKey) && !targetAliasSet.has(mKey)) return false;
      return (
        (m.comaxCustomerId && m.comaxCustomerId === cleanOrderNo) ||
        m.rawRequestText.includes(cleanOrderNo) ||
        Boolean(m.inquiryOpened) ||
        m.rawRequestText.trim() === monitor.rawRequestText.trim()
      );
    });
    for (const sibling of siblingMonitors) {
      void recordComaxOrderInFirestore({
        monitor: sibling,
        comaxOrderNumber: cleanOrderNo,
        targetSite: closingDetails.inferredSite,
        unloadingType: closingDetails.inferredUnloading,
      }).catch(() => {});
    }

    // Auto-close matching open inquiries for this customer
    const openMatchingInquiries = noaInquiries.filter((inq) => {
      if (inq.status === 'done') return false;
      const inqKey = normalizePhoneKey(inq.contactPhoneKey) || inq.contactPhoneKey;
      return targetAliasSet.has(inq.contactPhoneKey) || targetAliasSet.has(inqKey);
    });
    for (const inq of openMatchingInquiries) {
      void updateNoaInquiryStatusInFirestore(inq.id, 'done').catch(() => {});
    }
    if (bridgeSnapshot.reachable && resolvedBridgeUrl && monitor.contactPhoneKey) {
      void resolveInquiriesOnLocalBridge(resolvedBridgeUrl, {
        inquiryIds: openMatchingInquiries.map((inq) => inq.id),
        phoneKeys: Array.from(targetAliasSet),
        status: 'done',
      }).catch(() => {});
    }

    // Complete any linked tasks for this monitor and its auto-closed siblings
    const taskIdsToComplete = new Set([
      `om_task_${monitor.id.slice(-8)}`,
      ...siblingMonitors.map((s) => `om_task_${s.id.slice(-8)}`),
    ]);
    if (noaConfig.tasks.some((t) => taskIdsToComplete.has(t.id) && t.status !== 'done')) {
      const nextTasks: NoaTaskItem[] = noaConfig.tasks.map((t) =>
        taskIdsToComplete.has(t.id) ? {...t, status: 'done'} : t,
      );
      setNoaConfig((prev) => ({...prev, tasks: nextTasks}));
      void handleSaveNoaConfigSafe({...noaConfig, tasks: nextTasks});
    }

    // Promote Comax order record into contact memory & permanent knowledge archive + populate site/unloading
    if (uid && monitor.contactPhoneKey) {
      const prevSummary = existingContact?.business_context.openOrdersSummary || '';
      const itemsLine = monitor.verifiedItems
        .slice(0, 4)
        .map((v) => `${v.quantity} ${v.unit} ${v.productName || v.name}`)
        .join(', ');
      const newSummaryLine = `קומקס #${cleanOrderNo} (${nowIL}): ${itemsLine || monitor.rawRequestText.slice(0, 80)}`;
      const mergedSummary = [newSummaryLine, prevSummary].filter(Boolean).join(' | ').slice(0, 1400);
      const nextSites = Array.from(
        new Set(
          [
            closingDetails.inferredSite,
            monitor.targetSite,
            ...(existingContact?.business_context.sites || []),
          ].filter(Boolean),
        ),
      ).slice(0, 30);

      void upsertWhatsappContactState({
        uid,
        phoneKey: monitor.contactPhoneKey,
        existing: existingContact,
        rawIdentifiers: Array.from(
          new Set([
            ...(existingContact?.rawIdentifiers || []),
            monitor.contactPhoneKey,
            monitor.rawPhone,
          ].filter(Boolean)),
        ),
        displayName:
          existingContact?.identity.displayName ||
          monitor.accountName ||
          monitor.contactName,
        scope: 'business',
        businessPatch: {
          customerNo: closingDetails.resolvedCustomerNo,
          companyName: closingDetails.resolvedAccountName,
          sites: nextSites,
          defaultUnloading: closingDetails.inferredUnloading,
          openOrdersSummary: mergedSummary,
          lastOrderAt: new Date().toISOString(),
        },
        appendTurn: {
          role: 'assistant',
          text: `הזמנת קומקס #${cleanOrderNo} תועדה להיסטוריה (${nowIL})${itemsLine ? `: ${itemsLine}` : ''}.`,
          timestamp: new Date().toISOString(),
        },
      })
        .then(() =>
          upsertContactKnowledgeItemInFirestore({
            uid,
            item: {
              id: `know_comax_${cleanOrderNo.replace(/[^a-zA-Z0-9_-]/g, '')}_${Date.now().toString(36)}`,
              ownerId: uid,
              contactPhoneKey: monitor.contactPhoneKey,
              scope: 'business',
              category: 'general',
              title: `הזמנת קומקס #${cleanOrderNo}`,
              content: `תועד בשעון ${nowIL}. אתר: ${closingDetails.inferredSite || monitor.targetSite || 'לא צוין'} · פריקה: ${closingDetails.inferredUnloading || 'לפי סידור'}. פריטים: ${itemsLine || monitor.rawRequestText.slice(0, 200)}`,
              source: 'manual',
              pinned: true,
              createdAtMs: Date.now(),
              updatedAtMs: Date.now(),
            },
          }),
        )
        .catch(() => {});
    }

    let bridgeSynced = false;
    if (bridgeSnapshot.reachable && resolvedBridgeUrl) {
      const res = await recordComaxOrderNumberOnBridge(
        resolvedBridgeUrl,
        monitor.id,
        cleanOrderNo,
      );
      bridgeSynced = res.ok;
      if (res.ok) void refreshBridge();
    }

    if (!bridgeSynced) {
      void dispatchOwnerTextToRamiWhatsApp({
        text: `🧾 *הזמנת קומקס #${cleanOrderNo} תועדה להיסטוריה*\n• לקוח: ${monitor.contactName} (${formatDisplayPhone(monitor.contactPhoneKey)})\n• שעון ישראל: ${nowIL}\n• שולב בדוח היומי ובשליפת הידע של נועה.`,
        ownerPhone: noaConfig.ownerPhone || '972508861080',
        bridgeUrl: resolvedBridgeUrl,
        bridgeReachable: bridgeSnapshot.reachable,
      });
    }
  };

  const handleOpenOrderMonitorInquiry = async (monitor: OrderMonitorDoc): Promise<void> => {
    const existsInFirestore = firestoreOrderMonitors.some((m) => m.id === monitor.id);
    if (existsInFirestore) {
      await markOrderMonitorInquiryInFirestore(monitor.id);
    } else if (uid) {
      await createOrderMonitorInFirestore({
        uid,
        monitor: {...monitor, inquiryOpened: true},
      });
    }

    if (uid) {
      await createNoaInquiryInFirestore({
        uid,
        contactPhoneKey: monitor.contactPhoneKey,
        contactName: monitor.contactName,
        scope: 'business',
        category: 'order',
        summary: `פנייה מניטור הזמנות (${getOrderMonitorStatusLabel(monitor.status)}): ${monitor.exceptionReason || monitor.rawRequestText.slice(0, 140)}`,
        status: 'handed_off',
        assignee: 'ראמי',
      }).catch(() => {});
    }

    let bridgeNotified = false;
    if (bridgeSnapshot.reachable && resolvedBridgeUrl) {
      const res = await openOrderMonitorInquiryOnBridge(resolvedBridgeUrl, monitor.id);
      bridgeNotified = res.ok;
      if (res.ok) void refreshBridge();
    }

    if (!bridgeNotified) {
      const alertText = buildOrderMonitorWhatsAppAlert(monitor);
      void Promise.all([
        dispatchOwnerTextToRamiWhatsApp({
          text: alertText,
          ownerPhone: noaConfig.ownerPhone || '972508861080',
          bridgeUrl: resolvedBridgeUrl,
          bridgeReachable: bridgeSnapshot.reachable,
        }),
        triggerOneSignalPushViaServer({
          title: `🚨 פנייה מניטור הזמנות: ${monitor.contactName}`,
          message:
            monitor.exceptionReason ||
            `${monitor.unrecognizedItems.filter((u) => u.status !== 'matched').length} פריטים לבדיקה`,
          category: 'handoff',
          dedupKey: `om_inq_${monitor.id}_${Math.floor(Date.now() / 10000)}`,
          url: '/?screen=knowledge',
          ignoreMute: true,
          bridgeUrl: resolvedBridgeUrl,
          bridgeReachable: bridgeSnapshot.reachable,
          data: {monitorId: monitor.id, phoneKey: monitor.contactPhoneKey},
        }),
      ]);
    }
  };

  const handleNotifyRamiGroupMonitor = async (monitor: OrderMonitorDoc): Promise<void> => {
    const alertText = buildOrderMonitorWhatsAppAlert(monitor);
    const intakeLabel = monitor.intakeType === 'inquiry' ? 'פניה' : 'הזמנה';
    await Promise.all([
      dispatchOwnerTextToRamiWhatsApp({
        text: alertText,
        ownerPhone: noaConfig.ownerPhone || '972508861080',
        bridgeUrl: resolvedBridgeUrl,
        bridgeReachable: bridgeSnapshot.reachable,
      }),
      triggerOneSignalPushViaServer({
        title: monitor.sourceGroupName
          ? `${monitor.intakeType === 'inquiry' ? '💬 פניה' : '📦 הזמנה'} מקבוצת ${monitor.sourceGroupName}`
          : `[${intakeLabel}] עדכון לראמי: ${monitor.contactName}`,
        message:
          monitor.intakeTypeReason ||
          monitor.exceptionReason ||
          monitor.rawRequestText.slice(0, 140),
        category: 'handoff',
        dedupKey: `om_notify_${monitor.id}_${Math.floor(Date.now() / 10000)}`,
        url: '/?screen=group_intake',
        ignoreMute: true,
        bridgeUrl: resolvedBridgeUrl,
        bridgeReachable: bridgeSnapshot.reachable,
        data: {monitorId: monitor.id, phoneKey: monitor.contactPhoneKey},
      }),
    ]);
  };

  if (workspaceMode === 'v3_home') {
    return (
      <NoaV3Dashboard
        bridgeSnapshot={bridgeSnapshot}
        isRefreshingBridge={isRefreshingBridge}
        onRefreshBridge={() => void refreshBridge(resolvedBridgeUrl)}
        inquiries={mergedInquiries}
        orderMonitors={mergedOrderMonitors}
        contacts={Array.from(contactMemoryByPhoneKey.values())}
        onApproveMonitor={handleApproveOrderMonitor}
        onMarkHandleMyself={async (itemId, kind) => {
          if (kind === 'inquiry') {
            await updateNoaInquiryStatusInFirestore(itemId, 'muted').catch(() => {});
          } else {
            const mon = mergedOrderMonitors.find((m) => m.id === itemId);
            if (mon) {
              await handleOpenOrderMonitorInquiry(mon).catch(() => {});
            }
          }
        }}
        onToggleMuteChat={async (chatId, mute) => {
          await toggleChatMuteOnLocalBridge(resolvedBridgeUrl, chatId, mute).catch(() => {});
          void refreshBridge(resolvedBridgeUrl);
        }}
        onTeachIdentity={async (phoneKey, role) => {
          const existingContact = contactMemoryByPhoneKey.get(phoneKey) || null;
          const nextScope = role === 'family' ? 'personal' : 'business';
          await upsertWhatsappContactState({
            uid: user.uid,
            phoneKey,
            existing: existingContact,
            scope: nextScope,
          }).catch(() => {});
        }}
        onSaveDraftReply={async (_itemId, draftText) => {
          try {
            localStorage.setItem(`noa_v3_draft_${_itemId}`, draftText);
          } catch {
            // ignore storage restrictions
          }
        }}
        onOpenKnowledgeHub={() => setWorkspaceMode('knowledge_hub')}
        onOpenLegacyStudio={() => setWorkspaceMode('legacy_studio')}
      />
    );
  }

  if (workspaceMode === 'knowledge_hub') {
    return (
      <NoaKnowledgeHubApp
        user={user}
        isAdminUser={isAdminUser}
        cloudContacts={Array.from(contactMemoryByPhoneKey.values())}
        rawCloudContacts={whatsappContacts}
        bridgeMessages={bridgeSnapshot.recentMessages || []}
        inquiries={mergedInquiries}
        orderMonitors={mergedOrderMonitors}
        noaConfig={noaConfig}
        bridgeUrl={resolvedBridgeUrl}
        bridgeReachable={bridgeSnapshot.reachable}
        onSaveNoaConfig={(next) => handleSaveNoaConfigSafe(next)}
        onIngestOrderMonitor={handleIngestOrderMonitor}
        onApproveOrderMonitor={handleApproveOrderMonitor}
        onMatchUnrecognizedItem={handleMatchOrderUnrecognizedItem}
        onRecordComaxOrder={handleRecordComaxOrderNumber}
        onOpenOrderInquiry={handleOpenOrderMonitorInquiry}
        onNotifyRamiMonitor={handleNotifyRamiGroupMonitor}
        onCreateRamiTask={async (input) => {
          const res = await handleCreateSyncedTask(input);
          return {
            task: res.task,
            savedToCalendar: res.savedToCalendar,
            bridgeOk: res.dispatch.ok,
          };
        }}
        onRefreshBridge={() => void refreshBridge(resolvedBridgeUrl)}
        onOpenLegacyWorkspace={() => setWorkspaceMode('legacy_studio')}
      />
    );
  }

  const handleSelectChat = (key: string) => {
    const normalizedKey = normalizePhoneKey(key) || key;
    const target =
      unifiedChats.find((c) => c.key === key) ||
      unifiedChats.find((c) => c.phoneKey === normalizedKey) ||
      unifiedChats.find((c) => c.phoneKey.slice(-9) === normalizedKey.slice(-9));
    const resolvedKey = target?.key || key;

    setSelectedChatKey(resolvedKey);
    setMobileShowThread(true);
    setSendError(null);
    if (highlightedEvent && highlightedEvent.contactPhoneKey !== resolvedKey) {
      setHighlightedEvent(null);
    }
    if (target?.conversationId && target.unreadCount > 0) {
      void markConversationReadInFirestore(target.conversationId).catch(() => {});
    }
  };

  const openChatByPhoneKey = async (
    rawPhoneKey: string,
    conversationId?: string,
    eventToHighlight?: CalendarEventDoc | null,
    fallbackContactName?: string,
    fallbackScope?: ContextScope,
  ) => {
    const pk = normalizePhoneKey(rawPhoneKey) || rawPhoneKey;
    const match = unifiedChats.find(
      (c) =>
        (conversationId && c.conversationId === conversationId) ||
        c.phoneKey === pk ||
        c.key === pk,
    );

    if (match) {
      setSelectedChatKey(match.key);
    } else if (uid && pk && !isGroupIdentifier(pk)) {
      // Ensure contact memory doc exists so canvas opens immediately on the linked contact
      await upsertWhatsappContactState({
        uid,
        phoneKey: pk,
        displayName: fallbackContactName || formatDisplayPhone(pk),
        scope: fallbackScope || 'business',
      }).catch(() => {});
      setSelectedChatKey(pk);
    }

    setHighlightedEvent(eventToHighlight || null);
    setChatFilter('all');
    setSearchQuery('');
    setActiveTab('inbox');
    setMobileShowThread(true);
    setSendError(null);
  };

  const handleSendText = async (text: string) => {
    if (!activeChat || !uid) return;
    if (activeChat.isHarel || activeChat.isGroupBlocked) {
      setSendError('שליחה חסומה מטעמי בטיחות (הראל / קבוצה).');
      return;
    }

    const useLocalBridge =
      deliveryChannel === 'local' || (deliveryChannel === 'auto' && bridgeSnapshot.reachable);
    const channelUsed: 'local' | 'cloud' = useLocalBridge ? 'local' : 'cloud';
    const chatKey = activeChat.phoneKey;
    const optimisticId = `opt_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const nowMs = Date.now();
    const timestamp = formatNowTime();
    const nowIso = new Date(nowMs).toISOString();

    // Immediately show the outgoing message bubble in the thread
    setOptimisticMessagesByChat((prev) => ({
      ...prev,
      [chatKey]: [
        ...(prev[chatKey] || []),
        {
          id: optimisticId,
          clientMsgId: optimisticId,
          direction: 'outbound',
          type: 'text',
          text,
          timestamp,
          timestampMs: nowMs,
          status: 'queued',
          deliveryChannelUsed: channelUsed,
          origin: 'optimistic',
        },
      ],
    }));

    setIsSending(true);
    setSendError(null);

    let sendOk = false;
    let wamid: string | undefined;
    let modeLabel: 'live' | 'preview' = 'preview';
    let errorMsg: string | undefined;
    let usedEndpoint = resolvedBridgeUrl;

    if (useLocalBridge) {
      const bridgeRes = await sendViaLocalBridge(
        resolvedBridgeUrl,
        activeChatQueryTarget || activeChat.phoneKey,
        text,
        {clientMsgId: optimisticId},
      );
      sendOk = bridgeRes.ok;
      usedEndpoint = bridgeRes.endpoint;
      modeLabel = bridgeRes.ok ? 'live' : 'preview';
      errorMsg = bridgeRes.error;
      if (bridgeRes.ok && bridgeRes.message) {
        const recorded = bridgeRes.message;
        setBridgeMessagesByChat((prev) => ({
          ...prev,
          [chatKey]: mergeBridgeMessageIntoBucket(prev[chatKey], recorded),
        }));
        wamid = recorded.waMessageId;
      }
      if (bridgeRes.ok && !bridgeSnapshot.reachable) {
        void refreshBridge();
      }
    } else {
      const targetPhone = activeChat.phoneKey.startsWith('lid_')
        ? activeChat.displayPhone
        : `+${activeChat.phoneKey}`;
      const res = await sendWhatsAppMessage({
        to: targetPhone,
        type: 'text',
        text,
      });
      sendOk = res.ok;
      wamid = res.wamid;
      modeLabel = res.mode;
      errorMsg = res.error;
    }

    const finalStatus = sendOk ? (modeLabel === 'live' ? 'sent' : 'queued') : 'failed';

    // Update the optimistic bubble immediately with real delivery result or detailed error
    setOptimisticMessagesByChat((prev) => ({
      ...prev,
      [chatKey]: (prev[chatKey] || []).map((m) =>
        m.id === optimisticId
          ? {
              ...m,
              wamid,
              status: finalStatus,
              errorMessage: sendOk ? undefined : errorMsg || 'שליחת ההודעה נכשלה',
              deliveryChannelUsed: channelUsed,
            }
          : m,
      ),
    }));

    if (!sendOk) {
      setSendError(errorMsg || 'שליחת ההודעה נכשלה');
    }

    try {
      if (activeChat.conversationId) {
        await appendMessageInFirestore({
          uid,
          conversationId: activeChat.conversationId,
          direction: 'outbound',
          messageType: 'text',
          text,
          wamid,
          status: finalStatus,
          errorMessage: sendOk ? undefined : errorMsg,
          deliveryChannelUsed: channelUsed,
          timestampLabel: timestamp,
          windowOpen: activeChat.windowOpen,
          windowExpiresLabel: activeChat.windowExpiresLabel,
          unreadCount: activeChat.unreadCount,
          logEvent: useLocalBridge
            ? sendOk
              ? 'bridge.send.live'
              : 'bridge.send.error'
            : sendOk
              ? modeLabel === 'live'
                ? 'messages.send.live'
                : 'messages.send.preview'
              : 'messages.send.error',
          logStatus: sendOk ? (modeLabel === 'live' ? 'ok' : 'pending') : 'error',
          logDetail: sendOk
            ? useLocalBridge
              ? `נשלח ישירות דרך השרת המקומי (${usedEndpoint})`
              : modeLabel === 'live'
                ? `נשלח דרך Meta Graph API (${wamid})`
                : 'נשמר ב-Firestore במצב תצוגה'
            : errorMsg || 'שגיאה בשליחת ההודעה',
        });
      } else if (!activeChat.phoneKey.startsWith('lid_')) {
        await createConversationInFirestore({
          uid,
          contactName: activeChat.contactName,
          phone: `+${activeChat.phoneKey}`,
          messageText: text,
          messageType: 'text',
          wamid,
          status: finalStatus,
          errorMessage: sendOk ? undefined : errorMsg,
          deliveryChannelUsed: channelUsed,
          timestampLabel: timestamp,
          windowOpen: true,
          windowExpiresLabel: useLocalBridge ? 'מחובר לשרת מקומי' : 'חלון 24ש׳ פעיל',
          logEvent: useLocalBridge
            ? sendOk
              ? 'bridge.send.live'
              : 'bridge.send.error'
            : sendOk
              ? 'messages.send.live'
              : 'messages.send.error',
          logStatus: sendOk ? 'ok' : 'error',
          logDetail: sendOk
            ? useLocalBridge
              ? `נשלח דרך השרת המקומי (${usedEndpoint})`
              : 'נשלח מהקנבס של נועה'
            : errorMsg || 'שגיאת שליחה',
        });
      }

      if (sendOk) {
        await upsertWhatsappContactState({
          uid,
          phoneKey: activeChat.phoneKey,
          existing: activeChat.contactMemory,
          displayName: activeChat.contactName,
          scope: activeChat.scope,
          isMom: activeChat.isMom,
          isFriend: activeChat.isFriend,
          isHarel: activeChat.isHarel,
          appendTurn: {
            role: 'assistant',
            text,
            timestamp: nowIso,
          },
        });
      }
    } catch {
      setSyncWarning('ההודעה טופלה אך שמירת ההיסטוריה ב-Firestore נתקלה בשגיאה זמנית.');
    } finally {
      setIsSending(false);
    }
  };

  const handleSendTemplate = async (template: WhatsAppTemplate, params: string[]) => {
    if (!activeChat || !uid) return;
    if (activeChat.isHarel || activeChat.isGroupBlocked) {
      setSendError('שליחה חסומה מטעמי בטיחות.');
      return;
    }

    setIsSending(true);
    setSendError(null);
    const targetPhone = activeChat.phoneKey.startsWith('lid_')
      ? activeChat.displayPhone
      : `+${activeChat.phoneKey}`;

    const res = await sendWhatsAppMessage({
      to: targetPhone,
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
      if (activeChat.conversationId) {
        await appendMessageInFirestore({
          uid,
          conversationId: activeChat.conversationId,
          direction: 'outbound',
          messageType: 'template',
          templateName: template.name,
          text: renderedBody,
          wamid: res.wamid,
          status: res.mode === 'live' ? 'sent' : 'queued',
          timestampLabel: timestamp,
          windowOpen: activeChat.windowOpen,
          windowExpiresLabel: activeChat.windowExpiresLabel,
          unreadCount: activeChat.unreadCount,
          logEvent: `template.${template.name}`,
          logStatus: res.mode === 'live' ? 'ok' : 'pending',
          logDetail:
            res.mode === 'live'
              ? `תבנית נשלחה בהצלחה (${res.wamid})`
              : 'תבנית נשמרה ב-Firestore במצב תצוגה',
        });
      }

      await upsertWhatsappContactState({
        uid,
        phoneKey: activeChat.phoneKey,
        existing: activeChat.contactMemory,
        displayName: activeChat.contactName,
        scope: activeChat.scope,
        isMom: activeChat.isMom,
        isFriend: activeChat.isFriend,
        isHarel: activeChat.isHarel,
        appendTurn: {
          role: 'assistant',
          text: renderedBody,
          timestamp: new Date().toISOString(),
        },
      });
    } catch {
      setSyncWarning('שגיאה חלקית בעדכון היסטוריית תבנית.');
    } finally {
      setIsSending(false);
    }
  };

  const handleSimulateInbound = async (text: string) => {
    if (!activeChat?.conversationId || !uid) return;
    const timestamp = formatNowTime();
    try {
      await appendMessageInFirestore({
        uid,
        conversationId: activeChat.conversationId,
        direction: 'inbound',
        messageType: 'text',
        text,
        wamid: `wamid.inbound.${Date.now()}`,
        status: 'read',
        timestampLabel: timestamp,
        windowOpen: true,
        windowExpiresLabel: 'חלון 24ש׳ פתוח (עודכן כעת)',
        unreadCount: activeChat.unreadCount + 1,
        logEvent: 'webhook.messages.inbound',
        logStatus: 'ok',
        logDetail: 'התקבלה הודעה נכנסת בזמן אמת ל-Firestore',
      });
      await upsertWhatsappContactState({
        uid,
        phoneKey: activeChat.phoneKey,
        existing: activeChat.contactMemory,
        displayName: activeChat.contactName,
        scope: activeChat.scope,
        isMom: activeChat.isMom,
        isFriend: activeChat.isFriend,
        isHarel: activeChat.isHarel,
        appendTurn: {
          role: 'user',
          text,
          timestamp: new Date().toISOString(),
        },
      });
    } catch {
      setSyncWarning('קליטת הודעת בדיקה נכשלה זמנית.');
    }
  };

  const handleToggleActiveChatMute = async () => {
    if (!activeChat || !uid) return;
    const nextMuted = !activeChat.isMuted;
    try {
      await upsertWhatsappContactState({
        uid,
        phoneKey: activeChat.phoneKey,
        existing: activeChat.contactMemory,
        displayName: activeChat.contactName,
        scope: activeChat.scope,
        isMom: activeChat.isMom,
        isFriend: activeChat.isFriend,
        isHarel: activeChat.isHarel,
        isMuted: nextMuted,
      });
      if (bridgeSnapshot.reachable && resolvedBridgeUrl) {
        await toggleChatMuteOnLocalBridge(resolvedBridgeUrl, activeChat.phoneKey, nextMuted);
        void refreshBridge();
      }
    } catch {
      setSyncWarning('עדכון השתקה לשיחה נתקל בשגיאה זמנית.');
    }
  };

  const handleHandoffActiveChatToRami = async () => {
    if (!activeChat || !uid) return;
    try {
      const summaryText =
        activeChat.lastMessagePreview ||
        `פנייה הועברה לטיפול ראמי (${activeChat.contactName})`;
      await createNoaInquiryInFirestore({
        uid,
        contactPhoneKey: activeChat.phoneKey,
        conversationId: activeChat.conversationId || '',
        contactName: activeChat.contactName,
        scope: activeChat.scope,
        category: 'handoff',
        summary: summaryText,
        status: 'handed_off',
        assignee: 'ראמי',
      });
      if (activeChat.conversationId) {
        await updateConversationStatusInFirestore(activeChat.conversationId, 'pending');
      }
      if (!activeChat.isHarel && !activeChat.isGroupBlocked) {
        void triggerOneSignalPushViaServer({
          title: `🚨 העברה לראמי: ${activeChat.contactName}`,
          message: summaryText,
          category: 'handoff',
          dedupKey: `handoff:${activeChat.phoneKey}:${Math.floor(Date.now() / 10000)}`,
          url: '/',
          bridgeUrl: resolvedBridgeUrl,
          bridgeReachable: bridgeSnapshot.reachable,
          data: {phoneKey: activeChat.phoneKey, scope: activeChat.scope},
        });
      }
    } catch {
      setSyncWarning('העברה לראמי נתקלה בשגיאה זמנית.');
    }
  };

  const handleMarkActiveChatHandled = async () => {
    if (!activeChat || !uid) return;
    try {
      const relatedOpen = noaInquiries.filter(
        (inq) =>
          (inq.contactPhoneKey === activeChat.phoneKey ||
            (activeChat.conversationId && inq.conversationId === activeChat.conversationId)) &&
          inq.status !== 'done',
      );
      await Promise.all(
        relatedOpen.map((inq) => updateNoaInquiryStatusInFirestore(inq.id, 'done')),
      );
      if (activeChat.conversationId) {
        await updateConversationStatusInFirestore(activeChat.conversationId, 'closed');
      }
    } catch {
      setSyncWarning('סימון השיחה כטופלה נתקל בשגיאה זמנית.');
    }
  };

  const handleCreateConversation = async (payload: {
    contactName: string;
    phone: string;
    template: WhatsAppTemplate;
    params: string[];
  }) => {
    if (!uid) return;
    const pk = normalizePhoneKey(payload.phone);
    if (isGroupIdentifier(payload.phone) || isHarelContactKey(pk, noaConfig.routingConfig)) {
      setSendError('חסימת בטיחות: לא ניתן לפתוח שיחה אל קבוצה או אל מספר חסום.');
      return;
    }

    const timestamp = formatNowTime();
    const res = await sendWhatsAppMessage({
      to: payload.phone,
      type: 'template',
      templateName: payload.template.name,
      languageCode: payload.template.language,
      parameters: payload.params,
    });

    try {
      await createConversationInFirestore({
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

      if (pk) {
        const personalCheck = isPersonalContactKey(null, pk, noaConfig.routingConfig);
        await upsertWhatsappContactState({
          uid,
          phoneKey: pk,
          displayName: payload.contactName,
          scope: personalCheck.isPersonal ? 'personal' : 'business',
          isMom: personalCheck.isMom,
          isFriend: personalCheck.isFriend,
          appendTurn: {
            role: 'assistant',
            text: interpolateTemplate(payload.template, payload.params),
            timestamp: new Date().toISOString(),
          },
        });
        setSelectedChatKey(pk);
      }

      setActiveTab('inbox');
      setMobileShowThread(true);
      setSendError(res.ok ? null : res.error || 'שגיאה בשליחת תבנית פתיחה');
    } catch {
      setSyncWarning('פתיחת שיחה חדשה ב-Firestore נכשלה זמנית.');
    }
  };

  const handleSeedDemo = async () => {
    if (!uid) return;
    try {
      await seedStarterConversations(uid);
    } catch {
      setSyncWarning('טעינת שיחות הפתיחה נכשלה זמנית.');
    }
  };

  const handleSaveNoaConfigSafe = async (
    next: NoaServerConfig,
  ): Promise<{ok: boolean; error?: string}> => {
    if (!uid) {
      return {ok: false, error: 'נדרש חיבור משתמש פעיל כדי לשמור הגדרות.'};
    }
    setIsSavingNoaConfig(true);
    const normalizedBridge = setStoredBridgeUrl(next.bridgeUrl);
    const normalizedNext: NoaServerConfig = {...next, bridgeUrl: normalizedBridge};
    if (normalizedBridge !== bridgeUrlOverride) {
      bridgeAbortRef.current?.abort();
      bridgeRequestGenRef.current += 1;
      setBridgeUrlOverride(normalizedBridge);
    }
    setNoaConfig(normalizedNext);
    try {
      await saveNoaServerConfig({
        docId: noaConfigDocId,
        uid,
        userEmail: user?.email || '',
        existsInDb: noaConfigExistsInDb,
        config: normalizedNext,
      });
      if (normalizedBridge !== resolvedBridgeUrl) {
        void refreshBridge(normalizedBridge);
      }
      return {ok: true};
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'שמירת הגדרות השרת נתקלה בשגיאה זמנית.';
      setSyncWarning(msg);
      return {ok: false, error: msg};
    } finally {
      setIsSavingNoaConfig(false);
    }
  };

  const handleToggleTaskDone = async (taskId: string) => {
    const existingTask = noaConfig.tasks.find((t) => t.id === taskId);
    const wasDone = existingTask?.status === 'done';
    const nextTasks: NoaTaskItem[] = noaConfig.tasks.map((t) =>
      t.id === taskId ? {...t, status: t.status === 'done' ? 'active' : 'done'} : t,
    );
    await handleSaveNoaConfigSafe({...noaConfig, tasks: nextTasks});
    if (wasDone && existingTask) {
      const reactivated: NoaTaskItem = {...existingTask, status: 'active'};
      void dispatchTaskToRamiWhatsApp({
        task: reactivated,
        ownerPhone: noaConfig.ownerPhone || '972508861080',
        bridgeUrl: resolvedBridgeUrl,
        bridgeReachable: bridgeSnapshot.reachable,
        bridgeNoaReady: bridgeSnapshot.isNoaReady,
        channelMode: taskChannelMode,
        action: 'activate',
      });
    }
  };

  const computeEndTime = (start: string): string => {
    const [hStr, mStr] = start.split(':');
    const totalMin = (Number(hStr) || 9) * 60 + (Number(mStr) || 0) + 30;
    const hh = String(Math.floor(totalMin / 60) % 24).padStart(2, '0');
    const mm = String(totalMin % 60).padStart(2, '0');
    return `${hh}:${mm}`;
  };

  const handleCreateSyncedTask = async (input: {
    title: string;
    kind: 'work' | 'private';
    dueDate?: string;
    dow?: number | null;
    dueTime?: string;
    place?: string;
    isTest?: boolean;
  }): Promise<{
    task: NoaTaskItem;
    dispatch: TaskWhatsAppDispatchResult;
    savedToCalendar: boolean;
  }> => {
    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const nowHm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const effectiveDate = input.dueDate || todayStr;
    const effectiveTime = input.dueTime || nowHm;

    const nextTask: NoaTaskItem = {
      id: `${input.isTest ? 'test' : 'task'}_${Date.now().toString(36)}`,
      kind: input.kind,
      title: input.title,
      dueDate: input.dow != null ? undefined : effectiveDate,
      dow: input.dow ?? null,
      dueTime: effectiveTime,
      place: input.place || '',
      leadMin: 15,
      status: 'active',
    };

    const nextTasks = [nextTask, ...noaConfig.tasks];
    // Immediate optimistic UI update so the task appears right away
    setNoaConfig((prev) => ({...prev, tasks: nextTasks}));

    const ownerPhoneKey = normalizePhoneKey(noaConfig.ownerPhone || '972508861080') || '972508861080';

    // Run all 3 synchronized actions concurrently:
    // 1) Save to Firestore config + Rami's online calendar
    // 2) Dispatch formatted task card to Rami's WhatsApp + sync to local tasks.json
    const [, calSaved, dispatch] = await Promise.all([
      handleSaveNoaConfigSafe({...noaConfig, tasks: nextTasks}),
      uid
        ? createCalendarEventInFirestore({
            uid,
            title: `${nextTask.kind === 'private' ? '🔒' : '💼'} ${nextTask.title}`,
            date: effectiveDate,
            startTime: effectiveTime,
            endTime: computeEndTime(effectiveTime),
            contactName: 'ראמי מסארווה',
            contactPhoneKey: ownerPhoneKey,
            location: nextTask.place || 'משימת נועה AI',
            notes: `מזהה משימה: ${nextTask.id} · מסונכרן מלוח המשימות`,
            scope: nextTask.kind === 'private' ? 'personal' : 'business',
          })
            .then(() => true)
            .catch(() => false)
        : Promise.resolve(false),
      dispatchTaskToRamiWhatsApp({
        task: nextTask,
        ownerPhone: noaConfig.ownerPhone || '972508861080',
        bridgeUrl: resolvedBridgeUrl,
        bridgeReachable: bridgeSnapshot.reachable,
        bridgeNoaReady: bridgeSnapshot.isNoaReady,
        channelMode: taskChannelMode,
        isTest: Boolean(input.isTest),
      }),
    ]);

    return {task: nextTask, dispatch, savedToCalendar: calSaved};
  };

  const handleCheckExistingTask = async (
    task: NoaTaskItem,
  ): Promise<TaskWhatsAppDispatchResult> => {
    return dispatchTaskToRamiWhatsApp({
      task,
      ownerPhone: noaConfig.ownerPhone || '972508861080',
      bridgeUrl: resolvedBridgeUrl,
      bridgeReachable: bridgeSnapshot.reachable,
      bridgeNoaReady: bridgeSnapshot.isNoaReady,
      channelMode: taskChannelMode,
      isCheck: true,
    });
  };

  const handleRunTaskWhatsAppTest = async () => {
    const now = new Date();
    const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    return handleCreateSyncedTask({
      title: `בדיקת משימה וווטסאפ לראמי (${hm})`,
      kind: 'work',
      dueDate: todayStr,
      dueTime: hm,
      place: 'ממשק נועה AI · ח. סבן',
      isTest: true,
    });
  };

  const openInquiriesBadge = mergedInquiries.filter(
    (i) => i.status === 'handed_off' || i.status === 'open',
  ).length;

  return (
    <div className="flex h-dvh flex-col bg-slate-50 text-slate-900">
      {/* Top Navigation Bar — 3-Zone Contract */}
      <header className="flex h-16 shrink-0 items-center justify-between gap-6 border-b border-slate-200 bg-white px-4 sm:px-6">
        <div className="flex items-center gap-2.5 shrink-0">
          <img
            src="/icon.svg"
            alt="לוגו נועה AI"
            className="h-8 w-8 rounded-lg shrink-0"
            width={32}
            height={32}
          />
          <div className="leading-tight">
            <span className="block font-[family-name:var(--font-display)] text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
              נועה AI · ח. סבן
            </span>
          </div>
        </div>

        <nav
          aria-label="ניווט ראשי"
          className="hidden md:flex items-center gap-6 text-sm font-medium"
        >
          {(
            [
              {id: 'inbox', label: 'ווטסאפ נועה'},
              {id: 'rami_room', label: 'חדר ראמי'},
              {id: 'group_intake', label: 'קליטת קבוצות'},
              {
                id: 'inquiries',
                label: openInquiriesBadge > 0 ? `פניות ומשימות (${openInquiriesBadge})` : 'פניות ומשימות',
              },
              {id: 'calendar', label: 'יומן ראמי'},
              {id: 'studio', label: 'שרת נועה'},
              {id: 'settings', label: 'הגדרות'},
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
          <button
            type="button"
            onClick={() => setWorkspaceMode('v3_home')}
            className="inline-flex min-h-10 items-center rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap shrink-0"
          >
            מסך בית נועה v3
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceMode('knowledge_hub')}
            className="inline-flex min-h-10 items-center rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-[#075E54] hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            מרכז הידע הנייד
          </button>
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
      <div className="flex border-b border-slate-200 bg-white px-2 md:hidden overflow-x-auto">
        {(
          [
            {id: 'inbox', label: 'ווטסאפ'},
            {id: 'rami_room', label: 'חדר ראמי'},
            {id: 'group_intake', label: 'קבוצות'},
            {id: 'inquiries', label: 'פניות'},
            {id: 'calendar', label: 'יומן ראמי'},
            {id: 'studio', label: 'שרת נועה'},
            {id: 'settings', label: 'הגדרות'},
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setActiveTab(item.id)}
            className={`flex-1 border-b-2 px-2 py-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
              activeTab === item.id
                ? 'border-emerald-600 text-slate-900'
                : 'border-transparent text-slate-500'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Global non-crashing sync warning strip */}
      {syncWarning && activeTab === 'inbox' && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" aria-hidden="true" />
            <span>{syncWarning}</span>
          </div>
          <button
            type="button"
            onClick={() => setSyncWarning(null)}
            className="font-medium underline whitespace-nowrap"
          >
            סגור
          </button>
        </div>
      )}

      {/* Main Workspace */}
      {activeTab === 'inbox' ? (
        <main className="flex min-h-0 flex-1 overflow-hidden">
          <div
            className={`${
              mobileShowThread ? 'hidden lg:flex' : 'flex'
            } h-full w-full lg:w-auto shrink-0`}
          >
            <ConversationList
              chats={filteredChats}
              allChats={unifiedChats}
              selectedKey={selectedChatKey}
              onSelect={handleSelectChat}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              filter={chatFilter}
              onFilterChange={setChatFilter}
              isLoading={loadingConversations && unifiedChats.length === 0}
              counts={chatCounts}
              bridgeUrl={resolvedBridgeUrl}
              bridgeReachable={bridgeSnapshot.reachable}
              onSeedDemo={() => void handleSeedDemo()}
            />
          </div>

          <div
            className={`${
              mobileShowThread ? 'flex' : 'hidden lg:flex'
            } min-w-0 flex-1`}
          >
            <MessageThread
              chat={activeChat}
              messages={mergedTimelineMessages}
              templates={templates}
              isSending={isSending}
              sendError={sendError}
              isLoadingHistory={Boolean(activeChat && bridgeHistoryLoadingKey === activeChat.phoneKey)}
              bridgeStreamConnected={bridgeStreamConnected}
              bridgeReachable={bridgeSnapshot.reachable}
              bridgeIsNoaReady={bridgeSnapshot.isNoaReady}
              bridgeUrlResolved={resolvedBridgeUrl}
              bridgeStatusError={bridgeSnapshot.error}
              isRefreshingBridge={isRefreshingBridge}
              onRefreshBridge={() => void refreshBridge()}
              onUpdateBridgeUrl={handleUpdateBridgeUrl}
              deliveryChannel={deliveryChannel}
              onDeliveryChannelChange={handleDeliveryChannelChange}
              highlightedEvent={
                highlightedEvent && activeChat?.phoneKey === highlightedEvent.contactPhoneKey
                  ? highlightedEvent
                  : null
              }
              linkedEvents={activeLinkedEvents}
              onClearHighlightedEvent={() => setHighlightedEvent(null)}
              onOpenCalendarTab={() => setActiveTab('calendar')}
              onClearError={() => setSendError(null)}
              onSendText={handleSendText}
              onSendTemplate={handleSendTemplate}
              onStatusChange={(status: ConversationStatus) => {
                if (!activeChat?.conversationId) return;
                void updateConversationStatusInFirestore(activeChat.conversationId, status).catch(
                  () => setSyncWarning('עדכון סטטוס השיחה נכשל זמנית.'),
                );
              }}
              onToggleMute={() => void handleToggleActiveChatMute()}
              onHandoffToRami={() => void handleHandoffActiveChatToRami()}
              onBackToList={() => setMobileShowThread(false)}
              onOpenDetails={() => setMobileDetailsOpen(true)}
            />
          </div>

          <ContactDetailsPanel
            chat={activeChat}
            logs={activeLogs}
            notes={activeConversationSummary?.notes || ''}
            health={health}
            linkedEvents={activeLinkedEvents}
            onEditingStateChange={setIsContactEditing}
            onUpdateNotes={(notes) => {
              if (!activeChat?.conversationId) return;
              void updateConversationNotesInFirestore(activeChat.conversationId, notes).catch(
                () => setSyncWarning('שמירת הערות נכשלה זמנית.'),
              );
            }}
            onSaveMemory={async (patch) => {
              if (!activeChat || !uid) return;
              await upsertWhatsappContactState({
                uid,
                phoneKey: activeChat.phoneKey,
                existing: activeChat.contactMemory,
                displayName: activeChat.contactName,
                scope: activeChat.scope,
                isMom: activeChat.isMom,
                isFriend: activeChat.isFriend,
                isHarel: activeChat.isHarel,
                businessPatch: activeChat.scope === 'business' ? patch.businessPatch : undefined,
                personalPatch: activeChat.scope === 'personal' ? patch.personalPatch : undefined,
              });
            }}
            onToggleMute={handleToggleActiveChatMute}
            onHandoffToRami={handleHandoffActiveChatToRami}
            onMarkHandled={handleMarkActiveChatHandled}
            onQuickScheduleMeeting={async (payload) => {
              if (!activeChat || !uid) return;
              const created = await createCalendarEventInFirestore({
                uid,
                title: payload.title,
                date: payload.date,
                startTime: payload.startTime,
                endTime: payload.endTime,
                contactName: activeChat.contactName,
                contactPhoneKey: activeChat.phoneKey,
                conversationId: activeChat.conversationId || '',
                location: payload.location,
                notes: payload.notes,
                scope: activeChat.scope,
              });
              setHighlightedEvent(created);
            }}
            onSelectEvent={(ev) => setHighlightedEvent(ev)}
            onSimulateInbound={activeChat?.conversationId ? handleSimulateInbound : undefined}
            onOpenRamiRoom={(pk) => {
              setRamiInitialContactKey(pk);
              setActiveTab('rami_room');
            }}
            mobileOpen={mobileDetailsOpen}
            onCloseMobile={() => setMobileDetailsOpen(false)}
          />
        </main>
      ) : activeTab === 'rami_room' ? (
        <RamiWorkspaceChatView
          uid={uid!}
          contacts={Array.from(contactMemoryByPhoneKey.values())}
          knowledgeItems={studioKnowledgeItems}
          inquiries={mergedInquiries}
          orderMonitors={mergedOrderMonitors}
          noaConfig={noaConfig}
          bridgeUrl={resolvedBridgeUrl}
          bridgeReachable={bridgeSnapshot.reachable}
          bridgeStreamConnected={bridgeStreamConnected}
          isMobileHub={false}
          initialContactPhoneKey={ramiInitialContactKey}
          onConsumeInitialContext={() => setRamiInitialContactKey(null)}
          onCreateTask={async (input) => {
            const res = await handleCreateSyncedTask(input);
            return {
              task: res.task,
              savedToCalendar: res.savedToCalendar,
              bridgeOk: res.dispatch.ok,
            };
          }}
          onOpenContactCard={(pk) => {
            void openChatByPhoneKey(pk);
          }}
          onKnowledgeInjected={(_updatedContact, item) => {
            setStudioKnowledgeItems((prev) => [
              item,
              ...prev.filter((k) => k.id !== item.id),
            ]);
          }}
          onRefreshBridge={() => void refreshBridge(resolvedBridgeUrl)}
        />
      ) : activeTab === 'group_intake' ? (
        <GroupOrdersIntakeView
          orderMonitors={mergedOrderMonitors}
          contacts={Array.from(contactMemoryByPhoneKey.values())}
          bridgeReachable={bridgeSnapshot.reachable}
          bridgeUrl={resolvedBridgeUrl}
          onIngestOrderMonitor={handleIngestOrderMonitor}
          onApproveOrderMonitor={handleApproveOrderMonitor}
          onMatchUnrecognizedItem={handleMatchOrderUnrecognizedItem}
          onRecordComaxOrder={handleRecordComaxOrderNumber}
          onOpenOrderInquiry={handleOpenOrderMonitorInquiry}
          onNotifyRamiMonitor={handleNotifyRamiGroupMonitor}
          onOpenChatByPhoneKey={(pk) => {
            if (!pk.startsWith('grp_')) {
              void openChatByPhoneKey(pk);
            }
          }}
        />
      ) : activeTab === 'inquiries' ? (
        <LiveInquiriesTasksView
          inquiries={mergedInquiries}
          tasks={mergedTasks}
          chats={unifiedChats}
          orderMonitors={mergedOrderMonitors}
          contacts={Array.from(contactMemoryByPhoneKey.values())}
          bridgeSnapshot={bridgeSnapshot}
          bridgeUrl={resolvedBridgeUrl}
          isRefreshingBridge={isRefreshingBridge}
          syncWarning={syncWarning}
          taskChannelMode={taskChannelMode}
          onTaskChannelModeChange={setTaskChannelMode}
          onRefreshBridge={() => refreshBridge(resolvedBridgeUrl)}
          onIngestOrderMonitor={handleIngestOrderMonitor}
          onApproveOrderMonitor={handleApproveOrderMonitor}
          onMatchUnrecognizedItem={handleMatchOrderUnrecognizedItem}
          onRecordComaxOrder={handleRecordComaxOrderNumber}
          onOpenOrderInquiry={handleOpenOrderMonitorInquiry}
          onCreateInquiry={async (payload) => {
            if (!uid) return;
            await createNoaInquiryInFirestore({uid, ...payload});
          }}
          onUpdateInquiryStatus={async (id, status: InquiryStatus) => {
            const existsInFirestore = noaInquiries.some((x) => x.id === id);
            if (existsInFirestore) {
              await updateNoaInquiryStatusInFirestore(id, status);
            }
            if (bridgeSnapshot.reachable) {
              await resolveInquiriesOnLocalBridge(resolvedBridgeUrl, {
                inquiryIds: [id],
                status,
              });
              void refreshBridge(resolvedBridgeUrl);
            }
          }}
          onToggleTaskDone={handleToggleTaskDone}
          onCreateSyncedTask={handleCreateSyncedTask}
          onCheckTask={handleCheckExistingTask}
          onRunTaskWhatsAppTest={handleRunTaskWhatsAppTest}
          onOpenCalendarTab={() => setActiveTab('calendar')}
          onOpenChatByPhoneKey={(pk, convId) => {
            void openChatByPhoneKey(pk, convId, null);
          }}
        />
      ) : activeTab === 'calendar' ? (
        <RamiCalendarView
          events={calendarEvents}
          chats={unifiedChats}
          isLoading={loadingCalendar}
          syncWarning={syncWarning}
          onCreateEvent={async (payload) => {
            if (!uid) return null;
            return createCalendarEventInFirestore({uid, ...payload});
          }}
          onUpdateStatus={async (id, status: CalendarEventStatus) => {
            await updateCalendarEventStatusInFirestore(id, status);
          }}
          onJumpToChat={(ev) => {
            void openChatByPhoneKey(
              ev.contactPhoneKey,
              ev.conversationId || undefined,
              ev,
              ev.contactName,
              ev.scope,
            );
          }}
        />
      ) : activeTab === 'studio' ? (
        <NoaServerStudioView
          serverConfig={studioServerConfig}
          existsInDb={noaConfigExistsInDb}
          docId={noaConfigDocId}
          isSaving={isSavingNoaConfig}
          onSaveConfig={handleSaveNoaConfigSafe}
          onUpdateBridgeUrl={handleUpdateBridgeUrl}
          onEditingStateChange={setIsStudioEditing}
          bridgeReachable={bridgeSnapshot.reachable}
          bridgeStatusOnly={Boolean(bridgeSnapshot.statusOnlyMode)}
          bridgeServiceName={bridgeSnapshot.serviceName}
          bridgeUrlResolved={resolvedBridgeUrl}
          taskChannelMode={taskChannelMode}
          onTaskChannelModeChange={setTaskChannelMode}
          onCreateSyncedTask={handleCreateSyncedTask}
          onCheckTask={handleCheckExistingTask}
          onRunTaskWhatsAppTest={handleRunTaskWhatsAppTest}
        />
      ) : (
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="border-b border-slate-200 bg-white px-4 py-2.5 sm:px-6">
            <div className="mx-auto flex max-w-5xl items-center gap-2">
              <div className="inline-flex rounded-lg bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setSettingsSubTab('api')}
                  className={`min-h-8 rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                    settingsSubTab === 'api'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  חיבור Vercel ו-Cloud API
                </button>
                <button
                  type="button"
                  onClick={() => setSettingsSubTab('templates')}
                  className={`min-h-8 rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                    settingsSubTab === 'templates'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  תבניות Meta ({templates.length})
                </button>
              </div>
            </div>
          </div>
          {settingsSubTab === 'api' ? (
            <CloudApiSettingsView
              health={health}
              isChecking={isCheckingHealth}
              onRefreshHealth={() => void refreshHealth()}
            />
          ) : (
            <TemplatesView
              templates={templates}
              source={templateSource}
              onRefresh={() => void refreshTemplates()}
              onUseTemplate={(tpl) => {
                setPresetTemplate(tpl);
                setNewConvOpen(true);
              }}
            />
          )}
        </div>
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
