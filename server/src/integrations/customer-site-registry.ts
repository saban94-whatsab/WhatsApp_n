import type {
  CustomerResolutionResult,
  CustomerSiteRecord,
  UnifiedComaxCustomer,
} from '../types/index.ts';
import { normalizePhoneKey } from '../memory/contact-memory.ts';
import { readJsonFile, resolveSafePath, writeJsonAtomic } from '../memory/json-atomic.ts';
import { normalizeMultilingualText } from '../memory/semantic-store.ts';
import { sanitizeIdentityField } from '../core/intake-hygiene.ts';

function splitListField(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v || '').trim()).filter(Boolean);
  }
  const s = String(raw || '').trim();
  if (!s) return [];
  return s
    .split(/[\n,;|]+/)
    .map((v) => v.trim())
    .filter(Boolean);
}

function parseBooleanHebrew(raw: unknown): boolean {
  if (typeof raw === 'boolean') return raw;
  const s = String(raw || '').trim().toLowerCase();
  return s === 'כן' || s === 'yes' || s === 'true' || s === '1' || s === 'פטור';
}

function parseLinkedIds(raw: unknown): Array<{ id: string; label?: string }> {
  const items = Array.isArray(raw) ? raw : splitListField(raw);
  const out: Array<{ id: string; label?: string }> = [];
  for (const item of items) {
    if (item && typeof item === 'object' && 'id' in item) {
      const obj = item as { id: unknown; label?: unknown };
      const id = String(obj.id || '').trim();
      if (id) out.push({ id, ...(obj.label ? { label: String(obj.label).trim() } : {}) });
      continue;
    }
    const str = String(item || '').trim();
    if (!str) continue;
    const colon = str.match(/^(\d{3,12})\s*[:\-–]\s*(.+)$/);
    if (colon) {
      out.push({ id: colon[1].trim(), label: colon[2].trim() });
    } else {
      const idMatch = str.match(/\b(\d{3,12})\b/);
      if (idMatch) {
        out.push({ id: idMatch[1], label: str.replace(idMatch[1], '').replace(/^[:\-–\s]+|[:\-–\s]+$/g, '') || undefined });
      }
    }
  }
  return out;
}

function textTokensOverlap(a: string, b: string): number {
  const na = normalizeMultilingualText(a);
  const nb = normalizeMultilingualText(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.9;
  const ta = new Set(na.split(' ').filter((t) => t.length >= 2));
  const tb = new Set(nb.split(' ').filter((t) => t.length >= 2));
  if (!ta.size || !tb.size) return 0;
  let hits = 0;
  for (const t of tb) {
    if (ta.has(t)) hits += 1;
  }
  return hits / tb.size;
}

interface PersistedCustomers {
  version: number;
  customers: UnifiedComaxCustomer[];
  updatedAt: string;
}

interface PersistedSites {
  version: number;
  sites: CustomerSiteRecord[];
  updatedAt: string;
}

export class CustomerSiteRegistry {
  private readonly customersPath: string;
  private readonly sitesPath: string;
  private customers: UnifiedComaxCustomer[] = [];
  private sites: CustomerSiteRecord[] = [];
  private initialized = false;

  constructor(options: { dataDir: string }) {
    this.customersPath = resolveSafePath(options.dataDir, 'comax_customers_registry.json');
    this.sitesPath = resolveSafePath(options.dataDir, 'customer_sites_registry.json');
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    const loadedCustomers = await readJsonFile<PersistedCustomers>(this.customersPath, {
      version: 1,
      customers: [],
      updatedAt: '',
    });
    const loadedSites = await readJsonFile<PersistedSites>(this.sitesPath, {
      version: 1,
      sites: [],
      updatedAt: '',
    });
    this.customers = Array.isArray(loadedCustomers.customers) ? loadedCustomers.customers : [];
    this.sites = Array.isArray(loadedSites.sites) ? loadedSites.sites : [];
    this.initialized = true;
  }

  isPopulated(): boolean {
    return this.customers.length > 0;
  }

  counts() {
    return {
      customers: this.customers.length,
      sites: this.sites.length,
    };
  }

  /** Sync rows from active "מאגר_לקוחות_מאוחד" tab without inventing missing fields. */
  async importUnifiedCustomers(rows: Array<Record<string, unknown>>): Promise<{ imported: number; updated: number }> {
    await this.init();
    const now = new Date().toISOString();
    let imported = 0;
    let updated = 0;
    const byPrimary = new Map<string, UnifiedComaxCustomer>(
      this.customers.map((c) => [c.comaxPrimaryNo, c]),
    );

    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const comaxPrimaryNo = String(
        row.comax_primary_no ?? row.comaxPrimaryNo ?? row['מספר קומקס ראשי'] ?? '',
      ).trim();
      const customerNameUnified = String(
        row.customer_name_unified ?? row.customerNameUnified ?? row['שם מאוחד'] ?? '',
      ).trim();
      if (!comaxPrimaryNo || !customerNameUnified) continue;

      const phones = Array.from(
        new Set(
          splitListField(row.phones ?? row['טלפונים'])
            .map((p) => normalizePhoneKey(p))
            .filter(Boolean),
        ),
      );
      const record: UnifiedComaxCustomer = {
        comaxPrimaryNo,
        customerNameUnified,
        originalNamesAliases: splitListField(row.original_names_aliases ?? row.originalNamesAliases ?? row['כינויים']),
        phones,
        comaxLinkedIds: parseLinkedIds(row.comax_linked_ids ?? row.comaxLinkedIds ?? row['מספרי קומקס מקושרים']),
        siteAddresses: splitListField(row.site_addresses ?? row.siteAddresses ?? row['כתובות אתרים']),
        depositExempt: parseBooleanHebrew(row.deposit_exempt ?? row.depositExempt ?? row['פטור מפקדון']),
        keyContractor: String(row.key_contractor ?? row.keyContractor ?? row['קבלן מפתח'] ?? '').trim(),
        preferredSite: String(row.preferred_site ?? row.preferredSite ?? row['אתר מועדף'] ?? '').trim(),
        updatedAt: now,
      };

      if (byPrimary.has(comaxPrimaryNo)) {
        updated += 1;
      } else {
        imported += 1;
      }
      byPrimary.set(comaxPrimaryNo, record);
    }

    this.customers = Array.from(byPrimary.values());
    await this.flush();
    return { imported, updated };
  }

  /** Sync rows from active "אתרי_לקוחות" tab (`מפתח אתר`, `כתובת`, `לקוחות`). */
  async importCustomerSites(rows: Array<Record<string, unknown>>): Promise<{ imported: number; updated: number }> {
    await this.init();
    const now = new Date().toISOString();
    let imported = 0;
    let updated = 0;
    const byKey = new Map<string, CustomerSiteRecord>(this.sites.map((s) => [s.siteKey, s]));

    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const siteKey = String(row.site_key ?? row.siteKey ?? row['מפתח אתר'] ?? '').trim();
      const address = String(row.address ?? row['כתובת'] ?? '').trim();
      if (!siteKey && !address) continue;
      const resolvedKey = siteKey || normalizeMultilingualText(address);
      const rawCustomers = splitListField(row.customers ?? row['לקוחות']);
      const explicitSiteNo = String(
        row.comax_site_no ?? row.comaxSiteNo ?? row['מספר קומקס פרויקט'] ?? row['מספר קומקס אתר'] ?? '',
      ).trim();
      const inferredFromKey = siteKey.match(/^\d{3,12}$/)?.[0] || '';
      const record: CustomerSiteRecord = {
        siteKey: resolvedKey,
        address,
        customers: rawCustomers,
        ...(explicitSiteNo || inferredFromKey ? { comaxSiteNo: explicitSiteNo || inferredFromKey } : {}),
        updatedAt: now,
      };

      if (byKey.has(resolvedKey)) {
        updated += 1;
      } else {
        imported += 1;
      }
      byKey.set(resolvedKey, record);
    }

    this.sites = Array.from(byKey.values());
    await this.flush();
    return { imported, updated };
  }

  /**
   * Strict non-guessing lookup returning all matching customers from a single source probe.
   * Returns 'matched' only for a unique single customer, 'ambiguous' for 2+ customers, else 'unmatched'.
   */
  findCustomerMatchesStrict(input: {
    phone?: string;
    explicitComaxNo?: string;
    text?: string;
    senderName?: string;
  }): {
    status: 'matched' | 'ambiguous' | 'unmatched';
    reason: 'phone' | 'customer_no' | 'company_name' | 'none';
    matches: UnifiedComaxCustomer[];
  } {
    if (!this.customers.length) {
      return { status: 'unmatched', reason: 'none', matches: [] };
    }
    const normPhone = normalizePhoneKey(input.phone || '');
    if (normPhone) {
      const phoneMatches = this.customers.filter((c) => c.phones.includes(normPhone));
      if (phoneMatches.length === 1) return { status: 'matched', reason: 'phone', matches: phoneMatches };
      if (phoneMatches.length > 1) return { status: 'ambiguous', reason: 'phone', matches: phoneMatches };
    }

    const idSet = new Set<string>();
    const explicit = String(input.explicitComaxNo || '').trim();
    if (explicit) idSet.add(explicit);
    const text = String(input.text || '');
    const labeledIds = text.match(/(?:קומקס|מס['׳]?\s*לקוח)\s*[:#\-]?\s*(\d{4,10})/gi) || [];
    for (const seg of labeledIds) {
      const m = seg.match(/(\d{4,10})/);
      if (m) idSet.add(m[1]);
    }
    if (idSet.size > 0) {
      const idMatches = this.customers.filter(
        (c) => idSet.has(c.comaxPrimaryNo) || c.comaxLinkedIds.some((l) => idSet.has(l.id)),
      );
      if (idMatches.length === 1) return { status: 'matched', reason: 'customer_no', matches: idMatches };
      if (idMatches.length > 1) return { status: 'ambiguous', reason: 'customer_no', matches: idMatches };
    }

    // Match explicit company/customer name or alias ONLY when mentioned in text/senderName
    const textNorm = normalizeMultilingualText(text);
    const senderNorm = normalizeMultilingualText(input.senderName || '');
    if (textNorm) {
      const textNameMatches = this.customers.filter((c) => {
        const names = [c.customerNameUnified, ...c.originalNamesAliases];
        return names.some((n) => {
          const nn = normalizeMultilingualText(n);
          return Boolean(nn && nn.length >= 3 && textNorm.includes(nn));
        });
      });
      if (textNameMatches.length === 1) return { status: 'matched', reason: 'company_name', matches: textNameMatches };
      if (textNameMatches.length > 1) return { status: 'ambiguous', reason: 'company_name', matches: textNameMatches };

      const labeledPhraseMatch = text.match(/(?:עבור|לקוח|שם(?:\s+לקוח)?)\s*[:\-]?\s*([א-תA-Za-z"'״׳\s]{3,40}?)(?=\s+\d|\n|,|$)/i);
      if (labeledPhraseMatch && labeledPhraseMatch[1]) {
        const phraseNorm = normalizeMultilingualText(labeledPhraseMatch[1]);
        const phraseTokens = phraseNorm.split(/\s+/).filter((t) => t.length >= 2);
        if (phraseTokens.length >= 1 && phraseNorm.length >= 3) {
          const phraseHits = this.customers.filter((c) => {
            const names = [c.customerNameUnified, ...c.originalNamesAliases];
            return names.some((n) => {
              const nn = normalizeMultilingualText(n);
              return Boolean(nn && (nn.includes(phraseNorm) || phraseTokens.every((t) => nn.includes(t))));
            });
          });
          if (phraseHits.length === 1) return { status: 'matched', reason: 'company_name', matches: phraseHits };
          if (phraseHits.length > 1) return { status: 'ambiguous', reason: 'company_name', matches: phraseHits };
        }
      }
    }

    if (senderNorm) {
      const senderMatches = this.customers.filter((c) => {
        const names = [c.customerNameUnified, ...c.originalNamesAliases];
        return names.some((n) => {
          const nn = normalizeMultilingualText(n);
          return Boolean(nn && (nn === senderNorm || (nn.length >= 3 && senderNorm.includes(nn))));
        });
      });
      if (senderMatches.length === 1) return { status: 'matched', reason: 'company_name', matches: senderMatches };
      if (senderMatches.length > 1) return { status: 'ambiguous', reason: 'company_name', matches: senderMatches };
    }

    return { status: 'unmatched', reason: 'none', matches: [] };
  }

  /** Stage A: Resolve customer & project/site Comax ID before/alongside product normalization. */
  resolve(input: {
    senderPhone?: string;
    senderName?: string;
    text?: string;
    explicitAddress?: string;
    explicitComaxNo?: string;
  }): CustomerResolutionResult {
    const normPhone = normalizePhoneKey(input.senderPhone || '');
    const rawText = String(input.text || '');
    const senderName = String(input.senderName || '').trim();
    const explicitComax = String(input.explicitComaxNo || '').trim();
    const siteQuery = [input.explicitAddress || '', rawText].filter(Boolean).join(' ');

    if (!this.customers.length) {
      return {
        matched: false,
        registryPopulated: false,
        customerStatus: 'registry_empty',
        comaxPrimaryNo: '',
        customerNameUnified: '',
        selectedSiteComaxNo: '',
        selectedSiteAddress: input.explicitAddress || '',
        depositExempt: false,
        keyContractor: '',
        preferredSite: '',
        needsSiteVerification: false,
        siteWarning: '',
        missingFields: [],
        availableSitesCount: 0,
        candidateSites: [],
      };
    }

    // 1. Match by normalized phone (strict uniqueness)
    let matchedCustomer: UnifiedComaxCustomer | null = null;
    let matchReason: CustomerResolutionResult['matchReason'];
    let phoneMatch: UnifiedComaxCustomer | null = null;
    let idMatch: UnifiedComaxCustomer | null = null;
    let nameMatch: UnifiedComaxCustomer | null = null;

    if (normPhone) {
      const phoneHits = this.customers.filter((c) => c.phones.includes(normPhone));
      if (phoneHits.length === 1) phoneMatch = phoneHits[0];
    }

    // 2. Match ONLY explicitly labeled Comax primary or linked ID (NEVER bare arbitrary numbers!)
    const candidateIds = new Set<string>();
    if (explicitComax && /^\d{4,10}$/.test(explicitComax)) candidateIds.add(explicitComax);
    const labeledIds = rawText.match(/(?:קומקס|מס['׳]?\s*לקוח)\s*[:#\-]?\s*(\d{4,10})/gi) || [];
    for (const seg of labeledIds) {
      const m = seg.match(/(\d{4,10})/);
      if (m) candidateIds.add(m[1]);
    }
    if (candidateIds.size > 0) {
      const idHits = this.customers.filter(
        (c) =>
          candidateIds.has(c.comaxPrimaryNo) ||
          c.comaxLinkedIds.some((l) => candidateIds.has(l.id)),
      );
      if (idHits.length === 1) idMatch = idHits[0];
    }

    // 3. Match by sanitized sender/company name or alias (reject VCARD / transcription headers!)
    const safeSender = sanitizeIdentityField(senderName);
    const probe = normalizeMultilingualText(safeSender);
    if (probe && probe.length >= 3) {
      const nameHits = this.customers.filter((c) => {
        const names = [c.customerNameUnified, ...c.originalNamesAliases];
        return names.some((n) => {
          const nn = normalizeMultilingualText(n);
          return Boolean(nn && nn.length >= 3 && (nn === probe || probe.includes(nn)));
        });
      });
      if (nameHits.length === 1) nameMatch = nameHits[0];
    }

    // Conflict check: if two independent verified probes point to DIFFERENT customers -> MANUAL_REVIEW (no silent pick!)
    const distinctMatched = new Map<string, UnifiedComaxCustomer>();
    for (const cand of [phoneMatch, idMatch, nameMatch]) {
      if (cand) distinctMatched.set(cand.comaxPrimaryNo, cand);
    }
    if (distinctMatched.size > 1) {
      return {
        matched: false,
        registryPopulated: true,
        customerStatus: 'ambiguous',
        comaxPrimaryNo: '',
        customerNameUnified: '',
        selectedSiteComaxNo: '',
        selectedSiteAddress: input.explicitAddress || '',
        depositExempt: false,
        keyContractor: '',
        preferredSite: '',
        needsSiteVerification: true,
        siteWarning: '⚠️ התנגשות בין טלפון / מספר לקוח / שם — נדרש אימות ידני (MANUAL_REVIEW)',
        missingFields: ['התנגשות שיוך לקוח'],
        availableSitesCount: 0,
        candidateSites: [],
      };
    }

    if (phoneMatch) {
      matchedCustomer = phoneMatch;
      matchReason = 'phone';
    } else if (idMatch) {
      matchedCustomer = idMatch;
      matchReason = 'comax_id';
    } else if (nameMatch) {
      matchedCustomer = nameMatch;
      matchReason = 'name_alias';
    }

    if (!matchedCustomer) {
      const missingFields: string[] = [];
      if (!senderName) missingFields.push('שם');
      if (!normPhone) missingFields.push('טלפון');
      if (!input.explicitAddress) missingFields.push('כתובת אתר');
      return {
        matched: false,
        registryPopulated: true,
        customerStatus: 'unknown',
        comaxPrimaryNo: '',
        customerNameUnified: '',
        selectedSiteComaxNo: '',
        selectedSiteAddress: input.explicitAddress || '',
        depositExempt: false,
        keyContractor: '',
        preferredSite: '',
        needsSiteVerification: true,
        siteWarning: '❌ לקוח לא נמצא במאגר_לקוחות_מאוחד (unknown) — נאספו פרטים והועבר לאישור ראמי בלבד',
        missingFields: missingFields.length ? missingFields : ['אישור פתיחת לקוח חדש אצל ראמי'],
        availableSitesCount: 0,
        candidateSites: [],
      };
    }

    // Cross-reference customer sites from both `site_addresses` + `comax_linked_ids` + `אתרי_לקוחות`
    const linkedSiteCandidates: Array<{ address: string; comaxSiteNo: string; siteKey?: string }> = [];
    for (const linked of matchedCustomer.comaxLinkedIds) {
      linkedSiteCandidates.push({
        address: linked.label || '',
        comaxSiteNo: linked.id,
      });
    }
    for (const addr of matchedCustomer.siteAddresses) {
      if (!linkedSiteCandidates.some((s) => s.address && normalizeMultilingualText(s.address) === normalizeMultilingualText(addr))) {
        linkedSiteCandidates.push({
          address: addr,
          comaxSiteNo: matchedCustomer.comaxPrimaryNo,
        });
      }
    }
    const customerNamesNorm = new Set(
      [matchedCustomer.customerNameUnified, matchedCustomer.comaxPrimaryNo, ...matchedCustomer.originalNamesAliases]
        .map((n) => normalizeMultilingualText(n))
        .filter(Boolean),
    );
    for (const siteRow of this.sites) {
      const belongsToCustomer = siteRow.customers.some((cust) => {
        const cn = normalizeMultilingualText(cust);
        return cn && (customerNamesNorm.has(cn) || cust.includes(matchedCustomer!.comaxPrimaryNo));
      });
      if (!belongsToCustomer) continue;
      // Extract matching linked ID if siteRow doesn't explicitly specify comaxSiteNo
      let resolvedSiteNo = siteRow.comaxSiteNo || '';
      if (!resolvedSiteNo) {
        const linkedHit = matchedCustomer.comaxLinkedIds.find(
          (l) => l.label && textTokensOverlap(l.label, `${siteRow.siteKey} ${siteRow.address}`) >= 0.6,
        );
        resolvedSiteNo = linkedHit?.id || matchedCustomer.comaxPrimaryNo;
      }
      const existingCandidate = linkedSiteCandidates.find(
        (c) => c.address && siteRow.address && normalizeMultilingualText(c.address) === normalizeMultilingualText(siteRow.address),
      );
      if (existingCandidate) {
        existingCandidate.siteKey = siteRow.siteKey;
        if (siteRow.comaxSiteNo) existingCandidate.comaxSiteNo = siteRow.comaxSiteNo;
      } else {
        linkedSiteCandidates.push({
          address: siteRow.address || siteRow.siteKey,
          comaxSiteNo: resolvedSiteNo,
          siteKey: siteRow.siteKey,
        });
      }
    }

    // Try matching the message address/site against candidate sites & אתרי_לקוחות
    let bestSite: { address: string; comaxSiteNo: string; siteKey?: string } | null = null;
    let bestScore = 0;
    if (normalizeMultilingualText(siteQuery)) {
      for (const candidate of linkedSiteCandidates) {
        const s1 = candidate.address ? textTokensOverlap(siteQuery, candidate.address) : 0;
        const s2 = candidate.siteKey ? textTokensOverlap(siteQuery, candidate.siteKey) : 0;
        const s3 = candidate.comaxSiteNo && rawText.includes(candidate.comaxSiteNo) ? 1 : 0;
        const score = Math.max(s1, s2, s3);
        if (score >= 0.6 && score > bestScore) {
          bestScore = score;
          bestSite = candidate;
        }
      }
    }

    const availableSitesCount = linkedSiteCandidates.length;
    if (bestSite) {
      return {
        matched: true,
        registryPopulated: true,
        customerStatus: 'matched',
        matchReason,
        comaxPrimaryNo: matchedCustomer.comaxPrimaryNo,
        customerNameUnified: matchedCustomer.customerNameUnified,
        selectedSiteComaxNo: bestSite.comaxSiteNo || matchedCustomer.comaxPrimaryNo,
        selectedSiteAddress: bestSite.address || input.explicitAddress || matchedCustomer.preferredSite,
        depositExempt: matchedCustomer.depositExempt,
        keyContractor: matchedCustomer.keyContractor,
        preferredSite: matchedCustomer.preferredSite,
        needsSiteVerification: false,
        siteWarning: '',
        missingFields: [],
        availableSitesCount,
        candidateSites: linkedSiteCandidates,
      };
    }

    // Multiple sites/projects and no site specified -> suggest preferred_site and flag warning (NEVER guess!)
    if (availableSitesCount > 1) {
      const preferredCandidate = matchedCustomer.preferredSite
        ? linkedSiteCandidates.find(
            (c) =>
              textTokensOverlap(c.address, matchedCustomer!.preferredSite) >= 0.6 ||
              (c.siteKey && textTokensOverlap(c.siteKey, matchedCustomer!.preferredSite) >= 0.6),
          )
        : undefined;
      return {
        matched: true,
        registryPopulated: true,
        customerStatus: 'matched',
        matchReason,
        comaxPrimaryNo: matchedCustomer.comaxPrimaryNo,
        customerNameUnified: matchedCustomer.customerNameUnified,
        selectedSiteComaxNo: preferredCandidate?.comaxSiteNo || '',
        selectedSiteAddress: input.explicitAddress || '',
        depositExempt: matchedCustomer.depositExempt,
        keyContractor: matchedCustomer.keyContractor,
        preferredSite: matchedCustomer.preferredSite,
        needsSiteVerification: true,
        siteWarning: `⚠️ נדרש אימות פרויקט/אתר${matchedCustomer.preferredSite ? ` (מוצע אתר מועדף: ${matchedCustomer.preferredSite})` : ''}`,
        missingFields: [],
        availableSitesCount,
        candidateSites: linkedSiteCandidates,
      };
    }

    const singleSite = linkedSiteCandidates[0];
    return {
      matched: true,
      registryPopulated: true,
      customerStatus: 'matched',
      matchReason,
      comaxPrimaryNo: matchedCustomer.comaxPrimaryNo,
      customerNameUnified: matchedCustomer.customerNameUnified,
      selectedSiteComaxNo: singleSite?.comaxSiteNo || matchedCustomer.comaxPrimaryNo,
      selectedSiteAddress: singleSite?.address || input.explicitAddress || matchedCustomer.preferredSite,
      depositExempt: matchedCustomer.depositExempt,
      keyContractor: matchedCustomer.keyContractor,
      preferredSite: matchedCustomer.preferredSite,
      needsSiteVerification: false,
      siteWarning: '',
      missingFields: [],
      availableSitesCount,
      candidateSites: linkedSiteCandidates,
    };
  }

  async flush(): Promise<void> {
    const now = new Date().toISOString();
    await Promise.all([
      writeJsonAtomic(this.customersPath, { version: 1, customers: this.customers, updatedAt: now }),
      writeJsonAtomic(this.sitesPath, { version: 1, sites: this.sites, updatedAt: now }),
    ]);
  }
}
