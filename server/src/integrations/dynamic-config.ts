import type { LiveConfigState, ServerConfig } from '../types/index.ts';
import { readJsonFile, resolveSafePath, writeJsonAtomic } from '../memory/json-atomic.ts';

function isBlockedSsrfHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h === '::1' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^0\./.test(h)) return true;
  if (/^169\.254\./.test(h)) return true; // cloud metadata / link-local
  if (/^192\.168\./.test(h)) return true;
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172) {
    const oct = Number(m172[1]);
    if (oct >= 16 && oct <= 31) return true;
  }
  if (/^fc|^fd|^fe80:/i.test(h)) return true;
  return false;
}

export function validateExternalHttpsUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    if (isBlockedSsrfHost(parsed.hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export const DEFAULT_WHATSAPP_ORDER_GROUPS: LiveConfigState['routes'] = [
  { id: 'grp_dniv', groupId: '120363134593065960@g.us', label: 'ד.ניב הזמנות', enabled: true },
  { id: 'grp_sidur_purch', groupId: '972505227724-1495359481@g.us', label: 'סידור+רכש ₪₪₪', enabled: true },
  { id: 'grp_sidur_tamir', groupId: '120363425596690234@g.us', label: 'סידור+תמיר', enabled: true },
  { id: 'grp_sidur_itzik', groupId: '972505227724-1444274028@g.us', label: 'סידור+איציק', enabled: true },
  { id: 'grp_saban_customers', groupId: '120363390702096083@g.us', label: 'הזמנות לקוחות בלבד ח.סבן', enabled: true },
  { id: 'grp_orders', groupId: '120363151639755211@g.us', label: 'הזמנות', enabled: true },
  { id: 'grp_zvoulon', groupId: '120363239019649670@g.us', label: 'זבולון עדירן הזמנות', enabled: true },
  { id: 'grp_docs', groupId: '120363029681391313@g.us', label: 'שיתוף /נסיעה צילום תעודה', enabled: true },
];

export class DynamicConfigManager {
  private readonly filePath: string;
  private readonly configUrl: string;
  private readonly serverSecret: string;
  private state: LiveConfigState;
  private initialized = false;

  constructor(config: ServerConfig) {
    this.filePath = resolveSafePath(config.dataDir, 'live_config.json');
    this.configUrl = config.dynamicConfigUrl;
    this.serverSecret = config.serverSecret;
    this.state = {
      version: 1,
      commandMode: 'auto',
      allMuted: false,
      ownerPhone: config.ownerPhone,
      dispatchGroupId: config.dispatchGroupId,
      brainProvider: config.brainProvider,
      friendsList: [],
      mutedChats: {},
      routes: DEFAULT_WHATSAPP_ORDER_GROUPS,
      updatedAt: new Date().toISOString(),
    };
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    const saved = await readJsonFile<Partial<LiveConfigState>>(this.filePath, {});
    if (saved && typeof saved === 'object') {
      this.state = {
        ...this.state,
        ...saved,
        mutedChats: saved.mutedChats && typeof saved.mutedChats === 'object' ? saved.mutedChats : {},
        routes: Array.isArray(saved.routes) && saved.routes.length > 0 ? saved.routes : this.state.routes,
      };
    }
    this.initialized = true;
  }

  getState(): LiveConfigState {
    return structuredClone(this.state);
  }

  async setAllMuted(muted: boolean): Promise<LiveConfigState> {
    await this.init();
    this.state.allMuted = Boolean(muted);
    this.state.updatedAt = new Date().toISOString();
    await this.flush();
    return this.getState();
  }

  async setChatMuted(chatId: string, muted: boolean): Promise<LiveConfigState> {
    await this.init();
    const key = String(chatId || '').trim().slice(0, 120);
    if (key) {
      this.state.mutedChats[key] = Boolean(muted);
      this.state.updatedAt = new Date().toISOString();
      await this.flush();
    }
    return this.getState();
  }

  isChatMuted(chatId: string): boolean {
    return Boolean(this.state.mutedChats[chatId]);
  }

  async updateRoutes(routes: LiveConfigState['routes']): Promise<LiveConfigState> {
    await this.init();
    this.state.routes = routes
      .filter((r) => r && r.groupId && r.label)
      .slice(0, 100)
      .map((r) => ({
        id: String(r.id || r.groupId).slice(0, 64),
        groupId: String(r.groupId).slice(0, 120),
        label: String(r.label).slice(0, 120),
        enabled: r.enabled !== false,
      }));
    this.state.updatedAt = new Date().toISOString();
    await this.flush();
    return this.getState();
  }

  async reloadFromRemote(): Promise<{ ok: boolean; updated: boolean; reason?: string; version: number }> {
    await this.init();
    if (!this.configUrl || !this.serverSecret) {
      return { ok: false, updated: false, reason: 'remote_config_not_configured', version: this.state.version };
    }
    const safeUrl = validateExternalHttpsUrl(this.configUrl);
    if (!safeUrl) {
      return { ok: false, updated: false, reason: 'blocked_or_invalid_url', version: this.state.version };
    }

    const res = await fetch(safeUrl.toString(), {
      headers: {
        Authorization: `Bearer ${this.serverSecret}`,
        Accept: 'application/json',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });

    const contentType = String(res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok || !contentType.includes('application/json')) {
      return { ok: false, updated: false, reason: `http_${res.status}_non_json`, version: this.state.version };
    }

    const payload = (await res.json()) as { ok?: boolean; config?: Partial<LiveConfigState> };
    if (!payload?.ok || !payload.config) {
      return { ok: false, updated: false, reason: 'invalid_payload', version: this.state.version };
    }

    const nextVersion = Number(payload.config.version || this.state.version);
    this.state = {
      ...this.state,
      ...payload.config,
      version: nextVersion,
      updatedAt: new Date().toISOString(),
    };
    await this.flush();
    return { ok: true, updated: true, version: this.state.version };
  }

  async flush(): Promise<void> {
    await writeJsonAtomic(this.filePath, this.state);
  }
}
