import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export function resolveSafePath(baseDir: string, relativeName: string): string {
  const safeBase = path.resolve(baseDir);
  const cleaned = String(relativeName || '').trim();
  if (!cleaned || cleaned.includes('\0')) {
    throw new Error('Invalid file path');
  }
  const resolved = path.resolve(safeBase, cleaned);
  if (resolved !== safeBase && !resolved.startsWith(safeBase + path.sep)) {
    throw new Error('Path escapes allowed base directory');
  }
  return resolved;
}

export async function ensureDir(dirPath: string): Promise<void> {
  await fs.mkdir(dirPath, { recursive: true });
}

export async function readJsonFile<T>(filePath: string, fallback: T): Promise<T> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    if (!raw.trim()) return fallback;
    return JSON.parse(raw) as T;
  } catch (err) {
    const code = typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
    if (code === 'ENOENT') return fallback;
    console.warn(`[JsonAtomic] Failed reading ${path.basename(filePath)}, using fallback.`);
    return fallback;
  }
}

const writeQueues = new Map<string, Promise<void>>();

export async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
  const resolved = path.resolve(filePath);
  const previous = writeQueues.get(resolved) || Promise.resolve();

  const next = previous
    .catch(() => {})
    .then(async () => {
      await ensureDir(path.dirname(resolved));
      const tmpName = `${path.basename(resolved)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
      const tmpPath = path.join(path.dirname(resolved), tmpName);
      const serialized = JSON.stringify(data, null, 2);
      const handle = await fs.open(tmpPath, 'w', 0o600);
      try {
        await handle.writeFile(serialized, 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      await fs.rename(tmpPath, resolved);
    });

  writeQueues.set(resolved, next);
  try {
    await next;
  } finally {
    if (writeQueues.get(resolved) === next) {
      writeQueues.delete(resolved);
    }
  }
}
