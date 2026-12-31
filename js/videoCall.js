/* 视频通话
   更多功能 → 视频通话。TA 没有摄像头——从媒体库挑照片放进「TA 的画面」，
   每几秒切换一张并带轻微缩放漂移，模拟手持镜头；我的画面可选真实摄像头（getUserMedia）。
   通话记录写进 calls 表（kind: 'video'），与语音通话同一份「通话记录」。 */

import { el, uid, chance } from './util.js';
import { iconImg } from './icons.js';
import { state, roleAvatarSrc } from './state.js';
import { all, put, kvGet, kvSet } from './store.js';
import { mediaURL } from './media.js';
import { actionSheet, toast } from './ui.js';

const PHOTOS_KEY = 'zkcx.videoTa.photos';
const MAX_SEC = 360000;

let host = null;        // 全屏浮层（挂 layer-root）
let session = null;     // { direction, sec, state }
let tickId = null;
let answerId = null;
let rotId = null;
let myStream = null;

export function openVideoMenu() {
  actionSheet('视频通话', [
    { label: '打给 ' + (state.role.name || 'TA'), icon: 'IC-CHT-012', onSelect: () => startOut() },
    { label: '让 ' + (state.role.name || 'TA') + ' 打给我', icon: 'IC-MIO-011', onSelect: () => startIncoming() },
    { label: '挑 TA 的画面照片', icon: 'IC-MIO-042', onSelect: pickTaPhotos }
  ]);
}

/* ---------------- TA 的画面照片池 ---------------- */
function taPhotos() {
  try { return JSON.parse(localStorage.getItem(PHOTOS_KEY) || '[]').filter((x) => typeof x === 'string'); } catch { return []; }
}
function saveTaPhotos(list) {
  try { localStorage.setItem(PHOTOS_KEY, JSON.stringify(list)); } catch { /* ignore */ }
}

/** 从媒体库多选图片，作为 TA 的视频画面（轮播） */
async function pickTaPhotos() {
  const photos = taPhotos();
  const picked = new Set(photos);
  const medias = (await all('media')).filter((m) => m.type === 'image').sort((a, b) => (b.ts || 0) - (a.ts || 0));
  if (!medias.length) { toast('媒体库里还没有图片，先发几张照片给 TA 吧'); return; }

  const listNode = el('div', { style: { maxHeight: '50vh', overflowY: 'auto', display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: '6px' } });
  medias.slice(0, 60).forEach((m) => {
    const cell = el('div', { style: { aspectRatio: '1', borderRadius: '10px', overflow: 'hidden', background: '#eef2f6', cursor: 'pointer', position: 'relative' } }, [
      el('img', { alt: '', style: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' } })
    ]);
    mediaURL(m.id).then((u) => { if (u) cell.firstChild.src = u; });
    const mark = el('span', { style: { position: 'absolute', right: '5px', top: '5px', width: '20px', height: '20px', borderRadius: '50%', background: picked.has(m.id) ? '#3178c6' : 'rgba(0,0,0,.35)', color: '#fff', fontSize: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center' }, text: picked.has(m.id) ? '✓' : '' });
    cell.appendChild(mark);
    cell.addEventListener('click', () => {
      picked.has(m.id) ? picked.delete(m.id) : picked.add(m.id);
      mark.textContent = picked.has(m.id) ? '✓' : '';
      mark.style.background = picked.has(m.id) ? '#3178c6' : 'rgba(0,0,0,.35)';
    });
    listNode.appendChild(cell);
  });
  const save = el('button', { class: 'btn primary block', style: { marginTop: '12px' }, onclick: () => {
    saveTaPhotos([...picked]);
    toast(picked.size ? `已选 ${picked.size} 张作为 TA 的视频画面` : '已清空，TA 会显示「未开启摄像头」');
    ctl.close();
  } }, ['保存']);
  const { sheet } = await import('./ui.js');
  const ctl = sheet({ title: '挑 TA 的画面照片（多选）', node: el('div', {}, [listNode, save]) });
  void ctl;
}

/* ---------------- 通话流程 ---------------- */
function startOut() {
  if (state.callBusy) { toast('通话忙线中'); return; }
  beginSession('out');
  paintCalling();
  answerId = setTimeout(async () => {
    answerId = null;
    if (chance(Number(state.role.params.callAnswerPct) || 50)) beginTalk();
    else endVideo(chance(50) ? 'rejected' : 'missed');
  }, 2000 + Math.floor(Math.random() * 3000));
}

function startIncoming() {
  if (state.callBusy) { toast('通话忙线中'); return; }
  beginSession('in');
  paintIncoming();
}

function beginSession(direction) {
  session = { direction, sec: 0, state: 'calling' };
  state.callBusy = true;
  kvSet('videoSession', session).catch(() => {});
}

async function beginTalk() {
  if (!session) return;
  session.state = 'active';
  session.answerAt = Date.now();
  paintVideo();
  tick();
  await startMyCamera();
  startTaRotation();
}

function tick() {
  if (tickId) clearInterval(tickId);
  tickId = setInterval(() => {
    if (!session || session.state !== 'active') return;
    session.sec += 1;
    if (session.sec >= MAX_SEC) { endVideo('ended'); return; }
    paintTimer();
    /* TA 也会主动挂：接通 5 分钟保护期后，每 15 分钟按设置概率判定 */
    const pct = Number(state.role.params.callHangupPct) || 0;
    const since = session.sec - 300;
    if (pct > 0 && since >= 0 && since % 900 === 0 && chance(pct)) endVideo('ended');
  }, 1000);
  paintTimer();
}

async function endVideo(status) {
  if (tickId) { clearInterval(tickId); tickId = null; }
  if (answerId) { clearTimeout(answerId); answerId = null; }
  if (rotId) { clearInterval(rotId); rotId = null; }
  stopMyCamera();
  const s = session;
  session = null;
  state.callBusy = false;
  kvSet('videoSession', null).catch(() => {});

  if (s) {
    await put('calls', {
      id: uid(), ts: Date.now(), direction: s.direction, kind: 'video',
      status: s.state === 'active' ? 'answered' : status,
      duration: s.sec || 0
    });
  }

  const title = status === 'busy' ? '对方忙线中' : status === 'rejected' ? '对方已拒接' : status === 'missed' ? '对方没有接听' : '视频通话已结束';
  paintHost(el('div', { class: 'call-screen ended' }, [
    iconImg('IC-MIO-032'),
    el('div', { class: 'e-h', text: title }),
    el('div', { class: 'e-p', text: s && s.sec ? '通话时长 ' + fmtSec(s.sec) : '' })
  ]));
  setTimeout(teardown, 1400);
}

/* ---------------- 我的摄像头（可选真实画面） ---------------- */
async function startMyCamera() {
  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 480 } } });
    myStream = stream;
    const v = host && host.querySelector('.vc-mine video');
    if (v) { v.srcObject = stream; v.play().catch(() => {}); }
    const ph = host && host.querySelector('.vc-mine .vc-ph');
    if (ph) ph.style.display = 'none';
  } catch { /* 没授权/没摄像头：保持头像占位 */ }
}
function stopMyCamera() {
  if (myStream) { myStream.getTracks().forEach((t) => t.stop()); myStream = null; }
}

/* ---------------- TA 的画面轮播 ---------------- */
function startTaRotation() {
  if (rotId) clearInterval(rotId);
  rotId = setInterval(() => {
    if (!host) return;
    const imgs = host.querySelectorAll('.vc-ta img.vc-ta-img');
    if (imgs.length < 2) return;
    const cur = host.querySelector('.vc-ta img.vc-ta-img.on');
    const idx = [...imgs].indexOf(cur);
    const next = imgs[(idx + 1) % imgs.length];
    cur.classList.remove('on');
    next.classList.add('on');
  }, 4000);
}

/* ---------------- 界面 ---------------- */
function ensureHost() {
  if (!host) {
    host = el('div', { id: 'vc-host' });
    (document.getElementById('layer-root') || document.body).appendChild(host);
  }
  return host;
}
/* 全屏内容盖满；只有小窗时让容器点击穿透，页面照常可操作（发消息等） */
function paintHost(node) {
  ensureHost().innerHTML = '';
  ensureHost().classList.toggle('vc-free', !!(node.classList && node.classList.contains('vc-mini')));
  ensureHost().appendChild(node);
}
function teardown() {
  if (host) { host.remove(); host = null; }
}

const taName = () => state.role.name || 'TA';

function paintCalling() {
  const screen = el('div', { class: 'call-screen vc' }, [
    el('div', { class: 'vc-head' }, [
      el('div', { class: 'vc-name', text: taName() }),
      el('div', { class: 'vc-status', text: '正在等待对方接受邀请…' })
    ]),
    el('div', { class: 'vc-stage waiting' }, [avatarBig('ta')]),
    el('div', { class: 'vc-btns' }, [
      callBtn('挂断', 'IC-MIO-032', 'danger', () => endVideo('ended'))
    ])
  ]);
  paintHost(screen);
}

async function paintIncoming() {
  const av = await roleAvatarSrc();
  const screen = el('div', { class: 'call-screen vc' }, [
    el('div', { class: 'vc-head' }, [
      el('div', { class: 'vc-name', text: taName() }),
      el('div', { class: 'vc-status', text: '邀请你视频通话…' })
    ]),
    el('div', { class: 'vc-stage waiting' }, [
      el('div', { class: 'vc-avatar-big' }, [av ? el('img', { src: av, alt: '' }) : document.createTextNode(taName().slice(0, 1))])
    ]),
    el('div', { class: 'vc-btns' }, [
      callBtn('接听', 'IC-CHT-012', 'ok', async () => { beginTalk(); }),
      callBtn('挂断', 'IC-MIO-032', 'danger', () => endVideo('ended'))
    ])
  ]);
  paintHost(screen);
}

async function paintVideo() {
  const taAv = await roleAvatarSrc();
  const myAv = state.skin.avatarMeId ? await mediaURL(state.skin.avatarMeId) : '';
  const photos = taPhotos();

  const taStage = el('div', { class: 'vc-ta' });
  if (photos.length) {
    photos.forEach((id, i) => {
      const img = el('img', { class: 'vc-ta-img' + (i === 0 ? ' on' : ''), alt: '' });
      mediaURL(id).then((u) => { if (u) img.src = u; });
      taStage.appendChild(img);
    });
    taStage.appendChild(el('div', { class: 'vc-live', text: '对方视频画面' }));
  } else {
    taStage.classList.add('nocam');
    taStage.appendChild(el('div', { class: 'vc-avatar-big' }, [taAv ? el('img', { src: taAv, alt: '' }) : document.createTextNode(taName().slice(0, 1))]));
    taStage.appendChild(el('div', { class: 'vc-nocam-tip', text: '对方未开启摄像头' }));
  }

  const mine = el('div', { class: 'vc-mine' }, [
    el('video', { autoplay: true, playsinline: true, muted: true }),
    el('div', { class: 'vc-ph' }, [myAv ? el('img', { src: myAv, alt: '' }) : document.createTextNode('我')])
  ]);
  /* 从小窗展开回来时摄像头流还在跑，直接重新挂到 video 元素上 */
  if (myStream) {
    const v = mine.querySelector('video');
    v.srcObject = myStream;
    v.play().catch(() => {});
    mine.querySelector('.vc-ph').style.display = 'none';
  }

  const screen = el('div', { class: 'call-screen vc' }, [
    taStage,
    mine,
    el('div', { class: 'vc-head' }, [
      el('div', { class: 'vc-name', text: taName() }),
      el('div', { class: 'vc-status', text: '00:00' })
    ]),
    el('div', { class: 'vc-btns' }, [
      callBtn('换画面', 'IC-MIO-042', '', async () => { await pickTaPhotos(); if (session) { paintVideo(); startTaRotation(); } }),
      callBtn('缩小', 'IC-MIO-005', '', () => minimize()),
      callBtn('挂断', 'IC-MIO-032', 'danger', () => endVideo('ended'))
    ])
  ]);
  paintHost(screen);
}

/* ---------------- 缩小成悬浮小窗（可拖动，点小窗展开回全屏） ---------------- */
function minimize() {
  if (!session) return;
  const photos = taPhotos();
  const card = el('div', { class: 'vc-mini' });

  /* TA 缩略画面：第一张照片，或头像占位 */
  if (photos.length) {
    const img = el('img', { class: 'vc-ta-img on', alt: '' });
    mediaURL(photos[0]).then((u) => { if (u) img.src = u; });
    card.appendChild(img);
  } else {
    const ph = el('div', { class: 'vc-mini-ph' });
    roleAvatarSrc().then((av) => {
      if (av) ph.appendChild(el('img', { src: av, alt: '' }));
      else ph.textContent = taName().slice(0, 1);
    });
    card.appendChild(ph);
  }
  card.appendChild(el('div', { class: 'vc-mini-name', text: taName() }));
  card.appendChild(el('div', { class: 'vc-status', text: fmtSec(session.sec) }));
  const close = el('button', { class: 'vc-mini-x', onclick: (e) => { e.stopPropagation(); endVideo('ended'); } }, ['×']);
  card.appendChild(close);

  /* 拖动 + 点击区分：移动超 6px 算拖动，否则点小窗展开 */
  let drag = false, moved = false, sx = 0, sy = 0, ox = 0, oy = 0;
  card.addEventListener('pointerdown', (e) => {
    if (e.target === close) return;
    drag = true; moved = false;
    sx = e.clientX; sy = e.clientY;
    ox = card.offsetLeft; oy = card.offsetTop;
    card.setPointerCapture(e.pointerId);
  });
  card.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (!moved && Math.abs(dx) <= 6 && Math.abs(dy) <= 6) return;
    moved = true;
    card.style.left = Math.max(6, Math.min(window.innerWidth - card.offsetWidth - 6, ox + dx)) + 'px';
    card.style.top = Math.max(6, Math.min(window.innerHeight - card.offsetHeight - 6, oy + dy)) + 'px';
    card.style.right = 'auto';
    card.style.bottom = 'auto';
  });
  const up = (e) => {
    if (!drag) return;
    drag = false;
    if (card.hasPointerCapture && card.hasPointerCapture(e.pointerId)) card.releasePointerCapture(e.pointerId);
    if (!moved && session) paintVideo();   // 点击展开回全屏
  };
  card.addEventListener('pointerup', up);
  card.addEventListener('pointercancel', up);

  paintHost(card);
}

function paintTimer() {
  if (!host) return;
  const st = host.querySelector('.vc-status');
  if (st) st.textContent = fmtSec(session ? session.sec : 0);
}

function callBtn(label, icon, tone, onclick) {
  return el('button', { class: 'vc-btn' + (tone ? ' ' + tone : ''), onclick }, [
    iconImg(icon),
    el('span', { text: label })
  ]);
}

function avatarBig() { return null; }
void avatarBig;

function fmtSec(s) {
  s = Math.floor(s || 0);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  const p = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(x)}` : `${m}:${p(x)}`;
}
