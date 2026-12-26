import {
  NoaMenuConfig,
  NoaMenuRoute,
  NoaProductCardSpec,
  NoaServerConfig,
  NoaSubRouteButton,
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

export const WAZE_HAHARASH_URL = 'https://waze.com/ul?q=החרש%2010%20הוד%20השרון';

export const WAZE_HATALMID_URL = 'https://waze.com/ul?q=התלמיד%206%20הוד%20השרון';

export const LOCKED_HAREL_BLOCKED_PHONES = [
  '972505227724',
  '0505227724',
  '261572232536250',
] as const;

export const PRODUCT_AD700_IMAGE_URL = '/images/plastomer-ad700.jpg';

export const PRODUCT_AD700_PUBLIC_IMAGE_URL =
  'https://wts-app-noa.vercel.app/images/plastomer-ad700.jpg';

export const DEFAULT_PRODUCT_CARD_AD700: NoaProductCardSpec = {
  sku: 'AD700',
  name: 'פלסטומר AD700 (25 ק״ג)',
  manufacturer: 'תרמוקיר (Termokir)',
  usage:
    'דבק צמנטי גמיש מאוד (אלסטי במיוחד) להדבקת פורצלן, קרמיקה, אבן טבעית ושיש בפנים ובחוץ (עמיד לחום עד 150°C)',
  standard: 'ת״י 4004 · סיווג C2TE S2 (מתאים לת״י 1555 ו-2378, תו ירוק)',
  consumption: 'כ-1.3 ק״ג למ״ר לכל 1 מ״מ עובי (שק 25 ק״ג מספיק לכ-3.5–4 מ״ר בעובי 5 מ״מ)',
  packaging: 'שק 25 ק״ג (ניתן להזמין בבודדים או במשטח מלא)',
  imageUrl: PRODUCT_AD700_IMAGE_URL,
  followUpQuestion: 'האם להוסיף את המוצר להזמנה או לשריין הובלה?',
  followUpButtons: [
    {
      id: 'prod_add_order',
      label: '➕ הוסף להזמנה',
      action: 'add_to_order',
      replyText:
        'מעולה ✅ הוספתי את *פלסטומר AD700 (שק 25 ק״ג)* לרשימת ההזמנה.\n\nכמה שקים תרצה להזמין ולאיזו כתובת אתר?',
    },
    {
      id: 'prod_schedule_delivery',
      label: '🚚 תאם הובלה',
      action: 'schedule_delivery',
      replyText:
        '🚚 *תיאום הובלה — ח. סבן חומרי בניין:*\nכתוב לי כתובת אתר, כמות שקים ומועד מבוקש, או חייג ישירות לסידור: 077-2374865.\n\n👉 השב *0️⃣* לחזרה לתפריט הראשי.',
    },
    {
      id: 'prod_main_menu',
      label: '0️⃣ תפריט ראשי',
      action: 'main_menu',
    },
  ],
};

export function buildProductCardReplyText(card: NoaProductCardSpec): string {
  const lines = [
    `🧱 *כרטיס מוצר: ${card.name || card.sku}*`,
    '━━━━━━━━━━━━━━━━━━━━━━━━',
    `• *מק״ט / מוצר:* ${[card.sku, card.name].filter(Boolean).join(' · ')}`,
    card.manufacturer ? `• *יצרן:* ${card.manufacturer}` : '',
    card.usage ? `• *שימוש:* ${card.usage}` : '',
    card.standard ? `• *תקן:* ${card.standard}` : '',
    card.consumption ? `• *צריכה משוערת:* ${card.consumption}` : '',
    card.packaging ? `• *אריזה:* ${card.packaging}` : '',
    '',
    `👉 *${card.followUpQuestion || 'האם להוסיף את המוצר להזמנה או לשריין הובלה?'}*`,
  ].filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== ''));
  return lines.join('\n');
}

export function createProductCardSubButton(
  overrides: Partial<NoaSubRouteButton> = {},
): NoaSubRouteButton {
  const card: NoaProductCardSpec = {
    ...DEFAULT_PRODUCT_CARD_AD700,
    ...(overrides.productCard || {}),
    followUpButtons:
      overrides.productCard?.followUpButtons && overrides.productCard.followUpButtons.length > 0
        ? overrides.productCard.followUpButtons.map((b) => ({...b}))
        : DEFAULT_PRODUCT_CARD_AD700.followUpButtons.map((b) => ({...b})),
  };
  const imgUrl = card.imageUrl || PRODUCT_AD700_IMAGE_URL;
  return {
    id: overrides.id || 'SUB_ROUTE_PRODUCT_AD700',
    subRouteId: overrides.subRouteId || 'SUB_ROUTE_PRODUCT_AD700',
    kind: 'product_card',
    label: overrides.label || `🧱 כרטיס מוצר: ${card.name}`,
    triggers: overrides.triggers || [
      'פלסטומר AD700',
      'פלסטומר',
      'ad700',
      'ad 700',
      '700',
      'תרמוקיר',
      'כרטיס מוצר',
      'מפרט טכני',
      'מפרט',
      'דבק גמיש',
    ],
    mediaCodes: overrides.mediaCodes || ['PRODUCT_AD700'],
    imageUrls: overrides.imageUrls || [imgUrl],
    media: overrides.media || [
      {
        id: (card.sku || 'ad700').toLowerCase(),
        title: `${card.name} — ${card.manufacturer}`,
        url: imgUrl,
      },
    ],
    replyText: overrides.replyText || buildProductCardReplyText(card),
    productCard: card,
  };
}

export const SUB_ROUTE_PRODUCT_AD700: NoaSubRouteButton = createProductCardSubButton();

export const DEFAULT_STAGE_1_SUB_QUESTIONS: NoaSubRouteQuestion[] = [
  {
    id: 'q_stage1_product_cards',
    promptText: '🧱 רוצה לצפות במפרט טכני וכרטיס מוצר לפני ההזמנה, או להמשיך ישירות להזמנה?',
    buttons: [
      createProductCardSubButton(),
      {
        id: 'btn_stage1_delivery_today',
        label: '🚚 תאם הובלה לאתר',
        triggers: ['תאם הובלה', 'משאית', 'מנוף', 'אספקה'],
        replyText:
          '🚚 *תיאום הובלה לאתר:*\nכתוב לי כתובת אתר, סוג פריקה (מנוף/רגילה) ורשימת חומרים — או חייג לסידור: 077-2374865.\n\n👉 השב *0️⃣* לחזרה לתפריט הראשי.',
      },
    ],
  },
];

export const DEFAULT_STAGE_2_SUB_QUESTIONS: NoaSubRouteQuestion[] = [
  {
    id: 'q_stage2_product_cards',
    promptText: '🛠️ תרצה לראות כרטיס מוצר עם מפרט טכני מלא ותקן צריכה?',
    buttons: [
      createProductCardSubButton({
        id: 'SUB_ROUTE_PRODUCT_AD700_S2',
        subRouteId: 'SUB_ROUTE_PRODUCT_AD700',
      }),
      {
        id: 'btn_stage2_advisor',
        label: '📞 ייעוץ מקצועי מהסניף',
        triggers: ['ייעוץ', 'נציג', 'מומחה', 'עזרה טכנית'],
        replyText:
          '📞 *ייעוץ מקצועי — ח. סבן חומרי בניין:*\nלשיחה מהירה עם ראמי: 050-8860896\nמשרד: 09-7602010\n\n👉 או כתוב לי את שלב העבודה ואמליץ על החומרים המתאימים.',
      },
    ],
  },
];

export function findMatchingProductCardButton(
  rawInput: string,
  routes: NoaMenuRoute[],
): NoaSubRouteButton | null {
  const clean = String(rawInput || '').trim().toLowerCase();
  if (!clean) return null;

  const productButtons: NoaSubRouteButton[] = [];
  for (const route of routes || []) {
    for (const q of route.subQuestions || []) {
      for (const btn of q.buttons || []) {
        if (btn.kind === 'product_card' || btn.productCard) {
          productButtons.push(btn);
        }
      }
    }
  }
  if (productButtons.length === 0) {
    productButtons.push(SUB_ROUTE_PRODUCT_AD700);
  }

  for (const btn of productButtons) {
    const lbl = String(btn.label || '').toLowerCase();
    const sku = String(btn.productCard?.sku || '').toLowerCase();
    const name = String(btn.productCard?.name || '').toLowerCase();
    const mfg = String(btn.productCard?.manufacturer || '').toLowerCase();
    if (
      (lbl && (clean === lbl || clean.includes(lbl))) ||
      (sku && clean.includes(sku)) ||
      (name && clean.includes(name)) ||
      (mfg && clean.includes(mfg.split('(')[0].trim()))
    ) {
      return btn;
    }
    const triggerHit = (btn.triggers || []).some((t) => {
      const tt = String(t || '').trim().toLowerCase();
      if (!tt) return false;
      if (/^\d{2,4}$/.test(tt)) {
        return new RegExp(`(^|[^\\d])${tt}([^\\d]|$)`).test(clean);
      }
      return clean === tt || clean.includes(tt);
    });
    if (triggerHit) return btn;
  }
  return null;
}

export const SUB_ROUTE_BRANCHES_DELIVERY = {
  stage: 'MENU_STAGE_4',
  subRouteId: 'SUB_ROUTE_BRANCHES_DELIVERY',
  buttonText: '🚚 הובלה רגילה להיום',
  triggers: [
    'כן',
    'אשמח',
    'סניפים',
    'החרש 10',
    'החרש',
    'התלמיד 6',
    'התלמיד',
    'שעות',
    'כתובת',
    'הובלה',
    'הובלה להיום',
  ],
  replyText: [
    '📍 *סניפי ח. סבן חומרי בניין (1994) בע"מ — כתובות, שעות וניווט* 🏗️',
    '',
    'תודה על הבחירה! הנה פרטי הסניפים, שעות הפעילות וקישורי הניווט הישירים ל-Waze:',
    '',
    '🏗️ *1. סניף ראשי — החרש 10, הוד השרון* (BRANCH_HAHARASH)',
    '⏰ *שעות פעילות:*',
    "• ימים א' עד ה': 06:30 – 17:00",
    '• יום שישי וערבי חג: 06:30 – 13:00',
    '• יום שבת: סגור',
    '🚗 *ניווט Waze לסניף החרש:*',
    WAZE_HAHARASH_URL,
    '',
    '🏢 *2. סניף התלמיד — התלמיד 6, הוד השרון* (BRANCH_HATALMID)',
    '⏰ *שעות פעילות:*',
    "• ימים א' עד ה': 07:00 – 16:30",
    '• יום שישי: 07:00 – 12:30',
    '• יום שבת: סגור',
    '🚗 *ניווט Waze לסניף התלמיד:*',
    WAZE_HATALMID_URL,
    '',
    '━━━━━━━━━━━━━━━━━━━━━━━━',
    '👉 השב *0️⃣* לחזרה לתפריט הראשי, או כתוב ישירות כאן מה שאתה צריך להובלה!',
  ].join('\n'),
  media: [
    {
      id: 'harash',
      title: 'סניף החרש 10',
      url: BRANCH_HAHARASH_IMAGE_URL,
    },
    {
      id: 'talmed',
      title: 'סניף התלמיד 6',
      url: BRANCH_HATALMID_IMAGE_URL,
    },
  ],
};

export const DEFAULT_STAGE_4_SUB_QUESTIONS: NoaSubRouteQuestion[] = [
  {
    id: 'q_stage4_branches',
    promptText: '📍 תרצה שאציג לך כתובות ושעות של כל סניף או לתאם הובלה להיום?',
    buttons: [
      {
        id: SUB_ROUTE_BRANCHES_DELIVERY.subRouteId,
        subRouteId: SUB_ROUTE_BRANCHES_DELIVERY.subRouteId,
        label: SUB_ROUTE_BRANCHES_DELIVERY.buttonText,
        triggers: [...SUB_ROUTE_BRANCHES_DELIVERY.triggers],
        mediaCodes: ['BRANCH_HAHARASH', 'BRANCH_HATALMID'],
        imageUrls: SUB_ROUTE_BRANCHES_DELIVERY.media.map((m) => m.url),
        media: SUB_ROUTE_BRANCHES_DELIVERY.media.map((m) => ({...m})),
        replyText: SUB_ROUTE_BRANCHES_DELIVERY.replyText,
      },
      {
        id: 'btn_branch_harash',
        label: 'סניף החרש 10',
        triggers: ['סניף החרש', 'סניף ראשי'],
        mediaCodes: ['BRANCH_HAHARASH'],
        imageUrls: [BRANCH_HAHARASH_IMAGE_URL],
        media: [{id: 'harash', title: 'סניף החרש 10', url: BRANCH_HAHARASH_IMAGE_URL}],
        wazeUrl: WAZE_HAHARASH_URL,
        replyText: [
          '🏗️ *סניף ראשי — החרש 10, הוד השרון* (BRANCH_HAHARASH)',
          '⏰ *שעות פעילות:*',
          "• ימים א' עד ה': 06:30 – 17:00",
          '• יום שישי וערבי חג: 06:30 – 13:00',
          '• יום שבת: סגור',
          '📞 סידור והובלות: 077-2374865 | משרד: 09-7602010',
          `🚗 *ניווט Waze לסניף החרש:*\n${WAZE_HAHARASH_URL}`,
          '',
          '👉 השב *0️⃣* לחזרה לתפריט הראשי.',
        ].join('\n'),
      },
      {
        id: 'btn_branch_talmid',
        label: 'סניף התלמיד 6',
        triggers: ['סניף התלמיד', 'אולם תצוגה'],
        mediaCodes: ['BRANCH_HATALMID'],
        imageUrls: [BRANCH_HATALMID_IMAGE_URL],
        media: [{id: 'talmed', title: 'סניף התלמיד 6', url: BRANCH_HATALMID_IMAGE_URL}],
        wazeUrl: WAZE_HATALMID_URL,
        replyText: [
          '🏢 *סניף התלמיד — התלמיד 6, הוד השרון* (BRANCH_HATALMID)',
          '⏰ *שעות פעילות:*',
          "• ימים א' עד ה': 07:00 – 16:30",
          '• יום שישי: 07:00 – 12:30',
          '• יום שבת: סגור',
          '📞 ראמי: 050-8860896 | משרד: 09-7602010',
          `🚗 *ניווט Waze לסניף התלמיד:*\n${WAZE_HATALMID_URL}`,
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

export const NOA_STUDIO_ORDER_NORMALIZATION_COMMAND = [
  '[פקודת סטודיו — נרמול הזמנות ושליפת מק"טים מדויקת]',
  '1. אל תסווג לעולם שורות של שם שולח, אייקון איש קשר/טלפון (👤, 📱), מספרי טלפון מנורמלים (972XXXXXXXXX / 05XXXXXXXX) או מזהי צ\'אט (@lid / @g.us) כפריטי הזמנה או ככמויות מוצר.',
  '2. חלץ לכל שורת מוצר:',
  '   - lineNumber (מספר שורה)',
  '   - sku (מק"ט מדויק)',
  '   - productName (שם מוצר מלא ומנורמל לפי המילון הלוגיסטי ומלאי המוצרים)',
  '   - quantity (כמות מדויקת)',
  '   - unitOrDeposit (יחידת מידה / פיקדון כגון משטח סבן פקדון, הובלת מנוף, יח\')',
  '3. אם קיים מספר הזמנה / לקוח בקומקס (כגון לקוח 6217037 / פראנה הולדינג/כללי), הצג אותו בכותרת ההזמנה ושמור על סדר השורות המקורי.',
  '4. הצג את ההזמנה המנורמלת בצורה ברורה, מדויקת ומלאה, ללא השמטת פריטים וללא הכנסת רעשי מטא-דאטה לרשימת המוצרים.',
].join('\n');

export const DEFAULT_NOA_SERVER_CONFIG: NoaServerConfig = {
  version: 163,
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
    '',
    NOA_STUDIO_ORDER_NORMALIZATION_COMMAND,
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
        subQuestions: DEFAULT_STAGE_1_SUB_QUESTIONS,
      },
      {
        key: '2',
        emoji: '2️⃣',
        label: 'מסלול 2: עזרה בהקמת הזמנה',
        stage: 'ASSISTED_ORDER',
        autoReply:
          'בשמחה 🛠️ *מסלול 2: עזרה בהקמת הזמנה* — לאיזה שלב עבודה אתה צריך חומרים?',
        subQuestions: DEFAULT_STAGE_2_SUB_QUESTIONS,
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
      '972508861080',
      '0508861080',
      '140901368230048',
      '972508860896',
      '0508860896',
      '46772210659365',
    ],
    harelPhones: [...LOCKED_HAREL_BLOCKED_PHONES],
    momPhones: ['972523402355', '0523402355'],
    chameleonSimPhones: ['972508861080', '0508861080', '140901368230048'],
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
    customerOrdersGroupId: '120363390702096083@g.us',
    customerOrdersGroupName: 'הזמנות לקוחות בלבד ח.סבן',
    autoNormalizeCustomerInquiries: true,
    reminderDelayMinutes: 30,
    groupAggregationWindowSeconds: 90,
    neutralAckOnNewContact: false,
    senderIdentities: [
      {
        role: 'owner',
        displayName: 'ראמי מסארווה',
        phones: ['972508861080', '0508861080', '972508860896', '0508860896'],
        lids: ['lid_4677221065936548', '4677221065936548', '46772210659365', '140901368230048'],
        names: ['ראמי מסארווה', 'ראמי', 'רמי מסארווה', 'רמי', 'rami masarwa', 'rami'],
      },
      {
        role: 'management',
        displayName: 'הראל אידלסון',
        phones: ['972505227724', '0505227724'],
        lids: [],
        names: ['הראל אידלסון', 'הראל'],
      },
      {
        role: 'management',
        displayName: 'ורד אידלסון',
        phones: [],
        lids: [],
        names: ['ורד אידלסון', 'ורד'],
      },
      {
        role: 'driver',
        displayName: 'חכמת',
        phones: [],
        lids: [],
        names: ['חכמת'],
      },
      {
        role: 'driver',
        displayName: 'עלי אבו עיאדה',
        phones: [],
        lids: [],
        names: ['עלי אבו עיאדה', 'עלי אבו-עיאדה'],
        maskedPhone: '•••8684',
      },
      {
        role: 'staff',
        displayName: 'נתנאל',
        phones: [],
        lids: [],
        names: ['נתנאל'],
      },
      {
        role: 'staff',
        displayName: 'תמיר',
        phones: [],
        lids: [],
        names: ['תמיר'],
      },
      {
        role: 'staff',
        displayName: 'איציק',
        phones: [],
        lids: [],
        names: ['איציק'],
      },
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
      code: 'PRODUCT_AD700',
      eventType: 'כרטיס מוצר',
      url: PRODUCT_AD700_IMAGE_URL,
      active: true,
      triggers: 'פלסטומר AD700, פלסטומר, ad700, 700, תרמוקיר, דבק גמיש',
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
      ownerEnabled: true,
    },
    {
      name: 'get_orders',
      description: 'מחזיר הזמנות פעילות והיסטוריית אספקות של הלקוח המזוהה בלבד.',
      customerEnabled: true,
      ownerEnabled: true,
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
      ownerEnabled: true,
    },
    {
      name: 'handoff_to_human',
      description:
        'מעביר את הפנייה לראמי בנושאי מחיר, הנחות, תשלומים, תעודות משלוח או בקשת נציג.',
      customerEnabled: true,
      ownerEnabled: true,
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
    {
      name: 'schedule_meeting',
      description:
        'מתאם פגישה בסניף התלמיד 6, הוד השרון (customerName, phone, subject, meetingDate, meetingTime) עם בדיקת שעות פעילות וזמינות.',
      customerEnabled: true,
      ownerEnabled: true,
    },
    {
      name: 'send_daily_report',
      description: 'מייצר ושולח דוח יומי מרוכז לראמי (פניות, משימות, איטוראן וסטטוס כלים).',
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
