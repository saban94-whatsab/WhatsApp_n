export const JULIE_RULING_SOURCE =
  'בית הדין השרעי בטייבה, תיק 3122/2025, פסק דין 28/10/2026, קאדי ד"ר עסאם סעיד אבו עלו';

export const JULIE_CANONICAL_PHONE_ID = '972508898001';
export const JULIE_LID_DIGITS_ID = '174921535742203';
export const JULIE_LID_JID_ID = `${JULIE_LID_DIGITS_ID}@lid`;
export const JULIE_LID_KEY_ID = `lid_${JULIE_LID_DIGITS_ID}`;

export const JULIE_RULING_RELATIONSHIP_NOTES =
  `אישי בלבד / משפחה — ג׳ולי משמורנית ואם התאומים ניל ואדל (נולדו 27/01/2021). מקור מחייב: ${JULIE_RULING_SOURCE}. זמני שהות לפי פסק הדין בלבד: יום שני — איסוף אחרי סיום הלימודים (שעת התחלה טרם ניתנה, לא לקבוע שעת התחלה), החזרה לבית האם בקלנסווה עד 19:00; שישי שבוע 1 ו-3 בכל חודש — 10:30–20:30; שישי שבוע 2 ו-4 בכל חודש — שישי 15:00 עד שבת 18:30; שישי שבוע 5 — MANUAL_REVIEW (לא לנחש ולא לענות שעה). מספר השבוע נקבע לפי מספר יום השישי בחודש. חגים ונסיעות: רק לפי פסק הדין ותיאום מראש, בלי ניחוש. היומן של ראמי מכיל 48 אירועי שישי תקינים לשנה קדימה. פרטיות: מידע על הילדים נמסר רק לג׳ולי; לעולם לא לחשוף היכן ראמי נמצא.`;

export const JULIE_RULING_PREFERENCES =
  'חסימה עסקית מוחלטת: בלי תפריט עסקי, בלי כפתורי הזמנה ובלי חומרי בניין — גם על "שלום". נושאים מותרים בלבד: ילדים, לו״ז ובריאות. שאלת חזרה: יום שני -> "שלום ג\'ולי, אחזיר את ניל ואדל היום עד 19:00 לפי פסק הדין." (ללא קביעת שעת איסוף התחלתית); שישי שבוע 1/3 -> "שלום ג\'ולי, אחזיר את ניל ואדל היום עד 20:30 לפי פסק הדין."; שישי שבוע 2/4 -> "שלום ג\'ולי, אחזיר את ניל ואדל מחר (שבת) עד 18:30 לפי פסק הדין."; שבת אחרי שישי שבוע 2/4 -> "שלום ג\'ולי, אחזיר את ניל ואדל היום (שבת) עד 18:30 לפי פסק הדין."; שישי שבוע 5 -> MANUAL_REVIEW ללא ציון שעה והעברה לראמי. שאלת מצב הילדים -> "ניל ואדל בסדר, תודה. מסר מראמי.". איחור צפוי -> אין להבטיח שעה חדשה בלי אישור ראמי, להעביר מיד לראמי. משפטי/כספי/חריג/הסלמה/חגים ונסיעות -> ללא מענה אוטונומי והתחייבות, העברה לראמי (handoff_to_human).';

export const JULIE_RULING_TONE_RULES =
  'מול ג׳ולי: מכבד, רגוע, קצר וטכני בלבד (לשון נקבה). רק ילדים, לו״ז ובריאות. ללא תפריט עסקי, ללא התחייבות כספית או משפטית וללא ויכוחים. לא לחשוף מיקום פיזי של ראמי. בשישי שבוע 5 — MANUAL_REVIEW בלי שעה.';

export type JulieCustodyStatus =
  | 'monday_regular'
  | 'friday_week_1_3'
  | 'friday_week_2_4'
  | 'saturday_week_2_4'
  | 'MANUAL_REVIEW'
  | 'with_mother';

export interface JulieCustodySnapshot {
  dateIso: string;
  year: number;
  month: number;
  day: number;
  dow: number; // 0=Sun..6=Sat
  hm: string;
  fridayWeekOfMonth: number | null;
  status: JulieCustodyStatus;
  pickupStartTime: string | null;
  returnTime: string | null;
  returnLabel: string;
  returnLocation: string;
  manualReview: boolean;
  isFridaySensitive: boolean;
  rulingRef: string;
}

export type JulieMessageIntent =
  | 'delay'
  | 'legal_financial_escalation'
  | 'holiday_or_travel'
  | 'kids_status'
  | 'return_time'
  | 'pickup_time'
  | 'general';

export interface JulieDeterministicReply {
  reply: string;
  status: 'OK' | 'MANUAL_REVIEW' | 'HANDOFF';
  requiresRamiHandoff: boolean;
  intent: JulieMessageIntent;
  snapshot: JulieCustodySnapshot;
  reason: string;
}

export function getFridayIndexInMonth(dayOfMonth: number): number {
  const d = Math.floor(Number(dayOfMonth) || 0);
  if (d < 1 || d > 31) return 0;
  return Math.floor((d - 1) / 7) + 1;
}

export function isJulieIdentifierOrContact(
  phoneRaw: string,
  contactDoc?: {
    phoneKey?: string;
    rawIdentifiers?: string[];
    identity?: { displayName?: string; role?: string; tier?: string };
  } | null,
): boolean {
  const hayIds = [
    phoneRaw || '',
    contactDoc?.phoneKey || '',
    ...(Array.isArray(contactDoc?.rawIdentifiers) ? contactDoc.rawIdentifiers : []),
  ];
  for (const id of hayIds) {
    const digits = String(id).replace(/@.*/, '').replace(/[^\d]/g, '');
    if (!digits) continue;
    if (digits.endsWith('508898001') || digits === JULIE_LID_DIGITS_ID) {
      return true;
    }
  }
  const role = String(contactDoc?.identity?.role || '').toLowerCase();
  const tier = String(contactDoc?.identity?.tier || '').toUpperCase();
  const name = String(contactDoc?.identity?.displayName || '').toLowerCase();
  return Boolean((role === 'family' || tier === 'FAMILY_CORE') && /ג[׳']?ולי|julie/.test(name));
}

function getIsraelDateParts(date: Date): {
  year: number;
  month: number;
  day: number;
  dow: number;
  hm: string;
  dateIso: string;
} {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = dtf.formatToParts(date);
  const pick = (type: string) => parts.find((p) => p.type === type)?.value || '';
  const year = Number(pick('year')) || 1970;
  const month = Number(pick('month')) || 1;
  const day = Number(pick('day')) || 1;
  const hourRaw = pick('hour');
  const hour = hourRaw === '24' ? '00' : hourRaw.padStart(2, '0');
  const minute = pick('minute').padStart(2, '0');
  const wdMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  const dow = wdMap[pick('weekday')] ?? 0;
  const dateIso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { year, month, day, dow, hm: `${hour}:${minute}`, dateIso };
}

export function getJulieCustodySnapshot(date: Date = new Date()): JulieCustodySnapshot {
  const il = getIsraelDateParts(date);
  const base = {
    dateIso: il.dateIso,
    year: il.year,
    month: il.month,
    day: il.day,
    dow: il.dow,
    hm: il.hm,
    returnLocation: 'קלנסווה',
    isFridaySensitive: il.dow === 5,
    rulingRef: 'תיק 3122/2025 (28/10/2026)',
  };

  if (il.dow === 1) {
    return {
      ...base,
      fridayWeekOfMonth: null,
      status: 'monday_regular',
      pickupStartTime: null, // שעת איסוף שני טרם ניתנה — לא לקבוע שעת התחלה
      returnTime: '19:00',
      returnLabel: 'היום עד 19:00',
      manualReview: false,
    };
  }

  if (il.dow === 5) {
    const fridayWeek = getFridayIndexInMonth(il.day);
    if (fridayWeek === 1 || fridayWeek === 3) {
      return {
        ...base,
        fridayWeekOfMonth: fridayWeek,
        status: 'friday_week_1_3',
        pickupStartTime: '10:30',
        returnTime: '20:30',
        returnLabel: 'היום עד 20:30',
        manualReview: false,
      };
    }
    if (fridayWeek === 2 || fridayWeek === 4) {
      return {
        ...base,
        fridayWeekOfMonth: fridayWeek,
        status: 'friday_week_2_4',
        pickupStartTime: '15:00',
        returnTime: 'שבת 18:30',
        returnLabel: 'מחר (שבת) עד 18:30',
        manualReview: false,
      };
    }
    return {
      ...base,
      fridayWeekOfMonth: fridayWeek,
      status: 'MANUAL_REVIEW',
      pickupStartTime: null,
      returnTime: null,
      returnLabel: '',
      manualReview: true,
    };
  }

  if (il.dow === 6) {
    // Yesterday (Friday) determines whether this Saturday ends a Week 2/4 overnight or Week 5 MANUAL_REVIEW.
    const yesterday = new Date(Date.UTC(il.year, il.month - 1, il.day - 1, 12, 0, 0));
    const fridayWeek = getFridayIndexInMonth(yesterday.getUTCDate());
    if (fridayWeek === 2 || fridayWeek === 4) {
      return {
        ...base,
        fridayWeekOfMonth: fridayWeek,
        status: 'saturday_week_2_4',
        pickupStartTime: null,
        returnTime: '18:30',
        returnLabel: 'היום (שבת) עד 18:30',
        manualReview: false,
      };
    }
    if (fridayWeek === 5) {
      return {
        ...base,
        fridayWeekOfMonth: fridayWeek,
        status: 'MANUAL_REVIEW',
        pickupStartTime: null,
        returnTime: null,
        returnLabel: '',
        manualReview: true,
      };
    }
  }

  return {
    ...base,
    fridayWeekOfMonth: null,
    status: 'with_mother',
    pickupStartTime: null,
    returnTime: null,
    returnLabel: '',
    manualReview: false,
  };
}

export function classifyJulieMessageIntent(rawText: string): JulieMessageIntent {
  const text = String(rawText || '').trim();
  if (!text) return 'general';

  // Escalations / legal / financial / disputes come first so we never answer autonomously.
  if (
    /מזונות|כסף|תשלום|שקל|ש["״]ח|העברה\s*בנקאית|צ["״]ק|משפט|בית\s*דין|בית\s*משפט|עו["״]ד|עורך\s*דין|עורכת\s*דין|משמורת|תביעה|תוספת|הסלמה|ויכוח|סכום|חוזה|קומקס|הזמנה|חשבונית|קבלה|הוצאות|חצי|השתתפות|מחיר/i.test(
      text,
    )
  ) {
    return 'legal_financial_escalation';
  }

  if (/איחור|מאחר|תאחר|אתעכב|נתעכב|עיכוב|פקק|לא\s*אספיק|לא\s*יספיק|באיחור/i.test(text)) {
    return 'delay';
  }

  if (/חג|חגים|עיד|פסח|סוכות|רמדאן|טיסה|נסיעה|חו["״]ל|חופשה|דרכון|לינה\s*נוספת|החלפת\s*יום|חריג/i.test(text)) {
    return 'holiday_or_travel';
  }

  if (
    /מה\s*שלום\s*(?:הילדים|ניל|אדל)|איך\s*(?:הילדים|ניל|אדל)|מה\s*מצב\s*(?:הילדים|ניל|אדל)|הם\s*בסדר|ניל\s*ואדל\s*בסדר|הילדים\s*בסדר|הכל\s*בסדר\s*איתם/i.test(
      text,
    )
  ) {
    return 'kids_status';
  }

  if (
    /מתי\s*(?:הילדים\s*)?(?:חוזרים|תחזיר|מחזיר|יחזרו|מחזירים|לחזור)|מתי\s*ה?חזרה|שעת\s*ה?חזרה|עד\s*מתי|איפה\s*הילדים|היכן\s*הילדים|לו["״]ז\s*(?:היום|שישי|שני|שבת)/i.test(
      text,
    )
  ) {
    return 'return_time';
  }

  if (/מתי\s*(?:ה?איסוף|אוסף|תאסוף|לאסוף)|שעת\s*(?:ה?איסוף|התחלה)/i.test(text)) {
    return 'pickup_time';
  }

  return 'general';
}

export function buildJulieDeterministicReply(params: {
  text: string;
  date?: Date;
}): JulieDeterministicReply {
  const snapshot = getJulieCustodySnapshot(params.date || new Date());
  const intent = classifyJulieMessageIntent(params.text);

  if (intent === 'legal_financial_escalation') {
    return {
      reply: "שלום ג'ולי, רשמתי את ההודעה והעברתי אותה ישירות לראמי להמשך טיפול.",
      status: 'HANDOFF',
      requiresRamiHandoff: true,
      intent,
      snapshot,
      reason: 'julie_legal_financial_handoff',
    };
  }

  if (intent === 'delay') {
    return {
      reply:
        "שלום ג'ולי, רשמתי את העדכון והעברתי אותו מיד לראמי. לא תיקבע שעה חדשה ללא אישור ישיר ממנו.",
      status: 'HANDOFF',
      requiresRamiHandoff: true,
      intent,
      snapshot,
      reason: 'julie_delay_handoff',
    };
  }

  if (intent === 'holiday_or_travel') {
    return {
      reply:
        "שלום ג'ולי, חגים ונסיעות מטופלים רק לפי פסק הדין ובתיאום מראש מול ראמי. העברתי לו את הפנייה.",
      status: 'HANDOFF',
      requiresRamiHandoff: true,
      intent,
      snapshot,
      reason: 'julie_holiday_travel_handoff',
    };
  }

  if (intent === 'kids_status') {
    return {
      reply: 'ניל ואדל בסדר, תודה. מסר מראמי.',
      status: 'OK',
      requiresRamiHandoff: false,
      intent,
      snapshot,
      reason: 'julie_kids_status',
    };
  }

  if (intent === 'return_time' || intent === 'pickup_time') {
    if (snapshot.manualReview) {
      return {
        reply:
          "שלום ג'ולי, מדובר בשישי שבוע 5. העברתי את הפנייה לראמי לבדיקה ותיאום ישיר (MANUAL_REVIEW).",
        status: 'MANUAL_REVIEW',
        requiresRamiHandoff: true,
        intent,
        snapshot,
        reason: 'julie_friday_week_5_manual_review',
      };
    }

    if (snapshot.status === 'monday_regular') {
      if (intent === 'pickup_time') {
        return {
          reply:
            "שלום ג'ולי, לפי פסק הדין ביום שני האיסוף הוא אחרי סיום הלימודים וההחזרה לביתך בקלנסווה עד 19:00. שעת התחלה מדויקת תתואם ישירות מול ראמי.",
          status: 'OK',
          requiresRamiHandoff: false,
          intent,
          snapshot,
          reason: 'julie_monday_pickup',
        };
      }
      return {
        reply: "שלום ג'ולי, אחזיר את ניל ואדל היום עד 19:00 לפי פסק הדין.",
        status: 'OK',
        requiresRamiHandoff: false,
        intent,
        snapshot,
        reason: 'julie_monday_return',
      };
    }

    if (snapshot.status === 'friday_week_1_3') {
      if (intent === 'pickup_time') {
        return {
          reply: `שלום ג'ולי, לפי פסק הדין ביום שישי זה (שבוע ${snapshot.fridayWeekOfMonth}) השהות היא בין 10:30 ל-20:30.`,
          status: 'OK',
          requiresRamiHandoff: false,
          intent,
          snapshot,
          reason: 'julie_friday_w13_pickup',
        };
      }
      return {
        reply: "שלום ג'ולי, אחזיר את ניל ואדל היום עד 20:30 לפי פסק הדין.",
        status: 'OK',
        requiresRamiHandoff: false,
        intent,
        snapshot,
        reason: 'julie_friday_w13_return',
      };
    }

    if (snapshot.status === 'friday_week_2_4') {
      if (intent === 'pickup_time') {
        return {
          reply: `שלום ג'ולי, לפי פסק הדין ביום שישי זה (שבוע ${snapshot.fridayWeekOfMonth}) השהות היא מיום שישי ב-15:00 עד שבת ב-18:30.`,
          status: 'OK',
          requiresRamiHandoff: false,
          intent,
          snapshot,
          reason: 'julie_friday_w24_pickup',
        };
      }
      return {
        reply: "שלום ג'ולי, אחזיר את ניל ואדל מחר (שבת) עד 18:30 לפי פסק הדין.",
        status: 'OK',
        requiresRamiHandoff: false,
        intent,
        snapshot,
        reason: 'julie_friday_w24_return',
      };
    }

    if (snapshot.status === 'saturday_week_2_4') {
      return {
        reply: "שלום ג'ולי, אחזיר את ניל ואדל היום (שבת) עד 18:30 לפי פסק הדין.",
        status: 'OK',
        requiresRamiHandoff: false,
        intent,
        snapshot,
        reason: 'julie_saturday_w24_return',
      };
    }

    return {
      reply:
        "שלום ג'ולי, לפי פסק הדין ניל ואדל אמורים להיות איתך ביום זה, אלא אם תואם אחרת מול ראמי. תרצי שאעביר לו הודעה?",
      status: 'OK',
      requiresRamiHandoff: false,
      intent,
      snapshot,
      reason: 'julie_non_custody_day',
    };
  }

  return {
    reply:
      "שלום ג'ולי, ההודעה התקבלה. בנושאי ילדים, לו״ז או בריאות אפשר לכתוב כאן ואעביר לראמי במידת הצורך.",
    status: 'OK',
    requiresRamiHandoff: false,
    intent: 'general',
    snapshot,
    reason: 'julie_general_personal',
  };
}

export function formatJulieSnapshotSummary(snapshot: JulieCustodySnapshot): string {
  if (snapshot.manualReview) {
    return `שישי שבוע ${snapshot.fridayWeekOfMonth} (${snapshot.dateIso}): MANUAL_REVIEW — לא לנחש ולא לענות שעה, להעביר לראמי.`;
  }
  if (snapshot.status === 'monday_regular') {
    return `יום שני (${snapshot.dateIso}): איסוף אחרי סיום הלימודים (לא לקבוע שעת התחלה!), החזרה לבית האם בקלנסווה עד 19:00.`;
  }
  if (snapshot.status === 'friday_week_1_3') {
    return `שישי שבוע ${snapshot.fridayWeekOfMonth} (${snapshot.dateIso}): שהות 10:30–20:30 (החזרה היום עד 20:30).`;
  }
  if (snapshot.status === 'friday_week_2_4') {
    return `שישי שבוע ${snapshot.fridayWeekOfMonth} (${snapshot.dateIso}): שהות משישי 15:00 עד שבת 18:30 (החזרה מחר שבת עד 18:30).`;
  }
  if (snapshot.status === 'saturday_week_2_4') {
    return `שבת אחרי שישי שבוע ${snapshot.fridayWeekOfMonth} (${snapshot.dateIso}): החזרה היום (שבת) עד 18:30.`;
  }
  return `יום שאינו יום שהות קבוע (${snapshot.dateIso}) — אלא אם תואם אחרת מול ראמי ביומן.`;
}
