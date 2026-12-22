import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrainProviderName, ServerConfig } from '../types/index.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ANCHORED_ENV_PATH = path.resolve(__dirname, '..', '..', '..', '.env');

const AUTHORITATIVE_ENV_KEYS = new Set<string>([
  'MUSE_BRIDGE_TOKEN',
  'NOA_CONTROL_WRITE_TOKEN',
  'NOA_SERVER_SECRET',
]);
const DEPRECATED_ENV_KEYS = new Set<string>(['NOA_BRIDGE_READ_TOKEN']);
const TOKEN_LENGTH_DIAG_PATTERN = /(?:TOKEN|SECRET|KEY)$/i;

export function normalizeEnvValue(raw: string | undefined): string {
  let val = String(raw ?? '').replace(/^\uFEFF/, '').trim();
  if (
    val.length >= 2 &&
    ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

export interface EnvDiagnosticResult {
  ok: boolean;
  reason?:
    | 'env_file_missing'
    | 'env_file_read_error'
    | 'duplicate_env_key'
    | 'muse_bridge_token_missing'
    | 'muse_bridge_token_too_short'
    | 'bridge_control_token_collision';
  envPath: string;
  vars: string[];
  counts: Record<string, number>;
  lengths: Record<string, number>;
  duplicates: string[];
  deprecatedVarsFound: string[];
}

export function formatEnvDiagnosticLine(diag: EnvDiagnosticResult): string {
  const payload = {
    status: diag.ok ? 'OK' : 'FAIL',
    ...(diag.reason ? { reason: diag.reason } : {}),
    envPath: diag.envPath,
    vars: diag.vars,
    counts: diag.counts,
    lengths: diag.lengths,
    duplicates: diag.duplicates,
    deprecatedVarsFound: diag.deprecatedVarsFound,
  };
  return `${diag.ok ? 'ENV_DIAG' : 'FAIL ENV_DIAG'} ${JSON.stringify(payload)}`;
}

/**
 * Loads and strictly validates an anchored .env file (independent of process.cwd()).
 * Never logs or returns any env values, partial values, or hashes.
 */
export function loadAnchoredEnvFile(
  envPath: string = ANCHORED_ENV_PATH,
  targetEnv: NodeJS.ProcessEnv = process.env,
): EnvDiagnosticResult {
  const resolvedPath = path.resolve(envPath);
  const countsMap = new Map<string, number>();
  const parsedValues = new Map<string, string>();
  const lengths: Record<string, number> = {};
  const deprecatedFound = new Set<string>();

  if (!fs.existsSync(resolvedPath)) {
    return {
      ok: false,
      reason: 'env_file_missing',
      envPath: resolvedPath,
      vars: [],
      counts: {},
      lengths: {},
      duplicates: [],
      deprecatedVarsFound: [],
    };
  }

  let rawContent = '';
  try {
    rawContent = fs.readFileSync(resolvedPath, 'utf8');
  } catch {
    return {
      ok: false,
      reason: 'env_file_read_error',
      envPath: resolvedPath,
      vars: [],
      counts: {},
      lengths: {},
      duplicates: [],
      deprecatedVarsFound: [],
    };
  }

  const lines = rawContent.replace(/^\uFEFF/, '').split(/\r?\n/);
  for (const rawLine of lines) {
    const trimmed = rawLine.replace(/^\uFEFF/, '').trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).replace(/^\uFEFF/, '').trim();
    if (!key) continue;

    countsMap.set(key, (countsMap.get(key) || 0) + 1);
    const val = normalizeEnvValue(trimmed.slice(eqIndex + 1));

    if (DEPRECATED_ENV_KEYS.has(key)) {
      deprecatedFound.add(key);
      if (TOKEN_LENGTH_DIAG_PATTERN.test(key)) {
        lengths[key] = val.length;
      }
      continue;
    }

    parsedValues.set(key, val);
    if (TOKEN_LENGTH_DIAG_PATTERN.test(key)) {
      lengths[key] = val.length;
    }
  }

  const vars = Array.from(countsMap.keys()).sort();
  const counts: Record<string, number> = {};
  const duplicates: string[] = [];
  for (const key of vars) {
    const c = countsMap.get(key) || 0;
    counts[key] = c;
    if (c > 1) duplicates.push(key);
  }

  const deprecatedVarsFound = Array.from(deprecatedFound).sort();

  if (duplicates.length > 0) {
    return {
      ok: false,
      reason: 'duplicate_env_key',
      envPath: resolvedPath,
      vars,
      counts,
      lengths,
      duplicates,
      deprecatedVarsFound,
    };
  }

  for (const [key, val] of parsedValues.entries()) {
    if (AUTHORITATIVE_ENV_KEYS.has(key) || targetEnv[key] === undefined) {
      targetEnv[key] = val;
    }
  }

  const bridgeToken = normalizeEnvValue(parsedValues.get('MUSE_BRIDGE_TOKEN') ?? targetEnv.MUSE_BRIDGE_TOKEN);
  lengths.MUSE_BRIDGE_TOKEN = bridgeToken.length;
  if (!bridgeToken) {
    return {
      ok: false,
      reason: 'muse_bridge_token_missing',
      envPath: resolvedPath,
      vars,
      counts,
      lengths,
      duplicates,
      deprecatedVarsFound,
    };
  }
  if (bridgeToken.length < 32) {
    return {
      ok: false,
      reason: 'muse_bridge_token_too_short',
      envPath: resolvedPath,
      vars,
      counts,
      lengths,
      duplicates,
      deprecatedVarsFound,
    };
  }

  const controlToken = normalizeEnvValue(
    parsedValues.get('NOA_CONTROL_WRITE_TOKEN') ?? targetEnv.NOA_CONTROL_WRITE_TOKEN,
  );
  if (controlToken) {
    lengths.NOA_CONTROL_WRITE_TOKEN = controlToken.length;
    if (controlToken === bridgeToken) {
      return {
        ok: false,
        reason: 'bridge_control_token_collision',
        envPath: resolvedPath,
        vars,
        counts,
        lengths,
        duplicates,
        deprecatedVarsFound,
      };
    }
  }

  return {
    ok: true,
    envPath: resolvedPath,
    vars,
    counts,
    lengths,
    duplicates,
    deprecatedVarsFound,
  };
}

function parsePositiveInt(raw: string | undefined, fallback: number, min = 1, max = 1_000_000): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(num)));
}

function parseList(raw: string | undefined): string[] {
  return String(raw || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeBrainProvider(raw: string | undefined): BrainProviderName {
  const value = String(raw || 'gemini').trim().toLowerCase();
  if (value === 'claude' || value === 'anthropic') return 'claude';
  if (value === 'local') return 'local';
  return 'gemini';
}

function onlyDigits(raw: string | undefined): string {
  return String(raw || '').replace(/\D/g, '');
}

export function loadServerConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  const nodeEnv = String(process.env.NODE_ENV || 'development').trim();
  const isProd = nodeEnv === 'production';
  const port = overrides.port ?? parsePositiveInt(process.env.NOA_SERVER_PORT || process.env.PORT, 3001, 0, 65535);
  const dataDir = path.resolve(
    overrides.dataDir || process.env.NOA_DATA_DIR || path.join(process.cwd(), 'server', 'data'),
  );

  const envOrigins = parseList(process.env.NOA_ALLOWED_ORIGINS);
  const appUrl = String(process.env.APP_URL || '').trim();
  const defaultOrigins = new Set<string>([
    ...envOrigins,
    ...(appUrl ? [appUrl] : []),
    ...(!isProd ? ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://localhost:5173'] : []),
  ]);

  const geminiModelRaw = String(process.env.GEMINI_MODEL || 'gemini-4-hydrogen').trim();
  const geminiEmbeddingModelRaw = String(process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-2').trim();
  // Reject deprecated models if passed accidentally via stale env files.
  const deprecatedModelPattern = /^(gemini-1\.5|gemini-2\.0|gemini-pro$|gemini-embedding-001|text-embedding-004)/i;
  const geminiModel = deprecatedModelPattern.test(geminiModelRaw) ? 'gemini-4-hydrogen' : geminiModelRaw;
  const geminiEmbeddingModel = deprecatedModelPattern.test(geminiEmbeddingModelRaw)
    ? 'gemini-embedding-2'
    : geminiEmbeddingModelRaw;

  const base: ServerConfig = {
    port,
    host: String(process.env.NOA_SERVER_HOST || '127.0.0.1').trim(),
    nodeEnv,
    isProd,
    dataDir,
    serverSecret: normalizeEnvValue(process.env.NOA_SERVER_SECRET),
    bridgeReadOnlyToken: normalizeEnvValue(process.env.MUSE_BRIDGE_TOKEN),
    controlWriteToken: normalizeEnvValue(process.env.NOA_CONTROL_WRITE_TOKEN),
    ownerFullReadApproved: normalizeEnvValue(process.env.NOA_OWNER_FULL_READ_APPROVED) === 'true',
    allowUnauthLoopbackDev: !isProd && process.env.NOA_REQUIRE_AUTH !== 'true',
    allowedOrigins: Array.from(defaultOrigins),
    ownerPhone: onlyDigits(process.env.OWNER_PHONE),
    ownerLid: onlyDigits(process.env.OWNER_LID),
    ownerUid: String(process.env.WHATSAPP_OWNER_UID || 'workspace_owner').trim(),
    dispatchGroupId: String(process.env.DISPATCH_GROUP_ID || '').trim(),
    brainProvider: normalizeBrainProvider(process.env.BRAIN_PROVIDER),
    geminiApiKey: String(process.env.GEMINI_API_KEY || '').trim(),
    geminiModel,
    geminiEmbeddingModel,
    anthropicApiKey: String(process.env.ANTHROPIC_API_KEY || '').trim(),
    claudeModel: String(process.env.CLAUDE_MODEL || '').trim(),
    whatsappAccessToken: String(process.env.WHATSAPP_ACCESS_TOKEN || '').trim(),
    whatsappPhoneNumberId: String(process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim(),
    whatsappBusinessAccountId: String(process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || '').trim(),
    whatsappVerifyToken: String(process.env.WHATSAPP_VERIFY_TOKEN || '').trim(),
    whatsappAppSecret: String(process.env.WHATSAPP_APP_SECRET || '').trim(),
    whatsappApiVersion: String(process.env.WHATSAPP_API_VERSION || 'v21.0').trim(),
    oneSignalAppId: String(process.env.ONESIGNAL_APP_ID || '').trim(),
    oneSignalRestApiKey: String(process.env.ONESIGNAL_REST_API_KEY || '').trim(),
    oneSignalTargetExternalIds: parseList(process.env.ONESIGNAL_TARGET_EXTERNAL_IDS),
    dynamicConfigUrl: String(process.env.NOA_DYNAMIC_CONFIG_URL || '').trim(),
    sabanBackendUrl: String(process.env.SABAN_BACKEND_URL || '').trim(),
    ituranUrl: String(process.env.ITURAN_API_URL || '').trim(),
    rateLimitWindowMs: parsePositiveInt(process.env.NOA_RATE_LIMIT_WINDOW_MS, 60_000, 1000, 3_600_000),
    rateLimitMaxRequests: parsePositiveInt(process.env.NOA_RATE_LIMIT_MAX_REQUESTS, 120, 5, 10_000),
    maxBodyBytes: '1mb',
    maxBrainToolRounds: parsePositiveInt(process.env.NOA_MAX_TOOL_ROUNDS, 4, 1, 8),
    orderReminderDelayMinutes: parsePositiveInt(process.env.ORDER_REMINDER_DELAY_MINUTES, 30, 1, 1440),
    groupAggregationWindowSeconds: parsePositiveInt(process.env.GROUP_AGGREGATION_WINDOW_SECONDS, 90, 10, 600),
    neutralAckOnNewContact: String(process.env.NEUTRAL_ACK_ON_NEW_CONTACT || '').trim().toLowerCase() === 'true',
  };

  return {
    ...base,
    ...overrides,
    dataDir: overrides.dataDir ? path.resolve(overrides.dataDir) : base.dataDir,
    allowedOrigins: overrides.allowedOrigins ?? base.allowedOrigins,
  };
}
