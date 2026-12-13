import {UnifiedChatFilter, UnifiedChatSummary} from '../types/noaWorkspace';

const VECTOR_DIM = 256;

export interface SemanticSearchMatch {
  id: string;
  chatKey: string;
  senderName: string;
  category: 'business' | 'personal';
  text: string;
  replyText?: string;
  timestamp: string;
  score: number;
  matchPercent: number;
  source: 'workspace' | 'bridge';
}

export function normalizeHebrewAndText(text = ''): string {
  return String(text)
    .toLowerCase()
    .replace(/[\u0591-\u05C7]/g, '')
    .replace(/[^\u0590-\u05FF\u0600-\u06FFa-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hashTokenToIndex(token: string, dim = VECTOR_DIM): number {
  let hash = 2166136261;
  for (let i = 0; i < token.length; i++) {
    hash ^= token.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash) % dim;
}

export function buildLocalSemanticVector(text = '', dim = VECTOR_DIM): number[] {
  const vec = new Array<number>(dim).fill(0);
  const clean = normalizeHebrewAndText(text);
  if (!clean) return vec;

  const words = clean.split(' ').filter((w) => w.length > 1);
  for (const w of words) {
    vec[hashTokenToIndex(`w:${w}`, dim)] += 1.5;

    for (let i = 0; i <= w.length - 3; i++) {
      const gram3 = w.slice(i, i + 3);
      vec[hashTokenToIndex(`g3:${gram3}`, dim)] += 0.8;
    }
    for (let i = 0; i <= w.length - 4; i++) {
      const gram4 = w.slice(i, i + 4);
      vec[hashTokenToIndex(`g4:${gram4}`, dim)] += 1.0;
    }
  }

  const norm = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0));
  if (norm > 0) {
    for (let i = 0; i < dim; i++) {
      vec[i] = Number((vec[i] / norm).toFixed(6));
    }
  }
  return vec;
}

export function cosineSimilarity(vecA: number[], vecB: number[]): number {
  if (!vecA.length || vecA.length !== vecB.length) return 0;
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

export function classifyConversationCategory(text = '', senderName = ''): 'business' | 'personal' {
  const combined = normalizeHebrewAndText(`${senderName} ${text}`);
  const bizScore = [
    /שק(?:ים)?|בל(?:ה|ות)|מלט|חול|סומסום|טוף|טיט|גבס|בלוק|משטח/i,
    /פלסטומר|תרמוקיר|ad\s?\d{2,4}|איטום|רובה|דבק|הובל|מנוף|פריק|הזמנ|מק[״"']?ט|סבן/i,
  ].reduce((acc, rx) => acc + (rx.test(combined) ? 1 : 0), 0);

  const personalScore = [
    /אמא|אבא|משפח|אדל|אחי|אחותי|אשתי|בעלי|ילד/i,
    /מרגיש(?:ה)?|בריאות|רופא|בבית|שבת שלום|נשמ|אוהב/i,
  ].reduce((acc, rx) => acc + (rx.test(combined) ? 1 : 0), 0);

  return personalScore > bizScore ? 'personal' : 'business';
}

export function searchWorkspaceConversationsSemantic(
  query: string,
  chats: UnifiedChatSummary[],
  options: {
    filter?: UnifiedChatFilter;
    topK?: number;
    minScore?: number;
  } = {},
): SemanticSearchMatch[] {
  const cleanQuery = normalizeHebrewAndText(query);
  if (!cleanQuery || cleanQuery.length < 2) return [];

  const filter = options.filter || 'all';
  const topK = options.topK ?? 12;
  const minScore = options.minScore ?? 0.11;
  const queryVec = buildLocalSemanticVector(cleanQuery, VECTOR_DIM);

  const candidates: SemanticSearchMatch[] = [];

  for (const chat of chats) {
    if (filter === 'business' && chat.scope !== 'business') continue;
    if (filter === 'personal' && chat.scope !== 'personal') continue;
    if (filter === 'open_inquiries' && !chat.hasOpenInquiry) continue;

    const turns = chat.contactMemory?.recent_turns || [];
    const profileHints = [
      chat.contactName,
      chat.scope === 'business' ? chat.contactMemory?.business_context.companyName || '' : '',
      chat.scope === 'business' ? (chat.contactMemory?.business_context.sites || []).join(' ') : '',
      chat.scope === 'personal' ? chat.contactMemory?.personal_context.relationshipNotes || '' : '',
      chat.scope === 'personal' ? chat.contactMemory?.personal_context.preferences || '' : '',
    ]
      .filter(Boolean)
      .join(' ');

    let bestForChat: SemanticSearchMatch | null = null;

    if (turns.length > 0) {
      for (let i = 0; i < turns.length; i++) {
        const turn = turns[i];
        const nextTurn =
          turn.role === 'user' && turns[i + 1]?.role === 'assistant' ? turns[i + 1] : null;
        const snippetCombined = [
          chat.contactName,
          turn.text,
          turn.mediaSummary || '',
          nextTurn?.text || '',
        ]
          .filter(Boolean)
          .join('\n');

        const score = cosineSimilarity(queryVec, buildLocalSemanticVector(snippetCombined, VECTOR_DIM));
        if (score >= minScore && (!bestForChat || score > bestForChat.score)) {
          bestForChat = {
            id: `ws_${chat.key}_${i}`,
            chatKey: chat.key,
            senderName: chat.contactName,
            category: chat.scope,
            text: turn.text,
            replyText: nextTurn?.text,
            timestamp: turn.timestamp || chat.lastMessageAt || '',
            score: Number(score.toFixed(4)),
            matchPercent: Math.min(99, Math.max(1, Math.round(score * 100))),
            source: 'workspace',
          };
        }
      }
    }

    // Also evaluate the chat-level combined summary + profile hints
    const summaryCombined = [profileHints, chat.lastMessagePreview].filter(Boolean).join('\n');
    if (summaryCombined.trim()) {
      const summaryScore = cosineSimilarity(
        queryVec,
        buildLocalSemanticVector(summaryCombined, VECTOR_DIM),
      );
      if (summaryScore >= minScore && (!bestForChat || summaryScore > bestForChat.score)) {
        bestForChat = {
          id: `ws_${chat.key}_summary`,
          chatKey: chat.key,
          senderName: chat.contactName,
          category: chat.scope,
          text: chat.lastMessagePreview || profileHints,
          timestamp: chat.lastMessageAt || '',
          score: Number(summaryScore.toFixed(4)),
          matchPercent: Math.min(99, Math.max(1, Math.round(summaryScore * 100))),
          source: 'workspace',
        };
      }
    }

    if (bestForChat) {
      candidates.push(bestForChat);
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates.slice(0, topK);
}

export async function queryBridgeSemanticMemory(
  bridgeUrl: string,
  query: string,
  options: {
    category?: 'all' | 'business' | 'personal';
    topK?: number;
    minScore?: number;
  } = {},
): Promise<SemanticSearchMatch[]> {
  const cleanUrl = String(bridgeUrl || '').trim().replace(/\/+$/, '');
  const cleanQuery = String(query || '').trim();
  if (!cleanUrl || cleanQuery.length < 2) return [];

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);

  try {
    const res = await fetch(`${cleanUrl}/api/memory/semantic-search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        query: cleanQuery,
        topK: options.topK ?? 8,
        minScore: options.minScore ?? 0.12,
        category: options.category && options.category !== 'all' ? options.category : null,
      }),
      signal: controller.signal,
    });

    if (!res.ok) return [];
    const data = (await res.json()) as {
      ok?: boolean;
      results?: Array<{
        id?: string;
        chatId?: string;
        senderName?: string;
        category?: string;
        text?: string;
        replyText?: string;
        timestamp?: string;
        score?: number;
      }>;
    };

    if (!data?.ok || !Array.isArray(data.results)) return [];

    return data.results.map((item, idx) => {
      const rawScore = Number(item.score || 0);
      const normalizedChatId = String(item.chatId || '')
        .replace(/@c\.us$|@lid$/i, '')
        .replace(/[^\d]/g, '') || String(item.chatId || '');
      return {
        id: item.id || `bridge_sem_${idx}`,
        chatKey: normalizedChatId,
        senderName: item.senderName || normalizedChatId || 'שיחה שמורה',
        category: item.category === 'personal' ? 'personal' : 'business',
        text: item.text || '',
        replyText: item.replyText || undefined,
        timestamp: item.timestamp || '',
        score: Number(rawScore.toFixed(4)),
        matchPercent: Math.min(99, Math.max(1, Math.round(rawScore * 100))),
        source: 'bridge',
      };
    });
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}
