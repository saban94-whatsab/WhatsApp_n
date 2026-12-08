interface ApiRequest {
  method?: string;
  body?: {
    to?: string;
    type?: 'text' | 'template';
    text?: string;
    templateName?: string;
    languageCode?: string;
    parameters?: string[];
  };
}

interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (data: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

function normalizePhone(input: string): string {
  return input.replace(/[^\d]/g, '');
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    return res.status(405).json({ok: false, error: 'Method Not Allowed'});
  }

  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const apiVersion = process.env.WHATSAPP_API_VERSION || 'v21.0';

  if (!token || !phoneNumberId) {
    return res.status(503).json({
      ok: false,
      configured: false,
      error: 'חסרים משתני הסביבה WHATSAPP_ACCESS_TOKEN או WHATSAPP_PHONE_NUMBER_ID ב-Vercel.',
    });
  }

  const body = req.body || {};
  const to = normalizePhone(String(body.to || ''));
  const type = body.type === 'template' ? 'template' : 'text';

  if (to.length < 8 || to.length > 16) {
    return res.status(400).json({
      ok: false,
      error: 'מספר הטלפון של הנמען אינו תקין.',
    });
  }

  let payload: Record<string, unknown>;

  if (type === 'template') {
    const templateName = String(body.templateName || '').trim();
    if (!templateName || !/^[a-z0-9_]+$/.test(templateName)) {
      return res.status(400).json({
        ok: false,
        error: 'שם תבנית Meta אינו תקין.',
      });
    }

    const params = Array.isArray(body.parameters)
      ? body.parameters.map((p) => ({type: 'text', text: String(p)}))
      : [];

    payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'template',
      template: {
        name: templateName,
        language: {
          code: String(body.languageCode || 'he'),
        },
        ...(params.length > 0
          ? {
              components: [
                {
                  type: 'body',
                  parameters: params,
                },
              ],
            }
          : {}),
      },
    };
  } else {
    const text = String(body.text || '').trim();
    if (!text || text.length > 4096) {
      return res.status(400).json({
        ok: false,
        error: 'תוכן ההודעה ריק או חורג ממגבלת 4,096 תווים.',
      });
    }

    payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'text',
      text: {
        preview_url: true,
        body: text,
      },
    };
  }

  try {
    const response = await fetch(
      `https://graph.facebook.com/${apiVersion}/${encodeURIComponent(phoneNumberId)}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      },
    );

    const data = (await response.json()) as {
      messages?: Array<{id: string; message_status?: string}>;
      error?: {message?: string; code?: number};
    };

    if (!response.ok) {
      return res.status(response.status).json({
        ok: false,
        configured: true,
        error: data.error?.message || 'שגיאה בשליחה מול Meta WhatsApp Cloud API',
        code: data.error?.code,
      });
    }

    return res.status(200).json({
      ok: true,
      configured: true,
      wamid: data.messages?.[0]?.id || null,
      status: data.messages?.[0]?.message_status || 'accepted',
    });
  } catch (err) {
    return res.status(502).json({
      ok: false,
      configured: true,
      error: err instanceof Error ? err.message : 'שגיאת רשת בהתחברות ל-Meta Graph API',
    });
  }
}
