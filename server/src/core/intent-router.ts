import type { ContactCircle } from '../types/index.ts';

export type DetectedIntent =
  | 'capabilities_report'
  | 'daily_report'
  | 'task_command'
  | 'order_request'
  | 'catalog_lookup'
  | 'sensitive_handoff'
  | 'general_chat';

export interface IntentRouteResult {
  intent: DetectedIntent;
  suggestedTools: Array<{ name: string; input: Record<string, unknown> }>;
}

export function routeIntent(text: string, circle: ContactCircle): IntentRouteResult {
  const clean = String(text || '').trim();
  if (!clean || circle === 'blocked') {
    return { intent: 'general_chat', suggestedTools: [] };
  }

  if (/(הציגי.*יכולות|כל היכולות|רשימת יכולות|מה היכולות|איזה כלים יש|מה את יודעת לעשות|capabilities)/i.test(clean)) {
    return {
      intent: 'capabilities_report',
      suggestedTools: [],
    };
  }

  if (circle === 'owner' && /דוח יומי|סיכום יומי|מה המצב/.test(clean)) {
    return {
      intent: 'daily_report',
      suggestedTools: [{ name: 'get_daily_report', input: {} }],
    };
  }

  if (circle === 'owner' && /משימה|תזכורת|תזכירי/.test(clean)) {
    return {
      intent: 'task_command',
      suggestedTools: [{ name: 'manage_task', input: { action: 'list' } }],
    };
  }

  if (circle === 'family' || circle === 'friend') {
    if (/כסף|מזונות|עו["״]?ד|משפטי|בית משפט|תשלום|דחוף/.test(clean)) {
      return {
        intent: 'sensitive_handoff',
        suggestedTools: [
          {
            name: 'handoff_to_human',
            input: {
              reason: 'נושא אישי / כספי / משפטי רגיש',
              summary: clean.slice(0, 300),
              privateForRami: true,
            },
          },
        ],
      };
    }
    return { intent: 'general_chat', suggestedTools: [] };
  }

  if (/(\d+\s*(?:שק|שקים|משטח|משטחים|בלה|בלות|מלט|בלוק|חול|דבק|מנוף)|הזמנה|להזמין)/.test(clean)) {
    return {
      intent: 'order_request',
      suggestedTools: [{ name: 'normalize_order', input: { text: clean } }],
    };
  }

  if (/מק["״]?ט|מלט|חול|איטונג|בלוק|דבק|טיט|גבס|ברזל|מנוף|פקדון|60060|18075/.test(clean)) {
    return {
      intent: 'catalog_lookup',
      suggestedTools: [{ name: 'lookup_logistics_product', input: { query: clean } }],
    };
  }

  return { intent: 'general_chat', suggestedTools: [] };
}
