import {MetaWebhookPayload, processMetaWebhookPayload} from './_inboundHelper';

interface ApiRequest {
  method?: string;
  url?: string;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface ApiResponse {
  status: (code: number) => ApiResponse;
  send: (body: string) => void;
  json: (data: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

function getQueryParam(req: ApiRequest, key: string): string | undefined {
  const raw = req.query?.[key];
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw) && typeof raw[0] === 'string') return raw[0];

  if (req.url) {
    try {
      const parsed = new URL(req.url, 'https://localhost');
      const val = parsed.searchParams.get(key);
      if (val !== null) return val;
    } catch {
      // Ignore malformed URL fallback
    }
  }
  return undefined;
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'HEAD') {
    return res.status(200).send('');
  }

  if (req.method === 'GET') {
    const mode = getQueryParam(req, 'hub.mode')?.trim();
    const token = getQueryParam(req, 'hub.verify_token')?.trim();
    const challenge = getQueryParam(req, 'hub.challenge');
    const expectedToken = (
      process.env.WHATSAPP_VERIFY_TOKEN ||
      process.env.VERIFY_TOKEN ||
      'kapso_verify_token'
    ).trim();

    if (mode === 'subscribe' && token && token === expectedToken && typeof challenge === 'string') {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      return res.status(200).send(challenge);
    }

    return res.status(403).json({ok: false, error: 'Webhook verification failed'});
  }

  if (req.method === 'POST') {
    try {
      const result = await processMetaWebhookPayload((req.body || {}) as MetaWebhookPayload);
      return res.status(200).json({
        received: true,
        ...result,
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Firestore write error';
      console.error('Webhook Firestore sync error:', reason);
      return res.status(200).json({
        received: true,
        persisted: false,
        processedMessages: 0,
        processedStatuses: 0,
        reason,
      });
    }
  }

  return res.status(405).json({ok: false, error: 'Method Not Allowed'});
}
