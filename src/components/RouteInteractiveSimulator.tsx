import {
  ExternalLink,
  MapPin,
  Phone,
  Play,
  RotateCcw,
  Send,
  Square,
  X,
} from 'lucide-react';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  BRANCH_HAHARASH_IMAGE_URL,
  BRANCH_HATALMID_IMAGE_URL,
  buildFormattedReplyPreview,
  buildMenuPreviewText,
  handleStage4AndZero,
  toDirectMediaUrl,
} from '../data/noaServerDefaults';
import {
  NoaMediaItem,
  NoaMenuConfig,
  NoaMenuRoute,
  NoaSubRouteButton,
  NoaSubRouteQuestion,
} from '../types/noaServer';

interface SimImageItem {
  url: string;
  label: string;
}

interface SimMessage {
  id: string;
  sender: 'customer' | 'noa';
  text: string;
  time: string;
  images?: SimImageItem[];
  buttons?: Array<{
    id: string;
    label: string;
    kind: 'route' | 'sub_button';
    routeKey?: string;
    buttonData?: NoaSubRouteButton;
  }>;
}

interface RouteInteractiveSimulatorProps {
  menuConfig: NoaMenuConfig;
  mediaPool: NoaMediaItem[];
  triggerRouteKey?: {key: string; nonce: number} | null;
}

function formatNowTime(): string {
  return new Date().toLocaleTimeString('he-IL', {hour: '2-digit', minute: '2-digit'});
}

function resolveButtonImages(
  btn: NoaSubRouteButton,
  mediaPool: NoaMediaItem[],
): SimImageItem[] {
  const results: SimImageItem[] = [];
  const seen = new Set<string>();

  const pushUnique = (rawUrl: string, label: string) => {
    const direct = toDirectMediaUrl(rawUrl);
    if (!direct || seen.has(direct)) return;
    seen.add(direct);
    results.push({url: direct, label});
  };

  for (const mediaItem of btn.media || []) {
    if (mediaItem?.url) {
      pushUnique(mediaItem.url, mediaItem.title || mediaItem.id || 'תמונת סניף');
    }
  }

  for (const code of btn.mediaCodes || []) {
    const poolHit = mediaPool.find((m) => m.code === code && m.url);
    if (poolHit) {
      const label =
        code === 'BRANCH_HAHARASH'
          ? 'סניף החרש 10'
          : code === 'BRANCH_HATALMID'
            ? 'סניף התלמיד 6'
            : poolHit.eventType || code;
      pushUnique(poolHit.url, label);
    } else if (code === 'BRANCH_HAHARASH') {
      pushUnique(BRANCH_HAHARASH_IMAGE_URL, 'סניף החרש 10');
    } else if (code === 'BRANCH_HATALMID') {
      pushUnique(BRANCH_HATALMID_IMAGE_URL, 'סניף התלמיד 6');
    }
  }

  for (const rawUrl of btn.imageUrls || []) {
    const label = rawUrl.includes('harash')
      ? 'סניף החרש 10'
      : rawUrl.includes('talmed')
        ? 'סניף התלמיד 6'
        : 'תמונת סניף / מדיה';
    pushUnique(rawUrl, label);
  }

  return results;
}

function renderInteractiveWhatsAppText(text: string): React.ReactNode {
  const lines = String(text || '').split('\n');
  return lines.map((line, lineIdx) => {
    const tokens = line.split(
      /(https?:\/\/[^\s]+|\*[^*]+\*|\b0\d{1,2}-\d{6,7}\b)/g,
    );
    return (
      <React.Fragment key={lineIdx}>
        {tokens.map((token, idx) => {
          if (!token) return null;
          if (/^https?:\/\//i.test(token)) {
            const isWaze = /waze\.com/i.test(token);
            return (
              <a
                key={idx}
                href={token}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded bg-sky-50 px-1.5 py-0.5 text-[11px] font-medium text-sky-700 underline decoration-sky-300 hover:bg-sky-100"
              >
                {isWaze ? (
                  <>
                    <MapPin className="h-3 w-3 shrink-0" />
                    פתח ניווט ב-Waze
                  </>
                ) : (
                  <>
                    <ExternalLink className="h-3 w-3 shrink-0" />
                    פתח קישור
                  </>
                )}
              </a>
            );
          }
          if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
            return (
              <strong key={idx} className="font-semibold text-slate-900">
                {token.slice(1, -1)}
              </strong>
            );
          }
          if (/^0\d{1,2}-\d{6,7}$/.test(token)) {
            return (
              <a
                key={idx}
                href={`tel:${token.replace(/-/g, '')}`}
                dir="ltr"
                className="inline-flex items-center gap-1 font-mono font-semibold text-emerald-700 underline decoration-emerald-300 hover:text-emerald-800 tabular-nums"
              >
                <Phone className="h-3 w-3 shrink-0" />
                {token}
              </a>
            );
          }
          return <React.Fragment key={idx}>{token}</React.Fragment>;
        })}
        {lineIdx < lines.length - 1 ? '\n' : null}
      </React.Fragment>
    );
  });
}

const SimImageTile: React.FC<{
  item: SimImageItem;
  onZoom: (item: SimImageItem) => void;
}> = ({item, onZoom}) => {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <button
      type="button"
      onClick={() => onZoom(item)}
      className="group relative overflow-hidden rounded-lg border border-slate-200 bg-slate-100 text-right focus:outline-none focus:ring-2 focus:ring-emerald-500"
    >
      <img
        src={item.url}
        alt={item.label}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="h-28 w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
      />
      <span className="block truncate bg-white/95 px-2 py-1 text-[10px] font-medium text-slate-700">
        {item.label}
      </span>
    </button>
  );
};

export const RouteInteractiveSimulator: React.FC<RouteInteractiveSimulatorProps> = ({
  menuConfig,
  mediaPool,
  triggerRouteKey,
}) => {
  const [simMode, setSimMode] = useState<'interactive' | 'product'>('interactive');
  const [knownCustomer, setKnownCustomer] = useState(true);
  const [messages, setMessages] = useState<SimMessage[]>([]);
  const [isTyping, setIsTyping] = useState(false);
  const [isAutoPlaying, setIsAutoPlaying] = useState(false);
  const [activeSubQuestion, setActiveSubQuestion] = useState<NoaSubRouteQuestion | null>(null);
  const [composerInput, setComposerInput] = useState('');
  const [zoomedImage, setZoomedImage] = useState<SimImageItem | null>(null);

  const timersRef = useRef<number[]>([]);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  }, []);

  const schedule = useCallback((fn: () => void, delayMs: number) => {
    const id = window.setTimeout(fn, delayMs);
    timersRef.current.push(id);
    return id;
  }, []);

  const buildMainMenuMessage = useCallback((): SimMessage => {
    const text = buildMenuPreviewText(menuConfig, knownCustomer ? 'דוד' : '');
    const menuImg = toDirectMediaUrl(menuConfig.menuImageUrl);
    return {
      id: `menu_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sender: 'noa',
      text,
      time: formatNowTime(),
      images: menuImg ? [{url: menuImg, label: 'כרטיס פתיחה — ח. סבן'}] : undefined,
      buttons: menuConfig.routes.map((route) => ({
        id: `route_${route.key}`,
        label: `${route.emoji} ${route.label.replace(/\*/g, '')}`.trim(),
        kind: 'route' as const,
        routeKey: route.key,
      })),
    };
  }, [knownCustomer, menuConfig]);

  const resetToMainMenu = useCallback(() => {
    clearTimers();
    setIsAutoPlaying(false);
    setIsTyping(false);
    setActiveSubQuestion(null);
    setMessages([buildMainMenuMessage()]);
  }, [buildMainMenuMessage, clearTimers]);

  useEffect(() => {
    setMessages((prev) => {
      if (prev.length === 0) return [buildMainMenuMessage()];
      return prev;
    });
  }, [buildMainMenuMessage]);

  useEffect(() => {
    return () => clearTimers();
  }, [clearTimers]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isTyping]);

  const dispatchRouteSelection = useCallback(
    (route: NoaMenuRoute, customerLabel?: string) => {
      const custText = customerLabel || route.key;
      setMessages((prev) => [
        ...prev,
        {
          id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          sender: 'customer',
          text: custText,
          time: formatNowTime(),
        },
      ]);
      setIsTyping(true);

      schedule(() => {
        const routeImg = route.imageUrl ? toDirectMediaUrl(route.imageUrl) : '';
        const noaRouteMsg: SimMessage = {
          id: `n_route_${Date.now()}`,
          sender: 'noa',
          text: route.autoReply || route.label,
          time: formatNowTime(),
          images: routeImg
            ? [{url: routeImg, label: route.label.replace(/\*/g, '').trim()}]
            : undefined,
        };
        setMessages((prev) => [...prev, noaRouteMsg]);
        setIsTyping(false);

        const firstSubQ =
          Array.isArray(route.subQuestions) && route.subQuestions.length > 0
            ? route.subQuestions[0]
            : null;

        if (firstSubQ && firstSubQ.promptText.trim()) {
          setIsTyping(true);
          schedule(() => {
            setActiveSubQuestion(firstSubQ);
            setMessages((prev) => [
              ...prev,
              {
                id: `n_subq_${Date.now()}`,
                sender: 'noa',
                text: firstSubQ.promptText,
                time: formatNowTime(),
                buttons: firstSubQ.buttons.map((b) => ({
                  id: b.id,
                  label: b.label,
                  kind: 'sub_button' as const,
                  buttonData: b,
                })),
              },
            ]);
            setIsTyping(false);
          }, 550);
        } else {
          setActiveSubQuestion(null);
        }
      }, 450);
    },
    [schedule],
  );

  const dispatchSubButtonClick = useCallback(
    (btn: NoaSubRouteButton) => {
      setMessages((prev) => [
        ...prev,
        {
          id: `c_btn_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          sender: 'customer',
          text: btn.label,
          time: formatNowTime(),
        },
      ]);
      setIsTyping(true);

      schedule(() => {
        const images = resolveButtonImages(btn, mediaPool);
        setMessages((prev) => [
          ...prev,
          {
            id: `n_btn_${Date.now()}`,
            sender: 'noa',
            text: btn.replyText,
            time: formatNowTime(),
            images: images.length > 0 ? images : undefined,
          },
        ]);
        setIsTyping(false);
      }, 500);
    },
    [mediaPool, schedule],
  );

  // Triggered from a route card's "הדמיה" button
  useEffect(() => {
    if (!triggerRouteKey) return;
    const targetRoute = menuConfig.routes.find((r) => r.key === triggerRouteKey.key);
    if (!targetRoute) return;
    clearTimers();
    setSimMode('interactive');
    setIsAutoPlaying(false);
    setMessages([buildMainMenuMessage()]);
    schedule(() => {
      dispatchRouteSelection(targetRoute, targetRoute.key);
    }, 250);
  }, [triggerRouteKey, menuConfig.routes, clearTimers, buildMainMenuMessage, schedule, dispatchRouteSelection]);

  const handleRunAutoPlayDemo = () => {
    if (isAutoPlaying) {
      clearTimers();
      setIsAutoPlaying(false);
      setIsTyping(false);
      return;
    }

    clearTimers();
    setSimMode('interactive');
    setIsAutoPlaying(true);
    setActiveSubQuestion(null);

    const stage4Route =
      menuConfig.routes.find((r) => r.key === '4' || r.stage === 'STAGE_4') ||
      menuConfig.routes[menuConfig.routes.length - 1];

    if (!stage4Route) {
      setIsAutoPlaying(false);
      return;
    }

    const firstSubQ =
      Array.isArray(stage4Route.subQuestions) && stage4Route.subQuestions.length > 0
        ? stage4Route.subQuestions[0]
        : null;
    const yesButton =
      firstSubQ?.buttons.find(
        (b) =>
          b.id === 'SUB_ROUTE_BRANCHES_DELIVERY' ||
          b.subRouteId === 'SUB_ROUTE_BRANCHES_DELIVERY',
      ) ||
      firstSubQ?.buttons.find((b) => /הובלה|כן|אשמח/i.test(b.label)) ||
      firstSubQ?.buttons[0] ||
      null;

    // Step 0: Fresh chat with welcome menu
    setMessages([buildMainMenuMessage()]);

    // Step 1: Customer sends "4"
    schedule(() => {
      setMessages((prev) => [
        ...prev,
        {
          id: `demo_c1_${Date.now()}`,
          sender: 'customer',
          text: stage4Route.key || '4',
          time: formatNowTime(),
        },
      ]);
      setIsTyping(true);
    }, 650);

    // Step 2: Noa replies with Stage 4 contact card + MENU_STAGE_4.JPG
    schedule(() => {
      const routeImg = stage4Route.imageUrl ? toDirectMediaUrl(stage4Route.imageUrl) : '';
      setMessages((prev) => [
        ...prev,
        {
          id: `demo_n1_${Date.now()}`,
          sender: 'noa',
          text: stage4Route.autoReply,
          time: formatNowTime(),
          images: routeImg ? [{url: routeImg, label: 'מוקדי קשר וחיוג — ח. סבן'}] : undefined,
        },
      ]);
      setIsTyping(false);
    }, 1500);

    if (firstSubQ) {
      // Step 3: Noa asks follow-up interactive question with quick-reply buttons
      schedule(() => {
        setIsTyping(true);
      }, 2200);

      schedule(() => {
        setActiveSubQuestion(firstSubQ);
        setMessages((prev) => [
          ...prev,
          {
            id: `demo_n2_${Date.now()}`,
            sender: 'noa',
            text: firstSubQ.promptText,
            time: formatNowTime(),
            buttons: firstSubQ.buttons.map((b) => ({
              id: b.id,
              label: b.label,
              kind: 'sub_button' as const,
              buttonData: b,
            })),
          },
        ]);
        setIsTyping(false);
      }, 2950);

      if (yesButton) {
        // Step 4: Simulated click on "כן, אשמח 👍"
        schedule(() => {
          setMessages((prev) => [
            ...prev,
            {
              id: `demo_c2_${Date.now()}`,
              sender: 'customer',
              text: yesButton.label,
              time: formatNowTime(),
            },
          ]);
          setIsTyping(true);
        }, 4300);

        // Step 5: Noa responds with branch hours, clickable Waze links, and harash.jpg + talmed.jpg
        schedule(() => {
          const images = resolveButtonImages(yesButton, mediaPool);
          setMessages((prev) => [
            ...prev,
            {
              id: `demo_n3_${Date.now()}`,
              sender: 'noa',
              text: yesButton.replyText,
              time: formatNowTime(),
              images: images.length > 0 ? images : undefined,
            },
          ]);
          setIsTyping(false);
          setIsAutoPlaying(false);
        }, 5300);
      } else {
        schedule(() => setIsAutoPlaying(false), 3200);
      }
    } else {
      schedule(() => setIsAutoPlaying(false), 1800);
    }
  };

  const handleSendTextInput = (e?: React.SyntheticEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    const raw = composerInput.trim();
    if (!raw) return;
    clearTimers();
    setIsAutoPlaying(false);
    setComposerInput('');

    // Check 0 / menu return
    const stage4OrZero = handleStage4AndZero(raw, {
      onBackToMainMenu: () => 'BACK_TO_MENU' as const,
    });
    if (stage4OrZero === 'BACK_TO_MENU') {
      setMessages((prev) => [
        ...prev,
        {id: `c_zero_${Date.now()}`, sender: 'customer', text: raw, time: formatNowTime()},
      ]);
      setIsTyping(true);
      schedule(() => {
        setActiveSubQuestion(null);
        setMessages((prev) => [...prev, buildMainMenuMessage()]);
        setIsTyping(false);
      }, 350);
      return;
    }

    // Check active sub-question button match
    if (activeSubQuestion) {
      const lower = raw.toLowerCase();
      const matchedBtn = activeSubQuestion.buttons.find((btn) => {
        if (btn.label.toLowerCase().includes(lower) || lower.includes(btn.label.toLowerCase())) {
          return true;
        }
        return (btn.triggers || []).some((t) => lower.includes(t.toLowerCase()));
      });
      if (matchedBtn) {
        dispatchSubButtonClick(matchedBtn);
        return;
      }
    }

    // Check main route match by key or stage4 trigger
    const cleanKey = raw.replace(/[\uFE0F\u20E3]/g, '').trim();
    const matchedRoute =
      menuConfig.routes.find((r) => r.key.trim() === cleanKey) ||
      (stage4OrZero && typeof stage4OrZero === 'object'
        ? menuConfig.routes.find((r) => r.key === '4' || r.stage === 'STAGE_4')
        : undefined);

    if (matchedRoute) {
      dispatchRouteSelection(matchedRoute, raw);
      return;
    }

    // Fallback reply inside simulator
    setMessages((prev) => [
      ...prev,
      {id: `c_free_${Date.now()}`, sender: 'customer', text: raw, time: formatNowTime()},
    ]);
    setIsTyping(true);
    schedule(() => {
      setMessages((prev) => [
        ...prev,
        {
          id: `n_free_${Date.now()}`,
          sender: 'noa',
          text: 'קיבלתי! בסימולטור ניתן לשלוח ספרת מסלול (1–4), ללחוץ על כפתור מענה מהיר או להשיב *0️⃣* לחזרה לתפריט הראשי.',
          time: formatNowTime(),
        },
      ]);
      setIsTyping(false);
    }, 350);
  };

  const productPreviewText = useMemo(
    () => buildFormattedReplyPreview(menuConfig),
    [menuConfig],
  );

  return (
    <div className="sticky top-6 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
      {/* Simulator Top Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            סימולטור הדמיה אינטראקטיבי בזמן אמת
          </h2>
          <p className="text-[11px] text-slate-500">
            לחצו על כפתורי המענה או הפעילו הדמיה אוטומטית מלאה למסלול 4️⃣
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSimMode('interactive')}
            className={`rounded-md border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 ${
              simMode === 'interactive'
                ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                : 'border-slate-200 bg-white text-slate-600'
            }`}
          >
            סימולטור חי
          </button>
          <button
            type="button"
            onClick={() => setSimMode('product')}
            className={`rounded-md border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 ${
              simMode === 'product'
                ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                : 'border-slate-200 bg-white text-slate-600'
            }`}
          >
            כרטיס מוצר
          </button>
        </div>
      </div>

      {simMode === 'interactive' && (
        <>
          {/* Auto-Play + Reset + Quick Route Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleRunAutoPlayDemo}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  isAutoPlaying
                    ? 'bg-rose-600 text-white hover:bg-rose-700'
                    : 'bg-emerald-600 text-white hover:bg-emerald-700'
                }`}
              >
                {isAutoPlaying ? (
                  <>
                    <Square className="h-3.5 w-3.5 fill-current" />
                    עצור הדמיה
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5 fill-current" />
                    נגן הדמיה אוטומטית
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={resetToMainMenu}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                איפוס
              </button>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setKnownCustomer(true);
                  clearTimers();
                  setIsAutoPlaying(false);
                }}
                className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                  knownCustomer
                    ? 'bg-slate-800 text-white'
                    : 'border border-slate-200 bg-white text-slate-600'
                }`}
              >
                לקוח מזוהה
              </button>
              <button
                type="button"
                onClick={() => {
                  setKnownCustomer(false);
                  clearTimers();
                  setIsAutoPlaying(false);
                }}
                className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                  !knownCustomer
                    ? 'bg-slate-800 text-white'
                    : 'border border-slate-200 bg-white text-slate-600'
                }`}
              >
                פונה חדש
              </button>
            </div>
          </div>

          {/* Quick Jump Route Buttons */}
          <div className="flex flex-wrap items-center gap-1.5 border-y border-slate-100 py-2">
            <span className="text-[11px] font-medium text-slate-500">קפיצה מהירה:</span>
            {menuConfig.routes.map((route) => (
              <button
                key={route.key}
                type="button"
                onClick={() => {
                  clearTimers();
                  setIsAutoPlaying(false);
                  dispatchRouteSelection(route, route.key);
                }}
                className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:border-emerald-400 hover:bg-emerald-50 hover:text-emerald-800 whitespace-nowrap shrink-0"
              >
                {route.emoji} מסלול {route.key}
              </button>
            ))}
          </div>
        </>
      )}

      {/* Mock Mobile Phone Frame */}
      <div className="mx-auto w-full max-w-[390px] overflow-hidden rounded-[24px] border-[4px] border-slate-900 bg-[#efeae2] shadow-sm">
        {/* Phone Top Status Bar */}
        <div className="flex items-center justify-between bg-[#054d44] px-4 py-1 text-[10px] font-mono text-emerald-100/90 tabular-nums">
          <span>{formatNowTime()}</span>
          <span>WhatsApp · נועה AI</span>
          <span>5G · 100%</span>
        </div>

        {/* WhatsApp Header */}
        <div className="flex items-center justify-between bg-[#075e54] px-3.5 py-2.5 text-white">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-xs font-bold">
              נ
            </div>
            <div>
              <p className="text-xs font-semibold">נועה AI · ח. סבן חומרי בניין</p>
              <p className="text-[10px] text-emerald-100">
                {isTyping ? 'מקלידה...' : 'מחוברת · סימולציית מסלולים בזמן אמת'}
              </p>
            </div>
          </div>
          {isAutoPlaying && (
            <span className="rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-medium text-white">
              הדמיה פעילה
            </span>
          )}
        </div>

        {simMode === 'product' ? (
          <div className="min-h-[380px] p-3.5">
            <div className="rounded-xl rounded-tr-none border border-slate-200/80 bg-white p-3 shadow-xs">
              <div className="whitespace-pre-wrap text-[12px] leading-relaxed text-slate-800">
                {renderInteractiveWhatsAppText(productPreviewText)}
              </div>
              <div className="mt-1.5 text-left font-mono text-[10px] text-slate-400 tabular-nums">
                {formatNowTime()} ✓✓
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* Interactive Messages Feed */}
            <div
              ref={scrollRef}
              className="h-[430px] overflow-y-auto px-3 py-3 space-y-2.5"
            >
              {messages.map((msg) => {
                const isCustomer = msg.sender === 'customer';
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isCustomer ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[92%] rounded-xl px-3 py-2 text-[12px] leading-relaxed shadow-xs space-y-2 ${
                        isCustomer
                          ? 'rounded-tl-none bg-[#d9fdd3] text-slate-900 border border-emerald-200/70'
                          : 'rounded-tr-none bg-white text-slate-800 border border-slate-200/80'
                      }`}
                    >
                      {msg.images && msg.images.length > 0 && (
                        <div
                          className={`grid gap-1.5 ${
                            msg.images.length > 1 ? 'grid-cols-2' : 'grid-cols-1'
                          }`}
                        >
                          {msg.images.map((img, i) => (
                            <SimImageTile
                              key={`${msg.id}-img-${i}`}
                              item={img}
                              onZoom={setZoomedImage}
                            />
                          ))}
                        </div>
                      )}

                      <div className="whitespace-pre-wrap break-words">
                        {renderInteractiveWhatsAppText(msg.text)}
                      </div>

                      <div className="text-left font-mono text-[10px] text-slate-400 tabular-nums">
                        {msg.time} {isCustomer ? '✓✓' : ''}
                      </div>
                    </div>

                    {/* Interactive Quick-Reply Buttons directly beneath Noa's bubble */}
                    {!isCustomer && msg.buttons && msg.buttons.length > 0 && (
                      <div className="mt-1.5 flex max-w-[94%] flex-wrap gap-1.5">
                        {msg.buttons.map((b) => (
                          <button
                            key={`${msg.id}-${b.id}`}
                            type="button"
                            onClick={() => {
                              clearTimers();
                              setIsAutoPlaying(false);
                              if (b.kind === 'route' && b.routeKey) {
                                const targetRoute = menuConfig.routes.find(
                                  (r) => r.key === b.routeKey,
                                );
                                if (targetRoute) {
                                  dispatchRouteSelection(targetRoute, targetRoute.key);
                                }
                              } else if (b.kind === 'sub_button' && b.buttonData) {
                                dispatchSubButtonClick(b.buttonData);
                              }
                            }}
                            className="rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800 shadow-2xs hover:bg-emerald-50 active:scale-[0.98] transition-all"
                          >
                            {b.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}

              {isTyping && (
                <div className="flex items-start">
                  <div className="rounded-xl rounded-tr-none border border-slate-200 bg-white px-3 py-2 text-[11px] font-medium text-slate-500">
                    נועה מקלידה...
                  </div>
                </div>
              )}
            </div>

            {/* Interactive Phone Composer */}
            <div className="flex items-center gap-1.5 border-t border-slate-300/70 bg-[#f0f2f5] px-2.5 py-2">
              <input
                type="text"
                value={composerInput}
                onChange={(e) => setComposerInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    handleSendTextInput(e);
                  }
                }}
                placeholder="הקלד 4, 0, כן, סניף החרש 10..."
                className="h-8 flex-1 rounded-full border border-slate-200 bg-white px-3 text-xs text-slate-800 focus:border-emerald-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleSendTextInput}
                aria-label="שלח הודעת סימולציה"
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[#00a884] text-white hover:bg-[#008f6f] shrink-0"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </div>
          </>
        )}
      </div>

      {/* Image Lightbox Modal */}
      {zoomedImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4"
          onClick={() => setZoomedImage(null)}
        >
          <div
            className="relative max-w-lg w-full overflow-hidden rounded-xl bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-3.5 py-2.5">
              <span className="text-xs font-semibold text-slate-800">{zoomedImage.label}</span>
              <button
                type="button"
                onClick={() => setZoomedImage(null)}
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <img
              src={zoomedImage.url}
              alt={zoomedImage.label}
              referrerPolicy="no-referrer"
              className="max-h-[70vh] w-full object-contain bg-slate-100"
            />
          </div>
        </div>
      )}
    </div>
  );
};
