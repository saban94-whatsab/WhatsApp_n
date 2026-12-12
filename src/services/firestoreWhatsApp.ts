import {
  Timestamp,
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {OperationType, db, handleFirestoreError} from '../firebase';
import {
  ConversationStatus,
  DeliveryLogEntry,
  MessageDeliveryStatus,
  MessageDirection,
  WhatsAppConversation,
  WhatsAppMessage,
} from '../types/whatsapp';

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || `id_${Date.now()}`;
}

function sanitizePhone(raw: string): string {
  let digits = raw.replace(/[^\d]/g, '');
  if (digits.startsWith('9720')) digits = '972' + digits.slice(4);
  else if (digits.length === 10 && digits.startsWith('05')) digits = '972' + digits.slice(1);
  if (digits.length < 8) digits = digits.padEnd(8, '0');
  return `+${digits.slice(0, 16)}`;
}

function toMillis(ts: unknown): number {
  if (ts instanceof Timestamp) return ts.toMillis();
  return 0;
}

export interface ConversationSummaryDoc extends Omit<WhatsAppConversation, 'messages' | 'logs'> {
  lastMessagePreview: string;
  updatedAtMs: number;
}

export function subscribeConversations(
  uid: string,
  isAdminUser: boolean,
  onData: (items: ConversationSummaryDoc[]) => void,
  onError: (err: Error) => void,
): () => void {
  const path = 'conversations';
  const q = isAdminUser
    ? query(collection(db, path), limit(50))
    : query(collection(db, path), where('ownerId', '==', uid), limit(50));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: ConversationSummaryDoc[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          contactName: String(data.contactName || ''),
          phone: String(data.phone || ''),
          status: (data.status as ConversationStatus) || 'open',
          unreadCount: Number(data.unreadCount || 0),
          windowOpen: Boolean(data.windowOpen),
          windowExpiresLabel: String(data.windowExpiresLabel || ''),
          lastMessagePreview: String(data.lastMessagePreview || ''),
          lastMessageAt: String(data.lastMessageAt || ''),
          notes: String(data.notes || ''),
          channelLabel: String(data.channelLabel || 'WhatsApp Cloud'),
          updatedAtMs: toMillis(data.updatedAt),
        };
      });
      items.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export function subscribeConversationMessages(
  uid: string,
  isAdminUser: boolean,
  conversationId: string,
  onData: (messages: WhatsAppMessage[]) => void,
  onError: (err: Error) => void,
): () => void {
  const path = `conversations/${conversationId}/messages`;
  const q = isAdminUser
    ? query(collection(db, path), limit(100))
    : query(collection(db, path), where('ownerId', '==', uid), limit(100));

  return onSnapshot(
    q,
    (snapshot) => {
      const rows = snapshot.docs.map((d) => {
        const data = d.data();
        const rawType = String(data.type || 'text');
        const msgType: 'text' | 'template' | 'image' =
          rawType === 'template' ? 'template' : rawType === 'image' ? 'image' : 'text';
        const attachment =
          data.attachment && typeof data.attachment === 'object'
            ? (data.attachment as WhatsAppMessage['attachment'])
            : undefined;
        const productCard =
          data.productCard && typeof data.productCard === 'object'
            ? (data.productCard as WhatsAppMessage['productCard'])
            : undefined;
        return {
          createdAtMs: toMillis(data.createdAt),
          msg: {
            id: d.id,
            wamid: typeof data.wamid === 'string' && data.wamid ? data.wamid : undefined,
            direction: (data.direction as MessageDirection) || 'outbound',
            type: msgType,
            text: String(data.text || data.caption || ''),
            caption: typeof data.caption === 'string' && data.caption ? data.caption : undefined,
            imageUrl: typeof data.imageUrl === 'string' && data.imageUrl ? data.imageUrl : undefined,
            mediaUrl: typeof data.mediaUrl === 'string' && data.mediaUrl ? data.mediaUrl : undefined,
            base64: typeof data.base64 === 'string' && data.base64 ? data.base64 : undefined,
            mimeType: typeof data.mimeType === 'string' && data.mimeType ? data.mimeType : undefined,
            attachment,
            productCard,
            templateName:
              typeof data.templateName === 'string' && data.templateName
                ? data.templateName
                : undefined,
            timestamp: String(data.timestampLabel || ''),
            status: (data.status as MessageDeliveryStatus) || 'sent',
            errorMessage:
              typeof data.errorMessage === 'string' && data.errorMessage
                ? data.errorMessage
                : undefined,
            deliveryChannelUsed:
              data.deliveryChannelUsed === 'local' || data.deliveryChannelUsed === 'cloud'
                ? data.deliveryChannelUsed
                : undefined,
          } satisfies WhatsAppMessage,
        };
      });
      rows.sort((a, b) => a.createdAtMs - b.createdAtMs);
      onData(rows.map((r) => r.msg));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export function subscribeConversationLogs(
  uid: string,
  isAdminUser: boolean,
  conversationId: string,
  onData: (logs: DeliveryLogEntry[]) => void,
  onError: (err: Error) => void,
): () => void {
  const path = `conversations/${conversationId}/logs`;
  const q = isAdminUser
    ? query(collection(db, path), limit(50))
    : query(collection(db, path), where('ownerId', '==', uid), limit(50));

  return onSnapshot(
    q,
    (snapshot) => {
      const rows = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          createdAtMs: toMillis(data.createdAt),
          log: {
            id: d.id,
            timestamp: String(data.timestampLabel || ''),
            event: String(data.event || ''),
            status: (data.status as 'ok' | 'pending' | 'error') || 'ok',
            detail: String(data.detail || ''),
          } satisfies DeliveryLogEntry,
        };
      });
      rows.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(rows.map((r) => r.log));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function createConversationInFirestore(params: {
  uid: string;
  contactName: string;
  phone: string;
  messageText: string;
  messageType: 'text' | 'template' | 'image';
  imageUrl?: string;
  caption?: string;
  templateName?: string;
  wamid?: string;
  status: MessageDeliveryStatus;
  errorMessage?: string;
  deliveryChannelUsed?: 'local' | 'cloud';
  timestampLabel: string;
  windowOpen: boolean;
  windowExpiresLabel: string;
  logEvent: string;
  logStatus: 'ok' | 'pending' | 'error';
  logDetail: string;
}): Promise<string> {
  const convId = sanitizeId(`conv_${Date.now()}`);
  const msgId = sanitizeId(`msg_${Date.now()}`);
  const logId = sanitizeId(`log_${Date.now()}`);
  const path = `conversations/${convId}`;

  try {
    const batch = writeBatch(db);
    const convRef = doc(db, 'conversations', convId);
    const msgRef = doc(db, 'conversations', convId, 'messages', msgId);
    const logRef = doc(db, 'conversations', convId, 'logs', logId);

    const preview = params.messageText.slice(0, 500);

    batch.set(convRef, {
      ownerId: params.uid,
      contactName: params.contactName.trim().slice(0, 120) || 'לקוח',
      phone: sanitizePhone(params.phone),
      status: 'open',
      unreadCount: 0,
      windowOpen: params.windowOpen,
      windowExpiresLabel: params.windowExpiresLabel.slice(0, 120),
      lastMessagePreview: preview,
      lastMessageAt: params.timestampLabel.slice(0, 32),
      notes: '',
      channelLabel: params.deliveryChannelUsed === 'local' ? 'שרת מקומי' : 'WhatsApp Cloud',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const msgPayload: Record<string, unknown> = {
      ownerId: params.uid,
      conversationId: convId,
      direction: 'outbound',
      type: params.messageType,
      text: params.messageText.slice(0, 4096),
      timestampLabel: params.timestampLabel.slice(0, 32),
      status: params.status,
      createdAt: serverTimestamp(),
    };
    if (params.wamid) msgPayload.wamid = params.wamid.slice(0, 256);
    if (params.templateName) msgPayload.templateName = params.templateName.slice(0, 128);
    if (params.imageUrl) {
      msgPayload.imageUrl = params.imageUrl.slice(0, 1024);
      msgPayload.mediaUrl = params.imageUrl.slice(0, 1024);
    }
    if (params.caption) msgPayload.caption = params.caption.slice(0, 1024);
    if (params.errorMessage) msgPayload.errorMessage = params.errorMessage.slice(0, 500);
    if (params.deliveryChannelUsed) msgPayload.deliveryChannelUsed = params.deliveryChannelUsed;
    batch.set(msgRef, msgPayload);

    batch.set(logRef, {
      ownerId: params.uid,
      conversationId: convId,
      timestampLabel: params.timestampLabel.slice(0, 32),
      event: params.logEvent.slice(0, 120),
      status: params.logStatus,
      detail: params.logDetail.slice(0, 500),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    return convId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function appendMessageInFirestore(params: {
  uid: string;
  conversationId: string;
  direction: MessageDirection;
  messageType: 'text' | 'template' | 'image';
  text: string;
  imageUrl?: string;
  caption?: string;
  templateName?: string;
  wamid?: string;
  status: MessageDeliveryStatus;
  errorMessage?: string;
  deliveryChannelUsed?: 'local' | 'cloud';
  timestampLabel: string;
  windowOpen: boolean;
  windowExpiresLabel: string;
  unreadCount: number;
  logEvent: string;
  logStatus: 'ok' | 'pending' | 'error';
  logDetail: string;
}): Promise<void> {
  const convId = sanitizeId(params.conversationId);
  const msgId = sanitizeId(`msg_${Date.now()}_${Math.floor(Math.random() * 1000)}`);
  const logId = sanitizeId(`log_${Date.now()}_${Math.floor(Math.random() * 1000)}`);
  const path = `conversations/${convId}/messages/${msgId}`;

  try {
    const batch = writeBatch(db);
    const convRef = doc(db, 'conversations', convId);
    const msgRef = doc(db, 'conversations', convId, 'messages', msgId);
    const logRef = doc(db, 'conversations', convId, 'logs', logId);

    batch.update(convRef, {
      lastMessagePreview: params.text.slice(0, 500),
      lastMessageAt: params.timestampLabel.slice(0, 32),
      windowOpen: params.windowOpen,
      windowExpiresLabel: params.windowExpiresLabel.slice(0, 120),
      unreadCount: Math.max(0, Math.min(9999, params.unreadCount)),
      updatedAt: serverTimestamp(),
    });

    const msgPayload: Record<string, unknown> = {
      ownerId: params.uid,
      conversationId: convId,
      direction: params.direction,
      type: params.messageType,
      text: params.text.slice(0, 4096),
      timestampLabel: params.timestampLabel.slice(0, 32),
      status: params.status,
      createdAt: serverTimestamp(),
    };
    if (params.wamid) msgPayload.wamid = params.wamid.slice(0, 256);
    if (params.templateName) msgPayload.templateName = params.templateName.slice(0, 128);
    if (params.imageUrl) {
      msgPayload.imageUrl = params.imageUrl.slice(0, 1024);
      msgPayload.mediaUrl = params.imageUrl.slice(0, 1024);
    }
    if (params.caption) msgPayload.caption = params.caption.slice(0, 1024);
    if (params.errorMessage) msgPayload.errorMessage = params.errorMessage.slice(0, 500);
    if (params.deliveryChannelUsed) msgPayload.deliveryChannelUsed = params.deliveryChannelUsed;
    batch.set(msgRef, msgPayload);

    batch.set(logRef, {
      ownerId: params.uid,
      conversationId: convId,
      timestampLabel: params.timestampLabel.slice(0, 32),
      event: params.logEvent.slice(0, 120),
      status: params.logStatus,
      detail: params.logDetail.slice(0, 500),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateConversationStatusInFirestore(
  conversationId: string,
  status: ConversationStatus,
): Promise<void> {
  const path = `conversations/${conversationId}`;
  try {
    await updateDoc(doc(db, 'conversations', conversationId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateConversationNotesInFirestore(
  conversationId: string,
  notes: string,
): Promise<void> {
  const path = `conversations/${conversationId}`;
  try {
    await updateDoc(doc(db, 'conversations', conversationId), {
      notes: notes.slice(0, 2000),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function markConversationReadInFirestore(
  conversationId: string,
): Promise<void> {
  const path = `conversations/${conversationId}`;
  try {
    await updateDoc(doc(db, 'conversations', conversationId), {
      unreadCount: 0,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function seedStarterConversations(uid: string): Promise<string> {
  const conv1 = sanitizeId(`conv_demo_1_${Date.now()}`);
  const conv2 = sanitizeId(`conv_demo_2_${Date.now() + 1}`);
  const path = 'conversations';

  try {
    const batch = writeBatch(db);

    batch.set(doc(db, 'conversations', conv1), {
      ownerId: uid,
      contactName: 'נועה לוי',
      phone: '+972546128831',
      status: 'open',
      unreadCount: 1,
      windowOpen: true,
      windowExpiresLabel: 'חלון 24ש׳ פתוח',
      lastMessagePreview: 'היי, אפשר לעדכן לגבי שעת ההגעה?',
      lastMessageAt: '14:22',
      notes: 'לקוחת VIP · מסונכרן ב-Firestore.',
      channelLabel: 'WhatsApp Cloud',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'conversations', conv1, 'messages', sanitizeId(`msg_demo_1_${Date.now()}`)), {
      ownerId: uid,
      conversationId: conv1,
      wamid: 'wamid.demo.inbound.1',
      direction: 'inbound',
      type: 'text',
      text: 'היי, אפשר לעדכן לגבי שעת ההגעה?',
      timestampLabel: '14:22',
      status: 'read',
      createdAt: serverTimestamp(),
    });

    batch.set(doc(db, 'conversations', conv1, 'logs', sanitizeId(`log_demo_1_${Date.now()}`)), {
      ownerId: uid,
      conversationId: conv1,
      timestampLabel: '14:22',
      event: 'firestore.sync.ready',
      status: 'ok',
      detail: 'שיחה סונכרנה בזמן אמת ב-Firestore',
      createdAt: serverTimestamp(),
    });

    batch.set(doc(db, 'conversations', conv2), {
      ownerId: uid,
      contactName: 'דניאל כהן',
      phone: '+972523984102',
      status: 'pending',
      unreadCount: 0,
      windowOpen: true,
      windowExpiresLabel: 'חלון 24ש׳ פתוח',
      lastMessagePreview: 'מאשר הגעה לפגישה מחר.',
      lastMessageAt: '12:45',
      notes: '',
      channelLabel: 'WhatsApp Cloud',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'conversations', conv2, 'messages', sanitizeId(`msg_demo_2_${Date.now()}`)), {
      ownerId: uid,
      conversationId: conv2,
      wamid: 'wamid.demo.inbound.2',
      direction: 'inbound',
      type: 'text',
      text: 'מאשר הגעה לפגישה מחר.',
      timestampLabel: '12:45',
      status: 'read',
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    return conv1;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
