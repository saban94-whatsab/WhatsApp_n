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

  // שמירת תור שיחה (הודעה + תגובה + וקטור סמנטי + מטא-דאטה)
  async saveConversation({
    chatId,
    senderName = '',
    role = 'user',
    text = '',
    replyText = '',
    category = 'business',
    metadata = {}
  }) {
    await this.init();

    const combinedText = [senderName, text, replyText].filter(Boolean).join('\n').trim();
    if (!combinedText) return null;

    const vector = await computeSemanticVector(combinedText, { apiKey: this.apiKey });
    const localVector = vector.length === VECTOR_DIM ? vector : buildLocalSemanticVector(combinedText, VECTOR_DIM);

    const record = {
      id: `conv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      timestamp: new Date().toISOString(),
      chatId: String(chatId || '').trim(),
      senderName: String(senderName || '').trim(),
      role: String(role || 'user'),
      category: String(category || 'business'),
      text: String(text || '').trim(),
      replyText: String(replyText || '').trim(),
      combinedText,
      vector,
      localVector,
      vectorDim: vector.length,
      metadata: metadata && typeof metadata === 'object' ? metadata : {}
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
// הרצה ישירה משורת הפקודה (CLI) לחיפוש סמנטי מיידי
// דוגמה: node semantic_conversation_memory.mjs "איך אדל מרגישה ומה עשו היום"
// ==============================================================================
const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(currentFile)) {
  const query = process.argv.slice(2).join(' ').trim();
  const store = new SemanticConversationStore();

  (async () => {
    await store.init();
    if (!query) {
      console.log(`ℹ️ נטענו ${store.records.length} שיחות מהמאגר: ${store.storePath}`);
      console.log('💡 שימוש: node semantic_conversation_memory.mjs "איך אדל מרגישה ומה עשו היום"');
      return;
    }

    const results = await store.searchSemantic(query, { topK: 5, minScore: 0.1 });
    console.log(`\n🔍 תוצאות חיפוש סמנטי עבור: "${query}" (מתוך ${store.records.length} רשומות)\n`);
    if (results.length === 0) {
      console.log('לא נמצאו שיחות תואמות מעל סף הדמיון.');
      return;
    }

    for (const [idx, hit] of results.entries()) {
      const pct = Math.round(hit.score * 100);
      console.log(`${idx + 1}. [${pct}% התאמה | ${hit.category}] ${hit.senderName || hit.chatId} (${hit.timestamp})`);
      if (hit.text) console.log(`   💬 הודעה: ${hit.text}`);
      if (hit.replyText) console.log(`   🤖 תגובה: ${hit.replyText}`);
    }
  })().catch((err) => {
    console.error('❌ שגיאה בחיפוש סמנטי:', err?.message || err);
    process.exitCode = 1;
  });
}
