import type { ContactCircle } from '../types/index.ts';

export const CIRCLE_TOOL_ALLOWLIST: Record<ContactCircle, ReadonlySet<string>> = {
  blocked: new Set<string>(),
  family: new Set<string>(['find_customer', 'search_semantic_memory', 'handoff_to_human']),
  friend: new Set<string>(['find_customer', 'search_semantic_memory', 'handoff_to_human']),
  unknown: new Set<string>(['find_customer', 'lookup_logistics_product', 'handoff_to_human']),
  customer: new Set<string>([
    'find_customer',
    'lookup_logistics_product',
    'normalize_order',
    'search_semantic_memory',
    'handoff_to_human',
  ]),
  owner: new Set<string>([
    'find_customer',
    'lookup_logistics_product',
    'normalize_order',
    'search_semantic_memory',
    'save_semantic_memory',
    'manage_task',
    'handoff_to_human',
    'inject_knowledge',
    'get_daily_report',
  ]),
};

export function isToolAllowedForCircle(circle: ContactCircle, toolName: string): boolean {
  const allow = CIRCLE_TOOL_ALLOWLIST[circle];
  if (!allow) return false;
  return allow.has(toolName);
}

export function getAllowedToolNames(circle: ContactCircle): string[] {
  return Array.from(CIRCLE_TOOL_ALLOWLIST[circle] || []);
}
