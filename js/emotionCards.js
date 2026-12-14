/* 字卡传信 · 聊天情绪字卡系统
   TA 的回复气泡下方可能依次附带 情绪 → 心意 → 交流意图 三类小字卡：
   三类各自独立掷概率，一次回复可同时出现 1~3 类（每类最多一张）。
   词库数据 + localStorage 配置 + 抽取，全部本地无网络。
   想彻底关一类：概率调 0，或在情绪字卡库里整类/逐张停用。 */

import { pick, rndInt } from './util.js';

/* ---------- 词库（类内已去重） ---------- */

export const EMO_GROUPS = [
  { name: '喜悦与正向', words: ['喜悦', '开心', '快乐', '愉快', '高兴', '兴奋', '满意', '幸福', '想陪着你', '想心疼你', '想靠近一点', '轻松', '温暖', '安心', '放松'] },
  { name: '期待与向往', words: ['期待', '自信', '惊喜', '好奇', '有成就感', '雀跃', '满足感', '充实', '踏实', '安心感', '庆幸', '感激', '感动'] },
  { name: '亲近与爱意', words: ['喜欢', '在意', '珍惜', '信任', '依赖', '舍不得', '眷恋', '心疼', '怜惜', '宠溺', '偏爱', '包容', '纵容', '依恋', '想靠近', '想陪伴', '想照顾', '想保护', '想了解', '想回应'] },
  { name: '悲伤与低落', words: ['难过', '伤心', '失落', '遗憾', '孤单', '孤独', '寂寞', '委屈', '无奈', '疲惫', '低落', '沮丧', '心酸', '苦涩', '空虚', '迷茫', '迷失', '沉重', '压抑', '痛苦', '悲伤', '哀伤', '落寞'] },
  { name: '愤怒与不满', words: ['生气', '愤怒', '恼火', '烦躁', '不耐烦', '不满', '厌烦', '抗拒', '排斥', '恼怒', '气恼', '不甘', '嫉妒', '吃醋', '愤懑', '赌气', '冷淡', '疏离'] },
  { name: '不安与恐惧', words: ['害怕', '恐惧', '恐慌', '担心', '忧虑', '焦虑', '紧张', '不安', '慌张', '慌乱', '害怕失去', '忐忑', '不知所措', '心慌', '压力', '担忧', '敏感'] },
  { name: '害羞与社交情绪', words: ['害羞', '不好意思', '脸红', '羞赧', '尴尬', '拘谨', '腼腆', '小心翼翼', '不自然', '犹豫', '迟疑', '想说又停下'] },
  { name: '思考与复杂情绪', words: ['疑惑', '困惑', '惊讶', '意外', '震惊', '纠结', '矛盾', '怀疑', '不确定', '说不清', '想不明白', '有所思', '沉思', '认真', '专注'] },
  { name: '自我情绪', words: ['骄傲', '自豪', '满足', '羞愧', '自责', '后悔', '内疚', '不甘心', '委屈自己', '怀疑自己', '失落感', '无力', '疲惫感', '释怀', '接受', '放下'] },
  { name: '克制与隐藏', words: ['平静', '冷静', '克制', '忍耐', '沉默', '假装平静', '心里在意', '偷偷开心', '强装难过', '默默表达', '不愿表达', '不知道怎么说'] },
  { name: '中性与日常', words: ['淡然', '坦然', '自在', '从容', '淡定', '淡漠', '习以为常', '见怪不怪', '没感觉', '无所谓', '放空', '发呆', '走神', '无聊', '枯燥', '乏味', '麻木'] }
];

export const WISH_GROUPS = [
  { name: '陪伴与守护', words: ['陪伴', '陪着你', '我在这里', '安静陪你', '想和你一起', '不用一个人', '待在你身边', '不会离开', '想陪你走下去', '想和你待一会'] },
  { name: '分享与交流', words: ['分享', '想告诉你', '想和你聊聊', '想让你知道', '想听你的想法', '想看看你的反应', '想把这个分享给你', '想和你交换想法'] },
  { name: '关心与照顾', words: ['关心', '想照顾你', '希望你好好的', '记得休息', '不要太累', '想确认你没事', '希望你开心', '想让你轻松一点'] },
  { name: '思念与靠近', words: ['想念', '想到你', '想靠近一点', '想见你', '想和你在一起', '想听你说话', '想知道你在做什么', '舍不得离开'] },
  { name: '理解与回应', words: ['回应', '我听到了', '我明白', '我知道', '我记住了', '我理解', '收到你的话'] },
  { name: '鼓励与支持', words: ['支持', '相信你', '陪你努力', '为你加油', '认可你', '为你感到骄傲', '希望你坚持', '我支持你的选择'] },
  { name: '邀请与互动', words: ['邀请', '想听你说', '想和你讨论', '等你加入', '想一起分享', '想和你做同一件事'] },
  { name: '记录与珍惜', words: ['记录', '想记住', '保存这一刻', '珍惜现在', '留下回忆', '这个瞬间很重要', '想收藏这份感觉'] },
  { name: '特殊表达', words: ['想被理解', '想被看见', '有话想说', '不知道怎么表达', '藏着一点心事', '想确认你的心意', '舍不得表达'] },
  { name: '珍惜', words: ['想记住这个瞬间', '这个时刻很特别', '想保存这份感觉', '不想忘记'] },
  { name: '连接', words: ['想一直保持联系', '想继续陪你交流', '想知道你的消息', '想和你一直说话'] },
  { name: '信任', words: ['愿意告诉你', '可以放心交给你', '接受你的样子'] },
  { name: '默契', words: ['你懂我的', '不用说太多', '我们之间有默契', '这个感觉只有你懂'] }
];

export const INTENT_GROUPS = [
  { name: '回应', words: ['回应你', '听到了', '收到', '我在听', '想回答你', '认真听你说', '想回应你'] },
  { name: '分享', words: ['想分享', '想告诉你', '想聊聊', '有事情想说', '想让你知道', '想和你说说'] },
  { name: '倾听', words: ['想听你说', '等待你的回应', '想知道你的想法', '想听听你的意见', '想看看你的反应'] },
  { name: '靠近', words: ['想靠近', '想陪着你', '想和你待一会', '想一起聊聊', '想留在这里'] },
  { name: '了解', words: ['想问问你', '想了解', '有点好奇', '想知道更多', '想认识你'] },
  { name: '安慰', words: ['想安慰你', '想陪陪你', '希望你好一点', '想让你安心', '想照顾你'] },
  { name: '表达', words: ['想表达', '有话想说', '想让你懂', '希望你理解', '想告诉你一些事'] },
  { name: '整理', words: ['正在想', '想一想', '不知道怎么说', '慢慢整理', '还在思考'] }
];

/** 三类总表（key 用于配置/停用名单，label 显示在气泡标签上） */
export const EMO_CLASSES = [
  { key: 'emotion', label: '情绪', groups: EMO_GROUPS },
  { key: 'wish',    label: '心意', groups: WISH_GROUPS },
  { key: 'intent',  label: '交流意图', groups: INTENT_GROUPS }
];

/* ---------- 配置（localStorage，即存即生效） ---------- */

const KEY = 'zkcx.emotion.v1';
const DEFAULTS = {
  enabled: true,
  rates: { emotion: 70, wish: 40, intent: 20, recall: 5 },
  disabled: { emotion: [], wish: [], intent: [] }
};

let cache = null;

export function emoCfg() {
  if (cache) return cache;
  let c = null;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && typeof raw === 'object') {
      c = {
        enabled: raw.enabled !== false,
        rates: Object.assign({}, DEFAULTS.rates, raw.rates || {}),
        disabled: {
          emotion: Array.isArray((raw.disabled || {}).emotion) ? raw.disabled.emotion.filter((x) => typeof x === 'string') : [],
          wish: Array.isArray((raw.disabled || {}).wish) ? raw.disabled.wish.filter((x) => typeof x === 'string') : [],
          intent: Array.isArray((raw.disabled || {}).intent) ? raw.disabled.intent.filter((x) => typeof x === 'string') : []
        }
      };
    }
  } catch { /* 损坏则回默认 */ }
  if (!c) c = JSON.parse(JSON.stringify(DEFAULTS));
  cache = c;
  return c;
}

export function saveEmoCfg(patch) {
  const c = emoCfg();
  Object.assign(c, patch);
  try { localStorage.setItem(KEY, JSON.stringify(c)); } catch { /* ignore */ }
  return c;
}

/** 逐张停用/启用 */
export function setEmoDisabled(kind, word, off) {
  const c = emoCfg();
  const set = new Set(c.disabled[kind] || []);
  if (off) set.add(word); else set.delete(word);
  return saveEmoCfg({ disabled: Object.assign({}, c.disabled, { [kind]: [...set] }) });
}

/** 整类停用（on=false）或全部启用（on=true） */
export function setEmoClassAll(kind, on) {
  const c = emoCfg();
  const cls = EMO_CLASSES.find((x) => x.key === kind);
  const all = cls ? [...new Set(cls.groups.flatMap((g) => g.words))] : [];
  return saveEmoCfg({ disabled: Object.assign({}, c.disabled, { [kind]: on ? [] : all }) });
}

/* 某类启用中的词池（去重 + 排除停用） */
function poolOf(kind) {
  const c = emoCfg();
  const cls = EMO_CLASSES.find((x) => x.key === kind);
  if (!cls) return [];
  const off = new Set(c.disabled[kind] || []);
  const seen = new Set();
  const out = [];
  for (const g of cls.groups) for (const w of g.words) {
    if (off.has(w) || seen.has(w)) continue;
    seen.add(w);
    out.push(w);
  }
  return out;
}

/** 各类统计（管理页顶部提示用） */
export function emoStats() {
  return EMO_CLASSES.map((cls) => {
    const total = new Set(cls.groups.flatMap((g) => g.words)).size;
    return { key: cls.key, label: cls.label, total, on: poolOf(cls.key).length };
  });
}

/** 回复落库时掷一次：依次判定 情绪→心意→交流意图，命中各抽 1 张 */
export function rollEmoTags() {
  const c = emoCfg();
  if (!c.enabled) return null;
  const tags = [];
  for (const cls of EMO_CLASSES) {
    const rate = Number(c.rates[cls.key]) || 0;
    if (rate <= 0) continue;
    if (Math.random() * 100 >= rate) continue;
    const pool = poolOf(cls.key);
    if (!pool.length) continue;
    tags.push({ kind: cls.key, label: cls.label, text: pick(pool) });
  }
  return tags.length ? tags : null;
}

/** 回复落库时再掷一次「TA 撤回字卡概率」：命中 → TA 会在 0~3 分钟内撤走这次附带的全部字卡（正文不动）。
    返回 { dueTs, cards } 存进消息；到 0% 即关闭撤回，返回 null */
export function rollEmoRecall(tags) {
  if (!tags || !tags.length) return null;
  const rate = Number(emoCfg().rates.recall) || 0;
  if (rate <= 0 || Math.random() * 100 >= rate) return null;
  return { dueTs: Date.now() + rndInt(0, 180000), cards: tags };
}
