import type { BrainProviderName, BrainProviderResponse, ServerConfig } from '../types/index.ts';
import { ClaudeBrainProvider } from './claude-provider.ts';
import { GeminiBrainProvider, type ProviderTurnRequest } from './gemini-provider.ts';

export class BrainProviderRouter {
  private readonly preferred: BrainProviderName;
  readonly gemini: GeminiBrainProvider;
  readonly claude: ClaudeBrainProvider;

  constructor(config: ServerConfig) {
    this.preferred = config.brainProvider;
    this.gemini = new GeminiBrainProvider(config);
    this.claude = new ClaudeBrainProvider(config);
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
    };
  }

  async generate(req: ProviderTurnRequest): Promise<BrainProviderResponse> {
    const active = this.getActiveProviderName();
    if (active === 'claude') {
      try {
        return await this.claude.generate(req);
      } catch (err) {
        if (this.gemini.isAvailable()) {
          return this.gemini.generate(req);
        }
        throw err;
      }
    }
    if (active === 'gemini') {
      try {
        return await this.gemini.generate(req);
      } catch (err) {
        if (this.claude.isAvailable()) {
          return this.claude.generate(req);
        }
        throw err;
      }
    }

    // Deterministic safe local fallback when no LLM API key is configured.
    return {
      provider: 'local',
      model: 'local-deterministic-v1',
      text: '',
      toolCalls: [],
    };
  }
}
