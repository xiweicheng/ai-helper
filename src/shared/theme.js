/**
 * AI Helper 主题读写与跨环境同步
 * 机制来源：docs/superpowers/specs/2026-10-18-theme-switching-design.md §3
 * 约定：偏好 preference = 'light' | 'dark' | 'system'（持久化于插件级 chrome.storage.local 的 appTheme）；
 *      生效值 resolved = 'light' | 'dark'（写到 <html data-theme> 上，供 CSS 变量翻转）。
 * 防闪烁：主题解析完成前由 theme.css 遮挡 body（html:not([data-theme])），模块加载即预读插件级存储，
 *        initTheme() 解析完成后才写入 data-theme 显形，不再使用页面级 localStorage 镜像。
 */

const KEY = 'appTheme';
const LEGACY_MIRROR_KEY = 'appThemeResolved';
const VALID = ['light', 'dark', 'system'];
let preference = 'light';
let resolved = 'light';
let mq = null;
let mqHandler = null;
const subscribers = [];
let listenerBound = false;

function apply(next) {
  const changed = next !== resolved;
  resolved = next;
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', next);
  }
  // 仅在生效值真正变化时通知订阅者：吞掉本页 setTheme→onChanged 回声与 system 未变的重复触发
  if (!changed) return;
  subscribers.slice().forEach((cb) => {
    try { cb(next); } catch (e) { console.warn('[theme] subscriber error', e); }
  });
}

function resolve(pref) {
  if (pref === 'system') {
    return (typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
  }
  return pref === 'dark' ? 'dark' : 'light';
}

function readStoredPreference() {
  return new Promise((resolvePromise) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise(value);
    };
    // 兜底：存储异常时也不让页面一直处于遮挡状态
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

// 模块加载即开始读取插件级偏好，与后续脚本解析/初始化并行，缩短首帧等待
let storedPreferencePromise = null;
function loadStoredPreferenceOnce() {
  if (!storedPreferencePromise) storedPreferencePromise = readStoredPreference();
  return storedPreferencePromise;
}
void loadStoredPreferenceOnce();

export function getTheme() { return preference; }
export function getResolvedTheme() { return resolved; }
export function subscribeTheme(cb) { subscribers.push(cb); }

export async function initTheme() {
  if (typeof matchMedia !== 'undefined') {
    mq = matchMedia('(prefers-color-scheme: dark)');
    if (mqHandler) mq.removeEventListener('change', mqHandler);
    mqHandler = () => { if (preference === 'system') apply(resolve('system')); };
    mq.addEventListener('change', mqHandler);
  }
  if (!listenerBound && typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.appTheme && VALID.includes(changes.appTheme.newValue)) {
        preference = changes.appTheme.newValue;
        apply(resolve(preference));
      }
    });
    listenerBound = true;
  }
  const stored = await loadStoredPreferenceOnce();
  if (stored !== null) {
    // 清理旧版本遗留的页面级镜像键（仅在正式存储读取成功后清理）
    try { localStorage.removeItem(LEGACY_MIRROR_KEY); } catch (e) { /* 隐私模式忽略 */ }
    preference = VALID.includes(stored[KEY]) ? stored[KEY] : 'light';
  } else {
    // 存储读取失败：沿用旧镜像已解析的生效主题，避免暗色用户偶发变亮；
    // 仍会 apply 一次确保 data-theme 落地、解除首帧遮挡
    let mirror = null;
    try { mirror = localStorage.getItem(LEGACY_MIRROR_KEY); } catch (e) { /* 隐私模式忽略 */ }
    if (mirror === 'light' || mirror === 'dark') preference = mirror;
  }
  apply(resolve(preference));
}

export async function setTheme(pref) {
  if (!VALID.includes(pref)) return;
  preference = pref;
  apply(resolve(pref));
  await new Promise((r) => chrome.storage.local.set({ appTheme: pref }, r));
}
