/**
 * Recursively removes any `undefined` properties (and `undefined` array items)
 * before writing payloads to Firestore (`setDoc`, `updateDoc`, `batch.set`, `batch.update`).
 *
 * Preserves Firestore sentinels (`FieldValue` / `serverTimestamp()`), `Timestamp`,
 * `Date`, `GeoPoint`, and other non-plain class instances untouched.
 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function sanitizeFirestorePayload<T>(input: T): T {
  if (input === null || input === undefined) {
    return input;
  }

  if (Array.isArray(input)) {
    const cleaned: unknown[] = [];
    for (const item of input) {
      if (item === undefined) continue;
      cleaned.push(sanitizeFirestorePayload(item));
    }
    return cleaned as unknown as T;
  }

  if (isPlainObject(input)) {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input)) {
      if (value === undefined) continue;
      result[key] = sanitizeFirestorePayload(value);
    }
    return result as T;
  }

  // Primitives, Date, Firestore Timestamp / FieldValue / serverTimestamp() sentinels
  return input;
}
