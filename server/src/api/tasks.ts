import { Router } from 'express';
import type { NoaEngine } from '../core/noa-engine.ts';

export function createTasksRouter(engine: NoaEngine): Router {
  const router = Router();

  router.get('/api/tasks', (_req, res) => {
    const tasks = engine.tasks.list();
    res.json({ ok: true, count: tasks.length, tasks });
  });

  router.post('/api/tasks', async (req, res, next) => {
    try {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const title = String(body.title || '').trim();
      if (!title) {
        res.status(400).json({ ok: false, error: 'title is required' });
        return;
      }
      const task = await engine.tasks.create({
        title,
        kind: body.kind === 'private' ? 'private' : 'work',
        dueDate: body.dueDate ? String(body.dueDate) : '',
        dow: typeof body.dow === 'number' ? body.dow : null,
        dueTime: body.dueTime ? String(body.dueTime) : '',
        place: body.place ? String(body.place) : '',
        notify: body.notify !== false,
        children: Array.isArray(body.children) ? body.children.map(String) : [],
      });
      res.status(201).json({ ok: true, task });
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/tasks/test-run', (_req, res) => {
    const active = engine.tasks.list().filter((t) => t.status === 'active');
    res.json({ ok: true, dryRun: true, count: active.length, tasks: active });
  });

  router.post('/api/tasks/:id/test', async (req, res, next) => {
    try {
      const task = engine.tasks.get(String(req.params.id));
      if (!task) {
        res.status(404).json({ ok: false, error: 'Task not found' });
        return;
      }
      const pushRes = await engine.oneSignal.sendToOwner({
        title: `בדיקת תזכורת · ${task.title}`,
        message: `${task.dueDate || ''} ${task.dueTime || ''}`.trim() || task.title,
        category: 'task_test',
      });
      res.json({ ok: true, task, push: pushRes });
    } catch (err) {
      next(err);
    }
  });

  router.post('/api/tasks/:id/activate', async (req, res, next) => {
    try {
      const updated = await engine.tasks.updateStatus(String(req.params.id), 'active');
      if (!updated) {
        res.status(404).json({ ok: false, error: 'Task not found' });
        return;
      }
      res.json({ ok: true, task: updated });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
