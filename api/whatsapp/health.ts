interface ApiRequest {
  method?: string;
}

interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (data: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    return res.status(405).json({ok: false, error: 'Method Not Allowed'});
  }

  const hasToken = Boolean(process.env.WHATSAPP_ACCESS_TOKEN);
  const hasPhoneId = Boolean(process.env.WHATSAPP_PHONE_NUMBER_ID);
  const hasVerifyToken = Boolean(process.env.WHATSAPP_VERIFY_TOKEN);
  const apiVersion = process.env.WHATSAPP_API_VERSION || 'v21.0';

  return res.status(200).json({
    ok: true,
    platform: 'vercel',
    configured: hasToken && hasPhoneId,
    apiVersion,
    checks: {
      accessToken: hasToken,
      phoneNumberId: hasPhoneId,
      verifyToken: hasVerifyToken,
    },
  });
}
