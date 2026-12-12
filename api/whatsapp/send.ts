interface ApiRequest {
  method?: string;
  body?: {
    to?: string;
    type?: 'text' | 'template' | 'image';
    text?: string;
    imageUrl?: string;
    caption?: string;
    productLabel?: string;
    fallbackToText?: boolean;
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
  let digits = input.replace(/[^\d]/g, '');
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  if (digits.startsWith('9720')) {
    digits = '972' + digits.slice(4);
  } else if (digits.length === 10 && digits.startsWith('05')) {
    digits = '972' + digits.slice(1);
  }
  return digits;
}

function toDirectMediaUrl(rawUrl: string): string {
  const u = String(rawUrl || '').trim();
  if (!u) return '';
  const driveMatch = u.match(/https?:\/\/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (driveMatch && driveMatch[1]) {
    return `https://drive.google.com/uc?export=download&id=${driveMatch[1]}`;
  }
  return u;
}

function isSafeHttpMediaUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '169.254.169.254' ||
      host.endsWith('.internal')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function isImageLikeUrl(rawUrl: string): boolean {
  const u = String(rawUrl || '').trim();
  if (!/^https?:\/\//i.test(u)) return false;
  if (/youtube\.com|youtu\.be|maps\.google\.com|goo\.gl\/maps|waze\.com/i.test(u)) return false;
  if (/\.(?:jpg|jpeg|png|webp|gif|bmp|avif)(?:[?#]|$)/i.test(u)) return true;
  if (/drive\.google\.com\/(?:file\/d\/|uc\?)/i.test(u)) return true;
  if (/lh3\.googleusercontent\.com\//i.test(u)) return true;
  if (/raw\.githubusercontent\.com\/.*\/(?:images?|img|media|assets)\//i.test(u)) return true;
  if (/cloudinary\.com\/.*\/image\//i.test(u) || /firebasestorage\.googleapis\.com\//i.test(u)) return true;
  return false;
}

function stripImageUrlsFromText(text: string): string {
  return String(text || '')
    .replace(/!?\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/gi, (full, _alt, url) => (isImageLikeUrl(url) ? '' : full))
    .replace(/https?:\/\/[^\s<>"{}|\\^`[\]]+/gi, (match) => {
      const trimmed = match.replace(/[),.;!?]+$/, '');
      return isImageLikeUrl(trimmed) ? '' : match;
    })
    .split('\n')
    .filter((line) => {
      const stripped = line.replace(/[•*\-_:\s🖼️📷📸🔗()[\]]+/g, '').trim();
      if (!stripped && /(?:🖼️|📷|📸|תמונה|קישור|לינק|image|photo)/i.test(line)) return false;
      if (/^(?:•\s*)?(?:🖼️|📷|📸)?\s*\*?(?:תמונת\s*מוצר|תמונה|קישור\s*לתמונה|קישור\s*תמונה|לינק\s*לתמונה)\*?\s*:?\s*$/i.test(line.trim())) {
        return false;
      }
      return true;
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function detectImageMimeFromBuffer(buf: Uint8Array): string {
  if (!buf || buf.length < 12) return '';
  const headAscii = Buffer.from(buf.slice(0, 64)).toString('utf8').trimStart().toLowerCase();
  if (
    headAscii.startsWith('<!doctype') ||
    headAscii.startsWith('<html') ||
    headAscii.startsWith('<head') ||
    headAscii.startsWith('<?xml') ||
    headAscii.startsWith('{') ||
    headAscii.startsWith('[')
  ) {
    return '';
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return 'image/gif';
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp';
  }
  return '';
}

async function verifyRemoteImageUrl(rawUrl: string): Promise<{ok: true; directUrl: string; mimetype: string} | {ok: false; reason: string}> {
  const directUrl = toDirectMediaUrl(rawUrl);
  if (!isSafeHttpMediaUrl(directUrl)) {
    return {ok: false, reason: 'unsafe_or_invalid_url'};
  }
  try {
    const res = await fetch(directUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(8000),
      headers: {
        'User-Agent': 'NoaAI-CloudMediaVerifier/1.0',
        Accept: 'image/webp,image/png,image/jpeg,image/*;q=0.8,*/*;q=0.5',
      },
    });
    if (!res.ok) {
      return {ok: false, reason: `http_${res.status}`};
    }
    const headerMime = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (headerMime.startsWith('text/') || headerMime.includes('html') || headerMime.includes('json') || headerMime.includes('xml')) {
      return {ok: false, reason: `non_image_content_type:${headerMime}`};
    }
    const arr = new Uint8Array(await res.arrayBuffer());
    if (arr.length < 64 || arr.length > 10 * 1024 * 1024) {
      return {ok: false, reason: 'invalid_image_size'};
    }
    const magicMime = detectImageMimeFromBuffer(arr);
    const verifiedMime = magicMime || (headerMime.startsWith('image/') && !headerMime.includes('svg') ? headerMime : '');
    if (!verifiedMime || !verifiedMime.startsWith('image/')) {
      return {ok: false, reason: 'invalid_image_bytes'};
    }
    return {ok: true, directUrl, mimetype: verifiedMime};
  } catch (err) {
    return {ok: false, reason: err instanceof Error ? err.message : 'fetch_failed'};
  }
}

function formatMetaError(code?: number, rawMessage?: string): string {
  switch (code) {
    case 131030:
      return 'מספר הנמען אינו מאושר ברשימת ה-Sandbox של Meta (קוד 131030). הוסף את המספר תחת To ב-Meta API Setup.';
    case 132001:
      return 'שם התבנית או שפת התבנית אינם קיימים בחשבון Meta שלך (קוד 132001). נסה לשלוח את hello_world (en_US) או צור/אשר את התבנית ב-Meta.';
    case 131047:
      return 'עברו יותר מ-24 שעות מהודעת הלקוח האחרונה (קוד 131047). יש לשלוח הודעת תבנית מאושרת.';
    case 190:
      return 'טוקן הגישה (WHATSAPP_ACCESS_TOKEN) פג תוקף או אינו תקין (קוד 190). עדכן טוקן קבוע בהגדרות Vercel.';
    default:
      return rawMessage || 'שגיאה בשליחה מול Meta WhatsApp Cloud API';
  }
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
  const type =
    body.type === 'template'
      ? 'template'
      : body.type === 'image' || Boolean(body.imageUrl)
        ? 'image'
        : 'text';

  if (to.length < 8 || to.length > 16) {
    return res.status(400).json({
      ok: false,
      error: 'מספר הטלפון של הנמען אינו תקין. יש להזין מספר בפורמט בינלאומי (לדוגמה +972546128831).',
    });
  }

  let payload: Record<string, unknown>;
  let sentAsImage = false;
  let imageFallbackReason: string | undefined;
  let verifiedMime: string | undefined;

  if (type === 'template') {
    const templateName = String(body.templateName || '').trim();
    if (!templateName || !/^[a-z0-9_]+$/.test(templateName)) {
      return res.status(400).json({
        ok: false,
        error: 'שם תבנית Meta אינו תקין (אותיות אנגליות קטנות, מספרים וקו תחתון בלבד).',
      });
    }

    const params = Array.isArray(body.parameters)
      ? body.parameters
          .map((p) => String(p).trim())
          .filter((p) => p.length > 0)
          .map((p) => ({type: 'text', text: p}))
      : [];

    payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'template',
      template: {
        name: templateName,
        language: {
          code: String(body.languageCode || 'en_US'),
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
  } else if (type === 'image') {
    const rawImageUrl = String(body.imageUrl || '').trim();
    const cleanCaption = stripImageUrlsFromText(String(body.caption || body.text || ''));
    const verified = rawImageUrl ? await verifyRemoteImageUrl(rawImageUrl) : {ok: false as const, reason: 'missing_image_url'};

    if (verified.ok) {
      sentAsImage = true;
      verifiedMime = verified.mimetype;
      payload = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        type: 'image',
        image: {
          link: verified.directUrl,
          ...(cleanCaption ? {caption: cleanCaption.slice(0, 1024)} : {}),
        },
      };
    } else if (cleanCaption && body.fallbackToText !== false) {
      imageFallbackReason = verified.reason;
      payload = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        type: 'text',
        text: {
          preview_url: false,
          body: cleanCaption.slice(0, 4096),
        },
      };
    } else {
      return res.status(400).json({
        ok: false,
        error: 'כתובת התמונה אינה תקינה או שאינה מחזירה קובץ תמונה מאומת.',
        reason: verified.reason,
      });
    }
  } else {
    const text = stripImageUrlsFromText(String(body.text || '').trim()) || String(body.text || '').trim();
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
        error: formatMetaError(data.error?.code, data.error?.message),
        rawError: data.error?.message,
        code: data.error?.code,
      });
    }

    if (sentAsImage) {
      console.log(`📷 [נשלחה תמונה] אל ${to} | ${body.productLabel || 'מוצר'} (${verifiedMime || 'image'})`);
    }

    return res.status(200).json({
      ok: true,
      configured: true,
      sentAsImage,
      ...(imageFallbackReason ? {imageFallbackReason} : {}),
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
