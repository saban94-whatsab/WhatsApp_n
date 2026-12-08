interface ApiRequest {
  method?: string;
}

interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (data: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

interface MetaTemplateComponent {
  type?: string;
  text?: string;
}

interface MetaTemplateItem {
  name?: string;
  category?: string;
  language?: string;
  status?: string;
  components?: MetaTemplateComponent[];
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    return res.status(405).json({ok: false, error: 'Method Not Allowed'});
  }

  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const wabaId = process.env.WHATSAPP_BUSINESS_ACCOUNT_ID;
  const apiVersion = process.env.WHATSAPP_API_VERSION || 'v21.0';

  if (!token || !wabaId) {
    return res.status(200).json({
      ok: true,
      source: 'default',
      templates: [],
    });
  }

  try {
    const response = await fetch(
      `https://graph.facebook.com/${apiVersion}/${encodeURIComponent(wabaId)}/message_templates?status=APPROVED&limit=50`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    );

    if (!response.ok) {
      return res.status(200).json({
        ok: true,
        source: 'default',
        templates: [],
      });
    }

    const data = (await response.json()) as {data?: MetaTemplateItem[]};
    const templates = (data.data || []).map((item) => {
      const bodyComp = item.components?.find((c) => c.type === 'BODY');
      const bodyText = bodyComp?.text || '';
      const matches = bodyText.match(/\{\{\d+\}\}/g) || [];
      const variablesCount = matches.length;

      return {
        name: item.name || 'hello_world',
        displayName: item.name === 'hello_world' ? 'בדיקת חיבור Meta (hello_world)' : item.name || '',
        category:
          item.category === 'MARKETING' || item.category === 'AUTHENTICATION'
            ? item.category
            : 'UTILITY',
        language: item.language || 'en_US',
        body: bodyText,
        variablesCount,
        sampleParams: Array.from({length: variablesCount}, (_, i) => `ערך ${i + 1}`),
      };
    });

    return res.status(200).json({
      ok: true,
      source: 'meta',
      templates,
    });
  } catch {
    return res.status(200).json({
      ok: true,
      source: 'default',
      templates: [],
    });
  }
}
