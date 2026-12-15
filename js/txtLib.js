/* 字卡传信 · 自定义文本库（通用工厂）
   「颜文字 / emoji」分类里用户自己添加的条目，localStorage 持久化。
   TA 抽取时与系统预设合并成池（见 engine.js randomKaomoji / injectEmoji）。 */

function lib(key) {
  let cache = null;
  const load = () => {
    if (cache) return cache;
    try {
      const raw = JSON.parse(localStorage.getItem(key) || '[]');
      cache = Array.isArray(raw) ? raw.filter((x) => typeof x === 'string' && x.trim()) : [];
    } catch { cache = []; }
    return cache;
  };
  return {
    list: load,
    save: (l) => {
      cache = (l || []).filter((x) => typeof x === 'string' && x.trim());
      try { localStorage.setItem(key, JSON.stringify(cache)); } catch { /* ignore */ }
      return cache;
    }
  };
}

export const kaomojiCustom = lib('zkcx.kaomoji.custom.v1');
export const emojiCustom = lib('zkcx.emoji.custom.v1');

/* 「我的表情库」里我自己的颜文字/emoji：独立于字卡库，默认为空 */
export const meKaomoji = lib('zkcx.meKaomoji.v1');
export const meEmoji = lib('zkcx.meEmoji.v1');
