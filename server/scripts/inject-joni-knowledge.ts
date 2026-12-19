import crypto from 'node:crypto';
import type http from 'node:http';
import { bootstrapServer } from '../src/app/bootstrap.ts';
import { loadServerConfig } from '../src/app/config.ts';

const SCOPE_LABEL = 'business ח.סבן חומרי בנין 1994 בעמ';
const BUSINESS_NAMESPACE_KEY = 'biz_h_saban_1994';
const SOURCE_TAG = 'joni_group_learning_2026_06_04_to_08_31';

interface JoniRulePayload {
  ruleId: string;
  title: string;
  content: string;
  tags: string[];
  metadata: Record<string, unknown>;
}

const JONI_RULES: JoniRulePayload[] = [
  {
    ruleId: 'joni.norm.slang.activator_juice',
    title: 'מיפוי סלנג: "המיץ שלו"',
    content: 'כינוי שטח "המיץ שלו" ממופה לרכיב B / אקטיבטור תואם למוצר הבסיס בהזמנה. ללא ניחוש מק"ט עצמאי — אם מוצר הבסיס אינו ברור יש לסמן "❌ לא נמצא" ולהעביר לבדיקת ראמי.',
    tags: ['joni', 'normalization', 'slang'],
    metadata: { verifiedSku: null, reviewStatus: 'requires_base_product_match', period: '2026-06-04..2026-08-31', messageCount: 1136 },
  },
  {
    ruleId: 'joni.norm.slang.ritzufit',
    title: 'מיפוי סלנג: "ריצופית"',
    content: 'כינוי שטח "ריצופית" ממופה לפריט המילון המאומת: ריצופית אפור 181 25 ק"ג כרמית (מק"ט מאומת: 15181, יחידה: שק, פקדון לפי מילון: משטח סבן 60060).',
    tags: ['joni', 'normalization', 'slang', 'verified_sku'],
    metadata: { verifiedSku: '15181', depositSku: '60060', sourceRef: 'src/services/orderMonitoringService.ts' },
  },
  {
    ruleId: 'joni.norm.slang.rockbond',
    title: 'מיפוי סלנג: "רוקבונד"',
    content: 'כינוי שטח "רוקבונד" ממופה לפריט המילון המאומת: רוקבונד 28 ק"ג (מק"ט מאומת: 15090, יחידה: דלי, ללא פיקדון).',
    tags: ['joni', 'normalization', 'slang', 'verified_sku'],
    metadata: { verifiedSku: '15090', depositSku: null, sourceRef: 'src/services/orderMonitoringService.ts' },
  },
  {
    ruleId: 'joni.norm.slang.mapei_grout',
    title: 'מיפוי סלנג: "רובה מפאי" (ללא מק"ט מאומת)',
    content: 'כינוי שטח "רובה מפאי" — חסר מק"ט מאומת במילון הלוגיסטי הנוכחי. אסור לנחש מק"ט; יש לסמן "❌ לא נמצא" ולהעביר לאימות מק"ט/גוון מול ראמי.',
    tags: ['joni', 'normalization', 'slang', 'needs_sku_verification'],
    metadata: { verifiedSku: null, status: '❌ לא נמצא', requiresRamiReview: true },
  },
  {
    ruleId: 'joni.norm.slang.acrylic_cove',
    title: 'מיפוי סלנג: "קובה אקרילית" (ללא מק"ט מאומת)',
    content: 'כינוי שטח "קובה אקרילית" — חסר מק"ט מאומת במילון הלוגיסטי הנוכחי. אסור לנחש מק"ט; יש לסמן "❌ לא נמצא" ולהעביר לאימות מק"ט מול ראמי.',
    tags: ['joni', 'normalization', 'slang', 'needs_sku_verification'],
    metadata: { verifiedSku: null, status: '❌ לא נמצא', requiresRamiReview: true },
  },
  {
    ruleId: 'joni.norm.slang.masterfix_186',
    title: 'מיפוי סלנג: "מסטר פיקס 186" (ללא מק"ט מאומת)',
    content: 'כינוי שטח "מסטר פיקס 186" — חסר מק"ט מאומת במילון הלוגיסטי הנוכחי. אסור לנחש מק"ט; יש לסמן "❌ לא נמצא" ולהעביר לאימות מק"ט מול ראמי.',
    tags: ['joni', 'normalization', 'slang', 'needs_sku_verification'],
    metadata: { verifiedSku: null, status: '❌ לא נמצא', requiresRamiReview: true },
  },
  {
    ruleId: 'joni.norm.slang.spacer_2mm',
    title: 'מיפוי סלנג ומגבלת מידה: "ספייסר צלב 2 ממ"',
    content: 'כינוי שטח "ספייסר צלב 2 ממ" — חסר מק"ט מאומת במילון הלוגיסטי הנוכחי (לסמן "❌ לא נמצא"). איסור מוחלט: אסור להחליף במידה אחרת ללא אישור מפורש של ראמי (needs_approval).',
    tags: ['joni', 'normalization', 'slang', 'size_lock', 'needs_sku_verification'],
    metadata: { verifiedSku: null, status: '❌ לא נמצא', forbidsSizeSubstitutionWithoutApproval: true, requiresRamiReview: true },
  },
  {
    ruleId: 'joni.norm.order_action.append_vs_new',
    title: 'הפרדת הזמנה חדשה מול "להוסיף/לעדכן"',
    content: 'יש להבחין בין הודעת הזמנה חדשה (orderAction=new) לבין הודעות "להוסיף/תוסיף/לעדכן" (orderAction=append_update) ולקשור הודעת הוספה/עדכון להזמנה הפעילה של אותו לקוח/אתר.',
    tags: ['joni', 'normalization', 'order_action'],
    metadata: { actions: ['new', 'append_update'] },
  },
  {
    ruleId: 'joni.norm.unverified_marker',
    title: 'כלל "❌ לא נמצא" לפריטים לא מאומתים',
    content: 'כל פריט שאינו מאומת במילון הלוגיסטי יסומן במפורש "❌ לא נמצא" ויועבר לבדיקת ראמי. אסור לנחש מק"ט, מידה או כמות.',
    tags: ['joni', 'normalization', 'no_guessing'],
    metadata: { marker: '❌ לא נמצא' },
  },
  {
    ruleId: 'joni.identity.delegation_and_account_note',
    title: 'זהות קאנונית, האצלה (delegatedBy) והפרדת חשבון/אתר (accountNote)',
    content: 'יש לאמת מזהה קאנוני ומספר טלפון בפורמט +972, ולתעד delegatedBy כאשר לקוח מציין מזמין חלופי מאושר (כגון "אבא / אבי"), ו-accountNote עבור שיוך פרויקט/חשבון שונה.',
    tags: ['joni', 'identity', 'delegation'],
    metadata: { fields: ['delegatedBy', 'accountNote'], phoneFormat: '+972' },
  },
  {
    ruleId: 'joni.identity.no_comax_overwrite',
    title: 'איסור דריסת לקוח קומקס קיים ללא אישור ראמי',
    content: 'אין לדרוס מספר לקוח קומקס (customerNo) קיים בכרטיס לקוח ללא אישור מפורש של ראמי (confirmCustomerOverwrite=true). במקרה של התנגשות יש לשמר את הקיים ולסמן לחריגה לבדיקת ראמי.',
    tags: ['joni', 'identity', 'comax_protection'],
    metadata: { protectExistingCustomerNo: true },
  },
  {
    ruleId: 'joni.deposits.dictionary_only',
    title: 'חישוב פקדונות (60002, 60004, 60006, 60060) מול המילון בלבד',
    content: 'חישוב פקדונות (60002, 60004, 60006, 60060) יבוצע אך ורק לפי סיווג מוצר מאומת במילון הלוגיסטי ולא לפי הופעת המילים "משטח/בלה" בטקסט חופשי. שים לב: מק"טים 60002, 60006 ו-60060 מאומתים בקוד; מק"ט 60004 דורש אימות הגדרה מול ראמי.',
    tags: ['joni', 'deposits', 'dictionary_only'],
    metadata: { depositSkus: ['60002', '60004', '60006', '60060'], verifiedInRepo: ['60002', '60006', '60060'], missingInRepo: ['60004'], requiresRamiReview: true },
  },
  {
    ruleId: 'joni.stock.substitution_needs_approval',
    title: 'חוסר מלאי ובקשת תחליף ("במקום") — סימון needs_approval',
    content: 'בעת חוסר מלאי או בקשת תחליף ("במקום") יש לסמן את ההזמנה בסטטוס needs_approval ולהעביר לאישור ראמי לפני כל עדכון הזמנה.',
    tags: ['joni', 'inventory', 'needs_approval'],
    metadata: { status: 'needs_approval', triggers: ['במקום', 'תחליף', 'חוסר מלאי', 'אזל'] },
  },
];

async function postRules(baseUrl: string, authSecret: string) {
  const results: Array<{ ruleId: string; status: number; action: string }> = [];
  for (const rule of JONI_RULES) {
    const res = await fetch(`${baseUrl}/api/knowledge/inject`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authSecret}`,
      },
      body: JSON.stringify({
        phoneKey: BUSINESS_NAMESPACE_KEY,
        scope: SCOPE_LABEL,
        category: 'business',
        ruleId: rule.ruleId,
        title: rule.title,
        content: rule.content,
        tags: rule.tags,
        source: SOURCE_TAG,
        metadata: rule.metadata,
      }),
    });
    const data = (await res.json()) as { ok: boolean; action?: string; error?: string };
    if (!res.ok || !data.ok) {
      throw new Error(`Rule ${rule.ruleId} failed: HTTP ${res.status} ${data.error || ''}`);
    }
    results.push({ ruleId: rule.ruleId, status: res.status, action: data.action || 'unknown' });
  }
  return results;
}

async function main() {
  const ephemeralSecret = process.env.NOA_SERVER_SECRET || `tmp_${crypto.randomBytes(16).toString('hex')}`;
  const config = loadServerConfig({
    port: 0,
    host: '127.0.0.1',
    serverSecret: ephemeralSecret,
    allowUnauthLoopbackDev: false,
    brainProvider: 'local',
  });

  const booted = await bootstrapServer(config);
  const server: http.Server = await booted.start();
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    await booted.stop();
    throw new Error('Failed to bind ephemeral loopback server');
  }
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const pass1 = await postRules(baseUrl, ephemeralSecret);
    const pass2 = await postRules(baseUrl, ephemeralSecret);

    const summarize = (list: Array<{ action: string }>) => ({
      inserted: list.filter((r) => r.action === 'inserted').length,
      updated: list.filter((r) => r.action === 'updated').length,
      skipped_duplicate: list.filter((r) => r.action === 'skipped_duplicate').length,
    });

    const exceptionsForRami = JONI_RULES.filter((r) => r.metadata.requiresRamiReview === true || r.metadata.reviewStatus).map((r) => ({
      ruleId: r.ruleId,
      title: r.title,
      reason: r.metadata.missingInRepo
        ? `missing deposit SKU in repo catalog: ${String(r.metadata.missingInRepo)}`
        : r.metadata.status === '❌ לא נמצא'
          ? 'missing verified Comax SKU in repo catalog (marked ❌ לא נמצא)'
          : String(r.metadata.reviewStatus),
    }));

    console.log(
      JSON.stringify(
        {
          ok: true,
          scope: SCOPE_LABEL,
          namespaceKey: BUSINESS_NAMESPACE_KEY,
          dataDir: config.dataDir,
          totalRules: JONI_RULES.length,
          pass1: summarize(pass1),
          pass2IdempotencyCheck: summarize(pass2),
          storedSemanticEntries: booted.engine.semanticMemory.count(),
          exceptionsForRami,
          transcriptNote: 'No raw JONI WhatsApp export file exists in the repository; rules injected from the provided user brief without inventing transcript rows or unverified SKUs.',
        },
        null,
        2,
      ),
    );
  } finally {
    await booted.stop();
  }
}

main().catch((err) => {
  console.error('INJECT_JONI_FAILED:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
