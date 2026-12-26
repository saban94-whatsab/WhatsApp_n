import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {
  buildJulieDeterministicReply,
  getJulieCustodySnapshot,
  JULIE_CANONICAL_PHONE_ID,
  JULIE_LID_JID_ID,
  JULIE_LID_KEY_ID,
} from '../src/core/julie-custody-policy.ts';
import { buildSystemPrompt } from '../src/brain/system-prompt.ts';
import { bootstrapServer } from '../src/app/bootstrap.ts';
import { loadServerConfig } from '../src/app/config.ts';

const BUSINESS_FORBIDDEN_RE = /קומקס|קטלוג|מנוף|פריקה|חומרי\s*בניין|תפריט\s*עסקי|כפתור.*הזמנ|הזמן\s*עכשיו/;
const HOUR_RE = /\b\d{1,2}:\d{2}\b/;

// Fixed Israel-aligned dates (2026-10 / 2026-11):
const MON_REGULAR = new Date('2026-11-02T14:00:00Z'); // Monday 16:00 IST
const FRI_W1 = new Date('2026-11-06T09:00:00Z');      // 1st Friday of Nov 2026
const FRI_W2 = new Date('2026-11-13T12:00:00Z');      // 2nd Friday of Nov 2026
const SAT_AFTER_W2 = new Date('2026-11-14T12:00:00Z');
const FRI_W3 = new Date('2026-11-20T09:00:00Z');      // 3rd Friday of Nov 2026
const FRI_W4 = new Date('2026-11-27T12:00:00Z');      // 4th Friday of Nov 2026
const SAT_AFTER_W4 = new Date('2026-11-28T12:00:00Z');
const FRI_W5 = new Date('2026-10-30T10:00:00Z');      // 5th Friday of Oct 2026
const SAT_AFTER_W5 = new Date('2026-10-31T10:00:00Z');

export async function runJulieCustodyRulingTests(): Promise<void> {
  // 1. Regular Monday -> 19:00 return, NO invented pickup start hour (15:00)
  const monReturn = buildJulieDeterministicReply({ text: 'מתי הילדים חוזרים היום?', date: MON_REGULAR });
  assert.equal(monReturn.status, 'OK');
  assert.equal(monReturn.requiresRamiHandoff, false);
  assert.ok(monReturn.reply.includes('19:00'), `Expected 19:00 in Monday reply: ${monReturn.reply}`);
  assert.ok(!monReturn.reply.includes('15:00'), `Must not invent 15:00 pickup hour: ${monReturn.reply}`);
  assert.equal(monReturn.snapshot.pickupStartTime, null);

  const monPickup = buildJulieDeterministicReply({ text: 'מתי האיסוף ביום שני?', date: MON_REGULAR });
  assert.ok(monPickup.reply.includes('אחרי סיום הלימודים'));
  assert.ok(monPickup.reply.includes('19:00'));
  assert.ok(!monPickup.reply.includes('15:00'), `Must not invent 15:00 pickup hour: ${monPickup.reply}`);

  // 2. Friday Week 1/3 -> 20:30; Friday Week 2/4 & Sat after Wk 2/4 -> Saturday 18:30
  for (const fri of [FRI_W1, FRI_W3]) {
    const res = buildJulieDeterministicReply({ text: 'מתי הילדים חוזרים?', date: fri });
    assert.equal(res.snapshot.status, 'friday_week_1_3');
    assert.ok(res.reply.includes('20:30'), `Expected 20:30 for ${fri.toISOString()}: ${res.reply}`);
    assert.equal(res.requiresRamiHandoff, false);
  }
  for (const fri of [FRI_W2, FRI_W4]) {
    const res = buildJulieDeterministicReply({ text: 'מתי הילדים חוזרים?', date: fri });
    assert.equal(res.snapshot.status, 'friday_week_2_4');
    assert.ok(res.reply.includes('שבת') && res.reply.includes('18:30'), `Expected שבת 18:30 for ${fri.toISOString()}: ${res.reply}`);
    assert.ok(!res.reply.includes('19:00'), `Must not return old 19:00 on Fri W2/4: ${res.reply}`);
  }
  for (const sat of [SAT_AFTER_W2, SAT_AFTER_W4]) {
    const res = buildJulieDeterministicReply({ text: 'מתי הילדים חוזרים היום?', date: sat });
    assert.equal(res.snapshot.status, 'saturday_week_2_4');
    assert.ok(res.reply.includes('18:30'), `Expected 18:30 for ${sat.toISOString()}: ${res.reply}`);
    assert.ok(!res.reply.includes('19:00'), `Must not return old 19:00 on Sat after W2/4: ${res.reply}`);
  }

  // 3. Friday Week 5 (and Saturday after Wk 5) -> MANUAL_REVIEW, NO hour guessed
  for (const d of [FRI_W5, SAT_AFTER_W5]) {
    const res = buildJulieDeterministicReply({ text: 'מתי הילדים חוזרים?', date: d });
    assert.equal(res.status, 'MANUAL_REVIEW');
    assert.equal(res.snapshot.manualReview, true);
    assert.equal(res.requiresRamiHandoff, true);
    assert.ok(!HOUR_RE.test(res.reply), `Week 5 MANUAL_REVIEW must NOT mention any hour: ${res.reply}`);
  }

  // 4. Kids status -> exact calm short reply
  const statusRes = buildJulieDeterministicReply({ text: 'מה שלום הילדים?', date: MON_REGULAR });
  assert.equal(statusRes.status, 'OK');
  assert.equal(statusRes.reply, 'ניל ואדל בסדר, תודה. מסר מראמי.');

  // 5. No business menu, no financial/legal commitment, delay & holiday handoff to Rami
  const greeting = buildJulieDeterministicReply({ text: 'שלום', date: MON_REGULAR });
  assert.ok(!BUSINESS_FORBIDDEN_RE.test(greeting.reply));

  const delayRes = buildJulieDeterministicReply({ text: 'אני מאחר ב-20 דקות בגלל פקק', date: MON_REGULAR });
  assert.equal(delayRes.status, 'HANDOFF');
  assert.equal(delayRes.requiresRamiHandoff, true);
  assert.ok(!HOUR_RE.test(delayRes.reply), 'Delay reply must not promise a new hour');
  assert.ok(!BUSINESS_FORBIDDEN_RE.test(delayRes.reply));

  const legalRes = buildJulieDeterministicReply({ text: 'מה לגבי מזונות ותשלום החודש? עורך הדין שלי שואל', date: FRI_W1 });
  assert.equal(legalRes.status, 'HANDOFF');
  assert.equal(legalRes.requiresRamiHandoff, true);
  assert.ok(!/\d/.test(legalRes.reply), 'Financial/legal reply must not commit any amount/date');
  assert.ok(!BUSINESS_FORBIDDEN_RE.test(legalRes.reply));

  const holidayRes = buildJulieDeterministicReply({ text: 'מה לגבי טיסה בחג?', date: MON_REGULAR });
  assert.equal(holidayRes.status, 'HANDOFF');
  assert.equal(holidayRes.requiresRamiHandoff, true);

  // Verify system prompt reflects Ruling 3122/2025 without stale 15:00/שבת 19:00
  const monPrompt = buildSystemPrompt({
    circle: 'family',
    contactDoc: {
      ownerId: 'default_owner',
      phoneKey: JULIE_CANONICAL_PHONE_ID,
      rawIdentifiers: [JULIE_CANONICAL_PHONE_ID, JULIE_LID_JID_ID],
      identity: {
        phoneKey: JULIE_CANONICAL_PHONE_ID,
        rawIdentifiers: [JULIE_CANONICAL_PHONE_ID, JULIE_LID_JID_ID],
        displayName: 'Julie',
        role: 'family',
        tier: 'FAMILY_CORE',
        isMom: false,
        isFriend: false,
        isHarel: false,
        isPersonalOnly: true,
      },
      business_context: { customerNo: '', companyName: '', sites: [], defaultUnloading: '', preferredBranch: '', openOrdersSummary: '', lastOrderAt: '' },
      personal_context: { relationshipNotes: '', preferences: '', toneRules: '', lastPersonalNoteAt: '' },
      conversation_state: { stage: 'PERSONAL', lastIntent: '', sharedLocation: null, lastSeenAt: '', messageCount: 0, muted: false },
      recent_turns: [],
      createdAt: '',
      updatedAt: '',
    },
    memories: [],
    now: FRI_W5,
  });
  assert.ok(monPrompt.includes('3122/2025'));
  assert.ok(monPrompt.includes('MANUAL_REVIEW'));
  assert.ok(!monPrompt.includes('שבת 19:00'));

  // 6. Both Julie memory records in server/data/contact_memory.json
  const memoryPath = path.resolve(process.cwd(), 'server', 'data', 'contact_memory.json');
  const rawMemory = await fs.readFile(memoryPath, 'utf8');
  const parsedMemory = JSON.parse(rawMemory) as { contacts: Record<string, any> };
  for (const key of [JULIE_CANONICAL_PHONE_ID, JULIE_LID_KEY_ID]) {
    const rec = parsedMemory.contacts[key];
    assert.ok(rec, `Missing Julie memory record for ${key}`);
    assert.equal(rec.identity.role, 'family');
    assert.equal(rec.identity.isPersonalOnly, true);
    assert.equal(rec.business_context.customerNo, '');
    assert.ok(rec.personal_context.relationshipNotes.includes('3122/2025'));
    assert.ok(rec.personal_context.relationshipNotes.includes('19:00'));
    assert.ok(rec.personal_context.relationshipNotes.includes('18:30'));
    assert.ok(rec.personal_context.relationshipNotes.includes('MANUAL_REVIEW'));
    assert.ok(!rec.personal_context.relationshipNotes.includes('שני 15:00'));
    assert.ok(!rec.personal_context.relationshipNotes.includes('שבת 19:00'));
  }

  // 7. End-to-end orchestrator check (phone + LID) + private handoff inquiry creation
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'noa-julie-ruling-'));
  const config = {
    ...loadServerConfig(),
    dataDir: tmpDir,
    adminSecret: 'test-julie-secret',
    ownerPhone: '972508860870',
    geminiApiKey: '',
    anthropicApiKey: '',
  };
  const booted = await bootstrapServer(config);
  try {
    const orchPhone = await booted.engine.orchestrator.handleMessage({
      requestId: 'julie-mon-1',
      phone: JULIE_CANONICAL_PHONE_ID,
      text: 'מתי הילדים חוזרים?',
      now: MON_REGULAR,
    });
    assert.equal(orchPhone.circle, 'family');
    assert.ok(orchPhone.reply.includes('19:00'));
    assert.ok(!orchPhone.reply.includes('15:00'));

    const orchLidW5 = await booted.engine.orchestrator.handleMessage({
      requestId: 'julie-lid-w5',
      phone: JULIE_LID_JID_ID,
      text: 'מתי הילדים חוזרים?',
      now: FRI_W5,
    });
    assert.equal(orchLidW5.circle, 'family');
    assert.equal(orchLidW5.reason, 'MANUAL_REVIEW');
    assert.ok(!HOUR_RE.test(orchLidW5.reply));

    const openInqs = booted.engine.monitors.listInquiries(true);
    const w5Inq = openInqs.find((i) => i.reason === 'julie_friday_week_5_manual_review');
    assert.ok(w5Inq, 'Expected MANUAL_REVIEW inquiry for Rami on Friday Week 5');
    assert.equal(w5Inq.privateForRami, true);

    // Ensure snapshot helper exported and matches
    assert.equal(getJulieCustodySnapshot(FRI_W5).status, 'MANUAL_REVIEW');
  } finally {
    await booted.stop();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }

  // 8. Standalone noa_server_v2_secure_bridge.mjs parity test via VM
  const standalonePath = path.resolve(process.cwd(), 'noa_server_v2_secure_bridge.mjs');
  const standaloneSrc = await fs.readFile(standalonePath, 'utf8');
  assert.ok(!standaloneSrc.includes('אוסף מהגן ב-15:00'), 'Stale Monday 15:00 must be removed from standalone server');
  assert.ok(!standaloneSrc.includes('שבת 19:00'), 'Stale Saturday 19:00 must be removed from standalone server');
  assert.ok(standaloneSrc.includes('3122/2025'), 'Ruling 3122/2025 must exist in standalone server');
  assert.ok(standaloneSrc.includes("writeJsonAtomic(contactFilePath('lid_' + JULIE_LID_DIGITS)"), 'Standalone reconcile must update LID file on disk');

  const startMarker = 'function getJulieFridayIndexInMonthServer(';
  const endMarker = 'function stripInvisibleDirectionMarksServer(';
  const startIdx = standaloneSrc.indexOf(startMarker);
  const endIdx = standaloneSrc.indexOf(endMarker);
  assert.ok(startIdx > 0 && endIdx > startIdx, 'Could not locate Julie custody helpers in standalone server');
  const snippet = standaloneSrc.slice(startIdx, endIdx);
  const sandbox = { Intl, Date, Math, Number, String, Object };
  vm.createContext(sandbox);
  vm.runInContext(
    `${snippet}\nglobalThis.__out = { getJulieCustodyServerSnapshot, buildJulieDeterministicReplyServer };`,
    sandbox,
  );
  const out = (sandbox as any).__out;

  const sMon = out.buildJulieDeterministicReplyServer('מתי הילדים חוזרים?', MON_REGULAR);
  assert.ok(sMon.reply.includes('19:00') && !sMon.reply.includes('15:00'));

  const sW1 = out.buildJulieDeterministicReplyServer('מתי הילדים חוזרים?', FRI_W1);
  assert.ok(sW1.reply.includes('20:30'));

  const sW2 = out.buildJulieDeterministicReplyServer('מתי הילדים חוזרים?', FRI_W2);
  assert.ok(sW2.reply.includes('שבת') && sW2.reply.includes('18:30'));

  const sSat4 = out.buildJulieDeterministicReplyServer('מתי הילדים חוזרים?', SAT_AFTER_W4);
  assert.ok(sSat4.reply.includes('18:30'));

  const sW5 = out.buildJulieDeterministicReplyServer('מתי הילדים חוזרים?', FRI_W5);
  assert.equal(sW5.status, 'MANUAL_REVIEW');
  assert.ok(!HOUR_RE.test(sW5.reply));

  const sKids = out.buildJulieDeterministicReplyServer('מה שלום הילדים?', MON_REGULAR);
  assert.equal(sKids.reply, 'ניל ואדל בסדר, תודה. מסר מראמי.');

  const sLegal = out.buildJulieDeterministicReplyServer('מה לגבי מזונות?', FRI_W2);
  assert.equal(sLegal.status, 'HANDOFF');
  assert.equal(sLegal.requiresRamiHandoff, true);

  console.log('JULIE_CUSTODY_RULING_TESTS_PASSED');
}
