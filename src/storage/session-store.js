// storage/session-store.js - 会话存储适配器
// 对接 IndexedDB，提供与旧 chrome.storage 兼容的 API
// 同时保留 chrome.storage.local 兜底（双写 + 读降级）

import * as idb from './db.js';
import { deleteCustomQaSessionsByParent } from './custom-qa-store.js';
import { removeDocImageSnapshot } from '../side_panel/doc-images.js';
import state from '../side_panel/state.js';
import logger from '../shared/logger.js';
import { t, registerTranslations } from '../shared/i18n.js';
import { generateMessageId } from '../shared/utils.js';
import { normalizeCompaction } from '../shared/context-usage.js';
import {
  bindSessionWorkdirRemote,
  getProxyAgentConfig,
  unbindSessionWorkdirRemote,
} from '../shared/workdir-scope.js';

registerTranslations('zh', {
  session: {
    newSession: '新会话',
    importedSession: '导入的会话',
    unnamedSession: '未命名会话',
    restoredSession: '恢复的会话',
    forkSuffix: '分叉',
    sourceNotFound: '源会话不存在',
    scheduledSession: '定时任务',
    externalTaskSession: '外部任务',
  },
});
registerTranslations('en', {
  session: {
    newSession: 'New session',
    importedSession: 'Imported session',
    unnamedSession: 'Unnamed session',
    restoredSession: 'Restored session',
    forkSuffix: 'Fork',
    sourceNotFound: 'Source session not found',
    scheduledSession: 'Scheduled task',
    externalTaskSession: 'External task',
  },
});

// 会话删除时需要同步清理对应的 ReAct checkpoint
async function cleanupCheckpointForSession(sessionId) {
  try {
    await idb.deleteReactCheckpoint(sessionId);
  } catch (e) {
    logger.warn('[session-store] cleanup ReAct checkpoint failed:', e);
  }
}

let migrated = false;
// 「最近提问」摘要自愈：每个运行期只尝试一次，只在确实缺值时才读正文补算
let lastQuestionRepairStarted = false;

/**
 * 调度一次摘要自愈（不阻塞列表返回）：升级回填没有覆盖到的老会话
 * 会在后台补上「最近提问」，下次刷新列表即可显示。
 * @param {Array} summaries 本次已加载的摘要列表
 */
function scheduleLastQuestionRepair(summaries) {
  if (lastQuestionRepairStarted) return;
  lastQuestionRepairStarted = true;
  try {
    Promise.resolve(idb.repairSessionSummariesLastQuestion?.(summaries)).catch(() => {});
  } catch { /* 列表展示不依赖修复结果 */ }
}

/**
 * 初始化：尝试从 chrome.storage 迁移数据
 */
export async function init() {
  if (migrated) return;
  migrated = true;

  // 清理会话已删除但 key 仍残留的 session 维度存储
  cleanupOrphanSessionKeys();
}

// chrome.storage.local 中按会话维度存的一次性 key 前缀：会话删除后即无归属，
// 启动时必须回收，否则会随会话增删不断残留（存储泄露）
const SESSION_SCOPED_KEY_PREFIXES = ['scrollPosition_', 'gitSelectedRepo_', 'workspacePanelView_', 'gitActiveSubtab_'];

/**
 * 清理 chrome.storage.local 中无对应会话的 session 维度 key
 */
async function cleanupOrphanSessionKeys() {
  try {
    // 只需要 id：优先读摘要库，避免把回收站里的大历史整体反序列化（启动热路径）
    let sessions = null;
    try { sessions = await idb.getAllSessionSummaries(); } catch { /* 回退全量读 */ }
    const list = sessions ?? await idb.getAllSessions();
    const validIds = new Set(list.map(s => s.id));
    // 'default' 是 scrollPosition 的 fallback key，始终保留
    validIds.add('default');

    const allItems = await chrome.storage.local.get(null);
    const orphanKeys = Object.keys(allItems).filter((k) => {
      const prefix = SESSION_SCOPED_KEY_PREFIXES.find(p => k.startsWith(p));
      return !!prefix && !validIds.has(k.slice(prefix.length));
    });

    if (orphanKeys.length > 0) {
      await chrome.storage.local.remove(orphanKeys);
      logger.debug(`[session-store] cleanup ${orphanKeys.length} orphan session-scoped key:`, orphanKeys);
    }
  } catch (e) {
    // 非关键路径，静默失败
    logger.warn('[session-store] cleanup orphaned session-scoped keys failed:', e);
  }
}

/**
 * 加载会话列表（兼容旧 API 返回格式）
 * 归档会话默认不在列表里：标签栏、「全部会话」、导出等入口一律看不到它们，
 * 只有归档区（listArchivedSessions）能拿到。
 * @param {{includeArchived?: boolean}} [options]
 * @returns {Promise<{activeSessionId: string|null, list: Array}>}
 */
export async function loadSessions({ includeArchived = false, withActiveHistory = true } = {}) {
  await init();
  // 列表只读摘要（不含 messageHistory）：读库量只随会话条数增长，不再随历史消息总量线性变慢
  const activeId = await idb.getActiveSessionId();
  let summaries = null;
  try {
    summaries = await idb.getAllSessionSummaries();
  } catch (e) {
    logger.error('[SessionStore] read session summaries failed, fallback to full read:', e.message);
  }
  if (!summaries) {
    // 兜底：摘要库不可用（升级异常等）时退回全量读，宁可慢一次也不能让列表变空
    const all = await idb.getAllSessions();
    summaries = all.map((s) => idb.buildSessionSummary(s)).filter(Boolean);
  }
  // 回收站里的会话对列表、标签栏、导出、搜索一律不可见，只有回收站面板能拿到
  const visible = summaries.filter((s) => !s.deletedAt);
  const list = includeArchived ? visible : visible.filter((s) => !s.archivedAt);
  // 按 order 排序，没有 order 的按 createdAt 兜底
  list.sort((a, b) => {
    if (a.order !== undefined && b.order !== undefined) return a.order - b.order;
    if (a.order !== undefined) return -1;
    if (b.order !== undefined) return 1;
    return new Date(a.createdAt) - new Date(b.createdAt);
  });
  // 只有激活会话需要完整记录（消息历史、工作目录绑定等）。
  // 纯列表刷新传 withActiveHistory=false，避免频繁重绘时反复读这一条的大历史。
  if (withActiveHistory && activeId) {
    const full = await idb.getSession(activeId);
    if (full) {
      // 正文记录不一定带「最近提问」（老库只回填了摘要）：这里用已在手的这一次历史补算，
      // 否则激活会话在左栏的副标题会时有时无（摘要里有、完整记录里没有）
      if (full.lastUserMessage === undefined) {
        full.lastUserMessage = buildLastUserText(full.messageHistory) || undefined;
      }
      const idx = list.findIndex((s) => s.id === activeId);
      // 激活会话若已被归档就不在列表里，保持原行为（由调用方兜底），不硬塞进来
      if (idx >= 0) list[idx] = full;
    }
  }
  scheduleLastQuestionRepair(list);
  return { activeSessionId: activeId, list };
}

/**
 * 保存所有活跃会话到存储
 * @param {{activeSessionId: string|null, list: Array}} sessionsData
 */
export async function saveSessions(sessionsData) {
  await init();
  const { list, activeSessionId } = sessionsData;
  await Promise.all([
    idb.putSessions(list),
    idb.setActiveSessionId(activeSessionId),
  ]);
  return true;
}

/**
 * 从消息 content 中提取纯文本（content 可能是数组格式含图片）
 */
function getTextContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.filter(c => c.type === 'text').map(c => c.text).join('');
  }
  return '';
}

/** 会话列表副标题「最近提问」的最大长度（只用于识别会话，不存长文本） */
const LAST_QUESTION_MAX_CHARS = 60;

/**
 * 纯图片/纯文件提问没有文字可展示：按微信的惯例用中括号占位（[图片] / [文件]）
 */
function buildAttachmentPlaceholder(msg) {
  const labels = [];
  if (Array.isArray(msg?.content)) {
    for (const part of msg.content) {
      if (part && (part.type === 'image_url' || part.type === 'image')) labels.push('[图片]');
    }
  }
  for (const bubble of (Array.isArray(msg?.contextBubbles) ? msg.contextBubbles : [])) {
    if (bubble && bubble.type === 'file') labels.push('[文件]');
  }
  return labels.join(' ');
}

/**
 * 最近一次用户提问（纯文本、压平换行、截断）。
 * 只写进会话标量字段：会话列表读摘要即可展示，不必为每一行反序列化完整历史。
 */
function buildLastUserText(history) {
  if (!Array.isArray(history)) return '';
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const msg = history[i];
    if (!msg || msg.role !== 'user') continue;
    let text = getTextContent(msg.content);
    if (text && text.startsWith('[')) {
      try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) text = getTextContent(parsed);
      } catch { /* 按普通文本处理 */ }
    }
    const flat = String(text || '').replace(/\s+/g, ' ').trim();
    if (flat) return flat.substring(0, LAST_QUESTION_MAX_CHARS);
    const placeholder = buildAttachmentPlaceholder(msg);
    if (placeholder) return placeholder.substring(0, LAST_QUESTION_MAX_CHARS);
  }
  return '';
}

/**
 * 把会话记录里的工作目录绑定水合进内存态。
 * 所有「让某个会话变成当前会话」的路径都必须调用：只恢复 messageHistory / model
 * 而漏掉目录，会让 saveCurrentSession 把库里的真实绑定覆盖成 null
 * （代理端注册表与扩展端记录从此漂移，chip 回落默认并误报目录不可用）。
 * @param {{ id?: string, workdir?: string|null, workdirAgentId?: string|null }|null} session
 */
export function hydrateSessionWorkdir(session) {
  state.sessionWorkdir = session?.workdir || null;
  state.workdirAgentId = session?.workdirAgentId || null;
  state.sessionWorkdirOwner = session?.id || null;
}

/**
 * 会话历史指纹（轻量）。
 * updatedAt 只需要回答「这次保存是否改变了对话内容」，不需要逐字比对文本：
 * 每条消息只取身份与长度类字段，一次 O(条数) 遍历，不分配大字符串。
 * 不用 JSON.stringify 整段历史的原因：htmlContent / 执行日志可能到 MB 级，
 * 每次保存都序列化两遍会带来明显的瞬时内存与 GC 压力。
 * 覆盖的实际变更来源：追加/删除消息、流式内容增长、执行日志与 HTML 快照落盘。
 */
function historySignature(history) {
  const list = history || [];
  const parts = [String(list.length)];
  for (const msg of list) {
    if (!msg) { parts.push('-'); continue; }
    const content = msg.content;
    const contentSize = typeof content === 'string'
      ? content.length
      : (Array.isArray(content) ? content.length : 0);
    parts.push([
      msg.role || '',
      msg.messageId || '',
      msg.callId || '',
      contentSize,
      msg.htmlContent ? msg.htmlContent.length : 0,
      msg.executionLog ? msg.executionLog.length : 0,
      msg.resumable ? 1 : 0,
      msg.resumed ? 1 : 0,
      msg.followups ? `${msg.followups.length}:${msg.followups.join('\u0001').length}` : 0,
      msg.usedModel ? `m:${msg.usedModel}` : '',
      msg.usedProvider ? `p:${msg.usedProvider}` : '',
      msg.usedProviderId ? `i:${msg.usedProviderId}` : '',
      msg.usedAgent && msg.usedAgent.id ? `a:${msg.usedAgent.id}` : '',
    ].join(':'));
  }
  return parts.join('|');
}

/**
 * 保存当前会话状态
 */
export async function saveCurrentSession(options) {
  const replaceHistory = options?.replaceHistory === true;
  if (!state.activeSessionId) return false;
  // 异步读盘期间可能切换会话：目标与待保存状态必须在入口绑定，不能跨 await 再读全局当前会话。
  const sessionId = state.activeSessionId;
  const sessionSnapshot = {
    messageHistory: state.messageHistory,
    model: state.currentModel,
    useTools: state.useTools,
    enabledTools: [...state.enabledTools],
    agentId: state.activeAgentId,
    temperature: state.temperature,
    topP: state.topP,
    reasoningEffort: state.reasoningEffort,
    activeCompaction: state.activeCompaction,
    goalMode: state.goalMode,
    workdirOwner: state.sessionWorkdirOwner,
    workdir: state.sessionWorkdir,
    workdirAgentId: state.workdirAgentId,
  };

  const currentSession = await idb.getSession(sessionId);
  if (!currentSession) {
    logger.warn('[SessionStore] saveCurrentSession cannot find currentsession:', sessionId);
    return false;
  }

  // 多面板实例（侧边栏 + 独立窗口）各自持有内存态，目录变更事件只在本文档内广播。
  // 若磁盘绑定已不同于本面板快照，说明是另一个窗口改过：本面板内存陈旧，以磁盘为准并回填，
  // 否则这次整条保存会把别人刚切换的目录回滚。
  if (sessionSnapshot.workdirOwner === sessionId) {
    const diskWorkdir = currentSession.workdir ?? null;
    const diskWorkdirAgentId = currentSession.workdirAgentId ?? null;
    if (diskWorkdir !== (sessionSnapshot.workdir ?? null)
      || diskWorkdirAgentId !== (sessionSnapshot.workdirAgentId ?? null)) {
      sessionSnapshot.workdir = diskWorkdir;
      sessionSnapshot.workdirAgentId = diskWorkdirAgentId;
      state.sessionWorkdir = diskWorkdir;
      state.workdirAgentId = diskWorkdirAgentId;
      try {
        document.dispatchEvent(new CustomEvent('session-workdir-changed', {
          detail: { sessionId, workdir: diskWorkdir, agentId: diskWorkdirAgentId },
        }));
      } catch { /* background 无 document */ }
    }
  }

  // 保存前的快照：用于「无变化就不写库」的脏检查。
  // 背景：switchToSession 会先保存「切走的会话」，用户只是点开看一眼并不会改任何东西；
  // 以前无条件读整条 + 写整条（messageHistory 可能到 MB 级），切会话时产生严重写放大。
  const before = snapshotPersistedFields(currentSession);
  const sigBefore = historySignature(currentSession.messageHistory);
  // 目录绑定有独立写入口（setSessionWorkdirBinding）：记录本次读盘值，
  // 写入前据此判断目录是否被并发改过，避免整条保存把新目录回滚成旧快照。
  const diskWorkdirBefore = {
    workdir: currentSession.workdir ?? null,
    workdirAgentId: currentSession.workdirAgentId ?? null,
  };

  // 更新当前会话数据
  currentSession.model = sessionSnapshot.model;
  currentSession.useTools = sessionSnapshot.useTools;
  currentSession.enabledTools = sessionSnapshot.enabledTools;
  currentSession.agentId = sessionSnapshot.agentId || null;
  currentSession.temperature = sessionSnapshot.temperature;
  currentSession.topP = sessionSnapshot.topP;
  currentSession.reasoningEffort = sessionSnapshot.reasoningEffort;
  // 上下文压缩记录（会话级；undefined 时 JSON 序列化自动省略字段）
  currentSession.contextCompaction = sessionSnapshot.activeCompaction || undefined;
  // 目标模式开关（会话级）：与 isolateChat/useTools 同一条「会话状态随会话走」的原则。
  // 只存开关本身，目标对象由后台 goal-store 单独持久化 —— 面板不该成为目标状态的权威。
  currentSession.goalMode = !!sessionSnapshot.goalMode;

  // 会话级工作目录绑定：只写本会话自己的值（null = 跟随代理默认）
  // workdirAgentId 是「绑定时生效的代理」，换代理后绑定仍保留（切回原代理仍生效）
  // 只有内存态确实属于本会话时才回写，避免部分水合的路径把真实绑定抹成 null
  if (sessionSnapshot.workdirOwner === sessionId) {
    currentSession.workdir = sessionSnapshot.workdir || null;
    currentSession.workdirAgentId = sessionSnapshot.workdir ? (sessionSnapshot.workdirAgentId || null) : null;
  }

  // 先做 O(n) 的轻量指纹比较；指纹相同才做逐字段深比较（纯切换才走深比较），
  // 避免「每次切换都把整段历史重写一遍」。
  // 序列化推迟到确认有变化之后：历史里带有 htmlContent / 执行日志（MB 量级），
  // 纯切换时无条件复制一份等于每次切会话都多一份整段副本，是长任务期
  // 反复切会话时面板内存飙高的直接来源之一。
  const compareStart = typeof performance !== 'undefined' ? performance.now() : 0;
  const sigChanged = historySignature(sessionSnapshot.messageHistory) !== sigBefore;
  let historyChanged = sigChanged || !samePersistedHistory(currentSession.messageHistory, sessionSnapshot.messageHistory);
  if (historyChanged) {
    if (replaceHistory) {
      // 仅用户主动删除等明确替换路径使用；普通保存不能整体覆盖。
      currentSession.messageHistory = serializeMessageHistory(sessionSnapshot.messageHistory || []);
    } else {
      // 面板内存可能尚未回填后台任务刚落盘的消息；合并磁盘独有段，不能用旧内存整条覆盖。
      const mergedHistory = mergeMessageHistory(currentSession.messageHistory || [], sessionSnapshot.messageHistory || []);
      historyChanged = !samePersistedHistory(currentSession.messageHistory, mergedHistory);
      if (historyChanged) {
        currentSession.messageHistory = serializeMessageHistory(mergedHistory);
      }
    }
  }
  // 观测：纯切换（!historyChanged）时这段仍是 O(字节) 的指纹 + 深比较。
  // 只在明显偏慢（>=50ms）时打 debug，用于判断是否值得改判据（改成脏标记/低成本比较），
  // 正常使用不产生日志噪音。
  if (compareStart) {
    const compareCost = performance.now() - compareStart;
    if (compareCost >= 50) {
      const history = sessionSnapshot.messageHistory || [];
      let htmlChars = 0;
      for (const m of history) {
        if (m && typeof m.htmlContent === 'string') htmlChars += m.htmlContent.length;
      }
      logger.debug(`[SessionStore] history compare cost ${compareCost.toFixed(0)}ms (messages=${history.length}, htmlChars=${htmlChars}, changed=${historyChanged})`);
    }
  }

  // 更新标题（取第一条用户消息的前 50 个字符）
  // 分叉/复制的会话保留其自定义标题（含"- 分叉"/"- 副本"后缀），不自动覆盖
  // 用户手动重命名的会话（titleManuallySet）同样保留自定义标题，避免切换/保存时被首条消息覆盖
  if (!currentSession.forkMetadata && !currentSession.titleManuallySet) {
    const firstUserMsg = sessionSnapshot.messageHistory.find((m) => m.role === 'user');
    if (firstUserMsg) {
      currentSession.title = getTextContent(firstUserMsg.content).substring(0, 50).replace(/\n/g, ' ');
    }
  }

  // 最近一次用户提问：跟着历史一起维护成标量字段，摘要自动带上，会话列表无需回读历史。
  // 这里先按快照算一份只用于脏检查，真正落库的值在事务里按合并后的历史重算。
  currentSession.lastUserMessage = buildLastUserText(sessionSnapshot.messageHistory) || undefined;

  // 没有任何持久化字段变化：不落库（纯切换 / 重绘 / 打开看一眼）
  if (!historyChanged && isSamePersistedFields(before, snapshotPersistedFields(currentSession))) {
    return true;
  }

  // 会话时间戳语义是「最近一次对话更新」，不是「最近一次保存」。
  // 纯切换 / 重绘触发的保存不改历史，就不该把时间改成 now（否则排序会来回跳）。
  if (historyChanged) {
    currentSession.updatedAt = new Date().toISOString();
  }

  let writeAllowed = true;
  const updated = await idb.updateSession(sessionId, (latestSession) => {
    writeAllowed = true;
    if (latestSession.deletedAt) {
      writeAllowed = false;
      return null;
    }
    if (!replaceHistory) {
      // 最终写入前同事务重读：合并初始读盘之后由其它上下文追加的消息。
      currentSession.messageHistory = mergeMessageHistory(
        latestSession.messageHistory || [],
        currentSession.messageHistory || [],
      );
    }
    // 「最近提问」必须按最终写入的历史重算：初始快照可能还没回填其它上下文
    // 刚落盘的更新提问，用快照算出的旧值会把摘要覆盖回去。
    currentSession.lastUserMessage = buildLastUserText(currentSession.messageHistory) || undefined;
    // 目录在本函数 await 期间被独立入口改过（用户切目录 / 其它会话绑定）：
    // 必须以磁盘最新值为准，否则这次整条保存会把新目录回滚成旧快照。
    if ((latestSession.workdir ?? null) !== diskWorkdirBefore.workdir
      || (latestSession.workdirAgentId ?? null) !== diskWorkdirBefore.workdirAgentId) {
      currentSession.workdir = latestSession.workdir;
      currentSession.workdirAgentId = latestSession.workdirAgentId;
    }
    return currentSession;
  });
  const saved = updated && writeAllowed;
  if (!saved) {
    logger.error('[SessionStore] putSession failed, sessionId:', sessionId);
    return false;
  }
  return true;
}

/**
 * 保存脏检查用的标量字段快照（不含 messageHistory，历史单独用指纹+深比较）
 */
function snapshotPersistedFields(session) {
  return {
    model: session.model,
    useTools: session.useTools,
    enabledTools: JSON.stringify(session.enabledTools ?? null),
    agentId: session.agentId ?? null,
    temperature: session.temperature,
    topP: session.topP,
    reasoningEffort: session.reasoningEffort,
    compaction: JSON.stringify(session.contextCompaction ?? null),
    goalMode: !!session.goalMode,
    workdir: session.workdir ?? null,
    workdirAgentId: session.workdirAgentId ?? null,
    title: session.title,
    lastUserMessage: session.lastUserMessage ?? '',
  };
}

/** 两份标量快照是否完全一致 */
function isSamePersistedFields(a, b) {
  return a.model === b.model
    && a.useTools === b.useTools
    && a.enabledTools === b.enabledTools
    && a.agentId === b.agentId
    && a.temperature === b.temperature
    && a.topP === b.topP
    && a.reasoningEffort === b.reasoningEffort
    && a.compaction === b.compaction
    && a.goalMode === b.goalMode
    && a.workdir === b.workdir
    && a.workdirAgentId === b.workdirAgentId
    && a.title === b.title
    && a.lastUserMessage === b.lastUserMessage;
}

/**
 * 逐字段比较磁盘历史与即将写入的历史（字段口径与 serializeMessageHistory 一致）。
 * 只在轻量指纹相同后才调用，属「可能无变化」路径的确认，避免把同长度但内容不同的
 * 编辑误判为无变化而丢写。
 */
function samePersistedHistory(a, b) {
  const x = Array.isArray(a) ? a : [];
  const y = Array.isArray(b) ? b : [];
  if (x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) {
    const p = x[i] || {};
    const q = y[i] || {};
    if (p.role !== q.role) return false;
    // content 可能是字符串，也可能是多模态数组（文本 + 图片）。数组从 IndexedDB 读回后
    // 一定是新对象，不能用引用比较，否则含附件的会话会被永久判为「有变化」而反复整条写库。
    if (Array.isArray(p.content) || Array.isArray(q.content)) {
      if (JSON.stringify(p.content ?? null) !== JSON.stringify(q.content ?? null)) return false;
    } else if ((p.content || '') !== (q.content || '')) {
      return false;
    }
    if ((p.htmlContent || '') !== (q.htmlContent || '')) return false;
    if ((p.messageId || '') !== (q.messageId || '')) return false;
    if ((p.callId || '') !== (q.callId || '')) return false;
    if ((p.timestamp || '') !== (q.timestamp || '')) return false;
    if ((p.reflectionScore ?? null) !== (q.reflectionScore ?? null)) return false;
    if (!!p.wasRevised !== !!q.wasRevised) return false;
    if (!!p.resumable !== !!q.resumable) return false;
    if (!!p.resumed !== !!q.resumed) return false;
    if (JSON.stringify(p.followups || null) !== JSON.stringify(q.followups || null)) return false;
    if (JSON.stringify(p.usedAgent || null) !== JSON.stringify(q.usedAgent || null)) return false;
    if ((p.usedModel || '') !== (q.usedModel || '')) return false;
    if ((p.usedProvider || '') !== (q.usedProvider || '')) return false;
    if ((p.usedProviderId || '') !== (q.usedProviderId || '')) return false;
    const pe = p.executionLog || [];
    const qe = q.executionLog || [];
    if (pe.length !== qe.length) return false;
    if (pe.length && JSON.stringify(pe) !== JSON.stringify(qe)) return false;
    const pb = p.contextBubbles;
    const qb = q.contextBubbles;
    if ((pb?.length || 0) !== (qb?.length || 0)) return false;
    if (pb?.length && JSON.stringify(pb) !== JSON.stringify(qb)) return false;
  }
  return true;
}

/**
 * 只保留消息历史里需要持久化的字段（当前会话与跨会话两条写盘路径共用）
 */
export function serializeMessageHistory(list) {
  return (list || []).map((msg) => ({
    role: msg.role,
    content: msg.content || '',
    executionLog: msg.executionLog || [],
    reflectionScore: msg.reflectionScore,
    // DeepSeek 带 tools 的请求要求跨轮回传历史思考内容，必须随消息持久化
    reasoningContent: msg.reasoningContent || undefined,
    wasRevised: msg.wasRevised || false,
    htmlContent: msg.htmlContent || undefined,
    messageId: msg.messageId || undefined,
    timestamp: msg.timestamp || undefined,
    contextBubbles: msg.contextBubbles || undefined,
    resumable: msg.resumable || false,
    // 去重键：终态消息靠 callId 做幂等 upsert（SW 兜底写入 vs 面板/镜像写入）。
    // 白名单漏了它，任何一次常规保存都会把键抹掉，之后的重试/重放会真的写出两条同源消息。
    callId: msg.callId || undefined,
    resumed: msg.resumed || undefined,
    // 推荐追问：生成晚于回答落盘，挂在消息上并随会话持久化（仅最后一条回答会展示）
    followups: Array.isArray(msg.followups) && msg.followups.length ? msg.followups : undefined,
    // 单轮临时指定标注：仅临时换助手/模型的那一轮用户消息才有值
    usedAgent: msg.usedAgent || undefined,
    usedModel: msg.usedModel || undefined,
    usedProvider: msg.usedProvider || undefined,
    usedProviderId: msg.usedProviderId || undefined,
  }));
}

/** 消息身份：优先 messageId，老数据没有 id 时退回 role+content */
function sameMessage(a, b) {
  if (!a || !b) return false;
  if (a.messageId && b.messageId) return a.messageId === b.messageId;
  return a.role === b.role && (a.content || '') === (b.content || '');
}

function messageKey(message) {
  if (!message) return '';
  if (message.messageId) return `id:${message.messageId}`;
  if (message.callId) return `call:${message.callId}`;
  return `legacy:${message.role}:${JSON.stringify(message.content ?? '')}`;
}

/**
 * 合并消息历史（并发写保护）。
 * persistSessionState 的快照是 dispatch 时读的，而写回发生在生成结束时刻 ——
 * 期间别的路径（任务恢复结果 append、切走消息落盘）可能往该会话追加消息，
 * 整段覆盖会把它们吞掉。策略：以两侧最长共同前缀为底盘，磁盘独有段
 * （并发追加）保留在本轮新段之前；首条就对不上（历史被整体替换）退回快照。
 * @param {Array} onDisk 磁盘现值
 * @param {Array} snapshot 快照序列化后的历史
 * @returns {Array}
 */
function mergeMessageHistory(onDisk, snapshot) {
  const max = Math.min(onDisk.length, snapshot.length);
  let common = 0;
  while (common < max && sameMessage(onDisk[common], snapshot[common])) common++;
  if (common === 0) return snapshot;
  if (common === onDisk.length) return snapshot;
  const snapshotKeys = new Set(snapshot.map(messageKey));
  const diskOnly = onDisk.slice(common).filter((message) => !snapshotKeys.has(messageKey(message)));
  return [...snapshot.slice(0, common), ...diskOnly, ...snapshot.slice(common)];
}

/**
 * 把一份会话态写回指定会话（不依赖 state.activeSessionId）。
 * 队列跨会话接力时目标会话并不显示在面板上，不能走 saveCurrentSession；
 * 只写显式传入的字段，其余保持磁盘原值，避免把当前会话的模型/帮手串过去。
 * @param {string} sessionId 目标会话
 * @param {{messageHistory?: Array, model?: string, useTools?: boolean, enabledTools?: Array,
 *          agentId?: string|null, temperature?: number, topP?: number,
 *          activeCompaction?: object|null, workdir?: string|null,
 *          workdirAgentId?: string|null}} snapshot
 * @returns {Promise<boolean>} 是否写盘成功
 */
export async function persistSessionState(sessionId, snapshot = {}) {
  if (!sessionId) return false;
  await init();
  const { messageHistory, model, useTools, enabledTools, agentId, temperature, topP, reasoningEffort, activeCompaction, workdir, workdirAgentId, goalMode } = snapshot;
  const saved = await idb.updateSession(sessionId, (target) => {
    if (model !== undefined) target.model = model;
    if (useTools !== undefined) target.useTools = useTools;
    if (enabledTools !== undefined) target.enabledTools = [...enabledTools];
    if (agentId !== undefined) target.agentId = agentId || null;
    if (temperature !== undefined) target.temperature = temperature;
    if (topP !== undefined) target.topP = topP;
    if (reasoningEffort !== undefined) target.reasoningEffort = reasoningEffort;
    if (activeCompaction !== undefined) target.contextCompaction = activeCompaction || undefined;
    if (goalMode !== undefined) target.goalMode = !!goalMode;
    // 跨会话接力时目标会话的目录绑定不能丢（否则会拿到面板当前会话的目录）
    if (workdir !== undefined) target.workdir = workdir || null;
    if (workdirAgentId !== undefined) target.workdirAgentId = workdirAgentId || null;
    if (messageHistory !== undefined) {
      target.messageHistory = mergeMessageHistory(
        Array.isArray(target.messageHistory) ? target.messageHistory : [],
        serializeMessageHistory(messageHistory),
      );
      target.lastUserMessage = buildLastUserText(target.messageHistory) || undefined;
    }

    target.updatedAt = new Date().toISOString();
    return target;
  });
  if (!saved) logger.warn('[SessionStore] persistSessionState cannot update session:', sessionId);
  return saved;
}

/**
 * 创建一个新会话
 * @returns {Promise<Object>} 新会话对象
 */
export async function createSession() {
  await init();
  const sessionId = generateSessionId();
  const newSession = {
    id: sessionId,
    title: t('session.newSession'),
    model: state.currentModel,
    useTools: state.useTools,
    enabledTools: [...state.enabledTools],
    agentId: state.activeAgentId || null,
    temperature: state.temperature,
    topP: state.topP,
    reasoningEffort: state.reasoningEffort,
    messageHistory: [],
    scrollPosition: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    order: Date.now(),
    isGenerating: false,
    lastExecutionLog: [],
    // 新会话默认不开目标模式（目标是一个会话级的重决定，不随上一个会话继承）
    goalMode: false,
    // 新建会话不绑定目录：跟随代理默认
    workdir: null,
    workdirAgentId: null,
  };

  await idb.putSession(newSession);
  await idb.setActiveSessionId(sessionId);
  // 新会话一律从「未开目标」开始：调用方（新建按钮/首次启动）会直接改 state.activeSessionId
  // 而不经过 switchToSession，这里不同步就会出现「会话里是 false、UI 却还亮着开关」
  state.goalMode = false;
  return newSession;
}

/**
 * 从导出的会话数据导入为新的活跃会话
 * @param {Array} sessionsData - 导出的会话数据数组（不含 id/order，导入时重新生成）
 * @returns {Promise<Array>} 新创建的会话数组
 */
export async function importSessions(sessionsData) {
  await init();
  const createdSessions = [];

  for (const sessionData of sessionsData) {
    const sessionId = generateSessionId();
    const newSession = {
      id: sessionId,
      title: sessionData.title || t('session.importedSession'),
      model: sessionData.model || state.currentModel,
      useTools: sessionData.useTools !== undefined ? sessionData.useTools : true,
      enabledTools: sessionData.enabledTools || [...state.enabledTools],
      temperature: sessionData.temperature !== undefined ? sessionData.temperature : state.temperature,
      topP: sessionData.topP !== undefined ? sessionData.topP : state.topP,
      reasoningEffort: sessionData.reasoningEffort !== undefined ? sessionData.reasoningEffort : state.reasoningEffort,
      agentId: sessionData.agentId || null,
      messageHistory: (sessionData.messageHistory || []).map((msg) => ({
        role: msg.role,
        content: msg.content || '',
        executionLog: msg.executionLog || [],
        reflectionScore: msg.reflectionScore,
        reasoningContent: msg.reasoningContent || undefined,
        wasRevised: msg.wasRevised || false,
        htmlContent: msg.htmlContent || undefined,
        messageId: msg.messageId || undefined,
        timestamp: msg.timestamp || undefined,
        followups: Array.isArray(msg.followups) && msg.followups.length ? msg.followups : undefined,
        usedAgent: msg.usedAgent || undefined,
        usedModel: msg.usedModel || undefined,
        usedProvider: msg.usedProvider || undefined,
        usedProviderId: msg.usedProviderId || undefined,
      })),
      scrollPosition: 0,
      createdAt: sessionData.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      order: Date.now() + createdSessions.length,
      isGenerating: false,
      lastExecutionLog: [],
      // 导入的第三方路径不应直接生效：显式置空，需用户在本机重新选择
      workdir: null,
      workdirAgentId: null,
    };

    await idb.putSession(newSession);
    createdSessions.push(newSession);
  }

  // 如果当前没有活跃会话，自动切换到第一个导入的会话
  const activeId = await idb.getActiveSessionId();
  if (!activeId && createdSessions.length > 0) {
    await idb.setActiveSessionId(createdSessions[0].id);
  }

  return createdSessions;
}

/**
 * 将一条消息追加到指定会话的消息历史中
 * 用于切换会话后，后台任务仍在执行时保存任务结果
 * @param {string} sessionId 目标会话 ID
 * @param {Object} message 消息对象 { role, content, executionLog }
 */
export async function appendMessageToSession(sessionId, message) {
  // 不在事务外先整条读一次：会话是否存在、是否已进回收站，一律以 updateSession
  // 事务内的最新记录为准（少一次 MB 级反序列化，每条消息落盘都会走这里）。
  // 注意：updateSession 对「会话存在但 mutator 没写」仍返回 true，
  // 所以「回收站会话必须返回 false」只能继续由 writeAllowed 把关。
  const entry = {
    role: message.role,
    content: message.content || '',
    executionLog: message.executionLog || [],
    reflectionScore: message.reflectionScore,
    reasoningContent: message.reasoningContent || undefined,
    wasRevised: message.wasRevised || false,
    htmlContent: message.htmlContent || undefined,
    messageId: message.messageId || undefined,
    timestamp: message.timestamp || undefined,
    contextBubbles: message.contextBubbles || undefined,
    // 终态兜底写入的幂等键：同一 callId 只落一条（面板侧与 SW 落库兜底两侧互斥）
    callId: message.callId || undefined,
    resumed: message.resumed || undefined,
    resumable: message.resumable !== undefined ? message.resumable : undefined,
    followups: Array.isArray(message.followups) && message.followups.length ? message.followups : undefined,
    usedAgent: message.usedAgent || undefined,
    usedModel: message.usedModel || undefined,
    usedProvider: message.usedProvider || undefined,
    usedProviderId: message.usedProviderId || undefined,
  };

  let writeAllowed = true;
  const saved = await idb.updateSession(sessionId, (session) => {
    writeAllowed = true;
    if (session.deletedAt) {
      writeAllowed = false;
      return null;
    }
    session.messageHistory = session.messageHistory || [];
    // 同一 callId 的查找、合并和 ID 生成必须基于事务内最新记录，保证跨上下文幂等。
    const callId = message.callId || '';
    const idx = callId
      ? session.messageHistory.findIndex((m) => m && m.callId === callId)
      : -1;

    if (idx >= 0) {
      const prev = session.messageHistory[idx] || {};
      session.messageHistory[idx] = {
        ...prev,
        role: entry.role || prev.role,
        content: entry.content || prev.content || '',
        executionLog: entry.executionLog.length > 0 ? entry.executionLog : (prev.executionLog || []),
        reflectionScore: entry.reflectionScore != null ? entry.reflectionScore : prev.reflectionScore,
        wasRevised: Boolean(prev.wasRevised || entry.wasRevised),
        htmlContent: entry.htmlContent || prev.htmlContent,
        messageId: entry.messageId || prev.messageId,
        timestamp: entry.timestamp || prev.timestamp,
        contextBubbles: entry.contextBubbles || prev.contextBubbles,
        callId,
        resumed: entry.resumed || prev.resumed,
        resumable: entry.resumable !== undefined ? entry.resumable : prev.resumable,
        followups: entry.followups || prev.followups,
        usedAgent: entry.usedAgent || prev.usedAgent,
        usedModel: entry.usedModel || prev.usedModel,
        usedProvider: entry.usedProvider || prev.usedProvider,
        usedProviderId: entry.usedProviderId || prev.usedProviderId,
      };
      // 两侧都没有 id（老数据交叉写入）时补一个，避免合并结果仍然不可定位
      if (!session.messageHistory[idx].messageId) {
        session.messageHistory[idx].messageId = generateMessageId();
      }
    } else {
      // 新消息必须有 messageId：缺 id 的消息一旦成为压缩点，锚点会永久失效
      session.messageHistory.push({ ...entry, messageId: entry.messageId || generateMessageId() });
    }

    session.updatedAt = new Date().toISOString();
    session.isGenerating = false;
    // 后台落库同样维护「最近提问」：其它会话在列表里也能显示最新话题，无需回读历史
    session.lastUserMessage = buildLastUserText(session.messageHistory) || undefined;
    return session;
  });
  return saved && writeAllowed;
}

/**
 * 生成唯一会话 ID
 */
function generateSessionId() {
  return 'sess_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 8);
}

/**
 * 切换到指定会话
 * @returns {Promise<Object|false>}
 */
export async function switchToSession(sessionId) {
  if (sessionId === state.activeSessionId) return;

  // 并发化：保存当前会话与读取目标会话互相独立，同时发起。
  // 红线保留：saveCurrentSession 仍是第一个动作（读旧 state 保存），
  // 且所有 state 赋值都在 Promise.all 完成后执行；默认 Agent 的全局模型
  // 配置读取也无副作用，一并提前发起（结果仍在后文分支中应用）。
  const savePromise = saveCurrentSession();
  const globalConfigPromise = chrome.storage.local.get(['modelName', 'temperature', 'topP', 'reasoningEffort']).catch(() => ({}));

  const [targetSession] = await Promise.all([idb.getSession(sessionId), savePromise]);
  if (!targetSession) {
    logger.error('[SessionStore] find not  to session:', sessionId);
    return false;
  }
  // 回收站会话对普通入口不可见：收藏/外部跳转拿到旧 id 时不能把它“复活”成当前会话
  if (targetSession.deletedAt) {
    logger.warn('[SessionStore] refuse to switch to trashed session:', sessionId);
    return false;
  }

  // 归档会话被收藏 / 旧入口直接打开时先解除归档：否则切进去了，标签栏和会话列表里
  // 也查不到它（loadSessions 默认过滤归档会话），用户会以为切换失败。
  if (targetSession.archivedAt) {
    delete targetSession.archivedAt;
    targetSession.order = await nextSessionOrder();
    await idb.putSession(targetSession);
  }

  await idb.setActiveSessionId(sessionId);

  state.activeSessionId = sessionId;
  state.messageHistory = targetSession.messageHistory || [];
  // 恢复会话级上下文压缩记录（无则置 null；缺锚点的废记录直接丢弃）
  state.activeCompaction = normalizeCompaction(targetSession.contextCompaction);
  // 会话切换时从会话恢复 model/temperature
  // 如果会话绑定了 Agent，优先使用 Agent 配置；否则使用会话存储的值
  state.currentModel = targetSession.model || state.currentModel;
  // 采样参数为 null 的会话（历史外部任务会话）不能把全局值覆盖成 null，否则切过去 UI 取值报错
  state.temperature = targetSession.temperature != null ? targetSession.temperature : state.temperature;
  state.topP = targetSession.topP != null ? targetSession.topP : state.topP;
  // 推理强度同样随会话恢复（老会话无此字段 → 保持当前值，不覆盖）
  state.reasoningEffort = targetSession.reasoningEffort != null ? targetSession.reasoningEffort : state.reasoningEffort;
  state.useTools = targetSession.useTools !== undefined ? targetSession.useTools : state.useTools;
  // 目标模式开关随之切换（老会话无此字段 → false）
  state.goalMode = !!targetSession.goalMode;
  state.activeAgentId = targetSession.agentId || null;
  // 会话级工作目录：只恢复目标会话自己的绑定，不触碰代理全局 workdir。
  // 绑定是否生效由 resolveWorkdirForSession 判定（代理不匹配时回落默认，记录保留）
  hydrateSessionWorkdir(targetSession);
  // 面板缓存按会话维度失效：$ 文件选择器/目录面板下次取值会重新按本会话解析
  try {
    const { resetWorkspaceRoot } = await import('../side_panel/workspace-manager.js');
    resetWorkspaceRoot();
  } catch (e) {
    logger.warn('[SessionStore] reset workspace root failed:', e);
  }
  try {
    document.dispatchEvent(new CustomEvent('session-workdir-changed', {
      detail: { sessionId, workdir: state.sessionWorkdir, agentId: state.workdirAgentId },
    }));
  } catch { /* 非 UI 上下文（background）没有 document */ }
  // 持久化当前智能体 ID，避免刷新后丢失
  if (targetSession.agentId) {
    chrome.storage.local.set({ activeAssistantId: targetSession.agentId });
  } else {
    chrome.storage.local.remove('activeAssistantId');
  }

  // 如果会话绑定了自定义 Agent，尝试从 Agent 配置中加载模型/温度
  // 注意：自定义 Agent 的参数只更新 state，不写入 chrome.storage.local 全局键，
  // 避免覆盖默认 Agent 的全局模型/温度值
  if (targetSession.agentId && targetSession.agentId !== 'default') {
    try {
      const { getAgent } = await import('../side_panel/agent-store.js');
      const agent = await getAgent(targetSession.agentId);
      if (agent) {
        // 助手绑定跨厂商模型时，联动切换到对应厂商
        const { activateAgentProvider } = await import('../side_panel/agent-store.js');
        await activateAgentProvider(agent);
        if (agent.model) {
          state.currentModel = agent.model;
        }
        if (agent.temperature !== null && agent.temperature !== undefined) {
          state.temperature = agent.temperature;
          state.topP = agent.topP !== null && agent.topP !== undefined ? agent.topP : 1.0;
        }
        // 助手级推理强度（null = 未配置，跟随全局，与 switchAgent 保持一致；
        // 会话自身带显式档位（如定时任务覆盖）时保留会话值）
        if (agent.reasoningEffort) {
          state.reasoningEffort = agent.reasoningEffort;
        } else if (targetSession.reasoningEffort == null) {
          const global = await globalConfigPromise;
          if (global.reasoningEffort !== undefined) state.reasoningEffort = global.reasoningEffort;
        }
        // 触发 UI 更新
        document.dispatchEvent(new CustomEvent('agent-model-changed'));
      }
    } catch { /* Agent 加载失败，使用会话存储值 */ }
  } else {
    // 默认 Agent：从 chrome.storage.local 读取全局模型/温度（所有默认 Agent 会话共享）
    // 注：该读取已随切换流程并行发起（见函数开头），此处仅应用结果
    const global = await globalConfigPromise;
    if (global.modelName) state.currentModel = global.modelName;
    if (global.temperature !== undefined) state.temperature = global.temperature;
    if (global.topP !== undefined) state.topP = global.topP;
    if (global.reasoningEffort !== undefined) state.reasoningEffort = global.reasoningEffort;
    // 触发 UI 更新，确保弹窗 slider/输入框与图标一致
    document.dispatchEvent(new CustomEvent('agent-model-changed'));
  }
  // 使用按会话隔离的 generatingSessionIds Set 恢复生成状态
  // 仅当 pendingCallApiSessionIds 中也存在该 session 时才恢复，防止 SW 重启后
  // DB 中残留的 isGenerating=true 导致虚假的"生成中"状态
  if (targetSession.isGenerating && state.pendingCallApiSessionIds.has(sessionId)) {
    state.generatingSessionIds.add(sessionId);
  } else if (targetSession.isGenerating) {
    // DB 中有生成标记但实际无后台任务，异步清理过期状态（不阻塞切换）
    logger.debug('[SessionStore] detected expiredperiod  isGenerating mark,async cleanup:', sessionId);
    (async () => {
      try {
        const session = await idb.getSession(sessionId);
        if (session) {
          session.isGenerating = false;
          await idb.putSession(session);
        }
      } catch (e) {
        logger.warn('[SessionStore] cleanup expired isGenerating mark failed:', e);
      }
    })();
  }

  return targetSession;
}

/**
 * 删除指定会话
 */
export async function deleteStoreSession(sessionId, { nextActiveId = null } = {}) {
  // 仅用于计算「就近激活」的相邻会话：摘要足够（order/createdAt 都是标量字段），
  // 不读 messageHistory，避免删除时把全部会话正文拉进内存。
  let summaries = null;
  try { summaries = await idb.getAllSessionSummaries(); } catch { /* 回退全量读 */ }
  const allSessions = summaries ?? await idb.getAllSessions();
  const activeId = await idb.getActiveSessionId();

  // 同步清理该会话的文档图片快照中转存储（失败不阻断删除）
  try { await removeDocImageSnapshot(sessionId); } catch { /* 中转存储清理失败不阻断删除 */ }

  await idb.deleteSession(sessionId);

  // 级联清理该会话拆出的自定义问答记录（软删除到回收站时保留，只有彻底删除才走到这里）
  try { await deleteCustomQaSessionsByParent(sessionId); } catch { /* 级联清理失败不阻断删除 */ }

  // 清理该会话的滚动位置、Git 仓库/子 Tab 记忆、工作目录视图偏好，防止泄露
  chrome.storage.local.remove([
    'scrollPosition_' + sessionId,
    'gitSelectedRepo_' + sessionId,
    'workspacePanelView_' + sessionId,
    'gitActiveSubtab_' + sessionId,
  ]);

  // 同步清理该会话的 ReAct checkpoint
  await cleanupCheckpointForSession(sessionId);

  // 通知代理端删除会话目录绑定（注册表可回收，避免删会话后留下永久授权）
  // 失败不阻断删除：代理端有剪枝与过期兜底
  unbindSessionWorkdirRemote(sessionId).catch((e) => {
    logger.debug('[SessionStore] unbind session workdir failed:', e?.message || e);
  });
  if (activeId === sessionId) {
    // 被删的就是当前会话：面板上的绑定同步清空（目录 chip 立即回落默认）
    state.sessionWorkdir = null;
    state.workdirAgentId = null;
    state.sessionWorkdirOwner = null;
    try { document.dispatchEvent(new CustomEvent('session-workdir-changed')); } catch { /* background 无 document */ }
  }

  // 清理该会话的收藏
  try {
    const allBookmarks = await idb.getAllBookmarks();
    const toDelete = allBookmarks.filter(b => b.sessionId === sessionId);
    for (const bm of toDelete) {
      await idb.deleteBookmark(bm.id);
    }
    if (toDelete.length > 0) {
      logger.info(`[SessionStore] cleaned ${toDelete.length} bookmark (session ${sessionId} deleted)`);
    }
  } catch (e) {
    logger.warn('[SessionStore] cleanup bookmarks failed:', e);
  }

  // 如果删除的是当前活跃会话，就近激活：优先 UI 算好的相邻会话，否则按 order 取相邻项
  if (activeId === sessionId) {
    await idb.setActiveSessionId(pickNextActiveIdAfterRemoval(allSessions, sessionId, nextActiveId));
  }

  return true;
}

/**
 * 会话离开列表后应激活的会话：只在可见会话（非归档、非回收站）里挑，
 * 避免选中一个列表里看不见的会话（面板会停在空态）。
 *
 * 顺序：优先调用方传入的「就近邻居」（UI 按当前列表展示顺序算好），
 * 其次按 order 取同位置的相邻项（与 loadSessions 展示顺序一致）。
 *
 * @param {Array} allSessions 移除前的会话快照（需包含被移除会话，用于定位原位置）
 * @param {string} removedId 离开列表的会话 id
 * @param {string|null} [preferredId] UI 指定的就近邻居 id
 * @returns {string|null}
 */
function pickNextActiveIdAfterRemoval(allSessions, removedId, preferredId = null) {
  const sorted = [...allSessions].sort((a, b) => {
    if (a.order !== undefined && b.order !== undefined) return a.order - b.order;
    if (a.order !== undefined) return -1;
    if (b.order !== undefined) return 1;
    return new Date(a.createdAt) - new Date(b.createdAt);
  });
  // 保留被移除会话占位，索引才对得上；其余只留可见项
  const visible = sorted.filter((s) => s.id === removedId || (!s.archivedAt && !s.deletedAt));
  const remaining = visible.filter((s) => s.id !== removedId);
  if (remaining.length === 0) return null;
  if (preferredId && remaining.some((s) => s.id === preferredId)) return preferredId;
  const removedIndex = visible.findIndex((s) => s.id === removedId);
  const fallbackIndex = Math.min(removedIndex < 0 ? 0 : removedIndex, remaining.length - 1);
  return remaining[fallbackIndex].id;
}

/**
 * 写入/清除会话级工作目录绑定（本会话显式切换 / 本会话恢复默认的唯一写入口）
 * 其他会话的任何操作不得调用本函数，否则并行会话的执行目录会被串改。
 * @param {string} sessionId 目标会话
 * @param {string|null} workdir 绑定目录（null = 恢复跟随默认）
 * @param {string|null} [workdirAgentId=null] 绑定时生效的代理 id
 * @returns {Promise<boolean>}
 */
export async function setSessionWorkdirBinding(sessionId, workdir, workdirAgentId = null) {
  if (!sessionId) return false;
  // 只改目录字段并在事务内写回：不能整条覆盖，否则会把这个会话刚追加的消息写丢
  let applied = null;
  const ok = await idb.updateSession(sessionId, (target) => {
    target.workdir = workdir || null;
    target.workdirAgentId = workdir ? (workdirAgentId || null) : null;
    target.updatedAt = new Date().toISOString();
    applied = { workdir: target.workdir, workdirAgentId: target.workdirAgentId };
    return target;
  });
  if (!ok || !applied) {
    logger.warn('[SessionStore] setSessionWorkdirBinding cannot find session:', sessionId);
    return false;
  }

  // 目标就是面板当前会话时同步内存态，保证下一次提示词/执行立即对齐
  if (state.activeSessionId === sessionId) {
    state.sessionWorkdir = applied.workdir;
    state.workdirAgentId = applied.workdirAgentId;
    state.sessionWorkdirOwner = sessionId;
  }

  try {
    document.dispatchEvent(new CustomEvent('session-workdir-changed', {
      detail: { sessionId, workdir: applied.workdir, agentId: applied.workdirAgentId },
    }));
  } catch { /* background 无 document */ }
  return true;
}

/**
 * 重命名会话
 */
export async function renameSession(sessionId, newTitle) {
  const session = await idb.getSession(sessionId);
  if (!session) return false;
  session.title = newTitle;
  // 标记为手动命名，后续 saveCurrentSession/归档不再用首条消息自动覆盖标题
  session.titleManuallySet = true;
  session.updatedAt = new Date().toISOString();
  await idb.putSession(session);
  return true;
}

/**
 * 重新排序会话
 * @param {string[]} orderedIds - 按新顺序排列的会话 ID 列表
 */
export async function reorderSessions(orderedIds) {
  // 摘要库优先：拖拽一次只需要知道「谁的位置变了」，不必把全部历史反序列化一遍。
  let summaries = null;
  try {
    summaries = await idb.getAllSessionSummaries();
  } catch (e) {
    logger.error('[SessionStore] read session summaries failed, fallback to full read:', e.message);
  }
  if (!summaries) {
    // 兜底：摘要不可用时退回全量读（一次性拿到完整记录，行为与改造前一致）
    const all = await idb.getAllSessions();
    const byId = new Map(all.map((s) => [s.id, s]));
    const updates = [];
    orderedIds.forEach((id, index) => {
      const session = byId.get(id);
      if (session && session.order !== index) {
        session.order = index;
        updates.push(session);
      }
    });
    if (!updates.length) return true;
    return idb.putSessions(updates);
  }

  const orderById = new Map(summaries.map((s) => [s.id, s.order]));
  const newOrderById = new Map(orderedIds.map((id, index) => [id, index]));
  // 只有跨度内被顶位的会话需要改 order；拖到相邻位置通常只动一两条，
  // 避免每次落点都把整个会话库重新读写一遍。order 缺失的老会话也算变更，顺手补齐。
  const changedIds = orderedIds.filter((id) => {
    if (!orderById.has(id)) return false;
    return orderById.get(id) !== newOrderById.get(id);
  });
  if (!changedIds.length) return true;

  const updates = [];
  for (const id of changedIds) {
    // 单条读完整记录再写回：摘要不能反向补全 messageHistory
    const full = await idb.getSession(id);
    if (!full) continue;
    full.order = newOrderById.get(id);
    updates.push(full);
  }
  if (!updates.length) return true;
  // 一次事务批量写回，避免 N 条记录开 N 个事务
  return idb.putSessions(updates);
}

/**
 * 标签栏末尾的排序位（现有未归档会话的最大 order + 1）
 * 恢复归档会话时用它落位，避免与既有 order 撞号后排序结果不确定。
 */
async function nextSessionOrder() {
  // 只取 order：摘要即可，避免为算一个序号读全部历史
  let summaries = null;
  try { summaries = await idb.getAllSessionSummaries(); } catch { /* 回退全量读 */ }
  const all = summaries ?? await idb.getAllSessions();
  let max = -1;
  for (const s of all) {
    if (s.archivedAt || s.deletedAt) continue;
    if (typeof s.order === 'number' && s.order > max) max = s.order;
  }
  return max + 1;
}

/**
 * 把一个会话移入归档区（可逆）。
 * 只写 archivedAt，不动 messages / workdir 绑定 / ReAct checkpoint —— 归档的语义是
 * 「移出视野」，不是「清空」。队列条目与完成标记由调用方（side_panel/session-manager.js）
 * 先校验/清理，本函数只负责数据落库。
 * @param {string} sessionId
 * @returns {Promise<boolean>}
 */
export async function archiveSession(sessionId) {
  if (!sessionId) return false;
  const session = await idb.getSession(sessionId);
  if (!session) return false;
  // 回收站里的会话不能直接归档：先恢复再归档，否则会同时带两个互斥标记
  if (session.deletedAt) return false;
  if (session.archivedAt) return true;
  session.archivedAt = new Date().toISOString();
  // 归档的会话不可能正在生成（调用方已拦截），这里顺手清掉可能残留的脏标记
  session.isGenerating = false;
  return idb.putSession(session);
}

/**
 * 从归档区恢复为普通会话（回到标签栏末尾）
 * @param {string} sessionId
 * @returns {Promise<boolean>}
 */
export async function unarchiveSession(sessionId) {
  if (!sessionId) return false;
  const session = await idb.getSession(sessionId);
  if (!session || !session.archivedAt) return false;
  delete session.archivedAt;
  session.order = await nextSessionOrder();
  return idb.putSession(session);
}

/**
 * 归档区列表（按归档时间倒序，最新的在最前）
 * @returns {Promise<Array>}
 */
export async function listArchivedSessions() {
  await init();
  // 归档区只需要标题与归档时间：读摘要即可。
  // 这里曾被 loadArchivedSessions 在每次标签栏重绘时调用，全量读会把摘要优化直接抵消。
  let summaries = null;
  try {
    summaries = await idb.getAllSessionSummaries();
  } catch (e) {
    logger.error('[SessionStore] read session summaries failed, fallback to full read:', e.message);
  }
  const all = summaries ?? await idb.getAllSessions();
  return all
    .filter((s) => s.archivedAt)
    .sort((a, b) => new Date(b.archivedAt || 0) - new Date(a.archivedAt || 0));
}

// ==================== 会话收藏 ====================
//
// 收藏 = 在会话对象上打 favoritedAt（可逆标记），不移动会话、不改 order：
// 收藏列表只是普通会话列表的一个过滤视图。
// 归档 / 进回收站都不清该标记 —— 会话回到列表后自动重新出现在收藏里。

/**
 * 收藏 / 取消收藏一个会话
 * @param {string} sessionId
 * @param {boolean} [favorited=true]
 * @returns {Promise<boolean>}
 */
export async function setSessionFavorite(sessionId, favorited = true) {
  if (!sessionId) return false;
  const session = await idb.getSession(sessionId);
  if (!session) return false;
  if (favorited) {
    if (session.favoritedAt) return true;
    session.favoritedAt = new Date().toISOString();
  } else {
    if (!session.favoritedAt) return true;
    delete session.favoritedAt;
  }
  return idb.putSession(session);
}

/**
 * 收藏列表（按收藏时间倒序）
 *
 * 归档 / 回收站里的会话不在此列：它们已从会话列表移出，由收纳箱对应 Tab 管理。
 * 收藏标记本身保留，会话恢复后自动回到这里。
 * @returns {Promise<Array>}
 */
export async function listFavoriteSessions() {
  await init();
  let summaries = null;
  try {
    summaries = await idb.getAllSessionSummaries();
  } catch (e) {
    logger.error('[SessionStore] read session summaries failed, fallback to full read:', e.message);
  }
  const all = summaries ?? await idb.getAllSessions();
  return all
    .filter((s) => s.favoritedAt && !s.archivedAt && !s.deletedAt)
    .sort((a, b) => new Date(b.favoritedAt || 0) - new Date(a.favoritedAt || 0));
}

// ==================== 回收站（软删除，保留 30 天） ====================
//
// 删除 = 打 deletedAt，从标签栏 / 会话列表 / 搜索里消失，消息、收藏、目录绑定保留
// （checkpoint 例外：删掉以防后台自动续跑）；到期（默认 30 天）后由后台闹钟或
// 面板懒清理物理清除。与归档的区别：归档可无限期保留并随时恢复，回收站只是限时后悔药。

/** 回收站保留天数（与 UI 文案、清理阈值共用） */
export const TRASH_RETENTION_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 移入回收站：只写 deletedAt，消息 / 收藏 / 目录绑定原样保留。
 *
 * ReAct checkpoint 必须删掉：回收站会话对用户不可见，但后台 auto-resume 是按
 * checkpoint 扫描续跑的——留着它等于让一个“已删除”的会话在后台继续跑、继续烧 token。
 * 队列条目与完成标记由调用方（side_panel/session-manager.js）负责清理。
 *
 * @param {string} sessionId
 * @returns {Promise<boolean>}
 */
export async function trashSession(sessionId, { nextActiveId = null } = {}) {
  if (!sessionId) return false;
  const session = await idb.getSession(sessionId);
  if (!session) return false;
  if (session.deletedAt) return true;
  session.deletedAt = new Date().toISOString();
  session.isGenerating = false;
  // 归档与回收站互斥：从归档态直接删除时不能留下两个标记
  if (session.archivedAt) delete session.archivedAt;

  const activeId = await idb.getActiveSessionId();
  const wasActive = activeId === sessionId;
  // 写库前留存会话快照：被回收会话随后带上 deletedAt，就定位不到原位置了
  let allSessions = null;
  if (wasActive) {
    let summaries = null;
    try { summaries = await idb.getAllSessionSummaries(); } catch { /* 回退全量读 */ }
    allSessions = summaries ?? await idb.getAllSessions();
  }

  const ok = await idb.putSession(session);
  if (!ok) return false;

  // 断掉后台自动续跑：checkpoint 是“任务中断可续”的唯一凭据
  await cleanupCheckpointForSession(sessionId);

  // 删掉的是当前会话：必须同步迁移活跃指向，否则面板会停在一个列表里不存在的会话上
  if (wasActive) {
    await idb.setActiveSessionId(pickNextActiveIdAfterRemoval(allSessions, sessionId, nextActiveId));
    // 被回收的就是当前会话：目录绑定随之失效，避免 chip / 队列继续按已回收目录解析
    state.sessionWorkdir = null;
    state.workdirAgentId = null;
    state.sessionWorkdirOwner = null;
    try { document.dispatchEvent(new CustomEvent('session-workdir-changed')); } catch { /* background 无 document */ }
  }
  return true;
}

/**
 * 从回收站恢复为普通会话（回到标签栏末尾）
 * @param {string} sessionId
 * @returns {Promise<boolean>}
 */
export async function restoreTrashedSession(sessionId) {
  if (!sessionId) return false;
  const session = await idb.getSession(sessionId);
  if (!session || !session.deletedAt) return false;
  delete session.deletedAt;
  session.order = await nextSessionOrder();
  return idb.putSession(session);
}

/**
 * 回收站列表（按删除时间倒序，最新的在最前）
 * @returns {Promise<Array>}
 */
export async function listTrashedSessions() {
  await init();
  let summaries = null;
  try {
    summaries = await idb.getAllSessionSummaries();
  } catch (e) {
    logger.error('[SessionStore] read session summaries failed, fallback to full read:', e.message);
  }
  const all = summaries ?? await idb.getAllSessions();
  return all
    .filter((s) => s.deletedAt)
    .sort((a, b) => new Date(b.deletedAt || 0) - new Date(a.deletedAt || 0));
}

/**
 * 物理清除回收站中超过保留期的会话。
 *
 * 供后台闹钟（Service Worker 唤醒）与面板启动/删除时的懒清理共用，因此只做
 * 存储层能做的事：会话记录、书签、checkpoint、会话维度存储 key、图片快照中转。
 * 队列条目 / 附件 / 目标镜像在“移入回收站”时就已清理，这里无需重复。
 *
 * @param {{retentionDays?: number, now?: number}} [options]
 * @returns {Promise<number>} 实际清除的会话数
 */
export async function purgeExpiredTrash({ retentionDays = TRASH_RETENTION_DAYS, now = Date.now() } = {}) {
  await init();
  let summaries = null;
  try {
    summaries = await idb.getAllSessionSummaries();
  } catch (e) {
    logger.warn('[SessionStore] purge read summaries failed, fallback to full read:', e.message);
  }
  const all = summaries ?? await idb.getAllSessions();
  const cutoff = now - retentionDays * DAY_MS;
  const expired = all.filter((s) => {
    if (!s.deletedAt) return false;
    const deletedAt = new Date(s.deletedAt).getTime();
    return Number.isFinite(deletedAt) && deletedAt <= cutoff;
  });
  if (expired.length === 0) return 0;

  // 书签一次性读出来，避免每个会话各扫一遍全表
  let bookmarks = [];
  try { bookmarks = await idb.getAllBookmarks(); } catch { /* 书签清理失败不阻断主流程 */ }

  let purged = 0;
  for (const session of expired) {
    try {
      await removeDocImageSnapshot(session.id);
      for (const bm of bookmarks) {
        if (bm.sessionId === session.id) await idb.deleteBookmark(bm.id);
      }
      await idb.deleteSession(session.id);
      // 回收站过期物理清除：一并清理该会话拆出的自定义问答记录
      try { await deleteCustomQaSessionsByParent(session.id); } catch { /* 级联清理失败不阻断清理 */ }
      await cleanupCheckpointForSession(session.id);
      try {
        chrome.storage.local.remove(SESSION_SCOPED_KEY_PREFIXES.map((p) => p + session.id));
      } catch { /* chrome.storage 不可用时忽略，key 由启动孤儿清理兜底 */ }
      // 回收站期间保留目录绑定是为了恢复；物理清除时必须解绑，避免代理端留下永久授权
      unbindSessionWorkdirRemote(session.id).catch(() => {});
      purged++;
    } catch (e) {
      logger.warn('[SessionStore] purge trashed session failed:', session.id, e?.message || e);
    }
  }

  // 当前活跃会话被清掉时解除指向，避免点开面板切到一个不存在的会话
  try {
    const activeId = await idb.getActiveSessionId();
    if (activeId && expired.some((s) => s.id === activeId)) {
      await idb.setActiveSessionId(null);
    }
  } catch { /* 非关键 */ }

  if (purged > 0) logger.info(`[SessionStore] purged ${purged} expired trashed session(s)`);
  return purged;
}

/**
 * 清空会话的公共落库实现：先保存一份快照（旧通道，与「会话归档区」不是同一件事），
 * 再原地清空该会话的消息与压缩记录，会话本身（ID / 标题 / 目录绑定 / 配置）保留。
 * 快照进独立 archivedSessions 表（上限 20、仅 RAG 的 all_sessions 检索可见）。
 * 用户可见的「归档 / 恢复 / 彻底删除」走 archiveSession / listArchivedSessions
 * （会话对象上的 archivedAt 字段），与本函数不是同一件事。
 * @param {object} session 待清空的完整会话记录
 * @param {Array} messages 快照用的消息列表
 * @returns {Promise<boolean>} 是否完成清空
 */
async function archiveAndClearSession(session, messages) {
  if (!session || !Array.isArray(messages) || messages.length === 0) return false;

  // 手动重命名/分叉的会话保留其自定义标题，其余取首条用户消息
  const keepCustomTitle = session.titleManuallySet || session.forkMetadata;
  const firstUserMsg = messages.find((m) => m.role === 'user');
  const title = keepCustomTitle
    ? session.title || t('session.unnamedSession')
    : (firstUserMsg
      ? getTextContent(firstUserMsg.content).substring(0, 50).replace(/\n/g, ' ')
      : session.title || t('session.unnamedSession'));

  const archivedId = Date.now().toString(36) + Math.random().toString(36).substring(2, 8);

  const sanitizedMessages = messages.map((msg) => ({
    role: msg.role,
    content: msg.content || '',
    executionLog: msg.executionLog || [],
    reflectionScore: msg.reflectionScore,
    reasoningContent: msg.reasoningContent || undefined,
    wasRevised: msg.wasRevised || false,
    htmlContent: msg.htmlContent || undefined,
    followups: Array.isArray(msg.followups) && msg.followups.length ? msg.followups : undefined,
  }));

  // 保存到归档
  const archiveSessions = await idb.getAllArchivedSessions();
  archiveSessions.push({
    id: archivedId,
    title,
    createdAt: new Date().toISOString(),
    messages: sanitizedMessages,
  });

  // 最多保留 20 个归档
  if (archiveSessions.length > 20) {
    archiveSessions.splice(0, archiveSessions.length - 20);
  }

  await idb.replaceArchivedSessions(archiveSessions);

  // 原地清空消息与上下文压缩记录，保留会话自身（标题/工作目录绑定/配置不变）
  const clearedSession = await idb.getSession(session.id);
  if (!clearedSession) return false;
  clearedSession.messageHistory = [];
  // 消息清空后「最近提问」必须一起清掉，否则列表还挂着已归档的旧话题
  clearedSession.lastUserMessage = undefined;
  clearedSession.contextCompaction = undefined;
  clearedSession.isGenerating = false;
  clearedSession.updatedAt = new Date().toISOString();
  await idb.putSession(clearedSession);
  await cleanupCheckpointForSession(session.id);

  return true;
}

/**
 * 清空当前对话时保存一份快照并原地清空当前会话的消息。
 * 当前会话的消息以面板内存态为准（可能还未落库），因此使用 state.messageHistory。
 */
export async function archiveCurrentSession() {
  if (!state.messageHistory || state.messageHistory.length === 0) return;
  const currentSession = await idb.getSession(state.activeSessionId);
  if (!currentSession) return;
  return archiveAndClearSession(currentSession, state.messageHistory);
}

/**
 * 清空任意指定会话的消息（会话右键菜单「清空会话」入口，非当前会话走这里）。
 * 消息以数据库记录为准；会话本身保留，后续仍可继续在该会话内提问。
 * @param {string} sessionId
 * @returns {Promise<{ok: boolean, reason?: 'missing'|'empty'}>}
 */
export async function clearSessionMessages(sessionId) {
  await init();
  if (!sessionId) return { ok: false, reason: 'missing' };
  const session = await idb.getSession(sessionId);
  if (!session) return { ok: false, reason: 'missing' };
  const messages = Array.isArray(session.messageHistory) ? session.messageHistory : [];
  if (messages.length === 0) return { ok: false, reason: 'empty' };
  const done = await archiveAndClearSession(session, messages);
  return done ? { ok: true } : { ok: false, reason: 'missing' };
}

/**
 * 恢复归档会话为活跃会话
 */
export async function restoreArchivedSession(archivedId) {
  const archiveSessions = await idb.getAllArchivedSessions();
  const archived = archiveSessions.find((s) => s.id === archivedId);

  if (!archived) return false;

  // 创建新活跃会话
  const sessionId = generateSessionId();
  const newSession = {
    id: sessionId,
    title: archived.title || t('session.restoredSession'),
    model: state.currentModel,
    useTools: state.useTools,
    enabledTools: [...state.enabledTools],
    temperature: state.temperature,
    topP: state.topP,
    reasoningEffort: state.reasoningEffort,
    messageHistory: archived.messages || [],
    scrollPosition: 0,
    createdAt: archived.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    isGenerating: false,
    lastExecutionLog: [],
    // 从归档恢复的会话不绑定目录（归档未保存绑定）
    workdir: null,
    workdirAgentId: null,
  };

  await idb.putSession(newSession);
  await idb.setActiveSessionId(sessionId);

  // 从归档中移除
  const archiveIdx = archiveSessions.findIndex((s) => s.id === archivedId);
  if (archiveIdx !== -1) {
    archiveSessions.splice(archiveIdx, 1);
  }
  await idb.replaceArchivedSessions(archiveSessions);

  return newSession;
}

/**
 * 复制会话（完整快照或消息级截断，作为对话分支使用）
 * 完整继承源会话的消息历史与配置（模型/工具/Agent/温度等）
 * @param {string} sourceSessionId - 源会话 ID
 * @param {string|null} [upToMessageId=null] - 消息级分叉：截断到此 messageId（含）为止
 *   传入时仅复制到该消息（含），不传则完整复制全部历史
 * @returns {Promise<Object>} 新创建的会话
 */
export async function duplicateSession(sourceSessionId, upToMessageId = null) {
  await init();

  const source = await idb.getSession(sourceSessionId);
  if (!source) throw new Error(t('session.sourceNotFound'));

  const newSessionId = generateSessionId();
  const now = new Date().toISOString();

  // 消息级分叉：截断到指定 messageId（含）；找不到则回退完整复制
  let srcMessages = source.messageHistory || [];
  let isMessageFork = false;
  if (upToMessageId) {
    const idx = srcMessages.findIndex(m => m.messageId === upToMessageId);
    if (idx >= 0) {
      srcMessages = srcMessages.slice(0, idx + 1); // 含该消息
      isMessageFork = true;
    }
  }

  // 完整复制消息历史，深拷贝避免引用共享；重新生成 messageId 避免冲突
  // 压缩记录的锚点必须同步重映射：新会话里旧 id 找不到，会让每次发送都判「压缩点已失效」
  const idMap = new Map();
  const clonedMessages = srcMessages.map((msg) => {
    const newMessageId = generateMessageId();
    if (msg.messageId) idMap.set(msg.messageId, newMessageId);
    return {
      ...msg,
      executionLog: Array.isArray(msg.executionLog) ? [...msg.executionLog] : [],
      contextBubbles: Array.isArray(msg.contextBubbles) ? [...msg.contextBubbles] : undefined,
      messageId: newMessageId,
    };
  });
  // 新会话的压缩记录：锚点能重映射才保留（消息级分叉截断掉锚点则丢弃，
  // 留着旧 id 只会让新会话永久显示「压缩点已失效」）
  const sourceCompaction = source.contextCompaction || null;
  const remappedAnchor = sourceCompaction?.upToMessageId ? idMap.get(sourceCompaction.upToMessageId) : undefined;
  const clonedCompaction = sourceCompaction && remappedAnchor
    ? { ...sourceCompaction, upToMessageId: remappedAnchor }
    : undefined;

  const newSession = {
    ...source,
    id: newSessionId,
    title: `${source.title || t('session.newSession')} - ${t('session.forkSuffix')}`,
    messageHistory: clonedMessages,
    contextCompaction: clonedCompaction,
    // 重置运行时状态
    isGenerating: false,
    lastExecutionLog: [],
    scrollPosition: 0,
    createdAt: now,
    updatedAt: now,
    order: Date.now(),
    // 分支元数据：记录来源与分叉点
    forkMetadata: {
      sourceSessionId,
      forkedAt: now,
      ...(isMessageFork ? { upToMessageId } : {}),
    },
  };

  await idb.putSession(newSession);
  await idb.setActiveSessionId(newSessionId);

  // 目录绑定必须同时落到代理端注册表：执行请求里的 X-AIH-Workdir 只有等于
  // 「该会话的注册值」才会被采纳，只复制扩展端记录会出现 chip 显示复制后的目录、
  // 实际执行/文件面板仍跑在代理默认目录。
  // 换过代理的旧绑定不注册（记录保留，切回原代理仍生效），与 resolveWorkdirForSession 语义一致。
  if (newSession.workdir && newSession.workdirAgentId) {
    try {
      const cfg = await getProxyAgentConfig();
      if (cfg && cfg.id === newSession.workdirAgentId) {
        await bindSessionWorkdirRemote(newSessionId, newSession.workdir);
      }
    } catch (err) {
      logger.debug('[SessionStore] bind duplicated session workdir failed:', err?.message || err);
    }
  }

  return newSession;
}

/**
 * 为定时任务创建专属宿主会话（当任务绑定的会话被删除时自愈使用）
 * 与普通会话一致，仅额外标记 scheduledTaskId，便于识别 与 后续清理
 * @param {Object} task - 定时任务对象
 * @returns {Promise<Object>} 新会话对象
 */
export async function createScheduledSession(task) {
  await init();
  const sessionId = generateSessionId();
  const newSession = {
    id: sessionId,
    title: task.name || t('session.scheduledSession'),
    // 注意：定时任务自建会话不写入占位配置，null 表示"执行时继承全局"，
    // 避免 SW 环境下的默认值（state 占位）覆盖真实全局配置
    model: task.model || null,
    useTools: task.useTools != null ? task.useTools : null,
    enabledTools: null,
    agentId: task.agentId || null,
    temperature: task.temperature != null ? task.temperature : null,
    topP: task.topP != null ? task.topP : null,
    reasoningEffort: task.reasoningEffort != null ? task.reasoningEffort : null,
    messageHistory: [],
    scrollPosition: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    order: Date.now(),
    isGenerating: false,
    lastExecutionLog: [],
    scheduledTaskId: task.id,
    // 定时任务新建宿主会话：目标会话未提供绑定则跟随默认
    workdir: task.workdir || null,
    workdirAgentId: task.workdir ? (task.workdirAgentId || null) : null,
  };

  await idb.putSession(newSession);
  return newSession;
}

/**
 * 为外部任务创建专属会话（执行过程与结果都留在会话里，便于回看与追溯）
 * 与定时任务会话同构：不写入面板占位配置，null 表示执行时继承全局
 * @param {{id: string, title?: string, model?: string|null, useTools?: boolean|null}} task
 * @returns {Promise<Object>} 新会话对象
 */
export async function createExternalTaskSession(task) {
  await init();
  // 采样参数落具体值：会话里留 null 会让切换到该会话的 UI（温度展示）抛错
  const cfg = await chrome.storage.local.get(['temperature', 'topP']).catch(() => ({}));
  const newSession = {
    id: generateSessionId(),
    title: task.title || t('session.externalTaskSession'),
    model: task.model || null,
    useTools: task.useTools != null ? task.useTools : null,
    enabledTools: null,
    agentId: null,
    temperature: typeof cfg?.temperature === 'number' ? cfg.temperature : 0.2,
    topP: typeof cfg?.topP === 'number' ? cfg.topP : 1.0,
    messageHistory: [],
    scrollPosition: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    order: Date.now(),
    isGenerating: false,
    lastExecutionLog: [],
    externalTaskId: task.id,
    workdir: null,
    workdirAgentId: null,
  };

  await idb.putSession(newSession);
  return newSession;
}
