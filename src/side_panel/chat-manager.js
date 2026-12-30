// chat-manager.js - 聊天管理模块
// 从 index.js 提取的聊天相关函数

import state from './state.js';
import { showClarifyDialog, handleClarifyTimeout, handleClarifyExtended } from './clarify-dialog.js';
import { showConfirmDialog, dismissConfirmDialog } from './confirm-dialog.js';
import { showToast, adjustInputHeight, getSystemPrompt, getApiParams, ensureChatConfigLoaded, copyToClipboard, escapeHtml, escapeAttr, formatDuration, formatTokenCount, aggregateTokenUsage, showTokenPopup, getReactConfig, formatChatTime, formatChatTimeFull } from './utils.js';
import { getCurrentAgentPrompt, getCurrentAgentToolIds } from './agent-manager.js';
import { getAgent } from './agent-store.js';
import { normalizeTurnOverrides, snapshotTurnOverrides, consumeTurnOverrides, clearTurnOverrideAgent, clearTurnOverrideModel, appendTurnOverrideTags } from './turn-override.js';
import { getState as getModelProfilesState, resolveAgentProviderFromState, requiresReasoningContentHistory, attachReasoningContentToHistory } from '../shared/model-profiles.js';
import { addToInputHistory } from './input-history.js';
import { formatMessageContent, addCodeCopyButtons, renderMessageMermaid, renderMermaidCharts, addTableToolbarEvents, applyFilePathLinks, createFileLinkContext, bindFileLinkDelegate, stripArtifactMarkers } from './markdown-render.js';
import { loadSessions, saveCurrentSession, createSession, archiveCurrentSession, appendMessageToSession, importSessions, markSessionCompleted, persistSessionState, hydrateSessionWorkdir } from './session-manager.js';
import { renderSessionTabs, handleDuplicateSession } from './session-manager-ui.js';
import { restoreChatScroll } from './scroll-memory.js';
import { ICON_COPY_16, ICON_IMAGE_24, ICON_CLOCK_24, ICON_QUOTE_1024, ICON_EXPORT_1024, ICON_WORD_1024, ICON_PDF_1024, ICON_DROPDOWN_ARROW } from './icons.js';
import { loadAndShowPrototype } from './ui-prototype.js';
import { estimateTokens, estimateMessagesTokens, assessContextPressure, getContextWindow, trimMessagesByBudget, compressQuotedContext, pickApiFields } from '../shared/token-counter.js';
import { selectHistoryForSend, applyCompactionInjection, normalizeCompaction } from '../shared/context-usage.js';
import { renderCompactionDivider, runCompaction, computeCurrentUsage, updateContextIndicator } from './context-indicator.js';
import { runAutoCompactionBeforeSend } from './auto-compaction.js';
import { playCompletionFeedback, playFailureFeedback } from './completion-feedback.js';
import { markSessionHostTab, getPanelWindowId, setSessionHostTab } from './panel-context.js';
import { notifyGenerationEnded, notifyAssistantAnswerCompleted } from './generation-lifecycle.js';
import { enqueueFromInput, resolveDefaultPrompt, hasUnreadyFiles } from './queue-runner.js';
import { prepareGoalForSend, summarizeGoalAttachments } from './goal-panel.js';
import { abortVoiceInput } from './voice-input.js';

// 从提取的子模块导入
import { renderExecutionTimeline, renderExecutionLogForPanel, updateRealtimeExecutionLogPanel, showRealtimeExecutionLogPanel, toggleRealtimeExecutionLog, updateExecutionStatus, getToolCallPreview, mergeLogEntry } from './execution-log-render.js';
import { showExportDialog, hideExportDialog, performExport, initExportDialogEvents, triggerImportDialog, handleImportFile } from './export-import.js';
import { openImagePreview, initImagePreviewOverlay, compressAndAttachImage, renderImagePreviewsFromChat, buildUserContent, stripImagesFromContent } from './image-preview.js';
import { buildFileContentText, getFileIcon, formatFileSize, renderFilePreviews } from './file-extract.js';
import { saveDocImageSnapshot, buildChatImageHint, stripChatImageHint } from './doc-images.js';
import { getSkillContextText, clearSkillSelection, getMcpContextText, clearMcpService, renderSkillIndicator, renderMcpIndicator, refreshSkillPickedState, refreshMcpPickedState } from './skill-selector.js';
import { addBookmark, removeBookmark, isBookmarked } from './bookmark-manager.js';
import { updateBookmarkBtnState } from './bookmark-panel.js';
import { extractArtifactsFromExecutionLog, buildArtifactsForMessage, parseDeclaredArtifactsFromText, mergeDeclaredArtifacts, showArtifactsModal, preFilterDeletedArtifacts, validateArtifactsAsync } from './artifacts-manager.js';
import { clearPageSelection } from './page-selector.js';
import { clearKnowledgeRefs, renderKnowledgeIndicator, fetchKnowledgeCollections, refreshKnowledgePickedState } from './agent-at-selector.js';
import { deleteMessageFromSession } from '../storage/db.js';
import logger from '../shared/logger.js';
import { t, registerTranslations } from '../shared/i18n.js';
import { createFullscreenButton } from './message-fullscreen.js';
import { createSpeakButton, resetSpeakButton } from './message-speech.js';
import {
  writeMessageDatasetAttrs,
  attachMessageRecord,
  hydrateMessageDatasets,
  stripHeavyDatasetAttrsFromHtml,
  capturePersistedMessageHtml,
  getMessageExecutionLog,
  getMessageRawContent,
  getMessageTextContent,
} from './message-dataset.js';
import { decodeSecret } from '../shared/secret.js';
import { buildSelectedContextPreview, splitSelectedContextText, SELECTED_CONTEXT_SEPARATOR } from '../shared/selected-context.js';
import { isModelConfigured } from './onboarding-core.js';

// 从拆分子模块导入复制与导出相关函数
import { copyMessage, copyAssistantMessage, quoteAndAsk, setQuoteContextInjector } from './chat-copy.js';
// 导出函数改为按需加载：chat-export.js 顶层静态引着 docx（MB 级），
// 在这里静态 import 会把 docx 一并拖进 side_panel 首屏 chunk（PERF-05）
// 执行日志面板与反思信息面板渲染函数已拆分到 chat-panels.js
import { showReflectionInfo, showExecutionLog } from './chat-panels.js';
// 任务恢复相关函数已拆分到 chat-resume.js
import {
  showResumeDialog,
  _clearResumableFlagsForSession,
  _verifyCheckpointAndHideButton,
  _checkForAbandonedCheckpoint,
  _mountResumeButton,
  resumeTask
} from './chat-resume.js';
// 重导出 _checkForAbandonedCheckpoint 保持对外接口不变（index.js 仍从本模块导入）
export { _checkForAbandonedCheckpoint };

// 流式输出相关函数已拆分到 chat-streaming.js
import {
  addStreamingMessage,
  reconnectStreamingElement,
  updateStreamingMessage,
  markStreamingRetrying,
  appendToolCallItems,
  beginThinkingRound,
  createCodeBlockHtml,
  appendToolResult,
  attachAgentStreamChunk,
  registerAgentStreamStore,
  createPreSelectCard,
  finalizeStreamingMessage,
  cancelStreamingTask,
  finalizeCancelledStream,
  createStreamingElementAccessor,
  deleteStreamingState,
  setStreamedContent,
  getPendingPreselectLog,
  setPendingPreselectLog,
  setThinkingStartTime,
  setProcessStartTime,
  setReasoningContent,
  bindProcessHeaderClick,
  notifyNonStreamContentArrived,
  autoScrollToBottom,
  scrollStreamingToBottom,
  renderStreamingContentFull,
  thinkingContentHasContent,
  repairEmptyThinkingDurations,
  normalizeToolCallGroups,
  bindToolGroupHeaders,
  refreshToolGroupHeaders,
} from './chat-streaming.js';
// 重导出保持对外接口不变（其他模块可能通过 chat-manager 导入）
export { reconnectStreamingElement, cancelStreamingTask };
// chat-streaming.js 需要使用本模块的 extractTextContent / showCommandTerminateDialog
export { extractTextContent, showCommandTerminateDialog };

// 注入 setQuoteContext 实现到 chat-copy.js，打破循环依赖
setQuoteContextInjector(setQuoteContext);

// 从提取的子模块重导出（保持对外接口不变）
export { showExportDialog, hideExportDialog, performExport, initExportDialogEvents, triggerImportDialog, handleImportFile };
export { openImagePreview, initImagePreviewOverlay, compressAndAttachImage, renderImagePreviewsFromChat, buildUserContent, stripImagesFromContent };

registerTranslations('zh', {
  chatMsg: {
    searchPrompt: '搜索一下',
    exportWord: '导出 Word',
    exportPdf: '导出 PDF',
    exportImage: '导出图片',
    exportMarkdown: '导出 Markdown',
    executionLogTitle: '执行日志',
    revisedTag: '已修订',
    roundsTag: ' ({count}轮)',
    revisedSuffix: '（已修订）',
    scoreBadgeTitle: 'AI 质量评估: {score}/10{rounds}{revised}\n点击查看评估详情',
    reflectionFailedTitle: '反思评估失败（点击查看执行日志）',
    reflectionFailedBadge: '⚠️ 反思失败',
    prototypeLocalOpened: '已在本地浏览器打开，点击可在面板内查看',
    prototypeView: '查看 UI 原型',
    bookmarkMessage: '收藏消息',
    unbookmarkMessage: '取消收藏',
    forkSession: '从此处分叉会话（仅复制到此条消息）',
    deleteMessageTitle: '删除消息',
    resumeTaskTitle: '从上次中断处继续执行任务',
    resumeTaskTitleBudget: '执行预算已用完（部分完成）：点击后可在新的预算下接着未完成的部分继续',
    resumeTaskBtn: '继续执行',
    clickToEnlarge: '点击查看大图',
    fileExtracting: ' 提取中...',
    fileFailed: ' 失败',
    fileExtractFailed: '提取失败',
    copyMessageTitle: '复制消息内容',
    editAndResend: '编辑后重新发送',
    thinking: '思考中...',
    stopTask: '停止任务',
    viewExecutionLog: '查看执行日志',
    preparing: '准备中...',
    emptyModelReply: '模型未返回任何内容。若你发送了图片，请确认所选模型支持视觉识别（图片识别需选择支持多模态视觉的模型），或更换模型后重试。',
    stopping: '停止中...',
    copyCode: '复制代码',
    aborting: '正在终止...',
    terminateCommandTitle: '终止命令执行',
    terminateCommandPrompt: '请选择终止方式：',
    terminateWaitTitle: '终止等待',
    terminateWaitDesc: '仅停止等待命令输出，后台进程继续运行。<br/>适用于挂起型服务（如 npm run dev）。',
    terminateCommandBtnTitle: '终止命令',
    terminateCommandBtnDesc: '直接终止后台命令进程，释放资源。',
    confirmDeleteMessage: '确认删除消息',
    deleteMessageWarning: '删除后消息将从对话历史中移除，且无法恢复。',
    confirmDelete: '确认删除',
    quotedContextLabel: '💬 已引用: {text}',
    selectedContextLabel: '📌 已选中: {text}',
    selectedContextMultiTitle: '📌 已选中({count})',
    removeSelectedContextItem: '移除这条选中内容',
    subtaskDone: '完成',
    subtaskFailed: '失败',
    subtaskPartial: '部分完成',
    subtaskFailReason: '中断原因：{error}',
    subtaskExecuting: '执行中...',
    subtaskPending: '待执行',
    subtaskDescLabel: '任务描述：',
    subtaskResultLabel: '产出摘要：',
    subtaskAllDone: '✓ 全部完成',
    subtaskReplaySkipped: '已跳过重放',
    subtaskReplaySkippedHint: '中断前已成功完成，本轮未重复执行，写操作不会二次生效',
    subtaskFilterEmpty: '当前过滤下无匹配节点',
    subtaskFilterHint: '点击按此状态过滤节点，再点取消',
    subtaskStatOtherHint: '已取消 / 未完成节点（用户拒绝确认、任务终止时仍在执行等），点击过滤',
    subtaskPartialFail: '✗ {success}/{total} 完成，{fail} 个节点失败',
    unknownNode: '未知',
    stopGeneration: '停止生成',
    toolResultTitle: '执行结果',
    reflectionInProgress: '质量评估中...',
    cannotGetMessageContent: '无法获取消息内容',
    editFailed: '编辑失败: {message}',
    errTaskStopped: '任务已被用户停止',
    errTaskReplaced: '任务已被新请求替代',
    errSwRestarted: '后台服务异常重启，API 调用已中断',
    errTimeout: '请求超时（{seconds}秒）',
    cancelBtn: '取消',
  },
});

registerTranslations('en', {
  chatMsg: {
    searchPrompt: 'Search',
    exportWord: 'Export Word',
    exportPdf: 'Export PDF',
    exportImage: 'Export Image',
    exportMarkdown: 'Export Markdown',
    executionLogTitle: 'Execution Log',
    revisedTag: 'Revised',
    roundsTag: ' ({count} rounds)',
    revisedSuffix: ' (Revised)',
    scoreBadgeTitle: 'AI Quality Assessment: {score}/10{rounds}{revised}\nClick to view assessment details',
    reflectionFailedTitle: 'Reflection assessment failed (click to view execution log)',
    reflectionFailedBadge: '⚠️ Reflection Failed',
    prototypeLocalOpened: 'Opened in local browser, click to view in panel',
    prototypeView: 'View UI Prototype',
    bookmarkMessage: 'Bookmark message',
    unbookmarkMessage: 'Remove bookmark',
    forkSession: 'Fork session from here (copy up to this message only)',
    deleteMessageTitle: 'Delete message',
    resumeTaskTitle: 'Resume task from last interruption',
    resumeTaskTitleBudget: 'Execution budget exhausted (partially complete): click to continue the unfinished parts with a fresh budget',
    resumeTaskBtn: 'Resume',
    clickToEnlarge: 'Click to view full size',
    fileExtracting: ' extracting...',
    fileFailed: ' failed',
    fileExtractFailed: 'Extraction failed',
    copyMessageTitle: 'Copy message content',
    editAndResend: 'Edit and resend',
    thinking: 'Thinking...',
    stopTask: 'Stop task',
    viewExecutionLog: 'View execution log',
    preparing: 'Preparing...',
    emptyModelReply: 'The model returned no content. If you sent an image, make sure the selected model supports vision (image recognition requires a multimodal vision model), or switch model and retry.',
    stopping: 'Stopping...',
    copyCode: 'Copy code',
    aborting: 'Aborting...',
    terminateCommandTitle: 'Terminate Command Execution',
    terminateCommandPrompt: 'Please select a termination method:',
    terminateWaitTitle: 'Stop Waiting',
    terminateWaitDesc: 'Only stop waiting for command output; the background process continues running.<br/>Suitable for hanging services (e.g. npm run dev).',
    terminateCommandBtnTitle: 'Terminate Command',
    terminateCommandBtnDesc: 'Directly terminate the background command process and release resources.',
    confirmDeleteMessage: 'Confirm Delete Message',
    deleteMessageWarning: 'After deletion, the message will be removed from the conversation history and cannot be recovered.',
    confirmDelete: 'Confirm Delete',
    quotedContextLabel: '💬 Quoted: {text}',
    selectedContextLabel: '📌 Selected: {text}',
    selectedContextMultiTitle: '📌 Selected ({count})',
    removeSelectedContextItem: 'Remove this selection',
    subtaskDone: 'Done',
    subtaskFailed: 'Failed',
    subtaskPartial: 'Partial',
    subtaskFailReason: 'Interrupted: {error}',
    subtaskExecuting: 'Executing...',
    subtaskPending: 'Pending',
    subtaskDescLabel: 'Description: ',
    subtaskResultLabel: 'Output summary: ',
    subtaskAllDone: '✓ All done',
    subtaskReplaySkipped: 'replay skipped',
    subtaskReplaySkippedHint: 'Already completed before the interruption; not re-run this round, so side effects do not apply twice',
    subtaskFilterEmpty: 'No nodes match this filter',
    subtaskFilterHint: 'Click to filter nodes by this status, click again to clear',
    subtaskStatOtherHint: 'Cancelled / unfinished nodes (denied confirmations, still running when the task ended). Click to filter',
    subtaskPartialFail: '✗ {success}/{total} done, {fail} nodes failed',
    unknownNode: 'Unknown',
    stopGeneration: 'Stop generation',
    toolResultTitle: 'Execution Result',
    reflectionInProgress: 'Assessing quality...',
    cannotGetMessageContent: 'Cannot get message content',
    editFailed: 'Edit failed: {message}',
    errTaskStopped: 'Task stopped by user',
    errTaskReplaced: 'Task replaced by new request',
    errSwRestarted: 'Background service restarted unexpectedly, API call interrupted',
    errTimeout: 'Request timeout ({seconds}s)',
    cancelBtn: 'Cancel',
  },
});

// ============================================================
// pendingCallApiSessionIds 持久化帮助函数
// 防止 Side Panel 重开后丢失后台任务状态
// ============================================================

const PENDING_SESSIONS_KEY = 'pendingCallApiSessions';

export function syncPendingSessionsToStorage() {
  chrome.storage.session.set({ [PENDING_SESSIONS_KEY]: [...state.pendingCallApiSessionIds] }).catch(() => {});
}

export async function restorePendingSessionsFromStorage() {
  try {
    const result = await chrome.storage.session.get([PENDING_SESSIONS_KEY]);
    if (result[PENDING_SESSIONS_KEY] && Array.isArray(result[PENDING_SESSIONS_KEY])) {
      state.pendingCallApiSessionIds = new Set(result[PENDING_SESSIONS_KEY]);
    }
  } catch (e) {
    // 忽略恢复错误
  }
}

// ============================================================
// 辅助函数（仅在模块内使用）
// ============================================================

function extractTextContent(content) {
  // 可能是数组格式（含图片时）
  if (Array.isArray(content)) {
    return content.filter(c => c.type === 'text').map(c => c.text).join('');
  }
  // 可能是 JSON 字符串格式的数组（从 dataset.rawContent 读取时）
  if (typeof content === 'string' && content.startsWith('[')) {
    try {
      const parsed = JSON.parse(content);
      if (Array.isArray(parsed)) {
        return parsed.filter(c => c.type === 'text').map(c => c.text).join('');
      }
    } catch (e) { /* not JSON, treat as plain text */ }
  }
  return content;
}

/** 提示条最右侧「关闭划词」按钮：仅当划词总开关开启时展示，手动挂载的临时选中不显示 */
export function syncSelectionDisableVisibility() {
  const disableBtn = document.getElementById('selectionDisable');
  if (!disableBtn) return;
  disableBtn.style.display = state.enableSelectionQuery ? '' : 'none';
}

export function setQuoteContext(content) {
  const textContent = extractTextContent(content);
  state.quotedContextText = textContent;
  const indicator = document.getElementById('selectionIndicator');
  const selectionText = document.getElementById('selectionText');
  const userInput = document.getElementById('userInput');
  
  if (indicator && selectionText && userInput) {
    let displayText;
    if (textContent.length > 100) {
      displayText = textContent.substring(0, 100) + '...';
    } else if (textContent.length > 50) {
      displayText = textContent.substring(0, 50) + '...';
    } else {
      displayText = textContent;
    }
    selectionText.textContent = t('chat.quotedPrefix', { text: displayText });
    selectionText.title = textContent;
    syncSelectionDisableVisibility();
    indicator.classList.remove('multi');
    indicator.classList.add('show');
  }
}
/**
 * 按 state 重绘「引用/选中」提示条。
 * 发送收尾用：引用与选中同时挂载时，本条消息只带走其中一份，另一份属于下一条消息。
 * 它既不能被清掉，也不能让提示条继续显示已经被本条消费掉的那份（整块跳过就是这种结果）。
 */
function bindSelectedChipRemove(button, index) {
  button.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const entries = splitSelectedContextText(state.selectedContextText);
    if (index < 0 || index >= entries.length) return;
    entries.splice(index, 1);
    state.selectedContextText = entries.join(SELECTED_CONTEXT_SEPARATOR);
    if (!state.selectedContextText && !state.quotedContextText) {
      clearSelectedContext();
      return;
    }
    // 仍有多条时保持展示选中内容，避免同时挂着引用时视觉跳走
    renderSelectionIndicator(entries.length ? 'selected' : 'quoted');
  });
}

export function refreshSelectionIndicatorFromState() {
  renderSelectionIndicator();
}

function renderSelectionIndicator(preferType = null) {
  const indicator = document.getElementById('selectionIndicator');
  const selectionText = document.getElementById('selectionText');
  if (!indicator || !selectionText) return;
  syncSelectionDisableVisibility();

  const quoted = (state.quotedContextText || '').trim();
  const selected = (state.selectedContextText || '').trim();
  const useQuoted = !!quoted && preferType !== 'selected';
  if (!useQuoted && !selected) {
    indicator.classList.remove('show', 'multi');
    selectionText.textContent = '';
    selectionText.removeAttribute('title');
    return;
  }

  if (useQuoted) {
    let displayText;
    if (quoted.length > 100) {
      displayText = quoted.substring(0, 100) + '...';
    } else if (quoted.length > 50) {
      displayText = quoted.substring(0, 50) + '...';
    } else {
      displayText = quoted;
    }
    selectionText.textContent = t('chatMsg.quotedContextLabel', { text: displayText });
    selectionText.title = quoted;
    indicator.classList.remove('multi');
    indicator.classList.add('show');
    return;
  }

  const entries = splitSelectedContextText(selected);
  if (entries.length <= 1) {
    const fullText = entries[0] || selected;
    const { preview } = buildSelectedContextPreview(fullText);
    selectionText.textContent = t('chatMsg.selectedContextLabel', { text: preview });
    // 单条选中同样通过 title 展示完整内容，与多条 chip 的悬停提示保持一致
    selectionText.title = fullText;
    indicator.classList.remove('multi');
  } else {
    selectionText.textContent = '';
    // 多条时完整内容挂在各 chip 上，容器本身不再设置 title 避免遮挡 chip 提示
    selectionText.removeAttribute('title');
    const summary = document.createElement('span');
    summary.className = 'selection-multi-summary';
    summary.textContent = t('chatMsg.selectedContextMultiTitle', { count: entries.length });
    selectionText.appendChild(summary);
    entries.forEach((entry, index) => {
      const chip = document.createElement('span');
      chip.className = 'selection-chip';

      const chipText = document.createElement('span');
      chipText.className = 'selection-chip-text';
      chipText.title = entry;
      chipText.textContent = entry.length > 30 ? entry.substring(0, 30) + '...' : entry;

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'selection-chip-close';
      removeBtn.title = t('chatMsg.removeSelectedContextItem');
      removeBtn.setAttribute('aria-label', t('chatMsg.removeSelectedContextItem'));
      removeBtn.textContent = '✕';
      bindSelectedChipRemove(removeBtn, index);

      chip.appendChild(chipText);
      chip.appendChild(removeBtn);
      selectionText.appendChild(chip);
    });
    indicator.classList.add('multi');
  }
  indicator.classList.add('show');
}


export function clearSelectedContext() {
  logger.debug('[SidePanel] clear selectedcontenttext ');
  state.selectedContextText = '';
  state.quotedContextText = '';
  const indicator = document.getElementById('selectionIndicator');
  const userInput = document.getElementById('userInput');
  
  if (indicator) {
    indicator.classList.remove('show', 'multi');
    logger.debug('[SidePanel] hiddenselected contentprompt');
  }
  const selectionText = document.getElementById('selectionText');
  if (selectionText) selectionText.removeAttribute('title');
  
  if (typeof window.hideFloatingMenu === 'function') {
    window.hideFloatingMenu();
  }
  
  if (userInput && userInput.value.startsWith('[选中内容]')) {
    const lines = userInput.value.split('\n');
    const questionStartIndex = lines.findIndex(line => line.startsWith('[用户问题]'));
    if (questionStartIndex !== -1) {
      userInput.value = lines.slice(questionStartIndex + 1).join('\n').trim();
    } else {
      userInput.value = '';
    }
  }
}

// ============================================================
// 聊天历史管理
// ============================================================

// 聊天历史加载完成信号：sendMessage/directSend 发送前 await 此 promise，
// 确保 activeSessionId 已初始化，避免 saveCurrentSession 静默失败导致消息丢失
let resolveChatHistoryReady;
const chatHistoryReady = new Promise(resolve => { resolveChatHistoryReady = resolve; });

/**
 * 广播「会话已水合」信号（activeSessionId / sessionWorkdir 此刻才可信）
 *
 * 启动阶段各 UI 是独立并行的：文件面板若先于本函数解析根目录，`state.activeSessionId`
 * 还是 null，代理端会按全局默认目录回包；而面板的 currentPath 一旦落定就不会自行重解析
 * ——表现为「刷新后目录 chip 是对的、面板却显示全局默认，收起再展开也不变，只有切会话才恢复」。
 * 只有本模块知道「会话什么时候真的就绪」，所以在这里显式发信号，让面板补一次对齐。
 *
 * 不复用 session-switched：那条事件会重建聊天区（启动阶段重建代价高且会打架）。
 */
function notifySessionHydrated() {
  if (!state.activeSessionId) return;
  document.dispatchEvent(new CustomEvent('session-hydrated', {
    detail: { sessionId: state.activeSessionId, workdir: state.sessionWorkdir || null }
  }));
}

export async function loadChatHistory() {
  try {
    await _loadChatHistoryImpl();
  } finally {
    // 无论成功或失败都 resolve，避免等待方（发送链路）永久阻塞
    resolveChatHistoryReady();
    // 会话区历史已渲染完 —— reattach 靠这一刻把接管气泡移回末尾：启动期气泡往往
    // 早于历史挂进当时还空的容器，历史消息随后 append 就把气泡挤到用户提问上面去了。
    // 不复用 session-hydrated：那条只表示 activeSessionId 就绪，早于本函数渲染完成。
    document.dispatchEvent(new CustomEvent('chat-history-rendered', {
      detail: { sessionId: state.activeSessionId || null },
    }));
  }
}

async function _loadChatHistoryImpl() {
  const sessionsData = await loadSessions();
  
  if (sessionsData.activeSessionId && sessionsData.list.length > 0) {
    state.activeSessionId = sessionsData.activeSessionId;
    state.sessions = sessionsData.list;
    
    const activeSession = sessionsData.list.find(s => s.id === sessionsData.activeSessionId);
    if (activeSession) {
      state.messageHistory = activeSession.messageHistory || [];
      // 恢复会话级上下文压缩记录（无则置 null；缺锚点的废记录直接丢弃）
      state.activeCompaction = normalizeCompaction(activeSession.contextCompaction);
      // 恢复会话级工作目录绑定：漏了这句，首次保存就会把库里的绑定写成 null
      hydrateSessionWorkdir(activeSession);
      notifySessionHydrated();
      state.currentModel = activeSession.model || state.currentModel;
      state.useTools = activeSession.useTools !== undefined ? activeSession.useTools : state.useTools;
      // enabledTools 由智能体独立 key 管理，不再从会话恢复（此处可能导致竞态条件覆盖正确值）
      state.temperature = activeSession.temperature !== undefined ? activeSession.temperature : state.temperature;
      state.topP = activeSession.topP !== undefined ? activeSession.topP : state.topP;
      if (activeSession.reasoningEffort !== undefined) state.reasoningEffort = activeSession.reasoningEffort;
      // 恢复会话绑定的智能体 ID
      state.activeAgentId = activeSession.agentId || null;

      // 如果会话绑定了自定义 Agent，优先使用 Agent 配置的模型/温度
      // 注意：自定义 Agent 的参数只更新 state，不写入 chrome.storage.local 全局键，
      // 避免覆盖默认 Agent 的全局模型/温度值
      if (state.activeAgentId && state.activeAgentId !== 'default') {
        try {
          const { getAgent } = await import('./agent-store.js');
          const agent = await getAgent(state.activeAgentId);
          if (agent) {
            // 恢复助手级工具/技能配置与 MCP 服务排除列表，供浮层等场景继承同一份能力
            state.activeAgentToolIds = agent.toolIds ?? null;
            state.activeAgentSkillIds = agent.skillIds ?? null;
            state.activeAgentMcpExcludedServerIds = agent.mcpExcludedServerIds ?? null;
            // 助手绑定跨厂商模型时，联动切换到对应厂商
            const { activateAgentProvider } = await import('./agent-store.js');
            await activateAgentProvider(agent);
            if (agent.model) {
              state.currentModel = agent.model;
            }
            if (agent.temperature !== null && agent.temperature !== undefined) {
              state.temperature = agent.temperature;
              state.topP = agent.topP !== null && agent.topP !== undefined ? agent.topP : 1.0;
            }
            // 助手级推理强度（null = 未配置，沿用会话/全局值）
            if (agent.reasoningEffort) {
              state.reasoningEffort = agent.reasoningEffort;
            }
            // 触发 UI 更新
            document.dispatchEvent(new CustomEvent('agent-model-changed'));
          } else {
            // 助手已不存在：清空，避免沿用上一个助手的配置
            state.activeAgentToolIds = null;
            state.activeAgentSkillIds = null;
            state.activeAgentMcpExcludedServerIds = null;
          }
        } catch {
          // 助手加载失败时清空工具/技能/排除列表，避免沿用上一个助手的配置
          state.activeAgentToolIds = null;
          state.activeAgentSkillIds = null;
          state.activeAgentMcpExcludedServerIds = null;
        }
      } else {
        // 默认 Agent：继承全局工具与技能配置，从 chrome.storage.local 读取全局模型/温度（所有默认 Agent 会话共享）
        state.activeAgentToolIds = null;
        state.activeAgentSkillIds = null;
        state.activeAgentMcpExcludedServerIds = null;
        try {
          const global = await chrome.storage.local.get(['modelName', 'temperature', 'topP', 'reasoningEffort']);
          if (global.modelName) state.currentModel = global.modelName;
          if (global.temperature !== undefined) state.temperature = global.temperature;
          if (global.topP !== undefined) state.topP = global.topP;
          if (global.reasoningEffort !== undefined) state.reasoningEffort = global.reasoningEffort;
        } catch { /* 读取失败，使用会话存储值 */ }
        // 触发 UI 更新，确保弹窗 slider/输入框与图标一致
        document.dispatchEvent(new CustomEvent('agent-model-changed'));
      }

      // 恢复 MCP 服务级关闭列表（deny-list，键随当前 Agent 切换；新服务默认开放）
      const agentMcpClosedKey = `agentMcpClosedServers_${state.activeAgentId || 'default'}`;
      const mcpClosedResult = await chrome.storage.local.get([agentMcpClosedKey]);
      state.mcpClosedServers = mcpClosedResult[agentMcpClosedKey] || [];
    }
    
    // 清空已渲染的消息与上下文气泡，避免历史重载（后台定时任务执行后触发）导致内容重复
    const chatContainerEl = document.getElementById('chatContainer');
    if (chatContainerEl) {
      chatContainerEl.querySelectorAll('.message, .user-context-bubble').forEach(n => n.remove());
    }

    state.messageHistory.forEach(msg => {
      // 从 executionLog 中检测是否有 revised 决策
      let wasRevised = msg.wasRevised;
      if (!wasRevised && msg.executionLog) {
        try {
          const logs = typeof msg.executionLog === 'string' ? JSON.parse(msg.executionLog) : msg.executionLog;
          wasRevised = logs.some(e => e.nodeType === 'reflection' && e.reflectionType === 'post' && e.action?.decision === 'revised');
        } catch {}
      }
      
      // 恢复上下文气泡（技能、MCP、文件、网页、引用/选中内容）
      // 注意：quoted/selected 类型不在此处理，由 addMessage 内部解析 [引用内容]/[选中内容] 格式时统一渲染，
      // 避免刷新后重复显示引用气泡
      if (msg.role === 'user' && msg.contextBubbles && Array.isArray(msg.contextBubbles)) {
        msg.contextBubbles.forEach(bubble => {
          let bubbleText = '';
          switch (bubble.type) {
            case 'skill':
              bubbleText = t('contextBubble.bubbleSkill', { name: bubble.name, desc: bubble.description ? '：' + bubble.description : '' });
              break;
            case 'mcp':
              bubbleText = t('contextBubble.bubbleMcp', { name: bubble.serverName });
              break;
            case 'page':
              bubbleText = t('contextBubble.bubblePage', { title: bubble.title, url: bubble.url });
              break;
            case 'file':
              bubbleText = `${bubble.name} (${formatFileSize(bubble.size || 0)})`;
              break;
            case 'knowledge': {
              const kbRefs = Array.isArray(bubble.refs) ? bubble.refs : [];
              if (kbRefs.length > 0) {
                renderKnowledgeContextBubbles(kbRefs, bubble.failed === true);
              }
              break;
            }
          }
          if (bubbleText && bubble.type !== 'file') {
            addContextBubble(bubble.type, bubbleText, false);
          }
        });
      }
      
      // 如果有保存的 HTML 内容（流式消息），直接恢复完整 DOM
      if (msg.htmlContent) {
        // 分隔条由下方循环结束后统一渲染一次
        restoreMessageFromHtml(msg.htmlContent, msg.messageId, msg.resumable, true);
      } else {
        const attachedFiles = (msg.contextBubbles || []).filter(b => b.type === 'file').map(b => ({
          name: b.name,
          size: b.size || 0,
          type: b.fileType || ''
        }));
        addMessage(msg.role, msg.content, false, msg.executionLog || [], msg.reflectionScore, wasRevised, null, msg.messageId, attachedFiles, msg.resumable, msg.timestamp ?? null, (msg.usedAgent || msg.usedModel) ? { usedAgent: msg.usedAgent, usedModel: msg.usedModel, usedProvider: msg.usedProvider || '', usedProviderId: msg.usedProviderId || '' } : null);
      }
    });

    // 消息恢复完成后统一绑定事件委托（避免 restoreMessageFromHtml 逐条调用重复绑定）
    bindExecutionLogDelegate();
    bindReflectionBadgeDelegate();
    bindFileLinkDelegate();
    
    const welcomeMessage = document.querySelector('.welcome-message');
    if (welcomeMessage && state.messageHistory.length > 0) {
      welcomeMessage.remove();
    }
    
    renderMermaidCharts();
    addCodeCopyButtons();
    // 渲染压缩分隔条（恢复渲染后）
    renderCompactionDivider();
    
    // 标签栏优先渲染：复用上面已读取的 sessionsData，不再重复全量读库；
    // 提前到 checkpoint 检查之前，避免被 Service Worker 往返阻塞标签栏显示。
    // 若快照读取后 activeSessionId 已变化（期间用户切换了会话等），
    // 回退为实时读取，避免用过期快照覆盖最新状态
    if (sessionsData.activeSessionId === state.activeSessionId) {
      renderSessionTabs(sessionsData);
    } else {
      renderSessionTabs();
    }
    
    // 检查是否存在未清理的 checkpoint（页面关闭/刷新导致任务中断，没有创建恢复入口卡片）
    // 如果存在，自动添加一个"继续执行"提示卡片
    await _checkForAbandonedCheckpoint();
    
    // 按锚点恢复上次离开时的滚动位置（content-visibility 占位高度会让绝对位置漂移）
    setTimeout(() => {
      restoreChatScroll(state.activeSessionId).catch(() => {});
    }, 100);
  } else {
    // 首次打开：自动创建默认会话并渲染标签栏
    await createSession();
    
    const refreshedData = await loadSessions();
    if (refreshedData.activeSessionId) {
      state.activeSessionId = refreshedData.activeSessionId;
      state.sessions = refreshedData.list;
      hydrateSessionWorkdir(refreshedData.list.find(s => s.id === refreshedData.activeSessionId));
    notifySessionHydrated();
    }
    
    renderSessionTabs(refreshedData);
  }
}

export function saveChatHistory() {
  try {
    saveCurrentSession().catch(err => {
      logger.error('[SidePanel] save currentsession failed:', err);
    });
  } catch (e) {
    logger.error('[SidePanel] save conversationhistory exception:', e);
  }
}

export async function saveChatHistoryAsync(options) {
  try {
    await saveCurrentSession(options);
  } catch (e) {
    logger.error('[SidePanel] save conversationhistory exception:', e);
  }
}

export function clearChatHistory() {
  if (state.messageHistory && state.messageHistory.length > 0) {
    archiveCurrentSession().then(() => {
      state.messageHistory = [];
      // 清空聊天同时清除上下文压缩记录
      state.activeCompaction = null;
      const chatContainer = document.getElementById('chatContainer');
      if (chatContainer) {
        chatContainer.innerHTML = '';
        const welcomeDiv = document.createElement('div');
        welcomeDiv.className = 'welcome-message';
        welcomeDiv.innerHTML = `
          <div class="icon-wrapper">
            <div class="icon">💬</div>
          </div>
          <h2>${t('chat.welcomeTitle')}</h2>
          <p>${t('chat.welcomeSubtitle')}</p>
        `;
        chatContainer.appendChild(welcomeDiv);
      }
      chrome.storage.local.remove('scrollPosition_' + (state.activeSessionId || 'default'));
      renderSessionTabs();
      // 历史消息已清空、压缩记录已移除，立即重算上下文占用百分比
      updateContextIndicator();
    });
  }
}

// ============================================================
// 导出/导入会话 → 已提取至 export-import.js（重导出保持接口不变）
// ============================================================
//
// 原内容已移至 export-import.js，本文件通过 re-export 保持对外接口不变。
// 如需修改导出/导入逻辑，请编辑 export-import.js。

const _export_import_separator = null; // placeholder

// ============================================================
// 模态框
// ============================================================

export function showModal() {
  const confirmModal = document.getElementById('confirmModal');
  confirmModal.classList.add('show');
}

export function hideModal() {
  const confirmModal = document.getElementById('confirmModal');
  confirmModal.classList.remove('show');
}

// ============================================================
// 图片预览 → 已提取至 image-preview.js（重导出保持接口不变）
// ============================================================

// ============================================================
// 消息发送
// ============================================================
// 任务恢复相关函数（showResumeDialog / _clearResumableFlagsForSession /
// _verifyCheckpointAndHideButton / _checkForAbandonedCheckpoint / resumeTask）
// 已拆分到 chat-resume.js，顶部 import 引入

// ============================================================
// 知识库检索上下文
// ============================================================

// 单条命中内容送入大模型前的最大字符数（气泡明细截断与此一致，供界面截断提示使用）
const KB_HIT_MAX_CHARS = 1500;

/**
 * 向 background 请求 RAG 检索并构建知识库上下文文本
 * 注入文本采用固定中文标记（与 [网页上下文] 一致），便于跨语言编辑恢复时稳定剥离
 * @param {string} query 用户问题
 * @param {Array<{id: string, name: string}>} refs 已引用知识库快照
 * @returns {Promise<{text: string, refs: Array<{id: string, name: string, hitCount: number, hits: Array<{score: number, content: string}>}>, failed: boolean}|null>} 总开关关闭时返回 null（跳过检索）；failed=true 表示检索失败（区别于 0 命中）
 */
export async function buildKnowledgeContextText(query, refs) {
  if (!refs || refs.length === 0) return null;
  // 总开关关闭：跳过检索（与设置页面板门控、@ 选择器显隐保持一致）
  const { ragEnabled } = await chrome.storage.local.get('ragEnabled');
  if (ragEnabled !== true) {
    logger.debug('[SidePanel] RAG global switch off, skip knowledge context');
    return null;
  }
  const searchResp = await new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage({
        type: 'RAG_SEARCH',
        params: { query, collectionIds: refs.map(r => r.id).filter(Boolean), topK: 5 }
      }, (resp) => {
        if (chrome.runtime.lastError) { resolve(null); return; }
        resolve(resp && resp.success ? resp : null);
      });
    } catch {
      resolve(null);
    }
  });

  // 请求失败判定：searchResp 为 null 表示 RAG_SEARCH 未成功（lastError/异常/success:false）
  const failed = !searchResp;
  const results = (searchResp && searchResp.results) || [];

  // 按 collectionId 分组统计命中；展示名称优先取引用列表中的库名
  const nameById = new Map(refs.filter(r => r.id).map(r => [r.id, r.name]));
  const buckets = new Map(); // collectionId -> { id, name, hitCount, items }
  results.forEach(item => {
    const cid = item.collectionId || '';
    let bucket = buckets.get(cid);
    if (!bucket) {
      bucket = { id: cid, name: nameById.get(cid) || cid || t('contextBubble.labelKnowledge'), hitCount: 0, items: [] };
      buckets.set(cid, bucket);
    }
    bucket.items.push(item);
    bucket.hitCount++;
  });

  const hitBuckets = Array.from(buckets.values());
  const totalHits = results.length;

  // 命中明细（供引用卡片展开查看）；与注入文本一致做 KB_HIT_MAX_CHARS 字符截断
  // truncated/fullLength 供界面展示截断提示（与注入给模型的截断版本严格对应）
  const toHits = (items) => items.map(it => {
    const full = String(it.content || '').trim();
    return {
      score: typeof it.score === 'number' ? it.score : (Number(it.score) || 0),
      content: full.slice(0, KB_HIT_MAX_CHARS),
      truncated: full.length > KB_HIT_MAX_CHARS,
      fullLength: full.length
    };
  });

  // 汇总每个引用库的命中数（含 0 命中，用于气泡展示）
  const refStats = refs.map(r => ({
    id: r.id,
    name: r.name,
    hitCount: r.id ? (buckets.get(r.id)?.hitCount || 0) : 0,
    hits: r.id ? toHits(buckets.get(r.id)?.items || []) : []
  }));
  hitBuckets.forEach(b => {
    if (!refStats.some(s => s.id && s.id === b.id)) {
      refStats.push({ id: b.id, name: b.name, hitCount: b.hitCount, hits: toHits(b.items) });
    }
  });

  // 构造注入文本（固定中文标记，与 [网页上下文] 一致）
  const names = refs.map(r => r.name).join('、');
  const lines = [`[知识库检索结果]（引用: ${names}）`];
  if (failed) {
    // 检索失败（代理不可达/超时/报错）：明确告知服务故障，避免模型误判为"知识库没内容"而重复检索
    lines.push('知识库检索失败：检索服务暂时不可用（这不代表知识库中没有相关内容）。');
  } else if (totalHits === 0) {
    lines.push('未找到与问题相关的内容。');
  } else {
    hitBuckets.forEach(b => {
      lines.push('');
      lines.push(`【${b.name}】`);
      b.items.forEach(item => {
        const score = typeof item.score === 'number' ? item.score.toFixed(3) : String(item.score ?? '');
        lines.push(`· 相关度 ${score}`);
        lines.push(String(item.content || '').trim().slice(0, KB_HIT_MAX_CHARS));
        lines.push('');
      });
    });
  }
  lines.push('[/知识库检索结果]');

  return { text: lines.join('\n') + '\n\n', refs: refStats, failed };
}

/**
 * 按知识库检索结果渲染上下文气泡（三条链路共用：sendMessage / sendPromptByCode / 历史恢复）
 * failed=true 显示"检索失败"（与"未命中"区分：服务故障 ≠ 库内无内容）
 * @param {Array<{name: string, hitCount: number, hits?: Array}>} refs
 * @param {boolean} [failed]
 */
export function renderKnowledgeContextBubbles(refs, failed = false) {
  if (!Array.isArray(refs) || refs.length === 0) return;
  const totalHits = refs.reduce((sum, r) => sum + (r.hitCount || 0), 0);
  if (failed) {
    addContextBubble('knowledge', t('contextBubble.bubbleKnowledgeFailed', { name: refs.map(r => r.name).join('、') }), false);
    return;
  }
  if (totalHits === 0) {
    addContextBubble('knowledge', t('contextBubble.bubbleKnowledgeMiss', { name: refs.map(r => r.name).join('、') }), false);
    return;
  }
  // 逐库展示：命中库显示命中条目，未命中库也明确展示，避免多选时静默丢失
  refs.forEach(r => {
    if ((r.hitCount || 0) > 0) {
      addContextBubble('knowledge', t('contextBubble.bubbleKnowledge', { name: r.name, count: r.hitCount }), false, Array.isArray(r.hits) ? r.hits : null);
    } else {
      addContextBubble('knowledge', t('contextBubble.bubbleKnowledgeMiss', { name: r.name }), false);
    }
  });
}

/**
 * 将 API 调用错误消息映射为用户友好的本地化文案。
 * 浏览器 fetch 网络失败的标准文案各不相同，需统一映射为"网络错误"提示：
 *   Chrome: "Failed to fetch" / Safari: "Load failed" / Firefox: "NetworkError when attempting to fetch resource."
 * 超时错误保留原始信息；其余错误按"请求失败"包装。
 * @param {string} [errMsg] - 原始错误消息（如 errorResult.message）
 * @returns {string} 用户可见文案
 */
/**
 * 子任务展示状态三态分类（纯函数，可单测）
 * 子任务被标 'failed' 的唯一路径是内层 ReAct 循环整体抛异常且重试耗尽——与"途中几个
 * 节点失败"没有直接因果关系，且往往大部分工作已完成（如 98/101 节点成功）。
 * 成功率达标时按「部分完成」（橙色）展示，避免红色"失败"让用户误以为全部白做；
 * 完成证据不足的真实失败维持 failed 不粉饰。
 */
export function classifySubtaskOutcome(status, succeedNodes, totalNodes, threshold = 0.8) {
  if (status !== 'failed') return status;
  if (!totalNodes || totalNodes <= 0) return 'failed';
  return succeedNodes / totalNodes >= threshold ? 'partial' : 'failed';
}

/**
 * 子任务节点三桶计数（纯函数，可单测）：✓ 成功 / ✗ 失败 / ⊘ 其他。
 * 曾经只数两桶，被用户拒绝确认（cancelled）、被取消的 API 调用、任务终止时残留的
 * processing 节点计入总数却两头不算，面板出现「80/83 完成，1 个节点失败」这种
 * 80 + 1 ≠ 83 的对不上号，用户必然误解为"有 3 个结果丢了"。
 * 恒等式 success + failed + other === total 由本函数保证（脏条目并入 other）。
 */
export function classifySubtaskNodeStats(nodes) {
  const list = Array.isArray(nodes) ? nodes : [];
  let success = 0;
  let failed = 0;
  for (const n of list) {
    if (n && n.status === 'success') success++;
    else if (n && n.status === 'failed') failed++;
  }
  return { total: list.length, success, failed, other: list.length - success - failed };
}

/**
 * 运行中子任务「当前节点」展示文案（纯函数，可单测）。
 * 找不到 processing 节点不代表没开始跑：节点可能刚好全部落定、下一个还没入日志。
 * 此时展示「执行中...」而不是「准备中...」——后者会让用户以为任务卡住了。
 * @param {Object|null|undefined} currentNode
 * @returns {string} 已转义的展示文案
 */
export function resolveRunningNodeLabel(currentNode) {
  const label = currentNode && currentNode.nodeName
    ? currentNode.nodeName
    : t('chatMsg.subtaskExecuting');
  return escapeHtml(String(label));
}

/**
 * 该子任务本轮是否因防重放而跳过执行（纯函数，可单测）：扫描其主日志条目的
 * skippedReplay 标记。
 * 必须扫描而不是"取第一条"：resume 场景下面板的 executionLog 里同一 subtaskIndex
 * 有两条 nodeType==='subtask' 条目——中断前那轮完成时写的排在前、本轮跳过节点排在后，
 * 只读第一条永远看不到跳过标记，于是「已完成、本轮未重做」的子任务与真跑完的在 UI 上
 * 长得一模一样（真机三层取证：SW 发出 2 条含跳过、UI 收到 2 条、DOM 零文案）。
 * 只认布尔 true：该字段经 IndexedDB checkpoint 往返，'true'/1 一律不算——给普通
 * 「完成」误挂「已跳过重放」比不显示更糟，用户正是据此判断写操作有无二次生效。
 * @param {Array} entries 面板累积的执行日志
 * @param {number} subtaskIndex
 * @returns {boolean}
 */
export function isSubtaskReplaySkipped(entries, subtaskIndex) {
  return (Array.isArray(entries) ? entries : []).some(e =>
    !!e && e.nodeType === 'subtask' && e.subtaskIndex === subtaskIndex && e.skippedReplay === true
  );
}

/**
 * 节点过滤点击语义（纯函数，可单测）：点击 ✓N/✗N/⊘N 统计切换过滤状态——
 * 同一状态再点一次取消过滤，点击另一状态切换过滤，非过滤目标维持原状。
 */
export function toggleNodeFilter(current, clicked) {
  if (clicked !== 'success' && clicked !== 'failed' && clicked !== 'other') return current || null;
  return current === clicked ? null : clicked;
}

/**
 * 按过滤状态筛选执行节点列表（纯函数）：'success'/'failed' 只留对应状态节点，
 * 'other' 留既非成功也非失败的（cancelled / processing / rolledback 等），
 * 无效或空过滤返回原列表。
 */
export function applyNodeFilter(nodes, filter) {
  const list = Array.isArray(nodes) ? nodes : [];
  if (filter !== 'success' && filter !== 'failed' && filter !== 'other') return list;
  if (filter === 'other') return list.filter((n) => !n || (n.status !== 'success' && n.status !== 'failed'));
  return list.filter((n) => n && n.status === filter);
}

// 子任务行图标（待执行行与活动行共用，避免两处 SVG 漂移）
const SUBTASK_ICON_SVG = `<svg class="subtask-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="17" rx="2"/><line x1="8" y1="2" x2="8" y2="4"/><line x1="16" y1="2" x2="16" y2="4"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`;
const SUBTASK_CHEVRON_SVG = `<svg class="subtask-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>`;

/**
 * 从执行日志解析后台下发的权威子任务清单（nodeType='subtask_plan'）。
 * 多次 plan_task 时取时间最新的一条；无清单返回 null（旧消息/未拆分任务自动降级）。
 */
export function extractSubtaskPlan(executionLog) {
  const list = Array.isArray(executionLog) ? executionLog : [];
  let latest = null;
  let logIndex = -1;
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!e || e.nodeType !== 'subtask_plan' || !Array.isArray(e.items)) continue;
    if (!latest || new Date(e.timestamp || 0) >= new Date(latest.timestamp || 0)) {
      latest = e;
      logIndex = i;
    }
  }
  if (!latest) return null;
  // total 兜底取清单声明的条目数（含脏 item）：它代表计划了几个，与实际可渲染行数无关
  const rawItems = latest.items;
  const items = rawItems.filter((it) => it && typeof it.index === 'number');
  // logIndex：本计划在日志中的位置。同一轮可能二次 plan_task 重排，新旧计划的执行节点
  // 共用同一套 subtaskIndex，只有从本计划起点截断才不会把上一轮的节点混进统计。
  return { total: latest.subtaskTotal || rawItems.length, items, timestamp: latest.timestamp, logIndex };
}

/**
 * 待执行子任务行 HTML：灰色状态 + 可展开查看任务描述（此时还没有执行节点）。
 */
export function renderPendingSubtaskRow(item, total) {
  const desc = item.description ? String(item.description).replace(/\s+/g, ' ').trim() : '';
  const descHtml = desc
    ? `<div class="subtask-detail-desc"><span class="subtask-detail-label">${t('chatMsg.subtaskDescLabel')}</span>${escapeHtml(desc)}</div>`
    : '';
  const badge = `<span class="subtask-badge">${item.index + 1}/${total}</span>`;
  return `
    <div class="subtask-header">
      ${SUBTASK_CHEVRON_SVG}${SUBTASK_ICON_SVG}${badge}<span class="subtask-name" title="${escapeAttr(desc)}">${escapeHtml(item.name || '')}</span><span class="subtask-status-pending">${t('chatMsg.subtaskPending')}</span>
    </div>
    <div class="subtask-detail-body">${descHtml}</div>
  `;
}

/**
 * 子任务行统一点击绑定（事件委托）：✓N/✗N 切换节点过滤 + 头部折叠展开。
 * 实时渲染与两条历史恢复路径共用，带 _clickDelegated 幂等守卫。
 */
export function bindSubtaskProgressClicks(progressEl) {
  if (!progressEl || progressEl._clickDelegated) return;
  progressEl._clickDelegated = true;
  progressEl.addEventListener('click', (e) => {
    const stat = e.target.closest('[data-node-filter]');
    if (stat) {
      // 点击 ✓N/✗N：切换过滤（再点取消）；激活时自动展开节点列表
      e.stopPropagation();
      progressEl._nodeFilter = toggleNodeFilter(progressEl._nodeFilter || null, stat.dataset.nodeFilter);
      if (progressEl._nodeFilter) {
        progressEl.classList.add('subtask-expanded');
      }
      progressEl._renderNodes?.();
      return;
    }
    const header = e.target.closest('.subtask-header');
    if (header) {
      progressEl.classList.toggle('subtask-expanded');
    }
  });
}

/**
 * 子任务行按 index 升序插入容器：活动行与清单补齐的待执行行共用。
 * 两者创建顺序不定（待执行行可能在活动行之前补齐），必须按序插入才能保证视觉顺序等于计划顺序。
 */
export function insertSubtaskRowInOrder(container, rowEl) {
  const index = Number(rowEl.dataset.subtaskIndex);
  const anchor = Array.from(container.querySelectorAll('.subtask-progress[data-subtask-index]'))
    .find((r) => Number(r.dataset.subtaskIndex) > index);
  if (anchor) {
    container.insertBefore(rowEl, anchor);
  } else {
    container.appendChild(rowEl);
  }
}

/**
 * 子任务行终态判定 + 就地改写：凡日志已给出终态（或执行指针已前移、节点全部落定）
 * 的子任务，行状态必须脱离「执行中/待执行」。子任务行状态由后台逐条
 * EXECUTION_STATUS_UPDATE 驱动，终态消息偶发丢失（监听器重建、消息被会话/callId
 * 过滤、SW 重启）时行会永久卡在转圈态误导用户；这里以权威 executionLog 为准纠偏。
 */
function finalizeSubtaskRow(progressEl, item, subtaskPlan, scopedLog, mainLog, allNodes) {
  const si = item.index;
  const stats = classifySubtaskNodeStats(allNodes);
  const total = subtaskPlan.total || si + 1;
  // 终态来源优先级：主日志条目显式终态 > 按节点统计推断（failureStrategy=continue
  // 场景下后台已前移执行指针，行却没收到终态消息——失败节点少则视为部分完成）
  let status = mainLog && (mainLog.status === 'success' || mainLog.status === 'failed') ? mainLog.status : null;
  if (!status) {
    status = stats.failed > 0 ? 'failed' : 'success';
  }
  const outcome = classifySubtaskOutcome(status, stats.success, stats.total);
  const isDone = status === 'success';
  const planDesc = item.description ? String(item.description).replace(/\s+/g, ' ').trim() : '';
  const skipMarkHtml = isSubtaskReplaySkipped(scopedLog, si)
    ? `<span class="subtask-replay-skipped" title="${escapeAttr(t('chatMsg.subtaskReplaySkippedHint'))}">${t('chatMsg.subtaskReplaySkipped')}</span>`
    : '';

  let statusHtml = '';
  let lineLabelHtml = '';
  if (isDone) {
    statusHtml = `<span class="subtask-status-done">${t('chatMsg.subtaskDone')}</span>`;
    lineLabelHtml = `<span>${t('chatMsg.subtaskAllDone')}</span>`;
  } else if (outcome === 'partial') {
    statusHtml = `<span class="subtask-status-partial">${t('chatMsg.subtaskPartial')}</span>`;
    lineLabelHtml = `<span>${t('chatMsg.subtaskPartialFail', { success: stats.success, total: stats.total, fail: stats.failed })}</span>`;
  } else {
    statusHtml = `<span class="subtask-status-failed">${t('chatMsg.subtaskFailed')}</span>`;
    const failErrText = mainLog && mainLog.error ? String(mainLog.error).replace(/\s+/g, ' ').trim().slice(0, 120) : '';
    lineLabelHtml = `<span>${t('chatMsg.subtaskPartialFail', { success: stats.success, total: stats.total, fail: stats.failed })}</span>${failErrText ? `<span class="subtask-fail-reason">${escapeHtml(t('chatMsg.subtaskFailReason', { error: failErrText }))}</span>` : ''}`;
  }

  const statsHtml = `
    <span class="subtask-node-stats">
      <span class="subtask-stat-done${progressEl._nodeFilter === 'success' ? ' subtask-stat-active' : ''}" data-node-filter="success" title="${t('chatMsg.subtaskFilterHint')}">✓ ${stats.success}</span>
      ${stats.failed > 0 ? `<span class="subtask-stat-fail${progressEl._nodeFilter === 'failed' ? ' subtask-stat-active' : ''}" data-node-filter="failed" title="${t('chatMsg.subtaskFilterHint')}">✗ ${stats.failed}</span>` : ''}
      ${stats.other > 0 ? `<span class="subtask-stat-other${progressEl._nodeFilter === 'other' ? ' subtask-stat-active' : ''}" data-node-filter="other" title="${t('chatMsg.subtaskStatOtherHint')}">⊘ ${stats.other}</span>` : ''}
    </span>`;

  const wasExpanded = progressEl.classList.contains('subtask-expanded');
  progressEl.classList.remove('subtask-progress-active', 'subtask-progress-pending');
  progressEl.classList.add(isDone ? 'subtask-progress-done' : 'subtask-progress-failed');
  progressEl.dataset.terminal = '1';
  progressEl.innerHTML = `
    <div class="subtask-header">
      ${SUBTASK_CHEVRON_SVG}${SUBTASK_ICON_SVG}<span class="subtask-badge">${si + 1}/${total}</span><span class="subtask-name" title="${escapeAttr(planDesc)}">${escapeHtml(item.name || '')}</span>${skipMarkHtml}${statusHtml}
    </div>
    <div class="subtask-progress-line ${isDone ? 'done' : 'failed'}">${lineLabelHtml}${statsHtml}</div>
    <div class="subtask-detail-body"></div>
  `;
  if (wasExpanded) {
    progressEl.classList.add('subtask-expanded');
  }

  const detailBody = progressEl.querySelector('.subtask-detail-body');
  progressEl._renderNodes = () => {
    if (!detailBody) return;
    const sections = [];
    if (planDesc) {
      sections.push(`<div class="subtask-detail-desc"><span class="subtask-detail-label">${t('chatMsg.subtaskDescLabel')}</span>${escapeHtml(planDesc)}</div>`);
    }
    const resultText = mainLog && mainLog.result ? String(mainLog.result).trim() : '';
    if (resultText) {
      sections.push(`<div class="subtask-detail-result"><span class="subtask-detail-label">${t('chatMsg.subtaskResultLabel')}</span>${escapeHtml(resultText)}</div>`);
    }
    const filteredNodes = applyNodeFilter(allNodes, progressEl._nodeFilter);
    let nodesHtml = '';
    if (allNodes.length > 0 && filteredNodes.length === 0) {
      nodesHtml = `<div class="subtask-node-empty">${escapeHtml(t('chatMsg.subtaskFilterEmpty'))}</div>`;
    } else if (filteredNodes.length > 0) {
      nodesHtml = filteredNodes.map(node => {
        const icon = node.nodeType === 'tool_exec' ? '🔧' : node.nodeType === 'api_call' ? '📡' : node.nodeType === 'reflection' ? '🎯' : node.nodeType === 'preselect' ? '🔍' : '○';
        const stIcon = node.status === 'success' ? '✓' : node.status === 'failed' ? '✗' : '○';
        const stClass = node.status === 'success' ? 'done' : node.status === 'failed' ? 'failed' : 'processing';
        const dur = node.duration ? formatDuration(node.duration) : '';
        const name = escapeHtml(node.nodeName || t('chatMsg.unknownNode'));
        let cmdHtml = '';
        if (node.nodeType === 'tool_exec') {
          const cmd = getToolCallPreview(node);
          if (cmd) {
            cmdHtml = `<span class="subtask-node-cmd" title="${escapeAttr(cmd)}">${escapeHtml(cmd)}</span>`;
          }
        }
        return `<div class="subtask-node ${stClass}">
          <span class="subtask-node-icon">${icon}</span>
          <span class="subtask-node-status">${stIcon}</span>
          <span class="subtask-node-name">${name}${cmdHtml}</span>
          ${dur ? `<span class="subtask-node-dur">${dur}</span>` : ''}
        </div>`;
      }).join('');
    }
    detailBody.innerHTML = sections.join('') + nodesHtml;
  };
  progressEl._renderNodes();
  bindSubtaskProgressClicks(progressEl);
}

/**
 * 子任务行状态对账：跳过当前行（由主渲染路径负责），把其余已终态但行未跟进的
 * 子任务就地改写为终态。判定依据（任一即可）：
 * 1. 主日志条目（nodeType='subtask'）已是 success/failed；
 * 2. 行已有执行节点且全部落定（执行指针已前移到别的子任务，本子任务不可能还在跑）。
 */
export function reconcileSubtaskRowStates(contentDiv, scopedLog, currentSi, plan = null) {
  // plan 复用主渲染路径已解析的清单，避免每条消息对全量日志多做一次 O(N) 扫描
  const subtaskPlan = plan || extractSubtaskPlan(scopedLog);
  if (!subtaskPlan) return;
  [...subtaskPlan.items]
    .sort((a, b) => a.index - b.index)
    .forEach((item) => {
      if (item.index === currentSi) return;
      const progressEl = contentDiv.querySelector(`.subtask-progress[data-subtask-index="${item.index}"]`);
      if (!progressEl || progressEl.dataset.terminal === '1') return;
      const si = item.index;
      const allNodes = scopedLog.filter(e => e.subtaskIndex === si && e.nodeType !== 'subtask');
      const mainLog = scopedLog.find(e => e.subtaskIndex === si && e.nodeType === 'subtask');
      const mainTerminal = !!mainLog && (mainLog.status === 'success' || mainLog.status === 'failed');
      const nodesSettled = allNodes.length > 0 && !allNodes.some(n => n.status === 'processing');
      if (!mainTerminal && !nodesSettled) return;
      finalizeSubtaskRow(progressEl, item, subtaskPlan, scopedLog, mainLog, allNodes);
    });
}

export function mapApiErrorToUserMessage(errMsg) {
  const msg = errMsg || t('chatResume.unknownError');
  const lower = msg.toLowerCase();
  if (lower.includes('network') || lower.includes('failed to fetch') || lower.includes('load failed')) {
    return t('chat.networkError');
  }
  if (lower.includes('timeout') || msg.includes('超时')) {
    return t('chat.timeoutError', { message: msg });
  }
  return t('chat.requestFailed', { message: msg });
}

/**
 * 输入区上下文的空快照（跨会话派发且调用方没给快照时用）。
 * 显式给空数组而不是 undefined：那三个 buildXxxContextText 在收到 undefined 时会回落到
 * state（= 面板当前会话），后台会话就会莫名带上别人的技能/文件。
 */
const EMPTY_INPUT_CONTEXT = Object.freeze({
  quotedContextText: '',
  selectedContextText: '',
  selectedSkills: [],
  selectedMcpServices: [],
  knowledgeRefs: [],
  selectedPage: null,
  attachedFiles: [],
  attachedImages: [],
  turnOverrides: null,
});

/**
 * 读取当前输入区已挂载的上下文。
 * 字段与队列条目的 contextSnapshot 同构，跨会话接力时由调用方直接传快照。
 */
function readInputContextSnapshot() {
  return {
    quotedContextText: state.quotedContextText || '',
    selectedContextText: state.selectedContextText || '',
    selectedSkills: (state.selectedSkills || []).slice(),
    selectedMcpServices: (state.selectedMcpServices || []).slice(),
    knowledgeRefs: (state.knowledgeRefs || []).slice(),
    selectedPage: state.selectedPage || null,
    attachedFiles: (state.attachedFiles || []).slice(),
    attachedImages: (state.attachedImages || []).slice(),
    turnOverrides: snapshotTurnOverrides(),
  };
}

/**
 * 发送一轮消息。
 * @param {Object} [opts]
 * @param {string} [opts.text] 文本；缺省读输入框
 * @param {string} [opts.sessionId] 目标会话；缺省 = 面板当前会话。队列跨会话接力时显式传入
 * @param {Object} [opts.context] 输入区上下文快照（跨会话派发必传，否则不碰 state 也装配不出上下文）
 * @param {Object} [opts.sessionState] 目标会话快照（messageHistory/model/useTools/enabledTools/agentId/
 *   temperature/topP/contextCompaction），仅非激活会话使用
 * @param {boolean} [opts.fromQueue] 队列派发：不清空输入框草稿
 * @returns {Promise<{ok: boolean, reason?: string}>}
 */
export async function sendMessage(opts = {}) {
  // 等待聊天历史加载完成，确保 activeSessionId 就绪，保存会话不会静默失败
  await chatHistoryReady;
  const userInput = document.getElementById('userInput');
  const chatContainer = document.getElementById('chatContainer');

  // ── 目标会话与视图归属 ──────────────────────────────────────────
  // 队列接力可显式指定会话（跨会话派发）；其余调用方沿用面板当前会话
  const mySessionId = opts.sessionId || state.activeSessionId;
  const isActive = mySessionId === state.activeSessionId;
  // 非激活会话的会话态只能从调用方给的快照读，绝不回写 state（否则串改面板上的会话）
  const sess = isActive ? null : (opts.sessionState || {});
  const history = isActive ? state.messageHistory : (sess.messageHistory || []);
  // 输入区上下文：激活会话读 state；非激活直接用调用方给的快照，不碰 state
  const inputCtx = opts.context || (isActive ? readInputContextSnapshot() : EMPTY_INPUT_CONTEXT);
  // 快照来源决定能不能写 state：opts.context 是队列载荷（数据包，从没属于过输入区），
  // 只有取自输入区的快照才谈得上“本条消费了它”，否则值相等也不能拿它去清 state
  const ctxFromInput = !opts.context;
  // 会话级配置：非激活时取目标会话自己的取值，避免误用面板会话的模型/工具/采样参数
  const currentModelForSend = isActive ? state.currentModel : (sess.model || state.currentModel);
  const useToolsForSend = isActive ? state.useTools : (sess.useTools !== undefined ? sess.useTools : state.useTools);
  const enabledToolsForSend = isActive ? state.enabledTools : (sess.enabledTools || state.enabledTools);
  const activeCompactionForSend = isActive ? state.activeCompaction : (sess.contextCompaction || null);

  // 队列接力复用同一发送管线：文本由调用方给定，其余（上下文装配、气泡、历史落盘）完全一致
  const rawText = String(opts.text != null ? opts.text : (userInput?.value || '')).trim();
  // 只有图片/文件/引用等上下文、没有正文时用默认提示词补位：
  // 「粘了图却必须再打一句话才能发」不是合理的门槛，让模型从默认指令开始处理即可。
  const text = rawText || resolveDefaultPrompt(inputCtx);
  if (!text) return { ok: false, reason: 'empty' };
  // 文件还在解析：正文由 processFile 异步回写，此时发送只能拿到 status!=done 的条目，
  // 会得到一条"请阅读我附上的文件"却没有任何文件内容的消息（入队路径同样有这道门）。
  // 只拦输入区来源的发送：队列载荷里的文件在入队时已校验过，不能被面板的临时上传误伤。
  if (isActive && ctxFromInput && hasUnreadyFiles()) {
    showToast(t('queue.filesStillExtracting'), 'warning', 4000);
    return { ok: false, reason: 'files_extracting' };
  }
  // 真要发送了：语音输入必须当场收尾（Enter / 发送按钮 / 一键发送都走这里）。
  // 采集还在跑的话，后续 partial/final 会继续往输入框写，而输入框马上被清空 ——
  // 用户会看到刚发出去的消息后面又冒出一段字。
  // abort 不回滚草稿：这些已识别出来的字正是要发出去的内容。
  // 队列派发（fromQueue）不消费输入框，用户可能正在录下一句，不能停。
  if (!opts.fromQueue) abortVoiceInput();
  // 生成中的早退保留：入队路径不经过这里，防的是其它调用方绕过状态检查
  if (state.generatingSessionIds.has(mySessionId)) return { ok: false, reason: 'generating' };

  // 该会话可能正在被后台的定时任务驱动，而面板镜像还没挂上（任务刚起步、或面板刚打开）。
  // 此时上面的本地判断是空的，直接删 checkpoint 再起新循环会把后台任务顶掉——
  // 现场表现就是「发了一条消息，定时任务像被取消了」。发送前以后台真实运行态为准再拦一次。
  try {
    const runState = await chrome.runtime.sendMessage({ type: 'QUERY_SESSION_RUNNING', sessionId: mySessionId });
    const runningInBackground = runState?.running === true
      || (Array.isArray(runState?.activeSessionIds) && runState.activeSessionIds.includes(mySessionId))
      || !!(runState?.activeCallIds && runState.activeCallIds[mySessionId]);
    if (runningInBackground) return { ok: false, reason: 'generating' };
  } catch { /* 查询失败按原逻辑继续发送 */ }

  // 单轮临时指定（仅本轮生效）：来自输入区快照或队列载荷，不回写会话状态
  const turnOverride = normalizeTurnOverrides(inputCtx ? inputCtx.turnOverrides : null);
  let tempAgent = null;
  if (turnOverride && turnOverride.agent) {
    try {
      tempAgent = await getAgent(turnOverride.agent.id);
    } catch { tempAgent = null; }
    if (!tempAgent) {
      // 临时助手已被删除：提示并回退会话助手（同时移除输入区失效 chip，避免反复报错）
      showToast(t('turnOverride.agentMissing', { name: turnOverride.agent.name || turnOverride.agent.id }), 'warning');
      if (isActive && state.turnOverrides && state.turnOverrides.agent
        && state.turnOverrides.agent.id === turnOverride.agent.id) {
        clearTurnOverrideAgent();
      }
    }
  }
  // 临时模型可来自任意已配置厂商：按 profileId 解析厂商连接信息（不存在则提示并回退会话模型）
  let tempModel = turnOverride && turnOverride.model ? turnOverride.model : null;
  let tempProviderProfileId = null;
  let tempProviderName = tempModel ? (tempModel.providerName || '') : '';
  let tempProviderApiKey = '';
  // 临时助手绑定模型（没有临时模型）时请求仍走当前激活厂商，也需要记下发送时的厂商快照，
  // 供该轮 Token 余额判断与推荐追问沿用，避免用户之后切厂商后误用新配置
  let activeProviderProfileId = '';
  let activeProviderName = '';
  if (tempModel || (tempAgent && tempAgent.model)) {
    try {
      const profilesState = await getModelProfilesState();
      const activeProfile = profilesState.profiles.find(p => p.id === profilesState.activeProfileId) || null;
      activeProviderProfileId = activeProfile ? (activeProfile.id || '') : '';
      activeProviderName = activeProfile ? (activeProfile.name || '') : '';
      if (tempModel) {
        const profile = tempModel.profileId
          ? profilesState.profiles.find(p => p.id === tempModel.profileId)
          : activeProfile;
        if (profile) {
          tempProviderProfileId = profile.id;
          tempProviderName = profile.name || tempProviderName;
          tempProviderApiKey = profile.apiKey || '';
        } else if (tempModel.profileId) {
          showToast(t('turnOverride.providerMissing', { name: tempModel.providerName || tempModel.name }), 'warning');
          if (isActive && state.turnOverrides && state.turnOverrides.model
            && (state.turnOverrides.model.profileId || '') === tempModel.profileId) {
            clearTurnOverrideModel();
          }
          tempModel = null;
          tempProviderName = '';
        }
      } else if (tempAgent && tempAgent.model) {
        // 临时助手：显式绑定厂商优先；旧助手（无厂商绑定）默认沿用当前激活厂商，
        // 仅当激活厂商不包含该模型且能唯一匹配到其它已配置厂商时补齐厂商覆盖
        const resolved = resolveAgentProviderFromState(profilesState, tempAgent, tempAgent.model);
        if (resolved.profile && resolved.profileId && (tempAgent.providerProfileId || !resolved.fallbackToActive)) {
          tempProviderProfileId = resolved.profileId;
          tempProviderName = resolved.profile.name || '';
          tempProviderApiKey = resolved.profile.apiKey || '';
        }
      }
    } catch { /* 读取厂商配置失败：保留模型名，按当前厂商配置尝试 */ }
  }
  // 模型优先级：临时模型 > 临时助手绑定模型 > 会话模型
  let modelForSend = currentModelForSend;
  if (tempAgent && tempAgent.model) modelForSend = tempAgent.model;
  if (tempModel && tempModel.name) modelForSend = tempModel.name;

  // 未配置模型时不发请求：直接唤起配置向导，避免新用户只看到一条 401。
  // 放在生成中/后台运行态早退之后，保持既有「生成中」返回值优先级，且仍在任何状态变更与请求之前。
  // 临时模型来自独立厂商时按该厂商的配置校验，避免被当前厂商空白配置误拦。
  const cfgSnapshot = await chrome.storage.local.get(['apiKey', 'modelName']);
  const cfgApiKey = tempProviderProfileId
    ? tempProviderApiKey
    : decodeSecret(cfgSnapshot.apiKey);
  const cfgModelName = tempProviderProfileId ? modelForSend : cfgSnapshot.modelName;
  if (!isModelConfigured({ apiKey: cfgApiKey, modelName: cfgModelName })) {
    const { openOnboardingWizard } = await import('./onboarding-wizard.js');
    openOnboardingWizard();
    return { ok: false, reason: 'no_model_config' };
  }

  // 清除旧的恢复卡片和后台 checkpoint
  // 新任务开始意味着用户放弃之前的中断恢复
  _clearResumableFlagsForSession(mySessionId);
  // 同时删除后台存储的 checkpoint（IndexedDB + chrome.storage.local）
  chrome.runtime.sendMessage({ type: 'DELETE_CHECKPOINT', sessionId: mySessionId });

  // 阈值驱动的半自动压缩：占用达到阈值则先静默压缩一次；任何失败都放行本次发送
  // 压缩改的是面板当前会话的 state.activeCompaction，跨会话派发直接跳过
  if (isActive) {
    await runAutoCompactionBeforeSend({
      state,
      getRatio: () => computeCurrentUsage().usage?.ratio ?? 0,
      compact: runCompaction,
    });
  }

  if (isActive) {
    const welcomeMessage = chatContainer?.querySelector('.welcome-message');
    if (welcomeMessage) {
      welcomeMessage.remove();
    }
  }

  let finalText = text;
  const hasSelectedContext = inputCtx.selectedContextText && inputCtx.selectedContextText.trim();
  const hasQuotedContext = inputCtx.quotedContextText && inputCtx.quotedContextText.trim();

  // 收集上下文气泡信息，用于持久化保存和刷新恢复
  const contextBubbles = [];

  if (hasQuotedContext) {
    const quotedText = inputCtx.quotedContextText.trim();
    // 压缩大段引用内容，防止永久占据上下文空间
    const { compressed: compressedCtx, wasCompressed } = compressQuotedContext(quotedText);
    finalText = `[引用内容${wasCompressed ? '摘要' : ''}]\n${compressedCtx}\n\n[用户问题]\n${text}`;
    // 先添加独立引用内容气泡
    if (isActive) addContextBubble('quoted', quotedText, false);
    contextBubbles.push({ type: 'quoted', text: quotedText });
    // 批次消费：只清"本条快照携带的那份"（发送期间用户新挂的引用属于下一条消息）
    if (isActive && ctxFromInput && state.quotedContextText === inputCtx.quotedContextText) state.quotedContextText = '';
  } else if (hasSelectedContext) {
    const selectedText = inputCtx.selectedContextText.trim();
    const { compressed: compressedCtx, wasCompressed } = compressQuotedContext(selectedText);
    finalText = `[选中内容${wasCompressed ? '摘要' : ''}]\n${compressedCtx}\n\n[用户问题]\n${text}`;
    // 先添加独立选中内容气泡
    if (isActive) addContextBubble('selected', selectedText, false);
    contextBubbles.push({ type: 'selected', text: selectedText });
    // 批次消费：只清"本条快照携带的那份"（发送期间用户新挂的选中内容属于下一条消息）
    if (isActive && ctxFromInput && state.selectedContextText === inputCtx.selectedContextText) state.selectedContextText = '';
  }

  // 注入技能上下文（如果已选中技能，支持多技能）
  const skillContext = await getSkillContextText(inputCtx.selectedSkills);
  if (skillContext) {
    finalText = skillContext + finalText;
    // 添加技能上下文气泡（用户可见，每个技能一个气泡）
    for (const skill of (inputCtx.selectedSkills || [])) {
      if (isActive) {
        addContextBubble('skill', t('contextBubble.bubbleSkill', { name: skill.name, desc: skill.description ? '：' + skill.description : '' }), false);
      }
      contextBubbles.push({ type: 'skill', name: skill.name, description: skill.description || '' });
    }
    // 批次消费本条快照里的技能：只移除那批（发送期间用户新选的技能属于下一条消息）
    if (isActive) {
      const consumedSkills = new Set(inputCtx.selectedSkills || []);
      const keptSkills = state.selectedSkills.filter((s) => !consumedSkills.has(s));
      if (keptSkills.length !== state.selectedSkills.length) {
        state.selectedSkills = keptSkills;
        state.selectedSkillIndex = -1;
        renderSkillIndicator();
        refreshSkillPickedState();
      }
    }
  }

  // 注入 MCP 服务上下文（如果已选中 MCP 服务，支持多服务）
  // 被选中的服务本次请求强制下发（forcedMcpServerIds），绕过弹窗关闭/助手排除列表
  let forcedMcpServerIds = null;
  const mcpContext = getMcpContextText(inputCtx.selectedMcpServices);
  if (mcpContext) {
    const forcedIds = (inputCtx.selectedMcpServices || []).map(s => s.serverId).filter(Boolean);
    forcedMcpServerIds = forcedIds.length > 0 ? forcedIds : null;
    finalText = mcpContext + finalText;
    // 添加 MCP 上下文气泡（每个服务一个气泡，serverId 供重发时强制下发）
    for (const svc of (inputCtx.selectedMcpServices || [])) {
      if (isActive) addContextBubble('mcp', t('contextBubble.bubbleMcp', { name: svc.serverName }), false);
      contextBubbles.push({ type: 'mcp', serverName: svc.serverName, serverId: svc.serverId || '' });
    }
    // 批次消费本条快照里的 MCP 服务：只移除那批（发送期间用户新选的属于下一条消息）
    if (isActive) {
      const consumedMcp = new Set(inputCtx.selectedMcpServices || []);
      const keptMcp = state.selectedMcpServices.filter((s) => !consumedMcp.has(s));
      if (keptMcp.length !== state.selectedMcpServices.length) {
        state.selectedMcpServices = keptMcp;
        state.selectedMcpServiceIndex = -1;
        renderMcpIndicator();
        refreshMcpPickedState();
      }
    }
  }

  // 注入知识库检索上下文（如果已引用知识库）
  if ((inputCtx.knowledgeRefs || []).length > 0) {
    const refsSnapshot = inputCtx.knowledgeRefs.slice();
    // 检索期间锁定发送，防止重复提交（只锁面板当前会话）
    if (isActive) state.isGenerating = true;
    const searchingBubble = isActive
      ? addContextBubble('knowledge', t('contextBubble.bubbleKnowledgeSearching'), true)
      : null;
    let kbPayload = null;
    try {
      kbPayload = await buildKnowledgeContextText(rawText || t('sidePanel.defaultKnowledgeQuery'), refsSnapshot);
    } catch (err) {
      logger.warn('[SidePanel] knowledge search failed:', err);
    }
    if (searchingBubble && searchingBubble.parentNode) searchingBubble.remove();
    if (kbPayload) {
      finalText = kbPayload.text + finalText;
      if (isActive) renderKnowledgeContextBubbles(kbPayload.refs, kbPayload.failed === true);
      contextBubbles.push({ type: 'knowledge', refs: kbPayload.refs, failed: kbPayload.failed || undefined });
    }
    // 批次消费本条快照里的知识库引用：只移除那批（发送期间用户新引的属于下一条消息）
    if (isActive) {
      const consumedRefs = new Set(refsSnapshot);
      const keptRefs = state.knowledgeRefs.filter((r) => !consumedRefs.has(r));
      if (keptRefs.length !== state.knowledgeRefs.length) {
        state.knowledgeRefs = keptRefs;
        refreshKnowledgePickedState();
        renderKnowledgeIndicator();
      }
    }
  }

  // 注入网页上下文（如果已选中网页）
  if (inputCtx.selectedPage) {
    const page = inputCtx.selectedPage;
    const pageCtx = `[网页上下文]\n标题: ${page.title}\nURL: ${page.url}\ntabId: ${page.id}\n`;
    finalText = pageCtx + finalText;
    // 添加网页上下文气泡
    if (isActive) addContextBubble('page', t('contextBubble.bubblePage', { title: page.title, url: page.url }), false);
    contextBubbles.push({ type: 'page', title: page.title, url: page.url });
    // 批次消费本条快照里的网页：若用户已换成别的页面（引用不同），那是下一条的，不清
    if (isActive && state.selectedPage === inputCtx.selectedPage) clearPageSelection();
  }

  // 注入文件内容（发送给模型，但不显示在用户消息气泡中）
  // 是否已投递：用户消息一落进会话历史就置 true。
  // 之后的任何失败都不能让调用方重新投递，否则同一条用户消息会在会话里出现两次。
  // 队列接力据此分流：未投递 -> 回队重试；已投递 -> 结算 failed 进归档（可手动重新入队）。
  let delivered = false;

  const attachedFilesSnapshot = (inputCtx.attachedFiles || []).slice();
  // 贴图重取：图片只随本条消息发出，之后每轮请求前都会被 stripImagesFromContent 剥掉。
  // 快照（存图）+ 一行线索（告诉模型能重读第几张）缺一不可，否则第 2 轮起就彻底失忆。
  const attachedImagesSnapshot = (inputCtx.attachedImages || []).slice();
  // 图片快照中转：供 background 的 read_image 工具取图（失败不影响发送）。
  // 必须先落快照再拼文件清单与线索：序号/别名由快照当前状态决定，
  // 同名重传的新别名要写进清单块，模型才能 read_image 到正确的一份。
  let chatRange = null;
  if (attachedFilesSnapshot.length > 0 || attachedImagesSnapshot.length > 0) {
    try { chatRange = await saveDocImageSnapshot(mySessionId, attachedFilesSnapshot, attachedImagesSnapshot); }
    catch (e) { logger.warn('[Chat] save doc image snapshot failed:', e.message); }
  }
  if (attachedFilesSnapshot.length > 0) {
    const fileContent = buildFileContentText(attachedFilesSnapshot, chatRange && (chatRange.aliases || chatRange.fileAliases)
      ? { aliases: chatRange.aliases, fileAliases: chatRange.fileAliases }
      : undefined);
    if (fileContent) {
      finalText += fileContent;
    }
    // 收集文件信息用于持久化
    attachedFilesSnapshot.forEach(f => {
      if (f.status === 'done') {
        contextBubbles.push({ type: 'file', name: f.name, size: f.size, fileType: f.type });
      }
    });
  }
  const chatImageHint = buildChatImageHint(chatRange?.chatStart, chatRange?.chatCount);
  if (chatImageHint) finalText += chatImageHint;

  // 用户消息：激活会话走 DOM + 内存历史；非激活只登记到目标会话的独立历史（由 finally 统一落盘）
  const userMsgId = 'msg_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 8);
  const userMsgTimestamp = new Date().toISOString();
  // 本轮临时指定标注：只在临时指定实际生效时记录（历史回看可辨识哪一轮换过助手/模型）
  const usedAgentMeta = tempAgent
    ? {
      id: tempAgent.id,
      name: tempAgent.id === 'default' ? t('agentMgr.defaultAgentName') : (tempAgent.name || tempAgent.id),
      icon: tempAgent.icon || '🤖',
    }
    : null;
  // 实际生效的模型：临时模型 > 临时助手绑定模型（都未指定则沿用会话模型，不记录）
  const effectiveTempModelName = tempModel && tempModel.name
    ? tempModel.name
    : (tempAgent && tempAgent.model ? tempAgent.model : null);
  const usedModelMeta = effectiveTempModelName;
  const fromTempModel = !!(tempModel && tempModel.name);
  const fromTempAgentModel = !fromTempModel && !!(tempAgent && tempAgent.model);
  const usedProviderMeta = fromTempModel
    ? (tempProviderName || '')
    : (fromTempAgentModel ? (tempProviderName || activeProviderName) : '');
  const usedProviderIdMeta = fromTempModel
    ? (tempProviderProfileId || '')
    : (fromTempAgentModel ? (tempProviderProfileId || activeProviderProfileId) : '');
  const usedTurnMeta = (usedAgentMeta || usedModelMeta) ? {
    usedAgent: usedAgentMeta,
    usedModel: usedModelMeta,
    usedProvider: usedProviderMeta,
    usedProviderId: usedProviderIdMeta || '',
  } : null;
  // 消息历史存的是拼接后的完整上下文内容（附带上下文气泡信息）
  const userMsgEntry = {
    role: 'user',
    content: buildUserContent(finalText, inputCtx.attachedImages),
    messageId: userMsgId,
    timestamp: userMsgTimestamp,
    contextBubbles,
    usedAgent: usedAgentMeta || undefined,
    usedModel: usedModelMeta || undefined,
    usedProvider: usedProviderMeta || undefined,
    usedProviderId: usedProviderIdMeta || undefined,
  };
  if (isActive) {
    // 显示用户消息（仅展示用户输入的文字+文件标签，上下文内容已通过上方独立气泡展示）
    // rawTextContent 参数传入完整上下文格式，供编辑时恢复
    // attachedFilesSnapshot 用于渲染文件标签
    addMessage('user', buildUserContent(text, inputCtx.attachedImages), true, [], null, false, finalText, userMsgId, attachedFilesSnapshot, false, userMsgTimestamp, usedTurnMeta);
    state.messageHistory.push(userMsgEntry);
    saveChatHistory();
    // 默认提示词是系统补的，不进输入历史（否则按 ↑ 会翻出一句用户没写过的话）
    if (rawText) addToInputHistory(rawText);
    state.inputHistoryIndex = -1;
  } else {
    history.push(userMsgEntry);
  }
  delivered = true;
  // 单轮临时指定消费：仅当本条取自输入区时才清 state；只清与本次快照一致的值
  if (isActive && ctxFromInput && turnOverride) {
    consumeTurnOverrides(inputCtx.turnOverrides);
  }

  if (isActive && !opts.fromQueue) {
    // 队列派发时输入框里可能还有用户新写的草稿，不能清掉
    userInput.value = '';
    userInput.style.height = 'auto';
  }
  // 指示器/输入框前缀收尾：只处理"本条用掉的那份"
  //  - 两条 state 字段都空了 → 整块清掉（含输入框里的 [选中内容] 前缀）
  //  - 还剩一份（引用与选中同时挂载时本条只带走引用）→ 按 state 重绘：
  //    剩下的那份属于下一条消息，既不丢弃，也不让提示条停在已被消费的内容上

  if (isActive && (hasSelectedContext || hasQuotedContext)) {
    if (!state.quotedContextText && !state.selectedContextText) {
      clearSelectedContext();
    } else {
      refreshSelectionIndicatorFromState();
    }
  }

  // 标记该会话正在生成：跨会话派发同样要登记，接力调度据此判断"该会话忙"
  state.generatingSessionIds.add(mySessionId);
  document.dispatchEvent(new CustomEvent('generating-state-changed'));

  const loadingId = isActive ? addLoadingMessage() : null;

  // 单轮临时模型是用户本轮明确指定的模型，优先于图片识别默认模型
  const tempModelSelected = !!(tempModel && tempModel.name);
  const model = !tempModelSelected && state.enableImageInput && (inputCtx.attachedImages || []).length > 0
    ? (state.imageModelName || modelForSend)
    : modelForSend;

  // 图片已包含在本条 userContent 快照中：只移除"本条那批"并重绘预览栏。
  // 发送期间用户新挂的图片属于下一条消息，绝不能被这次清理带走（旧实现对整栏无差别清空）
  if (isActive && (inputCtx.attachedImages || []).length > 0) {
    const consumedImages = new Set(inputCtx.attachedImages);
    const keptImages = state.attachedImages.filter((img) => !consumedImages.has(img));
    if (keptImages.length !== state.attachedImages.length) {
      state.attachedImages = keptImages;
      renderImagePreviewsFromChat();
    }
  }

  // 文件已注入本条消息：只释放"本条那批"（revoke blob 句柄 + 重绘预览栏）
  if (isActive && attachedFilesSnapshot.length > 0) {
    const consumedFiles = new Set(attachedFilesSnapshot);
    const keptFiles = state.attachedFiles.filter((f) => !consumedFiles.has(f));
    if (keptFiles.length !== state.attachedFiles.length) {
      for (const f of state.attachedFiles) {
        if (consumedFiles.has(f) && f.dataUrl) URL.revokeObjectURL(f.dataUrl);
      }
      state.attachedFiles = keptFiles;
      renderFilePreviews();
    }
  }

  // 助手回复落到正确的位置：后台会话进它自己的历史，前台走内存 + DOM
  const commitAssistantEntry = (entry) => {
    if (!isActive) {
      history.push(entry);
      return;
    }
    // 生成期间用户切走了会话：内存历史此刻已属于新会话，不能 push，直接写回目标记录
    if (state.activeSessionId !== mySessionId) {
      appendMessageToSession(mySessionId, entry);
      return;
    }
    state.messageHistory.push(entry);
  };

  try {
    await ensureChatConfigLoaded();

    // 获取当前 Agent 及其工具/技能配置（跨会话取目标会话自己的助手；临时助手优先）
    const sessionAgentIdForSend = isActive ? state.activeAgentId : (sess.agentId || null);
    const currentAgent = await getCurrentAgentPrompt(tempAgent ? tempAgent.id : sessionAgentIdForSend);
    const agentToolIds = getCurrentAgentToolIds(currentAgent);
    const agentSkillIds = currentAgent?.skillIds ?? null;
    // 临时助手只作用于本轮请求，不能把它的工具/技能配置写回会话级 state
    if (isActive && !tempAgent) {
      state.activeAgentToolIds = agentToolIds;
      state.activeAgentSkillIds = agentSkillIds;
      // 同步当前助手的 MCP 服务排除列表（随请求下发给 background 做服务级过滤）
      state.activeAgentMcpExcludedServerIds = currentAgent ? (currentAgent.mcpExcludedServerIds ?? null) : null;
    }

    // 本次请求要下发的助手配置：提示词、工具白名单、技能、MCP 排除列表必须同源。
    // 跨会话派发时面板 state 上是另一个会话的助手，只读 state 就会出现
    // “提示词是目标助手的、工具集是面板助手的”这种半截错配。
    const agentForSend = {
      agentId: isActive ? state.activeAgentId : (sess.agentId || null),
      agentToolIds,
      agentSkillIds,
      agentMcpExcludedServerIds: currentAgent ? (currentAgent.mcpExcludedServerIds ?? null) : null,
    };
    // 临时助手覆盖本轮下发的 agentId（提示词/工具/技能已按它取，这里保持一致）
    if (tempAgent) agentForSend.agentId = tempAgent.id;

    logger.debug('[SidePanel] sendmessagedebuginfo:');
    logger.debug('  - agent:', currentAgent ? currentAgent.name : 'default assistant');
    logger.debug('  - agentToolIds:', agentToolIds);
    logger.debug('  - isolateChat:', state.isolateChat);
    logger.debug('  - chatConfig:', state.chatConfig);
    logger.debug('  - messageHistory.length:', history.length);

    let messages = [
      {
        role: 'system',
        // 目标会话可能不是面板当前会话（队列接力/后台会话），目录必须按它解析
        content: await getSystemPrompt(currentAgent, { sessionId: mySessionId })
      }
    ];

    if (state.isolateChat) {
      // Token 预算驱动：使用实际系统提示词 token 数而非固定估算值
      const configuredWindow = 0;
      const actualSystemTokens = estimateTokens(messages[0]?.content || '');
      const contextWindow = getContextWindow(model, configuredWindow, state.customModelMap);
      // 消息预算 = 上下文窗口 - 实际系统提示词 - 输出预留(4096) - 安全余量(2000)
      const messageBudget = contextWindow - actualSystemTokens - 4096 - 2000;
      // 历史消息占用预算的 70%（预留给工具结果和模型输出）
      const historyBudget = Math.floor(messageBudget * 0.7);

      // 记忆层 / 窗口层 / 压缩层 / 预算层统一由共享函数处理（与指示器预览同源）
      const currentMsg = history[history.length - 1];
      const selection = selectHistoryForSend(history.slice(0, -1), {
        isolateChat: true,
        maxMemoryMessages: state.chatConfig.maxMemoryMessages,
        compaction: activeCompactionForSend,
        // 与指示器/直发链路同源：超过 70% 历史预算时裁剪并以规则摘要替代
        historyBudget,
        currentMessage: currentMsg,
        includeExecutionEvidence: state.chatConfig.executionEvidenceEnabled !== false,
      });

      // 压缩摘要注入 system prompt（S 受 preserveSystem 保护，不会被自动裁剪丢弃）
      applyCompactionInjection(messages, selection, activeCompactionForSend, logger);
      // 被预算裁剪消息的规则摘要注入 system prompt（现有兜底逻辑保留）
      if (selection.historySummaryText) {
        messages[0] = { ...messages[0], content: messages[0].content + '\n\n' + selection.historySummaryText };
      }
      logger.debug(`[SidePanel] history selection: keep ${selection.keptHistory.length}/${history.length - 1}, trimmed ${selection.trimmedCount}, compactionApplied: ${selection.compactionApplied}`);

      messages = [...messages, ...selection.messages];
      // 剥离历史消息中的旧图片数据，只保留当前最新消息的图片
      for (let i = 0; i < messages.length - 1; i++) {
        messages[i] = { ...messages[i], content: stripImagesFromContent(messages[i].content) };
      }
    } else {
      // 构建用户消息 content（支持图片附件；用发送批次快照，state 可能已被消费或被用户新挂）
      const userContent = buildUserContent(finalText, inputCtx.attachedImages);
      messages.push({ role: 'user', content: userContent });
    }

    // DeepSeek / Kimi / GLM 等需要保留历史思考的模型：完整回传历史 assistant 的 reasoning_content
    if (requiresReasoningContentHistory(model)) {
      messages = attachReasoningContentToHistory(messages);
    }

    // 临时助手的温度/topP 若已定义则覆盖本轮采样参数（不改会话设置）
    const tempAgentTemp = tempAgent && tempAgent.temperature !== null && tempAgent.temperature !== undefined
      ? tempAgent.temperature
      : undefined;
    const tempAgentTopP = tempAgent && tempAgent.topP !== null && tempAgent.topP !== undefined
      ? tempAgent.topP
      : undefined;
    const apiParams = await getApiParams(isActive ? null : { temperature: sess.temperature, topP: sess.topP, reasoningEffort: sess.reasoningEffort });
    if (tempAgentTemp !== undefined) apiParams.temperature = parseFloat(tempAgentTemp.toFixed(2));
    if (tempAgentTopP !== undefined) apiParams.top_p = parseFloat(tempAgentTopP.toFixed(2));
    // 助手级推理强度优先于会话/全局取值（仅临时助手与跨会话目标会话助手需要显式带入）
    const agentForSendEffort = (tempAgent || !isActive) && currentAgent && currentAgent.reasoningEffort
      ? currentAgent.reasoningEffort
      : '';
    if (agentForSendEffort) apiParams.reasoningEffort = agentForSendEffort;
    // 跨厂商：临时模型按选择器解析的厂商，临时助手/目标会话助手按助手绑定厂商下发
    // （后台按 profileId 取该厂商 apiBase/apiKey，不改当前激活配置）
    if (tempProviderProfileId && modelForSend) {
      apiParams.providerProfileId = tempProviderProfileId;
    } else if (!isActive && !tempAgent && currentAgent && currentAgent.model && currentAgent.model === modelForSend) {
      // 跨会话派发到历史会话助手：显式绑定优先；旧助手未绑定厂商时按模型归属补齐，
      // 匹配不到则不覆盖厂商，沿用当前激活厂商 + 助手原模型兜底
      try {
        const profilesState = await getModelProfilesState();
        const resolved = resolveAgentProviderFromState(profilesState, currentAgent, modelForSend);
        if (resolved.profileId && (currentAgent.providerProfileId || !resolved.fallbackToActive)) {
          apiParams.providerProfileId = resolved.profileId;
        }
      } catch { /* 回落当前激活厂商 */ }
    }
    if (isActive) apiParams._loadingId = loadingId;  // 用于 STREAM_START 时准确定位当前会话的 loading 消息

    // 目标模式：把本轮用户输入交给后台换成权威 goal 快照随 CALL_API 下发。
    // 语义与两条入口全部收在后台 / goal-panel：已有可推进目标 → 追加为约束（累加不替换），
    // 否则以本轮文本新开一个目标；🎯 开关没亮时还会走一次确定性意图识别。
    // 用原始 text 而不是 finalText —— 后者已经拼上了引用/选中/技能/MCP/知识库/网页/文件内容，
    // 塞进 objective 会污染目标描述。
    // 不能在这里用 state.goalMode 做门控：那等于只支持开关入口，意图识别就白实现了。
    if (isActive) {
      try {
        // 附件清单只传「有什么」：正文仍只走 finalText（objective 用原始 text），
        // 但目标必须知道「这个任务依赖哪些看不见的东西」——图片从第 2 次 API 调用起就被剥掉。
        const goal = await prepareGoalForSend({
          sessionId: mySessionId,
          text,
          attachments: summarizeGoalAttachments(inputCtx),
        });
        if (goal) apiParams.goal = goal;
      } catch (e) {
        logger.warn('[SidePanel] prepare goal for send failed:', e?.message);
      }
    }

    // 上下文压力评估 + 主动裁剪：critical 压力时裁剪到安全范围内
    const configuredWindow = 0;
    const msgTokens = estimateMessagesTokens(messages);
    const contextWindow = getContextWindow(model, configuredWindow, state.customModelMap);
    const pressure = assessContextPressure(msgTokens, contextWindow);
    logger.debug(`[SidePanel] send context: ${msgTokens} tokens (message: ${messages.length} ), pressure: ${pressure.level}(${Math.round(pressure.ratio * 100)}%)`);

    if (pressure.level === 'critical') {
      logger.warn('[SidePanel] context pressure too high,maindynamictrimming...');
      // 使用实际系统提示词 + 工具定义 token，而非固定估算值
      const actualSysTokens = estimateTokens(messages[0]?.content || '');
      // MCP 已改为服务级下发：按「本次生效的 MCP 工具数」补充工具 token 预算
      const openMcpToolCount = await countEffectiveMcpTools(forcedMcpServerIds);
      const actualToolTokens = (enabledToolsForSend.length + openMcpToolCount) * 200;
      const budget = contextWindow - actualSysTokens - actualToolTokens - 4096 - 2000;
      const trimResult = trimMessagesByBudget(messages, Math.max(budget, 2000), { generateSummary: false });
      messages = trimResult.messages;
      logger.warn(`[SidePanel] proactively trimmed: ${msgTokens} → ${estimateMessagesTokens(messages)} tokens (${trimResult.trimmedCount} )`);
    }

    let content, executionLog, reflectionScore, reasoningContent = null, wasRevised = false, wasStreamed = false;
    let streamingHtml = null;
    let streamingConnected = true;
    let streamingMsgId = null;
    let budgetEnded = false;

    try {
      const result = await callApi(messages, model, useToolsForSend, apiParams, { forcedMcpServerIds, sessionId: mySessionId, agent: agentForSend });
      content = result.content;
      executionLog = result.executionLog || [];
      reflectionScore = result.reflectionScore;
      reasoningContent = result.reasoningContent || null;
      wasRevised = result.wasRevised || false;
      wasStreamed = result.wasStreamed || false;
      streamingHtml = result.streamingHtml || null;
      streamingConnected = result.streamingConnected !== undefined ? result.streamingConnected : true;
      streamingMsgId = result.streamingMsgId || null;
      // 预算撞线软着陆：成功返回但预算已尽（内容即「部分完成 + 缺项」报告），标记为可续跑（budget 语义）
      budgetEnded = result.budgetEnded === true;
    } catch (errorResult) {
      // 不在前台（本来就是后台派发，或生成期间用户切走了会话）
      if (!isActive || state.activeSessionId !== mySessionId) {
        // 保存结果到目标会话的历史中，不修改当前 DOM
        // 中断的任务标记 resumable，供切回时显示"继续执行"按钮
        const resumable = !!errorResult.checkpoint || errorResult.swRestarted ||
                          errorResult.message === t('chatMsg.errTaskStopped');
        const entryContent = errorResult.message === t('chatMsg.errTaskStopped')
          ? t('chatResume.taskCancelled')
          : (errorResult.swRestarted ? t('chat.taskInterruptedSwRestart') : mapApiErrorToUserMessage(errorResult.message));
        commitAssistantEntry({ role: 'assistant', content: entryContent, executionLog: errorResult.executionLog || [], resumable });
        // 后台写入后清除该会话的 DOM 缓存，确保切回时能看到最新消息
        document.dispatchEvent(new CustomEvent('session-cache-invalidate', { detail: { sessionId: mySessionId } }));
        if (loadingId) removeLoadingMessage(loadingId);
        state.substituteLoadingIds.delete(mySessionId);
        return { ok: false, delivered: true, reason: 'inactive' };
      }

      // 用户主动取消：显示取消记录，但不作为错误
      if (errorResult.message === t('chatMsg.errTaskStopped')) {
        if (loadingId) removeLoadingMessage(loadingId);
        state.substituteLoadingIds.delete(mySessionId);
        const { messageId } = addMessage('assistant', t('chatResume.taskCancelled'), false, errorResult.executionLog || [], null, false, null, null, [], true);
        state.messageHistory.push({ role: 'assistant', content: t('chatResume.taskCancelled'), executionLog: errorResult.executionLog || [], messageId, resumable: true });
        saveChatHistory();
        return { ok: false, delivered: true, reason: 'cancelled' };
      }

      // SW 重启：后台服务异常，但 checkpoint 可能存在
      if (errorResult.swRestarted) {
        if (loadingId) removeLoadingMessage(loadingId);
        state.substituteLoadingIds.delete(mySessionId);
        const resumable = !!errorResult.checkpoint;
        const { messageId } = addMessage('assistant', t('chat.taskInterruptedSwRestart'), false, errorResult.executionLog || [], null, false, null, null, [], resumable);
        state.messageHistory.push({ role: 'assistant', content: t('chat.taskInterruptedSwRestart'), executionLog: errorResult.executionLog || [], messageId, resumable });
        saveChatHistory();
        // SW 重启视为失败：播放失败音效 + 桌面通知（用户主动取消已在上一分支处理）
        playFailureFeedback(mySessionId, t('chat.taskInterruptedSwRestart'), text);
        return { ok: false, delivered: true, reason: 'sw_restarted' };
      }

      if (loadingId) removeLoadingMessage(loadingId);
      state.substituteLoadingIds.delete(mySessionId);

      // 网络/超时错误给用户更友好的提示（覆盖 Chrome "Failed to fetch" 等浏览器网络错误文案）
      content = mapApiErrorToUserMessage(errorResult.message);
      executionLog = errorResult.executionLog || [];

      // 普通错误也可能存在 checkpoint（reactLoop catch 块会保存）
      const { messageId } = addMessage('assistant', content, true, executionLog, reflectionScore, false, null, null, [], true);

      state.messageHistory.push({ role: 'assistant', content: content, executionLog: executionLog, reflectionScore: reflectionScore, messageId, resumable: true });

      // 一般错误（网络/超时/API 错误）：播放失败音效 + 桌面通知；用户主动取消已在前面分支 return，不会到达此处
      playFailureFeedback(mySessionId, content, text);
      return { ok: false, delivered: true, reason: 'error' };
    }

    // 不在前台（成功路径）：结果写回目标会话，不碰 DOM
    if (!isActive || state.activeSessionId !== mySessionId) {
      const msgEntry = { role: 'assistant', content: content, executionLog: executionLog, reflectionScore: reflectionScore, reasoningContent: reasoningContent, wasRevised: wasRevised, resumable: budgetEnded ? 'budget' : false, messageId: streamingMsgId || ('msg_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 8)) };
      if (wasStreamed && streamingHtml) {
        msgEntry.htmlContent = streamingHtml;
      }
      commitAssistantEntry(msgEntry);
      // 后台写入后清除该会话的 DOM 缓存，确保切回时能看到最新消息
      document.dispatchEvent(new CustomEvent('session-cache-invalidate', { detail: { sessionId: mySessionId } }));
      if (loadingId) removeLoadingMessage(loadingId);
      state.substituteLoadingIds.delete(mySessionId);
      return { ok: true, delivered: true };
    }

    let assistantMsgId = null;

    // 流式输出已渲染消息，跳过 removeLoadingMessage 和 addMessage
    // 但如果 streamingHtml 为 null（流式输出中断），降级为非流式渲染
    if (!wasStreamed || !streamingHtml) {
      if (loadingId) removeLoadingMessage(loadingId);

      // 清理切回会话时创建的替代加载指示器
      if (state.substituteLoadingIds.has(mySessionId)) {
        removeLoadingMessage(state.substituteLoadingIds.get(mySessionId));
        state.substituteLoadingIds.delete(mySessionId);
      }

      if (!wasStreamed) {
        const { element: messageDiv, messageId } = addMessage('assistant', content, true, executionLog, reflectionScore, wasRevised, null, null, [], budgetEnded ? 'budget' : false);
        assistantMsgId = messageId;
        await renderMessageMermaid(messageDiv);
        // 非流式模式下，内容一次性到达，若用户已上滚则显示 badge 提醒
        notifyNonStreamContentArrived();
      } else {
        // 流式模式下仅清理可能的残留
        if (state.substituteLoadingIds.has(mySessionId)) {
          removeLoadingMessage(state.substituteLoadingIds.get(mySessionId));
          state.substituteLoadingIds.delete(mySessionId);
        }
        assistantMsgId = streamingMsgId;
      }
    } else {
      // 流式模式且 streamingHtml 存在，使用流式消息的 messageId
      assistantMsgId = streamingMsgId;
    }

    // 流式成功路径不走 addMessage（元素已由 finalizeStreamingMessage 收尾），
    // 预算软着陆的续跑入口必须在这里补挂：否则用户当下没有「继续执行」可点，
    // 必须先切会话/刷新（那条路径靠 restoreMessageFromHtml 补按钮）才出现
    if (budgetEnded) {
      const streamedEl = assistantMsgId ? document.querySelector(`[data-message-id="${assistantMsgId}"]`) : null;
      _mountResumeButton(streamedEl, 'budget');
    }

    // 保存消息历史：流式模式下捕获完整 HTML 用于持久化
    const msgEntry = { role: 'assistant', content: content, executionLog: executionLog, reflectionScore: reflectionScore, reasoningContent: reasoningContent, wasRevised: wasRevised, resumable: budgetEnded ? 'budget' : false, messageId: assistantMsgId };
    if (wasStreamed && streamingHtml) {
      msgEntry.htmlContent = streamingHtml;
      // 如果流式元素不在 DOM 中（用户切换过会话导致 DOM 被清空），重新渲染
      // 但首先检查 DOM 中是否已存在相同 messageId 的消息，防止重复渲染
      if (!streamingConnected) {
        const existingEl = document.querySelector(`[data-message-id="${assistantMsgId}"]`);
        if (!existingEl) {
          // 预算软着陆时这次重渲染就是用户唯一能看到的回复：上面的 _mountResumeButton 因为
          // 元素当时不在 DOM 里已经放弃了挂载，这里不把 resumable 传下去，用户就会看到
          // 「部分完成」报告却没有任何续跑入口（必须切会话/刷新才出现）
          const restoredEl = restoreMessageFromHtml(streamingHtml, assistantMsgId, budgetEnded ? 'budget' : false, false, msgEntry);
          attachMessageRecord(restoredEl, msgEntry);
          bindExecutionLogDelegate();
          bindReflectionBadgeDelegate();
          const chatContainerEl = document.getElementById('chatContainer');
          if (chatContainerEl) chatContainerEl.scrollTop = chatContainerEl.scrollHeight;
        }
      }
    }

    state.messageHistory.push(msgEntry);
    // 广播回答完成（推荐追问等后置增强功能订阅；错误/取消路径已在上面提前 return）
    notifyAssistantAnswerCompleted(mySessionId, assistantMsgId);

    // 回答成功完成：触发用户配置的反馈（音效 / 彩带 + 桌面通知），错误路径已在 catch 中提前 return，不会到达此处
    playCompletionFeedback(mySessionId, text);
    return { ok: true, delivered: true };

  } catch (error) {
    logger.error('[SidePanel] sendMessage exception:', error?.message || error);
    // 异常发生在用户消息落地之前 -> delivered=false，调用方回队重试；否则按已投递处理
    return { ok: false, delivered, reason: error?.message || 'exception' };
  } finally {
    if (isActive) {
      // 合并在此处统一保存，减少 IndexedDB 写入次数
      saveChatHistory();
    } else {
      // 后台派发：把本轮新增的消息整批写回目标会话（不碰 state / 当前会话）
      await persistSessionState(mySessionId, {
        messageHistory: history,
        model: sess.model,
        useTools: sess.useTools,
        enabledTools: sess.enabledTools,
        agentId: sess.agentId,
        temperature: sess.temperature,
        topP: sess.topP,
        activeCompaction: sess.contextCompaction,
        // 目录绑定随写回保持目标会话自己的值（不因面板切走而被串改）
        workdir: sess.workdir,
        workdirAgentId: sess.workdirAgentId,
        // 目标模式开关属于会话状态，后台派发写回时要保留目标会话自己的值
        goalMode: sess.goalMode,
      });
      document.dispatchEvent(new CustomEvent('session-cache-invalidate', { detail: { sessionId: mySessionId } }));
    }
    // 统一收尾：清生成态 + 标记完成 + 广播事件 + 通知队列接力
    notifyGenerationEnded(mySessionId);
      // 图片已在发送时按批次消费：这里绝不能再整栏清空——
      // 生成结束时用户可能刚为下一条消息挂好图片，无条件清空就是静默丢上下文
    if (isActive) {
      userInput.focus();
    }
  }
}

// 处理选中文本 AI 搜索：复用现有的选中内容上下文机制
export function triggerSelectionSearch(prompt, selectedText) {
  const userInput = document.getElementById('userInput');
  
  if (!selectedText || state.isGenerating) {
    logger.debug('[SidePanel] triggerSelectionSearch skip:', { hasText: !!selectedText, isGenerating: state.isGenerating });
    return;
  }
  
  // 设置选中内容上下文（复用现有机制，会显示上下文气泡 + [选中内容] 格式）
  state.selectedContextText = selectedText;
  state.quotedContextText = '';
  
  // 设置输入框内容为搜索提示词
  const searchPrompt = t('chatMsg.searchPrompt');
  userInput.value = searchPrompt;
  userInput.dispatchEvent(new Event('input'));
  
  // 发送消息（sendMessage 内部会同步处理 selectedContextText，生成 [选中内容]...[用户问题] 格式）
  sendMessage();
}

// 填充侧边栏输入框（不自动发送，由用户决定是否发送）
export function fillSidePanelInput(text) {
  const userInput = document.getElementById('userInput');
  if (!userInput || !text) return;
  
  userInput.value = text;
  userInput.dispatchEvent(new Event('input'));
  userInput.focus();
}

/**
 * 发送推荐追问（纯文本直发）：
 * 不消费/不清空输入区草稿与上下文（引用、选中内容、技能、附件），也不中断语音输入。
 * @param {string} text - 推荐追问文本
 * @returns {Promise<{ok:boolean, delivered?:boolean, reason?:string}>} 发送结果
 */
export async function sendSuggestedQuestion(text) {
  const question = String(text || '').trim();
  if (!question) return { ok: false, reason: 'empty' };
  if (!state.activeSessionId) return { ok: false, reason: 'no_session' };
  if (state.generatingSessionIds.has(state.activeSessionId)) return { ok: false, reason: 'generating' };
  try {
    return await sendMessage({ text: question, fromQueue: true, context: EMPTY_INPUT_CONTEXT });
  } catch (err) {
    logger.warn('[SidePanel] send suggested question failed:', err?.message || err);
    return { ok: false, reason: err?.message || 'exception' };
  }
}

const directSendRequestIds = new Set();

// 直接发送文本到侧边栏（填充输入框并自动发送，可选带上选中文本上下文）
export async function directSend(text, selectedText = '', requestId = '') {
  // 实时消息与 pending 恢复可能在等待聊天历史期间汇合；isGenerating 尚未置位，
  // 只能靠请求 ID 在去重后放行一次，否则两次发送会在 callApi 中互相替代。
  if (requestId) {
    if (directSendRequestIds.has(requestId)) return;
    directSendRequestIds.add(requestId);
    if (directSendRequestIds.size > 100) {
      directSendRequestIds.delete(directSendRequestIds.values().next().value);
    }
  }
  await chatHistoryReady;
  const userInput = document.getElementById('userInput');
  if (!userInput || !text) return;
  
  // 设置选中内容上下文
  if (selectedText) {
    state.selectedContextText = selectedText;
    state.quotedContextText = '';
  }

  // 生成中：不再静默丢弃，改为入队（连同刚设置的选中上下文一起快照）
  if (state.isGenerating) {
    userInput.value = text;
    userInput.dispatchEvent(new Event('input'));
    await enqueueFromInput();
    return;
  }
  
  userInput.value = text;
  userInput.dispatchEvent(new Event('input'));
  userInput.focus();
  sendMessage();
}

// ============================================================
// 消息渲染
// ============================================================

export function addContextBubble(type, contextText, scroll = true, hits = null) {
  const chatContainer = document.getElementById('chatContainer');
  const bubbleDiv = document.createElement('div');
  bubbleDiv.className = 'user-context-bubble';
  bubbleDiv.dataset.role = 'context';
  
  const icon = type === 'quoted' ? '💬' : (type === 'skill' ? '🧩' : (type === 'mcp' ? '🔌' : (type === 'page' ? '🌐' : (type === 'file' ? '📎' : (type === 'knowledge' ? '📚' : '📌')))));
  const label = type === 'quoted' ? t('contextBubble.labelQuoted') : (type === 'skill' ? t('contextBubble.labelSkill') : (type === 'mcp' ? t('contextBubble.labelMcp') : (type === 'page' ? t('contextBubble.labelPage') : (type === 'file' ? t('contextBubble.labelFile') : (type === 'knowledge' ? t('contextBubble.labelKnowledge') : t('contextBubble.labelSelection'))))));

  // 知识库气泡带命中明细时：展开区渲染条目列表（分数徽章 + 内容，单条可再展开全文）
  // 模板须打平（不留缩进换行）：展开区为 pre-wrap，模板空白会被渲染成真实空行
  let contentHtml = escapeHtml(contextText);
  if (type === 'knowledge' && Array.isArray(hits) && hits.length > 0) {
    const hitItems = hits.map(h => {
      const scoreText = typeof h.score === 'number' ? h.score.toFixed(3) : '';
      const scoreHtml = scoreText ? `<span class="kb-bubble-hit-score">${scoreText}</span>` : '';
      // 截断提示：与注入给模型的 KB_HIT_MAX_CHARS 截断严格对应，展示模型实际收到的版本
      const truncatedHtml = h.truncated
        ? `<span class="kb-bubble-hit-truncated" title="${t('contextBubble.kbHitTruncatedTitle')}">${t('contextBubble.kbHitTruncated', { total: h.fullLength || 0, kept: KB_HIT_MAX_CHARS })}</span>`
        : '';
      return `<div class="kb-bubble-hit"><div class="kb-bubble-hit-text" title="${t('contextBubble.kbHitToggle')}">${scoreHtml}${escapeHtml(h.content || '')}</div>${truncatedHtml}</div>`;
    }).join('');
    const truncatedCount = hits.filter(h => h.truncated).length;
    const truncatedBadge = truncatedCount > 0
      ? `<span class="kb-bubble-truncated-badge">${t('contextBubble.kbHitTruncatedBadge', { count: truncatedCount })}</span>`
      : '';
    contentHtml = `<div class="kb-bubble-summary">${escapeHtml(contextText)}${truncatedBadge}</div>${hitItems}`;
  }

  bubbleDiv.innerHTML = `
    <div class="context-bubble-inner">
      <div class="context-bubble-header" title="${t('contextBubble.clickToExpand')}">
        <span class="context-icon">${icon}</span>
        <span class="context-type">${label}</span>
      </div>
      <div class="context-bubble-content">${contentHtml}</div>
    </div>
  `;
  
  const headerEl = bubbleDiv.querySelector('.context-bubble-header');
  const contentEl = bubbleDiv.querySelector('.context-bubble-content');
  headerEl.addEventListener('click', (e) => {
    e.stopPropagation();
    contentEl.classList.toggle('expanded');
  });

  // 命中条目点击展开/收起全文（仅知识库卡片）
  if (type === 'knowledge') {
    bubbleDiv.querySelectorAll('.kb-bubble-hit-text').forEach(hitEl => {
      hitEl.addEventListener('click', (e) => {
        e.stopPropagation();
        hitEl.classList.toggle('expanded');
      });
    });
  }
  
  chatContainer.appendChild(bubbleDiv);
  
  if (scroll) {
    chatContainer.scrollTop = chatContainer.scrollHeight;
  }
  
  return bubbleDiv;
}

// 剥离用户消息中注入的技能上下文（仅显示用，messageHistory 保留完整内容供 AI 使用）
// 覆盖中英双语三种格式（前缀随界面语言而定）：
//   Agent Skill 成功: [已选技能: name - desc]/[Selected skill: name - desc]\n<完整技能说明>\n\n<锚定句>\n
//   Agent Skill 降级: ...\n请使用 `agent_skill`（action=load）...处理以下问题。\n
//                    / ...\nPlease use `agent_skill` (action=load) ... handle the following problem.\n
//   Workflow Skill:    ...\n请使用 `agent_skill`（action=run）...处理以下问题[，调用参数：...]。\n
//                    / ...\nPlease use `agent_skill` (action=run) ... handle the following problem[, parameters: ...].\n
function stripSkillContext(text) {
  // 多技能时循环剥离串首的每个技能段，直到无残留（与注入顺序配合）
  let out = text;
  let prev;
  do {
    prev = out;
    out = out
      // Agent Skill 成功：完整说明直到锚定句结束（中/英）
      // 锚定句中间内容可能跨行，使用 [\s\S]*? 非贪婪匹配
      .replace(/^\[(?:已选技能|Selected skill): [^\]]+\]\n[\s\S]*?(?:请根据上述技能说明[\s\S]*?处理以下问题[：:]|Please use the relevant tools[\s\S]*?handle the following problem[.:])\s*\n/, '')
      // Agent 降级 / Workflow：单行提示句（中/英）
      .replace(/^\[(?:已选技能|Selected skill): [^\]]+\]\n(?:请|Please)[^\n]*(?:处理以下问题|handle the following problem)[^。\n]*。?\s*\n/, '');
  } while (out !== prev);
  return out;
}

// 剥离用户消息中注入的 MCP 服务上下文（仅显示用，messageHistory 保留完整内容）
// 多服务时循环剥离串首的每个 MCP 段（格式见 skill-selector 的 selectedMcpContext）
function stripMcpContext(text) {
  let out = text;
  let prev;
  do {
    prev = out;
    out = out.replace(/^\[(?:已选MCP服务|Selected MCP service):\s*[^\]]+\]\n(?:请使用「[^」]+」MCP服务来处理以下问题：|Please use the "[^"]+" MCP service to handle the following problem:)\s*\n/, '');
  } while (out !== prev);
  return out;
}

// 预算软着陆终态判定：resumable 标记为 'budget' 时「继续执行」按钮与弹窗使用专属文案
const _isBudgetResume = (el) => !!el && el.dataset.resumable === 'budget';

export function addMessage(role, content, scroll = true, executionLog = [], reflectionScore = null, wasRevised = false, rawTextContent = null, existingMessageId = null, attachedFiles = [], resumable = false, existingTimestamp = undefined, turnMeta = null) {
  const chatContainer = document.getElementById('chatContainer');
  const messageDiv = document.createElement('div');
  messageDiv.className = `message ${role}`;
  
  // 时间戳三态：undefined=新消息（生成当前时间）；字符串=恢复历史消息（原始发问时间）；null=改版前旧消息（无真实时间不显示）
  const timestamp = existingTimestamp === undefined ? new Date().toISOString() : (existingTimestamp || null);
  if (timestamp) {
    messageDiv.dataset.timestamp = timestamp;
  }
  const messageId = existingMessageId || 'msg_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 8);
  messageDiv.dataset.messageId = messageId;

  // 提取纯文本内容用于显示（content 可能是数组格式，当包含图片时）
  // 贴图线索是给模型看的内部指令：历史回放同样走这里，展示前必须剥掉
  const rawDisplayContent = Array.isArray(content)
    ? content.filter(c => c.type === 'text').map(c => c.text).join('')
    : content;
  const displayContent = role === 'user' ? stripChatImageHint(rawDisplayContent) : rawDisplayContent;
  const hasImages = Array.isArray(content) && content.some(c => c.type === 'image_url');

  // 存储原始内容 / 纯文本 / 执行日志：小体积保留 DOM 属性兼容旧逻辑，
  // 大体积只留在内存记录里，避免 DOM 与快照长期持有大字符串（重会话切会话内存峰值）
  writeMessageDatasetAttrs(messageDiv, { role, content, executionLog, messageId, rawTextContent });
  
  const textContent = displayContent;
  if (wasRevised) {
    messageDiv.dataset.wasRevised = 'true';
  }
  
  if (role === 'assistant') {
    messageDiv.innerHTML = formatMessageContent(content);
    const footer = document.createElement('div');
    footer.className = 'message-footer';
    
    const footerCopyBtn = document.createElement('button');
    footerCopyBtn.className = 'copy-btn';
    footerCopyBtn.title = t('chatStream.copyMarkdown');
    footerCopyBtn.setAttribute('aria-label', t('common.copy'));
    footerCopyBtn.innerHTML = [
      '<svg viewBox="0 0 16 16" fill="currentColor">',
      '<path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25zM5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25z"/>',
      '</svg>',
      `<span>${t('common.copy')}</span>`
    ].join('');
    footerCopyBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      copyAssistantMessage(messageDiv, footerCopyBtn, e);
    });
    
    footer.appendChild(footerCopyBtn);
    
    const quoteBtn = document.createElement('button');
    quoteBtn.className = 'quote-btn';
    quoteBtn.title = t('chat.quoteTitle');
    quoteBtn.setAttribute('aria-label', t('chat.quote'));
    quoteBtn.innerHTML = [
      '<svg t="1781246498458" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="9645" width="14" height="14"><path d="M156.09136 606.57001a457.596822 457.596822 0 0 1 221.680239-392.516385 50.844091 50.844091 0 1 1 50.844091 86.943396 355.90864 355.90864 0 0 0-138.804369 152.532274h16.77855a152.532274 152.532274 0 1 1-152.532274 152.532274z m406.752731 0a457.596822 457.596822 0 0 1 221.680239-392.007944 50.844091 50.844091 0 1 1 50.844091 86.943396 355.90864 355.90864 0 0 0-138.804369 152.532274h16.77855a152.532274 152.532274 0 1 1-152.532274 152.532274z" fill="#8a8a8a" p-id="9646"></path></svg>',
      `<span>${t('chat.quote')}</span>`
    ].join('');
    quoteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      quoteAndAsk(messageDiv);
    });
    
    footer.appendChild(quoteBtn);

    // 语音朗读按钮：仅正文足够且非代码主导的回答显示
    const speakBtn = createSpeakButton(messageDiv);
    if (speakBtn) footer.appendChild(speakBtn);

    // 全屏查看按钮（点击由 message-fullscreen 的 document 委托处理，无需此处绑定）
    footer.appendChild(createFullscreenButton());
    
    const exportMenuContainer = document.createElement('div');
    exportMenuContainer.className = 'export-menu-container';
    
    const exportTriggerBtn = document.createElement('button');
    exportTriggerBtn.className = 'export-trigger-btn';
    exportTriggerBtn.title = t('chat.export');
    exportTriggerBtn.setAttribute('aria-label', t('chat.export'));
    exportTriggerBtn.innerHTML = `<svg t="1781245244396" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="5115" width="14" height="14"><path d="M496.213333 739.84c2.133333 2.133333 4.693333 3.84 7.68 5.12 0.853333 0.426667 2.133333 0.426667 2.986667 0.853333 1.706667 0.426667 2.986667 0.853333 4.693333 0.853334 5.546667 0 11.093333-2.133333 14.933334-6.4l256-256c8.533333-8.533333 8.533333-21.76 0-30.293334s-21.76-8.533333-30.293334 0L533.333333 674.133333V128c0-11.946667-9.386667-21.333333-21.333333-21.333333s-21.333333 9.386667-21.333333 21.333333v545.706667l-219.306667-219.306667c-8.533333-8.533333-21.76-8.533333-30.293333 0s-8.533333 21.76 0 30.293333l255.146666 255.146667zM768 874.666667H256c-11.946667 0-21.333333 9.386667-21.333333 21.333333s9.386667 21.333333 21.333333 21.333333h512c11.946667 0 21.333333-9.386667 21.333333-21.333333s-9.386667-21.333333-21.333333-21.333333z" fill="#8a8a8a" p-id="5116"></path></svg><span>${t('chat.export')}</span><svg class="dropdown-arrow" width="8" height="6" viewBox="0 0 8 6" fill="currentColor"><path d="M0 0l4 6 4-6z"/></svg>`;
    
    const exportDropdown = document.createElement('div');
    exportDropdown.className = 'export-dropdown';
    exportDropdown.innerHTML = [
      '<button class="export-dropdown-item export-docx-item" type="button">',
      '<svg t="1781245550030" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="6544" width="32" height="32"><path d="M747.936 901.171H276.819c-72.2 0-130.953-55.224-130.953-123.078V244.721c0-67.854 58.752-123.078 130.953-123.078h383.525c6.597 0 12.937 2.505 17.795 6.954l192.363 178.046c5.317 4.96 8.386 11.914 8.386 19.227v452.223c0 67.854-58.752 123.078-130.952 123.078zM276.819 174.004c-43.31 0-78.592 31.703-78.592 70.717v533.372c0 39.015 35.282 70.718 78.592 70.718h471.117c43.31 0 78.592-31.703 78.592-70.718V337.324l-176.461-163.32H276.819z" fill="#8a8a8a" p-id="6545"></path><path d="M830.567 331.546H669.446c-14.471 0-26.18-11.71-26.18-26.181V156.209c0-14.471 11.709-26.18 26.18-26.18s26.181 11.709 26.181 26.18v122.976h134.94c14.471 0 26.181 11.709 26.181 26.18s-11.711 26.181-26.181 26.181z" fill="#8a8a8a" p-id="6546"></path><path d="M730.214 428.749l-92.04 343.616h-53.179L511.363 498.29l-75.677 274.074h-53.179l-92.04-343.616h49.088l69.542 255.667 69.541-255.667h63.406l69.541 255.667 69.541-255.667h49.088z" fill="#8a8a8a" p-id="6547"></path></svg>',
      `<span>${t('chatMsg.exportWord')}</span>`,
      '</button>',
      '<button class="export-dropdown-item export-pdf-item" type="button">',
      '<svg t="1781245863206" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="8152" width="32" height="32"><path d="M582.4 864H170.666667c-6.4 0-10.666667-4.266667-10.666667-10.666667V170.666667c0-6.4 4.266667-10.666667 10.666667-10.666667h309.333333V320c0 40.533333 34.133333 74.666667 74.666667 74.666667h160v38.4c0 17.066667 14.933333 32 32 32s32-14.933333 32-32V298.666667c0-8.533333-4.266667-17.066667-8.533334-23.466667l-170.666666-170.666667c-6.4-6.4-14.933333-8.533333-23.466667-8.533333H170.666667C130.133333 96 96 130.133333 96 170.666667v682.666666c0 40.533333 34.133333 74.666667 74.666667 74.666667h411.733333c17.066667 0 32-14.933333 32-32s-14.933333-32-32-32z m132.266667-550.4v17.066667H554.666667c-6.4 0-10.666667-4.266667-10.666667-10.666667V160h19.2l151.466667 153.6z" fill="#8a8a8a" p-id="8153"></path><path d="M332.8 533.333333c-12.8 0-19.2 2.133333-25.6 6.4-6.4 4.266667-8.533333 12.8-8.533333 23.466667v206.933333c0 6.4 2.133333 12.8 6.4 19.2 4.266667 4.266667 10.666667 8.533333 21.333333 8.533334s17.066667-4.266667 21.333333-8.533334c4.266667-4.266667 6.4-10.666667 6.4-19.2v-64h32c57.6 0 89.6-29.866667 89.6-87.466666 0-27.733333-8.533333-51.2-23.466666-64-14.933333-14.933333-36.266667-21.333333-66.133334-21.333334h-53.333333z m87.466667 85.333334c0 12.8-2.133333 23.466667-8.533334 27.733333-4.266667 4.266667-14.933333 8.533333-27.733333 8.533333h-32v-70.4H384c12.8 0 21.333333 2.133333 27.733333 8.533334 6.4 4.266667 8.533333 12.8 8.533334 25.6zM667.733333 571.733333c-8.533333-12.8-21.333333-21.333333-34.133333-29.866666-14.933333-4.266667-32-8.533333-51.2-8.533334h-61.866667c-8.533333 0-17.066667 0-23.466666 8.533334-2.133333 4.266667-4.266667 10.666667-4.266667 19.2V768c0 8.533333 2.133333 14.933333 4.266667 19.2 6.4 8.533333 14.933333 8.533333 23.466666 8.533333h64c19.2 0 34.133333-4.266667 49.066667-10.666666 12.8-6.4 25.6-17.066667 34.133333-29.866667 8.533333-12.8 14.933333-25.6 19.2-42.666667 4.266667-14.933333 6.4-32 6.4-49.066666 0-17.066667-2.133333-34.133333-6.4-49.066667-4.266667-14.933333-10.666667-29.866667-19.2-42.666667z m-42.666666 153.6c-8.533333 12.8-21.333333 19.2-38.4 19.2h-38.4v-160H576c21.333333 0 38.4 6.4 46.933333 19.2 10.666667 12.8 14.933333 34.133333 14.933334 59.733334 2.133333 27.733333-4.266667 46.933333-12.8 61.866666zM851.2 533.333333h-106.666667c-8.533333 0-17.066667 2.133333-21.333333 6.4-6.4 4.266667-8.533333 12.8-8.533333 21.333334v209.066666c0 6.4 2.133333 12.8 6.4 17.066667 4.266667 6.4 10.666667 8.533333 21.333333 8.533333 8.533333 0 17.066667-2.133333 21.333333-8.533333 2.133333-4.266667 6.4-8.533333 6.4-19.2v-85.333333h72.533334c12.8 0 23.466667-6.4 25.6-17.066667 2.133333-8.533333 2.133333-14.933333 0-17.066667-2.133333-4.266667-6.4-17.066667-25.6-17.066666H768v-49.066667h81.066667c8.533333 0 14.933333-2.133333 19.2-4.266667 4.266667-2.133333 8.533333-8.533333 8.533333-21.333333 2.133333-12.8-8.533333-23.466667-25.6-23.466667z" fill="#8a8a8a" p-id="8154"></path></svg>',
      `<span>${t('chatMsg.exportPdf')}</span>`,
      '</button>',
      '<button class="export-dropdown-item export-image-item" type="button">',
      '<svg t="1784207887308" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="5993" width="32" height="32"><path d="M400.696 268.795c-17.249 0-31.233 13.986-31.233 31.233v30.471c0 17.249 13.986 31.233 31.233 31.233s31.233-13.986 31.233-31.233v-30.471c0-17.249-13.985-31.233-31.233-31.233z" fill="#8a8a8a" p-id="5994"></path><path d="M623.649 361.734c17.249 0 31.234-13.986 31.234-31.233v-30.471c0-17.249-13.986-31.233-31.234-31.233s-31.233 13.986-31.233 31.233v30.471c-0.001 17.248 13.985 31.233 31.233 31.233z" fill="#8a8a8a" p-id="5995"></path><path d="M438.295 388.804c-14.656 9.104-19.155 28.362-10.050 43.013 11.209 18.047 41.976 48.59 86.157 48.59 43.958 0 75.1-30.313 86.574-48.223 9.303-14.529 5.068-33.847-9.455-43.15-14.539-9.298-33.852-5.068-43.15 9.455-0.122 0.199-13.38 19.45-33.969 19.45-20.009 0-32.444-18.128-33.278-19.373-9.166-14.423-28.28-18.805-42.829-9.761z" fill="#8a8a8a" p-id="5996"></path><path d="M824.508503 116.690676 571.592236 116.690676c-17.248849 0-31.233352 13.985526-31.233352 31.233352s13.985526 31.233352 31.233352 31.233352l252.916267 0c40.181141 0 72.878844 32.692586 72.878844 72.878844l0 396.966057-189.334159-165.29465c-12.20088-10.655687-30.517037-10.207479-42.173518 0.9967L468.578048 674.16231 309.521472 517.519714c-11.895935-11.70253-30.903847-12.002358-43.154869-0.645706L126.957507 646.163629l0-394.126382c0-40.186258 32.692586-72.878844 72.878844-72.878844l252.916267 0c17.248849 0 31.233352-13.985526 31.233352-31.233352S470.000444 116.690676 452.751594 116.690676L199.836351 116.690676c-74.632791 0-135.346571 60.71378-135.346571 135.346571l0 520.56405c0 74.632791 60.71378 135.346571 135.346571 135.346571l252.916267 0c17.248849 0 31.233352-13.985526 31.233352-31.233352s-13.985526-31.233352-31.233352-31.233352L199.836351 845.481164c-40.186258 0-72.878844-32.692586-72.878844-72.878844l0-41.23924 160.003134-148.385539 159.428036 157.007917c12.048407 11.865235 31.361265 11.981892 43.546795 0.274246l198.576661-190.68697 208.876238 182.346001 0 40.683585c0 40.186258-32.697703 72.878844-72.878844 72.878844L571.592236 845.481164c-17.248849 0-31.233352 13.985526-31.233352 31.233352s13.985526 31.233352 31.233352 31.233352l252.916267 0c74.627674 0 135.346571-60.71378 135.346571-135.346571L959.855074 252.037247C959.855074 177.404456 899.136178 116.690676 824.508503 116.690676z" fill="#8a8a8a" p-id="5997"></path></svg>',
      `<span>${t('chatMsg.exportImage')}</span>`,
      '</button>',
      '<button class="export-dropdown-item export-md-item" type="button">',
      '<svg t="1784038824502" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="1666" width="32" height="32"><path d="M601.216 85.333333a42.666667 42.666667 0 0 1 30.485333 12.821334l209.450667 213.973333a42.666667 42.666667 0 0 1 12.181333 29.866667V853.333333a85.333333 85.333333 0 0 1-85.333333 85.333334H256a85.333333 85.333333 0 0 1-85.333333-85.333334V170.666667a85.333333 85.333333 0 0 1 85.333333-85.333334h345.216z m-35.584 64H256a21.333333 21.333333 0 0 0-21.333333 21.333334v682.666666a21.333333 21.333333 0 0 0 21.333333 21.333334h512a21.333333 21.333333 0 0 0 21.333333-21.333334V395.413333h-191.68a32 32 0 0 1-32-32L565.632 149.333333z m64 38.186667v143.893333h140.821333L629.632 187.52z" fill="#8a8a8a" p-id="1667"></path><path d="M384.341333 800l-3.072-0.106667a32 32 0 0 1-29.162666-34.624l21.973333-256c2.752-32.256 46.165333-40.490667 60.544-11.477333l77.290667 156.010667 78.805333-156.224c14.08-27.925333 55.082667-20.906667 60.074667 8.789333l0.384 3.050667 20.714666 256a32 32 0 0 1-63.786666 5.162666l-11.541334-142.549333-56.341333 111.722667c-11.413333 22.613333-42.88 23.381333-55.744 2.517333l-1.493333-2.730667-54.912-110.826666-12.181334 142.016a32 32 0 0 1-31.552 29.269333z" fill="#8a8a8a" p-id="1668"></path></svg>',
      `<span>${t('chatMsg.exportMarkdown')}</span>`,
      '</button>'
    ].join('');
    
    const docxBtn = exportDropdown.querySelector('.export-docx-item');
    docxBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const { exportAssistantMessageToDocx } = await import('./chat-export.js');
      exportAssistantMessageToDocx(messageDiv, docxBtn, exportDropdown);
    });
    
    const mdBtn = exportDropdown.querySelector('.export-md-item');
    mdBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const { exportAssistantMessageToMarkdown } = await import('./chat-export.js');
      exportAssistantMessageToMarkdown(messageDiv, mdBtn, exportDropdown);
    });
    
    const pdfBtn = exportDropdown.querySelector('.export-pdf-item');
    pdfBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const { exportAssistantMessageToPdf } = await import('./chat-export.js');
      exportAssistantMessageToPdf(messageDiv, pdfBtn, exportDropdown);
    });
    
    const imageBtn = exportDropdown.querySelector('.export-image-item');
    imageBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const { exportAssistantMessageToImage } = await import('./chat-export.js');
      exportAssistantMessageToImage(messageDiv, imageBtn, exportDropdown);
    });
    
    exportTriggerBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      document.querySelectorAll('.export-dropdown.show').forEach(menu => {
        if (menu !== exportDropdown) menu.classList.remove('show');
      });
      exportDropdown.classList.toggle('show');
    });
    
    let hoverTimer = null;
    exportMenuContainer.addEventListener('mouseenter', () => {
      hoverTimer = setTimeout(() => {
        document.querySelectorAll('.export-dropdown.show').forEach(menu => {
          if (menu !== exportDropdown) menu.classList.remove('show');
        });
        exportDropdown.classList.add('show');
      }, 300);
    });
    exportMenuContainer.addEventListener('mouseleave', () => {
      if (hoverTimer) {
        clearTimeout(hoverTimer);
        hoverTimer = null;
      }
      setTimeout(() => {
        if (!exportMenuContainer.matches(':hover') && !exportDropdown.matches(':hover')) {
          exportDropdown.classList.remove('show');
        }
      }, 100);
    });
    
    exportMenuContainer.appendChild(exportTriggerBtn);
    exportMenuContainer.appendChild(exportDropdown);
    footer.appendChild(exportMenuContainer);
    
    const rightActionsContainer = document.createElement('div');
    rightActionsContainer.className = 'footer-right-actions';

    // Token 消耗小标签（方案三：footer 快速概览）——置于最左，与流式渲染路径保持一致
    const footerTokenSummary = aggregateTokenUsage(executionLog);
    if (footerTokenSummary) {
      const tokenTag = document.createElement('span');
      tokenTag.className = 'token-usage-tag';
      tokenTag.title = t('chatStream.tokenUsageTitle', { total: formatTokenCount(footerTokenSummary.totalTokens), prompt: formatTokenCount(footerTokenSummary.promptTokens), completion: formatTokenCount(footerTokenSummary.completionTokens) });
      tokenTag.innerHTML = `<span class="token-tag-icon">⬤</span><span class="token-tag-value">${formatTokenCount(footerTokenSummary.totalTokens)}</span>`;
      tokenTag.style.cursor = 'pointer';
      tokenTag.addEventListener('click', (e) => {
        e.stopPropagation();
        showTokenPopup(footerTokenSummary, tokenTag);
      });
      rightActionsContainer.appendChild(tokenTag);
    }

    const hasExecutionLog = executionLog && executionLog.length > 0;
    const hasReflection = reflectionScore !== null && reflectionScore !== undefined;
    
    // 计算反思轮数（postReflection 类型的成功节点数量）
    const reflectionRounds = executionLog 
      ? executionLog.filter(e => e.nodeType === 'reflection' && e.reflectionType === 'post' && e.status === 'success').length 
      : 0;

    // 绑定事件委托（首次调用时执行一次）
    bindExecutionLogDelegate();
    bindReflectionBadgeDelegate();
    bindFileLinkDelegate();

    // 提取反思详情数据（用于弹窗展示）
    const postReflection = executionLog?.find(e => e.nodeType === 'reflection' && e.reflectionType === 'post');

    // 0. 文件产物按钮：静态分析 + AI 声明合并（放在执行日志按钮之前）
    const declaredList = parseDeclaredArtifactsFromText(content);
    const artifacts = buildArtifactsForMessage(executionLog, content);
    if (declaredList.length) messageDiv.dataset.declaredArtifacts = JSON.stringify(declaredList);
    // 同步预过滤已删除的产物，确保 badge 初始计数准确
    preFilterDeletedArtifacts(artifacts);
    if (artifacts.length > 0) {
      const artifactsBtn = document.createElement('button');
      artifactsBtn.className = 'artifacts-btn';
      artifactsBtn.type = 'button';
      artifactsBtn.title = t('artifacts.btnTitle', { count: artifacts.length });
      artifactsBtn.innerHTML = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
          <polyline points="14 2 14 8 20 8"/>
          <line x1="12" y1="18" x2="12" y2="12"/>
          <line x1="9" y1="15" x2="15" y2="15"/>
        </svg>
        <span class="artifacts-btn-count">${artifacts.length}</span>
      `;
      artifactsBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        showArtifactsModal(artifacts, artifactsBtn);
      });
      rightActionsContainer.appendChild(artifactsBtn);
      // 立即触发异步验证：过滤目录外和不存在的文件，更新 badge
      validateArtifactsAsync(artifacts, artifactsBtn);
    }

    // 聊天内有效文件路径转可点击链接（失败静默，不阻塞渲染）
    applyFilePathLinks(messageDiv, artifacts.map(a => a.path)).catch(() => {});

    // 1. 执行日志按钮（独立的时钟图标）
    if (hasExecutionLog && state.chatConfig.enableExecutionLog) {
      const logBtn = document.createElement('button');
      logBtn.className = 'execution-log-btn';
      logBtn.type = 'button';
      logBtn.title = t('chatMsg.executionLogTitle');
      logBtn.innerHTML = [
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">',
        '<circle cx="12" cy="12" r="10"></circle>',
        '<polyline points="12 6 12 12 16 14"></polyline>',
        '</svg>'
      ].join('');
      rightActionsContainer.appendChild(logBtn);
    }

    // 2. 质量评估图标（独立的评分徽章）
    if (hasReflection && state.chatConfig.enableExecutionLog) {
      const scoreColor = reflectionScore >= 8 ? 'score-high' : (reflectionScore >= 5 ? 'score-mid' : 'score-low');
      const scoreEmoji = reflectionScore >= 8 ? '✅' : (reflectionScore >= 5 ? '🔍' : '⚠️');
      const revisedTag = wasRevised ? ` <span class="reflection-revised-tag">${t('chatMsg.revisedTag')}</span>` : '';
      const roundsTag = reflectionRounds > 1 ? t('chatMsg.roundsTag', { count: reflectionRounds }) : '';

      const scoreBadge = document.createElement('button');
      scoreBadge.className = 'reflection-score-btn';
      scoreBadge.type = 'button';
      scoreBadge.title = t('chatMsg.scoreBadgeTitle', { score: reflectionScore, rounds: roundsTag, revised: wasRevised ? t('chatMsg.revisedSuffix') : '' });
      scoreBadge.innerHTML = `<span class="reflection-badge ${scoreColor}"><span class="reflection-badge-emoji">${scoreEmoji}</span> ${reflectionScore}/10${revisedTag}</span>`;
      scoreBadge.dataset.reflectionData = JSON.stringify({
        overallScore: postReflection?.overallScore ?? reflectionScore,
        dimensions: postReflection?.dimensions || null,
        issues: postReflection?.issues || null,
        suggestions: postReflection?.suggestions || null,
        decision: postReflection?.action?.decision || null,
        useful: postReflection?.useful ?? null,
        reasoning: postReflection?.reasoning || null,
        suggestion: postReflection?.suggestion || null,
        rounds: reflectionRounds,
        wasRevised
      });

      rightActionsContainer.appendChild(scoreBadge);
    } else if (!hasReflection && postReflection && postReflection.status === 'failed' && state.chatConfig?.enableExecutionLog) {
    // 仅当存在 post 反思节点且状态为 failed 时才显示警告（不包括工具级反思失败）
      const warnBadge = document.createElement('button');
      warnBadge.className = 'reflection-score-btn';
      warnBadge.type = 'button';
      warnBadge.title = t('chatMsg.reflectionFailedTitle');
      warnBadge.innerHTML = `<span class="reflection-badge score-low">${t('chatMsg.reflectionFailedBadge')}</span>`;
      rightActionsContainer.appendChild(warnBadge);
    }
    
    const prototypeCall = executionLog?.slice().reverse().find(e => e.nodeType === 'tool_exec' && e.action?.name === 'preview_ui' || e.action?.name === 'preview_preview_ui' && e.status === 'success');
    if (prototypeCall) {
      // 判断是否已在本地浏览器打开
      let localOpened = false;
      if (prototypeCall.observation) {
        try {
          const obs = typeof prototypeCall.observation === 'string' 
            ? JSON.parse(prototypeCall.observation) : prototypeCall.observation;
          localOpened = obs?.localOpened === true;
        } catch (e) {}
      }

      const prototypeBtn = document.createElement('button');
      prototypeBtn.className = 'prototype-btn-small';
      prototypeBtn.type = 'button';
      prototypeBtn.title = localOpened ? t('chatMsg.prototypeLocalOpened') : t('chatMsg.prototypeView');
      prototypeBtn.innerHTML = ICON_IMAGE_24;
      prototypeBtn.addEventListener('click', () => {
        // 多种方式尝试获取 prototypeId
        let prototypeId = prototypeCall.prototypeId;
        
        // 兜底：从 observation JSON 中解析
        if (!prototypeId && prototypeCall.observation) {
          try {
            const parsed = typeof prototypeCall.observation === 'string' 
              ? JSON.parse(prototypeCall.observation) : prototypeCall.observation;
            prototypeId = parsed?.prototypeId;
          } catch (e) {}
        }
        
        if (prototypeId) {
          loadAndShowPrototype(prototypeId);
        } else {
          logger.error('[SidePanel] not found prototypeId,entry keys:', Object.keys(prototypeCall), 'observation:', prototypeCall.observation);
        }
      });
      rightActionsContainer.appendChild(prototypeBtn);
    }

    // 收藏按钮
    const bookmarkBtn = document.createElement('button');
    bookmarkBtn.className = 'bookmark-btn';
    bookmarkBtn.title = t('chatMsg.bookmarkMessage');
    bookmarkBtn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>
      </svg>
    `;
    // 检查是否已收藏，设置初始状态
    if (isBookmarked(state.activeSessionId, messageId)) {
      bookmarkBtn.classList.add('bookmarked');
      bookmarkBtn.title = t('chatMsg.unbookmarkMessage');
      bookmarkBtn.querySelector('svg').setAttribute('fill', 'currentColor');
    }
    bookmarkBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const sid = state.activeSessionId;
      const mid = messageDiv.dataset.messageId;
      if (bookmarkBtn.classList.contains('bookmarked')) {
        await removeBookmark(sid, mid);
        updateBookmarkBtnState(bookmarkBtn, sid, mid);
        // 刷新面板
        const { refreshBookmarkPanel } = await import('./bookmark-panel.js');
        refreshBookmarkPanel();
      } else {
        const textContent = getMessageTextContent(messageDiv);
        const sessionTitle = state.sessions.find(s => s.id === sid)?.title || '';
        await addBookmark(sid, mid, textContent, sessionTitle);
        updateBookmarkBtnState(bookmarkBtn, sid, mid);
        const { refreshBookmarkPanel } = await import('./bookmark-panel.js');
        refreshBookmarkPanel();
      }
    });
    rightActionsContainer.appendChild(bookmarkBtn);

    // 分叉按钮：基于此条 AI 回复创建消息级分叉（仅复制到此条消息为止）
    const forkBtn = document.createElement('button');
    forkBtn.className = 'fork-btn';
    forkBtn.title = t('chatMsg.forkSession');
    forkBtn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/>
        <path d="M6 8.5v7"/><path d="M6 12h8a4 4 0 0 0 4-4V6"/>
      </svg>
    `;
    forkBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const mid = messageDiv.dataset.messageId;
      if (!mid) return;
      await handleDuplicateSession(state.activeSessionId, mid);
    });
    rightActionsContainer.appendChild(forkBtn);

    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'delete-btn';
    deleteBtn.title = t('chatMsg.deleteMessageTitle');
    deleteBtn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="3 6 5 6 21 6"></polyline>
        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
      </svg>
    `;
    deleteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteMessage(messageDiv);
    });
    rightActionsContainer.appendChild(deleteBtn);


    footer.appendChild(rightActionsContainer);

    messageDiv.appendChild(footer);

    // "继续执行"按钮：仅当消息标记为 resumable 时显示
    // 用于从中断/预算耗尽的 checkpoint 恢复 ReAct 任务（实现与流式收尾路径共用）
    if (resumable) _mountResumeButton(messageDiv, resumable);
  } else {
    let displayText = textContent;
    displayText = displayText.replace(/^\[网页上下文\]\n标题: .+\nURL: .+\ntabId: \d+\n/, '');
    displayText = displayText.replace(/\[知识库检索结果\][^\n]*\n[\s\S]*?\[\/知识库检索结果\]\n\n?/, '');
    displayText = stripMcpContext(displayText);
    displayText = stripSkillContext(displayText);
    
    const quotedMatch = displayText.match(/^\[引用内容(?:摘要)?\]\n([\s\S]+?)\n\n\[用户问题\]\n([\s\S]*)$/);
    const selectedMatch = displayText.match(/^\[选中内容(?:摘要)?\]\n([\s\S]+?)\n\n\[用户问题\]\n([\s\S]*)$/);
    const match = quotedMatch || selectedMatch;
    
    if (match) {
      const type = quotedMatch ? 'quoted' : 'selected';
      const contextText = match[1].trim();
      let userQuestion = match[2].trim();
      // 去除文件附件（仅显示用）
      if (attachedFiles && attachedFiles.length > 0) {
        const fileIdx = userQuestion.search(/\n\n\[(?:工作目录)?文件(?:内容)?:/);
        if (fileIdx !== -1) {
          userQuestion = userQuestion.substring(0, fileIdx);
        }
      }
      // 去除上下文前缀（仅显示用）
      userQuestion = userQuestion.replace(/^\[网页上下文\]\n标题: .+\nURL: .+\ntabId: \d+\n/, '');
      // 剥离顺序须与注入顺序一致（MCP 段在技能段之前），否则技能段残留
      userQuestion = stripMcpContext(userQuestion);
      userQuestion = stripSkillContext(userQuestion);
      // 去除内嵌的文件引用（如 [工作目录文件: xxx]）
      userQuestion = userQuestion.replace(/\[工作目录文件: [^\]]+\]/g, '');
      messageDiv._pendingContext = { type, contextText, userQuestion };
      messageDiv.textContent = userQuestion;
    } else {
      // 如果有文件附件，从显示文本中去除文件内容
      let displayText = textContent;
      if (attachedFiles && attachedFiles.length > 0) {
        const fileIdx = displayText.search(/\n\n\[(?:工作目录)?文件(?:内容)?:/);
        if (fileIdx !== -1) {
          displayText = displayText.substring(0, fileIdx);
        }
      }
      // 去除上下文前缀（仅显示用，messageHistory 中保留完整内容供 AI 使用）
      // 网页上下文: [网页上下文]\n标题: ...\nURL: ...\ntabId: ...\n
      // 技能上下文: [已选技能: xxx - xxx]\n（技能说明/提示）...处理以下问题...\n
      // MCP上下文: [已选MCP服务: xxx]\n请使用「xxx」MCP服务来处理以下问题：\n
      displayText = displayText.replace(/^\[网页上下文\]\n标题: .+\nURL: .+\ntabId: \d+\n/, '');
      displayText = displayText.replace(/\[知识库检索结果\][^\n]*\n[\s\S]*?\[\/知识库检索结果\]\n\n?/, '');
      displayText = stripMcpContext(displayText);
      displayText = stripSkillContext(displayText);
      // 去除内嵌的文件引用（如 [工作目录文件: xxx]）
      displayText = displayText.replace(/\[工作目录文件: [^\]]+\]/g, '');
      messageDiv.textContent = displayText;
    }

    // 如果消息包含图片，显示缩略图
    if (hasImages) {
      const imagesContainer = document.createElement('div');
      imagesContainer.className = 'user-message-images';
      const imageParts = content.filter(c => c.type === 'image_url');
      imageParts.forEach((imgPart, idx) => {
        const imgEl = document.createElement('img');
        // 优先展示原图（original_url），缺失时回退到压缩图（兼容旧数据）
        const displayUrl = imgPart.image_url.original_url || imgPart.image_url.url;
        imgEl.src = displayUrl;
        imgEl.className = 'user-message-image';
        // 历史消息一次性渲染时延迟解码，避免重会话里多张大图同时占用解码内存
        imgEl.loading = 'lazy';
        imgEl.decoding = 'async';
        imgEl.title = t('chatMsg.clickToEnlarge');
        imgEl.addEventListener('click', () => {
          openImagePreview(displayUrl, imgEl);
        });
        imagesContainer.appendChild(imgEl);
      });
      messageDiv.appendChild(imagesContainer);
    }

    // 如果消息包含文件附件，显示文件标签
    if (attachedFiles && attachedFiles.length > 0) {
      // 存储文件信息供编辑时恢复
      messageDiv.dataset.attachedFiles = JSON.stringify(attachedFiles.map(f => ({
        name: f.name, size: f.size, type: f.type, text: f.text, status: f.status, agentPath: f.agentPath || ''
      })));
      const filesContainer = document.createElement('div');
      filesContainer.className = 'user-message-files';
      const doneFiles = attachedFiles.filter(f => f.status === 'done');
      const otherFiles = attachedFiles.filter(f => f.status !== 'done');
      [...doneFiles, ...otherFiles].forEach(f => {
        const tag = document.createElement('span');
        tag.className = `user-message-file-tag ${f.status}`;
        tag.textContent = `${getFileIcon(f.name)} ${f.name} (${formatFileSize(f.size)})`;
        if (f.status === 'extracting') {
          tag.textContent += t('chatMsg.fileExtracting');
        } else if (f.status === 'error') {
          tag.textContent += t('chatMsg.fileFailed');
          tag.title = f.error || t('chatMsg.fileExtractFailed');
        }
        filesContainer.appendChild(tag);
      });
      messageDiv.appendChild(filesContainer);
    }

    // 本轮临时指定标注：仅临时换助手/模型的那一轮才有值，作为气泡内独立一行展示
    if (turnMeta) {
      appendTurnOverrideTags(messageDiv, turnMeta.usedAgent, turnMeta.usedModel, turnMeta.usedProvider || '');
      // 记录本轮实际使用的模型/厂商，供 Token 明细弹窗判断是否展示对应官方 DeepSeek 余额
      if (turnMeta.usedModel) messageDiv.dataset.usedModel = turnMeta.usedModel;
      if (turnMeta.usedProviderId) messageDiv.dataset.usedProviderId = turnMeta.usedProviderId;
      if (turnMeta.usedProvider) messageDiv.dataset.usedProvider = turnMeta.usedProvider;
    }
    
    const toolbar = document.createElement('div');
    toolbar.className = 'message-toolbar';
    
    const copyBtn = document.createElement('button');
    copyBtn.className = 'message-toolbar-btn copy-btn';
    copyBtn.title = t('chatMsg.copyMessageTitle');
    copyBtn.innerHTML = [
      '<svg viewBox="0 0 16 16" fill="currentColor">',
      '<path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25zM5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25z"/>',
      '</svg>'
    ].join('');
    copyBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      copyMessage(messageDiv, copyBtn);
    });
    
    const editBtn = document.createElement('button');
    editBtn.className = 'message-toolbar-btn edit-btn';
    editBtn.title = t('chatMsg.editAndResend');
    editBtn.innerHTML = [
      '<svg viewBox="0 0 16 16" fill="currentColor">',
      '<path d="M12.146.146a.5.5 0 0 1 .708 0l2.5 2.5a.5.5 0 0 1 0 .708l-10 10a.5.5 0 0 1-.168.11l-5 2a.5.5 0 0 1-.65-.65l2-5a.5.5 0 0 1 .11-.168l10-10zM11.207 2.5 13.5 4.793 14.793 3.5 12.5 1.207 11.207 2.5zm1.586 3L10.5 3.207 4 9.707V10h.5a.5.5 0 0 1 .5.5v.5h.5a.5.5 0 0 1 .5.5v.5h.293l6.5-6.5zm-9.761 5.175-.106.106-1.528 3.821 3.821-1.528.106-.106A.5.5 0 0 1 5 12h.5a.5.5 0 0 1 .5.5v.5a.5.5 0 0 1-.5.5h-.5a.5.5 0 0 1-.468-.325z"/>',
      '</svg>'
    ].join('');
    editBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      editAndResendMessage(messageDiv);
    });
    
    toolbar.appendChild(copyBtn);
    toolbar.appendChild(editBtn);
    
    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'message-toolbar-btn delete-btn';
    deleteBtn.title = t('chatMsg.deleteMessageTitle');
    deleteBtn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="3 6 5 6 21 6"></polyline>
        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
      </svg>
    `;
    deleteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteMessage(messageDiv);
    });
    toolbar.appendChild(deleteBtn);
    
    messageDiv.appendChild(toolbar);

    // 发问时间戳：气泡下方常驻灰色小字（无真实时间的旧消息不显示）
    if (timestamp) {
      messageDiv.classList.add('has-time');
      const timeEl = document.createElement('time');
      timeEl.className = 'message-time';
      timeEl.dateTime = timestamp;
      timeEl.textContent = formatChatTime(timestamp);
      timeEl.title = formatChatTimeFull(timestamp);
      messageDiv.appendChild(timeEl);
    }
  }
  
  chatContainer.appendChild(messageDiv);
  
  if (messageDiv._pendingContext) {
    const { type, contextText } = messageDiv._pendingContext;
    const contextBubble = addContextBubble(type, contextText, false);
    chatContainer.insertBefore(contextBubble, messageDiv);
    delete messageDiv._pendingContext;
  }
  
  if (scroll) {
    // 使用 autoScrollToBottom 以尊重用户的上滚状态（用户上滚时不自动滚动）
    autoScrollToBottom(chatContainer, { smooth: true });
  }
  
  if (role === 'assistant') {
    addCodeCopyButtons();
  }

  // 事件绑定已在上面逐项完成：登记到 WeakSet，批量收口（finalizeRestoredHistory）据此跳过，
  // 避免同一按钮被绑两次。不能写成 DOM 属性——那会被 DOM 快照序列化，缓存恢复后全部按钮失效。
  selfBoundMessageEls.add(messageDiv);

  return { element: messageDiv, messageId, timestamp };
}

// ============================================================
// 用户消息时间戳全局显隐（由基础配置"显示消息时间戳"控制）
// 通过 chatContainer 容器类统一控制，切换即时生效，不影响消息数据
// ============================================================
export function setMessageTimestampVisible(visible) {
  const chatContainer = document.getElementById('chatContainer');
  if (!chatContainer) return;
  chatContainer.classList.toggle('timestamps-hidden', visible === false);
}

// ============================================================
// 事件委托：执行日志按钮点击
// ============================================================
let executionLogDelegateBound = false;

export function bindExecutionLogDelegate() {
  if (executionLogDelegateBound) return;
  const chatContainer = document.getElementById('chatContainer');
  if (!chatContainer) return;
  
  chatContainer.addEventListener('click', (e) => {
    const btn = e.target.closest('.execution-log-btn');
    if (!btn) return;
    
    const messageEl = btn.closest('.message');
    if (!messageEl) return;
    
    e.preventDefault();
    e.stopPropagation();
    
    const log = getMessageExecutionLog(messageEl);
    if (!log.length) return;
    
    try {
      logger.debug('[chat-manager] exec log buttonclick(delegate), entries:', log.length);
      showExecutionLog(log);
    } catch (err) {
      logger.error('[chat-manager] parse executionLog failed:', err);
    }
  });
  
  executionLogDelegateBound = true;
}

// ============================================================
// 事件委托：质量评估徽章点击
// ============================================================
let reflectionBadgeDelegateBound = false;

export function bindReflectionBadgeDelegate() {
  if (reflectionBadgeDelegateBound) return;
  const chatContainer = document.getElementById('chatContainer');
  if (!chatContainer) return;

  chatContainer.addEventListener('click', (e) => {
    const btn = e.target.closest('.reflection-score-btn');
    if (!btn) return;

    e.preventDefault();
    e.stopPropagation();

    const rawData = btn.dataset.reflectionData;
    if (!rawData) return;

    try {
      const data = JSON.parse(rawData);
      showReflectionInfo(data, btn);
    } catch (err) {
      logger.error('[chat-manager] parse reflectionData failed:', err);
    }
  });

  reflectionBadgeDelegateBound = true;
}

// showReflectionInfo 已拆分到 chat-panels.js（通过顶部 import 引入）

// ============================================================
// Re-export renderMessageMermaid from markdown-render.js
// ============================================================
export { renderMessageMermaid };

// ============================================================
// 执行日志渲染 → 已提取至 execution-log-render.js（导入保持对外接口不变）
// ============================================================

// ============================================================
// 加载消息 / API 调用
// ============================================================

export function addLoadingMessage() {
  const chatContainer = document.getElementById('chatContainer');
  const loadingId = 'loading-' + Date.now();
  
  const loadingDiv = document.createElement('div');
  loadingDiv.className = 'loading-message';
  loadingDiv.id = loadingId;
  loadingDiv.innerHTML = `
    <div class="loading-content">
      <div class="loading-dots">
        <span></span>
        <span></span>
        <span></span>
      </div>
      <span class="loading-text">${t('chatMsg.thinking')}</span>
      <button class="stop-task-btn" title="${t('chatMsg.stopTask')}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="10"></circle>
          <line x1="15" y1="9" x2="9" y2="15"></line>
          <line x1="9" y1="9" x2="15" y2="15"></line>
        </svg>
      </button>
      <div class="execution-status-container" style="display: none;">
        <button class="execution-log-toggle-btn" title="${t('chatMsg.viewExecutionLog')}">
          <svg viewBox="0 0 1024 1024">
            <path d="M512 5.12C230.4 5.12 5.12 230.4 5.12 512s225.28 506.88 506.88 506.88 506.88-225.28 506.88-506.88S793.6 5.12 512 5.12z m0 92.16c107.52 0 215.04 46.08 291.84 122.88s122.88 184.32 122.88 291.84-46.08 215.04-122.88 291.84-184.32 122.88-291.84 122.88-215.04-46.08-291.84-122.88-122.88-184.32-122.88-291.84 46.08-215.04 122.88-291.84S404.48 97.28 512 97.28zM430.08 327.68h-5.12c-5.12 0-5.12 5.12-5.12 5.12v353.28l5.12 5.12h20.48l250.88-168.96s5.12 0 5.12-5.12V512v-5.12s0-5.12-5.12-5.12l-256-168.96c-5.12 0-5.12 0-10.24-5.12z" fill="#707070"></path>
          </svg>
        </button>
        <span class="current-node-name">${t('chatMsg.preparing')}</span>
      </div>
    </div>
  `;
  
  chatContainer.appendChild(loadingDiv);
  requestAnimationFrame(() => {
    chatContainer.scrollTop = chatContainer.scrollHeight;
  });
  
  const stopBtn = loadingDiv.querySelector('.stop-task-btn');
  const loadingText = loadingDiv.querySelector('.loading-text');
  if (stopBtn) {
    stopBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      stopBtn.disabled = true;
      stopBtn.style.opacity = '0.6';
      stopBtn.style.cursor = 'not-allowed';
      if (loadingText) {
        loadingText.textContent = t('chatMsg.stopping');
      }
      // 发送取消消息到后台
      chrome.runtime.sendMessage({ type: 'CANCEL_REACT', tabId: null, sessionId: state.activeSessionId });
      // 立即清理前端状态：调用 cancelApi 会 reject Promise 并清理 listener 和 timeout
      if (state.pendingCancelApi) {
        state.pendingCancelApi({
          message: t('chatMsg.errTaskStopped'),
          executionLog: state.currentExecutionStatus?.executionLog || []
        });
      }
    });
  }
  
  // 始终同步注册执行日志监听器，避免竞态（storage.get 是异步的）
  // 捕获当前会话 ID，防止切换会话后过滤逻辑用错 sessionId
  const mySessionId = state.activeSessionId;
  state.executionLogListener = (message, sender, sendResponse) => {
    // 过滤：只处理属于本会话或没有 sessionId 的消息（兼容）
    if (message.sessionId && message.sessionId !== mySessionId) {
      return false;
    }
    if (message.type === 'EXECUTION_STATUS_UPDATE') {
      logger.debug('[SidePanel] recei to execution statusupdate:', message.nodeName, message.status, 'log count:', message.executionLog?.length);
      updateExecutionStatus(loadingId, message.nodeName, message.status, message.executionLog);
      return false;
    }
    return false;
  };
  chrome.runtime.onMessage.addListener(state.executionLogListener);

  // enableExecutionLog 控制面板显示及执行日志按钮
  if (state.chatConfig.enableExecutionLog) {
    const statusContainer = loadingDiv.querySelector('.execution-status-container');
    if (statusContainer) {
      statusContainer.style.display = 'flex';
    }
  }
  
  const logToggleBtn = loadingDiv.querySelector('.execution-log-toggle-btn');
  if (logToggleBtn) {
    logToggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleRealtimeExecutionLog(loadingId);
    });
  }
  
  return loadingId;
}

export function removeLoadingMessage(loadingId) {
  const loadingDiv = document.getElementById(loadingId);
  if (loadingDiv) {
    const loadingText = loadingDiv.querySelector('.loading-text');
    if (loadingText) {
      loadingText.textContent = t('chatMsg.thinking');
    }
    loadingDiv.remove();
  }
  
  if (state.executionLogListener) {
    chrome.runtime.onMessage.removeListener(state.executionLogListener);
    state.executionLogListener = null;
  }
  
  // 按会话隔离清空执行状态，不影响其他会话
  state.currentExecutionStatus = null;
  
  const realtimePanel = document.querySelector('.execution-log-panel.realtime-mode');
  if (realtimePanel) {
    realtimePanel.remove();
  }
}

// ============================================================
// 流式输出 UI 辅助函数（已拆分到 chat-streaming.js）
// ============================================================

/**
 * 重新绑定文件产物按钮点击事件
 * 历史消息从保存的 HTML / 缓存恢复后，产物按钮的事件绑定会丢失（只有 DOM，无监听器），
 * 需要从消息元素上保存的 executionLog 重新提取产物并绑定点击事件。
 * @param {HTMLElement} messageEl - 消息元素
 */
function rebindArtifactsButton(messageEl, linkCtx = null) {
  if (!messageEl) return;
  const artifacts0 = extractArtifactsFromExecutionLog(getMessageExecutionLog(messageEl));
  let declared = [];
  try { declared = JSON.parse(messageEl.dataset.declaredArtifacts || '[]'); } catch { declared = []; }
  const artifacts = declared.length ? mergeDeclaredArtifacts(artifacts0, declared) : artifacts0;
  // 同步预过滤已删除的产物
  preFilterDeletedArtifacts(artifacts);
  // linkCtx：批量重绑时整轮共享一次根路径探测，避免每条消息各发一次 /api/status/detail
  applyFilePathLinks(messageEl, artifacts.map(a => a.path), linkCtx).catch(() => {});
  if (artifacts.length === 0) return;

  let btn = messageEl.querySelector('.artifacts-btn');
  if (!btn) {
    // 兜底：旧版本消息的 HTML 中可能没有产物按钮，则按需创建并保持其在执行日志按钮之前
    const rightActions = messageEl.querySelector('.footer-right-actions');
    if (!rightActions) return;
    btn = document.createElement('button');
    btn.className = 'artifacts-btn';
    btn.type = 'button';
    btn.title = t('artifacts.btnTitle', { count: artifacts.length });
    btn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
        <polyline points="14 2 14 8 20 8"/>
        <line x1="12" y1="18" x2="12" y2="12"/>
        <line x1="9" y1="15" x2="15" y2="15"/>
      </svg>
      <span class="artifacts-btn-count">${artifacts.length}</span>
    `;
    const logBtn = rightActions.querySelector('.execution-log-btn');
    if (logBtn) {
      rightActions.insertBefore(btn, logBtn);
    } else {
      rightActions.prepend(btn);
    }
  }
  // 防止重复绑定（同一元素可能被多次恢复/重绑）
  // 注意：不能用 dataset 属性做标记，data-* 属性会随 outerHTML 被序列化持久化，
  // 导致下次刷新恢复后误判"已绑定"而跳过事件绑定（入口失效）。用普通 JS 属性不会序列化。
  if (btn._artifactsBound) return;
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    showArtifactsModal(artifacts, btn);
  });
  btn._artifactsBound = true;
  // 立即触发异步验证：过滤目录外和不存在的文件，更新 badge
  validateArtifactsAsync(artifacts, btn);
}

/**
 * 恢复/缓存重绑时准备朗读按钮：优先复用 HTML 里已有的按钮，只重绑事件并同步状态，
 * 避免为每条消息重复做完整播报脚本抽取；旧快照没有按钮时才按需创建。
 */
function ensureRestoredSpeakButton(messageEl, footer) {
  const existing = Array.from(footer.querySelectorAll('.speech-btn'));
  if (existing.length) {
    const btn = existing.shift();
    existing.forEach(el => el.remove());
    if (resetSpeakButton(btn, messageEl)) return;
    btn.remove();
    return;
  }
  const speakBtn = createSpeakButton(messageEl);
  if (!speakBtn) return;
  const fullscreenBtn = footer.querySelector('.fullscreen-btn');
  if (fullscreenBtn) footer.insertBefore(speakBtn, fullscreenBtn);
  else footer.appendChild(speakBtn);
}

/**
 * 把一条持久化 HTML 解析成消息元素（只做「必须逐条」的解析与瘦身，不绑定任何事件）
 *
 * 这里是单条恢复与批量恢复的公共前半段：剥离大体积 dataset（并回写瘦身后的 HTML）、
 * 解析、对齐 messageId、绑定历史记录引用、清掉流式态。
 * 逐条修复/事件绑定属于后半段（bindRestoredMessageElement / finalizeRestoredHistory）。
 * @param {string} htmlContent - 消息的 outerHTML
 * @param {string|null} messageId - 历史里的 messageId（覆盖 HTML 内的旧值）
 * @param {Object|null} recordOverride - 已确定的历史记录，避免逐条按 id 反查
 * @returns {HTMLElement|null}
 */
function buildMessageElementFromHtml(htmlContent, messageId = null, recordOverride = null) {
  if (!htmlContent) return null;

  // 旧版快照把 executionLog / 原始内容也序列化进了 data-* 属性（HTML 转义后体积成倍放大），
  // 解析前先剥离再由会话历史按需回填，避免重会话恢复时一次性构造超大 DOM 属性
  const cleanedHtml = stripHeavyDatasetAttrsFromHtml(htmlContent);
  const record = recordOverride || (messageId
    ? (state.messageHistory || []).find(m => m && m.messageId === messageId)
    : null);
  if (record && cleanedHtml !== htmlContent) {
    // 回写瘦身结果：下次保存时新 HTML 会覆盖掉旧库里的大字符串
    record.htmlContent = cleanedHtml;
  }

  const tempDiv = document.createElement('div');
  tempDiv.innerHTML = cleanedHtml;
  const messageEl = tempDiv.firstElementChild;
  if (!messageEl) return null;

  // 使用传入的 messageId 覆盖 HTML 中的 ID（确保与 state.messageHistory 一致）
  if (messageId) {
    messageEl.dataset.messageId = messageId;
  }
  // 绑定会话历史记录：大体积 dataset 属性按需从这里取，不再常驻 DOM
  if (record) attachMessageRecord(messageEl, record);

  // 持久化 HTML 来自流式收口那一刻之前/旧版本时可能带着 .streaming：
  // 恢复出来的不是流式节点，必须清掉，否则流式样式与 content-visibility 规则都会误判
  messageEl.classList.remove('streaming');
  return messageEl;
}

/**
 * 从保存的 HTML 恢复消息（用于流式消息的持久化恢复）
 *
 * 单条路径：解析 + 逐条修复/绑定 + 追加。
 * 批量路径（切会话全量重建、启动水合）请改用 restoreMessageFromHtmlLite + finalizeRestoredHistory：
 * 逐条绑定在长会话里是 O(条数) 次 querySelectorAll + 逐元素 addEventListener，
 * 批量路径统一收口到容器级一次。
 * @param {string} htmlContent - 消息的 outerHTML
 */
export function restoreMessageFromHtml(htmlContent, messageId = null, resumable = false, suppressCompactionDivider = false, recordOverride = null) {
  const chatContainer = document.getElementById('chatContainer');
  if (!chatContainer || !htmlContent) return;
  const messageEl = buildMessageElementFromHtml(htmlContent, messageId, recordOverride);
  if (!messageEl) return;
  bindRestoredMessageElement(messageEl, resumable);
  chatContainer.appendChild(messageEl);
  // 批量重建时由调用方在循环结束后统一调用一次，避免每条消息都做一次 document 全表扫描
  if (!suppressCompactionDivider) renderCompactionDivider();
  return messageEl;
}

/**
 * 批量恢复用的单条半成品：只解析并追加，不做逐条修复与事件绑定。
 *
 * 调用方必须在整批追加结束后调用 finalizeRestoredHistory(container) 统一收口，
 * 否则消息会「渲染出来但按钮点不动」。与 restoreMessageFromHtml 的区别只有这一步。
 * @param {string} htmlContent - 消息的 outerHTML
 * @param {string|null} messageId - 历史里的 messageId
 * @param {Object|null} recordOverride - 已确定的历史记录（批量路径直接传 msg，避免 O(n) 反查）
 * @returns {HTMLElement|null} 追加到聊天区的消息元素
 */
export function restoreMessageFromHtmlLite(htmlContent, messageId = null, recordOverride = null) {
  const chatContainer = document.getElementById('chatContainer');
  if (!chatContainer || !htmlContent) return null;
  const messageEl = buildMessageElementFromHtml(htmlContent, messageId, recordOverride);
  if (!messageEl) return null;
  chatContainer.appendChild(messageEl);
  return messageEl;
}

/**
 * 单条恢复的修复与事件绑定（逐条调用成本高，仅供非批量路径使用）
 * @param {HTMLElement} messageEl
 * @param {boolean|string} resumable
 */
function bindRestoredMessageElement(messageEl, resumable) {
  // 修复旧快照里「空 thinking-content 挂了耗时」导致耗时跑到最右侧的问题
  repairEmptyThinkingDurations(messageEl);
  // 旧快照工具标题栏里打勾状态在耗时左侧，统一挪到耗时右侧（垂直对齐）
  repairToolHeaderStatusOrder(messageEl);

  // 历史缓存里的思考标记是「浮动兄弟节点」：换行时浮动会把后续行挤出缩进。
  // 恢复时把耗时挪到正文右侧（首行末尾），标记并入首段内联，并清掉段落开头空白（含全角），
  // 保证换行后顶头。与批量收口共用同一实现，避免两处逻辑漂移。
  repairThinkingBadgePlacement(messageEl);

  // 连续工具卡片折叠分组（兼容旧快照：扁平连续的卡片恢复时补成分组）
  normalizeToolCallGroups(messageEl);
  refreshToolGroupHeaders(messageEl);
  bindToolGroupHeaders(messageEl);

  // 如果标记为可恢复，在 footer 中挂「继续执行」入口（HTML 中可能不存在）
  // 单一实现在 chat-resume._mountResumeButton：这里的旧内联副本已合并，避免两处按钮行为漂移
  if (resumable) _mountResumeButton(messageEl, resumable);

  // 移除 streaming 类（持久化后不再是流式状态）
  messageEl.classList.remove('streaming');
  
  // 重新绑定事件：折叠/展开思考过程 + 节点数点击筛选（共用绑定逻辑）
  const processHeader = messageEl.querySelector('.thinking-process-header');
  if (processHeader) {
    bindProcessHeaderClick(processHeader);
  }
  
  // 重新绑定工具卡片展开/折叠
  messageEl.querySelectorAll('.tool-call-header').forEach(header => {
    header.addEventListener('click', (e) => {
      // Ctrl/Meta + Click 用于复制，不触发展开/折叠
      if (e.ctrlKey || e.metaKey) return;
      header.closest('.tool-call-item').classList.toggle('expanded');
    });
  });
  
  // 重新绑定 tool-call-result 点击展开完整输出（流式折叠内容）
  messageEl.querySelectorAll('.tool-call-result').forEach(resultDiv => {
    const codeBlock = resultDiv.querySelector('code');
    if (!codeBlock) return;
    // 从 data-full-content 属性获取完整内容（流式输出时存入）
    const fullContent = codeBlock.dataset.fullContent;
    if (!fullContent || fullContent.length <= 500) return;
    const currentText = codeBlock.textContent || '';
    let isExpanded = false;
    resultDiv.style.cursor = 'pointer';
    resultDiv.addEventListener('click', (e) => {
      // Ctrl/Meta + Click 用于复制，不触发展开/折叠
      if (e.ctrlKey || e.metaKey) return;
      e.stopPropagation();
      isExpanded = !isExpanded;
      codeBlock.textContent = isExpanded ? fullContent : currentText;
    });
  });
  
  // 向后兼容：为历史消息中未包裹的裸代码块添加复制按钮
  // 旧版保存的 HTML 中代码块是裸 <pre><code>，缺少 .code-block-container 包裹
  messageEl.querySelectorAll('.tool-call-body > pre, .tool-result-content > pre, .agent-stream-output > pre').forEach(preEl => {
    if (preEl.parentElement.classList.contains('code-block-container')) return;
    const wrapper = document.createElement('div');
    wrapper.className = 'code-block-container';
    wrapper.style.position = 'relative';
    wrapper.innerHTML = `<button class="code-copy-btn" title="${t('chatMsg.copyCode')}">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
        <path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25zM5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25z"/>
      </svg>
    </button>`;
    preEl.parentElement.insertBefore(wrapper, preEl);
    wrapper.appendChild(preEl);
  });
  
  // 重新绑定子任务进度折叠/展开 + 节点过滤（与实时渲染共用同一绑定，含幂等守卫）
  messageEl.querySelectorAll('.subtask-progress').forEach(progressEl => {
    bindSubtaskProgressClicks(progressEl);
  });
  
  // 重新绑定命令终止按钮（事件委托）
  messageEl.querySelectorAll('.tool-call-terminate-btn, .agent-stream-terminate-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      showCommandTerminateDialog(state.activeSessionId);
    });
  });

  // 重新绑定终止等待按钮（事件委托）
  messageEl.querySelectorAll('.tool-call-abort-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      chrome.runtime.sendMessage({ type: 'ABORT_CURRENT_TOOL', sessionId: state.activeSessionId });
      btn.disabled = true;
      btn.title = t('chatMsg.aborting');
    });
  });
  
  // 重新绑定底部工具栏按钮事件
    const footer = messageEl.querySelector('.message-footer');
    if (footer) {
      // 朗读按钮：事件监听无法随 outerHTML 持久化，恢复时统一重绑（旧快照没有按钮时才创建）
      ensureRestoredSpeakButton(messageEl, footer);
      // 复制按钮
      const copyBtn = footer.querySelector('.copy-btn');
      if (copyBtn) {
        copyBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          copyAssistantMessage(messageEl, copyBtn, e);
        });
      }
      // 引用按钮
    const quoteBtn = footer.querySelector('.quote-btn');
    if (quoteBtn) {
      quoteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        quoteAndAsk(messageEl);
      });
    }
    // 导出菜单
    const exportTrigger = footer.querySelector('.export-trigger-btn');
    const exportDropdown = footer.querySelector('.export-dropdown');
    if (exportTrigger && exportDropdown) {
      exportTrigger.addEventListener('click', (e) => {
        e.stopPropagation();
        document.querySelectorAll('.export-dropdown.show').forEach(menu => {
          if (menu !== exportDropdown) menu.classList.remove('show');
        });
        exportDropdown.classList.toggle('show');
      });
      exportDropdown.querySelector('.export-docx-item')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        // 导入是异步的，事件派发结束时 currentTarget 会被复位为 null，必须先捕获
        const docxBtn = e.currentTarget;
        const { exportAssistantMessageToDocx } = await import('./chat-export.js');
        exportAssistantMessageToDocx(messageEl, docxBtn, exportDropdown);
      });
      exportDropdown.querySelector('.export-md-item')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        const mdBtn = e.currentTarget;
        const { exportAssistantMessageToMarkdown } = await import('./chat-export.js');
        exportAssistantMessageToMarkdown(messageEl, mdBtn, exportDropdown);
      });
      exportDropdown.querySelector('.export-pdf-item')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        const pdfBtn = e.currentTarget;
        const { exportAssistantMessageToPdf } = await import('./chat-export.js');
        exportAssistantMessageToPdf(messageEl, pdfBtn, exportDropdown);
      });
      exportDropdown.querySelector('.export-image-item')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        const imageBtn = e.currentTarget;
        const { exportAssistantMessageToImage } = await import('./chat-export.js');
        exportAssistantMessageToImage(messageEl, imageBtn, exportDropdown);
      });
    }

    // 重新绑定原型预览按钮事件
    const prototypeBtn = footer.querySelector('.prototype-btn-small');
    if (prototypeBtn) {
      const logs = getMessageExecutionLog(messageEl);
      const prototypeCall = logs.find(e => e.nodeType === 'tool_exec' && e.action?.name === 'preview_ui' || e.action?.name === 'preview_preview_ui' && e.status === 'success');
      if (prototypeCall) {
        prototypeBtn.addEventListener('click', () => {
          let prototypeId = prototypeCall.prototypeId;
          if (!prototypeId && prototypeCall.observation) {
            try {
              const parsed = typeof prototypeCall.observation === 'string' 
                ? JSON.parse(prototypeCall.observation) : prototypeCall.observation;
              prototypeId = parsed?.prototypeId;
            } catch (e) {}
          }
          if (prototypeId) {
            loadAndShowPrototype(prototypeId);
          } else {
            logger.error('[SidePanel] not found prototypeId,entry keys:', Object.keys(prototypeCall), 'observation:', prototypeCall.observation);
          }
        });
      }
    }

    // 重新绑定收藏按钮事件
    const bookmarkBtn = footer.querySelector('.bookmark-btn');
    if (bookmarkBtn) {
      // 先恢复正确的视觉状态
      updateBookmarkBtnState(bookmarkBtn, state.activeSessionId, messageEl.dataset.messageId);
      bookmarkBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const sid = state.activeSessionId;
        const mid = messageEl.dataset.messageId;
        if (bookmarkBtn.classList.contains('bookmarked')) {
          await removeBookmark(sid, mid);
          updateBookmarkBtnState(bookmarkBtn, sid, mid);
          const { refreshBookmarkPanel } = await import('./bookmark-panel.js');
          refreshBookmarkPanel();
        } else {
          const textContent = getMessageTextContent(messageEl);
          const sessionTitle = state.sessions.find(s => s.id === sid)?.title || '';
          await addBookmark(sid, mid, textContent, sessionTitle);
          updateBookmarkBtnState(bookmarkBtn, sid, mid);
          const { refreshBookmarkPanel } = await import('./bookmark-panel.js');
          refreshBookmarkPanel();
        }
      });
    }

    // 重新绑定删除按钮事件
    const deleteBtn = footer.querySelector('.delete-btn');
    if (deleteBtn) {
      deleteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        deleteMessage(messageEl);
      });
    }

    // 重新绑定分叉按钮事件（消息级分叉：仅复制到此条消息为止）
    const forkBtn = footer.querySelector('.fork-btn');
    if (forkBtn) {
      forkBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const mid = messageEl.dataset.messageId;
        if (!mid) return;
        await handleDuplicateSession(state.activeSessionId, mid);
      });
    }

    // 重新绑定"继续执行"按钮事件（HTML 中已存在的情况）
    const existingResumeBtn = footer.querySelector('.resume-task-btn');
    if (existingResumeBtn) {
      existingResumeBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (existingResumeBtn.disabled) return;
        const guidance = await showResumeDialog({ budgetEnded: _isBudgetResume(messageEl) });
        if (guidance === null) return;
        existingResumeBtn.disabled = true;
        existingResumeBtn.style.opacity = '0.6';
        existingResumeBtn.style.cursor = 'not-allowed';
        resumeTask(state.activeSessionId, guidance).finally(() => {
          existingResumeBtn.disabled = false;
          existingResumeBtn.style.opacity = '';
          existingResumeBtn.style.cursor = '';
        });
      });
    }

    // 重新绑定文件产物按钮点击事件
    rebindArtifactsButton(messageEl);

    // 重新绑定 Token 消耗标签点击事件（HTML 恢复后事件丢失）
    const tokenTag = footer.querySelector('.token-usage-tag');
    if (tokenTag && !tokenTag._clickBound) {
      tokenTag._clickBound = true;
      tokenTag.style.cursor = 'pointer';
      tokenTag.addEventListener('click', (e) => {
        e.stopPropagation();
        try {
          const log = getMessageExecutionLog(messageEl);
          const tokenSummary = aggregateTokenUsage(log);
          if (tokenSummary) {
            showTokenPopup(tokenSummary, tokenTag);
          }
        } catch {}
      });
    }
  }

  // 用户消息工具栏按钮事件（.message-toolbar：编辑、复制、删除）
  const userToolbar = messageEl.querySelector('.message-toolbar');
  if (userToolbar) {
    const editBtn = userToolbar.querySelector('.edit-btn');
    if (editBtn) {
      editBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        editAndResendMessage(messageEl);
      });
    }

    const copyBtn = userToolbar.querySelector('.copy-btn');
    if (copyBtn) {
      copyBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        copyMessage(messageEl, copyBtn);
      });
    }

    const deleteBtn = userToolbar.querySelector('.delete-btn');
    if (deleteBtn) {
      deleteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        deleteMessage(messageEl);
      });
    }
  }

  // 用户消息图片点击预览事件
  messageEl.querySelectorAll('.user-message-image').forEach(imgEl => {
    if (!imgEl.hasAttribute('loading')) imgEl.setAttribute('loading', 'lazy');
    if (!imgEl.hasAttribute('decoding')) imgEl.setAttribute('decoding', 'async');
    imgEl.addEventListener('click', () => {
      openImagePreview(imgEl.src, imgEl);
    });
  });

  // PERF-10：代码块/表格按钮改走 document 捕获委托，恢复出的按钮（其 data-bound 旧标记
  // 随 HTML 一并带回但无人再读）点击即时生效，不再需要"清标志 + 重扫重绑"。
  
}

// ============================================================
// 批量恢复（切会话全量重建 / 启动水合）的统一收口
// ============================================================
//
// 背景：逐条 restoreMessageFromHtml 会在每条消息上做十余次 querySelectorAll 与逐元素
// addEventListener，重会话（几百条）切换时是主要的长任务来源。批量路径改为：
//   restoreMessageFromHtmlLite 逐条「只解析 + 追加」 → finalizeRestoredHistory 一次收口
// 逐条的解析/瘦身/位置修复仍然保留，只是从「每条各做一遍」提到「整容器做一遍」。

// addMessage 自己已经完成了全部事件绑定与逐条修复：批量收口时必须跳过这些消息，
// 否则同一按钮会绑两次（复制两次、收藏加了又删、导出下拉 toggle 两次等于没反应）。
// 用 WeakSet 而不是 DOM 属性：属性会被缓存快照序列化进 HTML，缓存恢复后会导致「跳过绑定」
// 从而整个会话的按钮全部失灵。
const selfBoundMessageEls = new WeakSet();

/** 该元素（或其所属消息根）是否由 addMessage 自行完成过绑定 */
function isSelfBoundElement(el) {
  if (!el) return false;
  if (selfBoundMessageEls.has(el)) return true;
  const root = typeof el.closest === 'function' ? el.closest('.message, .message-wrapper') : null;
  return !!root && selfBoundMessageEls.has(root);
}

/**
 * 承接待恢复的整批消息：补齐逐条修复里「必须做但不能逐条重复做」的三件事，
 * 然后复用缓存恢复那套容器级重绑（rebindAllMessages），保证两条路径最终状态一致。
 *
 * 覆盖的逐条逻辑（原本只在 restoreMessageFromHtml 里）：
 *   1. 旧快照残留的 .streaming 类清除
 *   2. 思考标记位置修复（浮动兄弟节点挪进正文首段 + 段首空白清理）
 *   3. resumable 消息补「继续执行」入口（HTML 里通常没有这个按钮）
 * @param {HTMLElement} container - 聊天容器
 */
export function finalizeRestoredHistory(container) {
  if (!container) return;
  // 1. 旧版本持久化的 HTML 可能带着流式态
  container.querySelectorAll('.message.streaming').forEach((el) => el.classList.remove('streaming'));
  // 2. 思考耗时标记：历史缓存里是浮动兄弟节点，换行会把后续行挤出缩进
  repairThinkingBadgePlacement(container);
  // 3. 可续跑消息的入口（幂等：已有按钮时直接返回）
  mountResumeButtonsForHistory(container);
  // 4. 容器级一次性绑定（与 sessionDOMCache 命中路径同一套实现）
  rebindAllMessages(container);
}

/**
 * 旧快照工具标题栏里打勾状态位于耗时左侧，统一挪到耗时右侧，保证多行图标垂直对齐
 * @param {HTMLElement} container
 */
function repairToolHeaderStatusOrder(container) {
  container.querySelectorAll('.tool-call-header').forEach((header) => {
    const status = header.querySelector('.tool-result-status');
    const duration = header.querySelector('.tool-result-duration');
    if (!status || !duration) return;
    // 仅当状态在耗时之前时才需要挪动
    if (status.compareDocumentPosition(duration) & Node.DOCUMENT_POSITION_FOLLOWING) {
      duration.after(status);
    }
  });
}

/**
 * 把容器内所有思考耗时标记归位到正文里（批量版）
 * @param {HTMLElement} container
 */
function repairThinkingBadgePlacement(container) {
  container.querySelectorAll('.thinking-badge').forEach((badge) => {
    const next = badge.nextElementSibling;
    const insideContent = badge.closest('.thinking-content');
    let content = next && next.classList.contains('thinking-content') ? next : insideContent;
    // 紧跟的空正文容器不算正文：移除它，耗时留在左侧 badge 里
    if (content && content === next && !thinkingContentHasContent(content)) {
      content.remove();
      content = null;
    }
    const durationEl = badge.querySelector('.thinking-duration');
    if (durationEl && content) {
      content.dataset.duration = durationEl.textContent.trim();
      durationEl.remove();
    }
    // 已经在正文内部：原位保留
    if (insideContent) return;
    // 孤立标记：这一轮只发起了工具调用、没有正文，保留图标+耗时作为时间线痕迹
    if (!content) return;
    const body = content.querySelector('.markdown-body') || content;
    const first = body.firstElementChild;
    const host = first && /^(P|LI|H[1-6])$/.test(first.tagName) ? first : body;
    host.insertBefore(badge, host.firstChild);
  });
  container.querySelectorAll('.thinking-content p').forEach((p) => {
    const first = p.firstChild;
    if (first && first.nodeType === 3) first.nodeValue = first.nodeValue.replace(/^[\s\u3000]+/, '');
  });
}

/**
 * 为标记了 resumable 的历史消息补「继续执行」按钮（批量版，幂等）
 * @param {HTMLElement} container
 */
function mountResumeButtonsForHistory(container) {
  const withResume = (state.messageHistory || []).filter((m) => m && m.resumable && m.messageId);
  if (withResume.length === 0) return;
  const byId = new Map();
  container.querySelectorAll('.message[data-message-id]').forEach((el) => {
    byId.set(el.dataset.messageId, el);
  });
  for (const msg of withResume) {
    const el = byId.get(msg.messageId);
    // 已被 addMessage 处理过（正在流式的轮次）或其他容器：交给各自路径
    if (!el || isSelfBoundElement(el)) continue;
    _mountResumeButton(el, msg.resumable);
  }
}

/**
 * 批量重新绑定缓存恢复后的消息交互事件
 * 用于从 sessionDOMCache 恢复时，一次性绑定所有事件，避免逐条 rebuild 的开销
 * @param {HTMLElement} container - chatContainer 元素
 */
export function rebindAllMessages(container) {
  // 整轮共享的文件链接探测上下文：批量重绑时把「每条消息各探测一次根路径」合并成一次
  // （探测本身仍是实时请求，Agent 不可达时 fail-closed 行为不变）
  const linkCtx = createFileLinkContext({
    sessionId: state.activeSessionId || null,
    getSessionId: () => state.activeSessionId || null,
  });
  // DOM 快照里大体积 dataset 属性已被剥离，按当前会话历史重新绑定记录引用
  hydrateMessageDatasets(container, state.messageHistory);
  // 历史图片延迟解码，避免重会话一次性把全部原图解码进内存
  container.querySelectorAll('.user-message-image').forEach(imgEl => {
    if (!imgEl.hasAttribute('loading')) imgEl.setAttribute('loading', 'lazy');
    if (!imgEl.hasAttribute('decoding')) imgEl.setAttribute('decoding', 'async');
  });
  // 向后兼容：为缓存恢复的旧版消息中未包裹的裸代码块添加复制按钮
  container.querySelectorAll('.tool-call-body > pre, .tool-result-content > pre, .agent-stream-output > pre').forEach(preEl => {
    if (preEl.parentElement.classList.contains('code-block-container')) return;
    const wrapper = document.createElement('div');
    wrapper.className = 'code-block-container';
    wrapper.style.position = 'relative';
    wrapper.innerHTML = `<button class="code-copy-btn" title="${t('chatMsg.copyCode')}">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
        <path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25zM5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25z"/>
      </svg>
    </button>`;
    preEl.parentElement.insertBefore(wrapper, preEl);
    wrapper.appendChild(preEl);
  });

  // 思考过程折叠/展开 + 节点数点击筛选（共用绑定逻辑）
  container.querySelectorAll('.thinking-process-header').forEach(header => {
    if (isSelfBoundElement(header)) return;
    bindProcessHeaderClick(header);
  });

  // 修复旧缓存里的空思考容器耗时 + 连续工具卡片分组
  repairEmptyThinkingDurations(container);
  repairToolHeaderStatusOrder(container);
  normalizeToolCallGroups(container);
  refreshToolGroupHeaders(container);
  bindToolGroupHeaders(container);

  // 工具卡片展开/折叠
  container.querySelectorAll('.tool-call-header').forEach(header => {
    if (isSelfBoundElement(header)) return;
    header.addEventListener('click', (e) => {
      // Ctrl/Meta + Click 用于复制，不触发展开/折叠
      if (e.ctrlKey || e.metaKey) return;
      const item = header.closest('.tool-call-item');
      if (item) item.classList.toggle('expanded');
    });
  });

  // 重新绑定 tool-call-result 点击展开完整输出（流式折叠内容）
  container.querySelectorAll('.tool-call-result').forEach(resultDiv => {
    if (isSelfBoundElement(resultDiv)) return;
    const codeBlock = resultDiv.querySelector('code');
    if (!codeBlock) return;
    // 从 data-full-content 属性获取完整内容（流式输出时存入）
    const fullContent = codeBlock.dataset.fullContent;
    if (!fullContent || fullContent.length <= 500) return;
    const currentText = codeBlock.textContent || '';
    let isExpanded = false;
    resultDiv.style.cursor = 'pointer';
    resultDiv.addEventListener('click', (e) => {
      // Ctrl/Meta + Click 用于复制，不触发展开/折叠
      if (e.ctrlKey || e.metaKey) return;
      e.stopPropagation();
      isExpanded = !isExpanded;
      codeBlock.textContent = isExpanded ? fullContent : currentText;
    });
  });

  // 重新绑定子任务进度折叠/展开 + 节点过滤（与实时渲染共用同一绑定，含幂等守卫）
  container.querySelectorAll('.subtask-progress').forEach(progressEl => {
    if (isSelfBoundElement(progressEl)) return;
    bindSubtaskProgressClicks(progressEl);
  });

  // 重新绑定命令终止按钮（事件委托）
  container.querySelectorAll('.tool-call-terminate-btn, .agent-stream-terminate-btn').forEach(btn => {
    if (isSelfBoundElement(btn)) return;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      showCommandTerminateDialog(state.activeSessionId);
    });
  });

  // 重新绑定终止等待按钮（事件委托）
  container.querySelectorAll('.tool-call-abort-btn').forEach(btn => {
    if (isSelfBoundElement(btn)) return;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      chrome.runtime.sendMessage({ type: 'ABORT_CURRENT_TOOL', sessionId: state.activeSessionId });
      btn.disabled = true;
      btn.title = t('chatMsg.aborting');
    });
  });

  // 底部工具栏按钮事件
  container.querySelectorAll('.message-footer').forEach(footer => {
    const messageEl = footer.closest('.message');
    if (!messageEl) return;

    // addMessage 建出来的消息已经绑好全部按钮：只刷新收藏按钮的视觉状态，不重复绑定。
    // （重复绑定会让收藏「加了又删」、导出下拉 toggle 两次等于没反应、复制执行两次）
    if (isSelfBoundElement(messageEl)) {
      const bookmarkBtn = footer.querySelector('.bookmark-btn');
      if (bookmarkBtn) updateBookmarkBtnState(bookmarkBtn, state.activeSessionId, messageEl.dataset.messageId);
      return;
    }

    // 朗读按钮：事件监听与播放态都不会随 DOM 缓存持久化，重绑已有按钮并重置状态
    ensureRestoredSpeakButton(messageEl, footer);

    const copyBtn = footer.querySelector('.copy-btn');
    if (copyBtn) {
      copyBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        copyAssistantMessage(messageEl, copyBtn, e);
      });
    }

    const quoteBtn = footer.querySelector('.quote-btn');
    if (quoteBtn) {
      quoteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        quoteAndAsk(messageEl);
      });
    }

    const exportTrigger = footer.querySelector('.export-trigger-btn');
    const exportDropdown = footer.querySelector('.export-dropdown');
    if (exportTrigger && exportDropdown) {
      exportTrigger.addEventListener('click', (e) => {
        e.stopPropagation();
        document.querySelectorAll('.export-dropdown.show').forEach(menu => {
          if (menu !== exportDropdown) menu.classList.remove('show');
        });
        exportDropdown.classList.toggle('show');
      });
      exportDropdown.querySelector('.export-docx-item')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        // 导入是异步的，事件派发结束时 currentTarget 会被复位为 null，必须先捕获
        const docxBtn = e.currentTarget;
        const { exportAssistantMessageToDocx } = await import('./chat-export.js');
        exportAssistantMessageToDocx(messageEl, docxBtn, exportDropdown);
      });
      exportDropdown.querySelector('.export-md-item')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        const mdBtn = e.currentTarget;
        const { exportAssistantMessageToMarkdown } = await import('./chat-export.js');
        exportAssistantMessageToMarkdown(messageEl, mdBtn, exportDropdown);
      });
      exportDropdown.querySelector('.export-pdf-item')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        const pdfBtn = e.currentTarget;
        const { exportAssistantMessageToPdf } = await import('./chat-export.js');
        exportAssistantMessageToPdf(messageEl, pdfBtn, exportDropdown);
      });
      exportDropdown.querySelector('.export-image-item')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        const imageBtn = e.currentTarget;
        const { exportAssistantMessageToImage } = await import('./chat-export.js');
        exportAssistantMessageToImage(messageEl, imageBtn, exportDropdown);
      });
    }

    const prototypeBtn = footer.querySelector('.prototype-btn-small');
    if (prototypeBtn) {
      const logs = getMessageExecutionLog(messageEl);
      const prototypeCall = logs.find(e => e.nodeType === 'tool_exec' && e.action?.name === 'preview_ui' || e.action?.name === 'preview_preview_ui' && e.status === 'success');
      if (prototypeCall) {
        prototypeBtn.addEventListener('click', () => {
          let prototypeId = prototypeCall.prototypeId;
          if (!prototypeId && prototypeCall.observation) {
            try {
              const parsed = typeof prototypeCall.observation === 'string'
                ? JSON.parse(prototypeCall.observation) : prototypeCall.observation;
              prototypeId = parsed?.prototypeId;
            } catch (e) {}
          }
          if (prototypeId) {
            loadAndShowPrototype(prototypeId);
          }
        });
      }
    }

    // 重新绑定收藏按钮事件
    const bookmarkBtn = footer.querySelector('.bookmark-btn');
    if (bookmarkBtn) {
      // 先恢复正确的视觉状态
      updateBookmarkBtnState(bookmarkBtn, state.activeSessionId, messageEl.dataset.messageId);
      bookmarkBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const sid = state.activeSessionId;
        const mid = messageEl.dataset.messageId;
        if (bookmarkBtn.classList.contains('bookmarked')) {
          await removeBookmark(sid, mid);
          updateBookmarkBtnState(bookmarkBtn, sid, mid);
          const { refreshBookmarkPanel } = await import('./bookmark-panel.js');
          refreshBookmarkPanel();
        } else {
          const textContent = getMessageTextContent(messageEl);
          const sessionTitle = state.sessions.find(s => s.id === sid)?.title || '';
          await addBookmark(sid, mid, textContent, sessionTitle);
          updateBookmarkBtnState(bookmarkBtn, sid, mid);
          const { refreshBookmarkPanel } = await import('./bookmark-panel.js');
          refreshBookmarkPanel();
        }
      });
    }

    const deleteBtn = footer.querySelector('.delete-btn');
    if (deleteBtn) {
      deleteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        deleteMessage(messageEl);
      });
    }

    // 重新绑定分叉按钮事件（消息级分叉：仅复制到此条消息为止）
    const forkBtn = footer.querySelector('.fork-btn');
    if (forkBtn) {
      forkBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const mid = messageEl.dataset.messageId;
        if (!mid) return;
        await handleDuplicateSession(state.activeSessionId, mid);
      });
    }

    // 重新绑定"继续执行"按钮事件
    const resumeBtn = footer.querySelector('.resume-task-btn');
    if (resumeBtn) {
      resumeBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (resumeBtn.disabled) return;
        const guidance = await showResumeDialog({ budgetEnded: _isBudgetResume(messageEl) });
        if (guidance === null) return;
        resumeBtn.disabled = true;
        resumeBtn.style.opacity = '0.6';
        resumeBtn.style.cursor = 'not-allowed';
        resumeTask(state.activeSessionId, guidance).finally(() => {
          resumeBtn.disabled = false;
          resumeBtn.style.opacity = '';
          resumeBtn.style.cursor = '';
        });
      });
    }

    // 重新绑定文件产物按钮点击事件（本轮的根路径探测由 linkCtx 共享）
    rebindArtifactsButton(messageEl, linkCtx);

    // 重新绑定 Token 消耗标签点击事件（历史消息恢复后事件丢失）
    const tokenTag = footer.querySelector('.token-usage-tag');
    if (tokenTag && !tokenTag._clickBound) {
      tokenTag._clickBound = true;
      tokenTag.style.cursor = 'pointer';
      tokenTag.addEventListener('click', (e) => {
        e.stopPropagation();
        try {
          const log = getMessageExecutionLog(messageEl);
          const tokenSummary = aggregateTokenUsage(log);
          if (tokenSummary) {
            showTokenPopup(tokenSummary, tokenTag);
          }
        } catch {}
      });
    }
  });

  // 用户消息工具栏按钮事件（.message-toolbar：编辑、复制、删除）
  container.querySelectorAll('.message-toolbar').forEach(toolbar => {
    const messageEl = toolbar.closest('.message');
    if (!messageEl) return;
    // addMessage 已绑好编辑/复制/删除，跳过避免重复执行
    if (isSelfBoundElement(messageEl)) return;

    const editBtn = toolbar.querySelector('.edit-btn');
    if (editBtn) {
      editBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        editAndResendMessage(messageEl);
      });
    }

    const copyBtn = toolbar.querySelector('.copy-btn');
    if (copyBtn) {
      copyBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        copyMessage(messageEl, copyBtn);
      });
    }

    const deleteBtn = toolbar.querySelector('.delete-btn');
    if (deleteBtn) {
      deleteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        deleteMessage(messageEl);
      });
    }
  });

  // 用户消息图片点击预览事件
  container.querySelectorAll('.user-message-image').forEach(imgEl => {
    if (isSelfBoundElement(imgEl)) return;
    imgEl.addEventListener('click', () => {
      openImagePreview(imgEl.src, imgEl);
    });
  });

  // 移除旧的 mermaid 工具栏（缓存恢复后需重建以绑定事件）
  container.querySelectorAll('.mermaid-controls').forEach(c => c.remove());

  // PERF-10：按钮走 document 捕获委托，无需再"清 bound 标志 + 重扫重绑"；
  // addTableToolbarEvents() 现仅为幂等地确保委托已绑（新加入 DOM 的按钮点击即时生效）。
  addTableToolbarEvents();

  // 重新绑定事件委托
  bindExecutionLogDelegate();
  bindReflectionBadgeDelegate();
  // 渲染压缩分隔条（恢复渲染后）
  renderCompactionDivider();
}

// reconnectStreamingElement 已拆分到 chat-streaming.js

// updateStreamingMessage / updateStreamingStatus 已拆分到 chat-streaming.js
// appendToolCallItems / createCodeBlockHtml / appendToolResult / createPreSelectCard
// finalizeStreamingMessage / cancelStreamingTask / finalizeCancelledStream
// 以上 7 个流式输出相关函数均已拆分到 chat-streaming.js

// ============================================================
// 命令终止对话框（仍保留在本模块）
// ============================================================

/**
 * 显示命令终止确认对话框
 * @param {string} sessionId - 会话 ID
 * @returns {Promise<string|null>} 'wait' | 'kill' | null（取消）
 */
function showCommandTerminateDialog(sessionId) {
  return new Promise((resolve) => {
    const existing = document.querySelector('.command-terminate-overlay');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.className = 'command-terminate-overlay';
    
    overlay.innerHTML = `
      <div class="command-terminate-modal">
        <div class="command-terminate-header">
          <div class="command-terminate-icon">⏹</div>
          <div class="command-terminate-title">${t('chatMsg.terminateCommandTitle')}</div>
        </div>
        <div class="command-terminate-body">
          <p>${t('chatMsg.terminateCommandPrompt')}</p>
          <div class="command-terminate-options">
            <button class="command-terminate-option wait-btn">
              <div class="option-icon">🔌</div>
              <div class="option-text">
                <div class="option-title">${t('chatMsg.terminateWaitTitle')}</div>
                <div class="option-desc">${t('chatMsg.terminateWaitDesc')}</div>
              </div>
            </button>
            <button class="command-terminate-option kill-btn">
              <div class="option-icon">💀</div>
              <div class="option-text">
                <div class="option-title">${t('chatMsg.terminateCommandBtnTitle')}</div>
                <div class="option-desc">${t('chatMsg.terminateCommandBtnDesc')}</div>
              </div>
            </button>
          </div>
        </div>
        <div class="command-terminate-footer">
          <button class="command-terminate-cancel">${t('common.cancel')}</button>
        </div>
      </div>
    `;
    
    document.body.appendChild(overlay);
    
    const cleanup = () => {
      overlay.remove();
    };
    
    overlay.querySelector('.command-terminate-cancel').addEventListener('click', () => {
      cleanup();
      resolve(null);
    });
    
    overlay.querySelector('.wait-btn').addEventListener('click', () => {
      cleanup();
      chrome.runtime.sendMessage({ type: 'TERMINATE_COMMAND', sessionId, mode: 'wait' });
      resolve('wait');
    });
    
    overlay.querySelector('.kill-btn').addEventListener('click', () => {
      cleanup();
      chrome.runtime.sendMessage({ type: 'TERMINATE_COMMAND', sessionId, mode: 'kill' });
      resolve('kill');
    });
    
    // 点击遮罩层不关闭（符合规范：仅通过弹窗自身按钮关闭）
  });
}

function showDeleteConfirm(messagePreview) {
  return new Promise((resolve) => {
    const existing = document.querySelector('.delete-confirm-overlay');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.className = 'delete-confirm-overlay';
    
    const previewText = messagePreview.length > 50 
      ? messagePreview.substring(0, 50) + '...' 
      : messagePreview;

    overlay.innerHTML = `
      <div class="delete-confirm-modal">
        <div class="delete-confirm-header">
          <div class="delete-confirm-icon">🗑️</div>
          <div class="delete-confirm-title">${t('chatMsg.confirmDeleteMessage')}</div>
        </div>
        <div class="delete-confirm-body">
          <p>${t('chatMsg.deleteMessageWarning')}</p>
          <div class="delete-confirm-preview">${previewText}</div>
        </div>
        <div class="delete-confirm-footer">
          <button class="delete-confirm-cancel">${t('common.cancel')}</button>
          <button class="delete-confirm-confirm">${t('chatMsg.confirmDelete')}</button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    const cancelBtn = overlay.querySelector('.delete-confirm-cancel');
    const confirmBtn = overlay.querySelector('.delete-confirm-confirm');

    cancelBtn.addEventListener('click', () => {
      overlay.remove();
      resolve(false);
    });

    confirmBtn.addEventListener('click', () => {
      overlay.remove();
      resolve(true);
    });

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) {
      }
    });
  });
}

export async function deleteMessage(messageElement, skipConfirm = false) {
  const messageId = messageElement.dataset.messageId;
  const role = messageElement.classList.contains('user') ? 'user' : 'assistant';
  
  let previewText = '';
  if (role === 'user') {
    previewText = messageElement.textContent.trim();
  } else {
    previewText = getMessageTextContent(messageElement);
  }

  if (!skipConfirm) {
    const confirmed = await showDeleteConfirm(previewText);
    if (!confirmed) return;
  }

  if (messageId) {
    const index = state.messageHistory.findIndex(msg => msg.messageId === messageId);
    if (index !== -1) {
      state.messageHistory.splice(index, 1);
    }
  } else {
    const timestamp = messageElement.dataset.timestamp;
    const index = state.messageHistory.findIndex(msg => msg.timestamp === timestamp);
    if (index !== -1) {
      state.messageHistory.splice(index, 1);
    }
  }

  const prevSibling = messageElement.previousElementSibling;
  if (prevSibling && prevSibling.classList.contains('user-context-bubble')) {
    prevSibling.remove();
  }

  messageElement.remove();

  const chatContainer = document.getElementById('chatContainer');
  const remainingMessages = chatContainer.querySelectorAll('.message');
  
  if (remainingMessages.length === 0) {
    chatContainer.innerHTML = `
      <div class="welcome-message">
        <div class="icon-wrapper">
          <div class="icon">💬</div>
        </div>
        <h2>${t('chat.welcomeTitle')}</h2>
        <p>${t('chat.welcomeSubtitle')}</p>
      </div>
    `;
  }

  await saveChatHistoryAsync({ replaceHistory: true });

  // 防止 saveChatHistoryAsync 静默失败导致 IndexedDB 中残留已删除消息
  // 直接通过 IndexedDB 单独清理，确保搜索时不会出现已删除的消息
  if (messageId && state.activeSessionId) {
    deleteMessageFromSession(state.activeSessionId, messageId).then((ok) => {
      if (!ok) {
        logger.warn('[SidePanel] IndexedDB messagecleanup failed, messageId:', messageId);
      }
    }).catch(err => {
      logger.error('[SidePanel] IndexedDB messagecleanup exception:', err);
    });
  }

  logger.debug(`[SidePanel] deletedmessage: ${role}, messageId: ${messageId}`);
}

/**
 * 统计本次请求实际会下发的 MCP 工具数量（服务级口径，用于 token 估算）
 * 生效服务 = 未被弹窗关闭 且 未被当前助手排除；forcedMcpServerIds 中的服务强制下发
 * @param {string[]|null} forcedMcpServerIds - / 选择器手动指定的服务
 * @returns {Promise<number>}
 */
async function countEffectiveMcpTools(forcedMcpServerIds = null) {
  try {
    const { mcpTools } = await chrome.storage.local.get(['mcpTools']);
    const tools = mcpTools || [];
    const closedSet = new Set(Array.isArray(state.mcpClosedServers) ? state.mcpClosedServers : []);
    const excludedSet = new Set(Array.isArray(state.activeAgentMcpExcludedServerIds) ? state.activeAgentMcpExcludedServerIds : []);
    const forcedSet = new Set(Array.isArray(forcedMcpServerIds) ? forcedMcpServerIds : []);
    return tools.filter(t => {
      const sid = t.serverId || 'unknown';
      if (forcedSet.has(sid)) return true;
      return !closedSet.has(sid) && !excludedSet.has(sid);
    }).length;
  } catch {
    return 0;
  }
}

// 走面板端口定向通道的流式消息类型。
// background 侧 sendStreamMessage 的行为：会话有面板端口时只投端口、不广播；
// 没有端口（面板全关）才回退广播。这两侧必须成对维护，否则会出现消息没人收。
//
// 注意：EXECUTION_STATUS_UPDATE 刻意不在列表里。它除了驱动聊天气泡，还被
// session-dock（跨会话"执行中"指示）与 queue-runner（插话接力判定）通过
// chrome.runtime.onMessage 消费；改走端口会让这些非聊天消费者收不到消息。
const PORT_STREAM_TYPES = new Set([
  'STREAM_START',
  'STREAM_CHUNK',
  'STREAM_TOOL_CALL',
  'STREAM_TOOL_RESULT',
  'STREAM_DONE',
  'AGENT_STREAM',
  'AGENT_STREAM_DONE',
  'API_RETRYING',
  'API_COMPLETE',
  'API_ERROR',
]);

export async function callApi(messages, model, useTools = false, apiParams = {}, options = {}) {
  // options.resumeFromCheckpoint: 是否为从 checkpoint 恢复任务
  //   - true 时忽略 messages/model/useTools，发送 RESUME_REACT 而非 CALL_API
  //   - 由 resumeTask 调用，复用 callApi 的流式输出基础设施
  // options.userGuidance: 恢复时用户追加的任务描述（可选）
  // options.loadingId: 外部传入的 loading 消息 ID（resumeTask 复用 callApi 时使用）
  // options.forcedMcpServerIds: 本次请求强制下发的 MCP 服务 ID 列表（/ 选择器选中，绕过关闭/排除列表）
  const { resumeFromCheckpoint = false, userGuidance = '', loadingId: externalLoadingId = null, forcedMcpServerIds = null, sessionId: explicitSessionId = null, agent: agentOverride = null } = options;

  // 助手配置与 sessionId 同理：调用方给了就用调用方的。跨会话派发时 state.activeAgent*
  // 还是面板当前会话的助手，直接下发会串味（提示词按目标助手取、工具集按面板助手发）。
  const sentAgentId = agentOverride ? agentOverride.agentId : state.activeAgentId;
  const sentAgentToolIds = agentOverride ? agentOverride.agentToolIds : state.activeAgentToolIds;
  const sentAgentSkillIds = agentOverride ? agentOverride.agentSkillIds : state.activeAgentSkillIds;
  const sentAgentMcpExcludedServerIds = agentOverride ? agentOverride.agentMcpExcludedServerIds : state.activeAgentMcpExcludedServerIds;

  const reactConfig = await getReactConfig();
  // 面板看门狗必须晚于后台的预算软着陆：后台只在「轮首」判定 loopTimeout，到点后
  // 还要先让在飞的工具调用收尾（≤ toolTimeout），再跑有界宽限轮（≤ 2 轮纯文本请求，
  // 每轮 ≤ apiTimeout），最后才返回。若这里仍直接拿 loopTimeout 当硬超时，面板必然先到点
  // 发 CANCEL_REACT —— 后台的时间维度软着陆永远跑不到，checkpoint 还会被落成 user_cancelled。
  const graceWatchdogSlackMs = (reactConfig.toolTimeout || 0)
    + 3 * (reactConfig.apiTimeout || 0)
    + 60000;
  const timeoutMs = reactConfig.loopTimeout + graceWatchdogSlackMs;
  
  const reflectionConfig = await new Promise((resolve) => {
    chrome.storage.local.get('reflectionConfig', (result) => {
      resolve(result.reflectionConfig || { enabled: false });
    });
  });
  
  // 捕获当前会话 ID，切换会话后仍能正确过滤本会话的响应
  // 显式传入 sessionId = 队列跨会话接力（目标会话可能不是面板当前显示的那个）
  const mySessionId = explicitSessionId || state.activeSessionId;

  // 生成唯一的请求 ID，用于隔离新旧请求的流式消息，防止旧任务残留输出
  // 恢复模式使用 resume_ 前缀，便于日志区分
  const myCallId = resumeFromCheckpoint
    ? `resume_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`
    : `call_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
  logger.debug(`[SidePanel] callApi: generating callId: ${myCallId}${resumeFromCheckpoint ? ' (restoremode)' : ''}`);

  // 恢复模式：将外部传入的 loadingId 注入到 apiParams._loadingId，
  // 让 STREAM_START 处理逻辑能正确移除 resumeTask 创建的 loading 消息
  if (resumeFromCheckpoint && externalLoadingId) {
    apiParams = { ...apiParams, _loadingId: externalLoadingId };
  }

  // 如果当前会话有正在进行的 API 调用，先取消旧的，防止旧任务残留输出
  if (state.pendingCancelApiMap && state.pendingCancelApiMap.has(mySessionId)) {
    logger.debug('[SidePanel] callApi: detectedsession has ongoing API call with , first cancelold');
    const oldCancel = state.pendingCancelApiMap.get(mySessionId);
    if (oldCancel) {
      oldCancel({ message: t('chatMsg.errTaskReplaced'), executionLog: [] });
    }
  }
  if (state.pendingCallApiSessionIds && state.pendingCallApiSessionIds.has(mySessionId)) {
    state.pendingCallApiSessionIds.delete(mySessionId);
    syncPendingSessionsToStorage();
  }

  // 按 sessionId 隔离的流式元素访问器（防止多会话并行时串台）
  // 实现已拆分到 chat-streaming.js 的 createStreamingElementAccessor
  const _se = createStreamingElementAccessor(mySessionId);

  // 流式消息的端口入口：background 在有面板端口时不再广播 STREAM_*，
  // 而是定向投递到这里，再交给同一个 runtime listener 处理（渲染路径完全不变）。
  // 单通道 FIFO 保证了 START → CHUNK → TOOL_CALL → DONE 的到达顺序，
  // 不需要序号去重/ACK（上一版正是在双通道去重上把 chunk 整批丢掉了）。
  let _portStreamSink = null;
  const _earlyPortStream = [];

  // 建立长连接端口以保持 Service Worker 存活，
  // 防止 API 调用耗时较长时 Chrome 判定 SW 空闲而将其杀死
  const keepalivePort = chrome.runtime.connect({ name: 'keepalive-' + mySessionId });
  logger.debug('[SidePanel] keepalive portconnected, sessionId:', mySessionId);

  // 捕获发起时刻的宿主 tab（= 此刻活跃 tab）作为本地乐观值：tab 绑定模式下面板
  // 仅在宿主 tab 活跃时可见，用户能操作面板即说明宿主 tab 活跃，同步读镜像即为
  // 宿主 tab。关键：不能异步查询（chrome.tabs.query 的回调执行时用户可能已切走
  // tab，会把切过去的 tab 误记为宿主 tab，导致任务完成时误判“面板可见”而静默通知）。
  markSessionHostTab(mySessionId);

  // 上报实例身份（窗口）：供 background 按“发起实例”判定面板是否可见，决定任务
  // 完成/失败与确认/澄清提醒是否弹桌面通知（多实例下互不误判）。宿主 tab 不再随
  // 身份上报（面板镜像存在滞后边缘场景），由 background 用其权威活跃 tab 镜像解析
  // 后经 HOST_TAB_RESOLVED 回传覆盖乐观值；窗口未知时上报 null，background 一律
  // 保守按“不可见”处理（宁可多弹不漏弹）。
  try {
    const windowId = getPanelWindowId();
    keepalivePort.postMessage({
      type: 'KEEPALIVE_IDENTITY',
      identity: windowId != null ? { windowId } : null,
    });
  } catch (err) {
    /* port 已断开（页面卸载竞态）：静默忽略 */
  }


  // 监听 SW 静默重启通知：如果后台检测到 SW 曾崩溃重启，会通过 port 发送 SW_RESTARTED
  // 使用 _swRestartCtx 对象桥接异步的 onMessage 和同步的 Promise executor
  const _swRestartCtx = { restarted: false, rejectFn: null, cleanup: null, checkpoint: null };
  keepalivePort.onMessage.addListener((msg) => {
    // 流式消息定向通道：进入与本函数 registry 中 runtime listener 完全相同的处理逻辑。
    // sink 尚未就绪时先缓存（正常情况下 CALL_API/RESUME_REACT 在 listener 注册之后才发出，
    // 这里只是兜底，防止首字丢失）。
    if (msg && PORT_STREAM_TYPES.has(msg.type)) {
      if (_portStreamSink) {
        _portStreamSink(msg);
      } else if (_earlyPortStream.length < 200) {
        _earlyPortStream.push(msg);
      }
      return;
    }
    // background 权威解析的宿主 tab 回传：覆盖本地乐观值（任务完成时随快照携带）；
    // null 也覆盖（权威源暂无值 → 删除乐观值 → 判定方保守弹，多弹不漏弹）
    if (msg.type === 'HOST_TAB_RESOLVED' && msg.sessionId === mySessionId) {
      setSessionHostTab(mySessionId, msg.hostTabId);
      return;
    }
    if (msg.type === 'SW_RESTARTED' && msg.sessionId === mySessionId) {
      logger.warn('[SidePanel] ⚠️ recei to  SW_RESTARTED notification,background re started,API call lost');
      _swRestartCtx.restarted = true;
      _swRestartCtx.checkpoint = msg.checkpoint || null;
      // 如果 Promise executor 已经初始化（rejectFn 已设置），直接触发清理和拒绝
      if (_swRestartCtx.rejectFn && _swRestartCtx.cleanup) {
        _swRestartCtx.cleanup();
        _swRestartCtx.rejectFn({
          message: t('chatMsg.errSwRestarted'),
          executionLog: [],
          checkpoint: _swRestartCtx.checkpoint,
          swRestarted: true,
        });
      }
    }
    // 澄清/确认弹框与超时：background 优先通过本 port 定向送达发起实例，
    // 避免广播到所有 Tab 的侧边栏；无 port 场景回退广播，
    // 由 clarify-dialog.js / confirm-dialog.js 的 runtime.onMessage 处理
    if (msg.type === 'SHOW_CLARIFY_DIALOG') {
      showClarifyDialog(msg.data);
    } else if (msg.type === 'CLARIFY_TIMEOUT') {
      handleClarifyTimeout(msg);
    } else if (msg.type === 'CLARIFY_EXTENDED') {
      handleClarifyExtended(msg);
    } else if (msg.type === 'SHOW_CONFIRM_DIALOG') {
      showConfirmDialog(msg.data);
    } else if (msg.type === 'DISMISS_CONFIRM_DIALOG') {
      // 后台已自行结算（超时 / 送达失败 / 任务级放行扩散）：撤掉本实例的陈旧弹窗
      dismissConfirmDialog(msg.data);
    }
  });

  // timeoutId / removeListener 需放在 Promise 外层作用域，供 cleanupCallApi 及 pause/resume 闭包访问
  // 放在对象上防止 terser 在 minify 时跨作用域重命名导致 ReferenceError
  const _timeoutCtx = { timeoutId: null, removeListener: () => {} };

  // 统一清理函数：断开 keepalive 端口、清理 listener 和 timeout、清除状态
  const cleanupCallApi = () => {
    // 先摘端口入口再断开：端口里可能还有已排队的流式消息，收尾后不能再往
    // 已 finalize 的气泡里追加文本（否则末尾会多出一截重复内容）
    _portStreamSink = null;
    _earlyPortStream.length = 0;
    try { keepalivePort.disconnect(); } catch (e) {}
    if (_timeoutCtx.timeoutId) { clearTimeout(_timeoutCtx.timeoutId); _timeoutCtx.timeoutId = null; }
    _timeoutCtx.removeListener();
    state.pendingCancelApiMap.delete(mySessionId);
    state.pendingCallApiSessionIds.delete(mySessionId);
    deleteStreamingState(mySessionId);  // 清理本会话的流式元素引用和累积内容
    syncPendingSessionsToStorage();
  };
  
  return new Promise((resolve, reject) => {
    // 桥接 SW 重启检测到 Promise executor
    _swRestartCtx.cleanup = cleanupCallApi;
    _swRestartCtx.rejectFn = reject;

    // SW 重启检测：如果在 Promise 执行前已经收到 SW_RESTARTED 通知，立即 reject
    if (_swRestartCtx.restarted) {
      cleanupCallApi();
      reject({
        message: t('chatMsg.errSwRestarted'),
        executionLog: [],
        checkpoint: _swRestartCtx.checkpoint,
        swRestarted: true,
      });
      return;
    }

    let executionLog = [];
    // 超时文案仍按循环预算展示：看门狗的富余量只是给后台软着陆留的收尾期，
    // 不该让用户读到「超时 X 小时」而以为设置页的配置被改了
    const timeoutSeconds = Math.round(reactConfig.loopTimeout / 1000);
    
    // 流式输出状态
    _se(null);
    setPendingPreselectLog(null);
    setProcessStartTime(0);
    let _streamedContent = '';
    let _agentStreams = new Map();  // execId -> entry（增量追加；卡片未就绪时暂存 pending，回填后不再产生游离块）
    
    // 包装取消函数，供停止按钮使用：同时 reject Promise 并清理 listener 和 timeout
    const cancelApi = (errorResult) => {
      // 如果存在流式输出元素，清理思考中占位
      if (_se()) {
        // 边界兜底：取消时把已累积内容补齐为最终形态，防止增量渲染留下半截尾部
        renderStreamingContentFull(_se(), _streamedContent);
        finalizeCancelledStream(_se());
      }
      cleanupCallApi();
      // 合并执行日志：优先使用本地 executionLog（后台实时推送），其次使用外部传入的
      if (!errorResult.executionLog || errorResult.executionLog.length === 0) {
        errorResult.executionLog = executionLog;
      } else if (executionLog.length > 0) {
        // 两者都有时，以本地为准（后台最新快照）
        errorResult.executionLog = executionLog;
      }
      reject(errorResult);
    };
    // 按 mySessionId 记账，不能用 state.pendingCancelApi setter：setter 以当前激活会话为 key，
    // 而排队接力的 callApi 常常跑在非激活会话上 —— key 写错会让 reattach 的
    // hasLocalListener(sessionId) 误判（重复接管 / 同一终态落两遍），
    // 也与清理侧 delete(mySessionId) 的口径不一致（Map 残留）。
    state.pendingCancelApiMap.set(mySessionId, cancelApi);
    state.pendingCallApiSessionIds.add(mySessionId);
    syncPendingSessionsToStorage();
    logger.debug('[SidePanel] callApi: add pendingCallApiSessionIds, mySessionId =', mySessionId, ', set:', [...state.pendingCallApiSessionIds]);
    
    _timeoutCtx.timeoutId = setTimeout(() => {
      cancelApi({
        message: t('chatMsg.errTimeout', { seconds: timeoutSeconds }),
        executionLog: executionLog
      });
      // 同时通知后台取消（超时场景）
      chrome.runtime.sendMessage({
        type: 'CANCEL_REACT',
        tabId: state.currentTabId,
        // 超时取消必须取消本次请求所属的会话（跨会话接力时它不是面板当前会话）
        sessionId: mySessionId
      }).catch(err => {
        logger.debug('[SidePanel] sendcancelrequest failed:', err.message);
      });
    }, timeoutMs);
    
    const loopStartTime = Date.now();
    let totalPausedDuration = 0;
    let pauseStartTime = null;
    
    const pauseTimeout = () => {
      if (pauseStartTime === null && _timeoutCtx.timeoutId !== null) {
        pauseStartTime = Date.now();
        clearTimeout(_timeoutCtx.timeoutId);
        _timeoutCtx.timeoutId = null;
        logger.debug('[SidePanel]  before sidetimeoutpaused (waitinguser response:clarification/sensitive toolconfirm)');
      }
    };
    
    const resumeTimeout = () => {
      if (pauseStartTime !== null) {
        const pauseDuration = Date.now() - pauseStartTime;
        totalPausedDuration += pauseDuration;
        pauseStartTime = null;
        
        const elapsedTime = Date.now() - loopStartTime;
        const remainingTime = timeoutMs + totalPausedDuration - elapsedTime;
        
        if (remainingTime <= 0) {
          cancelApi({
            message: t('chatMsg.errTimeout', { seconds: timeoutSeconds }),
            executionLog: executionLog
          });
          return;
        }
        
        _timeoutCtx.timeoutId = setTimeout(() => {
          cancelApi({
            message: t('chatMsg.errTimeout', { seconds: timeoutSeconds }),
            executionLog: executionLog
          });
          chrome.runtime.sendMessage({
            type: 'CANCEL_REACT',
            tabId: state.currentTabId,
            sessionId: mySessionId
          }).catch(err => {
            logger.debug('[SidePanel] sendcancelrequest failed:', err.message);
          });
        }, remainingTime);
        
        logger.debug('[SidePanel]  before sidetimeoutrestored,pause duration:', Math.round(pauseDuration / 1000), 's,remaining time:', Math.round(remainingTime / 1000), 's');
      }
    };

    const listener = (message) => {
      // logger.debug('[SidePanel] receito cancelinfo:', message);
      
      // 过滤：只处理属于本会话或没有 sessionId 的消息（兼容）
      // 使用捕获的 mySessionId 而非 state.activeSessionId，确保切换会话后仍能收到本会话的响应
      if (message.sessionId && message.sessionId !== mySessionId) {
        return false;
      }
      
      // 过滤：只处理属于当前请求的流式消息，防止旧任务残留输出
      if (message.callId && message.callId !== myCallId) {
        return false;
      }
      
      if (message.type === 'EXECUTION_STATUS_UPDATE') {
        const deltaLog = message.executionLog || [];
        if (deltaLog.length > 0) {
          deltaLog.forEach(newEntry => {
            const existingIndex = executionLog.findIndex(existing => existing.id === newEntry.id);
            if (existingIndex !== -1) {
              // 与 updateExecutionStatus 共用同一合并语义（保留本地全文 + subtask 元数据兜底），
              // 避免两处逻辑分叉导致子任务信息丢失。
              executionLog[existingIndex] = mergeLogEntry(executionLog[existingIndex], newEntry);
            } else {
              executionLog.push(newEntry);
            }
          });
        }
        
        // 子任务进度显示：每个子任务独立一行，可折叠展开查看执行节点
        if (message.subtaskTotal && message.subtaskTotal > 0) {
          const se = _se();
          if (se) {
            const contentDiv = se.querySelector('.stream-content');
            if (contentDiv) {
              const si = message.subtaskIndex ?? 0;
              // 权威子任务清单：按 index 升序补齐所有行，未执行的渲染为「待执行」，
              // 让用户一眼看出计划了什么、执行到哪、还剩哪些没跑
              const subtaskPlan = extractSubtaskPlan(executionLog);
              // 计划代次隔离：同一轮可能二次 plan_task 重排，新旧计划复用同一套
              // subtaskIndex。计划一旦换代，上一轮的残行必须清掉，否则旧计划多出的
              // 序号会一直挂在面板上；节点统计也必须从本计划起点截断，否则两轮节点
              // 叠加会把 ✓N 算得虚高。
              const planScopedLog = subtaskPlan && subtaskPlan.logIndex > 0
                ? executionLog.slice(subtaskPlan.logIndex)
                : executionLog;
              if (subtaskPlan) {
                const planStamp = String(subtaskPlan.timestamp || subtaskPlan.logIndex);
                if (contentDiv.dataset.planStamp !== planStamp) {
                  contentDiv.dataset.planStamp = planStamp;
                  contentDiv.querySelectorAll('.subtask-progress').forEach(el => el.remove());
                }
              }
              if (subtaskPlan) {
                [...subtaskPlan.items]
                  .sort((a, b) => a.index - b.index)
                  .forEach((item) => {
                    if (item.index === si) return;
                    const rowSel = `.subtask-progress[data-subtask-index="${item.index}"]`;
                    if (contentDiv.querySelector(rowSel)) return;
                    const rowEl = document.createElement('div');
                    rowEl.className = 'subtask-progress subtask-progress-pending';
                    rowEl.dataset.subtaskIndex = item.index;
                    rowEl.innerHTML = renderPendingSubtaskRow(item, subtaskPlan.total || message.subtaskTotal);
                    insertSubtaskRowInOrder(contentDiv, rowEl);
                    bindSubtaskProgressClicks(rowEl);
                  });
              }
              const selector = `.subtask-progress[data-subtask-index="${si}"]`;
              let progressEl = contentDiv.querySelector(selector);
              const wasExpanded = progressEl ? progressEl.classList.contains('subtask-expanded') : false;
              if (!progressEl) {
                progressEl = document.createElement('div');
                progressEl.className = 'subtask-progress';
                progressEl.dataset.subtaskIndex = si;
                insertSubtaskRowInOrder(contentDiv, progressEl);
              }
              
              // 任务图标 + 序数标识
              const taskIcon = SUBTASK_ICON_SVG;
              const idx = si + 1;
              const total = message.subtaskTotal;
              const name = message.subtaskName || '';
              const badge = `<span class="subtask-badge">${idx}/${total}</span>`;
              const chevron = SUBTASK_CHEVRON_SVG;
              
              const isRunning = message.status !== 'success' && message.status !== 'failed';
              
              // 计算节点统计 & 当前执行节点（状态判定前需要：「部分完成」分类依据）
              const allSubtaskNodes = planScopedLog.filter(e => e.subtaskIndex === si && e.nodeType !== 'subtask');
              // 三桶口径（classifySubtaskNodeStats）：success + failed + other === total 恒成立
              const stats = classifySubtaskNodeStats(allSubtaskNodes);
              const totalNodes = stats.total;
              const succeedNodes = stats.success;
              const failedNodes = stats.failed;
              const otherNodes = stats.other;
              const currentNode = allSubtaskNodes.find(n => n.status === 'processing');
              // 展示三态分类：内层循环抛异常判 failed，但节点多数成功 → 「部分完成」（橙）
              const outcome = classifySubtaskOutcome(message.status, succeedNodes, totalNodes);
              // 详情区数据：清单里的任务描述 + 子任务主日志行（产出摘要 / 中断原因）
              const planItem = subtaskPlan ? subtaskPlan.items.find((it) => it.index === si) : null;
              const planDescText = planItem && planItem.description ? String(planItem.description).replace(/\s+/g, ' ').trim() : '';
              const subtaskMainLog = planScopedLog.find(e => e.subtaskIndex === si && e.nodeType === 'subtask');
              // 跳过重放标记：中断前已完成、本轮未执行的子任务必须与真跑完的区分开，
              // 否则两种情况在行里长得完全一样（都是「完成 ✓ 全部完成」），用户无从
              // 知道写操作有没有被二次执行——而这正是防重放唯一的用户价值
              const skipMarkHtml = isSubtaskReplaySkipped(planScopedLog, si)
                ? `<span class="subtask-replay-skipped" title="${escapeAttr(t('chatMsg.subtaskReplaySkippedHint'))}">${t('chatMsg.subtaskReplaySkipped')}</span>`
                : '';
              // 行被真正渲染即脱离「待执行」态（补齐时打的是 pending 样式类）
              progressEl.classList.remove('subtask-progress-pending');
              
              let statusHtml = '';
              if (message.status === 'success') {
                statusHtml = `<span class="subtask-status-done">${t('chatMsg.subtaskDone')}</span>`;
                progressEl.classList.add('subtask-progress-done');
                progressEl.classList.remove('subtask-progress-active');
                progressEl.dataset.terminal = '1';
              } else if (outcome === 'partial') {
                statusHtml = `<span class="subtask-status-partial">${t('chatMsg.subtaskPartial')}</span>`;
                progressEl.classList.add('subtask-progress-failed');
                progressEl.classList.remove('subtask-progress-active');
                progressEl.dataset.terminal = '1';
              } else if (message.status === 'failed') {
                statusHtml = `<span class="subtask-status-failed">${t('chatMsg.subtaskFailed')}</span>`;
                progressEl.classList.add('subtask-progress-failed');
                progressEl.classList.remove('subtask-progress-active');
                progressEl.dataset.terminal = '1';
              } else {
                statusHtml = `<span class="subtask-status-label"><span class="subtask-spinner"></span>${t('chatMsg.subtaskExecuting')}</span>`;
                progressEl.classList.add('subtask-progress-active');
                delete progressEl.dataset.terminal;
              }
              
              // 进度行：运行时显示当前执行节点 + 统计，完成后显示摘要
              let progressLineHtml = '';
              if (isRunning && totalNodes > 0) {
                const nodeTypeIcon = currentNode
                  ? (currentNode.nodeType === 'tool_exec' ? '🔧' : currentNode.nodeType === 'api_call' ? '📡' : currentNode.nodeType === 'reflection' ? '🎯' : currentNode.nodeType === 'preselect' ? '🔍' : '○')
                  : '○';
                const currentNodeName = resolveRunningNodeLabel(currentNode);
                // 提取当前执行工具的参数预览（命令/路径/URL/query 等）
                const currentNodeCmd = currentNode ? getToolCallPreview(currentNode) : '';
                const cmdHtml = currentNodeCmd
                  ? ` <span class="subtask-current-cmd" title="${escapeAttr(currentNodeCmd)}">${escapeHtml(currentNodeCmd)}</span>`
                  : '';
                progressLineHtml = `<div class="subtask-progress-line">
                  <span class="subtask-current-node"><span class="subtask-current-spinner"></span><span class="node-label">${nodeTypeIcon} ${currentNodeName}</span>${cmdHtml}</span>
                  <span class="subtask-node-stats">
                    <span class="subtask-stat-total">${totalNodes}</span>
                    <span class="subtask-stat-done${progressEl._nodeFilter === 'success' ? ' subtask-stat-active' : ''}" data-node-filter="success" title="${t('chatMsg.subtaskFilterHint')}">✓${succeedNodes}</span>
                    ${failedNodes > 0 ? `<span class="subtask-stat-fail${progressEl._nodeFilter === 'failed' ? ' subtask-stat-active' : ''}" data-node-filter="failed" title="${t('chatMsg.subtaskFilterHint')}">✗${failedNodes}</span>` : ''}
                    ${otherNodes > 0 ? `<span class="subtask-stat-other${progressEl._nodeFilter === 'other' ? ' subtask-stat-active' : ''}" data-node-filter="other" title="${t('chatMsg.subtaskStatOtherHint')}">⊘${otherNodes}</span>` : ''}
                  </span>
                </div>`;
              } else if (!isRunning) {
                if (message.status === 'success') {
                  // 数字拆成可点击 span：点击按成功/失败过滤节点列表，再点取消
                  progressLineHtml = `<div class="subtask-progress-line done">
                    <span>${t('chatMsg.subtaskAllDone')}</span>
                    <span class="subtask-node-stats">
                      <span class="subtask-stat-done${progressEl._nodeFilter === 'success' ? ' subtask-stat-active' : ''}" data-node-filter="success" title="${t('chatMsg.subtaskFilterHint')}">✓ ${succeedNodes}</span>
                      <span class="subtask-stat-fail${progressEl._nodeFilter === 'failed' ? ' subtask-stat-active' : ''}" data-node-filter="failed" title="${t('chatMsg.subtaskFilterHint')}">✗ ${failedNodes}</span>
                      ${otherNodes > 0 ? `<span class="subtask-stat-other${progressEl._nodeFilter === 'other' ? ' subtask-stat-active' : ''}" data-node-filter="other" title="${t('chatMsg.subtaskStatOtherHint')}">⊘ ${otherNodes}</span>` : ''}
                    </span>
                  </div>`;
                } else if (message.status === 'failed') {
                  // 真实中断原因：子任务主日志行的 error（内层循环终止异常），
                  // 不再让用户只看到"2 个节点失败"误猜因果
                  const failErrText = subtaskMainLog && subtaskMainLog.error ? String(subtaskMainLog.error).replace(/\s+/g, ' ').trim().slice(0, 120) : '';
                  const failReasonHtml = failErrText ? `<span class="subtask-fail-reason">${escapeHtml(t('chatMsg.subtaskFailReason', { error: failErrText }))}</span>` : '';
                  progressLineHtml = `<div class="subtask-progress-line failed">
                    <span>${t('chatMsg.subtaskPartialFail', { success: succeedNodes, total: totalNodes, fail: failedNodes })}</span>
                    <span class="subtask-node-stats">
                      <span class="subtask-stat-done${progressEl._nodeFilter === 'success' ? ' subtask-stat-active' : ''}" data-node-filter="success" title="${t('chatMsg.subtaskFilterHint')}">✓ ${succeedNodes}</span>
                      <span class="subtask-stat-fail${progressEl._nodeFilter === 'failed' ? ' subtask-stat-active' : ''}" data-node-filter="failed" title="${t('chatMsg.subtaskFilterHint')}">✗ ${failedNodes}</span>
                      ${otherNodes > 0 ? `<span class="subtask-stat-other${progressEl._nodeFilter === 'other' ? ' subtask-stat-active' : ''}" data-node-filter="other" title="${t('chatMsg.subtaskStatOtherHint')}">⊘ ${otherNodes}</span>` : ''}
                    </span>${failReasonHtml}
                  </div>`;
                }
              }
              
              // 渲染折叠头部 + 进度行
              progressEl.innerHTML = `
                <div class="subtask-header">
                  ${chevron}${taskIcon}${badge}<span class="subtask-name" title="${escapeAttr(planDescText)}">${escapeHtml(name)}</span>${skipMarkHtml}${statusHtml}
                </div>
                ${progressLineHtml}
                <div class="subtask-detail-body"></div>
              `;
              
              // 恢复展开状态
              if (wasExpanded) {
                progressEl.classList.add('subtask-expanded');
              }
              
              // 填充执行节点详情
              const detailBody = progressEl.querySelector('.subtask-detail-body');
              // 节点列表渲染抽函数：点击 ✓N/✗N 切换过滤后可局部重绘（每次流式更新都会刷新闭包）
              progressEl._renderNodes = () => {
                if (!detailBody) return;
                // 三段式详情区：任务描述 + 产出摘要 + 执行节点列表（✓N/✗N 过滤只作用于节点列表）
                const sections = [];
                if (planDescText) {
                  sections.push(`<div class="subtask-detail-desc"><span class="subtask-detail-label">${t('chatMsg.subtaskDescLabel')}</span>${escapeHtml(planDescText)}</div>`);
                }
                const resultText = subtaskMainLog && subtaskMainLog.result ? String(subtaskMainLog.result).trim() : '';
                if (resultText) {
                  sections.push(`<div class="subtask-detail-result"><span class="subtask-detail-label">${t('chatMsg.subtaskResultLabel')}</span>${escapeHtml(resultText)}</div>`);
                }
                const subtaskNodes = planScopedLog.filter(e => e.subtaskIndex === si && e.nodeType !== 'subtask');
                // 点击 ✓N/✗N 后只显示对应状态节点；过滤后为空时给出提示而非空白
                const filteredNodes = applyNodeFilter(subtaskNodes, progressEl._nodeFilter);
                let nodesHtml = '';
                if (subtaskNodes.length > 0 && filteredNodes.length === 0) {
                  nodesHtml = `<div class="subtask-node-empty">${escapeHtml(t('chatMsg.subtaskFilterEmpty'))}</div>`;
                } else if (filteredNodes.length > 0) {
                  nodesHtml = filteredNodes.map(node => {
                    const icon = node.nodeType === 'tool_exec' ? '🔧' : node.nodeType === 'api_call' ? '📡' : node.nodeType === 'reflection' ? '🎯' : node.nodeType === 'preselect' ? '🔍' : '○';
                    // 状态位：执行中不放静态 ○——几十上百条节点里读不出「哪条还在跑」，改放旋转环；
                    // 卡片已结束（取消/中断留下的未完成节点）回落成静态 ○，不装作还在加载
                    const stIcon = node.status === 'success' ? '✓' : node.status === 'failed' ? '✗'
                      : (isRunning ? '<span class="subtask-node-spinner"></span>' : '○');
                    const stClass = node.status === 'success' ? 'done' : node.status === 'failed' ? 'failed' : 'processing';
                    const dur = node.duration ? formatDuration(node.duration) : '';
                    const name = escapeHtml(node.nodeName || t('chatMsg.unknownNode'));
                    // 提取工具调用的参数预览（命令/路径/URL/query 等），带 title 显示完整内容
                    let cmdHtml = '';
                    if (node.nodeType === 'tool_exec') {
                      const cmd = getToolCallPreview(node);
                      if (cmd) {
                        cmdHtml = `<span class="subtask-node-cmd" title="${escapeAttr(cmd)}">${escapeHtml(cmd)}</span>`;
                      }
                    }
                    return `<div class="subtask-node ${stClass}">
                      <span class="subtask-node-icon">${icon}</span>
                      <span class="subtask-node-status">${stIcon}</span>
                      <span class="subtask-node-name">${name}${cmdHtml}</span>
                      ${dur ? `<span class="subtask-node-dur">${dur}</span>` : ''}
                    </div>`;
                  }).join('');
                }
                detailBody.innerHTML = sections.join('') + nodesHtml;
              };
              progressEl._renderNodes();
              
              // 绑定折叠/过滤点击（与历史恢复路径共用，内部带幂等守卫）
              bindSubtaskProgressClicks(progressEl);
              
              // 全部子任务完成时，为每个元素统一添加完成样式
              const allDone = message.status === 'success' && idx >= total;
              if (allDone) {
                const allEls = contentDiv.querySelectorAll('.subtask-progress');
                allEls.forEach(el => el.classList.add('subtask-progress-all-done'));
              }

              // 状态对账：终态消息偶发丢失时，非当前行会永久卡在「执行中/待执行」，
              // 以权威 executionLog 就地纠偏（当前行由上方主渲染路径负责）；
              // 复用已解析的 plan 与按计划截断的日志，不重复扫描全量日志
              reconcileSubtaskRowStates(contentDiv, planScopedLog, si, subtaskPlan);
            }
          }
        }
        
        return false;
      }
      
      if (message.type === 'CLARIFY_START') {
        pauseTimeout();
        return false;
      }

      if (message.type === 'CLARIFY_END') {
        resumeTimeout();
        return false;
      }

      // 敏感工具确认期间暂停单次请求超时（与澄清行为一致）
      if (message.type === 'TOOL_CONFIRM_START') {
        pauseTimeout();
        return false;
      }

      if (message.type === 'TOOL_CONFIRM_END') {
        resumeTimeout();
        return false;
      }
      
      // 流式输出消息处理
      if (message.type === 'STREAM_PRESELECT') {
        logger.debug('[SidePanel] received pre-filterlog,:', message.preselectLog?.length);
        setPendingPreselectLog(message.preselectLog || null);
        // 如果流式元素已创建（STREAM_START 先于本消息到达），立即添加预筛选卡片
        if (_se() && getPendingPreselectLog() && getPendingPreselectLog().length > 0) {
          const mc = _se().querySelector('.message-content');
          if (mc) {
            getPendingPreselectLog().forEach(entry => {
              const preselectCard = createPreSelectCard(entry);
              mc.insertBefore(preselectCard, mc.firstChild);
            });
            setPendingPreselectLog(null);
            logger.debug('[SidePanel] pre-filtercard imageappended to existingstreamingelement');
          }
        }
        return false;
      }
      
      if (message.type === 'API_RETRYING') {
        // 请求重试提示：就地更新"思考中"状态行（流式阶段）或 loading 文本（等待阶段），
        // 首个数据块到达后由 updateStreamingMessage 自动恢复为"输出中..."（dataset.retrying 标记）
        // 文案与接管路径共用 chatStream.retrying + markStreamingRetrying，避免两套口径各自演化
        const se = _se();
        if (se) {
          markStreamingRetrying(se, message.attempt, message.maxRetries);
        } else {
          const loadingText = document.querySelector('.loading-message .loading-text');
          if (loadingText) {
            loadingText.textContent = t('chatStream.retrying', { attempt: message.attempt, max: message.maxRetries });
          }
        }
        return false;
      }

      if (message.type === 'STREAM_START') {
        logger.debug('[SidePanel] streamingoutput start');
        // 移除 loading 消息（通过 _loadingId 精确定位当前会话的 loading）
        const loadingId = apiParams._loadingId;
        const loadingDiv = loadingId ? document.getElementById(loadingId) : document.querySelector('.loading-message');
        if (loadingDiv) {
          loadingDiv.remove();
        }
        // 清理执行日志监听器
        if (state.executionLogListener) {
          chrome.runtime.onMessage.removeListener(state.executionLogListener);
          state.executionLogListener = null;
        }
        state.currentExecutionStatus = null;
        
        if (!_se()) {
          _se(addStreamingMessage(mySessionId));
          setProcessStartTime(Date.now());

          // 如果有待处理的预筛选日志，立即添加预筛选卡片到 message-content 最前面
          // （在 thinking-indicator 之前，确保视觉上预筛选卡片先于思考中显示）
          if (getPendingPreselectLog() && getPendingPreselectLog().length > 0) {
            const mc = _se().querySelector('.message-content');
            getPendingPreselectLog().forEach(entry => {
              const preselectCard = createPreSelectCard(entry);
              mc.insertBefore(preselectCard, mc.firstChild);
            });
            setPendingPreselectLog(null);
          }
        } else {
          // 后续 ReAct 迭代：在 stream-content 末尾添加新的思考指示器
          const contentDiv = _se().querySelector('.stream-content');
          if (contentDiv) {
            const existingThinking = contentDiv.querySelector('.thinking-indicator:not(.hidden)');
            if (existingThinking) {
              logger.warn('[STREAM_START]  has can seen thinking indicator,skipcreate:', existingThinking);
            }
            if (!existingThinking) {
              // 连续工具调用阶段把「思考中」挂到现有卡片/分组标题上，不再插整行指示器
              beginThinkingRound(_se());
            }
          }
        }
        
        // 气泡带上本轮 callId：流式期间的快照靠它判定「读回来的还是不是同一轮」
        _se().dataset.callId = myCallId;
        _streamedContent = '';
        setStreamedContent(mySessionId, '');
        setThinkingStartTime(Date.now());
        setReasoningContent('');
        // 新一轮"思考中"指示器 / 预筛选卡片刚插入到流式消息底部，增加了高度，
        // 但要等下一个 STREAM_CHUNK 才由 updateStreamingMessage 触发滚动，导致思考阶段
        // "思考中"下半部被遮挡。此处按智能滚动立即补一次到底。
        scrollStreamingToBottom(_se());
        return false;
      }

      if (message.type === 'STREAM_CHUNK') {
        if (_se()) {
          _streamedContent += message.delta;
          setStreamedContent(mySessionId, _streamedContent);
          // 如果流式元素已脱离 DOM（用户切换过会话），仍然累积内容到 Map，
          // 但跳过 DOM 更新（等切回时通过 reconnectStreamingElement 恢复渲染）
          if (_se().isConnected) {
            updateStreamingMessage(_se(), _streamedContent);
          }
        }
        return false;
      }

      if (message.type === 'STREAM_TOOL_CALL') {
        if (!_se()) {
          _se(addStreamingMessage(mySessionId));
          setProcessStartTime(Date.now());
        }
        if (_se() && message.toolCalls?.length > 0) {
          // 边界兜底：工具卡片插入前把正文补齐为最终形态，避免增量渲染的残留尾部
          // 与卡片顺序错位（例如最后一段仍在 Markdown 块内时被截断）
          renderStreamingContentFull(_se(), message.thinkingContent || _streamedContent);
          appendToolCallItems(_se(), message.toolCalls);
        }
        return false;
      }
      
      if (message.type === 'STREAM_TOOL_RESULT') {
        if (_se() && message.result) {
          appendToolResult(message.result, _se());
        }
        return false;
      }
      
      if (message.type === 'AGENT_STREAM') {
        if (_se() && message.execId) {
          const se = _se();
          // 输出归位：卡片在就写进卡片，卡片未就绪先暂存（避免 .stream-content 末尾堆游离「执行结果」块）
          registerAgentStreamStore(se, _agentStreams);
          attachAgentStreamChunk(_agentStreams, se, message);
        }
        return false;
      }
      
      if (message.type === 'AGENT_STREAM_DONE') {
        // Agent 命令执行结束
        if (message.execId) {
          const agentEntry = _agentStreams.get(message.execId);
          if (agentEntry && agentEntry.element && message.exitCode !== 0) {
            agentEntry.element.classList.add('agent-stream-error');
          }
        }
        return false;
      }
      
      if (message.type === 'STREAM_DONE') {
        if (_se()) {
          const statusDiv = _se().querySelector('.stream-status');
          if (statusDiv) {
            if (reflectionConfig?.enabled) {
              statusDiv.textContent = t('chatMsg.reflectionInProgress');
            } else {
              statusDiv.textContent = '';
            }
          }
        }
        return false;
      }
      
      if (message.type === 'API_COMPLETE') {
        // 空内容兜底：模型可能不支持当前输入（如给非视觉模型发图片）而返回空。
        // 必须无条件 finalize 流式元素——否则其“思考中”占位不会被清除，
        // 任务已结束却永远卡在“思考中”；content 为空时用兜底文案填充，避免空白气泡并让历史记录可读
        const finalContent = (message.content && String(message.content).trim())
          ? message.content
          : t('chatMsg.emptyModelReply');
        if (_se()) {
          finalizeStreamingMessage(_se(), finalContent, message.executionLog || [], message.reflectionScore, message.reasoningContent, message.wasRevised);
        }
        const streamingEl = _se();
        const wasStreamed = !!streamingEl;
        const streamingHtml = streamingEl ? capturePersistedMessageHtml(streamingEl) : null;
        const streamingConnected = streamingEl ? streamingEl.isConnected : false;
        const streamingMsgId = streamingEl ? streamingEl.dataset.messageId : null;
        cleanupCallApi();
        console.log('[callApi API_COMPLETE] wasStreamed:', wasStreamed, '| message.executionLog entries:', message.executionLog?.length || 0, '| local executionLog entries:', executionLog.length, '| agent_file entries:', (message.executionLog || executionLog)?.filter(e => e.nodeType === 'tool_exec' && e.action?.name === 'agent_file').length || 0);
        resolve({ 
          content: finalContent, 
          executionLog: message.executionLog || executionLog,
          reflectionScore: message.reflectionScore,
          reasoningContent: message.reasoningContent || null,
          wasStreamed,
          wasRevised: message.wasRevised,
          streamingHtml,
          streamingConnected,
          streamingMsgId,
          // 预算软着陆终态：随 API_COMPLETE 透传，成功路径据此标记可续跑
          budgetEnded: message.budgetEnded === true
        });
        return false;
      } else if (message.type === 'API_ERROR') {
        // 大模型调用报错（上下文过大/网关错误等）：移除流式输出元素（思考中卡片），
        // 避免与下方错误卡片同时显示。须在 cleanupCallApi 之前取引用——
        // cleanupCallApi 会通过 deleteStreamingState 清除 Map 引用，之后 _se() 返回 null。
        // 工具调用记录不会丢失：它们保存在 executionLog 中，错误卡片会据此渲染。
        // 行为与刷新后一致（streaming element 不持久化，刷新后只剩错误卡片）。
        const se = _se();
        if (se && se.isConnected) {
          se.remove();
        }
        cleanupCallApi();
        reject({
          message: message.error,
          executionLog: message.executionLog || executionLog
        });
        return false;
      }
      return false;
    };
    
    chrome.runtime.onMessage.addListener(listener);

    // 端口通道就绪：与 runtime listener 共用同一入口，端口先到/广播后到的处理完全一致
    _portStreamSink = (msg) => listener(msg);
    while (_earlyPortStream.length > 0) {
      _portStreamSink(_earlyPortStream.shift());
    }
    
    _timeoutCtx.removeListener = () => {
      chrome.runtime.onMessage.removeListener(listener);
    };

    if (resumeFromCheckpoint) {
      // 恢复模式：发送 RESUME_REACT，由 background 读取 checkpoint 并恢复 ReAct 循环
      // 流式消息（STREAM_START/STREAM_CHUNK/STREAM_DONE/API_COMPLETE/API_ERROR）的处理
      // 与 CALL_API 完全一致，复用上面的 listener
      logger.debug('[SidePanel] send RESUME_REACT message,sessionId:', mySessionId, 'userGuidance:', userGuidance ? `"${userGuidance.substring(0, 50)}..."` : '( no )', 'timeout:', timeoutMs);
      chrome.runtime.sendMessage({
        type: 'RESUME_REACT',
        sessionId: mySessionId,
        callId: myCallId,
        userGuidance: userGuidance || '',
      });
    } else {
      // 按本次实际载荷探测图片（而非 state.attachedImages——它可能已被消费或被用户新挂）
      const hasImagesInPayload = messages.some(
        (m) => Array.isArray(m.content) && m.content.some((p) => p && p.type === 'image_url')
      );
      logger.debug('[SidePanel] send CALL_API message,useTools:', useTools, 'tabId:', state.currentTabId, 'sessionId:', mySessionId, 'apiParams:', apiParams, 'timeout:', timeoutMs);
      chrome.runtime.sendMessage({
        type: 'CALL_API',
        // 跨会话接力：目标会话可能不是面板当前显示的那个（callApi 入口已解析好 mySessionId）
        sessionId: mySessionId,
        // 只投 API 字段：历史条目上的 executionLog 等渲染字段不计入 token 预算，
        // 全量下发会让单条消息随问答轮数膨胀到 chrome.runtime.sendMessage 的 64MiB 上限
        messages: pickApiFields(messages),
        model: model,
        useTools: useTools,
        tabId: state.currentTabId,
        apiParams: apiParams,
        agentId: sentAgentId,
        agentToolIds: sentAgentToolIds,
        agentSkillIds: sentAgentSkillIds,
        // MCP 服务级下发控制：forced 为 / 选择器强制指定，excluded 为助手编辑器排除列表
        forcedMcpServerIds: Array.isArray(forcedMcpServerIds) && forcedMcpServerIds.length > 0 ? forcedMcpServerIds : null,
        agentMcpExcludedServerIds: sentAgentMcpExcludedServerIds ?? null,
        callId: myCallId,
        // 图片识别独立配置（按本次实际载荷探测，而非 state：state 可能已被消费或被用户新挂）
        imageApiBase: state.enableImageInput && hasImagesInPayload ? (state.imageApiBase || '') : '',
        imageApiKey: state.enableImageInput && hasImagesInPayload ? (state.imageApiKey || '') : ''
      });
    }
  });
}

// showExecutionLog 已拆分到 chat-panels.js（通过顶部 import 引入）

// ============================================================
// 消息操作（复制、编辑、引用、导出）
// ============================================================

// copyMessage 已拆分到 chat-copy.js

export function editAndResendMessage(messageDiv) {
  try {
    const rawContent = getMessageRawContent(messageDiv);
    const textContent_ = getMessageTextContent(messageDiv);
    
    if (!textContent_ && !rawContent) {
      showToast(t('chatMsg.cannotGetMessageContent'), 'error');
      return;
    }
    
    // 1. 恢复图片附件到 state.attachedImages 并显示在输入框上方
    //    只在"这条消息确实带图"时整条替换：用户可能已经为下一条消息挂好了图，
    //    编辑旧消息不能把它们静默清空（和"任务结束清图"是同一类 bug）
    const restoredImages = [];
    if (rawContent.startsWith('[')) {
      try {
        const parsed = JSON.parse(rawContent);
        if (Array.isArray(parsed)) {
          const imageParts = parsed.filter(c => c.type === 'image_url');
          for (const imgPart of imageParts) {
            // 优先用原图（original_url）恢复，缺失时回退到压缩图（兼容旧数据）
            const original = imgPart.image_url.original_url || imgPart.image_url.url;
            restoredImages.push({
              originalUrl: original,
              compressedUrl: imgPart.image_url.url,
              width: imgPart.image_url.width,
              height: imgPart.image_url.height
            });
          }
        }
      } catch (e) { /* 不是 JSON 格式，跳过图片解析 */ }
    }
    if (restoredImages.length > 0) {
      state.attachedImages = restoredImages;
      renderImagePreviewsFromChat();
    }
    
    // 2. 恢复文件附件到 state.attachedFiles 并显示在输入框上方
    //    同样只在"这条消息确实带文件"时整条替换，用户为下一条挂的文件不能被清掉
    const restoredFiles = [];
    if (messageDiv.dataset.attachedFiles) {
      try {
        const storedFiles = JSON.parse(messageDiv.dataset.attachedFiles);
        for (const f of storedFiles) {
          restoredFiles.push({
            name: f.name,
            size: f.size,
            type: f.type,
            text: f.text || '',
            status: f.status || 'done',
            agentPath: f.agentPath || ''
          });
        }
      } catch (e) { /* 解析失败，跳过 */ }
    }
    if (restoredFiles.length > 0) {
      state.attachedFiles = restoredFiles;
      // 导入 renderFilePreviews 来更新文件预览栏
      import('./file-extract.js').then(mod => {
        mod.renderFilePreviews();
      });
    }
    
    // 3. 恢复网页上下文（如果消息选中了网页）
    //    消息里没有网页时不动输入区：那是用户为下一条消息选的页面
    const pageMatch = textContent_.match(/^\[网页上下文\]\n标题: (.+)\nURL: (.+)\ntabId: (\d+)\n/);
    if (pageMatch) {
      clearPageSelection();
      state.selectedPage = {
        id: parseInt(pageMatch[3]),
        title: pageMatch[1],
        url: pageMatch[2],
        favIconUrl: ''
      };
      const pageIndicator = document.getElementById('pageIndicator');
      const pageNameEl = document.getElementById('pageIndicatorName');
      if (pageIndicator && pageNameEl) {
        const restoredTitle = pageMatch[1];
        const restoredUrl = pageMatch[2];
        if (restoredTitle && restoredTitle !== '无标题' && restoredUrl) {
          pageNameEl.textContent = `${restoredTitle} · ${restoredUrl}`;
        } else {
          pageNameEl.textContent = restoredTitle || restoredUrl;
        }
        pageIndicator.style.display = 'flex';
      }
    }

    // 3a. 恢复知识库引用（如果消息检索过知识库）
    //     消息没引用知识库时不动输入区：那是用户为下一条消息挂的
    const kbMatch = textContent_.match(/\[知识库检索结果\]（引用: ([^）]+)）/);
    if (kbMatch) {
      const kbNames = kbMatch[1].split('、').map(s => s.trim()).filter(Boolean);
      if (kbNames.length > 0) {
        clearKnowledgeRefs();
        state.knowledgeRefs = kbNames.map(name => ({ id: '', name }));
        renderKnowledgeIndicator();
        // 异步补全知识库 ID，便于重发时精确检索（失败则按全库检索）
        fetchKnowledgeCollections().then(kbState => {
          if (kbState && kbState.ok) {
            // 补全 ID 时携带当前启用状态快照：停用库引用在 chip 上以"手动引用"提示（与 @ 选择一致）
            const byName = new Map((kbState.collections || []).map(c => [c.name, c]));
            state.knowledgeRefs = state.knowledgeRefs.map(r => {
              if (r.id) return r;
              const matched = byName.get(r.name);
              return { id: matched?.id || '', name: r.name, enabled: matched ? matched.enabled !== false : true };
            });
            renderKnowledgeIndicator();
          }
        }).catch(() => {});
      }
    }

    // 3b. 恢复技能上下文（如果消息使用了技能，支持多个）
    //     消息没带技能/MCP 时不动输入区：那是用户为下一条消息选的
    const skillNames = Array.from(new Set([...textContent_.matchAll(/\[(?:已选技能|Selected skill):\s*([^\n\]]+)\]/g)].map(m => m[1].split(' - ')[0].trim()).filter(Boolean)));
    if (skillNames.length > 0) {
      clearSkillSelection();
      state.selectedSkills = skillNames.map(name => ({ name, description: '', type: 'agent' }));
      renderSkillIndicator();
    }

    // 3c. 恢复 MCP 服务上下文（支持多个）
    const mcpNames = Array.from(new Set([...textContent_.matchAll(/\[(?:已选MCP服务|Selected MCP service):\s*([^\n\]]+)\]/g)].map(m => m[1].split(' - ')[0].trim()).filter(Boolean)));
    if (mcpNames.length > 0) {
      clearMcpService();
      state.selectedMcpServices = mcpNames.map(name => ({ serverId: '', serverName: name, toolCount: 0 }));
      renderMcpIndicator();
      // 按服务名反查 serverId：重发时这些服务会被强制下发（绕过关闭/排除列表）
      chrome.storage.local.get(['mcpTools'], (result) => {
        const tools = result.mcpTools || [];
        mcpNames.forEach(name => {
          const cur = state.selectedMcpServices.find(s => s.serverName === name);
          if (!cur || cur.serverId) return; // 已被用户移除或已回填
          const matched = tools.find(t => (t.serverName || '') === name)
            || tools.find(t => (t.serverName || '').startsWith(name));
          if (matched) {
            cur.serverId = matched.serverId || '';
            cur.toolCount = tools.filter(t => t.serverId === matched.serverId).length;
          }
        });
        renderMcpIndicator();
      });
    }

    // 4. 从文本中去掉网页/知识库/技能/MCP前缀
    let textContentClean = textContent_;
    if (pageMatch) {
      textContentClean = textContentClean.replace(/^\[网页上下文\]\n标题: .+\nURL: .+\ntabId: \d+\n/, '');
    }
    if (kbMatch) {
      textContentClean = textContentClean.replace(/\[知识库检索结果\][^\n]*\n[\s\S]*?\[\/知识库检索结果\]\n\n?/, '');
    }
    if (mcpNames.length > 0) {
      textContentClean = stripMcpContext(textContentClean);
    }
    if (skillNames.length > 0) {
      textContentClean = stripSkillContext(textContentClean);
    }

    // 5. 恢复引用/选中上下文，显示在输入框上方
    // 保存当前已有的上下文状态（如果用户之前已经引用了消息或选中了内容）
    const existingQuotedContext = state.quotedContextText;
    const existingSelectedContext = state.selectedContextText;
    
    state.quotedContextText = '';
    state.selectedContextText = '';
    
    const quotedMatch = textContentClean.match(/^\[引用内容(?:摘要)?\]\n([\s\S]+?)\n\n\[用户问题\]\n([\s\S]*)$/);
    const selectedMatch = textContentClean.match(/^\[选中内容(?:摘要)?\]\n([\s\S]+?)\n\n\[用户问题\]\n([\s\S]*)$/);
    const match = quotedMatch || selectedMatch;
    
    let textToEdit = textContentClean;
    
    if (match) {
      const type = quotedMatch ? 'quoted' : 'selected';
      const contextText = match[1].trim();
      let userQuestion = match[2].trim();
      
      // 如果有文件，从编辑文本中去掉文件内容部分（按本条消息带来的文件判断）
      if (restoredFiles.length > 0) {
        const fileIdx = userQuestion.search(/\n\n\[(?:工作目录)?文件(?:内容)?:/);
        if (fileIdx !== -1) {
          userQuestion = userQuestion.substring(0, fileIdx).trim();
        }
      }
      
      // 只整条替换“本条消息带走的那一类”：另一类属于用户为下一条挂的，必须原样还回去
      if (type === 'quoted') {
        state.quotedContextText = contextText;
        state.selectedContextText = existingSelectedContext;
      } else {
        state.selectedContextText = contextText;
        state.quotedContextText = existingQuotedContext;
      }
      // 更新 selectionIndicator 显示（多条选中会渲染为可单独移除的 chip）
      renderSelectionIndicator(type);
      
      textToEdit = userQuestion;
    } else {
      // 没有引用/选中上下文
      state.quotedContextText = existingQuotedContext;
      state.selectedContextText = existingSelectedContext;
      
      // 如果有文件，去掉文件内容（按本条消息带来的文件判断）
      if (restoredFiles.length > 0) {
        const fileIdx = textToEdit.search(/\n\n\[(?:工作目录)?文件(?:内容)?:/);
        if (fileIdx !== -1) {
          textToEdit = textToEdit.substring(0, fileIdx).trim();
        }
      }
    }
    
    const userInput = document.getElementById('userInput');
    userInput.value = textToEdit;
    
    adjustInputHeight();
    
    userInput.focus();
    userInput.selectionStart = userInput.selectionEnd = userInput.value.length;
    
    logger.debug('[SidePanel] loadedmessagecontent to input box,waitingafter user editsend');
  } catch (error) {
    logger.error('[SidePanel] editmessage failed:', error);
    showToast(t('chatMsg.editFailed', { message: error.message }), 'error');
  }
}

// copyAssistantMessage / showCopySuccess / fallbackCopyText / copyRichText / wrapHtmlWithStyles
// 已拆分到 chat-copy.js

// renderMermaidInContainer / convertSvgsToImages / exportInProgressMap /
// setExportButtonLoading / setExportButtonSuccess / resetExportButton 已拆分到 chat-export.js

// fallbackCopyRichText 已拆分到 chat-copy.js
// exportAssistantMessageToDocx/Pdf/Markdown/Image 已拆分到 chat-export.js
// quoteAndAsk 已拆分到 chat-copy.js
