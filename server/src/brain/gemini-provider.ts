import { GoogleGenAI } from '@google/genai';
import type { BrainProviderResponse, BrainToolCall, ServerConfig, ToolSchema } from '../types/index.ts';
import { runWithRetry, type RetryOptions } from './resilience.ts';

export interface ProviderTurnRequest {
  systemPrompt: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  userMessage: string;
  tools: ToolSchema[];
  toolResults?: Array<{ id?: string; name: string; result: unknown }>;
}

export interface GeminiProviderOptions {
  retry?: Omit<RetryOptions, 'provider'>;
  createInteractionFn?: (params: Record<string, unknown>) => Promise<{ steps?: unknown[] }>;
}

export class GeminiBrainProvider {
  readonly name = 'gemini' as const;
  private readonly apiKey: string;
  readonly model: string;
  private client: GoogleGenAI | null = null;
  private readonly retryOptions: Omit<RetryOptions, 'provider'>;
  private readonly createInteractionFn?: (params: Record<string, unknown>) => Promise<{ steps?: unknown[] }>;
  lastRetryCount = 0;

  constructor(
    config: Pick<ServerConfig, 'geminiApiKey' | 'geminiModel'>,
    options: GeminiProviderOptions = {},
  ) {
    this.apiKey = config.geminiApiKey;
    this.model = config.geminiModel || 'gemini-4-hydrogen';
    this.retryOptions = options.retry || {};
    this.createInteractionFn = options.createInteractionFn;
    if (this.apiKey) {
      this.client = new GoogleGenAI({
        apiKey: this.apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
    }
  }

  isAvailable(): boolean {
    return Boolean(this.client || this.createInteractionFn);
  }

  async generate(req: ProviderTurnRequest): Promise<BrainProviderResponse> {
    if (!this.isAvailable()) {
      throw new Error('Gemini API key not configured');
    }

    const historyBlock = req.history
      .slice(-8)
      .map((h) => `${h.role === 'user' ? 'משתמש' : 'נועה'}: ${h.text}`)
      .join('\n');

    const toolFeedbackBlock = req.toolResults && req.toolResults.length > 0
      ? `\nתוצאות כלים:\n${req.toolResults
          .map((t) => `- ${t.name}: ${JSON.stringify(t.result).slice(0, 1500)}`)
          .join('\n')}`
      : '';

    const composedInput = [
      historyBlock ? `היסטוריה קצרה:\n${historyBlock}` : '',
      `הודעה נוכחית:\n${req.userMessage}`,
      toolFeedbackBlock,
    ]
      .filter(Boolean)
      .join('\n\n');

    const interactionTools = req.tools.map((t) => ({
      type: 'function' as const,
      name: t.name,
      description: t.description,
      parameters: {
        type: 'object',
        properties: t.properties,
        required: t.required,
      },
    }));

    const payload = {
      model: this.model,
      system_instruction: req.systemPrompt,
      input: composedInput,
      store: false,
      ...(interactionTools.length > 0 ? { tools: interactionTools } : {}),
    };

    const { result: interaction, attempts } = await runWithRetry(
      async () => {
        if (this.createInteractionFn) {
          return this.createInteractionFn(payload);
        }
        return this.client!.interactions.create(payload);
      },
      {
        provider: 'gemini',
        maxRetries: this.retryOptions.maxRetries ?? 2,
        baseDelayMs: this.retryOptions.baseDelayMs ?? 400,
        maxDelayMs: this.retryOptions.maxDelayMs ?? 6000,
        timeoutMs: this.retryOptions.timeoutMs ?? 15_000,
        sleepFn: this.retryOptions.sleepFn,
        randomFn: this.retryOptions.randomFn,
        onLog: this.retryOptions.onLog,
      },
    );
    this.lastRetryCount = Math.max(0, attempts - 1);

    const steps = Array.isArray(interaction.steps) ? interaction.steps : [];
    const textParts: string[] = [];
    const toolCalls: BrainToolCall[] = [];

    for (const step of steps) {
      if (!step || typeof step !== 'object') continue;
      const rec = step as unknown as Record<string, unknown>;
      if (rec.type === 'text' && typeof rec.text === 'string') {
        textParts.push(rec.text);
      } else if (rec.type === 'function_call' && typeof rec.name === 'string') {
        const args = rec.arguments && typeof rec.arguments === 'object'
          ? (rec.arguments as Record<string, unknown>)
          : {};
        toolCalls.push({
          id: typeof rec.id === 'string' ? rec.id : undefined,
          name: rec.name,
          input: args,
        });
      } else if (Array.isArray(rec.content)) {
        for (const item of rec.content) {
          if (!item || typeof item !== 'object') continue;
          const part = item as Record<string, unknown>;
          if (part.type === 'text' && typeof part.text === 'string') {
            textParts.push(part.text);
          } else if (part.type === 'function_call' && typeof part.name === 'string') {
            const args = part.arguments && typeof part.arguments === 'object'
              ? (part.arguments as Record<string, unknown>)
              : {};
            toolCalls.push({
              id: typeof part.id === 'string' ? part.id : undefined,
              name: part.name,
              input: args,
            });
          }
        }
      }
    }

    return {
      provider: 'gemini',
      model: this.model,
      text: textParts.join('\n').trim(),
      toolCalls,
    };
  }
}
