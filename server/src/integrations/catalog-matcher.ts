import type { CatalogProduct } from '../types/index.ts';
import { readJsonFile, resolveSafePath, writeJsonAtomic } from '../memory/json-atomic.ts';
import { normalizeMultilingualText } from '../memory/semantic-store.ts';

export const DEFAULT_LOGISTICS_CATALOG: CatalogProduct[] = [
  {
    sku: '60060',
    name: 'משטח סבן פקדון',
    category: 'פיקדונות',
    unit: 'משטח',
    deposit: 'פיקדון משטח סבן (מוחזר בהחזרה תקינה)',
    keywords: ['משטח סבן', 'משטח פקדון', 'פקדון', '60060', 'משטחים'],
    isDeposit: true,
  },
  {
    sku: '60002',
    name: 'שק גדול פקדון',
    category: 'פיקדונות',
    unit: 'בלה',
    deposit: 'בלה (1:1 מק"ט 60002)',
    keywords: ['שק גדול פקדון', 'פיקדון בלה', 'פקדון בלה', 'בלה 1:1', '60002'],
    isDeposit: true,
  },
  {
    sku: '60006',
    name: 'משטח בלוקים פקדון',
    category: 'פיקדונות',
    unit: 'משטח',
    deposit: 'משטח בלוקים (מק"ט 60006)',
    keywords: ['משטח בלוקים', 'פיקדון בלוקים', '60006'],
    isDeposit: true,
  },
  {
    sku: '15090',
    name: 'רוקבונד 28 ק"ג',
    category: 'חומרי איטום והדבקה',
    unit: 'דלי',
    warehouse: 'סניף 4 החרש 10 הוד השרון',
    keywords: ['רוקבונד', 'רוקבונד 28', 'רוק בונד', '15090'],
  },
  {
    sku: '15181',
    name: 'ריצופית אפור 181 25 ק"ג כרמית',
    category: 'דבקים וריצוף',
    unit: 'שק',
    weightKg: 25,
    depositSku: '60060',
    warehouse: 'סניף 4 החרש 10 הוד השרון',
    keywords: ['ריצופית', 'ריצופית אפור 181', 'ריצופית 181', 'כרמית 181', '15181'],
  },
  {
    sku: '18075',
    name: 'הובלת מנוף רמת גן-גבעתיים',
    category: 'הובלות',
    unit: 'הובלה',
    keywords: ['הובלת מנוף', 'מנוף רמת גן', 'מנוף גבעתיים', 'מנוף', '18075'],
    isTransport: true,
  },
  {
    sku: '18070',
    name: 'הובלת משאית / רמפה',
    category: 'הובלות',
    unit: 'הובלה',
    keywords: ['הובלת רמפה', 'רמפה', 'משאית', 'הובלה', '18070'],
    isTransport: true,
  },
  {
    sku: '10101',
    name: 'מלט פורטלנד 25 ק״ג (אפור)',
    category: 'מלט ובטון',
    unit: 'שק',
    weightKg: 25,
    depositSku: '60060',
    warehouse: 'סניף 4 החרש 10 הוד השרון',
    keywords: ['מלט', 'שק מלט', 'שקים מלט', 'מלט אפור', 'cement', 'اسمنت', '10101'],
  },
  {
    sku: '10102',
    name: 'דבק קרמיקה / גרניט פורצלן C2TE 25 ק״ג',
    category: 'דבקים',
    unit: 'שק',
    weightKg: 25,
    depositSku: '60060',
    warehouse: 'סניף 4 החרש 10 הוד השרון',
    keywords: ['דבק קרמיקה', 'דבק גרניט', 'דבק', 'ביגבג דבק', '10102'],
  },
  {
    sku: '10205',
    name: 'בלה חול / סומסום / זיפזיף',
    category: 'אגרגטים ובאלות',
    unit: 'בלה',
    weightKg: 1000,
    deposit: 'בלה (1:1 מק"ט 60002)',
    depositSku: '60002',
    warehouse: 'סניף 4 החרש 10 הוד השרון',
    keywords: ['בלה חול', 'בלה', 'בלות', 'חול', 'סומסום', 'זיפזיף', 'رمل', '10205'],
  },
  {
    sku: '10310',
    name: 'בלוק איטונג 10 / 20 ס״מ',
    category: 'בלוקים',
    unit: 'משטח',
    depositSku: '60060',
    warehouse: 'סניף 4 החרש 10 הוד השרון',
    keywords: ['בלוק', 'בלוקים', 'איטונג', 'בלוק 10', 'בלוק 20', 'طوب', '10310'],
  },
  {
    sku: '10420',
    name: 'שק טיח גבס / טיט 25 ק״ג',
    category: 'טיח וטיט',
    unit: 'שק',
    weightKg: 25,
    depositSku: '60060',
    warehouse: 'סניף 4 החרש 10 הוד השרון',
    keywords: ['טיט', 'טיח', 'גבס', 'שפכטל', '10420'],
  },
  {
    sku: '10500',
    name: 'ברזל בניין / רשת ברזל',
    category: 'ברזל',
    unit: 'יחידה',
    warehouse: 'סניף 4 החרש 10 הוד השרון',
    keywords: ['ברזל', 'רשת ברזל', 'ברזל בניין', 'حديد', '10500'],
  },
  {
    sku: '10615',
    name: 'לוח גבס ירוק / לבן',
    category: 'גבס',
    unit: 'לוח',
    warehouse: 'סניף 4 החרש 10 הוד השרון',
    keywords: ['לוח גבס', 'לוחות גבס', 'גבס ירוק', 'גבס לבן', '10615'],
  },
  // Verified entries from attached לוג_שאלות_ותשובות CSV (AD603 / 14603 intentionally excluded as unverified).
  {
    sku: '19108',
    name: 'SikaTop 107',
    category: 'איטום צמנטי',
    unit: 'סט',
    weightKg: 25,
    deposit: 'ללא',
    keywords: ['sikatop 107', 'sikatop', 'סיקהטופ 107', 'סיקה טופ 107', '19108'],
  },
  {
    sku: '15699',
    name: 'מולטיסיל 10 סמ SIKAי 10מ.א.',
    category: 'איטום',
    unit: 'גליל',
    weightKg: 1.0,
    deposit: 'ללא',
    keywords: ['מולטיסיל', 'sika multiseal', 'multiseal', 'מולטיסיל 10', '15699'],
  },
  {
    sku: '76799',
    name: 'סנדל ייצוב למשקוף 2 מ"מ',
    category: 'ברגים ופרזול',
    unit: "יח'",
    weightKg: 0.25,
    deposit: 'ללא',
    warehouse: '4️⃣(החרש)',
    keywords: ['סנדל ייצוב', 'סנדל למשקוף', 'סנדל ייצוב למשקוף', '76799'],
  },
  {
    sku: '16601063',
    name: 'חיבור בזק 12 T מ"מ בין צנורות',
    category: 'אינסטלציה וצנרת',
    unit: "יח'",
    weightKg: 0.05,
    deposit: 'ללא',
    warehouse: '1️⃣(התלמיד)',
    keywords: ['חיבור בזק 12 t', 'חיבור בזק t', '16601063'],
  },
  {
    sku: '16601061',
    name: "חיבור בזק ישר 12 מ\"מ בין צנור'",
    category: 'אינסטלציה וצנרת',
    unit: "יח'",
    weightKg: 0.035,
    deposit: 'ללא',
    warehouse: '1️⃣(התלמיד)',
    keywords: ['חיבור בזק ישר 12', 'חיבור בזק ישר', '16601061'],
  },
  {
    sku: '16601064',
    name: 'חיבור בזק 1/4 * 12 מ"מ ישר זכר',
    category: 'אינסטלציה וצנרת',
    unit: "יח'",
    weightKg: 0.04,
    deposit: 'ללא',
    warehouse: '4️⃣(החרש)',
    keywords: ['חיבור בזק 1/4', 'בזק ישר זכר', '16601064'],
  },
];

export interface CatalogMatchResult {
  product: CatalogProduct;
  confidence: number;
  matchedKeyword: string;
}

export class CatalogMatcher {
  private products: CatalogProduct[];
  private readonly filePath: string | null;

  constructor(customCatalog?: CatalogProduct[], dataDir?: string) {
    this.products = Array.isArray(customCatalog) && customCatalog.length > 0
      ? [...customCatalog]
      : [...DEFAULT_LOGISTICS_CATALOG];
    this.filePath = dataDir ? resolveSafePath(dataDir, 'logistics_catalog.json') : null;
  }

  async init(): Promise<void> {
    if (!this.filePath) return;
    const loaded = await readJsonFile<{ products?: CatalogProduct[] }>(this.filePath, {});
    if (Array.isArray(loaded.products) && loaded.products.length > 0) {
      const merged = new Map<string, CatalogProduct>(this.products.map((p) => [p.sku, p]));
      for (const p of loaded.products) {
        if (p && p.sku && p.name) merged.set(p.sku, p);
      }
      this.products = Array.from(merged.values());
    }
  }

  async importCatalogRows(rows: Array<Record<string, unknown>>): Promise<{ imported: number; updated: number; total: number }> {
    const merged = new Map<string, CatalogProduct>(this.products.map((p) => [p.sku, p]));
    let imported = 0;
    let updated = 0;
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const sku = String(row.sku ?? row['מק״ט'] ?? row['מק"ט'] ?? '').trim();
      const name = String(row.name ?? row['שם מוצר רשמי'] ?? row['שם רשמי קומקס'] ?? row['שם מוצר'] ?? '').trim();
      if (!sku || !name) continue;
      const rawWeight = Number(row.weightKg ?? row['משקל ק"ג'] ?? row['משקל'] ?? 0);
      const depositSkuRaw = String(row.depositSku ?? row['מקט פקדון'] ?? '').trim();
      const depositText = String(row.deposit ?? row['פקדונות'] ?? row['פקדון'] ?? '').trim();
      const inferredDepositSku =
        depositSkuRaw ||
        depositText.match(/\b(60002|60004|60006|60060)\b/)?.[1] ||
        '';
      const rawKw = row.keywords ?? row['מילות מפתח'] ?? row['כינויים'] ?? [];
      const keywords = Array.isArray(rawKw)
        ? rawKw.map((k) => String(k || '').trim()).filter(Boolean)
        : String(rawKw || '')
            .split(/[,;|]+/)
            .map((k) => k.trim())
            .filter(Boolean);
      const product: CatalogProduct = {
        sku,
        name,
        category: String(row.category ?? row['קטגוריה'] ?? 'כללי').trim(),
        unit: String(row.unit ?? row['יחידה'] ?? "יח'").trim(),
        ...(Number.isFinite(rawWeight) && rawWeight > 0 ? { weightKg: rawWeight } : {}),
        ...(depositText ? { deposit: depositText } : {}),
        ...(inferredDepositSku && !/ללא/i.test(depositText) ? { depositSku: inferredDepositSku } : {}),
        ...(row.warehouse || row['מחסן מוצא'] ? { warehouse: String(row.warehouse ?? row['מחסן מוצא']).trim() } : {}),
        ...(row.driver || row['נהג/משאית ברירת מחדל'] || row['נהג']
          ? { driver: String(row.driver ?? row['נהג/משאית ברירת מחדל'] ?? row['נהג']).trim() }
          : {}),
        keywords: Array.from(new Set([sku, name, ...keywords])),
        isDeposit: Boolean(row.isDeposit || ['60002', '60004', '60006', '60060'].includes(sku)),
        isTransport: Boolean(row.isTransport || /הובל|מנוף/.test(name)),
      };
      if (merged.has(sku)) updated += 1;
      else imported += 1;
      merged.set(sku, product);
    }
    this.products = Array.from(merged.values());
    if (this.filePath) {
      await writeJsonAtomic(this.filePath, { version: 1, products: this.products, updatedAt: new Date().toISOString() });
    }
    return { imported, updated, total: this.products.length };
  }

  list(): CatalogProduct[] {
    return [...this.products];
  }

  matchProductFromCatalog(query: string): CatalogMatchResult | null {
    const normQuery = normalizeMultilingualText(query);
    if (!normQuery) return null;

    // Exact SKU match takes top priority.
    const skuMatch = normQuery.match(/\b(\d{4,6})\b/);
    if (skuMatch) {
      const bySku = this.products.find((p) => p.sku === skuMatch[1]);
      if (bySku) {
        return { product: bySku, confidence: 1.0, matchedKeyword: bySku.sku };
      }
    }

    let best: CatalogMatchResult | null = null;
    const queryTokens = new Set(normQuery.split(' ').filter(Boolean));
    const hasProductNoun = /(?:מלט|דבק|חול|סומסום|זיפזיף|טיט|טיח|גבס|בלוק|רוקבונד|ריצופית|שק|שקים|בלה|בלות|ספייסר|ברזל|רשת|מולטיסיל|sikatop)/i.test(normQuery);
    const hasAmbiguousCementGrade = /מלט/i.test(normQuery) && /(?:42\.5|52\.5|32\.5|שחור)/.test(normQuery) && !/(?:פורטלנד|25\s*ק["״']?ג|10101)/.test(normQuery);

    for (const product of this.products) {
      // Transport services MUST NEVER swallow a product line or inherit product qty/unit!
      if (product.isTransport && hasProductNoun) {
        continue;
      }
      for (const kw of product.keywords) {
        const normKw = normalizeMultilingualText(kw);
        if (!normKw) continue;
        let score = 0;
        if (normQuery === normKw) {
          score = 0.98;
        } else if (normQuery.includes(normKw)) {
          score = Math.min(0.95, 0.72 + normKw.length / Math.max(10, normQuery.length + 12));
        } else {
          const kwTokens = normKw.split(' ').filter((t) => t.length >= 2);
          if (kwTokens.length > 0) {
            const hits = kwTokens.filter((t) => queryTokens.has(t) || normQuery.includes(t)).length;
            if (hits > 0) {
              score = (hits / kwTokens.length) * 0.7;
            }
          }
        }
        // Ambiguous cement grade (e.g. "5 שקי מלט 42.5, הוד השרון") MUST stay MANUAL_REVIEW until exact SKU/type verified.
        if (product.sku === '10101' && hasAmbiguousCementGrade && score > 0.75) {
          score = 0.75;
        }
        if (score > 0.45 && (!best || score > best.confidence)) {
          best = { product, confidence: Number(score.toFixed(3)), matchedKeyword: kw };
        }
      }
    }

    return best;
  }

  search(query: string, limit = 5): CatalogMatchResult[] {
    const normQuery = normalizeMultilingualText(query);
    if (!normQuery) return [];
    const results: CatalogMatchResult[] = [];
    for (const product of this.products) {
      let bestScore = 0;
      let bestKw = '';
      for (const kw of product.keywords) {
        const normKw = normalizeMultilingualText(kw);
        if (!normKw) continue;
        const score = normQuery.includes(normKw)
          ? 0.9
          : normalizeMultilingualText(product.name).includes(normQuery)
            ? 0.85
            : 0;
        if (score > bestScore) {
          bestScore = score;
          bestKw = kw;
        }
      }
      if (bestScore > 0) {
        results.push({ product, confidence: bestScore, matchedKeyword: bestKw });
      }
    }
    return results.sort((a, b) => b.confidence - a.confidence).slice(0, limit);
  }
}
