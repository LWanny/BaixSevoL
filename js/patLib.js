/* 字卡传信 · 拍一拍文案库
   TA 拍一拍你时的系统消息文案（localStorage 持久化，字卡库「拍一拍」分类里管理）。
   分「系统预设」（内置 3 条，不可删）与「自定义」（可增删）两池，TA 抽取时合并。 */

const PRESETS = ['TA 拍了拍你', 'TA 轻轻拍了拍你的头', 'TA 悄悄戳了戳你'];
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
  return l[Math.floor(Math.random() * l.length)] || 'TA 拍了拍你';
}
