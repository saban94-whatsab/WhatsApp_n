import {
  NoaMenuConfig,
  NoaServerConfig,
  NoaSubRouteQuestion,
} from '../types/noaServer';

export function toDirectMediaUrl(rawUrl: string): string {
  const u = String(rawUrl || '').trim();
  if (!u) return '';
  const driveMatch = u.match(/https?:\/\/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (driveMatch && driveMatch[1]) {
    return `https://drive.google.com/uc?export=download&id=${driveMatch[1]}`;
  }
  return u;
}

export const MENU_STAGE_4_IMAGE_URL =
  'https://raw.githubusercontent.com/saban94-whatsab/WhatsApp_n/refs/heads/main/public/MENU_STAGE_4.JPG';

export const BRANCH_HAHARASH_IMAGE_URL =
  'https://raw.githubusercontent.com/Saban-94/noa-invest/main/public/images/harash.jpg';

export const BRANCH_HATALMID_IMAGE_URL =
  'https://raw.githubusercontent.com/Saban-94/noa-invest/main/public/images/talmed.jpg';

export const WAZE_HAHARASH_URL =
  'https://waze.com/ul?q=%D7%94%D7%97%D7%A8%D7%A9+10+%D7%94%D7%95%D7%93+%D7%94%D7%A9%D7%A8%D7%95%D7%9F&navigate=yes';

export const WAZE_HATALMID_URL =
  'https://waze.com/ul?q=%D7%94%D7%AA%D7%9C%D7%9E%D7%99%D7%93+6+%D7%94%D7%95%D7%93+%D7%94%D7%A9%D7%A8%D7%95%D7%9F&navigate=yes';

export const DEFAULT_STAGE_4_SUB_QUESTIONS: NoaSubRouteQuestion[] = [
  {
    id: 'q_stage4_branches',
    promptText: '📍 תרצה שאציג לך כתובות ושעות של כל סניף?',
    buttons: [
      {
        id: 'btn_branches_all',
        label: 'כן, אשמח 👍',
        triggers: ['כן', 'כן אשמח', 'אשמח', 'סניפים', 'כתובות', 'שעות'],
        mediaCodes: ['BRANCH_HAHARASH', 'BRANCH_HATALMID'],
        imageUrls: [BRANCH_HAHARASH_IMAGE_URL, BRANCH_HATALMID_IMAGE_URL],
        replyText: [
          '📍 *סניפי ח. סבן חומרי בניין בע"מ* 🏗️',
          '',
          '🏢 *סניף החרש 10, הוד השרון (ראשי ולוגיסטיקה):*',
          "⏰ א'-ה': 06:30–17:00 | ו': 06:30–13:00",
          `🚗 ניווט Waze: ${WAZE_HAHARASH_URL}`,
          '',
          '🏢 *סניף התלמיד 6, הוד השרון (אולם תצוגה ופגישות):*',
          "⏰ א'-ה': 07:00–17:00 | ו': 07:00–13:00",
          `🚗 ניווט Waze: ${WAZE_HATALMID_URL}`,
          '',
          '👉 השב *0️⃣* לחזרה לתפריט הראשי.',
        ].join('\n'),
      },
      {
        id: 'btn_branches_no',
        label: 'לא, תודה',
        triggers: ['לא', 'לא תודה', 'תודה', 'מספיק'],
        replyText:
          'בשמחה רבה! 🙏 אם תצטרך עזרה נוספת, השב *0️⃣* לחזרה לתפריט הראשי או כתוב לי ישירות.',
      },
      {
        id: 'btn_branch_harash',
        label: 'סניף החרש 10',
        triggers: ['החרש', 'החרש 10', 'סניף החרש', 'סניף ראשי'],
        mediaCodes: ['BRANCH_HAHARASH'],
        imageUrls: [BRANCH_HAHARASH_IMAGE_URL],
        wazeUrl: WAZE_HAHARASH_URL,
        replyText: [
          '🏢 *סניף החרש 10, הוד השרון — ח. סבן חומרי בניין בע"מ*',
          "⏰ שעות פעילות: א'-ה' 06:30–17:00 | שישי 06:30–13:00",
          '📞 סידור והובלות: 077-2374865 | משרד: 09-7602010',
          `🚗 ניווט Waze: ${WAZE_HAHARASH_URL}`,
          '',
          '👉 השב *0️⃣* לחזרה לתפריט הראשי.',
        ].join('\n'),
      },
      {
        id: 'btn_branch_talmid',
        label: 'סניף התלמיד 6',
        triggers: ['התלמיד', 'התלמיד 6', 'סניף התלמיד', 'אולם תצוגה'],
        mediaCodes: ['BRANCH_HATALMID'],
        imageUrls: [BRANCH_HATALMID_IMAGE_URL],
        wazeUrl: WAZE_HATALMID_URL,
        replyText: [
          '🏢 *סניף התלמיד 6, הוד השרון — ח. סבן (אולם תצוגה ופגישות)*',
          "⏰ שעות פעילות: א'-ה' 07:00–17:00 | שישי 07:00–13:00",
          '📞 ראמי: 050-8860896 | משרד: 09-7602010',
          `🚗 ניווט Waze: ${WAZE_HATALMID_URL}`,
          '',
          '👉 השב *0️⃣* לחזרה לתפריט הראשי.',
        ].join('\n'),
      },
    ],
  },
];

export const MENU_STAGE_4 = {
  id: 'STAGE_4',
  triggers: ['4', '4️⃣', 'התקשר', 'ראמי', 'ח.סבן', 'ח. סבן', 'סידור', 'טלפון', 'חיוג'],
  menuLabel: '4️⃣ *התקשר לראמי ומוקדי ח.סבן* 📞',
  imageUrl: MENU_STAGE_4_IMAGE_URL,
  replyText: [
    '📞 *מוקדי קשר וחיוג — ח. סבן חומרי בניין (1994) בע"מ* 🏗️',
    '',
    '📱 *נייד ראמי (התקשר לראמי):*',
    '050-8860896',
    '',
    '🚚 *סידור והובלות:*',
    '077-2374865',
    '',
    '🏢 *משרד / ח. סבן:*',
    '09-7602010',
    '',
    '👉 השב *0️⃣* לחזרה לתפריט הראשי או כתוב ישירות מה צריך לסידור.',
  ].join('\n'),
  subQuestions: DEFAULT_STAGE_4_SUB_QUESTIONS,
} as const;

export function handleStage4AndZero<T = null>(
  rawInput = '',
  {onBackToMainMenu}: {onBackToMainMenu?: () => T} = {},
): {stage: string; text: string; imageUrl: string} | T | null {
  const clean = String(rawInput || '').trim();
  const cleanDigits = clean.replace(/[\uFE0F\u20E3]/g, '').trim();

  if (clean === '0' || clean === '0️⃣' || cleanDigits === '0' || /תפריט|חזרה/i.test(clean)) {
    return typeof onBackToMainMenu === 'function' ? onBackToMainMenu() : null;
  }

  if (
    clean === '4' ||
    clean === '4️⃣' ||
    cleanDigits === '4' ||
    /התקשר|ראמי|ח\.?\s*סבן|סידור|טלפון|חיוג/i.test(clean)
  ) {
    return {
      stage: MENU_STAGE_4.id,
      text: MENU_STAGE_4.replyText,
      imageUrl: MENU_STAGE_4.imageUrl,
    };
  }

  return null;
}

export const DEFAULT_NOA_SERVER_CONFIG: NoaServerConfig = {
  version: 1,
  brainProvider: 'gemini',
  brainModel: 'gemini-2.5-flash',
  temperaturePercent: 30,
  maxHistory: 16,
  maxRounds: 6,
  agentHours: '17:30-07:00',
  commandMode: 'scheduled',
  allMuted: false,
  draftMode: true,
  ownerPhone: '972508861080',
  dispatchGroupId: '120363428842730390@g.us',
  bridgeUrl: '',
  systemPrompt:
    'את נועה, הסדרנית הדיגיטלית של ח. סבן חומרי בניין (1994) בהוד השרון, בניהולו של ראמי מסארווה.\n' +
    'עני בעברית ברורה, אדיבה ומדויקת. הקפידי לשמור על הפרדה מלאה בין פניות עסקיות (הזמנות, אתרים, מלאי, לוגיסטיקה) לבין פניות פרטיות וחברים.',
  runtimeRules: [
    '- מספר הטלפון של הפונה מוזרק על ידי השרת. אין לבקש מספר מגוף ההודעה.',
    '- לפני רישום הזמנה: סיכום ואישור מפורש של הלקוח. לרשום פעם אחת בלבד.',
    '- מחירים, הנחות, תשלומים, תלונות ובקשת נציג: handoff_to_human.',
    '- שאלה אחת בכל הודעה. טקסט וואטסאפ פשוט (*הדגשה*, בלי טבלאות).',
  ].join('\n'),
  menuConfig: {
    title: 'ברוך הבא ל-*ח. סבן חומרי בניין (1994)* 🏗️',
    greetingKnown: 'שלום {{name}} 👋',
    greetingGuest: 'שלום רב 👋',
    subtitle: 'איך אוכל לעזור לך היום? בחר מסלול:',
    separator: '━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
    footer: '👉 *השב בספרה 1, 2, 3 או 4* (0 / 0️⃣ לחזרה לתפריט)',
    menuImageUrl: 'https://raw.githubusercontent.com/Saban-94/noa-invest/main/public/images/welcom.jpeg',
    routes: [
      {
        key: '1',
        emoji: '1️⃣',
        label: 'מסלול 1: הזמנה חדשה',
        stage: 'NEW_ORDER',
        autoReply:
          'מצוין 🏗️ *מסלול 1: הזמנה חדשה* — כתוב לי שם לקוח, כתובת האתר ורשימת החומרים.',
      },
      {
        key: '2',
        emoji: '2️⃣',
        label: 'מסלול 2: עזרה בהקמת הזמנה',
        stage: 'ASSISTED_ORDER',
        autoReply:
          'בשמחה 🛠️ *מסלול 2: עזרה בהקמת הזמנה* — לאיזה שלב עבודה אתה צריך חומרים?',
      },
      {
        key: '3',
        emoji: '3️⃣',
        label: 'מסלול 3: פנייה פרטית לראמי',
        stage: 'RAMI_PRIVATE_MENU',
        autoReply:
          '👨‍💼 *מסלול 3: פנייה פרטית לראמי* — השב 1 לקביעת פגישה בסניף התלמיד 6 או 2 לפתיחת משימה.',
      },
      {
        key: '4',
        emoji: '4️⃣',
        label: '*התקשר לראמי ומוקדי ח.סבן* 📞',
        stage: MENU_STAGE_4.id,
        autoReply: MENU_STAGE_4.replyText,
        imageUrl: MENU_STAGE_4.imageUrl,
        subQuestions: DEFAULT_STAGE_4_SUB_QUESTIONS,
      },
    ],
    replyCardStyle: {
      defaultEmoji: '👤',
      bulletIcon: '•',
      questionPrefix: '👉',
      sampleHeadline: 'מילון_לוגסטי · חול ים סבן',
    },
  },
  routingConfig: {
    ramiPhones: [
      '972508860896',
      '0508860896',
      '972508801080',
      '0508801080',
      '140901368230048',
      '46772210659365',
    ],
    harelPhones: ['972505227724', '0505227724'],
    momPhones: ['972523402355', '0523402355'],
    chameleonSimPhones: ['972508861080'],
    friendsList: [],
    chameleonRoles: [
      {keyword: 'קבלן', tier: 'VIP_CONTRACTOR'},
      {keyword: 'ספק', tier: 'SUPPLIER_LOGISTICS'},
      {keyword: 'רגיש', tier: 'SENSITIVE_CUSTOMER'},
      {keyword: 'חבר', tier: 'PERSONAL_FRIENDS'},
      {keyword: 'לקוח', tier: 'CUSTOMER'},
      {keyword: 'חדש', tier: 'NEW'},
      {keyword: 'הנהלה', tier: 'VERED'},
    ],
    botMenuMarkers: [
      'חזרה לתפריט הראשי',
      'חזרה לתפריט קודם',
      'סיימתי, תודה',
      'האם נוכל לעזור לך במשהו נוסף',
      'פניה לשירות ותמיכה',
      'לקוחות ענ"א',
    ],
  },
  mediaPool: [
    {
      code: 'WELCOME_CARD',
      eventType: 'WELCOME_CARD',
      url: 'https://raw.githubusercontent.com/Saban-94/noa-invest/main/public/images/welcom.jpeg',
      active: true,
      triggers: 'תפריט, פתיחה, שלום',
    },
    {
      code: 'MENU_STAGE_4',
      eventType: 'חיוג',
      url: MENU_STAGE_4_IMAGE_URL,
      active: true,
      triggers: '4, 4️⃣, התקשר, ראמי, ח.סבן, ח. סבן, סידור, טלפון, חיוג',
    },
    {
      code: 'SUCCESS_ORDER',
      eventType: 'הצלחה',
      url: 'https://raw.githubusercontent.com/Saban-94/noa-invest/main/public/images/Designer.png',
      active: true,
      triggers: 'הזמנה אושרה, הצלחה',
    },
    {
      code: 'NOA_HERO_COMPOSITE',
      eventType: 'פתיחה',
      url: 'https://drive.google.com/file/d/1LFeKhj5IEbWFXhb5gKESaJvlx1WpaVHs/view?usp=drivesdk',
      active: true,
      triggers: 'באנר, פתיחה',
    },
    {
      code: 'BRANCH_HAHARASH',
      eventType: 'מיקום',
      url: 'https://raw.githubusercontent.com/Saban-94/noa-invest/main/public/images/harash.jpg',
      active: true,
      triggers: 'החרש 10, סניף ראשי',
    },
    {
      code: 'BRANCH_HATALMID',
      eventType: 'מיקום',
      url: 'https://raw.githubusercontent.com/Saban-94/noa-invest/main/public/images/talmed.jpg',
      active: true,
      triggers: 'התלמיד 6, פגישה',
    },
    {
      code: 'SKU_10002',
      eventType: 'מוצר',
      url: 'https://drive.google.com/file/d/16HMK8P4K065Um6qIX_g8UbfEgtimWVZ-/view',
      active: true,
      triggers: '10002',
    },
    {
      code: 'SKU_112260',
      eventType: 'PRODUCT_IMAGE',
      url: 'https://raw.githubusercontent.com/Saban-94/noa-invest/main/public/images/112260.jpg',
      active: true,
      triggers: '112260',
    },
    {
      code: 'SUCCESS_MEETING',
      eventType: 'MEETING_SUCCESS',
      url: 'https://raw.githubusercontent.com/Saban-94/noa-invest/main/public/images/invest2.jpg',
      active: true,
      triggers: 'פגישה נקבעה',
    },
  ],
  toolsConfig: [
    {
      name: 'find_customer',
      description: 'מזהה את הלקוח לפי המספר המאומת של השולח מול טאב לקוחות ב-GAS.',
      customerEnabled: true,
      ownerEnabled: false,
    },
    {
      name: 'get_orders',
      description: 'מחזיר הזמנות פעילות והיסטוריית אספקות של הלקוח המזוהה בלבד.',
      customerEnabled: true,
      ownerEnabled: false,
    },
    {
      name: 'lookup_logistics_product',
      description:
        'מחפש מוצר בטאב מילון_לוגסטי (getCatalog) ומחזיר תמונה, סרטון יוטיוב, משקל וכללי פריקה.',
      customerEnabled: true,
      ownerEnabled: true,
    },
    {
      name: 'inject_order_to_sheet',
      description:
        'רושם הזמנה בגיליון המערכת המאוחדת פעם אחת בלבד, רק אחרי אישור מפורש של הלקוח לסיכום.',
      customerEnabled: true,
      ownerEnabled: false,
    },
    {
      name: 'handoff_to_human',
      description:
        'מעביר את הפנייה לראמי בנושאי מחיר, הנחות, תשלומים, תעודות משלוח או בקשת נציג.',
      customerEnabled: true,
      ownerEnabled: false,
    },
    {
      name: 'get_ituran_pto',
      description:
        'מושך סטטוס חי מאיתוראן (אירועי PTO מנוף ועצירות אחרונות של חכמת ועלי) דרך GAS.',
      customerEnabled: true,
      ownerEnabled: true,
    },
    {
      name: 'get_sites',
      description: 'שולף רשימת אתרי בנייה פעילים ומאומתים ללקוח מהמערכת המאוחדת.',
      customerEnabled: true,
      ownerEnabled: true,
    },
    {
      name: 'create_task',
      description: 'יוצר משימת עבודה או משימה פרטית עבור ראמי עם מיקום ותזכורת.',
      customerEnabled: false,
      ownerEnabled: true,
    },
    {
      name: 'list_tasks',
      description: 'מציג את רשימת המשימות הפעילות של ראמי.',
      customerEnabled: false,
      ownerEnabled: true,
    },
    {
      name: 'complete_task',
      description: 'מסמן משימה כבוצעה או סגורה להיום.',
      customerEnabled: false,
      ownerEnabled: true,
    },
  ],
  tasks: [
    {
      id: 'task_morning_dispatch',
      kind: 'work',
      title: 'בדיקת סידור בוקר משאיות ואיטוראן',
      dow: 0,
      dueTime: '06:45',
      place: 'סניף החרש 10 הוד השרון',
      leadMin: 15,
      status: 'active',
    },
  ],
  updatedBy: '',
};

export function buildMenuPreviewText(menu: NoaMenuConfig, sampleCustomerName = 'דוד'): string {
  const greeting = sampleCustomerName.trim()
    ? menu.greetingKnown.replace('{{name}}', sampleCustomerName.trim())
    : menu.greetingGuest;

  return [
    menu.title,
    greeting,
    menu.subtitle,
    menu.separator,
    ...menu.routes.map((r) => `${r.emoji} ${r.label}`.trim()),
    menu.separator,
    menu.footer,
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildFormattedReplyPreview(menu: NoaMenuConfig): string {
  const s = menu.replyCardStyle;
  return [
    `${s.defaultEmoji} *${s.sampleHeadline}*`,
    menu.separator,
    `${s.bulletIcon} *מק"ט:* 112260`,
    `${s.bulletIcon} *אריזה:* בלה 1 טון / מנוף`,
    `${s.bulletIcon} *סטטוס:* זמין לאספקה מהירה`,
    '',
    `${s.questionPrefix} *האם להוסיף את המוצר להזמנה?*`,
  ].join('\n');
}

export function buildDynamicBridgeSnippet(endpointUrl: string): string {
  return `// הדבק בראש noa_server_2.mjs או טען כמודול סנכרון חי
const NOA_DYNAMIC_CONFIG_URL = process.env.NOA_DYNAMIC_CONFIG_URL || '${endpointUrl}';
const NOA_SERVER_SECRET = process.env.NOA_SERVER_SECRET || '';

export async function fetchDynamicNoaConfig() {
  if (!NOA_DYNAMIC_CONFIG_URL) return null;
  const res = await fetch(NOA_DYNAMIC_CONFIG_URL, {
    headers: {
      Authorization: \`Bearer \${NOA_SERVER_SECRET}\`,
      Accept: 'application/json',
    },
  });
  const contentType = String(res.headers.get('content-type') || '').toLowerCase();
  const rawBody = await res.text();
  const preview = rawBody.replace(/\\s+/g, ' ').trim().slice(0, 140);
  if (!contentType.includes('application/json') || /^</.test(rawBody.trim())) {
    console.warn(\`⚠️ הצומת החזיר HTML/לא-JSON (HTTP \${res.status}, content-type="\${contentType}"): \${preview}\`);
    return null;
  }
  const payload = JSON.parse(rawBody);
  if (!res.ok) throw new Error(\`HTTP \${res.status}: \${payload?.error || preview}\`);
  return payload.config || null;
}

// קריאה בעליית השרת ובסנכרון מחזורי (כל 60 שניות):
// const live = await fetchDynamicNoaConfig();
// if (live) {
//   noaSystemPrompt = live.systemPrompt;
//   MEDIA_POOL.splice(0, MEDIA_POOL.length, ...live.mediaPool);
//   agentState.commandMode = live.commandMode;
//   agentState.allMuted = live.allMuted;
// }`;
}
