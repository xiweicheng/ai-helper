// background/session-trash-sweeper.js - 回收站到期清理
//
// 会话删除后进入回收站（deletedAt），保留 30 天。清理不依赖侧边栏是否打开：
// - chrome.alarms 周期唤醒 Service Worker 执行清理（浏览器端同样能后台定时）；
// - SW 每次启动时补齐闹钟并顺跑一次（浏览器重启可能清空闹钟，与 rehydrateAlarms 同理）；
// - 侧边栏启动 / 删除会话时的懒清理作为兜底（见 session-manager-ui.js）。
//
// 注意：闹钟名不能使用定时任务调度器的 ALARM_PREFIX，否则会被它的孤儿闹钟清理误删。

import { purgeExpiredTrash } from '../storage/session-store.js';
import logger from '../shared/logger.js';

const ALARM_NAME = 'session-trash-sweep';
const PERIOD_MINUTES = 6 * 60; // 每 6 小时扫一次，30 天量级不需要更频繁

let sweeping = false;

async function sweep(reason) {
  if (sweeping) return;
  sweeping = true;
  try {
    const purged = await purgeExpiredTrash();
    if (purged > 0) {
      logger.info(`[TrashSweeper] purged ${purged} expired trashed session(s) (${reason})`);
    }
  } catch (e) {
    logger.warn('[TrashSweeper] sweep failed:', e?.message || e);
  } finally {
    sweeping = false;
  }
}

// 顶层同步注册（MV3 唤醒依赖），与 scheduler 的写法保持一致
chrome.alarms?.onAlarm?.addListener?.((alarm) => {
  if (alarm?.name !== ALARM_NAME) return;
  sweep('alarm').catch(() => {});
});

/**
 * 启动回收站清理器：补齐闹钟 + 立即跑一次。
 * 由 background/index.js 在 SW 启动时调用。
 */
export function initTrashSweeper() {
  try {
    chrome.alarms.get(ALARM_NAME, (alarm) => {
      if (chrome.runtime?.lastError) return;
      if (!alarm) {
        chrome.alarms.create(ALARM_NAME, { delayInMinutes: 1, periodInMinutes: PERIOD_MINUTES });
      }
    });
  } catch (e) {
    logger.warn('[TrashSweeper] ensure alarm failed:', e?.message || e);
  }
  sweep('startup').catch(() => {});
}
