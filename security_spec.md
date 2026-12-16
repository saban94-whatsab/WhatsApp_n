# Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. Every document in `/conversations/{conversationId}` must be owned by an authenticated, email-verified user (`ownerId == request.auth.uid`), with `createdAt == request.time` on creation and immutable `ownerId` and `createdAt` on updates.
2. Every message in `/conversations/{conversationId}/messages/{messageId}` must belong to an existing parent conversation owned by the caller (`get(...)` Master Gate), match `conversationId` in path, and match `ownerId == request.auth.uid`.
3. Every delivery log in `/conversations/{conversationId}/logs/{logId}` must belong to an existing parent conversation owned by the caller (`get(...)` Master Gate), match `conversationId` in path, and match `ownerId == request.auth.uid`.
4. All phone numbers (PII) reside inside `/conversations/{conversationId}` and are strictly readable only by the document owner or verified bootstrapped admin (`saban94.ituran@gmail.com`).
5. Every `allow list` rule explicitly enforces `resource.data.ownerId == request.auth.uid || isAdmin()`.
6. Every knowledge item in `/whatsapp_contacts/{phoneKey}/knowledge_items/{itemId}` enforces the Master Gate on parent `/whatsapp_contacts/{phoneKey}` (`exists(...)` + ownerId match) and validates `contactPhoneKey == phoneKey`.
7. Every simulator run in `/noa_simulator_runs/{runId}` is owned by `request.auth.uid`, validates `confidence` (0..100) and `scope` (`business`/`personal`), and only allows updating `savedAsRule` + `updatedAt` by owner (or full admin access).
8. Every order monitor in `/order_monitors/{monitorId}` is owned by `request.auth.uid`, enforces strict `hasAll`/`hasOnly` keys, validates normalized `contactPhoneKey` and status transitions (`pending_rami_approval`, `approved_for_comax`, `comax_recorded`, `rejected`), bounds `verifiedItems` and `unrecognizedItems` lists (<= 50 maps each), and locks finalized `comax_recorded` records against non-admin state tampering.
9. Every `/whatsapp_contacts/{phoneKey}` document enforces `isValidContactIdentity`, bounding optional `identity.avatarUrl` to `string` `<= 1024` chars matching `^https?://.*`, `^/.*`, or `''`.
10. Every `/order_monitors/{monitorId}` document optionally records `sourceGroupId` (`<= 128`), `sourceGroupName` (`<= 160`), `intakeType` (`'order'` | `'inquiry'`), and `intakeTypeReason` (`<= 240`), rejecting unknown enums or oversized strings.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read on `/conversations/conv_1` -> DENIED (catch-all & auth gate).
2. Authenticated read with `email_verified: false` -> DENIED.
3. Authenticated user A listing `/conversations` without `where('ownerId', '==', uid)` -> DENIED.
4. Authenticated user A reading user B's conversation (PII phone leak attempt) -> DENIED.
5. Create `/conversations/conv_1` with `ownerId: 'other_uid'` (Identity Spoofing) -> DENIED.
6. Create `/conversations/conv_1` with extra ghost field `isAdminApproved: true` (Shadow Field) -> DENIED by `hasOnly()`.
7. Create `/conversations/invalid id!` with invalid document ID characters or >128 chars (ID Poisoning) -> DENIED by `isValidId()`.
8. Create `/conversations/conv_1` with `phone: 'not-a-phone'` -> DENIED by regex `^\\+?[0-9]{8,16}$`.
9. Create `/conversations/conv_1` with client-forged `createdAt` != `request.time` -> DENIED.
10. Update `/conversations/conv_1` changing `ownerId` or `createdAt` (Immortal Field tampering) -> DENIED.
11. Update `/conversations/conv_1` with ghost field or invalid `status: 'hacked'` -> DENIED by `isValidConversation()` & `affectedKeys().hasOnly()`.
12. Create `/conversations/conv_1/messages/msg_1` where `conv_1` does not exist or belongs to another owner -> DENIED by Master Gate `get()`.
13. Create `/whatsapp_contacts/972501234567/knowledge_items/k_1` where parent contact is missing or owned by another user -> DENIED by Master Gate `isContactOwner()`.
14. Create `/whatsapp_contacts/972501234567/knowledge_items/k_1` with mismatched `contactPhoneKey` -> DENIED by `data.contactPhoneKey == phoneKey`.
15. Create `/noa_simulator_runs/run_1` with `confidence: 150` or forged `createdAt` -> DENIED by range + timestamp validation.
16. Update `/noa_simulator_runs/run_1` changing `question` or `answer` as non-admin -> DENIED by `affectedKeys().hasOnly(['savedAsRule', 'updatedAt'])`.
17. Create `/order_monitors/mon_1` with `verifiedItems` containing > 50 items or non-map element or forged `status: 'free_order'` -> DENIED by `isValidOrderMonitor()`.
18. Non-admin update to finalized `status: 'comax_recorded'` order trying to overwrite `comaxOrderNumber` or `ownerId` -> DENIED by terminal state guard & `affectedKeys().hasOnly()`.
19. Update `/whatsapp_contacts/972501234567` setting `identity.avatarUrl: 'javascript:alert(1)'` or > 1024 chars -> DENIED by `isValidContactIdentity()`.
20. Create `/order_monitors/mon_2` with `intakeType: 'spam'` or `sourceGroupId` > 128 chars -> DENIED by `isValidOrderMonitor()`.
