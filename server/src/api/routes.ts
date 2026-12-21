import type { Express } from 'express';
import type { NoaEngine } from '../core/noa-engine.ts';
import { createAuthMiddleware } from '../middleware/auth.ts';
import {
  createApprovedReplyAuthMiddleware,
  createBridgeReadOnlyAuthMiddleware,
  createControlWriteAuthMiddleware,
} from '../middleware/bridge-auth.ts';
import { createApprovedReplyRouter } from './approved-reply.ts';
import { createBridgeRouter } from './bridge.ts';
import { createChatRouter } from './chat.ts';
import { createConfigRouter } from './config.ts';
import { createContactsRouter } from './contacts.ts';
import { createControlRouter } from './control.ts';
import { createHealthRouter } from './health.ts';
import { createInquiriesRouter } from './inquiries.ts';
import { createMemoryRouter } from './memory.ts';
import { createOrdersRouter } from './orders.ts';
import { createTasksRouter } from './tasks.ts';
import { createWebhooksRouter } from './webhooks.ts';

export function registerApiRoutes(app: Express, engine: NoaEngine): void {
  const auth = createAuthMiddleware(engine.config);
  const bridgeReadAuth = createBridgeReadOnlyAuthMiddleware(engine.config);
  const controlWriteAuth = createControlWriteAuthMiddleware(engine.config);
  const approvedReplyAuth = createApprovedReplyAuthMiddleware(engine.config);

  // Public health endpoints + authenticated status/live-snapshot/QR endpoints.
  app.use(createHealthRouter(engine, auth));

  // Muse read-only control bridge (GET/HEAD /bridge/v1/* only, isolated MUSE_BRIDGE_TOKEN).
  app.use('/bridge/v1', bridgeReadAuth);
  app.use(createBridgeRouter(engine));

  // Narrow approval-gated reply route (NOA_CONTROL_WRITE_TOKEN only, >=32 chars, closed CORS).
  app.use('/control/v1', approvedReplyAuth);
  app.use(createApprovedReplyRouter(engine));

  // Webhook uses Meta verify token challenge.
  app.use(createWebhooksRouter(engine));

  // Local-only separate write-token API for control corrections & audit.
  app.use('/api/control', controlWriteAuth);
  app.use(createControlRouter(engine));

  // Protected API routers (explicitly reject MUSE_BRIDGE_TOKEN with 403).
  app.use(auth, createChatRouter(engine));
  app.use(auth, createMemoryRouter(engine));
  app.use(auth, createContactsRouter(engine));
  app.use(auth, createOrdersRouter(engine));
  app.use(auth, createTasksRouter(engine));
  app.use(auth, createInquiriesRouter(engine));
  app.use(auth, createConfigRouter(engine));
}
