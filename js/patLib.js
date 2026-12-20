/* 字卡传信 · 拍一拍文案库
   拍一拍系统消息文案（localStorage 持久化，字卡库「拍一拍」分类里管理）。
   分「系统预设」与「自定义」两池，TA 抽取时合并；发送格式：符号 + 发起者名 + 动作内容 + 符号。
   文案占位符："t" = TA 的昵称，"u" = 我的昵称（发送时 fillNick 替换）。 */

const PRESETS = ['"t" 揉了揉 "u" 的头发', '"t" 轻轻戳了戳 "u"', '"t" 偷偷看了 "u" 一眼', '"t" 拍了拍 "u" 的头', '"t" 抱住了 "u"', '"t" 拍了拍自己'];
const OLD_KEY = 'zkcx.pat.v1';        // 旧版混合存法（预设+自定义一起）
const KEY = 'zkcx.pat.custom.v1';     // 新版只存自定义

let cache = null;

/** 自定义文案列表；旧版数据自动迁移（剔除与预设相同的条目） */
function customs() {
  if (cache) return cache;
  let saved = null;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (Array.isArray(raw)) saved = raw.filter((x) => typeof x === 'string' && x.trim());
  } catch { /* 损坏则忽略 */ }
  if (!saved) {
    try {
      const old = JSON.parse(localStorage.getItem(OLD_KEY) || 'null');
      if (Array.isArray(old)) {
        saved = old.filter((x) => typeof x === 'string' && x.trim() && !PRESETS.includes(x));
        if (saved.length) { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* ignore */ } }
      }
    } catch { /* ignore */ }
  }
  cache = saved || [];
  return cache;
}

function saveCustoms(list) {
  cache = (list || []).filter((x) => typeof x === 'string' && x.trim());
  try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* ignore */ }
  return cache;
}

export function addPat(text) {
  const t = String(text || '').trim();
  if (!t) return;
  const l = customs();
  if (!l.includes(t)) saveCustoms(l.concat([t]));
}
export function removePat(text) { saveCustoms(customs().filter((x) => x !== text)); }
export function patPresets() { return [...PRESETS]; }
export function patCustoms() { return [...customs()]; }

/** 全部文案（预设 + 自定义） */
export function patList() { return [...PRESETS, ...customs()]; }

/** TA 拍一拍时随机抽一条 */
export function pickPat() {
  const l = patList();
  return l[Math.floor(Math.random() * l.length)] || PRESETS[0];
}

/* ================= 包裹符号（前后各一个，如 ♡ ☆ ✧） ================= */

const SYM_PRESETS = ['♡', '☆', '✧', '·', '〜', '✳', '✦'];
const SYM_CUSTOM_KEY = 'zkcx.pat.syms.v1';
const SYM_SEL_KEY = 'zkcx.pat.sym.sel.v1';

let symCache = null;
let symSelCache;

export function patSymPresets() { return [...SYM_PRESETS]; }
export function patSymCustoms() {
  if (symCache) return symCache;
  let saved = null;
  try {
    const raw = JSON.parse(localStorage.getItem(SYM_CUSTOM_KEY) || 'null');
    if (Array.isArray(raw)) saved = raw.filter((x) => typeof x === 'string' && x.trim());
  } catch { /* ignore */ }
  symCache = saved || [];
  return symCache;
}
export function addPatSym(sym) {
  const s = String(sym || '').trim();
  if (!s) return;
  const l = patSymCustoms();
  if (!l.includes(s)) {
    symCache = l.concat([s]);
    try { localStorage.setItem(SYM_CUSTOM_KEY, JSON.stringify(symCache)); } catch { /* ignore */ }
  }
  setPatSymSel(s);
}
export function patSyms() { return [...SYM_PRESETS, ...patSymCustoms()]; }
export function getPatSymSel() {
  if (symSelCache !== undefined) return symSelCache;
  try { symSelCache = localStorage.getItem(SYM_SEL_KEY) || SYM_PRESETS[0]; } catch { symSelCache = SYM_PRESETS[0]; }
  return symSelCache;
}
export function setPatSymSel(sym) {
  symSelCache = sym || SYM_PRESETS[0];
  try { localStorage.setItem(SYM_SEL_KEY, symSelCache); } catch { /* ignore */ }
}

/** 拍一拍最终显示文案：符号 + 正文（占位符已替换） + 符号 */
export function formatPat(text) {
  const sym = getPatSymSel();
  return `${sym} ${text} ${sym}`;
}

/* ================= 我的拍一拍（我拍 TA 用的文案） =================
   「更多 → 拍一拍」面板里点击直接发送；也可以选一条，双击 TA 头像就发选中的那条。
   文案里的 "t"/"u" 发送时替换成 TA / 我的昵称。 */

const ME_KEY = 'zkcx.pat.me.v1';
const ME_SEL_KEY = 'zkcx.pat.me.sel.v1';
const ME_PRESETS = ['"u" 揉了揉 "t" 的头发', '"u" 轻轻戳了戳 "t"', '"u" 偷偷看了 "t" 一眼', '"u" 拍了拍 "t" 的头', '"u" 抱住了 "t"'];

let meCache = null;
let meSel = null;

export function mePatPresets() { return [...ME_PRESETS]; }
export function mePatCustoms() {
  if (meCache) return meCache;
  let saved = null;
  try {
    const raw = JSON.parse(localStorage.getItem(ME_KEY) || 'null');
    if (Array.isArray(raw)) saved = raw.filter((x) => typeof x === 'string' && x.trim());
  } catch { /* ignore */ }
  meCache = saved || [];
  return meCache;
}
export function addMePat(text) {
  const t = String(text || '').trim();
  if (!t) return;
  const l = mePatCustoms();
  if (!l.includes(t)) {
    meCache = l.concat([t]);
    try { localStorage.setItem(ME_KEY, JSON.stringify(meCache)); } catch { /* ignore */ }
  }
}
export function removeMePat(text) {
  meCache = mePatCustoms().filter((x) => x !== text);
  try { localStorage.setItem(ME_KEY, JSON.stringify(meCache)); } catch { /* ignore */ }
}
export function mePatList() { return [...ME_PRESETS, ...mePatCustoms()]; }

/** 我当前选中的拍一拍（null = 用默认「你拍了拍 TA」） */
export function getMePatSel() {
  if (meSel !== null) return meSel;
  try { meSel = localStorage.getItem(ME_SEL_KEY) || null; } catch { meSel = null; }
  return meSel;
}
export function setMePatSel(t) {
  meSel = t || null;
  try {
    if (meSel) localStorage.setItem(ME_SEL_KEY, meSel);
    else localStorage.removeItem(ME_SEL_KEY);
  } catch { /* ignore */ }
}
