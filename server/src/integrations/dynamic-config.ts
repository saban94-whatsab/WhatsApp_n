import dns from 'node:dns/promises';
import https from 'node:https';
import net from 'node:net';
import type { LiveConfigState, ServerConfig } from '../types/index.ts';
import { readJsonFile, resolveSafePath, writeJsonAtomic } from '../memory/json-atomic.ts';

export type DnsLookupAllFn = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

const defaultDnsLookupAll: DnsLookupAllFn = async (hostname: string) => {
  const results = await dns.lookup(hostname, { all: true, verbatim: true });
  return results.map((r) => ({ address: r.address, family: r.family }));
};

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let val = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const oct = Number(part);
    if (oct < 0 || oct > 255) return null;
    val = (val << 8) | oct;
  }
  return val >>> 0;
}

function inIpv4Cidr(ipInt: number, base: string, prefixLen: number): boolean {
  const baseInt = ipv4ToInt(base);
  if (baseInt === null) return true;
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

const BLOCKED_IPV4_CIDRS: Array<[string, number]> = [
  ['0.0.0.0', 8],       // "this network"
  ['10.0.0.0', 8],      // RFC1918
  ['100.64.0.0', 10],   // CGNAT
  ['127.0.0.0', 8],     // loopback
  ['169.254.0.0', 16],  // link-local / cloud metadata
  ['172.16.0.0', 12],   // RFC1918
  ['192.0.0.0', 24],    // IETF protocol assignments
  ['192.0.2.0', 24],    // TEST-NET-1
  ['192.168.0.0', 16],  // RFC1918
  ['198.18.0.0', 15],   // benchmarking
  ['198.51.100.0', 24], // TEST-NET-2
  ['203.0.113.0', 24],  // TEST-NET-3
  ['224.0.0.0', 4],     // multicast
  ['240.0.0.0', 4],     // reserved / broadcast
];

function isBlockedIpv4(ip: string): boolean {
  const ipInt = ipv4ToInt(ip);
  if (ipInt === null) return true;
  return BLOCKED_IPV4_CIDRS.some(([base, prefix]) => inIpv4Cidr(ipInt, base, prefix));
}

function expandIpv6ToWords(ip: string): number[] | null {
  const withoutZone = ip.split('%')[0].toLowerCase();
  if (!withoutZone) return null;

  // Handle dotted-quad tail (e.g. ::ffff:127.0.0.1 or 64:ff9b::169.254.169.254)
  let work = withoutZone;
  const lastColon = work.lastIndexOf(':');
  if (lastColon !== -1 && work.includes('.')) {
    const tail = work.slice(lastColon + 1);
    const v4Int = ipv4ToInt(tail);
    if (v4Int === null) return null;
    const hi = ((v4Int >>> 16) & 0xffff).toString(16);
    const lo = (v4Int & 0xffff).toString(16);
    work = `${work.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = work.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) return null;
  if (halves.length === 2 && missing < 1) return null;

  const full = [...left, ...new Array<string>(Math.max(0, missing)).fill('0'), ...right];
  if (full.length !== 8) return null;

  const words: number[] = [];
  for (const part of full) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    words.push(parseInt(part, 16));
  }
  return words;
}

function wordsToIpv4(hi: number, lo: number): string {
  return `${(hi >>> 8) & 0xff}.${hi & 0xff}.${(lo >>> 8) & 0xff}.${lo & 0xff}`;
}

export function isBlockedIpAddress(rawIp: string): boolean {
  const ip = String(rawIp || '').trim().replace(/^\[|\]$/g, '').split('%')[0];
  if (!ip) return true;
  const version = net.isIP(ip);
  if (version === 4) {
    return isBlockedIpv4(ip);
  }
  if (version === 6) {
    const words = expandIpv6ToWords(ip);
    if (!words) return true;
    const isAllZero = words.every((w) => w === 0);
    if (isAllZero) return true; // ::
    const isLoopback = words.slice(0, 7).every((w) => w === 0) && words[7] === 1;
    if (isLoopback) return true; // ::1

    const first = words[0];
    if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
    if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((first & 0xff00) === 0xff00) return true; // ff00::/8 multicast

    // ::ffff:0:0/96 IPv4-mapped IPv6 (covers BOTH dotted ::ffff:127.0.0.1 and hex ::ffff:7f00:1)
    if (words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff) {
      return isBlockedIpv4(wordsToIpv4(words[6], words[7]));
    }
    // ::/96 deprecated IPv4-compatible IPv6
    if (words.slice(0, 6).every((w) => w === 0)) {
      return isBlockedIpv4(wordsToIpv4(words[6], words[7]));
    }
    // 64:ff9b::/96 NAT64 well-known prefix
    if (
      words[0] === 0x0064 &&
      words[1] === 0xff9b &&
      words.slice(2, 6).every((w) => w === 0)
    ) {
      return isBlockedIpv4(wordsToIpv4(words[6], words[7]));
    }
    // 2002::/16 6to4
    if (words[0] === 0x2002) {
      return isBlockedIpv4(wordsToIpv4(words[1], words[2]));
    }
    return false;
  }
  return true;
}

function isBlockedNumericOrAliasHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) {
    return true;
  }
  // Reject integer / hex / octal single-label numeric host representations (e.g. 2130706433, 0x7f000001)
  if (/^\d+$/.test(h) || /^0x[0-9a-f]+$/i.test(h)) return true;
  // Reject shorthand dotted IPv4 like 127.1 or 0x7f.0.0.1 or octal 0177.0.0.1
  if (/^[0-9a-fx.]+$/i.test(h) && !net.isIP(h)) {
    const parts = h.split('.');
    if (parts.length <= 4 && parts.every((p) => /^(0x[0-9a-f]+|0[0-7]*|\d+)$/i.test(p))) {
      return true;
    }
  }
  if (net.isIP(h)) {
    return isBlockedIpAddress(h);
  }
  return false;
}

export function validateExternalHttpsUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.port && parsed.port !== '443') return null;
    if (isBlockedNumericOrAliasHost(parsed.hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export interface ValidatedHttpsTarget {
  url: URL;
  hostname: string;
  pinnedAddress: string;
  pinnedFamily: number;
  resolvedAddresses: Array<{ address: string; family: number }>;
}

export async function resolveAndValidateHttpsUrl(
  rawUrl: string,
  lookupAll: DnsLookupAllFn = defaultDnsLookupAll,
): Promise<{ ok: true; target: ValidatedHttpsTarget } | { ok: false; reason: string }> {
  const url = validateExternalHttpsUrl(rawUrl);
  if (!url) {
    return { ok: false, reason: 'blocked_or_invalid_url' };
  }
  const cleanHost = url.hostname.trim().replace(/^\[|\]$/g, '');
  const literalFamily = net.isIP(cleanHost);
  if (literalFamily === 4 || literalFamily === 6) {
    if (isBlockedIpAddress(cleanHost)) {
      return { ok: false, reason: 'blocked_ip_literal' };
    }
    return {
      ok: true,
      target: {
        url,
        hostname: cleanHost,
        pinnedAddress: cleanHost,
        pinnedFamily: literalFamily,
        resolvedAddresses: [{ address: cleanHost, family: literalFamily }],
      },
    };
  }

  let resolved: Array<{ address: string; family: number }>;
  try {
    resolved = await lookupAll(cleanHost);
  } catch {
    return { ok: false, reason: 'dns_resolution_failed' };
  }
  if (!Array.isArray(resolved) || resolved.length === 0) {
    return { ok: false, reason: 'dns_no_records' };
  }

  // Fail closed if ANY resolved record points to a private/internal/reserved address.
  for (const record of resolved) {
    if (isBlockedIpAddress(record.address)) {
      return { ok: false, reason: `blocked_resolved_ip:${record.address}` };
    }
  }

  const chosen = resolved[0];
  return {
    ok: true,
    target: {
      url,
      hostname: cleanHost,
      pinnedAddress: chosen.address,
      pinnedFamily: chosen.family || (net.isIP(chosen.address) === 6 ? 6 : 4),
      resolvedAddresses: resolved,
    },
  };
}

export async function safeHttpsFetchJson(
  rawUrl: string,
  options: {
    headers?: Record<string, string>;
    timeoutMs?: number;
    maxBytes?: number;
    lookupAll?: DnsLookupAllFn;
  } = {},
): Promise<{
  ok: boolean;
  status: number;
  contentType: string;
  data: unknown;
  reason?: string;
  pinnedAddress?: string;
}> {
  const validated = await resolveAndValidateHttpsUrl(rawUrl, options.lookupAll);
  if (!validated.ok) {
    return { ok: false, status: 0, contentType: '', data: null, reason: validated.reason };
  }

  const { url, hostname, pinnedAddress, pinnedFamily } = validated.target;
  const timeoutMs = options.timeoutMs ?? 8000;
  const maxBytes = options.maxBytes ?? 1_048_576; // 1MB cap

  return new Promise((resolve) => {
    const req = https.request(
      {
        protocol: 'https:',
        hostname,
        port: 443,
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        servername: hostname, // Preserve TLS SNI for certificate validation.
        rejectUnauthorized: true,
        headers: {
          Accept: 'application/json',
          Host: hostname,
          ...(options.headers || {}),
        },
        timeout: timeoutMs,
        // Pin DNS resolution to the pre-validated IP to prevent DNS rebinding / TOCTOU.
        lookup: (_host, _opts, cb) => {
          cb(null, pinnedAddress, pinnedFamily);
        },
      },
      (res) => {
        const status = res.statusCode || 0;
        const contentType = String(res.headers['content-type'] || '').toLowerCase();

        // Reject all redirects instead of following them to an unvalidated host.
        if (status >= 300 && status < 400) {
          res.resume();
          resolve({
            ok: false,
            status,
            contentType,
            data: null,
            reason: 'redirect_blocked',
            pinnedAddress,
          });
          return;
        }

        const chunks: Buffer[] = [];
        let total = 0;
        let exceeded = false;
        res.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total > maxBytes) {
            exceeded = true;
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          if (exceeded) {
            resolve({
              ok: false,
              status,
              contentType,
              data: null,
              reason: 'response_too_large',
              pinnedAddress,
            });
            return;
          }
          const rawText = Buffer.concat(chunks).toString('utf8');
          if (!contentType.includes('application/json')) {
            resolve({
              ok: false,
              status,
              contentType,
              data: null,
              reason: `http_${status}_non_json`,
              pinnedAddress,
            });
            return;
          }
          try {
            const parsed = JSON.parse(rawText);
            resolve({
              ok: status >= 200 && status < 300,
              status,
              contentType,
              data: parsed,
              pinnedAddress,
              ...(status >= 200 && status < 300 ? {} : { reason: `http_${status}` }),
            });
          } catch {
            resolve({
              ok: false,
              status,
              contentType,
              data: null,
              reason: 'invalid_json',
              pinnedAddress,
            });
          }
        });
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error('timeout'));
    });
    req.on('error', () => {
      resolve({
        ok: false,
        status: 0,
        contentType: '',
        data: null,
        reason: 'network_error',
        pinnedAddress,
      });
    });
    req.end();
  });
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
      menuConfig: { routes: DEFAULT_WHATSAPP_ORDER_GROUPS },
      mediaPool: [],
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
        menuConfig:
          saved.menuConfig && typeof saved.menuConfig === 'object'
            ? saved.menuConfig
            : { routes: Array.isArray(saved.routes) && saved.routes.length > 0 ? saved.routes : this.state.routes },
        mediaPool: Array.isArray(saved.mediaPool) ? saved.mediaPool : [],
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
    this.state.menuConfig = {
      ...(this.state.menuConfig || {}),
      routes: this.state.routes,
    };
    this.state.updatedAt = new Date().toISOString();
    await this.flush();
    return this.getState();
  }

  async updateMenuConfig(input: {
    menuConfig: Record<string, unknown>;
    mediaPool?: unknown[];
    version?: number;
  }): Promise<LiveConfigState> {
    await this.init();
    this.state.menuConfig = structuredClone(input.menuConfig);
    if (Array.isArray(input.menuConfig.routes)) {
      const normalizedRoutes: LiveConfigState['routes'] = [];
      for (const item of input.menuConfig.routes.slice(0, 100)) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        const groupId = String(rec.groupId || rec.id || '').trim().slice(0, 120);
        const label = String(rec.label || rec.title || rec.name || groupId).trim().slice(0, 120);
        if (!groupId || !label) continue;
        normalizedRoutes.push({
          id: String(rec.id || groupId).slice(0, 64),
          groupId,
          label,
          enabled: rec.enabled !== false,
        });
      }
      if (normalizedRoutes.length > 0) {
        this.state.routes = normalizedRoutes;
      }
    }
    if (Array.isArray(input.mediaPool)) {
      this.state.mediaPool = input.mediaPool.slice(0, 200);
    }
    if (typeof input.version === 'number' && Number.isFinite(input.version)) {
      this.state.version = input.version;
    }
    this.state.updatedAt = new Date().toISOString();
    await this.flush();
    return this.getState();
  }

  async reloadFromRemote(
    lookupAll?: DnsLookupAllFn,
  ): Promise<{ ok: boolean; updated: boolean; reason?: string; version: number }> {
    await this.init();
    if (!this.configUrl || !this.serverSecret) {
      return { ok: false, updated: false, reason: 'remote_config_not_configured', version: this.state.version };
    }

    const res = await safeHttpsFetchJson(this.configUrl, {
      headers: {
        Authorization: `Bearer ${this.serverSecret}`,
        Accept: 'application/json',
      },
      timeoutMs: 10_000,
      lookupAll,
    });

    if (!res.ok) {
      return {
        ok: false,
        updated: false,
        reason: res.reason || `http_${res.status}_non_json`,
        version: this.state.version,
      };
    }

    const payload = res.data as { ok?: boolean; config?: Partial<LiveConfigState> };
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
