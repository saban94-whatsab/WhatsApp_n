import type {
  ContactCircle,
  ToolAuditEntry,
  ToolContext,
  ToolExecutionResult,
  ToolSchema,
} from '../types/index.ts';
import { isToolAllowedForCircle } from './permissions.ts';

export type ToolHandler = (input: Record<string, unknown>, ctx: ToolContext) => Promise<unknown> | unknown;

interface RegisteredTool {
  schema: ToolSchema;
  handler: ToolHandler;
}

const MAX_AUDIT_ENTRIES = 500;

export class BrainToolRegistry {
  private readonly tools = new Map<string, RegisteredTool>();
  private auditLog: ToolAuditEntry[] = [];

  register(schema: ToolSchema, handler: ToolHandler): void {
    this.tools.set(schema.name, { schema, handler });
  }

  getToolSchemasForCircle(circle: ContactCircle): ToolSchema[] {
    const out: ToolSchema[] = [];
    for (const { schema } of this.tools.values()) {
      if (isToolAllowedForCircle(circle, schema.name) && schema.allowedCircles.includes(circle)) {
        out.push(schema);
      }
    }
    return out;
  }

  getAllSchemas(): ToolSchema[] {
    return Array.from(this.tools.values()).map((t) => t.schema);
  }

  getAuditLog(limit = 50): ToolAuditEntry[] {
    return this.auditLog.slice(-Math.min(200, Math.max(1, limit)));
  }

  private pushAudit(entry: ToolAuditEntry): void {
    this.auditLog.push(entry);
    if (this.auditLog.length > MAX_AUDIT_ENTRIES) {
      this.auditLog = this.auditLog.slice(-MAX_AUDIT_ENTRIES);
    }
  }

  async execute(name: string, rawInput: Record<string, unknown>, ctx: ToolContext): Promise<ToolExecutionResult> {
    const timestamp = new Date().toISOString();
    const entry = this.tools.get(name);
    if (!entry) {
      this.pushAudit({
        timestamp,
        requestId: ctx.requestId,
        tool: name,
        circle: ctx.circle,
        phoneKey: ctx.phoneKey,
        allowed: false,
        ok: false,
        error: 'unknown_tool',
      });
      return { ok: false, tool: name, error: 'unknown_tool' };
    }

    const allowed = isToolAllowedForCircle(ctx.circle, name) && entry.schema.allowedCircles.includes(ctx.circle);
    if (!allowed) {
      this.pushAudit({
        timestamp,
        requestId: ctx.requestId,
        tool: name,
        circle: ctx.circle,
        phoneKey: ctx.phoneKey,
        allowed: false,
        ok: false,
        error: 'not_allowed',
      });
      return { ok: false, tool: name, error: 'not_allowed' };
    }

    const input = rawInput && typeof rawInput === 'object' ? rawInput : {};
    for (const reqField of entry.schema.required) {
      const value = input[reqField];
      if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) {
        this.pushAudit({
          timestamp,
          requestId: ctx.requestId,
          tool: name,
          circle: ctx.circle,
          phoneKey: ctx.phoneKey,
          allowed: true,
          ok: false,
          error: `missing_required_${reqField}`,
        });
        return { ok: false, tool: name, error: `missing_required_${reqField}` };
      }
    }

    try {
      const data = await entry.handler(input, ctx);
      this.pushAudit({
        timestamp,
        requestId: ctx.requestId,
        tool: name,
        circle: ctx.circle,
        phoneKey: ctx.phoneKey,
        allowed: true,
        ok: true,
      });
      return { ok: true, tool: name, data };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'tool_execution_failed';
      this.pushAudit({
        timestamp,
        requestId: ctx.requestId,
        tool: name,
        circle: ctx.circle,
        phoneKey: ctx.phoneKey,
        allowed: true,
        ok: false,
        error: msg,
      });
      return { ok: false, tool: name, error: msg };
    }
  }
}
