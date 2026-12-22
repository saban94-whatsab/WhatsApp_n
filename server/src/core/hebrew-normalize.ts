/**
 * Canonical Hebrew text normalizer shared by group intake and classification.
 * - Cleans repeated whitespace, unifies quotes/apostrophes, strips bidi marks (RLM/LRM),
 *   zero-width chars, BOM, control chars, and unpaired UTF-16 surrogates.
 * - Preserves numbers, SKUs, dots (e.g. maps.google), hyphens, quantities, and names.
 * - Non-string inputs (null, undefined, number, object) safely return ''.
 */
export function normalizeHebrewServer(input: unknown = ''): string {
  if (typeof input !== 'string') return '';
  if (!input) return '';

  // Remove lone/unpaired UTF-16 surrogates so downstream regex/JSON never chokes.
  const withoutLoneSurrogates = input.replace(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
    '',
  );

  return withoutLoneSurrogates
    // Remove bidi directional marks (LRM/RLM/embedding/isolate), zero-width chars, and BOM.
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    // Remove ASCII & C1 control chars (preserve tabs/newlines temporarily to collapse as space).
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, ' ')
    // Unify Hebrew geresh / curly single quotes to ASCII apostrophe.
    .replace(/[\u05F3\u2018\u2019\u2032`]/g, "'")
    // Unify Hebrew gershayim / curly double quotes to ASCII double quote.
    .replace(/[\u05F4\u201C\u201D\u2033]/g, '"')
    // Collapse repeated whitespace.
    .replace(/\s+/g, ' ')
    .trim();
}
