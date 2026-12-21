import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import type { ServerConfig } from '../types/index.ts';

export function constantTimeTokenEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function isLoopbackSocket(rawIp: string | undefined): boolean {
  if (!rawIp) return false;
  const ip = rawIp.trim();
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

export function extractBearerOrHeaderToken(req: Request, headerNames: string[]): string {
  const authHeader = String(req.headers.authorization || '').trim();
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  for (const name of headerNames) {
    const val = String(req.headers[name.toLowerCase()] || '').trim();
    if (val) return val;
  }
  return '';
}

export function isBridgeTokenSupplied(req: Request, config: ServerConfig): boolean {
  if (!config.bridgeReadOnlyToken) return false;
  const supplied = extractBearerOrHeaderToken(req, ['x-bridge-token', 'x-api-key', 'x-noa-secret']);
  if (!supplied) return false;
  return constantTimeTokenEqual(supplied, config.bridgeReadOnlyToken);
}

export function createBridgeReadOnlyAuthMiddleware(config: ServerConfig) {
  return (req: Request, res: Response, next: NextFunction): void => {
    // Bridge is STRICTLY read-only: GET and HEAD only.
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(405).json({
        ok: false,
        readOnly: true,
        error: 'Bridge is strictly read-only (GET/HEAD only)',
      });
      return;
    }

    const expected = config.bridgeReadOnlyToken;
    if (!expected || expected.length < 32) {
      res.status(503).json({
        ok: false,
        readOnly: true,
        error: 'Bridge read-only token is missing or too short (minimum 32 characters)',
      });
      return;
    }

    const supplied = extractBearerOrHeaderToken(req, ['x-bridge-token', 'x-api-key']);
    if (!supplied || !constantTimeTokenEqual(supplied, expected)) {
      res.status(401).json({
        ok: false,
        readOnly: true,
        error: 'Unauthorized',
      });
      return;
    }

    next();
  };
}

export function createControlWriteAuthMiddleware(config: ServerConfig) {
  return (req: Request, res: Response, next: NextFunction): void => {
    // Hard separation: Muse read-only bridge token can NEVER access control write routes.
    if (isBridgeTokenSupplied(req, config)) {
      res.status(403).json({
        ok: false,
        error: 'Bridge read-only token is forbidden on control write routes',
      });
      return;
    }

    // Control write API is loopback-only.
    if (!isLoopbackSocket(req.socket.remoteAddress || req.ip)) {
      res.status(403).json({
        ok: false,
        error: 'Control write API is restricted to local loopback',
      });
      return;
    }

    const expected = config.controlWriteToken || config.serverSecret;
    if (!expected) {
      res.status(503).json({
        ok: false,
        error: 'Control write token is not configured',
      });
      return;
    }

    const supplied = extractBearerOrHeaderToken(req, ['x-control-token', 'x-noa-secret', 'x-api-key']);
    if (!supplied || !constantTimeTokenEqual(supplied, expected)) {
      res.status(401).json({
        ok: false,
        error: 'Unauthorized',
      });
      return;
    }

    next();
  };
}

/**
 * Strict auth middleware for /control/v1/approved-reply* routes.
 * - Accepts ONLY NOA_CONTROL_WRITE_TOKEN (NO fallback to NOA_SERVER_SECRET).
 * - Fail-closed (503) if missing, shorter than 32 chars, or equal to bridgeReadOnlyToken.
 * - Muse read-only bridge token is ALWAYS rejected with 403.
 * - Loopback socket check (compatible with local Tailscale Serve proxy).
 * - Constant-time token comparison.
 */
export function createApprovedReplyAuthMiddleware(config: ServerConfig) {
  return (req: Request, res: Response, next: NextFunction): void => {
    // Reject cross-origin preflights or CORS attempts with zero CORS headers.
    if (req.method === 'OPTIONS') {
      res.status(403).json({ ok: false, error: 'cors_disabled_for_control_route' });
      return;
    }

    const expected = String(config.controlWriteToken || '').trim();
    const readOnlyToken = String(config.bridgeReadOnlyToken || '').trim();
    const supplied = extractBearerOrHeaderToken(req, ['x-control-token']);
    const anySupplied =
      supplied || extractBearerOrHeaderToken(req, ['x-bridge-token', 'x-api-key', 'x-noa-secret']);

    // Hard separation: Muse read-only bridge token can NEVER access approved-reply routes.
    if (
      readOnlyToken &&
      ((supplied && constantTimeTokenEqual(supplied, readOnlyToken)) ||
        (anySupplied && constantTimeTokenEqual(anySupplied, readOnlyToken)))
    ) {
      res.status(403).json({
        ok: false,
        error: 'bridge_token_forbidden',
      });
      return;
    }

    // Fail-closed if dedicated NOA_CONTROL_WRITE_TOKEN is unset, too short, or collides with read token.
    if (!expected || expected.length < 32 || (readOnlyToken && constantTimeTokenEqual(expected, readOnlyToken))) {
      res.status(503).json({
        ok: false,
        error: 'control_write_token_not_configured',
      });
      return;
    }

    // Check raw socket address (Tailscale Serve connects via local loopback).
    if (!isLoopbackSocket(req.socket.remoteAddress)) {
      res.status(403).json({
        ok: false,
        error: 'control_route_loopback_only',
      });
      return;
    }

    if (!supplied || !constantTimeTokenEqual(supplied, expected)) {
      res.status(401).json({
        ok: false,
        error: 'unauthorized',
      });
      return;
    }

    next();
  };
}

