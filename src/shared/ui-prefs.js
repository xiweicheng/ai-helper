// shared/ui-prefs.js - 小型 UI 偏好的插件级读写（chrome.storage.local）
// 旧版本用页面级 localStorage 存过的值，首次读取时自动迁移并清理旧键。

const UI_PREF_PREFIX = 'ui.';

function storageLocal() {
  try {
    return (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) || null;
  } catch (e) {
    return null;
  }
}

/**
 * 读取插件级 UI 偏好。
 * @param {string} name 偏好名（自动加 ui. 前缀）
 * @param {string|null} [legacyKey] 旧 localStorage 键名，用于一次性迁移
 * @param {*} [fallback] chrome.storage 不可用或键不存在时的默认值
 * @returns {Promise<*>}
 */
export async function getUiPref(name, legacyKey = null, fallback = null) {
  const area = storageLocal();
  const key = UI_PREF_PREFIX + name;
  if (area) {
    try {
      const res = await area.get([key]);
      if (res && res[key] !== undefined) return res[key];
      if (legacyKey) {
        const legacy = readLegacy(legacyKey);
        if (legacy !== null) {
          try {
            await area.set({ [key]: legacy });
            removeLegacy(legacyKey);
          } catch (e) {
            // 回填失败则保留旧键，下次读取再重试
          }
          return legacy;
        }
      }
    } catch (e) {
      // 读取失败走默认值/旧键兜底
    }
  }
  if (legacyKey) {
    const legacy = readLegacy(legacyKey);
    if (legacy !== null) return legacy;
  }
  return fallback;
}

/**
 * 写入插件级 UI 偏好（失败静默，不影响交互）。
 */
export function setUiPref(name, value) {
  const area = storageLocal();
  if (!area) return;
  try {
    const pending = area.set({ [UI_PREF_PREFIX + name]: value });
    pending?.catch?.(() => {});
  } catch (e) {
    // 忽略
  }
}

function readLegacy(key) {
  try {
    return localStorage.getItem(key);
  } catch (e) {
    return null;
  }
}

function removeLegacy(key) {
  try {
    localStorage.removeItem(key);
  } catch (e) {
    // 忽略
  }
}
