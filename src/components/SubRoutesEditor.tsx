import {
  ChevronDown,
  ChevronUp,
  Image as ImageIcon,
  MapPin,
  MessageSquarePlus,
  Play,
  Plus,
  Trash2,
} from 'lucide-react';
import React, {useState} from 'react';
import {
  BRANCH_HAHARASH_IMAGE_URL,
  BRANCH_HATALMID_IMAGE_URL,
  WAZE_HAHARASH_URL,
  WAZE_HATALMID_URL,
  toDirectMediaUrl,
} from '../data/noaServerDefaults';
import {
  NoaMediaItem,
  NoaMenuRoute,
  NoaSubRouteButton,
  NoaSubRouteQuestion,
} from '../types/noaServer';

const MAX_SUB_QUESTIONS = 2;
const MAX_BUTTONS_PER_QUESTION = 4;

interface SubRoutesEditorProps {
  route: NoaMenuRoute;
  mediaPool: NoaMediaItem[];
  defaultExpanded?: boolean;
  onChangeSubQuestions: (next: NoaSubRouteQuestion[]) => void;
  onTestRouteInSimulator?: (routeKey: string) => void;
}

function resolveBranchPresetMeta(code: string): {
  code: string;
  label: string;
  url: string;
  wazeUrl?: string;
} | null {
  if (code === 'BRANCH_HAHARASH') {
    return {
      code: 'BRANCH_HAHARASH',
      label: 'תמונת סניף החרש 10',
      url: BRANCH_HAHARASH_IMAGE_URL,
      wazeUrl: WAZE_HAHARASH_URL,
    };
  }
  if (code === 'BRANCH_HATALMID') {
    return {
      code: 'BRANCH_HATALMID',
      label: 'תמונת סניף התלמיד 6',
      url: BRANCH_HATALMID_IMAGE_URL,
      wazeUrl: WAZE_HATALMID_URL,
    };
  }
  return null;
}

export const SubRoutesEditor: React.FC<SubRoutesEditorProps> = ({
  route,
  mediaPool,
  defaultExpanded = false,
  onChangeSubQuestions,
  onTestRouteInSimulator,
}) => {
  const subQuestions = Array.isArray(route.subQuestions) ? route.subQuestions : [];
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [expandedButtonKey, setExpandedButtonKey] = useState<string | null>(null);

  const handleAddQuestion = (e?: React.SyntheticEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (subQuestions.length >= MAX_SUB_QUESTIONS) return;
    const isSecond = subQuestions.length === 1;
    const newQ: NoaSubRouteQuestion = {
      id: `q_${route.key}_${Date.now().toString(36)}`,
      promptText: isSecond
        ? '🚚 תרצה לברר זמינות משאית מנוף או הובלה להיום?'
        : '📍 תרצה שאציג לך כתובות ושעות של כל סניף?',
      buttons: [
        {
          id: `btn_yes_${Date.now().toString(36)}`,
          label: 'כן, אשמח 👍',
          triggers: ['כן', 'כן אשמח', 'אשמח'],
          replyText: isSecond
            ? '🚚 *סידור והובלות ח. סבן:*\nלחיוג ישיר לסידור: 077-2374865\nאו כתוב לי את כתובת האתר והחומרים ואעביר לסידור.'
            : [
                '📍 *סניפי ח. סבן חומרי בניין בע"מ* 🏗️',
                '🏢 החרש 10, הוד השרון — א\'-ה\' 06:30–17:00',
                `🚗 Waze: ${WAZE_HAHARASH_URL}`,
                '🏢 התלמיד 6, הוד השרון — א\'-ה\' 07:00–16:30',
                `🚗 Waze: ${WAZE_HATALMID_URL}`,
              ].join('\n'),
          mediaCodes: isSecond ? [] : ['BRANCH_HAHARASH', 'BRANCH_HATALMID'],
          imageUrls: isSecond ? [] : [BRANCH_HAHARASH_IMAGE_URL, BRANCH_HATALMID_IMAGE_URL],
        },
        {
          id: `btn_no_${Date.now().toString(36)}`,
          label: 'לא, תודה',
          triggers: ['לא', 'לא תודה'],
          replyText: 'בשמחה! 🙏 השב *0️⃣* בכל רגע לחזרה לתפריט הראשי.',
        },
      ],
    };
    onChangeSubQuestions([...subQuestions, newQ]);
    setExpanded(true);
  };

  const handleRemoveQuestion = (qIndex: number, e?: React.SyntheticEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    onChangeSubQuestions(subQuestions.filter((_, idx) => idx !== qIndex));
  };

  const handleUpdateQuestion = (
    qIndex: number,
    updater: (q: NoaSubRouteQuestion) => NoaSubRouteQuestion,
  ) => {
    onChangeSubQuestions(subQuestions.map((q, idx) => (idx === qIndex ? updater(q) : q)));
  };

  const handleAddButton = (qIndex: number, e?: React.SyntheticEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    const target = subQuestions[qIndex];
    if (!target || target.buttons.length >= MAX_BUTTONS_PER_QUESTION) return;
    const nextBtn: NoaSubRouteButton = {
      id: `btn_${Date.now().toString(36)}`,
      label: `אפשרות ${target.buttons.length + 1}`,
      triggers: [],
      replyText: 'תודה על הבחירה! כתוב לנו פרטים נוספים או השב *0️⃣* לתפריט הראשי.',
      mediaCodes: [],
      imageUrls: [],
    };
    handleUpdateQuestion(qIndex, (q) => ({
      ...q,
      buttons: [...q.buttons, nextBtn],
    }));
    setExpandedButtonKey(`${target.id}:${nextBtn.id}`);
  };

  const handleRemoveButton = (qIndex: number, bIndex: number, e?: React.SyntheticEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    handleUpdateQuestion(qIndex, (q) => ({
      ...q,
      buttons: q.buttons.filter((_, idx) => idx !== bIndex),
    }));
  };

  const handleUpdateButton = (
    qIndex: number,
    bIndex: number,
    updater: (b: NoaSubRouteButton) => NoaSubRouteButton,
  ) => {
    handleUpdateQuestion(qIndex, (q) => ({
      ...q,
      buttons: q.buttons.map((btn, idx) => (idx === bIndex ? updater(btn) : btn)),
    }));
  };

  const toggleMediaCodeOnButton = (
    qIndex: number,
    bIndex: number,
    code: string,
    e?: React.SyntheticEvent,
  ) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    const preset = resolveBranchPresetMeta(code);
    const poolItem = mediaPool.find((m) => m.code === code);
    const resolvedUrl = toDirectMediaUrl(poolItem?.url || preset?.url || '');
    const mediaId =
      code === 'BRANCH_HAHARASH'
        ? 'harash'
        : code === 'BRANCH_HATALMID'
          ? 'talmed'
          : code.toLowerCase();
    const mediaTitle =
      code === 'BRANCH_HAHARASH'
        ? 'סניף החרש 10'
        : code === 'BRANCH_HATALMID'
          ? 'סניף התלמיד 6'
          : poolItem?.eventType || code;

    handleUpdateButton(qIndex, bIndex, (btn) => {
      const currentCodes = Array.isArray(btn.mediaCodes) ? btn.mediaCodes : [];
      const currentUrls = Array.isArray(btn.imageUrls) ? btn.imageUrls : [];
      const currentMedia = Array.isArray(btn.media) ? btn.media : [];
      const exists = currentCodes.includes(code);

      if (exists) {
        return {
          ...btn,
          mediaCodes: currentCodes.filter((c) => c !== code),
          imageUrls: resolvedUrl
            ? currentUrls.filter((u) => toDirectMediaUrl(u) !== resolvedUrl)
            : currentUrls,
          media: currentMedia.filter(
            (m) => m.id !== mediaId && toDirectMediaUrl(m.url) !== resolvedUrl,
          ),
        };
      }

      const nextUrls =
        resolvedUrl && !currentUrls.some((u) => toDirectMediaUrl(u) === resolvedUrl)
          ? [...currentUrls, resolvedUrl]
          : currentUrls;
      const nextMedia =
        resolvedUrl && !currentMedia.some((m) => toDirectMediaUrl(m.url) === resolvedUrl)
          ? [...currentMedia, {id: mediaId, title: mediaTitle, url: resolvedUrl}]
          : currentMedia;
      return {
        ...btn,
        mediaCodes: [...currentCodes, code],
        imageUrls: nextUrls,
        media: nextMedia,
      };
    });
  };

  const activeMediaOptions = mediaPool.filter((m) => m.active && m.url);

  return (
    <div className="mt-2.5 border-t border-slate-200 pt-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setExpanded((prev) => !prev);
          }}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-emerald-700 transition-colors"
        >
          <MessageSquarePlus className="h-3.5 w-3.5 text-emerald-600" />
          <span>תת-מסלולים ושאלות אינטראקטיביות</span>
          <span className="font-mono text-[11px] font-medium text-slate-500 tabular-nums">
            ({subQuestions.length}/{MAX_SUB_QUESTIONS})
          </span>
          {expanded ? (
            <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
          )}
        </button>

        <div className="flex items-center gap-1.5">
          {onTestRouteInSimulator && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onTestRouteInSimulator(route.key);
              }}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:border-emerald-300 hover:text-emerald-700 whitespace-nowrap shrink-0"
            >
              <Play className="h-3 w-3" />
              הדמיה
            </button>
          )}
          <button
            type="button"
            disabled={subQuestions.length >= MAX_SUB_QUESTIONS}
            onClick={handleAddQuestion}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
          >
            <Plus className="h-3 w-3" />
            הוסף שאלה ({subQuestions.length}/{MAX_SUB_QUESTIONS})
          </button>
        </div>
      </div>

      {expanded && (
        <div className="mt-2.5 space-y-3">
          {subQuestions.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-slate-300 bg-white px-3 py-2.5 text-xs text-slate-500">
              <span>אין עדיין שאלות המשך או כפתורי מענה מהירים למסלול זה.</span>
              <button
                type="button"
                onClick={handleAddQuestion}
                className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
                צור שאלה אינטראקטיבית ראשונה
              </button>
            </div>
          ) : (
            subQuestions.map((question, qIdx) => (
              <div
                key={question.id || qIdx}
                className="rounded-lg border border-slate-200 bg-white p-3 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-600 tabular-nums">
                    שאלת המשך #{qIdx + 1} (נשלחת מיד לאחר מענה המסלול)
                  </span>
                  <button
                    type="button"
                    onClick={(e) => handleRemoveQuestion(qIdx, e)}
                    className="inline-flex items-center gap-1 text-[11px] text-rose-600 hover:text-rose-700 whitespace-nowrap shrink-0"
                    title="מחק שאלת המשך"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    מחק שאלה
                  </button>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600">
                    נוסח השאלה ללקוח
                  </label>
                  <input
                    type="text"
                    value={question.promptText}
                    onChange={(e) =>
                      handleUpdateQuestion(qIdx, (q) => ({...q, promptText: e.target.value}))
                    }
                    placeholder="למשל: 📍 תרצה שאציג לך כתובות ושעות של כל סניף?"
                    className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900 focus:border-emerald-500 focus:bg-white focus:outline-none"
                  />
                </div>

                {/* Quick Reply Buttons List */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-slate-600">
                      כפתורי מענה מהירים ({question.buttons.length}/{MAX_BUTTONS_PER_QUESTION})
                    </span>
                    <button
                      type="button"
                      disabled={question.buttons.length >= MAX_BUTTONS_PER_QUESTION}
                      onClick={(e) => handleAddButton(qIdx, e)}
                      className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-emerald-300 hover:text-emerald-700 disabled:opacity-45 whitespace-nowrap shrink-0"
                    >
                      <Plus className="h-3 w-3" />
                      הוסף כפתור מענה
                    </button>
                  </div>

                  {/* Quick chip preview bar to select button for editing */}
                  <div className="flex flex-wrap gap-1.5">
                    {question.buttons.map((btn, bIdx) => {
                      const btnKey = `${question.id}:${btn.id || bIdx}`;
                      const isOpen = expandedButtonKey === btnKey;
                      const mediaCount =
                        (btn.media?.length || 0) ||
                        (btn.mediaCodes?.length || 0) ||
                        (btn.imageUrls?.length || 0);
                      return (
                        <button
                          key={btnKey}
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setExpandedButtonKey(isOpen ? null : btnKey);
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                            isOpen
                              ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                              : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300'
                          }`}
                        >
                          <span>{btn.label || `כפתור ${bIdx + 1}`}</span>
                          {mediaCount > 0 && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] text-emerald-700 tabular-nums">
                              <ImageIcon className="h-3 w-3" />
                              {mediaCount}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {/* Expanded button editor */}
                  {question.buttons.map((btn, bIdx) => {
                    const btnKey = `${question.id}:${btn.id || bIdx}`;
                    if (expandedButtonKey !== btnKey) return null;

                    const selectedCodes = Array.isArray(btn.mediaCodes) ? btn.mediaCodes : [];
                    const customUrls = (Array.isArray(btn.imageUrls) ? btn.imageUrls : []).filter(
                      (u) =>
                        toDirectMediaUrl(u) !== toDirectMediaUrl(BRANCH_HAHARASH_IMAGE_URL) &&
                        toDirectMediaUrl(u) !== toDirectMediaUrl(BRANCH_HATALMID_IMAGE_URL),
                    );

                    return (
                      <div
                        key={`editor-${btnKey}`}
                        className="rounded-lg border border-emerald-200 bg-slate-50/70 p-3 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-emerald-900">
                            עריכת כפתור: {btn.label || `#${bIdx + 1}`}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => handleRemoveButton(qIdx, bIdx, e)}
                            className="inline-flex items-center gap-1 text-[11px] text-rose-600 hover:text-rose-700"
                          >
                            <Trash2 className="h-3 w-3" />
                            הסר כפתור
                          </button>
                        </div>

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block text-[11px] font-medium text-slate-600">
                              טקסט על הכפתור
                            </label>
                            <input
                              type="text"
                              value={btn.label}
                              onChange={(e) =>
                                handleUpdateButton(qIdx, bIdx, (b) => ({
                                  ...b,
                                  label: e.target.value,
                                }))
                              }
                              className="h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] font-medium text-slate-600">
                              מילות טריגר (מופרדות בפסיק)
                            </label>
                            <input
                              type="text"
                              value={(btn.triggers || []).join(', ')}
                              onChange={(e) =>
                                handleUpdateButton(qIdx, bIdx, (b) => ({
                                  ...b,
                                  triggers: e.target.value
                                    .split(',')
                                    .map((t) => t.trim())
                                    .filter(Boolean),
                                }))
                              }
                              placeholder="כן, אשמח, סניפים, החרש 10"
                              className="h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-slate-600">
                            תוכן התגובה בלחיצה (שעות פעילות, קישורי Waze, טקסט *מודגש*)
                          </label>
                          <textarea
                            rows={4}
                            value={btn.replyText}
                            onChange={(e) =>
                              handleUpdateButton(qIdx, bIdx, (b) => ({
                                ...b,
                                replyText: e.target.value,
                              }))
                            }
                            className="w-full rounded-md border border-slate-200 bg-white p-2 text-xs leading-relaxed"
                          />
                        </div>

                        {/* Branch & Media Attachments */}
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600">
                              <ImageIcon className="h-3.5 w-3.5 text-slate-500" />
                              תמונות מדיה מצורפות לתגובה (יישלחו כ-Image + Caption)
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  handleUpdateButton(qIdx, bIdx, (b) => ({
                                    ...b,
                                    replyText: b.replyText.includes('waze.com')
                                      ? b.replyText
                                      : `${b.replyText}\n🚗 ניווט Waze החרש 10: ${WAZE_HAHARASH_URL}`,
                                  }));
                                }}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:border-emerald-300 hover:text-emerald-700"
                              >
                                <MapPin className="h-2.5 w-2.5" />
                                + Waze החרש
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  handleUpdateButton(qIdx, bIdx, (b) => ({
                                    ...b,
                                    replyText: b.replyText.includes(WAZE_HATALMID_URL)
                                      ? b.replyText
                                      : `${b.replyText}\n🚗 ניווט Waze התלמיד 6: ${WAZE_HATALMID_URL}`,
                                  }));
                                }}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:border-emerald-300 hover:text-emerald-700"
                              >
                                <MapPin className="h-2.5 w-2.5" />
                                + Waze התלמיד
                              </button>
                            </div>
                          </div>

                          <div className="flex flex-wrap gap-1.5">
                            {['BRANCH_HAHARASH', 'BRANCH_HATALMID'].map((code) => {
                              const active = selectedCodes.includes(code);
                              const label =
                                code === 'BRANCH_HAHARASH'
                                  ? 'סניף החרש 10 (harash.jpg)'
                                  : 'סניף התלמיד 6 (talmed.jpg)';
                              return (
                                <button
                                  key={code}
                                  type="button"
                                  onClick={(e) => toggleMediaCodeOnButton(qIdx, bIdx, code, e)}
                                  className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                                    active
                                      ? 'border-emerald-600 bg-emerald-600 text-white'
                                      : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                                  }`}
                                >
                                  <ImageIcon className="h-3 w-3" />
                                  {label}
                                </button>
                              );
                            })}

                            {activeMediaOptions
                              .filter(
                                (m) =>
                                  m.code !== 'BRANCH_HAHARASH' &&
                                  m.code !== 'BRANCH_HATALMID' &&
                                  (m.code === 'MENU_STAGE_4' ||
                                    m.code === 'WELCOME_CARD' ||
                                    m.code === 'SUCCESS_MEETING'),
                              )
                              .map((item) => {
                                const active = selectedCodes.includes(item.code);
                                return (
                                  <button
                                    key={item.code}
                                    type="button"
                                    onClick={(e) =>
                                      toggleMediaCodeOnButton(qIdx, bIdx, item.code, e)
                                    }
                                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                                      active
                                        ? 'border-emerald-600 bg-emerald-600 text-white'
                                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                                    }`}
                                  >
                                    {item.code}
                                  </button>
                                );
                              })}
                          </div>

                          <div>
                            <input
                              type="text"
                              dir="ltr"
                              value={customUrls[0] || ''}
                              onChange={(e) => {
                                const val = e.target.value.trim();
                                handleUpdateButton(qIdx, bIdx, (b) => {
                                  const branchUrls = (b.imageUrls || []).filter(
                                    (u) =>
                                      toDirectMediaUrl(u) ===
                                        toDirectMediaUrl(BRANCH_HAHARASH_IMAGE_URL) ||
                                      toDirectMediaUrl(u) ===
                                        toDirectMediaUrl(BRANCH_HATALMID_IMAGE_URL),
                                  );
                                  return {
                                    ...b,
                                    imageUrls: val ? [...branchUrls, val] : branchUrls,
                                  };
                                });
                              }}
                              placeholder="קישור תמונה נוסף (אופציונלי): https://..."
                              className="h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-mono text-slate-700"
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
