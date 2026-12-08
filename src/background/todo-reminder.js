// background/todo-reminder.js - 待办截止提醒
//
// 截止日只有「天」精度，不需要分钟级轮询：
// - chrome.alarms 周期唤醒 Service Worker；浏览器关着时不会触发，重开后的首拍补上；
// - 每个 (id, dueAt) 只提醒一次，记录在 chrome.storage.local，截止日被改后才会再次提醒；
// - 多条同时到期合成一条通知，避免一次弹出一串。

import { getAllTodos } from '../storage/db.js';
import { selectDueReminders } from '../side_panel/todo-model.js';
import { t, registerTranslations } from '../shared/i18n.js';
import logger from '../shared/logger.js';

const ALARM_NAME = 'todo-due-reminder';
const PERIOD_MINUTES = 10;
const LOG_KEY = 'todoReminderLog';
const NOTIFICATION_ID = 'todo-due-reminder';

registerTranslations('zh', {
  todoReminder: {
    title: '待办提醒',
    one: '「{title}」已到截止日',
    many: '{n} 条待办已到截止日，最早一条：「{title}」',
  },
});

registerTranslations('en', {
  todoReminder: {
    title: 'Todo reminder',
    one: '"{title}" is due',
    many: '{n} todos are due, earliest: "{title}"',
  },
});

let checking = false;

async function readLog() {
  try {
    if (typeof chrome === 'undefined' || !chrome.storage?.local?.get) return {};
    const result = await chrome.storage.local.get([LOG_KEY]);
    const log = result && result[LOG_KEY];
    return log && typeof log === 'object' ? log : {};
  } catch (e) {
    logger.warn('[TodoReminder] read log failed:', e?.message || e);
    return {};
  }
}

async function writeLog(log) {
  if (typeof chrome === 'undefined' || !chrome.storage?.local?.set) return;
  await chrome.storage.local.set({ [LOG_KEY]: log });
}

function showNotification(due) {
  if (typeof chrome === 'undefined' || !chrome.notifications?.create) return;
  const first = due[0];
  const message = due.length === 1
    ? t('todoReminder.one', { title: first.title })
    : t('todoReminder.many', { n: due.length, title: first.title });

  let iconUrl = 'icons/icon128.png';
  try {
    iconUrl = chrome.runtime.getURL('icons/icon128.png') || iconUrl;
  } catch {
    // runtime 异常时保留相对路径，create 失败也只记日志，不影响待办数据
  }

  try {
    chrome.notifications.create(NOTIFICATION_ID, {
      type: 'basic',
      title: t('todoReminder.title'),
      message,
      iconUrl,
    }, () => {
      // 读一次 lastError 防止控制台出现 unchecked error
      void chrome.runtime?.lastError;
    });
  } catch (e) {
    logger.warn('[TodoReminder] notify failed:', e?.message || e);
  }
}

/**
 * 扫描到期待办并发通知。返回值仅用于日志/单测。
 * @param {number} [now]
 * @returns {Promise<number>} 本次提醒的条数
 */
export async function checkDueTodos(now = Date.now()) {
  if (checking) return 0;
  checking = true;
  try {
    const [todos, log] = await Promise.all([getAllTodos(), readLog()]);
    const due = selectDueReminders(todos, log, now);
    if (due.length === 0) return 0;

    const nextLog = { ...log };
    for (const todo of due) nextLog[todo.id] = todo.dueAt;
    // 已删除的条目不留在日志里，避免无限增长
    const existing = new Set((todos || []).map(item => item.id));
    for (const id of Object.keys(nextLog)) {
      if (!existing.has(id)) delete nextLog[id];
    }
    await writeLog(nextLog);

    showNotification(due);
    return due.length;
  } catch (e) {
    logger.warn('[TodoReminder] check failed:', e?.message || e);
    return 0;
  } finally {
    checking = false;
  }
}

// 顶层同步注册（MV3 唤醒依赖），与后台其它周期任务保持一致
chrome.alarms?.onAlarm?.addListener?.((alarm) => {
  if (alarm?.name !== ALARM_NAME) return;
  checkDueTodos().catch(() => {});
});

/** 启动提醒器：补齐闹钟 + 立即扫一次（浏览器重启可能清空闹钟） */
export function initTodoReminder() {
  try {
    chrome.alarms.get(ALARM_NAME, (alarm) => {
      if (chrome.runtime?.lastError) return;
      if (!alarm) {
        chrome.alarms.create(ALARM_NAME, { delayInMinutes: 1, periodInMinutes: PERIOD_MINUTES });
      }
    });
  } catch (e) {
    logger.warn('[TodoReminder] ensure alarm failed:', e?.message || e);
  }
  checkDueTodos().catch(() => {});
}
