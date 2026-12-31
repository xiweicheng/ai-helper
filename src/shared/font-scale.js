/**
 * AI Helper 界面字号缩放读写与跨环境同步
 * 机制与 theme.js 对齐：偏好持久化于插件级 chrome.storage.local（appFontScale，百分比整数），
 * 生效值写到 <html> 的内联 CSS 变量 --ui-font-scale（1 = 100%），
 * 样式里的字号统一写成 calc(Npx * var(--ui-font-scale, 1)) 随档位等比放大。
 * 采用「只放大字号」而非 CSS zoom：zoom 会让 getBoundingClientRect 与 style/offset 坐标错位，
 * 导致大量 JS 定位的弹层/菜单偏移，字号变量化不改变坐标体系，零布局定位风险。
 */

const KEY = 'appFontScale';
export const FONT_SCALE_MIN = 80;
export const FONT_SCALE_MAX = 150;
export const FONT_SCALE_STEP = 10;
const DEFAULT_SCALE = 100;
let current = DEFAULT_SCALE;
const subscribers = [];
let listenerBound = false;

function normalize(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_SCALE;
  return Math.min(FONT_SCALE_MAX, Math.max(FONT_SCALE_MIN, Math.round(n)));
}

function apply(next) {
  const changed = next !== current;
  current = next;
  if (typeof document !== 'undefined') {
    document.documentElement.style.setProperty('--ui-font-scale', String(next / 100));
    document.documentElement.setAttribute('data-font-scale', String(next));
  }
  if (!changed) return;
  subscribers.slice().forEach((cb) => {
    try { cb(next); } catch (e) { console.warn('[font-scale] subscriber error', e); }
  });
}

function readStoredScale() {
  return new Promise((resolvePromise) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise(value);
    };
    // 兜底：存储异常时也不让初始化一直挂起
    const timer = setTimeout(() => finish(null), 1500);
    try {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local || !chrome.storage.local.get) {
        finish(null);
        return;
      }
      chrome.storage.local.get([KEY], (o) => {
        if (chrome.runtime && chrome.runtime.lastError) { finish(null); return; }
        finish(o || {});
      });
    } catch (e) {
      finish(null);
    }
  });
}

export function getFontScale() { return current; }
export function subscribeFontScale(cb) { subscribers.push(cb); }

export async function initFontScale() {
  if (!listenerBound && typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes[KEY]) {
        apply(normalize(changes[KEY].newValue));
      }
    });
    listenerBound = true;
  }
  const stored = await readStoredScale();
  apply(stored === null ? current : normalize(stored[KEY]));
}

export async function setFontScale(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return;
  const next = normalize(n);
  apply(next);
  await new Promise((r) => chrome.storage.local.set({ [KEY]: next }, r));
}
