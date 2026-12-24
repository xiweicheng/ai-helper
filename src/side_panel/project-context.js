// side_panel/project-context.js - 项目级资产（.ai-helper）上下文加载
//
// 项目由「当前会话 → 工作目录」推导，扩展端不自己拼路径：
//   本模块只负责向后台要 `/api/project/context`（后台带会话头转发给代理），
//   再把结果归一成 UI 可直接使用的 projectCommands / projectSkills。
//
// 这里**不做时间缓存**：一次发消息只构建一次系统提示词，任务普遍超过任何短 TTL，
// 时间缓存省不到请求，反而会把用户手动改 .ai-helper 文件的更新挡住（代理端已按 mtime 缓存）。
// 只保留两件必要的事：
//   1. inflight 去重：同一会话的并发请求合并成一次（发消息与指示器重算撞车时不重复打代理）
//   2. 同会话失败兜底：代理抖动时沿用上一次成功结果，避免提示词 / 菜单闪断；切会话则必须清空
import state from './state.js';
import logger from '../shared/logger.js';

const inflightCache = new Map(); // scopeKey -> Promise

// 最近一次成功结果，仅用于「同一会话 + 同一工作目录」请求失败时兜底
let lastGood = null;
let lastGoodScopeKey = null;
// 当前 state.projectContext / projectCommands / projectSkills 属于哪个作用域
let appliedScopeKey = null;
// 写共享状态的请求序号：只有最后一次请求能落地，避免旧会话慢响应覆盖当前会话
let applySeq = 0;
// 代理不支持项目资产（旧版本）时置 true，入口据此隐藏
let unsupported = false;

/**
 * 会话的有效项目作用域：项目资产按「会话 → 工作目录」解析，
 * 同一会话切换目录后必须视为不同作用域，否则会复用上一个项目的缓存与失败兜底。
 * @param {string|null} sessionId
 * @returns {string}
 */
function workdirHintFor(sessionId) {
  return state.sessionWorkdirOwner === sessionId ? (state.sessionWorkdir || '') : '';
}

/**
 * @param {string|null} sessionId
 * @returns {string}
 */
function scopeKeyOf(sessionId) {
  return `${sessionId || ''}\u0000${workdirHintFor(sessionId)}`;
}

/**
 * 代理端是否支持项目级资产
 */
export function isProjectAssetsUnsupported() {
  return unsupported;
}

/**
 * 重置能力探测结果（代理重连/升级后重新探测）
 */
export function resetProjectSupportFlag() {
  unsupported = false;
  lastGood = null;
  lastGoodScopeKey = null;
}

/**
 * 项目预制指令 → / 菜单可用的 prompt 结构
 * @param {Object} command
 */
function toPromptItem(command) {
  return {
    key: `proj:${command.slug}`,
    code: command.slug,
    content: command.body || '',
    description: command.description || '',
    scope: 'project',
    relPath: command.relPath,
  };
}

/**
 * 项目技能 → 技能选择器结构（与全局技能同构，type=agent）
 * @param {Object} skill
 */
function toSkillItem(skill) {
  return {
    name: skill.name,
    description: skill.description || '',
    type: 'agent',
    source: 'project',
    slug: skill.slug,
    enabled: skill.enabled !== false,
    resourceCount: skill.resources?.length || 0,
    resources: skill.resources || [],
  };
}

/**
 * 向后台请求项目上下文（不写共享状态）
 * @param {string} sessionId
 * @returns {Promise<Object|null>}
 */
function requestProjectContext(sessionId) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage({ type: 'GET_PROJECT_CONTEXT', sessionId }, (response) => {
        if (chrome.runtime.lastError) {
          resolve(null);
          return;
        }
        if (!response?.success) {
          // 404 表示代理版本不支持该能力，后续不再探测（连接变化时由后台缓存清理带回）
          if (response?.httpStatus === 404) unsupported = true;
          logger.debug('[ProjectContext] load failed:', response?.error);
          resolve(null);
          return;
        }
        unsupported = false;
        resolve(response);
      });
    } catch (err) {
      logger.debug('[ProjectContext] sendMessage failed:', err?.message);
      resolve(null);
    }
  });
}

/**
 * 取项目上下文数据：并发去重 + 同会话失败兜底，不写共享状态。
 * 系统提示词注入（apply=false）与 UI（apply=true）都经由此处，同一会话并发只发一次请求。
 * @param {string} sessionId
 * @returns {Promise<Object|null>}
 */
function fetchData(sessionId) {
  const scopeKey = scopeKeyOf(sessionId);
  const inflight = inflightCache.get(scopeKey);
  if (inflight) return inflight;

  const promise = requestProjectContext(sessionId).then((data) => {
    if (data) {
      lastGood = data;
      lastGoodScopeKey = scopeKey;
      return data;
    }
    return lastGoodScopeKey === scopeKey ? lastGood : null;
  }).finally(() => {
    if (inflightCache.get(scopeKey) === promise) inflightCache.delete(scopeKey);
  });

  inflightCache.set(scopeKey, promise);
  return promise;
}

/**
 * 加载项目上下文
 * @param {{ sessionId?: string|null, apply?: boolean }} [options]
 *   apply=false：只取数据，不写入 state.projectContext/projectCommands/projectSkills
 *   （系统提示词注入、项目面板停留旧会话时用，避免污染当前会话的 / 菜单与技能列表）
 * @returns {Promise<Object|null>}
 */
export async function loadProjectContext(options = {}) {
  const sessionId = options.sessionId !== undefined ? options.sessionId : state.activeSessionId;
  const apply = options.apply !== false;

  if (!sessionId || state.agentPlatform?.connected !== true) {
    if (apply) {
      applyContext(null);
      appliedScopeKey = null;
    }
    return null;
  }

  // 不写共享状态时只取数据，不参与「最后一次请求」竞争（面板冻结会话也会走这里）
  if (!apply) return fetchData(sessionId);

  const seq = ++applySeq;
  // 作用域必须在 await 前固定：请求期间用户可能切换目录，
  // 否则旧目录的数据会被误标成新目录已应用，后续失败兜底就会串项目。
  const scopeKey = scopeKeyOf(sessionId);
  const data = await fetchData(sessionId);
  // 期间已发起更新的请求、已切到别的会话、或已切换工作目录：旧响应不得写入共享状态
  if (seq !== applySeq || state.activeSessionId !== sessionId || scopeKeyOf(sessionId) !== scopeKey) return data;

  if (data) {
    applyContext(data);
    appliedScopeKey = scopeKey;
  } else if (appliedScopeKey !== scopeKey) {
    // 换会话或换目录后失败：必须清掉上一个作用域的项目数据，否则会串项目
    applyContext(null);
    appliedScopeKey = scopeKey;
  }
  // 同一作用域失败：保留现有数据，避免代理抖动时提示词 / 菜单闪断
  return data;
}

/**
 * 供系统提示词注入：只取注入文本（与 UI 共享并发去重，不做时间缓存）
 * @param {string|null} sessionId
 * @returns {Promise<string>}
 */
export async function getProjectPrompt(sessionId) {
  if (!sessionId || state.agentPlatform?.connected !== true) return '';
  const data = await fetchData(sessionId);
  return data?.prompt || '';
}

/**
 * 把上下文写入共享状态
 * @param {Object|null} data
 */
function applyContext(data) {
  if (!data) {
    state.projectContext = null;
    state.projectCommands = [];
    state.projectSkills = [];
    return;
  }
  state.projectContext = data;
  state.projectCommands = (data.commands || [])
    .filter(command => command.enabled !== false)
    .map(toPromptItem);
  state.projectSkills = (data.skills || [])
    .filter(skill => skill.enabled !== false)
    .map(toSkillItem);
}
