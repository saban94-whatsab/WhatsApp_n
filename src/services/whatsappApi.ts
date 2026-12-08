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
