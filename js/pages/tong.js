/* 通牌 · 双方只用字卡/牌面交流
   - 我发一轮（1~N 张牌），对方 5~50 秒内必回一轮
   - 回牌设置：一人一句（只回 1 张）/ 随机（回 1~N 张，N 由我设 1~10）
   - 来源开关：字卡库 / 牌面图鉴（塔罗 78 + 雷诺曼 40）；未开启的来源发不了，标「未开启」
   - 聊天流里每张牌是小卡片；对方的牌是牌背，手动点击翻面才显示
   - 发牌抽屉：3 张随机牌（点击即发为一轮）+ 底部「字卡库」全屏多选合并发送 */

import { el, uid, rndInt, pickN } from '../util.js';
import { iconImg } from '../icons.js';
import { fullPage } from '../shell.js';
import { all, put, get, bulkPut, kvGet, kvSet } from '../store.js';
import { sheet, toast } from '../ui.js';
import { TAROT, LENORMAND } from '../data/tongdeck.js';
import { fillNick } from '../engine.js';
import { TAROT_BACK_SRC } from '../data/tarotfaces.js';
import { LENORMAND_BACK_SRC } from '../data/lenormandfaces.js';
import { TAROT as D_TAROT, LENORMAND as D_LENO } from '../data/divination.js';

const CFG_KEY = 'tongCfg';
/* 底部预览四档：前三个点名字随机刷新，「实际发出」固定显示对方最近 3 张 */
const TABS = [
  { k: 'want', label: '想收到' },
  { k: 'expect', label: '以为你会说' },
  { k: 'say', label: '他想说' },
  { k: 'sent', label: '实际发出' }
];
let curTab = 'want';
let view = null;
let alive = false;
let taTimer = null;
let cfg = { mode: 'one', randN: 5, srcLib: true, srcDeck: true };
let hand = [];          // 预览里的 3 张随机牌
let libCards = [];      // 字卡库可用卡
let groups = [];        // 字卡分组（详情里显示分类）

/* ---------------- 数据 ---------------- */
async function loadCfg() {
  const saved = await kvGet(CFG_KEY);
  if (saved && typeof saved === 'object') cfg = Object.assign(cfg, saved);
  if (!cfg.srcLib && !cfg.srcDeck) cfg.srcLib = true;   // 至少一个来源
}
const saveCfg = () => kvSet(CFG_KEY, cfg).catch(() => {});

async function loadLib() {
  const cards = await all('cards');
  libCards = cards.filter((c) => c.enabled && c.kind === 'text');
}

function libPool() {
  return libCards.map((c) => ({ src: 'lib', name: c.content, sub: '', groupId: c.groupId }));
}
function poolFor(src) {
  const parts = [];
  if ((!src || src === 'lib') && cfg.srcLib) parts.push(...libPool());
  if ((!src || src === 'tarot') && cfg.srcDeck) parts.push(...TAROT);
  if ((!src || src === 'lenormand') && cfg.srcDeck) parts.push(...LENORMAND);
  return parts;
}
function srcOpen(src) {
  return src === 'lib' ? cfg.srcLib : cfg.srcDeck;
}
function srcName(src) {
  return src === 'lib' ? '字卡库' : (src === 'tarot' ? '塔罗' : '雷诺曼');
}

/* ---------------- 轮次 ---------------- */
async function loadMsgs() {
  return (await all('messages')).filter((m) => m.type === 'tong').sort((a, b) => (a.ts || 0) - (b.ts || 0));
}
function lastRound(msgs) { return msgs.length ? msgs[msgs.length - 1] : null; }
function waitingTa(msgs) {
  const last = lastRound(msgs);
  return !!(last && last.role === 'me' && last.tongDueTs);
}
function nextRound(msgs) {
  const last = lastRound(msgs);
  return last ? (last.round || 1) + 1 : 1;
}

/* 对方回牌：5~50 秒随机；张数按回牌模式 */
async function genTaRound() {
  const msgs = await loadMsgs();
  const last = lastRound(msgs);
  if (!last || last.role !== 'me' || !last.tongDueTs) return;
  const pool = poolFor();
  if (!pool.length) return;
  const n = cfg.mode === 'one' ? 1 : rndInt(1, Math.max(1, Math.min(10, Number(cfg.randN) || 5)));
  const items = pickN(pool, Math.min(n, pool.length));
  delete last.tongDueTs;
  await put('messages', last);
  await put('messages', {
    id: uid(), role: 'ta', type: 'tong',
    round: last.round, items, flipped: [], ts: Date.now()
  });
  if (alive) { await paintStream(); paintDrawer(); }
}

function scheduleTa(msgs) {
  if (taTimer) { clearTimeout(taTimer); taTimer = null; }
  const last = lastRound(msgs);
  if (!last || last.role !== 'me' || !last.tongDueTs) return;
  const waitMs = Math.max(0, last.tongDueTs - Date.now());
  taTimer = setTimeout(() => { taTimer = null; if (alive) genTaRound(); }, waitMs);
}

async function sendRound(items) {
  if (!items || !items.length) { toast('先选几张牌'); return; }
  const msgs = await loadMsgs();
  await put('messages', {
    id: uid(), role: 'me', type: 'tong',
    round: nextRound(msgs), items, ts: Date.now(),
    tongDueTs: Date.now() + rndInt(5000, 50000)
  });
  scheduleTa(await loadMsgs());
  await paintStream();
  paintDrawer();
  toast('已出牌，等对方回牌');
}

/* ---------------- 页面 ---------------- */
export default async function pageTong(v) {
  view = v;
  alive = true;
  window.addEventListener('hashchange', () => {
    alive = false;
    if (taTimer) { clearTimeout(taTimer); taTimer = null; }
  }, { once: true });

  fullPage({
    back: true, title: '通牌', sub: '只以字卡交流',
    actions: [{ icon: 'IC-MIO-012', label: '设置', onclick: openSettings }]
  });

  await loadCfg();
  await loadLib();
  groups = (await all('groups')) || [];

  view.appendChild(el('div', { class: 'page tong' }, [
    el('div', { class: 'tg-stream-wrap' }, [el('div', { class: 'tg-stream' })]),
    el('div', { class: 'tg-drawer' })
  ]));

  const msgs = await loadMsgs();
  /* 兜底：上次发牌后对方该回没回（刷新/退出过）→ 到点立即补回 */
  const last = lastRound(msgs);
  if (last && last.role === 'me' && last.tongDueTs && Date.now() >= last.tongDueTs) {
    await genTaRound();
  } else {
    scheduleTa(msgs);
  }

  await paintStream();
  redeal();
  paintDrawer();
}

/* ---------------- 聊天流 ---------------- */
async function paintStream() {
  const stream = view.querySelector('.tg-stream');
  if (!stream) return;
  const msgs = await loadMsgs();
  cachedMsgs = msgs;
  stream.innerHTML = '';

  if (!msgs.length) {
    stream.appendChild(el('div', { class: 'tg-empty' }, [
      el('div', { class: 'e-h', text: '还没有出过牌' }),
      el('div', { class: 'e-p', text: '点下面 3 张里的一张，或打开字卡库多选合并发送，各为一轮' })
    ]));
  }

  msgs.forEach((m) => stream.appendChild(roundNode(m)));

  if (waitingTa(msgs)) {
    stream.appendChild(el('div', { class: 'tg-wait' }, [
      el('span', { class: 'qf-dots' }, [el('i'), el('i'), el('i')]),
      el('span', { text: '对方回牌中…' })
    ]));
  }
  scrollToLatest();
}

/* 滚到最新一轮：滚动容器是 .tg-stream-wrap（.tg-stream 本身不滚）。
   首次进入时布局/图片可能还没就位，再排一帧后补一次 */
function scrollToLatest() {
  const wrap = view.querySelector('.tg-stream-wrap');
  if (!wrap) return;
  wrap.scrollTop = wrap.scrollHeight;
  requestAnimationFrame(() => { wrap.scrollTop = wrap.scrollHeight; });
}

/** 塔罗/雷诺曼牌面图：item 自带 face（新数据），老消息按牌名从图鉴反查 */
function faceOf(item) {
  if (!item) return null;
  if (item.face) return item.face;
  if (item.src === 'lenormand') {
    const l = LENORMAND.find((x) => x.name === item.name);
    return (l && l.face) || null;
  }
  if (item.src === 'tarot') {
    const t = TAROT.find((x) => x.name === item.name);
    return (t && t.face) || null;
  }
  return null;
}

function cardNode(item, faceUp, onClick, meta) {
  const back = !faceUp;
  /* 塔罗/雷诺曼：正面显示牌面图、背面显示牌背图；字卡没有图，维持文字卡 */
  const face = back
    ? (item && item.src === 'tarot' ? TAROT_BACK_SRC : (item && item.src === 'lenormand' ? LENORMAND_BACK_SRC : null))
    : faceOf(item);
  const kids = [
    face ? el('img', {
      class: 'tg-card-img', src: face, alt: item && item.name ? item.name : '牌背', loading: 'lazy',
      onerror: (e) => {           /* 图加载失败退回文字卡 */
        const img = e.target;
        if (img && img.parentNode) { img.parentNode.classList.remove('face'); img.remove(); }
      }
    }) : null,
    /* 内容单独包一层：在卡片里垂直居中，时间信息钉在底部 */
    el('div', { class: 'tg-card-body' }, [
      el('div', { class: 'tg-card-nm', text: back ? '' : fillNick(item.name || '') }),
      (back || !item.sub) ? null : el('div', { class: 'tg-card-sub', text: item.sub })
    ])
  ];
  if (meta) kids.push(el('div', { class: 'tg-card-meta' }, [
    el('span', { text: meta.who }),
    el('span', { text: clockShort(meta.ts) })
  ]));
  const node = el('div', { class: 'tg-card' + (back ? ' back' : '') + (face ? ' face' : '') + (onClick ? ' tap' : '') }, kids);
  if (onClick) node.addEventListener('click', onClick);
  return node;
}

const p2 = (n) => String(n).padStart(2, '0');
function clockShort(ts) {
  const d = new Date(ts || Date.now());
  return `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}
function clockFull(ts) {
  const d = new Date(ts || Date.now());
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}

function roundNode(m) {
  const mine = m.role === 'me';
  const wrap = el('div', { class: 'tg-round ' + (mine ? 'me' : 'ta') }, [
    el('div', { class: 'tg-round-tag', text: (mine ? '我' : '对方') + ' · 第 ' + m.round + ' 轮' })
  ]);
  const row = el('div', { class: 'tg-row' });
  const meta = { who: mine ? '我 出' : '他 递', ts: m.ts };
  (m.items || []).forEach((item, i) => {
    const faceUp = mine || ((m.flipped || [])[i] === true);
    const makeNode = (up) => cardNode(item, up, async () => {
      if (mine || up) { openDetail(item, m); return; }   // 我的 / 已翻开的 → 看详情
      const cur = await get('messages', m.id);           // 对方未翻的 → 点一下翻面
      if (!cur) return;
      const fl = Array.isArray(cur.flipped) ? cur.flipped.slice() : [];
      fl[i] = true;
      cur.flipped = fl;
      await put('messages', cur);
      row.replaceChild(makeNode(true), node);
    }, meta);
    const node = makeNode(faceUp);
    row.appendChild(node);
  });
  wrap.appendChild(row);
  return wrap;
}

/* ---------------- 发牌抽屉 ---------------- */
function redeal() {
  const pool = poolFor();
  hand = pickN(pool, Math.min(3, pool.length));
}

/* ---------------- 底部预览（四档） ---------------- */
/** 「实际发出」= 对方最近发出的 3 张（跨轮倒序取满 3 张） */
function sentCards() {
  const out = [];
  for (let i = cachedMsgs.length - 1; i >= 0 && out.length < 3; i--) {
    const m = cachedMsgs[i];
    if (m.role !== 'ta') continue;
    const items = (m.items || []).slice().reverse();
    for (const it of items) {
      if (out.length >= 3) break;
      out.push({ item: it, msg: m });
    }
  }
  return out;
}

function paintDrawer() {
  const drawer = view.querySelector('.tg-drawer');
  if (!drawer) return;
  const wait = waitingTaSync();
  const isSent = curTab === 'sent';
  drawer.innerHTML = '';

  /* 四个 tab：点名字即切换并随机刷新（「实际发出」固定不随机） */
  const tabs = el('div', { class: 'tg-tabs' });
  TABS.forEach((tb) => {
    tabs.appendChild(el('button', {
      class: 'tg-tab' + (curTab === tb.k ? ' on' : ''),
      onclick: () => {
        curTab = tb.k;
        if (tb.k !== 'sent') redeal();
        paintDrawer();
      }
    }, [tb.label]));
  });
  drawer.appendChild(tabs);

  const handRow = el('div', { class: 'tg-hand' + (wait && !isSent ? ' off' : '') + (isSent ? ' only' : '') });
  if (isSent) {
    const sent = sentCards();
    if (!sent.length) {
      handRow.appendChild(el('div', { class: 'tg-empty' }, [el('div', { class: 'e-p', text: '对方还没有出过牌' })]));
    }
    sent.forEach(({ item, msg }) => handRow.appendChild(cardNode(item, true, () => openDetail(item, msg))));
  } else {
    hand.forEach((item) => handRow.appendChild(cardNode(item, true, wait ? null : () => sendRound([item]))));
  }
  drawer.appendChild(handRow);

  drawer.appendChild(el('button', {
    class: 'btn block tg-lib-btn',
    onclick: () => { if (waitingTaSync()) { toast('等对方回牌'); return; } openPicker(); }
  }, [iconImg('IC-MIO-028'), '字卡库 · 全部牌面']));
}

let cachedMsgs = [];
function waitingTaSync() {
  const last = lastRound(cachedMsgs);
  return !!(last && last.role === 'me' && last.tongDueTs);
}

/* ---------------- 卡片详情（分类 / 时间 / 重复 / 牌面解释） ---------------- */
/** 这张卡今天被发出几次（含当前这次，按发送顺序数） */
function todayCount(item, msgs) {
  const d0 = new Date();
  d0.setHours(0, 0, 0, 0);
  let n = 0;
  for (const m of msgs || cachedMsgs) {
    if ((m.ts || 0) < d0.getTime()) continue;
    (m.items || []).forEach((it) => { if (it && it.src === item.src && it.name === item.name) n++; });
  }
  return n;
}

/** 分类：塔罗 / 雷诺曼 / 文字牌+所属分组 */
function catLabel(item) {
  if (item.src === 'tarot') return '塔罗牌';
  if (item.src === 'lenormand') return '雷诺曼牌';
  const gid = item.groupId || ((libCards.find((x) => x.content === item.name) || {}).groupId);
  const g = groups.find((x) => x.id === gid);
  return '文字牌 · ' + (g ? g.name : '我的字卡库');
}

/** 牌面解释：塔罗 / 雷诺曼都按图鉴位置对齐（两边同一张牌同序，避开命名差异） */
function meaningOf(item) {
  if (item.src === 'tarot') {
    const i = TAROT.findIndex((x) => x.name === item.name);      // 通牌 78 张顺序 = 占卜 78 张顺序
    const t = (i >= 0 && i < D_TAROT.length) ? D_TAROT[i] : D_TAROT.find((x) => x.name === item.name);
    return t ? { kw: t.keywords, up: t.upright, rev: t.reversed } : null;
  }
  if (item.src === 'lenormand') {
    const i = LENORMAND.findIndex((x) => x.name === item.name);
    /* 通牌 40 张里的扩展四张（时钟/桥/骰子/面具）与占卜的扩展四张不同名，
       按名字再核一次，避免错位拿到别人的释义 */
    if (i >= 0 && D_LENO[i] && D_LENO[i].name === item.name) {
      return { poker: D_LENO[i].poker, up: D_LENO[i].upright, rev: D_LENO[i].reversed };
    }
  }
  return null;
}

function openDetail(item, m) {
  const rows = [
    ['分类', catLabel(item)],
    ['发送时间', m ? clockFull(m.ts) : '—'],
    ['重复', `今天第 ${Math.max(1, todayCount(item))} 次发出`]
  ];
  const meaning = meaningOf(item);
  const kids = [
    el('div', { class: 'tg-dt-prev' }, [cardNode(item, true, null)]),
    ...rows.map(([k, v]) => el('div', { class: 'tg-dt-row' }, [
      el('span', { class: 'k', text: k }),
      el('span', { class: 'v', text: v })
    ]))
  ];
  if (meaning) {
    kids.push(el('div', { class: 'tg-dt-h', text: '牌面解释' }));
    if (meaning.kw) kids.push(el('div', { class: 'tg-dt-p' }, [el('b', { text: '关键词：' }), meaning.kw]));
    if (meaning.poker) kids.push(el('div', { class: 'tg-dt-p' }, [el('b', { text: '对应扑克：' }), meaning.poker]));
    if (meaning.up) kids.push(el('div', { class: 'tg-dt-p' }, [el('b', { text: '正位：' }), String(meaning.up).replace(/^正位：/, '')]));
    if (meaning.rev) kids.push(el('div', { class: 'tg-dt-p' }, [el('b', { text: '逆位：' }), String(meaning.rev).replace(/^逆位：/, '')]));
  } else if (item.src === 'lib') {
    kids.push(el('div', { class: 'tg-dt-p', text: '一张字卡 · 想说什么就发什么' }));
  }
  sheet({ title: '卡片详情', node: el('div', {}, kids) });
}

/* ---------------- 字卡库全屏选择器 ---------------- */
function openPicker() {
  let kw = '';
  let cat = '全部';
  let gFilter = 'all';    // 字卡库分组筛选（分类与字卡库页一致）
  const picked = [];    // {src, name, sub}

  const grid = el('div', { class: 'tg-pick-grid' });
  const countBtn = el('button', {
    class: 'btn primary block',
    onclick: async () => {
      if (!picked.length) { toast('还没有选中任何牌'); return; }
      s.close();
      await sendRound(picked.map((p) => ({ src: p.src, name: p.name, sub: p.sub, groupId: p.groupId })));
    }
  }, ['合并发送']);
  const clearBtn = el('button', {
    class: 'btn block',
    onclick: () => { picked.length = 0; refresh(); }
  }, ['清空']);

  const searchInput = el('input', { class: 'input', placeholder: '搜牌名 / 字卡内容' });
  searchInput.addEventListener('input', () => { kw = searchInput.value.trim(); refresh(); });

  const chips = el('div', { class: 'chips' });
  ['全部', '字卡库', '塔罗', '雷诺曼'].forEach((c) => {
    chips.appendChild(el('button', {
      class: 'chip' + (cat === c ? ' on' : ''),
      onclick: (e) => {
        cat = c;
        if (c !== '字卡库') gFilter = 'all';
        [...chips.children].forEach((n) => n.classList.remove('on'));
        e.currentTarget.classList.add('on');
        refresh();
      }
    }, [c]));
  });
  /* 字卡分组筛选行：与「字卡库」页里建的分类一致（仅字卡库来源时显示） */
  const gchips = el('div', { class: 'chips tg-gchips' });
  const gChip = (label, id) => el('button', {
    class: 'chip sm' + (gFilter === id ? ' on' : ''),
    onclick: () => { gFilter = id; refresh(); }
  }, [label]);

  const body = el('div', {}, [
    searchInput,
    chips,
    gchips,
    grid,
    el('div', { class: 'tg-pick-foot' }, [
      el('button', {
        class: 'btn block',
        onclick: () => openNewCardSheet(() => refresh())
      }, ['＋ 新建字卡']),
      clearBtn, countBtn
    ])
  ]);
  const s = sheet({ title: '字卡库 · 全部牌面', node: body });

  function refresh() {
    grid.innerHTML = '';
    /* 分组筛选行：只在「字卡库」来源下显示，分组列表与字卡库页同步 */
    gchips.innerHTML = '';
    if (cat === '字卡库') {
      gchips.style.display = '';
      gchips.appendChild(gChip('全部分类', 'all'));
      groups.forEach((g) => gchips.appendChild(gChip(g.name, g.id)));
    } else {
      gchips.style.display = 'none';
    }
    const srcFilter = cat === '全部' ? null : (cat === '字卡库' ? 'lib' : (cat === '塔罗' ? 'tarot' : 'lenormand'));
    let pool = poolForAll();
    if (srcFilter) pool = pool.filter((p) => p.src === srcFilter);
    if (cat === '字卡库' && gFilter !== 'all') pool = pool.filter((p) => p.src === 'lib' && p.groupId === gFilter);
    if (kw) pool = pool.filter((p) => (p.name || '').includes(kw));

    if (!pool.length) {
      grid.appendChild(el('div', { class: 'tg-empty' }, [
        el('div', { class: 'e-p', text: (cat === '字卡库' && gFilter !== 'all') ? '该分类下没有字卡' : '没有匹配的牌' })
      ]));
    }
    pool.slice(0, 300).forEach((p) => {
      const open = srcOpen(p.src);
      const isPicked = picked.some((x) => x.src === p.src && x.name === p.name);
      const node = el('div', {
        class: 'tg-card tap' + (p.face ? ' face' : '') + (isPicked ? ' picked' : '') + (open ? '' : ' disabled')
      }, [
        p.face ? el('img', { class: 'tg-card-img', src: p.face, alt: p.name, loading: 'lazy' }) : null,
        el('div', { class: 'tg-card-nm', text: fillNick(p.name) }),
        el('div', { class: 'tg-card-sub', text: open ? (p.sub || srcName(p.src)) : '未开启' })
      ]);
      node.addEventListener('click', () => {
        if (!open) { toast('该来源未开启，去右上角设置里打开'); return; }
        const idx = picked.findIndex((x) => x.src === p.src && x.name === p.name);
        if (idx >= 0) picked.splice(idx, 1);
        else picked.push(p);
        node.classList.toggle('picked');
        countBtn.textContent = `合并发送（${picked.length}）`;
      });
      grid.appendChild(node);
    });
    countBtn.textContent = `合并发送（${picked.length}）`;
  }
  refresh();
}

/* 选择器要展示所有来源（未开启的标灰），与 poolFor 不同 */
function poolForAll() {
  return [
    ...libCards.map((c) => ({ src: 'lib', name: c.content, sub: '', groupId: c.groupId })),
    ...TAROT,
    ...LENORMAND
  ];
}

/* ---------------- 通牌内新建字卡（直接写入字卡库，存好立即能当牌发） ---------------- */
function openNewCardSheet(after) {
  const ta = el('textarea', {
    class: 'input', rows: 6,
    placeholder: '一行一张，可以一次加多张。\n例如：\n在干嘛\n早点睡\n我想你了'
  });

  /* 分组：无分组时只有「＋ 新建分组…」一个选项 */
  const gSel = el('select', { class: 'input' });
  const fillSel = (defId) => {
    gSel.innerHTML = '';
    groups.forEach((g) => gSel.appendChild(el('option', { value: g.id, selected: g.id === defId }, [g.name])));
    gSel.appendChild(el('option', { value: '__new__' }, ['＋ 新建分组…']));
    if (defId) gSel.value = defId; else gSel.value = '__new__';
  };
  fillSel(groups[0]?.id || '');

  const promptNewGroup = (onCreated) => {
    const nameInput = el('input', { class: 'input', placeholder: '新分组名称，例如「日常」' });
    sheet({
      title: '新建分组',
      node: el('div', { class: 'field' }, [nameInput]),
      actions: [{ label: '创建', icon: 'IC-MIO-003', onSelect: async () => {
        const name = nameInput.value.trim();
        if (!name) return toast('请输入分组名称');
        const g = { id: uid(), name, order: groups.length, enabled: true, createdAt: Date.now() };
        await put('groups', g);
        groups = (await all('groups')) || [];
        fillSel(g.id);
        toast('分组已创建');
        if (onCreated) onCreated();
      } }]
    });
    setTimeout(() => nameInput.focus(), 260);
  };
  gSel.addEventListener('change', () => {
    if (gSel.value === '__new__') promptNewGroup();
  });

  const s = sheet({
    title: '新建字卡',
    node: el('div', {}, [
      el('div', { class: 'field' }, [
        el('label', { text: '所属分组' }), gSel,
        el('div', { class: 'hint', text: '存的字卡同时会出现在「字卡库」页面，聊天发卡也能用。' })
      ]),
      el('div', { class: 'field' }, [el('label', { text: '字卡内容' }), ta])
    ]),
    actions: [{ label: '加入字卡库', icon: 'IC-MIO-021', onSelect: async () => {
      const lines = ta.value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
      if (!lines.length) return toast('请至少写一张字卡');
      let gid = gSel.value;
      if (!gid || gid === '__new__') {
        /* 还没有分组 → 先建一个再继续存 */
        promptNewGroup(() => doSave(ta.value, gSel.value, s));
        toast('先建一个分组');
        return;
      }
      doSave(lines.join('\n'), gid, s);
    } }]
  });
  setTimeout(() => ta.focus(), 260);

  async function doSave(text, gid, sheetRef) {
    const lines2 = String(text).split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    if (!lines2.length || !gid || gid === '__new__') return;
    const cardsNow = await all('cards');
    const existing = new Set(cardsNow.filter((c) => c.kind !== 'image').map((c) => c.content));
    let order = Math.max(0, ...cardsNow.filter((c) => c.groupId === gid).map((c) => c.order ?? 0));
    const added = []; let dup = 0;
    for (const content of lines2) {
      if (existing.has(content)) { dup++; continue; }
      existing.add(content);
      order++;
      added.push({ id: uid(), groupId: gid, content, enabled: true, count: 0, weight: 1, kind: 'text', order, createdAt: Date.now() });
    }
    if (!added.length) return toast(dup ? `都已存在，重复 ${dup} 张` : '没有可添加的');
    await bulkPut('cards', added);
    await loadLib();          // 抽牌池立即包含新卡
    redeal();
    if (alive) paintDrawer();
    toast(`已加入字卡库 ${added.length} 张${dup ? `，跳过重复 ${dup}` : ''}`);
    if (sheetRef) sheetRef.close();
    if (after) after();
  }
}

/* ---------------- 设置 ---------------- */
function openSettings() {
  const sub = el('div', { class: 'tg-set-sub', id: 'tg-set-sub' });

  function renderSub() {
    sub.innerHTML = '';
    if (cfg.mode === 'rand') {
      const val = Math.max(1, Math.min(10, Number(cfg.randN) || 5));
      sub.appendChild(el('div', { class: 'tg-set-row' }, [
        el('span', { text: '每轮回 1~N 张' }),
        el('span', { class: 'tg-step' }, [
          el('button', { onclick: () => { cfg.randN = Math.max(1, val - 1); saveCfg(); renderSub(); paintDrawer(); } }, ['−']),
          el('b', { text: String(val) }),
          el('button', { onclick: () => { cfg.randN = Math.min(10, val + 1); saveCfg(); renderSub(); paintDrawer(); } }, ['＋'])
        ])
      ]));
    }
  }

  const modeOne = el('button', {
    class: 'qz-toggle' + (cfg.mode === 'one' ? ' on' : ''),
    onclick: () => { cfg.mode = 'one'; saveCfg(); syncSetUI(); }
  }, ['一人一句']);
  const modeRand = el('button', {
    class: 'qz-toggle' + (cfg.mode === 'rand' ? ' on' : ''),
    onclick: () => { cfg.mode = 'rand'; saveCfg(); syncSetUI(); }
  }, ['随机回牌']);

  const swLib = el('button', {
    class: 'qz-toggle' + (cfg.srcLib ? ' on' : ''),
    onclick: () => {
      if (cfg.srcLib && !cfg.srcDeck) { toast('至少保留一个来源'); return; }
      cfg.srcLib = !cfg.srcLib; saveCfg(); syncSetUI();
    }
  }, ['开']);
  const swDeck = el('button', {
    class: 'qz-toggle' + (cfg.srcDeck ? ' on' : ''),
    onclick: () => {
      if (cfg.srcDeck && !cfg.srcLib) { toast('至少保留一个来源'); return; }
      cfg.srcDeck = !cfg.srcDeck; saveCfg(); syncSetUI();
    }
  }, ['开']);

  function syncSetUI() {
    modeOne.classList.toggle('on', cfg.mode === 'one');
    modeRand.classList.toggle('on', cfg.mode === 'rand');
    swLib.classList.toggle('on', cfg.srcLib);
    swDeck.classList.toggle('on', cfg.srcDeck);
    swLib.textContent = cfg.srcLib ? '开' : '关';
    swDeck.textContent = cfg.srcDeck ? '开' : '关';
    renderSub();
    redeal();
    paintDrawer();
  }

  const body = el('div', {}, [
    el('div', { class: 'tg-set-h', text: '回牌' }),
    el('div', { class: 'tg-set-toggles' }, [modeOne, modeRand]),
    sub,
    el('div', { class: 'tg-set-h', text: '来源（决定哪些能互发）' }),
    el('div', { class: 'tg-set-row' }, [
      el('span', { text: '字卡库' }),
      swLib
    ]),
    el('div', { class: 'tg-set-row' }, [
      el('span', { text: '牌面图鉴（塔罗 78 + 雷诺曼 40）' }),
      swDeck
    ]),
    el('div', { class: 'tg-set-note', text: '关掉的来源不能再出牌；抽屉与对方回牌都只用开启的来源。' })
  ]);
  sheet({ title: '通牌设置', node: body });
  renderSub();
}
