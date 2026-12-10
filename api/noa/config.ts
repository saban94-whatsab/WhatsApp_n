import {AsyncLocalStorage} from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import {Firestore as CloudFirestore} from '@google-cloud/firestore';
import {cert, getApp, getApps, initializeApp} from 'firebase-admin/app';
import {getFirestore as getAdminFirestoreSdk} from 'firebase-admin/firestore';
import {ExternalAccountClient} from 'google-auth-library';

interface ApiRequest {
  method?: string;
  url?: string;
  headers?: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
}

interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (data: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

const oidcTokenStorage = new AsyncLocalStorage<string>();
let cachedOidcDb: CloudFirestore | null = null;
let cachedOidcKey = '';

function getHeaderValue(req: ApiRequest, name: string): string | undefined {
  const raw = req.headers?.[name] ?? req.headers?.[name.toLowerCase()];
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  if (Array.isArray(raw) && typeof raw[0] === 'string' && raw[0].trim()) return raw[0].trim();
  return undefined;
}

function getQueryParam(req: ApiRequest, key: string): string | undefined {
  const raw = req.query?.[key];
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw) && typeof raw[0] === 'string') return raw[0];

  if (req.url) {
    try {
      const parsed = new URL(req.url, 'https://localhost');
      const val = parsed.searchParams.get(key);
      if (val !== null) return val;
    } catch {
      // Ignore malformed URL fallback
    }
  }
  return undefined;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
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
          return {
            projectId: process.env.GCP_PROJECT_ID || process.env.FIREBASE_PROJECT_ID || parsed.projectId,
            firestoreDatabaseId: process.env.FIREBASE_DATABASE_ID || parsed.firestoreDatabaseId,
          };
        }
      }
    } catch {
      // Continue trying fallback candidates
    }
  }

  return {
    projectId: process.env.GCP_PROJECT_ID || process.env.FIREBASE_PROJECT_ID || 'gen-lang-client-0243718206',
    firestoreDatabaseId:
      process.env.FIREBASE_DATABASE_ID || 'ai-studio-kapsointerfacear-73c34388-b7d8-4bd3-9bcf-5efbe61c5164',
  };
}

function resolveWifConfig() {
  const projectNumber = process.env.GCP_PROJECT_NUMBER?.trim();
  const poolId = process.env.GCP_WORKLOAD_IDENTITY_POOL_ID?.trim();
  const providerId = process.env.GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID?.trim();
  const serviceAccountEmail = process.env.GCP_SERVICE_ACCOUNT_EMAIL?.trim();
  const audience =
    process.env.GCP_WIF_AUDIENCE?.trim() ||
    (projectNumber && poolId && providerId
      ? `//iam.googleapis.com/projects/${projectNumber}/locations/global/workloadIdentityPools/${poolId}/providers/${providerId}`
      : '');

  return {
    audience,
    serviceAccountEmail,
    ready: Boolean(audience && serviceAccountEmail),
  };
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

function getFirestoreDb(req: ApiRequest): CloudFirestore | ReturnType<typeof getAdminFirestoreSdk> | {error: string} {
  const config = loadFirebaseConfig();
  if (!config.projectId) return {error: 'Missing Firebase projectId'};

  const dbId =
    config.firestoreDatabaseId && config.firestoreDatabaseId !== '(default)'
      ? config.firestoreDatabaseId
      : undefined;

  const serviceAccountEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const rawPrivateKey = process.env.FIREBASE_PRIVATE_KEY?.trim();

  if (serviceAccountEmail && rawPrivateKey) {
    const privateKey = normalizePrivateKey(rawPrivateKey);
    const app = getApps().length
      ? getApp()
      : initializeApp({
          credential: cert({
            projectId: config.projectId,
            clientEmail: serviceAccountEmail,
            privateKey,
          }),
        });
    return dbId ? getAdminFirestoreSdk(app, dbId) : getAdminFirestoreSdk(app);
  }

  const requestOidcToken = getHeaderValue(req, 'x-vercel-oidc-token') || process.env.VERCEL_OIDC_TOKEN?.trim();
  const wif = resolveWifConfig();

  if (wif.ready) {
    if (!requestOidcToken) {
      return {error: 'Missing Vercel OIDC token'};
    }
    const cacheKey = `${config.projectId}|${dbId || '(default)'}|${wif.audience}|${wif.serviceAccountEmail}`;
    if (!cachedOidcDb || cachedOidcKey !== cacheKey) {
      const authClient = ExternalAccountClient.fromJSON({
        type: 'external_account',
        audience: wif.audience,
        subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
        token_url: 'https://sts.googleapis.com/v1/token',
        service_account_impersonation_url: `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${wif.serviceAccountEmail}:generateAccessToken`,
        subject_token_supplier: {
          getSubjectToken: async () => {
            const token = oidcTokenStorage.getStore() || process.env.VERCEL_OIDC_TOKEN?.trim();
            if (!token) throw new Error('Missing Vercel OIDC token');
            return token;
          },
        },
      });
      if (!authClient) return {error: 'Failed to initialize ExternalAccountClient'};
      cachedOidcDb = new CloudFirestore({
        projectId: config.projectId,
        ...(dbId ? {databaseId: dbId} : {}),
        preferRest: true,
        authClient: authClient as never,
      });
      cachedOidcKey = cacheKey;
    }
    return cachedOidcDb;
  }

  if (process.env.VERCEL === '1' && !process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    return {error: 'Missing GCP WIF configuration in Vercel'};
  }

  const app = getApps().length ? getApp() : initializeApp({projectId: config.projectId});
  return dbId ? getAdminFirestoreSdk(app, dbId) : getAdminFirestoreSdk(app);
}

function safeJsonParse(raw: unknown, fallback: unknown) {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method !== 'GET') {
    return res.status(405).json({ok: false, error: 'Method Not Allowed'});
  }

  const expectedSecret = process.env.NOA_SERVER_SECRET?.trim();
  if (!expectedSecret) {
    return res.status(503).json({
      ok: false,
      error: 'NOA_SERVER_SECRET is not configured in Vercel environment variables.',
    });
  }

  const authHeader = getHeaderValue(req, 'authorization');
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const querySecret = getQueryParam(req, 'secret')?.trim() || '';
  const supplied = bearerToken || querySecret;

  if (!supplied || supplied !== expectedSecret) {
    return res.status(401).json({ok: false, error: 'Unauthorized'});
  }

  const configId = (getQueryParam(req, 'configId') || 'noa_server_main')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  const requestOidcToken =
    getHeaderValue(req, 'x-vercel-oidc-token') || process.env.VERCEL_OIDC_TOKEN?.trim() || '';

  try {
    return await oidcTokenStorage.run(requestOidcToken, async () => {
      const dbOrErr = getFirestoreDb(req);
      if ('error' in dbOrErr) {
        return res.status(503).json({ok: false, error: dbOrErr.error});
      }

      const snap = await dbOrErr.collection('noaServerConfigs').doc(configId).get();
      if (!snap.exists) {
        return res.status(404).json({ok: false, error: 'Config document not found yet'});
      }

      const d = snap.data() || {};
      return res.status(200).json({
        ok: true,
        configId: snap.id,
        config: {
          version: Number(d.version || 1),
          brainProvider: d.brainProvider || 'gemini',
          brainModel: d.brainModel || 'gemini-2.5-flash',
          temperaturePercent: Number(d.temperaturePercent ?? 30),
          maxHistory: Number(d.maxHistory ?? 16),
          maxRounds: Number(d.maxRounds ?? 6),
          agentHours: d.agentHours || '17:30-07:00',
          commandMode: d.commandMode || 'scheduled',
          allMuted: Boolean(d.allMuted),
          draftMode: Boolean(d.draftMode),
          ownerPhone: d.ownerPhone || '972508861080',
          dispatchGroupId: d.dispatchGroupId || '',
          bridgeUrl: d.bridgeUrl || '',
          systemPrompt: d.systemPrompt || '',
          runtimeRules: d.runtimeRules || '',
          menuConfig: safeJsonParse(d.menuConfigJson, {}),
          routingConfig: safeJsonParse(d.routingConfigJson, {}),
          mediaPool: safeJsonParse(d.mediaPoolJson, []),
          toolsConfig: safeJsonParse(d.toolsConfigJson, []),
          tasks: safeJsonParse(d.tasksJson, []),
          updatedBy: d.updatedBy || '',
        },
      });
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to load dynamic Noa config',
    });
  }
}
