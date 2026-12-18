import type { ContactCircle, ContactMemoryDocument, ServerConfig } from '../types/index.ts';
import {
  isGroupJid,
  isHarelIdentifier,
  JULIE_CANONICAL_PHONE,
  normalizePhoneKey,
} from '../memory/contact-memory.ts';

export function resolveContactCircle(params: {
  phoneRaw: string;
  chatIdRaw?: string;
  contactDoc: ContactMemoryDocument | null;
  config: ServerConfig;
  allowGroupIngest?: boolean;
}): ContactCircle {
  const normPhone = normalizePhoneKey(params.phoneRaw);
  const chatId = String(params.chatIdRaw || '').trim();

  // Hard blocks: Harel and unsolicited group auto-replies.
  if (isHarelIdentifier(params.phoneRaw) || isHarelIdentifier(chatId)) {
    return 'blocked';
  }
  if (!params.allowGroupIngest && (isGroupJid(params.phoneRaw) || isGroupJid(chatId))) {
    return 'blocked';
  }
  if (params.contactDoc?.identity.isHarel || params.contactDoc?.identity.role === 'blocked') {
    return 'blocked';
  }

  // Owner check (env-configured owner phone / lid).
  const ownerPhone = normalizePhoneKey(params.config.ownerPhone);
  const ownerLid = params.config.ownerLid ? `lid_${params.config.ownerLid}` : '';
  if ((ownerPhone && normPhone === ownerPhone) || (ownerLid && normPhone === ownerLid)) {
    return 'owner';
  }

  // Canonical Julie personal-only enforcement.
  if (normPhone === JULIE_CANONICAL_PHONE || normPhone.includes('174921535742203')) {
    return 'family';
  }

  if (params.contactDoc) {
    if (params.contactDoc.identity.isMom || params.contactDoc.identity.role === 'family') return 'family';
    if (params.contactDoc.identity.isFriend || params.contactDoc.identity.role === 'friend') return 'friend';
    if (params.contactDoc.identity.isPersonalOnly) return 'family';
    if (params.contactDoc.identity.role === 'owner') return 'owner';
    if (params.contactDoc.identity.role === 'customer') return 'customer';
  }

  return 'unknown';
}
