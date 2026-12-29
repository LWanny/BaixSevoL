/* 后台保活
   开启后循环播放一段几乎听不到的极低音量音频（40Hz、振幅 ~0.2%），
   系统会认为站点「正在播放音频」，后台切换时不轻易杀掉或冻结页面。
   Web 环境拿不到真正的系统后台运行权限，这是浏览器内能做到的最接近方式；
   音频由用户点击开关（一次手势）启动，之后切到后台仍持续。
   iOS 需要把本站「添加到主屏幕」后配合静音键关闭才最稳定。 */

const KEY = 'zkcx.keepalive';
let audio = null;

export function keepaliveOn() {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}

/** 生成 2 秒极低音量正弦波 wav（40Hz、振幅 80/32767 ≈ 0.24%，几乎听不见） */
function makeWhisperWav() {
  const sr = 22050, sec = 2, n = sr * sec;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE');
  w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(Math.sin((i / sr) * 2 * Math.PI * 40) * 80), true);
  return new Blob([buf], { type: 'audio/wav' });
}

function begin() {
  if (audio) return true;
  try {
    audio = new Audio(URL.createObjectURL(makeWhisperWav()));
    audio.loop = true;
    audio.volume = 0.15;   // 音源本身极低，这里再留一点余量
    const p = audio.play();
    if (p) p.catch(() => { /* 无手势时会被策略拦下，等下次点击再试 */ });
    /* 让系统把这个音频会话识别为「媒体播放」 */
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({ title: '字卡传信', artist: '保活运行中' });
      } catch { /* ignore */ }
    }
    return true;
  } catch {
    audio = null;
    return false;
  }
}

function stopKeepalive() {
  if (!audio) return;
  try { audio.pause(); audio.src = ''; } catch { /* ignore */ }
  audio = null;
}

export function setKeepalive(on) {
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* ignore */ }
  if (on) return begin();
  stopKeepalive();
  return true;
}

/** 启动时恢复：浏览器自动播放策略可能拦下，绑一次全局手势兜底 */
export function initKeepalive() {
  if (!keepaliveOn()) return;
  begin();
  const retry = () => {
    if (!keepaliveOn()) return document.removeEventListener('pointerdown', retry);
    if (!audio || audio.paused) begin();
    if (audio && !audio.paused) document.removeEventListener('pointerdown', retry);
  };
  document.addEventListener('pointerdown', retry);
}
