import {
  Timestamp,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import {
  DEFAULT_NOA_SERVER_CONFIG,
  LOCKED_HAREL_BLOCKED_PHONES,
} from '../data/noaServerDefaults';
import {OperationType, db, handleFirestoreError} from '../firebase';
import {sanitizeFirestorePayload} from './firestoreSanitizer';
import {
  NoaBrainProvider,
  NoaCommandMode,
  NoaMediaItem,
  NoaMenuConfig,
  NoaRoutingConfig,
  NoaServerConfig,
  NoaTaskItem,
  NoaToolConfig,
} from '../types/noaServer';

const CONFIG_COLLECTION = 'noaServerConfigs';
export const PRIMARY_NOA_CONFIG_ID = 'noa_server_main';

function parseJsonWithFallback<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function toMillis(ts: unknown): number | undefined {
  if (ts instanceof Timestamp) return ts.toMillis();
  return undefined;
}

function buildConfigDocPayload(
  config: NoaServerConfig,
  ownerId: string,
  userEmail: string,
  includeCreatedAt: boolean,
) {
  const payload: Record<string, unknown> = {
    ownerId,
    version: Math.max(1, Math.min(1000000, Math.round(config.version || 1))),
    brainProvider: config.brainProvider === 'claude' ? 'claude' : 'gemini',
    brainModel: (config.brainModel || 'gemini-2.5-flash').trim().slice(0, 80),
    temperaturePercent: Math.max(0, Math.min(100, Math.round(config.temperaturePercent))),
    maxHistory: Math.max(1, Math.min(100, Math.round(config.maxHistory || 16))),
    maxRounds: Math.max(1, Math.min(20, Math.round(config.maxRounds || 6))),
    agentHours: (config.agentHours || '17:30-07:00').trim().slice(0, 40),
    commandMode:
      config.commandMode === 'manual_on' || config.commandMode === 'manual_off'
        ? config.commandMode
        : 'scheduled',
    allMuted: Boolean(config.allMuted),
    draftMode: Boolean(config.draftMode),
    ownerPhone: (config.ownerPhone || '972508861080').replace(/[^\d]/g, '').slice(0, 32) || '972508861080',
    dispatchGroupId: (config.dispatchGroupId || '').trim().slice(0, 80),
    bridgeUrl: (config.bridgeUrl || '').trim().slice(0, 300),
    systemPrompt: (config.systemPrompt || '').slice(0, 32000),
    runtimeRules: (config.runtimeRules || '').slice(0, 8000),
    menuConfigJson: JSON.stringify(config.menuConfig).slice(0, 24000),
    routingConfigJson: JSON.stringify({
      ...config.routingConfig,
      harelPhones: Array.from(
        new Set([
          ...LOCKED_HAREL_BLOCKED_PHONES,
          ...(Array.isArray(config.routingConfig?.harelPhones)
            ? config.routingConfig.harelPhones
            : []),
        ]),
      ),
    }).slice(0, 24000),
    mediaPoolJson: JSON.stringify(config.mediaPool).slice(0, 32000),
    toolsConfigJson: JSON.stringify(config.toolsConfig).slice(0, 24000),
    tasksJson: JSON.stringify(config.tasks).slice(0, 32000),
    updatedBy: (userEmail || config.updatedBy || '').slice(0, 120),
    updatedAt: serverTimestamp(),
  };

  if (includeCreatedAt) {
    payload.createdAt = serverTimestamp();
  }

  return payload;
}

export function subscribeNoaServerConfig(
  uid: string,
  isAdminUser: boolean,
  onData: (state: {config: NoaServerConfig; existsInDb: boolean; docId: string}) => void,
  onError: (err: Error) => void,
): () => void {
  const docId = isAdminUser ? PRIMARY_NOA_CONFIG_ID : `cfg_${uid.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80)}`;
  const path = `${CONFIG_COLLECTION}/${docId}`;

  return onSnapshot(
    doc(db, CONFIG_COLLECTION, docId),
    (snap) => {
      if (!snap.exists()) {
        onData({
          config: DEFAULT_NOA_SERVER_CONFIG,
          existsInDb: false,
          docId,
        });
        return;
      }

      const d = snap.data();
      const parsedMenu = parseJsonWithFallback<NoaMenuConfig>(
        d.menuConfigJson,
        DEFAULT_NOA_SERVER_CONFIG.menuConfig,
      );
      const parsedRouting = parseJsonWithFallback<NoaRoutingConfig>(
        d.routingConfigJson,
        DEFAULT_NOA_SERVER_CONFIG.routingConfig,
      );
      const parsedMedia = parseJsonWithFallback<NoaMediaItem[]>(
        d.mediaPoolJson,
        DEFAULT_NOA_SERVER_CONFIG.mediaPool,
      );
      const parsedTools = parseJsonWithFallback<NoaToolConfig[]>(
        d.toolsConfigJson,
        DEFAULT_NOA_SERVER_CONFIG.toolsConfig,
      );
      const parsedTasks = parseJsonWithFallback<NoaTaskItem[]>(
        d.tasksJson,
        DEFAULT_NOA_SERVER_CONFIG.tasks,
      );

      const defaultStage1Route = DEFAULT_NOA_SERVER_CONFIG.menuConfig.routes.find(
        (r) => r.key === '1' || r.stage === 'NEW_ORDER',
      );
      const defaultStage2Route = DEFAULT_NOA_SERVER_CONFIG.menuConfig.routes.find(
        (r) => r.key === '2' || r.stage === 'ASSISTED_ORDER',
      );
      const defaultStage4Route = DEFAULT_NOA_SERVER_CONFIG.menuConfig.routes.find(
        (r) => r.key === '4' || r.stage === 'STAGE_4',
      );
      const rawRoutes = Array.isArray(parsedMenu.routes)
        ? parsedMenu.routes
        : DEFAULT_NOA_SERVER_CONFIG.menuConfig.routes;
      const hasStage4 = rawRoutes.some(
        (r) => String(r.key || '').trim() === '4' || r.stage === 'STAGE_4',
      );
      const hydratedRoutesBase =
        !hasStage4 && defaultStage4Route ? [...rawRoutes, defaultStage4Route] : rawRoutes;
      const hydratedRoutes = hydratedRoutesBase.map((route) => {
        const routeKey = String(route.key || '').trim();
        const existingSubQs = Array.isArray(route.subQuestions) ? route.subQuestions : [];

        // Hydrate Route 1 & Route 2 product card sub-questions if not yet configured
        if ((routeKey === '1' || route.stage === 'NEW_ORDER') && existingSubQs.length === 0) {
          return {
            ...route,
            subQuestions: defaultStage1Route?.subQuestions || [],
          };
        }
        if ((routeKey === '2' || route.stage === 'ASSISTED_ORDER') && existingSubQs.length === 0) {
          return {
            ...route,
            subQuestions: defaultStage2Route?.subQuestions || [],
          };
        }

        const isStage4 = routeKey === '4' || route.stage === 'STAGE_4';
        if (!isStage4) return route;
        const hasDeliverySubRoute = existingSubQs.some((q) =>
          (q.buttons || []).some(
            (b) =>
              b.id === 'SUB_ROUTE_BRANCHES_DELIVERY' ||
              b.subRouteId === 'SUB_ROUTE_BRANCHES_DELIVERY',
          ),
        );
        if (existingSubQs.length === 0) {
          return {
            ...route,
            imageUrl: route.imageUrl || defaultStage4Route?.imageUrl,
            subQuestions: defaultStage4Route?.subQuestions || [],
          };
        }
        if (
          !hasDeliverySubRoute &&
          existingSubQs[0]?.id === 'q_stage4_branches' &&
          defaultStage4Route?.subQuestions?.[0]
        ) {
          const defaultDeliveryBtn = defaultStage4Route.subQuestions[0].buttons[0];
          const updatedFirstQ = {
            ...existingSubQs[0],
            buttons: existingSubQs[0].buttons.map((b) =>
              b.id === 'btn_branches_all' ? defaultDeliveryBtn : b,
            ),
          };
          return {
            ...route,
            imageUrl: route.imageUrl || defaultStage4Route?.imageUrl,
            subQuestions: [updatedFirstQ, ...existingSubQs.slice(1)],
          };
        }
        return route;
      });

      const defaultStage4Media = DEFAULT_NOA_SERVER_CONFIG.mediaPool.find(
        (m) => m.code === 'MENU_STAGE_4',
      );
      const defaultAd700Media = DEFAULT_NOA_SERVER_CONFIG.mediaPool.find(
        (m) => m.code === 'PRODUCT_AD700',
      );
      const rawMedia = Array.isArray(parsedMedia)
        ? parsedMedia
        : DEFAULT_NOA_SERVER_CONFIG.mediaPool;
      let hydratedMedia =
        defaultStage4Media && !rawMedia.some((m) => m.code === 'MENU_STAGE_4')
          ? [...rawMedia, defaultStage4Media]
          : rawMedia;
      if (defaultAd700Media && !hydratedMedia.some((m) => m.code === 'PRODUCT_AD700')) {
        hydratedMedia = [...hydratedMedia, defaultAd700Media];
      }

      const mergedFooter =
        parsedMenu.footer &&
        parsedMenu.footer.includes('1, 2 או 3') &&
        !parsedMenu.footer.includes('4')
          ? DEFAULT_NOA_SERVER_CONFIG.menuConfig.footer
          : parsedMenu.footer || DEFAULT_NOA_SERVER_CONFIG.menuConfig.footer;

      const rawRamiPhones = Array.isArray(parsedRouting.ramiPhones)
        ? parsedRouting.ramiPhones.map((p) => {
            const digits = String(p || '').replace(/[^\d]/g, '');
            if (digits === '972508801080') return '972508861080';
            if (digits === '0508801080') return '0508861080';
            return String(p || '').trim();
          })
        : DEFAULT_NOA_SERVER_CONFIG.routingConfig.ramiPhones;
      const hydratedRamiPhones = Array.from(
        new Set(['972508861080', '0508861080', '140901368230048', ...rawRamiPhones]),
      ).filter(Boolean);

      const rawChameleonPhones = Array.isArray(parsedRouting.chameleonSimPhones)
        ? parsedRouting.chameleonSimPhones
        : DEFAULT_NOA_SERVER_CONFIG.routingConfig.chameleonSimPhones;
      const hydratedChameleonPhones = Array.from(
        new Set(['972508861080', '0508861080', '140901368230048', ...rawChameleonPhones]),
      ).filter(Boolean);

      const baseTools = Array.isArray(parsedTools)
        ? parsedTools
        : DEFAULT_NOA_SERVER_CONFIG.toolsConfig;
      const defaultDailyTool = DEFAULT_NOA_SERVER_CONFIG.toolsConfig.find(
        (t) => t.name === 'send_daily_report',
      );
      const defaultMeetingTool = DEFAULT_NOA_SERVER_CONFIG.toolsConfig.find(
        (t) => t.name === 'schedule_meeting',
      );
      let hydratedTools =
        defaultDailyTool && !baseTools.some((t) => t.name === 'send_daily_report')
          ? [...baseTools, defaultDailyTool]
          : baseTools;
      if (defaultMeetingTool && !hydratedTools.some((t) => t.name === 'schedule_meeting')) {
        hydratedTools = [...hydratedTools, defaultMeetingTool];
      }

      onData({
        existsInDb: true,
        docId,
        config: {
          version: Number(d.version || 1),
          brainProvider: (d.brainProvider as NoaBrainProvider) || 'gemini',
          brainModel: String(d.brainModel || 'gemini-2.5-flash'),
          temperaturePercent: Number(d.temperaturePercent ?? 30),
          maxHistory: Number(d.maxHistory ?? 16),
          maxRounds: Number(d.maxRounds ?? 6),
          agentHours: String(d.agentHours || '17:30-07:00'),
          commandMode: (d.commandMode as NoaCommandMode) || 'scheduled',
          allMuted: Boolean(d.allMuted),
          draftMode: Boolean(d.draftMode),
          ownerPhone: String(d.ownerPhone || '972508861080'),
          dispatchGroupId: String(d.dispatchGroupId || ''),
          bridgeUrl: String(d.bridgeUrl || ''),
          systemPrompt: String(d.systemPrompt || DEFAULT_NOA_SERVER_CONFIG.systemPrompt),
          runtimeRules: String(d.runtimeRules || DEFAULT_NOA_SERVER_CONFIG.runtimeRules),
          menuConfig: {
            ...DEFAULT_NOA_SERVER_CONFIG.menuConfig,
            ...parsedMenu,
            footer: mergedFooter,
            routes: hydratedRoutes,
            replyCardStyle: {
              ...DEFAULT_NOA_SERVER_CONFIG.menuConfig.replyCardStyle,
              ...(parsedMenu.replyCardStyle || {}),
            },
          },
          routingConfig: {
            ...DEFAULT_NOA_SERVER_CONFIG.routingConfig,
            ...parsedRouting,
            ramiPhones: hydratedRamiPhones,
            chameleonSimPhones: hydratedChameleonPhones,
            harelPhones: Array.from(
              new Set([
                ...LOCKED_HAREL_BLOCKED_PHONES,
                ...(Array.isArray(parsedRouting.harelPhones) ? parsedRouting.harelPhones : []),
              ]),
            ),
            customerOrdersGroupId:
              String(parsedRouting.customerOrdersGroupId || '').trim() || '120363390702096083@g.us',
            customerOrdersGroupName:
              String(parsedRouting.customerOrdersGroupName || '').trim() ||
              'הזמנות לקוחות בלבד ח.סבן',
          },
          mediaPool: hydratedMedia,
          toolsConfig: hydratedTools,
          tasks: Array.isArray(parsedTasks) ? parsedTasks : DEFAULT_NOA_SERVER_CONFIG.tasks,
          updatedBy: String(d.updatedBy || ''),
          updatedAtMs: toMillis(d.updatedAt),
        },
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function saveNoaServerConfig(params: {
  docId: string;
  uid: string;
  userEmail: string;
  existsInDb: boolean;
  config: NoaServerConfig;
}): Promise<void> {
  const path = `${CONFIG_COLLECTION}/${params.docId}`;
  const nextConfig: NoaServerConfig = {
    ...params.config,
    version: params.existsInDb ? (params.config.version || 1) + 1 : 1,
  };

  try {
    const ref = doc(db, CONFIG_COLLECTION, params.docId);
    if (params.existsInDb) {
      const payload = sanitizeFirestorePayload(
        buildConfigDocPayload(nextConfig, params.uid, params.userEmail, false),
      );
      await setDoc(ref, payload, {merge: true});
    } else {
      const payload = sanitizeFirestorePayload(
        buildConfigDocPayload(nextConfig, params.uid, params.userEmail, true),
      );
      await setDoc(ref, payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
