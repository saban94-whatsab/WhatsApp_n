import type { Express } from 'express';
import type { NoaEngine } from '../core/noa-engine.ts';
import { createAuthMiddleware } from '../middleware/auth.ts';
import { createChatRouter } from './chat.ts';
import { createConfigRouter } from './config.ts';
import { createContactsRouter } from './contacts.ts';
import { createHealthRouter } from './health.ts';
import { createInquiriesRouter } from './inquiries.ts';
import { createMemoryRouter } from './memory.ts';
import { createOrdersRouter } from './orders.ts';
import { createTasksRouter } from './tasks.ts';
import { createWebhooksRouter } from './webhooks.ts';

export function registerApiRoutes(app: Express, engine: NoaEngine): void {
  const auth = createAuthMiddleware(engine.config);

  // Public health endpoints + authenticated status/live-snapshot/QR endpoints.
  app.use(createHealthRouter(engine, auth));

  // Webhook uses Meta verify token challenge.
  app.use(createWebhooksRouter(engine));

  // Protected API routers.
  app.use(auth, createChatRouter(engine));
  app.use(auth, createMemoryRouter(engine));
  app.use(auth, createContactsRouter(engine));
  app.use(auth, createOrdersRouter(engine));
  app.use(auth, createTasksRouter(engine));
  app.use(auth, createInquiriesRouter(engine));
  app.use(auth, createConfigRouter(engine));
}
