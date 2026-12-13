/* 情绪字卡库 · 三类词库管理（整类全停/全启用 · 逐张启用停用） */

import { el } from '../util.js';
import { fullPage } from '../shell.js';
import { toast } from '../ui.js';
import { EMO_CLASSES, emoCfg, setEmoDisabled, setEmoClassAll, emoStats } from '../emotionCards.js';

export default async function pageEmoCards(view) {
  fullPage({ back: true, title: '情绪字卡库' });
  const wrap = el('div', { class: 'page' });
  render();
  view.appendChild(wrap);

  function render() {
    wrap.innerHTML = '';
    const stats = emoStats();
    wrap.appendChild(el('div', {
      class: 'hint', style: { margin: '0 2px 10px', lineHeight: '1.7' },
      text: `TA 回复气泡下方可能依次附带 情绪 → 心意 → 交流意图 三类字卡；点词切换启用/停用，TA 只会抽启用中的词。当前启用：${stats.map((s) => `${s.label} ${s.on}/${s.total}`).join(' · ')}`
    }));

    for (const cls of EMO_CLASSES) {
      const sec = el('div', { class: 'sec' });
      sec.appendChild(el('div', { class: 'sec-h' }, [
        el('div', { class: 'h', text: `${cls.label}类` }),
        el('span', { style: { flex: '1' } }),
        el('div', { class: 'a', text: '全停', onclick: () => { setEmoClassAll(cls.key, false); render(); toast(`${cls.label}类已全停`); } }),
        el('div', { class: 'a', text: '全启用', onclick: () => { setEmoClassAll(cls.key, true); render(); toast(`${cls.label}类已全启用`); } })
      ]));

      const box = el('div', { class: 'card', style: { padding: '12px 14px' } });
      const disabled = new Set(emoCfg().disabled[cls.key] || []);
      cls.groups.forEach((g, gi) => {
        box.appendChild(el('div', {
          style: { width: '100%', fontSize: '12px', color: '#999', margin: gi ? '12px 0 8px' : '2px 0 8px' },
          text: g.name
        }));
        const chips = el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px' } });
        g.words.forEach((w) => {
          const off = disabled.has(w);
          chips.appendChild(el('button', {
            class: 'emo-chip' + (off ? ' off' : ''), text: w,
            onclick: () => { setEmoDisabled(cls.key, w, !off); render(); }
          }));
        });
        box.appendChild(chips);
      });
      sec.appendChild(box);
      wrap.appendChild(sec);
    }
  }
}
