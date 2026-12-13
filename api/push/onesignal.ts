import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

interface ApiRequest {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (data: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

interface FirebaseAppletConfig {
  projectId?: string;
}

interface CertCacheEntry {
  certs: Record<string, string>;
  expiresAtMs: number;
}

const DEFAULT_ONESIGNAL_APP_ID = '84b888ea-c334-4529-abb4-5616fbaa6f5c';
const FIREBASE_JWKS_X509_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const DEDUP_TTL_MS = 30_000;
const recentPushDedup = new Map<string, number>();
let certCache: CertCacheEntry = {certs: {}, expiresAtMs: 0};

function getHeaderValue(req: ApiRequest, name: string): string | undefined {
  const raw = req.headers?.[name] ?? req.headers?.[name.toLowerCase()];
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  if (Array.isArray(raw) && typeof raw[0] === 'string' && raw[0].trim()) return raw[0].trim();
  return undefined;
}

function parseBodySafe(rawBody: unknown): Record<string, unknown> {
  if (!rawBody) return {};
  if (typeof rawBody === 'string') {
    try {
      const parsed = JSON.parse(rawBody);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  if (typeof rawBody === 'object') {
    return rawBody as Record<string, unknown>;
  }
  return {};
}

function loadFirebaseProjectId(): string {
  const candidates = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    ...(typeof import.meta.dirname === 'string'
      ? [path.resolve(import.meta.dirname, '../../firebase-applet-config.json')]
      : []),
  ];

  for (const configPath of candidates) {
    try {
      if (fs.existsSync(configPath)) {
        const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseAppletConfig;
        if (parsed.projectId) {
          return process.env.GCP_PROJECT_ID || process.env.FIREBASE_PROJECT_ID || parsed.projectId;
        }
      }
    } catch {
      // Try next candidate
    }
  }

  return process.env.GCP_PROJECT_ID || process.env.FIREBASE_PROJECT_ID || 'gen-lang-client-0243718206';
}

function base64UrlToBuffer(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64');
}

function parseJsonSegment(segment: string): Record<string, unknown> | null {
  try {
    const raw = base64UrlToBuffer(segment).toString('utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function fetchFirebasePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && now < certCache.expiresAtMs && Object.keys(certCache.certs).length > 0) {
    return certCache.certs;
  }

  const res = await fetch(FIREBASE_JWKS_X509_URL, {
    method: 'GET',
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch Firebase public certs (${res.status})`);
  }
  const certs = (await res.json()) as Record<string, string>;
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch ? Math.max(60, Math.min(86_400, Number(maxAgeMatch[1]))) : 3600;
  certCache = {
    certs,
    expiresAtMs: now + ttlSec * 1000,
  };
  return certs;
}

async function verifyFirebaseIdTokenStandalone(
  idToken: string,
  expectedProjectId: string,
): Promise<{uid: string} | null> {
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  const header = parseJsonSegment(headerB64);
  const payload = parseJsonSegment(payloadB64);
  if (!header || !payload) return null;

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return null;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const exp = typeof payload.exp === 'number' ? payload.exp : 0;
  const iat = typeof payload.iat === 'number' ? payload.iat : 0;
  const authTime = typeof payload.auth_time === 'number' ? payload.auth_time : iat;
  const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  const aud = typeof payload.aud === 'string' ? payload.aud : '';
  const iss = typeof payload.iss === 'string' ? payload.iss : '';

  if (
    aud !== expectedProjectId ||
    iss !== `https://securetoken.google.com/${expectedProjectId}` ||
    !sub ||
    sub.length > 128 ||
    exp <= nowSec - 60 ||
    iat > nowSec + 60 ||
    authTime > nowSec + 60
  ) {
    return null;
  }

  let certs = await fetchFirebasePublicCerts(false);
  let pem = certs[header.kid];
  if (!pem) {
    certs = await fetchFirebasePublicCerts(true);
    pem = certs[header.kid];
  }
  if (!pem) return null;

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const valid = verifier.verify(pem, base64UrlToBuffer(sigB64));
  return valid ? {uid: sub} : null;
}

async function verifyCallerAuthorization(req: ApiRequest): Promise<{authorized: boolean; subject?: string}> {
  const authHeader = getHeaderValue(req, 'authorization');
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!bearerToken) {
    return {authorized: false};
  }

  const expectedSecret = process.env.NOA_SERVER_SECRET?.trim();
  if (expectedSecret && bearerToken === expectedSecret) {
    return {authorized: true, subject: 'server_secret'};
  }

  try {
    const projectId = loadFirebaseProjectId();
    const verified = await verifyFirebaseIdTokenStandalone(bearerToken, projectId);
    if (verified?.uid) {
      return {authorized: true, subject: verified.uid};
    }
  } catch {
    return {authorized: false};
  }

  return {authorized: false};
}

function pruneDedupMap(now: number) {
  if (recentPushDedup.size < 200) return;
  for (const [k, ts] of recentPushDedup.entries()) {
    if (now - ts > DEDUP_TTL_MS) {
      recentPushDedup.delete(k);
    }
  }
}

function resolveNotificationUrl(raw: unknown, req: ApiRequest): string | undefined {
  const s = String(raw || '').trim();
  if (!s) return undefined;

  if (s.startsWith('/')) {
    const originHeader = getHeaderValue(req, 'origin');
    const hostHeader = getHeaderValue(req, 'x-forwarded-host') || getHeaderValue(req, 'host');
    const protoHeader = getHeaderValue(req, 'x-forwarded-proto') || 'https';
    const baseOrigin =
      originHeader && /^https?:\/\//i.test(originHeader)
        ? originHeader.replace(/\/+$/, '')
        : hostHeader
          ? `${protoHeader}://${hostHeader.replace(/\/+$/, '')}`
          : '';
    if (!baseOrigin) return undefined;
    try {
      return new URL(s, baseOrigin).toString().slice(0, 320);
    } catch {
      return undefined;
    }
  }

  try {
    const parsed = new URL(s);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString().slice(0, 320);
    }
  } catch {
    // Ignore invalid URL
  }
  return undefined;
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  try {
    if (req.method !== 'POST') {
      return res.status(405).json({ok: false, error: 'Method Not Allowed'});
    }

    const caller = await verifyCallerAuthorization(req);
    if (!caller.authorized) {
      return res.status(401).json({ok: false, error: 'Unauthorized'});
    }

    const restApiKey = String(process.env.ONESIGNAL_REST_API_KEY || '').trim();
    const appId = String(process.env.ONESIGNAL_APP_ID || DEFAULT_ONESIGNAL_APP_ID).trim();

    if (!restApiKey) {
      return res.status(503).json({
        ok: false,
        skipped: true,
        configured: false,
        error: 'חסר ONESIGNAL_REST_API_KEY במשתני הסביבה של Vercel.',
      });
    }

    const body = parseBodySafe(req.body);
    const title = String(body.title || '').trim().slice(0, 140);
    const message = String(body.message || '').trim().slice(0, 500);
    const category = String(body.category || 'task').trim().slice(0, 40);
    const dedupKey = String(body.dedupKey || '').trim().slice(0, 180);
    const url = resolveNotificationUrl(body.url, req);
    const extraData =
      body.data && typeof body.data === 'object' && !Array.isArray(body.data)
        ? (body.data as Record<string, unknown>)
        : {};

    if (!title || !message) {
      return res.status(400).json({ok: false, error: 'Missing title or message'});
    }

    const now = Date.now();
    pruneDedupMap(now);
    const effectiveDedup = dedupKey || `${category}:${title}:${message.slice(0, 60)}`;
    const prevTs = recentPushDedup.get(effectiveDedup);
    if (prevTs && now - prevTs < DEDUP_TTL_MS) {
      return res.status(200).json({
        ok: true,
        deduplicated: true,
        notificationId: null,
        recipients: 0,
      });
    }
    recentPushDedup.set(effectiveDedup, now);

    const targetIds = String(
      process.env.ONESIGNAL_TARGET_EXTERNAL_IDS || 'rami_owner,972508861080,140901368230048',
    )
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const normalizeOneSignalKey = (raw: string) => {
      let k = String(raw || '').trim();
      if ((k.startsWith('"') && k.endsWith('"')) || (k.startsWith("'") && k.endsWith("'"))) {
        k = k.slice(1, -1).trim();
      }
      if (/^key\s+/i.test(k)) {
        return {scheme: 'Key' as const, token: k.replace(/^key\s+/i, '').trim()};
      }
      if (/^basic\s+/i.test(k)) {
        return {scheme: 'Basic' as const, token: k.replace(/^basic\s+/i, '').trim()};
      }
      if (k.startsWith('os_v2_')) {
        return {scheme: 'Key' as const, token: k};
      }
      return {scheme: 'Basic' as const, token: k};
    };

    const parsedKey = normalizeOneSignalKey(restApiKey);

    const callOneSignal = async (targeting: Record<string, unknown>, authSchemeOverride?: 'Key' | 'Basic') => {
      const scheme = authSchemeOverride || parsedKey.scheme;
      const payload = {
        app_id: appId,
        target_channel: 'push',
        headings: {he: title, en: title},
        contents: {he: message, en: message},
        data: {
          category,
          dedupKey: effectiveDedup,
          triggeredBy: caller.subject || 'app',
          ...extraData,
        },
        ...(url ? {url} : {}),
        ...targeting,
      };

      const osRes = await fetch('https://api.onesignal.com/notifications', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          Authorization: `${scheme} ${parsedKey.token}`,
        },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify(payload),
      });

      const data = (await osRes.json().catch(() => ({}))) as {
        id?: string;
        recipients?: number;
        errors?: unknown;
      };
      return {ok: osRes.ok, status: osRes.status, data};
    };

    const initialTargeting =
      targetIds.length > 0
        ? {include_aliases: {external_id: targetIds}}
        : {included_segments: ['Total Subscriptions']};

    let result = await callOneSignal(initialTargeting);

    // If legacy vs v2 key scheme mismatch caused 401/403 Access Denied, try alternate scheme once
    if (!result.ok && (result.status === 401 || result.status === 403) && !parsedKey.token.startsWith('os_v2_')) {
      const altScheme = parsedKey.scheme === 'Basic' ? 'Key' : 'Basic';
      const retryRes = await callOneSignal(initialTargeting, altScheme);
      if (retryRes.ok || (retryRes.status !== 401 && retryRes.status !== 403)) {
        result = retryRes;
      }
    }

    const errText = JSON.stringify(result.data?.errors || '');
    const noAliasRecipients =
      result.ok &&
      targetIds.length > 0 &&
      (!result.data?.id || Number(result.data?.recipients || 0) === 0 || /not subscribed/i.test(errText));

    if (noAliasRecipients && process.env.ONESIGNAL_STRICT_EXTERNAL_ID !== 'true') {
      result = await callOneSignal({included_segments: ['Total Subscriptions']});
    }

    if (!result.ok) {
      const rawErr =
        typeof result.data?.errors === 'string'
          ? result.data.errors
          : JSON.stringify(result.data?.errors || 'OneSignal push failed');
      const isAuthRejected = result.status === 401 || result.status === 403 || /access denied/i.test(rawErr);
      const isOrgKey = parsedKey.token.startsWith('os_v2_org_');
      const helpfulError = isAuthRejected
        ? isOrgKey
          ? 'הוזן Organization/User API Key של OneSignal (os_v2_org_...) במקום App API Key (os_v2_app_...). יש להפיק App API Key תחת Settings → Keys & IDs ב-OneSignal ולעדכן את ONESIGNAL_REST_API_KEY ב-Vercel.'
          : 'מפתח ONESIGNAL_REST_API_KEY ב-Vercel נדחה ע״י OneSignal. ודא שהוזן App API Key תקין (מתחיל ב-os_v2_app_...) מתוך OneSignal → Settings → Keys & IDs עבור App ID 84b888ea-c334-4529-abb4-5616fbaa6f5c, ללא מרכאות וללא הקידומת Key.'
        : rawErr;
      return res.status(result.status >= 400 && result.status < 600 ? result.status : 502).json({
        ok: false,
        configured: true,
        error: helpfulError,
        rawError: rawErr,
      });
    }

    return res.status(200).json({
      ok: true,
      configured: true,
      deduplicated: false,
      notificationId: result.data?.id || null,
      recipients: Number(result.data?.recipients || 0),
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Internal OneSignal handler failure',
    });
  }
}
