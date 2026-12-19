import type { CatalogProduct } from '../types/index.ts';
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
    deposit: 'עשוי לכלול פיקדון משטח בהתאם לפריקה',
    depositSku: '60060',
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
];

export interface CatalogMatchResult {
  product: CatalogProduct;
  confidence: number;
  matchedKeyword: string;
}

export class CatalogMatcher {
  private readonly products: CatalogProduct[];

  constructor(customCatalog?: CatalogProduct[]) {
    this.products = Array.isArray(customCatalog) && customCatalog.length > 0
      ? customCatalog
      : DEFAULT_LOGISTICS_CATALOG;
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

    for (const product of this.products) {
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
