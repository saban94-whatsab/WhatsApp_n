import crypto from 'node:crypto';
import type { NoaTask } from '../types/index.ts';
import { readJsonFile, resolveSafePath, writeJsonAtomic } from './json-atomic.ts';

interface PersistedTaskStore {
  version: number;
  tasks: NoaTask[];
}

export class TaskStore {
  private readonly filePath: string;
  private tasks: NoaTask[] = [];
  private initialized = false;

  constructor(options: { dataDir: string }) {
    this.filePath = resolveSafePath(options.dataDir, 'noa_tasks.json');
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    const loaded = await readJsonFile<PersistedTaskStore>(this.filePath, { version: 2, tasks: [] });
    this.tasks = Array.isArray(loaded.tasks) ? loaded.tasks : [];
    this.initialized = true;
  }

  list(): NoaTask[] {
    return [...this.tasks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  get(id: string): NoaTask | null {
    return this.tasks.find((t) => t.id === id) || null;
  }

  async create(input: {
    title: string;
    kind?: 'work' | 'private';
    dueDate?: string;
    dow?: number | null;
    dueTime?: string;
    place?: string;
    notify?: boolean;
    children?: string[];
  }): Promise<NoaTask> {
    await this.init();
    const title = String(input.title || '').trim().slice(0, 240);
    if (!title) {
      throw new Error('Task title is required');
    }
    const now = new Date().toISOString();
    const task: NoaTask = {
      id: `task_${crypto.randomBytes(4).toString('hex')}`,
      status: 'active',
      kind: input.kind === 'private' ? 'private' : 'work',
      title,
      dueDate: String(input.dueDate || '').slice(0, 32),
      dow: typeof input.dow === 'number' && input.dow >= 0 && input.dow <= 6 ? input.dow : null,
      dueTime: String(input.dueTime || '').slice(0, 16),
      place: String(input.place || '').slice(0, 160),
      notify: input.notify !== false,
      children: Array.isArray(input.children)
        ? input.children.map((c) => String(c || '').trim().slice(0, 60)).filter(Boolean).slice(0, 10)
        : [],
      lastRunAt: '',
      createdAt: now,
      updatedAt: now,
    };
    this.tasks.unshift(task);
    await this.flush();
    return task;
  }

  async updateStatus(id: string, status: NoaTask['status']): Promise<NoaTask | null> {
    await this.init();
    const task = this.tasks.find((t) => t.id === id);
    if (!task) return null;
    task.status = status;
    task.updatedAt = new Date().toISOString();
    await this.flush();
    return task;
  }

  async markExecuted(id: string): Promise<NoaTask | null> {
    await this.init();
    const task = this.tasks.find((t) => t.id === id);
    if (!task) return null;
    const now = new Date().toISOString();
    task.lastRunAt = now;
    task.updatedAt = now;
    await this.flush();
    return task;
  }

  count(): number {
    return this.tasks.length;
  }

  async flush(): Promise<void> {
    await writeJsonAtomic(this.filePath, {
      version: 2,
      tasks: this.tasks,
    } satisfies PersistedTaskStore);
  }
}
