import {CloudApiHealth, WhatsAppTemplate} from '../types/whatsapp';

export interface MetaTemplatesResult {
  source: 'meta' | 'default';
  templates: WhatsAppTemplate[];
}

export async function fetchMetaTemplates(): Promise<MetaTemplatesResult> {
  try {
    const res = await fetch('/api/whatsapp/templates', {
      headers: {Accept: 'application/json'},
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json') || !res.ok) {
      return {source: 'default', templates: []};
    }
    const data = (await res.json()) as {
      source?: 'meta' | 'default';
      templates?: WhatsAppTemplate[];
    };
    return {
      source: data.source === 'meta' ? 'meta' : 'default',
      templates: Array.isArray(data.templates) ? data.templates : [],
    };
  } catch {
    return {source: 'default', templates: []};
  }
}

export interface SendMessageRequest {
  to: string;
  type: 'text' | 'template';
  text?: string;
  templateName?: string;
  languageCode?: string;
  parameters?: string[];
}

export interface SendMessageResponse {
  ok: boolean;
  mode: 'live' | 'preview';
  wamid?: string;
  status?: 'sent' | 'queued';
  error?: string;
}

export async function fetchCloudApiHealth(): Promise<CloudApiHealth> {
  try {
    const res = await fetch('/api/whatsapp/health', {
      headers: {Accept: 'application/json'},
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        reachable: false,
        platform: 'local-preview',
        configured: false,
        apiVersion: 'v21.0',
        checks: {accessToken: false, phoneNumberId: false, verifyToken: false},
      };
    }

    const data = (await res.json()) as {
      configured?: boolean;
      apiVersion?: string;
      checks?: {accessToken?: boolean; phoneNumberId?: boolean; verifyToken?: boolean};
      firestore?: {
        oidcTokenPresent?: boolean;
        wifConfigured?: boolean;
        adcConfigured?: boolean;
        ready?: boolean;
      };
    };

    return {
      reachable: true,
      platform: 'vercel',
      configured: Boolean(data.configured),
      apiVersion: data.apiVersion || 'v21.0',
      checks: {
        accessToken: Boolean(data.checks?.accessToken),
        phoneNumberId: Boolean(data.checks?.phoneNumberId),
        verifyToken: Boolean(data.checks?.verifyToken),
      },
      ...(data.firestore
        ? {
            firestore: {
              oidcTokenPresent: Boolean(data.firestore.oidcTokenPresent),
              wifConfigured: Boolean(data.firestore.wifConfigured),
              adcConfigured: Boolean(data.firestore.adcConfigured),
              ready: Boolean(data.firestore.ready),
            },
          }
        : {}),
    };
  } catch {
    return {
      reachable: false,
      platform: 'local-preview',
      configured: false,
      apiVersion: 'v21.0',
      checks: {accessToken: false, phoneNumberId: false, verifyToken: false},
    };
  }
}

export async function sendWhatsAppMessage(req: SendMessageRequest): Promise<SendMessageResponse> {
  try {
    const res = await fetch('/api/whatsapp/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(req),
    });

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        ok: true,
        mode: 'preview',
        wamid: `wamid.preview.${Date.now()}`,
        status: 'queued',
      };
    }

    const data = (await res.json()) as {
      ok?: boolean;
      configured?: boolean;
      wamid?: string;
      error?: string;
    };

    if (!res.ok) {
      if (res.status === 503 && data.configured === false) {
        return {
          ok: true,
          mode: 'preview',
          wamid: `wamid.sandbox.${Date.now()}`,
          status: 'queued',
          error: data.error,
        };
      }
      return {
        ok: false,
        mode: 'live',
        error: data.error || 'שליחת ההודעה נכשלה מול Meta Cloud API',
      };
    }

    return {
      ok: true,
      mode: 'live',
      wamid: data.wamid || `wamid.live.${Date.now()}`,
      status: 'sent',
    };
  } catch {
    return {
      ok: false,
      mode: 'live',
      error: 'לא ניתן להתחבר לשרת השליחה. בדוק חיבור רשת ונסה שוב.',
    };
  }
}

export interface WebhookTestResult {
  reachable: boolean;
  persisted: boolean;
  processedMessages: number;
  processedStatuses: number;
  reason?: string;
}

export async function triggerWebhookInboundTest(params: {
  phone: string;
  contactName: string;
  text: string;
}): Promise<WebhookTestResult> {
  const digits = params.phone.replace(/[^\d]/g, '');
  const waId = digits.length === 10 && digits.startsWith('05') ? `972${digits.slice(1)}` : digits;

  const payload = {
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              contacts: [
                {
                  wa_id: waId,
                  profile: {name: params.contactName.trim() || `+${waId}`},
                },
              ],
              messages: [
                {
                  id: `wamid.test.${Date.now()}`,
                  from: waId,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: 'text',
                  text: {body: params.text.trim()},
                },
              ],
            },
          },
        ],
      },
    ],
  };

  try {
    const res = await fetch('/api/whatsapp/webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        reachable: false,
        persisted: false,
        processedMessages: 0,
        processedStatuses: 0,
        reason: 'סביבת תצוגה מקומית (Vite) — יש לבדוק על שרת Vercel הפעיל.',
      };
    }

    const data = (await res.json()) as {
      persisted?: boolean;
      processedMessages?: number;
      processedStatuses?: number;
      reason?: string;
    };

    return {
      reachable: true,
      persisted: Boolean(data.persisted),
      processedMessages: Number(data.processedMessages || 0),
      processedStatuses: Number(data.processedStatuses || 0),
      reason: data.reason,
    };
  } catch (err) {
    return {
      reachable: false,
      persisted: false,
      processedMessages: 0,
      processedStatuses: 0,
      reason: err instanceof Error ? err.message : 'שגיאת רשת בבדיקת Webhook',
    };
  }
}

