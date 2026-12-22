export interface ExtractedAddressResult {
  address: string;
  street: string;
  houseNumber: string;
  city: string;
  partial: boolean;
  missingHouseNumber: boolean;
  missingFields: string[];
  source: 'labeled' | 'explicit_street_city' | 'none';
}

const KNOWN_ISRAELI_CITIES = [
  'פתח תקווה',
  'ראשון לציון',
  'קריית אונו',
  'קרית אונו',
  'הוד השרון',
  'רמת השרון',
  'תל אביב-יפו',
  'תל אביב יפו',
  'תל אביב',
  'באר שבע',
  'בית שמש',
  'בני ברק',
  'כפר תבור',
  'כפר קאסם',
  'כפר סבא',
  'אור יהודה',
  'ראש העין',
  'נס ציונה',
  'רמת גן',
  'בת ים',
  'מודיעין',
  'גבעתיים',
  'הרצליה',
  'רעננה',
  'ירושלים',
  'חולון',
  'אשדוד',
  'אשקלון',
  'רחובות',
  'נתניה',
  'חיפה',
  'חדרה',
  'רמלה',
  'לוד',
  'אלעד',
  'שוהם',
  'יהוד',
  'יבנה',
  'גדרה',
  'עפולה',
  'נהריה',
  'כרמיאל',
  'טבריה',
  'צפת',
  'אילת',
  'נריה',
  'טירה',
  'טייבה',
  'קלנסווה',
  "ג'לג'וליה",
  'ג׳לג׳וליה',
  'אריאל',
  'עכו',
];

const SORTED_CITIES = [...KNOWN_ISRAELI_CITIES].sort((a, b) => b.length - a.length);
const CITY_PATTERN_STR = SORTED_CITIES.map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
const CITY_AT_END_RE = new RegExp(`(?:^|[\\s,\\-])(${CITY_PATTERN_STR})\\s*$`, 'i');

const PRODUCT_LINE_GUARD_RE =
  /^\s*\d+(?:\.\d+)?\s*(?:שק|שקים|בלה|בלות|באלה|באלות|משטח|משטחים|קרטון|קרטונים|דלי|דליים|ג['׳]?ריקן|גליל|גלילים|מ["״']?ק|לוח|לוחות|יח['׳]?|יחידות|ק["״']?ג|קג)\b/i;
const METADATA_GUARD_RE =
  /(?:new\s+client\s+at\s+id|client\s+id|contact\s+id|@(?:lid|g\.us|c\.us|s\.whatsapp\.net)|^lid_\d+$)/i;

const EMPTY_RESULT: ExtractedAddressResult = {
  address: '',
  street: '',
  houseNumber: '',
  city: '',
  partial: false,
  missingHouseNumber: false,
  missingFields: [],
  source: 'none',
};

function cleanStreetText(raw: string): string {
  return String(raw || '')
    .replace(/^[•*\-–—:,.\s]+/, '')
    .replace(/[,.\s\-–—]+$/, '')
    .replace(/^(?:ב|ל)\s+(?=רחוב|רח['׳]|שדרות|שד['׳]|דרך)\b/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseAddressParts(candidate: string, source: 'labeled' | 'explicit_street_city'): ExtractedAddressResult {
  const cleaned = cleanStreetText(candidate);
  if (!cleaned || cleaned.length < 4) return EMPTY_RESULT;

  const cityMatch = cleaned.match(CITY_AT_END_RE);
  const city = cityMatch ? cityMatch[1].trim() : '';
  const beforeCity = city ? cleaned.slice(0, cityMatch!.index).replace(/[,.\s\-–—]+$/, '').trim() : cleaned;

  const houseMatch = beforeCity.match(/^(.*?)\s+(\d{1,4}[א-תa-zA-Z]?)\s*$/);
  if (houseMatch) {
    const street = cleanStreetText(houseMatch[1]);
    const houseNumber = houseMatch[2].trim();
    if (street.length >= 2 && !/^\d+$/.test(street)) {
      return {
        address: cleaned,
        street,
        houseNumber,
        city,
        partial: false,
        missingHouseNumber: false,
        missingFields: [],
        source,
      };
    }
  }

  // No house number present — mark as partial WITHOUT guessing any house number or city!
  const missingFields: string[] = [];
  if (city || /^(?:רחוב|רח['׳]|שדרות|שד['׳]|דרך)\s+/i.test(beforeCity)) {
    missingFields.push('חסר מספר בית');
  }
  return {
    address: cleaned,
    street: cleanStreetText(beforeCity),
    houseNumber: '',
    city,
    partial: missingFields.length > 0,
    missingHouseNumber: missingFields.length > 0,
    missingFields,
    source,
  };
}

/**
 * Extracts explicit Israeli street/house/city addresses from free Hebrew text.
 * Never guesses a house number or city that was not explicitly written.
 * Returns partial=true + missingFields=['חסר מספר בית'] when street+city appear without house number.
 */
export function extractHebrewAddressFromText(rawText: string): ExtractedAddressResult {
  const text = String(rawText || '').trim();
  if (!text) return EMPTY_RESULT;

  // Priority 1: explicitly labeled address ("כתובת:", "אתר:", "יעד:", "לאתר", "אספקה ל")
  const labeledMatch = text.match(/(?:כתובת|יעד|לאתר|אתר|אספקה\s+ל)\s*[:\-]?\s*([^\n;|]{3,80})/i);
  if (labeledMatch) {
    const candidate = labeledMatch[1]
      .replace(/\s+(?:למחר|היום|מחר|בבוקר|בשעה|בוקר|צהריים|דחוף|מנוף|פריקה).*$/i, '')
      .trim();
    if (candidate && !METADATA_GUARD_RE.test(candidate)) {
      return parseAddressParts(candidate, 'labeled');
    }
  }

  // Priority 2: unlabeled line containing an explicit Israeli city
  const lines = text
    .split(/\r?\n|;/)
    .map((l) => l.replace(/^[•*\-–—]+\s*/, '').trim())
    .filter(Boolean);

  for (const rawLine of lines) {
    if (METADATA_GUARD_RE.test(rawLine)) continue;
    if (PRODUCT_LINE_GUARD_RE.test(rawLine)) continue;
    // Strip leading serial prefix like "13: "
    const line = rawLine.replace(/^\d{1,6}\s*:\s+(?=\S)/, '').trim();
    // Skip trailing time/request clauses on the same line
    const trimmedClause = line
      .replace(/[,.\s]+(?:למחר|היום|מחר|עוד\s+היום|בבוקר|לבוקר|בשעה\s*\d{1,2}(?::\d{2})?|בבקשה|תודה|דחוף|פריקת\s*מנוף|מנוף).*$/i, '')
      .trim();

    if (!CITY_AT_END_RE.test(trimmedClause)) continue;
    // Avoid capturing long prose product sentences mentioning a city after a product verb
    if (/(?:מלט|חול|סומסום|טיט|דבק|רובה|בלוק|גבס|רשת|פריימר|סיקה|קרטון|שק|בלה|משטח)/i.test(trimmedClause)) {
      const subAddrMatch = trimmedClause.match(
        new RegExp(`((?:רחוב|רח['׳]|שדרות|דרך)\\s+[^,;|]{2,35}\\s+(?:${CITY_PATTERN_STR}))\\s*$`, 'i'),
      );
      if (subAddrMatch) {
        return parseAddressParts(subAddrMatch[1], 'explicit_street_city');
      }
      continue;
    }

    // Must have at least a street word before the city (not just a city name alone)
    const cityMatch = trimmedClause.match(CITY_AT_END_RE);
    if (!cityMatch) continue;
    const beforeCity = cleanStreetText(trimmedClause.slice(0, cityMatch.index));
    if (!beforeCity || beforeCity.length < 2) continue;
    if (/^(?:ל|ב|מ|אל|עד|מול)$/.test(beforeCity)) continue;

    // Require either a house number OR an explicit street marker ("רחוב"/"רח'"/"שדרות"/"דרך")
    const hasHouseNumber = /\s\d{1,4}[א-תa-zA-Z]?\s*$/.test(beforeCity);
    const hasStreetKeyword = /^(?:רחוב|רח['׳]|שדרות|שד['׳]|דרך)\s+\S+/i.test(beforeCity);
    if (!hasHouseNumber && !hasStreetKeyword) continue;

    return parseAddressParts(`${beforeCity} ${cityMatch[1].trim()}`, 'explicit_street_city');
  }

  return EMPTY_RESULT;
}
