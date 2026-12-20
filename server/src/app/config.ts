import path from 'node:path';
import dotenv from 'dotenv';
import type { BrainProviderName, ServerConfig } from '../types/index.ts';

dotenv.config();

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
    serverSecret: String(process.env.NOA_SERVER_SECRET || '').trim(),
    bridgeReadOnlyToken: String(process.env.NOA_BRIDGE_READ_TOKEN || process.env.MUSE_BRIDGE_TOKEN || '').trim(),
    controlWriteToken: String(process.env.NOA_CONTROL_WRITE_TOKEN || '').trim(),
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
  };

  return {
    ...base,
    ...overrides,
    dataDir: overrides.dataDir ? path.resolve(overrides.dataDir) : base.dataDir,
    allowedOrigins: overrides.allowedOrigins ?? base.allowedOrigins,
  };
}
