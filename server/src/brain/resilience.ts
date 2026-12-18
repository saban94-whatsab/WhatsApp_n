export type AiErrorKind =
  | 'unavailable_503'
  | 'rate_limit_429'
  | 'timeout'
  | 'auth_error'
  | 'not_found_404'
  | 'bad_request_400'
  | 'server_error_5xx'
  | 'network_error'
  | 'unknown';

export interface ClassifiedAiError {
  kind: AiErrorKind;
  status: number | null;
  retryable: boolean;
  retryAfterMs: number | null;
  message: string;
}

export class ProviderHttpError extends Error {
  readonly status: number;
  readonly retryAfter?: string | null;

  constructor(message: string, status: number, retryAfter?: string | null) {
    super(message);
    this.name = 'ProviderHttpError';
    this.status = status;
    this.retryAfter = retryAfter ?? null;
  }
}

export class AllProvidersFailedError extends Error {
  readonly attempts: Array<{
    provider: string;
    kind: AiErrorKind;
    status: number | null;
    tries: number;
    message: string;
  }>;

  constructor(
    message: string,
    attempts: Array<{
      provider: string;
      kind: AiErrorKind;
      status: number | null;
      tries: number;
      message: string;
    }>,
  ) {
    super(message);
    this.name = 'AllProvidersFailedError';
    this.attempts = attempts;
  }
}

export function parseRetryAfterMs(raw: unknown, maxMs = 15_000): number | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s) return null;

  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const ms = Math.ceil(Number(s) * 1000);
    return Number.isFinite(ms) && ms > 0 ? Math.min(maxMs, ms) : null;
  }

  const parsedDate = Date.parse(s);
  if (Number.isFinite(parsedDate)) {
    const delta = parsedDate - Date.now();
    return delta > 0 ? Math.min(maxMs, delta) : null;
  }
  return null;
}

function extractRetryAfterFromError(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const rec = err as {
    retryAfter?: unknown;
    headers?: { get?: (name: string) => string | null; [key: string]: unknown };
    response?: { headers?: { get?: (name: string) => string | null; [key: string]: unknown } };
  };
  if (rec.retryAfter !== undefined) {
    const parsed = parseRetryAfterMs(rec.retryAfter);
    if (parsed !== null) return parsed;
  }
  const hdrs = rec.headers || rec.response?.headers;
  if (hdrs) {
    if (typeof hdrs.get === 'function') {
      const val = hdrs.get('retry-after') || hdrs.get('Retry-After');
      if (val) return parseRetryAfterMs(val);
    } else {
      const val = hdrs['retry-after'] ?? hdrs['Retry-After'];
      if (val !== undefined) return parseRetryAfterMs(val);
    }
  }
  return null;
}

export function classifyAiError(err: unknown): ClassifiedAiError {
  const message = err instanceof Error ? err.message : String(err || 'unknown_error');
  const lower = message.toLowerCase();
  const statusRaw =
    err && typeof err === 'object'
      ? Number(
          (err as { status?: unknown; statusCode?: unknown; response?: { status?: unknown } }).status ??
            (err as { statusCode?: unknown }).statusCode ??
            (err as { response?: { status?: unknown } }).response?.status,
        )
      : NaN;
  const status = Number.isFinite(statusRaw) && statusRaw > 0 ? statusRaw : null;
  const retryAfterMs = extractRetryAfterFromError(err);

  if (
    status === 503 ||
    /\b503\b/.test(message) ||
    lower.includes('unavailable') ||
    lower.includes('overloaded') ||
    lower.includes('high demand')
  ) {
    return { kind: 'unavailable_503', status: status ?? 503, retryable: true, retryAfterMs, message };
  }

  if (
    status === 429 ||
    /\b429\b/.test(message) ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit') ||
    lower.includes('quota')
  ) {
    return { kind: 'rate_limit_429', status: status ?? 429, retryable: true, retryAfterMs, message };
  }

  if (
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('aborted') ||
    (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError'))
  ) {
    return { kind: 'timeout', status, retryable: true, retryAfterMs: null, message };
  }

  if (status === 401 || status === 403 || lower.includes('permission_denied') || lower.includes('api_key_invalid')) {
    return { kind: 'auth_error', status, retryable: false, retryAfterMs: null, message };
  }

  if (status === 404 || lower.includes('not_found')) {
    return { kind: 'not_found_404', status: status ?? 404, retryable: false, retryAfterMs: null, message };
  }

  if (status === 400 || lower.includes('invalid_argument')) {
    return { kind: 'bad_request_400', status: status ?? 400, retryable: false, retryAfterMs: null, message };
  }

  if (status !== null && status >= 500 && status <= 599) {
    return { kind: 'server_error_5xx', status, retryable: true, retryAfterMs, message };
  }

  if (lower.includes('fetch failed') || lower.includes('econnreset') || lower.includes('enotfound') || lower.includes('network')) {
    return { kind: 'network_error', status, retryable: true, retryAfterMs: null, message };
  }

  return { kind: 'unknown', status, retryable: false, retryAfterMs: null, message };
}

export interface RetryOptions {
  provider: string;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  timeoutMs?: number;
  sleepFn?: (ms: number) => Promise<void>;
  randomFn?: () => number;
  onLog?: (event: {
    level: 'warn' | 'info' | 'error';
    provider: string;
    attempt: number;
    maxAttempts: number;
    status: number | null;
    kind?: AiErrorKind;
    delayMs?: number;
    outcome: 'retry' | 'success' | 'failed';
    message: string;
  }) => void;
}

export function computeBackoffDelayMs(
  retryIndex: number,
  options: { baseDelayMs?: number; maxDelayMs?: number; retryAfterMs?: number | null; randomFn?: () => number },
): number {
  const base = options.baseDelayMs ?? 400;
  const max = options.maxDelayMs ?? 6000;
  if (typeof options.retryAfterMs === 'number' && options.retryAfterMs > 0) {
    return Math.min(max, Math.ceil(options.retryAfterMs));
  }
  const exp = Math.min(max, base * Math.pow(2, retryIndex));
  const rnd = options.randomFn ? options.randomFn() : Math.random();
  // Full jitter in [exp * 0.5, exp] to avoid thundering herds while keeping bounded wait.
  return Math.max(50, Math.min(max, Math.floor(exp * (0.5 + 0.5 * Math.max(0, Math.min(1, rnd))))));
}

export async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} timeout after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function runWithRetry<T>(
  operation: (attempt: number) => Promise<T>,
  options: RetryOptions,
): Promise<{ result: T; attempts: number; lastError?: ClassifiedAiError }> {
  const maxRetries = Math.min(4, Math.max(0, options.maxRetries ?? 2));
  const maxAttempts = maxRetries + 1;
  const timeoutMs = Math.min(60_000, Math.max(200, options.timeoutMs ?? 15_000));
  const sleep = options.sleepFn ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const log =
    options.onLog ??
    ((evt) => {
      const line = `[AI:${evt.provider}] attempt=${evt.attempt}/${evt.maxAttempts} outcome=${evt.outcome} status=${evt.status ?? 'n/a'}${evt.kind ? ` kind=${evt.kind}` : ''}${evt.delayMs ? ` delayMs=${evt.delayMs}` : ''} msg=${evt.message.slice(0, 180)}`;
      if (evt.level === 'error') console.error(line);
      else if (evt.level === 'warn') console.warn(line);
      else console.info(line);
    });

  let lastClassified: ClassifiedAiError | undefined;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const result = await withTimeout(operation(attempt), timeoutMs, `${options.provider} request`);
      if (attempt > 1) {
        log({
          level: 'info',
          provider: options.provider,
          attempt,
          maxAttempts,
          status: 200,
          outcome: 'success',
          message: 'Recovered after retry',
        });
      }
      return { result, attempts: attempt, lastError: lastClassified };
    } catch (err) {
      const classified = classifyAiError(err);
      lastClassified = classified;
      const canRetry = classified.retryable && attempt < maxAttempts;
      if (!canRetry) {
        log({
          level: 'error',
          provider: options.provider,
          attempt,
          maxAttempts,
          status: classified.status,
          kind: classified.kind,
          outcome: 'failed',
          message: classified.message,
        });
        const enriched = new Error(classified.message) as Error & {
          status?: number | null;
          attempts?: number;
          classified?: ClassifiedAiError;
        };
        enriched.status = classified.status;
        enriched.attempts = attempt;
        enriched.classified = classified;
        throw enriched;
      }

      const delayMs = computeBackoffDelayMs(attempt - 1, {
        baseDelayMs: options.baseDelayMs,
        maxDelayMs: options.maxDelayMs,
        retryAfterMs: classified.retryAfterMs,
        randomFn: options.randomFn,
      });

      log({
        level: 'warn',
        provider: options.provider,
        attempt,
        maxAttempts,
        status: classified.status,
        kind: classified.kind,
        delayMs,
        outcome: 'retry',
        message: classified.message,
      });
      await sleep(delayMs);
    }
  }

  throw new Error(lastClassified?.message || `${options.provider} failed`);
}
