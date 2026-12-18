import type { Request, Response, NextFunction } from 'express';

interface BucketEntry {
  timestamps: number[];
}

export function createRateLimitMiddleware(options: {
  windowMs: number;
  maxRequests: number;
  maxTrackedClients?: number;
}) {
  const windowMs = Math.max(1000, options.windowMs);
  const maxRequests = Math.max(1, options.maxRequests);
  const maxClients = Math.max(100, options.maxTrackedClients ?? 5000);
  const buckets = new Map<string, BucketEntry>();

  const prune = (now: number) => {
    const cutoff = now - windowMs;
    for (const [key, entry] of buckets.entries()) {
      const kept = entry.timestamps.filter((ts) => ts > cutoff);
      if (kept.length === 0) buckets.delete(key);
      else entry.timestamps = kept;
    }
    if (buckets.size > maxClients) {
      const excess = buckets.size - maxClients;
      let removed = 0;
      for (const key of buckets.keys()) {
        buckets.delete(key);
        removed += 1;
        if (removed >= excess) break;
      }
    }
  };

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const clientKey = String(req.socket.remoteAddress || req.ip || 'unknown').slice(0, 128);
    if (buckets.size > maxClients * 0.9) {
      prune(now);
    }

    const cutoff = now - windowMs;
    const entry = buckets.get(clientKey) || { timestamps: [] };
    entry.timestamps = entry.timestamps.filter((ts) => ts > cutoff);

    if (entry.timestamps.length >= maxRequests) {
      res.setHeader('Retry-After', String(Math.ceil(windowMs / 1000)));
      res.status(429).json({
        ok: false,
        error: 'Too many requests',
      });
      return;
    }

    entry.timestamps.push(now);
    buckets.set(clientKey, entry);
    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, maxRequests - entry.timestamps.length)));
    next();
  };
}
