// background/token-recorder.js - Token 使用统计记录模块
// 在 API 调用完成后被调用，将 token 数据持久化到 IndexedDB
//
// 口径说明：
// - category 'main'：主对话任务调用（真实会话上的 react_loop / non_stream / stream），
//   用于会话级「上下文占比」统计（avg/peak）。
// - category 'aux'：辅助调用（标题、追问、Commit、预筛选、反思、压缩、摘要、视觉等）
//   以及无真实会话的伪会话调用（划词/浮窗/子任务/子代理/全局辅助），只统计消耗，不参与上下文占比。
// 任何异常都必须静默，绝不影响主流程。

import { recordTokenCall } from '../storage/token-store.js';
import { getContextWindow, normalizeCustomModels } from '../shared/token-counter.js';
import { isAuxSessionId, classifyCallCategory } from '../shared/token-category.js';
import logger from '../shared/logger.js';

export { isAuxSessionId, classifyCallCategory };

/** 兼容 snake_case / camelCase 的 usage 归一化 */
export function normalizeTokenUsage(usage) {
  if (!usage || typeof usage !== 'object') return null;
  const promptTokens = Number(usage.prompt_tokens ?? usage.promptTokens ?? 0) || 0;
  const completionTokens = Number(usage.completion_tokens ?? usage.completionTokens ?? 0) || 0;
  const totalTokens = Number(usage.total_tokens ?? usage.totalTokens ?? 0) || (promptTokens + completionTokens);
  if (promptTokens <= 0 && completionTokens <= 0 && totalTokens <= 0) return null;
  return { promptTokens, completionTokens, totalTokens };
}

// 自定义模型窗口缓存（按模型解析 contextWindow，失败回落内置/默认值）
let cachedCustomModelMap = null;

function getCachedCustomModelMap() {
  if (cachedCustomModelMap) return cachedCustomModelMap;
  cachedCustomModelMap = new Map();
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      const maybe = chrome.storage.local.get(['customModels'], (res) => {
        try {
          cachedCustomModelMap = normalizeCustomModels(res?.customModels);
        } catch { /* ignore */ }
      });
      if (maybe && typeof maybe.catch === 'function') maybe.catch(() => {});
      chrome.storage.onChanged?.addListener?.((changes, areaName) => {
        if (areaName === 'local' && changes.customModels) {
          try { cachedCustomModelMap = normalizeCustomModels(changes.customModels.newValue); } catch { /* ignore */ }
        }
      });
    }
  } catch { /* ignore */ }
  return cachedCustomModelMap;
}

/**
 * 记录单次 API 调用的 token 使用
 * @param {Object} params
 * @param {string} [params.sessionId] - 会话 ID（无真实会话时可不传，落 aux_global / unknown）
 * @param {string} params.model - 模型名称
 * @param {Object} params.usage - API 返回的 usage 对象（兼容 snake_case / camelCase）
 * @param {string} params.callType - 调用类型
 * @param {'main'|'aux'} [params.category] - 显式指定分类；缺省按 callType + sessionId 推断
 * @param {number} [params.contextWindow] - 显式上下文窗口（缺省按模型解析）
 */
export async function recordTokenUsage({ sessionId, model, usage, callType, category, contextWindow } = {}) {
  try {
    const normalized = normalizeTokenUsage(usage);
    if (!normalized) return;

    const type = callType || 'unknown';
    const cat = category === 'main' || category === 'aux'
      ? category
      : classifyCallCategory(type, sessionId);
    const sid = sessionId || (cat === 'aux' ? 'aux_global' : 'unknown');

    let windowSize = Number(contextWindow);
    if (!Number.isFinite(windowSize) || windowSize <= 0) {
      try {
        windowSize = getContextWindow(model, 0, getCachedCustomModelMap());
      } catch {
        windowSize = 256000;
      }
    }

    await recordTokenCall({
      sessionId: sid,
      model: model || 'unknown',
      promptTokens: normalized.promptTokens,
      completionTokens: normalized.completionTokens,
      totalTokens: normalized.totalTokens,
      contextWindow: windowSize,
      callType: type,
      category: cat,
    });
  } catch (err) {
    // 静默失败，不影响主流程
    logger.warn('[TokenRecorder] record token stats failed:', err?.message || err);
  }
}
