import type { ServerConfig } from '../types/index.ts';
import { normalizePhoneKey } from '../memory/contact-memory.ts';

export interface WhatsappSendResult {
  ok: boolean;
  channel: 'cloud_api' | 'preview';
  messageId?: string;
  to: string;
  error?: string;
}

export class WhatsappCloudClient {
  private readonly accessToken: string;
  private readonly phoneNumberId: string;
  private readonly apiVersion: string;

  constructor(config: Pick<ServerConfig, 'whatsappAccessToken' | 'whatsappPhoneNumberId' | 'whatsappApiVersion'>) {
    this.accessToken = config.whatsappAccessToken;
    this.phoneNumberId = config.whatsappPhoneNumberId;
    this.apiVersion = /^v\d+\.\d+$/.test(config.whatsappApiVersion) ? config.whatsappApiVersion : 'v21.0';
  }

  isConfigured(): boolean {
    return Boolean(this.accessToken && this.phoneNumberId);
  }

  async sendText(toRaw: string, text: string): Promise<WhatsappSendResult> {
    const to = normalizePhoneKey(toRaw).replace(/^lid_/, '');
    const bodyText = String(text || '').trim().slice(0, 4096);
    if (!to || !bodyText) {
      return { ok: false, channel: 'cloud_api', to, error: 'Missing recipient or text' };
    }

    if (!this.isConfigured()) {
      return {
        ok: true,
        channel: 'preview',
        to,
        messageId: `preview_${Date.now()}`,
      };
    }

    const endpoint = `https://graph.facebook.com/${this.apiVersion}/${encodeURIComponent(this.phoneNumberId)}/messages`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        type: 'text',
        text: { preview_url: false, body: bodyText },
      }),
      signal: AbortSignal.timeout(10_000),
    });

    const data = (await res.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
      error?: { message?: string };
    };

    if (!res.ok) {
      return {
        ok: false,
        channel: 'cloud_api',
        to,
        error: data.error?.message || `HTTP ${res.status}`,
      };
    }

    return {
      ok: true,
      channel: 'cloud_api',
      to,
      messageId: data.messages?.[0]?.id,
    };
  }
}
