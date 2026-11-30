/* 写信页 · 独立路由 /compose
   白纸信纸（可换导入的信纸）：左上「致 TA：」，右下日期 + 我的名字，底部「寄出」。
   回信模式（/compose?reply=信id）：右下角悬浮小图标，可拖动移位；
   长按显示正在回的那封来信，松手回到回信内容 —— 边看边写。 */

import { el, compressImage, openFile } from '../util.js';
import { fullPage } from '../shell.js';
import { go } from '../router.js';
import { state } from '../state.js';
import { get } from '../store.js';
import { mediaURL, saveMedia } from '../media.js';
import { iconImg } from '../icons.js';
import { toast } from '../ui.js';
import * as mail from '../letters.js';
import { openPaperPicker, paintPaper } from '../letterpaper.js';

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];

function fmtNow() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} 星期${WEEK[d.getDay()]}`;
}

export default async function pageCompose(view, params = {}) {
  const taName = state.role.name || 'TA';
  const myName = state.settings.myName || '我';
  const imageIds = [];
  let paperId = null;

  const dateNow = fmtNow();

  const ta = el('textarea', {
    class: 'letter-input',
    placeholder: '写点什么…',
    rows: '8',
    maxlength: '2000'
  });
  const thumbs = el('div', { class: 'letter-thumbs' });

  const paper = el('div', { class: 'letter-paper' });
  await paintPaper(paper, paperId);

  const content = el('div', { class: 'letter-content' }, [
    el('div', { class: 'letter-to', text: taName }),
    el('div', { class: 'letter-body compose' }, [ta, thumbs]),
    el('div', { class: 'letter-foot' }, [
      el('div', { class: 'letter-date-bottom', text: dateNow }),
      el('div', { class: 'letter-sign', text: myName })
    ])
  ]);
  paper.appendChild(content);

  fullPage({
    back: true,
    title: '写一封信',
    actions: [{ icon: 'IC-MIO-007', label: '信纸', onclick: () => openPaperPicker({
      currentId: paperId,
      onPick: async (pid) => {
        paperId = pid;
        await paintPaper(paper, pid);
      }
    }) }]
  });

  /* 底部按钮：添加图片 + 寄出 */
  const addImgBtn = el('button', { class: 'btn', style: { flex: '0 0 auto' }, onclick: async () => {
    const files = await openFile({ accept: 'image/*', multiple: true });
    if (!files || !files.length) return;
    for (const f of files) {
      const { blob, w, h } = await compressImage(f, 1080);
      const id = await saveMedia(blob, { type: 'image', w, h, source: 'letter' });
      imageIds.push(id);
      const img = el('img', { alt: '图片' });
      mediaURL(id).then((u) => { if (u) img.src = u; });
      thumbs.appendChild(img);
    }
  } }, ['添加图片']);

  const sendBtn = el('button', { class: 'btn primary', onclick: doSend }, ['寄出']);

  const actions = el('div', { class: 'letter-actions' }, [addImgBtn, sendBtn]);

  async function doSend() {
    const text = ta.value.trim();
    if (!text && !imageIds.length) { toast('写点什么再寄吧'); return; }
    await mail.sendMyLetter({ text, images: imageIds, paperId });
    toast('已寄出');
    go('/mailbox');
  }

  view.appendChild(el('div', { class: 'letter-page' }, [paper, actions]));

  /* ---- 回信模式 · 悬浮看信图标 ---- */
  let replyLetter = null;
  if (params.reply) {
    try {
      const l = await get('letters', params.reply);
      if (l && l.dir === 'in') replyLetter = l;
    } catch { /* 信可能已删除 */ }
  }
  if (replyLetter) buildPeek(replyLetter);

  function buildPeek(letter) {
    const POS_KEY = 'zkcx.mailpeek.v1';
    let pos;
    try { pos = JSON.parse(localStorage.getItem(POS_KEY) || 'null'); } catch {}
    if (!pos || typeof pos.x !== 'number' || typeof pos.y !== 'number') {
      pos = { x: window.innerWidth - 72, y: window.innerHeight - 195 };
    }
    const clamp = () => {
      pos.x = Math.max(10, Math.min(pos.x, window.innerWidth - 62));
      pos.y = Math.max(64, Math.min(pos.y, window.innerHeight - 130));
    };
    clamp();

    const btn = el('button', {
      class: 'mail-peek-btn', title: '点击看 TA 的信 · 拖动移位',
      style: { left: pos.x + 'px', top: pos.y + 'px' }
    }, [iconImg('IC-CHT-004')]);

    /* 原信浮层：点图标显示，再点一下（图标或浮层任意处）回到回信 */
    const card = el('div', { class: 'peek-card' }, [
      el('div', { class: 'peek-cap', text: '正在回 TA 的这封信' }),
      el('div', { class: 'peek-text', text: letter.text || '（这封信没有文字）' })
    ]);
    if ((letter.images || []).length) {
      const imgs = el('div', { class: 'peek-imgs' });
      letter.images.forEach((id) => {
        const im = el('img', { alt: '附图' });
        mediaURL(id).then((u) => { if (u) im.src = u; });
        imgs.appendChild(im);
      });
      card.appendChild(imgs);
    }
    const layer = el('div', { class: 'mail-peek-layer' }, [card]);
    layer.style.display = 'none';

    const show = () => { layer.style.display = ''; open = true; };
    const hide = () => { layer.style.display = 'none'; open = false; };

    let open = false, dragging = false, sx = 0, sy = 0, tapHandled = false;
    const toggle = () => (open ? hide() : show());
    const markTap = () => { tapHandled = true; setTimeout(() => { tapHandled = false; }, 500); };

    btn.addEventListener('contextmenu', (e) => e.preventDefault());
    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      try { btn.setPointerCapture(e.pointerId); } catch {}
      sx = e.clientX; sy = e.clientY; dragging = false;
    });
    btn.addEventListener('pointermove', (e) => {
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (!dragging && Math.hypot(dx, dy) < 8) return;           // 死区内不算拖
      dragging = true;
      pos.x = e.clientX - 26; pos.y = e.clientY - 26;
      clamp();
      btn.style.left = pos.x + 'px';
      btn.style.top = pos.y + 'px';
    });
    /* 个别手机 Safari 点按会丢失 pointerup：pointerup 即刻切换，
       丢了由 click 兜底；拖动后抑制紧随的 click 防止来回切 */
    btn.addEventListener('pointerup', () => {
      if (dragging) {
        try { localStorage.setItem(POS_KEY, JSON.stringify(pos)); } catch {}
        markTap();
        dragging = false;
        return;
      }
      markTap(); toggle();
    });
    btn.addEventListener('pointercancel', () => { dragging = false; });
    btn.addEventListener('click', () => { if (!tapHandled) toggle(); });

    /* 浮层打开时点图标/浮层空白处都关闭；点信纸卡片不关闭 */
    layer.addEventListener('click', (e) => { if (e.target !== card) hide(); });
    card.addEventListener('click', (e) => e.stopPropagation());

    view.appendChild(btn);
    view.appendChild(layer);
  }
}
