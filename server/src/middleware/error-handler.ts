import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

export interface RequestWithId extends Request {
  requestId?: string;
}

export class HttpError extends Error {
  status: number;
  expose: boolean;

  constructor(status: number, message: string, expose = true) {
    super(message);
    this.status = status;
    this.expose = expose;
  }
}

export function attachRequestId(req: RequestWithId, res: Response, next: NextFunction): void {
  const incoming = String(req.headers['x-request-id'] || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  const requestId = incoming || crypto.randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
}

export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  next();
}

export function notFoundHandler(req: RequestWithId, res: Response): void {
  res.status(404).json({
    ok: false,
    error: 'Not found',
    requestId: req.requestId || '',
  });
}

export function errorHandler(err: unknown, req: RequestWithId, res: Response, _next: NextFunction): void {
  const requestId = req.requestId || '';
  if (err instanceof HttpError) {
    res.status(err.status).json({
      ok: false,
      error: err.expose ? err.message : 'Request failed',
      requestId,
    });
    return;
  }

  const maybeStatus = typeof err === 'object' && err !== null && 'status' in err
    ? Number((err as { status?: unknown }).status)
    : 0;
  const status = maybeStatus >= 400 && maybeStatus < 600 ? maybeStatus : 500;
  const message = status === 400 || status === 413
    ? 'Invalid request payload'
    : 'Internal server error';

  // Log internally without exposing stack traces to HTTP clients.
  const detail = err instanceof Error ? err.message : String(err);
  console.error(`[ErrorHandler] requestId=${requestId} status=${status}: ${detail}`);

  res.status(status).json({
    ok: false,
    error: message,
    requestId,
  });
}
