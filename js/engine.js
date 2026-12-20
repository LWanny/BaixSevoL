/* 字卡传信 · 回复引擎
   角色不自由说话，只从启用的字卡里按参数抽取并拼接。
   引擎只产出「计划」，由聊天页负责落库与渲染。 */

import { chance, rndInt, pick, uid } from './util.js';
import { state } from './state.js';
import { all } from './store.js';
import { drawInspiration } from './inspiration.js';
import { cfg } from './pinyinConfig.js';
import { kaomojiCustom, emojiCustom } from './txtLib.js';
import { TAROT, LENORMAND } from './data/tongdeck.js';

/** 颜文字/emoji 抽取池：系统预设 + 字卡库里自定义添加的合并 */
function kaomojiPool() { return KAOMOJI.concat(kaomojiCustom.list()); }
function emojiPool() { return EMOJI.concat(emojiCustom.list()); }

/** 发牌面 · 抽一轮牌：自由抽牌按最少/最多区间随机，或固定 1/3/5/7 张；
    混合抽牌开启时从选中的方式里等概率挑一种；牌池按设置的来源（塔罗/雷诺曼/都有）。 */
export function drawCardsRound(params) {
  let mode = params.cardDrawMode || 'free';
  const opts = Array.isArray(params.cardDrawMixOpts) ? params.cardDrawMixOpts.filter(Boolean) : [];
  if (params.cardDrawMix && opts.length) mode = pick(opts);
  let n;
  if (mode === 'free') {
    const lo = Math.max(1, Math.round(Number(params.cardDrawMin) || 1));
    const hi = Math.max(lo, Math.round(Number(params.cardDrawMax) || lo));
    n = rndInt(lo, hi);
  } else {
    n = Number(mode) || 1;
  }
  const deck = params.cardDrawDecks || 'both';
  const pool = [];
  if (deck === 'tarot' || deck === 'both') pool.push(...TAROT);
  if (deck === 'lenormand' || deck === 'both') pool.push(...LENORMAND);
  const local = pool.slice();
  const out = [];
  while (out.length < n && local.length) out.push(local.splice(Math.floor(Math.random() * local.length), 1)[0]);
  return out.map((c) => ({ name: c.name, sub: c.sub || '', face: c.face || '' }));
}

/** TA 贴纸候选池：字卡库的贴纸卡 + Ta的表情库（media source 'ta-library'）。
    统一成 { mediaId, cardId }，命中「表情包概率」后随机抽一个发送。 */
async function taStickerPool(cards) {
  const pool = stickers(cards).map((c) => ({ mediaId: c.mediaId, cardId: c.id }));
  try {
    const lib = (await all('media')).filter((m) => m.source === 'ta-library' && m.type === 'image');
    pool.push(...lib.map((m) => ({ mediaId: m.id, cardId: null })));
  } catch { /* media 表读失败时只用字卡贴纸 */ }
  return pool;
}

/* ---------- 表情池 ---------- */
/* TA emoji 词库（分组版：字卡库「emoji → 系统预设字卡」按组展示；TA 抽取用扁平池，「emoji组合」整串插入） */
export const EMOJI_GROUPS = [
  { name: '表情', items: ['😊', '🥰', '😝', '🥺', '😳', '🤗', '😎', '🤨', '🙁', '😔', '🥳', '🤩', '😋', '🤔', '😏', '😴', '😮‍💨', '🤫', '😖', '😇', '🤡', '😭', '🤕', '🤐', '🤯', '🤥', '🙄', '👿', '👻', '🤬'] },
  { name: '手势', items: ['👋', '💪', '✌️', '🖕', '🤟', '👌', '✍️', '🙏', '👊', '👏', '🙌', '🫶', '🤝'] },
  { name: '爱心', items: ['💔', '💖', '💗', '💓', '💝', '❤️', '💘'] },
  { name: '花草自然', items: ['🌸', '💐', '🌹', '🌷', '🌻', '🌼', '🍀', '🌱', '☀️', '🌙', '⭐'] },
  { name: '食物饮品', items: ['🍚', '🍜', '🍵', '🧋', '🍔', '🍟', '🍕', '🍎', '🍊', '🍋', '🍇', '🍓', '🍰', '🍐', '🍞', '🍖'] },
  { name: '日常物品', items: ['📖', '🎵', '🎁', '🎈', '🚗', '🏠', '💡', '🎨', '🎹', '🎮', '🎴', '🎬', '🏖', '🧸', '🌈', '🤳'] },
  { name: 'emoji组合', items: ['出🚪😷', '🐂🍺', '稀🍚你', '1⃣️3⃣️1⃣️4⃣️', '🛀了', '🤒了', '记得带🌂', '下🌧️了', '🥺🥺🥺', '😚😘', '😭💔', '🥰🌹'] }
];
export const EMOJI = EMOJI_GROUPS.flatMap((g) => g.items);

/** 在句子里随机位置插入随机数量（1~3 个）的 emoji。
    不再只追加句尾，看起来更自然。 */
export function injectEmoji(text, pct) {
  if (!text || !text.trim() || !chance(Number(pct) || 0)) return text;
  const count = rndInt(1, 3);
  let arr = Array.from(text);
  for (let i = 0; i < count; i++) {
    const pos = rndInt(0, arr.length);
    arr.splice(pos, 0, pick(emojiPool()));
  }
  return arr.join('');
}

/* ---------- 抽卡 ---------- */
export function eligible(cards) {
  return cards.filter((c) => c.enabled && c.kind === 'text');
}
export function stickers(cards) {
  return cards.filter((c) => c.enabled && c.kind === 'sticker');
}
export function voices(cards) {
  return cards.filter((c) => c.enabled && c.kind === 'voice');
}
export function choices(cards) {
  return cards.filter((c) => c.enabled && c.kind === 'choice');
}

/** 加权抽取 n 张（纯随机模式则等概率） */
export function drawCards(pool, n, pureRandom = false) {
  const out = [];
  const local = pool.slice();
  while (out.length < n && local.length) {
    let idx;
    if (pureRandom) {
      idx = Math.floor(Math.random() * local.length);
    } else {
      const total = local.reduce((s, c) => s + (Number(c.weight) || 1), 0);
      let r = Math.random() * total;
      idx = 0;
      for (let i = 0; i < local.length; i++) {
        r -= (Number(local[i].weight) || 1);
        if (r <= 0) { idx = i; break; }
      }
    }
    out.push(local.splice(idx, 1)[0]);
  }
  return out;
}

/* ---------- 拼接 ---------- */

/** 把碎片拼成一句（同规则版本，额外记录每个拼接边界实际用的分隔符）。
    返回 { text, segs, seps }：segs = 实际使用的片段（trim 后）、
    seps[i] = segs[i] 与 segs[i+1] 之间的分隔符 → 聊天渲染字卡下划线用。 */
export function joinFragmentsTracked(parts, params = {}) {
  const list = params.joinSepList || DEFAULT_JOIN_SEPS;
  const enabledSeps = list.filter((s) => s.enabled);
  const random = !!params.joinRandomSep;

  function pickSep() {
    if (!random || !enabledSeps.length) return ' ';
    return enabledSeps[Math.floor(Math.random() * enabledSeps.length)].c;
  }

  const segs = [];
  const seps = [];
  let s = '';
  for (const p of parts) {
    const t = String(p || '').trim();
    if (!t) continue;
    if (!s) { s = t; segs.push(t); continue; }

    let sep = pickSep();

    /* 前一段已经以标点结尾，不再补标点，只用空格或换行 */
    if (/[。！？…~～!?.,，、；;：:）)】」』"'！?\.。，]/.test(s.slice(-1))) {
      if (sep !== '\n') sep = ' ';
    }

    s += sep + t;
    seps.push(sep);
    segs.push(t);
  }
  return { text: s, segs, seps };
}

/** 拼接（只要最终文本时用这个） */
export function joinFragments(parts, params = {}) {
  return joinFragmentsTracked(parts, params).text;
}

/** state.js 里默认的拼接符号库（供 params 为空时回退用） */
const DEFAULT_JOIN_SEPS = [
  { k: 'space',    c: ' ',   enabled: true  },
  { k: 'comma',    c: '，',  enabled: true  },
  { k: 'period',   c: '。',  enabled: true  },
  { k: 'excl',     c: '！',  enabled: true  },
  { k: 'q',        c: '？',  enabled: true  },
  { k: 'ellipsis', c: '……',  enabled: true  },
  { k: 'newline',  c: '\n',  enabled: false }
];

/* ---------- 单条消息 ---------- */

/** 字卡占位符："t" → TA 的昵称，"u" → 我的昵称。
    发送时替换成当时的昵称并随消息落库（历史消息不跟随之后改名）；
    中英双引号、中英单引号包住的 t/u 都认，如 "t" “t” 't' 't' */
export function fillNick(text) {
  if (!text || typeof text !== 'string') return text;
  if (!/["“”'‘’]/.test(text)) return text;
  const ta = state.role.name || 'TA';
  const me = state.role.chatNicknameMe || '我';
  return text.replace(/["“”'‘’]t["“”'‘’]/g, ta).replace(/["“”'‘’]u["“”'‘’]/g, me);
}

/** 拍一拍专用视角：自己永远显示「我」，对方显示昵称——
    我拍 TA：「♡ 我 悄悄戳了戳 小A ♡」；TA 拍我：「♡ 小A 悄悄戳了戳 我 ♡」 */
export function fillNickPat(text) {
  if (!text || typeof text !== 'string') return text;
  if (!/["“”'‘’]/.test(text)) return text;
  const ta = state.role.name || 'TA';
  return text.replace(/["“”'‘’]t["“”'‘’]/g, ta).replace(/["“”'‘’]u["“”'‘’]/g, '我');
}

/** 拍一拍 TA 视角：TA 自己显示「我」，用户显示昵称——TA 的聊天截图里用。
    同一条拍一拍消息，我的屏幕按 fillNickPat 替换，TA 的截图按它替换，两边各自成立 */
export function fillNickPatTa(text) {
  if (!text || typeof text !== 'string') return text;
  if (!/["“”'‘’]/.test(text)) return text;
  const me = state.role.chatNicknameMe || '我';
  return text.replace(/["“”'‘’]t["“”'‘’]/g, '我').replace(/["“”'‘’]u["“”'‘’]/g, me);
}

async function buildOne(pool, params) {
  let usePool = pool;
  // 灵感拾取：有概率把你说过的话当普通字卡用 —— 和字卡同权重混进抽卡池，参与拼接
  if (params.inspirationEnabled && chance(Number(params.inspirationUsePct) || 0)) {
    try {
      const ins = await drawInspiration(false);
      if (ins && ins.text) usePool = pool.concat([{ id: 'ins:' + ins.id, content: ins.text, weight: 1 }]);
    } catch (e) { /* 灵感表读失败时降级 */ }
  }
  const joined = chance(params.joinPct);
  const loJoin = Math.max(1, Math.round(Number(params.minJoin) || 1));
  const hiJoin = Math.max(loJoin, Math.round(Number(params.maxJoin) || loJoin));
  const n = joined ? rndInt(loJoin, hiJoin) : 1;
  const drawn = drawCards(usePool, n, params.pureRandom);
  if (!drawn.length) return null;
  /* 表情：整条消息一次判定，命中则随机挑一个片段，在片段末尾追加 1~3 个 emoji（不再插进文字中间） */
  const parts = drawn.map((c) => fillNick(c.content));
  if (chance(Number(params.emojiPct) || 0)) {
    const i = rndInt(0, parts.length - 1);
    let tail = '';
    for (let j = 0, nn = rndInt(1, 3); j < nn; j++) tail += pick(EMOJI);
    parts[i] += tail;
  }
  const built = joinFragmentsTracked(parts, params);
  return {
    text: built.text,
    segs: built.segs,
    seps: built.seps,
    cardIds: drawn.map((c) => c.id).filter((id) => !String(id).startsWith('ins:'))
  };
}

/** 单条消息的回复延迟（毫秒）：最短按秒、最长按分钟存储 */
export function delayFor(params) {
  const C = cfg();
  if (C.forceRandom) {
    // forceRandom（最高优先级）：要么秒回、要么几十分钟不回
    return chance(30) ? rndInt(0, 3) * 1000 : rndInt(45, 2400) * 1000;
  }
  const lo = Math.max(0, Number(params.delayMin) || 0);
  const hi = Math.max(lo, (Number(params.delayMax) || 0) * 60);
  return rndInt(lo, hi) * 1000;
}

/**
 * 生成 TA 对我某条消息的回复计划。
 * 返回 { ignored:boolean, steps:[{kind,delayMs,...}] }
 */
export async function buildReply({ cards, params, history = [], incomingText = '', medias = [] }) {
  const textPool = eligible(cards);

  if (chance(params.ignorePct)) {
    return { ignored: true, steps: [] };
  }

  // 单次回复的消息条数（旧字段 minCount/maxCount）
  const lo = clampCount(params.minCount);
  const hi = clampCount(params.maxCount, lo);
  const count = rndInt(lo, hi);
  const steps = [];

  for (let i = 0; i < count; i++) {
    const one = await buildOne(textPool, params);
    if (!one) break;

    /* ---- 句尾附加颜文字（同步到末尾片段，保下划线对齐） ---- */
    let text = one.text;
    let segs = one.segs, seps = one.seps;
    if (chance(Number(params.kaomojiPct) || 0)) {
      const km = randomKaomoji();
      text += ' ' + km;
      if (segs && segs.length) {
        segs = segs.slice();
        segs[segs.length - 1] += ' ' + km;
      }
    }

    const cardIds = one.cardIds.slice();

    const step = { kind: 'message', delayMs: delayFor(params), text, cardIds };
    if (segs && segs.length > 1) { step.segs = segs; step.seps = seps; }   // 多张拼接才带片段（渲染下划线）

    // 引用历史消息
    if (chance(params.quotePct)) {
      const quotable = history.filter((m) => m.role === 'me' && (m.text || m.type === 'image'));
      if (quotable.length) step.quoteId = pick(quotable).id;
    }
    steps.push(step);

    /* ---- 独立附加消息（不计入 count 上限） ---- */
    const stkPool = await taStickerPool(cards);
    const voiPool = voices(cards);
    if (stkPool.length && chance(Number(params.stickerPct) || 0)) {
      const st = pick(stkPool);
      if (st.cardId) cardIds.push(st.cardId);
      steps.push({ kind: 'sticker', delayMs: delayFor(params), mediaId: st.mediaId, cardIds: st.cardId ? [st.cardId] : [] });
    }
    if (voiPool.length && chance(Number(params.voicePct) || 0)) {
      const v = pick(voiPool);
      steps.push({ kind: 'voice', delayMs: delayFor(params), mediaId: v.mediaId, cardIds: [v.id] });
    }
    if (medias && medias.length && chance(Number(params.imagePct) || 0)) {
      const m = pick(medias);
      steps.push({ kind: 'image', delayMs: delayFor(params), mediaId: m.id, cardIds: [] });
    }

    /* ---- 发牌面：有概率独立附加一轮牌面（塔罗/雷诺曼，张数与混合方式按设置） ---- */
    if (params.cardDrawEnabled && chance(Number(params.cardDrawPct) || 0)) {
      steps.push({ kind: 'cards', delayMs: delayFor(params), cards: drawCardsRound(params) });
    }

    /* ---- 撤回 + 可选补发 ---- */
    if (chance(params.recallPct)) {
      const recallDelay = 800 + rndInt(0, 1500);
      steps.push({ kind: 'recall', delayMs: recallDelay, targetIndex: steps.length - 1 });
      if (params.recallRepostEnabled && chance(Number(params.recallRepostPct) || 0)) {
        // 补发的新消息在撤回发生之后（delay 更大），且不计入 count 上限
        const repostOne = await buildOne(textPool, params);
        if (repostOne) {
          steps.push({
            kind: 'repost',
            delayMs: recallDelay + 1200 + rndInt(0, 1800),
            text: repostOne.text,
            cardIds: repostOne.cardIds
          });
        }
      }
    }
  }

  // 拍一拍
  if (chance(params.patPct)) {
    steps.push({ kind: 'pat', delayMs: delayFor(params), by: 'ta' });
  }

  // TA 主动发起通话请求（概率 callPct）；通话中/来电未接时不再发起
  if (!state.callBusy && chance(Number(params.callPct) || 0)) {
    steps.push({
      kind: 'call-request',
      delayMs: delayFor(params),
      text: '给你打个电话'
    });
  }

  // 主动发选择题
  if (chance(params.choicePct)) {
    const choicePool = choices(cards);
    if (choicePool.length) {
      const c = pick(choicePool);
      steps.push({
        kind: 'choice',
        delayMs: delayFor(params),
        text: c.content,
        options: normalizeOptions(c.options),
        cardIds: [c.id]
      });
    }
  }

  if (!steps.length) {
    // 库里没卡时给一句兜底，避免完全沉默
    steps.push({
      kind: 'message',
      delayMs: delayFor(params),
      text: textPool.length ? '' : '（字卡库是空的，去「字卡库」添加几张吧）',
      cardIds: []
    });
  }
  return { ignored: false, steps };
}

/** 主动发送计划 */
export async function buildProactive({ cards, params, history = [], medias = [] }) {
  const textPool = eligible(cards);
  const stkPool = await taStickerPool(cards);
  const voiPool = voices(cards);
  const steps = [];
  // 主动发送的条数由 proactiveMinCount / proactiveMaxCount 决定
  const lo = clampCount(params.proactiveMinCount);
  const hi = clampCount(params.proactiveMaxCount, lo);
  const count = rndInt(lo, hi);
  for (let i = 0; i < count; i++) {
    const one = await buildOne(textPool, params);
    if (!one) break;
    let text = one.text;
    let segs = one.segs, seps = one.seps;
    if (chance(Number(params.kaomojiPct) || 0)) {
      const km = randomKaomoji();
      text += ' ' + km;
      if (segs && segs.length) {
        segs = segs.slice();
        segs[segs.length - 1] += ' ' + km;
      }
    }
    const pstep = { kind: 'message', delayMs: i === 0 ? 0 : delayFor(params), text, cardIds: one.cardIds, proactive: true };
    if (segs && segs.length > 1) { pstep.segs = segs; pstep.seps = seps; }
    steps.push(pstep);

    /* ---- 独立附加（不计入条数上限） ---- */
    if (stkPool.length && chance(Number(params.stickerPct) || 0)) {
      const st = pick(stkPool);
      steps.push({ kind: 'sticker', delayMs: delayFor(params), mediaId: st.mediaId, cardIds: st.cardId ? [st.cardId] : [], proactive: true });
    }
    if (voiPool.length && chance(Number(params.voicePct) || 0)) {
      const v = pick(voiPool);
      steps.push({ kind: 'voice', delayMs: delayFor(params), mediaId: v.mediaId, cardIds: [v.id], proactive: true });
    }
    if (medias && medias.length && chance(Number(params.imagePct) || 0)) {
      const m = pick(medias);
      steps.push({ kind: 'image', delayMs: delayFor(params), mediaId: m.id, cardIds: [], proactive: true });
    }
  }
  if (params.cardDrawEnabled && chance(Number(params.cardDrawPct) || 0)) {
    steps.push({ kind: 'cards', delayMs: delayFor(params), cards: drawCardsRound(params), proactive: true });
  }
  if (chance(params.patPct)) steps.push({ kind: 'pat', delayMs: 1200, by: 'ta' });
  if (!state.callBusy && chance(Number(params.callPct) || 0)) {
    steps.push({ kind: 'call-request', delayMs: 1200, text: '给你打个电话', proactive: true });
  }
  return steps;
}

export function clampCount(v, fallback = 1) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(999, Math.round(n)));
}

function normalizeOptions(opts) {
  if (Array.isArray(opts) && opts.length) return opts.map(String).slice(0, 4);
  // 未显式配置选项时，用「|」或「/」拆一分段
  return ['好', '不好', '再想想'];
}

/** 表情/颜文字混入时可用的通用颜文字（当字卡库里没有贴纸时） */
/* TA 颜文字词库（分组版：字卡库「颜文字 → 系统预设字卡」按组展示；TA 抽取用扁平池） */
export const KAOMOJI_GROUPS = [
  { name: '开心', items: ['㌥(ง ˙˘˙ )ว', '(  ･ᴗ･  )', '(≧∇≦)', '(๑˃̵ᴗ˂̵)و', '(ﾉ>ω<)ﾉ', '(*´▽ )', '(^ω^*)', '(≧∇≦)ﾉ', '(｡•̀ᴗ-)✧', '( ´ ▽ ` )ﾉ', '(๑>◡<๑)', '(◍•ᴗ•◍)', '(•̀ᴗ•́)و', '(๑•̀ㅂ•́)و✧', '(^▽^)', 'ヽ(✿ﾟ▽ﾟ)ノ'] },
  { name: '伤心', items: ['>ᯅ<', '˃̣̣̥᷄ ᴖ ˂̣̣̥᷅', '߹ ~ ߹', 'T᎔T', '• - •̥', '. ̯.', '(இωஇ )', 'o(╥﹏╥)o', '꒦ິ^꒦ິ', 'ᵕ᷄≀ ̠ᵕ᷅', '°¯᷄◠¯᷅°', 'T_T', 'T^T'] },
  { name: '震惊', items: ['|ʘᗝʘ|', '꒰๑•⌓︎•๑꒱ᵎᵎᵎᵎ', '(д) ﾟﾟ', '₍•Д•)', '(꒪⌓꒪)', '(⊙o⊙)', '!!!∑(°Д°ノ)ノ', 'Σ( ° △ °|||)︴'] },
  { name: '生气', items: ['(╬•̀皿•́)', '（╯－＿－）╯╧╧', '（｀へ´）', '(눈‸눈)', '(*Ӧ)σ怼他', '╰_╯', '(╯‵□′)╯︵┻━┻', '┻╰（‵□′）╯'] },
  { name: '害羞', items: ['(>ᴗ<)', '(๑>ᴗ<)', '(๑•̀ㅂ•́)و✧', '(ﾉ</ω>)', '(´｡• ᵕ •｡`)', '(〃>ᴗ<〃)', '(〃∇〃)'] },
  { name: '加油', items: ['٩( ๑•̀o•́๑ )و', '(๑•̀ㅂ•́)و✧', '٩(•̤̀ᵕ•̤́๑)ᵒᵏᵎᵎᵎᵎ', '੭ ᐕ)੭⁾⁾', 'ദ്ദി˶•̀֊•́)✧'] },
  { name: '打招呼', items: ['|⩊･)ﾉ⁾⁾', '(՞ . .՞)ฅ”', '₍ᐢ. ̫.ᐢ₎ﾉｼ', 'ᴗˬᴗฅ꒱ ೀ⑅', '(* ॑ᵕˆ * ฅ)', 'ฅ(´ര ̫ ര`)'] },
  { name: '贴贴抱抱亲亲', items: ['( 𓂂 \'꒳\' ))`꒳\' 𓂂)', '(⸝⸝> ૩(>_<⸝⸝', 'ɷ(   ᳐⊃⦁⩊⦁ )⦁⩊⦁ ⊂  ᳐ )', '(   ◜◡¯)(¯◡◝   )', '(   ˶◝◡ ◜|◝◡ ◜˶   )', 'ᜊ(ˆ꜆ .  ̫ . ).  ̫ . ꜀ˆ) ᜊ', '⊹ ｡*₍ᐢ .  ̫.ᐢ₎ ₍ᐢ. ̫ .⑅ᐢ₎⊹ ･｡', '.°⑅ପ₍ᐢ｡•༝•｡ᐢ₎₍ᐢ｡•༝•｡ᐢ₎ଓ⑅°', '(˃̣̣ᯅก)ε・)', '(｡••｡)⸝ෆ⃛⸜(｡••｡)', '｡₍ᐢ..ᐢ₎♡₍ᐢ..ᐢ₎｡'] },
  { name: '累躺跪', items: ['Orz', '○|￣|_', '▄█▀█●', '(:3▒▒▒▏', '☍(⠨[▓▓]', 'っ ̯ -｡', '( ´_٩ )', '_(:з」∠)_', '_(´□`」 ∠)_', '_(´_`」 ∠)_'] },
  { name: '脸红害羞', items: ['(//·ω·//)', '(////)', '(⁄ ⁄•⁄ω⁄•⁄ ⁄)', '(///ˊㅿˋ///)', '(//∇//)', '(/ω＼)', '(⁄ ⁄>⁄ ▽ ⁄<⁄ ⁄)', '(//́//̀//)', '(´,,•ω•,,`)', '(≧//∇//≦)', '՞⸝⸝\'ᜊ\'⸝⸝՞'] },
  { name: '坏笑骄傲', items: ['⦁֊⦁', '( ¬∇¬ )', '(¬¬)', 'ᗜ𖥦ᗜ', 'ᗜ ֊ ᗜ', 'ᗜ ◞ ᗜ'] },
  { name: '乖巧可爱', items: ['₌᳐･֊･₌᳐੭', '>ᴗoಣ～', '₍˄·͈༝·͈˄*₎੭', '˶╹ꇴ╹˶', '(๑\'ᴗ\'๑)'] },
  { name: '疑惑发懵', items: ['𖦹ࡇ𖦹 .ᐟ.ᐟ', 'ᯣ.ᯣ', '╸▵╺', '˶╸▵╺˶', 'ㅇㅁㅇ', 'o_O', '•̆.•̑ ？', '(○ω○)？'] },
  { name: '传统', items: [':)', ':(', ':D', ':P', ':-O', '?_?', '$_$', '@_@', 'Q_Q', '□_□', '-.-', '^-^'] }
];
export const KAOMOJI = KAOMOJI_GROUPS.flatMap((g) => g.items);
export function randomKaomoji() { return pick(kaomojiPool()); }
