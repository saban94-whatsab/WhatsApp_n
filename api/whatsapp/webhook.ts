import fs from 'node:fs';
import path from 'node:path';
import {getApp, getApps, initializeApp} from 'firebase-admin/app';
import {FieldValue, Firestore, getFirestore} from 'firebase-admin/firestore';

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

interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

interface MetaWebhookContact {
  wa_id?: string;
  profile?: {
    name?: string;
  };
}

interface MetaWebhookMessage {
  id?: string;
  from?: string;
  timestamp?: string;
  type?: string;
  text?: {body?: string};
  button?: {text?: string};
  interactive?: {
    button_reply?: {title?: string};
    list_reply?: {title?: string};
  };
  image?: {caption?: string};
  video?: {caption?: string};
  document?: {caption?: string; filename?: string};
}

interface MetaWebhookStatus {
  id?: string;
  status?: string;
  recipient_id?: string;
  errors?: Array<{code?: number; title?: string}>;
}

interface MetaWebhookPayload {
  object?: string;
  entry?: Array<{
    changes?: Array<{
      field?: string;
      value?: {
        contacts?: MetaWebhookContact[];
        messages?: MetaWebhookMessage[];
        statuses?: MetaWebhookStatus[];
      };
    }>;
  }>;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      return JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseAppletConfig;
    }
  } catch {
    // Fallback to environment variables if config file is unavailable
  }
  return {
    projectId: process.env.FIREBASE_PROJECT_ID,
    firestoreDatabaseId: process.env.FIREBASE_DATABASE_ID,
  };
}

function getAdminFirestore(): Firestore | null {
  const config = loadFirebaseConfig();
  if (!config.projectId) {
    return null;
  }

  const app = getApps().length
    ? getApp()
    : initializeApp({
        projectId: config.projectId,
      });

  const dbId = config.firestoreDatabaseId;
  return dbId && dbId !== '(default)' ? getFirestore(app, dbId) : getFirestore(app);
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

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || `id_${Date.now()}`;
}

function normalizePhoneE164(raw: string): string {
  const digits = raw.replace(/[^\d]/g, '').slice(0, 16);
  return `+${digits}`;
}

function formatIsraelTime(unixSeconds?: string): string {
  const ms = unixSeconds && /^\d+$/.test(unixSeconds) ? Number(unixSeconds) * 1000 : Date.now();
  try {
    return new Date(ms)
      .toLocaleTimeString('he-IL', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Jerusalem',
      })
      .slice(0, 32);
  } catch {
    return new Date(ms).toISOString().slice(11, 16);
  }
}

function extractMessageText(msg: MetaWebhookMessage): string {
  switch (msg.type) {
    case 'text':
      return (msg.text?.body || '').trim() || '[הודעת טקסט ריקה]';
    case 'button':
      return (msg.button?.text || '').trim() || '[לחיצה על כפתור]';
    case 'interactive':
      return (
        msg.interactive?.button_reply?.title ||
        msg.interactive?.list_reply?.title ||
        '[תגובה אינטראקטיבית]'
      );
    case 'image':
      return msg.image?.caption ? `[תמונה] ${msg.image.caption}` : '[תמונה]';
    case 'video':
      return msg.video?.caption ? `[וידאו] ${msg.video.caption}` : '[וידאו]';
    case 'audio':
      return '[הודעה קולית]';
    case 'document':
      return msg.document?.filename
        ? `[קובץ: ${msg.document.filename}]`
        : msg.document?.caption
          ? `[קובץ] ${msg.document.caption}`
          : '[קובץ מצורף]';
    case 'sticker':
      return '[מדבקה]';
    case 'location':
      return '[מיקום משותף]';
    default:
      return `[הודעה מסוג ${msg.type || 'לא ידוע'}]`;
  }
}

async function resolveWorkspaceOwnerId(db: Firestore): Promise<string> {
  if (process.env.WHATSAPP_OWNER_UID) {
    return sanitizeId(process.env.WHATSAPP_OWNER_UID);
  }
  const existing = await db.collection('conversations').limit(1).get();
  if (!existing.empty) {
    const owner = existing.docs[0].data()?.ownerId;
    if (typeof owner === 'string' && owner.trim()) {
      return sanitizeId(owner);
    }
  }
  return 'workspace_owner';
}

async function processWebhookPayload(payload: MetaWebhookPayload): Promise<void> {
  if (payload.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) {
    return;
  }

  const db = getAdminFirestore();
  if (!db) {
    return;
  }

  let defaultOwnerId: string | null = null;

  for (const entry of payload.entry) {
    for (const change of entry.changes || []) {
      const value = change.value;
      if (!value) continue;

      const contactsByWaId = new Map<string, string>();
      for (const contact of value.contacts || []) {
        if (contact.wa_id && contact.profile?.name) {
          contactsByWaId.set(contact.wa_id, contact.profile.name);
        }
      }

      // 1. Handle incoming customer messages
      for (const msg of value.messages || []) {
        if (!msg.from) continue;

        const e164Phone = normalizePhoneE164(msg.from);
        const contactName = (contactsByWaId.get(msg.from) || e164Phone).slice(0, 120);
        const text = extractMessageText(msg).slice(0, 4096);
        const timestampLabel = formatIsraelTime(msg.timestamp);
        const wamid = (msg.id || `wamid_in_${Date.now()}`).slice(0, 256);

        const existingSnap = await db
          .collection('conversations')
          .where('phone', '==', e164Phone)
          .limit(1)
          .get();

        const batch = db.batch();

        if (!existingSnap.empty) {
          const convDoc = existingSnap.docs[0];
          const convId = convDoc.id;
          const ownerId = sanitizeId(String(convDoc.data()?.ownerId || 'workspace_owner'));
          const msgId = sanitizeId(`in_${wamid}`);
          const logId = sanitizeId(`log_${Date.now()}_${Math.floor(Math.random() * 1000)}`);

          batch.update(convDoc.ref, {
            lastMessagePreview: text.slice(0, 500),
            lastMessageAt: timestampLabel,
            windowOpen: true,
            windowExpiresLabel: 'חלון 24ש׳ פתוח (הודעה נכנסת)',
            unreadCount: FieldValue.increment(1),
            updatedAt: FieldValue.serverTimestamp(),
          });

          batch.set(convDoc.ref.collection('messages').doc(msgId), {
            ownerId,
            conversationId: convId,
            wamid,
            direction: 'inbound',
            type: 'text',
            text,
            timestampLabel,
            status: 'read',
            createdAt: FieldValue.serverTimestamp(),
          });

          batch.set(convDoc.ref.collection('logs').doc(logId), {
            ownerId,
            conversationId: convId,
            timestampLabel,
            event: 'webhook.messages.inbound',
            status: 'ok',
            detail: `הודעה נכנסת נקלטה מ-${e164Phone}`,
            createdAt: FieldValue.serverTimestamp(),
          });
        } else {
          if (!defaultOwnerId) {
            defaultOwnerId = await resolveWorkspaceOwnerId(db);
          }
          const convId = sanitizeId(`conv_${msg.from}`);
          const convRef = db.collection('conversations').doc(convId);
          const msgId = sanitizeId(`in_${wamid}`);
          const logId = sanitizeId(`log_${Date.now()}_${Math.floor(Math.random() * 1000)}`);

          batch.set(convRef, {
            ownerId: defaultOwnerId,
            contactName,
            phone: e164Phone,
            status: 'open',
            unreadCount: 1,
            windowOpen: true,
            windowExpiresLabel: 'חלון 24ש׳ פתוח (הודעה נכנסת)',
            lastMessagePreview: text.slice(0, 500),
            lastMessageAt: timestampLabel,
            notes: '',
            channelLabel: 'WhatsApp Cloud',
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });

          batch.set(convRef.collection('messages').doc(msgId), {
            ownerId: defaultOwnerId,
            conversationId: convId,
            wamid,
            direction: 'inbound',
            type: 'text',
            text,
            timestampLabel,
            status: 'read',
            createdAt: FieldValue.serverTimestamp(),
          });

          batch.set(convRef.collection('logs').doc(logId), {
            ownerId: defaultOwnerId,
            conversationId: convId,
            timestampLabel,
            event: 'webhook.conversation.created',
            status: 'ok',
            detail: `שיחה חדשה נפתחה מהודעה נכנסת (${e164Phone})`,
            createdAt: FieldValue.serverTimestamp(),
          });
        }

        await batch.commit();
      }

      // 2. Handle real-time delivery status updates (sent / delivered / read / failed)
      for (const statusItem of value.statuses || []) {
        if (!statusItem.id || !statusItem.recipient_id || !statusItem.status) continue;
        const mappedStatus =
          statusItem.status === 'read' ||
          statusItem.status === 'delivered' ||
          statusItem.status === 'sent' ||
          statusItem.status === 'failed'
            ? statusItem.status
            : null;
        if (!mappedStatus) continue;

        const e164Phone = normalizePhoneE164(statusItem.recipient_id);
        const convSnap = await db
          .collection('conversations')
          .where('phone', '==', e164Phone)
          .limit(1)
          .get();

        if (convSnap.empty) continue;
        const convDoc = convSnap.docs[0];
        const msgSnap = await convDoc.ref
          .collection('messages')
          .where('wamid', '==', statusItem.id)
          .limit(1)
          .get();

        if (!msgSnap.empty) {
          await msgSnap.docs[0].ref.update({status: mappedStatus});
        }
      }
    }
  }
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
      await processWebhookPayload((req.body || {}) as MetaWebhookPayload);
      return res.status(200).json({received: true});
    } catch (err) {
      console.error('Webhook Firestore sync error:', err instanceof Error ? err.message : err);
      // Still return 200 to prevent Meta from endlessly retrying if IAM isn't granted yet,
      // while surfacing the status in logs.
      return res.status(200).json({
        received: true,
        persisted: false,
      });
    }
  }

  return res.status(405).json({ok: false, error: 'Method Not Allowed'});
}
