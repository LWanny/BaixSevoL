/* 留言箱
   免打扰时段 / 夜间免打扰 / 我没上线时，TA 写进来的话都在这里（scheduler 自动分流）。
   - 顶部统计：我不在线的时间 + 这段时间 TA 留言条数
   - 消息按时间分段（间隔超 30 分钟算新时段），每段可折叠展开
   - 「管理」进入多选模式：批量删除所选 / 全选 */

import { el } from '../util.js';
import { iconImg } from '../icons.js';
import { normalPage } from '../shell.js';
import { all, bulkPut, bulkDel, kvGet } from '../store.js';
import { mediaURL } from '../media.js';
import { state, roleAvatarSrc } from '../state.js';
import { confirmBox, toast } from '../ui.js';

let view = null;

export default async function pageMsgbox(v) {
  view = v;
  normalPage('msgbox', { back: true, title: '留言箱', sub: 'TA 留给我的话' });

  const taAv = await roleAvatarSrc();
  const taName = state.role.name || 'TA';

  let messages = (await all('messages')).filter((m) => m.box && !m.deleted).sort((a, b) => a.ts - b.ts);

  /* 打开即视为已读 */
  const unread = messages.filter((m) => !m.read);
  if (unread.length) {
    unread.forEach((m) => { m.read = true; });
    await bulkPut('messages', unread).catch(() => {});
  }

  /* 离线统计：上次离开时刻 → 现在 */
  const lastTs = Number(await kvGet('lastVisitTs', 0)) || 0;
  const awayMs = lastTs ? Math.max(0, Date.now() - lastTs) : 0;
  const newCount = lastTs ? messages.filter((m) => m.ts > lastTs).length : messages.length;
  const awayText = fmtAway(awayMs);

  const wrap = el('div', { class: 'page' });

  /* 统计卡 */
  wrap.appendChild(el('div', { class: 'card', style: { textAlign: 'center', padding: '16px 14px' } }, [
    el('div', { style: { fontSize: '14.5px', fontWeight: '600' } },
      [awayMs > 60000
        ? document.createTextNode(`你不在的 ${awayText} 里，${taName}给你留了 ${newCount} 条消息`)
        : document.createTextNode(messages.length ? `${taName}一共给你留了 ${messages.length} 条消息` : `${taName}还没有留言`)]),
    el('div', { class: 'tiny muted', style: { marginTop: '5px' } },
      [document.createTextNode('免打扰时段、夜间免打扰和你没上线的时候，TA 的话都会放进这里，不会有通知打扰你。')])
  ]));

  /* 空态 */
  if (!messages.length) {
    wrap.appendChild(el('div', { class: 'card', style: { textAlign: 'center', padding: '26px 14px', color: 'var(--txt-mute,#9aa1ab)' } }, [
      el('div', { text: '留言箱还是空的' }),
      el('div', { class: 'tiny muted', style: { marginTop: '6px' } }, [document.createTextNode(`开一会「消息免打扰」或把页面切到后台，${taName}就会在这里给你留言。`)])
    ]));
    view.appendChild(wrap);
    return;
  }

  /* 分段：间隔超过 30 分钟算一个新时段 */
  const segments = [];
  let cur = null;
  for (const m of messages) {
    if (!cur || m.ts - cur.endTs > 30 * 60 * 1000) {
      cur = { startTs: m.ts, endTs: m.ts, items: [m], open: true };
      segments.push(cur);
    } else {
      cur.endTs = m.ts;
      cur.items.push(m);
    }
  }

  const manageBtn = el('button', { class: 'btn sm', style: { marginTop: '2px' } }, ['管理']);
  wrap.appendChild(el('div', { class: 'row', style: { justifyContent: 'flex-end', margin: '4px 2px 0' } }, [manageBtn]));

  const listWrap = el('div', { class: 'mb-list' });
  wrap.appendChild(listWrap);

  /* 多选模式状态 */
  let manageMode = false;
  const picked = new Set();
  const bar = el('div', { class: 'mb-bar hidden' }, [
    el('button', { class: 'btn sm', onclick: () => { segments.forEach((s) => s.items.forEach((m) => picked.add(m.id))); repaintPicks(); } }, ['全选']),
    el('button', { class: 'btn sm danger', onclick: delPicked }, ['删除所选']),
    el('button', { class: 'btn sm', onclick: exitManage }, ['退出'])
  ]);
  wrap.appendChild(bar);

  function repaintPicks() {
    listWrap.querySelectorAll('.mb-item').forEach((n) => {
      const id = n.dataset.id;
      n.classList.toggle('picked', manageMode && picked.has(id));
    });
  }

  function enterManage() {
    manageMode = true; picked.clear();
    manageBtn.textContent = '取消';
    bar.classList.remove('hidden');
    repaintPicks();
  }
  function exitManage() {
    manageMode = false; picked.clear();
    manageBtn.textContent = '管理';
    bar.classList.add('hidden');
    repaintPicks();
  }
  manageBtn.addEventListener('click', () => { manageMode ? exitManage() : enterManage(); });

  async function delPicked() {
    if (!picked.size) return toast('先勾选要删除的留言');
    const yes = await confirmBox({ title: '删除留言', text: `将删除选中的 ${picked.size} 条留言，无法恢复。`, okText: '删除', danger: true });
    if (!yes) return;
    await bulkDel('messages', [...picked]);
    toast(`已删除 ${picked.size} 条留言`);
    setTimeout(() => location.reload(), 600);
  }

  /* ---------------- 渲染 ---------------- */
  function fmtTime(ts) {
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  function fmtShort(ts) {
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  segments.forEach((seg, si) => {
    const body = el('div', { class: 'mb-seg-body' });
    seg.items.forEach((m) => body.appendChild(itemNode(m)));

    const head = el('div', { class: 'mb-seg-h', onclick: () => {
      seg.open = !seg.open;
      body.classList.toggle('hidden', !seg.open);
      arrow.textContent = seg.open ? '▾' : '▸';
    } }, [
      el('span', { class: 'mb-seg-t', text: fmtTime(seg.startTs) }),
      el('span', { class: 'mb-seg-n', text: `${seg.items.length} 条` }),
      el('span', { class: 'mb-seg-a', text: '▾' })
    ]);
    const arrow = head.querySelector('.mb-seg-a');

    listWrap.appendChild(head);
    listWrap.appendChild(body);
    void si;
  });

  function itemNode(m) {
    const node = el('div', { class: 'mb-item' + (m.read ? '' : ' unread'), dataset: { id: m.id }, onclick: () => {
      if (!manageMode) return;
      picked.has(m.id) ? picked.delete(m.id) : picked.add(m.id);
      repaintPicks();
    } }, [
      el('span', { class: 'mb-pick', text: manageMode && picked.has(m.id) ? '✓' : (manageMode ? '' : '') }),
      avImg(taAv, taName),
      bubbleNode(m)
    ]);
    return node;
  }

  function avImg(src, name) {
    return el('div', { class: 'mb-av' }, [
      src ? el('img', { src, alt: '' }) : document.createTextNode(name.slice(0, 1))
    ]);
  }

  function bubbleNode(m) {
    const col = el('div', { class: 'mb-bub' });
    if (m.type === 'sticker' || m.type === 'image') {
      const img = el('img', { alt: m.type === 'sticker' ? '表情' : '图片', style: { maxWidth: '170px', maxHeight: '220px', borderRadius: '10px', display: 'block' } });
      mediaURL(m.mediaId).then((u) => { if (u) img.src = u; });
      col.appendChild(img);
    } else if (m.type === 'dice') {
      col.appendChild(el('div', { class: 'mb-t', text: '[骰子]' }));
    } else if (m.type === 'coin') {
      col.appendChild(el('div', { class: 'mb-t', text: '[决策币]' }));
    } else if (m.type === 'location') {
      col.appendChild(el('div', { class: 'mb-t', text: '[位置]' }));
    } else if (m.type === 'voice') {
      col.appendChild(el('div', { class: 'mb-t', text: '[语音]' }));
    } else {
      col.appendChild(el('div', { class: 'mb-t', text: m.text || '……' }));
    }
    /* 情绪字卡标签 */
    if (Array.isArray(m.emo) && m.emo.length) {
      const tags = el('div', { class: 'mb-emo' });
      m.emo.forEach((t) => tags.appendChild(el('span', { class: 'emo-tag', text: `${t.label} ${t.text}` })));
      col.appendChild(tags);
    }
    const time = el('div', { class: 'mb-time', text: fmtShort(m.ts) });
    col.appendChild(time);
    return col;
  }

  view.appendChild(wrap);
}

/** 「X 天 X 小时」/「X 小时 X 分钟」/「X 分钟」 */
function fmtAway(ms) {
  const min = Math.floor(ms / 60000);
  if (min < 60) return `${Math.max(1, min)} 分钟`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} 小时 ${min % 60} 分钟`;
  const d = Math.floor(h / 24);
  return `${d} 天 ${h % 24} 小时`;
}
