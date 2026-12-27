// shared/token-category.js - Token 统计分类口径（main / aux 与伪会话识别）
//
// 主循环任务调用（main）才参与「上下文占比」统计；辅助调用与无真实会话的调用（aux）
// 只统计消耗，不污染上下文占比。此处为唯一口径，token-recorder 与 token-store 共用。
import { isEphemeralSessionId } from './session-id.js';

// 主对话调用类型（还需配合真实会话才归为 main）
export const MAIN_CALL_TYPES = new Set(['react_loop', 'non_stream', 'stream']);
// 系统级/伪会话 ID：不计入「总会话数」，且其调用归为 aux
export const AUX_SESSION_IDS = new Set(['selection_toolbar', 'selection_popup', 'aux_global', 'unknown']);
const SUBTASK_SESSION_RE = /_subtask_\d+$/;
const SUBAGENT_SESSION_RE = /_sub_[^/]+$/;

/** 是否伪会话/无真实会话的 sessionId */
export function isAuxSessionId(sessionId) {
  if (!sessionId) return true;
  if (AUX_SESSION_IDS.has(sessionId)) return true;
  try {
    if (isEphemeralSessionId(sessionId)) return true;
  } catch { /* ignore */ }
  if (typeof sessionId === 'string' && sessionId.startsWith('popup_')) return true;
  if (typeof sessionId === 'string' && (SUBTASK_SESSION_RE.test(sessionId) || SUBAGENT_SESSION_RE.test(sessionId))) return true;
  return false;
}

/** 根据调用类型 + 会话归属推断 main / aux */
export function classifyCallCategory(callType, sessionId) {
  if (!MAIN_CALL_TYPES.has(String(callType || ''))) return 'aux';
  return isAuxSessionId(sessionId) ? 'aux' : 'main';
}

/** 记录是否属于主循环上下文统计（兼容历史无 category 字段的记录） */
export function isMainContextRecord(record) {
  if (!record || typeof record !== 'object') return false;
  if (record.category === 'main') return true;
  if (record.category === 'aux') return false;
  return classifyCallCategory(record.callType, record.sessionId) === 'main';
}
