import type { ServerConfig } from '../types/index.ts';

export interface OneSignalPushInput {
  title: string;
  message: string;
  dedupKey?: string;
  category?: string;
  url?: string;
  data?: Record<string, unknown>;
}

export interface OneSignalPushResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  id?: string;
  error?: string;
}

export class OneSignalClient {
  private readonly appId: string;
  private readonly restApiKey: string;
  private readonly targetExternalIds: string[];
  private readonly recentDedup = new Map<string, number>();
  private readonly dedupTtlMs = 45_000;

  constructor(
    config: Pick<ServerConfig, 'oneSignalAppId' | 'oneSignalRestApiKey' | 'oneSignalTargetExternalIds'>,
  ) {
    this.appId = config.oneSignalAppId;
    this.restApiKey = config.oneSignalRestApiKey;
    this.targetExternalIds = config.oneSignalTargetExternalIds;
  }

  isConfigured(): boolean {
    return Boolean(this.appId && this.restApiKey && this.targetExternalIds.length > 0);
  }

  async sendToOwner(input: OneSignalPushInput): Promise<OneSignalPushResult> {
    if (!this.isConfigured()) {
      return { ok: false, skipped: true, reason: 'onesignal_not_configured' };
    }

    const now = Date.now();
    if (input.dedupKey) {
      const prev = this.recentDedup.get(input.dedupKey) || 0;
      if (now - prev < this.dedupTtlMs) {
        return { ok: true, skipped: true, reason: 'deduplicated' };
      }
      this.recentDedup.set(input.dedupKey, now);
      if (this.recentDedup.size > 500) {
        for (const [k, ts] of this.recentDedup.entries()) {
          if (now - ts > this.dedupTtlMs) this.recentDedup.delete(k);
        }
      }
    }

    const res = await fetch('https://api.onesignal.com/notifications?c=push', {
      method: 'POST',
      headers: {
        Authorization: `Key ${this.restApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        app_id: this.appId,
        target_channel: 'push',
        include_aliases: { external_id: this.targetExternalIds },
        headings: { en: input.title, he: input.title },
        contents: { en: input.message, he: input.message },
        url: input.url || undefined,
        data: {
          category: input.category || 'noa_alert',
          ...(input.data || {}),
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });

    const body = (await res.json().catch(() => ({}))) as { id?: string; errors?: unknown };
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}` };
    }
    return { ok: true, id: body.id };
  }
}
