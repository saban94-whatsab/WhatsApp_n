interface ApiRequest {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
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

  const headerOidc = req.headers?.['x-vercel-oidc-token'];
  const oidcTokenPresent = Boolean(
    (typeof headerOidc === 'string' && headerOidc.trim()) ||
      (Array.isArray(headerOidc) && headerOidc[0]?.trim()) ||
      process.env.VERCEL_OIDC_TOKEN?.trim(),
  );

  const hasAudience = Boolean(
    process.env.GCP_WIF_AUDIENCE?.trim() ||
      (process.env.GCP_PROJECT_NUMBER?.trim() &&
        process.env.GCP_WORKLOAD_IDENTITY_POOL_ID?.trim() &&
        process.env.GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID?.trim()),
  );
  const hasServiceAccount = Boolean(process.env.GCP_SERVICE_ACCOUNT_EMAIL?.trim());
  const wifConfigured = hasAudience && hasServiceAccount;
  const adcConfigured = Boolean(
    process.env.GOOGLE_APPLICATION_CREDENTIALS || process.env.K_SERVICE || process.env.VERCEL !== '1',
  );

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
    firestore: {
      oidcTokenPresent,
      wifConfigured,
      adcConfigured,
      ready: (oidcTokenPresent && wifConfigured) || adcConfigured,
    },
  });
}
