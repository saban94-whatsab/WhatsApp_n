import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_STORE_PATH = path.resolve(process.cwd(), 'data/memory/conversations_store.json');
const VECTOR_DIM = 256;

export function normalizeHebrewAndText(text = '') {
  return String(text)
    .toLowerCase()
    .replace(/[\u0591-\u05C7]/g, '') // הסרת ניקוד עברי
    .replace(/[^\u0590-\u05FF\u0600-\u06FFa-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hashTokenToIndex(token, dim = VECTOR_DIM) {
  let hash = 2166136261;
  for (let i = 0; i < token.length; i++) {
    hash ^= token.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash) % dim;
}

const BUSINESS_SIGNAL_PATTERNS = [
  /שק(?:ים)?|בל(?:ה|ות)|מלט|חול|סומסום|טוף|טיט|גבס|בלוק(?:ים)?|קלקר|פלט(?:ה|ות)|משטח/i,
  /פלסטומר|תרמוקיר|ad\s?\d{2,4}|איטום|רובה|פריימר|דבק|צבע|צינור|ברזל/i,
  /הובל(?:ה|ות)|מנוף|פריק(?:ה|ת)|משאית|סמיטריילר|סידור|הזמנ(?:ה|ות)|הצעת מחיר|מק[״"']?ט|חשבונית/i,
  /אתר\s*בני(?:יה|ה)|קבלן|ח\.?\s*סבן|החרש\s*10|התלמיד\s*6|מילון\s*לוגסטי|סניף|מחסן/i,
  /أسمنت|رمل|بلاط|غراء|شحن|ونش|موقع|طلب|كتالوج/i
];

const PERSONAL_SIGNAL_PATTERNS = [
  /אמא|אבא|משפח(?:ה|תי)|אדל|אחי(?:ים)?|אחותי|אשתי|בעלי|ילד(?:ה|ים|ות)/i,
  /מרגיש(?:ה)?|בריאות|רופא|תרופ(?:ה|ות)|מחל(?:ה|ות)|בבית|ארוח(?:ה|ת)\s*ערב|שבת\s*שלום/i,
  /חבר\s*שלי|אח\s*שלי|געגוע|אוהב(?:ת)?|נשמ(?:ה|תי)|יום\s*הולדת|חופש(?:ה)?|טיול/i
];

export function classifyConversationCategory({
  text = '',
  replyText = '',
  senderName = '',
  chatId = '',
  explicitCategory = 'auto',
  metadata = {}
} = {}) {
  const meta = metadata && typeof metadata === 'object' ? metadata : {};
  const combined = normalizeHebrewAndText([senderName, text, replyText].filter(Boolean).join(' '));

  const isHardPersonal = Boolean(
    meta.isMom ||
    meta.isFriend ||
    meta.personalOnly ||
    meta.role === 'family' ||
    meta.role === 'friend' ||
    explicitCategory === 'family' ||
    explicitCategory === 'friend'
  );

  let bizScore = 0;
  for (const rx of BUSINESS_SIGNAL_PATTERNS) {
    if (rx.test(combined)) bizScore += 1;
  }

  let personalScore = 0;
  for (const rx of PERSONAL_SIGNAL_PATTERNS) {
    if (rx.test(combined)) personalScore += 1;
  }

  let subCategory = 'business_general';
  if (/הזמנ|כמה שקים|תוסיף|להוסיף להזמנה|מזמין/i.test(combined)) {
    subCategory = 'business_order';
  } else if (/הובל|מנוף|פריק|כתובת|נ\.?צ|waze|מיקום|סידור|משאית/i.test(combined)) {
    subCategory = 'business_logistics';
  } else if (/מוצר|מק[״"']?ט|מפרט|פלסטומר|תרמוקיר|ad\s?\d+|מילון/i.test(combined)) {
    subCategory = 'business_product';
  }

  if (isHardPersonal) {
    return {
      category: 'personal',
      subCategory: meta.isMom ? 'personal_family' : 'personal_chat',
      confidence: 1,
      source: 'hard_personal_isolation'
    };
  }

  const normalizedExplicit = String(explicitCategory || '').trim().toLowerCase();
  if (normalizedExplicit === 'personal') {
    return {
      category: 'personal',
      subCategory: personalScore > 0 ? 'personal_family' : 'personal_chat',
      confidence: 0.95,
      source: 'explicit_personal'
    };
  }

  if (normalizedExplicit === 'business') {
    return {
      category: 'business',
      subCategory,
      confidence: 0.95,
      source: 'explicit_business'
    };
  }

  // סיווג אוטומטי מלא כאשר לא הועברה קטגוריה קשיחה (auto / unknown / empty)
  if (personalScore > bizScore) {
    return {
      category: 'personal',
      subCategory: /אמא|אבא|משפח|אדל|ילד/i.test(combined) ? 'personal_family' : 'personal_chat',
      confidence: Number(Math.min(0.98, 0.6 + personalScore * 0.15).toFixed(2)),
      source: 'auto_classifier'
    };
  }

  if (bizScore > 0) {
    return {
      category: 'business',
      subCategory,
      confidence: Number(Math.min(0.98, 0.6 + bizScore * 0.12).toFixed(2)),
      source: 'auto_classifier'
    };
  }

  const fallbackPersonal = String(chatId || '').includes('972523402355');
  return {
    category: fallbackPersonal ? 'personal' : 'business',
    subCategory: fallbackPersonal ? 'personal_family' : 'business_general',
    confidence: 0.5,
    source: 'auto_default'
  };
}

// יצירת וקטור סמנטי מקומי (מילים + תת-מחרוזות/n-grams להטיות בעברית)
export function buildLocalSemanticVector(text = '', dim = VECTOR_DIM) {
  const vec = new Array(dim).fill(0);
  const clean = normalizeHebrewAndText(text);
  if (!clean) return vec;

  const words = clean.split(' ').filter((w) => w.length > 1);
  for (const w of words) {
    const idx = hashTokenToIndex(`w:${w}`, dim);
    vec[idx] += 1.5;

    // 3-grams ו-4-grams תופסים שורשים והטיות (למשל "מרגישה" / "הרגשה" / "להרגיש")
    for (let i = 0; i <= w.length - 3; i++) {
      const gram3 = w.slice(i, i + 3);
      vec[hashTokenToIndex(`g3:${gram3}`, dim)] += 0.8;
    }
    for (let i = 0; i <= w.length - 4; i++) {
      const gram4 = w.slice(i, i + 4);
      vec[hashTokenToIndex(`g4:${gram4}`, dim)] += 1.0;
    }
  }

  // נרמול L2 לחישוב Cosine Similarity מדויק
  const norm = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0));
  if (norm > 0) {
    for (let i = 0; i < dim; i++) {
      vec[i] = Number((vec[i] / norm).toFixed(6));
    }
  }
  return vec;
}

// יצירת וקטור דרך Gemini Embedding API (עם fallback אוטומטי ומלא לוקטור מקומי)
export async function computeSemanticVector(text, { apiKey = process.env.GEMINI_API_KEY } = {}) {
  const clean = String(text || '').trim();
  if (!clean) return new Array(VECTOR_DIM).fill(0);

  if (apiKey) {
    const modelsToTry = ['gemini-embedding-001', 'text-embedding-004'];
    for (const model of modelsToTry) {
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: `models/${model}`,
              content: { parts: [{ text: clean.slice(0, 4000) }] }
            })
          }
        );
        if (res.ok) {
          const data = await res.json();
          const values = data?.embedding?.values;
          if (Array.isArray(values) && values.length > 0) {
            return values;
          }
        }
      } catch {
        // fallback שקט למודל הבא או לוקטור מקומי
      }
    }
  }

  return buildLocalSemanticVector(clean, VECTOR_DIM);
}

export function cosineSimilarity(vecA = [], vecB = []) {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length === 0 || vecA.length !== vecB.length) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dot += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function formatCompactSemanticLines(results = []) {
  return (results || []).map((hit, idx) => {
    const pct = Math.round(Number(hit.score || 0) * 100);
    const catBadge = hit.category === 'personal' ? 'אישי' : 'עסקי';
    const tsShort = hit.timestamp ? String(hit.timestamp).slice(0, 16).replace('T', ' ') : '';
    const msg = String(hit.text || '').replace(/\s+/g, ' ').trim().slice(0, 90);
    const rep = String(hit.replyText || '').replace(/\s+/g, ' ').trim().slice(0, 70);
    return `${idx + 1}. [${pct}%|${catBadge}] ${hit.senderName || hit.chatId} (${tsShort}): ${msg || rep}${msg && rep ? ` -> ${rep}` : ''}`;
  });
}

export class SemanticConversationStore {
  constructor({ storePath = DEFAULT_STORE_PATH, firestore = null, collectionName = 'noa_conversations_semantic', apiKey = process.env.GEMINI_API_KEY } = {}) {
    this.storePath = storePath;
    this.firestore = firestore;
    this.collectionName = collectionName;
    this.apiKey = apiKey;
    this.records = [];
    this.loaded = false;
  }

  async init() {
    if (this.loaded) return;
    try {
      const raw = await fs.readFile(this.storePath, 'utf8');
      const parsed = JSON.parse(raw);
      this.records = Array.isArray(parsed) ? parsed : [];
    } catch {
      this.records = [];
    }
    this.loaded = true;
  }

  async _persistToDisk() {
    await fs.mkdir(path.dirname(this.storePath), { recursive: true });
    const tmpPath = `${this.storePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(this.records, null, 2), 'utf8');
    await fs.rename(tmpPath, this.storePath);
  }

  // שמירת תור שיחה (הודעה + תגובה + וקטור סמנטי + סיווג קטגוריה אוטומטי)
  async saveConversation({
    chatId,
    senderName = '',
    role = 'user',
    text = '',
    replyText = '',
    category = 'auto',
    metadata = {}
  }) {
    await this.init();

    const combinedText = [senderName, text, replyText].filter(Boolean).join('\n').trim();
    if (!combinedText) return null;

    const classification = classifyConversationCategory({
      text,
      replyText,
      senderName,
      chatId,
      explicitCategory: category,
      metadata
    });

    const vector = await computeSemanticVector(combinedText, { apiKey: this.apiKey });
    const localVector = vector.length === VECTOR_DIM ? vector : buildLocalSemanticVector(combinedText, VECTOR_DIM);

    const record = {
      id: `conv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      timestamp: new Date().toISOString(),
      chatId: String(chatId || '').trim(),
      senderName: String(senderName || '').trim(),
      role: String(role || 'user'),
      category: classification.category,
      subCategory: classification.subCategory,
      text: String(text || '').trim(),
      replyText: String(replyText || '').trim(),
      combinedText,
      vector,
      localVector,
      vectorDim: vector.length,
      metadata: {
        ...(metadata && typeof metadata === 'object' ? metadata : {}),
        autoCategory: classification.category,
        subCategory: classification.subCategory,
        classificationConfidence: classification.confidence,
        classificationSource: classification.source
      }
    };

    this.records.push(record);
    // שמירה על עד 2,500 רשומות אחרונות לביצועים מהירים בזיכרון
    if (this.records.length > 2500) {
      this.records = this.records.slice(-2500);
    }

    await this._persistToDisk();

    if (this.firestore) {
      try {
        await this.firestore.collection(this.collectionName).doc(record.id).set(record);
      } catch (err) {
        console.warn('⚠️ [SemanticMemory] שמירה ל-Firestore נכשלה (הנתונים נשמרו מקומית):', err?.message || err);
      }
    }

    return record;
  }

  // חיפוש סמנטי בזמן אמת על בסיס משמעות, הקשר והטיות עברית
  async searchSemantic(queryText, { topK = 5, minScore = 0.12, chatId = null, category = null } = {}) {
    await this.init();
    const cleanQuery = String(queryText || '').trim();
    if (!cleanQuery) return [];

    const queryVec = await computeSemanticVector(cleanQuery, { apiKey: this.apiKey });
    const queryLocalVec = queryVec.length === VECTOR_DIM ? queryVec : buildLocalSemanticVector(cleanQuery, VECTOR_DIM);

    const scored = [];
    for (const item of this.records) {
      if (chatId && item.chatId !== chatId) continue;
      if (category && category !== 'all' && item.category !== category) continue;

      let score = 0;
      if (Array.isArray(item.vector) && item.vector.length === queryVec.length) {
        score = cosineSimilarity(queryVec, item.vector);
      } else {
        const itemLocalVec =
          Array.isArray(item.localVector) && item.localVector.length === VECTOR_DIM
            ? item.localVector
            : buildLocalSemanticVector(item.combinedText || `${item.senderName} ${item.text} ${item.replyText}`, VECTOR_DIM);
        score = cosineSimilarity(queryLocalVec, itemLocalVec);
      }

      if (score >= minScore) {
        scored.push({
          id: item.id,
          timestamp: item.timestamp,
          chatId: item.chatId,
          senderName: item.senderName,
          role: item.role,
          category: item.category,
          subCategory: item.subCategory || item.metadata?.subCategory || '',
          text: item.text,
          replyText: item.replyText,
          metadata: item.metadata || {},
          score: Number(score.toFixed(4))
        });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, Math.max(1, Number(topK) || 5));
  }
}

// ==============================================================================
// הרצה ישירה משורת הפקודה (CLI) לחיפוש סמנטי מיידי (תומך --compact)
// דוגמאות:
//   node semantic_conversation_memory.mjs "איך אדל מרגישה ומה עשו היום"
//   node semantic_conversation_memory.mjs --compact "איך אדל מרגישה ומה עשו היום"
// ==============================================================================
export function parseSemanticCliArgs(argv = []) {
  let compact = false;
  let category = null;
  let topK = 5;
  const queryParts = [];

  for (const arg of argv) {
    if (arg === '--compact' || arg === '-c') {
      compact = true;
    } else if (arg.startsWith('--category=')) {
      category = arg.slice('--category='.length).trim() || null;
    } else if (arg.startsWith('--cat=')) {
      category = arg.slice('--cat='.length).trim() || null;
    } else if (arg.startsWith('--top=')) {
      const n = Number(arg.slice('--top='.length));
      if (Number.isFinite(n) && n > 0) topK = Math.min(25, Math.floor(n));
    } else {
      queryParts.push(arg);
    }
  }

  return {
    compact,
    category,
    topK,
    query: queryParts.join(' ').trim()
  };
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(currentFile)) {
  const parsedArgs = parseSemanticCliArgs(process.argv.slice(2));
  const store = new SemanticConversationStore();

  (async () => {
    await store.init();
    if (!parsedArgs.query) {
      console.log(`ℹ️ נטענו ${store.records.length} שיחות מהמאגר: ${store.storePath}`);
      console.log('💡 שימוש: node semantic_conversation_memory.mjs [--compact] [--cat=personal|business] "איך אדל מרגישה ומה עשו היום"');
      return;
    }

    const results = await store.searchSemantic(parsedArgs.query, {
      topK: parsedArgs.topK,
      minScore: 0.1,
      category: parsedArgs.category
    });

    if (parsedArgs.compact) {
      if (results.length === 0) {
        console.log('אין תוצאות תואמות.');
        return;
      }
      for (const line of formatCompactSemanticLines(results)) {
        console.log(line);
      }
      return;
    }

    console.log(`\n🔍 תוצאות חיפוש סמנטי עבור: "${parsedArgs.query}" (מתוך ${store.records.length} רשומות)\n`);
    if (results.length === 0) {
      console.log('לא נמצאו שיחות תואמות מעל סף הדמיון.');
      return;
    }

    for (const [idx, hit] of results.entries()) {
      const pct = Math.round(hit.score * 100);
      const subTag = hit.subCategory ? `/${hit.subCategory}` : '';
      console.log(`${idx + 1}. [${pct}% התאמה | ${hit.category}${subTag}] ${hit.senderName || hit.chatId} (${hit.timestamp})`);
      if (hit.text) console.log(`   💬 הודעה: ${hit.text}`);
      if (hit.replyText) console.log(`   🤖 תגובה: ${hit.replyText}`);
    }
  })().catch((err) => {
    console.error('❌ שגיאה בחיפוש סמנטי:', err?.message || err);
    process.exitCode = 1;
  });
}
