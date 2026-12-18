import type { BrainProviderName, BrainProviderResponse, ServerConfig } from '../types/index.ts';
import { ClaudeBrainProvider, type ClaudeProviderOptions } from './claude-provider.ts';
import {
  GeminiBrainProvider,
  type GeminiProviderOptions,
  type ProviderTurnRequest,
} from './gemini-provider.ts';
import { AllProvidersFailedError, classifyAiError, type AiErrorKind } from './resilience.ts';

export interface ProviderAttemptSummary {
  provider: string;
  kind: AiErrorKind;
  status: number | null;
  tries: number;
  message: string;
}

export class BrainProviderRouter {
  private readonly preferred: BrainProviderName;
  readonly gemini: GeminiBrainProvider;
  readonly claude: ClaudeBrainProvider;
  lastFallbackUsed = false;
  lastAttempts: ProviderAttemptSummary[] = [];
  lastProviderFailure: { provider: string; kind: AiErrorKind; status: number | null; at: string; message: string } | null = null;

  constructor(
    config: ServerConfig,
    options: { gemini?: GeminiProviderOptions; claude?: ClaudeProviderOptions } = {},
  ) {
    this.preferred = config.brainProvider;
    this.gemini = new GeminiBrainProvider(config, options.gemini);
    this.claude = new ClaudeBrainProvider(config, options.claude);
  }

  getActiveProviderName(): BrainProviderName {
    if (this.preferred === 'local') return 'local';
    if (this.preferred === 'claude' && this.claude.isAvailable()) return 'claude';
    if (this.preferred === 'gemini' && this.gemini.isAvailable()) return 'gemini';
    if (this.gemini.isAvailable()) return 'gemini';
    if (this.claude.isAvailable()) return 'claude';
    return 'local';
  }

  getStatus() {
    return {
      preferred: this.preferred,
      active: this.getActiveProviderName(),
      geminiConfigured: this.gemini.isAvailable(),
      geminiModel: this.gemini.model,
      claudeConfigured: this.claude.isAvailable(),
      claudeModel: this.claude.model || null,
      lastFallbackUsed: this.lastFallbackUsed,
      lastProviderFailure: this.lastProviderFailure,
    };
  }

  async generate(req: ProviderTurnRequest): Promise<BrainProviderResponse & { fallbackUsed?: boolean; retryAttempts?: number }> {
    this.lastFallbackUsed = false;
    this.lastAttempts = [];
    const active = this.getActiveProviderName();
    if (active === 'local') {
      // Explicit deterministic local mode when no LLM provider is configured.
      return {
        provider: 'local',
        model: 'local-deterministic-v1',
        text: '',
        toolCalls: [],
        fallbackUsed: false,
        retryAttempts: 0,
      };
    }

    const order: Array<'gemini' | 'claude'> =
      active === 'claude' ? ['claude', 'gemini'] : ['gemini', 'claude'];
    const availableOrder = order.filter((p) => (p === 'gemini' ? this.gemini.isAvailable() : this.claude.isAvailable()));

    const failures: ProviderAttemptSummary[] = [];

    for (let i = 0; i < availableOrder.length; i += 1) {
      const providerName = availableOrder[i];
      const isFallback = i > 0;
      try {
        const response =
          providerName === 'gemini'
            ? await this.gemini.generate(req)
            : await this.claude.generate(req);
        this.lastFallbackUsed = isFallback;
        this.lastAttempts = failures;
        const retries =
          providerName === 'gemini' ? this.gemini.lastRetryCount : this.claude.lastRetryCount;
        if (isFallback) {
          console.info(`[AI:router] Fallback succeeded: ${availableOrder[0]} -> ${providerName}`);
        }
        return {
          ...response,
          fallbackUsed: isFallback,
          retryAttempts: retries,
        };
      } catch (err) {
        const classified = classifyAiError(err);
        const tries =
          err && typeof err === 'object' && typeof (err as { attempts?: unknown }).attempts === 'number'
            ? Number((err as { attempts: number }).attempts)
            : 1;
        const summary: ProviderAttemptSummary = {
          provider: providerName,
          kind: classified.kind,
          status: classified.status,
          tries,
          message: classified.message,
        };
        failures.push(summary);
        this.lastProviderFailure = {
          provider: providerName,
          kind: classified.kind,
          status: classified.status,
          at: new Date().toISOString(),
          message: classified.message.slice(0, 200),
        };
        if (i + 1 < availableOrder.length) {
          console.warn(
            `[AI:router] ${providerName} failed (${classified.kind}, status=${classified.status ?? 'n/a'}). Switching to fallback provider: ${availableOrder[i + 1]}`,
          );
        }
      }
    }

    this.lastAttempts = failures;
    throw new AllProvidersFailedError(
      `All configured AI providers failed: ${failures.map((f) => `${f.provider}:${f.kind}`).join(', ')}`,
      failures,
    );
  }
}
