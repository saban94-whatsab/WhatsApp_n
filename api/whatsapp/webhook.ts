interface ApiRequest {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface ApiResponse {
  status: (code: number) => ApiResponse;
  send: (body: string) => void;
  json: (data: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'GET') {
    const mode = req.query?.['hub.mode'];
    const token = req.query?.['hub.verify_token'];
    const challenge = req.query?.['hub.challenge'];
    const expectedToken = process.env.WHATSAPP_VERIFY_TOKEN || 'kapso_verify_token';

    if (mode === 'subscribe' && token === expectedToken && typeof challenge === 'string') {
      return res.status(200).send(challenge);
    }

    return res.status(403).json({ok: false, error: 'Webhook verification failed'});
  }

  if (req.method === 'POST') {
    // Acknowledge Meta Webhook event immediately with 200 OK
    return res.status(200).json({received: true});
  }

  return res.status(405).json({ok: false, error: 'Method Not Allowed'});
}
