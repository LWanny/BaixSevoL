/* 字卡传信 · 拍一拍文案库
   TA 拍一拍你时的系统消息文案（localStorage 持久化，字卡库「拍一拍」分类里管理）。
   库被清空时回落到内置默认文案。 */

const KEY = 'zkcx.pat.v1';
const DEFAULTS = ['TA 拍了拍你', 'TA 轻轻拍了拍你的头', 'TA 悄悄戳了戳你'];

let cache = null;

/** 文案列表（至少一条；空库回落内置默认） */
export function patList() {
  if (cache && cache.length) return cache;
  let saved = null;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (Array.isArray(raw)) saved = raw.filter((x) => typeof x === 'string' && x.trim());
  } catch { /* 损坏则用默认 */ }
  cache = (saved && saved.length) ? saved : [...DEFAULTS];
  return cache;
}

/** 保存文案列表（自动去空；全部清空则回落内置默认） */
export function savePats(list) {
  const clean = (list || []).filter((x) => typeof x === 'string' && x.trim());
  cache = clean.length ? clean : [...DEFAULTS];
  try { localStorage.setItem(KEY, JSON.stringify(clean)); } catch { /* ignore */ }
  return cache;
}

/** TA 拍一拍时随机抽一条 */
export function pickPat() {
  const l = patList();
  return l[Math.floor(Math.random() * l.length)] || 'TA 拍了拍你';
}
