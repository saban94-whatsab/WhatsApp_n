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

export interface ToolHealthState {
  status: 'untested' | 'ok' | 'failed';
  lastError?: string;
  lastCheckedAt?: string;
  runCount: number;
  failCount: number;
}

export interface CapabilityReport {
  registered: string[];
  available: string[];
  failed: Array<{ tool: string; error: string }>;
  requiresPermission: string[];
  untested: string[];
  formattedText: string;
}

const MAX_AUDIT_ENTRIES = 500;

export class BrainToolRegistry {
  private readonly tools = new Map<string, RegisteredTool>();
  private readonly health = new Map<string, ToolHealthState>();
  private auditLog: ToolAuditEntry[] = [];

  register(schema: ToolSchema, handler: ToolHandler): void {
    this.tools.set(schema.name, { schema, handler });
    if (!this.health.has(schema.name)) {
      this.health.set(schema.name, { status: 'untested', runCount: 0, failCount: 0 });
    }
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

  getToolHealth(): Record<string, ToolHealthState> {
    const out: Record<string, ToolHealthState> = {};
    for (const [name, state] of this.health.entries()) {
      out[name] = { ...state };
    }
    return out;
  }

  buildCapabilitiesReport(
    circle: ContactCircle,
    providerStatus?: { active: string; geminiConfigured: boolean; claudeConfigured: boolean; lastProviderFailure?: { provider: string; kind: string; status: number | null } | null },
  ): CapabilityReport {
    const registered: string[] = [];
    const available: string[] = [];
    const failed: Array<{ tool: string; error: string }> = [];
    const requiresPermission: string[] = [];
    const untested: string[] = [];

    for (const { schema } of this.tools.values()) {
      registered.push(schema.name);
      const allowed = isToolAllowedForCircle(circle, schema.name) && schema.allowedCircles.includes(circle);
      const state = this.health.get(schema.name) || { status: 'untested', runCount: 0, failCount: 0 };

      if (!allowed) {
        requiresPermission.push(schema.name);
        continue;
      }

      if (state.status === 'failed') {
        failed.push({ tool: schema.name, error: state.lastError || 'execution_failed' });
      } else if (state.status === 'ok') {
        available.push(schema.name);
      } else {
        untested.push(schema.name);
      }
    }

    const lines: string[] = [
      '📋 דוח יכולות אמיתי מתוך מאגר הכלים (ללא הצהרות שווא):',
      `• כלים רשומים (${registered.length}): ${registered.join(', ') || 'אין'}`,
      `• כלים זמינים שאומתו בריצה (${available.length}): ${available.join(', ') || 'אין כלים שאומתו עדיין'}`,
      `• כלים שהחיבור/הרצה שלהם נכשלה (${failed.length}): ${failed.length ? failed.map((f) => `${f.tool} (${f.error})`).join(', ') : 'אין'}`,
      `• כלים שדורשים הרשאה גבוהה יותר (${requiresPermission.length}): ${requiresPermission.join(', ') || 'אין'}`,
      `• כלים שטרם נבדקו בריצה בפועל (${untested.length}): ${untested.join(', ') || 'אין'}`,
    ];

    if (providerStatus) {
      lines.push(
        `• ספקי AI: פעיל=${providerStatus.active} | Gemini=${providerStatus.geminiConfigured ? 'מוגדר' : 'לא מוגדר'} | Claude=${providerStatus.claudeConfigured ? 'מוגדר' : 'לא מוגדר'}` +
          (providerStatus.lastProviderFailure
            ? ` | כשל אחרון: ${providerStatus.lastProviderFailure.provider} (${providerStatus.lastProviderFailure.kind})`
            : ''),
      );
    }

    return {
      registered,
      available,
      failed,
      requiresPermission,
      untested,
      formattedText: lines.join('\n'),
    };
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

    const prevHealth = this.health.get(name) || { status: 'untested', runCount: 0, failCount: 0 };
    try {
      const data = await entry.handler(input, ctx);
      this.health.set(name, {
        status: 'ok',
        lastCheckedAt: timestamp,
        runCount: prevHealth.runCount + 1,
        failCount: prevHealth.failCount,
      });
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
      this.health.set(name, {
        status: 'failed',
        lastError: msg.slice(0, 160),
        lastCheckedAt: timestamp,
        runCount: prevHealth.runCount + 1,
        failCount: prevHealth.failCount + 1,
      });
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
