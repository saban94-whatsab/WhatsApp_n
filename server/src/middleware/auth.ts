import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import type { ServerConfig } from '../types/index.ts';

function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    // Compare against dummy buffer of same length to reduce timing differences.
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function isLoopbackAddress(rawIp: string | undefined): boolean {
  if (!rawIp) return false;
  const ip = rawIp.trim();
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

function extractSuppliedSecret(req: Request): string {
  const authHeader = String(req.headers.authorization || '').trim();
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  const customHeader = String(req.headers['x-noa-secret'] || '').trim();
  if (customHeader) return customHeader;
  return '';
}

export function createAuthMiddleware(config: ServerConfig) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const expected = config.serverSecret;
    if (!expected) {
      if (config.allowUnauthLoopbackDev && isLoopbackAddress(req.socket.remoteAddress || req.ip)) {
        next();
        return;
      }
      res.status(503).json({
        ok: false,
        error: 'Server authentication secret is not configured',
      });
      return;
    }

    const supplied = extractSuppliedSecret(req);
    if (!supplied || !constantTimeEqual(supplied, expected)) {
      res.status(401).json({
        ok: false,
        error: 'Unauthorized',
      });
      return;
    }

    next();
  };
}
