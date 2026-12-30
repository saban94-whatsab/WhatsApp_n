import type { IncomingWhatsappGroupMessage } from '../types/index.ts';

export interface BridgeStatus {
  connected: boolean;
  mode: 'whatsapp_web_js' | 'external_bridge' | 'detached';
  qrAvailable: boolean;
  lastError: string;
}

export interface WhatsappBridgeAdapter {
  getStatus(): BridgeStatus;
  getQrCode(): string | null;
  sendText(to: string, text: string): Promise<{ ok: boolean; messageId?: string; error?: string }>;
  sendReaction?(
    chatId: string,
    waMessageId: string,
    mark: '✅' | '👍',
  ): Promise<{ ok: boolean; messageId?: string; errorCode?: string; error?: string }>;
  listGroupIds?(): Promise<string[]>;
  fetchGroupMessages?(groupId: string, opts: { limit: number; sinceMs: number }): Promise<IncomingWhatsappGroupMessage[]>;
  reconnect?(): Promise<{ ok: boolean; error?: string }>;
  setConnected?(connected: boolean, lastError?: string): void;
}

/**
 * Default safe adapter when whatsapp-web.js is not attached inside this process.
 * Allows the modular server to run cleanly in cloud/test environments and accept
 * a real whatsapp-web.js client adapter via dependency injection.
 */
export class DetachedWhatsappBridge implements WhatsappBridgeAdapter {
  private lastError = '';

  getStatus(): BridgeStatus {
    return {
      connected: false,
      mode: 'detached',
      qrAvailable: false,
      lastError: this.lastError,
    };
  }

  getQrCode(): string | null {
    return null;
  }

  async sendText(_to: string, _text: string): Promise<{ ok: boolean; messageId?: string; error?: string }> {
    return { ok: false, error: 'whatsapp-web.js bridge is not attached' };
  }

  async sendReaction(
    _chatId: string,
    _waMessageId: string,
    _mark: '✅' | '👍',
  ): Promise<{ ok: boolean; messageId?: string; errorCode?: string; error?: string }> {
    return { ok: false, errorCode: 'whatsapp_not_ready', error: 'whatsapp-web.js bridge is not attached' };
  }
}
