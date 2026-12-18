import type { BrainProviderResponse, BrainToolCall, ServerConfig } from '../types/index.ts';
import type { ProviderTurnRequest } from './gemini-provider.ts';
import { ProviderHttpError, runWithRetry, type RetryOptions } from './resilience.ts';

export interface ClaudeProviderOptions {
  retry?: Omit<RetryOptions, 'provider'>;
  fetchFn?: typeof fetch;
}

export class ClaudeBrainProvider {
  readonly name = 'claude' as const;
  private readonly apiKey: string;
  readonly model: string;
  private readonly retryOptions: Omit<RetryOptions, 'provider'>;
  private readonly fetchFn: typeof fetch;
  lastRetryCount = 0;

  constructor(
    config: Pick<ServerConfig, 'anthropicApiKey' | 'claudeModel'>,
    options: ClaudeProviderOptions = {},
  ) {
    this.apiKey = config.anthropicApiKey;
    this.model = config.claudeModel;
    this.retryOptions = options.retry || {};
    this.fetchFn = options.fetchFn || fetch;
  }

  isAvailable(): boolean {
    return Boolean(this.apiKey && this.model);
  }

  async generate(req: ProviderTurnRequest): Promise<BrainProviderResponse> {
    if (!this.isAvailable()) {
      throw new Error('Claude API key or CLAUDE_MODEL not configured');
    }

    const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [
      ...req.history.slice(-8).map((h) => ({ role: h.role, content: h.text })),
      {
        role: 'user',
        content: req.toolResults?.length
          ? `${req.userMessage}\n\nתוצאות כלים:\n${JSON.stringify(req.toolResults).slice(0, 3000)}`
          : req.userMessage,
      },
    ];

    const tools = req.tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: {
        type: 'object',
        properties: t.properties,
        required: t.required,
      },
    }));

    const { result: data, attempts } = await runWithRetry(
      async () => {
        const res = await this.fetchFn('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'x-api-key': this.apiKey,
            'anthropic-version': '2023-06-01',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            model: this.model,
            max_tokens: 1024,
            system: req.systemPrompt,
            messages,
            ...(tools.length > 0 ? { tools } : {}),
          }),
          signal: AbortSignal.timeout(this.retryOptions.timeoutMs ?? 20_000),
        });

        const json = (await res.json().catch(() => ({}))) as {
          content?: Array<{ type?: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> }>;
          error?: { message?: string };
        };

        if (!res.ok) {
          throw new ProviderHttpError(
            json.error?.message || `Claude HTTP ${res.status}`,
            res.status,
            res.headers.get('retry-after'),
          );
        }
        return json;
      },
      {
        provider: 'claude',
        maxRetries: this.retryOptions.maxRetries ?? 1,
        baseDelayMs: this.retryOptions.baseDelayMs ?? 450,
        maxDelayMs: this.retryOptions.maxDelayMs ?? 5000,
        timeoutMs: this.retryOptions.timeoutMs ?? 20_000,
        sleepFn: this.retryOptions.sleepFn,
        randomFn: this.retryOptions.randomFn,
        onLog: this.retryOptions.onLog,
      },
    );
    this.lastRetryCount = Math.max(0, attempts - 1);

    const textParts: string[] = [];
    const toolCalls: BrainToolCall[] = [];
    for (const block of data.content || []) {
      if (block.type === 'text' && typeof block.text === 'string') {
        textParts.push(block.text);
      } else if (block.type === 'tool_use' && typeof block.name === 'string') {
        toolCalls.push({
          id: block.id,
          name: block.name,
          input: block.input && typeof block.input === 'object' ? block.input : {},
        });
      }
    }

    return {
      provider: 'claude',
      model: this.model,
      text: textParts.join('\n').trim(),
      toolCalls,
    };
  }
}
