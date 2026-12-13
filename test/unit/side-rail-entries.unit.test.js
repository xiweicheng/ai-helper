// @vitest-environment jsdom
// side-rail-entries.unit.test.js - 侧栏入口显隐配置（默认全开、按配置隐藏、变更实时生效）
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  SIDE_RAIL_STORAGE_KEY,
  SIDE_RAIL_ENTRY_IDS,
  DEFAULT_SIDE_RAIL_ENTRIES,
  normalizeSideRailEntries,
} from '../../src/shared/side-rail-entries.js';

let changeListeners = [];

beforeEach(() => {
  // initSideRail 会排一个 120ms 的「重新夹取面板」定时器；用假定时器避免跨文件泄漏
  vi.useFakeTimers();
  document.body.innerHTML = '<div id="chatContainer"></div>';
  changeListeners = [];
  // 模拟用户关掉「收藏」与「终端」两个入口
  globalThis.chrome.storage.local.get = (keys, cb) => cb({
    [SIDE_RAIL_STORAGE_KEY]: { bookmark: false, terminal: false },
  });
  globalThis.chrome.storage.onChanged = {
    addListener: (fn) => changeListeners.push(fn),
  };
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('normalizeSideRailEntries', () => {
  it('缺省/空值/非法值一律回落为全部启用', () => {
    expect(normalizeSideRailEntries(undefined)).toEqual(DEFAULT_SIDE_RAIL_ENTRIES);
    expect(normalizeSideRailEntries(null)).toEqual(DEFAULT_SIDE_RAIL_ENTRIES);
    expect(normalizeSideRailEntries({ bookmark: 'no' })).toEqual(DEFAULT_SIDE_RAIL_ENTRIES);
    expect(normalizeSideRailEntries([])).toEqual(DEFAULT_SIDE_RAIL_ENTRIES);
  });

  it('只保留已知入口的布尔值，未知字段丢弃', () => {
    const result = normalizeSideRailEntries({ bookmark: false, unknownEntry: false });
    expect(result.bookmark).toBe(false);
    expect(result).not.toHaveProperty('unknownEntry');
    for (const id of SIDE_RAIL_ENTRY_IDS) {
      expect(typeof result[id]).toBe('boolean');
    }
  });
});

describe('side-rail 入口槽位显隐', () => {
  it('按存储配置隐藏槽位，配置变化后实时更新', async () => {
    const { initSideRail } = await import('../../src/side_panel/side-rail.js');
    const rail = initSideRail();
    const slot = (name) => rail.querySelector(`.side-rail-slot[data-slot="${name}"]`);

    expect(slot('bookmark').style.display).toBe('none');
    expect(slot('terminal').style.display).toBe('none');
    expect(slot('workspace').style.display).toBe('');
    expect(slot('todo').style.display).toBe('');

    // 设置页取消/恢复勾选 → storage.onChanged → 槽位实时显隐
    changeListeners.forEach((fn) => fn({
      [SIDE_RAIL_STORAGE_KEY]: { oldValue: { bookmark: false }, newValue: { bookmark: true } },
    }, 'local'));
    expect(slot('bookmark').style.display).toBe('');
    // 未出现在配置里的入口按默认启用处理
    expect(slot('terminal').style.display).toBe('');

    changeListeners.forEach((fn) => fn({
      [SIDE_RAIL_STORAGE_KEY]: { oldValue: {}, newValue: { todo: false } },
    }, 'local'));
    expect(slot('todo').style.display).toBe('none');
  });
});
