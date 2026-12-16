import {
  Timestamp,
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {OperationType, db, handleFirestoreError} from '../firebase';
import {
  OrderMonitorDoc,
  OrderMonitorStatus,
  OrderUnrecognizedItem,
  OrderVerifiedItem,
} from '../types/noaWorkspace';
import {sanitizeFirestorePayload} from './firestoreSanitizer';
import {formatDisplayPhone, normalizePhoneKey} from './firestoreWorkspace';
import {formatIsraelClock} from './orderMonitoringService';

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || `om_${Date.now()}`;
}

function toMillis(ts: unknown): number {
  if (ts instanceof Timestamp) return ts.toMillis();
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (typeof ts === 'number' && Number.isFinite(ts)) return ts;
  return 0;
}

function clampVerifiedItems(items: OrderVerifiedItem[]): OrderVerifiedItem[] {
  return (items || []).slice(0, 50).map((item, idx) => {
    const prodName = String(item.productName || item.name || '').slice(0, 160);
    return {
      id: String(item.id || `vi_${idx}`).slice(0, 80),
      sku: String(item.sku || '').slice(0, 48),
      name: prodName,
      productName: prodName,
      quantity: Math.max(0, Number(item.quantity || 1)),
      unit: String(item.unit || 'יחידה').slice(0, 32),
      rawText: String(item.rawText || '').slice(0, 300),
      source:
        item.source === 'logistics_dictionary' ||
        item.source === 'delivery_sheet' ||
        item.source === 'manual_match'
          ? item.source
          : 'catalog',
      ...(typeof item.lineNumber === 'number' && Number.isFinite(item.lineNumber) && item.lineNumber > 0
        ? {lineNumber: Math.trunc(item.lineNumber)}
        : {lineNumber: idx + 1}),
      ...(item.unitOrDeposit ? {unitOrDeposit: String(item.unitOrDeposit).slice(0, 160)} : {}),
      ...(item.depositNote ? {depositNote: String(item.depositNote).slice(0, 160)} : {}),
    };
  });
}

function clampUnrecognizedItems(items: OrderUnrecognizedItem[]): OrderUnrecognizedItem[] {
  return (items || []).slice(0, 50).map((item, idx) => ({
    id: String(item.id || `ui_${idx}`).slice(0, 80),
    rawText: String(item.rawText || '').slice(0, 300),
    requestedQty: Math.max(0, Number(item.requestedQty || 1)),
    requestedUnit: String(item.requestedUnit || 'יחידה').slice(0, 32),
    status: item.status === 'matched' ? 'matched' : 'unrecognized',
    statusLabel: String(
      item.statusLabel || (item.status === 'matched' ? 'שויך למק״ט' : 'לא מזוהה / לבדיקה'),
    ).slice(0, 64),
    assignedSku: String(item.assignedSku || '').slice(0, 48),
    assignedName: String(item.assignedName || '').slice(0, 160),
    ...(item.matchedAtIL ? {matchedAtIL: String(item.matchedAtIL).slice(0, 40)} : {}),
  }));
}

export function subscribeOrderMonitors(
  uid: string,
  isAdminUser: boolean,
  onData: (items: OrderMonitorDoc[]) => void,
  onError: (err: Error) => void,
): () => void {
  const path = 'order_monitors';
  const q = isAdminUser
    ? query(collection(db, path), limit(100))
    : query(collection(db, path), where('ownerId', '==', uid), limit(100));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: OrderMonitorDoc[] = snapshot.docs.map((d) => {
        const data = d.data();
        const phoneKey =
          normalizePhoneKey(String(data.contactPhoneKey || data.rawPhone || '')) ||
          String(data.contactPhoneKey || '');
        const statusRaw = String(data.status || 'pending_rami_approval');
        const status: OrderMonitorStatus =
          statusRaw === 'approved_for_comax' ||
          statusRaw === 'comax_recorded' ||
          statusRaw === 'rejected'
            ? statusRaw
            : 'pending_rami_approval';
        const excRaw = String(data.exceptionType || 'none');
        const exceptionType: OrderMonitorDoc['exceptionType'] =
          excRaw === 'container_swap' ||
          excRaw === 'unrecognized_items' ||
          excRaw === 'deposit_check' ||
          excRaw === 'special_logistics'
            ? excRaw
            : 'none';

        const notesStr = String(data.notes || '');
        const senderMatch = notesStr.match(/מזהה שולח \/ נייד מנורמל:\s*([^|·\n]+)/);

        const intakeRaw = String(data.intakeType || '').trim();
        const intakeType: OrderMonitorDoc['intakeType'] =
          intakeRaw === 'order' || intakeRaw === 'inquiry' ? intakeRaw : undefined;

        return {
          id: d.id,
          ownerId: String(data.ownerId || ''),
          contactPhoneKey: phoneKey,
          rawPhone: String(data.rawPhone || formatDisplayPhone(phoneKey)),
          customerNo: String(data.customerNo || ''),
          accountName: String(data.accountName || data.contactName || ''),
          comaxCustomerId: String(data.comaxCustomerId || data.customerNo || ''),
          senderName: String(data.senderName || (senderMatch ? senderMatch[1].trim() : '')),
          contactName: String(data.contactName || formatDisplayPhone(phoneKey) || 'לקוח'),
          sourceGroupId: data.sourceGroupId ? String(data.sourceGroupId) : undefined,
          sourceGroupName: data.sourceGroupName ? String(data.sourceGroupName) : undefined,
          intakeType,
          intakeTypeReason: data.intakeTypeReason ? String(data.intakeTypeReason) : undefined,
          exceptionType,
          exceptionReason: String(data.exceptionReason || ''),
          status,
          comaxOrderNumber: String(data.comaxOrderNumber || ''),
          rawRequestText: String(data.rawRequestText || ''),
          verifiedItems: clampVerifiedItems(
            Array.isArray(data.verifiedItems) ? (data.verifiedItems as OrderVerifiedItem[]) : [],
          ),
          unrecognizedItems: clampUnrecognizedItems(
            Array.isArray(data.unrecognizedItems)
              ? (data.unrecognizedItems as OrderUnrecognizedItem[])
              : [],
          ),
          openDepositsSummary: String(data.openDepositsSummary || ''),
          targetSite: String(data.targetSite || ''),
          unloadingType: String(data.unloadingType || ''),
          requestedTime: String(data.requestedTime || ''),
          localTimeIL: String(data.localTimeIL || ''),
          approvedAtIL: String(data.approvedAtIL || ''),
          comaxRecordedAtIL: String(data.comaxRecordedAtIL || ''),
          inHistory: Boolean(data.inHistory),
          inquiryOpened: Boolean(data.inquiryOpened),
          sourceChannel:
            data.sourceChannel === 'whatsapp' ||
            data.sourceChannel === 'simulator' ||
            data.sourceChannel === 'bridge'
              ? data.sourceChannel
              : 'manual',
          notes: String(data.notes || ''),
          createdAtMs: toMillis(data.createdAt) || Date.now(),
          updatedAtMs: toMillis(data.updatedAt) || Date.now(),
          source: 'firestore',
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

export async function createOrderMonitorInFirestore(params: {
  uid: string;
  monitor: OrderMonitorDoc;
}): Promise<OrderMonitorDoc> {
  const safeId = sanitizeId(params.monitor.id);
  const path = `order_monitors/${safeId}`;
  const cleanPhoneKey =
    normalizePhoneKey(params.monitor.contactPhoneKey || params.monitor.rawPhone) ||
    params.monitor.contactPhoneKey ||
    'unknown';
  const nowIL = params.monitor.localTimeIL || formatIsraelClock(Date.now());

  const payload = sanitizeFirestorePayload({
    ownerId: sanitizeId(params.monitor.ownerId || params.uid),
    contactPhoneKey: cleanPhoneKey.slice(0, 128),
    rawPhone: (params.monitor.rawPhone || formatDisplayPhone(cleanPhoneKey)).slice(0, 48),
    customerNo: (params.monitor.customerNo || '').slice(0, 64),
    accountName: (params.monitor.accountName || '').slice(0, 160) || undefined,
    comaxCustomerId: (params.monitor.comaxCustomerId || '').slice(0, 64) || undefined,
    senderName: (params.monitor.senderName || '').slice(0, 120) || undefined,
    contactName:
      (params.monitor.contactName || formatDisplayPhone(cleanPhoneKey) || 'לקוח').slice(0, 120),
    sourceGroupId: params.monitor.sourceGroupId
      ? params.monitor.sourceGroupId.slice(0, 128)
      : undefined,
    sourceGroupName: params.monitor.sourceGroupName
      ? params.monitor.sourceGroupName.slice(0, 160)
      : undefined,
    intakeType:
      params.monitor.intakeType === 'order' || params.monitor.intakeType === 'inquiry'
        ? params.monitor.intakeType
        : undefined,
    intakeTypeReason: params.monitor.intakeTypeReason
      ? params.monitor.intakeTypeReason.slice(0, 240)
      : undefined,
    exceptionType: params.monitor.exceptionType || 'none',
    exceptionReason: (params.monitor.exceptionReason || '').slice(0, 400),
    status: params.monitor.status || 'pending_rami_approval',
    comaxOrderNumber: (params.monitor.comaxOrderNumber || '').slice(0, 32),
    rawRequestText: (params.monitor.rawRequestText || '-').trim().slice(0, 3000) || '-',
    verifiedItems: clampVerifiedItems(params.monitor.verifiedItems),
    unrecognizedItems: clampUnrecognizedItems(params.monitor.unrecognizedItems),
    openDepositsSummary: (params.monitor.openDepositsSummary || '').slice(0, 500),
    targetSite: (params.monitor.targetSite || '').slice(0, 240),
    unloadingType: (params.monitor.unloadingType || '').slice(0, 64),
    requestedTime: (params.monitor.requestedTime || '').slice(0, 80),
    localTimeIL: nowIL.slice(0, 40),
    approvedAtIL: (params.monitor.approvedAtIL || '').slice(0, 40),
    comaxRecordedAtIL: (params.monitor.comaxRecordedAtIL || '').slice(0, 40),
    inHistory: Boolean(params.monitor.inHistory),
    inquiryOpened: Boolean(params.monitor.inquiryOpened),
    sourceChannel: params.monitor.sourceChannel || 'manual',
    notes: (params.monitor.notes || '').slice(0, 1500),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await setDoc(doc(db, 'order_monitors', safeId), payload);
    return {
      ...params.monitor,
      id: safeId,
      ownerId: String(payload.ownerId),
      contactPhoneKey: String(payload.contactPhoneKey),
      localTimeIL: nowIL,
      source: 'firestore',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function approveOrderMonitorInFirestore(
  monitor: OrderMonitorDoc,
): Promise<string> {
  const safeId = sanitizeId(monitor.id);
  const path = `order_monitors/${safeId}`;
  const approvedAtIL = formatIsraelClock(Date.now()).slice(0, 40);
  try {
    await updateDoc(
      doc(db, 'order_monitors', safeId),
      sanitizeFirestorePayload({
        status: 'approved_for_comax' as OrderMonitorStatus,
        approvedAtIL,
        updatedAt: serverTimestamp(),
      }),
    );
    return approvedAtIL;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function matchUnrecognizedItemInFirestore(params: {
  monitor: OrderMonitorDoc;
  itemId: string;
  sku: string;
  assignedName: string;
}): Promise<{
  verifiedItems: OrderVerifiedItem[];
  unrecognizedItems: OrderUnrecognizedItem[];
}> {
  const safeId = sanitizeId(params.monitor.id);
  const path = `order_monitors/${safeId}`;
  const nowIL = formatIsraelClock(Date.now());
  const cleanSku = params.sku.trim().slice(0, 48);
  const cleanName = params.assignedName.trim().slice(0, 160);

  let targetRaw: OrderUnrecognizedItem | null = null;
  const nextUnrecognized = params.monitor.unrecognizedItems.map((u) => {
    if (u.id !== params.itemId) return u;
    targetRaw = u;
    return {
      ...u,
      status: 'matched' as const,
      statusLabel: `שויך למק״ט ${cleanSku}`,
      assignedSku: cleanSku,
      assignedName: cleanName || u.rawText,
      matchedAtIL: nowIL,
    };
  });

  const nextVerified = [...params.monitor.verifiedItems];
  if (targetRaw) {
    const matchedItem = targetRaw as OrderUnrecognizedItem;
    const alreadyExists = nextVerified.some(
      (v) => v.sku === cleanSku && v.rawText === matchedItem.rawText,
    );
    if (!alreadyExists) {
      nextVerified.push({
        id: `vi_match_${Date.now().toString(36)}`,
        sku: cleanSku,
        name: cleanName || matchedItem.rawText,
        quantity: matchedItem.requestedQty,
        unit: matchedItem.requestedUnit || 'יחידה',
        rawText: matchedItem.rawText,
        source: 'manual_match',
      });
    }
  }

  const clampedVerified = clampVerifiedItems(nextVerified);
  const clampedUnrecognized = clampUnrecognizedItems(nextUnrecognized);

  try {
    await updateDoc(
      doc(db, 'order_monitors', safeId),
      sanitizeFirestorePayload({
        verifiedItems: clampedVerified,
        unrecognizedItems: clampedUnrecognized,
        updatedAt: serverTimestamp(),
      }),
    );
    return {
      verifiedItems: clampedVerified,
      unrecognizedItems: clampedUnrecognized,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function recordComaxOrderInFirestore(params: {
  monitor: OrderMonitorDoc;
  comaxOrderNumber: string;
  targetSite?: string;
  unloadingType?: string;
}): Promise<string> {
  const safeId = sanitizeId(params.monitor.id);
  const path = `order_monitors/${safeId}`;
  const nowIL = formatIsraelClock(Date.now()).slice(0, 40);
  const cleanOrderNo = params.comaxOrderNumber.trim().slice(0, 32);

  // Close all open unrecognized items associated with this order monitor upon Comax entry
  const closedUnrecognized = clampUnrecognizedItems(
    (params.monitor.unrecognizedItems || []).map((u) =>
      u.status === 'matched'
        ? u
        : {
            ...u,
            status: 'matched' as const,
            statusLabel: `נסגר עם קומקס #${cleanOrderNo}`,
            assignedSku: u.assignedSku || `COMAX-${cleanOrderNo}`,
            assignedName: u.assignedName || u.rawText,
            matchedAtIL: nowIL,
          },
    ),
  );

  try {
    await updateDoc(
      doc(db, 'order_monitors', safeId),
      sanitizeFirestorePayload({
        status: 'comax_recorded' as OrderMonitorStatus,
        comaxOrderNumber: cleanOrderNo,
        approvedAtIL: (params.monitor.approvedAtIL || nowIL).slice(0, 40),
        comaxRecordedAtIL: nowIL,
        unrecognizedItems: closedUnrecognized,
        inquiryOpened: false,
        inHistory: true,
        ...(params.targetSite && !params.monitor.targetSite
          ? {targetSite: params.targetSite.slice(0, 240)}
          : {}),
        ...(params.unloadingType && !params.monitor.unloadingType
          ? {unloadingType: params.unloadingType.slice(0, 64)}
          : {}),
        updatedAt: serverTimestamp(),
      }),
    );
    return nowIL;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function markOrderMonitorInquiryInFirestore(
  monitorId: string,
): Promise<void> {
  const safeId = sanitizeId(monitorId);
  const path = `order_monitors/${safeId}`;
  try {
    await updateDoc(
      doc(db, 'order_monitors', safeId),
      sanitizeFirestorePayload({
        inquiryOpened: true,
        updatedAt: serverTimestamp(),
      }),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
