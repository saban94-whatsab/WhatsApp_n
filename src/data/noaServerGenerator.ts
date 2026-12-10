import {NoaServerConfig} from '../types/noaServer';

export function generateFullNoaServerMjs(
  config: NoaServerConfig,
  configEndpointUrl: string,
): string {
  const embeddedConfig = JSON.stringify(
    {
      version: config.version,
      brainProvider: config.brainProvider,
      brainModel: config.brainModel,
      temperaturePercent: config.temperaturePercent,
      maxHistory: config.maxHistory,
      maxRounds: config.maxRounds,
      agentHours: config.agentHours,
      commandMode: config.commandMode,
      allMuted: config.allMuted,
      draftMode: config.draftMode,
      ownerPhone: config.ownerPhone,
      dispatchGroupId: config.dispatchGroupId,
      systemPrompt: config.systemPrompt,
      runtimeRules: config.runtimeRules,
      menuConfig: config.menuConfig,
      routingConfig: config.routingConfig,
      mediaPool: config.mediaPool,
      toolsConfig: config.toolsConfig,
      tasks: config.tasks,
    },
    null,
    2,
  );

  return `// ==============================================================================
// נועה AI — שרת מאוחד דינאמי (noa_server_2.mjs) | ח. סבן חומרי בניין (1994) בע"מ
// נוצר ויוצא אוטומטית מתוך סטודיו נועה (גרסת קונפיגורציה: v${config.version})
// הרצה: node noa_server_2.mjs (Node 18+)
// ==============================================================================
import { createRequire as __createRequireEnv } from 'module';
import { fileURLToPath as __fileURLToPathEnv } from 'url';
import __pathEnv from 'path';

try {
  const __reqEnv = __createRequireEnv(import.meta.url);
  const __fsEnv = __reqEnv('fs');
  const __envPath = __pathEnv.join(__pathEnv.dirname(__fileURLToPathEnv(import.meta.url)), '.env');
  if (__fsEnv.existsSync(__envPath)) {
    const __lines = __fsEnv.readFileSync(__envPath, 'utf8').split('\\n');
    for (const __rawLine of __lines) {
      const __line = __rawLine.trim();
      if (!__line || __line.startsWith('#')) continue;
      const __eq = __line.indexOf('=');
      if (__eq <= 0) continue;
      const __k = __line.slice(0, __eq).trim();
      let __v = __line.slice(__eq + 1).trim().replace(/\\r$/, '');
      if ((__v.startsWith('"') && __v.endsWith('"')) || (__v.startsWith("'") && __v.endsWith("'"))) {
        __v = __v.slice(1, -1);
      }
      if (__k && !process.env[__k]) {
        process.env[__k] = __v;
      }
    }
  }
} catch (_) {}

import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import path from 'path';
import {
  TRUCK_SPECS,
  callSabanBackend,
  enrichLogisticsProductRow,
  fetchLogisticsCatalogRows,
  gasConnectorInfo
} from './gas_connector.mjs';

const require = createRequire(import.meta.url);
const fs = require('fs');
const nodeCrypto = require('crypto');
const express = require('express');
const cors = require('cors');
const qrcodeTerminal = require('qrcode-terminal');
const QRCode = require('qrcode');
const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const onlyDigits = (v) => String(v || '').replace(/\\D/g, '');
const csvEnv = (name, def = '') => String(process.env[name] || def).split(',').map((s) => s.trim()).filter(Boolean);

// ==============================================================================
// קונפיגורציה דינאמית (מוטמעת מהעריכה + סנכרון חי מול /api/noa/config)
// ==============================================================================
const NOA_DYNAMIC_CONFIG_URL = process.env.NOA_DYNAMIC_CONFIG_URL || ${JSON.stringify(configEndpointUrl)};
const NOA_SERVER_SECRET = process.env.NOA_SERVER_SECRET || '';

let LIVE_CONFIG = ${embeddedConfig};

function toDirectMediaUrl(rawUrl) {
  const u = String(rawUrl || '').trim();
  if (!u) return '';
  const driveMatch = u.match(/https?:\\/\\/drive\\.google\\.com\\/file\\/d\\/([a-zA-Z0-9_-]+)/);
  if (driveMatch && driveMatch[1]) {
    return \`https://drive.google.com/uc?export=download&id=\${driveMatch[1]}\`;
  }
  return u;
}

function getHarelPhones() {
  const envList = process.env.HAREL_PHONES ? csvEnv('HAREL_PHONES') : [];
  return Array.from(new Set([...(LIVE_CONFIG.routingConfig?.harelPhones || []), ...envList])).map(onlyDigits).filter(Boolean);
}

function getRamiPhones() {
  const envList = process.env.RAMI_PHONES ? csvEnv('RAMI_PHONES') : [];
  return Array.from(new Set([...(LIVE_CONFIG.routingConfig?.ramiPhones || []), ...envList])).map(onlyDigits).filter(Boolean);
}

function getMomPhones() {
  const envList = process.env.MOM_PHONES ? csvEnv('MOM_PHONES') : [];
  return Array.from(new Set([...(LIVE_CONFIG.routingConfig?.momPhones || []), ...envList])).map(onlyDigits).filter(Boolean);
}

function getChameleonSimPhones() {
  const envList = process.env.CHAMELEON_SIM_PHONES ? csvEnv('CHAMELEON_SIM_PHONES') : [];
  return Array.from(new Set([...(LIVE_CONFIG.routingConfig?.chameleonSimPhones || []), LIVE_CONFIG.ownerPhone || '972508861080', ...envList]));
}

function getChameleonRolesMap() {
  const out = {};
  for (const r of LIVE_CONFIG.routingConfig?.chameleonRoles || []) {
    if (r?.keyword && r?.tier) out[String(r.keyword).trim()] = String(r.tier).trim();
  }
  return out;
}

function getMediaPool() {
  const list = Array.isArray(LIVE_CONFIG.mediaPool) ? LIVE_CONFIG.mediaPool : [];
  return list
    .filter((m) => m && m.code && m.url && m.active !== false)
    .map((m) => ({ ...m, url: toDirectMediaUrl(m.url) }));
}

function lookupMediaFromPool(codeOrEvent) {
  const target = String(codeOrEvent || '').trim();
  if (!target) return null;
  const hit = getMediaPool().find(
    (m) => m.code.toUpperCase() === target.toUpperCase() || String(m.eventType || '').toUpperCase() === target.toUpperCase()
  );
  return hit ? hit.url : null;
}

function phoneInList(value, list) {
  const d = onlyDigits(String(value || '').replace(/@.*/, ''));
  if (d.length < 7) return false;
  return list.some((p) => {
    const t = onlyDigits(p);
    return t && (d === t || (t.length >= 9 && d.length >= 9 && d.endsWith(t.slice(-9))));
  });
}

function isHarelBlocked(value) {
  return phoneInList(value, getHarelPhones());
}

function isMomContact(value) {
  return phoneInList(value, getMomPhones());
}

function isBotMenuOrSystemMessage(text) {
  const t = String(text || '').trim();
  if (!t) return false;
  const menuMarkers = LIVE_CONFIG.routingConfig?.botMenuMarkers || [
    'חזרה לתפריט הראשי',
    'חזרה לתפריט קודם',
    'סיימתי, תודה',
    'האם נוכל לעזור לך במשהו נוסף',
    'פניה לשירות ותמיכה',
    'לקוחות ענ"א'
  ];
  const hits = menuMarkers.filter((m) => t.includes(m)).length;
  return hits >= 1 && (t.includes('*1*') || t.includes('*2*') || t.includes('*3*') || t.includes('חזרה לתפריט'));
}

function formatNoaWhatsAppReply({ emoji, headline = '', bullets = [], body = '', question = '', footer = '' } = {}) {
  const style = LIVE_CONFIG.menuConfig?.replyCardStyle || {};
  const sep = LIVE_CONFIG.menuConfig?.separator || '━━━━━━━━━━━━━━━━━━━━━━━━━━━━';
  const headEmoji = emoji || style.defaultEmoji || '👤';
  const bulletChar = style.bulletIcon || '•';
  const qPrefix = style.questionPrefix || '👉';

  let res = headEmoji + ' *' + headline + '*\\n' + sep + '\\n';
  if (body) res += body + '\\n';
  if (bullets && bullets.length > 0) {
    const icons = [bulletChar, '•', '📍', '📞', '🏢', '🏷️', '🏗️', '🤝', '🚚', '💬', '📝', '♻️', '📅', '⏰', '🖼️', '🎬', '📦', '⚖️', '📏', '🔢'];
    const lines = bullets.map((b) => (icons.some((ic) => b.startsWith(ic)) ? b : bulletChar + ' ' + b));
    res += lines.join('\\n') + '\\n';
  }
  if (footer) res += '\\n' + footer + '\\n';
  if (question) res += '\\n' + qPrefix + ' *' + question + '*';
  return res.trim();
}
globalThis.formatNoaWhatsAppReply = formatNoaWhatsAppReply;

function buildDesignedMenuText(profile) {
  const menu = LIVE_CONFIG.menuConfig || {};
  const name = String((profile && (profile.firstName || profile.customerName)) || '').trim();
  const known = profile && profile.found !== false && name;
  const greeting = known
    ? String(menu.greetingKnown || 'שלום {{name}} 👋').replace('{{name}}', name)
    : String(menu.greetingGuest || 'שלום רב 👋');
  const sep = menu.separator || '━━━━━━━━━━━━━━━━━━━━━━━━━━━━';
  const routes = Array.isArray(menu.routes) ? menu.routes : [];

  return [
    menu.title || 'ברוך הבא ל-*ח. סבן חומרי בניין (1994)* 🏗️',
    greeting,
    menu.subtitle || 'איך אוכל לעזור לך היום? בחר מסלול:',
    sep,
    ...routes.map((r) => \`\${r.emoji || ''} \${r.label || ''}\`.trim()),
    sep,
    menu.footer || '👉 *השב בספרה 1, 2 או 3* (0 לחזרה לתפריט)'
  ].filter(Boolean).join('\\n');
}

function resolveMenuImageSource() {
  const envUrl = String(
    LIVE_CONFIG.menuConfig?.menuImageUrl ||
      process.env.NOA_MENU_IMAGE_URL ||
      process.env.NOA_WELCOME_IMAGE_URL ||
      lookupMediaFromPool('WELCOME_CARD') ||
      ''
  ).trim();
  if (envUrl) return { type: 'url', value: toDirectMediaUrl(envUrl) };

  const candidates = [
    process.env.NOA_MENU_IMAGE_PATH,
    process.env.NOA_WELCOME_IMAGE_PATH,
    path.join(__dirname, 'noa-menu.jpg'),
    path.join(__dirname, 'noa-menu.png'),
    path.join(__dirname, 'data', 'noa-menu.jpg'),
    path.join(__dirname, 'data', 'noa-menu.png')
  ].filter(Boolean);

  for (const p of candidates) {
    const resolved = path.isAbsolute(p) ? p : path.join(__dirname, p);
    if (fs.existsSync(resolved)) {
      return { type: 'file', value: resolved };
    }
  }
  return null;
}

async function loadMenuMedia() {
  if (!MessageMedia) return null;
  const src = resolveMenuImageSource();
  if (!src) return null;
  if (src.type === 'file') {
    return MessageMedia.fromFilePath(src.value);
  }
  const media = await Promise.race([
    MessageMedia.fromUrl(src.value, { unsafeMime: true }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('media_fetch_timeout_6s')), 6000))
  ]);
  if (!media || !media.mimetype || String(media.mimetype).startsWith('text/')) {
    throw new Error('invalid_media_mimetype: ' + (media?.mimetype || 'empty'));
  }
  return media;
}

// ==============================================================================
// ניהול מצב, קבצי גיבוי וסנכרון חי מהענן (/api/noa/config)
// ==============================================================================
const AGENT_DATA_FILE = path.join(__dirname, 'data', 'noa-agent.json');
const NOA_TASKS_FILE = path.join(__dirname, 'tasks.json');
const NOA_DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

function readJsonSafe(p, fallback) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return fallback;
  }
}

let agentState = {
  commandMode: LIVE_CONFIG.commandMode || 'scheduled',
  allMuted: Boolean(LIVE_CONFIG.allMuted),
  customerProfiles: {},
  friendsList: LIVE_CONFIG.routingConfig?.friendsList || [],
  knowledge: [],
  customerInquiries: [],
  harelTasks: [],
  chatMutes: {}
};

function loadAgentState() {
  try {
    const dir = path.dirname(AGENT_DATA_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(AGENT_DATA_FILE)) {
      const saved = JSON.parse(fs.readFileSync(AGENT_DATA_FILE, 'utf8'));
      agentState = { ...agentState, ...saved };
      if (process.env.FORCE_UNMUTE === 'true' || (saved.allMuted && saved.commandMode !== 'manual_off' && !LIVE_CONFIG.allMuted)) {
        agentState.allMuted = Boolean(LIVE_CONFIG.allMuted);
      }
    }
    if (agentState.allMuted) {
      console.warn('⚠️ [השתקה פעילה]: allMuted=true (מצב: ' + agentState.commandMode + ') — נועה לא תענה ללקוחות עד לביטול השתקה!');
    }
  } catch (err) {
    console.warn('⚠️ שגיאה בקריאת noa-agent.json:', err.message);
  }
}

function saveAgentState() {
  try {
    fs.writeFileSync(AGENT_DATA_FILE, JSON.stringify(agentState, null, 2), 'utf8');
  } catch (err) {
    console.error('❌ שגיאה בשמירת noa-agent.json:', err.message);
  }
}
loadAgentState();
globalThis.agentState = agentState;

let noaTasks = readJsonSafe(NOA_TASKS_FILE, null) || LIVE_CONFIG.tasks || [];

function saveNoaTasks() {
  try {
    const tmp = NOA_TASKS_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(noaTasks, null, 2));
    fs.renameSync(tmp, NOA_TASKS_FILE);
  } catch (e) {
    console.warn('⚠️ שמירת tasks.json נכשלה:', e.message);
  }
}

const BRAIN_TOOL_PROPS = {
  find_customer: { props: {}, required: [] },
  get_orders: { props: {}, required: [] },
  lookup_logistics_product: {
    props: { query: { type: 'string', description: 'מק"ט או שם מוצר / סלנג לחיפוש במילון_לוגסטי' } },
    required: ['query']
  },
  inject_order_to_sheet: {
    props: {
      customerName: { type: 'string', description: 'שם הלקוח או החברה' },
      address: { type: 'string', description: 'כתובת מדויקת של אתר הפריקה' },
      itemsText: { type: 'string', description: 'פירוט חומרים, כמויות ופקדונות 1:1' },
      unloadingType: { type: 'string', description: 'אופן הפריקה באתר', enum: ['מנוף', 'ידני'] },
      requestedTime: { type: 'string', description: 'מועד אספקה מבוקש' }
    },
    required: ['customerName', 'address', 'itemsText', 'unloadingType', 'requestedTime']
  },
  handoff_to_human: {
    props: {
      reason: { type: 'string', description: 'סיבת ההעברה לראמי' },
      summary: { type: 'string', description: 'תמצית השיחה ב-2 משפטים' },
      privateForRami: { type: 'boolean', description: 'האם מדובר בפנייה פרטית' }
    },
    required: ['reason', 'summary']
  },
  get_ituran_pto: {
    props: { plate: { type: 'string', description: 'מספר רישוי (615-41-002 או 651-51-701)' } },
    required: []
  },
  get_sites: {
    props: { customerNo: { type: 'string', description: 'מספר לקוח בקומקס' } },
    required: []
  },
  create_task: {
    props: {
      kind: { type: 'string', description: 'סוג המשימה', enum: ['work', 'private'] },
      title: { type: 'string', description: 'כותרת המשימה' },
      dueDate: { type: 'string', description: 'תאריך יעד YYYY-MM-DD' },
      recurringDow: { type: 'number', description: 'יום בשבוע (0-6)' },
      dueTime: { type: 'string', description: 'שעת יעד HH:MM' },
      place: { type: 'string', description: 'מיקום' },
      notify: { type: 'boolean', description: 'האם לשלוח התראה' },
      children: { type: 'string', description: 'פרטי ילדים אם רלוונטי' }
    },
    required: ['kind', 'title']
  },
  list_tasks: {
    props: { kind: { type: 'string', description: 'סינון סוג משימה', enum: ['work', 'private', 'all'] } },
    required: []
  },
  complete_task: {
    props: { id: { type: 'string', description: 'מזהה המשימה' } },
    required: ['id']
  }
};

function getBrainToolsRegistry() {
  const tools = {};
  const customerToolset = [];
  const ownerToolset = [];

  for (const item of LIVE_CONFIG.toolsConfig || []) {
    const schema = BRAIN_TOOL_PROPS[item.name] || { props: {}, required: [] };
    tools[item.name] = {
      description: item.description || item.name,
      props: schema.props,
      required: schema.required
    };
    if (item.customerEnabled) customerToolset.push(item.name);
    if (item.ownerEnabled) ownerToolset.push(item.name);
  }

  return { tools, toolsets: { customer: customerToolset, owner: ownerToolset } };
}

function applyDynamicConfig(nextCfg) {
  if (!nextCfg || typeof nextCfg !== 'object') return false;
  LIVE_CONFIG = {
    ...LIVE_CONFIG,
    ...nextCfg,
    menuConfig: { ...LIVE_CONFIG.menuConfig, ...(nextCfg.menuConfig || {}) },
    routingConfig: { ...LIVE_CONFIG.routingConfig, ...(nextCfg.routingConfig || {}) }
  };
  agentState.commandMode = LIVE_CONFIG.commandMode || agentState.commandMode;
  agentState.allMuted = Boolean(LIVE_CONFIG.allMuted);
  if (Array.isArray(LIVE_CONFIG.routingConfig?.friendsList)) {
    agentState.friendsList = LIVE_CONFIG.routingConfig.friendsList;
  }
  if (Array.isArray(LIVE_CONFIG.tasks) && LIVE_CONFIG.tasks.length) {
    noaTasks = LIVE_CONFIG.tasks;
    saveNoaTasks();
  }
  return true;
}

async function syncDynamicConfigFromCloud() {
  if (!NOA_DYNAMIC_CONFIG_URL || !NOA_SERVER_SECRET) return false;
  try {
    const res = await fetch(NOA_DYNAMIC_CONFIG_URL, {
      headers: { Authorization: \`Bearer \${NOA_SERVER_SECRET}\` }
    });
    if (!res.ok) return false;
    const payload = await res.json();
    if (payload?.ok && payload?.config) {
      if (Number(payload.config.version || 0) !== Number(LIVE_CONFIG.version || 0)) {
        applyDynamicConfig(payload.config);
        console.log(\`🔄 קונפיגורציית נועה עודכנה מהענן לגרסה v\${LIVE_CONFIG.version}\`);
      }
      return true;
    }
  } catch (err) {
    console.warn('⚠️ סנכרון קונפיגורציה מהענן דולג:', err.message);
  }
  return false;
}

function getOwnerPhone() {
  return onlyDigits(process.env.OWNER_PHONE || LIVE_CONFIG.ownerPhone || '972508861080');
}

function getOwnerJid() {
  return getOwnerPhone() + '@c.us';
}

function getDispatchGroupId() {
  return process.env.DISPATCH_GROUP_ID || LIVE_CONFIG.dispatchGroupId || '120363428842730390@g.us';
}

function nowIL() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jerusalem',
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short'
  }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  const h = String(+p.hour % 24).padStart(2, '0');
  return {
    date: \`\${p.year}-\${p.month}-\${p.day}\`,
    hm: \`\${h}:\${p.minute}\`,
    min: +h * 60 + +p.minute,
    dow: { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[p.weekday]
  };
}
const fmtILDate = (n) => n.date.split('-').reverse().join('.');
const hm2min = (s) => +String(s).slice(0, 2) * 60 + +String(s).slice(3, 5);
const taskDueToday = (t, n) => (t.dow != null ? t.dow === n.dow : t.dueDate === n.date);

function startNoaTasksEngine() {
  setInterval(() => {
    const n = nowIL();
    for (const t of noaTasks) {
      if (t.status !== 'active' || !t.dueTime || !taskDueToday(t, n) || t.lastRemindedDate === n.date) continue;
      const at = hm2min(t.dueTime);
      if (n.min >= at - (t.leadMin ?? 15) && n.min <= at + 120) {
        t.lastRemindedDate = n.date;
        saveNoaTasks();
        sendAsNoa(getOwnerJid(), \`⏰ \${t.kind === 'private' ? '🔒' : '💼'} \${t.title} ב-\${t.dueTime}\`).catch(() => {});
      }
    }
  }, 60 * 1000);
  console.log(\`🗂️ מנוע משימות פעיל | משימות: \${noaTasks.length} | מצב טיוטה: \${Boolean(LIVE_CONFIG.draftMode)}\`);
}

const customerSessionState = new Map();
const SESSION_TTL_MS = 30 * 60 * 1000;
function getCustomerStage(chatId) {
  const rec = customerSessionState.get(chatId);
  if (!rec || Date.now() - rec.updatedAt > SESSION_TTL_MS) {
    customerSessionState.delete(chatId);
    return null;
  }
  return rec.stage;
}
function setCustomerStage(chatId, stage) {
  customerSessionState.set(chatId, { stage, updatedAt: Date.now() });
}

function normPhoneForApi(p) {
  const d = String(p || '').replace(/\\D/g, '');
  if (d.startsWith('972')) return d;
  if (d.startsWith('0')) return '972' + d.slice(1);
  if (d.length === 9) return '972' + d;
  return d;
}

const recentOutgoingTexts = new Set();
function registerNoaOutgoingMessage(text) {
  if (!text) return;
  const sig = String(text).slice(0, 60);
  recentOutgoingTexts.add(sig);
  setTimeout(() => recentOutgoingTexts.delete(sig), 15000);
}

async function sendAsNoa(jid, text, originalMsg = null) {
  if (String(jid || '').includes('@g.us')) {
    console.log('🔇 [חסימת קבוצה הרמטית]: נמנע מענה בקבוצה ' + jid);
    return null;
  }
  if (isHarelBlocked(jid)) {
    console.log('🛑 [חסימת הראל]: נמנע מענה להראל');
    return null;
  }
  registerNoaOutgoingMessage(text);
  if (!clientNoa) throw new Error('אין מופע WhatsApp מחובר');

  try {
    const sent = await clientNoa.sendMessage(jid, text, { sendSeen: false });
    console.log('✅ [נשלח מענה] אל ' + jid + ': "' + String(text).slice(0, 60).replace(/\\n/g, ' ') + '"');
    return sent;
  } catch (err1) {
    console.warn('⚠️ sendMessage({sendSeen:false}) נכשל עבור ' + jid + ':', err1.message);
    if (originalMsg && typeof originalMsg.reply === 'function') {
      try {
        const replied = await originalMsg.reply(text);
        console.log('✅ [נשלח מענה דרך reply] אל ' + jid);
        return replied;
      } catch (err2) {
        console.warn('⚠️ msg.reply נכשל עבור ' + jid + ':', err2.message);
      }
    }
    const retried = await clientNoa.sendMessage(jid, text);
    console.log('✅ [נשלח מענה בחלופה רגילה] אל ' + jid);
    return retried;
  }
}

async function sendMenuWithImage(jid, profile, originalMsg = null) {
  const menuText = buildDesignedMenuText(profile);
  if (String(jid || '').includes('@g.us')) return null;
  if (isHarelBlocked(jid)) return null;

  try {
    const media = await loadMenuMedia();
    if (media && clientNoa) {
      registerNoaOutgoingMessage(menuText);
      const sent = await clientNoa.sendMessage(jid, media, { caption: menuText, sendSeen: false });
      console.log('✅ [נשלח תפריט עם תמונה] אל ' + jid);
      return sent;
    }
  } catch (err) {
    console.warn('⚠️ שליחת תמונת תפריט נכשלה, שולח טקסט תפריט רגיל:', err.message);
  }

  return sendAsNoa(jid, menuText, originalMsg);
}

async function notifyRami(text) {
  const target = getOwnerJid() || '972508860896@c.us';
  return sendAsNoa(target, text);
}

async function broadcastToDispatchGroup(text) {
  const groupId = getDispatchGroupId();
  if (!groupId || !clientNoa) return null;
  return clientNoa.sendMessage(groupId, text, { sendSeen: false });
}

function formatLogisticsProductRowCanvas(prod) {
  const p = enrichLogisticsProductRow(prod);
  const bullets = [
    \`🔢 *מק"ט:* \${p.sku || 'לא צוין'}\`,
    \`📦 *שם מוצר:* \${p.name || 'לא צוין'}\`,
    \`📏 *יחידה:* \${p.unit} | *אריזה:* \${p.pkg || 'תקני'}\`,
    p.weightTon !== '' ? \`⚖️ *משקל:* \${p.weightTon} טון\` : null,
    p.keywords.length ? \`💬 *מילות מפתח:* \${p.keywords.slice(0, 6).join(', ')}\` : null,
    p.rules ? \`📝 *כללי לוגיסטיקה:* \${p.rules}\` : null,
    p.youtubeUrl ? \`🎬 *סרטון יוטיוב:* \${p.youtubeUrl}\` : null
  ].filter(Boolean);

  return formatNoaWhatsAppReply({
    headline: \`מילון_לוגסטי · \${p.name || p.sku}\`,
    bullets,
    question: 'האם להוסיף את המוצר להזמנה או לחפש מוצר נוסף?'
  });
}

// ==============================================================================
// מוח מרכזי: זיקית, כלים ולולאת Gemini / Claude
// ==============================================================================
const chameleonState = new Map();

function isChameleonSimulator(phone) {
  return phoneInList(phone, getChameleonSimPhones());
}

function handleChameleonControl(phone, text) {
  const roles = getChameleonRolesMap();
  const t = String(text || '').trim();
  const m = t.match(/^(?:זיקית|תפקיד)\\s+(\\S+)$/);
  if (m) {
    const role = roles[m[1]];
    if (!role) return \`🦎 תפקידים זמינים: \${Object.keys(roles).join(' | ')}\\nדוגמה: זיקית חבר\`;
    chameleonState.set(onlyDigits(phone), role);
    if (role === 'PERSONAL_FRIENDS') {
      return '🤝 עברתי למצב *חבר* אצל נועה (PERSONAL_FRIENDS) — שיחה פתוחה, חמה וישירה בלי טקסיות.\\nלחזרה: איפוס זיקית';
    }
    return \`🦎 עברתי למצב בדיקה: *\${m[1]}* (\${role}). לחזרה: איפוס זיקית\`;
  }
  if (/^(איפוס זיקית|זיקית איפוס)$/.test(t)) {
    chameleonState.delete(onlyDigits(phone));
    return '🦎 אופסה. חזרתי לזיהוי הרגיל של המספר.';
  }
  if (/^מצב זיקית$/.test(t)) {
    return \`🦎 מצב נוכחי: \${chameleonState.get(onlyDigits(phone)) || 'ללא (זיהוי רגיל)'}\`;
  }
  return null;
}

function applyChameleonProfile(phone, profile) {
  const role = chameleonState.get(onlyDigits(phone));
  if (!role) return profile;
  if (role === 'NEW') return { found: false, status: 'chameleon' };
  if (role === 'PERSONAL_FRIENDS') {
    return {
      ...(profile || {}),
      found: true,
      tier: 'PERSONAL_FRIENDS',
      isFriend: true,
      firstName: 'חבר',
      customerName: 'חבר של ראמי',
      toneRules: 'מצב חבר אצל נועה: דבר בחום, בגובה העיניים, קצר ולעניין, בלי סרבול של תפריט לקוחות.'
    };
  }
  return {
    ...(profile || {}),
    found: true,
    tier: role,
    firstName: 'בדיקה',
    customerName: \`זיקית (\${role})\`,
    isManagement: role === 'VERED'
  };
}

function isFriendContact(phone, profile) {
  const d = onlyDigits(phone);
  if (chameleonState.get(d) === 'PERSONAL_FRIENDS') return true;
  if (profile && (profile.isFriend || profile.tier === 'PERSONAL_FRIENDS' || String(profile.category || '').includes('חבר'))) {
    return true;
  }
  const fList = Array.isArray(agentState.friendsList) ? agentState.friendsList : [];
  return fList.some((f) => onlyDigits(f.phone) && d.endsWith(onlyDigits(f.phone).slice(-9)));
}

const RAW_GEMINI_KEYS = Array.from(new Set((process.env.GEMINI_API_KEY || '').split(',').map((k) => k.trim()).filter(Boolean)));
const GEMINI_API_KEY = RAW_GEMINI_KEYS[0] || '';
const GEMINI_BACKUP_KEY = RAW_GEMINI_KEYS[1] || '';
const brainHistories = new Map();
const injectedOrderKeys = new Map();

function activeBrainProvider() {
  return String(process.env.BRAIN_PROVIDER || LIVE_CONFIG.brainProvider || 'gemini').toLowerCase();
}

function brainAvailable() {
  if (activeBrainProvider() === 'claude') return !!process.env.ANTHROPIC_API_KEY;
  return RAW_GEMINI_KEYS.length > 0;
}

async function runBrainTool(name, input, ctx) {
  const { toolsets } = getBrainToolsRegistry();
  if (!(toolsets[ctx.circle] || []).includes(name)) return { ok: false, error: 'not_allowed' };
  try {
    switch (name) {
      case 'find_customer':
        return await callSabanBackend('find_customer', { phone: ctx.phone, sender_phone: ctx.phone });
      case 'get_orders':
        return await callSabanBackend('get_orders', { phone: ctx.phone });
      case 'lookup_logistics_product': {
        const rows = await fetchLogisticsCatalogRows(input.query || '');
        return {
          ok: true,
          count: rows.length,
          products: rows.slice(0, 5),
          canvas: rows.length ? formatLogisticsProductRowCanvas(rows[0]) : 'לא נמצא מוצר תואם במילון_לוגסטי'
        };
      }
      case 'inject_order_to_sheet': {
        const key = nodeCrypto
          .createHash('sha256')
          .update([ctx.phone, input.itemsText, input.address, input.requestedTime].join('|'))
          .digest('hex')
          .slice(0, 24);
        if (!injectedOrderKeys.has(ctx.phone)) injectedOrderKeys.set(ctx.phone, new Set());
        const seen = injectedOrderKeys.get(ctx.phone);
        if (seen.has(key)) return { ok: true, duplicate: true, note: 'כבר נרשמה, אין לרשום שוב' };
        const res = await callSabanBackend('injectOrder', {
          status: 'ממתין לאישור ראמי',
          senderName: input.customerName,
          senderPhone: ctx.phone,
          address: input.address,
          itemsText: \`\${input.itemsText} | פריקה: \${input.unloadingType} | מועד מבוקש: \${input.requestedTime}\`,
          warehouse: 'סניף 4 החרש 10 הוד השרון'
        });
        if (!res || !res.ok) return { ok: false, error: 'sheet_failed' };
        seen.add(key);
        broadcastToDispatchGroup(
          \`🚨 כרטיס הזמנה חדש לסידור 🚨\\n\\n• לקוח: \${input.customerName} (📞 \${ctx.phone})\\n• יעד: \${input.address}\\n• פריטים: \${input.itemsText}\\n• פריקה מבוקשת: \${input.unloadingType}\\n• מועד מבוקש: \${input.requestedTime}\`
        ).catch(() => {});
        return { ok: true };
      }
      case 'handoff_to_human': {
        const tag = input.privateForRami ? '🔒 אישי' : '🤝 פנייה';
        await notifyRami(\`\${tag} לראמי\\n\\n• מי: \${ctx.contactName || 'לא ידוע'} (📞 \${ctx.phone})\\n• סיבה: \${input.reason}\\n• תמצית: \${input.summary}\`);
        return { ok: true };
      }
      case 'create_task': {
        const t = {
          id: nodeCrypto.randomBytes(3).toString('hex'),
          status: 'active',
          kind: input.kind,
          title: input.title,
          dueDate: input.dueDate,
          dow: input.recurringDow,
          dueTime: input.dueTime,
          place: input.place,
          notify: input.notify,
          children: input.children
        };
        noaTasks.push(t);
        saveNoaTasks();
        return { ok: true, id: t.id };
      }
      case 'list_tasks': {
        const k = input.kind && input.kind !== 'all' ? input.kind : null;
        return {
          ok: true,
          tasks: noaTasks
            .filter((t) => t.status === 'active' && (!k || t.kind === k))
            .map(({ id, kind, title, dueDate, dow, dueTime, place }) => ({ id, kind, title, dueDate, dow, dueTime, place }))
        };
      }
      case 'complete_task': {
        const t = noaTasks.find((x) => x.id === input.id);
        if (!t) return { ok: false, error: 'not_found' };
        if (t.dow != null) t.lastDoneDate = nowIL().date;
        else t.status = 'done';
        saveNoaTasks();
        return { ok: true };
      }
      case 'get_ituran_pto':
        return await callSabanBackend('getIturanPto', { phone: ctx.phone, plate: input.plate });
      case 'get_sites':
        return await callSabanBackend('getSites', { phone: ctx.phone, customerNo: input.customerNo });
      default:
        return { ok: false, error: 'unknown_tool' };
    }
  } catch (e) {
    console.warn(\`⚠️ כלי \${name} נכשל:\`, e.message);
    return { ok: false, error: 'tool_failed' };
  }
}

function toGeminiSchema(s) {
  if (!s || typeof s !== 'object') return s;
  const out = { ...s, type: String(s.type || 'string').toUpperCase() };
  if (s.properties) {
    out.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, toGeminiSchema(v)]));
  }
  return out;
}
const toolSchema = (t) => ({ type: 'object', properties: t.props, required: t.required });

async function geminiLoop({ system, toolNames, history, userText, ctx }) {
  const { tools: registry } = getBrainToolsRegistry();
  const keys = RAW_GEMINI_KEYS.length ? RAW_GEMINI_KEYS : [GEMINI_API_KEY, GEMINI_BACKUP_KEY].filter(Boolean);
  const decls = toolNames.filter((n) => registry[n]).map((n) => ({
    name: n,
    description: registry[n].description,
    ...(Object.keys(registry[n].props).length ? { parameters: toGeminiSchema(toolSchema(registry[n])) } : {})
  }));
  const contents = history.map((h) => ({ role: h.role === 'assistant' ? 'model' : 'user', parts: [{ text: h.text }] }));
  contents.push({ role: 'user', parts: [{ text: userText }] });

  const model = LIVE_CONFIG.brainModel || 'gemini-2.5-flash';
  const temperature = Math.max(0, Math.min(1, Number(LIVE_CONFIG.temperaturePercent ?? 30) / 100));
  const maxRounds = Number(LIVE_CONFIG.maxRounds || 6);

  for (let round = 0; round < maxRounds; round++) {
    let data = null;
    for (const key of keys) {
      for (let retry = 0; retry < 2; retry++) {
        const res = await fetch(\`https://generativelanguage.googleapis.com/v1beta/models/\${encodeURIComponent(model)}:generateContent?key=\${key}\`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(15000),
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents,
            ...(decls.length ? { tools: [{ functionDeclarations: decls }] } : {}),
            generationConfig: { temperature, maxOutputTokens: 900 }
          })
        });
        if (res.ok) {
          data = await res.json();
          break;
        }
        const errBody = await res.text().catch(() => '');
        console.warn('❌ Gemini brain HTTP', res.status, errBody.slice(0, 240));
        if (res.status === 429 && retry === 0) {
          await new Promise((r) => setTimeout(r, 900));
          continue;
        }
        break;
      }
      if (data) break;
    }
    if (!data) return null;
    const parts = data.candidates?.[0]?.content?.parts || [];
    const calls = parts.filter((p) => p.functionCall);
    if (!calls.length) return parts.map((p) => p.text || '').join('').trim() || null;
    contents.push({ role: 'model', parts });
    const responses = [];
    for (const p of calls) {
      const result = await runBrainTool(p.functionCall.name, p.functionCall.args || {}, ctx);
      responses.push({ functionResponse: { name: p.functionCall.name, response: { result } } });
    }
    contents.push({ role: 'user', parts: responses });
  }
  return null;
}

async function claudeLoop({ system, toolNames, history, userText, ctx }) {
  const { tools: registry } = getBrainToolsRegistry();
  const tools = toolNames.filter((n) => registry[n]).map((n) => ({
    name: n,
    description: registry[n].description,
    input_schema: toolSchema(registry[n])
  }));
  const msgs = history.map((h) => ({ role: h.role, content: h.text }));
  msgs.push({ role: 'user', content: userText });
  const model = process.env.CLAUDE_MODEL || LIVE_CONFIG.brainModel || 'claude-sonnet-5-5';
  const maxRounds = Number(LIVE_CONFIG.maxRounds || 6);

  for (let round = 0; round < maxRounds; round++) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json'
      },
      body: JSON.stringify({ model, max_tokens: 1000, system, ...(tools.length ? { tools } : {}), messages: msgs })
    });
    if (!res.ok) return null;
    const data = await res.json();
    msgs.push({ role: 'assistant', content: data.content });
    if (data.stop_reason !== 'tool_use') {
      return data.content.filter((b) => b.type === 'text').map((b) => b.text).join('\\n').trim() || null;
    }
    const results = [];
    for (const b of data.content.filter((x) => x.type === 'tool_use')) {
      results.push({ type: 'tool_result', tool_use_id: b.id, content: JSON.stringify(await runBrainTool(b.name, b.input || {}, ctx)) });
    }
    msgs.push({ role: 'user', content: results });
  }
  return null;
}

async function runBrainLoop({ system, circle, historyKey, userText, ctx }) {
  const { toolsets } = getBrainToolsRegistry();
  const maxHistory = Number(LIVE_CONFIG.maxHistory || 16);
  const hist = brainHistories.get(historyKey) || [];
  const args = { system, toolNames: toolsets[circle] || [], history: hist.slice(-maxHistory), userText, ctx: { ...ctx, circle } };
  const reply = activeBrainProvider() === 'claude' ? await claudeLoop(args) : await geminiLoop(args);
  if (reply) {
    hist.push({ role: 'user', text: userText }, { role: 'assistant', text: reply });
    brainHistories.set(historyKey, hist.slice(-maxHistory));
  }
  return reply;
}

function brainRuntimeBlock() {
  const n = nowIL();
  return [
    '--- הנחיות הרצה (מהשרת) ---',
    \`- עכשיו: יום \${NOA_DAYS[n.dow]} \${fmtILDate(n)} \${n.hm} (שעון ישראל).\`,
    LIVE_CONFIG.runtimeRules || ''
  ].filter(Boolean).join('\\n');
}

async function runNoaAutonomousBrain(text, profile, phone, chatId) {
  const p = profile || {};
  const system = [
    LIVE_CONFIG.systemPrompt || 'את נועה, הסדרנית הדיגיטלית של ח. סבן חומרי בניין (1994) בהוד השרון, בניהולו של ראמי מסארווה.',
    '',
    brainRuntimeBlock(),
    '',
    '--- פרופיל לקוח ---',
    JSON.stringify({
      phone,
      found: p.found,
      firstName: p.firstName,
      customerName: p.customerName,
      customerNo: p.customerNo,
      tier: p.tier,
      isFriend: !!p.isFriend,
      toneRules: p.toneRules || '',
      lastAddress: p.lastAddress || ''
    })
  ].join('\\n');

  return runBrainLoop({
    system,
    circle: 'customer',
    historyKey: 'c:' + chatId,
    userText: text,
    ctx: { phone, contactName: p.customerName || p.firstName || '' }
  });
}

// ==============================================================================
// טיפול בהודעות לקוחות ופקודות שליטה של ראמי
// ==============================================================================
async function resolveSenderPhone(msg) {
  const rawFrom = String(msg?.from || '');
  if (rawFrom.endsWith('@lid')) {
    try {
      const contact = await Promise.race([
        msg.getContact(),
        new Promise((resolve) => setTimeout(() => resolve(null), 2500))
      ]);
      if (contact?.number) {
        return normPhoneForApi(contact.number);
      }
      if (contact?.id?.user && String(contact.id.server) === 'c.us') {
        return normPhoneForApi(contact.id.user);
      }
    } catch (_) {}
  }
  return normPhoneForApi(rawFrom.replace(/@(c\\.us|lid|g\\.us)/g, ''));
}

async function handleCustomerAgentMessage(msg) {
  if (String(msg.from || '').includes('@g.us') || msg.from === 'status@broadcast') return;
  if (agentState.allMuted) {
    console.log('⏭️ [דולג - מושתק] allMuted=true | מאת: ' + msg.from);
    return;
  }

  const phone = await resolveSenderPhone(msg);
  const rawBody = String(msg.body || '').trim();
  const text = rawBody || (msg.hasMedia || (msg.type && msg.type !== 'chat') ? \`[הודעת \${msg.type || 'מדיה'} מהלקוח]\` : '');
  if (!text) {
    console.log('⏭️ [דולג - תוכן ריק] מאת: ' + msg.from);
    return;
  }

  if (isBotMenuOrSystemMessage(text)) {
    console.log('⏭️ [דולג - הודעת תפריט מערכת] מאת: ' + msg.from);
    return;
  }

  if (isChameleonSimulator(phone)) {
    const simReply = handleChameleonControl(phone, text);
    if (simReply) {
      await sendAsNoa(msg.from, simReply, msg);
      return;
    }
  }

  if (isHarelBlocked(phone) || isHarelBlocked(msg.from)) {
    console.log('🛑 [דולג - חסימת הראל] ' + phone);
    notifyRami(\`👑 *הודעה מהראל [נחסם מענה אוטומטי]:*\\n"\${text}"\`).catch(() => {});
    return;
  }

  if (isMomContact(phone)) {
    notifyRami(\`❤️ *הודעה מאמא (\${phone}):*\\n"\${text}"\`).catch(() => {});
  }

  let profile = await Promise.race([
    callSabanBackend('find_customer', { phone, sender_phone: phone }).catch(() => ({ found: false })),
    new Promise((resolve) => setTimeout(() => resolve({ found: false, timeout: true }), 5000))
  ]);
  profile = applyChameleonProfile(phone, profile);

  if (isFriendContact(phone, profile)) {
    profile = { ...profile, found: true, tier: 'PERSONAL_FRIENDS', isFriend: true };
  }

  if (String(profile.tier || '').toUpperCase() === 'HAREL') {
    console.log('🛑 [דולג - פרופיל HAREL] ' + phone);
    return;
  }

  const prodCmd = text.match(/^(?:מוצר|מילון\\s*לוגסטי|פרטי\\s*מוצר)\\s+(.+)$/i);
  if (prodCmd && prodCmd[1]) {
    const rows = await fetchLogisticsCatalogRows(prodCmd[1].trim());
    const reply = rows.length ? formatLogisticsProductRowCanvas(rows[0]) : 'לא נמצא מוצר תואם במילון_לוגסטי.';
    await sendAsNoa(msg.from, reply, msg);
    return;
  }

  const cleanMenuText = text
    .replace(/[!?.،,؛:״"'()\\[\\]{}👋🏗️✨🙏]+/g, ' ')
    .replace(/\\s+/g, ' ')
    .trim();
  const currentStage = getCustomerStage(msg.from);
  if (/^(0|תפריט|התחל|התחלה|חזור|חזרה|ראשי|שלום|היי|הי|אהלן|בוקר טוב|צהריים טובים|ערב טוב|סבן)$/i.test(cleanMenuText)) {
    setCustomerStage(msg.from, 'ROOT');
    await sendMenuWithImage(msg.from, profile, msg);
    return;
  }

  if (!currentStage || currentStage === 'ROOT') {
    const normalizedDigit = cleanMenuText.replace(/[1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣8️⃣9️⃣0️⃣]/g, (m) => m[0]).trim();
    const routes = LIVE_CONFIG.menuConfig?.routes || [];
    const matchedRoute = routes.find((r) => String(r.key || '').trim() === normalizedDigit);
    if (matchedRoute) {
      setCustomerStage(msg.from, matchedRoute.stage || \`STAGE_\${matchedRoute.key}\`);
      await sendAsNoa(msg.from, matchedRoute.autoReply || matchedRoute.label, msg);
      return;
    }
  }

  if (brainAvailable()) {
    const stagePrefix = currentStage && currentStage !== 'ROOT' ? \`[מסלול פעיל: \${currentStage}] \` : '';
    const reply = await runNoaAutonomousBrain(stagePrefix + text, profile, phone, msg.from);
    if (reply) {
      await sendAsNoa(msg.from, reply, msg);
      return;
    }
    console.warn('⚠️ מוח AI לא החזיר תשובה עבור ' + phone + ' — שולח מענה חלופי');
  } else {
    console.warn('ℹ️ מוח AI לא זמין (חסר GEMINI_API_KEY / ANTHROPIC_API_KEY) — שולח תפריט ראשי');
  }

  if (currentStage && currentStage !== 'ROOT') {
    await sendAsNoa(
      msg.from,
      'קיבלתי את הפנייה שלך ✅ הפרטים הועברו לטיפול הצוות.\\n(לפתיחת התפריט הראשי השב *0*)',
      msg
    );
    return;
  }

  setCustomerStage(msg.from, 'ROOT');
  await sendMenuWithImage(msg.from, profile, msg);
}

function isRamiSender(msg) {
  if (!msg) return false;
  if (msg.fromMe) return true;
  const fromClean = onlyDigits(msg.from);
  const authorClean = onlyDigits(msg.author);
  return getRamiPhones().some((target) => {
    if (!target) return false;
    if (fromClean === target || authorClean === target) return true;
    if (target.length >= 9) {
      const suf = target.slice(-9);
      return fromClean.endsWith(suf) || authorClean.endsWith(suf);
    }
    return false;
  });
}

function isRamiCommand(bodyText) {
  if (!bodyText || typeof bodyText !== 'string') return false;
  const norm = bodyText.trim().toLowerCase().replace(/[,;?!.״"']+/g, ' ').replace(/\\s+/g, ' ').trim();
  return (
    norm.startsWith('מוצר ') ||
    norm.startsWith('חבר ') ||
    norm.includes('השתקה') ||
    norm.includes('ביטול השתקה') ||
    norm.includes('בוצע') ||
    norm.includes('מסלול') ||
    norm.includes('סרקי מייל') ||
    norm.startsWith('נועה') ||
    norm === 'מצב' ||
    norm === 'סטטוס'
  );
}

async function handleRamiControlCommand(msg) {
  const textTrimmed = String(msg.body || '').trim();
  const textNorm = textTrimmed.toLowerCase().replace(/[,;?!.״"']+/g, ' ').replace(/\\s+/g, ' ').trim();
  const replyTarget = (txt) => sendAsNoa(msg.from || getOwnerJid(), txt);

  const prodMatch = textTrimmed.match(/^(?:מוצר|מילון\\s*לוגסטי|פרטי\\s*מוצר)\\s+(.+)$/i);
  if (prodMatch && prodMatch[1]) {
    const rows = await fetchLogisticsCatalogRows(prodMatch[1].trim());
    await replyTarget(rows.length ? formatLogisticsProductRowCanvas(rows[0]) : 'לא נמצא מוצר תואם במילון_לוגסטי.');
    return true;
  }

  if (textNorm.includes('השתקה') && !textNorm.includes('ביטול')) {
    agentState.commandMode = 'manual_off';
    agentState.allMuted = true;
    saveAgentState();
    await replyTarget('נועה במצב השתקה מלא (סדרנית צל שקטה). בקבוצות שקט מוחלט.');
    return true;
  }

  if (textNorm.includes('ביטול השתקה') || textNorm.includes('חזרי לענות')) {
    agentState.commandMode = 'manual_on';
    agentState.allMuted = false;
    saveAgentState();
    await replyTarget('ההשתקה בוטלה עבור שיחות פרטיות. בקבוצות נשמר שקט מוחלט תמיד.');
    return true;
  }

  if (textNorm.startsWith('בוצע')) {
    agentState.harelTasks = [];
    saveAgentState();
    await replyTarget('✅ כל המשימות סומנו כבוצעו ונסגרו במערכת.');
    return true;
  }

  if (textNorm === 'מצב' || textNorm === 'סטטוס' || textNorm === 'נועה מצב') {
    const { tools } = getBrainToolsRegistry();
    await replyTarget(\`🫡 *סטטוס נועה AI (v\${LIVE_CONFIG.version}):*\\n• מצב פיקוד: \${agentState.commandMode} (\${LIVE_CONFIG.agentHours})\\n• מודל פעיל: \${activeBrainProvider()} / \${LIVE_CONFIG.brainModel}\\n• מפתחות Gemini זמינים: \${RAW_GEMINI_KEYS.length}\\n• כלים רשומים: \${Object.keys(tools).length}\`);
    return true;
  }

  if (brainAvailable()) {
    const reply = await runBrainLoop({
      system: 'את נועה, העוזרת האישית והמבצעית של ראמי מסארווה. עני בקצרה ודיוק.',
      circle: 'owner',
      historyKey: 'owner',
      userText: textTrimmed,
      ctx: { phone: getOwnerPhone(), contactName: 'ראמי' }
    });
    if (reply) {
      await replyTarget(reply);
      return true;
    }
  }

  await replyTarget('🫡 קיבלתי, ראמי. איך תרצה שאמשיך?');
  return true;
}

// ==============================================================================
// נתיבי Express ואתחול whatsapp-web.js
// ==============================================================================
const PORT = Number(process.env.BRIDGE_PORT || process.env.PORT || 3001);
const app = express();
app.use(cors());
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

let latestQrDataUrl = '';
let isNoaReady = false;
let clientNoa = null;

app.get('/health', (_req, res) => {
  const { tools } = getBrainToolsRegistry();
  res.json({
    ok: true,
    service: 'noa-server-2',
    configVersion: LIVE_CONFIG.version,
    isNoaReady,
    allMuted: Boolean(agentState.allMuted),
    commandMode: agentState.commandMode,
    brainProvider: activeBrainProvider(),
    brainModel: LIVE_CONFIG.brainModel,
    brainAvailable: brainAvailable(),
    menuImageSource: resolveMenuImageSource(),
    mediaPoolCount: getMediaPool().length,
    toolsCount: Object.keys(tools).length,
    geminiKeysCount: RAW_GEMINI_KEYS.length,
    gasEndpoint: gasConnectorInfo.gasExecUrl,
    workerEndpoint: gasConnectorInfo.workerProxyUrl
  });
});

app.post('/api/mute', (req, res) => {
  const nextMuted = Boolean(req.body?.allMuted);
  agentState.allMuted = nextMuted;
  if (req.body?.commandMode) {
    agentState.commandMode = String(req.body.commandMode);
  } else {
    agentState.commandMode = nextMuted ? 'manual_off' : 'manual_on';
  }
  saveAgentState();
  console.log(\`🔔 מצב השתקה עודכן ידנית: allMuted=\${agentState.allMuted} (\${agentState.commandMode})\`);
  res.json({ ok: true, allMuted: agentState.allMuted, commandMode: agentState.commandMode });
});

app.post('/api/reload-config', async (_req, res) => {
  const synced = await syncDynamicConfigFromCloud();
  res.json({ ok: true, synced, version: LIVE_CONFIG.version });
});

app.get('/api/catalog', async (req, res) => {
  const rows = await fetchLogisticsCatalogRows(String(req.query.q || ''));
  res.json({ ok: true, count: rows.length, rows });
});

app.get('/api/ituran', async (_req, res) => {
  const data = await callSabanBackend('getIturanPto', {});
  res.json({ ok: Boolean(data?.ok), trucks: TRUCK_SPECS, data });
});

app.post('/api/send', async (req, res) => {
  try {
    const { jid, text } = req.body || {};
    if (!jid || !text) return res.status(400).json({ ok: false, error: 'missing_jid_or_text' });
    if (String(jid).includes('@g.us') || isHarelBlocked(jid)) {
      return res.status(403).json({ ok: false, error: 'blocked_by_safety_policy' });
    }
    await sendAsNoa(jid, text);
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/qr', (_req, res) => {
  res.json({ ok: true, ready: isNoaReady, qrDataUrl: latestQrDataUrl });
});

const IGNORED_WA_MSG_TYPES = new Set([
  'e2e_notification',
  'notification_template',
  'protocol',
  'revoked',
  'call_log',
  'gp2',
  'ciphertext'
]);

function initWhatsAppClients() {
  clientNoa = new Client({
    authStrategy: new LocalAuth({ clientId: 'noa-saban-session' }),
    puppeteer: {
      headless: (process.env.HEADLESS || 'true') === 'true',
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
    }
  });

  clientNoa.on('qr', async (qr) => {
    qrcodeTerminal.generate(qr, { small: true });
    try {
      latestQrDataUrl = await QRCode.toDataURL(qr);
    } catch (_) {}
  });

  clientNoa.on('ready', () => {
    isNoaReady = true;
    console.log('✅ נועה AI מחוברת לוואטסאפ ומוכנה לעבודה!');
    startNoaTasksEngine();
  });

  clientNoa.on('disconnected', (reason) => {
    isNoaReady = false;
    console.warn('⚠️ חיבור WhatsApp נותק:', reason);
  });

  clientNoa.on('auth_failure', (msg) => {
    isNoaReady = false;
    console.error('❌ אימות WhatsApp נכשל:', msg);
  });

  clientNoa.on('message', async (msg) => {
    try {
      if (!msg) return;
      if (msg.from === 'status@broadcast' || IGNORED_WA_MSG_TYPES.has(String(msg.type || ''))) return;
      const bodyStr = String(msg.body || '').trim();
      if (!bodyStr && !msg.hasMedia && String(msg.type || 'chat') === 'chat') return;
      if (msg.fromMe && recentOutgoingTexts.has(bodyStr.slice(0, 60))) return;
      if (String(msg.from || '').includes('@g.us')) return;

      console.log(\`📩 [נכנסת] מ-\${msg.from} | סוג: \${msg.type || 'chat'} | "\${(bodyStr || '[מדיה]').slice(0, 70)}"\`);

      if (isHarelBlocked(msg.from) || isHarelBlocked(msg.author)) {
        console.log('🛑 [דולג - חסימת הראל] ' + msg.from);
        return;
      }
      if (bodyStr && isBotMenuOrSystemMessage(bodyStr)) {
        console.log('⏭️ [דולג - הודעת תפריט בוט] ' + msg.from);
        return;
      }

      if (isRamiSender(msg) && isRamiCommand(bodyStr)) {
        await handleRamiControlCommand(msg);
        return;
      }

      await handleCustomerAgentMessage(msg);
    } catch (err) {
      console.error('❌ שגיאה בטיפול בהודעה:', err.message);
    }
  });

  clientNoa.initialize().catch((err) => {
    console.error('❌ אתחול WhatsApp נכשל:', err.message);
  });
}

app.listen(PORT, '0.0.0.0', async () => {
  console.log(\`🚀 שרת נועה AI מאוחד פעיל על פורט \${PORT} (v\${LIVE_CONFIG.version})\`);
  await syncDynamicConfigFromCloud();
  setInterval(() => {
    void syncDynamicConfigFromCloud();
  }, 60 * 1000);

  if (process.env.DISABLE_WHATSAPP_BOOT !== 'true') {
    initWhatsAppClients();
  }
});
`;
}
