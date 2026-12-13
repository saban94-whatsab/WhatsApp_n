import fs from 'node:fs';
import path from 'node:path';
import {cert, getApp, getApps, initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';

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

const DEFAULT_ONESIGNAL_APP_ID = '84b888ea-c334-4529-abb4-5616fbaa6f5c';
const DEDUP_TTL_MS = 30_000;
const recentPushDedup = new Map<string, number>();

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

function normalizePrivateKey(raw: string): string {
  let cleaned = raw.trim();
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1);
  }
  return cleaned.replace(/\\n/g, '\n');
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
    const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
    const rawPrivateKey = process.env.FIREBASE_PRIVATE_KEY?.trim();

    const app = getApps().length
      ? getApp()
      : clientEmail && rawPrivateKey
        ? initializeApp({
            credential: cert({
              projectId,
              clientEmail,
              privateKey: normalizePrivateKey(rawPrivateKey),
            }),
          })
        : initializeApp({projectId});

    const decoded = await getAuth(app).verifyIdToken(bearerToken);
    if (decoded && decoded.uid) {
      return {authorized: true, subject: decoded.uid};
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

function sanitizeUrlPath(raw: unknown): string | undefined {
  const s = String(raw || '').trim();
  if (!s) return undefined;
  if (s.startsWith('/')) return s.slice(0, 240);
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
      error: 'חסר ONESIGNAL_REST_API_KEY במשתני הסביבה של השרת (Vercel / .env).',
    });
  }

  const body = parseBodySafe(req.body);
  const title = String(body.title || '').trim().slice(0, 140);
  const message = String(body.message || '').trim().slice(0, 500);
  const category = String(body.category || 'task').trim().slice(0, 40);
  const dedupKey = String(body.dedupKey || '').trim().slice(0, 180);
  const url = sanitizeUrlPath(body.url);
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

  const callOneSignal = async (targeting: Record<string, unknown>) => {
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
        Authorization: `Key ${restApiKey}`,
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

  try {
    let result =
      targetIds.length > 0
        ? await callOneSignal({include_aliases: {external_id: targetIds}})
        : await callOneSignal({included_segments: ['Total Subscriptions']});

    const errText = JSON.stringify(result.data?.errors || '');
    const noAliasRecipients =
      targetIds.length > 0 &&
      (!result.data?.id || Number(result.data?.recipients || 0) === 0 || /not subscribed/i.test(errText));

    if (noAliasRecipients && process.env.ONESIGNAL_STRICT_EXTERNAL_ID !== 'true') {
      result = await callOneSignal({included_segments: ['Total Subscriptions']});
    }

    if (!result.ok) {
      return res.status(result.status || 502).json({
        ok: false,
        configured: true,
        error: typeof result.data?.errors === 'string' ? result.data.errors : JSON.stringify(result.data?.errors || 'OneSignal push failed'),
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
    return res.status(502).json({
      ok: false,
      configured: true,
      error: err instanceof Error ? err.message : 'OneSignal network failure',
    });
  }
}
