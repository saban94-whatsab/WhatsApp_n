# Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. Every document in `/conversations/{conversationId}` must be owned by an authenticated, email-verified user (`ownerId == request.auth.uid`), with `createdAt == request.time` on creation and immutable `ownerId` and `createdAt` on updates.
2. Every message in `/conversations/{conversationId}/messages/{messageId}` must belong to an existing parent conversation owned by the caller (`get(...)` Master Gate), match `conversationId` in path, and match `ownerId == request.auth.uid`.
3. Every delivery log in `/conversations/{conversationId}/logs/{logId}` must belong to an existing parent conversation owned by the caller (`get(...)` Master Gate), match `conversationId` in path, and match `ownerId == request.auth.uid`.
4. All phone numbers (PII) reside inside `/conversations/{conversationId}` and are strictly readable only by the document owner or verified bootstrapped admin (`saban94.ituran@gmail.com`).
5. Every `allow list` rule explicitly enforces `resource.data.ownerId == request.auth.uid || isAdmin()`.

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
