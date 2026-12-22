import type { Request, Response, NextFunction } from 'express';
import type { ServerConfig } from '../types/index.ts';

const ALLOWED_METHODS = 'GET,POST,PUT,PATCH,DELETE,OPTIONS';
const ALLOWED_HEADERS =
  'Content-Type,Authorization,Accept,Last-Event-ID,X-Request-Id,X-Requested-With,X-Noa-Secret,X-API-Key,Cache-Control,Pragma,ngrok-skip-browser-warning,bypass-tunnel-reminder';

function isAllowedOrigin(origin: string, config: ServerConfig): boolean {
  if (!origin) return false;
  if (config.allowedOrigins.includes(origin)) return true;
  if (!config.isProd) {
    try {
      const parsed = new URL(origin);
      if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

export function createCorsMiddleware(config: ServerConfig) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const reqPath = String(req.path || '');
    if (reqPath.startsWith('/control/v1') || reqPath.startsWith('/bridge/v1')) {
      if (req.method === 'OPTIONS') {
        res.status(403).json({ ok: false, error: 'cors_disabled_for_private_route' });
        return;
      }
      next();
      return;
    }

    const origin = String(req.headers.origin || '').trim();
    if (origin && isAllowedOrigin(origin, config)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', ALLOWED_METHODS);
      res.setHeader('Access-Control-Allow-Headers', ALLOWED_HEADERS);
      res.setHeader('Access-Control-Max-Age', '86400');
      if (req.headers['access-control-request-private-network'] === 'true') {
        res.setHeader('Access-Control-Allow-Private-Network', 'true');
      }
    }

    if (req.method === 'OPTIONS') {
      if (origin && !isAllowedOrigin(origin, config)) {
        res.status(403).json({ ok: false, error: 'Origin not allowed' });
        return;
      }
      res.status(204).end();
      return;
    }

    next();
  };
}
