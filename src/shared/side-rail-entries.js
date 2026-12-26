/**
 * 侧栏入口（右侧图标轨道）可配置项
 *
 * 默认全部启用；用户在设置页取消勾选后，侧边栏对应槽位隐藏。
 * 存储为单个对象 { workspace, bookmark, toc, search, todo, schedule, terminal }，
 * 缺省字段按启用处理，方便后续新增入口时无需迁移旧数据。
 */

export const SIDE_RAIL_STORAGE_KEY = 'sideRailEntries';

/** 槽位标识，与 side-rail.js 的 SLOT_ORDER 保持一致 */
export const SIDE_RAIL_ENTRY_IDS = ['workspace', 'bookmark', 'toc', 'search', 'todo', 'schedule', 'external', 'terminal'];

export const DEFAULT_SIDE_RAIL_ENTRIES = {
  workspace: true,
  bookmark: true,
  toc: true,
  search: true,
  todo: true,
  schedule: true,
  external: true,
  terminal: true,
};

/**
 * 归一化存储值：非对象/缺字段/非布尔值一律回落为启用
 * @param {*} raw - chrome.storage 中的原始值
 * @returns {typeof DEFAULT_SIDE_RAIL_ENTRIES}
 */
export function normalizeSideRailEntries(raw) {
  const out = { ...DEFAULT_SIDE_RAIL_ENTRIES };
  if (raw && typeof raw === 'object') {
    for (const id of SIDE_RAIL_ENTRY_IDS) {
      if (typeof raw[id] === 'boolean') out[id] = raw[id];
    }
  }
  return out;
}
