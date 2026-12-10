import {AsyncLocalStorage} from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import {FieldValue as CloudFieldValue, Firestore as CloudFirestore} from '@google-cloud/firestore';
import {cert, getApp, getApps, initializeApp} from 'firebase-admin/app';
import {FieldValue as AdminFieldValue, getFirestore as getAdminFirestoreSdk} from 'firebase-admin/firestore';
import {ExternalAccountClient} from 'google-auth-library';

interface ApiRequest {
  method?: string;
  url?: string;
  headers?: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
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

export interface ContactTurnRecord {
  role: 'user' | 'assistant';
  text: string;
  mediaSummary?: string;
  timestamp: string;
}

export interface ContactMemoryDocument {
  ownerId: string;
  phoneKey: string;
  rawIdentifiers: string[];
  identity: {
    phoneKey: string;
    rawIdentifiers: string[];
    displayName: string;
    role: 'business' | 'family' | 'friend' | 'owner' | 'blocked' | 'unknown';
    tier: string;
    isMom: boolean;
    isFriend: boolean;
    isHarel: boolean;
  };
  business_context: {
    customerNo: string;
    companyName: string;
    sites: string[];
    defaultUnloading: string;
    preferredBranch: string;
    openOrdersSummary: string;
    lastOrderAt: string;
  };
  personal_context: {
    relationshipNotes: string;
    preferences: string;
    toneRules: string;
    lastPersonalNoteAt: string;
  };
  conversation_state: {
    stage: string;
    lastIntent: string;
    sharedLocation: Record<string, unknown> | null;
    lastSeenAt: string;
    messageCount: number;
  };
  recent_turns: ContactTurnRecord[];
  createdAt?: unknown;
  updatedAt?: unknown;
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

function getFirestoreClient(req: ApiRequest): {
  db: CloudFirestore | ReturnType<typeof getAdminFirestoreSdk>;
  fieldValue: typeof CloudFieldValue | typeof AdminFieldValue;
} | {error: string} {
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
    return {
      db: dbId ? getAdminFirestoreSdk(app, dbId) : getAdminFirestoreSdk(app),
      fieldValue: AdminFieldValue,
    };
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
    return {db: cachedOidcDb, fieldValue: CloudFieldValue};
  }

  if (process.env.VERCEL === '1' && !process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    return {error: 'Missing GCP WIF or Service Account configuration in Vercel'};
  }

  const app = getApps().length ? getApp() : initializeApp({projectId: config.projectId});
  return {
    db: dbId ? getAdminFirestoreSdk(app, dbId) : getAdminFirestoreSdk(app),
    fieldValue: AdminFieldValue,
  };
}

function sanitizeDocId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || `contact_${Date.now()}`;
}

function normalizePhoneKey(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.toLowerCase().startsWith('lid_')) {
    const digits = s.slice(4).replace(/\D/g, '');
    return digits ? `lid_${digits}` : '';
  }
  if (s.toLowerCase().endsWith('@lid')) {
    const digits = s.replace(/@.*/, '').replace(/\D/g, '');
    return digits ? `lid_${digits}` : '';
  }
  let digits = s.replace(/@.*/, '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('9720') && digits.length >= 12) {
    digits = '972' + digits.slice(4);
  } else if (digits.startsWith('05') && digits.length === 10) {
    digits = '972' + digits.slice(1);
  } else if (digits.startsWith('0') && digits.length >= 9 && digits.length <= 10) {
    digits = '972' + digits.slice(1);
  } else if (digits.length === 9 && digits.startsWith('5')) {
    digits = '972' + digits;
  }
  return sanitizeDocId(digits);
}

function buildLookupCandidates(raw: string): string[] {
  const out = new Set<string>();
  const trimmed = String(raw || '').trim();
  if (!trimmed) return [];
  out.add(trimmed);
  const stripped = trimmed.replace(/@.*/, '').trim();
  if (stripped) out.add(stripped);
  const norm = normalizePhoneKey(trimmed);
  if (norm) out.add(norm);
  const digits = stripped.replace(/\D/g, '');
  if (digits) {
    out.add(digits);
    if (digits.startsWith('972') && digits.length === 12) {
      out.add('0' + digits.slice(3));
    }
    if (trimmed.toLowerCase().endsWith('@lid') || trimmed.toLowerCase().startsWith('lid_')) {
      out.add(`lid_${digits}`);
      out.add(`${digits}@lid`);
    } else {
      out.add(`${norm || digits}@c.us`);
    }
  }
  return Array.from(out).filter(Boolean).slice(0, 10);
}

function mergeRawIdentifiers(...groups: Array<unknown>): string[] {
  const out = new Set<string>();
  for (const g of groups) {
    if (!Array.isArray(g)) continue;
    for (const item of g) {
      const s = String(item || '').trim();
      if (s && s.length <= 120) out.add(s);
    }
  }
  return Array.from(out).slice(0, 25);
}

function sanitizeTurns(raw: unknown, maxLen = 30): ContactTurnRecord[] {
  if (!Array.isArray(raw)) return [];
  const clean: ContactTurnRecord[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const text = String(rec.text || '').trim().slice(0, 2000);
    if (!text) continue;
    clean.push({
      role: rec.role === 'assistant' ? 'assistant' : 'user',
      text,
      mediaSummary: String(rec.mediaSummary || '').trim().slice(0, 300),
      timestamp: String(rec.timestamp || new Date().toISOString()).slice(0, 64),
    });
  }
  return clean.slice(-maxLen);
}

function normalizeContactPayload(
  raw: Record<string, unknown>,
  existing?: Partial<ContactMemoryDocument> | null,
  fallbackOwnerId = 'workspace_owner',
): ContactMemoryDocument {
  const idInput = (raw.identity && typeof raw.identity === 'object' ? raw.identity : {}) as Record<string, unknown>;
  const bizInput = (raw.business_context && typeof raw.business_context === 'object'
    ? raw.business_context
    : {}) as Record<string, unknown>;
  const personalInput = (raw.personal_context && typeof raw.personal_context === 'object'
    ? raw.personal_context
    : {}) as Record<string, unknown>;
  const stateInput = (raw.conversation_state && typeof raw.conversation_state === 'object'
    ? raw.conversation_state
    : {}) as Record<string, unknown>;

  const rawKey = String(raw.phoneKey || idInput.phoneKey || existing?.phoneKey || '').trim();
  const normalizedIncomingKey = normalizePhoneKey(rawKey);
  const existingKey = existing?.phoneKey ? normalizePhoneKey(existing.phoneKey) : '';
  const phoneKey =
    existingKey && !existingKey.startsWith('lid_')
      ? existingKey
      : normalizedIncomingKey || existingKey || sanitizeDocId(rawKey);

  const mergedIdentifiers = mergeRawIdentifiers(
    existing?.rawIdentifiers,
    existing?.identity?.rawIdentifiers,
    raw.rawIdentifiers,
    idInput.rawIdentifiers,
    buildLookupCandidates(phoneKey),
  );

  const isMom = Boolean(idInput.isMom ?? existing?.identity?.isMom);
  const isFriend = Boolean(idInput.isFriend ?? existing?.identity?.isFriend);
  const isHarel = Boolean(idInput.isHarel ?? existing?.identity?.isHarel);

  const allowedRoles = new Set(['business', 'family', 'friend', 'owner', 'blocked', 'unknown']);
  const candidateRole = String(idInput.role || existing?.identity?.role || 'unknown');
  const role: ContactMemoryDocument['identity']['role'] = isHarel
    ? 'blocked'
    : isMom
      ? 'family'
      : isFriend
        ? 'friend'
        : allowedRoles.has(candidateRole)
          ? (candidateRole as ContactMemoryDocument['identity']['role'])
          : 'business';

  const tier = String(
    idInput.tier ?? (isMom ? 'FAMILY_CORE' : isFriend ? 'PERSONAL_FRIENDS' : existing?.identity?.tier ?? 'STANDARD'),
  ).slice(0, 64);

  const existingSites = Array.isArray(existing?.business_context?.sites) ? existing!.business_context.sites : [];
  const incomingSites = Array.isArray(bizInput.sites) ? bizInput.sites.map((s) => String(s || '').trim()).filter(Boolean) : [];
  const mergedSites = Array.from(new Set([...existingSites, ...incomingSites])).slice(0, 30);

  const existingTurns = sanitizeTurns(existing?.recent_turns);
  const incomingTurns = sanitizeTurns(raw.recent_turns);
  const combinedTurns = incomingTurns.length >= existingTurns.length ? incomingTurns : [...existingTurns, ...incomingTurns].slice(-30);

  const prevCount = Number(existing?.conversation_state?.messageCount || 0);
  const incCount = Number(stateInput.messageCount ?? prevCount);

  return {
    ownerId: sanitizeDocId(String(raw.ownerId || existing?.ownerId || fallbackOwnerId)),
    phoneKey,
    rawIdentifiers: mergedIdentifiers,
    identity: {
      phoneKey,
      rawIdentifiers: mergedIdentifiers,
      displayName: String(idInput.displayName ?? existing?.identity?.displayName ?? '').slice(0, 120),
      role,
      tier,
      isMom,
      isFriend,
      isHarel,
    },
    business_context: {
      customerNo: String(bizInput.customerNo ?? existing?.business_context?.customerNo ?? '').slice(0, 64),
      companyName: String(bizInput.companyName ?? existing?.business_context?.companyName ?? '').slice(0, 160),
      sites: mergedSites,
      defaultUnloading: String(
        bizInput.defaultUnloading ?? existing?.business_context?.defaultUnloading ?? '',
      ).slice(0, 64),
      preferredBranch: String(
        bizInput.preferredBranch ?? existing?.business_context?.preferredBranch ?? '',
      ).slice(0, 120),
      openOrdersSummary: String(
        bizInput.openOrdersSummary ?? existing?.business_context?.openOrdersSummary ?? '',
      ).slice(0, 1500),
      lastOrderAt: String(bizInput.lastOrderAt ?? existing?.business_context?.lastOrderAt ?? '').slice(0, 64),
    },
    personal_context: {
      relationshipNotes: String(
        personalInput.relationshipNotes ?? existing?.personal_context?.relationshipNotes ?? '',
      ).slice(0, 1500),
      preferences: String(
        personalInput.preferences ?? existing?.personal_context?.preferences ?? '',
      ).slice(0, 1000),
      toneRules: String(personalInput.toneRules ?? existing?.personal_context?.toneRules ?? '').slice(0, 600),
      lastPersonalNoteAt: String(
        personalInput.lastPersonalNoteAt ?? existing?.personal_context?.lastPersonalNoteAt ?? '',
      ).slice(0, 64),
    },
    conversation_state: {
      stage: String(stateInput.stage ?? existing?.conversation_state?.stage ?? 'ROOT').slice(0, 64),
      lastIntent: String(stateInput.lastIntent ?? existing?.conversation_state?.lastIntent ?? '').slice(0, 120),
      sharedLocation:
        stateInput.sharedLocation && typeof stateInput.sharedLocation === 'object'
          ? (stateInput.sharedLocation as Record<string, unknown>)
          : existing?.conversation_state?.sharedLocation || null,
      lastSeenAt: String(
        stateInput.lastSeenAt ?? existing?.conversation_state?.lastSeenAt ?? new Date().toISOString(),
      ).slice(0, 64),
      messageCount: Math.max(prevCount, Number.isFinite(incCount) ? incCount : 0),
    },
    recent_turns: combinedTurns,
  };
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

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

  const requestOidcToken =
    getHeaderValue(req, 'x-vercel-oidc-token') || process.env.VERCEL_OIDC_TOKEN?.trim() || '';

  try {
    return await oidcTokenStorage.run(requestOidcToken, async () => {
      const dbOrErr = getFirestoreClient(req);
      if ('error' in dbOrErr) {
        return res.status(503).json({ok: false, error: dbOrErr.error});
      }
      const {db, fieldValue} = dbOrErr;

      if (req.method === 'GET') {
        const keyParam = (getQueryParam(req, 'key') || getQueryParam(req, 'phoneKey') || '').trim();
        if (!keyParam) {
          const limitNum = Math.min(100, Math.max(1, Number(getQueryParam(req, 'limit') || 50)));
          const snap = await db.collection('whatsapp_contacts').limit(limitNum).get();
          const contacts = snap.docs.map((doc) => doc.data());
          return res.status(200).json({ok: true, count: contacts.length, contacts});
        }

        const normKey = normalizePhoneKey(keyParam);
        if (normKey) {
          const directSnap = await db.collection('whatsapp_contacts').doc(normKey).get();
          if (directSnap.exists) {
            return res.status(200).json({ok: true, found: true, contact: directSnap.data()});
          }
        }

        const candidates = buildLookupCandidates(keyParam);
        if (candidates.length > 0) {
          const aliasSnap = await db
            .collection('whatsapp_contacts')
            .where('rawIdentifiers', 'array-contains-any', candidates.slice(0, 10))
            .limit(1)
            .get();
          if (!aliasSnap.empty) {
            return res.status(200).json({ok: true, found: true, contact: aliasSnap.docs[0].data()});
          }
        }

        return res.status(404).json({ok: false, found: false, error: 'Contact memory not found'});
      }

      if (req.method === 'POST' || req.method === 'PUT') {
        const body = parseBodySafe(req.body);
        const keyHint = String(
          body.phoneKey ||
            (body.identity && typeof body.identity === 'object'
              ? (body.identity as Record<string, unknown>).phoneKey
              : '') ||
            getQueryParam(req, 'key') ||
            '',
        ).trim();

        const normKey = normalizePhoneKey(keyHint);
        if (!normKey) {
          return res.status(400).json({ok: false, error: 'Missing valid phoneKey'});
        }

        let existingData: Partial<ContactMemoryDocument> | null = null;
        let supersededLidDocId = '';

        const directSnap = await db.collection('whatsapp_contacts').doc(normKey).get();
        if (directSnap.exists) {
          existingData = directSnap.data() as Partial<ContactMemoryDocument>;
        } else {
          const candidates = Array.from(
            new Set([
              ...buildLookupCandidates(keyHint),
              ...(Array.isArray(body.rawIdentifiers) ? body.rawIdentifiers.map((x) => String(x || '')) : []),
            ]),
          )
            .filter(Boolean)
            .slice(0, 10);

          if (candidates.length > 0) {
            const aliasSnap = await db
              .collection('whatsapp_contacts')
              .where('rawIdentifiers', 'array-contains-any', candidates)
              .limit(1)
              .get();
            if (!aliasSnap.empty) {
              existingData = aliasSnap.docs[0].data() as Partial<ContactMemoryDocument>;
              if (aliasSnap.docs[0].id !== normKey && aliasSnap.docs[0].id.startsWith('lid_') && !normKey.startsWith('lid_')) {
                supersededLidDocId = aliasSnap.docs[0].id;
              }
            }
          }
        }

        const merged = normalizeContactPayload(
          {...body, phoneKey: normKey},
          existingData,
          sanitizeDocId(process.env.WHATSAPP_OWNER_UID || 'workspace_owner'),
        );

        const targetRef = db.collection('whatsapp_contacts').doc(merged.phoneKey);
        await targetRef.set({
          ...merged,
          createdAt: existingData?.createdAt || fieldValue.serverTimestamp(),
          updatedAt: fieldValue.serverTimestamp(),
        });

        if (supersededLidDocId && supersededLidDocId !== merged.phoneKey) {
          await db.collection('whatsapp_contacts').doc(supersededLidDocId).delete().catch(() => {});
        }

        return res.status(200).json({ok: true, phoneKey: merged.phoneKey, contact: merged});
      }

      return res.status(405).json({ok: false, error: 'Method Not Allowed'});
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to access WhatsApp contact memory',
    });
  }
}
