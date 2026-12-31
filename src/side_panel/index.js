// side_panel/index.js - Side Panel 入口文件

import { initTheme, subscribeTheme, getTheme, setTheme } from '../shared/theme.js';
import { initFontScale, getFontScale, setFontScale, subscribeFontScale, FONT_SCALE_MIN, FONT_SCALE_MAX, FONT_SCALE_STEP } from '../shared/font-scale.js';
import state from './state.js';
import { BUILTIN_TOOLS, PRESET_MODES } from './constants.js';
import { showToast, loadChatConfig, getApiParams, ensureChatConfigLoaded, getCurrentActiveTabId, getSystemPrompt, escapeHtml, formatDuration, updateDropdownPosition, copyToClipboard, syncDropdownTabsHeight, initModalFullscreen } from './utils.js';
import { estimateTokens, getContextWindow, compressQuotedContext, normalizeCustomModels, stripImagesFromContent, formatContextWindow, inferContextWindow } from '../shared/token-counter.js';
import { appendSelectedContextText } from '../shared/selected-context.js';
import { selectHistoryForSend, applyCompactionInjection } from '../shared/context-usage.js';
import { addToInputHistory } from './input-history.js';
import { initMessageToc } from './message-toc.js';
import { initContextIndicator, runCompaction, computeCurrentUsage, updateContextIndicator } from './context-indicator.js';
import { runAutoCompactionBeforeSend } from './auto-compaction.js';
import { initSideRail } from './side-rail.js';
// 面板重启后重新接入「后台仍在跑」的任务（SW 被回收后点通知回来时唯一能看到实时输出的途径）
import { initChatReattach, syncReattachForSession } from './chat-reattach.js';
import { initSessionDock } from './session-dock.js';
import { initBookmarkPanel } from './bookmark-panel.js';
import { initMessageJumpNav } from './message-jump-nav.js';
import { initMessageFullscreen, getSessionDOMSnapshot, isFullscreenActive, closeMessageFullscreen } from './message-fullscreen.js';
import { estimateHtmlLowerBound } from './message-dataset.js';
import { initSessionSwitcher } from './session-switcher.js';
import { stopSpeechWithin } from './message-speech.js';
import { isInSelectionScope } from './selection-scope.js';
import { initSearchPanel } from './search-panel.js';
import { initSessionFind } from './session-find.js';
import { initSessionArtifactsPanel } from './session-artifacts-panel.js';
import { initSchedulePanel } from './schedule-panel.js';
import { initExternalTasksPanel, updateExternalTasksPanelVisibility } from './external-tasks-panel.js';
import { initWorkspacePanel, updateWorkspacePanelVisibility, resetAndRefreshWorkspace, attachFilesForQuestion } from './workspace-panel.js';
import { initTerminalPanel, updateTerminalPanelVisibility, resetTerminalContext } from './terminal-panel.js';
import { loadBookmarks } from './bookmark-manager.js';
import { loadTodos } from './todo-manager.js';
import { initTodoPanel } from './todo-panel.js';
import { initGoalPanel } from './goal-panel.js';
import { markSessionCompleted, restoreCompletedSessions } from './session-manager.js';
import { newSession, closeCurrentSession } from './session-manager-ui.js';
import { restoreChatScroll, saveChatScroll, scrollStorageKey } from './scroll-memory.js';
import { initVersionInfo } from './version-info.js';
import { initPanelContext } from './panel-context.js';
import { initWorkdirBranchTag, updateWorkdirBranchTag, hideWorkdirBranchTag } from './workdir-git-tag.js';
import logger from '../shared/logger.js';
import { initI18n, applyI18n, subscribe, t, registerTranslations, getLanguage, setLanguage, SUPPORTED_LANGUAGES } from '../shared/i18n.js';
import { getDefaultPrompts } from '../shared/default-prompts.js';
import { playCompletionFeedback, playFailureFeedback } from './completion-feedback.js';
import { initProviderSelector } from './provider-selector.js';
import { closeAllSectionSelects, sectionSelectSearchHtml } from './section-select.js';
import { initToolbarAdaptive } from './toolbar-adapt.js';
import { initMessageFooterAdaptive } from './message-footer-adapt.js';
import { initInputAddMenu } from './input-add-menu.js';
import { initUsageTips } from './usage-tips.js';
import { initProjectPanel } from './project-panel.js';
import { initFollowupSuggestions, syncFollowupSettingFromConfig } from './followup-suggestions.js';
import { initOnboardingWizard, maybeShowOnboardingWizard } from './onboarding-wizard.js';
import { resolveHistoryNav } from './input-history-nav.js';
import { resolveActiveTrigger } from './input-trigger.js';
import { collectCompletionCandidates, initInputCompletion } from './input-completion.js';
import { ensureProfilesMigrated, updateActiveProfileModelName, compareByName, isFixedSamplingModel, supportsReasoningEffort, getReasoningEffortLevels, resolveReasoningLevel, requiresReasoningContentHistory, attachReasoningContentToHistory, getState as getModelProfilesState } from '../shared/model-profiles.js';
import { decodeSecret } from '../shared/secret.js';
import { debounce, isExtensionPageUrl } from '../shared/utils.js';
import { initQueuePanel, refreshQueueUI, editQueueTail } from './queue-panel.js';
import { initQueueRunner, bindDispatcher, enqueueFromInput, injectAdHocText, markStopAndSend, hasQueuedItems, currentInputHasContext, runQueueNow } from './queue-runner.js';
import { notifyGenerationEnded, notifyAssistantAnswerCompleted } from './generation-lifecycle.js';
import { initVoiceInput, toggleVoiceInput, handleVoiceEscape, matchVoiceShortcut } from './voice-input.js';
import { resolveWorkdirForSession, formatWorkdirLabel } from '../shared/workdir-scope.js';
import { reconcileSessionWorkdir } from './workdir-reconcile.js';
import { isWorkdirSwitchBlocked } from './workdir-switch-lock.js';
import { subscribe as subscribeQueueStore } from './queue-store.js';
import { initSelectionAnswerPopup, openSelectionAnswerPopup, openSelectionCustomAskPopup } from './selection-answer-popup.js';

// 内部工具：从存储读取的 pairedAgents 解密 token
function _decodeAgents(agents) {
  return (agents || []).map(a => a.token ? { ...a, token: decodeSecret(a.token) } : a);
}

registerTranslations('zh', {
  sidePanel: {
    confirmAction: '确认操作',
    memoryLimitAll: '全',
    memoryLimitTitle: '点击设置记忆历史限制条数',
    configUpdated: '✅ 配置已更新',
    selectedPrefix: '📌 已选中',
    askBasedOnSelection: '基于选中内容提问',
    copySelectionTooltip: '复制选中内容',
    copySelectionDone: '已复制选中内容',
    sendToChatTooltip: '在当前会话中执行',
    customAskMenuItem: '自定义问答',
    addToConversationMenuItem: '添加到对话',
    manageSelectionMenuTooltip: '管理划词菜单',
    selectedContentLabel: '选中内容',
    selectedContentSummary: '摘要',
    userQuestionLabel: '用户问题',
    requestFailed: '❌ 请求失败：',
    unknownError: '未知错误',
    notConnected: '未连接',
    noPairedAgents: '暂无已配对代理',
    agentDisabled: '已停用',
    agentConnected: '已连接',
    agentChecking: '检测中...',
    agentOnline: '在线',
    agentOffline: '离线',
    enableAgent: '启用',
    disableAgent: '停用',
    disconnectAgent: '断开',
    connectAgent: '连接',
    deleteAgentBtn: '删除',
    workingDirectory: '工作目录: {path}',
    agentAddressCopied: '已复制代理地址',
    unknownAgent: '未知',
    restartAgentConfirm: '代理名称：{name}\n代理地址：{url}\n\n确定要重启代理服务吗？重启期间服务将短暂不可用。',
    restartAgentTitle: '重启代理',
    agentRestarting: '代理服务正在重启...',
    restartFailed: '重启失败: {error}',
    restartRequestFailed: '重启请求失败: {error}',
    updateAgentConfirm: '代理名称：{name}\n代理地址：{url}\n\n确定要更新代理吗？只会在当前插件兼容的 {version} 小版本范围内安装最新补丁版本，然后重启服务。更新期间服务不可用。',
    updateAgentTitle: '更新代理',
    agentUpdating: '正在更新代理（可能需要几分钟）...',
    agentUpdateRestarting: '代理正在更新并重启...',
    agentVersionAhead: '代理端版本高于当前插件，请先从应用市场更新插件',
    agentAlreadyLatest: '当前已是兼容范围内的最新版本',
    agentUpdateAvailable: '有新版本可升级：当前 v{current} → v{latest}',
    updateFailed: '更新失败: {error}',
    updateRequestFailed: '更新请求失败: {error}',
    stopAgentConfirm: '代理名称：{name}\n代理地址：{url}\n\n确定要停止代理服务吗？停止后将无法连接，需要手动重新启动。',
    stopAgentTitle: '停止代理',
    agentStopped: '代理服务已停止，代理已离线',
    stopFailed: '停止失败: {error}',
    stopRequestFailed: '停止请求失败: {error}',
    agentStatusRefreshed: '代理状态已刷新',
    deleteAgentTitle: '删除代理',
    deleteAgentConfirm: '确定要删除代理"{name}"吗？此操作不可恢复。',
    welcomeTitle: '开始对话',
    welcomeSubtitle: '输入您的问题，AI 助手将为您解答',
    sendBtnStop: '停止生成',
    sendBtnSend: '发送',
    defaultPromptImage: '请看看这张图片，描述其中的内容',
    defaultPromptFile: '请阅读我附上的文件，并总结要点',
    defaultPromptAttachments: '请查看我附上的图片和文件，并总结要点',
    defaultPromptKnowledge: '请根据我引用的知识库内容进行总结和回答',
    defaultKnowledgeQuery: '核心内容 要点 总结',
    defaultPromptPage: '请总结这个网页的主要内容',
    defaultPromptSelection: '请基于我提供的内容继续',
    defaultPromptContext: '请根据我提供的上下文继续',
    imageNotEnabled: '未启用图片识别，图片已作为文件附件处理',
    screenshotFailed: '截图失败，请重试',
    auditCategoryAuth: '认证',
    auditCategoryFs: '文件',
    auditCategoryExec: '命令',
    auditCategorySecurity: '安全',
    auditCategorySystem: '系统',
    auditCategoryConfig: '配置',
    auditCategoryTerminal: '终端',
    auditDetailSeparator: '；',
    auditQueryFailed: '查询失败: {error}',
    auditLoadFailed: '加载失败: {error}',
    auditNoMatch: '没有匹配的审计日志',
    auditEmpty: '暂无审计日志',
    clearStatsConfirm: '确定要清空所有工具使用统计吗？此操作不可撤销。',
    clearStatsTitle: '清空统计',
    toolStatsSummary: '已使用 {used} 个，未使用 {unused} 个',
    toolStatsSessionSummary: '已使用 {used} 个工具 · 共 {calls} 次调用；已启用 {enabled} 项（{usedEnabled} 项用过，{unused} 项未使用）',
    toolStatsSessionSummaryOutOfScope: '已使用 {used} 个工具（{outOfScope} 个不在当前助手范围）· 共 {calls} 次调用；已启用 {enabled} 项（{usedEnabled} 项用过，{unused} 项未使用）',
    toolStatsLoadFailed: '加载失败',
    toolNameDescSeparator: '：',
  },
});

registerTranslations('en', {
  sidePanel: {
    confirmAction: 'Confirm Action',
    memoryLimitAll: 'All',
    memoryLimitTitle: 'Click to set memory history limit',
    configUpdated: '✅ Configuration updated',
    selectedPrefix: '📌 Selected',
    askBasedOnSelection: 'Ask based on selection',
    copySelectionTooltip: 'Copy selection',
    copySelectionDone: 'Selection copied',
    sendToChatTooltip: 'Execute in current conversation',
    customAskMenuItem: 'Custom question',
    addToConversationMenuItem: 'Add to conversation',
    manageSelectionMenuTooltip: 'Manage selection menu',
    selectedContentLabel: 'Selected content',
    selectedContentSummary: 'summary',
    userQuestionLabel: 'User question',
    requestFailed: '❌ Request failed: ',
    unknownError: 'Unknown error',
    notConnected: 'Not Connected',
    noPairedAgents: 'No paired agents',
    agentDisabled: 'Disabled',
    agentConnected: 'Connected',
    agentChecking: 'Checking...',
    agentOnline: 'Online',
    agentOffline: 'Offline',
    enableAgent: 'Enable',
    disableAgent: 'Disable',
    disconnectAgent: 'Disconnect',
    connectAgent: 'Connect',
    deleteAgentBtn: 'Delete',
    workingDirectory: 'Working directory: {path}',
    agentAddressCopied: 'Agent address copied',
    unknownAgent: 'Unknown',
    restartAgentConfirm: 'Agent name: {name}\nAgent address: {url}\n\nAre you sure you want to restart the agent service? The service will be briefly unavailable during restart.',
    restartAgentTitle: 'Restart Agent',
    agentRestarting: 'Agent service is restarting...',
    restartFailed: 'Restart failed: {error}',
    restartRequestFailed: 'Restart request failed: {error}',
    updateAgentConfirm: 'Agent name: {name}\nAgent address: {url}\n\nAre you sure you want to update the agent? It will install the latest patch version within the {version} minor range compatible with this extension, then restart the service. The service will be unavailable during update.',
    updateAgentTitle: 'Update Agent',
    agentUpdating: 'Updating agent (may take a few minutes)...',
    agentUpdateRestarting: 'Agent is updating and restarting...',
    agentVersionAhead: 'Agent version is newer than this extension. Please update the extension from the store first',
    agentAlreadyLatest: 'Already at the latest compatible version',
    agentUpdateAvailable: 'Update available: v{current} → v{latest}',
    updateFailed: 'Update failed: {error}',
    updateRequestFailed: 'Update request failed: {error}',
    stopAgentConfirm: 'Agent name: {name}\nAgent address: {url}\n\nAre you sure you want to stop the agent service? You will not be able to connect and will need to manually restart it.',
    stopAgentTitle: 'Stop Agent',
    agentStopped: 'Agent service stopped, agent is offline',
    stopFailed: 'Stop failed: {error}',
    stopRequestFailed: 'Stop request failed: {error}',
    agentStatusRefreshed: 'Agent status refreshed',
    deleteAgentTitle: 'Delete Agent',
    deleteAgentConfirm: 'Are you sure you want to delete agent "{name}"? This action cannot be undone.',
    welcomeTitle: 'Start a Conversation',
    welcomeSubtitle: 'Enter your question and the AI assistant will help you',
    sendBtnStop: 'Stop generating',
    sendBtnSend: 'Send',
    defaultPromptImage: 'Please look at the attached image and describe what you see',
    defaultPromptFile: 'Please read the attached file and summarize the key points',
    defaultPromptAttachments: 'Please review the attached image and file and summarize the key points',
    defaultPromptKnowledge: 'Please answer based on the knowledge base content I referenced',
    defaultKnowledgeQuery: 'key points summary',
    defaultPromptPage: 'Please summarize the main content of this page',
    defaultPromptSelection: 'Please continue based on the content I provided',
    defaultPromptContext: 'Please continue based on the context I provided',
    imageNotEnabled: 'Image recognition not enabled, image attached as file',
    screenshotFailed: 'Screenshot failed, please retry',
    auditCategoryAuth: 'Auth',
    auditCategoryFs: 'File',
    auditCategoryExec: 'Command',
    auditCategorySecurity: 'Security',
    auditCategorySystem: 'System',
    auditCategoryConfig: 'Config',
    auditCategoryTerminal: 'Terminal',
    auditDetailSeparator: '; ',
    auditQueryFailed: 'Query failed: {error}',
    auditLoadFailed: 'Load failed: {error}',
    auditNoMatch: 'No matching audit logs',
    auditEmpty: 'No audit logs',
    clearStatsConfirm: 'Are you sure you want to clear all tool usage stats? This action cannot be undone.',
    clearStatsTitle: 'Clear Stats',
    toolStatsSummary: 'Used {used} tools, unused {unused} tools',
    toolStatsSessionSummary: 'Used {used} tools · {calls} calls; {enabled} enabled ({usedEnabled} used, {unused} unused)',
    toolStatsSessionSummaryOutOfScope: 'Used {used} tools ({outOfScope} outside current assistant scope) · {calls} calls; {enabled} enabled ({usedEnabled} used, {unused} unused)',
    toolStatsLoadFailed: 'Load failed',
    toolNameDescSeparator: ': ',
  },
});

window.showCustomConfirm = function(message, title = t('sidePanel.confirmAction')) {
  return new Promise((resolve) => {
    const overlay = document.getElementById('customConfirmOverlay');
    const titleEl = document.getElementById('customConfirmTitle');
    const messageEl = document.getElementById('customConfirmMessage');
    const cancelBtn = document.getElementById('customConfirmCancelBtn');
    const okBtn = document.getElementById('customConfirmOkBtn');

    if (!overlay || !titleEl || !messageEl || !cancelBtn || !okBtn) {
      resolve(confirm(message));
      return;
    }

    const cleanup = () => {
      overlay.style.display = 'none';
      overlay.style.zIndex = '';
      okBtn.removeEventListener('click', onOk);
      cancelBtn.removeEventListener('click', onCancel);
      overlay.removeEventListener('click', onOverlayClick);
      document.removeEventListener('keydown', onKeyDown);
    };

    const onOk = () => { cleanup(); resolve(true); };
    const onCancel = () => { cleanup(); resolve(false); };
    const onOverlayClick = (e) => { if (e.target === overlay) { cleanup(); resolve(false); } };
    const onKeyDown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); onOk(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); }
    };

    titleEl.textContent = title;
    const escapedMsg = message.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    messageEl.innerHTML = escapedMsg.replace(/\n/g, '<br>');
    // 划词浮层（基础 z-index 10009）高于模态遮罩（10002）：确认框必须压在浮层之上，
    // 否则「自定义问答执行中点关闭」的确认框会被浮层盖住，用户看不到也无从确认。
    const topPopupZ = Array.from(document.querySelectorAll('.selection-answer-popup.show'))
      .reduce((max, el) => Math.max(max, Number.parseFloat(el.style.zIndex) || 0), 0);
    overlay.style.zIndex = topPopupZ ? String(topPopupZ + 1) : '';
    overlay.style.display = 'flex';

    okBtn.addEventListener('click', onOk);
    cancelBtn.addEventListener('click', onCancel);
    overlay.addEventListener('click', onOverlayClick);
    document.addEventListener('keydown', onKeyDown);
    // 自动聚焦确认按钮，支持 Enter 确认 / Esc 取消
    requestAnimationFrame(() => okBtn.focus());
  });
};

import { initClarifyEvents } from './clarify-dialog.js';
import { initConfirmEvents } from './confirm-dialog.js';
import { initPrototypeEvents, showPrototypeLibrary } from './ui-prototype.js';
import { renderMermaidCharts, renderMessageMermaid, addCodeCopyButtons, rerenderMermaidForTheme } from './markdown-render.js';
import { initAgentManager } from './agent-manager.js';
import {
  sendMessage, showExportDialog, hideExportDialog, performExport,
  initExportDialogEvents, triggerImportDialog, handleImportFile,
  loadChatHistory, saveChatHistory,
  addMessage, addContextBubble, addLoadingMessage, removeLoadingMessage,
  callApi, clearSelectedContext, triggerSelectionSearch, fillSidePanelInput, directSend,
  restorePendingSessionsFromStorage, restoreMessageFromHtmlLite, finalizeRestoredHistory,
  rebindAllMessages, editAndResendMessage,
  compressAndAttachImage, openImagePreview, initImagePreviewOverlay,
  cancelStreamingTask, reconnectStreamingElement,
  _checkForAbandonedCheckpoint, setQuoteContext,
  setMessageTimestampVisible, refreshSelectionIndicatorFromState, syncSelectionDisableVisibility
} from './chat-manager.js';
import {
  addPromptManageButton, showPromptSelector, hidePromptSelector,
  updatePromptList, sendPromptByCode,
  insertPromptToInputByCode, updatePromptSelection, initPromptEvents,
  showPromptManageModal
} from './prompt-manager.js';
import {
  showAgentAtSelector, hideAgentAtSelector, updateAgentAtSelection, switchAtTab, activeAtTab,
  clearKnowledgeRefs, renderKnowledgeIndicator, commitKnowledgeSelection
} from './agent-at-selector.js';
import { initTurnOverride, renderTurnOverrideIndicator, getModelOverrideLabel, normalizeModelOverride } from './turn-override.js';
import {
  showFileAtSelector, hideFileAtSelector, isFileAtSelectorVisible,
  handleFileAtSelectorKeydown
} from './file-at-selector.js';
import {
  initSkillIndicatorEvents, initSkillTabEvents, updateSkillSelection,
  switchDropdownTab, getSkillContextText, clearSkillSelection,
  updateMcpSelection, renderMcpList, selectMcpService, getMcpServices,
  initMcpIndicatorEvents, clearMcpService, renderMcpIndicator, renderSkillIndicator,
  commitSkillSelection, commitMcpSelection
} from './skill-selector.js';
import {
  openToolsPopup, closeToolsPopup, renderToolsPopupList,
  getVisibleTools, updateAllCategoryCounts, updateCategoryBadges,
  updateToolsPopupTitle, saveToolsFromPopup, updateToolsToggleState, updateToolsConfigIndicators,
  setVisibleMcpServicesOpen,
  refreshToolPopupIfOpen, applyRagToolIntroduction, getValidToolIdUniverse,
  buildSessionToolTrimPlan, updateToolsUsageSummary, toggleToolsUnusedFilter, refreshToolsListAfterSelectionChange, trimToolsBySessionUsage
} from './tool-panel.js';
import { aggregateSessionToolUsage } from '../shared/tool-usage.js';
import { initPageIndicatorEvents, updatePageSelection, clearPageSelection, selectPage } from './page-selector.js';
import { initTokenStatsPanel } from './token-stats-panel.js';
import { attachFiles, clearFiles, renderFilePreviews } from './file-extract.js';
// 图片辅助函数已拆分到 image-helpers.js
import {
  updateImagePreviewVisibility, updateTextareaPadding, updateFileInputVisibility,
  renderImagePreviews, captureFullPageScreenshot, captureRegionScreenshot,
  cropImage, handlePageScreenshotResult
} from './image-helpers.js';

// ==================== 配置监听 ====================

// 监听配置变化，实时更新记忆限制标签
chrome.storage.onChanged.addListener((changes, areaName) => {
  // 自动压缩开关：任意入口改动后同步面板状态与下拉里的勾选
  if (areaName === 'local' && changes.chatAutoCompaction) {
    state.chatConfig.autoCompaction = changes.chatAutoCompaction.newValue === true;
    syncAutoCompactToggle();
    logger.debug('[SidePanel] auto-compaction config updated:', state.chatConfig.autoCompaction);
  }
  if (areaName === 'local' && changes.chatPersistSummaryToMemory) {
    state.chatConfig.persistSummaryToMemory = changes.chatPersistSummaryToMemory.newValue !== false;
    syncPersistSummaryToggle();
    logger.debug('[SidePanel] persist-summary config updated:', state.chatConfig.persistSummaryToMemory);
  }
  if (areaName === 'local' && changes.chatMaxMemoryMessages) {
    state.chatConfig.maxMemoryMessages = changes.chatMaxMemoryMessages.newValue;
    updateMemoryLimitLabel();
    logger.debug('[SidePanel] memory limitconfiguration updated:', state.chatConfig.maxMemoryMessages);
  }
  // 队列「自动顺带」：设置页改完立即生效，不用面板重载 ——
  // 否则用户在设置里关掉了开关，手上这个面板还在偷偷往任务里塞话
  if (areaName === 'local' && changes.queueAutoCarry) {
    state.chatConfig.queueAutoCarry = changes.queueAutoCarry.newValue !== false;
    logger.debug('[SidePanel] queue auto-carry updated:', state.chatConfig.queueAutoCarry);
  }
  if (areaName === 'local' && changes.queueAutoCarryEveryNIterations) {
    state.chatConfig.queueAutoCarryEveryNIterations = changes.queueAutoCarryEveryNIterations.newValue;
    logger.debug('[SidePanel] queue auto-carry interval updated:', state.chatConfig.queueAutoCarryEveryNIterations);
  }
});

// ==================== 记忆限制相关 ====================

function updateMemoryLimitLabel() {
  const label = document.getElementById('memoryLimitLabel');
  if (label) {
    if (state.chatConfig.maxMemoryMessages !== null && state.chatConfig.maxMemoryMessages !== undefined && state.chatConfig.maxMemoryMessages > 0) {
      label.textContent = state.chatConfig.maxMemoryMessages;
    } else {
      label.textContent = t('sidePanel.memoryLimitAll');
    }
    // 徽标样式统一由 styles.css 控制，避免内联样式覆盖 flex 布局
    label.title = t('sidePanel.memoryLimitTitle');
  }
}

/** 同步「自动压缩」勾选状态到记忆下拉里的开关（配置是唯一真源） */
function syncAutoCompactToggle() {
  const btn = document.getElementById('autoCompactBtn');
  if (btn) btn.checked = state.chatConfig.autoCompaction === true;
}

/** 同步「摘要存入记忆」勾选状态 */
function syncPersistSummaryToggle() {
  const btn = document.getElementById('persistSummaryBtn');
  if (btn) btn.checked = state.chatConfig.persistSummaryToMemory !== false;
}

function toggleMemoryLimitDropdown(e) {
  e.preventDefault();
  e.stopPropagation();
  const dropdown = document.getElementById('memoryLimitDropdown');
  dropdown.classList.toggle('show');

  if (dropdown.classList.contains('show')) {
    const currentValue = state.chatConfig.maxMemoryMessages;
    const options = dropdown.querySelectorAll('.memory-limit-option');
    options.forEach(opt => {
      opt.classList.remove('selected');
      const optValue = parseInt(opt.dataset.value);
      if ((currentValue === null && optValue === 0) ||
          (currentValue !== null && currentValue > 0 && optValue === currentValue)) {
        opt.classList.add('selected');
      }
    });

    const input = dropdown.querySelector('#memoryLimitInput');
    if (currentValue !== null && currentValue > 0) {
      input.value = currentValue;
    } else {
      input.value = '';
    }
  }
}

function initMemoryLimitDropdown() {
  const dropdown = document.getElementById('memoryLimitDropdown');
  const label = document.getElementById('memoryLimitLabel');
  const input = dropdown?.querySelector('#memoryLimitInput');

  if (!dropdown || !label) return;

  // 立即用当前状态刷新标签（避免 loadChatConfig 完成前显示空值）
  updateMemoryLimitLabel();

  label.addEventListener('click', toggleMemoryLimitDropdown);

  // 自动压缩 / 摘要存入记忆开关：切换即持久化（遵循开关立即持久化规范）
  // 此处的 checked 只是按当前 state 先画一版，真实配置由 loadChatConfig().then 回填
  const autoCompactBtn = document.getElementById('autoCompactBtn');
  if (autoCompactBtn) {
    autoCompactBtn.checked = state.chatConfig.autoCompaction === true;
    autoCompactBtn.addEventListener('change', () => {
      const enabled = autoCompactBtn.checked;
      chrome.storage.local.set({ chatAutoCompaction: enabled }, () => {
        state.chatConfig.autoCompaction = enabled;
        showToast(t('sidePanel.configUpdated'), 'success');
      });
    });
  }

  const persistSummaryBtn = document.getElementById('persistSummaryBtn');
  if (persistSummaryBtn) {
    persistSummaryBtn.checked = state.chatConfig.persistSummaryToMemory !== false;
    persistSummaryBtn.addEventListener('change', () => {
      const enabled = persistSummaryBtn.checked;
      chrome.storage.local.set({ chatPersistSummaryToMemory: enabled }, () => {
        state.chatConfig.persistSummaryToMemory = enabled;
        showToast(t('sidePanel.configUpdated'), 'success');
      });
    });
  }

  const options = dropdown.querySelectorAll('.memory-limit-option');
  options.forEach(opt => {
    opt.addEventListener('click', (e) => {
      e.stopPropagation();
      const value = parseInt(opt.dataset.value);
      const maxMemoryMessages = value === 0 ? null : value;

      options.forEach(o => o.classList.remove('selected'));
      opt.classList.add('selected');

      if (input) {
        input.value = value === 0 ? '' : value;
      }

      chrome.storage.local.set({ chatMaxMemoryMessages: maxMemoryMessages }, () => {
        state.chatConfig.maxMemoryMessages = maxMemoryMessages;
        updateMemoryLimitLabel();
        showToast(t('sidePanel.configUpdated'), 'success');
      });
    });
  });

  if (input) {
    input.addEventListener('click', (e) => e.stopPropagation());
    input.addEventListener('mousedown', (e) => e.stopPropagation());
    input.addEventListener('change', (e) => {
      e.stopPropagation();
      const value = e.target.value.trim();
      const maxMemoryMessages = value && parseInt(value) > 0 ? parseInt(value) : null;

      options.forEach(o => o.classList.remove('selected'));

      chrome.storage.local.set({ chatMaxMemoryMessages: maxMemoryMessages }, () => {
        state.chatConfig.maxMemoryMessages = maxMemoryMessages;
        updateMemoryLimitLabel();
        showToast(t('sidePanel.configUpdated'), 'success');
      });
    });
  }

  // 快捷入口：跳配置页的记忆 Tab（与输入框 ✚ 面板的 MCP/Skill 管理入口同一通道）
  // 不抢 stopPropagation：本按钮在 dropdown 内部，下方文档监听靠 contains(e.target) 不会关掉弹层
  document.getElementById('memoryLimitConfigEntry')?.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'OPEN_OPTIONS_PAGE', hash: 'memory' });
  });

  document.addEventListener('click', (e) => {
    if (!dropdown.contains(e.target) && e.target !== label) {
      dropdown.classList.remove('show');
    }
  });
}

// ==================== 模型选择相关 ====================

/**
 * 保存模型到当前 Agent（自定义助手）或全局（默认助手）
 */
async function saveModelToAgentOrGlobal(modelName) {
  if (state.activeAgentId && state.activeAgentId !== 'default') {
    // 自定义助手：仅保存到 Agent 配置，不污染全局默认值
    // 模型列表来自当前激活厂商，需同时绑定厂商，否则刷新后按旧厂商恢复导致厂商与模型错配
    try {
      const { updateAgent } = await import('./agent-store.js');
      const profilesState = await getModelProfilesState().catch(() => null);
      const activeProfileId = profilesState?.activeProfileId || '';
      await updateAgent(state.activeAgentId, activeProfileId
        ? { model: modelName, providerProfileId: activeProfileId }
        : { model: modelName });
    } catch { /* ignore */ }
  } else {
    // 默认助手：保存到全局 storage，并同步为该厂商配置的选中模型
    chrome.storage.local.set({ modelName });
    updateActiveProfileModelName(modelName);
  }
}

/**
 * 主动验证活跃代理的实际连通性（启动时调用，不依赖缓存）
 */
async function verifyActiveAgentConnectivity() {
  try {
    const storage = await chrome.storage.local.get(['pairedAgents', 'activeAgentId']);
    const agents = _decodeAgents(storage.pairedAgents);
    const activeId = storage.activeAgentId;
    const active = agents.find(a => a.id === activeId && !a.disabled);

    if (!active) {
      state.agentPlatform = { connected: false };
      updateAgentIndicator(state.agentPlatform);
      return;
    }

    // 已配对的 Agent 有 token，直接调认证接口获取完整信息
    if (active.token) {
      try {
        const detailResp = await fetch(`${active.url}/api/status/detail`, {
          cache: 'no-cache',
          headers: { 'Authorization': `Bearer ${active.token}` }
        });
        if (detailResp.ok) {
          const data = await detailResp.json();
          if (data.success) {
            state.agentPlatform = {
              platformName: data.platformName || 'Unknown',
              platform: data.platform || 'unknown',
              arch: data.arch || 'unknown',
              shell: data.shell || '/bin/sh',
              homeDir: data.homeDir || '',
              workdir: data.workdir || '',
              connected: true
            };
            // 缓存活跃代理的版本号、工作目录、用户主目录和系统信息
            if (data.version) {
              state.agentVersions.set(activeId, data.version);
            }
            if (data.workdir) {
              state.agentWorkdirs.set(activeId, data.workdir);
            }
            if (data.homeDir) {
              state.agentHomeDirs.set(activeId, data.homeDir);
            }
            const sysInfo1 = formatSystemInfo(data.platformName || data.platform, data.arch);
            if (sysInfo1) {
              state.agentSystemInfos.set(activeId, sysInfo1);
            }
          } else {
            state.agentPlatform = { connected: false };
          }
        } else {
          state.agentPlatform = { connected: false };
        }
      } catch {
        state.agentPlatform = { connected: false };
      }
    } else {
      state.agentPlatform = { connected: false };
    }

    updateAgentIndicator(state.agentPlatform);
    updateFileInputVisibility();
  } catch {
    // 静默失败
  }
}

/**
 * 保存温度到当前 Agent（自定义助手）或全局（默认助手）
 */
async function saveTempToAgentOrGlobal(temperature, topP, selectedTempIndex) {
  if (state.activeAgentId && state.activeAgentId !== 'default') {
    // 自定义助手：仅保存到 Agent 配置，不污染全局默认值
    try {
      const { updateAgent } = await import('./agent-store.js');
      await updateAgent(state.activeAgentId, { temperature, topP });
    } catch { /* ignore */ }
  } else {
    // 默认助手：保存到全局 storage
    chrome.storage.local.set({ temperature, topP, selectedTempIndex });
  }
}

/**
 * 保存推理强度到当前 Agent（自定义助手）或全局（默认助手）
 * 与温度同一套归属规则：自定义助手只写自身配置，不污染全局默认值
 */
async function saveReasoningEffortToAgentOrGlobal(reasoningEffort) {
  if (state.activeAgentId && state.activeAgentId !== 'default') {
    try {
      const { updateAgent } = await import('./agent-store.js');
      await updateAgent(state.activeAgentId, { reasoningEffort });
    } catch { /* ignore */ }
  } else {
    chrome.storage.local.set({ reasoningEffort });
  }
}

// 推理档位文案（按档位取 i18n 键与提示）
const REASONING_LEVEL_META = {
  low: { key: 'model.reasoningLow', tipKey: 'model.reasoningLowTip' },
  medium: { key: 'model.reasoningMedium', tipKey: 'model.reasoningMediumTip' },
  high: { key: 'model.reasoningHigh', tipKey: 'model.reasoningHighTip' },
  max: { key: 'model.reasoningMax', tipKey: 'model.reasoningMaxTip' },
};

// 当前模型实际生效的推理档位：显式值合法则用；未设置/不适用时回落到模型默认档位，
// 兜底保证支持推理强度的模型始终有一个选中的档位（不会出现全部未选中的情况）
function resolveEffectiveReasoningLevel(model) {
  return resolveReasoningLevel(model, state.reasoningEffort);
}

/** 输入区右下角：刷新当前模型名展示（点击可打开模型设置浮层）；存在临时模型时展示临时标记 */
function updateCurrentModelTag() {
  const el = document.getElementById('currentModelTag');
  if (!el) return;
  const name = state.currentModel || '';
  const tempModelLabel = getModelOverrideLabel(state.turnOverrides && state.turnOverrides.model);
  if (!name && !tempModelLabel) {
    el.style.display = 'none';
    return;
  }
  // 参数后缀：支持推理强度的模型展示档位；无推理强度时温度可调则展示当前温度（如 0.70）；
  // 固定采样模型两者都不展示。临时模型按其自身能力判定
  const overrideModel = normalizeModelOverride(state.turnOverrides && state.turnOverrides.model);
  const targetModel = overrideModel ? overrideModel.name : name;
  const level = resolveEffectiveReasoningLevel(targetModel);
  const showLevel = Boolean(level);
  const levelMeta = showLevel ? REASONING_LEVEL_META[level] : null;
  let paramLabel = levelMeta ? t(levelMeta.key) : '';
  let paramTip = levelMeta ? t(levelMeta.tipKey) : '';
  if (!paramLabel && targetModel && isTemperatureEditable(targetModel)) {
    const tempValue = state.temperature.toFixed(2);
    paramLabel = tempValue;
    paramTip = `${t('model.temperature')} ${tempValue}`;
  }
  const baseText = tempModelLabel
    ? t('turnOverride.modelTagTemp', { base: name || '-', temp: tempModelLabel })
    : name;
  el.textContent = paramLabel ? `${baseText} · ${paramLabel}` : baseText;
  if (tempModelLabel) {
    const tempTip = t('turnOverride.modelTagTempTip', { temp: tempModelLabel });
    el.title = paramTip ? `${tempTip} · ${paramTip}` : tempTip;
    el.classList.add('is-turn-override');
  } else {
    const baseTip = name ? `${name} · ${t('toggle.modelSettings')}` : '';
    el.title = paramTip ? `${baseTip} · ${paramTip}` : baseTip;
    el.classList.remove('is-turn-override');
  }
  el.style.display = '';
}

/**
 * 信息带：工作目录 chip（显示末级目录名，点击打开会话级切换弹窗）
 * 取值唯一入口是 resolveWorkdirForSession（按会话解析），绝不读 state.agentPlatform.workdir 单例
 */

// 代理切换导致绑定失效只需提示一次：按「会话 + 代理」记账，避免每次刷新都弹
const workdirAgentSwitchNotified = new Set();

// 会话切换会同时触发 session-workdir-changed + session-switched，刷新是异步的：
// 用递增 token 丢弃陈旧结果，避免先发的旧会话解析结果覆盖后发的新会话
let workdirTagToken = 0;

/**
 * 只重算 chip 的锁定态：纯本地判定，不发网络请求。
 * 生成开始/结束、队列增减都要调它 —— 锁定态以前只在 updateWorkdirTag 里算一次，
 * 而 updateWorkdirTag 只挂会话/代理类事件，于是「任务跑完了入口还是灰的」，
 * 必须切走再切回会话才会重新渲染出正确的解锁状态。
 */
function syncWorkdirTagLock() {
  const el = document.getElementById('workdirTag');
  if (!el) return;
  el.dataset.locked = isWorkdirSwitchBlocked(state.activeSessionId) ? 'true' : 'false';
}

async function updateWorkdirTag() {
  const token = ++workdirTagToken;
  const el = document.getElementById('workdirTag');
  const nameEl = document.getElementById('workdirTagName');
  if (!el || !nameEl) return;
  const sid = state.activeSessionId || null;
  // 显隐条件：代理未连接 / 目录为空 → 整块隐藏。
  // 不跟具体工具（如 agent_exec）的启停绑定：只要代理在线且能解析出目录，
  // 用户就应当能查看 / 切换本会话目录与 Git 分支（没有执行工具也不影响查看与切换）。
  if (state.agentPlatform?.connected !== true) {
    el.style.display = 'none';
    hideWorkdirBranchTag();
    return;
  }
  let resolved = null;
  try {
    resolved = await resolveWorkdirForSession(sid);
  } catch (err) {
    logger.debug('[WorkdirTag] resolve failed:', err && err.message);
  }
  if (token !== workdirTagToken) return;
  const workdir = (resolved && resolved.workdir) || '';
  if (!workdir) {
    el.style.display = 'none';
    hideWorkdirBranchTag();
    return;
  }
  el.style.display = '';
  const homeDir = state.agentPlatform?.homeDir || '';
  nameEl.textContent = formatWorkdirLabel(workdir, { homeDir });
  // 分支 chip：同一份目录解析结果驱动，内部按「会话 + 目录」缓存 Git 状态
  updateWorkdirBranchTag({ workdir, sessionId: sid });
  // 同会话任务执行中 / 队列非空：禁止切换（点击只提示，不弹窗）
  syncWorkdirTagLock();
  // 与代理端权威值比对。两种不一致要分开处理：
  //   1) 本会话目录解析成功、但与代理端不符 → 目录被改名/删除，chip 标异常（如实提示）
  //   2) 扩展端解析为「默认」、代理端还留着本会话旧绑定 → 两侧记录漂移（历史 bug 抹过绑定），
  //      不是目录不可用：静默按代理端修复，修好后 chip 会随事件自动刷新
  try {
    const { getWorkspaceRoot } = await import('./workspace-manager.js');
    const agentRoot = await getWorkspaceRoot(sid);
    const mismatch = !!(agentRoot && agentRoot !== workdir);
    if (mismatch && resolved.scope === 'default') {
      el.dataset.invalid = 'false';
      reconcileSessionWorkdir(sid)
        .then((result) => { if (result) updateWorkdirTag(); })
        .catch((err) => logger.debug('[WorkdirTag] reconcile failed:', err && err.message));
    } else {
      el.dataset.invalid = mismatch ? 'true' : 'false';
    }
  } catch {
    el.dataset.invalid = 'false';
  }
  if (token !== workdirTagToken) return;
  const scopeSuffix = resolved.scope === 'session'
    ? t('workdirTag.sessionScope')
    : t('workdirTag.defaultScope');
  const invalidSuffix = el.dataset.invalid === 'true' ? t('workdirTag.pathMissing') : '';
  el.title = `${workdir}${scopeSuffix}${invalidSuffix}`;
  // 绑定存在但当前代理不同：已按计划自动回落默认目录，这里提示一次（切回原代理仍生效）
  if (resolved.boundWorkdir && resolved.scope === 'default') {
    const noticeKey = `${sid || ''}::${resolved.agentId || ''}`;
    if (!workdirAgentSwitchNotified.has(noticeKey)) {
      workdirAgentSwitchNotified.add(noticeKey);
      showToast(t('workdirTag.agentSwitched'), 'warning');
    }
  }
}

/** 初始化工作目录 chip：绑定点击（会话级切换弹窗）并首次刷新 */
function initWorkdirTag() {
  const el = document.getElementById('workdirTag');
  if (el) {
    el.setAttribute('aria-label', t('workdirTag.tagHint'));
    el.addEventListener('click', async (e) => {
      e.stopPropagation();
      // 当场判定，不读 dataset.locked：快照会因为任何一次漏接的事件留在旧值上，
      // 用它拦在前面就等于把弹窗内部那份正确的判定永久否决掉了。
      if (isWorkdirSwitchBlocked(state.activeSessionId)) {
        syncWorkdirTagLock();
        showToast(t('workdirTag.lockedHint'), 'warning');
        return;
      }
      syncWorkdirTagLock();
      const { showSwitchWorkdirDialog } = await import('./workspace-panel.js');
      await showSwitchWorkdirDialog({ sessionId: state.activeSessionId || null });
    });
  }
  // 分支 chip 的点击与全局关闭只绑一次（DOM 已在信息带里）；必须在首次刷新前绑好，
  // 否则首批 Git 状态可能在绑定前返回，chip 要等到下一次事件才出现
  initWorkdirBranchTag();
  updateWorkdirTag();
  // 会话切换 / 本会话目录切换 / 代理切换 / 平台信息刷新都走这几条事件
  // 注意：新建会话(newSession)、删除后重建只派发 session-switched，没有 session-workdir-changed，
  // 只监听后者会让 chip 停在上一个会话的目录（面板修好后这里就露馅了）
  document.addEventListener('session-switched', () => { updateWorkdirTag(); });
  document.addEventListener('session-workdir-changed', () => { updateWorkdirTag(); });
  document.addEventListener('agent-model-changed', () => { updateWorkdirTag(); });
  // 锁定态与「在跑/在排队」同步：这两条事件覆盖生成的起止（chat-manager 标记开始、
  // generation-lifecycle 收尾都会派发 generating-state-changed）
  document.addEventListener('generating-state-changed', () => { syncWorkdirTagLock(); });
  document.addEventListener('generation-ended', () => { syncWorkdirTagLock(); });
  // 队列的删除/清空/暂停与跨窗口同步都没有 DOM 事件，只能订阅 store：
  // 删掉最后一条排队项后 chip 必须当场解锁，否则又是同一类假锁。
  subscribeQueueStore(() => { syncWorkdirTagLock(); });
}

/**
 * 下拉 Tab 栏高度同步：把实际高度写入父容器 CSS 变量，
 * 吸顶 header 与 scroll-padding 才能稳定跟随 Tab 栏高度变化。
 */
function initDropdownTabsHeightSync() {
  const tabsList = Array.from(document.querySelectorAll('.prompt-dropdown-tabs'));
  if (tabsList.length === 0) return;
  const syncAll = () => tabsList.forEach((tabs) => syncDropdownTabsHeight(tabs));
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver((entries) => {
      entries.forEach((entry) => syncDropdownTabsHeight(entry.target));
    });
    tabsList.forEach((tabs) => ro.observe(tabs));
  }
  // 单行 Tab 放不下时：把鼠标纵向滚轮转成横向滚动，让被裁切的 Tab 可滚出查看
  tabsList.forEach((tabs) => {
    tabs.addEventListener('wheel', (e) => {
      if (tabs.scrollWidth <= tabs.clientWidth + 1) return;
      // 触摸板横向滚动 / Shift+滚轮交由浏览器默认行为
      if (e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
      if (!e.deltaY) return;
      e.preventDefault();
      tabs.scrollLeft += e.deltaY;
    }, { passive: false });
  });
  window.addEventListener('resize', syncAll);
  syncAll();
}

/** 初始化模型名指示：绑定点击（打开模型设置）并首次刷新 */
function initCurrentModelTag() {
  const el = document.getElementById('currentModelTag');
  if (el) {
    el.setAttribute('aria-haspopup', 'true');
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      // 与底行「更多」菜单互斥，避免两个浮层叠在一起
      document.getElementById('moreOptionsDropdown')?.classList.remove('show');
      document.getElementById('moreOptionsBtn')?.setAttribute('aria-expanded', 'false');
      document.getElementById('tempDisplay')?.click();
    });
  }
  // 临时指定增删 / 发送消费 / 切换会话清空都要同步模型名指示
  document.addEventListener('turn-override-changed', updateCurrentModelTag);
  updateCurrentModelTag();
}

/**
 * 输入底行「更多」菜单：把目标、划词这类低频开关从常驻工具条收进浮层。
 * 原开关组继续保留在 DOM 中（供既有逻辑和事件使用），这里用镜像开关与之双向同步。
 */
function initMoreOptionsMenu() {
  const btn = document.getElementById('moreOptionsBtn');
  const dropdown = document.getElementById('moreOptionsDropdown');
  if (!btn || !dropdown) return;

  const goalSource = document.getElementById('goalModeBtn');
  const selectionSource = document.getElementById('enableSelectionQueryBtn');
  const goalRow = document.getElementById('moreGoalRow');
  const goalToggle = document.getElementById('moreGoalToggle');
  const selectionToggle = document.getElementById('moreSelectionToggle');
  const flagGoal = document.getElementById('moreFlagGoal');
  const flagSelection = document.getElementById('moreFlagSelection');

  // 右上角角标：一枚圆点对应一个开关，颜色区分是谁开着；目标能力被关掉时连圆点一起收起
  const syncFlags = () => {
    const goalAvailable = !!goalSource && goalSource.style.display !== 'none';
    const goalOn = goalAvailable && !!goalSource.checked;
    const selectionOn = !!selectionSource && selectionSource.checked;
    if (flagGoal) {
      flagGoal.hidden = !goalAvailable;
      flagGoal.classList.toggle('on', goalOn);
    }
    if (flagSelection) flagSelection.classList.toggle('on', selectionOn);
  };

  const syncFromToolbar = () => {
    if (goalToggle && goalSource) goalToggle.checked = goalSource.checked;
    if (selectionToggle && selectionSource) selectionToggle.checked = selectionSource.checked;
    // 目标能力被配置关闭时，整行一起隐藏
    if (goalRow && goalSource) goalRow.hidden = goalSource.style.display === 'none';
    syncFlags();
  };

  const close = () => {
    dropdown.classList.remove('show');
    btn.setAttribute('aria-expanded', 'false');
  };

  // 浮层跟随「更多」按钮，但限制在输入容器内，避免窄面板下溢出
  const placeDropdown = () => {
    if (!dropdown.classList.contains('show')) return;
    const btnRect = btn.getBoundingClientRect();
    const groupRect = (dropdown.parentElement || btn).getBoundingClientRect();
    const container = btn.closest('.input-container');
    const cRect = container ? container.getBoundingClientRect() : { left: 8, right: window.innerWidth - 8 };
    const width = dropdown.offsetWidth || 252;
    const margin = 8;
    const minLeft = cRect.left + margin;
    const maxLeft = Math.max(minLeft, cRect.right - width - margin);
    const targetLeft = Math.min(Math.max(minLeft, btnRect.left), maxLeft);
    dropdown.style.left = `${Math.round(targetLeft - groupRect.left)}px`;
  };

  btn.addEventListener('click', () => {
    const willOpen = !dropdown.classList.contains('show');
    dropdown.classList.toggle('show', willOpen);
    btn.setAttribute('aria-expanded', String(willOpen));
    if (willOpen) {
      syncFromToolbar();
      placeDropdown();
    }
  });

  window.addEventListener('resize', placeDropdown);

  // 菜单内点击不应触发外部的关闭逻辑
  dropdown.addEventListener('click', (e) => e.stopPropagation());

  document.addEventListener('click', (e) => {
    if (dropdown.contains(e.target) || btn.contains(e.target)) return;
    // 镜像开关会触发隐藏源开关的 click，该事件冒泡到 document 会误判为「外部点击」，
    // 导致刚点完开关菜单就收起；这里放行两个源开关自身的点击。
    if (e.target === goalSource || e.target === selectionSource) return;
    close();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && dropdown.classList.contains('show')) {
      close();
      btn.focus();
    }
  });

  const bindMirror = (mirror, source) => {
    if (!mirror || !source) return;
    mirror.addEventListener('change', () => {
      if (source.checked !== mirror.checked) source.click();
      // 开关可能被业务拦截（如生成中），以真实状态回写界面
      setTimeout(() => {
        mirror.checked = source.checked;
        syncFlags();
      }, 0);
    });
    source.addEventListener('change', () => {
      mirror.checked = source.checked;
      syncFlags();
    });
  };

  bindMirror(goalToggle, goalSource);
  bindMirror(selectionToggle, selectionSource);

  document.addEventListener('session-switched', () => {
    setTimeout(syncFromToolbar, 0);
  });

  syncFromToolbar();
  // 两个源开关的初始值来自 chrome.storage 异步回填（直接赋值 .checked 不会触发 change），
  // 目标组的显隐还要等设页配置；只校准一次会在首次打开时漏掉蓝点，这里短时多校准几次。
  [0, 80, 250, 600, 1200, 2000].forEach((ms) => setTimeout(syncFromToolbar, ms));
}

function updateModelSelection(selectedValue) {
  let selectedCtxWindow = 0;
  document.querySelectorAll('.model-option').forEach(option => {
    if (option.dataset.value === selectedValue) {
      option.classList.add('selected');
      option.querySelector('.model-option-check').textContent = '✓';
      selectedCtxWindow = parseInt(option.dataset.contextWindow, 10) || 0;
    } else {
      option.classList.remove('selected');
      option.querySelector('.model-option-check').textContent = '';
    }
  });

  // 模型选择行同步显示当前模型名
  const selectValue = document.getElementById('modelSelectValue');
  if (selectValue && selectedValue) selectValue.textContent = selectedValue;

  // 模型选择行同步显示上下文窗口徽标（与列表中选中项保持一致）
  const ctxBadge = document.getElementById('modelSelectCtxBadge');
  if (ctxBadge) {
    if (selectedCtxWindow > 0) {
      ctxBadge.textContent = formatContextWindow(selectedCtxWindow);
      ctxBadge.style.display = '';
    } else {
      ctxBadge.style.display = 'none';
    }
  }

  // 模型能力变化后重排「温度 / 推理强度」两块控件，并同步模型名指示（含推理强度展示）
  updateModelParamPanels();
}

// 温度控件是否可见：支持推理强度的模型统一由推理强度控制，隐藏温度；
// 不支持推理强度的模型，固定采样模型仍隐藏，其余展示温度
function isTemperatureEditable(model) {
  return !supportsReasoningEffort(model) && !isFixedSamplingModel(model);
}

// 温度值展示：温度不可调时图标数值改为占位符，避免「调了却不生效」的误导
function updateTempIconValue() {
  const el = document.getElementById('tempIconValue');
  if (el) {
    const model = state.currentModel;
    const editable = isTemperatureEditable(model);
    el.textContent = editable ? state.temperature.toFixed(2) : '—';
    el.title = editable
      ? ''
      : t(isFixedSamplingModel(model) ? 'model.tempFixedTip' : 'model.reasoningEffort');
  }
  // 无推理强度但温度可调的模型，模型名后缀会展示当前温度，温度变化时同步刷新
  updateCurrentModelTag();
}

// 推理档位选择器：按模型能力渲染档位（DeepSeek 轻/高/极高；Kimi K3、GLM 按模型族取档位子集），统一必选不提供关闭
function renderReasoningSegments() {
  const container = document.getElementById('reasoningSegments');
  if (!container) return;
  const model = state.currentModel || '';
  if (!supportsReasoningEffort(model)) return;
  const levels = getReasoningEffortLevels(model);
  const signature = levels.join(',');
  if (container.dataset.levels !== signature) {
    container.dataset.levels = signature;
    container.innerHTML = levels.map((level) => {
      const meta = REASONING_LEVEL_META[level];
      if (!meta) return '';
      return `<button type="button" class="reasoning-seg" data-level="${level}" data-i18n="${meta.key}" data-i18n-title="${meta.tipKey}" title="${t(meta.tipKey)}">${t(meta.key)}</button>`;
    }).join('');
  }
  const effective = resolveEffectiveReasoningLevel(model);
  container.querySelectorAll('.reasoning-seg').forEach((btn) => {
    const active = btn.dataset.level === effective;
    btn.classList.toggle('selected', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

// 按当前模型能力显示/隐藏参数控件：支持推理强度的只给推理强度（隐藏温度），不支持推理强度且温度可调的才给温度
function updateModelParamPanels() {
  const model = state.currentModel || '';
  const reasoningSection = document.getElementById('reasoningSection');
  const temperatureSection = document.getElementById('temperatureSection');
  if (reasoningSection) reasoningSection.style.display = supportsReasoningEffort(model) ? '' : 'none';
  if (temperatureSection) temperatureSection.style.display = isTemperatureEditable(model) ? '' : 'none';
  updateTempIconValue();
  renderReasoningSegments();
  // 模型名后的推理强度展示需跟随模型 / 档位变化同步刷新
  updateCurrentModelTag();
}

function loadCustomModelsToDropdown(customModels, callback) {
  const tempDropdown = document.getElementById('tempDropdown');
  if (!tempDropdown) {
    if (typeof callback === 'function') callback();
    return;
  }

  const modelSection = tempDropdown.querySelector('.model-section');

  // 向前兼容：旧格式为字符串，新格式为对象
  const models = [];
  (Array.isArray(customModels) ? customModels : []).forEach(item => {
    if (typeof item === 'string') {
      models.push({ name: item, contextWindow: 0 });
    } else if (item && typeof item === 'object' && item.name) {
      models.push({ name: item.name, contextWindow: item.contextWindow || 0 });
    }
  });

  // 全量重建（列表来源为当前厂商配置的完整模型列表，硬编码预设仅作首帧占位）
  // 结构：标题 + 选择行 + 浮层列表（浮层不占文档流，弹窗高度恒定）
  if (modelSection) {
    modelSection.innerHTML = `
      <div class="model-section-title" data-i18n="model.selectModel">${t('model.selectModel')}</div>
      <div class="section-select" id="modelSelect">
        <div class="section-select-row" id="modelSelectRow">
          <span class="section-select-value" id="modelSelectValue">${escapeHtml(state.currentModel || '')}</span>
          <span class="model-ctx-badge" id="modelSelectCtxBadge" style="display:none;"></span>
          <span class="section-select-caret"></span>
        </div>
        <div class="section-select-list" id="modelSelectList"></div>
      </div>`;
    const listEl = modelSection.querySelector('#modelSelectList');
    // 过滤搜索框（吸顶）+ 选项按名称排序渲染（仅影响展示顺序，不改变存储顺序）
    listEl.innerHTML = sectionSelectSearchHtml();
    const sortedModels = [...models].sort((a, b) => compareByName(a.name, b.name));
    for (const item of sortedModels) {
      const option = document.createElement('div');
      option.className = 'model-option';
      option.dataset.value = item.name;
      if (item.contextWindow && item.contextWindow > 0) {
        option.dataset.contextWindow = item.contextWindow;
      }
      option.innerHTML = `<span class="model-option-check"></span><span class="model-option-left">${escapeHtml(item.name)}</span>`;

      // 上下文窗口大小标签（放在右侧容器内；自动态显示内置推断值 + 灰色虚线样式，与 options 页口径一致）
      const rightSpan = document.createElement('span');
      rightSpan.className = 'model-option-right';
      const ctxBadge = document.createElement('span');
      ctxBadge.className = 'model-ctx-badge';
      const hasExplicitWindow = item.contextWindow && item.contextWindow > 0;
      ctxBadge.textContent = formatContextWindow(hasExplicitWindow ? item.contextWindow : inferContextWindow(item.name));
      if (!hasExplicitWindow) {
        ctxBadge.classList.add('is-auto');
        ctxBadge.title = t('settings.ctxBadgeAutoTip');
      }
      rightSpan.appendChild(ctxBadge);
      option.appendChild(rightSpan);

      option.addEventListener('click', (e) => {
        e.stopPropagation();
        closeAllSectionSelects();
        state.currentModel = item.name;
        updateModelSelection(item.name);
        saveModelToAgentOrGlobal(item.name);
        // 切换模型会改变上下文窗口，立即重算占用指示器（否则底部百分比沿用旧模型口径不刷新）
        updateContextIndicator();
      });

      listEl.appendChild(option);
    }
  }

  // 构建运行时上下文窗口映射
  state.customModelMap = normalizeCustomModels(customModels);

  if (typeof callback === 'function') {
    callback();
  }
}

// ==================== 选中内容上下文 ====================

function setSelectedContext(text, { force = false, append = false } = {}) {
  // force：菜单「添加到对话」主动挂载，不受「划词」总开关限制；
  // 发送链路直接读取 state.selectedContextText，同样不校验该开关
  if (!state.enableSelectionQuery && !force) {
    return;
  }
  const nextText = append ? appendSelectedContextText(state.selectedContextText, text) : text;
  state.quotedContextText = '';
  state.selectedContextText = nextText;
  // 多条选中由提示条渲染为独立 chip，每一条可单独移除（无引用时提示条必显示选中）
  refreshSelectionIndicatorFromState();
}

// ==================== 划词问答 - 浮动菜单 ====================

// 菜单浮层单例：挂到 document.body 并以 fixed 定位，不放进任何消息容器。
// 留在 #chatContainer 内时，全屏覆盖层（position: fixed / z-index 10005）会把它整层遮住，
// 且会被会话 DOM 快照一起缓存还原出重复节点；挂 body 后普通模式与全屏表现一致。
let selectionMenuEl = null;
// 当前菜单对应的选中文本：复制按钮的点击监听只绑一次，取最新值靠模块变量传递
let selectionMenuText = '';

function ensureSelectionMenuEl() {
  if (selectionMenuEl && selectionMenuEl.isConnected) return selectionMenuEl;

  selectionMenuEl = document.createElement('div');
  selectionMenuEl.className = 'selection-floating-menu';
  selectionMenuEl.id = 'selectionFloatingMenu';
  selectionMenuEl.innerHTML = `
    <div class="menu-header">
      <span class="menu-header-title"></span>
      <div class="menu-header-actions">
        <button class="menu-add-btn" type="button">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
            <line x1="8" y1="3" x2="8" y2="13"/>
            <line x1="3" y1="8" x2="13" y2="8"/>
          </svg>
        </button>
        <button class="menu-copy-btn" type="button">
          <svg viewBox="0 0 16 16" fill="currentColor">
            <path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25zM5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25z"/>
          </svg>
        </button>
      </div>
    </div>
    <div class="menu-items"></div>
    <div class="menu-footer"></div>
  `;
  // 右上角一键复制：复用表格/代码块同一套 copyToClipboard（图标变打勾后恢复），
  // 不进对话流；复制完收口菜单（先清选区再隐藏，否则划词 mouseup 定时器检测到
  // 选区仍在会把菜单重新弹出）。菜单隐藏后打勾看不见，成功 toast 是唯一可见反馈，
  // 沿用表格复制的既有套路（copyToClipboard + 立即 toast，失败另有内部 toast）。
  // 文案用点击时刻的局部快照（收口会清模块变量）。监听器随骨架创建只挂一次。
  const copyBtn = selectionMenuEl.querySelector('.menu-copy-btn');
  copyBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!selectionMenuText) return;
    const pendingText = selectionMenuText;
    copyToClipboard(pendingText, copyBtn);
    showToast(t('sidePanel.copySelectionDone'), 'success');
    window.getSelection()?.removeAllRanges();
    window.hideFloatingMenu();
  });
  // 右上角加号：直接跳到指令管理弹窗，去新增/编辑「在划词菜单显示」的项
  const addBtn = selectionMenuEl.querySelector('.menu-add-btn');
  addBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    window.getSelection()?.removeAllRanges();
    window.hideFloatingMenu();
    showPromptManageModal();
  });
  document.body.appendChild(selectionMenuEl);
  return selectionMenuEl;
}

// 菜单项点击：就近弹出浮层解答（默认路径，不打断当前阅读视野）
function openSelectionPopupFromMenu(prompt, text, anchorEl) {
  // 先把选区快照 clone 出来：后续清除选区 + hideFloatingMenu 会置空 currentSelectionRange，
  // 而浮层需要它提取选中片段所在的整条消息作为上下文
  const rangeSnapshot = state.currentSelectionRange ? state.currentSelectionRange.cloneRange() : null;
  // 以菜单项自身位置为锚点，浮层贴着被点的这一行展开
  const rect = anchorEl?.getBoundingClientRect?.();
  const x = rect ? rect.left + rect.width / 2 : state.lastMouseX;
  const y = rect ? rect.bottom : state.lastMouseY;
  // 清除文本选区：否则划词 mouseup 定时器（+50ms）检测到选区仍在，会把菜单重新弹出
  window.getSelection()?.removeAllRanges();
  window.hideFloatingMenu();
  openSelectionAnswerPopup(prompt, text, x, y, rangeSnapshot);
}

// 「自定义问答」：先弹浮层输入框，用户输入问题后再发起请求
function openCustomAskFromMenu(text, anchorEl) {
  const rangeSnapshot = state.currentSelectionRange ? state.currentSelectionRange.cloneRange() : null;
  const rect = anchorEl?.getBoundingClientRect?.();
  const x = rect ? rect.left + rect.width / 2 : state.lastMouseX;
  const y = rect ? rect.bottom : state.lastMouseY;
  window.getSelection()?.removeAllRanges();
  window.hideFloatingMenu();
  openSelectionCustomAskPopup(text, x, y, rangeSnapshot);
}

// 「添加到对话」：把选中内容追加挂到输入框上方做引用效果，不发送；
// 即使「划词」总开关关闭也可用，多次添加会累积为多条选中内容，后续发送由 sendMessage 直接消费 state.selectedContextText
function addSelectionToConversation(text) {
  window.getSelection()?.removeAllRanges();
  window.hideFloatingMenu();
  if (isFullscreenActive()) {
    closeMessageFullscreen();
  }
  setSelectedContext(text, { force: true, append: true });
  const userInput = document.getElementById('userInput');
  if (userInput) userInput.focus();
}

function showFloatingMenu(selection, text, mouseX = 0, mouseY = 0) {
  const menuPrompts = state.customPrompts.filter(p => p.enabledInMenu === true);

  const menuEl = ensureSelectionMenuEl();
  // 标题/悬停提示在每次渲染时取词，避免 i18n 热切换后仍是旧语言
  selectionMenuText = text || '';
  menuEl.querySelector('.menu-header-title').textContent = t('sidePanel.askBasedOnSelection');
  const copyBtnEl = menuEl.querySelector('.menu-copy-btn');
  if (copyBtnEl) copyBtnEl.title = t('sidePanel.copySelectionTooltip');
  const addBtnEl = menuEl.querySelector('.menu-add-btn');
  if (addBtnEl) addBtnEl.title = t('sidePanel.manageSelectionMenuTooltip');
  const selectionMenuItems = menuEl.querySelector('.menu-items');
  const selectionMenuFooter = menuEl.querySelector('.menu-footer');

  selectionMenuItems.innerHTML = '';
  selectionMenuFooter.innerHTML = '';

  menuPrompts.forEach(prompt => {
    const displayContent = prompt.content.length > 10 ? prompt.content.substring(0, 10) + '...' : prompt.content;
    const item = document.createElement('div');
    item.className = 'menu-item';
    item.innerHTML = `
      <span class="menu-item-label">${displayContent}</span>
      <span class="menu-item-actions">
        <span class="menu-item-code">/${prompt.code}</span>
        <button class="menu-item-chat-btn" title="${t('sidePanel.sendToChatTooltip')}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8z"/>
          </svg>
        </button>
      </span>
    `;
    // 整行点击：浮层解答（默认，停在当前阅读位置）
    item.addEventListener('click', (e) => {
      e.stopPropagation();
      openSelectionPopupFromMenu(prompt, text, item);
    });
    // 右侧图标：送入当前会话问答（stopPropagation 避免触发整行的浮层解答）
    item.querySelector('.menu-item-chat-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      window.getSelection()?.removeAllRanges();
      window.hideFloatingMenu();
      handleSelectionPromptClick(prompt, text);
    });
    selectionMenuItems.appendChild(item);
  });

  // 自定义问答常驻菜单底部：与指令是否配置在菜单中无关，划词菜单默认始终可用
  const divider = document.createElement('div');
  divider.className = 'menu-divider';
  selectionMenuFooter.appendChild(divider);

  const customItem = document.createElement('div');
  customItem.className = 'menu-item menu-item-custom';
  customItem.innerHTML = `
    <span class="menu-item-custom-label">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 20h9"/>
        <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/>
      </svg>
      <span>${t('sidePanel.customAskMenuItem')}</span>
    </span>
  `;
  customItem.addEventListener('click', (e) => {
    e.stopPropagation();
    openCustomAskFromMenu(text, customItem);
  });
  selectionMenuFooter.appendChild(customItem);

  // 添加到对话：仅在「划词」总开关关闭时展示——开关开启时选中即自动挂到输入框，无需重复入口
  const showAddToConversation = !state.enableSelectionQuery;
  if (showAddToConversation) {
    const addToConversationItem = document.createElement('div');
    addToConversationItem.className = 'menu-item menu-item-custom menu-item-add-to-conversation';
    addToConversationItem.innerHTML = `
      <span class="menu-item-custom-label">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 3v12"/>
          <path d="m7 10 5 5 5-5"/>
          <path d="M4 20h16"/>
        </svg>
        <span>${t('sidePanel.addToConversationMenuItem')}</span>
      </span>
    `;
    addToConversationItem.addEventListener('click', (e) => {
      e.stopPropagation();
      addSelectionToConversation(text);
    });
    selectionMenuFooter.appendChild(addToConversationItem);
  }

  // mouseX/mouseY 是视口坐标，菜单为 fixed 定位，直接以视口为基准估算并 clamp
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;

  // header 40 + 每项 36 + 分隔线 9 + 自定义项 36 + 添加到对话项 36（仅总开关关闭时渲染）
  const estimatedMenuHeight = 40 + menuPrompts.length * 36 + 45 + (showAddToConversation ? 36 : 0);
  const estimatedMenuWidth = 180;
  const menuOffset = 30;

  let top = mouseY - estimatedMenuHeight - menuOffset;
  let left = mouseX - 20;

  if (top < 8) {
    top = mouseY + menuOffset;
  }

  if (left + estimatedMenuWidth > viewportWidth - 8) {
    left = mouseX - estimatedMenuWidth - menuOffset;
    if (left < 8) {
      left = mouseX + 20;
    }
  }
  if (left < 8) left = 8;

  if (top + estimatedMenuHeight > viewportHeight - 8) {
    top = mouseY - estimatedMenuHeight - menuOffset;
    if (top < 8) {
      top = 8;
    }
  }

  menuEl.style.top = top + 'px';
  menuEl.style.left = left + 'px';
  // 整体高度不超过 320px，且不超过视口剩余空间；中间指令列表内部滚动，头部与底部固定
  menuEl.style.maxHeight = Math.min(320, Math.max(120, viewportHeight - top - 20)) + 'px';
  menuEl.classList.add('show');
}

window.hideFloatingMenu = function() {
  if (selectionMenuEl) {
    selectionMenuEl.classList.remove('show');
  }
  selectionMenuText = '';

  state.lastSelectedText = '';
  state.currentSelectionRange = null;
};

// ==================== 划词问答 - 点击处理 ====================

async function handleSelectionPromptClick(prompt, selectedText) {
  window.hideFloatingMenu();

  if (state.isGenerating) {
    logger.debug('[SidePanel] generating,please wait...');
    return;
  }

  // 全屏阅读里点菜单项右侧「在对话中提问」会把问题发进对话流，而对话流在覆盖层之下——发送前先退出全屏，
  // 否则用户看不到新回答（整行点击走的是浮层解答，它浮在覆盖层之上，不需要退出）
  if (isFullscreenActive()) {
    closeMessageFullscreen();
  }

  // 阈值驱动的半自动压缩：占用达到阈值则先静默压缩一次；任何失败都放行本次发送
  await runAutoCompactionBeforeSend({
    state,
    getRatio: () => computeCurrentUsage().usage?.ratio ?? 0,
    compact: runCompaction,
  });

  state.selectedContextText = selectedText;

  clearSelectedContext();

  const chatContainer = document.getElementById('chatContainer');
  const welcomeMessage = chatContainer.querySelector('.welcome-message');
  if (welcomeMessage) {
    welcomeMessage.remove();
  }

  addContextBubble('selected', selectedText, false);

  const { compressed: compressedCtx, wasCompressed } = compressQuotedContext(selectedText);
  const userMessage = `[${t('sidePanel.selectedContentLabel')}${wasCompressed ? t('sidePanel.selectedContentSummary') : ''}]\n${compressedCtx}\n\n[${t('sidePanel.userQuestionLabel')}]\n${prompt.content}`;

  const { messageId, timestamp } = addMessage('user', prompt.content, true, [], null, false, userMessage);

  state.messageHistory.push({ role: 'user', content: userMessage, messageId, timestamp });

  saveChatHistory();

  addToInputHistory(prompt.content);

  state.isGenerating = true;

  const loadingId = addLoadingMessage();
  const mySessionId = state.activeSessionId;

  const model = state.currentModel;

  try {
    await ensureChatConfigLoaded();

    logger.debug('[SidePanel] sendmessagedebuginfo:');
    logger.debug('  - isolateChat:', state.isolateChat);
    logger.debug('  - chatConfig:', state.chatConfig);
    logger.debug('  - messageHistory.length:', state.messageHistory.length);

    let messages = [
      {
        role: 'system',
        // 目录注入按本次发送的目标会话解析
        content: await getSystemPrompt(null, { sessionId: mySessionId })
      }
    ];

    if (state.isolateChat) {
      // Token 预算驱动：使用实际系统提示词 token 数而非固定估算值
      const configuredWindow = 0;
      const actualSystemTokens = estimateTokens(messages[0]?.content || '');
      const contextWindow = getContextWindow(model, configuredWindow, state.customModelMap);
      // 消息预算 = 上下文窗口 - 实际系统提示词 - 输出预留(4096) - 安全余量(2000)
      // 非工具模式下不发送工具定义，故工具开销为 0
      const messageBudget = contextWindow - actualSystemTokens - 4096 - 2000;
      const historyBudget = Math.floor(messageBudget * 0.7);

      // 记忆层 / 窗口层 / 压缩层 / 预算层统一由共享函数处理（与指示器预览同源）
      const currentMsg = state.messageHistory[state.messageHistory.length - 1];
      const selection = selectHistoryForSend(state.messageHistory.slice(0, -1), {
        isolateChat: true,
        maxMemoryMessages: state.chatConfig.maxMemoryMessages,
        compaction: state.activeCompaction,
        historyBudget,
        currentMessage: currentMsg,
        includeExecutionEvidence: state.chatConfig.executionEvidenceEnabled !== false,
      });

      // 压缩摘要注入 system prompt（S 受 preserveSystem 保护，不会被自动裁剪丢弃）
      applyCompactionInjection(messages, selection, state.activeCompaction, logger);
      // 被预算裁剪消息的规则摘要注入 system prompt（现有兜底逻辑保留）
      if (selection.historySummaryText) {
        messages[0] = { ...messages[0], content: messages[0].content + '\n\n' + selection.historySummaryText };
      }

      messages = [...messages, ...selection.messages];
      // 剥离历史消息中的旧图片数据，只保留当前最新消息的图片
      for (let i = 0; i < messages.length - 1; i++) {
        messages[i] = { ...messages[i], content: stripImagesFromContent(messages[i].content) };
      }
    } else {
      messages.push({ role: 'user', content: userMessage });
    }

    // DeepSeek / Kimi / GLM 等需要保留历史思考的模型：完整回传历史 assistant 的 reasoning_content
    if (requiresReasoningContentHistory(model)) {
      messages = attachReasoningContentToHistory(messages);
    }

    const apiParams = await getApiParams();
    let content, executionLog, reasoningContent = null;

    try {
      const result = await callApi(messages, model, state.useTools, apiParams);
      content = result.content;
      executionLog = result.executionLog || [];
      reasoningContent = result.reasoningContent || null;

      removeLoadingMessage(loadingId);

      if (result.wasStreamed) {
        if (result.streamingMsgId) {
          state.messageHistory.push({ role: 'assistant', content: content, executionLog: executionLog, reasoningContent: reasoningContent, messageId: result.streamingMsgId });
          saveChatHistory();
          notifyAssistantAnswerCompleted(mySessionId, result.streamingMsgId);
        }
      } else {
        const { element: messageDiv, messageId } = addMessage('assistant', content, true, executionLog);
        await renderMessageMermaid(messageDiv);
        state.messageHistory.push({ role: 'assistant', content: content, executionLog: executionLog, reasoningContent: reasoningContent, messageId });
        saveChatHistory();
        notifyAssistantAnswerCompleted(mySessionId, messageId);
      }
      // 回答成功完成：触发用户配置的反馈（音效 / 彩带 + 桌面通知），错误路径已在 catch 中处理，不会到达此处
      playCompletionFeedback(mySessionId, prompt.content);
      return;
    } catch (errorResult) {
      removeLoadingMessage(loadingId);

      content = t('sidePanel.requestFailed') + (errorResult.message || t('sidePanel.unknownError'));
      executionLog = errorResult.executionLog || [];

      const { element: messageDiv, messageId } = addMessage('assistant', content, true, executionLog);

      state.messageHistory.push({ role: 'assistant', content: content, executionLog: executionLog, messageId });

      saveChatHistory();

      // 失败反馈：用户主动取消不播放失败音；失败通知附带错误文本
      if (errorResult.message !== t('chatMsg.errTaskStopped')) {
        playFailureFeedback(mySessionId, content, prompt.content);
      }

      throw errorResult;
    }

  } catch (error) {
  } finally {
    // 统一收尾：清生成态 + 标记完成 + 广播事件 + 通知队列接力
    notifyGenerationEnded(mySessionId);
    const userInput = document.getElementById('userInput');
    userInput.focus();
  }
}

// ==================== 主初始化 ====================

// 上次广播给使用技巧条等监听者的代理连接状态（只在变化时广播，避免高频刷新重复重绘）
let _lastAgentConnectedBroadcast = null;

/**
 * 更新 Side Panel 头部的 Agent 连接指示器
 */
async function updateAgentIndicator(platformInfo, skipPing = false) {
  const dot = document.getElementById('headerAgentDot');
  const nameEl = document.getElementById('headerAgentName');
  const trigger = document.getElementById('headerAgentTrigger');
  if (!dot || !nameEl) return;

  // 获取当前活跃代理信息
  let activeAgent = null;
  let allAgents = [];
  try {
    const storage = await chrome.storage.local.get(['pairedAgents', 'activeAgentId']);
    allAgents = _decodeAgents(storage.pairedAgents);
    activeAgent = allAgents.find(a => a.id === storage.activeAgentId);
  } catch { /* ignore */ }

  const connected = platformInfo?.connected === true;

  // 连接态变化时广播：使用技巧条据此过滤/补充依赖代理端的文案
  if (connected !== _lastAgentConnectedBroadcast) {
    _lastAgentConnectedBroadcast = connected;
    try {
      document.dispatchEvent(new CustomEvent('agent-connection-changed', { detail: { connected } }));
    } catch { /* 非 DOM 环境忽略 */ }
  }

  if (!connected || !activeAgent) {
    dot.className = 'header-agent-dot disconnected';
    nameEl.textContent = activeAgent ? (activeAgent.name.length > 12 ? activeAgent.name.substring(0, 12) + '...' : activeAgent.name) : t('sidePanel.notConnected');
    nameEl.classList.toggle('truncated', !!activeAgent);
    trigger.title = activeAgent ? activeAgent.name : '';
  } else {
    dot.className = 'header-agent-dot connected';
    const displayName = activeAgent.name.length > 12 ? activeAgent.name.substring(0, 12) + '...' : activeAgent.name;
    nameEl.textContent = displayName;
    nameEl.classList.toggle('truncated', activeAgent.name.length > 12);
    trigger.title = activeAgent.name;
  }

  // 更新下拉列表
  updateAgentDropdown(activeAgent, allAgents, connected);

  // 如果下拉已打开且未跳过，Ping 各代理更新在线状态
  if (!skipPing) {
    const dropdown = document.getElementById('headerAgentDropdown');
    if (dropdown && dropdown.style.display !== 'none') {
      pingAllAgents();
    }
  }

  // 同步更新工作目录与终端面板入口可见性（代理未连接时都隐藏）
  updateWorkspacePanelVisibility(connected);
  updateTerminalPanelVisibility(connected);
  // 外部任务同样依赖代理端（任务存在代理机器上），连不上时隐藏入口
  updateExternalTasksPanelVisibility(connected);
  // 目录 chip 与连接态/代理信息绑定，一起刷新
  updateWorkdirTag();
  // 自动检测兼容区间内的新版本（内部 1h 缓存，老代理 404 时静默）
  void refreshAgentUpdateBadge(activeAgent, connected);
}

/**
 * 代理端 major.minor 是否高于插件版本
 * 高于时需要先升级插件（否则插件无法识别新代理，且不允许把代理降级）
 */
function isAgentVersionAhead(agentVersion, pluginVersion) {
  if (!agentVersion || !pluginVersion) return false;
  const a = String(agentVersion).split('.').map(Number);
  const p = String(pluginVersion).split('.').map(Number);
  if (!Number.isFinite(a[0]) || !Number.isFinite(p[0])) return false;
  if (a[0] !== p[0]) return a[0] > p[0];
  return (a[1] || 0) > (p[1] || 0);
}

/**
 * 轻量版本比较（只比较 x.y.z 核心段）
 */
function compareSemver(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff) return diff;
  }
  return 0;
}

const AGENT_UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000; // 检测成功结果缓存 1 小时
const AGENT_UPDATE_UNSUPPORTED_TTL_MS = 24 * 60 * 60 * 1000; // 老代理无检测接口，24h 内不再重试
// 单飞按「代理 + 区间」隔离：切换代理时各自检测，避免互相顶掉或结果串到别的按钮上
const _agentUpdateCheckInFlight = new Map();

/**
 * 根据检测结果刷新“更新代理”按钮右上角角标与悬浮提示
 */
function applyAgentUpdateBadge(info) {
  const btn = document.getElementById('agentDdUpdateBtn');
  if (!btn) return;
  const current = info?.current || '';
  const latest = info?.latest || '';
  const available = !!latest && compareSemver(latest, current) > 0;
  btn.classList.toggle('has-update', available);
  btn.title = available
    ? t('sidePanel.agentUpdateAvailable', { current, latest })
    : t('header.updateAndRestart');
}

/**
 * 清空更新角标并丢弃检测缓存（更新完成/已是最新时调用）
 */
async function clearAgentUpdateBadge() {
  try { await chrome.storage.local.remove(['agentUpdateCheck', 'agentUpdateCheckUnsupported']); } catch { /* ignore */ }
  applyAgentUpdateBadge(null);
}

/**
 * 仅当目标代理仍是当前活跃代理时才应用检测结果
 * 切换代理后旧请求返回的结果必须丢弃，否则会串到新代理的角标上
 */
async function applyAgentUpdateResult(agentId, info) {
  let activeId = null;
  try { activeId = (await chrome.storage.local.get('activeAgentId')).activeAgentId; } catch { /* ignore */ }
  if (activeId !== agentId) return;
  applyAgentUpdateBadge(info);
  if (info) {
    try { await chrome.storage.local.set({ agentUpdateCheck: info }); } catch { /* ignore */ }
  }
}

/**
 * 自动检测当前插件兼容区间内是否有代理新版本
 * - 成功结果缓存 1 小时，避免每次打开侧边栏都请求 npm
 * - 老版本代理没有该接口（404）时静默隐藏角标，并记住 24h 不再请求
 * - 其他失败（超时/网络/代理重启中）不写缓存，下次刷新自动重试
 */
async function refreshAgentUpdateBadge(agent, connected) {
  if (!connected || !agent?.id) {
    applyAgentUpdateBadge(null);
    return;
  }
  const extVersion = chrome.runtime.getManifest().version;
  const target = `~${extVersion}`;
  let cached = null;
  let unsupported = null;
  try {
    const store = await chrome.storage.local.get(['agentUpdateCheck', 'agentUpdateCheckUnsupported']);
    cached = store.agentUpdateCheck;
    unsupported = store.agentUpdateCheckUnsupported;
  } catch { /* ignore */ }
  if (cached?.agentId === agent.id && cached?.target === target && cached?.checkedAt &&
      Date.now() - cached.checkedAt < AGENT_UPDATE_CHECK_INTERVAL_MS) {
    applyAgentUpdateBadge(cached);
    return;
  }
  if (unsupported?.agentId === agent.id && unsupported?.target === target && unsupported?.checkedAt &&
      Date.now() - unsupported.checkedAt < AGENT_UPDATE_UNSUPPORTED_TTL_MS) {
    applyAgentUpdateBadge(null);
    return;
  }
  const key = `${agent.id}:${target}`;
  if (_agentUpdateCheckInFlight.has(key)) return;
  const task = (async () => {
    try {
      const res = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'AGENT_UPDATE_CHECK', target }, (r) => {
          // 读到 lastError：Service Worker 无响应时回调会拿到 undefined，不能当成“成功但无版本”
          resolve(chrome.runtime.lastError ? null : r);
        });
      });
      if (res?.success && res.latest) {
        await applyAgentUpdateResult(agent.id, {
          agentId: agent.id,
          target,
          checkedAt: Date.now(),
          current: res.current || '',
          latest: res.latest
        });
        return;
      }
      if (res?.httpStatus === 404) {
        try {
          await chrome.storage.local.set({
            agentUpdateCheckUnsupported: { agentId: agent.id, target, checkedAt: Date.now() }
          });
        } catch { /* ignore */ }
        await applyAgentUpdateResult(agent.id, null);
        return;
      }
      // 其他失败（超时/网络/代理重启中）：不写缓存，下次刷新自动重试
    } catch { /* ignore */ } finally {
      _agentUpdateCheckInFlight.delete(key);
    }
  })();
  _agentUpdateCheckInFlight.set(key, task);
  await task;
}

/**
 * 更新代理下拉列表内容
 */
function updateAgentDropdown(activeAgent, allAgents, connected) {
  const list = document.getElementById('agentDdList');
  const copyRow = document.getElementById('agentDdCopyRow');
  if (!list || !copyRow) return;

  // 复制行：显示活跃代理地址
  if (activeAgent?.url) {
    copyRow.style.display = '';
    copyRow.querySelector('.agent-dd-copy-label').textContent = activeAgent.url;
  } else {
    copyRow.style.display = 'none';
  }

  // 代理列表
  if (allAgents.length === 0) {
    list.innerHTML = '<div class="agent-dd-empty">' + t('sidePanel.noPairedAgents') + '</div>';
    // 禁用底部操作按钮
    const restartBtn = document.getElementById('agentDdRestartBtn');
    const updateBtn = document.getElementById('agentDdUpdateBtn');
    const stopBtn = document.getElementById('agentDdStopBtn');
    if (restartBtn) restartBtn.disabled = true;
    if (updateBtn) updateBtn.disabled = true;
    if (stopBtn) stopBtn.disabled = true;
    return;
  }

  list.innerHTML = allAgents.map(a => {
    const isActive = a.id === activeAgent?.id;
    const isDisabled = !!a.disabled;
    const version = state.agentVersions.get(a.id);
    const agentAhead = isAgentVersionAhead(version, chrome.runtime.getManifest().version);
    let dotClass, statusLabel;
    if (isDisabled) {
      dotClass = 'disabled';
      statusLabel = t('sidePanel.agentDisabled');
    } else if (isActive) {
      dotClass = connected ? 'connected' : 'disconnected';
      statusLabel = connected ? t('sidePanel.agentConnected') : t('sidePanel.notConnected');
    } else {
      // 非活跃代理：初始显示检测中，稍后 ping 更新
      dotClass = 'checking';
      statusLabel = t('sidePanel.agentChecking');
    }

    const workdir = state.agentWorkdirs.get(a.id);
    const homeDir = state.agentHomeDirs.get(a.id);
    const displayWorkdir = formatWorkdir(workdir, homeDir);
    const sysInfo = state.agentSystemInfos.get(a.id);

    return `
      <div class="agent-dd-item${isActive ? ' active' : ''}${isDisabled ? ' disabled' : ''}" data-agent-id="${a.id}">
        <span class="agent-dd-item-dot ${dotClass}"></span>
        <div class="agent-dd-item-info">
          <div class="agent-dd-item-name"><span class="agent-dd-item-name-text" title="${escapeHtml(a.name)}">${escapeHtml(a.name)}</span>${version ? `<span class="agent-dd-item-version${agentAhead ? ' warn' : ''}" title="${agentAhead ? escapeHtml(t('sidePanel.agentVersionAhead')) : `v${escapeHtml(version)}`}">v${escapeHtml(version)}${agentAhead ? ' !' : ''}</span>` : ''}${sysInfo ? `<span class="agent-dd-item-sysinfo" title="${escapeHtml(sysInfo)}">${escapeHtml(sysInfo)}</span>` : ''}</div>
          <span class="agent-dd-item-url" title="${escapeHtml(a.url || '')}">${escapeHtml(a.url || '')}</span>
          ${displayWorkdir ? `<span class="agent-dd-item-workdir" title="${t('sidePanel.workingDirectory', { path: escapeHtml(workdir) })}">${escapeHtml(displayWorkdir)}</span>` : ''}
        </div>
        <span class="agent-dd-item-status">${statusLabel}</span>
        ${isActive ? '<span class="agent-dd-item-check">&#10003;</span>' : ''}
        <div class="agent-dd-item-toolbar">
          ${isDisabled
            ? `<button class="agent-dd-tool-btn enable" data-action="enable" data-id="${a.id}" title="${t('sidePanel.enableAgent')}">▶</button>`
            : (isActive
              ? `<button class="agent-dd-tool-btn disconnect" data-action="disconnect" data-id="${a.id}" title="${t('sidePanel.disconnectAgent')}">✕</button>
                 <button class="agent-dd-tool-btn stop" data-action="disable" data-id="${a.id}" title="${t('sidePanel.disableAgent')}">⏸</button>`
              : `<button class="agent-dd-tool-btn switch" data-action="switch" data-id="${a.id}" title="${t('sidePanel.connectAgent')}">⇄</button>
                 <button class="agent-dd-tool-btn stop" data-action="disable" data-id="${a.id}" title="${t('sidePanel.disableAgent')}">⏸</button>`
            )
          }
          <button class="agent-dd-tool-btn delete" data-action="delete" data-id="${a.id}" title="${t('sidePanel.deleteAgentBtn')}">🗑</button>
        </div>
      </div>
    `;
  }).join('');

  // 根据活跃代理连接状态启禁底部操作按钮
  const restartBtn = document.getElementById('agentDdRestartBtn');
  const updateBtn = document.getElementById('agentDdUpdateBtn');
  const stopBtn = document.getElementById('agentDdStopBtn');
  const btnEnabled = !!(activeAgent && connected);
  if (restartBtn) restartBtn.disabled = !btnEnabled;
  if (updateBtn) updateBtn.disabled = !btnEnabled;
  if (stopBtn) stopBtn.disabled = !btnEnabled;
}

/**
 * Ping 单个代理，返回是否在线、版本号、工作目录及用户主目录
 * 优先调用认证接口 /api/status/detail 以获取 workdir/homeDir，失败回退 /api/status
 */
async function pingAgentUrl(url, token) {
  // 优先尝试 detail 接口（带 token），可同时获取 version + workdir + homeDir
  if (token) {
    try {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 2000);
      const detailRes = await fetch(`${url}/api/status/detail`, {
        signal: controller.signal,
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (detailRes.ok) {
        const data = await detailRes.json();
        if (data.success) {
          return {
            online: true,
            version: data.version || null,
            workdir: data.workdir || null,
            homeDir: data.homeDir || null,
            platformName: data.platformName || data.platform || null,
            arch: data.arch || null
          };
        }
      }
    } catch { /* 回退到 status 接口 */ }
  }
  // 回退到无认证 status 接口
  try {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 2000);
    const res = await fetch(`${url}/api/status`, { signal: controller.signal });
    if (!res.ok) return { online: false, version: null, workdir: null, homeDir: null, platformName: null, arch: null };
    const data = await res.json();
    return { online: true, version: data.version || null, workdir: null, homeDir: null, platformName: data.platformName || data.platform || null, arch: data.arch || null };
  } catch {
    return { online: false, version: null, workdir: null, homeDir: null, platformName: null, arch: null };
  }
}

/**
 * 格式化工作目录：将用户主目录前缀替换为 ~
 */
function formatWorkdir(workdir, homeDir) {
  if (!workdir) return '';
  if (homeDir && workdir.startsWith(homeDir)) {
    return '~' + workdir.substring(homeDir.length);
  }
  return workdir;
}

/**
 * 格式化系统信息：仅显示平台名称
 */
function formatSystemInfo(platformName, arch) {
  if (!platformName) return '';
  return platformName;
}

/**
 * 更新下拉列表中单个代理项的在线状态
 */
function updateAgentItemOnlineStatus(agentId, online) {
  const item = document.querySelector(`.agent-dd-item[data-agent-id="${agentId}"]`);
  if (!item) return;
  const dot = item.querySelector('.agent-dd-item-dot');
  const statusEl = item.querySelector('.agent-dd-item-status');
  const isActive = item.classList.contains('active');
  if (dot) {
    dot.classList.remove('checking', 'connected', 'disconnected', 'online', 'offline');
    // 活跃代理用 connected/disconnected（离线时红色更醒目），非活跃代理用 online/offline
    dot.classList.add(isActive ? (online ? 'connected' : 'disconnected') : (online ? 'online' : 'offline'));
  }
  if (statusEl) {
    if (isActive) {
      // 活跃代理：直接更新为"已连接"/"未连接"
      statusEl.textContent = online ? t('sidePanel.agentConnected') : t('sidePanel.notConnected');
    } else if (statusEl.textContent === t('sidePanel.agentChecking')) {
      // 非活跃代理：仅从"检测中..."更新
      statusEl.textContent = online ? t('sidePanel.agentOnline') : t('sidePanel.agentOffline');
    }
  }
}

/**
 * 更新下拉列表中单个代理项的工作目录显示（前缀 ~ 简化，悬停显示"工作目录: 完整路径"）
 */
function updateAgentItemWorkdir(agentId, workdir) {
  if (!workdir) return;
  const item = document.querySelector(`.agent-dd-item[data-agent-id="${agentId}"]`);
  if (!item) return;
  const info = item.querySelector('.agent-dd-item-info');
  if (!info) return;
  const homeDir = state.agentHomeDirs.get(agentId);
  const display = formatWorkdir(workdir, homeDir);
  let workdirEl = info.querySelector('.agent-dd-item-workdir');
  if (workdirEl) {
    workdirEl.textContent = display;
    workdirEl.title = t('sidePanel.workingDirectory', { path: workdir });
  } else {
    workdirEl = document.createElement('span');
    workdirEl.className = 'agent-dd-item-workdir';
    workdirEl.title = t('sidePanel.workingDirectory', { path: workdir });
    workdirEl.textContent = display;
    info.appendChild(workdirEl);
  }
}

// 供 workspace-panel 切换工作目录后同步下拉列表显示
window.updateAgentItemWorkdir = updateAgentItemWorkdir;

/**
 * Ping 所有非停用代理并更新列表状态
 */
async function pingAllAgents() {
  try {
    const storage = await chrome.storage.local.get(['pairedAgents', 'activeAgentId']);
    const agents = _decodeAgents(storage.pairedAgents);
    const activeId = storage.activeAgentId;
    // 并行 ping 所有非停用代理
    await Promise.all(agents.filter(a => !a.disabled).map(async (a) => {
      const result = await pingAgentUrl(a.url, a.token);
      const online = result.online;
      // 缓存版本号、工作目录、用户主目录和系统信息
      if (result.version) {
        state.agentVersions.set(a.id, result.version);
      }
      if (result.workdir) {
        state.agentWorkdirs.set(a.id, result.workdir);
      }
      if (result.homeDir) {
        state.agentHomeDirs.set(a.id, result.homeDir);
      }
      const sysInfo = formatSystemInfo(result.platformName, result.arch);
      if (sysInfo) {
        state.agentSystemInfos.set(a.id, sysInfo);
      }
      if (result.workdir) {
        updateAgentItemWorkdir(a.id, result.workdir);
      }
      updateAgentItemOnlineStatus(a.id, online);
      // 活跃代理在线状态变化时，同步更新 Header 指示器
      if (a.id === activeId) {
        const currentConnected = state.agentPlatform?.connected === true;
        if (online !== currentConnected) {
          state.agentPlatform = { ...state.agentPlatform, connected: online };
          updateAgentIndicator(state.agentPlatform, true); // skipPing 避免递归
          // 通知上下文指示器：连通性影响 agent_/knowledge_/MCP 工具下发
          try { document.dispatchEvent(new CustomEvent('agent-connection-changed', { detail: { connected: online } })); } catch { /* ignore */ }
          // 从离线恢复为在线时，刷新完整平台信息
          if (online) {
            refreshAgentPlatformInfo(a);
          }
        }
      }
    }));
  } catch { /* ignore */ }
}

/**
 * 刷新活跃代理的完整平台信息（从离线恢复为在线时调用）
 * 优先调用 /api/status/detail（需认证）获取完整信息，回退到 /api/status（无认证），最终回退到仅标记 connected
 * @param {Object} [agent] - 代理对象 { url, token }，不传则从 storage 读取活跃代理
 */
async function refreshAgentPlatformInfo(agent) {
  try {
    let agentData = agent;
    if (!agentData) {
      const storage = await chrome.storage.local.get(['pairedAgents', 'activeAgentId']);
      const agents = _decodeAgents(storage.pairedAgents);
      const activeId = storage.activeAgentId;
      agentData = agents.find(a => a.id === activeId && !a.disabled);
    }
    if (!agentData || !agentData.url) {
      state.agentPlatform = { ...state.agentPlatform, connected: true };
      updateAgentIndicator(state.agentPlatform);
      updateFileInputVisibility();
      return;
    }

    // 优先：调用认证接口 /api/status/detail 获取完整信息
    if (agentData.token) {
      try {
        const controller = new AbortController();
        setTimeout(() => controller.abort(), 3000);
        const detailRes = await fetch(`${agentData.url}/api/status/detail`, {
          signal: controller.signal,
          headers: { 'Authorization': `Bearer ${agentData.token}` }
        });
        if (detailRes.ok) {
          const data = await detailRes.json();
          if (data.success) {
            state.agentPlatform = {
              platformName: data.platformName || 'Unknown',
              platform: data.platform || 'unknown',
              arch: data.arch || 'unknown',
              shell: data.shell || '/bin/sh',
              homeDir: data.homeDir || '',
              workdir: data.workdir || '',
              connected: true
            };
            if (data.version) state.agentVersions.set(agentData.id, data.version);
            if (data.workdir) {
              state.agentWorkdirs.set(agentData.id, data.workdir);
              updateAgentItemWorkdir(agentData.id, data.workdir);
            }
            if (data.homeDir) state.agentHomeDirs.set(agentData.id, data.homeDir);
            const sysInfo = formatSystemInfo(data.platformName || data.platform, data.arch);
            if (sysInfo) state.agentSystemInfos.set(agentData.id, sysInfo);
            updateAgentIndicator(state.agentPlatform);
            updateFileInputVisibility();
            return;
          }
        }
      } catch { /* 回退到无认证接口 */ }
    }

    // 回退：无认证 /api/status（已包含 platformName）
    try {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 3000);
      const res = await fetch(`${agentData.url}/api/status`, { signal: controller.signal });
      if (res.ok) {
        const data = await res.json();
        state.agentPlatform = {
          platformName: data.platformName || data.platform || 'Unknown',
          platform: data.platform || 'unknown',
          arch: data.arch || 'unknown',
          connected: true
        };
        updateAgentIndicator(state.agentPlatform);
        updateFileInputVisibility();
        return;
      }
    } catch { /* 最终回退 */ }

    // 最终回退：仅标记 connected
    state.agentPlatform = { ...state.agentPlatform, connected: true };
    updateAgentIndicator(state.agentPlatform);
    updateFileInputVisibility();
  } catch {
    state.agentPlatform = { ...state.agentPlatform, connected: true };
    updateAgentIndicator(state.agentPlatform);
    updateFileInputVisibility();
  }
}

/**
 * 重启/更新后启动恢复检测轮询
 * 每 3s 检测一次活跃代理是否恢复在线，检测到后更新 UI 并停止
 * @param {string} agentId - 活跃代理 ID
 * @param {number} maxAttempts - 最大尝试次数（默认 20 次 = 60s）
 */
let _recoveryPollingTimer = null;
function startRecoveryPolling(agentId, maxAttempts = 20) {
  if (_recoveryPollingTimer) clearInterval(_recoveryPollingTimer);
  let attempts = 0;
  _recoveryPollingTimer = setInterval(async () => {
    attempts++;
    if (attempts > maxAttempts || !agentId) {
      clearInterval(_recoveryPollingTimer);
      _recoveryPollingTimer = null;
      return;
    }
    try {
      const storage = await chrome.storage.local.get(['pairedAgents']);
      const agent = _decodeAgents(storage.pairedAgents).find(a => a.id === agentId);
      if (!agent) {
        clearInterval(_recoveryPollingTimer);
        _recoveryPollingTimer = null;
        return;
      }
      const result = await pingAgentUrl(agent.url, agent.token);
      if (result.online) {
        clearInterval(_recoveryPollingTimer);
        _recoveryPollingTimer = null;
        // 缓存版本号、工作目录、用户主目录和系统信息
        if (result.version) {
          state.agentVersions.set(agentId, result.version);
        }
        if (result.workdir) {
          state.agentWorkdirs.set(agentId, result.workdir);
        }
        if (result.homeDir) {
          state.agentHomeDirs.set(agentId, result.homeDir);
        }
        const sysInfo = formatSystemInfo(result.platformName, result.arch);
        if (sysInfo) {
          state.agentSystemInfos.set(agentId, sysInfo);
        }
        if (result.workdir) {
          updateAgentItemWorkdir(agentId, result.workdir);
        }
        // 刷新完整平台信息（优先 detail 接口，回退 status 接口）
        await refreshAgentPlatformInfo(agent);
        updateAgentItemOnlineStatus(agentId, true);
      }
    } catch { /* ignore */ }
  }, 3000);
}

/**
 * 动态定位 header 代理下拉框：默认右对齐（wrapper 右侧 -20px），
 * 窄屏时 clamp 在面板边界内，保证左右两侧都不被遮挡
 */
function positionHeaderAgentDropdown() {
  const dropdown = document.getElementById('headerAgentDropdown');
  const wrapper = document.getElementById('headerAgentWrapper');
  if (!dropdown || !wrapper) return;

  const panelWidth = document.body.clientWidth;
  const wrapperRect = wrapper.getBoundingClientRect();
  const ddWidth = dropdown.offsetWidth;

  // 面板太窄时收缩下拉框宽度（覆盖 CSS min-width/max-width）
  if (panelWidth < 312) {
    dropdown.style.minWidth = (panelWidth - 16) + 'px';
    dropdown.style.maxWidth = (panelWidth - 16) + 'px';
  } else {
    dropdown.style.minWidth = '';
    dropdown.style.maxWidth = '';
  }

  // 默认位置：右边缘 = wrapper 右边缘右侧 20px（原视觉），左侧不超出边界
  let left = wrapperRect.right + 20 - ddWidth;
  const minLeft = 8;
  const maxLeft = panelWidth - ddWidth - 8;
  left = Math.max(minLeft, Math.min(maxLeft, left));

  dropdown.style.left = (left - wrapperRect.left) + 'px';
}

/**
 * 初始化代理下拉事件
 */
async function initAgentDropdown() {
  const trigger = document.getElementById('headerAgentTrigger');
  const dropdown = document.getElementById('headerAgentDropdown');
  const copyBtn = document.getElementById('agentDdCopyBtn');
  const addBtn = document.getElementById('agentDdAddBtn');
  const restartBtn = document.getElementById('agentDdRestartBtn');
  const updateBtn = document.getElementById('agentDdUpdateBtn');
  const stopBtn = document.getElementById('agentDdStopBtn');
  const refreshBtn = document.getElementById('agentDdRefreshBtn');

  if (!trigger || !dropdown) return;

  // 点击触发按钮切换下拉
  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = dropdown.style.display !== 'none';
    dropdown.style.display = isOpen ? 'none' : '';
    if (!isOpen) {
      // 窄屏时动态 clamp 下拉框位置，避免超出面板边界
      positionHeaderAgentDropdown();
      // 打开时刷新列表并检测各代理在线状态
      updateAgentIndicator(state.agentPlatform || {});
      pingAllAgents();
    }
  });

  // 点击外部关闭
  document.addEventListener('click', (e) => {
    if (!dropdown.contains(e.target) && e.target !== trigger) {
      dropdown.style.display = 'none';
    }
  });

  // 复制地址
  copyBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    const activeAgentId = state.activeAgentId;
    const storage = await chrome.storage.local.get(['pairedAgents', 'activeAgentId']);
    const agents = _decodeAgents(storage.pairedAgents);
    const active = agents.find(a => a.id === storage.activeAgentId);
    if (active?.url) {
      await navigator.clipboard.writeText(active.url);
      showToast(t('sidePanel.agentAddressCopied'), 'success');
    }
  });

  // 新增/编辑代理 → 跳转选项页，定位到代理 Tab
  addBtn.addEventListener('click', async () => {
    dropdown.style.display = 'none';
    // 设置标记，选项页加载后自动切到代理 Tab
    await chrome.storage.local.set({ optionsInitialTab: 'agent' });
    // 检查是否已有打开的选项页
    const tabs = await chrome.tabs.query({});
    const optionsUrl = chrome.runtime.getURL('options/index.html');
    const existingTab = tabs.find(t => t.url && t.url.startsWith(optionsUrl));
    if (existingTab) {
      chrome.tabs.update(existingTab.id, { active: true });
      // 发送消息切换 Tab
      try {
        chrome.tabs.sendMessage(existingTab.id, { type: 'SWITCH_TAB', tab: 'agent' });
      } catch (e) { /* content script 未就绪 */ }
    } else {
      chrome.runtime.openOptionsPage();
    }
  });

  // 重启代理
  restartBtn.addEventListener('click', async () => {
    dropdown.style.display = 'none';
    const storage = await chrome.storage.local.get(['pairedAgents', 'activeAgentId']);
    const agents = _decodeAgents(storage.pairedAgents);
    const active = agents.find(a => a.id === storage.activeAgentId);
    const name = active?.name || t('sidePanel.unknownAgent');
    const url = active?.url || t('sidePanel.unknownAgent');
    const confirmed = await window.showCustomConfirm(
      t('sidePanel.restartAgentConfirm', { name, url }),
      t('sidePanel.restartAgentTitle')
    );
    if (!confirmed) return;
    try {
      // 通过 background 调用
      chrome.runtime.sendMessage({ type: 'AGENT_RESTART' }, async (response) => {
        if (response?.success) {
          showToast(t('sidePanel.agentRestarting'), 'success');
          // 重启期间立即更新 UI 为未连接状态（skipPing 避免在代理未真正 shutdown 前 ping 到它）
          state.agentPlatform = { ...state.agentPlatform, connected: false };
          await updateAgentIndicator(state.agentPlatform, true);
          if (active?.id) updateAgentItemOnlineStatus(active.id, false);
          // 启动恢复检测轮询（每 3s 检测一次，最多 60s）
          startRecoveryPolling(active?.id);
        } else {
          showToast(t('sidePanel.restartFailed', { error: response?.error || t('sidePanel.unknownError') }), 'error');
        }
      });
    } catch (err) {
      showToast(t('sidePanel.restartRequestFailed', { error: err.message }), 'error');
    }
  });

  // 更新并重启代理（只允许在当前插件兼容的 major.minor 内升级）
  updateBtn.addEventListener('click', async () => {
    dropdown.style.display = 'none';
    const storage = await chrome.storage.local.get(['pairedAgents', 'activeAgentId']);
    const agents = _decodeAgents(storage.pairedAgents);
    const active = agents.find(a => a.id === storage.activeAgentId);
    const name = active?.name || t('sidePanel.unknownAgent');
    const url = active?.url || t('sidePanel.unknownAgent');
    // 以插件自身版本为锚点：~x.y.z 表示只升级到同 major.minor 内的最高 patch
    const extVersion = chrome.runtime.getManifest().version;
    const target = `~${extVersion}`;
    const compatLabel = extVersion.split('.').slice(0, 2).join('.') + '.x';
    const confirmed = await window.showCustomConfirm(
      t('sidePanel.updateAgentConfirm', { name, url, version: compatLabel }),
      t('sidePanel.updateAgentTitle')
    );
    if (!confirmed) return;
    showToast(t('sidePanel.agentUpdating'), 'info');
    try {
      chrome.runtime.sendMessage({ type: 'AGENT_UPDATE', target }, async (response) => {
        if (response?.success && response.upToDate) {
          // 已是兼容范围内最新版本，代理无需重启
          await clearAgentUpdateBadge();
          showToast(response.message || t('sidePanel.agentAlreadyLatest'), 'info');
          return;
        }
        if (response?.success) {
          await clearAgentUpdateBadge();
          showToast(t('sidePanel.agentUpdateRestarting'), 'success');
          // 更新期间立即更新 UI 为未连接状态（skipPing 避免在代理未真正 shutdown 前 ping 到它）
          state.agentPlatform = { ...state.agentPlatform, connected: false };
          await updateAgentIndicator(state.agentPlatform, true);
          if (active?.id) updateAgentItemOnlineStatus(active.id, false);
          // 启动恢复检测轮询（每 3s 检测一次，最多 60s）
          startRecoveryPolling(active?.id);
        } else {
          showToast(t('sidePanel.updateFailed', { error: response?.error || t('sidePanel.unknownError') }), 'error');
        }
      });
    } catch (err) {
      showToast(t('sidePanel.updateRequestFailed', { error: err.message }), 'error');
    }
  });

  // 停止代理
  stopBtn.addEventListener('click', async () => {
    dropdown.style.display = 'none';
    const storage = await chrome.storage.local.get(['pairedAgents', 'activeAgentId']);
    const agents = _decodeAgents(storage.pairedAgents);
    const active = agents.find(a => a.id === storage.activeAgentId);
    const name = active?.name || t('sidePanel.unknownAgent');
    const url = active?.url || t('sidePanel.unknownAgent');
    const confirmed = await window.showCustomConfirm(
      t('sidePanel.stopAgentConfirm', { name, url }),
      t('sidePanel.stopAgentTitle')
    );
    if (!confirmed) return;
    try {
      chrome.runtime.sendMessage({ type: 'AGENT_STOP' }, async (response) => {
        if (response?.success) {
          showToast(t('sidePanel.agentStopped'), 'success');
          // 立即更新 UI 为未连接状态，不等 30s 健康检查（skipPing 避免误恢复）
          state.agentPlatform = { ...state.agentPlatform, connected: false };
          await updateAgentIndicator(state.agentPlatform, true);
          if (active?.id) updateAgentItemOnlineStatus(active.id, false);
        } else {
          showToast(t('sidePanel.stopFailed', { error: response?.error || t('sidePanel.unknownError') }), 'error');
        }
      });
    } catch (err) {
      showToast(t('sidePanel.stopRequestFailed', { error: err.message }), 'error');
    }
  });

  // 刷新代理在线状态
  if (refreshBtn) {
    refreshBtn.addEventListener('click', async () => {
      // 将所有代理项设为"检测中..."
      document.querySelectorAll('.agent-dd-item-dot').forEach(dot => {
        dot.classList.remove('online', 'offline');
        dot.classList.add('checking');
      });
      document.querySelectorAll('.agent-dd-item-status').forEach(s => {
        s.textContent = t('sidePanel.agentChecking');
      });
      await pingAllAgents();
      showToast(t('sidePanel.agentStatusRefreshed'), 'success');
    });
  }

  // 代理列表操作（事件委托）
  document.getElementById('agentDdList').addEventListener('click', async (e) => {
    const btn = e.target.closest('.agent-dd-tool-btn');
    const item = e.target.closest('.agent-dd-item');

    if (btn) {
      // 点击工具栏按钮
      e.stopPropagation();
      handleAgentDdAction(btn.dataset.action, btn.dataset.id);
      return;
    }

    // 点击列表项本身（非按钮区域）：非停用且非活跃代理 → 切换
    if (item && !item.classList.contains('disabled') && !item.classList.contains('active')) {
      e.stopPropagation();
      handleAgentDdAction('switch', item.dataset.agentId);
    }
  });

  /**
   * 处理代理下拉列表操作
   */
  async function handleAgentDdAction(action, agentId) {
    const storage = await chrome.storage.local.get(['pairedAgents', 'activeAgentId']);
    let agents = _decodeAgents(storage.pairedAgents);

    switch (action) {
      case 'enable': {
        // 仅启用：设置 disabled=false，不改变 activeAgentId
        agents = agents.map(a => a.id === agentId ? { ...a, disabled: false } : a);
        await chrome.storage.local.set({ pairedAgents: agents });
        break;
      }
      case 'disable': {
        // 仅停用：设置 disabled=true，不改变 activeAgentId
        agents = agents.map(a => a.id === agentId ? { ...a, disabled: true } : a);
        let newActiveId = storage.activeAgentId;
        // 如果停用的是当前活跃代理，自动切到下一个可用代理
        if (storage.activeAgentId === agentId) {
          const nextActive = agents.find(a => a.id !== agentId && !a.disabled);
          newActiveId = nextActive?.id || null;
        }
        await chrome.storage.local.set({ pairedAgents: agents, activeAgentId: newActiveId || '' });
        if (newActiveId) {
          chrome.runtime.sendMessage({ type: 'AGENT_CONNECTION_CHANGED', connected: true, agentId: newActiveId });
        } else {
          chrome.runtime.sendMessage({ type: 'AGENT_CONNECTION_CHANGED', connected: false });
        }
        break;
      }
      case 'switch': {
        await chrome.storage.local.set({ activeAgentId: agentId });
        chrome.runtime.sendMessage({ type: 'AGENT_CONNECTION_CHANGED', connected: true, agentId });
        break;
      }
      case 'disconnect': {
        // 仅取消激活，保留配对信息，下次可重新切换
        await chrome.storage.local.set({ activeAgentId: '' });
        chrome.runtime.sendMessage({ type: 'AGENT_CONNECTION_CHANGED', connected: false });
        break;
      }
      case 'delete': {
        const agent = agents.find(a => a.id === agentId);
        const confirmed = await window.showCustomConfirm(
          t('sidePanel.deleteAgentTitle'),
          t('sidePanel.deleteAgentConfirm', { name: agent?.name || agentId })
        );
        if (!confirmed) return;
        agents = agents.filter(a => a.id !== agentId);
        const newActive = storage.activeAgentId === agentId
          ? (agents.find(a => !a.disabled)?.id || null)
          : storage.activeAgentId;
        await chrome.storage.local.set({ pairedAgents: agents, activeAgentId: newActive || '' });
        if (newActive) {
          chrome.runtime.sendMessage({ type: 'AGENT_CONNECTION_CHANGED', connected: true, agentId: newActive });
        } else {
          chrome.runtime.sendMessage({ type: 'AGENT_CONNECTION_CHANGED', connected: false });
        }
        break;
      }
    }
    // 关闭下拉
    const dropdown = document.getElementById('headerAgentDropdown');
    if (dropdown) dropdown.style.display = 'none';
  }
}

// 会话 DOM 缓存：切会话时缓存静态 DOM，避免全量重建
// key: sessionId, value: { html, sig }
// sig 是该份 DOM 对应的会话历史指纹（条数 + 末条 messageId）：命中前与当前 state.messageHistory
// 比对，不一致视为过期直接丢弃（回退全量重建），避免把旧快照当成最新历史渲染导致「最近消息不见了」。
// 除 LRU 条数外还用总字符数 / 单条字符数 / 节点数三重护栏：
// 重会话（几十轮 + 大量工具日志）的 innerHTML 可达数 MB，缓存多份 + 切换时重建
// DOM 会让扩展渲染进程内存峰值过高，被 Chrome 判定崩溃（图标消失需重新加载）。
// 淘汰只影响性能（未命中走全量重建，该路径本就存在），不影响正确性
const sessionDOMCache = new Map();
const SESSION_DOM_CACHE_MAX = 8;
const SESSION_DOM_CACHE_MAX_TOTAL_CHARS = 8 * 1024 * 1024;
const SESSION_DOM_CACHE_MAX_ENTRY_CHARS = 3 * 1024 * 1024;
const SESSION_DOM_CACHE_MAX_NODES = 12000;
let sessionDOMCacheChars = 0;

/** 会话历史指纹（只用于判断 DOM 缓存是否仍对应当前历史，O(1) 取值） */
function historyCacheSignature(history) {
  const list = Array.isArray(history) ? history : [];
  const last = list[list.length - 1];
  const lastId = last ? (last.messageId || last.id || '') : '';
  return `${list.length}:${lastId}`;
}

/** 写入缓存（已存在视为最新；超大条目不缓存；超限淘汰最旧） */
function cacheSessionDOM(sessionId, html, sig) {
  const prev = sessionDOMCache.get(sessionId);
  if (prev !== undefined) {
    sessionDOMCacheChars -= prev.html.length;
    sessionDOMCache.delete(sessionId);
  }
  if (typeof html !== 'string' || html.length > SESSION_DOM_CACHE_MAX_ENTRY_CHARS) return;
  sessionDOMCache.set(sessionId, { html, sig: sig || '' });
  sessionDOMCacheChars += html.length;
  while (
    sessionDOMCache.size > SESSION_DOM_CACHE_MAX ||
    sessionDOMCacheChars > SESSION_DOM_CACHE_MAX_TOTAL_CHARS
  ) {
    const oldestKey = sessionDOMCache.keys().next().value;
    const oldestEntry = sessionDOMCache.get(oldestKey);
    sessionDOMCache.delete(oldestKey);
    sessionDOMCacheChars -= oldestEntry.html.length;
    if (sessionDOMCache.size === 0) break;
  }
}

/** 读取缓存（命中时刷新为最新，实现真 LRU）；历史指纹对不上（缓存过期）则丢弃并视为未命中 */
function getCachedSessionDOM(sessionId, expectedSig) {
  const entry = sessionDOMCache.get(sessionId);
  if (!entry) return undefined;
  if (!expectedSig || entry.sig !== expectedSig) {
    invalidateSessionDOM(sessionId);
    return undefined;
  }
  sessionDOMCache.delete(sessionId);
  sessionDOMCache.set(sessionId, entry);
  return entry.html;
}

/** 失效缓存（后台任务写入新消息后必须删除，避免命中旧内容） */
function invalidateSessionDOM(sessionId) {
  const entry = sessionDOMCache.get(sessionId);
  if (entry !== undefined) {
    sessionDOMCacheChars -= entry.html.length;
    sessionDOMCache.delete(sessionId);
  }
}

/** 重会话直接跳过快照：innerHTML 序列化本身会瞬间分配一份与 DOM 等量的字符串 */
function takeSessionDOMSnapshot(container) {
  if (!container) return null;
  const nodeCount = container.getElementsByTagName('*').length;
  if (nodeCount > SESSION_DOM_CACHE_MAX_NODES) return null;
  // 序列化会分配一份与 DOM 等量的字符串，而超 3MB 的条目最终必然被 cacheSessionDOM 丢弃。
  // 这里先用「textContent 长度 + 每个元素的最小标记开销」算一个必然 ≤ 真实 HTML 长度的下界：
  // 下界都超预算就直接跳过，避免白造几 MB 字符串再丢掉（真实长度在 cacheSessionDOM 里仍会复核）。
  if (estimateHtmlLowerBound(container, nodeCount) > SESSION_DOM_CACHE_MAX_ENTRY_CHARS) return null;
  return getSessionDOMSnapshot(container);
}

document.addEventListener('DOMContentLoaded', async () => {
  // 字号缩放先落地（在主题显形前应用，避免刷新时先小字号渲染再跳大）
  await initFontScale();
  // 主题优先初始化：翻转 <html data-theme>（防闪烁镜像已在模块顶层预打，此处读正式存储覆盖）
  await initTheme();
  // 主题切换时联动重渲染已渲染的 mermaid 图表（markdown 覆盖走纯 CSS 变量无需 JS）
  subscribeTheme(() => { rerenderMermaidForTheme(); });
  // 面板实例上下文镜像（窗口 id / 作用域 / 会话宿主 tab）：
  // 同步注册监听，不阻塞启动链；任务反馈随消息携带快照用于桌面通知可见性判定
  initPanelContext();
  // 启动初始化：以下四个步骤互相独立，并行执行以缩短启动耗时。
  // applyI18n/subscribe 仍严格跟随 initI18n 完成（.then），时序与原串行链一致；
  // allSettled：单个步骤失败不中断整条启动链（原实现任一失败会中断后续初始化）
  await Promise.allSettled([
    // 初始化国际化（读取语言偏好 + 跨环境同步监听）
    initI18n().then(() => {
      applyI18n();
      // 语言就绪后（重）排工具配置按钮悬停提示：状态行文案跟随语言
      updateToolsConfigIndicators();
      subscribe(() => {
        applyI18n();
        updateToolsConfigIndicators();
      });
    }),
    // 获取当前激活的 Tab ID
    getCurrentActiveTabId(),
    // 恢复持久化的 pendingCallApiSessionIds（Side Panel 重开后不丢失后台任务状态）
    restorePendingSessionsFromStorage(),
    // 恢复"任务已完成待查看"的会话标记，刷新后仍能提示用户
    restoreCompletedSessions(),
  ]);

  // 存储表格数据供工具栏按钮使用
  window.__tableBlocks = [];

  // 监听选中文本 AI 搜索消息（来自 background）
  chrome.runtime.onMessage.addListener((message) => {
    // 外部任务与定时任务同构：后台在会话里补写用户问题/结果时，已打开的会话必须重载内容
    if (message.type === 'SCHEDULED_SESSION_UPDATED' || message.type === 'EXTERNAL_TASK_SESSION_UPDATED') {
      // 定时任务在后台执行完成（可能新建了专属会话并写入消息），刷新会话标签与内容展示
      const sid = message.sessionId;
      // phase=started：本轮用户问题刚落库，任务还在跑。只刷新内容，不能标「已完成待查看」，
      // 否则任务刚起步用户就看到完成标记，点进去回答还不存在。
      const started = message.phase === 'started';
      if (sid === state.activeSessionId) {
        // 会话正在本地流式输出（用户自己的一轮，或已挂上的定时任务镜像）时绝不能重建 DOM：
        // 重载会把流式元素换成一份静态历史，正在追加的内容会写进脱离文档的节点（表现为卡住/像被取消）
        const busyHere = state.generatingSessionIds.has(sid) || state.pendingCallApiSessionIds.has(sid);
        if (!busyHere) loadChatHistory().catch(() => {});
        // phase=started：任务此刻其实还在后台跑。重载会冲掉流式元素，
        // 立刻按 callId 重新挂上镜像，会话里就和普通会话一样显示「执行中」气泡
        if (started) syncReattachForSession(sid);
      } else if (sid) {
        if (!started) markSessionCompleted(sid).catch(() => {});
        // 该会话此前被切走时可能已缓存旧 DOM，后台已写入新消息，
        // 必须失效缓存，否则切回时命中旧缓存导致看不到执行结果
        document.dispatchEvent(new CustomEvent('session-cache-invalidate', { detail: { sessionId: sid } }));
      }
      return;
    }
    if (message.type === 'CLOSE_SIDEPANEL') {
      // 来自全局快捷键 _toggle_sidepanel：关闭 Side Panel 自身。
      // Chrome 141+ 由 background 直接调 chrome.sidePanel.close()，走不到这里；
      // 这里是旧版本兜底（无 close() API），window.close() 会销毁面板实例
      logger.debug('[SidePanel] recei to  CLOSE_SIDEPANEL,closesidebar');
      try { window.close(); } catch (e) { /* 忽略 */ }
      return;
    }
    if (message.type === 'SELECTION_AI_SEARCH' && message.prompt) {
      logger.debug('[SidePanel] received selectedtext AI search:', message.selectedText?.substring(0, 50));
      if (message.selectedText) {
        setSelectedContext(message.selectedText);
      }
      triggerSelectionSearch(message.prompt, message.selectedText);
      // 清除存储的待处理搜索
      chrome.storage.session.remove('pendingSelectionSearch').catch(() => {});
    }
    if (message.type === 'FILL_SIDEPANEL_INPUT' && message.text) {
      logger.debug('[SidePanel] received follow-upfill:', message.text?.substring(0, 50));
      fillSidePanelInput(message.text);
      // 清除存储的待填充文本
      chrome.storage.session.remove('pendingFillInput').catch(() => {});
    }
    if (message.type === 'ADD_SELECTION_TO_CONVERSATION' && message.text) {
      logger.debug('[SidePanel] received add to conversation:', message.text?.substring(0, 50));
      addSelectionToConversation(message.text);
      // 清除存储的待挂载选中内容
      chrome.storage.session.remove('pendingSelectionAttach').catch(() => {});
    }
    if (message.type === 'DIRECT_SEND' && message.text) {
      logger.debug('[SidePanel] received directsend:', message.text?.substring(0, 50));
      if (message.selectedText) {
        setSelectedContext(message.selectedText);
      }
      directSend(message.text, message.selectedText || '', message.requestId || '');
      // 清除存储的待发送文本
      chrome.storage.session.remove('pendingDirectSend').catch(() => {});
    }
    if (message.type === 'AGENT_STATUS_CHANGE') {
      logger.debug('[SidePanel] recei to  Agent status change:', message.connected, message.status);
      // 直接使用消息中的 connected 值，不重新读 storage（storage 可能是过期状态）
      state.agentPlatform = { ...state.agentPlatform, connected: message.connected };
      updateAgentIndicator(state.agentPlatform);
      updateFileInputVisibility();
      // Agent 连接状态变化后，刷新工具弹窗（agent_/mcp_ 工具的可见性会变）
      refreshToolPopupIfOpen();
      // 从断开变为连接时，刷新完整平台信息
      if (message.connected) {
        refreshAgentPlatformInfo();
      }
    }
    if (message.type === 'AGENT_CONNECTION_CHANGED') {
      // 选项页配对/断开/切换时更新
      logger.debug('[SidePanel] recei to  Agent connection statuschanged:', message.connected, message.agentId);

      if (!message.connected) {
        state.agentPlatform = { connected: false };
        updateAgentIndicator(state.agentPlatform);
        updateFileInputVisibility();
        refreshToolPopupIfOpen();
        return;
      }

      // connected = true：不立即显示绿色，先验证连通性
      if (message.agentId) {
        (async () => {
          try {
            const storage = await chrome.storage.local.get(['pairedAgents', 'activeAgentId']);
            const agents = _decodeAgents(storage.pairedAgents);
            const active = agents.find(a => a.id === storage.activeAgentId && !a.disabled);

            if (!active) {
              state.agentPlatform = { connected: false };
              updateAgentIndicator(state.agentPlatform);
              updateFileInputVisibility();
              refreshToolPopupIfOpen();
              resetAndRefreshWorkspace();
              resetTerminalContext(t('terminal.agentSwitched'));
              return;
            }

            // 已配对的 Agent 有 token，优先调用认证接口获取完整信息
            if (active.token) {
              try {
                const detailResp = await fetch(`${active.url}/api/status/detail`, {
                  cache: 'no-cache',
                  headers: { 'Authorization': `Bearer ${active.token}` }
                });
                if (detailResp.ok) {
                  const data = await detailResp.json();
                  if (data.success) {
                    state.agentPlatform = {
                      platformName: data.platformName || 'Unknown',
                      platform: data.platform || 'unknown',
                      arch: data.arch || 'unknown',
                      shell: data.shell || '/bin/sh',
                      homeDir: data.homeDir || '',
                      workdir: data.workdir || '',
                      connected: true
                    };
                    // 缓存活跃代理的版本号、工作目录、用户主目录和系统信息
                    if (data.version) {
                      state.agentVersions.set(storage.activeAgentId, data.version);
                    }
                    if (data.workdir) {
                      state.agentWorkdirs.set(storage.activeAgentId, data.workdir);
                    }
                    if (data.homeDir) {
                      state.agentHomeDirs.set(storage.activeAgentId, data.homeDir);
                    }
                    const sysInfo2 = formatSystemInfo(data.platformName || data.platform, data.arch);
                    if (sysInfo2) {
                      state.agentSystemInfos.set(storage.activeAgentId, sysInfo2);
                    }
                  } else {
                    state.agentPlatform = { connected: false };
                  }
                } else {
                  state.agentPlatform = { connected: false };
                }
              } catch {
                state.agentPlatform = { connected: false };
              }
            } else {
              // 无 token 时回退到无认证接口（兼容未配对场景）
              try {
                const statusResp = await fetch(`${active.url}/api/status`, { cache: 'no-cache' });
                if (statusResp.ok) {
                  const statusData = await statusResp.json();
                  state.agentPlatform = {
                    platformName: statusData.platformName || 'Unknown',
                    platform: statusData.platform || 'unknown',
                    arch: statusData.arch || 'unknown',
                    shell: statusData.shell || '/bin/sh',
                    homeDir: statusData.homeDir || '',
                    workdir: statusData.workdir || '',
                    connected: true
                  };
                  // 缓存活跃代理的版本号和系统信息
                  if (statusData.version) {
                    state.agentVersions.set(storage.activeAgentId, statusData.version);
                  }
                  const sysInfo3 = formatSystemInfo(statusData.platformName || statusData.platform, statusData.arch);
                  if (sysInfo3) {
                    state.agentSystemInfos.set(storage.activeAgentId, sysInfo3);
                  }
                } else {
                  state.agentPlatform = { connected: false };
                }
              } catch {
                state.agentPlatform = { connected: false };
              }
            }
          } catch {
            state.agentPlatform = { connected: false };
          }
          updateAgentIndicator(state.agentPlatform);
          updateFileInputVisibility();
          refreshToolPopupIfOpen();
          // 代理切换后重置并刷新工作目录
          resetAndRefreshWorkspace();
          resetTerminalContext(t('terminal.agentSwitched'));
        })();
      }
    }
    if (message.type === 'SCREENSHOT_RESULT' && message.dataUrl) {
      logger.debug('[SidePanel] received pageshortcutscreenshotresult:', message.mode);
      handlePageScreenshotResult(message.dataUrl, message.mode, message.rect);
    }
  });

  /**
   * 该 tab 上是否启用了侧边栏（tab-specific 模式下未启用的 tab 上面板不可见）
   * 宽容判断：per-tab 查询返回的是「覆盖值」还是「合并后的值」两种语义都能正确工作
   */
  async function isPanelEnabledForTab(tabId) {
    try {
      const tabOpts = await chrome.sidePanel.getOptions({ tabId });
      if (typeof tabOpts?.enabled === 'boolean') return tabOpts.enabled;
      const globalOpts = await chrome.sidePanel.getOptions({});
      return globalOpts?.enabled !== false;
    } catch {
      // 查询失败（如旧版本无该 API）时按可见处理，保持原有的跟随行为
      return true;
    }
  }

  // 监听 Tab 切换事件,更新当前 Tab ID
  // 注：tab-specific 模式下面板的「隐藏／恢复」由 Chrome 原生的 per-tab 启用决定
  // （切到未启用 tab 时隐藏，切回已启用 tab 时自动重现），
  // 面板页不能 window.close()，否则会销毁实例导致切回时无法自动重现
  chrome.tabs.onActivated.addListener(async (activeInfo) => {
    logger.debug('[SidePanel] Tab switch, new Tab ID:', activeInfo.tabId);
    // 独立窗口自身也是浏览器里的一个 tab（扩展页）：它被激活（弹窗创建/切回弹窗）时
    // 不能把 currentTabId 指到它，否则工具调用/截图会去操作扩展页并激活该窗口，
    // 表现为任务执行中独立窗口突然跳到系统最前。
    const activatedTab = await chrome.tabs.get(activeInfo.tabId).catch(() => null);
    if (activatedTab && isExtensionPageUrl(activatedTab.url)) {
      logger.debug('[SidePanel] ignore own extension tab activation:', activeInfo.tabId);
      return;
    }
    // tab-specific 模式下面板只对已启用的 tab 可见：切到未启用的 tab 时面板是隐藏的，
    // 此时不能把 currentTabId 跟过去，否则工具调用/截图/定时任务会作用到
    // 「用户在看、但面板不在其上」的 tab
    if (!await isPanelEnabledForTab(activeInfo.tabId)) {
      logger.debug('[SidePanel] Tab 无侧边栏，保持 currentTabId:', state.currentTabId);
      return;
    }
    state.currentTabId = activeInfo.tabId;
  });

  chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
    if (changeInfo.status === 'complete' && state.currentTabId === tabId) {
      logger.debug('[SidePanel] current Tab page update:', changeInfo);
    }
  });

  // 初始化 marked
  if (typeof marked !== 'undefined') {
    marked.setOptions({
      breaks: true,
      gfm: true
    });
    logger.debug('[SidePanel] Marked library loaded');
  }

  // mermaid 已改为按需懒加载（见 libs-loader.js），首次渲染图表时自动加载并初始化

  const userInput = document.getElementById('userInput');
  const sendBtn = document.getElementById('sendBtn');
  const exportChatBtn = document.getElementById('exportChatBtn');
  const chatContainerEl = document.getElementById('chatContainer');

  // ==================== 温度设置初始化 ====================
  const tempDisplay = document.getElementById('tempDisplay');
  const tempDropdown = document.getElementById('tempDropdown');
  const tempPresetList = document.getElementById('tempPresetList');
  const tempSlider = document.getElementById('tempSlider');
  const tempNumberInput = document.getElementById('tempNumberInput');

  // 推理强度三档（仅支持 reasoning_effort 的模型展示）
  const reasoningSegments = document.getElementById('reasoningSegments');
  if (reasoningSegments) {
    reasoningSegments.addEventListener('click', (e) => {
      const btn = e.target.closest('.reasoning-seg');
      if (!btn) return;
      e.stopPropagation();   // 保持浮层打开，与温度滑杆一致
      state.reasoningEffort = btn.dataset.level;
      // 同步刷新档位高亮与模型名后缀展示
      updateModelParamPanels();
      // 与温度同归属：默认助手写全局，自定义助手写自身配置；当前会话由 saveCurrentSession 落盘
      saveReasoningEffortToAgentOrGlobal(state.reasoningEffort);
    });
  }

  // 调整输入框高度（滚动时不调整）
  function adjustInputHeight() {
    if (!userInput || state.isScrolling) return;
    userInput.style.height = 'auto';
    const scrollH = userInput.scrollHeight;
    // 单行内容时移除 inline height，让 CSS min-height 统一处理，避免中英文 scrollHeight 差异导致抖动
    if (scrollH <= 50) {
      userInput.style.height = '';
    } else {
      userInput.style.height = Math.min(scrollH, 100) + 'px';
    }
    // 同步更新下拉弹出框定位
    updateDropdownPosition();
  }

  // 加载保存的温度设置（仅默认 Agent 使用全局存储值，自定义 Agent 由 loadChatHistory 设置）
  chrome.storage.local.get(['temperature', 'topP', 'selectedTempIndex', 'reasoningEffort'], (result) => {
    if (!state.activeAgentId || state.activeAgentId === 'default') {
      if (result.temperature !== undefined) state.temperature = result.temperature;
      if (result.topP !== undefined) state.topP = result.topP;
      if (result.selectedTempIndex !== undefined) state.selectedTempIndex = result.selectedTempIndex;
      if (result.reasoningEffort !== undefined) state.reasoningEffort = result.reasoningEffort;
    }

    updateTempUI();
    updateModelParamPanels();
  });

  // 更新温度UI显示
  function updateTempUI() {
    if (tempSlider) tempSlider.value = state.temperature;
    if (tempNumberInput) tempNumberInput.value = state.temperature.toFixed(2);
    updateTempIconValue();

    renderTempPresets();
  }

  // 根据当前温度找到最匹配的预设档位
  function getClosestTempPreset() {
    let closestIndex = 0;
    let minDiff = Math.abs(PRESET_MODES[0].temp - state.temperature);
    for (let i = 1; i < PRESET_MODES.length; i++) {
      const diff = Math.abs(PRESET_MODES[i].temp - state.temperature);
      if (diff < minDiff) {
        minDiff = diff;
        closestIndex = i;
      }
    }
    return closestIndex;
  }

  // 渲染温度预设列表
  function renderTempPresets() {
    const selectedIndex = getClosestTempPreset();
    tempPresetList.innerHTML = PRESET_MODES.map((mode, index) => `
      <div class="temp-preset-item ${index === selectedIndex ? 'selected' : ''}" data-index="${index}">
        <div class="temp-preset-radio"></div>
        <div class="temp-preset-info">
          <div class="temp-preset-name">${t(mode.labelKey)}</div>
          <div class="temp-preset-desc" title="${t(mode.tipKey)}">${t(mode.tipKey)}</div>
        </div>
        <div class="temp-preset-value">${mode.temp.toFixed(2)}</div>
      </div>
    `).join('');

    tempPresetList.querySelectorAll('.temp-preset-item').forEach(item => {
      item.addEventListener('click', (e) => {
        e.stopPropagation();
        const index = parseInt(item.dataset.index);
        selectTempPreset(index);
      });
    });
  }

  // 选择温度档位
  function selectTempPreset(index) {
    const mode = PRESET_MODES[index];
    if (!mode) return;

    state.selectedTempIndex = index;
    state.temperature = mode.temp;

    updateTempUI();

    saveTempToAgentOrGlobal(state.temperature, state.topP, state.selectedTempIndex);
  }

  // 温度滑块事件
  tempSlider.addEventListener('input', (e) => {
    e.stopPropagation();
    let val = parseFloat(e.target.value);
    if (isNaN(val)) val = 0;
    val = Math.max(0, Math.min(1, val));
    state.temperature = val;
    tempNumberInput.value = val.toFixed(2);
    updateTempIconValue();

    renderTempPresets();

    saveTempToAgentOrGlobal(state.temperature, state.topP, getClosestTempPreset());
  });

  // 温度数字输入事件
  tempNumberInput.addEventListener('change', (e) => {
    e.stopPropagation();
    let val = parseFloat(e.target.value);
    if (isNaN(val)) val = 0;
    val = Math.max(0, Math.min(1, val));
    state.temperature = val;
    tempSlider.value = val;
    tempNumberInput.value = val.toFixed(2);
    updateTempIconValue();

    renderTempPresets();

    saveTempToAgentOrGlobal(state.temperature, state.topP, getClosestTempPreset());
  });

  // 温度选择器点击事件
  if (tempDisplay && tempDropdown) {
    tempDisplay.addEventListener('click', (e) => {
      e.stopPropagation();
      tempDropdown.classList.toggle('show');
    });

    document.addEventListener('click', (e) => {
      const tempSelector = document.querySelector('.temp-selector');
      if (tempSelector && !tempSelector.contains(e.target)) {
        tempDropdown.classList.remove('show');
      }
    });
  }

  // ==================== 划词问答相关 ====================

  // 事件绑在 document 而不是 #chatContainer：AI 回答全屏阅读会把消息节点迁出
  // #chatContainer，绑容器时全屏里 mouseup 根本不会派发到此处；作用域由
  // isInSelectionScope 收口，输入框等容器外的选区依旧不会弹菜单。
  document.addEventListener('mousedown', (e) => {
    if (!isInSelectionScope(e.target)) return;
    state.lastMouseX = e.clientX;
    state.lastMouseY = e.clientY;
  });

  document.addEventListener('mouseup', (e) => {
    if (!isInSelectionScope(e.target)) return;
    state.lastMouseX = e.clientX;
    state.lastMouseY = e.clientY;

    setTimeout(() => {
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed && selection.toString().trim()) {
        const selectedText = selection.toString().trim();
        if (isInSelectionScope(selection.anchorNode)) {
          state.lastSelectedText = selectedText;
          state.currentSelectionRange = selection.getRangeAt(0).cloneRange();

          setSelectedContext(selectedText);

          showFloatingMenu(selection, selectedText, state.lastMouseX, state.lastMouseY);
        }
      } else {
        if (!isInSelectionScope(selection.anchorNode)) {
          state.lastSelectedText = '';
          state.currentSelectionRange = null;
          window.hideFloatingMenu();
        }
      }
    }, 50);
  });

  // 定时检查页面选中内容（仅在 enableSelectionQuery 开启时生效）
  let pageLastSelectedText = '';
  let selectionCheckInterval = null;

  async function performSelectionCheck() {
    try {
      const tabs = await new Promise((resolve) => {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => resolve(tabs));
      });
      if (tabs && tabs.length > 0) {
        const response = await new Promise((resolve) => {
          chrome.tabs.sendMessage(tabs[0].id, { action: 'getSelectedText' }, (res) => {
            if (chrome.runtime.lastError) {
              console.debug('[SidePanel] content script not loaded or unreachable:', chrome.runtime.lastError.message);
              resolve(null);
            } else {
              resolve(res);
            }
          });
        });

        if (!response) {
          return;
        }

        const selectedText = response?.text || '';

        if (selectedText && selectedText.trim()) {
          if (selectedText !== pageLastSelectedText) {
            pageLastSelectedText = selectedText;
            setSelectedContext(selectedText.trim());
          }
        } else {
          pageLastSelectedText = '';
        }
      }
    } catch (e) {
    }
  }

  function refreshSelectionInterval() {
    if (selectionCheckInterval) {
      clearInterval(selectionCheckInterval);
      selectionCheckInterval = null;
    }
    if (state.enableSelectionQuery) {
      selectionCheckInterval = setInterval(performSelectionCheck, 500);
    }
  }

  // 初始启动
  refreshSelectionInterval();

  // 监听配置变化：enableSelectionQuery 改变时动态启停轮询
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && 'enableSelectionQuery' in changes) {
      state.enableSelectionQuery = changes.enableSelectionQuery.newValue;
      // 同步 checkbox UI
      const checkbox = document.getElementById('enableSelectionQueryBtn');
      if (checkbox) checkbox.checked = state.enableSelectionQuery;
      syncSelectionDisableVisibility();
      refreshSelectionInterval();
    }
  });

  // 厂商配置：确保迁移就绪（同步扁平键），并初始化模型设置弹窗顶部的厂商切换器
  await ensureProfilesMigrated();
  initProviderSelector();

  // 加载保存的模型选择和自定义模型
  chrome.storage.local.get(['modelName', 'customModels', 'customPrompts', 'systemPrompt', 'inputHistory', 'agentPlatform', 'enableImageInput', 'imageModelName', 'imageApiBase', 'imageApiKey', 'enableFileInput'], (result) => {
    const savedModelName = result.modelName;
    if (savedModelName) {
      state.currentModel = savedModelName;
    }
    // 自定义指令为空时，按界面语言初始化 3 个默认指令（翻译 / 解释 / 总结）
    const storedPrompts = Array.isArray(result.customPrompts) ? result.customPrompts : [];
    if (storedPrompts.length === 0) {
      state.customPrompts = getDefaultPrompts(getLanguage());
      chrome.storage.local.set({ customPrompts: state.customPrompts });
    } else {
      state.customPrompts = storedPrompts;
    }
    state.systemPrompt = result.systemPrompt || '';
    state.inputHistory = result.inputHistory || [];
    if (result.agentPlatform) {
      state.agentPlatform = result.agentPlatform;
    }
    updateAgentIndicator(state.agentPlatform);
    // 触发一次实时代理健康检查，同时主动验证活跃代理连通性
    chrome.runtime.sendMessage({ type: 'TRIGGER_AGENT_HEALTH_CHECK' }).catch(() => {});
    verifyActiveAgentConnectivity();
    // 图片识别配置
    state.enableImageInput = result.enableImageInput || false;
    state.imageModelName = result.imageModelName || '';
    state.imageApiBase = result.imageApiBase || '';
    state.imageApiKey = decodeSecret(result.imageApiKey) || '';
    // 文件上传配置
    state.enableFileInput = true;
    updateImagePreviewVisibility();
    updateFileInputVisibility();
    addPromptManageButton();

    loadCustomModelsToDropdown(result.customModels, () => {
      if (savedModelName) {
        updateModelSelection(savedModelName);
      }
    });
  });

  /**
   * 切换厂商后同步当前模型：读取新激活配置的选中模型，更新界面选中态；
   * 自定义助手还需把该模型写回其绑定配置，保持会话重启后一致
   */
  async function syncModelAfterProviderSwitch() {
    try {
      const result = await chrome.storage.local.get(['modelName', 'activeProfileId']);
      const newModelName = result.modelName;
      if (!newModelName) return;
      const isDefaultAgent = !state.activeAgentId || state.activeAgentId === 'default';
      state.currentModel = newModelName;
      updateModelSelection(newModelName);
      updateContextIndicator();
      if (!isDefaultAgent) {
        const { updateAgent } = await import('./agent-store.js');
        const activeProfileId = result.activeProfileId || '';
        await updateAgent(state.activeAgentId, activeProfileId
          ? { model: newModelName, providerProfileId: activeProfileId }
          : { model: newModelName });
      }
    } catch (err) {
      logger.debug('[SidePanel] sync model after provider switch failed:', err && err.message);
    }
  }

  // 监听 storage 变化以更新自定义模型列表和模型选中状态
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local') {
      // 模型列表变化（增删/切换厂商）：全量重建后恢复选中标记
      if (changes.customModels) {
        loadCustomModelsToDropdown(changes.customModels.newValue || [], () => {
          updateModelSelection(state.currentModel);
        });
      }
      if (changes.modelName && !changes.activeProfileId) {
        const newModelName = changes.modelName.newValue;
        // 仅默认助手跟随全局模型名；自定义助手使用自己的模型，避免切厂商时被覆盖
        if (newModelName && (!state.activeAgentId || state.activeAgentId === 'default')) {
          state.currentModel = newModelName;
          updateModelSelection(newModelName);
        }
      }
      // 切换厂商（同一次写入带 activeProfileId）：选中模型联动到新配置的模型，
      // 自定义助手也跟随，并同步回其绑定模型，避免界面与请求仍用旧厂商的模型名
      if (changes.activeProfileId) {
        syncModelAfterProviderSwitch();
      }
      if (changes.enableImageInput) {
        state.enableImageInput = changes.enableImageInput.newValue;
        updateImagePreviewVisibility();
      }
      if (changes.enableFileInput) {
        state.enableFileInput = changes.enableFileInput.newValue;
        updateFileInputVisibility();
      }
      if (changes.enableExecutionLog) {
        state.chatConfig.enableExecutionLog = changes.enableExecutionLog.newValue;
      }
      if (changes.executionEvidenceEnabled) {
        state.chatConfig.executionEvidenceEnabled = changes.executionEvidenceEnabled.newValue !== false;
        // 证据附录影响历史 token 估算，切换后刷新上下文占用指示器
        updateContextIndicator();
      }
      if (changes.showMessageTimestamp) {
        const visible = changes.showMessageTimestamp.newValue !== false;
        state.chatConfig.showMessageTimestamp = visible;
        setMessageTimestampVisible(visible);
      }
      if (changes.systemPrompt) {
        state.systemPrompt = changes.systemPrompt.newValue || '';
      }
      if (changes.imageModelName) {
        state.imageModelName = changes.imageModelName.newValue || '';
      }
      if (changes.imageApiBase) {
        state.imageApiBase = changes.imageApiBase.newValue || '';
      }
      if (changes.imageApiKey) {
        // 存储态为 enc: 混淆，须与初始化（L2265）一致解码为明文；
        // 否则用户改过图片 Key 后，state.imageApiKey 变密文 → 视觉模型 Bearer 头携带 enc: 串 401
        state.imageApiKey = decodeSecret(changes.imageApiKey.newValue) || '';
      }
    }
  });

  // 推荐追问须在历史加载前初始化，才能接住 chat-history-rendered 恢复已持久化的追问
  initFollowupSuggestions();

  // 加载保存的对话历史（必须 await：后续 pending 任务恢复依赖 activeSessionId 就绪，
  // 否则 sendMessage/saveCurrentSession 在会话未加载时会静默失败，刷新即丢消息）
  await loadChatHistory();
  // 会话（activeSessionId）就绪后再渲染排队条：否则首次加载会读到空会话而整条隐藏
  await refreshQueueUI();

  // 一次性读取所有待处理任务（合并 3 次 session.get 为 1 次，减少 IPC 开销）
  const pendingTasks = await chrome.storage.session.get([
    'pendingSelectionSearch', 'pendingFillInput', 'pendingDirectSend', 'pendingSelectionAttach'
  ]);
  const keysToRemove = [];

  // 检查是否有待处理的选中文本搜索（Side Panel 刚打开时）
  if (pendingTasks.pendingSelectionSearch && pendingTasks.pendingSelectionSearch.selectedText) {
    const { prompt, selectedText } = pendingTasks.pendingSelectionSearch;
    logger.debug('[SidePanel] pending selected textsearch:', selectedText?.substring(0, 50));
    setSelectedContext(selectedText);
    setTimeout(() => {
      triggerSelectionSearch(prompt, selectedText);
    }, 500);
    keysToRemove.push('pendingSelectionSearch');
  }

  // 检查是否有待填充的追问文本（Side Panel 刚打开时）
  if (pendingTasks.pendingFillInput && pendingTasks.pendingFillInput.text) {
    const { text } = pendingTasks.pendingFillInput;
    logger.debug('[SidePanel] pending fill trackasktext:', text?.substring(0, 50));
    setTimeout(() => {
      fillSidePanelInput(text);
    }, 500);
    keysToRemove.push('pendingFillInput');
  }

  // 检查是否有待挂到对话的选中内容（Side Panel 刚打开时）
  if (pendingTasks.pendingSelectionAttach && pendingTasks.pendingSelectionAttach.text) {
    const { text } = pendingTasks.pendingSelectionAttach;
    logger.debug('[SidePanel] pending selection attach:', text?.substring(0, 50));
    setTimeout(() => {
      addSelectionToConversation(text);
    }, 500);
    keysToRemove.push('pendingSelectionAttach');
  }

  // 检查是否有待直接发送的文本（Side Panel 刚打开时）
  if (pendingTasks.pendingDirectSend && pendingTasks.pendingDirectSend.text) {
    const { text, selectedText, requestId } = pendingTasks.pendingDirectSend;
    logger.debug('[SidePanel] pending directsend text:', text?.substring(0, 50));
    if (selectedText) {
      setSelectedContext(selectedText);
    }
    setTimeout(() => {
      directSend(text, selectedText || '', requestId || '');
    }, 500);
    keysToRemove.push('pendingDirectSend');
  }

  // 批量清除已处理的待办任务
  if (keysToRemove.length > 0) {
    await chrome.storage.session.remove(keysToRemove);
  }

  // 自动聚焦输入框
  const userInputEl = document.getElementById('userInput');
  if (userInputEl) userInputEl.focus();

  // 监听会话切换事件（由 session-manager-ui.js 触发）
  document.addEventListener('session-switched', (e) => {
    const { sessionId, previousSessionId, previousMessageHistory } = e.detail || {};
    const chatContainerEl = document.getElementById('chatContainer');
    const userInput = document.getElementById('userInput');
    if (!chatContainerEl) return;

    // 切换会话时停止当前朗读：原消息节点会被缓存替换脱离文档，继续播报既无法操作也易残留播放态。
    // 只清主会话里的朗读，自定义问答窗口各自独立，不应被会话切换打断
    stopSpeechWithin(chatContainerEl);

    // 缓存离开的会话 DOM：此时 chatContainerEl 里还是离开会话的 DOM，判定与抓取都必须基于它。
    // 1) 有流式任务不缓存（流式元素已被 detach，缓存不完整）
    // 2) 有 resumable 恢复卡片不缓存（避免缓存里留下没有按钮的恢复卡片）
    //    注意不能读 state.messageHistory：它在 switchToSession 之后已经是目标会话的历史了
    // 3) 历史指纹取切换前传入的 previousMessageHistory；拿不到就一律放弃缓存走全量重建
    // 任何「跳过写入」的分支都必须清掉旧条目：停留期间 DOM 是原地增长的，旧缓存必然落后于当前 DOM
    if (previousSessionId) {
      const hasResumable = !!chatContainerEl.querySelector(
        '.resume-task-btn, .message[data-resumable]:not([data-resumable="false"])'
      ) || (Array.isArray(previousMessageHistory) && previousMessageHistory.some((msg) => msg && msg.resumable));
      const skipCache = state.pendingCallApiSessionIds.has(previousSessionId)
        || hasResumable
        || !Array.isArray(previousMessageHistory);
      if (!skipCache) {
        const prevSig = historyCacheSignature(previousMessageHistory);
        const _prevDomSnap = takeSessionDOMSnapshot(chatContainerEl);
        if (_prevDomSnap && prevSig) cacheSessionDOM(previousSessionId, _prevDomSnap, prevSig);
        else invalidateSessionDOM(previousSessionId);
      } else {
        invalidateSessionDOM(previousSessionId);
      }
    }

    // 如果图片已被上一会话消费（预览栏已隐藏），切换会话时清空图片附件
    const previewBar = document.getElementById('imagePreviewBar');
    if (state.attachedImages.length > 0 && previewBar && previewBar.style.display === 'none') {
      state.attachedImages = [];
    }

    // 清理旧会话的 executionLogListener，防止 listener 累积
    if (state.executionLogListener) {
      chrome.runtime.onMessage.removeListener(state.executionLogListener);
      state.executionLogListener = null;
    }

    // 根据目标会话的生成状态更新按钮（停止模式或发送模式）
    updateSendBtnState();
    if (userInput) userInput.focus();

    const hasPendingTask = state.pendingCallApiSessionIds.has(sessionId) && !!state.pendingCancelApi;
    // reattach 镜像没有 cancelApi 闭包（pendingCancelApi 为空），但同样在跑：
    // 只要 pendingCallApiSessionIds 里有它就不能拿缓存顶替实时历史
    const hasRunningTask = state.pendingCallApiSessionIds.has(sessionId);
    const hasMessages = state.messageHistory && state.messageHistory.length > 0;
    const expectedSig = historyCacheSignature(state.messageHistory);
    const cachedHTML = getCachedSessionDOM(sessionId, expectedSig);

    // 缓存命中：无运行中任务、消息指纹与缓存一致且有消息 → 直接从缓存恢复（跳过全量 DOM 重建）
    if (cachedHTML && !hasRunningTask && hasMessages) {
      chatContainerEl.innerHTML = cachedHTML;
      rebindAllMessages(chatContainerEl);
      renderMermaidCharts();
      addCodeCopyButtons();

      // 恢复滚动位置（收藏定位时跳过，由 navigateToBookmark 自行处理）
      if (!e.detail?.skipScrollRestore) {
        setTimeout(() => {
          restoreChatScroll(sessionId).then(() => {
            import('./chat-streaming.js')
              .then(({ updateScrollButtonState }) => updateScrollButtonState())
              .catch(() => {});
          });
        }, 150);
      }
      // 检查被遗弃的 checkpoint
      _checkForAbandonedCheckpoint();
      return;
    }

    // 缓存未命中或不可用：走全量重建路径
    chatContainerEl.innerHTML = '';

    if (!hasMessages) {
      const welcomeDiv = document.createElement('div');
      welcomeDiv.className = 'welcome-message';
      welcomeDiv.innerHTML = `
        <div class="icon-wrapper">
          <div class="icon">💬</div>
        </div>
        <h2>${t('sidePanel.welcomeTitle')}</h2>
        <p>${t('sidePanel.welcomeSubtitle')}</p>
      `;
      chatContainerEl.appendChild(welcomeDiv);
    } else {
      state.messageHistory.forEach(msg => {
        if (msg.htmlContent) {
          // 批量路径：这里只解析 + 追加，逐条修复与事件绑定由循环结束后的
          // finalizeRestoredHistory 统一收口一次（长会话下避免 N 次 querySelectorAll/绑定）
          restoreMessageFromHtmlLite(msg.htmlContent, msg.messageId, msg);
        } else {
          // resumable 必须透传：非流式（无 htmlContent）的软着陆/中断消息重建时
          // 写死 false 会把「继续执行」入口整条丢掉（预算软着陆在非流式下必然命中）
          const turnMeta = (msg.usedAgent || msg.usedModel) ? {
            usedAgent: msg.usedAgent,
            usedModel: msg.usedModel,
            usedProvider: msg.usedProvider || '',
            usedProviderId: msg.usedProviderId || '',
          } : null;
          addMessage(msg.role, msg.content, false, msg.executionLog || [], msg.reflectionScore, msg.wasRevised, null, msg.messageId, [], msg.resumable || false, msg.timestamp ?? null, turnMeta);
        }
      });
      // 统一收口：容器级修复 + 一次性重绑（与 sessionDOMCache 命中路径同一套实现）
      finalizeRestoredHistory(chatContainerEl);
      renderMermaidCharts();
      addCodeCopyButtons();

      // 初次构建后缓存当前会话 DOM（带当前历史指纹）；拿不到快照时清掉可能残留的旧条目
      const isStreamingSession = state.pendingCallApiSessionIds.has(sessionId);
      if (!isStreamingSession) {
        const _curDomSnap = takeSessionDOMSnapshot(chatContainerEl);
        if (_curDomSnap) cacheSessionDOM(sessionId, _curDomSnap, expectedSig);
        else invalidateSessionDOM(sessionId);
      } else {
        invalidateSessionDOM(sessionId);
      }

      // 检查被遗弃的 checkpoint（页面关闭/刷新导致任务中断）
      _checkForAbandonedCheckpoint();
    }

    // 如果切回的会话有正在执行的后台流式任务，重建流式元素以恢复实时输出
    logger.debug('[SidePanel] session-switched: pendingTask?', hasPendingTask, 'pendingSessionIds:', [...state.pendingCallApiSessionIds], 'activeSessionId:', sessionId, 'hasCancelApi:', !!state.pendingCancelApi);
    if (hasPendingTask) {
      logger.debug('[SidePanel] switch back tobackground task session,rebuildstreamingoutput element');
      reconnectStreamingElement(sessionId);
    }
    // 面板重启后的新实例没有旧流式元素：向后台对齐一次，把运行中的任务 reattach 进来
    // （后台可能刚换了新 callId —— 自动续跑每次都新建，旧监听对不上）
    syncReattachForSession(sessionId);

    // 恢复该会话的滚动位置（收藏定位时跳过，由 navigateToBookmark 自行处理）
    if (!e.detail?.skipScrollRestore) {
      setTimeout(async () => {
        await restoreChatScroll(sessionId);
        // 恢复滚动位置后更新"滚动到底部"按钮状态
        const { updateScrollButtonState } = await import('./chat-streaming.js');
        updateScrollButtonState();
      }, 150);
    }
  });

  // 监听后台流式任务完成事件，清除对应会话的 DOM 缓存
  document.addEventListener('session-cache-invalidate', (e) => {
    const { sessionId } = e.detail || {};
    if (sessionId) {
      invalidateSessionDOM(sessionId);
    }
  });

  // 模型选项点击事件（现在在tempDropdown内）
  document.querySelectorAll('.model-option').forEach(option => {
    option.addEventListener('click', (e) => {
      e.stopPropagation();
      const value = option.dataset.value;
      state.currentModel = value;
      updateModelSelection(value);
      saveModelToAgentOrGlobal(value);
      // 切换模型会改变上下文窗口，立即重算占用指示器
      updateContextIndicator();
    });
  });

  // 监听 Agent 切换后模型/温度变化，更新 UI
  document.addEventListener('agent-model-changed', () => {
    // updateModelSelection 内部会按模型能力重排「温度 / 推理强度」面板
    updateModelSelection(state.currentModel);
    updateTempUI();
  });

  // 点击其他地方关闭下拉框和浮动菜单
  document.addEventListener('click', (e) => {
    const promptDropdown = document.getElementById('promptDropdown');
    const promptSelector = document.getElementById('promptSelector');
    const agentAtSelector = document.getElementById('agentAtSelector');
    const selectionFloatingMenu = document.getElementById('selectionFloatingMenu');

    if (!promptSelector.contains(e.target)) {
      promptDropdown.classList.remove('show');
      hidePromptSelector();
    }

    if (agentAtSelector && !agentAtSelector.contains(e.target)) {
      hideAgentAtSelector();
    }

    const fileAtSelector = document.getElementById('fileAtSelector');
    if (fileAtSelector && !fileAtSelector.contains(e.target)) {
      hideFileAtSelector();
    }
    
    if (selectionFloatingMenu && !selectionFloatingMenu.contains(e.target)) {
      const selection = window.getSelection();
      const isClickInScope = isInSelectionScope(e.target);
      const isSelectionInScope = selection && !selection.isCollapsed && isInSelectionScope(selection.anchorNode);
      
      if (!isClickInScope || !isSelectionInScope) {
        window.hideFloatingMenu();
      }
    }
  });

  // 发送/停止/入队 三态共用一颗主按钮：
  //   空闲            → 发送
  //   生成中 + 无草稿 → 停止（现有行为不变）
  //   生成中 + 有草稿 → 加入队列（停止入口交给左侧伴随按钮，绝不丢失停止能力）
  const SEND_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M12 4l-1.41 1.41L16.17 11H4v2h12.17l-5.58 5.59L12 20l8-8-8-8z"/></svg>';
  const STOP_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect></svg>';
  const QUEUE_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h11"/><path d="M3 12h11"/><path d="M3 18h7"/><path d="M17.5 10v8"/><path d="M14.5 15.5L17.5 18.5l3-3"/></svg>';
  const stopCompanionBtn = document.getElementById('stopCompanionBtn');

  /** 第三态：生成中 + 输入框有草稿或挂了附件/上下文 -> 主按钮的语义是「加入队列」（单一真相源） */
  function isQueueMode() {
    const hasDraft = !!(userInput && userInput.value && userInput.value.trim()) || currentInputHasContext();
    return state.isGenerating && hasDraft;
  }

  // 入队模式（消息粒度）：插队 / 顺序。只在队列态出现，切换后一直保留，
  // 连续发多条同类消息时不用每条都点一次。
  const queueModePill = document.getElementById('queueModePill');

  function renderQueueModePill() {
    if (!queueModePill) return;
    const visible = isQueueMode();
    queueModePill.style.display = visible ? '' : 'none';
    if (!visible) return;
    const interject = state.queueDefaultInterject !== false;
    queueModePill.textContent = interject ? t('queue.modeInterject') : t('queue.modeSequential');
    queueModePill.classList.toggle('seq', !interject);
    queueModePill.title = interject ? t('queue.modeInterjectTitle') : t('queue.modeSequentialTitle');
  }

  queueModePill?.addEventListener('click', (e) => {
    e.preventDefault();
    state.queueDefaultInterject = !(state.queueDefaultInterject !== false);
    renderQueueModePill();
    // 切模式不该把焦点从输入框抢走：用户往往正在连着打字
    userInput?.focus();
  });

  function updateSendBtnState() {
    const hasDraft = !!(userInput && userInput.value && userInput.value.trim());
    const generating = state.isGenerating;
    const queueMode = isQueueMode();
    renderQueueModePill();

    sendBtn.classList.toggle('queue-mode', queueMode);
    sendBtn.classList.toggle('stop-mode', generating && !queueMode);
    if (queueMode) {
      sendBtn.innerHTML = QUEUE_ICON;
      sendBtn.title = t('queue.enqueueBtn');
    } else if (generating) {
      sendBtn.innerHTML = STOP_ICON;
      sendBtn.title = t('sidePanel.sendBtnStop');
    } else {
      sendBtn.innerHTML = SEND_ICON;
      sendBtn.title = t('sidePanel.sendBtnSend');
    }
    sendBtn.disabled = false;
    sendBtn.style.opacity = '';
    sendBtn.style.cursor = '';

    if (stopCompanionBtn) {
      // 仅在第三态出现；出现时它就是唯一的停止入口，必须保持可点
      stopCompanionBtn.style.display = queueMode ? '' : 'none';
      stopCompanionBtn.disabled = false;
      stopCompanionBtn.style.opacity = '';
      stopCompanionBtn.style.cursor = '';
    }
  }

  // 发送/停止/入队按钮点击事件
  sendBtn.addEventListener('click', () => {
    if (!state.isGenerating) {
      sendMessage();
      return;
    }
    if (isQueueMode()) {
      // 生成中带内容（文字或附件/上下文）：入队，内容不再被静默吞掉
      void enqueueFromInput({ interject: state.queueDefaultInterject !== false });
    } else {
      cancelStreamingTask(sendBtn);
    }
  });

  // 第三态下的伴随停止按钮
  stopCompanionBtn?.addEventListener('click', () => cancelStreamingTask(stopCompanionBtn));

  // ==================== 停止并发送（队列不等当前任务跑完） ====================
  /**
   * 放弃当前这一轮，立刻让队列开跑。
   * 与普通“停止”的唯一区别：队列不被暂停 —— 否则用户刚下的决心会被
   * cancelStreamingTask 广播的 task-stop-requested 当场作废。
   * @param {HTMLElement} [btn] 传给 cancelStreamingTask 的按钮（它需要设 disabled）
   * @returns {boolean} 是否真的发起了
   */
  function stopTaskAndRunQueue(btn) {
    if (!state.isGenerating) return false;
    const sid = state.activeSessionId;
    if (!sid) return false;
    // 队列里没有待执行的条目：牺牲当前进度毫无收益，直接说清楚
    if (!hasQueuedItems(sid)) {
      showToast(t('queue.stopAndSendEmpty'), 'warning', 3000);
      return false;
    }
    markStopAndSend(sid);
    // 第三态下主按钮是“加入队列”，把 disabled/变灰打在它身上会让人以为入队坏了；
    // 有伴随停止按钮时优先用它
    const visibleCompanion = stopCompanionBtn && stopCompanionBtn.style.display !== 'none';
    const started = cancelStreamingTask(visibleCompanion ? stopCompanionBtn : (btn || sendBtn));
    if (!started) {
      // 停止请求没能发出去（按钮已在停止中，例如用户刚点过一次停止）：
      // 此时「任务停下」已经在途，只需把用户意图（让队列接上）当场兑现。
      // 不留「下一次停止是停止并发送」的脏标记——它会污染下一次普通停止。
      void runQueueNow(sid);
      return true;
    }
    showToast(t('queue.stopAndSendStarted'), 'success', 2500);
    return true;
  }

  // 入口一：停止按钮上的右键 / 长按（主按钮停止态 + 第三态的伴随停止按钮）
  const STOP_AND_SEND_LONG_PRESS_MS = 600;
  function bindStopAndSendTrigger(btn, { isPrimarySend = false } = {}) {
    if (!btn) return;
    // 第三态下主按钮是「加入队列」，长按/右键不能再是「停止并发送」：
    // 用户此刻的意图是入队，放弃当前任务必须由伴随停止按钮承担
    const blockedByQueueMode = () => isPrimarySend && isQueueMode();
    btn.addEventListener('contextmenu', (e) => {
      // 没在跑 / 队列空时保留浏览器原生菜单，不抢右键
      if (blockedByQueueMode()) return;
      if (!state.isGenerating || !hasQueuedItems(state.activeSessionId)) return;
      e.preventDefault();
      stopTaskAndRunQueue(btn);
    });
    let holdTimer = null;
    const clearHold = () => {
      if (!holdTimer) return;
      clearTimeout(holdTimer);
      holdTimer = null;
    };
    btn.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (blockedByQueueMode()) return;
      if (!state.isGenerating || !hasQueuedItems(state.activeSessionId)) return;
      clearHold();
      holdTimer = setTimeout(() => {
        holdTimer = null;
        // 长按命中后会 disabled 按钮，随之而来的 click 不会再触发（不会停两次）
        stopTaskAndRunQueue(btn);
      }, STOP_AND_SEND_LONG_PRESS_MS);
    });
    for (const type of ['pointerup', 'pointerleave', 'pointercancel']) {
      btn.addEventListener(type, clearHold);
    }
  }
  bindStopAndSendTrigger(sendBtn, { isPrimarySend: true });
  bindStopAndSendTrigger(stopCompanionBtn);

  // 入口二：队列条上的“停止并发送”（队列模块广播意图，动作在这里执行，避免成环依赖）
  document.addEventListener('queue-stop-and-send', () => {
    const visibleCompanion = stopCompanionBtn && stopCompanionBtn.style.display !== 'none';
    stopTaskAndRunQueue(visibleCompanion ? stopCompanionBtn : sendBtn);
  });

  // 输入框内联补全（记忆匹配）：候选来自输入历史与提示词库，灰字预览、Tab 确认
  const isInputSelectorOpen = () => ['promptSelector', 'agentAtSelector', 'fileAtSelector'].some((id) => {
    const el = document.getElementById(id);
    return !!el && el.style.display !== 'none';
  });
  const inlineCompletion = initInputCompletion({
    input: userInput,
    getCandidates: () => collectCompletionCandidates({
      history: state.inputHistory,
      prompts: state.customPrompts,
    }),
    isBlocked: () => state.isComposing || isInputSelectorOpen(),
  });

  // 监听生成状态变化与草稿变化，自动切换按钮形态
  document.addEventListener('generating-state-changed', updateSendBtnState);
  userInput.addEventListener('input', updateSendBtnState);
  // 图片/文件增删不触发 input 事件，必须单独同步按钮形态
  document.addEventListener('input-attachments-changed', updateSendBtnState);
  // 语音草稿是程序写入的，不派发 input 事件（口述里出现 / @ $ 会误触选择器），
  // 所以它单独发一个信号：否则生成中用语音补一句，按钮仍是「停止」，点下去会中断生成
  document.addEventListener('voice-draft-written', updateSendBtnState);

  // 提示词菜单项（promptTriggerBtn）的点击行为已迁移至 input-add-menu.js——
  // 与其余选择器菜单项统一处理：打开弹窗并直达对应 Tab

  // 快捷键查看按钮
  const shortcutsBtn = document.getElementById('shortcutsBtn');
  const shortcutsModal = document.getElementById('shortcutsModal');
  const shortcutsCloseBtn = document.getElementById('shortcutsCloseBtn');
  const shortcutsFullscreen = initModalFullscreen(shortcutsModal, document.getElementById('shortcutsFullscreenBtn'));

  function showShortcuts() {
    if (shortcutsModal) shortcutsModal.style.display = 'flex';
  }

  function hideShortcuts() {
    if (shortcutsModal) shortcutsModal.style.display = 'none';
    shortcutsFullscreen.setFullscreen(false);
  }

  if (shortcutsBtn) {
    shortcutsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      showShortcuts();
      // 关闭更多操作下拉
      const dropdown = document.getElementById('headerMoreDropdown');
      if (dropdown) dropdown.classList.remove('show');
    });
  }

  if (shortcutsCloseBtn) {
    shortcutsCloseBtn.addEventListener('click', hideShortcuts);
  }

  if (shortcutsModal) {
    shortcutsModal.addEventListener('click', (e) => {
      if (e.target === shortcutsModal) hideShortcuts();
    });
  }

  const navApi = initMessageJumpNav();
  initMessageFullscreen();
  initSessionSwitcher();

  // 语音输入：按钮门控 + 录音条 + 流式草稿通道（内部自行门控，未就绪时按钮保持隐藏）
  initVoiceInput({ adjustInputHeight }).catch((err) => {
    logger.warn('[SidePanel] initVoiceInput failed:', err?.message || err);
  });

  // 全局键盘快捷键
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 't') {
      e.preventDefault();
      const toolsPopup = document.getElementById('toolsPopup');
      if (toolsPopup && toolsPopup.style.display !== 'none') {
        closeToolsPopup();
      } else {
        openToolsPopup();
      }
    }

    // Esc：录音中 → 取消录音（优先级高于问题列表与清空输入框）
    if (e.key === 'Escape' && handleVoiceEscape()) {
      e.preventDefault();
      return;
    }

    // Esc：问题列表优先（清搜索词 / 退钉住 / 收起），未被导航消费才落到快捷键面板
    if (e.key === 'Escape' && navApi.handleEscape()) {
      return;
    }

    // Esc 关闭快捷键面板
    if (e.key === 'Escape' && shortcutsModal && shortcutsModal.style.display !== 'none') {
      hideShortcuts();
      return;
    }

    // Alt+/ ：打开快捷键面板
    if (e.altKey && e.code === 'Slash') {
      e.preventDefault();
      showShortcuts();
      return;
    }

    // Alt+S ：全页面截图
    if (e.altKey && !e.shiftKey && e.code === 'KeyS' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      captureFullPageScreenshot();
      return;
    }

    // Alt+Shift+S ：区域截图
    if (e.altKey && e.shiftKey && e.code === 'KeyS' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      captureRegionScreenshot();
      return;
    }

    // Alt+V ：语音输入（开始 / 结束录音）；isComposing/repeat 与修饰键守卫在 matchVoiceShortcut 内
    if (matchVoiceShortcut(e)) {
      e.preventDefault();
      toggleVoiceInput();
      return;
    }

    // Alt+N ：新建会话
    if (e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyN') {
      e.preventDefault();
      newSession();
      return;
    }

    // Alt+Q ：关闭当前会话（Alt+W 已让位给会话切换器，见 session-switcher.js）
    if (e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyQ') {
      e.preventDefault();
      closeCurrentSession();
      return;
    }

    // Alt+E ：编辑最近一条用户消息
    if (e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyE') {
      e.preventDefault();
      const userMsgs = document.querySelectorAll('#chatContainer .message.user');
      const lastUserMsg = userMsgs[userMsgs.length - 1];
      if (lastUserMsg) {
        editAndResendMessage(lastUserMsg);
        const input = document.getElementById('userInput');
        if (input) input.focus();
      }
      return;
    }

    // Alt+ArrowUp/ArrowDown 系列快捷键：在问答组之间快速跳转
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      const direction = e.key === 'ArrowUp' ? 'prev' : 'next';
      // Alt+Ctrl/Cmd+ArrowUp/ArrowDown：快速回到顶部/底部
      navApi.jumpToMessage(direction, e.ctrlKey || e.metaKey);
      navApi.updateActiveQuestion();
      return;
    }
  });

  // 输入框回车发送（Shift+Enter 换行）
  userInput.addEventListener('keydown', (e) => {
    const promptSelector = document.getElementById('promptSelector');
    const promptDropdown = document.getElementById('promptDropdown');
    const agentAtSelector = document.getElementById('agentAtSelector');
    const agentAtDropdown = document.getElementById('agentAtDropdown');

    // Tab：确认内联补全。没有灰字建议时返回 false，保持原有 Tab 行为
    if (e.key === 'Tab' && !e.shiftKey && inlineCompletion.accept()) {
      e.preventDefault();
      return;
    }

    // ========== @ Agent/网页 选择器键盘处理 ==========
    if (agentAtSelector.style.display !== 'none' && agentAtDropdown.classList.contains('show')) {
      const agentAtTabs = document.getElementById('agentAtTabs');
      const isMerged = agentAtTabs && agentAtTabs.classList.contains('merged-mode');

      // Tab 键切换标签（仅在非合并模式下，跳过隐藏的 Tab）
      if (!isMerged && e.key === 'Tab') {
        e.preventDefault();
        // 从 DOM 动态读取 Tab 顺序，与视觉顺序保持一致（避免两处顺序不同步）
        const tabOrder = Array.from(document.querySelectorAll('#agentAtTabs .prompt-tab')).map(t => t.dataset.tab);
        const isTabVisible = (tab) => {
          const btn = document.querySelector(`#agentAtTabs .prompt-tab[data-tab="${tab}"]`);
          return !!btn && btn.style.display !== 'none';
        };
        let orderIdx = tabOrder.indexOf(activeAtTab);
        for (let i = 0; i < tabOrder.length; i++) {
          orderIdx = (orderIdx + 1) % tabOrder.length;
          if (isTabVisible(tabOrder[orderIdx])) {
            switchAtTab(tabOrder[orderIdx]);
            break;
          }
        }
        return;
      }

      // 获取当前列表容器
      let listContainer, selectedIndex;
      if (isMerged) {
        // 合并模式：使用 agentAtList
        listContainer = document.getElementById('agentAtList');
        selectedIndex = state.selectedAgentAtIndex;
      } else if (activeAtTab === 'pages') {
        listContainer = document.getElementById('agentPageList');
        selectedIndex = state.selectedPageIndex;
      } else if (activeAtTab === 'proxies') {
        listContainer = document.getElementById('agentProxyList');
        selectedIndex = state.selectedProxyAtIndex;
      } else if (activeAtTab === 'knowledge') {
        listContainer = document.getElementById('agentKnowledgeList');
        selectedIndex = state.selectedKnowledgeAtIndex;
      } else if (activeAtTab === 'models') {
        listContainer = document.getElementById('agentModelList');
        selectedIndex = state.selectedModelAtIndex;
      } else {
        listContainer = document.getElementById('agentAtList');
        selectedIndex = state.selectedAgentAtIndex;
      }

      const items = listContainer ? listContainer.querySelectorAll('.prompt-item') : [];
      const visibleCount = items.length;

      if (visibleCount === 0) {
        // no items, pass through
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        const newIdx = selectedIndex < 0 ? 0 : (selectedIndex + 1) % visibleCount;
        if (isMerged) {
          state.selectedAgentAtIndex = newIdx;
          updateAgentAtSelection(items);
        } else if (activeAtTab === 'proxies') {
          state.selectedProxyAtIndex = newIdx;
          updateAgentAtSelection(items);
        } else if (activeAtTab === 'knowledge') {
          state.selectedKnowledgeAtIndex = newIdx;
          updateAgentAtSelection(items);
        } else if (activeAtTab === 'models') {
          state.selectedModelAtIndex = newIdx;
          updateAgentAtSelection(items);
        } else if (activeAtTab === 'pages') {
          state.selectedPageIndex = newIdx;
          updatePageSelection(items);
        } else {
          state.selectedAgentAtIndex = newIdx;
          updateAgentAtSelection(items);
        }
        return;
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const newIdx = selectedIndex < 0 ? visibleCount - 1 : (selectedIndex === 0 ? visibleCount - 1 : selectedIndex - 1);
        if (isMerged) {
          state.selectedAgentAtIndex = newIdx;
          updateAgentAtSelection(items);
        } else if (activeAtTab === 'proxies') {
          state.selectedProxyAtIndex = newIdx;
          updateAgentAtSelection(items);
        } else if (activeAtTab === 'knowledge') {
          state.selectedKnowledgeAtIndex = newIdx;
          updateAgentAtSelection(items);
        } else if (activeAtTab === 'models') {
          state.selectedModelAtIndex = newIdx;
          updateAgentAtSelection(items);
        } else if (activeAtTab === 'pages') {
          state.selectedPageIndex = newIdx;
          updatePageSelection(items);
        } else {
          state.selectedAgentAtIndex = newIdx;
          updateAgentAtSelection(items);
        }
        return;
      } else if (e.key === 'Enter' && selectedIndex >= 0) {
        e.preventDefault();
        const item = items[selectedIndex];
        // 知识库：Enter 选中并关闭；Ctrl/Cmd+Enter 多选切换（已选中则反选），弹窗保持打开
        if (item.dataset.type === 'knowledge') {
          commitKnowledgeSelection(
            { id: item.dataset.kbId, name: item.dataset.kbName, enabled: item.dataset.kbDisabled !== '1' },
            { multi: e.ctrlKey || e.metaKey }
          );
          return;
        }
        item.click();
        // Ctrl/Cmd+Enter：选中后关闭弹窗（其余类型本就关闭）
        if (e.ctrlKey || e.metaKey) hideAgentAtSelector();
        return;
      } else if (e.key === 'Escape') {
        hideAgentAtSelector();
        return;
      }
    }

    // ========== $ 工作目录文件选择器键盘处理 ==========
    if (handleFileAtSelectorKeydown(e)) return;

    // ========== / 提示词选择器键盘处理 ==========
    if (promptSelector.style.display !== 'none' && promptDropdown.classList.contains('show')) {
      // 合并列表模式（搜索时）
      if (state.showMergedList) {
        const mergedItems = promptDropdown.querySelectorAll('#promptList .prompt-item');
        const visibleCount = mergedItems.length;

        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (state.selectedPromptIndex < 0) {
            state.selectedPromptIndex = 0;
          } else {
            state.selectedPromptIndex = (state.selectedPromptIndex + 1) % visibleCount;
          }
          updatePromptSelection(mergedItems);
          return;
        }

        if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (state.selectedPromptIndex < 0) {
            state.selectedPromptIndex = visibleCount - 1;
          } else if (state.selectedPromptIndex === 0) {
            state.selectedPromptIndex = visibleCount - 1;
          } else {
            state.selectedPromptIndex = state.selectedPromptIndex - 1;
          }
          updatePromptSelection(mergedItems);
          return;
        }

        if (e.key === 'Enter' && state.selectedPromptIndex >= 0) {
          e.preventDefault();
          const selected = mergedItems[state.selectedPromptIndex];
          const multi = e.ctrlKey || e.metaKey;
          if (selected.dataset.type === 'skill') {
            // Enter：选中并关闭；Ctrl/Cmd+Enter：多选切换（已选中则反选），保持下拉框打开
            void commitSkillSelection(selected.dataset.skillName, { multi });
          } else if (selected.dataset.type === 'mcp') {
            // Enter：选中并关闭；Ctrl/Cmd+Enter：多选切换（已选中则反选），保持下拉框打开
            void commitMcpSelection(selected.dataset.serverId, selected.dataset.serverName, { multi });
          } else if (multi) {
            insertPromptToInputByCode(selected.dataset.code);
          } else {
            sendPromptByCode(selected.dataset.code);
          }
          return;
        }

        if (e.key === 'Escape') {
          hidePromptSelector();
          return;
        }
        return;
      }

      // 技能 Tab 键盘处理
      if (state.activeDropdownTab === 'skills') {
        const skillItems = promptDropdown.querySelectorAll('#skillList .skill-list-item');
        const visibleCount = skillItems.length;

        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (state.selectedSkillIndex < 0) {
            state.selectedSkillIndex = 0;
          } else {
            state.selectedSkillIndex = (state.selectedSkillIndex + 1) % visibleCount;
          }
          updateSkillSelection(skillItems);
          return;
        }

        if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (state.selectedSkillIndex < 0) {
            state.selectedSkillIndex = visibleCount - 1;
          } else if (state.selectedSkillIndex === 0) {
            state.selectedSkillIndex = visibleCount - 1;
          } else {
            state.selectedSkillIndex = state.selectedSkillIndex - 1;
          }
          updateSkillSelection(skillItems);
          return;
        }

        if (e.key === 'Enter' && state.selectedSkillIndex >= 0) {
          e.preventDefault();
          const item = skillItems[state.selectedSkillIndex];
          // Enter：选中并关闭；Ctrl/Cmd+Enter：多选切换（已选中则反选），保持下拉框打开
          void commitSkillSelection(item.dataset.skillName, { multi: e.ctrlKey || e.metaKey });
          return;
        }

        if (e.key === 'Escape') {
          hidePromptSelector();
          return;
        }

        // Tab 键切换 Tab
        if (e.key === 'Tab') {
          e.preventDefault();
          const mcpTab = document.getElementById('mcpTab');
          if (mcpTab && mcpTab.style.display !== 'none') {
            switchDropdownTab('mcp');
          } else {
            switchDropdownTab('prompts');
          }
          return;
        }
        return; // 其他按键在技能 Tab 下不处理
      }

      // MCP Tab 键盘处理
      if (state.activeDropdownTab === 'mcp') {
        const mcpItems = promptDropdown.querySelectorAll('#mcpList .mcp-list-item');
        const visibleCount = mcpItems.length;

        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (state.selectedMcpServiceIndex < 0) {
            state.selectedMcpServiceIndex = 0;
          } else {
            state.selectedMcpServiceIndex = (state.selectedMcpServiceIndex + 1) % visibleCount;
          }
          updateMcpSelection(mcpItems);
          return;
        }

        if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (state.selectedMcpServiceIndex < 0) {
            state.selectedMcpServiceIndex = visibleCount - 1;
          } else if (state.selectedMcpServiceIndex === 0) {
            state.selectedMcpServiceIndex = visibleCount - 1;
          } else {
            state.selectedMcpServiceIndex = state.selectedMcpServiceIndex - 1;
          }
          updateMcpSelection(mcpItems);
          return;
        }

        if (e.key === 'Enter' && state.selectedMcpServiceIndex >= 0) {
          e.preventDefault();
          const item = mcpItems[state.selectedMcpServiceIndex];
          // Enter：选中并关闭；Ctrl/Cmd+Enter：多选切换（已选中则反选），保持下拉框打开
          void commitMcpSelection(item.dataset.serverId, item.dataset.serverName, { multi: e.ctrlKey || e.metaKey });
          return;
        }

        if (e.key === 'Escape') {
          hidePromptSelector();
          return;
        }

        // Tab 键切换 Tab
        if (e.key === 'Tab') {
          e.preventDefault();
          switchDropdownTab('prompts');
          return;
        }
        return; // 其他按键在 MCP Tab 下不处理
      }

      // 提示词 Tab 键盘处理
      const promptItems = promptDropdown.querySelectorAll('#promptList .prompt-item');
      const visibleCount = promptItems.length;

      if (e.key === 'Tab') {
        // Tab 键切换到技能 Tab（如果可见）
        const skillsTab = document.getElementById('skillsTab');
        const mcpTab = document.getElementById('mcpTab');
        if (skillsTab && skillsTab.style.display !== 'none') {
          e.preventDefault();
          switchDropdownTab('skills');
          return;
        }
        if (mcpTab && mcpTab.style.display !== 'none') {
          e.preventDefault();
          switchDropdownTab('mcp');
          return;
        }
      }

      if (visibleCount === 0) {
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (state.selectedPromptIndex < 0) {
          state.selectedPromptIndex = 0;
        } else {
          state.selectedPromptIndex = (state.selectedPromptIndex + 1) % visibleCount;
        }
        updatePromptSelection(promptItems);
        return;
      }

      if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (state.selectedPromptIndex < 0) {
          state.selectedPromptIndex = visibleCount - 1;
        } else if (state.selectedPromptIndex === 0) {
          state.selectedPromptIndex = visibleCount - 1;
        } else {
          state.selectedPromptIndex = state.selectedPromptIndex - 1;
        }
        updatePromptSelection(promptItems);
        return;
      }

      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && state.selectedPromptIndex >= 0) {
        e.preventDefault();
        const selectedCode = promptItems[state.selectedPromptIndex].dataset.code;
        insertPromptToInputByCode(selectedCode);
        return;
      }

      if (e.key === 'Enter' && state.selectedPromptIndex >= 0) {
        e.preventDefault();
        const selectedCode = promptItems[state.selectedPromptIndex].dataset.code;
        sendPromptByCode(selectedCode);
        return;
      }

      if (e.key === 'Escape') {
        hidePromptSelector();
        return;
      }
    }

    if (e.key === 'Escape') {
      // Esc 保持「清空输入」：灰字建议只是输入内容的投影，清空后自然一起消失
      inlineCompletion.hide();
      if (state.inputHistoryIndex >= 0) {
        state.inputHistoryIndex = -1;
      }
      if (userInput.value) {
        userInput.value = '';
        userInput.style.height = 'auto';
        userInput.dispatchEvent(new Event('input'));
      }
      e.preventDefault();
      return;
    }

    const isPromptSelectorVisible = promptSelector.style.display !== 'none' && promptDropdown.classList.contains('show');
    const isAgentAtSelectorVisible = agentAtSelector.style.display !== 'none' && agentAtDropdown.classList.contains('show');
    const isFileSelectorOpen = isFileAtSelectorVisible();
    // ↑ 编辑队尾：输入框空着、没挂任何上下文时，把队列最后一条取回来改。
    // 为什么优先于历史：队列是“这一刻还没说的话”，时效性强；历史长存，
    // 取回后那条就出队了，下一次 ↑ 自然又回到历史。
    if (e.key === 'ArrowUp' && state.inputHistoryIndex === -1 && !userInput.value.trim()
      && !currentInputHasContext()) {
      if (editQueueTail()) {
        e.preventDefault();
        return;
      }
    }

    // 上下键翻历史：不再排除生成中 —— 任务执行时输入框照样能写草稿，翻历史同样要能用。
    // 何时接管交给 resolveHistoryNav（首行/末行/是否已在浏览），多行草稿里移动光标不被抢走。
    if (!isPromptSelectorVisible && !isAgentAtSelectorVisible && !isFileSelectorOpen) {
      const nav = resolveHistoryNav({
        key: e.key,
        value: userInput.value,
        caret: userInput.selectionStart,
        history: state.inputHistory,
        index: state.inputHistoryIndex,
      });
      if (nav.handled) {
        e.preventDefault();
        state.inputHistoryIndex = nav.index;
        userInput.value = nav.value;
        userInput.dispatchEvent(new Event('input'));
        // 光标落到末尾：多行历史停在中段时，下一次 ↑ 会像“没反应”
        userInput.setSelectionRange(nav.value.length, nav.value.length);
        return;
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      if (state.isComposing) return;
      e.preventDefault();
      hideFileAtSelector();
      if (state.isGenerating) {
        // Alt+Enter：生成中直接把这段话插进**正在跑的任务**（走插话通道，不入队）
        if (e.altKey) {
          void injectAdHocText(userInput.value);
          return;
        }
        // Ctrl/Cmd+Enter：这一条强制插队（不改输入区当前选择的模式）
        const forceInterject = e.ctrlKey || e.metaKey;
        // 生成中按 Enter 不再被吞掉：内容进队列，想法立刻落地
        void enqueueFromInput({
          interject: forceInterject ? true : state.queueDefaultInterject !== false,
        });
        return;
      }
      sendMessage();
    }
  });

  // IME 组合输入状态监听（语音输入、中文输入法等的草稿状态）
  userInput.addEventListener('compositionstart', () => {
    state.isComposing = true;
  });
  userInput.addEventListener('compositionend', () => {
    state.isComposing = false;
  });

  // 粘贴图片/文件处理
  userInput.addEventListener('paste', (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;

    for (const item of items) {
      // 优先处理图片粘贴
      if (item.type.startsWith('image/') && state.enableImageInput) {
        e.preventDefault();
        const blob = item.getAsFile();
        if (blob) {
          compressAndAttachImage(blob);
        }
        break;
      }
      // 文件粘贴（当启用文件输入时）
      if (item.kind === 'file' && state.enableFileInput) {
        e.preventDefault();
        const file = item.getAsFile();
        if (file) {
          attachFiles([file]);
        }
        break;
      }
    }
  });

  // 文件上传按钮
  const fileAttachBtn = document.getElementById('fileAttachBtn');
  const fileInput = document.getElementById('fileInput');
  if (fileAttachBtn && fileInput) {
    fileAttachBtn.addEventListener('click', () => {
      fileInput.click();
    });
    fileInput.addEventListener('change', async () => {
      if (fileInput.files.length > 0) {
        const files = Array.from(fileInput.files);
        // 与拖拽/粘贴一致：启用图片识别时图片按图片消息（缩略图）处理，其他文件走文件问答
        const images = files.filter(f => f.type.startsWith('image/'));
        const others = files.filter(f => !f.type.startsWith('image/'));
        if (images.length > 0) {
          if (state.enableImageInput) {
            for (const img of images) {
              await compressAndAttachImage(img);
            }
          } else {
            // 未启用图片识别：回退为文件附件，避免静默丢弃
            showToast(t('sidePanel.imageNotEnabled'));
            attachFiles(images);
          }
        }
        if (others.length > 0) {
          attachFiles(others);
        }
        fileInput.value = '';
      }
    });
  }

  // 拖拽上传文件
  const inputWrapper = document.querySelector('.input-wrapper');
  let dragCounter = 0;
  if (inputWrapper) {
    inputWrapper.addEventListener('dragenter', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dragCounter++;
      inputWrapper.classList.add('drag-over');
    });
    inputWrapper.addEventListener('dragleave', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dragCounter--;
      if (dragCounter <= 0) {
        dragCounter = 0;
        inputWrapper.classList.remove('drag-over');
      }
    });
    inputWrapper.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    inputWrapper.addEventListener('drop', async (e) => {
      // 入口无条件拦截：未识别的拖拽形态（仅 text/html、自定义 MIME 等）若不兜底，
      // 浏览器默认投放会把侧栏页面导航/替换；纯文本分支靠下方手动插入，不受影响
      e.preventDefault();
      e.stopPropagation();
      dragCounter = 0;
      inputWrapper.classList.remove('drag-over');

      // 检查是否从工作目录面板拖过来的文件/目录
      const workspaceData = e.dataTransfer.getData('application/x-workspace-file');
      if (workspaceData) {
        e.preventDefault();
        try {
          const data = JSON.parse(workspaceData);
          // 多选拖拽带 paths 数组；单项拖拽回退 path 字段
          const paths = Array.isArray(data.paths) && data.paths.length ? data.paths : (data.path ? [data.path] : []);
          if (paths.length) {
            attachFilesForQuestion(paths);
            return;
          }
        } catch (err) {
          logger.warn('[SidePanel] parse workspace dragdata failed:', err);
        }
      }

      // 系统文件拖拽：图片按截图问答模式处理（缩略图），其他文件走文件问答
      const files = Array.from(e.dataTransfer.files);
      if (files.length > 0) {
        e.preventDefault();
        const images = files.filter(f => f.type.startsWith('image/'));
        const others = files.filter(f => !f.type.startsWith('image/'));
        if (images.length > 0) {
          if (state.enableImageInput) {
            // 与剪贴板粘图一致：压缩并附加为图片消息（缩略图），做图片识别问答
            for (const img of images) {
              await compressAndAttachImage(img);
            }
          } else {
            // 未启用图片识别：回退为文件附件，避免静默丢弃
            showToast(t('sidePanel.imageNotEnabled'));
            attachFiles(images);
          }
        }
        if (others.length > 0) {
          attachFiles(others);
        }
        return;
      }

      // 纯文本拖拽：不阻止默认行为，交由浏览器原生插入到输入框光标落点；
      // 若落点在输入框内的非 textarea 区域（工具栏等），则手动在光标处插入兜底，
      // 避免文本被误当作文件上传而丢失
      const droppedText = e.dataTransfer.getData('text/plain');
      if (droppedText) {
        e.preventDefault();
        if (userInput) {
          userInput.focus();
          const start = userInput.selectionStart ?? userInput.value.length;
          const end = userInput.selectionEnd ?? userInput.value.length;
          userInput.value = userInput.value.slice(0, start) + droppedText + userInput.value.slice(end);
          const caret = start + droppedText.length;
          userInput.selectionStart = userInput.selectionEnd = caret;
          userInput.dispatchEvent(new Event('input'));
        }
      }
    });
  }

  // 截图按钮：点击直达整页截图（区域截图改由 "+" 菜单的二级面板进入）
  const screenshotBtn = document.getElementById('screenshotBtn');
  if (screenshotBtn) {
    screenshotBtn.addEventListener('click', async () => {
      if (!state.enableImageInput) return;
      try {
        await captureFullPageScreenshot();
      } catch (err) {
        logger.error('[SidePanel] screenshot failed:', err);
        showToast(t('sidePanel.screenshotFailed'));
      }
    });
  }

  // 初始化图片预览弹窗事件
  initImagePreviewOverlay();

  // 控制输入框滚轮事件：锁定高度防止跳动
  userInput.addEventListener('wheel', (e) => {
    state.isScrolling = true;

    const currentHeight = userInput.style.height || userInput.offsetHeight + 'px';
    userInput.style.height = currentHeight;

    if (userInput.scrollHeight <= userInput.clientHeight + 10) {
      e.preventDefault();
      e.stopPropagation();
    }

    setTimeout(() => {
      state.isScrolling = false;
    }, 100);
  }, { passive: false });

  // 输入框输入事件 - 检查是否需要显示提示词选择器或Agent选择器
  userInput.addEventListener('input', (e) => {
    const value = userInput.value;
    const promptSelector = document.getElementById('promptSelector');
    const promptDropdown = document.getElementById('promptDropdown');
    const agentAtSelector = document.getElementById('agentAtSelector');
    const agentAtDropdown = document.getElementById('agentAtDropdown');

    // 只看光标之前的文本：下方已有的多行内容不能影响当前触发符判定
    const activeTrigger = resolveActiveTrigger({ value, caret: userInput.selectionStart });

    if (activeTrigger && activeTrigger.key === 'dollar') {
      // $ 在后面，显示工作目录文件选择器
      hidePromptSelector();
      hideAgentAtSelector();
      showFileAtSelector(activeTrigger.filterText);
    } else if (activeTrigger && activeTrigger.key === 'at') {
      // @ 在后面，显示 Agent 选择器
      hidePromptSelector();
      hideFileAtSelector();
      showAgentAtSelector(activeTrigger.filterText);
    } else if (activeTrigger && activeTrigger.key === 'slash') {
      // / 在后面，显示提示词选择器
      hideAgentAtSelector();
      hideFileAtSelector();
      if (promptSelector.style.display !== 'none' && promptDropdown.classList.contains('show')) {
        updatePromptList(activeTrigger.filterText);
      } else {
        showPromptSelector(activeTrigger.filterText);
      }
    } else {
      hidePromptSelector();
      hideAgentAtSelector();
      hideFileAtSelector();
    }

    adjustInputHeight();
  });

  // 滚动位置：以前每次 scroll 事件直接写 storage，滚动全程高频同步 IO（PERF-04）。
  // 改为静默 200ms 后只写最后一次；key 与数值都在事件发生时捕获，
  // 否则延迟落盘时 activeSessionId 可能已切走，会把位置写到别的会话上。
  // 落盘内容除了 scrollTop 还带「视野顶部消息锚点」，切回时按锚点校正，
  // 避免 content-visibility 占位高度导致绝对位置漂移。
  const saveScrollPosition = debounce((key, top, sessionId) => {
    if (state.activeSessionId === sessionId) {
      saveChatScroll(sessionId);
      return;
    }
    // 已切走：只落数值（锚点会取到新会话的 DOM）
    chrome.storage.local.set({ [key]: { top, atBottom: false, anchor: null } }).catch(() => {});
  }, 200);
  chatContainerEl.addEventListener('scroll', () => {
    const sessionId = state.activeSessionId || 'default';
    saveScrollPosition(scrollStorageKey(sessionId), chatContainerEl.scrollTop, sessionId);
  });
  // 面板收起时 debounce 可能还在等，兜底立即落一次，不丢最后一段滚动
  window.addEventListener('pagehide', () => {
    saveChatScroll(state.activeSessionId || 'default');
  });

  // 更多操作下拉菜单
  const headerMoreBtn = document.getElementById('headerMoreBtn');
  const headerMoreDropdown = document.getElementById('headerMoreDropdown');
  if (headerMoreBtn && headerMoreDropdown) {
    headerMoreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      headerMoreDropdown.classList.toggle('show');
      // 关闭/重开主菜单时一并收起二级子菜单，避免残留展开态
      closeSubmenus();
    });
    // 点击外部关闭下拉菜单（连同主题子菜单与 aria-expanded 一并收）
    document.addEventListener('click', (e) => {
      if (!headerMoreDropdown.contains(e.target) && e.target !== headerMoreBtn) {
        closeAllMenus();
      }
    });
  }

  // 主题二级菜单：点父项展开/收起，横向三选一按钮切换主题（选中项高亮）
  const themeToggleBtn = document.getElementById('themeToggleBtn');
  const themeToggleLabel = document.getElementById('themeToggleLabel');
  const themeSubmenu = document.getElementById('themeSubmenu');
  const themeStateLabel = (pref) => t(pref === 'dark' ? 'settings.themeDark' : pref === 'system' ? 'settings.themeSystem' : 'settings.themeLight');
  const renderThemeMenu = () => {
    const cur = getTheme();
    if (themeToggleLabel) themeToggleLabel.textContent = t('header.themeToggle', { theme: themeStateLabel(cur) });
    if (themeSubmenu) {
      themeSubmenu.querySelectorAll('.theme-option-btn').forEach((it) => {
        it.classList.toggle('active', it.dataset.themeValue === cur);
      });
    }
    if (themeToggleBtn) themeToggleBtn.setAttribute('aria-expanded', String(!!(themeSubmenu && themeSubmenu.classList.contains('show'))));
  };
  // 统一收起所有二级子菜单（不动更多下拉本身）
  function closeSubmenus() {
    if (themeSubmenu) themeSubmenu.classList.remove('show');
    if (languageSubmenu) languageSubmenu.classList.remove('show');
    if (fontScaleSubmenu) fontScaleSubmenu.classList.remove('show');
    if (themeToggleBtn) themeToggleBtn.setAttribute('aria-expanded', 'false');
    if (languageToggleBtn) languageToggleBtn.setAttribute('aria-expanded', 'false');
    if (fontScaleToggleBtn) fontScaleToggleBtn.setAttribute('aria-expanded', 'false');
  }
  // 统一收起：子菜单 + 更多下拉 + aria-expanded 同步（所有关闭路径共用，防状态残留/箭头卡死）
  function closeAllMenus() {
    closeSubmenus();
    if (headerMoreDropdown) headerMoreDropdown.classList.remove('show');
  }
  if (themeToggleBtn && themeSubmenu) {
    themeToggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !themeSubmenu.classList.contains('show');
      closeSubmenus();
      if (willOpen) themeSubmenu.classList.add('show');
      renderThemeMenu();
    });
    themeSubmenu.querySelectorAll('.theme-option-btn').forEach((it) => {
      it.addEventListener('click', (e) => {
        e.stopPropagation();
        setTheme(it.dataset.themeValue);
        closeAllMenus();
      });
    });
  }
  renderThemeMenu();
  subscribeTheme(renderThemeMenu);
  subscribe(renderThemeMenu);

  // 语言二级菜单：横向按钮切换界面语言（交互参考主题菜单）
  const languageToggleBtn = document.getElementById('languageToggleBtn');
  const languageToggleLabel = document.getElementById('languageToggleLabel');
  const languageSubmenu = document.getElementById('languageSubmenu');
  const renderLanguageMenu = () => {
    const cur = getLanguage();
    const curLabel = (SUPPORTED_LANGUAGES.find((x) => x.code === cur) || {}).label || cur;
    if (languageToggleLabel) languageToggleLabel.textContent = t('header.languageToggle', { language: curLabel });
    if (languageSubmenu) {
      languageSubmenu.querySelectorAll('.theme-option-btn').forEach((it) => {
        it.classList.toggle('active', it.dataset.languageCode === cur);
      });
    }
    if (languageToggleBtn) languageToggleBtn.setAttribute('aria-expanded', String(!!(languageSubmenu && languageSubmenu.classList.contains('show'))));
  };
  if (languageToggleBtn && languageSubmenu) {
    languageToggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !languageSubmenu.classList.contains('show');
      closeSubmenus();
      if (willOpen) languageSubmenu.classList.add('show');
      renderLanguageMenu();
    });
    languageSubmenu.querySelectorAll('.theme-option-btn').forEach((it) => {
      it.addEventListener('click', (e) => {
        e.stopPropagation();
        setLanguage(it.dataset.languageCode);
        closeAllMenus();
      });
    });
  }
  renderLanguageMenu();
  subscribe(renderLanguageMenu);

  // 字体大小二级菜单：点父项展开/收起，点子项切到对应档位（当前项打勾）
  const fontScaleToggleBtn = document.getElementById('fontScaleToggleBtn');
  const fontScaleLabel = document.getElementById('fontScaleLabel');
  const fontScaleSubmenu = document.getElementById('fontScaleSubmenu');
  const fontScaleInput = document.getElementById('fontScaleInput');
  const fontScaleMinusBtn = document.getElementById('fontScaleMinusBtn');
  const fontScalePlusBtn = document.getElementById('fontScalePlusBtn');
  const renderFontScaleMenu = () => {
    const cur = getFontScale();
    if (fontScaleLabel) fontScaleLabel.textContent = t('header.fontSizeToggle', { size: `${cur}%` });
    if (fontScaleInput && document.activeElement !== fontScaleInput) fontScaleInput.value = String(cur);
    if (fontScaleMinusBtn) fontScaleMinusBtn.disabled = cur <= FONT_SCALE_MIN;
    if (fontScalePlusBtn) fontScalePlusBtn.disabled = cur >= FONT_SCALE_MAX;
    if (fontScaleToggleBtn) fontScaleToggleBtn.setAttribute('aria-expanded', String(!!(fontScaleSubmenu && fontScaleSubmenu.classList.contains('show'))));
  };
  const commitFontScaleInput = () => {
    if (!fontScaleInput) return;
    const digits = fontScaleInput.value.replace(/[^\d]/g, '');
    if (digits) setFontScale(Number(digits));
    fontScaleInput.value = String(getFontScale());
  };
  if (fontScaleToggleBtn && fontScaleSubmenu) {
    fontScaleToggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !fontScaleSubmenu.classList.contains('show');
      closeSubmenus();
      if (willOpen) fontScaleSubmenu.classList.add('show');
      renderFontScaleMenu();
    });
  }
  if (fontScaleMinusBtn) fontScaleMinusBtn.addEventListener('click', (e) => { e.stopPropagation(); setFontScale(getFontScale() - FONT_SCALE_STEP); });
  if (fontScalePlusBtn) fontScalePlusBtn.addEventListener('click', (e) => { e.stopPropagation(); setFontScale(getFontScale() + FONT_SCALE_STEP); });
  if (fontScaleInput) {
    fontScaleInput.addEventListener('click', (e) => e.stopPropagation());
    fontScaleInput.addEventListener('change', commitFontScaleInput);
    fontScaleInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); fontScaleInput.blur(); } });
    fontScaleInput.addEventListener('focus', () => fontScaleInput.select());
  }
  renderFontScaleMenu();
  subscribeFontScale(renderFontScaleMenu);
  subscribe(renderFontScaleMenu);

  // 导出对话历史按钮
  if (exportChatBtn) {
    exportChatBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeAllMenus();
      showExportDialog();
    });
  }

  // 导入对话按钮
  const importChatBtn = document.getElementById('importChatBtn');
  if (importChatBtn) {
    importChatBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeAllMenus();
      triggerImportDialog();
    });
  }

  // 导入文件选择器 change 事件
  const importSessionsFile = document.getElementById('importSessionsFile');
  if (importSessionsFile) {
    importSessionsFile.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (file) {
        handleImportFile(file);
      }
    });
  }

  // 设置按钮
  const settingsBtn = document.getElementById('settingsBtn');
  if (settingsBtn) {
    settingsBtn.addEventListener('click', () => {
      chrome.runtime.openOptionsPage();
    });
  }

  // Agent 状态指示器 - 点击跳转到设置页的 Agent 标签
  const agentIndicator = document.getElementById('headerAgentIndicator');
  if (agentIndicator) {
    agentIndicator.addEventListener('click', async () => {
      const url = chrome.runtime.getURL('options.html#agent');
      const tabs = await chrome.tabs.query({ url: chrome.runtime.getURL('options.html') });
      if (tabs.length > 0) {
        await chrome.tabs.update(tabs[0].id, { active: true, url });
      } else {
        await chrome.tabs.create({ url });
      }
    });
  }
  
  // 原型页面库按钮
  const prototypeLibraryBtn = document.getElementById('prototypeLibraryBtn');
  if (prototypeLibraryBtn) {
    prototypeLibraryBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeAllMenus();
      showPrototypeLibrary();
    });
  }

  // Token 统计按钮（header 下拉菜单）
  const tokenStatsHeaderBtn = document.getElementById('tokenStatsHeaderBtn');
  if (tokenStatsHeaderBtn) {
    tokenStatsHeaderBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeAllMenus();
      if (window.openTokenStats) window.openTokenStats();
    });
  }

  // 工具使用统计按钮（header 下拉菜单）
  const toolStatsHeaderBtn = document.getElementById('toolStatsHeaderBtn');
  if (toolStatsHeaderBtn) {
    toolStatsHeaderBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeAllMenus();
      openToolStats();
    });
  }

  // ==================== 命令执行审计 ====================
  const auditLogBtn = document.getElementById('auditLogBtn');
  const auditLogOverlay = document.getElementById('auditLogOverlay');
  const auditLogClose = document.getElementById('auditLogClose');
  const auditLogRefreshBtn = document.getElementById('auditLogRefreshBtn');
  const auditLogCategoryFilter = document.getElementById('auditLogCategoryFilter');
  const auditLogLimit = document.getElementById('auditLogLimit');
  const auditLogSearch = document.getElementById('auditLogSearch');
  const auditLogSearchClear = document.getElementById('auditLogSearchClear');
  const auditLogLoading = document.getElementById('auditLogLoading');
  const auditLogEmpty = document.getElementById('auditLogEmpty');
  const auditLogList = document.getElementById('auditLogList');
  const auditLogFullscreen = initModalFullscreen(auditLogOverlay, document.getElementById('auditLogFullscreenBtn'));

  // 缓存原始查询结果，用于前端搜索过滤
  let auditLogRawEntries = [];

  const CATEGORY_LABELS_MAP = {
    auth: t('sidePanel.auditCategoryAuth'), fs: t('sidePanel.auditCategoryFs'), exec: t('sidePanel.auditCategoryExec'), security: t('sidePanel.auditCategorySecurity'), system: t('sidePanel.auditCategorySystem'), config: t('sidePanel.auditCategoryConfig'), terminal: t('sidePanel.auditCategoryTerminal')
  };

  // 兼容历史日志：旧版 logError 参数写错，把动作名当成了 category（如 update_check_failed）
  const LEGACY_AUDIT_CATEGORY_FIXES = {
    restart_spawn_failed: 'system',
    update_check_failed: 'system',
    update_resolve_failed: 'system',
    update_npm_failed: 'system',
    update_restart_spawn_failed: 'system',
    browser_open_failed: 'fs'
  };
  function normalizeLegacyAuditEntry(entry) {
    const fixedCategory = LEGACY_AUDIT_CATEGORY_FIXES[entry.category];
    if (!fixedCategory) return entry;
    const oldAction = entry.action;
    const normalized = { ...entry, category: fixedCategory, action: entry.category };
    if (oldAction && normalized.error === undefined) normalized.error = oldAction;
    return normalized;
  }
  const LEVEL_LABELS_MAP = { info: 'INFO', warn: 'WARN', error: 'ERROR' };
  const LEVEL_CLASS_MAP = { info: 'audit-level-info', warn: 'audit-level-warn', error: 'audit-level-error' };

  function formatAuditTime(timestamp) {
    if (!timestamp) return '-';
    const d = new Date(timestamp);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function formatAuditDetails(entry, maxLen = 60) {
    // 提取 action 之外的关键字段；maxLen <= 0 表示不截断（用于悬停完整展示）
    const skipKeys = new Set(['timestamp', 'level', 'category', 'action']);
    const parts = [];
    for (const [key, val] of Object.entries(entry)) {
      if (skipKeys.has(key)) continue;
      const str = typeof val === 'string' ? val : JSON.stringify(val);
      const display = maxLen > 0 && str.length > maxLen ? str.slice(0, maxLen) + '...' : str;
      parts.push(`${key}: ${display}`);
    }
    return parts.join(t('sidePanel.auditDetailSeparator'));
  }

  // 后端分类迭代新增时：把当前结果里出现、但筛选下拉还没有的分类自动补进去，避免遗漏
  function syncAuditCategoryOptions(entries) {
    if (!auditLogCategoryFilter) return;
    const existing = new Set(Array.from(auditLogCategoryFilter.options).map(o => o.value));
    (entries || []).forEach(entry => {
      const cat = entry.category;
      if (!cat || existing.has(cat)) return;
      existing.add(cat);
      const opt = document.createElement('option');
      opt.value = cat;
      opt.textContent = cat;
      opt.dataset.dynamic = '1';
      auditLogCategoryFilter.appendChild(opt);
    });
  }

  async function loadAuditLogs() {
    if (!auditLogLoading || !auditLogEmpty || !auditLogList) return;
    auditLogLoading.style.display = 'block';
    auditLogEmpty.style.display = 'none';
    auditLogList.style.display = 'none';

    const category = auditLogCategoryFilter?.value || null;
    const limit = parseInt(auditLogLimit?.value || '200', 10);

    try {
      const result = await new Promise((resolve, reject) => {
        chrome.runtime.sendMessage({ type: 'QUERY_AUDIT_LOGS', category, limit }, (response) => {
          if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
          else resolve(response);
        });
      });

      auditLogLoading.style.display = 'none';

      if (!result || !result.success) {
        auditLogEmpty.style.display = 'block';
        auditLogEmpty.textContent = t('sidePanel.auditQueryFailed', { error: result?.error || t('sidePanel.unknownError') });
        return;
      }

      auditLogRawEntries = (result.entries || []).map(normalizeLegacyAuditEntry);
      syncAuditCategoryOptions(auditLogRawEntries);
      renderAuditLogs();
    } catch (err) {
      auditLogLoading.style.display = 'none';
      auditLogEmpty.style.display = 'block';
      auditLogEmpty.textContent = t('sidePanel.auditLoadFailed', { error: err.message });
    }
  }

  function renderAuditLogs() {
    if (!auditLogList) return;
    const keyword = (auditLogSearch?.value || '').trim().toLowerCase();
    let entries = auditLogRawEntries;

    // 前端关键词过滤：匹配 action、category、以及所有 detail 字段的值
    if (keyword) {
      entries = entries.filter((e) => {
        const searchText = [
          e.action || '',
          e.category || '',
          ...Object.entries(e).filter(([k]) => !['timestamp', 'level', 'category', 'action'].includes(k)).map(([, v]) => typeof v === 'string' ? v : JSON.stringify(v))
        ].join(' ').toLowerCase();
        return searchText.includes(keyword);
      });
    }

    // 更新搜索框清除按钮
    if (auditLogSearchClear) {
      auditLogSearchClear.style.display = keyword ? 'block' : 'none';
    }

    auditLogLoading.style.display = 'none';
    if (entries.length === 0) {
      auditLogEmpty.style.display = 'block';
      auditLogEmpty.textContent = keyword ? t('sidePanel.auditNoMatch') : t('sidePanel.auditEmpty');
      auditLogList.style.display = 'none';
      return;
    }

    auditLogEmpty.style.display = 'none';
    auditLogList.style.display = 'block';
    auditLogList.innerHTML = entries.map((entry) => {
      // SEC-11：审计字段源自工具调用记录（文件路径/命令/URL 等），且渲染在扩展页面里，
      // 未转义即成 XSS 注入点——用户可控的 cat/level/action/details 一律 escapeHtml 后再插值
      const cat = escapeHtml(CATEGORY_LABELS_MAP[entry.category] || entry.category || '-');
      const level = escapeHtml(LEVEL_LABELS_MAP[entry.level] || entry.level?.toUpperCase() || 'INFO');
      const levelClass = LEVEL_CLASS_MAP[entry.level] || 'audit-level-info';
      const time = formatAuditTime(entry.timestamp);
      const detailsText = formatAuditDetails(entry);
      const fullDetails = formatAuditDetails(entry, 0);
      const details = escapeHtml(detailsText);
      const detailsTitle = fullDetails && fullDetails !== detailsText
        ? ` title="${escapeHtml(fullDetails.slice(0, 500))}"`
        : '';
      return `<div class="audit-entry">
        <div class="audit-entry-header">
          <span class="audit-time">${time}</span>
          <span class="audit-level ${levelClass}">${level}</span>
          <span class="audit-category">${cat}</span>
          <span class="audit-action">${escapeHtml(entry.action || '-')}</span>
        </div>
        ${details ? `<div class="audit-details"${detailsTitle}>${details}</div>` : ''}
      </div>`;
    }).join('');
  }

  function showAuditLog() {
    if (auditLogOverlay) {
      auditLogOverlay.style.display = 'flex';
      loadAuditLogs();
    }
  }

  function hideAuditLog() {
    if (auditLogOverlay) auditLogOverlay.style.display = 'none';
    auditLogFullscreen.setFullscreen(false);
  }

  if (auditLogBtn) {
    auditLogBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeAllMenus();
      showAuditLog();
    });
  }

  if (auditLogClose) {
    auditLogClose.addEventListener('click', hideAuditLog);
  }

  if (auditLogRefreshBtn) {
    auditLogRefreshBtn.addEventListener('click', loadAuditLogs);
  }

  if (auditLogCategoryFilter) {
    auditLogCategoryFilter.addEventListener('change', loadAuditLogs);
  }

  if (auditLogLimit) {
    auditLogLimit.addEventListener('change', loadAuditLogs);
  }

  // 搜索框输入过滤（前端筛选，不重新请求后端；防抖避免每次按键都整列表重绘）
  let auditSearchTimer = null;
  if (auditLogSearch) {
    auditLogSearch.addEventListener('input', () => {
      clearTimeout(auditSearchTimer);
      auditSearchTimer = setTimeout(renderAuditLogs, 150);
    });
  }

  // 清除搜索框
  if (auditLogSearchClear) {
    auditLogSearchClear.addEventListener('click', () => {
      clearTimeout(auditSearchTimer);
      if (auditLogSearch) auditLogSearch.value = '';
      renderAuditLogs();
    });
  }

  // ==================== 审计日志 END ====================

  // 初始化 Token 统计面板
  initTokenStatsPanel(() => state.activeSessionId, window.showCustomConfirm);

  // 隔离对话开关（记忆对话）
  const isolateChatBtn = document.getElementById('isolateChatBtn');
  const enableToolsBtn = document.getElementById('enableToolsBtn');
  const toolsConfigBtn = document.getElementById('toolsConfigBtn');

  // 加载保存的状态（每个智能体独立的已启用工具列表）
  const agentToolsKey = `agentEnabledTools_${state.activeAgentId || 'default'}`;
  const agentMcpClosedKey = `agentMcpClosedServers_${state.activeAgentId || 'default'}`;
  chrome.storage.local.get([agentToolsKey, 'enabledTools', 'isolateChat', 'enableSelectionQuery', 'enableTools', agentMcpClosedKey, 'mcpTools', 'mcpEnabled', 'ragTools', 'ragToolsIntroduced'], (result) => {
    // 优先读取 agent-specific key，降级到旧的全局 enabledTools（兼容旧数据）
    if (result.isolateChat !== undefined) {
      state.isolateChat = result.isolateChat;
    }
    isolateChatBtn.checked = state.isolateChat;

    if (result.enableSelectionQuery !== undefined) {
      state.enableSelectionQuery = result.enableSelectionQuery;
    }
    const enableSelectionQueryBtn = document.getElementById('enableSelectionQueryBtn');
    if (enableSelectionQueryBtn) {
      enableSelectionQueryBtn.checked = state.enableSelectionQuery;
    }

    if (result.enableTools !== undefined) {
      state.useTools = result.enableTools;
    }

    // 当前助手的 MCP 服务排除列表（从助手配置读取，供工具弹窗与状态展示使用）
    if (state.activeAgentId) {
      import('./agent-store.js').then(({ getAgent }) => getAgent(state.activeAgentId)).then(agent => {
        state.activeAgentMcpExcludedServerIds = agent ? (agent.mcpExcludedServerIds ?? null) : null;
        updateToolsToggleState();
      }).catch(() => {});
    }

    // MCP 服务级关闭列表（deny-list：不在列表中 = 开放；新服务默认开放）
    state.mcpClosedServers = result[agentMcpClosedKey] || [];

    // 读取当前智能体的工具配置：优先 agent-specific key，降级到全局 enabledTools
    const ragTools = result.ragTools || [];
    const savedAgentTools = result[agentToolsKey];
    const fallbackTools = result.enabledTools;
    // 空数组是用户的显式配置（全部禁用），不能被当作"未配置"而回落默认启用
    if (Array.isArray(savedAgentTools)) {
      // Agent-specific：使用用户保存的列表（MCP 已改为服务级开关，不再参与工具级勾选）
      // 有效性全集含 RAG 静态全集：代理离线时知识库工具临时卸载不能丢用户勾选
      const validToolIds = getValidToolIdUniverse(ragTools);
      const savedTools = savedAgentTools.filter(id => validToolIds.has(id));
      state.enabledTools = savedTools;
      // RAG 知识库工具一次性引入（首次默认启用，之后完全跟随用户勾选）
      const ragIntro = applyRagToolIntroduction(state.enabledTools, ragTools, result.ragToolsIntroduced);
      state.enabledTools = ragIntro.tools;
      if (ragIntro.migrated) {
        chrome.storage.local.set({ ragToolsIntroduced: true, [agentToolsKey]: state.enabledTools });
      } else if (state.enabledTools.length !== savedAgentTools.length) {
        // 顺带清理旧列表中残留的 MCP / 无效工具 ID
        chrome.storage.local.set({ [agentToolsKey]: state.enabledTools });
      }
    } else if (fallbackTools && fallbackTools.length > 0) {
      // 降级：迁移旧的全局 enabledTools 到当前智能体（保留自动添加新 builtin 工具的行为）
      const validToolIds = getValidToolIdUniverse(ragTools);
      const savedTools = fallbackTools.filter(id => validToolIds.has(id));
      const newBuiltinTools = BUILTIN_TOOLS.filter(t => t.enabled && t.id !== 'web_search' && !savedTools.includes(t.id)).map(t => t.id);
      state.enabledTools = [...savedTools, ...newBuiltinTools];
      // RAG 知识库工具一次性引入（首次默认启用，之后完全跟随用户勾选）
      const ragIntro = applyRagToolIntroduction(state.enabledTools, ragTools, result.ragToolsIntroduced);
      state.enabledTools = ragIntro.tools;
      chrome.storage.local.set({
        [agentToolsKey]: state.enabledTools,
        ...(ragIntro.migrated ? { ragToolsIntroduced: true } : {})
      });
    } else {
      // web_search 为可选的联网搜索工具，需用户在工具配置中显式勾选
      state.enabledTools = BUILTIN_TOOLS.filter(t => t.enabled && t.id !== 'web_search').map(t => t.id);
      // RAG 知识库工具（若已注册且未引入）：默认并入并固化配置，避免引入标记与启用列表漂移
      const ragIntro = applyRagToolIntroduction(state.enabledTools, ragTools, result.ragToolsIntroduced);
      state.enabledTools = ragIntro.tools;
      if (ragIntro.migrated) {
        chrome.storage.local.set({ ragToolsIntroduced: true, [agentToolsKey]: state.enabledTools });
      }
    }

    // 工具勾选与总开关各自独立：加载时不因工具数为 0 而改写总开关（只跟随 enableTools 存储值）

    if (enableToolsBtn) {
      enableToolsBtn.checked = state.useTools;
    }

    // 刷新工具栏工具配置按钮上的已启用数量数字
    updateToolsToggleState();
    // 初始化阶段异步状态就绪后再兜底刷新一次，避免首次打开面板时 chip 漏显
    updateWorkdirTag();

    refreshSelectionInterval();
  });

  isolateChatBtn.addEventListener('change', () => {
    state.isolateChat = isolateChatBtn.checked;
    chrome.storage.local.set({ isolateChat: state.isolateChat });
    logger.debug('[SidePanel] conv memory:', state.isolateChat ? 'enabled' : 'disabled');
  });

  // 划词问答开关
  const enableSelectionQueryBtn = document.getElementById('enableSelectionQueryBtn');
  if (enableSelectionQueryBtn) {
    enableSelectionQueryBtn.addEventListener('change', () => {
      state.enableSelectionQuery = enableSelectionQueryBtn.checked;
      chrome.storage.local.set({ enableSelectionQuery: state.enableSelectionQuery });
      logger.debug('[SidePanel] text Q&A:', state.enableSelectionQuery ? 'enabled' : 'disabled');

      syncSelectionDisableVisibility();
      if (!state.enableSelectionQuery && state.selectedContextText) {
        clearSelectedContext();
      }
    });
  }

  // 工具总开关 - 仅控制总开关本身，不联动工具勾选状态（两状态各自独立）
  if (enableToolsBtn) {
    enableToolsBtn.addEventListener('change', () => {
      state.useTools = enableToolsBtn.checked;
      chrome.storage.local.set({ enableTools: state.useTools });

      logger.debug('[SidePanel] tool master switch:', state.useTools ? 'enabled' : 'disabled');
      // 刷新工具栏工具按钮数字的高亮/置灰状态
      updateToolsToggleState();
    });
  }

  // 工具配置按钮 - 点击打开工具配置弹窗
  if (toolsConfigBtn) {
    toolsConfigBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openToolsPopup();
    });
  }

  // 工具弹窗相关元素
  const toolsPopupOverlay = document.getElementById('toolsPopupOverlay');
  const toolsPopupClose = document.getElementById('toolsPopupClose');
  const toolsPopupContainer = toolsPopupOverlay ? toolsPopupOverlay.querySelector('.modal-container') : null;

  if (toolsPopupClose) {
    toolsPopupClose.addEventListener('click', closeToolsPopup);
  }

  if (toolsPopupContainer) {
    toolsPopupContainer.addEventListener('click', (e) => {
      e.stopPropagation();
    });
  }

  // 工具搜索功能
  const toolsSearchInput = document.getElementById('toolsSearchInput');
  const toolsSearchClear = document.getElementById('toolsSearchClear');

  if (toolsSearchInput) {
    toolsSearchInput.addEventListener('input', (e) => {
      state.currentSearch = e.target.value.toLowerCase();
      // 显示/隐藏清除按钮
      if (toolsSearchClear) {
        toolsSearchClear.style.display = e.target.value ? '' : 'none';
      }
      renderToolsPopupList();
    });
  }

  // 清除搜索按钮
  if (toolsSearchClear) {
    toolsSearchClear.addEventListener('click', () => {
      if (toolsSearchInput) {
        toolsSearchInput.value = '';
        toolsSearchClear.style.display = 'none';
        state.currentSearch = '';
        renderToolsPopupList();
      }
    });
  }

  // 分类按钮点击事件
  const categoryBtns = document.querySelectorAll('.category-btn');
  categoryBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      categoryBtns.forEach(b => {
        b.classList.remove('active');
        if (b.classList.contains('category-all')) {
          b.style.background = 'var(--brand-violet-soft-bg)';
          b.style.color = 'var(--brand-500)';
          b.style.borderColor = 'var(--brand-violet-soft-border)';
        } else {
          b.style.background = 'var(--bg-surface)';
          b.style.color = 'var(--text-secondary)';
          b.style.borderColor = 'var(--border-subtle)';
        }
      });
      btn.classList.add('active');
      btn.style.background = 'linear-gradient(135deg, var(--brand-500) 0%, var(--brand-accent) 100%)';
      btn.style.color = 'var(--text-on-brand)';
      btn.style.borderColor = 'transparent';
      state.currentCategory = btn.dataset.category;
      renderToolsPopupList();
    });
  });

  // 标签区域滚轮滚动支持
  const toolsCategories = document.getElementById('toolsCategories');
  if (toolsCategories) {
    toolsCategories.addEventListener('wheel', (e) => {
      e.preventDefault();
      toolsCategories.scrollLeft += e.deltaY * 2;
    }, { passive: false });
  }

  // 工具弹窗全选/取消全选（只作用于当前可见的工具）
  const toolsSelectAllBtn = document.getElementById('toolsSelectAll');
  const toolsSelectNoneBtn = document.getElementById('toolsSelectNone');

  if (toolsSelectAllBtn) {
    toolsSelectAllBtn.addEventListener('click', () => {
      const visibleTools = getVisibleTools();
      visibleTools.forEach(tool => {
        const checkbox = document.getElementById('tool_' + tool.id);
        if (checkbox) checkbox.checked = true;
        if (!state.enabledTools.includes(tool.id)) {
          state.enabledTools.push(tool.id);
        }
      });
      // MCP 服务级开关：与工具全选联动（被助手排除的服务自动跳过）
      setVisibleMcpServicesOpen(true);
      updateAllCategoryCounts();
      updateCategoryBadges();
      updateToolsPopupTitle();
      updateToolsUsageSummary();
      refreshToolsListAfterSelectionChange();
    });
  }

  if (toolsSelectNoneBtn) {
    toolsSelectNoneBtn.addEventListener('click', () => {
      const visibleTools = getVisibleTools();
      visibleTools.forEach(tool => {
        const checkbox = document.getElementById('tool_' + tool.id);
        if (checkbox) checkbox.checked = false;
        const index = state.enabledTools.indexOf(tool.id);
        if (index > -1) {
          state.enabledTools.splice(index, 1);
        }
      });
      // MCP 服务级开关：与工具全不选联动（被助手排除的服务自动跳过）
      setVisibleMcpServicesOpen(false);
      updateAllCategoryCounts();
      updateCategoryBadges();
      updateToolsPopupTitle();
      updateToolsUsageSummary();
      refreshToolsListAfterSelectionChange();
    });
  }

  // 工具配置弹窗：按本会话使用情况一键精简
  const toolsUsageTrimBtn = document.getElementById('toolsUsageTrimBtn');
  if (toolsUsageTrimBtn) {
    toolsUsageTrimBtn.addEventListener('click', () => {
      trimToolsBySessionUsage();
    });
  }

  // 工具配置弹窗：未使用筛选（启用未使用 / 未使用，二者互斥，再点一次取消）
  const toolsEnabledUnusedBtn = document.getElementById('toolsEnabledUnusedBtn');
  if (toolsEnabledUnusedBtn) {
    toolsEnabledUnusedBtn.addEventListener('click', () => {
      toggleToolsUnusedFilter('enabled_unused');
    });
  }
  const toolsUnusedOnlyBtn = document.getElementById('toolsUnusedOnlyBtn');
  if (toolsUnusedOnlyBtn) {
    toolsUnusedOnlyBtn.addEventListener('click', () => {
      toggleToolsUnusedFilter('unused');
    });
  }

  // 工具弹窗保存按钮（保存但不关闭窗口）
  const toolsPopupSave = document.getElementById('toolsPopupSave');
  if (toolsPopupSave) {
    toolsPopupSave.addEventListener('click', () => {
      saveToolsFromPopup();
      updateToolsPopupTitle();
    });
  }

  // 工具预筛选开关变化时自动保存
  const toolsPreselectToggle = document.getElementById('toolsPreselectToggle');
  if (toolsPreselectToggle) {
    toolsPreselectToggle.addEventListener('change', () => {
      chrome.storage.local.set({ enableToolPreselect: toolsPreselectToggle.checked }, () => {
        logger.debug('[SidePanel] toolpre-filter toggle updated:', toolsPreselectToggle.checked);
      });
    });
  }

  // 敏感操作确认开关变化时自动保存
  const toolConfirmToggle = document.getElementById('toolConfirmToggle');
  if (toolConfirmToggle) {
    toolConfirmToggle.addEventListener('change', () => {
      chrome.storage.local.set({ toolConfirmationEnabled: toolConfirmToggle.checked }, () => {
        logger.debug('[SidePanel] sensitive-operation confirmation toggle updated:', toolConfirmToggle.checked);
      });
    });
  }

  // 工具弹窗取消按钮
  const toolsPopupCancel = document.getElementById('toolsPopupCancel');
  if (toolsPopupCancel) {
    toolsPopupCancel.addEventListener('click', () => {
      closeToolsPopup();
    });
  }

  // ==================== 工具使用统计子弹窗 ====================

  const toolStatsOverlay = document.getElementById('toolStatsOverlay');
  const toolStatsClose = document.getElementById('toolStatsClose');
  const toolStatsBtn = document.getElementById('toolStatsBtn');
  const toolStatsScopeNav = document.getElementById('toolStatsScopeNav');
  const toolStatsTrimBtn = document.getElementById('toolStatsTrimBtn');
  const toolStatsScopeButtons = toolStatsScopeNav
    ? Array.from(toolStatsScopeNav.querySelectorAll('.tool-stats-scope-btn'))
    : [];
  // 统计范围：session（当前会话，数据从会话历史 executionLog 推导）| global（全局 toolUsageStats）
  let activeToolStatsScope = 'session';

  function updateToolStatsScopeUI() {
    const isSession = activeToolStatsScope === 'session';
    toolStatsScopeButtons.forEach(btn => btn.classList.toggle('active', btn.dataset.scope === activeToolStatsScope));
    const subtitle = document.getElementById('toolStatsSubtitle');
    if (subtitle) subtitle.textContent = t(isSession ? 'toolStats.subtitleSession' : 'toolStats.subtitle');
    const unusedTitle = document.getElementById('toolStatsUnusedTitle');
    if (unusedTitle) unusedTitle.textContent = t(isSession ? 'toolStats.unusedEnabledTools' : 'toolStats.unusedTools');
    if (toolStatsTrimBtn) toolStatsTrimBtn.style.display = isSession ? '' : 'none';
    const clearBtn = document.getElementById('toolStatsClearBtn');
    if (clearBtn) clearBtn.style.display = isSession ? 'none' : '';
  }

  // 工具统计弹窗：右上角全屏切换（容器铺满视口，表格随高度自适应）
  const toolStatsFullscreenBtn = document.getElementById('toolStatsFullscreenBtn');
  const toolStatsModalContainer = toolStatsOverlay ? toolStatsOverlay.querySelector('.modal-container') : null;
  const TOOL_STATS_EXPAND_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>';
  const TOOL_STATS_COLLAPSE_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3"/></svg>';

  function setToolStatsFullscreen(isFull) {
    if (!toolStatsModalContainer || !toolStatsFullscreenBtn) return;
    toolStatsModalContainer.classList.toggle('fullscreen', isFull);
    toolStatsFullscreenBtn.innerHTML = isFull ? TOOL_STATS_COLLAPSE_SVG : TOOL_STATS_EXPAND_SVG;
    const label = t(isFull ? 'common.exitFullscreen' : 'common.fullscreen');
    toolStatsFullscreenBtn.title = label;
    toolStatsFullscreenBtn.setAttribute('aria-label', label);
  }

  function openToolStats() {
    if (toolStatsOverlay) {
      toolStatsOverlay.style.display = 'flex';
      updateToolStatsScopeUI();
      loadToolStats();
    }
  }

  function closeToolStats() {
    if (toolStatsOverlay) toolStatsOverlay.style.display = 'none';
    setToolStatsFullscreen(false);
  }

  if (toolStatsBtn) {
    toolStatsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openToolStats();
    });
  }

  if (toolStatsClose) {
    toolStatsClose.addEventListener('click', closeToolStats);
  }

  if (toolStatsFullscreenBtn) {
    toolStatsFullscreenBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      setToolStatsFullscreen(!toolStatsModalContainer?.classList.contains('fullscreen'));
    });
  }

  if (toolStatsOverlay) {
    toolStatsOverlay.addEventListener('click', (e) => {
      if (e.target === toolStatsOverlay) closeToolStats();
    });
  }

  toolStatsScopeButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      const scope = btn.dataset.scope;
      if (!scope || scope === activeToolStatsScope) return;
      activeToolStatsScope = scope;
      updateToolStatsScopeUI();
      loadToolStats();
    });
  });

  if (toolStatsTrimBtn) {
    toolStatsTrimBtn.addEventListener('click', async () => {
      const applied = await trimToolsBySessionUsage();
      if (applied) loadToolStats();
    });
  }

  const toolStatsRefreshBtn = document.getElementById('toolStatsRefreshBtn');
  if (toolStatsRefreshBtn) {
    toolStatsRefreshBtn.addEventListener('click', loadToolStats);
  }

  const toolStatsClearBtn = document.getElementById('toolStatsClearBtn');
  if (toolStatsClearBtn) {
    toolStatsClearBtn.addEventListener('click', async () => {
      const confirmed = await window.showCustomConfirm(t('sidePanel.clearStatsConfirm'), t('sidePanel.clearStatsTitle'));
      if (!confirmed) return;
      await chrome.storage.local.remove(['toolUsageStats']);
      loadToolStats();
    });
  }

  // 工具统计排序状态 { column, asc }
  let toolStatsSort = { column: 'callCount', asc: false };

  // 最近使用时间紧凑展示：今天 HH:mm，今年 MM-DD HH:mm，跨年 YYYY-MM-DD HH:mm
  function formatToolLastUsed(ts) {
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return '—';
    const d = new Date(n);
    const now = new Date();
    const pad = v => String(v).padStart(2, '0');
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    if (d.toDateString() === now.toDateString()) return hm;
    const md = `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hm}`;
    return d.getFullYear() === now.getFullYear() ? md : `${d.getFullYear()}-${md}`;
  }

  function buildToolStatsDescMap(extraTools = []) {
    const map = {};
    BUILTIN_TOOLS.forEach(tool => {
      map[tool.id] = tool.name ? `${tool.name}${t('sidePanel.toolNameDescSeparator')}${tool.description || ''}` : (tool.description || tool.id);
    });
    extraTools.forEach(tool => {
      if (!tool?.id || map[tool.id]) return;
      const name = tool.serverName ? `${tool.serverName} / ${tool.name || tool.id}` : (tool.name || tool.id);
      map[tool.id] = tool.description ? `${name}${t('sidePanel.toolNameDescSeparator')}${tool.description}` : name;
    });
    return map;
  }

  function buildToolStatsNameMap(extraTools = []) {
    const map = {};
    BUILTIN_TOOLS.forEach(tool => {
      if (tool.id) map[tool.id] = tool.name || tool.id;
    });
    extraTools.forEach(tool => {
      if (!tool?.id) return;
      map[tool.id] = tool.serverName ? `${tool.serverName} / ${tool.name || tool.id}` : (tool.name || tool.id);
    });
    return map;
  }

  async function loadToolStats() {
    const table = document.getElementById('toolStatsTable');
    const tbody = document.getElementById('toolStatsTableBody');
    const loading = document.getElementById('toolStatsLoading');
    const empty = document.getElementById('toolStatsEmpty');
    const summary = document.getElementById('toolStatsSummary');
    const unusedSection = document.getElementById('toolStatsUnusedSection');
    const unusedList = document.getElementById('toolStatsUnusedList');

    if (!table || !tbody || !loading || !empty) return;

    table.style.display = 'none';
    empty.style.display = 'none';
    if (unusedSection) unusedSection.style.display = 'none';
    if (summary) {
      summary.textContent = '';
      summary.title = '';
    }
    loading.style.display = '';
    updateToolStatsScopeUI();

    try {
      if (activeToolStatsScope === 'session') {
        await loadSessionToolStats({ table, loading, empty, summary, unusedSection, unusedList });
      } else {
        await loadGlobalToolStats({ table, loading, empty, summary, unusedSection, unusedList });
      }
    } catch (err) {
      logger.error('[SidePanel] loadstats failed:', err);
      loading.style.display = 'none';
      empty.textContent = t('sidePanel.toolStatsLoadFailed');
      empty.style.display = '';
    }
  }

  async function loadSessionToolStats({ table, loading, empty, summary, unusedSection, unusedList }) {
    const usage = aggregateSessionToolUsage(state.messageHistory);
    const plan = buildSessionToolTrimPlan(usage);
    const canTrim = usage.totalCalls > 0 && plan.changed;
    if (toolStatsTrimBtn) {
      toolStatsTrimBtn.disabled = !canTrim;
      toolStatsTrimBtn.title = canTrim
        ? ''
        : (usage.totalCalls === 0 ? t('toolPanel.trimConfirmNoUsage') : t('toolPanel.trimNothing'));
    }
    if (usage.totalCalls === 0) {
      loading.style.display = 'none';
      empty.textContent = t('toolStats.sessionNoData');
      empty.style.display = '';
      return;
    }

    const { mcpTools = [], ragTools = [] } = await chrome.storage.local.get(['mcpTools', 'ragTools']);
    const extraTools = [...ragTools, ...mcpTools];
    const toolDescMap = buildToolStatsDescMap(extraTools);
    const toolNameMap = buildToolStatsNameMap(extraTools);

    // 已用但当前未启用的工具：常规工具看 enabledTools，MCP 工具看所属服务是否开放
    const mcpServerByToolId = new Map();
    mcpTools.forEach(tool => {
      if (tool.id) mcpServerByToolId.set(tool.id, tool.serverId);
    });
    const closedMcpSet = new Set(state.mcpClosedServers || []);
    const excludedMcpSet = new Set(state.activeAgentMcpExcludedServerIds || []);
    const enabledRegularSet = new Set(state.enabledTools || []);
    const agentToolIds = state.activeAgentToolIds;
    const outOfScopeToolIds = new Set(plan.outOfScopeUsedToolIds || []);
    const disabledToolIds = new Set();
    for (const id of Object.keys(usage.byTool)) {
      // 不在当前助手可用范围（如切换助手前用过的工具）单独标记，不混入「当前未启用」
      if (outOfScopeToolIds.has(id)) continue;
      if (mcpServerByToolId.has(id) || id.startsWith('mcp_')) {
        const serverId = mcpServerByToolId.get(id);
        // 仅当服务仍在当前 MCP 清单且被关闭/排除时才标为当前未启用；
        // 服务已离线/移除（不在 mcpTools 缓存）时不臆断为未启用
        if (serverId && (closedMcpSet.has(serverId) || excludedMcpSet.has(serverId))) disabledToolIds.add(id);
      } else if (!enabledRegularSet.has(id) || (Array.isArray(agentToolIds) && !agentToolIds.includes(id))) {
        disabledToolIds.add(id);
      }
    }

    const entries = Object.entries(usage.byTool);
    renderToolStatsTable(entries, toolDescMap, { disabledToolIds, outOfScopeToolIds });

    // 已启用项按「本会话用过 + 未使用」拆分（常规工具与开放的 MCP 服务各计 1 项）
    const usedEnabledCount = plan.keptToolIds.length + plan.keptMcpServices.length;
    const unusedCount = plan.disabledToolIds.length + plan.closedMcpServices.length;
    const enabledCount = usedEnabledCount + unusedCount;
    if (summary) {
      const summaryParams = {
        used: usage.usedToolCount,
        calls: usage.totalCalls,
        enabled: enabledCount,
        usedEnabled: usedEnabledCount,
        unused: unusedCount,
        outOfScope: outOfScopeToolIds.size,
      };
      summary.textContent = outOfScopeToolIds.size > 0
        ? t('sidePanel.toolStatsSessionSummaryOutOfScope', summaryParams)
        : t('sidePanel.toolStatsSessionSummary', summaryParams);
      summary.title = t('toolPanel.usageSummaryTip');
    }

    // 未使用的已启用项：已启用未用过的常规工具 + 开放但未用过的 MCP 服务
    const unusedItems = [
      ...plan.disabledToolIds.map(id => ({
        label: toolNameMap[id] || id,
        tip: toolDescMap[id] || id,
      })),
      ...plan.closedMcpServices.map(svc => ({
        label: `${svc.serverName}${t('toolStats.unusedMcpSuffix')}`,
        tip: svc.serverId,
      })),
    ];
    if (unusedSection && unusedList && unusedItems.length > 0) {
      unusedList.innerHTML = unusedItems.map(item => (
        `<code title="${escapeHtml(item.tip)}" style="padding: 3px 10px; background: var(--bg-subtle); color: var(--text-disabled); border: 1px solid var(--border-subtle); border-radius: 4px; font-size: calc(11px * var(--ui-font-scale, 1));">${escapeHtml(item.label)}</code>`
      )).join('');
      unusedSection.style.display = '';
    }

    loading.style.display = 'none';
    table.style.display = '';
  }

  async function loadGlobalToolStats({ table, loading, empty, summary, unusedSection, unusedList }) {
    if (toolStatsTrimBtn) {
      toolStatsTrimBtn.disabled = true;
    }
    const result = await chrome.storage.local.get(['toolUsageStats']);
    const toolStats = result.toolUsageStats || {};
    const entries = Object.entries(toolStats);

    if (entries.length === 0) {
      loading.style.display = 'none';
      empty.textContent = t('toolStats.noData');
      empty.style.display = '';
      return;
    }

    const toolDescMap = buildToolStatsDescMap();
    renderToolStatsTable(entries, toolDescMap);

    // 计算未使用工具
    const allToolIds = BUILTIN_TOOLS.map(t => t.id);
    const usedToolIds = new Set(entries.map(([name]) => name));
    const unusedToolIds = allToolIds.filter(id => !usedToolIds.has(id));

    const usedCount = entries.length;
    const unusedCount = unusedToolIds.length;

    if (summary) {
      summary.textContent = t('sidePanel.toolStatsSummary', { used: usedCount, unused: unusedCount });
    }

    // 未使用工具列表（按字母排序）
    if (unusedSection && unusedList && unusedCount > 0) {
      unusedList.innerHTML = unusedToolIds.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())).map(id => {
        const desc = toolDescMap[id] || id;
        return `<code title="${escapeHtml(desc)}" style="padding: 3px 10px; background: var(--bg-subtle); color: var(--text-disabled); border: 1px solid var(--border-subtle); border-radius: 4px; font-size: calc(11px * var(--ui-font-scale, 1));">${id}</code>`;
      }).join('');
      unusedSection.style.display = '';
    }

    loading.style.display = 'none';
    table.style.display = '';
  }

  function renderToolStatsTable(entries, toolDescMap, options = {}) {
    const tbody = document.getElementById('toolStatsTableBody');
    if (!tbody) return;
    const disabledToolIds = options.disabledToolIds || null;
    const outOfScopeToolIds = options.outOfScopeToolIds || null;

    const { column, asc } = toolStatsSort;

    const sortedEntries = [...entries].sort((a, b) => {
      const [nameA, statA] = a;
      const [nameB, statB] = b;
      const successRateA = statA.callCount > 0 ? (statA.successCount / statA.callCount * 100) : 0;
      const successRateB = statB.callCount > 0 ? (statB.successCount / statB.callCount * 100) : 0;
      const durationA = statA.callCount > 0 ? (statA.totalDuration / statA.callCount) : 0;
      const durationB = statB.callCount > 0 ? (statB.totalDuration / statB.callCount) : 0;

      let cmp = 0;
      switch (column) {
        case 'name': cmp = nameA.toLowerCase().localeCompare(nameB.toLowerCase()); break;
        case 'callCount': cmp = statA.callCount - statB.callCount; break;
        case 'successCount': cmp = statA.successCount - statB.successCount; break;
        case 'successRate': cmp = successRateA - successRateB; break;
        case 'duration': cmp = durationA - durationB; break;
        case 'lastUsed': cmp = (Number(statA.lastUsed) || 0) - (Number(statB.lastUsed) || 0); break;
      }
      return asc ? cmp : -cmp;
    });

    tbody.innerHTML = sortedEntries.map(([name, stat]) => {
      const successRate = stat.callCount > 0 ? (stat.successCount / stat.callCount * 100) : 0;
      const avgDuration = stat.callCount > 0 ? (stat.totalDuration / stat.callCount) : 0;
      const tooltip = toolDescMap[name] || name;
      let stateTag = '';
      if (outOfScopeToolIds && outOfScopeToolIds.has(name)) {
        stateTag = `<span class="tool-stats-outofscope-tag" title="${escapeHtml(t('toolStats.outOfScopeHint'))}">${escapeHtml(t('toolStats.outOfScope'))}</span>`;
      } else if (disabledToolIds && disabledToolIds.has(name)) {
        stateTag = `<span class="tool-stats-disabled-tag" title="${escapeHtml(t('toolStats.notEnabled'))}">${escapeHtml(t('toolStats.notEnabled'))}</span>`;
      }
      const disabledTag = stateTag;

      let rateColor = '#38a169';
      if (successRate < 60) rateColor = '#e53e3e';
      else if (successRate < 85) rateColor = '#d69e2e';

      const avgTimeStr = formatDuration(avgDuration);
      const lastUsedMs = Number(stat.lastUsed) || 0;
      const lastUsedStr = formatToolLastUsed(lastUsedMs);
      const lastUsedTitle = lastUsedMs > 0 ? new Date(lastUsedMs).toLocaleString() : '';

      return `<tr>
        <td style="padding: 6px 10px; border-bottom: 1px solid var(--border-subtle); color: var(--text-primary);"><code title="${escapeHtml(tooltip)}">${name}</code>${disabledTag}</td>
        <td style="padding: 6px 10px; text-align: right; border-bottom: 1px solid var(--border-subtle); color: var(--text-secondary);">${stat.callCount}</td>
        <td style="padding: 6px 10px; text-align: right; border-bottom: 1px solid var(--border-subtle); color: var(--text-secondary);">${stat.successCount}</td>
        <td style="padding: 6px 10px; border-bottom: 1px solid var(--border-subtle);">
          <span style="display: inline-block; width: 50px; height: 5px; border-radius: 3px; background: var(--border-default); vertical-align: middle; margin-right: 6px;">
            <span style="display: inline-block; width: ${successRate * 0.5}px; height: 5px; border-radius: 3px; background: ${rateColor}; vertical-align: top;"></span>
          </span>
          <span style="font-size: calc(12px * var(--ui-font-scale, 1)); color: ${rateColor}; font-weight: 500;">${successRate.toFixed(0)}%</span>
        </td>
        <td style="padding: 6px 10px; text-align: right; border-bottom: 1px solid var(--border-subtle); color: var(--text-tertiary); font-size: calc(12px * var(--ui-font-scale, 1));">${avgTimeStr}</td>
        <td style="padding: 6px 8px; text-align: right; border-bottom: 1px solid var(--border-subtle); color: var(--text-tertiary); font-size: calc(12px * var(--ui-font-scale, 1)); white-space: nowrap;"${lastUsedTitle ? ` title="${escapeHtml(lastUsedTitle)}"` : ''}>${escapeHtml(lastUsedStr)}</td>
      </tr>`;
    }).join('');

    updateSortIndicators();
  }

  function updateSortIndicators() {
    const { column, asc } = toolStatsSort;
    const sortKeys = ['name', 'callCount', 'successCount', 'successRate', 'duration', 'lastUsed'];
    const idMap = { name: 'sortByName', callCount: 'sortByCallCount', successCount: 'sortBySuccessCount', successRate: 'sortBySuccessRate', duration: 'sortByDuration', lastUsed: 'sortByLastUsed' };

    sortKeys.forEach(key => {
      const th = document.getElementById(idMap[key]);
      if (!th) return;
      const indicator = th.querySelector('.sort-indicator');
      if (!indicator) return;
      if (key === column) {
        indicator.textContent = asc ? '▲' : '▼';
        indicator.style.color = 'var(--brand-500)';
      } else {
        indicator.textContent = '';
        indicator.style.color = '';
      }
    });
  }

  // 排序表头点击事件
  document.querySelectorAll('#toolStatsTable th[data-sort]').forEach(th => {
    th.addEventListener('click', () => {
      const sortKey = th.dataset.sort;
      if (toolStatsSort.column === sortKey) {
        toolStatsSort.asc = !toolStatsSort.asc;
      } else {
        toolStatsSort.column = sortKey;
        toolStatsSort.asc = false;
      }
      // 重新渲染（需要从 storage 重新读取数据）
      loadToolStats();
    });
  });

  // 关闭选中内容提示条
  const selectionCloseBtn = document.getElementById('selectionClose');
  if (selectionCloseBtn) {
    selectionCloseBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      logger.debug('[SidePanel] user clickcloseselected content by button');
      clearSelectedContext();
      window.hideFloatingMenu();
      state.lastSelectedText = '';
      state.currentSelectionRange = null;
    });
  }

  // 关闭划词功能：与「更多」菜单里的划词开关等价，走同一份 change 逻辑（状态、存储、清理选中）
  const selectionDisableBtn = document.getElementById('selectionDisable');
  if (selectionDisableBtn) {
    selectionDisableBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const selectionToggle = document.getElementById('enableSelectionQueryBtn');
      if (selectionToggle && selectionToggle.checked) selectionToggle.click();
    });
  }

  // 输入框输入时清除选中上下文
  userInput.addEventListener('input', () => {
  });
});

// ==================== 模块初始化 ====================

// 页面加载时获取配置，加载后刷新记忆限制标签、同步消息时间戳显隐
loadChatConfig().then(() => {
  updateMemoryLimitLabel();
  setMessageTimestampVisible(state.chatConfig.showMessageTimestamp !== false);
  // 开关勾选态以 storage 配置为唯一真源：初始化早于本次往返，必须用真实值回填
  syncAutoCompactToggle();
  syncPersistSummaryToggle();
  syncFollowupSettingFromConfig();
});

// 初始化记忆限制标签点击事件
document.addEventListener('DOMContentLoaded', () => {
  initMemoryLimitDropdown();
});

document.addEventListener('DOMContentLoaded', initMessageToc);
document.addEventListener('DOMContentLoaded', initContextIndicator);
document.addEventListener('DOMContentLoaded', initCurrentModelTag);
document.addEventListener('DOMContentLoaded', initDropdownTabsHeightSync);
document.addEventListener('DOMContentLoaded', initTurnOverride);
document.addEventListener('DOMContentLoaded', initMoreOptionsMenu);
document.addEventListener('DOMContentLoaded', initWorkdirTag);
// 项目级资产入口：工作目录 chip 旁的「项目」chip + "+" 菜单项
document.addEventListener('DOMContentLoaded', initProjectPanel);
document.addEventListener('DOMContentLoaded', initToolbarAdaptive);
document.addEventListener('DOMContentLoaded', initMessageFooterAdaptive);
document.addEventListener('DOMContentLoaded', initInputAddMenu);
// 输入框上方使用技巧轮播条（依赖代理连接状态：未连接时过滤掉 agent 类文案）
document.addEventListener('DOMContentLoaded', initUsageTips);
// 首次使用引导：未配置模型时自动弹配置向导（用户可跳过，之后仅通过状态条手动唤起）
document.addEventListener('DOMContentLoaded', async () => {
  try {
    initOnboardingWizard();
    await maybeShowOnboardingWizard();
  } catch (e) { /* 引导失败不阻塞侧边栏 */ }
});
// 目标模式：chip 绑定 + 目标条 + GOAL_UPDATE 回推监听，必须在入口挂上，
// 否则 goal-panel.js 整个模块成了无人调用的死代码（chip 点了没反应、目标条永不出现）
document.addEventListener('DOMContentLoaded', initGoalPanel);
document.addEventListener('DOMContentLoaded', async () => {
  // 入口轨道需先于各面板初始化：六个入口容器挂入轨道槽位
  initSideRail();
  // 面板重启后把「后台仍在跑」的任务重新接进会话区（无任务时零开销，纯一次查询）
  initChatReattach();
  await loadBookmarks();
  await initBookmarkPanel();
  await loadTodos();
  initTodoPanel();
  initSearchPanel();
  initSessionFind();
  initSessionArtifactsPanel();
  // 划词浮层解答：注册流式消息监听（浮层 UI 按需惰性创建）
  initSelectionAnswerPopup();
  initSchedulePanel();
  initExternalTasksPanel();
  initAgentDropdown();
  initWorkspacePanel();
  initTerminalPanel();
  initVersionInfo();
  // 收藏加载完成后刷新所有消息的收藏按钮状态（消息可能先于收藏加载渲染）
  const { updateBookmarkButtons, updateBookmarkBadge } = await import('./bookmark-panel.js');
  updateBookmarkButtons();
  updateBookmarkBadge();
});
document.addEventListener('DOMContentLoaded', () => {
  // 执行中会话停靠条：左侧边缘常驻，集中展示运行中/排队中/刚完成的会话
  initSessionDock();
});
document.addEventListener('DOMContentLoaded', async () => {
  // 队列：先注入唯一发送入口（sendMessage），再初始化接力与排队条 UI
  bindDispatcher((opts) => sendMessage(opts));
  await initQueueRunner();
  await initQueuePanel();
});
// ==================== 队列上下文 UI 同步 ====================
//
// 入队 / 派发时队列会接管输入区上下文（state 由 queue-runner 直接改写），
// 但各个指示器 DOM 由各自模块维护。queue-runner 不能直接 import 这些模块
// （page-selector → chat-manager → queue-runner 会成环），因此由入口层按事件对齐 UI。
// 少了这层，界面会显示"技能还选着"而 state 已空，是典型的静默丢上下文。

/** 上下文被队列接管 / 复位：让所有指示器回到空态 */
function clearInputContextIndicators() {
  clearSelectedContext();
  clearSkillSelection();
  clearMcpService();
  clearKnowledgeRefs();
  clearPageSelection();
  clearFiles();
  renderTurnOverrideIndicator();
  updateCurrentModelTag();
  const previewBar = document.getElementById('imagePreviewBar');
  if (previewBar) {
    previewBar.innerHTML = '';
    previewBar.style.display = 'none';
  }
}

/** 上下文被还原（✎ 回填）：按快照重绘各指示器 */
function restoreInputContextIndicators(snapshot) {
  const snap = snapshot || {};
  if (snap.quotedContextText) setQuoteContext(snap.quotedContextText);
  if (snap.selectedPage) selectPage(snap.selectedPage);
  // 只挂了划词选中（没有引用）时提示条也得回来：state 已还原，按 state 重绘即可。
  // 入队失败回滚与 ✎ 回填都走这里，否则内容其实还在、界面却显示“什么都没有”。
  if (!snap.quotedContextText && state.selectedContextText) refreshSelectionIndicatorFromState();
  renderSkillIndicator();
  renderMcpIndicator();
  renderKnowledgeIndicator();
  renderTurnOverrideIndicator();
  updateCurrentModelTag();
  renderImagePreviews();
  renderFilePreviews();
}

document.addEventListener('queue-context-cleared', clearInputContextIndicators);
document.addEventListener('queue-context-restored', (e) => {
  restoreInputContextIndicators(e && e.detail ? e.detail.snapshot : null);
});

document.addEventListener('DOMContentLoaded', initPromptEvents);
document.addEventListener('DOMContentLoaded', initSkillIndicatorEvents);
document.addEventListener('DOMContentLoaded', initSkillTabEvents);
document.addEventListener('DOMContentLoaded', initMcpIndicatorEvents);
document.addEventListener('DOMContentLoaded', initPageIndicatorEvents);
document.addEventListener('DOMContentLoaded', initClarifyEvents);
document.addEventListener('DOMContentLoaded', initConfirmEvents);
document.addEventListener('DOMContentLoaded', initPrototypeEvents);
document.addEventListener('DOMContentLoaded', initExportDialogEvents);
document.addEventListener('DOMContentLoaded', () => initAgentManager());
document.addEventListener('DOMContentLoaded', async () => {
  const { refreshAgentNames, initScrollToBottomBtn } = await import('./chat-streaming.js');
  refreshAgentNames();
  initScrollToBottomBtn();
});

// 图片辅助函数（updateImagePreviewVisibility / updateTextareaPadding / updateFileInputVisibility
// / renderImagePreviews / captureFullPageScreenshot / captureRegionScreenshot
// / cropImage / handlePageScreenshotResult）已拆分到 image-helpers.js

// ==================== 脱离/回归侧边栏 ====================

/**
 * 解析回归侧边栏的目标 tab。
 *
 * 弹窗窗口里的面板页没有「宿主 tab」这个概念（它自己的 tab 属于弹窗窗口，
 * 随弹窗一起销毁），所以必须在发消息前把目标 tab 定好：
 * 1. 优先脱离时落库的宿主 tab —— 用户期望就是回到原来那个页面旁边；
 * 2. 宿主 tab 已被关掉时，退化为最近聚焦的普通浏览器窗口的活跃 tab。
 * @returns {Promise<number|null>} 可承载侧边栏的 tabId；找不到时为 null
 */
async function resolveAttachTargetTabId() {
  try {
    const stored = await chrome.storage.local.get('_detachOriginTabId');
    const originTabId = stored?._detachOriginTabId;
    if (typeof originTabId === 'number') {
      try {
        const tab = await chrome.tabs.get(originTabId);
        if (tab?.id != null) return tab.id;
      } catch { /* 宿主 tab 已关闭，走兜底 */ }
    }
  } catch { /* storage 不可用，走兜底 */ }
  try {
    const wins = await chrome.windows.getAll({ populate: true });
    // 排除弹窗窗口本身（type='popup'）：往它自己的 tab 上开侧边栏没有意义
    const candidates = (wins || []).filter((w) => w.type === 'normal');
    const win = candidates.find((w) => w.focused) || candidates[0];
    return (win?.tabs || []).find((tab) => tab.active)?.id ?? null;
  } catch {
    return null;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const isPopup = new URLSearchParams(window.location.search).has('popup');
  const detachBtn = document.getElementById('detachBtn');
  const attachBtn = document.getElementById('attachBtn');
  const activeBtn = isPopup ? attachBtn : detachBtn;

  if (isPopup) {
    // 独立窗口模式：显示回归按钮
    if (attachBtn) attachBtn.style.display = 'flex';
  } else {
    // 侧边栏模式：显示脱离按钮
    if (detachBtn) detachBtn.style.display = 'flex';
  }

  // 任务执行中时禁用脱离/回归按钮，避免中断后台任务
  const updateDetachAttachState = () => {
    if (!activeBtn) return;
    const hasRunningTask = state.pendingCallApiSessionIds && state.pendingCallApiSessionIds.size > 0;
    activeBtn.disabled = hasRunningTask;
    activeBtn.style.opacity = hasRunningTask ? '0.35' : '';
    activeBtn.style.cursor = hasRunningTask ? 'not-allowed' : 'pointer';
    activeBtn.title = hasRunningTask ? t('detach.taskRunning') : (isPopup ? t('header.attachTitle') : t('header.detachTitle'));
  };

  updateDetachAttachState();
  document.addEventListener('generating-state-changed', updateDetachAttachState);

  // 点击脱离：侧边栏 → 独立窗口
  if (detachBtn) {
    detachBtn.addEventListener('click', async () => {
      if (state.pendingCallApiSessionIds && state.pendingCallApiSessionIds.size > 0) {
        showToast(t('detach.taskRunning'), 'warning');
        return;
      }
      try {
        // 携带侧边栏当前宽度，使弹窗宽度与侧边栏保持一致
        const resp = await chrome.runtime.sendMessage({ type: 'DETACH_SIDEPANEL', width: window.innerWidth });
        if (resp?.success) {
          // 关闭侧边栏
          try { window.close(); } catch (e) { /* 忽略 */ }
        }
      } catch (e) {
        logger.warn('[SidePanel] detach failed:', e?.message);
      }
    });
  }

  // 点击回归：独立窗口 → 侧边栏
  if (attachBtn) {
    attachBtn.addEventListener('click', async () => {
      if (state.pendingCallApiSessionIds && state.pendingCallApiSessionIds.size > 0) {
        showToast(t('detach.taskRunning'), 'warning');
        return;
      }
      try {
        // 弹窗页先解析出目标 tab，再由 background 在用户手势内同步 open()：
        // 手势不能跨 background 侧的异步查询，否则会被 Chrome 拒掉
        const winId = (await chrome.windows.getCurrent()).id;
        const targetTabId = await resolveAttachTargetTabId();
        if (targetTabId == null) {
          showToast(t('detach.attachFailed'), 'error');
          return;
        }
        const resp = await chrome.runtime.sendMessage({ type: 'ATTACH_SIDEPANEL', windowId: winId, tabId: targetTabId });
        if (resp?.success) {
          // 关闭弹窗（background 会 remove，这里兜底）
          try { window.close(); } catch (e) { /* 忽略 */ }
        } else {
          // 侧边栏没打开就保留独立窗口，避免“两边都没有”
          logger.warn('[SidePanel] attach rejected:', resp?.error);
          showToast(t('detach.attachFailed'), 'error');
        }
      } catch (e) {
        logger.warn('[SidePanel] attach failed:', e?.message);
        showToast(t('detach.attachFailed'), 'error');
      }
    });
  }
});
