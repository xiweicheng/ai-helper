// storage/token-store.js - Token 使用统计的 IndexedDB CRUD

import { getDB, withStore } from './db.js';
import { isEphemeralSessionId } from '../shared/session-id.js';
import { isAuxSessionId, classifyCallCategory, isMainContextRecord } from '../shared/token-category.js';

const STORE_NAME = 'tokenStats';

// 全局汇总存储 key
const OVERALL_KEY = 'overall';

// 历史记录上限：每条记录 = 一次 API 调用，不控制会无限增长（全局汇总会全表读取，越大越慢）
// 超出上限时按时间删除最旧记录；用户仍可在统计面板点「清空」手动清掉全部
const MAX_TOKEN_STATS_RECORDS = 50000;
const CLEANUP_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const CLEANUP_WRITE_INTERVAL = 500;
let lastCleanupCheckAt = 0;
let writesSinceCleanupCheck = 0;
let cleanupRunning = false;

// 系统级会话 ID：不计入"总会话数"，但其 Token 消耗仍计入总量
// selection_popup 是划词浮层问答（含自定义问答/带工具追问）共用的伪会话
// aux_global 是无真实会话的辅助调用（标题/追问/Commit/全局工具）桶
/** 是否不应计入「会话数」的系统级/临时会话（伪会话、子任务/子代理派生会话） */
function isSystemSession(sessionId) {
  if (!sessionId) return true;
  try {
    if (isEphemeralSessionId(sessionId)) return true;
  } catch { /* ignore */ }
  return isAuxSessionId(sessionId);
}

/** 本地时区日期 key：YYYY-MM-DD（避免 UTC 分桶导致跨天偏差） */
function toLocalDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * 记录单次 API 调用的 token 使用
 * @param {Object} record
 * @param {string} record.sessionId
 * @param {string} record.model
 * @param {number} record.promptTokens
 * @param {number} record.completionTokens
 * @param {number} record.totalTokens
 * @param {number} record.contextWindow
 * @param {string} record.callType - 'react_loop' | 'non_stream' | 'reflection' | 'tool_reflection' | 'subtask_reflection'
 */
export function recordTokenCall(record) {
  const category = record.category === 'main' || record.category === 'aux'
    ? record.category
    : classifyCallCategory(record.callType, record.sessionId);
  const contextWindow = record.contextWindow > 0 ? record.contextWindow : 256000;
  const entry = {
    id: `tcr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    sessionId: record.sessionId,
    timestamp: new Date().toISOString(),
    model: record.model || 'unknown',
    promptTokens: record.promptTokens || 0,
    completionTokens: record.completionTokens || 0,
    totalTokens: record.totalTokens || 0,
    contextWindow,
    // 辅助调用不参与上下文占比统计，明确记 0 避免历史数据被误算
    contextUsageRate: category === 'aux'
      ? 0
      : ((record.promptTokens || 0) / contextWindow),
    callType: record.callType || 'unknown',
    category
  };

  return withStore(STORE_NAME, 'readwrite', (store, resolve) => {
    const req = store.put(entry);
    req.onsuccess = () => {
      maybeScheduleTokenStatsCleanup();
      resolve(true);
    };
    req.onerror = () => resolve(false);
  });
}

/** 写入后的低频清理触发（节流：首次写入/每 24 小时/每 500 次写入检查一次） */
function maybeScheduleTokenStatsCleanup() {
  try {
    writesSinceCleanupCheck += 1;
    const now = Date.now();
    if (lastCleanupCheckAt > 0
      && (now - lastCleanupCheckAt) < CLEANUP_CHECK_INTERVAL_MS
      && writesSinceCleanupCheck < CLEANUP_WRITE_INTERVAL) {
      return;
    }
    lastCleanupCheckAt = now;
    writesSinceCleanupCheck = 0;
    cleanupOldTokenStats().catch(() => {});
  } catch { /* 清理失败绝不影响记录写入 */ }
}

/**
 * 清理超过上限的 token 历史记录（只保留最近 maxRecords 条，按时间删除最旧记录）
 * 任何异常都静默返回 0，绝不影响主流程
 * @param {Object} [options]
 * @param {number} [options.maxRecords]
 * @returns {Promise<number>} 删除的记录数
 */
export async function cleanupOldTokenStats({ maxRecords = MAX_TOKEN_STATS_RECORDS } = {}) {
  if (cleanupRunning) return 0;
  cleanupRunning = true;
  try {
    const count = await withStore(STORE_NAME, 'readonly', (store, resolve) => {
      const req = store.count();
      req.onsuccess = () => resolve(req.result || 0);
      req.onerror = () => resolve(0);
    });
    let excess = Number(count) - Number(maxRecords);
    if (!Number.isFinite(excess) || excess <= 0) return 0;

    let deleted = 0;
    await withStore(STORE_NAME, 'readwrite', (store, resolve) => {
      const index = store.index('timestamp');
      const req = index.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor || excess <= 0) {
          resolve(true);
          return;
        }
        cursor.delete();
        excess -= 1;
        deleted += 1;
        cursor.continue();
      };
      req.onerror = () => resolve(false);
    });
    return deleted;
  } catch {
    return 0;
  } finally {
    cleanupRunning = false;
  }
}

/**
 * 获取某个会话的 token 汇总
 * @param {string} sessionId
 * @returns {Promise<Object>}
 */
export function getSessionTokenSummary(sessionId) {
  return withStore(STORE_NAME, 'readonly', (store, resolve) => {
    // 使用 sessionId 索引 + key range 缩小候选集（精确匹配 + 子任务前缀 sessionId_xxx），
    // 避免 getAll() 全量加载所有会话的记录
    const index = store.index('sessionId');
    const req = sessionId
      ? index.getAll(IDBKeyRange.bound(sessionId, sessionId + '\uffff'))
      : store.getAll();
    req.onsuccess = () => {
      // 仍需精确过滤，确保语义与原实现一致（排除 sessionIdX 类前缀误匹配）
      const records = (req.result || []).filter(r => 
        r.sessionId === sessionId || 
        (sessionId && r.sessionId?.startsWith(sessionId + '_'))
      );
      if (records.length === 0) {
        resolve({
          sessionId,
          totalPromptTokens: 0,
          totalCompletionTokens: 0,
          totalTokens: 0,
          apiCallCount: 0,
          avgContextUsageRate: 0,
          maxContextUsageRate: 0,
          minContextUsageRate: 0,
          records: []
        });
        return;
      }

      // 上下文占比只取主循环调用；辅助调用（反思/压缩/标题等）的 prompt 大小不计入
      const mainRecords = records.filter(isMainContextRecord);
      const usageRates = mainRecords
        .map(r => r.contextUsageRate ?? (r.contextWindow > 0 ? (r.promptTokens || 0) / r.contextWindow : 0))
        .filter(r => r > 0);
      resolve({
        sessionId,
        totalPromptTokens: records.reduce((s, r) => s + (r.promptTokens || 0), 0),
        totalCompletionTokens: records.reduce((s, r) => s + (r.completionTokens || 0), 0),
        totalTokens: records.reduce((s, r) => s + (r.totalTokens || 0), 0),
        apiCallCount: records.length,
        mainApiCallCount: mainRecords.length,
        avgContextUsageRate: usageRates.length > 0
          ? usageRates.reduce((s, r) => s + r, 0) / usageRates.length
          : 0,
        maxContextUsageRate: usageRates.length > 0 ? Math.max(...usageRates) : 0,
        minContextUsageRate: usageRates.length > 0 ? Math.min(...usageRates) : 0,
        records: records.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)).slice(0, 20)
      });
    };
    req.onerror = () => resolve(null);
  });
}

/**
 * 获取全局 token 汇总
 * @returns {Promise<Object>}
 */
export function getOverallTokenSummary() {
  return withStore(STORE_NAME, 'readonly', (store, resolve) => {
    const req = store.getAll();
    req.onsuccess = () => {
      const records = req.result || [];
      if (records.length === 0) {
        resolve({
          totalPromptTokens: 0,
          totalCompletionTokens: 0,
          totalTokens: 0,
          totalApiCalls: 0,
          totalSessions: 0,
          lastUpdated: null
        });
        return;
      }

      const sessionIds = new Set(
        records.map(r => r.sessionId).filter(id => !isSystemSession(id))
      );
      resolve({
        totalPromptTokens: records.reduce((s, r) => s + (r.promptTokens || 0), 0),
        totalCompletionTokens: records.reduce((s, r) => s + (r.completionTokens || 0), 0),
        totalTokens: records.reduce((s, r) => s + (r.totalTokens || 0), 0),
        totalApiCalls: records.length,
        totalSessions: sessionIds.size,
        lastUpdated: records.reduce((latest, r) => {
          return r.timestamp > latest ? r.timestamp : latest;
        }, '')
      });
    };
    req.onerror = () => resolve(null);
  });
}

/**
 * 清除某个会话的 token 统计
 * @param {string} sessionId
 */
export function clearSessionTokenStats(sessionId) {
  return withStore(STORE_NAME, 'readwrite', (store, resolve) => {
    const req = store.getAll();
    req.onsuccess = () => {
      const records = req.result || [];
      const toDelete = records.filter(r => r.sessionId === sessionId);
      let deleted = 0;
      toDelete.forEach(r => {
        store.delete(r.id);
        deleted++;
      });
      resolve(deleted);
    };
    req.onerror = () => resolve(0);
  });
}

/**
 * 清除所有 token 统计
 */
export function clearAllTokenStats() {
  return withStore(STORE_NAME, 'readwrite', (store, resolve) => {
    const req = store.clear();
    req.onsuccess = () => resolve(true);
    req.onerror = () => resolve(false);
  });
}

/**
 * 获取最近 N 条 token 记录（全局）
 * @param {number} limit
 */
export function getRecentTokenRecords(limit = 20) {
  return withStore(STORE_NAME, 'readonly', (store, resolve) => {
    const req = store.getAll();
    req.onsuccess = () => {
      const records = req.result || [];
      records.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
      resolve(records.slice(0, limit));
    };
    req.onerror = () => resolve([]);
  });
}

// ==================== 阶段二：新增聚合查询接口 ====================

/**
 * 获取最近 N 天的每日 token 聚合
 * @param {number} days - 天数（默认 30）
 * @returns {Promise<Array<{date: string, totalTokens: number, apiCalls: number}>>}
 */
export function getDailyTokenSummary(days = 30) {
  return withStore(STORE_NAME, 'readonly', (store, resolve) => {
    const now = new Date();
    const startDate = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
    // 使用 timestamp 索引下界，只读取区间内记录（ISO 字符串可按字典序比较）
    const index = store.index('timestamp');
    const req = index.getAll(IDBKeyRange.lowerBound(startDate.toISOString()));
    req.onsuccess = () => {
      const records = req.result || [];
      
      // 按天聚合
      const dailyMap = new Map();
      records.forEach(r => {
        const recordDate = new Date(r.timestamp);
        if (recordDate < startDate) return;
        
        const dateKey = toLocalDateKey(recordDate); // YYYY-MM-DD（本地时区，避免 UTC 跨天）
        if (!dailyMap.has(dateKey)) {
          dailyMap.set(dateKey, { date: dateKey, totalTokens: 0, apiCalls: 0 });
        }
        const dayData = dailyMap.get(dateKey);
        dayData.totalTokens += r.totalTokens || 0;
        dayData.apiCalls += 1;
      });
      
      // 转换为数组并按日期排序
      const result = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));
      resolve(result);
    };
    req.onerror = () => resolve([]);
  });
}

/**
 * 按时间范围过滤的全局汇总
 * @param {string} startDate - ISO 日期字符串
 * @param {string} endDate - ISO 日期字符串
 * @returns {Promise<Object>} 同 getOverallTokenSummary 结构
 */
export function getOverallTokenSummaryByRange(startDate, endDate) {
  return withStore(STORE_NAME, 'readonly', (store, resolve) => {
    // 使用 timestamp 索引限定区间，只读取范围内的记录
    const index = store.index('timestamp');
    const req = index.getAll(IDBKeyRange.bound(startDate, endDate));
    req.onsuccess = () => {
      const records = req.result || [];
      const start = new Date(startDate);
      const end = new Date(endDate);
      
      // 二次精确过滤（防御 ISO 格式差异导致的字典序偏差）
      const filtered = records.filter(r => {
        const recordDate = new Date(r.timestamp);
        return recordDate >= start && recordDate <= end;
      });
      
      if (filtered.length === 0) {
        resolve({
          totalPromptTokens: 0,
          totalCompletionTokens: 0,
          totalTokens: 0,
          totalApiCalls: 0,
          totalSessions: 0,
          lastUpdated: null
        });
        return;
      }
      
      const sessionIds = new Set(
        filtered.map(r => r.sessionId).filter(id => !isSystemSession(id))
      );
      resolve({
        totalPromptTokens: filtered.reduce((s, r) => s + (r.promptTokens || 0), 0),
        totalCompletionTokens: filtered.reduce((s, r) => s + (r.completionTokens || 0), 0),
        totalTokens: filtered.reduce((s, r) => s + (r.totalTokens || 0), 0),
        totalApiCalls: filtered.length,
        totalSessions: sessionIds.size,
        lastUpdated: filtered.reduce((latest, r) => {
          return r.timestamp > latest ? r.timestamp : latest;
        }, '')
      });
    };
    req.onerror = () => resolve(null);
  });
}

// ==================== 合并查询（单次扫描同时产出多个聚合结果） ====================

function summarizeRecords(records) {
  if (records.length === 0) {
    return {
      totalPromptTokens: 0,
      totalCompletionTokens: 0,
      totalTokens: 0,
      totalApiCalls: 0,
      totalSessions: 0,
      lastUpdated: null
    };
  }
  const sessionIds = new Set(
    records.map(r => r.sessionId).filter(id => !isSystemSession(id))
  );
  return {
    totalPromptTokens: records.reduce((s, r) => s + (r.promptTokens || 0), 0),
    totalCompletionTokens: records.reduce((s, r) => s + (r.completionTokens || 0), 0),
    totalTokens: records.reduce((s, r) => s + (r.totalTokens || 0), 0),
    totalApiCalls: records.length,
    totalSessions: sessionIds.size,
    lastUpdated: records.reduce((latest, r) => {
      return r.timestamp > latest ? r.timestamp : latest;
    }, '')
  };
}

function aggregateByField(records, field) {
  const map = new Map();
  records.forEach(r => {
    const key = r[field] || 'unknown';
    map.set(key, (map.get(key) || 0) + (r.totalTokens || 0));
  });
  const totalTokens = Array.from(map.values()).reduce((s, v) => s + v, 0);
  return Array.from(map.entries())
    .map(([key, tokens]) => ({
      [field === 'model' ? 'model' : 'callType']: key,
      totalTokens: tokens,
      percentage: totalTokens > 0 ? (tokens / totalTokens) * 100 : 0
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens);
}

/**
 * 一次全表扫描同时产出全局汇总、按模型分布、按调用类型分布
 * 避免面板打开时多次 getAll 扫描
 */
export function getTokenStatsOverview() {
  return withStore(STORE_NAME, 'readonly', (store, resolve) => {
    const req = store.getAll();
    req.onsuccess = () => {
      const records = req.result || [];
      resolve({
        summary: summarizeRecords(records),
        byModel: aggregateByField(records, 'model'),
        byCallType: aggregateByField(records, 'callType')
      });
    };
    req.onerror = () => resolve(null);
  });
}

/**
 * 一次区间扫描同时产出范围内汇总与按天聚合（本地时区）
 * 保证「今天 / 近 7 天 / 近 30 天 / 全部」的汇总卡片与趋势图使用同一范围
 * @param {string} startDate - ISO 日期字符串
 * @param {string} endDate - ISO 日期字符串
 * @returns {Promise<{summary: Object, daily: Array<{date: string, totalTokens: number, apiCalls: number}>}|null>}
 */
export function getRangeTokenStats(startDate, endDate) {
  return withStore(STORE_NAME, 'readonly', (store, resolve) => {
    const index = store.index('timestamp');
    const req = index.getAll(IDBKeyRange.bound(startDate, endDate));
    req.onsuccess = () => {
      const start = new Date(startDate);
      const end = new Date(endDate);
      const records = (req.result || []).filter(r => {
        const recordDate = new Date(r.timestamp);
        return recordDate >= start && recordDate <= end;
      });
      const dailyMap = new Map();
      records.forEach(r => {
        const dateKey = toLocalDateKey(new Date(r.timestamp));
        if (!dailyMap.has(dateKey)) {
          dailyMap.set(dateKey, { date: dateKey, totalTokens: 0, apiCalls: 0 });
        }
        const dayData = dailyMap.get(dateKey);
        dayData.totalTokens += r.totalTokens || 0;
        dayData.apiCalls += 1;
      });
      resolve({
        summary: summarizeRecords(records),
        daily: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date))
      });
    };
    req.onerror = () => resolve(null);
  });
}

/**
 * 按模型聚合的 token 分布
 * @returns {Promise<Array<{model: string, totalTokens: number, percentage: number}>>}
 */
export function getTokenSummaryByModel() {
  return withStore(STORE_NAME, 'readonly', (store, resolve) => {
    const req = store.getAll();
    req.onsuccess = () => {
      const records = req.result || [];
      const modelMap = new Map();
      
      records.forEach(r => {
        const model = r.model || 'unknown';
        if (!modelMap.has(model)) {
          modelMap.set(model, 0);
        }
        modelMap.set(model, modelMap.get(model) + (r.totalTokens || 0));
      });
      
      const totalTokens = Array.from(modelMap.values()).reduce((s, v) => s + v, 0);
      const result = Array.from(modelMap.entries())
        .map(([model, tokens]) => ({
          model,
          totalTokens: tokens,
          percentage: totalTokens > 0 ? (tokens / totalTokens) * 100 : 0
        }))
        .sort((a, b) => b.totalTokens - a.totalTokens);
      
      resolve(result);
    };
    req.onerror = () => resolve([]);
  });
}

/**
 * 按 callType 聚合的 token 分布
 * @returns {Promise<Array<{callType: string, totalTokens: number, percentage: number}>>}
 */
export function getTokenSummaryByCallType() {
  return withStore(STORE_NAME, 'readonly', (store, resolve) => {
    const req = store.getAll();
    req.onsuccess = () => {
      const records = req.result || [];
      const callTypeMap = new Map();
      
      records.forEach(r => {
        const callType = r.callType || 'unknown';
        if (!callTypeMap.has(callType)) {
          callTypeMap.set(callType, 0);
        }
        callTypeMap.set(callType, callTypeMap.get(callType) + (r.totalTokens || 0));
      });
      
      const totalTokens = Array.from(callTypeMap.values()).reduce((s, v) => s + v, 0);
      const result = Array.from(callTypeMap.entries())
        .map(([callType, tokens]) => ({
          callType,
          totalTokens: tokens,
          percentage: totalTokens > 0 ? (tokens / totalTokens) * 100 : 0
        }))
        .sort((a, b) => b.totalTokens - a.totalTokens);
      
      resolve(result);
    };
    req.onerror = () => resolve([]);
  });
}
