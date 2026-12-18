import {User, signOut} from 'firebase/auth';
import {CheckCircle2, CloudOff, LogOut, RefreshCw} from 'lucide-react';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {auth} from '../../firebase';
import {
  createSimulatorRunInFirestore,
  deleteContactKnowledgeItemInFirestore,
  markSimulatorRunSavedAsRuleInFirestore,
  saveFullContactCardInFirestore,
  subscribeContactKnowledgeItems,
  subscribeSimulatorRuns,
  upsertContactKnowledgeItemInFirestore,
} from '../../services/firestoreKnowledgeHub';
import {
  JULIE_ALL_IDENTIFIERS,
  JULIE_CANONICAL_PHONE,
  JULIE_LID_DIGITS,
  JULIE_LID_DOC_KEY,
  JULIE_LID_JID,
  buildJulieCompleteContact,
  buildJulieKnowledgeItems,
  evaluateJulieCardReadiness,
  isJulieRawIdentifier,
} from '../../data/julieContactProfile';
import {
  createNoaInquiryInFirestore,
  deleteWhatsappContactInFirestore,
  formatDisplayPhone,
  isHarelContactKey,
  isJulieContactKey,
  mergeContactsByCanonicalKey,
  normalizePhoneKey,
  reconcileJulieOnLocalBridge,
  resolveInquiriesOnLocalBridge,
  sanitizeContactAvatarUrl,
  syncContactToLocalBridge,
  updateNoaInquiryStatusInFirestore,
} from '../../services/firestoreWorkspace';
import {runNoaSimulation} from '../../services/noaSimulatorEngine';
import {normalizeHebrewAndText} from '../../services/semanticConversationMemory';
import {dispatchOwnerTextToRamiWhatsApp} from '../../services/taskSyncService';
import {DEFAULT_NOA_SERVER_CONFIG} from '../../data/noaServerDefaults';
import {
  cacheCloudContactsLocally,
  flushSyncOutbox,
  getAllLocalContacts,
  getAllLocalKnowledgeItems,
  getAllLocalSimulatorRuns,
  putLocalContact,
  putLocalKnowledgeItem,
  putLocalSimulatorRun,
  removeLocalContact,
  removeLocalKnowledgeItem,
  removeOutboxMutationsForPhoneKeys,
  saveLocalThenCloud,
  subscribeSyncStatus,
  verifyLocalRecordExists,
} from '../../services/offlineSyncEngine';
import {
  ContactCardTabId,
  ContactKnowledgeItemDoc,
  KnowledgeHubScreenId,
  NoaSimulatorRunDoc,
  OutboxMutationItem,
  SyncStatusSnapshot,
  SyncStepStatus,
} from '../../types/knowledgeHub';
import {NoaServerConfig} from '../../types/noaServer';
import {
  BridgeChatMessage,
  NoaInquiryDoc,
  OrderMonitorDoc,
  WhatsappContactMemory,
} from '../../types/noaWorkspace';
import {OrderMonitorIngestInput} from '../OrderMonitoringPanel';
import {PWAInstallButton} from '../PWAInstallButton';
import {BottomNav} from './BottomNav';
import {ContactCardScreen} from './ContactCardScreen';
import {ContactsScreen} from './ContactsScreen';
import {KnowledgeCenterScreen} from './KnowledgeCenterScreen';
import {SimulatorScreen} from './SimulatorScreen';
import {SyncStatusScreen} from './SyncStatusScreen';
import {UnsavedGuardSheet} from './UnsavedGuardSheet';
import {GroupOrdersIntakeView} from '../GroupOrdersIntakeView';
import {RamiWorkspaceChatView} from '../RamiWorkspaceChatView';

interface NoaKnowledgeHubAppProps {
  user: User;
  isAdminUser: boolean;
  cloudContacts: WhatsappContactMemory[];
  rawCloudContacts?: WhatsappContactMemory[];
  bridgeMessages?: BridgeChatMessage[];
  inquiries: NoaInquiryDoc[];
  orderMonitors: OrderMonitorDoc[];
  noaConfig: NoaServerConfig;
  bridgeUrl?: string;
  bridgeReachable: boolean;
  onSaveNoaConfig?: (next: NoaServerConfig) => Promise<{ok: boolean; error?: string} | void>;
  onIngestOrderMonitor: (input: OrderMonitorIngestInput) => Promise<OrderMonitorDoc | null>;
  onApproveOrderMonitor: (monitor: OrderMonitorDoc) => Promise<void>;
  onMatchUnrecognizedItem: (
    monitor: OrderMonitorDoc,
    itemId: string,
    sku: string,
    assignedName: string,
  ) => Promise<void>;
  onRecordComaxOrder: (monitor: OrderMonitorDoc, comaxOrderNumber: string) => Promise<void>;
  onOpenOrderInquiry: (monitor: OrderMonitorDoc) => Promise<void>;
  onNotifyRamiMonitor?: (monitor: OrderMonitorDoc) => Promise<void>;
  onCreateRamiTask?: (input: {
    title: string;
    kind: 'work' | 'private';
    place?: string;
  }) => Promise<{task: import('../../types/noaServer').NoaTaskItem; savedToCalendar: boolean; bridgeOk: boolean}>;
  onRefreshBridge?: () => void;
  onOpenLegacyWorkspace: () => void;
}

type PendingNavigationIntent =
  | {type: 'screen'; screen: KnowledgeHubScreenId}
  | {type: 'card_tab'; tab: ContactCardTabId}
  | {type: 'select_contact'; phoneKey: string};

function readInitialScreen(): KnowledgeHubScreenId {
  if (typeof window === 'undefined') return 'contacts';
  const param = new URLSearchParams(window.location.search).get('screen');
  if (
    param === 'contacts' ||
    param === 'rami_room' ||
    param === 'card' ||
    param === 'simulator' ||
    param === 'group_intake' ||
    param === 'knowledge' ||
    param === 'sync'
  ) {
    return param;
  }
  return 'contacts';
}

export const NoaKnowledgeHubApp: React.FC<NoaKnowledgeHubAppProps> = ({
  user,
  isAdminUser,
  cloudContacts,
  rawCloudContacts = [],
  bridgeMessages = [],
  inquiries,
  orderMonitors,
  noaConfig,
  bridgeUrl,
  bridgeReachable,
  onSaveNoaConfig,
  onIngestOrderMonitor,
  onApproveOrderMonitor,
  onMatchUnrecognizedItem,
  onRecordComaxOrder,
  onOpenOrderInquiry,
  onNotifyRamiMonitor,
  onCreateRamiTask,
  onRefreshBridge,
  onOpenLegacyWorkspace,
}) => {
  const uid = user.uid;

  const [activeScreen, setActiveScreen] = useState<KnowledgeHubScreenId>(readInitialScreen);
  const [activeCardTab, setActiveCardTab] = useState<ContactCardTabId>('identity');
  const [selectedPhoneKey, setSelectedPhoneKey] = useState<string>('');
  const [ramiInitialContactKey, setRamiInitialContactKey] = useState<string | null>(null);

  const [localContacts, setLocalContacts] = useState<WhatsappContactMemory[]>([]);
  const [cloudKnowledge, setCloudKnowledge] = useState<ContactKnowledgeItemDoc[]>([]);
  const [localKnowledge, setLocalKnowledge] = useState<ContactKnowledgeItemDoc[]>([]);
  const [cloudSimRuns, setCloudSimRuns] = useState<NoaSimulatorRunDoc[]>([]);
  const [localSimRuns, setLocalSimRuns] = useState<NoaSimulatorRunDoc[]>([]);
  const [resolvedBridgeInquiryIds, setResolvedBridgeInquiryIds] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem('noa_resolved_bridge_inquiry_ids');
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      return new Set(Array.isArray(parsed) ? parsed.map((x) => String(x || '')).filter(Boolean) : []);
    } catch {
      return new Set<string>();
    }
  });

  const [syncStatus, setSyncStatus] = useState<SyncStatusSnapshot>({
    isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
    pendingCount: 0,
    outbox: [],
    lastSuccessfulSyncAtMs: null,
    lastError: null,
    isFlushing: false,
  });

  // Contact Card draft guard state
  const [isCardDirty, setIsCardDirty] = useState(false);
  const [cardSyncStep, setCardSyncStep] = useState<SyncStepStatus>('idle');
  const [cardStatusMsg, setCardStatusMsg] = useState<string | null>(null);
  const latestDraftToSaveRef = useRef<WhatsappContactMemory | null>(null);

  // Simulator persistence state
  const [isSimulating, setIsSimulating] = useState(false);
  const [simHasPendingSave, setSimHasPendingSave] = useState(false);
  const [simSyncStep, setSimSyncStep] = useState<SyncStepStatus>('idle');
  const [simStatusMsg, setSimStatusMsg] = useState<string | null>(null);
  const [lastSavedRunId, setLastSavedRunId] = useState<string | null>(null);

  // Guard drawer state
  const [guardIntent, setGuardIntent] = useState<PendingNavigationIntent | null>(null);
  const [isGuardSaving, setIsGuardSaving] = useState(false);

  // 1. Load local IndexedDB caches immediately on mount (<15ms startup even offline)
  const refreshLocalCaches = useCallback(async () => {
    const [contacts, knowledge, runs] = await Promise.all([
      getAllLocalContacts(),
      getAllLocalKnowledgeItems(),
      getAllLocalSimulatorRuns(),
    ]);
    setLocalContacts(contacts);
    setLocalKnowledge(knowledge);
    setLocalSimRuns(runs);
  }, []);

  useEffect(() => {
    void refreshLocalCaches();
    return subscribeSyncStatus((snap) => setSyncStatus(snap));
  }, [refreshLocalCaches]);

  // Cache cloud contacts into IndexedDB safely when snapshot arrives
  useEffect(() => {
    if (cloudContacts.length > 0) {
      void cacheCloudContactsLocally(cloudContacts).then(() => getAllLocalContacts().then(setLocalContacts));
    }
  }, [cloudContacts]);

  // 2. Subscribe to Firestore knowledge subcollection for active contact
  useEffect(() => {
    if (!uid || !selectedPhoneKey || selectedPhoneKey.startsWith('temp_')) {
      setCloudKnowledge([]);
      return;
    }
    return subscribeContactKnowledgeItems(
      uid,
      isAdminUser,
      selectedPhoneKey,
      (items) => {
        setCloudKnowledge(items);
        items.forEach((item) => {
          void putLocalKnowledgeItem(item);
        });
      },
      () => {
        // Offline / partial failure falls back seamlessly to IndexedDB localKnowledge
      },
    );
  }, [uid, isAdminUser, selectedPhoneKey]);

  // 3. Subscribe to Firestore simulator runs
  useEffect(() => {
    if (!uid) return;
    return subscribeSimulatorRuns(
      uid,
      isAdminUser,
      (runs) => {
        setCloudSimRuns(runs);
        runs.slice(0, 30).forEach((run) => {
          void putLocalSimulatorRun(run);
        });
      },
      () => {
        // Offline falls back to IndexedDB localSimRuns
      },
    );
  }, [uid, isAdminUser]);

  const effectiveInquiries = useMemo(() => {
    if (resolvedBridgeInquiryIds.size === 0) return inquiries;
    return inquiries.map((inq) =>
      inq.status !== 'done' && resolvedBridgeInquiryIds.has(inq.id)
        ? {...inq, status: 'done' as const}
        : inq,
    );
  }, [inquiries, resolvedBridgeInquiryIds]);

  const markBridgeInquiriesResolvedLocally = useCallback((ids: string[]) => {
    const clean = ids.map((x) => String(x || '').trim()).filter(Boolean);
    if (clean.length === 0) return;
    setResolvedBridgeInquiryIds((prev) => {
      const next = new Set(prev);
      let changed = false;
      for (const id of clean) {
        if (!next.has(id)) {
          next.add(id);
          changed = true;
        }
      }
      if (!changed) return prev;
      try {
        localStorage.setItem('noa_resolved_bridge_inquiry_ids', JSON.stringify(Array.from(next).slice(-200)));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  // Merge cloud + local contacts (local wins if pending in outbox or newer updatedAtMs)
  const pendingPhoneKeys = useMemo(() => {
    const out = new Set<string>();
    for (const m of syncStatus.outbox) {
      if (!m.targetPhoneKey) continue;
      out.add(m.targetPhoneKey);
      const norm = normalizePhoneKey(m.targetPhoneKey);
      if (norm) out.add(norm);
    }
    return out;
  }, [syncStatus.outbox]);

  // One-shot local IndexedDB cleanup for orphan Julie @lid alias records
  useEffect(() => {
    const orphanJulieLocals = localContacts.filter(
      (c) =>
        c.phoneKey !== JULIE_CANONICAL_PHONE &&
        isJulieContactKey(c, c.phoneKey),
    );
    if (orphanJulieLocals.length === 0) return;
    const orphanKeys = Array.from(
      new Set([
        ...orphanJulieLocals.map((c) => c.phoneKey),
        JULIE_LID_DOC_KEY,
        JULIE_LID_DIGITS,
        `+${JULIE_LID_DIGITS}`,
        JULIE_LID_JID,
      ]),
    );
    const existingPrimary =
      localContacts.find((c) => c.phoneKey === JULIE_CANONICAL_PHONE) ||
      cloudContacts.find((c) => c.phoneKey === JULIE_CANONICAL_PHONE) ||
      null;
    const mergedJulie = buildJulieCompleteContact({
      ownerId: uid,
      existingPrimary,
      existingLid: orphanJulieLocals[0],
      bridgeMessages,
    });
    void (async () => {
      await putLocalContact(mergedJulie);
      for (const key of orphanKeys) {
        await removeLocalContact(key);
      }
      await removeOutboxMutationsForPhoneKeys(orphanKeys, {types: ['contact_upsert']});
      await refreshLocalCaches();
    })();
  }, [localContacts, cloudContacts, uid, bridgeMessages, refreshLocalCaches]);

  const mergedContacts = useMemo(() => {
    const map = new Map<string, WhatsappContactMemory>();
    for (const c of cloudContacts) {
      if (c.phoneKey) map.set(c.phoneKey, c);
    }
    for (const local of localContacts) {
      if (!local.phoneKey) continue;
      const existing = map.get(local.phoneKey);
      if (
        !existing ||
        pendingPhoneKeys.has(local.phoneKey) ||
        (local.updatedAtMs || 0) > (existing.updatedAtMs || 0)
      ) {
        map.set(local.phoneKey, local);
      }
    }
    return mergeContactsByCanonicalKey(Array.from(map.values()));
  }, [cloudContacts, localContacts, pendingPhoneKeys]);

  // Keep selectedPhoneKey canonicalized when viewing an alias such as Julie @lid
  useEffect(() => {
    if (selectedPhoneKey && selectedPhoneKey !== JULIE_CANONICAL_PHONE && isJulieRawIdentifier(selectedPhoneKey)) {
      setSelectedPhoneKey(JULIE_CANONICAL_PHONE);
      return;
    }
    if (!selectedPhoneKey && mergedContacts.length > 0) {
      setSelectedPhoneKey(mergedContacts[0].phoneKey);
    }
  }, [selectedPhoneKey, mergedContacts]);

  const activeContact = useMemo(
    () => mergedContacts.find((c) => c.phoneKey === selectedPhoneKey) || null,
    [mergedContacts, selectedPhoneKey],
  );

  const activeContactKnowledge = useMemo(() => {
    const map = new Map<string, ContactKnowledgeItemDoc>();
    for (const k of cloudKnowledge) map.set(k.id, k);
    for (const k of localKnowledge) {
      if (k.contactPhoneKey === selectedPhoneKey) {
        const existing = map.get(k.id);
        if (!existing || k.updatedAtMs >= existing.updatedAtMs) {
          map.set(k.id, k);
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.updatedAtMs - a.updatedAtMs;
    });
  }, [cloudKnowledge, localKnowledge, selectedPhoneKey]);

  const mergedSimRuns = useMemo(() => {
    const byId = new Map<string, NoaSimulatorRunDoc>();
    for (const r of cloudSimRuns) byId.set(r.id, r);
    for (const r of localSimRuns) {
      const existing = byId.get(r.id);
      if (!existing || r.updatedAtMs >= existing.updatedAtMs) {
        byId.set(r.id, r);
      }
    }
    const sorted = Array.from(byId.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
    const dedupedByQuestion = new Map<string, NoaSimulatorRunDoc>();
    for (const run of sorted) {
      const normQuestion = normalizeHebrewAndText(run.question) || run.question.trim().toLowerCase();
      const dedupKey = `${run.contactPhoneKey || run.contactName}::${normQuestion}`;
      const existing = dedupedByQuestion.get(dedupKey);
      if (!existing) {
        dedupedByQuestion.set(dedupKey, run);
      } else if (!existing.savedAsRule && run.savedAsRule) {
        dedupedByQuestion.set(dedupKey, run);
      }
    }
    return Array.from(dedupedByQuestion.values());
  }, [cloudSimRuns, localSimRuns]);

  // 4. Outbox Cloud Executor + Automatic Online / Visibility Flush
  const executeOutboxMutation = useCallback(
    async (item: OutboxMutationItem) => {
      if (item.type === 'contact_upsert') {
        const contact = item.payload.contact as WhatsappContactMemory;
        await saveFullContactCardInFirestore({uid, contact});
        return;
      }
      if (item.type === 'knowledge_upsert') {
        const knowledgeItem = item.payload.item as ContactKnowledgeItemDoc;
        await upsertContactKnowledgeItemInFirestore({uid, item: knowledgeItem});
        return;
      }
      if (item.type === 'knowledge_delete') {
        const phoneKey = String(item.payload.phoneKey || item.targetPhoneKey);
        const itemId = String(item.payload.itemId || '');
        if (phoneKey && itemId) {
          await deleteContactKnowledgeItemInFirestore(phoneKey, itemId);
        }
        return;
      }
      if (item.type === 'simulator_run_create') {
        const run = item.payload.run as NoaSimulatorRunDoc;
        await createSimulatorRunInFirestore({uid, run});
        return;
      }
      if (item.type === 'simulator_run_mark_saved') {
        const runId = String(item.payload.runId || '');
        if (runId) {
          await markSimulatorRunSavedAsRuleInFirestore(runId, true);
        }
      }
    },
    [uid],
  );

  const handleFlushOutbox = useCallback(
    async (mutationId?: string) => {
      await flushSyncOutbox(executeOutboxMutation, mutationId);
      await refreshLocalCaches();
    },
    [executeOutboxMutation, refreshLocalCaches],
  );

  useEffect(() => {
    const onOnline = () => {
      void handleFlushOutbox();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void handleFlushOutbox();
      }
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [handleFlushOutbox]);

  // Keep global Service Worker guard flag updated
  useEffect(() => {
    const locked =
      isCardDirty ||
      simHasPendingSave ||
      syncStatus.pendingCount > 0 ||
      cardSyncStep === 'saving_local' ||
      cardSyncStep === 'uploading_cloud';

    window.__NOA_UNSAVED_GUARD__ = locked;
    if (!locked && window.__NOA_PENDING_SW_UPDATE__) {
      const applyUpdate = window.__NOA_PENDING_SW_UPDATE__;
      window.__NOA_PENDING_SW_UPDATE__ = null;
      void applyUpdate(true);
    }
  }, [isCardDirty, simHasPendingSave, syncStatus.pendingCount, cardSyncStep]);

  // Android Hardware Back Guard
  useEffect(() => {
    if (!isCardDirty && !simHasPendingSave) return;
    const handlePopState = () => {
      window.history.pushState({noaGuard: true}, '');
      setGuardIntent({type: 'screen', screen: 'contacts'});
    };
    window.history.pushState({noaGuard: true}, '');
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [isCardDirty, simHasPendingSave]);

  // 5. Mutations (Local -> Cloud -> Verify)
  const saveContactCard = useCallback(
    async (draft: WhatsappContactMemory): Promise<boolean> => {
      latestDraftToSaveRef.current = draft;
      const stamped: WhatsappContactMemory = {
        ...draft,
        identity: {
          ...draft.identity,
          avatarUrl: sanitizeContactAvatarUrl(draft.identity.avatarUrl),
        },
        ownerId: draft.ownerId || uid,
        updatedAtMs: Date.now(),
      };

      const res = await saveLocalThenCloud({
        type: 'contact_upsert',
        targetPhoneKey: stamped.phoneKey,
        label: `כרטיס ${stamped.identity.displayName || formatDisplayPhone(stamped.phoneKey)}`,
        payload: {contact: stamped},
        writeLocal: async () => {
          await putLocalContact(stamped);
          await refreshLocalCaches();
        },
        verifyLocal: () => verifyLocalRecordExists('contacts', stamped.phoneKey),
        syncCloud: async () => {
          await saveFullContactCardInFirestore({uid, contact: stamped});
        },
        onStep: setCardSyncStep,
      });

      if (bridgeReachable && bridgeUrl) {
        void syncContactToLocalBridge(bridgeUrl, stamped);
      }

      setCardStatusMsg(res.message);
      if (res.ok) {
        setIsCardDirty(false);
        return true;
      }
      return false;
    },
    [uid, refreshLocalCaches, bridgeReachable, bridgeUrl],
  );

  const handleCreateNewContact = useCallback(
    async (input: {
      displayName: string;
      phone: string;
      role: 'business' | 'family' | 'friend';
      companyName?: string;
      notes?: string;
      avatarUrl?: string;
    }): Promise<{ok: boolean; message: string}> => {
      const phoneKey = normalizePhoneKey(input.phone);
      if (!phoneKey) {
        return {ok: false, message: 'מספר הטלפון אינו תקין'};
      }
      const nowIso = new Date().toISOString();
      const isHarel = isHarelContactKey(phoneKey, noaConfig.routingConfig);
      const isPersonal = input.role === 'family' || input.role === 'friend';
      const safeAvatarUrl = sanitizeContactAvatarUrl(input.avatarUrl);

      const newDoc: WhatsappContactMemory = {
        phoneKey,
        ownerId: uid,
        rawIdentifiers: [phoneKey, `${phoneKey}@c.us`],
        identity: {
          phoneKey,
          rawIdentifiers: [phoneKey, `${phoneKey}@c.us`],
          displayName: input.displayName,
          role: isHarel ? 'blocked' : input.role,
          tier: isPersonal
            ? input.role === 'family'
              ? 'FAMILY_CORE'
              : 'PERSONAL_FRIENDS'
            : 'BUSINESS',
          isMom: false,
          isFriend: input.role === 'friend',
          isHarel,
          avatarUrl: safeAvatarUrl,
        },
        business_context: isPersonal
          ? {
              customerNo: '',
              companyName: '',
              sites: [],
              defaultUnloading: '',
              preferredBranch: '',
              openOrdersSummary: '',
              lastOrderAt: '',
            }
          : {
              customerNo: '',
              companyName: input.companyName || '',
              sites: [],
              defaultUnloading: '',
              preferredBranch: '',
              openOrdersSummary: input.notes || '',
              lastOrderAt: '',
            },
        personal_context: isPersonal
          ? {
              relationshipNotes: input.notes || '',
              preferences: '',
              toneRules: '',
              lastPersonalNoteAt: nowIso,
            }
          : {
              relationshipNotes: '',
              preferences: '',
              toneRules: '',
              lastPersonalNoteAt: '',
            },
        conversation_state: {
          stage: isPersonal ? 'PERSONAL' : 'ROOT',
          lastIntent: '',
          sharedLocation: null,
          lastSeenAt: nowIso,
          messageCount: 0,
          isMuted: isHarel,
        },
        recent_turns: [],
        updatedAtMs: Date.now(),
        source: 'firestore',
      };

      const res = await saveLocalThenCloud({
        type: 'contact_upsert',
        targetPhoneKey: phoneKey,
        label: `יצירת איש קשר ${input.displayName}`,
        payload: {contact: newDoc},
        writeLocal: async () => {
          await putLocalContact(newDoc);
          await refreshLocalCaches();
        },
        verifyLocal: () => verifyLocalRecordExists('contacts', phoneKey),
        syncCloud: async () => {
          await saveFullContactCardInFirestore({uid, contact: newDoc});
        },
        onStep: setCardSyncStep,
      });

      if (bridgeReachable && bridgeUrl) {
        void syncContactToLocalBridge(bridgeUrl, newDoc);
      }

      if (res.ok) {
        setSelectedPhoneKey(phoneKey);
        setActiveScreen('card');
        setActiveCardTab('identity');
        setCardStatusMsg(res.message);
        return {ok: true, message: res.message};
      }
      return {ok: false, message: res.error || res.message};
    },
    [uid, noaConfig.routingConfig, refreshLocalCaches, bridgeReachable, bridgeUrl],
  );

  const handleUpdateContactAvatar = useCallback(
    async (phoneKey: string, avatarUrl: string): Promise<{ok: boolean; message: string}> => {
      const target = mergedContacts.find((c) => c.phoneKey === phoneKey);
      if (!target) {
        return {ok: false, message: 'איש הקשר לא נמצא במאגר'};
      }
      const nextContact: WhatsappContactMemory = {
        ...target,
        identity: {
          ...target.identity,
          avatarUrl: sanitizeContactAvatarUrl(avatarUrl),
        },
        updatedAtMs: Date.now(),
      };
      const ok = await saveContactCard(nextContact);
      return {
        ok,
        message: ok ? 'תמונת הפרופיל נשמרה במאגר' : 'שמירת התמונה נכשלה',
      };
    },
    [mergedContacts, saveContactCard],
  );

  const handleSaveKnowledgeItem = useCallback(
    async (item: ContactKnowledgeItemDoc): Promise<boolean> => {
      const normalizedItem: ContactKnowledgeItemDoc = {
        ...item,
        ownerId: item.ownerId || uid,
        updatedAtMs: Date.now(),
      };

      const res = await saveLocalThenCloud({
        type: 'knowledge_upsert',
        targetPhoneKey: normalizedItem.contactPhoneKey,
        label: `ידע: ${normalizedItem.title}`,
        payload: {item: normalizedItem},
        writeLocal: async () => {
          await putLocalKnowledgeItem(normalizedItem);
          await refreshLocalCaches();
        },
        verifyLocal: () => verifyLocalRecordExists('knowledge_items', normalizedItem.id),
        syncCloud: async () => {
          await upsertContactKnowledgeItemInFirestore({uid, item: normalizedItem});
        },
        onStep: setCardSyncStep,
      });

      setCardStatusMsg(res.message);
      return res.ok;
    },
    [uid, refreshLocalCaches],
  );

  const handleDeleteKnowledgeItem = useCallback(
    async (itemId: string): Promise<boolean> => {
      if (!selectedPhoneKey) return false;
      const res = await saveLocalThenCloud({
        type: 'knowledge_delete',
        targetPhoneKey: selectedPhoneKey,
        label: 'מחיקת פריט ידע',
        payload: {phoneKey: selectedPhoneKey, itemId},
        writeLocal: async () => {
          await removeLocalKnowledgeItem(itemId);
          await refreshLocalCaches();
        },
        verifyLocal: async () => true,
        syncCloud: async () => {
          await deleteContactKnowledgeItemInFirestore(selectedPhoneKey, itemId);
        },
        onStep: setCardSyncStep,
      });
      setCardStatusMsg(res.message);
      return res.ok;
    },
    [selectedPhoneKey, refreshLocalCaches],
  );

  const julieReconcileCountRef = useRef(0);
  const reconcileJulieCardTo100 = useCallback(async (): Promise<{
    ok: boolean;
    message: string;
  }> => {
    try {
      const pool = [...rawCloudContacts, ...cloudContacts, ...localContacts];
      const existingPrimary =
        pool.find((c) => c.phoneKey === JULIE_CANONICAL_PHONE) || null;
      const lidCandidates = pool.filter(
        (c) =>
          c.phoneKey !== JULIE_CANONICAL_PHONE &&
          (c.phoneKey === JULIE_LID_DOC_KEY ||
            c.phoneKey === JULIE_LID_DIGITS ||
            isJulieContactKey(c, c.phoneKey)),
      );
      const existingLid = lidCandidates[0] || null;

      const completedJulie = buildJulieCompleteContact({
        ownerId: uid,
        existingPrimary,
        existingLid,
        bridgeMessages,
      });

      const orphanKeys = Array.from(
        new Set([
          ...lidCandidates.map((c) => c.phoneKey),
          ...JULIE_ALL_IDENTIFIERS.filter((k) => k !== JULIE_CANONICAL_PHONE),
        ]),
      );

      // 1. Immediately unify locally & delete duplicate alias cards / stale alias outbox entries
      await putLocalContact(completedJulie);
      for (const k of orphanKeys) {
        await removeLocalContact(k);
      }
      await removeOutboxMutationsForPhoneKeys(orphanKeys, {types: ['contact_upsert']});

      // 2. Always persist pinned Julie knowledge items locally
      const julieRules = buildJulieKnowledgeItems(uid);
      const existingRules = new Map<string, ContactKnowledgeItemDoc>();
      for (const item of [...localKnowledge, ...cloudKnowledge]) {
        if (item.contactPhoneKey === JULIE_CANONICAL_PHONE) {
          existingRules.set(item.id, item);
        }
      }
      for (const rule of julieRules) {
        await putLocalKnowledgeItem(rule);
      }

      // 3. Close all open Julie inquiries (Firestore + bridge + local override for offline bridge)
      const openJulieInquiries = effectiveInquiries.filter(
        (inq) =>
          inq.status !== 'done' &&
          (isJulieRawIdentifier(inq.contactPhoneKey) ||
            /ג[׳']?ולי|julie/i.test(inq.contactName || '')),
      );
      const bridgeInqIdsToResolve = openJulieInquiries
        .filter((i) => i.source === 'bridge')
        .map((i) => i.id);
      if (bridgeInqIdsToResolve.length > 0) {
        markBridgeInquiriesResolvedLocally(bridgeInqIdsToResolve);
      }
      for (const inq of openJulieInquiries) {
        if (inq.source !== 'bridge') {
          await updateNoaInquiryStatusInFirestore(inq.id, 'done').catch(() => {});
        }
      }

      if (bridgeReachable && bridgeUrl) {
        await syncContactToLocalBridge(bridgeUrl, completedJulie).catch(() => false);
        await resolveInquiriesOnLocalBridge(bridgeUrl, {
          inquiryIds: openJulieInquiries.map((i) => i.id),
          phoneKeys: [JULIE_CANONICAL_PHONE, JULIE_LID_DIGITS, JULIE_LID_JID, JULIE_LID_DOC_KEY],
          status: 'done',
        }).catch(() => false);
        await reconcileJulieOnLocalBridge(bridgeUrl).catch(() => false);
        onRefreshBridge?.();
      }

      // 4. Sync unified contact, delete stale @lid Firestore docs, and sync knowledge rules to Firebase
      let cloudErrorMsg: string | null = null;
      try {
        await saveFullContactCardInFirestore({uid, contact: completedJulie});
        await removeOutboxMutationsForPhoneKeys(
          [JULIE_CANONICAL_PHONE, ...orphanKeys],
          {types: ['contact_upsert']},
        );
        const staleCloudKeys = Array.from(
          new Set([
            ...rawCloudContacts
              .filter(
                (c) =>
                  c.phoneKey !== JULIE_CANONICAL_PHONE &&
                  (c.phoneKey === JULIE_LID_DOC_KEY ||
                    c.phoneKey === JULIE_LID_DIGITS ||
                    isJulieContactKey(c, c.phoneKey)),
              )
              .map((c) => c.phoneKey),
            JULIE_LID_DOC_KEY,
            JULIE_LID_DIGITS,
          ]),
        );
        for (const staleKey of staleCloudKeys) {
          await deleteWhatsappContactInFirestore(staleKey).catch(() => {});
        }
        for (const rule of julieRules) {
          const cur = existingRules.get(rule.id);
          if (
            !cur ||
            cur.title !== rule.title ||
            cur.content !== rule.content ||
            !cur.pinned
          ) {
            await upsertContactKnowledgeItemInFirestore({uid, item: rule});
          }
        }
      } catch (cloudErr) {
        cloudErrorMsg =
          cloudErr instanceof Error ? cloudErr.message : 'שגיאת סנכרון לענן Firebase';
      }

      await refreshLocalCaches();
      if (selectedPhoneKey && selectedPhoneKey !== JULIE_CANONICAL_PHONE && isJulieRawIdentifier(selectedPhoneKey)) {
        setSelectedPhoneKey(JULIE_CANONICAL_PHONE);
      }
      setIsCardDirty(false);
      if (cloudErrorMsg) {
        setCardSyncStep('error');
        const msg =
          'הכרטיסים אוחדו מקומית והפנייה נסגרה (100/100 מקומי) — נכשל עדכון ענן Firebase עבור whatsapp_contacts/972508898001.';
        setCardStatusMsg(msg);
        return {ok: false, message: msg};
      }
      setCardSyncStep('synced');
      const msg =
        'כרטיס Julie 🌸 אוחד וסונכרן ל-100/100: ה-@lid אוחד ל-972508898001, הפנייה הפתוחה נסגרה ומצב אישי בלבד ננעל.';
      setCardStatusMsg(msg);
      return {ok: true, message: msg};
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'שגיאה בהשלמת כרטיס ג׳ולי';
      setCardStatusMsg(msg);
      return {ok: false, message: msg};
    }
  }, [
    uid,
    rawCloudContacts,
    cloudContacts,
    localContacts,
    bridgeMessages,
    localKnowledge,
    cloudKnowledge,
    effectiveInquiries,
    markBridgeInquiriesResolvedLocally,
    bridgeReachable,
    bridgeUrl,
    onRefreshBridge,
    refreshLocalCaches,
    selectedPhoneKey,
  ]);

  useEffect(() => {
    if (!uid || julieReconcileCountRef.current >= 2) return;
    if (
      rawCloudContacts.length === 0 &&
      cloudContacts.length === 0 &&
      effectiveInquiries.length === 0
    ) {
      return;
    }
    const julieContact =
      mergedContacts.find(
        (c) =>
          c.phoneKey === JULIE_CANONICAL_PHONE ||
          isJulieContactKey(c, c.phoneKey),
      ) || null;
    const julieRules = [...localKnowledge, ...cloudKnowledge].filter(
      (k) =>
        k.contactPhoneKey === JULIE_CANONICAL_PHONE ||
        isJulieRawIdentifier(k.contactPhoneKey),
    );
    const readiness = evaluateJulieCardReadiness({
      contact: julieContact,
      allContacts: rawCloudContacts.length > 0 ? rawCloudContacts : mergedContacts,
      knowledgeItems: julieRules,
      inquiries: effectiveInquiries,
    });
    const hasNeedsFix = !julieContact || readiness.score < 100;
    if (hasNeedsFix) {
      julieReconcileCountRef.current += 1;
      void reconcileJulieCardTo100();
    } else {
      julieReconcileCountRef.current = 2;
    }
  }, [
    uid,
    mergedContacts,
    rawCloudContacts,
    cloudContacts.length,
    localKnowledge,
    cloudKnowledge,
    effectiveInquiries,
    reconcileJulieCardTo100,
  ]);

  const handleRunSimulation = useCallback(
    async (input: {
      phoneKey: string;
      tempName?: string;
      tempPhone?: string;
      question: string;
    }): Promise<NoaSimulatorRunDoc | null> => {
      setIsSimulating(true);
      setSimStatusMsg('מריץ סימולציה ושומר תוצאה...');
      try {
        const isSyntheticTarget =
          input.phoneKey === '__temp__' ||
          input.phoneKey === '__owner_phone__' ||
          input.phoneKey === '__owner_lid__' ||
          input.phoneKey === '__julie_family__' ||
          input.phoneKey === '__mursi_friend__';

        const syntheticContact =
          input.phoneKey === '__julie_family__'
            ? mergedContacts.find((c) => c.phoneKey.endsWith('508898001')) || {
                phoneKey: '972508898001',
                rawIdentifiers: ['972508898001', '0508898001'],
                identity: {
                  phoneKey: '972508898001',
                  rawIdentifiers: ['972508898001'],
                  displayName: 'ג׳ולי',
                  role: 'family' as const,
                  tier: 'FAMILY_CORE',
                  isMom: false,
                  isFriend: false,
                  isHarel: false,
                },
                business_context: {
                  customerNo: '',
                  companyName: '',
                  sites: [],
                  defaultUnloading: '',
                  preferredBranch: '',
                  openOrdersSummary: '',
                  lastOrderAt: '',
                },
                personal_context: {
                  relationshipNotes: 'גרושתו של ראמי, אמא של התאומים ניל ואדל (27/01/2021)',
                  preferences: 'טון חם, מכבד ומרגיע; ימי שישי רגישים בלי ויכוחים',
                  toneRules: 'לשון נקבה; כספים/משפטי להעביר מיד לראמי; לא לחשוף מיקום',
                  lastPersonalNoteAt: '',
                },
                conversation_state: {
                  stage: 'PERSONAL',
                  lastIntent: '',
                  sharedLocation: null,
                  lastSeenAt: '',
                  messageCount: 0,
                  isMuted: false,
                },
                recent_turns: [],
                source: 'firestore' as const,
              }
            : input.phoneKey === '__mursi_friend__'
              ? mergedContacts.find((c) =>
                  /מורסי|מרוסי|אבו\s*ודיע/.test((c.identity.displayName || '').toLowerCase()),
                ) || {
                  phoneKey: 'mursi_abu_wadia',
                  rawIdentifiers: ['mursi_abu_wadia'],
                  identity: {
                    phoneKey: 'mursi_abu_wadia',
                    rawIdentifiers: ['mursi_abu_wadia'],
                    displayName: 'מורסי מסארווה (אבו ודיע)',
                    role: 'friend' as const,
                    tier: 'PERSONAL_FRIENDS',
                    isMom: false,
                    isFriend: true,
                    isHarel: false,
                  },
                  business_context: {
                    customerNo: '',
                    companyName: '',
                    sites: [],
                    defaultUnloading: '',
                    preferredBranch: '',
                    openOrdersSummary: '',
                    lastOrderAt: '',
                  },
                  personal_context: {
                    relationshipNotes: 'חבר קרוב של ראמי (אבו ודיע)',
                    preferences: 'הומור, חיוך, שיחה בגובה העיניים בלי טון שירות',
                    toneRules: 'בלי תפריט עסקי ובלי פתיחת הזמנה אוטומטית; כסף/חומרים להעביר לראמי',
                    lastPersonalNoteAt: '',
                  },
                  conversation_state: {
                    stage: 'PERSONAL',
                    lastIntent: '',
                    sharedLocation: null,
                    lastSeenAt: '',
                    messageCount: 0,
                    isMuted: false,
                  },
                  recent_turns: [],
                  source: 'firestore' as const,
                }
              : null;

        const contact = isSyntheticTarget
          ? syntheticContact
          : mergedContacts.find((c) => c.phoneKey === input.phoneKey) || null;
        const contactRules = contact
          ? localKnowledge
              .concat(cloudKnowledge)
              .filter((k) => k.contactPhoneKey === contact.phoneKey)
          : [];

        const runDoc = await runNoaSimulation({
          uid,
          contact,
          tempName: input.tempName,
          tempPhone: input.tempPhone,
          question: input.question,
          knowledgeItems: contactRules,
          orderMonitors,
          noaConfig,
        });

        const res = await saveLocalThenCloud({
          type: 'simulator_run_create',
          targetPhoneKey: runDoc.contactPhoneKey,
          label: `סימולציה: ${runDoc.question.slice(0, 36)}`,
          payload: {run: runDoc},
          writeLocal: async () => {
            await putLocalSimulatorRun(runDoc);
            await refreshLocalCaches();
          },
          verifyLocal: () => verifyLocalRecordExists('simulator_runs', runDoc.id),
          syncCloud: async () => {
            await createSimulatorRunInFirestore({uid, run: runDoc});
          },
          onStep: setSimSyncStep,
        });

        setSimStatusMsg(res.message);
        if (res.ok) {
          setLastSavedRunId(runDoc.id);
        }
        return runDoc;
      } finally {
        setIsSimulating(false);
      }
    },
    [
      uid,
      mergedContacts,
      localKnowledge,
      cloudKnowledge,
      orderMonitors,
      noaConfig,
      refreshLocalCaches,
    ],
  );

  const handleSaveRunAsKnowledge = useCallback(
    async (run: NoaSimulatorRunDoc): Promise<boolean> => {
      if (!run.contactPhoneKey || run.contactPhoneKey.startsWith('temp_')) return false;
      const now = Date.now();
      const newRule: ContactKnowledgeItemDoc = {
        id: `know_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        ownerId: uid,
        contactPhoneKey: run.contactPhoneKey,
        scope: run.scope,
        category: run.scope === 'personal' ? 'tone_rule' : 'general',
        title: run.question.slice(0, 80),
        content: run.answer.slice(0, 600),
        source: 'simulator',
        pinned: true,
        createdAtMs: now,
        updatedAtMs: now,
      };

      const savedRuleOk = await handleSaveKnowledgeItem(newRule);
      if (!savedRuleOk) return false;

      const updatedRun: NoaSimulatorRunDoc = {
        ...run,
        savedAsRule: true,
        updatedAtMs: Date.now(),
      };
      await saveLocalThenCloud({
        type: 'simulator_run_mark_saved',
        targetPhoneKey: run.contactPhoneKey,
        label: 'סימון תוצאת סימולטור כידע קבוע',
        payload: {runId: run.id},
        writeLocal: async () => {
          await putLocalSimulatorRun(updatedRun);
          await refreshLocalCaches();
        },
        verifyLocal: () => verifyLocalRecordExists('simulator_runs', run.id),
        syncCloud: async () => {
          await markSimulatorRunSavedAsRuleInFirestore(run.id, true);
        },
      });
      return true;
    },
    [uid, handleSaveKnowledgeItem, refreshLocalCaches],
  );

  // 6. Guarded Navigation Pipeline
  const applyNavigationIntent = useCallback((intent: PendingNavigationIntent) => {
    if (intent.type === 'screen') {
      setActiveScreen(intent.screen);
      return;
    }
    if (intent.type === 'card_tab') {
      setActiveCardTab(intent.tab);
      return;
    }
    if (intent.type === 'select_contact') {
      setSelectedPhoneKey(intent.phoneKey);
      setActiveScreen('card');
      setActiveCardTab('identity');
    }
  }, []);

  const requestGuardedAction = useCallback(
    (intent: PendingNavigationIntent) => {
      if (isCardDirty || simHasPendingSave) {
        setGuardIntent(intent);
        return;
      }
      applyNavigationIntent(intent);
    },
    [isCardDirty, simHasPendingSave, applyNavigationIntent],
  );

  const handleGuardSaveAndContinue = async () => {
    if (!guardIntent) return;
    if (simHasPendingSave) {
      setGuardIntent(null);
      return;
    }
    if (latestDraftToSaveRef.current || activeContact) {
      setIsGuardSaving(true);
      const targetDraft = latestDraftToSaveRef.current || activeContact!;
      const ok = await saveContactCard(targetDraft);
      setIsGuardSaving(false);
      if (ok) {
        const nextIntent = guardIntent;
        setGuardIntent(null);
        applyNavigationIntent(nextIntent);
      }
    }
  };

  return (
    <div className="flex min-h-dvh flex-col bg-[#F4F6F8] text-[#0F172A]">
      {/* Compact Mobile-First Header */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-[#CBD5E1] bg-white px-3">
        <div className="flex min-w-0 items-center gap-2">
          <img
            src="/icon.svg"
            alt="לוגו נועה AI"
            className="h-8 w-8 shrink-0 rounded-lg"
            width={32}
            height={32}
          />
          <div className="min-w-0 leading-tight">
            <span className="block truncate text-sm font-bold text-[#0F172A]">
              נועה AI · מרכז הידע
            </span>
            <span className="flex items-center gap-1 text-[11px] font-medium text-[#475569]">
              {!syncStatus.isOnline ? (
                <>
                  <CloudOff className="h-3 w-3 text-[#B45309]" aria-hidden="true" />
                  <span className="text-[#B45309]">לא מקוון · נשמר במכשיר</span>
                </>
              ) : syncStatus.pendingCount > 0 ? (
                <>
                  <RefreshCw className="h-3 w-3 text-[#B45309]" aria-hidden="true" />
                  <span className="text-[#B45309] tabular-nums">
                    {syncStatus.pendingCount} ממתינים לסנכרון
                  </span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3 w-3 text-[#15803D]" aria-hidden="true" />
                  <span className="text-[#15803D]">הכול מסונכרן</span>
                </>
              )}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <PWAInstallButton compact />
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void signOut(auth);
            }}
            aria-label="התנתקות"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#CBD5E1] bg-white text-[#475569] hover:text-[#0F172A]"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Main Active Screen */}
      <main className="flex-1 overflow-x-hidden">
        {activeScreen === 'contacts' && (
          <ContactsScreen
            contacts={mergedContacts}
            selectedPhoneKey={selectedPhoneKey}
            pendingPhoneKeys={pendingPhoneKeys}
            routingConfig={noaConfig.routingConfig}
            onSelectContact={(phoneKey) =>
              requestGuardedAction({type: 'select_contact', phoneKey})
            }
            onCreateContact={handleCreateNewContact}
            onUpdateContactAvatar={handleUpdateContactAvatar}
          />
        )}

        {activeScreen === 'rami_room' && (
          <RamiWorkspaceChatView
            uid={uid}
            contacts={mergedContacts}
            knowledgeItems={[...localKnowledge, ...cloudKnowledge]}
            inquiries={effectiveInquiries}
            orderMonitors={orderMonitors}
            noaConfig={noaConfig}
            bridgeUrl={bridgeUrl}
            bridgeReachable={bridgeReachable}
            isMobileHub={true}
            initialContactPhoneKey={ramiInitialContactKey}
            onConsumeInitialContext={() => setRamiInitialContactKey(null)}
            onCreateTask={async (input) => {
              if (onCreateRamiTask) {
                return onCreateRamiTask(input);
              }
              const fallbackTask = {
                id: `task_${Date.now().toString(36)}`,
                kind: input.kind,
                title: input.title,
                place: input.place || '',
                leadMin: 15,
                status: 'active' as const,
              };
              return {task: fallbackTask, savedToCalendar: false, bridgeOk: false};
            }}
            onOpenContactCard={(pk) =>
              requestGuardedAction({type: 'select_contact', phoneKey: pk})
            }
            onKnowledgeInjected={() => {
              void refreshLocalCaches();
            }}
            onRefreshBridge={onRefreshBridge}
          />
        )}

        {activeScreen === 'card' && (
          <ContactCardScreen
            contact={activeContact}
            allContacts={mergedContacts}
            knowledgeItems={activeContactKnowledge}
            inquiries={effectiveInquiries}
            orderMonitors={
              activeContact
                ? orderMonitors.filter((m) => m.contactPhoneKey === activeContact.phoneKey)
                : []
            }
            routingConfig={noaConfig.routingConfig}
            activeTab={activeCardTab}
            isDirty={isCardDirty}
            syncStep={cardSyncStep}
            statusMessage={cardStatusMsg}
            onChangeTab={(tab) => requestGuardedAction({type: 'card_tab', tab})}
            onDirtyChange={(dirty) => {
              setIsCardDirty(dirty);
              if (dirty) {
                setCardSyncStep('dirty');
                setCardStatusMsg('יש שינויים שלא נשמרו');
              }
            }}
            onBackToContacts={() =>
              requestGuardedAction({type: 'screen', screen: 'contacts'})
            }
            onSaveDraft={saveContactCard}
            onSaveKnowledgeItem={handleSaveKnowledgeItem}
            onDeleteKnowledgeItem={handleDeleteKnowledgeItem}
            onOpenInSimulator={() =>
              requestGuardedAction({type: 'screen', screen: 'simulator'})
            }
            onOpenInRamiRoom={(pk) => {
              setRamiInitialContactKey(pk);
              requestGuardedAction({type: 'screen', screen: 'rami_room'});
            }}
            onApproveOrderMonitor={onApproveOrderMonitor}
            onRecordComaxOrder={onRecordComaxOrder}
            onOpenOrderInquiry={onOpenOrderInquiry}
            onOpenOrderMonitoringTab={() =>
              requestGuardedAction({type: 'screen', screen: 'knowledge'})
            }
            onCreateHandoffReminder={async () => {
              if (!activeContact) return;
              await createNoaInquiryInFirestore({
                uid,
                contactPhoneKey: activeContact.phoneKey,
                contactName:
                  activeContact.identity.displayName ||
                  formatDisplayPhone(activeContact.phoneKey),
                scope:
                  activeContact.identity.role === 'family' ||
                  activeContact.identity.role === 'friend'
                    ? 'personal'
                    : 'business',
                category: 'handoff',
                summary: `תזכורת חזרה ממרכז הידע: ${activeContact.identity.displayName}`,
                status: 'handed_off',
                assignee: 'ראמי',
              });
              setCardStatusMsg('נפתחה פניית חזרה לראמי');
            }}
            onReconcileJulie={reconcileJulieCardTo100}
          />
        )}

        {activeScreen === 'simulator' && (
          <SimulatorScreen
            contacts={mergedContacts}
            selectedPhoneKey={selectedPhoneKey}
            runs={mergedSimRuns}
            isSimulating={isSimulating}
            syncStep={simSyncStep}
            saveStatusMessage={simStatusMsg}
            lastSavedRunId={lastSavedRunId}
            onSelectContactKey={(pk) => {
              if (pk !== '__temp__') {
                setSelectedPhoneKey(pk);
              }
            }}
            onRunSimulation={handleRunSimulation}
            onSaveRunAsKnowledge={handleSaveRunAsKnowledge}
            onUnlockNextQuestion={() => setSimStatusMsg(null)}
            onSaveStateChange={setSimHasPendingSave}
          />
        )}

        {activeScreen === 'group_intake' && (
          <GroupOrdersIntakeView
            compact
            orderMonitors={orderMonitors}
            contacts={mergedContacts}
            bridgeReachable={bridgeReachable}
            onIngestOrderMonitor={onIngestOrderMonitor}
            onApproveOrderMonitor={onApproveOrderMonitor}
            onMatchUnrecognizedItem={onMatchUnrecognizedItem}
            onRecordComaxOrder={onRecordComaxOrder}
            onOpenOrderInquiry={onOpenOrderInquiry}
            onNotifyRamiMonitor={onNotifyRamiMonitor}
            onOpenChatByPhoneKey={(pk) => {
              if (!pk.startsWith('grp_')) {
                requestGuardedAction({type: 'select_contact', phoneKey: pk});
              }
            }}
          />
        )}

        {activeScreen === 'knowledge' && (
          <KnowledgeCenterScreen
            uid={uid}
            contacts={mergedContacts}
            allKnowledgeItemsCount={localKnowledge.length + cloudKnowledge.length}
            simulatorRuns={mergedSimRuns}
            inquiries={effectiveInquiries}
            orderMonitors={orderMonitors}
            noaConfig={noaConfig}
            syncStatus={syncStatus}
            bridgeUrl={bridgeUrl}
            bridgeReachable={bridgeReachable}
            onIngestOrderMonitor={onIngestOrderMonitor}
            onApproveOrderMonitor={onApproveOrderMonitor}
            onMatchUnrecognizedItem={onMatchUnrecognizedItem}
            onRecordComaxOrder={onRecordComaxOrder}
            onOpenOrderInquiry={onOpenOrderInquiry}
            onActivateOwnerChannel={
              onSaveNoaConfig
                ? async () => {
                    try {
                      const defaultDailyTool = DEFAULT_NOA_SERVER_CONFIG.toolsConfig.find(
                        (t) => t.name === 'send_daily_report',
                      );
                      const baseTools = noaConfig.toolsConfig.map((t) => ({
                        ...t,
                        ownerEnabled: true,
                      }));
                      const mergedTools =
                        defaultDailyTool &&
                        !baseTools.some((t) => t.name === 'send_daily_report')
                          ? [...baseTools, defaultDailyTool]
                          : baseTools;
                      const nextConfig: NoaServerConfig = {
                        ...noaConfig,
                        ownerPhone: '972508861080',
                        routingConfig: {
                          ...noaConfig.routingConfig,
                          ramiPhones: Array.from(
                            new Set([
                              '972508861080',
                              '0508861080',
                              '140901368230048',
                              ...noaConfig.routingConfig.ramiPhones.filter(
                                (p) => p !== '972508801080' && p !== '0508801080',
                              ),
                            ]),
                          ),
                          chameleonSimPhones: Array.from(
                            new Set([
                              '972508861080',
                              '0508861080',
                              '140901368230048',
                              ...noaConfig.routingConfig.chameleonSimPhones,
                            ]),
                          ),
                        },
                        toolsConfig: mergedTools,
                      };
                      const res = await onSaveNoaConfig(nextConfig);
                      return res && typeof res === 'object' ? Boolean(res.ok) : true;
                    } catch {
                      return false;
                    }
                  }
                : undefined
            }
            onSendDailyReportNow={async (reportText: string) => {
              const res = await dispatchOwnerTextToRamiWhatsApp({
                text: reportText,
                ownerPhone: noaConfig.ownerPhone || '972508861080',
                bridgeUrl,
                bridgeReachable,
                preferDailyReportEndpoint: true,
              });
              if (res.ok) {
                return {
                  ok: true,
                  message:
                    res.channelUsed === 'local'
                      ? 'הדוח היומי נשלח ישירות לוואטסאפ של ראמי (+972508861080) דרך השרת המקומי.'
                      : res.channelUsed === 'cloud'
                        ? 'הדוח היומי נשלח לוואטסאפ של ראמי דרך WhatsApp Cloud API.'
                        : 'הדוח היומי הופק בתצוגת תצוגה מקדימה (Cloud API במצב preview / השרת המקומי כבוי).',
                };
              }
              return {
                ok: false,
                message: `הדוח הופק לצפייה למטה (שליחה לווטסאפ ממתינה לחיבור שרת: ${res.error || 'לא זמין'}).`,
              };
            }}
            onOpenLegacyStudio={onOpenLegacyWorkspace}
            onOpenRamiRoom={() =>
              requestGuardedAction({type: 'screen', screen: 'rami_room'})
            }
          />
        )}

        {activeScreen === 'sync' && (
          <SyncStatusScreen
            syncStatus={syncStatus}
            onSyncAllNow={() => handleFlushOutbox()}
            onRetryItem={(id) => handleFlushOutbox(id)}
          />
        )}
      </main>

      {/* Fixed 5-Item Mobile Bottom Navigation */}
      <BottomNav
        activeScreen={activeScreen}
        pendingCount={syncStatus.pendingCount}
        isOnline={syncStatus.isOnline}
        onSelectScreen={(screen) => requestGuardedAction({type: 'screen', screen})}
      />

      {/* Save-Before-Next Guard Sheet */}
      <UnsavedGuardSheet
        open={Boolean(guardIntent)}
        reason={
          simHasPendingSave
            ? 'שמירת השאלה והתוצאה בענן ובמכשיר עדיין בתהליך.'
            : 'שמור את השינויים בכרטיס לפני המעבר כדי שנועה תשתמש במידע המעודכן.'
        }
        canDiscard={!simHasPendingSave}
        isSaving={isGuardSaving}
        onSaveAndContinue={!simHasPendingSave ? () => void handleGuardSaveAndContinue() : undefined}
        onStay={() => setGuardIntent(null)}
        onDiscard={
          !simHasPendingSave
            ? () => {
                setIsCardDirty(false);
                setCardSyncStep('idle');
                setCardStatusMsg(null);
                const next = guardIntent;
                setGuardIntent(null);
                if (next) applyNavigationIntent(next);
              }
            : undefined
        }
      />
    </div>
  );
};
