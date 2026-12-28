// side_panel/context-indicator.js - 上下文占用指示器（输入框下方百分比；详情与手动压缩后续任务扩展）
import state from './state.js';
import { t, registerTranslations } from '../shared/i18n.js';
import { computeContextUsage, assembleCompactionMaterial } from '../shared/context-usage.js';
import { estimateTokens, estimateMessagesTokens, getContextWindow, compressQuotedContext, loadCalibrationSnapshots, applyCalibrationSnapshot, CALIBRATION_STORAGE_KEY } from '../shared/token-counter.js';
import { estimateActiveToolsTokens } from './tool-token-estimator.js';
import { getMcpContextText, getSkillContextText } from './skill-selector.js';
import { isWebSearchAvailable } from '../shared/web-search-config.js';
import { COMPACTION_OUTPUT_TOKENS } from '../shared/compaction-prompt.js';
import { getSystemPrompt, formatTokenCount, formatTokenFull, showToast, runAfterPaint } from './utils.js';
import { getCurrentAgentPrompt } from './agent-manager.js';
import { saveCurrentSession } from './session-manager.js';
import logger from '../shared/logger.js';
import { resetAutoCompactionBackoff } from './auto-compaction.js';
import { formatMarkdown, addCodeCopyButtons } from './markdown-render.js';
import { generateMessageId } from '../shared/utils.js';

registerTranslations('zh', {
  contextUsage: {
    indicatorTitle: '上下文占用 {percent}%（{used} / {total} tokens）· 点击查看详情',
    memoryOffToast: '记忆已关闭，无可压缩内容',
    generatingToast: '正在生成回复，请稍后再试',
    nothingToCompactToast: '没有新的消息可压缩',
    confirmTitle: '压缩上下文',
    confirmMessage: '将压缩 {count} 条历史消息（约 {tokens} tokens）为一份摘要{summaryHint}。原始消息仍保留在会话中，发送新消息前可撤销。',
    confirmWithOldSummary: '（含已有摘要，将合并为新摘要）',
    confirmOk: '开始压缩',
    compactingTitle: '正在压缩上下文',
    compactingHint: '正在调用模型生成摘要，请稍候…（通常需要几秒到十几秒）',
    compactDone: '压缩完成，节约约 {saved} tokens',
    compactErrConfig: '无法压缩：API 配置缺失',
    compactErrFailed: '压缩失败，请稍后重试',
    compactErrEmpty: '模型未返回摘要内容',
    compactErrHttp: '接口错误 HTTP {status}',
    compactErrTimeout: '请求超时',
    autoCompactedToast: '上下文接近上限，已自动压缩（预计省 {saved} tokens）',
    undoTitle: '撤销压缩',
    undoMessage: '撤销后，发送将恢复携带完整历史。确定撤销吗？',
    undoOk: '撤销',
    undoDone: '已撤销压缩',
    dividerText: '⬆ 上方 {count} 条消息已压缩为摘要',
    dividerView: '查看',
    dividerUndo: '撤销',
    popupTitle: '上下文占用明细',
    rowSystem: '系统提示词',
    rowTools: '工具定义',
    rowHistory: '历史消息',
    rowInput: '当前输入',
    historyMeta: '选中 {selected} 条 / 共 {total} 条',
    historyTrimmed: '为控制预算裁剪了 {count} 条（以规则摘要替代）',
    sentEstimate: '实际发送预计 {tokens} tokens（裁剪后 + 规则摘要）',
    refInfo: '输出预留 {output} · 安全余量 {safety}（不计入上方占用）',
    memoryLabel: '记忆设置',
    memoryAll: '携带全部历史',
    memoryLimited: '携带最近 {n} 条',
    memoryOff: '不携带历史（仅当前消息）',
    compactionActive: '已压缩 {count} 条历史 · 摘要约 {tokens} tokens',
    compactionInvalidHint: '压缩点已失效（对应消息已被删除），本次发送未使用压缩',
    removeInvalid: '移除失效的压缩记录',
    btnCompact: '压缩上下文',
    btnCompactAgain: '再次压缩',
    btnUndoCompact: '撤销压缩',
    undoExpiredToast: '已发送新消息，无法再撤销压缩（可再次压缩合并更新）',
    summaryTitle: '上下文摘要（压缩 {count} 条历史）',
    summaryTabPreview: '预览',
    summaryTabSource: '源码',
  },
});
registerTranslations('en', {
  contextUsage: {
    indicatorTitle: 'Context usage {percent}% ({used} / {total} tokens) · Click for details',
    memoryOffToast: 'Memory is off, nothing to compact',
    generatingToast: 'Generating a reply, please try again later',
    nothingToCompactToast: 'No new messages to compact',
    confirmTitle: 'Compact Context',
    confirmMessage: 'Compact {count} history messages (~{tokens} tokens) into a summary{summaryHint}. Original messages remain in the session; undo is available before sending new messages.',
    confirmWithOldSummary: ' (including the existing summary, which will be merged into a new one)',
    confirmOk: 'Start Compaction',
    compactingTitle: 'Compacting Context',
    compactingHint: 'Generating a summary with the model, please wait… (usually takes a few seconds)',
    compactDone: 'Compaction complete, saved ~{saved} tokens',
    compactErrConfig: 'Cannot compact: API configuration missing',
    compactErrFailed: 'Compaction failed, please try again later',
    compactErrEmpty: 'the model returned no summary',
    compactErrHttp: 'API error HTTP {status}',
    compactErrTimeout: 'request timed out',
    autoCompactedToast: 'Context is near its limit; auto-compacted (est. {saved} tokens saved)',
    undoTitle: 'Undo Compaction',
    undoMessage: 'After undo, sending will include the full history again. Undo?',
    undoOk: 'Undo',
    undoDone: 'Compaction undone',
    dividerText: '⬆ {count} messages above compacted into a summary',
    dividerView: 'View',
    dividerUndo: 'Undo',
    popupTitle: 'Context Usage Details',
    rowSystem: 'System prompt',
    rowTools: 'Tool definitions',
    rowHistory: 'History messages',
    rowInput: 'Current input',
    historyMeta: 'Selected {selected} / {total} total',
    historyTrimmed: '{count} messages trimmed for budget (replaced by rule summary)',
    sentEstimate: 'Estimated actual send: {tokens} tokens (trimmed + rule summary)',
    refInfo: 'Output reserve {output} · Safety margin {safety} (not counted above)',
    memoryLabel: 'Memory setting',
    memoryAll: 'Carry all history',
    memoryLimited: 'Carry latest {n} messages',
    memoryOff: 'No history (current message only)',
    compactionActive: '{count} messages compacted · summary ~{tokens} tokens',
    compactionInvalidHint: 'Compaction point is stale (its message was deleted); this send ignores the compaction',
    removeInvalid: 'Remove stale compaction record',
    btnCompact: 'Compact Context',
    btnCompactAgain: 'Compact Again',
    btnUndoCompact: 'Undo Compaction',
    undoExpiredToast: 'New messages have been sent; compaction can no longer be undone (you can compact again)',
    summaryTitle: 'Context Summary ({count} messages compacted)',
    summaryTabPreview: 'Preview',
    summaryTabSource: 'Source',
  },
});

const DEBOUNCE_MS = 300;

// system prompt 缓存（含 agent 服务网络查询，不能在防抖计算里直调）
let systemPromptCache = '';
// 有效 MCP 工具列表缓存（发送/配置变化时刷新；用于估算工具定义 token）
let mcpToolsCache = [];
// 工具可见性相关标志缓存（mcpEnabled/skillsEnabled/pairedCount 等，刷新时更新）
let toolFlagsCache = null;
// 已选技能上下文 token 缓存（异步读取 SKILL.md 后更新）
let skillContextTokensCache = 0;
let skillContextSeq = 0;
let debounceTimer = null;

/** 有效 MCP 工具列表 + 工具可见性标志（与后台 getTools 的下发过滤尽量同源） */
async function getEffectiveMcpTools() {
  try {
    const stored = await chrome.storage.local.get([
      'mcpTools', 'mcpEnabled', 'skillsEnabled', 'enableImageInput', 'pairedAgents',
      'webSearchConfig', 'ragTools', 'ragToolsIntroduced',
    ]);
    const tools = stored.mcpTools || [];
    const closedSet = new Set(Array.isArray(state.mcpClosedServers) ? state.mcpClosedServers : []);
    const excludedSet = new Set(Array.isArray(state.activeAgentMcpExcludedServerIds) ? state.activeAgentMcpExcludedServerIds : []);
    const filtered = tools.filter(item => {
      const sid = item.serverId || 'unknown';
      return !closedSet.has(sid) && !excludedSet.has(sid);
    });
    const flags = {
      mcpEnabled: stored.mcpEnabled,
      skillsEnabled: stored.skillsEnabled,
      enableImageInput: stored.enableImageInput ?? state.enableImageInput,
      pairedCount: Array.isArray(stored.pairedAgents) ? stored.pairedAgents.length : 0,
      webSearchAvailable: isWebSearchAvailable(stored.webSearchConfig),
      ragTools: Array.isArray(stored.ragTools) ? stored.ragTools : [],
      ragToolsIntroduced: stored.ragToolsIntroduced === true,
      // 活跃代理连通性由侧边栏状态轮询维护
      agentConnected: state.agentPlatform?.connected === true,
    };
    return { tools: filtered, flags };
  } catch {
    return { tools: [], flags: null };
  }
}

/** 刷新已选技能的完整上下文 token 估算（异步读取 SKILL.md，失败静默置 0） */
async function refreshSkillContextTokens() {
  const seq = ++skillContextSeq;
  const targetSessionId = state.activeSessionId;
  let tokens = 0;
  try {
    const skills = Array.isArray(state.selectedSkills) ? state.selectedSkills : [];
    if (skills.length > 0) {
      const text = await getSkillContextText(skills);
      if (text) tokens = estimateTokens(text);
    }
  } catch {
    tokens = 0;
  }
  if (seq !== skillContextSeq || state.activeSessionId !== targetSessionId) return;
  skillContextTokensCache = tokens;
  scheduleContextUpdate();
}

/**
 * 估算“发送时才会拼进当前消息”的额外输入占用（引用/选中、网页、MCP、文件、图片）
 * 失败静默返回 0，绝不影响指示器/发送链路
 */
function estimateExtraInputTokens() {
  try {
    let tokens = 0;
    const quoted = typeof state.quotedContextText === 'string' ? state.quotedContextText.trim() : '';
    const selected = (!quoted && typeof state.selectedContextText === 'string') ? state.selectedContextText.trim() : '';
    if (quoted || selected) {
      try {
        const { compressed } = compressQuotedContext(quoted || selected);
        tokens += estimateTokens(compressed || '');
      } catch {
        tokens += estimateTokens(quoted || selected);
      }
    }
    const page = state.selectedPage;
    if (page) {
      tokens += estimateTokens(`[网页上下文]\n标题: ${page.title || ''}\nURL: ${page.url || ''}\ntabId: ${page.id ?? ''}\n`);
    }
    if (Array.isArray(state.selectedMcpServices) && state.selectedMcpServices.length > 0) {
      try {
        const ctx = getMcpContextText(state.selectedMcpServices);
        if (ctx) tokens += estimateTokens(ctx);
      } catch { /* ignore */ }
    }
    // 浏览器提取的文件：发送时截断到 50000 字符再附正文，这里同口径近似
    for (const file of (Array.isArray(state.attachedFiles) ? state.attachedFiles : [])) {
      if (!file || file.status !== 'done' || !file.text) continue;
      const text = file.text.length > 50000 ? file.text.substring(0, 50000) : file.text;
      tokens += estimateTokens(text);
    }
    // 已选技能注入的完整说明文本（异步读取后缓存）
    tokens += Math.max(0, Number(skillContextTokensCache) || 0);
    // 图片附件：按分辨率估算（不把 Base64 计入）
    const images = Array.isArray(state.attachedImages) ? state.attachedImages : [];
    if (images.length > 0 && state.enableImageInput !== false) {
      const parts = images.map(img => ({
        type: 'image_url',
        image_url: { url: '', width: img?.width, height: img?.height },
      }));
      tokens += estimateMessagesTokens([{ role: 'user', content: parts }]);
    }
    return tokens;
  } catch {
    return 0;
  }
}

/** 估算当前会话实际会下发的工具定义 token（失败回退旧口径） */
function estimateCurrentToolTokens() {
  try {
    return estimateActiveToolsTokens({
      useTools: !!state.useTools,
      enabledTools: state.enabledTools,
      activeAgentToolIds: state.activeAgentToolIds,
      activeAgentSkillIds: state.activeAgentSkillIds,
      mcpTools: mcpToolsCache,
      closedServerIds: state.mcpClosedServers,
      excludedServerIds: state.activeAgentMcpExcludedServerIds,
      flags: toolFlagsCache,
    });
  } catch {
    return ((state.useTools ? (state.enabledTools?.length || 0) : 0) + mcpToolsCache.length) * 200;
  }
}

/** 计算当前占用（指示器与详情弹窗共用） */
export function computeCurrentUsage() {
  const inputEl = document.getElementById('userInput');
  const inputText = inputEl?.value || '';
  const toolTokens = estimateCurrentToolTokens();
  const extraInputTokens = estimateExtraInputTokens();
  const usage = computeContextUsage({
    model: state.currentModel,
    customModelMap: state.customModelMap,
    systemPromptText: systemPromptCache,
    toolCount: (state.useTools ? state.enabledTools.length : 0) + mcpToolsCache.length,
    toolTokens,
    history: state.messageHistory,
    inputText,
    extraInputTokens,
    maxMemoryMessages: state.chatConfig?.maxMemoryMessages ?? null,
    compaction: state.activeCompaction,
    isolateChat: state.isolateChat,
    includeExecutionEvidence: state.chatConfig?.executionEvidenceEnabled !== false,
  });
  return { usage, inputText };
}

/** 展示用百分比：有占用时最小 1%、封顶 100%（避免 0%/101% 这类反直觉显示）；内部 ratio 仍保留真实值用于压缩触发 */
function toDisplayPercent(ratio) {
  const value = Number(ratio);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(100, Math.max(1, Math.round(value * 100)));
}

function renderIndicator(usage) {
  const el = document.getElementById('contextUsageIndicator');
  if (!el) return;
  el._lastUsage = usage;
  el.dataset.level = usage.level;
  const percent = toDisplayPercent(usage.ratio);
  const percentEl = el.querySelector('.context-usage-percent');
  if (percentEl) percentEl.textContent = `${percent}%`;
  el.style.setProperty('--usage-ratio', String(Math.min(Math.max(usage.ratio, 0), 1)));
  el.title = t('contextUsage.indicatorTitle', {
    percent,
    used: formatTokenCount(usage.usedTokens),
    total: formatTokenCount(usage.contextWindow),
  });
}

/** 立即重算并渲染；返回 usage 供调用方使用 */
export function updateContextIndicator() {
  try {
    const { usage } = computeCurrentUsage();
    renderIndicator(usage);
    syncCompactionDividerActions();
    return usage;
  } catch (err) {
    logger.warn('[ContextIndicator] update failed:', err?.message);
    return null;
  }
}

/** 防抖重算（输入框打字等高频场景） */
export function scheduleContextUpdate() {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => updateContextIndicator(), DEBOUNCE_MS);
}

/**
 * 刷新缓存（system prompt 文本 + 有效 MCP 工具数）后重算
 * @param {string|null} [sessionId] 目标会话（目录切换/会话切换/代理切换后必须重算，
 *   因为 system prompt 里的工作目录按会话解析）
 */
export async function refreshContextCaches(sessionId = null) {
  const targetSessionId = sessionId !== null ? sessionId : state.activeSessionId;
  // 结果先落到局部变量，校验会话之后才写缓存：这两个缓存是模块级共享的，
  // 只跳过 updateContextIndicator 不够 —— 旧会话的提示词一旦写进去，
  // 下一次 computeCurrentUsage 就会按上一个会话的工作目录算占用。
  let nextSystemPrompt = null;
  try {
    const agent = await getCurrentAgentPrompt();
    nextSystemPrompt = await getSystemPrompt(agent, { sessionId: targetSessionId });
  } catch (err) {
    logger.warn('[ContextIndicator] refresh system prompt failed:', err?.message);
  }
  let nextMcpTools = { tools: [], flags: null };
  try {
    nextMcpTools = await getEffectiveMcpTools();
  } catch {
    nextMcpTools = { tools: [], flags: null };
  }
  // 刷新期间用户已切走：本次结果属于上一个会话，连同缓存一起丢弃
  // （切过去时会有新一轮刷新，跳过是安全的）
  if (state.activeSessionId !== targetSessionId) return;
  if (nextSystemPrompt !== null) systemPromptCache = nextSystemPrompt;
  mcpToolsCache = Array.isArray(nextMcpTools?.tools) ? nextMcpTools.tools : [];
  toolFlagsCache = nextMcpTools?.flags || null;
  updateContextIndicator();
  // 技能上下文异步刷新完成后会再次触发重算
  refreshSkillContextTokens();
}

export function initContextIndicator() {
  const el = document.getElementById('contextUsageIndicator');
  if (!el) return;

  // 点击指示器：打开/关闭详情弹窗
  el.addEventListener('click', () => showContextUsagePopup());

  // 输入变化：防抖重算（含当前输入 token）
  const inputEl = document.getElementById('userInput');
  inputEl?.addEventListener('input', scheduleContextUpdate);

  // 发送/接收完成：刷新缓存并重算（更新时机表：发送完成/接收完成）
  document.addEventListener('generating-state-changed', () => { refreshContextCaches(); });
  // 模型/助手切换：system prompt 与工具集可能变化
  document.addEventListener('agent-model-changed', () => { refreshContextCaches(); });
  // 会话切换：state.activeCompaction 已由 switchToSession 恢复；
  // 同时会话可能绑定了不同工作目录，system prompt 缓存必须重建。
  // 这条刷新要走 agent 探测（取 system prompt / MCP 工具数），排到首屏绘制之后再执行，
  // 避免和会话重建抢主线程；执行前校验会话没再变，防止旧会话的结果刷到新会话上。
  document.addEventListener('session-switched', (e) => {
    const targetSessionId = e?.detail?.sessionId || state.activeSessionId;
    runAfterPaint(() => {
      if (!targetSessionId || state.activeSessionId !== targetSessionId) return;
      refreshContextCaches(targetSessionId);
    });
  });
  // 会话级工作目录变更（切换/恢复默认/代理切换回落）：提示词里的目录变了
  document.addEventListener('session-workdir-changed', () => { refreshContextCaches(); });
  // 技能选择变化：仅需刷新技能上下文 token
  document.addEventListener('selected-skills-changed', () => { refreshSkillContextTokens(); });
  // 活跃代理连通性变化：影响 agent_*/knowledge_*/MCP 工具下发
  document.addEventListener('agent-connection-changed', () => { refreshContextCaches(); });
  // 工具/MCP 勾选变化：工具配置写的是助手独立 key（agentEnabledTools_*/agentMcpClosedServers_*），
  // storage 监听不会命中，由工具面板保存/精简后显式通知重算工具 token
  document.addEventListener('tools-config-changed', () => { refreshContextCaches(); });
  // 记忆开关 / 条数 / MCP / 工具变化
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes.chatMaxMemoryMessages || changes.isolateChat) {
      scheduleContextUpdate();
    }
    // 模型名/模型列表变化（Options 页改模型、切换厂商重建窗口映射）：上下文窗口随之改变，需重算
    // 用防抖等待 index.js 的 customModels 监听重建 state.customModelMap 完成
    if (changes.modelName || changes.customModels) {
      scheduleContextUpdate();
    }
    if (changes.isolateChat || changes.mcpTools || changes.mcpEnabled || changes.enabledTools || changes.enableTools
      || changes.skillsEnabled || changes.enableImageInput || changes.pairedAgents
      || changes.webSearchConfig || changes.ragTools || changes.ragToolsIntroduced) {
      refreshContextCaches();
    }
    // background 校准快照更新：同步到侧边栏估算器并重算
    if (changes[CALIBRATION_STORAGE_KEY]) {
      try { applyCalibrationSnapshot(changes[CALIBRATION_STORAGE_KEY].newValue); } catch { /* ignore */ }
      scheduleContextUpdate();
    }
  });

  // 首次加载持久化的校准快照（失败静默），拿到后重算一次
  Promise.resolve()
    .then(() => loadCalibrationSnapshots())
    .then(() => updateContextIndicator())
    .catch(() => {});

  refreshContextCaches();
}

// ==================== 手动压缩流程 ====================

/** 通用确认框（复用项目 modal 样式类） */
function showConfirmDialog({ title, message, okText }) {
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay show';
    overlay.style.zIndex = '10200';
    overlay.innerHTML = `
      <div class="modal-container">
        <div class="modal-title"></div>
        <div class="modal-message"></div>
        <div class="modal-actions">
          <button class="modal-btn cancel">${t('common.cancel')}</button>
        </div>
      </div>
    `;
    overlay.querySelector('.modal-title').textContent = title;
    overlay.querySelector('.modal-message').textContent = message;
    const actions = overlay.querySelector('.modal-actions');
    const okBtn = document.createElement('button');
    okBtn.className = 'modal-btn confirm';
    okBtn.textContent = okText;
    actions.appendChild(okBtn);
    document.body.appendChild(overlay);

    const cleanup = (result) => { overlay.remove(); resolve(result); };
    overlay.querySelector('.modal-btn.cancel').addEventListener('click', () => cleanup(false));
    okBtn.addEventListener('click', () => cleanup(true));
    overlay.addEventListener('click', (e) => { if (e.target === overlay) cleanup(false); });
  });
}

/** 压缩进行中的模态加载框（不可关闭；流程结束后由调用方 close） */
function showCompactingModal() {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay show context-usage-compacting-overlay';
  overlay.style.zIndex = '10200';
  overlay.innerHTML = `
    <div class="modal-container context-usage-compacting-modal">
      <div class="context-usage-compacting-spinner"></div>
      <div class="modal-title"></div>
      <div class="modal-message"></div>
    </div>
  `;
  overlay.querySelector('.modal-title').textContent = t('contextUsage.compactingTitle');
  overlay.querySelector('.modal-message').textContent = t('contextUsage.compactingHint');
  document.body.appendChild(overlay);
  return { close: () => overlay.remove() };
}

/**
 * 将 background 返回的压缩错误码映射为可读原因，用于在失败 toast 上直接暴露真实根因
 * （偶发失败仅凭通用提示无法区分超时/空摘要/HTTP/解析异常，这里把差异带到界面）。
 * http_x 后缀可能携带网关响应正文（body），尝试从中提取 error.message 一并展示。
 * @param {string} [error]
 * @returns {string}
 */
function compactErrorDetail(error) {
  const e = String(error || '');
  if (e === 'empty_summary') return t('contextUsage.compactErrEmpty');
  // chat-client SSE 空闲超时（headers 后卡流）：按超时口径展示，不透出原始错误码
  if (e.includes('CHAT_STREAM_IDLE_TIMEOUT')) return t('contextUsage.compactErrTimeout');
  if (e.startsWith('http_')) {
    const rest = e.slice(5); // "400: {body...}" 或 "400"
    const colon = rest.indexOf(':');
    const status = colon < 0 ? rest : rest.slice(0, colon);
    const base = t('contextUsage.compactErrHttp', { status });
    const body = colon < 0 ? '' : rest.slice(colon + 1).trim();
    if (!body) return base;
    // 后端正文是真实根因（如 stream_options 不匹配），解析 JSON 取 message，失败则截断原文
    let detail = body;
    try {
      const parsed = JSON.parse(body);
      detail = parsed?.error?.message || parsed?.message || body;
    } catch { /* 非 JSON 正文直接用原文 */ }
    return `${base}: ${String(detail).slice(0, 200)}`;
  }
  if (e.includes('超时') || /timeout/i.test(e)) return t('contextUsage.compactErrTimeout');
  return e;
}

/**
 * 执行一次上下文压缩：收集素材 → （可选）确认 → 调 background 生成摘要 → 持久化
 *
 * options.silent = true 时不弹确认框、不弹进行中模态，仅一条轻量 toast ——
 * 供发送链路的半自动压缩复用，与手动入口共用同一内核（避免两套流程漂移）。
 * @param {{ silent?: boolean, timeoutMs?: number, maxAttempts?: number }} [options]
 * @returns {Promise<{ success: boolean, reason?: string, savedTokens?: number }>}
 */
export async function runCompaction({ silent = false, timeoutMs, maxAttempts } = {}) {
  if (!state.isolateChat) {
    if (!silent) showToast(t('contextUsage.memoryOffToast'), 'warning');
    return { success: false, reason: 'memory_off' };
  }
  if (state.isGenerating) {
    if (!silent) showToast(t('contextUsage.generatingToast'), 'warning');
    return { success: false, reason: 'generating' };
  }
  const history = state.messageHistory;
  if (!history.length) {
    if (!silent) showToast(t('contextUsage.nothingToCompactToast'), 'warning');
    return { success: false, reason: 'nothing_to_compact' };
  }

  const old = state.activeCompaction;
  // 锚点依赖 messageId：老数据/后台兜底写入的消息可能没 id，先补齐再组素材，
  // 否则锚点落空会让压缩记录一保存就判「压缩点已失效」
  for (const m of history) {
    if (!m.messageId) m.messageId = generateMessageId();
  }
  // 压缩请求本身也要塞进当前模型的上下文：窗口 - 摘要输出预留 - 安全余量 - 指令块，
  // 超出预算时只压最旧的一段连续前缀，更新的消息继续原样下发（不会被无声丢掉）
  const contextWindow = getContextWindow(state.currentModel, 0, state.customModelMap);
  const materialBudgetTokens = Math.max(contextWindow - COMPACTION_OUTPUT_TOKENS - 2000 - 600, 2000);
  const { material, includedCount, hasOldSummary, budgetTrimmed, coveredCount } = assembleCompactionMaterial(history, {
    maxMemoryMessages: state.chatConfig?.maxMemoryMessages ?? null,
    compaction: old,
    materialBudgetTokens,
    includeExecutionEvidence: state.chatConfig?.executionEvidenceEnabled !== false,
  });
  if (budgetTrimmed > 0) {
    logger.debug(`[ContextIndicator] material capped by model window: compacting oldest ${coveredCount}/${coveredCount + budgetTrimmed} messages (budget ${materialBudgetTokens} tokens)`);
  }
  if (includedCount === 0) {
    if (!silent) showToast(t('contextUsage.nothingToCompactToast'), 'warning');
    return { success: false, reason: 'nothing_to_compact' };
  }

  const materialTokens = estimateMessagesTokens(material.map(m => ({ role: m.role, content: m.content })));
  if (!silent) {
    const confirmed = await showConfirmDialog({
      title: t('contextUsage.confirmTitle'),
      message: t('contextUsage.confirmMessage', {
        count: includedCount,
        tokens: formatTokenCount(materialTokens),
        summaryHint: hasOldSummary ? t('contextUsage.confirmWithOldSummary') : '',
      }),
      okText: t('contextUsage.confirmOk'),
    });
    if (!confirmed) return { success: false, reason: 'cancelled' };
  }

  // 进行中模态：请求期间遮挡界面、防止误操作（完成/失败后自动关闭）；静默模式不弹窗
  const loadingModal = silent ? null : showCompactingModal();
  try {
    const resp = await chrome.runtime.sendMessage({
      type: 'COMPACT_CONTEXT_SUMMARY',
      material,
      model: state.currentModel,
      sessionId: state.activeSessionId,
      // 摘要沉淀长期记忆的去重锚点：memoryId 为空则由 background 首次 add 后回填
      persistSummaryToMemory: state.chatConfig?.persistSummaryToMemory !== false,
      compressedCount: (old?.compressedCount || 0) + includedCount,
      revision: (old?.revision || 0) + 1,
      memoryId: old?.memoryId || null,
      // 自动压缩时的短超时/单次尝试：超时直接放行发送
      ...(Number.isFinite(timeoutMs) && timeoutMs > 0 ? { timeoutMs } : {}),
      ...(Number.isFinite(maxAttempts) && maxAttempts > 0 ? { maxAttempts } : {}),
    });
    if (!resp?.success || !resp.summary) {
      if (!silent) {
        if (resp?.error === 'config_missing') {
          showToast(t('contextUsage.compactErrConfig'), 'error');
        } else {
          const detail = compactErrorDetail(resp?.error);
          showToast(`${t('contextUsage.compactErrFailed')}${detail ? `（${detail}）` : ''}`, 'error');
        }
      }
      return { success: false, reason: resp?.error || 'failed' };
    }

    // 压缩点 = 摘要真正覆盖到的最后一条消息。
    // 后台在超限重试时可能只压了素材里更靠前的一段，锚点必须跟着回退，
    // 否则没被摘要覆盖的消息会被锚点挡在发送之外（等于静默丢上下文）。
    const summaryOffset = hasOldSummary ? 1 : 0;
    const materialMsgs = material.slice(summaryOffset);
    const requested = Number.isFinite(resp.coveredMessageCount) ? resp.coveredMessageCount : materialMsgs.length;
    const covered = Math.min(Math.max(requested, 1), materialMsgs.length);
    const anchorMsg = materialMsgs[covered - 1];
    const anchorId = anchorMsg?.messageId || history[history.length - 1]?.messageId;
    const summaryTokens = estimateTokens(resp.summary);
    state.activeCompaction = {
      summary: resp.summary,
      upToMessageId: anchorId,
      compressedCount: (old?.compressedCount || 0) + covered,
      summaryTokens,
      savedTokens: Math.max(materialTokens - summaryTokens, 0),
      model: state.currentModel,
      createdAt: Date.now(),
      revision: (old?.revision || 0) + 1,
      // 长期记忆去重锚点：background 首次沉淀返回 memoryId，后续 revision 走 update
      memoryId: resp.memoryId || old?.memoryId || null,
    };

    await saveCurrentSession();
    renderCompactionDivider();
    updateContextIndicator();
    // 自动压缩成功也清零退避，避免手动/自动两套状态互相遗漏
    resetAutoCompactionBackoff();
    if (silent) {
      showToast(t('contextUsage.autoCompactedToast', { saved: formatTokenCount(state.activeCompaction.savedTokens) }), 'info');
    } else {
      showToast(t('contextUsage.compactDone', { saved: formatTokenCount(state.activeCompaction.savedTokens) }), 'success');
    }
    return { success: true, savedTokens: state.activeCompaction.savedTokens };
  } catch (err) {
    logger.warn('[ContextIndicator] compaction failed:', err?.message);
    if (!silent) {
      const detail = compactErrorDetail(err?.message);
      showToast(`${t('contextUsage.compactErrFailed')}${detail ? `（${detail}）` : ''}`, 'error');
    }
    return { success: false, reason: 'exception' };
  } finally {
    loadingModal?.close();
  }
}

/** 入口：手动压缩（保留原语义：确认框 + 进行中模态） */
export async function triggerCompaction() {
  await runCompaction({ silent: false });
}
/** 压缩点之后是否已有新消息（有则撤销窗口关闭；压缩点失效时返回 false） */
function hasNewMessagesAfterCompaction() {
  const c = state.activeCompaction;
  if (!c?.upToMessageId) return false;
  const history = state.messageHistory || [];
  const idx = history.findIndex(m => m.messageId === c.upToMessageId);
  return idx >= 0 && idx < history.length - 1;
}

/** 撤销压缩（分隔条按钮：含确认；弹窗/详情按钮：skipConfirm=true） */
export async function undoCompaction(skipConfirm = false) {
  if (!state.activeCompaction) return;
  if (hasNewMessagesAfterCompaction()) {
    showToast(t('contextUsage.undoExpiredToast'), 'warning');
    return;
  }
  if (!skipConfirm) {
    const ok = await showConfirmDialog({
      title: t('contextUsage.undoTitle'),
      message: t('contextUsage.undoMessage'),
      okText: t('contextUsage.undoOk'),
    });
    if (!ok) return;
  }
  state.activeCompaction = null;
  await saveCurrentSession();
  removeCompactionDivider();
  updateContextIndicator();
  showToast(t('contextUsage.undoDone'), 'success');
}

/** 移除分隔条 */
export function removeCompactionDivider() {
  document.querySelectorAll('.compaction-divider').forEach(el => el.remove());
}

/** 同步分隔条撤销按钮显隐（撤销窗口关闭后隐藏；随 updateContextIndicator 在发送/接收完成后自动调用） */
function syncCompactionDividerActions() {
  const expired = hasNewMessagesAfterCompaction();
  document.querySelectorAll('.compaction-divider [data-action="undo"]').forEach(btn => {
    btn.style.display = expired ? 'none' : '';
  });
}

/** 渲染分隔条（恢复渲染后调用；找不到锚点/无压缩时静默跳过） */
export function renderCompactionDivider() {
  removeCompactionDivider();
  const compaction = state.activeCompaction;
  if (!compaction?.upToMessageId) return;
  const container = document.getElementById('chatContainer');
  if (!container) return;
  const anchor = container.querySelector(`[data-message-id="${CSS.escape(compaction.upToMessageId)}"]`);
  if (!anchor) return;

  const divider = document.createElement('div');
  divider.className = 'compaction-divider';
  // 撤销窗口：发送新消息后不再渲染撤销按钮（只留"查看"；再次压缩会重建分隔条）
  const canUndo = !hasNewMessagesAfterCompaction();
  divider.innerHTML = `
    <span class="compaction-divider-text">${t('contextUsage.dividerText', { count: compaction.compressedCount })}</span>
    <button class="compaction-divider-btn" data-action="view">${t('contextUsage.dividerView')}</button>
    ${canUndo ? `<button class="compaction-divider-btn" data-action="undo">${t('contextUsage.dividerUndo')}</button>` : ''}
  `;
  divider.querySelector('[data-action="view"]').addEventListener('click', () => showCompactionSummaryPopup(compaction));
  divider.querySelector('[data-action="undo"]')?.addEventListener('click', () => undoCompaction());
  anchor.after(divider);
}

// ==================== 详情弹窗 ====================

let popupDocClickHandler = null;

export function closeContextUsagePopup() {
  document.querySelectorAll('.context-usage-popup').forEach(el => el.remove());
  const el = document.getElementById('contextUsageIndicator');
  if (el) el._ctxPopupOpen = false;
  if (popupDocClickHandler) {
    document.removeEventListener('click', popupDocClickHandler);
    popupDocClickHandler = null;
  }
}

export function showContextUsagePopup() {
  const anchorEl = document.getElementById('contextUsageIndicator');
  if (!anchorEl) return;
  if (anchorEl._ctxPopupOpen) { closeContextUsagePopup(); return; }
  closeContextUsagePopup();
  anchorEl._ctxPopupOpen = true;

  const { usage } = computeCurrentUsage();
  const b = usage.breakdown;
  const percent = toDisplayPercent(usage.ratio);

  // 记忆状态
  let memoryText;
  if (!state.isolateChat) memoryText = t('contextUsage.memoryOff');
  else if (state.chatConfig?.maxMemoryMessages > 0) memoryText = t('contextUsage.memoryLimited', { n: state.chatConfig.maxMemoryMessages });
  else memoryText = t('contextUsage.memoryAll');

  // 压缩状态区
  const compaction = state.activeCompaction;
  let compactionSection;
  if (compaction && b.compactionApplied) {
    // 撤销窗口：发送新消息后只显示"再次压缩"（旧摘要+新消息合并更新）；未发送时显示"撤销"
    compactionSection = `
      <div class="context-usage-compaction">
        <div class="context-usage-dim">${t('contextUsage.compactionActive', { count: compaction.compressedCount, tokens: formatTokenCount(compaction.summaryTokens) })}</div>
        ${hasNewMessagesAfterCompaction()
          ? `<button class="context-usage-btn primary" data-action="compact">${t('contextUsage.btnCompactAgain')}</button>`
          : `<button class="context-usage-btn danger-ghost" data-action="undo">${t('contextUsage.btnUndoCompact')}</button>`}
      </div>`;
  } else if (b.compactionInvalid) {
    compactionSection = `
      <div class="context-usage-compaction">
        <div class="context-usage-warn">${t('contextUsage.compactionInvalidHint')}</div>
        <button class="context-usage-btn danger-ghost" data-action="remove-invalid">${t('contextUsage.removeInvalid')}</button>
      </div>`;
  } else {
    compactionSection = `
      <div class="context-usage-compaction">
        <button class="context-usage-btn primary" data-action="compact">${t('contextUsage.btnCompact')}</button>
      </div>`;
  }

  const historyMeta = t('contextUsage.historyMeta', { selected: b.selectedCount, total: b.totalCount });
  const trimmedLine = b.trimmedCount > 0
    ? `<div class="context-usage-dim">${t('contextUsage.historyTrimmed', { count: b.trimmedCount })}</div>`
      + (typeof usage.sentTokens === 'number'
        ? `<div class="context-usage-dim">${t('contextUsage.sentEstimate', { tokens: formatTokenFull(usage.sentTokens) })}</div>`
        : '')
    : '';

  const popup = document.createElement('div');
  popup.className = 'context-usage-popup';
  popup.dataset.level = usage.level;
  popup.innerHTML = `
    <div class="context-usage-popup-header">
      <span class="context-usage-popup-title">${t('contextUsage.popupTitle')}</span>
      <button class="context-usage-popup-close" aria-label="${t('common.close')}">×</button>
    </div>
    <div class="context-usage-popup-body">
      <div class="context-usage-total">
        <span class="context-usage-total-percent">${percent}%</span>
        <span class="context-usage-total-detail">${formatTokenFull(usage.usedTokens)} / ${formatTokenFull(usage.contextWindow)}</span>
      </div>
      <div class="context-usage-bar"><div class="context-usage-bar-fill" style="width:${Math.min(percent, 100)}%"></div></div>
      <div class="context-usage-section">
        <div class="context-usage-row"><span>${t('contextUsage.rowSystem')}</span><span>${formatTokenFull(b.system)}</span></div>
        <div class="context-usage-row"><span>${t('contextUsage.rowTools')}</span><span>${formatTokenFull(b.tools)}</span></div>
        <div class="context-usage-row"><span>${t('contextUsage.rowHistory')}</span><span>${formatTokenFull(b.history)}</span></div>
        <div class="context-usage-dim">${historyMeta}</div>
        ${trimmedLine}
        <div class="context-usage-row"><span>${t('contextUsage.rowInput')}</span><span>${formatTokenFull(b.input)}</span></div>
      </div>
      <div class="context-usage-section context-usage-dim">${t('contextUsage.refInfo', { output: formatTokenFull(b.outputReserve), safety: formatTokenFull(b.safetyMargin) })}</div>
      <div class="context-usage-section">
        <div class="context-usage-row"><span>${t('contextUsage.memoryLabel')}</span><span>${memoryText}</span></div>
      </div>
      ${compactionSection}
    </div>
  `;

  document.body.appendChild(popup);

  // 定位：指示器上方左对齐（fixed 定位，参照 token-detail-popup 模式）
  const rect = anchorEl.getBoundingClientRect();
  popup.style.left = `${Math.max(rect.left, 8)}px`;
  popup.style.bottom = `${window.innerHeight - rect.top + 6}px`;

  // 事件绑定
  popup.querySelector('.context-usage-popup-close').addEventListener('click', () => closeContextUsagePopup());
  popup.querySelector('[data-action="compact"]')?.addEventListener('click', () => { closeContextUsagePopup(); triggerCompaction(); });
  popup.querySelector('[data-action="undo"]')?.addEventListener('click', () => { closeContextUsagePopup(); undoCompaction(true); });
  popup.querySelector('[data-action="remove-invalid"]')?.addEventListener('click', async () => {
    closeContextUsagePopup();
    state.activeCompaction = null;
    await saveCurrentSession();
    removeCompactionDivider();
    updateContextIndicator();
  });

  // 点击外部关闭
  popupDocClickHandler = (e) => {
    if (e.target.closest('.context-usage-popup, #contextUsageIndicator')) return;
    closeContextUsagePopup();
  };
  setTimeout(() => document.addEventListener('click', popupDocClickHandler), 0);
}

/** 分隔条"查看"：展示当前摘要全文（预览/源码双模式；宽度随侧边栏自适应） */
export function showCompactionSummaryPopup(compaction = state.activeCompaction) {
  if (!compaction?.summary) return;
  const overlay = document.createElement('div');
  // modal-overlay 基础样式 display:none，必须附带 show 类才会显示（项目统一约定）
  overlay.className = 'modal-overlay show';
  overlay.style.zIndex = '10200';
  overlay.innerHTML = `
    <div class="modal-container context-usage-summary-modal">
      <button type="button" class="context-usage-summary-close" title="${t('common.close')}">×</button>
      <div class="modal-title">${t('contextUsage.summaryTitle', { count: compaction.compressedCount })}
      </div>
      <div class="context-usage-summary-tabs">
        <button class="context-usage-summary-tab active" data-mode="preview">${t('contextUsage.summaryTabPreview')}</button>
        <button class="context-usage-summary-tab" data-mode="source">${t('contextUsage.summaryTabSource')}</button>
      </div>
      <div class="context-usage-summary-body"></div>
    </div>
  `;
  document.body.appendChild(overlay);

  const bodyEl = overlay.querySelector('.context-usage-summary-body');
  const tabs = overlay.querySelectorAll('.context-usage-summary-tab');

  /** 视图切换：预览 = Markdown 渲染（复用消息区渲染管线），源码 = 原文（等宽字体） */
  const setMode = (mode) => {
    tabs.forEach((tab) => tab.classList.toggle('active', tab.dataset.mode === mode));
    if (mode === 'preview') {
      bodyEl.classList.add('markdown-body');
      bodyEl.innerHTML = formatMarkdown(compaction.summary);
      addCodeCopyButtons(); // 摘要中如有代码块，复制按钮随渲染即时绑定
    } else {
      bodyEl.classList.remove('markdown-body');
      bodyEl.textContent = compaction.summary;
    }
  };
  tabs.forEach((tab) => tab.addEventListener('click', () => setMode(tab.dataset.mode)));
  setMode('preview');

  overlay.querySelector('.context-usage-summary-close').addEventListener('click', () => overlay.remove());
  overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
}
