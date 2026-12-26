// storage/custom-qa-store.js - 划词「自定义问答」留存存储
//
// 浮层关闭后仍保留问答记录，可在「收纳箱 → 自定义问答」找回并继续问答。
// 与主会话分开存储（不进入会话列表），但保留 parentSessionId：
//   1) 主会话被彻底删除时按 parentSessionId 级联清理；
//   2) 浮层里的「跳转到主会话」按钮据此定位来源会话。
//
// 性能：正文与摘要分两个 store 双写。收纳箱列表只读摘要（不含轮次/回答正文），
// 读库成本只跟记录条数相关，与历史问答总量无关；正文只在真正恢复某个记录时按 id 读取。

import { getDB, withStore } from './db.js';
import logger from '../shared/logger.js';

// 最多保留的自定义问答记录数（按最近更新时间淘汰最旧记录，避免无限膨胀）
export const CUSTOM_QA_MAX_RECORDS = 100;
const STORE = 'customQaSessions';
const INDEX_STORE = 'customQaIndex';
/** 收纳箱列表副标题「最近提问」的最大长度（与主会话列表同口径） */
const LAST_QUESTION_MAX_CHARS = 60;

/**
 * 最近一轮提问（纯文本、压平空白、截断）。
 * 纯图片/纯文件提问按微信惯例用中括号占位，避免列表只剩标题认不出内容。
 */
function extractLastQuestion(turns) {
  if (!Array.isArray(turns) || turns.length === 0) return '';
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const turn = turns[i];
    if (!turn) continue;
    const flat = String(turn.question || '').replace(/\s+/g, ' ').trim();
    if (flat) return flat.substring(0, LAST_QUESTION_MAX_CHARS);
    const labels = [];
    if (Array.isArray(turn.images)) {
      turn.images.forEach(() => labels.push('[图片]'));
    }
    if (Array.isArray(turn.files)) {
      turn.files.forEach(() => labels.push('[文件]'));
    }
    if (labels.length) return labels.join(' ');
  }
  return '';
}

/**
 * 记录摘要：去掉轮次正文、用户消息原文与文件解析内容，只留列表必要字段。
 * @param {Object} record
 * @returns {Object|null}
 */
export function buildCustomQaSummary(record) {
  if (!record || !record.id) return null;
  return {
    id: record.id,
    parentSessionId: record.parentSessionId || null,
    parentSessionTitle: record.parentSessionTitle || '',
    title: record.title || '',
    lastQuestion: extractLastQuestion(record.turns),
    turnCount: Array.isArray(record.turns) ? record.turns.length : 0,
    createdAt: record.createdAt || null,
    updatedAt: record.updatedAt || null,
  };
}

/** 只回写摘要字段（不整条重写问答正文，避免覆盖并发更新） */
function patchCustomQaSummary(id, patch) {
  return withStore(INDEX_STORE, 'readwrite', (store, resolve) => {
    const request = store.get(id);
    request.onsuccess = () => {
      const current = request.result;
      // 只补缺失字段：自愈读正文期间可能又追加了新轮次，不能把更新的提问覆盖回去
      if (!current || current.lastQuestion !== undefined) {
        resolve(false);
        return;
      }
      store.put({ ...current, ...patch });
      resolve(true);
    };
    request.onerror = () => resolve(false);
  });
}

// 「最近提问」摘要自愈：每个运行期只尝试一次，只在确实缺值时才读正文补算
let lastQuestionRepairStarted = false;

/** 老摘要没有 lastQuestion：后台逐条补算，下次刷新列表即可显示 */
function scheduleLastQuestionRepair(summaries) {
  if (lastQuestionRepairStarted) return;
  lastQuestionRepairStarted = true;
  const missing = summaries.filter(
    (s) => s && s.id && s.lastQuestion === undefined && (s.turnCount || 0) > 0,
  );
  if (missing.length === 0) return;
  void (async () => {
    for (const summary of missing) {
      try {
        const record = await getCustomQaSession(summary.id);
        if (!record) continue;
        const lastQuestion = extractLastQuestion(record.turns);
        if (!lastQuestion) continue;
        await patchCustomQaSummary(summary.id, { lastQuestion });
      } catch { /* 单条失败不影响其它 */ }
    }
  })();
}

/**
 * 保存（新建或覆盖）一条自定义问答记录：正文 + 摘要同一事务双写。
 * 写入成功后异步做一次上限裁剪，不阻塞调用方。
 * @param {Object} record
 * @returns {Promise<boolean>}
 */
export async function saveCustomQaSession(record) {
  const summary = buildCustomQaSummary(record);
  if (!summary) return false;
  try {
    const db = await getDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE, INDEX_STORE], 'readwrite');
      tx.objectStore(STORE).put(record);
      tx.objectStore(INDEX_STORE).put(summary);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('custom qa write failed'));
      tx.onabort = () => reject(tx.error || new Error('custom qa write aborted'));
    });
  } catch (e) {
    logger.warn('[CustomQaStore] save failed:', e?.message || e);
    return false;
  }
  // 裁剪失败不影响本次保存
  pruneCustomQaSessions().catch(() => {});
  return true;
}

/**
 * 收纳箱列表：按最近更新时间倒序返回摘要（不含正文）
 * @returns {Promise<Array>}
 */
export function listCustomQaSessions() {
  return withStore(INDEX_STORE, 'readonly', (store, resolve) => {
    const request = store.getAll();
    request.onsuccess = () => {
      const list = request.result || [];
      list.sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
      scheduleLastQuestionRepair(list);
      resolve(list);
    };
    request.onerror = () => resolve([]);
  });
}

/**
 * 按 id 读取完整记录（含全部问答轮次）
 * @param {string} id
 * @returns {Promise<Object|null>}
 */
export function getCustomQaSession(id) {
  if (!id) return Promise.resolve(null);
  return withStore(STORE, 'readonly', (store, resolve) => {
    const request = store.get(id);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => resolve(null);
  });
}

/**
 * 删除单条记录（正文 + 摘要同事务）
 * @param {string} id
 * @returns {Promise<boolean>}
 */
export async function deleteCustomQaSession(id) {
  if (!id) return false;
  try {
    const db = await getDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE, INDEX_STORE], 'readwrite');
      tx.objectStore(STORE).delete(id);
      tx.objectStore(INDEX_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('custom qa delete failed'));
      tx.onabort = () => reject(tx.error || new Error('custom qa delete aborted'));
    });
    return true;
  } catch (e) {
    logger.warn('[CustomQaStore] delete failed:', e?.message || e);
    return false;
  }
}

/**
 * 主会话彻底删除时级联清理其全部自定义问答记录。
 * 主会话移入回收站（软删除）时不清理：主会话仍可恢复，记录也应保留。
 * @param {string} parentSessionId
 * @returns {Promise<number>} 删除的记录数
 */
export async function deleteCustomQaSessionsByParent(parentSessionId) {
  if (!parentSessionId) return 0;
  try {
    const db = await getDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE, INDEX_STORE], 'readwrite');
      const fullStore = tx.objectStore(STORE);
      const indexStore = tx.objectStore(INDEX_STORE);
      let count = 0;
      const request = fullStore.index('parentSessionId').getAllKeys(parentSessionId);
      request.onsuccess = () => {
        for (const key of request.result || []) {
          fullStore.delete(key);
          indexStore.delete(key);
          count++;
        }
      };
      request.onerror = () => reject(request.error || new Error('custom qa cascade read failed'));
      tx.oncomplete = () => resolve(count);
      tx.onerror = () => reject(tx.error || new Error('custom qa cascade failed'));
      tx.onabort = () => reject(tx.error || new Error('custom qa cascade aborted'));
    });
  } catch (e) {
    logger.warn('[CustomQaStore] cascade delete failed:', e?.message || e);
    return 0;
  }
}

/**
 * 裁剪超出上限的记录：只读摘要排序，按 id 删除最旧的多余记录。
 * @param {number} [limit]
 * @returns {Promise<number>} 删除的记录数
 */
export async function pruneCustomQaSessions(limit = CUSTOM_QA_MAX_RECORDS) {
  const summaries = await withStore(INDEX_STORE, 'readonly', (store, resolve) => {
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => resolve([]);
  });
  if (!Array.isArray(summaries) || summaries.length <= limit) return 0;

  const sorted = [...summaries].sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
  const staleIds = sorted.slice(limit).map((item) => item.id).filter(Boolean);
  if (staleIds.length === 0) return 0;

  try {
    const db = await getDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE, INDEX_STORE], 'readwrite');
      for (const id of staleIds) {
        tx.objectStore(STORE).delete(id);
        tx.objectStore(INDEX_STORE).delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('custom qa prune failed'));
      tx.onabort = () => reject(tx.error || new Error('custom qa prune aborted'));
    });
    return staleIds.length;
  } catch (e) {
    logger.warn('[CustomQaStore] prune failed:', e?.message || e);
    return 0;
  }
}
