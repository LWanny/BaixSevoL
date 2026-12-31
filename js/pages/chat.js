/* 聊天页 · QQ 风格布局
   顶部：TA 头像 + 名字 + 状态；中部：消息区；底部：输入栏 + 底部导航 */

import { el, uid, compressImage, openFile, fmtDay, readBuf, chance, rndInt, downloadBlob } from '../util.js';
import { iconImg } from '../icons.js';
import { normalPage, setUnread } from '../shell.js';
import { go } from '../router.js';
import { state, roleAvatarSrc, pickRoleStatus, roleStatusMeta, applySkin, saveSkin, saveRole } from '../state.js';
import { all, put, get, clear, bulkPut, kvGet, kvSet } from '../store.js';
import { mediaURL, saveMedia, audioEl, probeDuration, delMedia } from '../media.js';
import { sheet, actionSheet, confirmBox, toast, alertBox } from '../ui.js';
import { openCallMenu, callHistory } from '../call.js';
import { openBulkImport } from '../bulkimport.js';
import { taPostChatShot, wrapText, roundRect, loadImage, drawAvatar, FONT as MS_FONT } from '../momentShot.js';
import * as sched from '../scheduler.js';
import { buyWishForTa } from '../shopcore.js';
import { state as S } from '../state.js';
import { createFreeCanvas, GRAFITTI_W, GRAFITTI_H } from '../graffiti.js';
import { bgAdjust, openHsvSheet } from './skin.js';   // 聊天装扮面板复用（原装扮页功能）
import { applyTaRename, applyTaAvatar, applyTaSelfRename, applyTaSelfAvatar } from '../nicknameAI.js';
import { makeZip, readZip } from '../zip.js';
import { fillNick, fillNickPat, KAOMOJI_GROUPS, EMOJI_GROUPS, KAOMOJI, EMOJI } from '../engine.js';   // 占位符兜底 + TA 表情库的颜文字/emoji 词库
import { kaomojiCustom, emojiCustom, meKaomoji, meEmoji } from '../txtLib.js';
import { patPresets, patCustoms, mePatPresets, mePatCustoms, addMePat, removeMePat, getMePatSel, setMePatSel, patSymPresets, patSymCustoms, addPatSym, patSyms, getPatSymSel, setPatSymSel, formatPat } from '../patLib.js';
import { getAmapKey, setAmapKey, fakePlaces, addFakePlace, removeFakePlace, sendMyLocation, sendTaLocation } from '../location.js';   // 位置：真实定位卡片 + TA 虚构地点

let cleanups = [];

/* 金额格式化：转账 / 红包消息的渲染与输入弹层共用。
   必须放在 pageChat 之外——初次 rerenderAll() 早于 pageChat 内的语句执行，
   若挂在函数体里会因 TDZ 报错。 */
const money = (n) => Number(n || 0).toFixed(2);

/* ---------------- 链接分享：识别平台 + 卡片 ---------------- */
const LINK_SITES = [
  { re: /xiaohongshu\.com|xhslink\.com/i, name: '小红书', ch: '红', a: '#ff5f7e', b: '#d92848' },
  { re: /douyin\.com|iesdouyin\.com/i, name: '抖音', ch: '抖', a: '#3de1f2', b: '#fe2c55' },
  { re: /bilibili\.com|b23\.tv/i, name: '哔哩哔哩', ch: 'B', a: '#7fd0ff', b: '#fb7299' },
  { re: /y\.qq\.com/i, name: 'QQ音乐', ch: 'Q', a: '#7bffb2', b: '#31c27c' },
  { re: /music\.163\.com|163cn\.tv/i, name: '网易云音乐', ch: '云', a: '#ff8a8a', b: '#c20c0c' },
  { re: /v\.qq\.com/i, name: '腾讯视频', ch: '视', a: '#ffc46b', b: '#ff7a00' },
  { re: /weibo\.com|weibo\.cn|t\.cn/i, name: '微博', ch: '微', a: '#ff7a8a', b: '#e6162d' },
  { re: /kuaishou\.com/i, name: '快手', ch: '快', a: '#ffb35c', b: '#ff5c00' },
  { re: /zhihu\.com/i, name: '知乎', ch: '知', a: '#7fb8ff', b: '#0066ff' },
  { re: /mp\.weixin\.qq\.com/i, name: '微信公众号', ch: '信', a: '#8fd47f', b: '#2aae67' },
  { re: /tieba\.baidu\.com/i, name: '百度贴吧', ch: '贴', a: '#8fc2ff', b: '#3388ff' }
];

function detectLinkSite(url) {
  const s = LINK_SITES.find((x) => x.re.test(url));
  if (s) return { name: s.name, ch: s.ch, a: s.a, b: s.b };
  let host = '';
  try { host = new URL(url).hostname.replace(/^www\./, ''); } catch (_) {}
  return { name: '网页链接', ch: '链', a: '#c9ccd4', b: '#8f96a3' };
}

/* 分享口令里常夹着文字（"7.79 复制打开抖音… https://v.douyin.com/xx …"），
   优先抓出其中的 http(s) 链接；裸域名也能兜住 */
function normalizeUrl(s) {
  if (!s) return '';
  const m = s.match(/https?:\/\/\S+/i);
  if (m) return m[0].replace(/[，。；、"']+$/, '');
  const t = s.trim().split(/\s+/)[0];
  if (!t || !t.includes('.')) return '';
  return 'https://' + t;
}

function linkCardNode(p, url) {
  let host = '';
  try { host = new URL(url).hostname.replace(/^www\./, ''); } catch (_) {}
  return el('div', { class: 'link-card' }, [
    el('span', { class: 'link-logo', style: { background: `linear-gradient(145deg,${p.a},${p.b})` }, text: p.ch }),
    el('div', { class: 'link-main' }, [
      el('div', { class: 'link-name', text: p.name }),
      el('div', { class: 'link-url', text: host || url })
    ]),
    el('span', { class: 'link-open', text: '↗' })
  ]);
}

function sendLink() {
  const input = el('input', { class: 'input', placeholder: '粘贴链接，支持小红书 / 抖音 / B站 / QQ音乐 / 网易云…' });
  const prev = el('div', { class: 'link-prev hidden' });   // 识别结果预览
  const paint = () => {
    prev.innerHTML = '';
    const url = normalizeUrl(input.value.trim());
    if (!url) { prev.classList.add('hidden'); return; }
    prev.classList.remove('hidden');
    prev.appendChild(linkCardNode(detectLinkSite(url), url));
  };
  input.addEventListener('input', paint);
  sheet({
    title: '发送链接',
    node: el('div', { class: 'field' }, [el('label', { text: '链接地址' }), input, prev]),
    actions: [{ label: '发送', icon: 'IC-CHT-004', onSelect: async () => {
      const url = normalizeUrl(input.value.trim());
      if (!url) return toast('没认出链接，请检查一下');
      const plat = detectLinkSite(url);
      const m = await sched.addMessage({ role: 'me', type: 'link', url, plat, text: `分享了一个${plat.name}的链接` });
      await sched.replyTo(m);
    } }]
  });
}

/* 骰子：与「抉择 · 扔骰子」同款的 3D 立方体——连续翻滚 1.6s，再落定到结果面。
   同样必须放在 pageChat 之外——msgNode 在首次 rerenderAll() 时就会用到 */
const DICE_DOTS = {
  1: [[50, 50]],
  2: [[25, 25], [75, 75]],
  3: [[25, 25], [50, 50], [75, 75]],
  4: [[25, 25], [75, 25], [25, 75], [75, 75]],
  5: [[25, 25], [75, 25], [50, 50], [25, 75], [75, 75]],
  6: [[25, 25], [75, 25], [25, 50], [75, 50], [25, 75], [75, 75]]
};
const DICE_FACE_TF = {
  1: 'translateZ(27px)',
  2: 'rotateY(90deg) translateZ(27px)',
  3: 'rotateY(180deg) translateZ(27px)',
  4: 'rotateY(-90deg) translateZ(27px)',
  5: 'rotateX(90deg) translateZ(27px)',
  6: 'rotateX(-90deg) translateZ(27px)'
};
const DICE_ROLL_MS = 1600;   // 翻滚时长（与抉择页一致）
const DICE_LAND_MS = 1000;   // 落定过渡时长
const diceAnim = new Map();  // 消息 id → 动画结束时间戳，重绘也不会让动画提前中断

/* 决策币：翻转动画时长与重绘保护（同骰子的做法） */
const COIN_FLIP_MS = 1400;
const coinAnim = new Map();  // 消息 id → 动画结束时间戳

function playCoinFlip(coin, m) {
  let end = coinAnim.get(m.id);
  if (!end) { end = m.ts + COIN_FLIP_MS; coinAnim.set(m.id, end); }
  const remain = end - Date.now();
  if (remain <= 100) { coin.classList.add('no-anim'); return; }
  coin.style.animationDuration = remain + 'ms';
  coin.classList.add('flip');
  /* 翻滚期间不显示正/反，落定后再揭晓（换配色 + 填字） */
  setTimeout(() => {
    coin.classList.toggle('tail', m.value === '反面');
    const fc = coin.querySelector('.ccoin-fc');
    if (fc) fc.textContent = m.value === '反面' ? '反' : '正';
  }, remain);
}

function buildDiceCube() {
  const cube = el('div', { class: 'cdice' });
  for (let n = 1; n <= 6; n++) {
    cube.appendChild(el('div', { class: 'cface', style: { transform: DICE_FACE_TF[n] } },
      DICE_DOTS[n].map(([x, y]) => el('i', { style: { left: x + '%', top: y + '%' } }))));
  }
  return cube;
}

function landDice(cube, value, instant = false) {
  cube.classList.remove('rolling');
  cube.classList.remove('land-1', 'land-2', 'land-3', 'land-4', 'land-5', 'land-6');
  if (instant) cube.classList.add('no-anim');
  cube.classList.add('land-' + value);
}

/* 掷出后立方体连续翻滚，之后落定为结果面 */
function playDiceRoll(cube, m) {
  let end = diceAnim.get(m.id);
  if (!end) { end = m.ts + DICE_ROLL_MS + DICE_LAND_MS; diceAnim.set(m.id, end); }
  const remain = end - Date.now();
  if (remain <= DICE_LAND_MS) { landDice(cube, m.value); return; }
  cube.classList.add('rolling');
  cube.style.animationDuration = (remain - DICE_LAND_MS) + 'ms';
  setTimeout(() => {
    cube.style.animationDuration = '';
    landDice(cube, m.value);
  }, remain - DICE_LAND_MS);
}

/* 问问TA 的草稿：「重复提问」开启时下次打开还在 */
let askDraft = null;

/* TA 的询问：我回答后 TA 会附加评论，随机 10~120 秒送达（每回都不一样） */
const taqTimers = new Map();   // 消息 id → setTimeout
const TAQ_FALLBACK = ['收到啦', '好，知道了', '这样啊～', '了解了解', '嗯嗯，记下了'];
const taqCommentDelay = () => 10_000 + rndInt(0, 110_000);

async function taqCommentText() {
  try {
    const cards = (await all('cards')).filter((c) => c.enabled && c.content);
    if (cards.length) return fillNick(cards[rndInt(0, cards.length - 1)].content);
  } catch {}
  return TAQ_FALLBACK[rndInt(0, TAQ_FALLBACK.length - 1)];
}

async function deliverTaqComment(m) {
  try {
    const list = await all('messages');
    const cur = list.find((x) => x.id === m.id);
    if (!cur || !cur.taqAnswered || cur.taqComment) return;
    if (cur.taqDueTs && cur.taqDueTs > Date.now()) { scheduleTaqComment(cur); return; }   // 重选后已推迟
    await sched.updateMessage(m.id, { taqComment: await taqCommentText() });
  } catch {}
}

function scheduleTaqComment(m) {
  if (!m.taqAnswered || m.taqComment) return;
  const remain = (m.taqDueTs || 0) - Date.now();
  if (remain <= 0) { deliverTaqComment(m).catch(() => {}); return; }
  if (taqTimers.has(m.id)) return;
  taqTimers.set(m.id, setTimeout(() => {
    taqTimers.delete(m.id);
    deliverTaqComment(m).catch(() => {});
  }, remain));
}

export default async function pageChat(view) {
  cleanup();
  window.addEventListener('hashchange', cleanup, { once: true });

  /* 读取上次的提问草稿（「重复提问」开启时生效） */
  kvGet('askDraft').then((d) => { if (d && typeof d === 'object') askDraft = d; }).catch(() => {});

  /* 局部引用：清掉上一轮可能残留在 layer-root 上的「引用」浮钮 */
  const oldFragBtn = (document.getElementById('layer-root') || document.body).querySelector('.frag-quote-btn');
  if (oldFragBtn) oldFragBtn.remove();

  const topbar = document.getElementById('topbar');
  topbar.classList.remove('hidden');
  view.style.cssText = 'display:flex;flex-direction:column;height:100%;overflow:hidden';

  /* ---------------- 顶栏 ---------------- */
  let avSrc = await roleAvatarSrc();
  let defaultMyAvSrc = state.skin.avatarMeId ? await mediaURL(state.skin.avatarMeId) : '';
  let myAvSrc = state.role.chatAvatarMeId ? await mediaURL(state.role.chatAvatarMeId) : defaultMyAvSrc;
  const avatar = el('div', { class: 'avatar' }, [
    avSrc ? el('img', { src: avSrc }) : document.createTextNode((state.role.name || 'TA').slice(0, 1))
  ]);
  let tapTimer = null;
  avatar.addEventListener('click', () => {
    if (tapTimer) { clearTimeout(tapTimer); tapTimer = null; patTa(); return; }
    tapTimer = setTimeout(() => { tapTimer = null; openProfile(); }, 260);
  });

  topbar.innerHTML = '';
  topbar.appendChild(el('button', { class: 'tb-btn', title: '返回首页', onclick: () => go('/') }, [iconImg('IC-CHT-006')]));
  topbar.appendChild(avatar);
  /* 实时状态由 TA 随机选择，并每隔几分钟重新掷一次 */
  const stNow = pickRoleStatus();
  state.role.status = stNow.label;
  const statusDot = el('span', { class: 'on-dot ' + stNow.key });
  const statusTxt = el('span', { text: stNow.label });
  topbar.appendChild(el('div', { class: 'tb-title' }, [
    el('div', { class: 't', text: state.role.name || 'TA' }),
    el('div', { class: 's' }, [statusDot, statusTxt])
  ]));

  let statusTimer = 0;
  const rollStatus = () => {
    const next = pickRoleStatus();
    state.role.status = next.label;
    statusDot.className = 'on-dot ' + next.key;
    statusTxt.textContent = next.label;
    statusTimer = setTimeout(rollStatus, 120000 + Math.random() * 120000);
  };
  statusTimer = setTimeout(rollStatus, 120000 + Math.random() * 120000);
  cleanups.push(() => clearTimeout(statusTimer));
  topbar.appendChild(el('button', { class: 'tb-btn', title: '角色设置', onclick: () => go('/role') }, [iconImg('IC-MIO-014')]));
  topbar.appendChild(el('button', { class: 'tb-btn', title: '聊天详情', onclick: () => go('/chat-detail') }, [iconImg('IC-CHT-007')]));

  /* ---------------- 消息区 ---------------- */
  const scroll = el('div', { class: 'chat-scroll', id: 'chat-scroll' });
  const inputBar = buildInputBar();

  /* 局部引用监听：window 单例，重进聊天页替换式注册不累积 */
  if (window.__zkChatSel) document.removeEventListener('selectionchange', window.__zkChatSel);
  window.__zkChatSel = () => onSelectionChange(scroll, inputBar);
  document.addEventListener('selectionchange', window.__zkChatSel);
  view.appendChild(scroll);
  /* 引用预览条（输入栏上方） */
  const quoteStrip = el('div', { class: 'quote-strip', style: { display: 'none' } });
  view.appendChild(quoteStrip);
  view.appendChild(inputBar.bar);
  /* 多选操作条（多选时替换输入栏） */
  const multiBar = el('div', { class: 'multi-bar', style: { display: 'none' } });
  view.appendChild(multiBar);

  const typingLabel = el('span', { class: 'typing-l' });
  const typingPy = el('span', { class: 'typing-py' });   // 拟真打字机：逐音节弹出的拼音
  const typing = el('div', { class: 'typing hidden' }, [typingLabel, typingPy, el('i'), el('i'), el('i')]);

  /* 通牌的出牌/回牌和聊天共用 messages 表，但那类消息没有文字、也不属于对话，
     不过滤的话会渲染成空白气泡（在「通牌」页里看它们） */
  let messages = (await all('messages')).filter((m) => m.type !== 'tong' && !m.box).sort((a, b) => a.ts - b.ts);
  const byId = new Map(messages.map((m) => [m.id, m]));

  /* ---------------- 气泡操作（单击浮层 / 多选 / 截屏 / 收藏） ---------------- */
  let multiMode = false;
  const selIds = new Set();
  let menuLayer = null;
  let mbCount = null;
  const TYPE_LABEL = { image: '[图片]', sticker: '[表情]', voice: '[语音]', dice: '[骰子]', coin: '[决策币]', graffiti: '[涂鸦]', link: '[链接]', transfer: '[转账]', packet: '[红包]', call: '[通话]', location: '[位置]' };
  const msgSnippet = (m) => fillNick((m.text || '').trim() || TYPE_LABEL[m.type] || '[消息]');

  /* 引用预览条 */
  function paintQuoteStrip() {
    quoteStrip.innerHTML = '';
    if (!pendingQuote) { quoteStrip.style.display = 'none'; return; }
    quoteStrip.style.display = '';
    quoteStrip.appendChild(el('div', { class: 'qs-in' }, [
      el('div', { class: 'qs-main' }, [
        el('span', { class: 'qs-name', text: (pendingQuote.role === 'me' ? (state.role.chatNicknameMe || '我') : (state.role.name || 'TA')) + '：' }),
        el('span', { class: 'qs-text', text: pendingQuote.frag || msgSnippet(pendingQuote) })
      ]),
      el('button', { class: 'qs-x', text: '×', onclick: () => { pendingQuote = null; paintQuoteStrip(); } })
    ]));
  }

  /* 局部引用：长按选中消息里的字（系统文本选择）→ 选区旁浮出「引用」按钮 →
     点一下即以所选片段作为引用内容。按钮挂 layer-root（fixed 不受页面容器 transform 影响），
     文本用 selectionchange 时缓存的片段（点按钮时系统可能已清空选区）。
     状态放模块级：重进聊天页时也能清掉残留在 layer-root 上的按钮 */
  let fragText = '';
  let fragBtnNode = null;
  let chatSelHandler = null;   // 模块级单例：重进聊天页时替换监听器，不累积
  let fragHideTimer = null;

  /* now=true：立即移除（引用按钮点击后自己调）；否则延迟 220ms——
     点按钮的 touchstart 可能先把系统选区清空，selectionchange 抢先跑 hide，留个窗口让 click 落地 */
  function hideFragBtn(now) {
    if (fragHideTimer) { clearTimeout(fragHideTimer); fragHideTimer = null; }
    if (now) { if (fragBtnNode) { fragBtnNode.remove(); fragBtnNode = null; } fragText = ''; return; }
    fragHideTimer = setTimeout(() => { if (fragBtnNode) { fragBtnNode.remove(); fragBtnNode = null; } fragText = ''; }, 220);
  }

  function onSelectionChange(scroll, inputBar) {
    const sel = window.getSelection();
    const s = sel ? String(sel) : '';
    if (!s || !s.trim()) return hideFragBtn();
    if (fragHideTimer) { clearTimeout(fragHideTimer); fragHideTimer = null; }   // 拖动手柄期间选区持续变化，别被打断
    const host = sel.anchorNode && (sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode);
    const msgEl = host && host.closest ? host.closest('.msg[data-id]') : null;
    if (!msgEl || !scroll.contains(msgEl)) return hideFragBtn();
    const m = byId.get(msgEl.dataset.id);
    if (!m || (m.type !== 'text' && m.type !== 'pinyin')) return hideFragBtn();
    let r = null;
    try { r = sel.getRangeAt(0).getBoundingClientRect(); } catch { r = null; }
    if (!r || (!r.width && !r.height)) return hideFragBtn();
    fragText = s.trim();
    if (!fragBtnNode) {
      fragBtnNode = el('button', { class: 'frag-quote-btn', text: '引用', onclick: () => {
        if (!fragText) return hideFragBtn(true);
        pendingQuote = Object.assign({}, m, { frag: fragText });
        paintQuoteStrip();
        try { window.getSelection().removeAllRanges(); } catch {}
        hideFragBtn(true);
        inputBar.text.focus();
      } });
    }
    const root = document.getElementById('layer-root') || document.body;
    root.appendChild(fragBtnNode);
    fragBtnNode.style.top = Math.min(r.bottom + 8, window.innerHeight - 56) + 'px';
    fragBtnNode.style.left = Math.max(12, Math.min(r.left + r.width / 2 - 30, window.innerWidth - 76)) + 'px';
  }

  /* 单击气泡 → 气泡上方浮层操作栏 */
  function closeMenuLayer() { if (menuLayer) { menuLayer.remove(); menuLayer = null; } }
  function openBubbleMenu(m, anchor) {
    if (m.role === 'sys' || m.state === 'recalled' || multiMode) return;
    closeMenuLayer();
    const items = [];
    if (m.type === 'text' || m.type === 'pinyin') items.push(['copy', '复制']);
    if (m.type === 'image' || m.type === 'sticker' || m.type === 'graffiti') items.push(['view', '查看大图']);
    items.push(['quote', '引用'], ['multi', '多选'], ['fav', '收藏']);
    if (m.role === 'me') items.push(['recall', '撤回']);
    items.push(['del', '删除']);
    const bar = el('div', { class: 'msg-menu' });
    items.forEach(([k, label]) => bar.appendChild(el('div', {
      class: 'msg-menu-it' + (k === 'del' ? ' danger' : ''), text: label,
      onclick: (e) => { e.stopPropagation(); closeMenuLayer(); actMsg(k, m); }
    })));
    /* 长按抬手时浏览器会合成 click 落在遮罩上 → 打开后 350ms 内的点击不关闭 */
    const menuOpenedAt = Date.now();
    const mask = el('div', { class: 'msg-menu-mask' });
    mask.addEventListener('click', () => { if (Date.now() - menuOpenedAt > 350) closeMenuLayer(); });
    menuLayer = el('div', { class: 'msg-menu-layer' }, [mask, bar]);
    /* 关键：挂到全局 layer-root。页面容器带 transform 动画会让 fixed 定位失真，
       菜单被挪出屏幕外看不见、遮罩还叠着拦触摸（表现为卡） */
    const root = document.getElementById('layer-root') || document.body;
    root.appendChild(menuLayer);
    requestAnimationFrame(() => {
      const br = anchor.getBoundingClientRect();
      const barR = bar.getBoundingClientRect();
      let top = br.top - barR.height - 6;
      if (top < 58) top = br.bottom + 6;
      let left = (m.role === 'me') ? br.right - barR.width : br.left;
      left = Math.max(10, Math.min(left, window.innerWidth - barR.width - 10));
      bar.style.top = top + 'px';
      bar.style.left = left + 'px';
    });
  }

  async function actMsg(k, m) {
    if (k === 'copy') {
      try { await navigator.clipboard.writeText(m.text || ''); toast('已复制'); } catch { toast('复制失败'); }
    } else if (k === 'view') {
      viewImage(m.mediaId);
    } else if (k === 'quote') {
      pendingQuote = m; paintQuoteStrip(); inputBar.text.focus();
    } else if (k === 'multi') {
      enterMulti([m.id]);
    } else if (k === 'fav') {
      await favMessages([m]);
    } else if (k === 'recall') {
      await sched.updateMessage(m.id, { state: 'recalled' });
      const mm = byId.get(m.id);
      if (mm) mm.state = 'recalled';
      rerenderAll();
    } else if (k === 'del') {
      const yes = await confirmBox({ title: '删除消息', text: '删除这条消息？', okText: '删除', danger: true });
      if (!yes) return;
      await removeMessages([m.id]);
    }
  }

  /* 收藏到收藏软件（favorites 表） */
  async function favMessages(list) {
    const arr = list.filter((x) => x.role !== 'sys' && x.state !== 'recalled');
    if (!arr.length) { toast('没有可收藏的消息'); return; }
    for (const x of arr) {
      await put('favorites', {
        id: uid(), owner: 'me',
        title: x.role === 'me' ? (state.role.chatNicknameMe || '我') : (state.role.name || 'TA'),
        content: msgSnippet(x),
        source: '聊天', ts: Date.now()
      });
    }
    toast(arr.length > 1 ? `已收藏 ${arr.length} 条` : '已收藏');
  }

  async function removeMessages(ids) {
    const { bulkDel } = await import('../store.js');
    await bulkDel('messages', ids);   // 一条事务批量删；逐条 del 量大时会卡死页面
    messages = messages.filter((x) => !ids.includes(x.id));
    ids.forEach((id) => byId.delete(id));
    rerenderAll();
  }

  /* 多选模式 */
  function buildMultiBar() {
    mbCount = el('span', { class: 'mb-count', text: '已选 0' });
    multiBar.appendChild(el('button', { class: 'mb-cancel', text: '取消', onclick: exitMulti }));
    multiBar.appendChild(mbCount);
    multiBar.appendChild(el('div', { class: 'mb-ops' }, [
      el('button', { class: 'mb-op mb-shot', text: '截屏', onclick: () => shotSelected().catch(() => toast('截图生成失败')) }),
      el('button', { class: 'mb-op mb-fav', text: '收藏', onclick: async () => {
        if (!selIds.size) { toast('先勾选消息'); return; }
        await favMessages(messages.filter((x) => selIds.has(x.id)));
        exitMulti();
      } }),
      el('button', { class: 'mb-op mb-del danger', text: '删除', onclick: async () => {
        if (!selIds.size) { toast('先勾选消息'); return; }
        const n = selIds.size;
        const yes = await confirmBox({ title: '删除消息', text: `删除选中的 ${n} 条消息？`, okText: '删除', danger: true });
        if (!yes) return;
        await removeMessages([...selIds]);
        toast(`已删除 ${n} 条`);
        exitMulti();
      } })
    ]));
  }
  buildMultiBar();
  cleanups.push(closeMenuLayer);   // 切页时收掉浮层，避免遮罩残留挡触摸

  function enterMulti(initial = []) {
    multiMode = true;
    selIds.clear();
    initial.forEach((id) => selIds.add(id));
    closeMenuLayer();
    rerenderAll();
    inputBar.bar.style.display = 'none';
    quoteStrip.style.display = 'none';
    multiBar.style.display = '';
    updateMultiBar();
  }
  function exitMulti() {
    multiMode = false;
    selIds.clear();
    rerenderAll();
    multiBar.style.display = 'none';
    inputBar.bar.style.display = '';
    if (pendingQuote) paintQuoteStrip();
  }
  function toggleSel(id, cb) {
    if (selIds.has(id)) { selIds.delete(id); cb.classList.remove('on'); }
    else { selIds.add(id); cb.classList.add('on'); }
    updateMultiBar();
  }
  function updateMultiBar() {
    if (mbCount) mbCount.textContent = `已选 ${selIds.size}`;
    ['mb-shot', 'mb-fav', 'mb-del'].forEach((c) => {
      const b = multiBar.querySelector('.' + c);
      if (b) b.classList.toggle('dim', selIds.size === 0);
    });
  }

  /* 截屏：把勾选的消息画成一张图（只含勾选内容） */
  function loadImgFor(url) {
    return new Promise((res) => {
      if (!url) { res(null); return; }
      const im = new Image();
      if (/^https?:/i.test(url)) im.crossOrigin = 'anonymous';
      im.onload = () => res(im);
      im.onerror = () => res(null);
      im.src = url;
    });
  }
  const canvasBlobURL = (c) => new Promise((res, rej) => c.toBlob((b) => b ? res({ url: URL.createObjectURL(b), blob: b }) : rej(new Error('toBlob')), 'image/png'));

  async function shotSelected() {
    const list = messages.filter((x) => selIds.has(x.id) && x.role !== 'sys' && x.state !== 'recalled');
    if (!list.length) { toast('先勾选要截屏的消息'); return; }
    const withProfile = (() => { try { return localStorage.getItem('zkcx.shot.profile') === '1'; } catch { return false; } })();
    const { url, blob } = await renderChatShot(list, withProfile);
    openShotPreview(url, blob, list);
  }

  async function renderChatShot(list, withProfile = false) {
    const S = 2;
    const W = 750;
    const GAP = 24, PAD = 32, MAXW = Math.round(W * (withProfile ? 0.56 : 0.62));
    const LH = 42, padX = 24, padY = 20, R = 24;
    const AV = 68, AVPAD = 16, NAMEH = 34;   // 头像/昵称行（2x 尺寸）

    const measure = document.createElement('canvas').getContext('2d');
    const F = `${15 * S}px ${MS_FONT}`;
    measure.font = F;

    /* 预载图片（外部链接失败时画占位框） */
    const imgs = new Map();
    for (const m of list) if (m.mediaId) {
      imgs.set(m.id, await loadImgFor(await mediaURL(m.mediaId)));
    }
    /* 头像（开关打开时） */
    let taAv = null, myAv = null;
    if (withProfile) {
      taAv = await loadImgFor(avSrc);
      myAv = await loadImgFor(myAvSrc);
    }

    /* 布局：b.ch = 内容高度，b.bh = 含昵称行的行高，b.top = 昵称行高 */
    const p2 = (n) => String(n).padStart(2, '0');
    const fmtT = (ts) => { const d = new Date(ts); return `${d.getFullYear()}/${p2(d.getMonth() + 1)}/${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`; };
    const blocks = [];
    let lastTs = 0, lastDay = '';
    for (const m of list) {
      const day = new Date(m.ts).toDateString();
      if (!lastTs || day !== lastDay || m.ts - lastTs > 5 * 60 * 1000) blocks.push({ kind: 'time', text: fmtT(m.ts), h: 60 });
      lastTs = m.ts; lastDay = day;
      const mine = m.role === 'me';
      const top = withProfile ? NAMEH : 0;
      if (m.type === 'image' || m.type === 'graffiti') {
        const im = imgs.get(m.id);
        const w = Math.min(440, MAXW);
        const h = im ? Math.max(80, Math.round(w * im.height / im.width)) : 280;
        blocks.push({ kind: 'img', mine, im, w, h: h + top, ch: h, top });
      } else if (m.type === 'sticker') {
        blocks.push({ kind: 'sticker', mine, im: imgs.get(m.id), w: 220, h: 220 + top, ch: 220, top });
      } else {
        const lines = wrapText(measure, msgSnippet(m), MAXW - padX * 2);
        const tw = Math.max(...lines.map((l) => measure.measureText(l).width));
        const ch = lines.length * LH + padY * 2;
        blocks.push({ kind: 'text', mine, lines, bw: Math.min(MAXW, Math.round(tw + padX * 2)), h: ch + top, ch, top });
      }
    }
    const HEAD = 128;
    const totalH = HEAD + blocks.reduce((s, b) => s + (b.h) + GAP, 0) + 40;

    const c = document.createElement('canvas');
    c.width = W; c.height = totalH;
    const g = c.getContext('2d');
    g.fillStyle = '#f2f2f0'; g.fillRect(0, 0, W, totalH);
    g.fillStyle = '#e9e9e6'; g.fillRect(0, 0, W, HEAD - 16);
    g.fillStyle = '#26262b'; g.font = `600 ${16 * S}px ${MS_FONT}`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(`${state.role.name || 'TA'} · 聊天记录`, W / 2, (HEAD - 16) / 2);
    g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.font = F;

    let y = HEAD;
    const taName = state.role.name || 'TA';
    const myName = state.role.chatNicknameMe || '我';
    for (const b of blocks) {
      if (b.kind === 'time') {
        g.fillStyle = '#b0b0ab'; g.font = `24px ${MS_FONT}`; g.textAlign = 'center';
        g.fillText(b.text, W / 2, y + b.h / 2);
        g.textAlign = 'left'; g.font = F;
        y += b.h + GAP; continue;
      }
      const bw = b.bw || b.w;
      const ch = b.ch;
      const bx = withProfile ? (b.mine ? W - PAD - AV - AVPAD - bw : PAD + AV + AVPAD) : (b.mine ? W - PAD - bw : PAD);
      const by = y + b.top;
      if (withProfile) {
        g.fillStyle = '#9a9a95'; g.font = `22px ${MS_FONT}`;
        g.fillText(b.mine ? myName : taName, bx, y + 26);
        g.font = F;
      }
      if (b.kind === 'text') {
        g.fillStyle = b.mine ? '#34343a' : '#ffffff';
        roundRect(g, bx, by, bw, ch, R); g.fill();
        g.fillStyle = b.mine ? '#ffffff' : '#1e1e22';
        b.lines.forEach((ln, i) => g.fillText(ln, bx + padX, by + padY + LH * i + LH - 12));
      } else if (b.kind === 'sticker') {
        if (b.im) g.drawImage(b.im, bx, by, bw, ch);
        else { g.fillStyle = '#ececea'; roundRect(g, bx, by, bw, ch, R); g.fill(); }
      } else {
        if (b.im) {
          g.fillStyle = '#e6e6e3'; roundRect(g, bx, by, bw, ch, R); g.fill();
          g.save(); roundRect(g, bx, by, bw, ch, R); g.clip();
          g.drawImage(b.im, bx, by, bw, ch); g.restore();
        } else {
          g.fillStyle = '#ececea'; roundRect(g, bx, by, bw, ch, R); g.fill();
          g.fillStyle = '#9a9a95'; g.font = `24px ${MS_FONT}`; g.textAlign = 'center';
          g.fillText('[图片]', bx + bw / 2, by + ch / 2);
          g.textAlign = 'left'; g.font = F;
        }
      }
      if (withProfile) {
        drawAvatar(g, b.mine ? myAv : taAv, b.mine ? W - PAD - AV : PAD, y + b.top, AV,
          (b.mine ? myName : taName).slice(0, 1), '#dcdcd8');
      }
      y += b.h + GAP;
    }
    return await canvasBlobURL(c);
  }

  function openShotPreview(url, blob, list) {
    let cur = { url, blob };
    let withProfile = (() => { try { return localStorage.getItem('zkcx.shot.profile') === '1'; } catch { return false; } })();

    const imgEl = el('img', { class: 'shot-img', src: url, alt: '聊天截图' });
    const sw = el('button', { class: 'sw' });
    const paintSw = () => sw.classList.toggle('on', withProfile);
    paintSw();
    sw.addEventListener('click', async () => {
      withProfile = !withProfile;
      try { localStorage.setItem('zkcx.shot.profile', withProfile ? '1' : '0'); } catch { /* ignore */ }
      paintSw();
      toast(withProfile ? '已开启头像昵称，重新生成中…' : '已隐藏头像昵称，重新生成中…');
      try {
        const r = await renderChatShot(list, withProfile);
        cur = r;
        imgEl.src = r.url;
      } catch { toast('重新生成失败'); }
    });

    const node = el('div', { class: 'shot-wrap' }, [
      el('div', { class: 'shot-tgl' }, [
        el('div', { class: 'shot-tgl-main' }, [
          el('div', { class: 'shot-tgl-t', text: '显示头像昵称' }),
          el('div', { class: 'shot-tgl-s', text: '开启后截图带双方头像与昵称' })
        ]),
        sw
      ]),
      imgEl,
      el('div', { class: 'shot-ops' }, [
        el('button', { class: 'btn', text: '存入我的相册', onclick: async () => {
          try {
            const mediaId = await saveMedia(cur.blob, { type: 'image', source: 'album', name: '聊天记录截图' });
            await put('photos', { id: uid(), mediaId, owner: 'me', ts: Date.now(), caption: '聊天截图', name: '聊天记录截图.png' });
            toast('已存入「我的相册」');
          } catch { toast('存入相册失败'); }
        } }),
        el('button', { class: 'btn primary', text: '保存到手机', onclick: async () => {
          try { await downloadBlob(cur.blob, `聊天记录截图-${Date.now()}.png`); toast('已保存'); }
          catch {
            /* 个别 iOS 对 blob 下载支持差：退化为新页打开，长按图片保存 */
            try { window.open(cur.url, '_blank', 'noopener'); toast('已在新页面打开，长按图片可保存'); }
            catch { toast('保存失败'); }
          }
        } })
      ])
    ]);
    sheet({ title: '聊天截图', node });
  }

  /* 局部引用 → 定位到被引用的原文消息：滚动 + 高亮一闪 */
  function jumpToMessage(id) {
    const mEl = scroll.querySelector(`[data-id="${id}"]`);
    if (!mEl) return toast('原消息不在当前聊天里');
    mEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    mEl.classList.remove('msg-flash');
    requestAnimationFrame(() => {
      mEl.classList.add('msg-flash');
      setTimeout(() => mEl.classList.remove('msg-flash'), 1600);
    });
  }

  /* 时间分隔：首条 / 跨天 / 间隔超过 5 分钟时插入（参考图 2） */
  function needsDivider(prev, m) {
    if (!prev) return true;
    if (new Date(prev.ts).toDateString() !== new Date(m.ts).toDateString()) return true;
    return m.ts - prev.ts > 5 * 60 * 1000;
  }
  function dividerNode(ts) {
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, '0');
    return el('div', { class: 'divider', text: `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}` });
  }

  function rerenderAll() {
    scroll.innerHTML = '';
    let prev = null;
    messages.forEach((m) => {
      if (needsDivider(prev, m)) scroll.appendChild(dividerNode(m.ts));
      scroll.appendChild(msgNode(m));
      prev = m;
    });
    scroll.appendChild(typing);
    scrollToBottom();
  }

  function scrollToBottom() { scroll.scrollTop = scroll.scrollHeight; }

  /* ---------------- 单条消息节点 ---------------- */
  function avNode(mine) {
    const av = el('div', { class: 'av' });
    const src = mine ? myAvSrc : avSrc;
    if (src) av.appendChild(el('img', { src }));
    else av.appendChild(document.createTextNode(mine ? (state.role.chatNicknameMe || '我').slice(0, 1) : (state.role.name || 'TA').slice(0, 1)));
    /* 双击头像拍一拍：TA 头像 → 拍 TA，我的头像 → 拍自己 */
    let tapTimer = null;
    av.addEventListener('click', () => {
      if (tapTimer) { clearTimeout(tapTimer); tapTimer = null; (mine ? patMe : patTa)(); return; }
      tapTimer = setTimeout(() => { tapTimer = null; }, 260);
    });
    return av;
  }

  /* 多选模式给行加勾选圈；普通模式原样渲染 */
  function msgNode(m) {
    const node = bubbleNode(m);
    if (multiMode && m.role !== 'sys' && m.state !== 'recalled') {
      const mine = m.role === 'me';
      node.classList.add('selecting');
      const cb = el('span', { class: 'msg-check' + (selIds.has(m.id) ? ' on' : '') });
      if (mine) node.appendChild(cb); else node.insertBefore(cb, node.firstChild);
      const ct = node.querySelector('.content');
      if (ct) ct.style.pointerEvents = 'none';
      node.onclick = (e) => { e.stopPropagation(); toggleSel(m.id, cb); };
    }
    return node;
  }

  function bubbleNode(m) {
    /* 拍一拍消息存的是模板，显示时按我的视角替换（u→「我」，t→TA 昵称）+ 包裹符号 */
    if (m.role === 'sys') return el('div', { class: 'sys', dataset: { id: m.id } }, [m.pat ? formatPat(fillNickPat(m.text)) : m.text]);
    const mine = m.role === 'me';
    const body = el('div', { class: 'body' });

    /* 撤回仍以气泡呈现（参考图 3） */
    if (m.state === 'recalled') {
      body.appendChild(el('div', { class: 'bub ' + (mine ? 'me' : 'ta') }, [
        el('div', { class: 'content', style: { opacity: '.68' }, text: mine ? '你撤回了一条消息' : '对方撤回了一条消息' })
      ]));
      return el('div', { class: 'msg ' + (mine ? 'me' : 'ta'), dataset: { id: m.id } }, [avNode(mine), body]);
    }

    if (!mine) body.appendChild(el('div', { class: 'nm', text: state.role.name || 'TA' }));
    else if (state.role.chatNicknameMe) body.appendChild(el('div', { class: 'nm me', text: state.role.chatNicknameMe }));

    const content = el('div', { class: 'content' });

    if (m.quoteId) {
      const q = byId.get(m.quoteId);
      if (m.quoteText) {
        /* 局部引用：昵称: + 片段，片段前后各露半个字且变浅（提示截自长句）；
           点一下展开原句，展开态里可「定位到聊天位置」跳到原消息 */
        const full = String((q && q.text) || '');
        const idx = q ? full.indexOf(m.quoteText) : -1;
        const prevCh = idx > 0 ? full[idx - 1] : '';
        const nextCh = idx >= 0 ? full[idx + m.quoteText.length] : '';
        const half = (ch, side) => el('span', { class: 'q-half ' + side }, [el('i', { text: ch })]);
        const fullEl = el('div', { class: 'q-full hidden', text: q ? (full || '原消息已删除') : '原消息已删除' });
        const jumpEl = el('div', { class: 'q-jump hidden', text: '定位到聊天位置 ↗' });
        const wrap = el('div', { class: 'quote frag' }, [
          el('span', { class: 'q-name', text: (q ? (q.role === 'me' ? (state.role.chatNicknameMe || '我') : (state.role.name || 'TA')) : '') + ':' }),
          prevCh ? half(prevCh, 'l') : null,
          el('span', { class: 'q-frag', text: m.quoteText }),
          nextCh ? half(nextCh, 'r') : null,
          fullEl, jumpEl
        ]);
        wrap.addEventListener('click', (e) => {
          e.stopPropagation();
          if (jumpEl.contains(e.target)) return jumpToMessage(m.quoteId);
          const show = fullEl.classList.toggle('hidden');
          jumpEl.classList.toggle('hidden', show);
        });
        content.appendChild(wrap);
      } else {
        content.appendChild(el('div', { class: 'quote' }, [q ? (q.text || (q.type === 'image' ? '[图片]' : '[语音]')) : '原消息已删除']));
      }
    }

    if (m.type === 'image') {
      const img = el('img', { alt: '图片', style: { maxWidth: '200px', borderRadius: '10px', display: 'block' } });
      mediaURL(m.mediaId).then((u) => { if (u) img.src = u; });
      content.appendChild(img);
    } else if (m.type === 'sticker') {
      /* 表情包：无气泡直出（和对方发的一致），放大到参考图那种大图效果 */
      const img = el('img', { alt: '表情', style: { maxWidth: '180px', maxHeight: '240px', borderRadius: '10px', display: 'block' } });
      mediaURL(m.mediaId).then((u) => { if (u) img.src = u; });
      content.appendChild(img);
    } else if (m.type === 'voice') {
      content.appendChild(audioEl(m.mediaId));
    } else if (m.type === 'cards') {
      /* 发牌面：一轮塔罗/雷诺曼牌面（图 + 牌名） */
      content.classList.add('cards-msg');
      const row = el('div', { class: 'cards-row' });
      (m.cards || []).forEach((c) => {
        row.appendChild(el('div', { class: 'card-it' }, [
          c.face ? el('img', { src: c.face, alt: c.name, loading: 'lazy' }) : null,
          el('div', { class: 'card-nm', text: c.name })
        ]));
      });
      content.appendChild(row);
    } else if (m.type === 'gift') {
      /* 商城礼物：一份小小的礼物卡片 */
      const bg = m.bg || ['#fde8d8', '#f4c197'];
      content.classList.add('gift-msg');
      /* 图片/emoji 都装进固定小盒子，长图也不会挤到价格 */
      let gvis;
      if (m.imgId) {
        gvis = el('div', { class: 'gift-emoji sh-visual' });
        const gim = el('img', { class: 'sh-img', alt: m.giftName || '礼物' });
        mediaURL(m.imgId).then((u) => { if (u) gim.src = u; });
        gvis.appendChild(gim);
      } else {
        gvis = el('div', { class: 'gift-emoji', style: { background: `linear-gradient(145deg,${bg[0]},${bg[1]})` }, text: m.emoji || '🎁' });
      }
      content.appendChild(gvis);
      content.appendChild(el('div', { class: 'gift-main' }, [
        el('div', { class: 'gift-name', text: m.giftName || '一份小礼物' }),
        el('div', { class: 'gift-sub', text: m.giftSub || ('来自商城 · ¥' + money(m.price)) }),
        m.note ? el('div', { class: 'gift-note', text: '“' + m.note + '”' }) : null
      ]));
    } else if (m.type === 'wish') {
      /* TA 的心愿卡片：点【送 TA】即可买下送出，送出后自动移出心愿单 */
      const bg = m.bg || ['#efe3f7', '#cdb3e3'];
      content.classList.add('wish-msg');
      let wvis;
      if (m.imgId) {
        wvis = el('div', { class: 'wish-emoji sh-visual' });
        const wim = el('img', { class: 'sh-img', alt: m.name || '' });
        mediaURL(m.imgId).then((u) => { if (u) wim.src = u; });
        wvis.appendChild(wim);
      } else {
        wvis = el('div', { class: 'wish-emoji', style: { background: `linear-gradient(145deg,${bg[0]},${bg[1]})` }, text: m.emoji || '🎁' });
      }
      content.appendChild(wvis);
      content.appendChild(el('div', { class: 'wish-main' }, [
        el('div', { class: 'wish-tag', text: m.wishGone ? '心愿 · 已移除' : (m.wishTaken ? '心愿 · 已送出' : '心愿单 · 想要') }),
        el('div', { class: 'wish-name', text: m.name || '一件商品' }),
        el('div', { class: 'wish-price', text: '¥' + money(m.price) }),
        m.wishText ? el('div', { class: 'wish-text', text: m.wishText }) : null
      ]));
      content.appendChild(el('div', { class: 'wish-act' }, [
        (m.wishTaken || m.wishGone)
          ? el('button', { class: 'btn sm wish-btn taken', disabled: true }, [m.wishGone ? '已移除' : '已送出'])
          : el('button', { class: 'btn sm primary wish-btn', onclick: async (e) => {
              e.stopPropagation();
              if (m.wishTaken || m.wishGone) return;
              const res = await buyWishForTa(m.wishId);
              if (!res.ok) { toast(res.msg || '送不出去'); return; }
              rerenderAll();
            } }, ['送 TA'])
      ]));
    } else if (m.type === 'transfer') {
      content.classList.add('pay', 'pay-transfer');
      content.appendChild(el('span', { class: 'pay-ic' }, [iconImg('IC-CHT-015')]));
      content.appendChild(el('div', { class: 'pay-body' }, [
        el('div', { class: 'pay-amt', text: '¥' + money(m.amount) }),
        el('div', { class: 'pay-note', text: m.note || '转账' }),
        el('div', { class: 'pay-st', text: m.pay === 'done' ? '已收款' : '待对方收款' })
      ]));
    } else if (m.type === 'packet') {
      content.classList.add('pay', 'pay-packet');
      content.appendChild(el('span', { class: 'pay-ic' }, [iconImg('IC-CHT-016')]));
      content.appendChild(el('div', { class: 'pay-body' }, [
        el('div', { class: 'pay-note', text: m.note || '恭喜发财，大吉大利' }),
        el('div', { class: 'pay-amt', text: '¥' + money(m.amount) }),
        el('div', { class: 'pay-st', text: m.pay === 'done' ? '已领取' : '未领取' })
      ]));
    } else if (m.type === 'xhs') {
      content.classList.add('xhs-msg');
      const cv = m.xhsCover || { g: '粉', a: '#f3dfe4', b: '#cf9aa8' };
      content.appendChild(el('div', {
        class: 'xhs-msg-card',
        onclick: () => go('/xhs?post=' + m.xhsId)
      }, [
        el('div', {
          class: 'xhs-msg-cover',
          style: { background: `linear-gradient(145deg,${cv.a},${cv.b})` },
          text: cv.g
        }),
        el('div', { class: 'xhs-msg-main' }, [
          el('div', { class: 'xhs-msg-tag', text: '小粉书' }),
          el('div', { class: 'xhs-msg-title', text: m.xhsTitle || '一条笔记' })
        ])
      ]));
      if (m.text) content.appendChild(el('div', { class: 'xhs-msg-text', text: m.text }));
    } else if (m.type === 'pinyin') {
      /* 拼音打字：像一张小字卡，上面一行是 TA 敲出来的拼音，下面对应的字。
         词库命中的词写实一点，生造的单字更淡更细（随机敲击的笨拙感） */
      content.classList.add('py-card');
      const line = el('div', { class: 'py-line' });
      if (m.pysegs && m.pysegs.length) {
        m.pysegs.forEach((sg, idx) => {
          if (idx) line.appendChild(document.createTextNode(' '));
          line.appendChild(el('span', { class: sg.m ? 'py-w' : 'py-r', text: sg.pt || sg.p || '' }));   // 落卡显示带声调拼音
        });
      } else {
        line.textContent = m.pinyin || '';
      }
      content.appendChild(line);
      content.appendChild(el('div', { class: 'py-text', text: fillNick(m.text || '') }));
    } else if (m.type === 'graffiti') {
      content.classList.add('chat-graffiti');
      const img = el('img', { alt: '涂鸦' });
      img.style.maxWidth = '220px';
      img.style.borderRadius = '10px';
      img.style.background = '#fff';
      img.style.display = 'block';
      mediaURL(m.mediaId).then((u) => { if (u) img.src = u; });
      content.appendChild(img);
    } else if (m.type === 'location') {
      /* 位置卡片：上半地图（真实=高德静态图；虚构=渐变路网占位）+ 下半名称地址天气 */
      const L = m.loc || {};
      content.style.padding = '0';
      content.style.overflow = 'hidden';
      content.style.minWidth = '230px';
      content.classList.add('loc-card');
      const map = el('div', { class: 'loc-map' });
      if (L.mapId) {
        const im = el('img', { alt: '位置地图' });
        mediaURL(L.mapId).then((u) => { if (u) im.src = u; });
        map.appendChild(im);
      } else {
        /* 没有真图（虚构 / 未配 Key）：柔和渐变 + 两条浅色"道路"模拟地图 */
        const palettes = [['#dce8f2', '#b6cede'], ['#e2efe0', '#b5d8bf'], ['#fbeae2', '#efccb2'], ['#ebe3f4', '#c7b6e4'], ['#f2e6ee', '#d9b8cc']];
        let h = 0; for (const ch of String(L.name || 'x')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
        const pc = palettes[h % palettes.length];
        map.style.background = `linear-gradient(150deg, ${pc[0]}, ${pc[1]})`;
        map.appendChild(el('i', { class: 'loc-road r1' }));
        map.appendChild(el('i', { class: 'loc-road r2' }));
        map.appendChild(el('i', { class: 'loc-road r3' }));
      }
      map.appendChild(el('span', { class: 'loc-pin', text: '📍' }));
      content.appendChild(map);
      content.appendChild(el('div', { class: 'loc-body' }, [
        el('div', { class: 'loc-name', text: L.name || '位置' }),
        L.addr ? el('div', { class: 'loc-addr', text: L.addr }) : null,
        L.weather ? el('div', { class: 'loc-weather', text: L.weather }) : null
      ]));
    } else if (m.type === 'choice') {
      content.appendChild(el('div', { text: m.text }));
      const opts = el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '8px' } });
      (m.choice?.options || []).forEach((o) => {
        const chosen = m.choice?.selected === o;
        opts.appendChild(el('button', {
          class: 'btn sm' + (chosen ? ' primary' : ''),
          style: { padding: '4px 10px' },
          onclick: async (e) => {
            e.stopPropagation();
            if (m.choice?.selected) return;
            m.choice.selected = o;
            await put('messages', m);
            rerenderAll();
            await sched.addMessage({ role: 'sys', type: 'sys', text: `你选择了「${o}」` });
            /* TA 征求同意的昵称 / 头像：同意（选项含"好"）就生效 */
            if (/好|同意/.test(o)) {
              if (m.choice?.newChatNickname) {
                await applyTaRename(m.choice.newChatNickname);
                rerenderAll();
                refreshMyAvatars();
              }
              if (m.choice?.newChatAvatarMediaId) {
                await applyTaAvatar(m.choice.newChatAvatarMediaId);
                rerenderAll();
                refreshMyAvatars();
              }
              /* TA 征求同意：它给自己换昵称 / 换头像 */
              if (m.choice?.newTaNickname) {
                await applyTaSelfRename(m.choice.newTaNickname);
                rerenderAll();
              }
              if (m.choice?.newTaAvatarMediaId) {
                await applyTaSelfAvatar(m.choice.newTaAvatarMediaId);
                rerenderAll();
              }
            }
          }
        }, [o]));
      });
      /* 如果是 TA 想给我换头像，在文字下面先预览一下图 */
      if (m.mediaId) {
        const p = el('div', { style: { marginTop: '8px' } });
        const img = el('img', { style: { maxWidth: '110px', borderRadius: '10px', display: 'block', background: '#f0f0ee' } });
        mediaURL(m.mediaId).then((u) => { if (u) img.src = u; });
        p.appendChild(img);
        content.appendChild(p);
      }
      content.appendChild(opts);
    } else if (m.type === 'ask') {
      content.appendChild(el('div', { class: 'ask-head' }, [
        el('span', { class: 'ask-tag', text: '问问TA' }),
        askStatusEl(m)
      ]));
      content.appendChild(el('div', { class: 'ask-q', text: m.text || '' }));
      if (m.options && m.options.length) {
        const opts = el('div', { class: 'ask-opts' });
        m.options.forEach((o, i) => {
          const chosen = (m.askAnswer || []).includes(o);
          opts.appendChild(el('div', { class: 'ask-opt' + (chosen ? ' picked' : '') }, [
            el('span', { class: 'ask-letter', text: String.fromCharCode(65 + i) }),
            el('span', { class: 'ask-circle' + (chosen ? ' on' : '') }),
            el('span', { class: 'ask-opt-t', text: o })
          ]));
        });
        content.appendChild(opts);
      }
      if (m.askType === 'text' && m.askAnswered) {
        const n = (m.askCardsText || []).length;
        content.appendChild(el('div', { class: 'ask-sub-line', text: `${state.role.name || 'TA'} 用 ${n} 张字卡回复了你` }));
        if (n) {
          const chips = el('div', { class: 'ask-chips' });
          m.askCardsText.forEach((t) => chips.appendChild(el('span', { class: 'ask-chip', text: t })));
          content.appendChild(chips);
        }
      }
    } else if (m.type === 'taAsk') {
      const maxPick = Math.max(1, Number(m.taqMaxPick) || 1);
      const picked = new Set(m.taqAnswer || []);
      const answered = !!m.taqAnswered;

      content.appendChild(el('div', { class: 'ask-head' }, [
        el('span', { class: 'ask-tag', text: 'TA的询问' }),
        el('span', { class: 'ask-status', text: answered ? '已回答' : '待回答' })
      ]));
      content.appendChild(el('div', { class: 'ask-q', text: m.text || '' }));

      /* 选项：随时想改就点——单选点了直接换，多选满了自动挤掉最早选的那个 */
      const opts = el('div', { class: 'ask-opts' });
      const optNodes = [];
      const countEl = el('div', { class: 'taq-count', text: `已选 ${picked.size}/${maxPick}` });
      const repaint = () => {
        optNodes.forEach(({ o, node }) => node.classList.toggle('picked', picked.has(o)));
        countEl.textContent = `已选 ${picked.size}/${maxPick}`;
      };
      const persistPick = async () => {
        await sched.updateMessage(m.id, {
          taqAnswered: true,
          taqAnswer: [...picked],
          taqAnswerTs: Date.now(),
          taqDueTs: Date.now() + taqCommentDelay(),
          taqComment: ''
        });
      };
      (m.options || []).forEach((o, i) => {
        const node = el('div', { class: 'ask-opt' + (picked.has(o) ? ' picked' : ''), onclick: async () => {
          if (picked.has(o)) {
            picked.delete(o);
          } else if (maxPick === 1) {
            picked.clear(); picked.add(o);
          } else if (picked.size >= maxPick) {
            picked.delete(picked.values().next().value);   // 挤掉最早选的
            picked.add(o);
          } else {
            picked.add(o);
          }
          repaint();
          await persistPick();
        } }, [
          el('span', { class: 'ask-letter', text: String.fromCharCode(65 + i) }),
          el('span', { class: 'ask-circle' + (picked.has(o) ? ' on' : '') }),
          el('span', { class: 'ask-opt-t', text: o })
        ]);
        optNodes.push({ o, node });
        opts.appendChild(node);
      });
      content.appendChild(opts);
      content.appendChild(countEl);

      let textInput = null;
      if (m.taqAllowText) {
        textInput = el('input', { class: 'input taq-input', maxlength: '120', placeholder: '文字回答（可选，算一个选项）', value: m.taqText || '' });
        content.appendChild(textInput);
      }

      content.appendChild(el('button', { class: 'btn primary sm taq-btn', onclick: async () => {
        if (!picked.size) { toast('至少勾一个选项'); return; }
        const text = textInput ? textInput.value.trim() : '';
        if (text && picked.size + 1 > maxPick) { toast(`文字也算一个选项，最多选 ${maxPick} 个`); return; }
        await sched.updateMessage(m.id, {
          taqAnswered: true,
          taqAnswer: [...picked],
          taqText: text,
          taqAnswerTs: Date.now(),
          taqDueTs: Date.now() + taqCommentDelay(),
          taqComment: ''
        });
      } }, [answered ? '更新回答' : '回答']));

      if (m.taqText) content.appendChild(el('div', { class: 'ask-sub-line', text: `我：${m.taqText}` }));
      if (m.taqComment) content.appendChild(el('div', { class: 'ask-sub-line taq-comment', text: `TA：${m.taqComment}` }));
      scheduleTaqComment(m);
    } else if (m.type === 'dice') {
      const cube = buildDiceCube();
      if (Date.now() - m.ts < DICE_ROLL_MS + DICE_LAND_MS + 500) playDiceRoll(cube, m);
      else landDice(cube, m.value, true);
      content.appendChild(el('div', { class: 'cdice-wrap' }, [cube]));
    } else if (m.type === 'coin') {
      /* 决策币：金面为正、银面为反；掷出翻滚期间不剧透结果，落定后才揭晓正/反 */
      const flipping = Date.now() - m.ts < COIN_FLIP_MS + 500;
      const coin = el('div', { class: 'ccoin' + (!flipping && m.value === '反面' ? ' tail' : '') },
        [el('span', { class: 'ccoin-fc', text: flipping ? '' : (m.value === '反面' ? '反' : '正') })]);
      if (flipping) playCoinFlip(coin, m);
      content.appendChild(el('div', { class: 'coin-wrap' }, [coin]));
    } else if (m.type === 'link') {
      /* 链接分享卡：点开跳原站 */
      content.classList.add('link-msg');
      const card = linkCardNode(m.plat || detectLinkSite(m.url), m.url);
      card.addEventListener('click', (e) => {
        e.stopPropagation();
        try { window.open(m.url, '_blank', 'noopener'); } catch (_) {}
      });
      content.appendChild(card);
    } else if (Array.isArray(m.segs) && m.segs.length > 1 && Array.isArray(m.seps) && m.seps.length === m.segs.length - 1) {
      /* 拼接字卡气泡：每张卡的文字下面画一条浅灰下划线 */
      const line = el('span', { class: 'frag-line' });
      m.segs.forEach((t, i) => {
        if (i) line.appendChild(el('span', { class: 'frag-sep', text: m.seps[i - 1] }));
        line.appendChild(el('span', { class: 'frag-u', text: fillNick(t) }));
      });
      content.appendChild(line);
    } else {
      content.appendChild(el('span', { text: fillNick(m.text || '') }));
    }

    /* 情绪字卡：气泡下方依次附带的 情绪/心意/交流意图 小标签（纯展示）。
       TA 按「情绪字卡设置 → TA 撤回字卡概率」自主收回：命中后 0~3 分钟内撤走全部字卡（正文不动），
       原位显示「撤回了 N 条 ▾」，点开仍可查看撤回前的字卡原文 */
    const emoTags = el('div', { class: 'emo-tags' });
    const emoRecalled = (Array.isArray(m.recalled) && m.recalled.length) ? m.recalled
      : (m.emoRecall && Date.now() >= m.emoRecall.dueTs ? (m.emoRecall.cards || []) : null);
    (emoRecalled ? [] : (Array.isArray(m.emo) ? m.emo : [])).forEach((t) => emoTags.appendChild(el('span', {
      class: 'emo-tag', text: `${t.label} ${t.text}`
    })));
    if (emoRecalled && emoRecalled.length) {
      const bar = el('div', { class: 'emo-recall-bar' }, [
        el('span', { text: `撤回了 ${emoRecalled.length} 条` }),
        el('span', { class: 'emo-recall-arw', text: '▾' })
      ]);
      const recList = el('div', { class: 'emo-recall-list hidden' });
      emoRecalled.forEach((t) => recList.appendChild(el('div', { class: 'emo-recalled', text: `${t.label} · ${t.text}` })));
      bar.addEventListener('click', (e) => {
        e.stopPropagation();
        const closed = recList.classList.toggle('hidden');
        bar.querySelector('.emo-recall-arw').textContent = closed ? '▾' : '▴';
      });
      emoTags.appendChild(bar);
      emoTags.appendChild(recList);
    }
    if (emoTags.children.length) content.appendChild(emoTags);

    const meta = el('div', { class: 'meta' }, [
      el('span', { text: fmtDay(m.ts) }),
      el('span', { class: 'more', title: '消息操作', onclick: (e) => { e.stopPropagation(); msgMenu(m); } }, [iconImg('IC-CHT-007')]),
      mine && stateLabel(m) ? el('span', { text: stateLabel(m) }) : null
    ]);

    /* 气泡双击（两次轻点）→ 气泡上方浮层操作栏。
       用 pointerup 自检双击：iOS 会把快速双击当作缩放手势吞掉 click 事件 */
    const MENU_TYPES = ['text', 'pinyin', 'image', 'sticker', 'graffiti', 'dice', 'coin', 'transfer', 'packet', 'call', 'location'];
    if (MENU_TYPES.includes(m.type)) {
      let lastTap = 0, downPos = null;
      content.addEventListener('pointerdown', (e) => {
        downPos = { x: e.clientX, y: e.clientY, t: Date.now() };
      });
      content.addEventListener('pointerup', (e) => {
        if (multiMode) return;
        if (!downPos) return;
        const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 12;
        const quick = Date.now() - downPos.t < 350;
        downPos = null;
        if (moved || !quick) { lastTap = 0; return; }
        const now = Date.now();
        if (now - lastTap < 320) { lastTap = 0; openBubbleMenu(m, content); }
        else lastTap = now;
      });
    }

    /* 图片 / 表情包 / 涂鸦 / 骰子 / 决策币：无气泡直出（参考对方表情包的效果） */
    const FREE_TYPES = ['image', 'sticker', 'graffiti', 'dice', 'coin'];
    const bubCls = (FREE_TYPES.includes(m.type) ? 'bub-free ' : 'bub ') + (mine ? 'me' : 'ta');
    body.appendChild(el('div', { class: bubCls }, [content, meta]));

    const node = el('div', { class: 'msg ' + (mine ? 'me' : 'ta'), dataset: { id: m.id } }, [avNode(mine), body]);
    return node;   // 长按留给系统文本选择（局部引用），菜单走双击 / more 按钮
  }

  function stateLabel(m) {
    if (m.role !== 'me') return '';
    if (m.type === 'ask') return '';
    if (m.state === 'read') return '已阅';
    return m.type === 'text' ? '已发送' : '';
  }

  /* 问问TA 气泡右上角状态：等待倒计时 / 已回答 */
  function askStatusEl(m) {
    const s = el('span', { class: 'ask-status' });
    if (m.askAnswered) {
      s.textContent = '已回答';
    } else if (m.askIgnored) {
      s.textContent = '没有回答';
    } else if (m.askDueTs) {
      s.dataset.due = String(m.askDueTs);
      s.textContent = `等待 ${Math.max(1, Math.ceil((m.askDueTs - Date.now()) / 1000))} 回答…`;
    } else {
      s.textContent = '等待回答…';
    }
    return s;
  }

  /* typing 指示器是消息区的收尾节点，新消息一律插在它前面；
     若它已不在消息区（例如渲染中途出错被摘掉），退化为直接追加，避免 insertBefore 抛错。 */
  function insertBeforeTyping(node) {
    if (typing.parentNode === scroll) scroll.insertBefore(node, typing);
    else scroll.appendChild(node);
  }

  function appendMessage(m) {
    if (byId.has(m.id)) return;
    const prev = messages.length ? messages[messages.length - 1] : null;
    byId.set(m.id, m);
    messages.push(m);
    if (needsDivider(prev, m)) insertBeforeTyping(dividerNode(m.ts));
    insertBeforeTyping(msgNode(m));
    scrollToBottom();
  }

  function updateNode(m) {
    byId.set(m.id, m);
    const idx = messages.findIndex((x) => x.id === m.id);
    if (idx >= 0) messages[idx] = m; else messages.push(m);
    const old = scroll.querySelector(`[data-id="${m.id}"]`);
    const fresh = msgNode(m);
    if (old) old.replaceWith(fresh); else insertBeforeTyping(fresh);
  }

  /* ---------------- 事件订阅 ---------------- */
  const onMsg = (e) => { if (!e.detail.box) appendMessage(e.detail); };   // 留言箱消息不进聊天流
  const onUpd = (e) => updateNode(e.detail);
  const onTyping = (e) => {
    const d = e.detail;
    const on = typeof d === 'object' && d !== null ? !!d.on : !!d;
    const label = typeof d === 'object' && d !== null ? (d.label || '') : '';
    const py = typeof d === 'object' && d !== null ? (d.py || '') : '';
    typing.classList.toggle('hidden', !on);
    typing.classList.toggle('labeled', !!label);
    typing.classList.toggle('hypy', !!py);        // 拼音逐音节打字中：显示拼音而非三个点
    typingLabel.textContent = label;
    typingPy.textContent = py;
  };
  sched.on('message', onMsg);
  sched.on('message-updated', onUpd);
  sched.on('typing', onTyping);
  /* call-request 已改由 call.js 全局监听（任何页面都弹来电屏），
     这里不再挂聊天页局部监听——之前离开聊天页事件就丢了 */
  const onAskAnswered = async () => {
    // 重新拉取 messages（更新后的 ask 消息已落库），rerender 聊天气泡
    const fresh = await all('messages');
    messages.splice(0, messages.length, ...fresh.filter((m) => m.type !== 'tong'));   // 同上：通牌消息不进对话
    rerenderAll();
  };
  sched.on('ask-answered', onAskAnswered);
  cleanups.push(() => {
    sched.off('message', onMsg);
    sched.off('message-updated', onUpd);
    sched.off('typing', onTyping);
    sched.off('ask-answered', onAskAnswered);
  });

  /* 问问TA 倒计时：每秒刷新「等待 N 回答…」 */
  const askTick = setInterval(() => {
    view.querySelectorAll('.ask-status[data-due]').forEach((s) => {
      const left = Math.max(0, Math.ceil((Number(s.dataset.due) - Date.now()) / 1000));
      if (left > 0) s.textContent = `等待 ${left} 回答…`;
    });
  }, 1000);
  cleanups.push(() => clearInterval(askTick));

  /* ---------------- 标记已读 ---------------- */
  const unreadList = messages.filter((m) => m.role === 'ta' && !m.read);
  if (unreadList.length) {
    unreadList.forEach((m) => { m.read = true; });
    await bulkPut('messages', unreadList);
    setUnread(0);
  }

  rerenderAll();

  /* 从聊天详情页带回来的动作：定位到指定消息 / 打开更多功能菜单 */
  if (window.__zkJumpTo) {
    const jid = window.__zkJumpTo; window.__zkJumpTo = null;
    setTimeout(() => { try { jumpToMessage(jid); } catch { /* ignore */ } }, 500);
  }
  if (window.__zkOpenMore) {
    window.__zkOpenMore = null;
    setTimeout(() => { try { moreMenu(); } catch { /* ignore */ } }, 350);
  }

  /* ---------------- 输入栏 ----------------
     最右侧按钮：没有输入时是「＋」，点开功能面板；有输入时变成「发送」。 */
  function buildInputBar() {
    const text = el('input', { class: 'txt', type: 'text', placeholder: '说点什么…' });
    text.addEventListener('keydown', (e) => { if (e.key === 'Enter') sendText(); });

    const tail = el('button', { class: 'ci', title: '更多功能' }, [iconImg('IC-CHT-005')]);
    const sync = () => {
      const has = !!text.value.trim();
      tail.className = has ? 'send-pill' : 'ci';
      tail.title = has ? '发送' : '更多功能';
      tail.innerHTML = '';
      tail.appendChild(has ? document.createTextNode('发送') : iconImg('IC-CHT-005'));
      tail.onclick = has ? sendText : openPlusPanel;
    };
    text.addEventListener('input', sync);
    sync();

    const bar = el('div', { class: 'chat-input' }, [
      el('div', { class: 'chat-tools' }, [
        el('button', { class: 'ci', title: '发送语音', onclick: sendVoice }, [iconImg('IC-CHT-003')]),
        text,
        el('button', { class: 'ci', title: '表情', onclick: openStickerPicker }, [iconImg('IC-CHT-001')]),
        tail
      ])
    ]);
    return { bar, text, sync };
  }

  async function sendText() {
    const t = inputBar.text.value.trim();
    if (!t) return;
    inputBar.text.value = '';
    inputBar.sync();
    const { quoteId, quoteText } = takeQuote();
    const m = await sched.addMessage({ role: 'me', type: 'text', text: t, quoteId, quoteText });
    await sched.replyTo(m);
  }

  async function sendImage() {
    const file = await openFile({ accept: 'image/*' });
    if (!file) return;
    // 手机相册里的大图 / HEIC 在 canvas 解码可能失败，失败就原图发送
    let out;
    try { out = await compressImage(file, 1080); } catch { out = { blob: file, w: 0, h: 0 }; }
    const id = await saveMedia(out.blob, { type: 'image', w: out.w, h: out.h, source: 'me' });
    const { quoteId, quoteText } = takeQuote();
    const m = await sched.addMessage({ role: 'me', type: 'image', mediaId: id, quoteId, quoteText });
    await sched.replyTo(m);
  }

  /* 相机：调起手机摄像头拍照，拍完走和发图一样的压缩+发送流程 */
  async function sendCamera() {
    const file = await openFile({ accept: 'image/*', capture: 'environment' });
    if (!file) return;
    let out;
    try { out = await compressImage(file, 1080); } catch { out = { blob: file, w: 0, h: 0 }; }
    const id = await saveMedia(out.blob, { type: 'image', w: out.w, h: out.h, source: 'me' });
    const { quoteId, quoteText } = takeQuote();
    const m = await sched.addMessage({ role: 'me', type: 'image', mediaId: id, quoteId, quoteText });
    await sched.replyTo(m);
  }

  /* 相册入口：先选来源——我的相册（网站相册里挑一张发）/ 手机相册（文件选择器直接挑） */
  function openAlbumPicker() {
    const node = el('div');
    node.appendChild(el('div', { class: 'hint', style: { margin: '0 12px 10px' }, text: '从哪里挑图片？' }));
    node.appendChild(el('div', { style: { padding: '0 12px 14px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' } }, [
      el('button', { class: 'btn', onclick: () => { ctl.close(); openMyAlbumPick(); } }, ['我的相册']),
      el('button', { class: 'btn', onclick: () => { ctl.close(); sendImage(); } }, ['手机相册'])
    ]));
    const ctl = sheet({ title: '相册', node, actions: [] });
  }

  /* 从「我的相册」（网站相册）里挑一张照片直接发送 */
  async function openMyAlbumPick() {
    const rows = (await all('photos'))
      .filter((r) => r.owner === 'me' && r.mediaId && !r.isVideo && !r.videoId)
      .sort((a, b) => (b.ts || 0) - (a.ts || 0));
    const node = el('div');
    if (!rows.length) {
      node.appendChild(el('div', { class: 'empty', style: { padding: '22px' } }, [
        el('div', { class: 'e-h', text: '我的相册还是空的' }),
        el('div', { class: 'e-p', text: '先在 我的 → 相册 里导入照片，或用「手机相册」直接挑' })
      ]));
    } else {
      node.appendChild(el('div', { class: 'hint', style: { margin: '0 12px 8px' }, text: `共 ${rows.length} 张 · 点一张直接发送` }));
      const grid = el('div', { class: 'picker', style: { margin: '0 12px' } });
      rows.forEach((r) => {
        const img = el('img', { alt: '照片' });
        mediaURL(r.mediaId).then((u) => { if (u) img.src = u; });
        img.onclick = async () => {
          ctl.close();
          const { quoteId, quoteText } = takeQuote();
          const m = await sched.addMessage({ role: 'me', type: 'image', mediaId: r.mediaId, quoteId, quoteText });
          await sched.replyTo(m);
        };
        grid.appendChild(img);
      });
      node.appendChild(grid);
    }
    const ctl = sheet({ title: '我的相册', node, actions: [] });
  }

  async function sendSticker(mediaId) {
    const { quoteId, quoteText } = takeQuote();
    const m = await sched.addMessage({ role: 'me', type: 'sticker', mediaId, quoteId, quoteText });
    await sched.replyTo(m);
  }

  /** 从表情面板点颜文字/emoji 直接发送（借用 TA 的表情库） */
  async function sendPanelText(t) {
    const { quoteId, quoteText } = takeQuote();
    const m = await sched.addMessage({ role: 'me', type: 'text', text: t, quoteId, quoteText });
    await sched.replyTo(m);
  }

  async function openStickerPicker() {
    const srcOf = (o) => (o === 'ta' ? 'ta-library' : 'library');
    let owner = 'me';              // 'me' 我的表情库 / 'ta' Ta的表情库
    const loadMedias = async () => {
      /* 头像库里的头像不进表情包：排除 avatarPool 引用的 media（兼容历史数据） */
      const [medias, pool] = await Promise.all([all('media'), all('avatarPool')]);
      const avatarIds = new Set(pool.map((r) => r.mediaId).filter(Boolean));
      return medias.filter((m) => m.source === srcOf(owner) && m.type === 'image' && !avatarIds.has(m.id));
    };
    let medias = await loadMedias();
    let batch = false;
    const sel = new Set();
    let cat = 'sticker';   // TA 表情库三分类：'sticker' 表情包 / 'kaomoji' 颜文字 / 'emoji' emoji
    let emoSub = 'preset'; // 颜文字/emoji 的子分类：'preset' 系统预设 / 'custom' 自定义（和字卡库同一套数据）
    let pkGroup = '全部';   // 预设里的分组胶囊 tab（切换分类/子分类时重置）

    /* 预设分组胶囊 tabs（参考聊天输入法样式）：全部 + 各分组，带数量；点一下只看该组。
       必须定义在 openStickerPicker 内——pkGroup/render 是面板的私有状态 */
    function pkGroupTabs(groups) {
      const bar = el('div', { class: 'pk-tabs' });
      const mk = (name, n) => bar.appendChild(el('button', {
        class: 'pk-tab' + (pkGroup === name ? ' on' : ''),
        onclick: () => { if (pkGroup === name) return; pkGroup = name; render(); }
      }, [el('b', { text: name }), n != null ? el('span', { class: 'n', text: String(n) }) : null]));
      mk('全部', groups.reduce((s, g) => s + g.items.length, 0));
      groups.forEach((g) => mk(g.name, g.items.length));
      return bar;
    }

    const node = el('div');
    const ctlRef = { close: () => {} };
    let titleEl = null;
    const setTitle = () => { if (titleEl) titleEl.textContent = owner === 'ta' ? 'Ta的表情库' : '我的表情库'; };

    function render(keepScroll = true) {
      /* 滚动发生在 .picker 网格自身（max-height + overflow-y:auto）——
         重建前记住网格滚动位置，重建后恢复，勾选/删除下面的表情不再跳回顶部 */
      const prevGrid = node.querySelector('.picker');
      const keep = prevGrid ? prevGrid.scrollTop : 0;
      node.innerHTML = '';

      /* ---- 顶部：我的 / Ta 表情库切换 ---- */
      const tabs = el('div', { class: 'chips lib-tabs' });
      [['me', '我的表情库'], ['ta', 'Ta的表情库']].forEach(([k, label]) => {
        tabs.appendChild(el('button', {
          class: 'chip' + (owner === k ? ' on' : ''),
          onclick: async () => {
            if (owner === k) return;
            owner = k; batch = false; sel.clear(); cat = 'sticker';
            medias = await loadMedias();
            setTitle();
            render(false);          // 切换表情库时回到顶部
          }
        }, [label]));
      });
      node.appendChild(tabs);

      /* ---- 表情库三分类：表情包 / 颜文字 / emoji（我的库和 TA 的库都有；TA 的我也能借用） ---- */
      {
        const cats = el('div', { class: 'chips lib-tabs', style: { paddingTop: '2px' } });
        [['sticker', '表情包'], ['kaomoji', '颜文字'], ['emoji', 'emoji']].forEach(([k, label]) => {
          cats.appendChild(el('button', {
            class: 'chip' + (cat === k ? ' on' : ''),
            onclick: () => { if (cat === k) return; cat = k; emoSub = 'preset'; pkGroup = '全部'; batch = false; sel.clear(); render(false); }
          }, [label]));
        });
        node.appendChild(cats);
      }

      /* ---- 顶部工具条 ---- */
      const isSticker = cat === 'sticker';
      const bar = el('div', { class: 'lib-bar' });
      bar.appendChild(el('div', { class: 'lib-count', text:
        !isSticker
          ? (owner === 'me'
              ? `我的 · ${(cat === 'kaomoji' ? meKaomoji : meEmoji).list().length} 条`
              : (cat === 'kaomoji'
                  ? `预设 ${KAOMOJI.length} + 自定义 ${kaomojiCustom.list().length} 个颜文字`
                  : `预设 ${EMOJI.length} + 自定义 ${emojiCustom.list().length} 个 emoji`))
          : batch ? `已选 ${sel.size} / ${medias.length}` : `共 ${medias.length} 个表情` }));
      const acts = el('div', { class: 'row', style: { gap: '6px' } });
      if (isSticker && batch) {
        const allOn = medias.length > 0 && sel.size === medias.length;
        acts.appendChild(el('button', { class: 'btn sm', onclick: () => {
          if (allOn) sel.clear(); else medias.forEach((m) => sel.add(m.id));
          render();
        } }, [allOn ? '取消全选' : '全选']));
        acts.appendChild(el('button', {
          class: 'btn sm', style: { color: 'var(--danger)' },
          onclick: async () => {
            if (!sel.size) return toast('还没有选择表情');
            const ok = await confirmBox({ title: '删除表情', text: `确定删除选中的 ${sel.size} 个表情吗？`, okText: '删除', danger: true });
            if (!ok) return;
            const ids = [...sel];
            /* 移出表情库但保留媒体（source→archived）：聊天历史里的表情包照常显示，
               仅从表情库列表消失；重新导入会生成新表情 */
            for (const id of ids) {
              const row = await get('media', id);
              if (row) await put('media', { ...row, source: 'archived' });
            }
            medias = medias.filter((m) => !sel.has(m.id));
            const n = ids.length;
            sel.clear();
            toast(`已删除 ${n} 个表情`);
            render();
          }
        }, [`删除${sel.size ? ' ' + sel.size : ''}`]));
        acts.appendChild(el('button', { class: 'btn sm', onclick: () => { batch = false; sel.clear(); render(); } }, ['退出批量管理']));
      } else if (isSticker && medias.length && !batch) {
        acts.appendChild(el('button', { class: 'btn sm', onclick: () => { batch = true; sel.clear(); render(); } }, ['批量管理']));
      }
      bar.appendChild(acts);
      node.appendChild(bar);

      /* ---- 内容区 ---- */
      if (!isSticker) {
        const isKm = cat === 'kaomoji';
        if (owner === 'me') {
          /* 我的颜文字/emoji：独立于字卡库（默认为空），点一下直接发出去 */
          node.appendChild(el('div', { class: 'hint', style: { margin: '0 14px 8px' }, text:
            `我自己的${isKm ? '颜文字' : 'emoji'}，和字卡库不绑定、默认为空；点一下直接发出去。` }));
          const lib = isKm ? meKaomoji : meEmoji;
          const arr = lib.list();
          if (!arr.length) {
            node.appendChild(el('div', { class: 'empty', style: { margin: '0 14px 12px' } }, [
              el('div', { class: 'e-h', text: isKm ? '还没有我的颜文字' : '还没有我的 emoji' }),
              el('div', { class: 'e-p', text: '点下方「添加 / 管理」写一条，之后点它就能直接发' })
            ]));
          } else if (isKm) {
            const chips = el('div', { class: 'emo-chips', style: { margin: '0 14px 12px' } });
            arr.forEach((t) => chips.appendChild(el('span', { class: 'emo-chip', text: t, onclick: () => { ctlRef.close(); sendPanelText(t); } })));
            node.appendChild(chips);
          } else {
            const grid = el('div', { class: 'picker', style: { margin: '0 14px', gridTemplateColumns: 'repeat(auto-fill, minmax(52px, 1fr))' } });
            arr.forEach((t) => grid.appendChild(el('div', { class: 'pk-emoji', text: t, onclick: () => { ctlRef.close(); sendPanelText(t); } })));
            node.appendChild(grid);
          }
          node.appendChild(el('button', { class: 'btn block', style: { marginTop: '12px' }, onclick: () => openMeTextLibSheet(lib, isKm) }, ['添加 / 管理']));
        } else {
        /* 子分类：系统预设字卡 / 自定义字卡（TA 的库，和字卡库同一套数据） */
        const sub = el('div', { class: 'chips', style: { margin: '0 14px 8px', gap: '8px' } });
        [['preset', '系统预设字卡'], ['custom', '自定义字卡']].forEach(([k, label]) => {
          sub.appendChild(el('button', {
            class: 'chip' + (emoSub === k ? ' on' : ''),
            onclick: () => { if (emoSub === k) return; emoSub = k; pkGroup = '全部'; render(); }
          }, [label]));
        });
        node.appendChild(sub);

        if (emoSub === 'custom') {
          const arr = isKm ? kaomojiCustom.list() : emojiCustom.list();
          node.appendChild(el('div', { class: 'hint', style: { margin: '0 14px 8px' }, text:
            '和字卡库「' + (isKm ? '颜文字' : 'emoji') + ' → 自定义字卡」是同一套数据；点一下直接发出去，TA 抽取时也会和系统预设合在一起用。' }));
          if (!arr.length) {
            node.appendChild(el('div', { class: 'empty', style: { margin: '0 14px 12px' } }, [
              el('div', { class: 'e-h', text: isKm ? '还没有自定义颜文字' : '还没有自定义 emoji' }),
              el('div', { class: 'e-p', text: '去 字卡库 → ' + (isKm ? '颜文字' : 'emoji') + ' → 自定义字卡 里添加' })
            ]));
          } else {
            const chips = el('div', { class: 'emo-chips', style: { margin: '0 14px 12px' } });
            arr.forEach((t) => chips.appendChild(el('span', { class: 'emo-chip', text: t, onclick: () => { ctlRef.close(); sendPanelText(t); } })));
            node.appendChild(chips);
          }
        } else if (isKm) {
          node.appendChild(pkGroupTabs(KAOMOJI_GROUPS));
          const wrapAll = el('div', { style: { padding: '2px 14px 12px' } });
          KAOMOJI_GROUPS.filter((g) => pkGroup === '全部' || g.name === pkGroup).forEach((g) => {
            if (pkGroup === '全部') wrapAll.appendChild(el('div', { class: 'pk-group', text: g.name }));
            const chips = el('div', { class: 'emo-chips', style: { marginBottom: '10px' } });
            g.items.forEach((k) => chips.appendChild(el('span', { class: 'emo-chip', text: k, onclick: () => { ctlRef.close(); sendPanelText(k); } })));
            wrapAll.appendChild(chips);
          });
          node.appendChild(wrapAll);
        } else {
          node.appendChild(pkGroupTabs(EMOJI_GROUPS));
          const wrapAll = el('div', { style: { padding: '2px 14px 12px' } });
          EMOJI_GROUPS.filter((g) => pkGroup === '全部' || g.name === pkGroup).forEach((g) => {
            if (pkGroup === '全部') wrapAll.appendChild(el('div', { class: 'pk-group', text: g.name }));
            if (g.name === 'emoji组合') {
              const grid = el('div', { class: 'pk-big-grid', style: { marginBottom: '10px' } });
              g.items.forEach((k) => grid.appendChild(el('div', { class: 'pk-big', text: k, onclick: () => { ctlRef.close(); sendPanelText(k); } })));
              wrapAll.appendChild(grid);
            } else {
              const grid = el('div', { class: 'picker', style: { maxHeight: 'none', gridTemplateColumns: 'repeat(auto-fill, minmax(52px, 1fr))', marginBottom: '10px' } });
              g.items.forEach((e) => grid.appendChild(el('div', { class: 'pk-emoji', text: e, onclick: () => { ctlRef.close(); sendPanelText(e); } })));
              wrapAll.appendChild(grid);
            }
          });
          node.appendChild(wrapAll);
        }
        }
      } else if (!medias.length) {
        node.appendChild(el('div', { class: 'empty', style: { padding: '22px' } }, [
          el('div', { class: 'e-h', text: owner === 'ta' ? 'Ta的表情库还是空的' : '表情库还是空的' }),
          el('div', { class: 'e-p', text: owner === 'ta' ? '给 TA 添加表情包，TA 会按回话里的表情包概率发出来' : '把常用表情加进来，发送时可以一键调用' })
        ]));
      } else {
        const grid = el('div', { class: 'picker' });
        if (batch) grid.classList.add('picker-batch');
        medias.forEach((md) => {
          const img = el('img', { alt: '表情' });
          mediaURL(md.id).then((u) => { if (u) img.src = u; });
          if (batch) {
            const on = sel.has(md.id);
            const cell = el('div', { class: 'pick-cell' + (on ? ' on' : ''), onclick: () => {
              if (sel.has(md.id)) sel.delete(md.id); else sel.add(md.id);
              render();
            } }, [img, el('span', { class: 'pick-check' + (on ? ' on' : '') })]);
            grid.appendChild(cell);
          } else {
            img.onclick = () => { ctlRef.close(); sendSticker(md.id); };
            grid.appendChild(img);
          }
        });
        node.appendChild(grid);
        /* 单元格有 aspect-ratio:1 固定高，网格高度在图片加载前就稳定，可同步恢复 */
        grid.scrollTop = keepScroll ? keep : 0;
      }

      /* ---- 底部按钮（表情包分类且非批量模式才显示）---- */
      if (isSticker && !batch) {
        node.appendChild(el('button', { class: 'btn block', style: { marginTop: '12px' }, onclick: async () => {
          await addStickers(owner);
          medias = await loadMedias();
          render();
        } }, [owner === 'ta' ? '添加表情到Ta的表情库' : '添加表情到我的表情库']));
        node.appendChild(el('button', { class: 'btn block', style: { marginTop: '8px' }, onclick: () => {
          ctlRef.close();
          openBulkImport('sticker', { owner, onDone: () => toast('已导入，下次打开表情面板就能看到') });
        } }, ['链接批量导入表情包']));
      }
    }

    render();
    const ctl = sheet({ title: '我的表情库', node });
    ctlRef.close = ctl.close;
    titleEl = ctl.box.querySelector('.sh-t');
    setTitle();
  }

  async function addStickers(owner) {
    const files = await openFile({ accept: 'image/*', multiple: true });
    if (!files || !files.length) return;
    const source = owner === 'ta' ? 'ta-library' : 'library';
    for (const f of files) {
      /* GIF 动图不过 canvas（会压成一帧静态 JPEG），原样保存 */
      if ((f.type || '').toLowerCase() === 'image/gif') {
        await saveMedia(f, { type: 'image', source, name: f.name });
        continue;
      }
      let out;
      try { out = await compressImage(f, 512, 0.9); } catch { out = { blob: f, w: 0, h: 0 }; }
      await saveMedia(out.blob, { type: 'image', w: out.w, h: out.h, source, name: f.name });
    }
    toast(`已添加 ${files.length} 个表情`);
  }

  /* ---------------- 骰子 ---------------- */
  async function rollDice() {
    const m = await sched.addMessage({ role: 'me', type: 'dice', value: rndInt(1, 6) });
    await sched.replyTo(m);
  }

  /* ---------------- 决策币 ---------------- */
  async function rollCoin() {
    const m = await sched.addMessage({ role: 'me', type: 'coin', value: chance(50) ? '正面' : '反面' });
    await sched.replyTo(m);
  }

  /* ---------------- 踪迹雷达 ----------------
     我在圆心，扫描线转一圈后揭晓：TA 在附近 → 头像出现在随机方位/远近（左右上下都有可能）；
     不在 → 雷达上没有任何人。可反复「再测一次」。 */
  function openTraceRadar() {
    const SCOUT_MS = 2600;   // 扫描时长
    const radar = el('div', { class: 'trace-radar' });
    radar.appendChild(el('div', { class: 'trace-ring', style: { left: '25%', top: '25%', width: '50%', height: '50%' } }));
    radar.appendChild(el('div', { class: 'trace-ring', style: { left: '10%', top: '10%', width: '80%', height: '80%' } }));
    radar.appendChild(el('div', { class: 'trace-cross', style: { left: '50%', top: '6%', width: '1px', height: '88%' } }));
    radar.appendChild(el('div', { class: 'trace-cross', style: { left: '6%', top: '50%', width: '88%', height: '1px' } }));
    const sweep = el('div', { class: 'trace-sweep' });
    radar.appendChild(sweep);
    radar.appendChild(el('div', { class: 'trace-me' }, [
      myAvSrc ? el('img', { src: myAvSrc }) : document.createTextNode('我')
    ]));

    const tip = el('div', { class: 'trace-tip', text: '正在扫描附近…' });
    let timerId = null;

    /* 揭晓：TA 在不在、在哪个方位、离多远 */
    function reveal() {
      if (!chance(55)) {
        radar.appendChild(el('div', { class: 'trace-none', text: 'TA 不在你附近' }));
        tip.textContent = '扫描完成：没有找到对方';
        return;
      }
      const ang = Math.random() * Math.PI * 2;                 // 方位随机（0~360°）
      const rad = 0.38 + Math.random() * 0.47;                 // 半径随机 → 远近都有
      const px = 50 + Math.cos(ang) * rad * 50;
      const py = 50 + Math.sin(ang) * rad * 50;
      const dist = rndInt(3, 600);
      const dirs = ['东', '东南', '南', '西南', '西', '西北', '北', '东北'];
      const dir = dirs[Math.round(ang / (Math.PI / 4)) % 8];
      const nearTxt = dist < 30 ? '就在旁边' : dist < 120 ? '很近' : dist < 350 ? '有点距离' : '稍远';
      radar.appendChild(el('div', { class: 'trace-ta', style: { left: px + '%', top: py + '%' } }, [
        el('div', { class: 'trace-av' }, [
          avSrc ? el('img', { src: avSrc }) : document.createTextNode((state.role.name || 'TA').slice(0, 1))
        ]),
        el('div', { class: 'trace-dist', text: `${dir} · ${nearTxt} · ${dist}m` })
      ]));
      tip.textContent = `扫描完成：${state.role.name || 'TA'} 在你附近（${dir}方，距你 ${dist}m）`;
    }

    /* 一轮扫描：随机杂点闪现 + 扫描线旋转，结束后清场揭晓 */
    function run() {
      radar.querySelectorAll('.trace-blip, .trace-ta, .trace-none').forEach((n) => n.remove());
      sweep.classList.remove('hidden');
      tip.textContent = '正在扫描附近…';
      for (let i = 0; i < 5; i++) {
        radar.appendChild(el('div', { class: 'trace-blip', style: {
          left: rndInt(18, 82) + '%', top: rndInt(18, 82) + '%',
          animationDelay: (Math.random() * 1.3).toFixed(2) + 's'
        } }));
      }
      if (timerId) clearTimeout(timerId);
      timerId = setTimeout(() => {
        sweep.classList.add('hidden');
        reveal();
      }, SCOUT_MS);
    }
    run();

    sheet({ title: '踪迹', node: el('div', { class: 'trace-wrap' }, [
      radar, tip,
      el('button', { class: 'btn sm primary', onclick: run }, ['再测一次'])
    ]) });
  }

  /* ---------------- 位置 ----------------
     我：定位 → 高德逆地理 + 静态地图（Web服务 Key，只存本机）+ Open-Meteo 天气（免 Key）
     TA：从我设置的虚构地点里随机挑一个发虚拟卡片 */
  function openLocationSheet() {
    const node = el('div', { class: 'loc-sheet' });

    /* 高德 Key 设置（只存本机 localStorage） */
    const keyIn = el('input', { class: 'input', placeholder: '粘贴高德 Web服务 Key（选「Web服务」类型）', value: getAmapKey() });
    node.appendChild(el('div', { class: 'field' }, [
      el('label', { text: '高德 Web服务 Key（免费注册 console.amap.com → 应用管理 → 添加Key；只存在本机）' }),
      el('div', { class: 'row', style: { gap: '8px' } }, [
        keyIn,
        el('button', { class: 'btn sm', onclick: () => { setAmapKey(keyIn.value); toast('Key 已保存，只存在本机'); } }, ['保存'])
      ]),
      el('div', { class: 'muted tiny', text: '有 Key：位置卡片带真实地图与地址；天气走免 Key 的 Open-Meteo，不占额度。个人免费额度地理/逆地理/静态地图各约 5000 次/天。' })
    ]));

    /* 分享我的真实位置 */
    const btnMe = el('button', { class: 'btn primary', style: { width: '100%' }, onclick: async () => {
      btnMe.disabled = true; btnMe.textContent = '定位中…';
      try {
        await sendMyLocation();
        toast('已分享你的位置');
        ctl.close();
      } catch (err) {
        toast(err.message || '定位失败');
        btnMe.disabled = false; btnMe.textContent = '分享我的真实位置';
      }
    } }, ['分享我的真实位置']);
    node.appendChild(btnMe);

    /* 让 TA 分享虚构位置 */
    node.appendChild(el('button', { class: 'btn', style: { width: '100%', marginTop: '8px' }, onclick: async () => {
      if (!(await fakePlaces()).length) { toast('先在下面添加虚构地点'); return; }
      try {
        await sendTaLocation();
        toast(`${state.role.name || 'TA'} 分享了位置`);
        ctl.close();
      } catch (err) { toast(err.message || '发送失败'); }
    } }, [`让 ${state.role.name || 'TA'} 分享位置（从虚构地点随机）`]));

    /* 虚构地点管理：TA 的位置内容池 */
    node.appendChild(el('div', { class: 'pk-group', style: { marginTop: '14px' }, text: '虚构地点（TA 分享位置时随机挑一个）' }));
    const fpsWrap = el('div', { class: 'loc-fps' });
    node.appendChild(fpsWrap);
    const nameIn = el('input', { class: 'input', placeholder: '地点名称，如：我们常去的公园' });
    const addrIn = el('input', { class: 'input', placeholder: '地址描述，如：城南河畔第三张长椅' });
    node.appendChild(el('div', { class: 'row', style: { gap: '8px', marginTop: '8px' } }, [
      el('div', { style: { flex: '1', display: 'flex', flexDirection: 'column', gap: '6px', minWidth: '0' } }, [nameIn, addrIn]),
      el('button', { class: 'btn sm primary', style: { flexShrink: '0', alignSelf: 'flex-end' }, onclick: async () => {
        if (!nameIn.value.trim()) { toast('写个地点名称'); return; }
        await addFakePlace(nameIn.value, addrIn.value);
        nameIn.value = ''; addrIn.value = '';
        paintFps();
        toast('已添加');
      } }, ['添加'])
    ]));

    async function paintFps() {
      fpsWrap.innerHTML = '';
      const l = await fakePlaces();
      if (!l.length) {
        fpsWrap.appendChild(el('div', { class: 'muted tiny', text: '还没有虚构地点。' }));
        return;
      }
      l.forEach((p) => {
        fpsWrap.appendChild(el('div', { class: 'loc-fp' }, [
          el('div', { style: { flex: '1', minWidth: '0' } }, [
            el('div', { class: 'loc-fp-n', text: p.name }),
            p.addr ? el('div', { class: 'loc-fp-a', text: p.addr }) : null
          ]),
          el('button', { class: 'btn sm', onclick: async () => { await removeFakePlace(p.id); paintFps(); } }, ['删除'])
        ]));
      });
    }
    paintFps();

    const ctl = sheet({ title: '位置', node });
    void ctl;
  }

  /* ---------------- 「＋」功能面板 ---------------- */
  function openPlusPanel() {
    const items = [
      { label: '问问TA', icon: 'IC-MIO-004', onSelect: openAskSheet },
      { label: '昵称 / 头像库', icon: 'IC-MIO-020', onSelect: () => go('/avatarLib') },
      { label: '涂鸦',   icon: 'IC-MOM-005', onSelect: openGraffitiSheet },
      { label: '相册',   icon: 'IC-MIO-015', onSelect: openAlbumPicker },
      { label: '相机',   icon: 'IC-MIO-047', onSelect: sendCamera },
      { label: '链接',   icon: 'IC-MIO-046', onSelect: sendLink },
      { label: '表情包', icon: 'IC-CHT-008', onSelect: openStickerPicker },
      { label: '转账',   icon: 'IC-CHT-015', onSelect: sendTransfer },
      { label: '红包',   icon: 'IC-CHT-016', onSelect: sendPacket },
      { label: '骰子',   icon: 'IC-DIV-004', onSelect: rollDice },
      { label: '决策币', icon: 'IC-MIO-048', onSelect: rollCoin },
      { label: '踪迹',   icon: 'IC-MIO-049', onSelect: openTraceRadar },
      { label: '位置',   icon: 'IC-MIO-050', onSelect: openLocationSheet },
      { label: '视频通话', icon: 'IC-MIO-051', onSelect: () => import('../videoCall.js').then((m) => m.openVideoMenu()) },
      { label: '留言箱', icon: 'IC-CHT-004', onSelect: () => go('/msgbox') },
      { label: '通话',   icon: 'IC-CHT-012', onSelect: openCallMenu },
      { label: '一起听', icon: 'IC-MIO-031', onSelect: () => go('/music') },
      { label: '语音',   icon: 'IC-CHT-003', onSelect: sendVoice },
      { label: '拍一拍', icon: 'IC-CHT-011', onSelect: openPatPicker }
    ];
    const grid = el('div', { class: 'plus-grid' });
    items.forEach((it) => grid.appendChild(el('button', {
      class: 'plus-item',
      onclick: () => { ctl.close(); it.onSelect(); }
    }, [
      el('span', { class: 'plus-ic' }, [iconImg(it.icon)]),
      el('span', { class: 'plus-t', text: it.label })
    ])));
    const ctl = sheet({ title: '更多功能', node: grid });
    void ctl;
  }

  /* ---------------- 刷新当前聊天内显示的我的头像 ---------------- */
  async function refreshMyAvatars() {
    defaultMyAvSrc = state.skin.avatarMeId ? await mediaURL(state.skin.avatarMeId) : '';
    myAvSrc = state.role.chatAvatarMeId ? await mediaURL(state.role.chatAvatarMeId) : defaultMyAvSrc;
  }

  /* ---------------- 涂鸦 ---------------- */
  async function openGraffitiSheet() {
    const c = createFreeCanvas({ width: GRAFITTI_W, height: GRAFITTI_H, color: '#1f2937', size: 3 });

    const colors = ['#1f2937', '#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#a855f7', '#ec4899', '#ffffff'];
    const sizes = [2, 4, 7, 12];
    let curColor = colors[0], curSize = sizes[1];

    const sizeChips = el('div', { class: 'row', style: { gap: '6px' } });
    sizes.forEach((s) => {
      const b = el('button', {
        class: 'btn sm' + (s === curSize ? ' primary' : ''),
        style: { padding: '4px 10px' },
        onclick: () => {
          curSize = s; c.setSize(s);
          sizeChips.querySelectorAll('button').forEach((x) => x.classList.remove('primary'));
          b.classList.add('primary');
        }
      }, [`粗 ${s}`]);
      sizeChips.appendChild(b);
    });

    const colorRow = el('div', { class: 'row', style: { gap: '6px', marginTop: '8px' } });
    colors.forEach((col) => {
      const b = el('button', {
        class: 'btn sm',
        style: { padding: '0', width: '26px', height: '26px', borderRadius: '50%', background: col, border: col === '#ffffff' ? '1px solid var(--line)' : 'none' },
        onclick: () => {
          curColor = col; c.setColor(col);
          colorRow.querySelectorAll('button').forEach((x) => { x.style.outline = 'none'; x.style.outlineOffset = '0'; });
          b.style.outline = '2px solid var(--accent)'; b.style.outlineOffset = '2px';
        }
      });
      colorRow.appendChild(b);
    });
    colorRow.querySelector('button')?.style?.setProperty('outline', '2px solid var(--accent)');

    const btns = el('div', { class: 'row', style: { gap: '8px', marginTop: '10px', flexWrap: 'wrap' } });
    btns.appendChild(el('button', { class: 'btn sm', onclick: () => c.penOn() }, ['画笔']));
    btns.appendChild(el('button', { class: 'btn sm', onclick: () => c.eraserOn() }, ['橡皮']));
    btns.appendChild(el('button', { class: 'btn sm', onclick: () => c.undo() }, ['撤销']));
    btns.appendChild(el('button', { class: 'btn sm', onclick: () => c.clear() }, ['清空']));

    const canvasWrap = el('div', {
      style: { width: 'min(360px, 92vw)', margin: '12px auto 0', aspectRatio: '1 / 1', borderRadius: '12px', overflow: 'hidden', border: '1px solid var(--line)', background: '#fff' }
    });
    canvasWrap.appendChild(c.canvas);

    const sendBtn = el('button', {
      class: 'btn primary block', style: { marginTop: '14px' },
      onclick: async () => {
        const blob = await c.toBlob('image/png', 0.92);
        const id = await saveMedia(blob, { type: 'image', w: GRAFITTI_W, h: GRAFITTI_H, source: 'me', name: '涂鸦' });
        ctl.close(); c.destroy();
        const m = await sched.addMessage({ role: 'me', type: 'graffiti', mediaId: id });
        await sched.replyTo(m);
      }
    }, ['发送涂鸦']);

    const ctl = sheet({
      title: '涂鸦',
      node: el('div', { style: { padding: '4px 4px 14px' } }, [
        sizeChips, colorRow, btns, canvasWrap, sendBtn
      ]),
      onClose: () => c.destroy()
    });
  }

  /* ---------------- 转账 / 红包 ---------------- */
  /** 金额 + 留言的输入弹层，确认返回 { amount, note }，取消返回 null */
  function askMoney({ title, noteDefault }) {
    return new Promise((resolve) => {
      let done = false;
      const amt = el('input', { class: 'txt', type: 'number', inputmode: 'decimal', placeholder: '0.00', min: '0', step: '0.01' });
      const note = el('input', { class: 'txt', type: 'text', placeholder: '留言', value: noteDefault || '' });
      const node = el('div', {}, [
        el('div', { class: 'money-form' }, [
          el('div', { class: 'mf-row' }, [el('div', { class: 'mf-lb', text: '金额（元）' }), amt]),
          el('div', { class: 'mf-row' }, [el('div', { class: 'mf-lb', text: '留言' }), note])
        ]),
        el('div', { class: 'money-btns' }, [
          el('button', { class: 'btn block', onclick: () => { done = true; ctl.close(); resolve(null); } }, ['取消']),
          el('button', { class: 'btn block primary', onclick: () => {
            const v = Number(amt.value);
            if (!v || v <= 0) { toast('请输入有效金额'); return; }
            done = true;
            ctl.close();
            resolve({ amount: Math.round(v * 100) / 100, note: (note.value || '').trim() || noteDefault || '' });
          } }, ['确认'])
        ])
      ]);
      const ctl = sheet({ title, center: true, node, onClose: () => { if (!done) resolve(null); } });
      void ctl;
    });
  }

  /* ---------------- 问问 TA ---------------- */
  function openAskSheet() {
    const draft = Object.assign({
      askType: 'single',
      text: '',
      options: '',
      maxPick: 2,
      repeat: true,
      delayMode: 'random',
      delayValue: 5,
      delayUnit: 'sec'
    }, askDraft || {});

    const node = el('div', { class: 'ask-form' });

    /* ---- 题型分段 ---- */
    const typeTabs = [
      { key: 'single', label: '单选题' },
      { key: 'multi', label: '多选题' },
      { key: 'text', label: '文字题' }
    ];
    let type = draft.askType;
    const segTypes = el('div', { class: 'ask-seg' });
    const typeBtns = typeTabs.map((t) => {
      const b = el('button', { class: 'ask-seg-btn' + (t.key === type ? ' on' : ''), onclick: () => {
        type = t.key;
        typeBtns.forEach((x) => x.classList.toggle('on', x.dataset.k === t.key));
        syncType();
      } }, [t.label]);
      b.dataset.k = t.key;
      segTypes.appendChild(b);
      return b;
    });
    node.appendChild(segTypes);

    /* ---- 提示语 ---- */
    const hint = el('div', { class: 'ask-hint' });
    node.appendChild(hint);

    /* ---- 重复提问 ---- */
    let repeat = !!draft.repeat;
    const repeatCk = el('div', { class: 'ask-ck' + (repeat ? ' on' : ''), onclick: () => {
      repeat = !repeat;
      repeatCk.classList.toggle('on', repeat);
    } }, [el('i')]);
    node.appendChild(el('div', { class: 'ask-ck-row' }, [
      el('div', { class: 'ask-ck-main' }, [
        el('div', { class: 'ask-lb', text: '重复提问' }),
        el('div', { class: 'ask-sub', text: '留着这道题和选项，下次打开还在' })
      ]),
      repeatCk
    ]));

    /* ---- 你想问什么 ---- */
    const qInput = el('input', { class: 'input', placeholder: '', maxlength: '80', value: draft.text || '' });
    node.appendChild(el('div', { class: 'ask-field' }, [
      el('div', { class: 'ask-lb', text: '你想问什么' }),
      qInput,
      el('div', { class: 'ask-sub', text: 'TA 的回答就贴在题目下面' })
    ]));

    /* ---- 答案（单选/多选）---- */
    const optsInput = el('textarea', {
      class: 'input', style: { minHeight: '130px', resize: 'vertical' },
      placeholder: '一行一个答案\n例如：\n在\n不在\n嗯嗯嗯', maxlength: '600'
    });
    optsInput.value = draft.options || '';
    const answerField = el('div', { class: 'ask-field' }, [
      el('div', { class: 'ask-lb', style: { display: 'inline-flex', gap: '8px' } }, [
        el('span', { text: '答案' }),
        el('span', { class: 'ask-sub inline', text: 'TA 会从里面选一个回答' })
      ]),
      optsInput
    ]);
    node.appendChild(answerField);

    /* ---- 多选题：最多选几个 ---- */
    let maxPick = Number(draft.maxPick) || 2;
    const maxInput = el('input', { class: 'input', type: 'number', min: '2', max: '8', value: String(maxPick), style: { width: '88px', textAlign: 'center' } });
    maxInput.addEventListener('input', () => { maxPick = Number(maxInput.value) || 2; });
    const maxField = el('div', { class: 'ask-field' }, [
      el('div', { class: 'ask-lb', style: { display: 'inline-flex', gap: '8px' } }, [
        el('span', { text: '最多选几个' }),
        el('span', { class: 'ask-sub inline', text: 'TA 至少勾 2 个' })
      ]),
      el('div', { class: 'row', style: { gap: '8px', alignItems: 'center' } }, [maxInput, el('span', { class: 'ask-sub', text: '个' })])
    ]);
    node.appendChild(maxField);

    /* ---- 回答时间 ---- */
    let delayMode = draft.delayMode === 'custom' ? 'custom' : 'random';
    const segDelay = el('div', { class: 'ask-seg' });
    const delayBtns = [['random', '随机'], ['custom', '自定义']].map(([k, label]) => {
      const b = el('button', { class: 'ask-seg-btn' + (k === delayMode ? ' on' : ''), onclick: () => {
        delayMode = k;
        delayBtns.forEach((x) => x.classList.toggle('on', x.dataset.k === k));
        syncDelay();
      } }, [label]);
      b.dataset.k = k;
      segDelay.appendChild(b);
      return b;
    });
    let delayValue = Number(draft.delayValue) || 5;
    let delayUnit = draft.delayUnit === 'min' ? 'min' : 'sec';
    const delayNum = el('input', { class: 'input', type: 'number', min: '1', max: '9999', value: String(delayValue), style: { flex: '1', minWidth: '0' } });
    delayNum.addEventListener('input', () => { delayValue = Number(delayNum.value) || 1; });
    const unitBtns = [['sec', '秒'], ['min', '分钟']].map(([k, label]) => {
      const b = el('button', { class: 'ask-seg-btn' + (k === delayUnit ? ' on' : ''), onclick: () => {
        delayUnit = k;
        unitBtns.forEach((x) => x.classList.toggle('on', x.dataset.k === k));
      } }, [label]);
      b.dataset.k = k;
      return b;
    });
    const unitSeg = el('div', { class: 'ask-seg tight' }, unitBtns);
    const delayCustom = el('div', { class: 'row', style: { gap: '8px' } }, [delayNum, unitSeg]);
    node.appendChild(el('div', { class: 'ask-field' }, [
      el('div', { class: 'ask-lb', style: { display: 'inline-flex', gap: '8px' } }, [
        el('span', { text: '回答时间' }),
        el('span', { class: 'ask-sub inline', text: 'TA 要隔多久才回答你' })
      ]),
      segDelay,
      delayCustom
    ]));

    /* ---- 历史消息：过往问过的问题和 TA 的选择（点击展开/收起） ---- */
    const pastAsks = messages.filter((x) => x.type === 'ask').sort((a, b) => b.ts - a.ts);
    const histList = el('div', { class: 'ask-history-list', style: { display: 'none' } });
    const p2 = (n) => String(n).padStart(2, '0');
    const fmtAskTs = (ts) => {
      const d = new Date(ts);
      return `${d.getFullYear()}/${p2(d.getMonth() + 1)}/${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
    };
    if (pastAsks.length) {
      pastAsks.forEach((x) => {
        const typeLabel = x.askType === 'text' ? '文字题' : x.askType === 'multi' ? '多选题' : '单选题';
        const choice = x.askType === 'text'
          ? ((x.askCardsText || []).join('、') || '未回答')
          : ((x.askAnswer || []).join('、') || (x.askIgnored ? '没有回答' : '未回答'));
        histList.appendChild(el('div', { class: 'ask-history-item' }, [
          el('div', { class: 'ask-history-meta' }, [
            el('span', { class: 'ask-history-type', text: typeLabel }),
            el('span', { class: 'ask-history-date', text: fmtAskTs(x.ts) })
          ]),
          el('div', { class: 'ask-history-q', text: x.text || '' }),
          el('div', { class: 'ask-history-a', text: `TA：${choice}` })
        ]));
      });
    } else {
      histList.appendChild(el('div', { class: 'ask-history-empty', text: '还没有提问记录' }));
    }
    const histHead = el('div', { class: 'ask-history-head' }, [
      el('span', { text: `历史消息（${pastAsks.length}）` }),
      el('span', { class: 'ask-history-arr', text: '›' })
    ]);
    histHead.addEventListener('click', () => {
      const open = histList.style.display === 'none';
      histList.style.display = open ? '' : 'none';
      histHead.classList.toggle('open', open);
    });
    node.appendChild(el('div', { class: 'ask-field' }, [
      el('div', { class: 'ask-lb', style: { display: 'inline-flex', gap: '8px' } }, [
        el('span', { text: '历史消息' }),
        el('span', { class: 'ask-sub inline', text: '过往的问题和 TA 选了什么' })
      ]),
      histHead,
      histList
    ]));

    /* ---- 题型联动 ---- */
    function syncType() {
      const isText = type === 'text';
      hint.textContent = isText
        ? 'TA 会用字卡库「主字卡」里的字卡回答（1~8 张，多张之间空一格）'
        : type === 'multi'
          ? `TA 会从下面的答案里勾几个回答（2~${Math.max(2, maxPick)} 个）`
          : 'TA 会从下面的答案里选一个回答';
      answerField.style.display = isText ? 'none' : '';
      maxField.style.display = type === 'multi' ? '' : 'none';
      qInput.placeholder = isText ? '写下你想问 TA 的话…' : '写下你的问题…';
      optsInput.placeholder = '一行一个答案\n例如：\n在\n不在\n嗯嗯嗯';
      if (type === 'multi') {
        const sub = answerField.querySelector('.ask-sub.inline');
        if (sub) sub.textContent = 'TA 会从里面勾几个回答';
      } else {
        const sub = answerField.querySelector('.ask-sub.inline');
        if (sub) sub.textContent = 'TA 会从里面选一个回答';
      }
    }
    function syncDelay() {
      delayCustom.style.display = delayMode === 'custom' ? '' : 'none';
    }
    syncType();
    syncDelay();

    /* ---- 底部按钮 ---- */
    function submit() {
      const q = qInput.value.trim();
      if (!q) return toast('先写一下你想问什么');
      let options = null;
      if (type !== 'text') {
        options = (optsInput.value || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        if (options.length < 2) return toast('至少写两个答案');
        if (options.length > 8) return toast('答案不要超过 8 个');
      }
      if (type === 'multi') {
        maxPick = Math.max(2, Math.min(options.length, Number(maxPick) || 2));
      }
      let askDelayMs = null;
      if (delayMode === 'custom') {
        const v = Math.max(1, Number(delayValue) || 1);
        askDelayMs = v * (delayUnit === 'min' ? 60000 : 1000);
      }
      // 记住草稿
      askDraft = {
        askType: type,
        text: repeat ? q : '',
        options: repeat ? (optsInput.value || '') : '',
        maxPick,
        repeat,
        delayMode,
        delayValue,
        delayUnit
      };
      kvSet('askDraft', askDraft).catch(() => {});

      const payload = {
        askType: type,
        text: q,
        options,
        askMaxPick: type === 'multi' ? maxPick : 1,
        askDelayMs
      };
      sendAsk(payload);
      ctl.close();
    }

    const foot = el('div', { class: 'ask-foot' }, [
      el('button', { class: 'btn ask-cancel', onclick: () => ctl.close() }, ['取消']),
      el('button', { class: 'btn ask-send', onclick: submit }, ['发送提问'])
    ]);

    const ctl = sheet({ title: '问问TA', node, foot: foot });
  }

  async function sendAsk({ askType, text, options, askMaxPick, askDelayMs }) {
    const m = await sched.addMessage({
      role: 'me', type: 'ask', askType, text, options,
      askMaxPick: askMaxPick || 1, askDelayMs: askDelayMs || null,
      askAnswered: false
    });
    await sched.replyTo(m);
  }

  async function sendTransfer() {
    const name = state.role.name || 'TA';
    const r = await askMoney({ title: '转账给 ' + name, noteDefault: '给你花' });
    if (!r) return;
    const m = await sched.addMessage({ role: 'me', type: 'transfer', amount: r.amount, note: r.note, pay: 'pending' });
    // TA 按概率收下
    setTimeout(async () => {
      if (!chance(78)) return;
      const cur = (await all('messages')).find((x) => x.id === m.id);
      if (!cur || cur.pay === 'done') return;
      await sched.updateMessage(m.id, { pay: 'done' });
    }, rndInt(2500, 6000));
    await sched.replyTo(m);
  }

  async function sendPacket() {
    const name = state.role.name || 'TA';
    const r = await askMoney({ title: '发红包 · ' + name, noteDefault: '恭喜发财，大吉大利' });
    if (!r) return;
    const m = await sched.addMessage({ role: 'me', type: 'packet', amount: r.amount, note: r.note, pay: 'pending' });
    // TA 按概率领取
    setTimeout(async () => {
      if (!chance(85)) return;
      const cur = (await all('messages')).find((x) => x.id === m.id);
      if (!cur || cur.pay === 'done') return;
      await sched.updateMessage(m.id, { pay: 'done' });
    }, rndInt(1500, 4000));
    await sched.replyTo(m);
  }

  /* ---------------- 更多菜单 ---------------- */
  /* ---------- 聊天装扮：就地改背景 / 头像 / 气泡，不用跳去装扮页 ---------- */
  async function openDressSheet() {
    const s = state.skin;

    /* 改完任何一项：刷 CSS 变量 + 重读头像 + 重绘消息区（即时生效）
       返回自定义气泡 CSS 是否真的匹配到了气泡节点 */
    const refresh = async () => {
      const bubOk = await applySkin();
      avSrc = await roleAvatarSrc();
      defaultMyAvSrc = s.avatarMeId ? await mediaURL(s.avatarMeId) : '';
      myAvSrc = state.role.chatAvatarMeId ? await mediaURL(state.role.chatAvatarMeId) : defaultMyAvSrc;
      avatar.innerHTML = '';
      if (avSrc) avatar.appendChild(el('img', { src: avSrc }));
      else avatar.appendChild(document.createTextNode((state.role.name || 'TA').slice(0, 1)));
      rerenderAll();
      return bubOk;
    };

    /* 头像：TA = role.avatarId，我 = skin.avatarMeId */
    const pickAvatar = async (who) => {
      const f = await openFile({ accept: 'image/*' });
      if (!f) return;
      const { blob, w, h } = await compressImage(f, 480, 0.88);
      if (who === 'ta') {
        const old = state.role.avatarId;
        state.role.avatarId = await saveMedia(blob, { type: 'image', w, h, source: 'avatar', name: 'TA头像' });
        await saveRole();
        if (old && old !== state.role.avatarId) delMedia(old);
      } else {
        const old = s.avatarMeId;
        s.avatarMeId = await saveMedia(blob, { type: 'image', w, h, source: 'avatar', name: '我的头像' });
        await saveSkin();
        if (old && old !== s.avatarMeId) delMedia(old);
      }
      await refresh(); toast('头像已换');
    };
    const resetAvatar = async (who) => {
      if (who === 'ta') { state.role.avatarId = null; await saveRole(); }
      else { if (s.avatarMeId) delMedia(s.avatarMeId); s.avatarMeId = null; await saveSkin(); }
      await refresh(); toast('已还原默认头像');
    };

    /* 聊天背景（chatWallpaperId） */
    const pickWall = async () => {
      const f = await openFile({ accept: 'image/*' });
      if (!f) return;
      const { blob, w, h } = await compressImage(f, 1080, 0.86);
      const old = s.chatWallpaperId;
      s.chatWallpaperId = await saveMedia(blob, { type: 'image', w, h, source: 'wallpaper', name: '聊天背景' });
      await saveSkin();
      if (old && old !== s.chatWallpaperId) delMedia(old);
      await refresh(); toast('背景已换上');
    };
    const clearWall = async () => {
      if (!s.chatWallpaperId) { toast('当前就是默认背景'); return; }
      const old = s.chatWallpaperId;
      s.chatWallpaperId = null; await saveSkin(); delMedia(old);
      await refresh(); toast('已恢复默认背景');
    };

    /* 色板 chip 行（点一下即存即生效并重画高亮） */
    const chipRow = (colors, getVal, setVal) => {
      const row = el('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap' } });
      const paintRow = () => {
        row.innerHTML = '';
        colors.forEach((c) => {
          row.appendChild(el('div', {
            class: 'chip' + (getVal() === c.v ? ' on' : ''),
            style: { background: c.bg || c.v, width: '32px', height: '24px', border: c.border ? '1px solid #d0d0cc' : 'none' },
            title: c.label,
            onclick: async () => { setVal(c.v); await saveSkin(); await refresh(); paintRow(); }
          }));
        });
      };
      paintRow();
      return row;
    };
    const section = (title, ...nodes) => el('div', { class: 'field', style: { marginBottom: '14px' } }, [
      el('label', { text: title }), ...nodes
    ]);

    const ME_COLORS = [
      { v: 'linear-gradient(135deg,#1c1e22,#3c4048)', label: '默认深灰' },
      { v: '#16181c', label: '纯黑', border: true },
      { v: '#1f6feb', label: '蓝' },
      { v: '#7c3aed', label: '紫' },
      { v: '#db2777', label: '玫红' },
      { v: '#059669', label: '绿' }
    ];
    const TA_COLORS = [
      { v: '#ffffff', label: '白', border: true },
      { v: '#fff7e6', label: '米黄', border: true },
      { v: '#e8f4ff', label: '浅蓝', border: true },
      { v: '#ffeef5', label: '浅粉', border: true },
      { v: '#f3ecff', label: '浅紫', border: true },
      { v: '#16181c', label: '纯黑' }
    ];
    const RADIUSES = [{ v: 8, label: '小' }, { v: 15, label: '中' }, { v: 24, label: '大' }, { v: 30, label: '圆润' }];
    const SHAPES = [{ v: 'circle', label: '圆形' }, { v: 'rounded', label: '圆角方' }];

    const wallUrl = s.chatWallpaperId ? await mediaURL(s.chatWallpaperId) : '';
    const taAvUrl = state.role.avatarId ? await mediaURL(state.role.avatarId) : '';
    const myAvUrl = s.avatarMeId ? await mediaURL(s.avatarMeId) : '';

    const avPreview = (url, fallback) => el('div', {
      style: {
        width: '44px', height: '44px', borderRadius: 'var(--avatar-radius)', flex: 'none',
        background: '#f0efea', display: 'flex', alignItems: 'center', justifyContent: 'center',
        overflow: 'hidden', fontSize: '17px', color: 'var(--txt-mute)'
      }
    }, [url ? el('img', { src: url, style: { width: '100%', height: '100%', objectFit: 'cover' } }) : fallback]);
    const avLine = (label, url, fallback, pick, reset) => el('div', {
      class: 'row', style: { gap: '10px', alignItems: 'center', marginBottom: '8px' }
    }, [
      avPreview(url, fallback),
      el('div', { style: { flex: '1', minWidth: '0' } }, [
        el('div', { class: 'small', text: label }),
        el('div', { class: 'small muted', text: url ? '已设置 · 点替换' : '默认文字头像' })
      ]),
      el('button', { class: 'btn sm', onclick: pick }, ['选图']),
      url ? el('button', { class: 'btn sm', onclick: reset }, ['还原']) : null
    ]);

    sheet({
      title: '聊天装扮',
      node: el('div', {}, [
        section('聊天背景',
          el('div', { class: 'row', style: { gap: '10px', alignItems: 'center' } }, [
            el('div', {
              style: {
                width: '64px', height: '44px', borderRadius: '8px', flex: 'none', border: '1px solid var(--line)',
                background: wallUrl ? `url("${wallUrl}") center/cover` : 'var(--bg-soft)'
              }
            }),
            el('div', { style: { flex: '1', minWidth: '0' } }, [
              el('div', { class: 'small', text: wallUrl ? '自定义背景' : '默认背景' }),
              el('div', { class: 'small muted', text: '铺在消息区后面' })
            ]),
            el('button', { class: 'btn sm', onclick: pickWall }, ['选图']),
            wallUrl ? el('button', { class: 'btn sm', onclick: clearWall }, ['清除']) : null
          ]),
          // 位置与缩放（原装扮页「聊天壁纸」整块搬来）
          bgAdjust('chatWallX', 'chatWallY', 'chatWallZoom', !!s.chatWallpaperId)),

        section('头像',
          avLine('TA 的头像', taAvUrl, (state.role.name || 'TA').slice(0, 1), () => pickAvatar('ta'), () => resetAvatar('ta')),
          avLine('我的头像', myAvUrl, (state.role.chatNicknameMe || '我').slice(0, 1), () => pickAvatar('me'), () => resetAvatar('me')),
          el('div', { class: 'row', style: { gap: '8px', alignItems: 'center' } }, [
            el('span', { class: 'small muted', style: { flex: 'none' }, text: '形状' }),
            chipRow(SHAPES, () => s.avatarShape, (v) => { s.avatarShape = v; })
          ])),

        section('气泡 · 我方',
          chipRow(ME_COLORS, () => s.bubbleMe, (v) => { s.bubbleMe = v; }),
          el('div', { class: 'row', style: { gap: '8px', alignItems: 'center', marginTop: '8px' } }, [
            el('span', { class: 'small muted', style: { flex: 'none' }, text: '文字' }),
            chipRow([{ v: '#ffffff', label: '白', border: true }, { v: '#16181c', label: '黑' }],
              () => s.bubbleMeTxt, (v) => { s.bubbleMeTxt = v; })
          ]),
          el('button', { class: 'btn sm', style: 'margin-top:8px', onclick: () => openHsvSheet('me') },
            ['自定义颜色（HSV 色相/饱和度/明度）'])),

        section('气泡 · TA方',
          chipRow(TA_COLORS, () => s.bubbleTa, (v) => { s.bubbleTa = v; }),
          el('div', { class: 'row', style: { gap: '8px', alignItems: 'center', marginTop: '8px' } }, [
            el('span', { class: 'small muted', style: { flex: 'none' }, text: '文字' }),
            chipRow([{ v: '#16181c', label: '黑' }, { v: '#ffffff', label: '白', border: true }],
              () => s.bubbleTaTxt, (v) => { s.bubbleTaTxt = v; })
          ]),
          el('button', { class: 'btn sm', style: 'margin-top:8px', onclick: () => openHsvSheet('ta') },
            ['自定义颜色（HSV 色相/饱和度/明度）'])),

        section('气泡圆角',
          chipRow(RADIUSES, () => s.bubbleRadius, (v) => { s.bubbleRadius = v; })),

        // 自定义气泡 CSS（原装扮页整块搬来）
        (() => {
          const ta = el('textarea', {
            class: 'input', rows: '3', value: s.bubbleCss || '',
            placeholder: '例：border-radius:20px;box-shadow:0 2px 8px rgba(0,0,0,.1)\n类名支持 .message-received / .message-sent / .me / .friend / .reply-content 等写法',
            style: { fontFamily: 'ui-monospace,Menlo,monospace', fontSize: '12.5px', lineHeight: '1.6', resize: 'vertical' }
          });
          return section('自定义气泡样式（CSS）',
            ta,
            el('div', { class: 'row', style: { gap: '8px', marginTop: '8px' } }, [
              el('button', { class: 'btn sm', onclick: async () => {
                s.bubbleCss = ta.value; await saveSkin();
                const ok = await refresh();
                toast(ok ? '已应用气泡样式' : '这段 CSS 没匹配到气泡：把类名换成 .message-received / .message-sent / .me / .content 这类');
              } }, ['应用']),
              el('button', { class: 'btn sm', onclick: async () => { ta.value = ''; s.bubbleCss = ''; await saveSkin(); await refresh(); toast('已清空'); } }, ['清空'])
            ]));
        })(),

        el('div', { class: 'small muted', text: '整体背景与恢复默认在「装扮与主题」页。' })
      ]),
      actions: [{
        label: '整体背景 / 恢复默认（装扮页）', icon: 'IC-MIO-013',
        onSelect: () => go('/skin')
      }]
    });
  }

  function moreMenu() {
    actionSheet('更多', [
      { label: '聊天装扮', icon: 'IC-MIO-013', onSelect: openDressSheet },
      { label: '让他截图发朋友圈', icon: 'IC-MOM-001', onSelect: taShotMoments },
      { label: '我的表情库', icon: 'IC-CHT-008', onSelect: openStickerPicker },
      { label: '让 TA 随机发一张字卡', icon: 'IC-CRD-002', onSelect: forceRandomCard },
      { label: '拍一拍', icon: 'IC-CHT-011', onSelect: openPatPicker },
      { label: '通话记录', icon: 'IC-MIO-018', onSelect: () => callHistory() },
      { label: '发送语音', icon: 'IC-CHT-003', onSelect: sendVoice },
      { label: '他的相册', icon: 'IC-MIO-015', onSelect: () => go('/album?from=ta') },
      { label: '角色设置', icon: 'IC-MIO-014', onSelect: () => go('/role') },
      { label: '导出聊天记录', icon: 'IC-MIO-009', onSelect: exportChat },
      { label: '导入聊天记录', icon: 'IC-MIO-010', onSelect: importChat },
      { label: '删除全部聊天记录', icon: 'IC-CRD-007', danger: true, onSelect: clearChat }
    ]);
  }

  /** 让 TA 用自己的视角截图，发成一条朋友圈 */
  async function taShotMoments() {
    try {
      await taPostChatShot();
      toast('TA 把这段聊天发到了朋友圈');
    } catch (err) {
      toast(err && err.message ? err.message : '截图失败');
    }
  }

  async function forceRandomCard() {
    const cards = (await all('cards')).filter((c) => c.enabled && c.kind === 'text');
    if (!cards.length) { alertBox({ title: '字卡库是空的', text: '先去「字卡库」添加几张字卡，TA 才有话可说。' }); return; }
    const c = cards[Math.floor(Math.random() * cards.length)];
    await sched.addMessage({ role: 'ta', type: 'text', text: fillNick(c.content) });
    c.count = (c.count || 0) + 1;
    await put('cards', c);
  }

  async function patTa() {
    /* 双击 TA 头像 → 落库存原始模板（pat:1），渲染时我的视角替换：自己显示「我」 */
    const sel = getMePatSel();
    await sched.addMessage({ role: 'sys', type: 'sys', pat: 1, text: sel || '"u" 拍了拍 "t"' });
  }
  async function patMe() {
    /* 双击自己头像 → 拍自己，同样存模板 */
    await sched.addMessage({ role: 'sys', type: 'sys', pat: 1, text: '"u" 悄悄戳了戳自己' });
  }

  /* ---------------- 拍一拍面板 ----------------
     「更多 → 拍一拍」打开：Ta 的拍一拍（TA 拍我时随机用）/ 我的拍一拍（点击直接发，
     也可设为默认后双击 TA 头像发）+ 包裹符号选择与自定义（参考输入法样式）。 */
  function openPatPicker() {
    let tab = 'me';
    const node = el('div');

    function taRow(t, badge) {
      return el('div', { class: 'card-item' }, [
        el('div', { class: 'ct' }, [
          el('span', { text: formatPat(fillNickPat(t)) }),
          el('div', { class: 'row', style: { gap: '6px', marginTop: '5px' } }, [el('span', { class: 'badge', text: badge })])
        ])
      ]);
    }
    /* 我的拍一拍条目：点击 = 选择（双击 TA 头像就发这条）；× 删除（自定义） */
    function meRow(t, badge, sel, removable) {
      const chosen = sel === t;
      return el('div', { class: 'card-item', onclick: () => {
        setMePatSel(chosen ? null : t);
        toast(chosen ? '已取消，双击头像用默认' : '已选择，双击头像就发这条');
        render();
      } }, [
        el('div', { class: 'ct' }, [
          el('span', { text: formatPat(fillNickPat(t)) }),
          el('div', { class: 'row', style: { gap: '6px', marginTop: '5px', flexWrap: 'wrap' } }, [
            el('span', { class: 'badge', text: badge }),
            chosen ? el('span', { class: 'badge', style: { color: 'var(--primary)', borderColor: 'var(--primary)' }, text: '已选择' }) : null,
            removable ? el('button', { class: 'btn sm', style: { color: 'var(--danger)' }, onclick: (e) => {
              e.stopPropagation();
              removeMePat(t);
              if (getMePatSel() === t) setMePatSel(null);
              render();
            } }, ['删除']) : null
          ])
        ])
      ]);
    }

    /* 符号选择行：预设 + 自定义，点选一个作为前后包裹符号 */
    function symRow() {
      const row = el('div', { class: 'pat-syms' });
      const selSym = getPatSymSel();
      patSyms().forEach((s) => row.appendChild(el('button', {
        class: 'pat-sym' + (selSym === s ? ' on' : ''), text: s,
        onclick: () => { setPatSymSel(s); render(); }
      })));
      return row;
    }

    function render() {
      node.innerHTML = '';
      const tabs = el('div', { class: 'chips', style: { gap: '8px', marginBottom: '10px' } });
      [['ta', 'Ta 的拍一拍'], ['me', '我的拍一拍']].forEach(([k, label]) => {
        tabs.appendChild(el('button', { class: 'chip' + (tab === k ? ' on' : ''), onclick: () => { tab = k; render(); } }, [label]));
      });
      node.appendChild(tabs);

      if (tab === 'ta') {
        node.appendChild(el('div', { class: 'hint', text: 'TA 拍一拍你时会从这里随机抽一条（格式：名字 + 动作，前后带符号）；要添加/删除自定义文案，去 字卡库 → 拍一拍 → 自定义字卡。' }));
        const list = el('div', { class: 'card flush', style: { marginTop: '10px' } });
        patPresets().forEach((t) => list.appendChild(taRow(t, '预设')));
        patCustoms().forEach((t) => list.appendChild(taRow(t, '自定义')));
        node.appendChild(list);
        node.appendChild(el('div', { class: 'hint', style: { marginTop: '10px' }, text: 'TA 拍你和你拍 TA 用同一个包裹符号，在「我的拍一拍」页签里换。' }));
      } else {
        const sel = getMePatSel();
        node.appendChild(el('div', { class: 'hint', text: '点一条选择，之后双击 TA 的头像就发这条；自己显示为「我」，对方显示昵称。没选过就是默认的拍一拍。' }));
        const list = el('div', { class: 'card flush', style: { marginTop: '10px' } });
        mePatPresets().forEach((t) => list.appendChild(meRow(t, '预设', sel, false)));
        mePatCustoms().forEach((t) => list.appendChild(meRow(t, '自定义', sel, true)));
        node.appendChild(list);

        /* 包裹符号 */
        node.appendChild(el('div', { class: 'hint', style: { marginTop: '14px' }, text: '前后包裹符号（点一个选用）：' }));
        node.appendChild(symRow());
        const symInput = el('input', { class: 'input', placeholder: '输入符号或 emoji，如 ☆、✨' });
        node.appendChild(el('div', { class: 'field', style: { marginTop: '8px' } }, [
          symInput,
          el('button', { class: 'btn sm primary', style: { marginTop: '8px' }, onclick: () => {
            const v = symInput.value.trim();
            if (!v) return toast('先输入一个符号');
            if (patSyms().includes(v)) { setPatSymSel(v); render(); return toast('已经在了，已为你选用'); }
            addPatSym(v);
            toast('已添加并选用');
            render();
          } }, ['添加'])
        ]));

        /* 自定义动作内容 */
        const input = el('input', { class: 'input', placeholder: '写动作内容，如：揉了揉 "t" 的头发' });
        node.appendChild(el('div', { class: 'field', style: { marginTop: '10px' } }, [
          input,
          el('button', { class: 'btn sm primary', style: { marginTop: '8px' }, onclick: () => {
            const v = input.value.trim();
            if (!v) return toast('先写点什么');
            addMePat(v);
            toast('已加入我的拍一拍');
            render();
          } }, ['添加'])
        ]));
        if (sel) {
          node.appendChild(el('button', { class: 'btn sm block', style: { marginTop: '8px' }, onclick: () => { setMePatSel(null); toast('双击头像恢复默认'); render(); } }, ['恢复双击头像默认']));
        }
      }
    }

    render();
    const ctl = sheet({ title: '拍一拍', node });
  }

  /* 我的颜文字/emoji 添加与管理（独立于字卡库，默认为空） */
  function openMeTextLibSheet(lib, isKm) {
    const node = el('div');
    function render() {
      node.innerHTML = '';
      const input = el('input', { class: 'input', placeholder: isKm ? '写一个颜文字，例如：(๑•́ ₃ •̀๑)' : '输入一个 emoji，例如：🫶' });
      node.appendChild(el('div', { class: 'field' }, [
        input,
        el('button', { class: 'btn sm primary', style: { marginTop: '8px' }, onclick: () => {
          const v = input.value.trim();
          if (!v) return toast('先写点什么');
          if (lib.list().includes(v)) { toast('已经有一条一样的了'); return; }
          lib.save(lib.list().concat([v]));
          toast('已加入');
          render();
        } }, ['添加'])
      ]));
      const arr = lib.list();
      if (!arr.length) {
        node.appendChild(el('div', { class: 'empty', style: { marginTop: '10px' } }, [
          el('div', { class: 'e-h', text: '还是空的' }),
          el('div', { class: 'e-p', text: '在上面写一条，点「添加」' })
        ]));
      } else {
        const list = el('div', { class: 'card flush', style: { marginTop: '10px' } });
        arr.forEach((t) => list.appendChild(el('div', { class: 'card-item' }, [
          el('div', { class: 'ct' }, [el('span', { text: t })]),
          el('button', { class: 'btn sm', style: { color: 'var(--danger)' }, onclick: () => { lib.save(lib.list().filter((x) => x !== t)); render(); } }, ['删除'])
        ])));
        node.appendChild(list);
      }
    }
    render();
    sheet({ title: isKm ? '我的颜文字' : '我的 emoji', node, actions: [] });
  }

  /* ---------------- 语音 ----------------
     手机端直接录音（MediaRecorder），不支持录音的环境退回到「从文件选择音频」。 */
  async function sendVoice() {
    if (!canRecord()) {
      // 手机浏览器只在 https（或 localhost）下才允许调用麦克风
      const secure = location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname);
      toast(secure ? '这个浏览器不支持录音，改成从文件里选音频' : '录音需要 https 打开页面（当前是 http），先改成从文件里选音频');
      return sendVoiceFile();
    }
    openVoiceSheet();
  }

  function canRecord() {
    return typeof MediaRecorder !== 'undefined'
      && !!navigator.mediaDevices
      && typeof navigator.mediaDevices.getUserMedia === 'function';
  }

  function pickRecMime() {
    const list = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/aac'];
    for (const m of list) {
      try { if (MediaRecorder.isTypeSupported(m)) return m; } catch {}
    }
    return '';
  }

  async function sendVoiceFile() {
    const file = await openFile({ accept: 'audio/*' });
    if (!file) return;
    const buf = await readBuf(file);
    const blob = new Blob([buf], { type: file.type || 'audio/mpeg' });
    const dur = await probeDuration(blob);
    await postVoice(blob, dur, file.name);
  }

  async function postVoice(blob, dur, name) {
    const id = await saveMedia(blob, { type: 'audio', duration: dur, source: 'me', name: name || '录音' });
    const m = await sched.addMessage({ role: 'me', type: 'voice', mediaId: id });
    await sched.replyTo(m);
  }

  function openVoiceSheet() {
    let stream = null, rec = null, chunks = [], t0 = 0, timer = null, blob = null, dur = 0, url = null;

    const timeEl = el('div', { class: 'rec-time', text: '00:00' });
    const pulse = el('div', { class: 'rec-pulse' }, [el('span'), el('span'), el('span')]);
    pulse.style.visibility = 'hidden';
    const hint = el('div', { class: 'rec-hint', text: '点「开始录音」，对着手机说话' });
    const audio = el('audio', { class: 'rec-audio' });
    audio.controls = true;
    audio.style.display = 'none';
    const mainBtn = el('button', { class: 'btn block', text: '开始录音' });
    const ops = el('div', { class: 'rec-ops' });
    ops.style.display = 'none';

    const node = el('div', { class: 'rec-box' }, [timeEl, pulse, hint, audio, mainBtn, ops]);
    let closed = false;
    const ctl = sheet({ title: '发送语音', node, onClose: () => {
      closed = true;
      if (rec && rec.state !== 'inactive') { rec.onstop = null; rec.stop(); rec = null; }
      stopStream();
      if (url) URL.revokeObjectURL(url);
    } });

    const paint = () => {
      const s = Math.floor((Date.now() - t0) / 1000);
      timeEl.textContent = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
      if (s >= 60) stop();
    };

    function stopStream() {
      if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
      if (timer) { clearInterval(timer); timer = null; }
    }

    mainBtn.onclick = async () => {
      if (rec) return stop();
      mainBtn.disabled = true;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const mime = pickRecMime();
        rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
        chunks = [];
        rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
        rec.onstop = finish;
        rec.start();
        t0 = Date.now();
        timer = setInterval(paint, 200);
        paint();
        mainBtn.textContent = '停止录音';
        mainBtn.classList.add('danger');
        hint.textContent = '正在录音…';
        pulse.style.visibility = 'visible';
      } catch (err) {
        stopStream();
        hint.textContent = '没能打开麦克风，可以改用文件里的音频';
        mainBtn.textContent = '从文件选择';
        mainBtn.classList.remove('danger');
        mainBtn.onclick = () => { ctl.close(); sendVoiceFile(); };
        toast('无法使用麦克风：' + (err && err.message ? err.message : err));
      } finally {
        mainBtn.disabled = false;
      }
    };

    function stop() {
      if (timer) { clearInterval(timer); timer = null; }
      dur = Math.max(1, Math.round((Date.now() - t0) / 100) / 10);
      if (rec && rec.state !== 'inactive') rec.stop();
      stopStream();
    }

    function finish() {
      if (closed) return;
      rec = null;
      pulse.style.visibility = 'hidden';
      const type = (chunks[0] && chunks[0].type) || 'audio/webm';
      blob = new Blob(chunks, { type });
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(blob);
      audio.src = url;
      audio.style.display = '';
      timeEl.textContent = dur.toFixed(1) + ' 秒';
      hint.textContent = '试听一下，不满意可以重录';
      mainBtn.style.display = 'none';
      ops.style.display = 'flex';
      ops.innerHTML = '';
      ops.appendChild(el('button', { class: 'btn block', text: '重录', onclick: reset }));
      ops.appendChild(el('button', { class: 'btn block primary', text: '发送', onclick: async () => {
        if (!blob) return;
        const b = blob, d = dur;
        ctl.close();
        await postVoice(b, d, '录音');
      } }));
    }

    function reset() {
      if (url) { URL.revokeObjectURL(url); url = null; }
      blob = null; dur = 0; chunks = [];
      audio.removeAttribute('src');
      audio.style.display = 'none';
      timeEl.textContent = '00:00';
      hint.textContent = '点「开始录音」，对着手机说话';
      ops.style.display = 'none';
      mainBtn.style.display = '';
      mainBtn.textContent = '开始录音';
      mainBtn.classList.remove('danger');
    }
  }

  /* ---------------- 聊天记录导出 / 导入 ---------------- */
  async function exportChat() {
    const list = (await all('messages')).filter((m) => m.type !== 'tong');   // 聊天导出不含通牌出牌
    if (!list.length) { toast('还没有聊天记录'); return; }
    toast('正在打包…');
    try {
      // 只带上消息里实际用到的媒体（表情包 / 语音 / 图片）
      const used = new Set();
      list.forEach((m) => { if (m.mediaId) used.add(m.mediaId); });
      const mediaRows = (await all('media')).filter((r) => used.has(r.id));

      const files = [];
      for (const r of mediaRows) {
        if (!r.blob) continue;
        files.push({ name: `media/${r.id}`, data: new Uint8Array(await r.blob.arrayBuffer()) });
      }
      const mediaMeta = mediaRows.map((r) => { const { blob, ...meta } = r; void blob; return meta; });

      files.push({
        name: 'chat.json',
        data: new TextEncoder().encode(JSON.stringify({
          app: '字卡传信', kind: 'chat', version: 1, exportedAt: Date.now(),
          count: list.length, messages: list, media: mediaMeta
        }))
      });

      const name = `字卡传信-聊天记录-${new Date().toISOString().slice(0, 10)}.zip`;
      downloadBlob(makeZip(files), name);
      toast(`已导出 ${list.length} 条消息`);
    } catch (err) {
      alertBox({ title: '导出失败', text: String(err.message || err) });
    }
  }

  async function importChat() {
    const file = await openFile({ accept: '.zip,application/zip' });
    if (!file) return;
    toast('正在读取…');
    try {
      const files = readZip(await readBuf(file));
      const chatFile = files.find((f) => f.name === 'chat.json');
      if (!chatFile) throw new Error('备份里没有 chat.json，可能不是聊天记录备份');

      const parsed = JSON.parse(new TextDecoder().decode(chatFile.data));
      const incoming = parsed.messages || [];
      if (!incoming.length) throw new Error('备份里没有消息');

      const mediaFiles = new Map(files.filter((f) => f.name.startsWith('media/')).map((f) => [f.name.slice(6), f]));
      const mediaRows = (parsed.media || []).map((meta) => {
        const f = mediaFiles.get(meta.id);
        return f ? { ...meta, blob: new Blob([f.data], { type: meta.mime || 'application/octet-stream' }) } : { ...meta };
      }).filter((r) => r.blob || r.url);

      const yes = await confirmBox({
        title: '导入聊天记录',
        text: `将导入 ${incoming.length} 条消息${mediaRows.length ? `与 ${mediaRows.length} 个媒体文件` : ''}。现有聊天记录会保留，重复消息自动跳过。`,
        okText: '导入'
      });
      if (!yes) return;

      if (mediaRows.length) await bulkPut('media', mediaRows);

      const existIds = new Set((await all('messages')).map((m) => m.id));
      const add = incoming.filter((m) => m && m.id && !existIds.has(m.id));
      await bulkPut('messages', add);

      messages = (await all('messages')).filter((m) => m.type !== 'tong' && !m.box).sort((a, b) => a.ts - b.ts);
      byId.clear();
      messages.forEach((m) => byId.set(m.id, m));
      rerenderAll();
      toast(add.length ? `已导入 ${add.length} 条消息` : '没有新的消息（全部已存在）');
    } catch (err) {
      alertBox({ title: '导入失败', text: String(err.message || err) });
    }
  }

  async function clearChat() {
    const yes = await confirmBox({ title: '删除全部聊天记录', text: '将删除全部聊天消息（字卡、相册、朋友圈、通牌出牌不受影响）。此操作不可撤销，建议先导出备份。', okText: '全部删除', danger: true });
    if (!yes) return;
    const { clear, bulkPut } = await import('../store.js');
    const list = await all('messages');
    const keep = list.filter((m) => m.type === 'tong');   // 通牌记录不属于聊天，别连带删掉
    await clear('messages');                              // 整表一次清空：原逐条 updateMessage+del 会开几千个并发事务堵死页面
    if (keep.length) await bulkPut('messages', keep);
    messages = []; byId.clear(); rerenderAll();
    toast('聊天记录已清空');
  }

  /* ---------------- 消息长按菜单 ---------------- */
  function msgMenu(m) {
    if (m.role === 'sys' || m.state === 'recalled' || multiMode) return;
    const row = scroll.querySelector(`.msg[data-id="${m.id}"]`);
    const anchor = row ? row.querySelector('.content') : null;
    if (anchor) openBubbleMenu(m, anchor);
  }

  let pendingQuote = null;   // 待引用：整条消息 {id,...} 或带片段 {id, frag}
  /* 取走当前引用（发送时用）：转成 quoteId/quoteText 字段并清空引用条 */
  function takeQuote() {
    const q = pendingQuote;
    pendingQuote = null;
    paintQuoteStrip();
    return q ? { quoteId: q.id, quoteText: q.frag || null } : { quoteId: null, quoteText: null };
  }

  /* ---------------- 资料卡 ---------------- */
  async function openProfile() {
    const av2 = await roleAvatarSrc();
    const node = el('div', {}, [
      el('div', { class: 'row', style: { gap: '12px', marginBottom: '12px' } }, [
        el('div', { class: 'avatar lg' }, [ av2 ? el('img', { src: av2 }) : document.createTextNode((state.role.name || 'TA').slice(0, 1)) ]),
        el('div', {}, [
          el('div', { style: { fontSize: '17px', fontWeight: '600' }, text: state.role.name || 'TA' }),
          el('div', { class: 'small muted', text: state.role.signature || '（没有签名）' }),
          el('div', { class: 'small', style: { color: roleStatusMeta(state.role.status).color, marginTop: '4px' }, text: state.role.status || '在线' })
        ])
      ]),
      el('div', { class: 'small muted', text: '相识 ' + Math.max(1, Math.floor((Date.now() - (state.role.metAt || Date.now())) / 86400000)) + ' 天' })
    ]);
    sheet({
      title: '资料卡',
      node,
      actions: [
        { label: '让 TA 随机发一张字卡', icon: 'IC-CRD-002', onSelect: forceRandomCard },
        { label: '拍一拍', icon: 'IC-CHT-011', onSelect: openPatPicker },
        { label: '编辑角色', icon: 'IC-MIO-014', onSelect: () => go('/role') }
      ]
    });
  }

  /* ---------------- 图片全屏 ---------------- */
  async function viewImage(mediaId) {
    const url = await mediaURL(mediaId);
    if (!url) return;
    const mask = el('div', { style: {
      position: 'fixed', inset: '0', background: 'rgba(0,0,0,.92)', zIndex: '80',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '18px'
    } }, [ el('img', { src: url, style: { maxWidth: '100%', maxHeight: '100%', borderRadius: '10px' } }) ]);
    mask.onclick = () => mask.remove();
    document.getElementById('layer-root').appendChild(mask);
  }

}

function cleanup() {
  cleanups.forEach((f) => { try { f(); } catch { /* ignore */ } });
  cleanups = [];
}

/* ================= 聊天详情页（右上角三个点进入） =================
   梦角头像（点击进资料页）/ 查找聊天内容（日期·文字）/ 消息免打扰 /
   设置聊天背景 / 更多功能（原三点菜单）/ 清空聊天记录 */
export async function pageChatDetail(view) {
  const av = await roleAvatarSrc();
  normalPage('chat-detail', { back: true, title: '聊天详情' });
  const wrap = el('div', { class: 'page' });

  /* 头像 + 备注：点击进入联系人的资料页 */
  wrap.appendChild(el('div', { class: 'card', style: { textAlign: 'center', cursor: 'pointer', padding: '18px 14px 14px' }, onclick: () => go('/role') }, [
    el('div', { style: { width: '76px', height: '76px', borderRadius: '50%', overflow: 'hidden', margin: '0 auto 9px', background: '#eef2f6', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '24px', color: '#8b95a3', boxShadow: '0 2px 10px rgba(31,41,55,.10)' } }, [
      av ? el('img', { src: av, style: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' } }) : document.createTextNode((state.role.name || 'TA').slice(0, 1))
    ]),
    el('div', { style: { fontWeight: '600', fontSize: '16px' }, text: state.role.name || 'TA' }),
    el('div', { class: 'tiny muted', style: { marginTop: '4px' }, text: '联系人 · 点击进入资料页' })
  ]));

  /* 功能行 */
  const nightRow = buildNightTimeRow();
  const list = el('div', { class: 'card flush' }, [
    row('查找聊天内容', '按日期跳转，或搜索文字定位', openChatSearch),
    switchRow('消息免打扰', state.role.chatMute, toggleMute),
    nightSwitchRow(nightRow),
    nightRow,
    row('设置当前聊天背景', '上传一张图片作为聊天壁纸', pickWallpaper),
    row('恢复默认背景', null, resetWallpaper),
    row('更多功能', '聊天装扮 · 截图发朋友圈 · 导出导入记录…', openMore),
    row('清空聊天记录', '删除本会话全部消息，无法恢复', clearMessages, true)
  ]);
  wrap.appendChild(list);

  /* 行间说明 */
  wrap.appendChild(el('div', { class: 'hint', style: { margin: '10px 4px' }, text: '免打扰关闭时，TA 的新消息才会弹系统通知；开启后聊天界面照常显示，只是不再打扰你。' }));

  view.appendChild(wrap);

  function row(title, sub, onclick, danger = false) {
    return el('div', { class: 'list-item', style: danger ? { color: '#d94848' } : {}, onclick }, [
      el('div', { class: 'li-main' }, [
        el('div', { class: 'li-title', text: title }),
        sub ? el('div', { class: 'li-sub', text: sub }) : null
      ]),
      iconImg('IC-MIO-004', 'chev')
    ]);
  }

  function switchRow(title, on, onToggle) {
    const sw = el('button', { class: 'sw' + (on ? ' on' : '') });
    sw.addEventListener('click', async (e) => {
      e.stopPropagation();
      sw.classList.toggle('on');
      await onToggle(sw.classList.contains('on'));
    });
    return el('div', { class: 'list-item', style: { cursor: 'default' } }, [
      el('div', { class: 'li-main' }, [
        el('div', { class: 'li-title', text: title }),
        el('div', { class: 'li-sub', text: '默认关闭；开启后不弹系统通知' })
      ]),
      sw
    ]);
  }

  async function toggleMute(on) {
    state.role.chatMute = !!on;
    await saveRole();
    toast(on ? '已开启免打扰' : '已关闭免打扰');
  }

  /* 夜间免打扰：开关 + 可调时段（默认 23:00–08:00，支持跨午夜） */
  function nightSwitchRow(nightRow) {
    const sw = el('button', { class: 'sw' + (state.role.nightMute ? ' on' : '') });
    sw.addEventListener('click', async (e) => {
      e.stopPropagation();
      sw.classList.toggle('on');
      state.role.nightMute = sw.classList.contains('on');
      await saveRole();
      nightRow.style.display = state.role.nightMute ? 'flex' : 'none';
      toast(state.role.nightMute ? '夜间免打扰已开启' : '夜间免打扰已关闭');
    });
    return el('div', { class: 'list-item', style: { cursor: 'default' } }, [
      el('div', { class: 'li-main' }, [
        el('div', { class: 'li-title', text: '夜间免打扰' }),
        el('div', { class: 'li-sub', text: '默认 23:00–08:00，开启后该时段不弹系统通知' })
      ]),
      sw
    ]);
  }

  function buildNightTimeRow() {
    const mk = (key, def) => {
      const inp = el('input', { class: 'input', type: 'time', value: state.role[key] || def, style: { flex: '1', minWidth: '0', padding: '7px 10px', fontSize: '14px' } });
      inp.addEventListener('change', async () => {
        state.role.nightMuteStart = startIn.value || '23:00';
        state.role.nightMuteEnd = endIn.value || '08:00';
        await saveRole();
        toast(`夜间免打扰时段：${state.role.nightMuteStart} – ${state.role.nightMuteEnd}`);
      });
      return inp;
    };
    const startIn = mk('nightMuteStart', '23:00');
    const endIn = mk('nightMuteEnd', '08:00');
    return el('div', { class: 'list-item', style: { cursor: 'default', display: state.role.nightMute ? 'flex' : 'none' } }, [
      el('div', { class: 'li-main' }, [
        el('div', { class: 'li-title', text: '免打扰时段' }),
        el('div', { class: 'row', style: { gap: '8px', marginTop: '7px' } }, [
          startIn,
          el('span', { class: 'small muted', style: { flexShrink: '0' }, text: '至' }),
          endIn
        ])
      ])
    ]);
  }

  /* ---------------- 查找聊天内容：按日期 / 搜索文字 ---------------- */
  function openChatSearch() {
    const kw = el('input', { class: 'input', placeholder: '搜索聊天文字…' });
    const dateIn = el('input', { class: 'input', type: 'date' });
    const results = el('div', { style: { maxHeight: '44vh', overflowY: 'auto', marginTop: '10px' } });
    let ctl = null;

    const jump = (m) => {
      window.__zkJumpTo = m.id;
      if (ctl) ctl.close();
      history.back();
    };

    const jumpRow = (m) => el('div', { class: 'list-item', onclick: () => jump(m) }, [
      el('div', { class: 'li-main' }, [
        el('div', { class: 'li-title', text: `${m.role === 'me' ? '我' : (state.role.name || 'TA')} · ${fmtDay(m.ts)}` }),
        el('div', { class: 'li-sub', text: (String(m.text || m.preview || '').slice(0, 60)) || '（无文字内容）' })
      ]),
      iconImg('IC-MIO-004', 'chev')
    ]);

    async function paint() {
      results.innerHTML = '';
      const list = (await all('messages'))
        .filter((m) => !m.deleted && m.state !== 'recalled' && m.type !== 'tong')
        .sort((a, b) => a.ts - b.ts);
      if (dateIn.value) {
        const day = new Date(dateIn.value + 'T00:00:00');
        const first = list.find((m) => m.ts >= day.getTime() && m.ts < day.getTime() + 86400000);
        if (first) results.appendChild(jumpRow(first));
        else results.appendChild(el('div', { class: 'muted tiny', style: { padding: '10px 4px' }, text: `${dateIn.value} 这一天没有消息` }));
      }
      const q = kw.value.trim();
      if (q) {
        const hits = list.filter((m) => String(m.text || '').includes(q)).slice(-60).reverse();
        if (!hits.length) results.appendChild(el('div', { class: 'muted tiny', style: { padding: '10px 4px' }, text: '没有找到包含这段话的消息' }));
        hits.forEach((m) => results.appendChild(jumpRow(m)));
      }
    }

    kw.addEventListener('input', paint);
    dateIn.addEventListener('change', paint);
    paint();
    ctl = sheet({ title: '查找聊天内容', node: el('div', {}, [
      kw,
      el('div', { class: 'row', style: { gap: '8px', marginTop: '8px' } }, [
        el('span', { class: 'small muted', style: { flexShrink: '0' }, text: '按日期：' }),
        dateIn
      ]),
      results
    ]) });
    void ctl;
  }

  /* ---------------- 聊天背景 ---------------- */
  async function pickWallpaper() {
    const f = await openFile({ accept: 'image/*' });
    if (!f) return;
    const { blob, w, h } = await compressImage(f, 1080, 0.86);
    const s = state.skin;
    const old = s.chatWallpaperId;
    s.chatWallpaperId = await saveMedia(blob, { type: 'image', w, h, source: 'wallpaper', name: '聊天背景' });
    await saveSkin();
    if (old && old !== s.chatWallpaperId) delMedia(old);
    toast('聊天背景已换上');
  }

  async function resetWallpaper() {
    const s = state.skin;
    if (!s.chatWallpaperId) { toast('当前就是默认背景'); return; }
    const old = s.chatWallpaperId;
    s.chatWallpaperId = null;
    await saveSkin();
    delMedia(old);
    toast('已恢复默认背景');
  }

  /* ---------------- 更多功能（原三点菜单） ---------------- */
  function openMore() {
    window.__zkOpenMore = true;
    history.back();
  }

  /* ---------------- 清空聊天记录 ---------------- */
  async function clearMessages() {
    const n = (await all('messages')).length;
    const yes = await confirmBox({
      title: '清空聊天记录',
      text: `将删除全部 ${n} 条聊天消息，无法恢复。朋友圈、字卡库等其它数据不受影响。`,
      okText: '清空', danger: true
    });
    if (!yes) return;
    await clear('messages');
    setUnread(0);
    toast('聊天记录已清空');
    setTimeout(() => location.reload(), 800);
  }
}
