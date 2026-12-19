import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import type { MemoryCategory, SemanticMemoryEntry, SemanticSearchResult } from '../types/index.ts';
import { readJsonFile, resolveSafePath, writeJsonAtomic } from './json-atomic.ts';

const LOCAL_DIM = 192;
const MAX_ENTRIES = 2500;

export function normalizeMultilingualText(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[\u0591-\u05C7]/g, '') // Hebrew niqqud
    .replace(/[\u064B-\u065F\u0670]/g, '') // Arabic diacritics
    .replace(/[״"'`׳]/g, '')
    .replace(/[إأآا]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hashTokenToIndex(token: string, dim = LOCAL_DIM): { idx: number; sign: number } {
  let h = 2166136261;
  for (let i = 0; i < token.length; i += 1) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const idx = Math.abs(h) % dim;
  const sign = (h & 1) === 0 ? 1 : -1;
  return { idx, sign };
}

function l2Normalize(vec: number[]): number[] {
  let normSq = 0;
  for (let i = 0; i < vec.length; i += 1) {
    normSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(normSq);
  if (!norm) return vec;
  return vec.map((v) => Number((v / norm).toFixed(6)));
}

export function computeLocalEmbedding(normalizedText: string): number[] {
  const vec = new Array<number>(LOCAL_DIM).fill(0);
  if (!normalizedText) return vec;

  const words = normalizedText.split(' ').filter(Boolean);
  for (const word of words) {
    const { idx, sign } = hashTokenToIndex(`w:${word}`);
    vec[idx] += sign * 2.0;

    // Character 3-grams improve Hebrew/Arabic morphological & typo matching.
    if (word.length >= 3) {
      for (let i = 0; i <= word.length - 3; i += 1) {
        const gram = word.slice(i, i + 3);
        const { idx: gIdx, sign: gSign } = hashTokenToIndex(`g:${gram}`);
        vec[gIdx] += gSign * 1.0;
      }
    }
  }
  return l2Normalize(vec);
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (!normA || !normB) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function lexicalOverlapBoost(queryNorm: string, targetNorm: string): number {
  const qWords = queryNorm.split(' ').filter((w) => w.length >= 2);
  if (!qWords.length || !targetNorm) return 0;
  let matched = 0;
  for (const word of qWords) {
    if (targetNorm.includes(word)) matched += 1;
  }
  return matched / qWords.length;
}

export interface SemanticStoreOptions {
  dataDir: string;
  geminiApiKey?: string;
  embeddingModel?: string;
}

interface PersistedSemanticStore {
  version: number;
  entries: SemanticMemoryEntry[];
}

export class SemanticMemoryStore {
  private readonly filePath: string;
  private readonly geminiApiKey: string;
  private readonly embeddingModel: string;
  private entries: SemanticMemoryEntry[] = [];
  private initialized = false;
  private aiClient: GoogleGenAI | null = null;

  constructor(options: SemanticStoreOptions) {
    this.filePath = resolveSafePath(options.dataDir, 'semantic_memory.json');
    this.geminiApiKey = String(options.geminiApiKey || '').trim();
    const candidateModel = String(options.embeddingModel || 'gemini-embedding-2').trim();
    this.embeddingModel = /^(gemini-embedding-001|text-embedding-004)/i.test(candidateModel)
      ? 'gemini-embedding-2'
      : candidateModel;
    if (this.geminiApiKey) {
      this.aiClient = new GoogleGenAI({
        apiKey: this.geminiApiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
    }
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    const loaded = await readJsonFile<PersistedSemanticStore>(this.filePath, { version: 2, entries: [] });
    const rawEntries = Array.isArray(loaded.entries) ? loaded.entries.slice(-MAX_ENTRIES) : [];
    let quarantinedAny = false;
    this.entries = rawEntries.map((entry) => {
      const cleanOwner = String(entry?.phoneKey || '').replace(/[^a-zA-Z0-9_@-]/g, '').trim();
      if (!cleanOwner && entry?.category !== 'system') {
        if (!entry.quarantined || !entry.legacyNoOwner) {
          quarantinedAny = true;
        }
        return {
          ...entry,
          phoneKey: '',
          quarantined: true,
          legacyNoOwner: true,
        };
      }
      return entry;
    });
    if (quarantinedAny) {
      // Persist quarantine flags WITHOUT deleting historical records.
      await this.flush();
    }
    this.initialized = true;
  }

  private async embed(normalizedText: string): Promise<{ vector: number[]; model: string }> {
    if (this.aiClient && normalizedText) {
      try {
        const res = await this.aiClient.models.embedContent({
          model: this.embeddingModel,
          contents: normalizedText,
        });
        const values = res.embeddings?.[0]?.values;
        if (Array.isArray(values) && values.length > 0) {
          return { vector: l2Normalize(values), model: this.embeddingModel };
        }
      } catch {
        // Fall back gracefully to local deterministic multilingual vector.
      }
    }
    return { vector: computeLocalEmbedding(normalizedText), model: 'local-ngram-v2' };
  }

  async saveWithStatus(input: {
    text: string;
    category?: MemoryCategory;
    phoneKey: string;
    chatId?: string;
    senderName?: string;
    role?: string;
    replyText?: string;
    tags?: string[];
    source?: string;
    ruleId?: string;
    scopeLabel?: string;
    metadata?: Record<string, unknown>;
  }): Promise<{ entry: Omit<SemanticMemoryEntry, 'embedding'>; action: 'inserted' | 'updated' | 'skipped_duplicate' }> {
    await this.init();
    const cleanText = String(input.text || '').trim().slice(0, 4000);
    if (!cleanText) {
      throw new Error('Semantic memory text is required');
    }
    const category: MemoryCategory =
      input.category === 'personal' || input.category === 'system' ? input.category : 'business';
    const normalizedText = normalizeMultilingualText(cleanText);
    const phoneKey = String(input.phoneKey || '').replace(/[^a-zA-Z0-9_@-]/g, '').slice(0, 80);
    if (!phoneKey) {
      throw new Error('Verified owner phoneKey is required to save semantic memory');
    }
    const ruleId = input.ruleId ? String(input.ruleId).trim().replace(/[^a-zA-Z0-9_.:-]/g, '').slice(0, 120) : '';
    const scopeLabel = input.scopeLabel ? String(input.scopeLabel).trim().slice(0, 160) : '';
    const tags = Array.isArray(input.tags)
      ? Array.from(new Set(input.tags.map((t) => String(t || '').trim().slice(0, 40)).filter(Boolean))).slice(0, 12)
      : [];

    // Primary idempotency key: exact ruleId inside the same category and verified scope.
    if (ruleId) {
      const byRule = this.entries.find(
        (e) =>
          !e.quarantined &&
          e.category === category &&
          e.phoneKey === phoneKey &&
          e.ruleId === ruleId,
      );
      if (byRule) {
        const sameContent = byRule.normalizedText === normalizedText;
        const sameScope = (byRule.scopeLabel || '') === scopeLabel;
        const sameMeta = JSON.stringify(byRule.metadata || null) === JSON.stringify(input.metadata || null);
        if (sameContent && sameScope && sameMeta) {
          const { embedding: _emb, ...rest } = byRule;
          return { entry: rest, action: 'skipped_duplicate' };
        }
        const { vector, model } = await this.embed(normalizedText);
        byRule.text = cleanText;
        byRule.normalizedText = normalizedText;
        byRule.tags = tags;
        byRule.embedding = vector;
        byRule.embeddingModel = model;
        if (scopeLabel) byRule.scopeLabel = scopeLabel;
        if (input.metadata) byRule.metadata = input.metadata;
        if (input.source) byRule.source = String(input.source).slice(0, 64);
        await this.flush();
        const { embedding: _emb, ...rest } = byRule;
        return { entry: rest, action: 'updated' };
      }
    }

    // Fallback deduplication: identical normalized text inside the same category and verified phone scope.
    const existing = this.entries.find(
      (e) =>
        !e.quarantined &&
        e.category === category &&
        e.phoneKey === phoneKey &&
        e.normalizedText === normalizedText,
    );
    if (existing) {
      const { embedding: _emb, ...rest } = existing;
      return { entry: rest, action: 'skipped_duplicate' };
    }

    const { vector, model } = await this.embed(normalizedText);
    const entry: SemanticMemoryEntry = {
      id: `mem_${crypto.randomBytes(8).toString('hex')}`,
      text: cleanText,
      normalizedText,
      category,
      phoneKey,
      ...(input.chatId ? { chatId: String(input.chatId).slice(0, 120) } : {}),
      ...(input.senderName ? { senderName: String(input.senderName).slice(0, 120) } : {}),
      ...(input.role ? { role: String(input.role).slice(0, 32) } : {}),
      ...(input.replyText ? { replyText: String(input.replyText).slice(0, 2000) } : {}),
      ...(ruleId ? { ruleId } : {}),
      ...(scopeLabel ? { scopeLabel } : {}),
      ...(input.metadata ? { metadata: input.metadata } : {}),
      tags,
      embedding: vector,
      embeddingModel: model,
      source: String(input.source || 'api').slice(0, 64),
      createdAt: new Date().toISOString(),
    };

    this.entries.push(entry);
    if (this.entries.length > MAX_ENTRIES) {
      this.entries = this.entries.slice(-MAX_ENTRIES);
    }
    await this.flush();

    const { embedding: _emb, ...publicEntry } = entry;
    return { entry: publicEntry, action: 'inserted' };
  }

  async save(input: {
    text: string;
    category?: MemoryCategory;
    phoneKey: string;
    chatId?: string;
    senderName?: string;
    role?: string;
    replyText?: string;
    tags?: string[];
    source?: string;
    ruleId?: string;
    scopeLabel?: string;
    metadata?: Record<string, unknown>;
  }): Promise<Omit<SemanticMemoryEntry, 'embedding'>> {
    const { entry } = await this.saveWithStatus(input);
    return entry;
  }

  async search(input: {
    query: string;
    category?: MemoryCategory;
    phoneKey?: string;
    limit?: number;
    minScore?: number;
  }): Promise<SemanticSearchResult[]> {
    await this.init();
    const normalizedQuery = normalizeMultilingualText(input.query);
    if (!normalizedQuery) return [];

    const limit = Math.min(25, Math.max(1, Number(input.limit || 5)));
    const minScore = Number.isFinite(input.minScore) ? Number(input.minScore) : 0.12;
    const targetCategory = input.category;
    const targetPhone = String(input.phoneKey || '').replace(/[^a-zA-Z0-9_@-]/g, '').slice(0, 80);

    // Never allow global cross-user search in personal or business (or unscoped) categories.
    if (!targetPhone) {
      return [];
    }

    const { vector: remoteVec, model: queryModel } = await this.embed(normalizedQuery);
    const localQueryVec = queryModel === 'local-ngram-v2' ? remoteVec : computeLocalEmbedding(normalizedQuery);

    const scored: SemanticSearchResult[] = [];
    for (const entry of this.entries) {
      // Quarantined legacy records without verified owner identity are never returned.
      if (entry.quarantined || !entry.phoneKey) continue;
      // Strict category isolation: never cross personal/business boundaries.
      if (targetCategory && entry.category !== targetCategory) continue;
      // Strict owner isolation: exact canonical phoneKey match only.
      if (entry.phoneKey !== targetPhone) continue;

      const vecScore =
        entry.embeddingModel === queryModel && entry.embedding.length === remoteVec.length
          ? cosineSimilarity(remoteVec, entry.embedding)
          : entry.embeddingModel === 'local-ngram-v2'
            ? cosineSimilarity(localQueryVec, entry.embedding)
            : 0;
      const lexScore = lexicalOverlapBoost(normalizedQuery, entry.normalizedText);
      const score = Number((vecScore * 0.65 + lexScore * 0.35).toFixed(4));

      if (score >= minScore) {
        const { embedding: _emb, ...publicEntry } = entry;
        scored.push({ entry: publicEntry, score });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit);
  }

  count(): number {
    return this.entries.length;
  }

  quarantinedCount(): number {
    return this.entries.filter((e) => Boolean(e.quarantined)).length;
  }

  async flush(): Promise<void> {
    await writeJsonAtomic(this.filePath, {
      version: 2,
      entries: this.entries,
    } satisfies PersistedSemanticStore);
  }
}
