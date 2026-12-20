/* 位置功能
   - 我：浏览器定位 → WGS84 转 GCJ-02 → 高德逆地理出地址 → 高德静态地图存进媒体库
     → Open-Meteo（免 Key）取天气，合成一条真实位置卡片消息。
   - TA：从我设置的虚构地点里随机挑一个，发虚拟位置卡片（渐变路网占位图）。
   高德 Web服务 Key 只存本机 localStorage（console.amap.com 免费申请，
   选「Web服务」类型；地理/逆地理/静态地图个人免费额度各约 5000 次/天）。 */

import { uid, pick } from './util.js';
import { kvGet, kvSet } from './store.js';
import { saveMedia } from './media.js';
import * as sched from './scheduler.js';

/* ---------- 高德 Key（只存本机） ---------- */
const AMAP_KEY = 'zkcx.amap.key';
export function getAmapKey() { try { return localStorage.getItem(AMAP_KEY) || ''; } catch { return ''; } }
export function setAmapKey(k) { try { localStorage.setItem(AMAP_KEY, String(k || '').trim()); } catch { /* ignore */ } }

/* ---------- 虚构地点池（TA 位置消息的内容来源） ---------- */
const FP_KEY = 'zkcx.fakePlaces.v1';
export async function fakePlaces() { return (await kvGet(FP_KEY, [])) || []; }
export async function addFakePlace(name, addr) {
  const t = String(name || '').trim();
  if (!t) return null;
  const l = await fakePlaces();
  const p = { id: uid(), name: t, addr: String(addr || '').trim() };
  l.push(p);
  await kvSet(FP_KEY, l);
  return p;
}
export async function removeFakePlace(id) {
  await kvSet(FP_KEY, (await fakePlaces()).filter((p) => p.id !== id));
}

/* ---------- WGS84 → GCJ-02（高德坐标系，不转会偏几百米） ---------- */
const PI = 3.1415926535897932384626;
const A = 6378245;
const EE = 0.00669342162296594323;
function outOfChina(lng, lat) { return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271; }
function tLat(x, y) {
  let r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  r += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3;
  r += (20 * Math.sin(y * PI) + 40 * Math.sin(y / 3 * PI)) * 2 / 3;
  r += (160 * Math.sin(y / 12 * PI) + 320 * Math.sin(y * PI / 30)) * 2 / 3;
  return r;
}
function tLng(x, y) {
  let r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  r += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3;
  r += (20 * Math.sin(x * PI) + 40 * Math.sin(x / 3 * PI)) * 2 / 3;
  r += (150 * Math.sin(x / 12 * PI) + 300 * Math.sin(x / 30 * PI)) * 2 / 3;
  return r;
}
export function wgs2gcj(lng, lat) {
  if (outOfChina(lng, lat)) return { lng, lat };
  let dLat = tLat(lng - 105, lat - 35);
  let dLng = tLng(lng - 105, lat - 35);
  const radLat = lat / 180 * PI;
  let magic = Math.sin(radLat);
  magic = 1 - EE * magic * magic;
  const sm = Math.sqrt(magic);
  dLat = (dLat * 180) / ((A * (1 - EE)) / (magic * sm) * PI);
  dLng = (dLng * 180) / (A / sm * Math.cos(radLat) * PI);
  return { lng: lng + dLng, lat: lat + dLat };
}

/* ---------- Open-Meteo 天气（免 Key，不占高德额度） ---------- */
const WMO = { 0: '晴', 1: '基本晴', 2: '多云', 3: '阴', 45: '雾', 48: '雾凇', 51: '毛毛雨', 53: '毛毛雨', 55: '浓毛毛雨', 56: '冻毛毛雨', 57: '冻毛毛雨', 61: '小雨', 63: '中雨', 65: '大雨', 66: '冻雨', 67: '冻雨', 71: '小雪', 73: '中雪', 75: '大雪', 77: '雪粒', 80: '阵雨', 81: '阵雨', 82: '暴雨', 85: '阵雪', 86: '阵雪', 95: '雷阵雨', 96: '雷阵雨伴冰雹', 99: '雷阵雨伴冰雹' };
const WMO_EMOJI = { 0: '☀️', 1: '🌤️', 2: '⛅', 3: '☁️', 45: '🌫️', 48: '🌫️', 51: '🌦️', 53: '🌦️', 55: '🌦️', 56: '🌧️', 57: '🌧️', 61: '🌧️', 63: '🌧️', 65: '🌧️', 66: '🌧️', 67: '🌧️', 71: '🌨️', 73: '🌨️', 75: '🌨️', 77: '🌨️', 80: '🌦️', 81: '🌦️', 82: '⛈️', 85: '🌨️', 86: '🌨️', 95: '⛈️', 96: '⛈️', 99: '⛈️' };
export async function fetchWeather(lat, lng) {
  try {
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}&current=temperature_2m,weather_code&timezone=auto`;
    const r = await fetch(u).then((x) => x.json());
    const c = r.current || {};
    if (c.temperature_2m === undefined) return '';
    const code = c.weather_code ?? 0;
    return `${WMO_EMOJI[code] || '🌡️'} ${Math.round(c.temperature_2m)}° ${WMO[code] || ''}`;
  } catch { return ''; }
}

/* ---------- 浏览器定位 ---------- */
export function getPosition() {
  return new Promise((res, rej) => {
    if (!navigator.geolocation) return rej(new Error('浏览器不支持定位'));
    navigator.geolocation.getCurrentPosition(
      (p) => res({ lat: p.coords.latitude, lng: p.coords.longitude }),
      (e) => rej(new Error(e.code === 1 ? '你拒绝了定位授权' : e.code === 2 ? '暂时拿不到位置' : '定位超时，再试一次')),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 }
    );
  });
}

/* ---------- 高德逆地理（GCJ-02 坐标 → 地址） ---------- */
export async function reverseGeocode(lng, lat) {
  const fallback = { name: '', addr: `${lat.toFixed(5)}, ${lng.toFixed(5)}` };
  const k = getAmapKey();
  if (!k) return fallback;
  try {
    const r = await fetch(`https://restapi.amap.com/v3/geocode/regeo?key=${encodeURIComponent(k)}&location=${lng.toFixed(6)},${lat.toFixed(6)}`).then((x) => x.json());
    const addr = ((r.regeocode || {}).formatted_address) || '';
    return { name: '', addr: addr || fallback.addr };
  } catch { return fallback; }
}

/* ---------- 高德静态地图（含定位针），抓成 blob 存进媒体库 ---------- */
export async function snapStaticMap(lng, lat) {
  const k = getAmapKey();
  if (!k) return null;
  try {
    const u = `https://restapi.amap.com/v3/staticmap?location=${lng.toFixed(6)},${lat.toFixed(6)}&zoom=15&size=600*300&scale=2&markers=mid,0xE14B5E,A:${lng.toFixed(6)},${lat.toFixed(6)}&key=${encodeURIComponent(k)}`;
    const r = await fetch(u);
    if (!r.ok) return null;
    const blob = await r.blob();
    if (!blob || !(blob.type || '').startsWith('image')) return null;
    return await saveMedia(blob, { type: 'image', w: 1200, h: 600, source: 'me', name: '位置地图' });
  } catch { return null; }
}

/* ---------- 发送：我的真实位置 ---------- */
export async function sendMyLocation() {
  const pos = await getPosition();
  const g = wgs2gcj(pos.lng, pos.lat);                 // 高德用 GCJ-02
  const info = await reverseGeocode(g.lng, g.lat);
  const weather = await fetchWeather(pos.lat, pos.lng); // 天气用原始坐标即可
  const mapId = await snapStaticMap(g.lng, g.lat);
  return sched.addMessage({ role: 'me', type: 'location', loc: {
    fake: false, name: info.name || '我的位置', addr: info.addr,
    lat: g.lat, lng: g.lng, weather, mapId: mapId || null
  } });
}

/* ---------- 发送：TA 的虚构位置（从虚构地点池随机挑） ---------- */
export async function sendTaLocation() {
  const l = await fakePlaces();
  if (!l.length) throw new Error('还没有设置虚构地点');
  const p = pick(l);
  return sched.addMessage({ role: 'ta', type: 'location', loc: {
    fake: true, name: p.name, addr: p.addr || '一个秘密的地点'
  } });
}
