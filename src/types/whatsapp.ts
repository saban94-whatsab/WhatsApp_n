export type ConversationStatus = 'open' | 'pending' | 'closed';

export type MessageDirection = 'inbound' | 'outbound';

export type MessageDeliveryStatus = 'queued' | 'sent' | 'delivered' | 'read' | 'failed';

export interface MessageAttachment {
  type?: 'image' | 'audio' | 'video' | 'document' | string;
  url?: string;
  imageUrl?: string;
  mediaUrl?: string;
  base64?: string;
  mimeType?: string;
  caption?: string;
  filename?: string;
}

export interface ProductCardPayload {
  title?: string;
  name?: string;
  sku?: string;
  pkg?: string;
  unit?: string;
  weight?: string;
  price?: string;
  caption?: string;
  imageUrl?: string;
  mediaUrl?: string;
  base64?: string;
  mimeType?: string;
}

export interface WhatsAppMessage {
  id: string;
  clientMsgId?: string;
  wamid?: string;
  direction: MessageDirection;
  type: 'text' | 'template' | 'image';
  text: string;
  caption?: string;
  imageUrl?: string;
  mediaUrl?: string;
  base64?: string;
  mimeType?: string;
  attachment?: MessageAttachment;
  productCard?: ProductCardPayload;
  templateName?: string;
  timestamp: string;
  timestampMs?: number;
  status: MessageDeliveryStatus;
  errorMessage?: string;
  deliveryChannelUsed?: 'local' | 'cloud';
}

export interface DeliveryLogEntry {
  id: string;
  timestamp: string;
  event: string;
  status: 'ok' | 'pending' | 'error';
  detail: string;
}

export interface WhatsAppConversation {
  id: string;
  contactName: string;
  phone: string;
  status: ConversationStatus;
  unreadCount: number;
  windowOpen: boolean;
  windowExpiresLabel: string;
  lastMessageAt: string;
  lastMessagePreview?: string;
  notes: string;
  channelLabel: string;
  messages: WhatsAppMessage[];
  logs: DeliveryLogEntry[];
}

export interface WhatsAppTemplate {
  name: string;
  displayName: string;
  category: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';
  language: string;
  status?: string;
  body: string;
  variablesCount: number;
  sampleParams: string[];
}

export interface CloudApiHealth {
  reachable: boolean;
  platform: 'vercel' | 'local-preview';
  configured: boolean;
  apiVersion: string;
  checks: {
    accessToken: boolean;
    phoneNumberId: boolean;
    verifyToken: boolean;
  };
  firestore?: {
    oidcTokenPresent: boolean;
    wifConfigured: boolean;
    adcConfigured: boolean;
    ready: boolean;
  };
}
