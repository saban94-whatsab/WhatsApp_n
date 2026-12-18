import express, { type Express } from 'express';
import type http from 'node:http';
import type { ServerConfig } from '../types/index.ts';
import type { WhatsappBridgeAdapter } from '../integrations/whatsapp-bridge.ts';
import { NoaEngine } from '../core/noa-engine.ts';
import { registerApiRoutes } from '../api/routes.ts';
import { createCorsMiddleware } from '../middleware/cors.ts';
import {
  attachRequestId,
  errorHandler,
  notFoundHandler,
  securityHeaders,
} from '../middleware/error-handler.ts';
import { createRateLimitMiddleware } from '../middleware/rate-limit.ts';
import { LifecycleManager } from './lifecycle.ts';

export interface BootstrappedServer {
  app: Express;
  engine: NoaEngine;
  lifecycle: LifecycleManager;
  start: () => Promise<http.Server>;
  stop: () => Promise<void>;
}

export async function bootstrapServer(
  config: ServerConfig,
  options: { bridge?: WhatsappBridgeAdapter } = {},
): Promise<BootstrappedServer> {
  const lifecycle = new LifecycleManager();
  const engine = new NoaEngine(config, options.bridge);
  await engine.init();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(attachRequestId);
  app.use(securityHeaders);
  app.use(createCorsMiddleware(config));
  app.use(
    createRateLimitMiddleware({
      windowMs: config.rateLimitWindowMs,
      maxRequests: config.rateLimitMaxRequests,
    }),
  );
  app.use(
    express.json({
      limit: config.maxBodyBytes,
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf);
      },
    }),
  );
  app.use(express.urlencoded({ extended: false, limit: config.maxBodyBytes }));

  registerApiRoutes(app, engine);

  app.use(notFoundHandler);
  app.use(errorHandler);

  let httpServer: http.Server | null = null;

  lifecycle.register('http-server', async () => {
    if (!httpServer) return;
    await new Promise<void>((resolve) => {
      httpServer?.close(() => resolve());
    });
    httpServer = null;
  });

  lifecycle.register('noa-engine', async () => {
    await engine.flushAndClose();
  });

  const start = async (): Promise<http.Server> => {
    return new Promise<http.Server>((resolve, reject) => {
      const server = app.listen(config.port, config.host, () => {
        httpServer = server;
        resolve(server);
      });
      server.once('error', reject);
    });
  };

  const stop = async (): Promise<void> => {
    await lifecycle.shutdown('programmatic_stop');
  };

  return { app, engine, lifecycle, start, stop };
}
