export type ConversationStatus = 'open' | 'pending' | 'closed';

export type MessageDirection = 'inbound' | 'outbound';

export type MessageDeliveryStatus = 'queued' | 'sent' | 'delivered' | 'read' | 'failed';

export interface WhatsAppMessage {
  id: string;
  wamid?: string;
  direction: MessageDirection;
  type: 'text' | 'template';
  text: string;
  templateName?: string;
  timestamp: string;
  status: MessageDeliveryStatus;
  errorMessage?: string;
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
