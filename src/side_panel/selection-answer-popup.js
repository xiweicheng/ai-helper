// side_panel/selection-answer-popup.js - 划词浮层解答面板
// 点击菜单项浮层图标后，弹出独立浮层展示 AI 回答，不进入对话流。

import state from './state.js';
import logger from '../shared/logger.js';
import { t, registerTranslations } from '../shared/i18n.js';
import {
  estimateTokens,
  estimateMessagesTokens,
  getContextWindow,
  stripImagesFromContent,
} from '../shared/token-counter.js';
import {
  formatMessageContent,
  addCodeCopyButtons,
  addTableToolbarEvents,
  addMermaidControls,
  renderSingleMermaid,
} from './markdown-render.js';
import { copyAssistantMessage } from './chat-copy.js';
import { compactCdCommandForDisplay } from './chat-streaming.js';
import { getCurrentAgentPrompt } from './agent-manager.js';
import { loadMermaid } from './libs-loader.js';
import { generateFollowups } from './followup-generator.js';
import { isFullscreenActive, closeMessageFullscreen } from './message-fullscreen.js';
import { escapeHtml, escapeAttr, showToast, getApiParams, formatTokenCount, showTokenPopup, getSystemPrompt, copyToClipboard, buildNavDensityBuckets, QUESTION_ACTION_ICONS } from './utils.js';
import { isEphemeralSessionId } from '../shared/session-id.js';
import { getUiPref, setUiPref } from '../shared/ui-prefs.js';
import { addToInputHistory } from './input-history.js';
import { resolveHistoryNav } from './input-history-nav.js';
import { resolveActiveTrigger, replaceActiveTrigger, stripActiveTrigger } from './input-trigger.js';
import { collectCompletionCandidates, initInputCompletion } from './input-completion.js';
import { compressImageBlob, openImagePreview } from './image-preview.js';
import { extractFileContent, getFileIcon } from './file-extract.js';
import {
  getWorkspaceRoot,
  listDirectory,
  searchFilesRemote,
  readFileContent,
  downloadFileStream,
  getMimeType,
  isImageFile,
} from './workspace-manager.js';
import {
  toggleVoiceInput,
  handleVoiceEscape,
  isVoiceRecording,
  isVoiceArmed,
  refreshVoiceGating,
  onVoiceArmedChange,
  onVoiceIdle,
  setVoiceTarget,
  restoreVoiceTarget,
  abortVoiceInput,
  notifyVoiceInputEdited,
} from './voice-input.js';
import {
  bindFullscreenButton,
  syncFullscreenButton,
  exitPanelFullscreen,
  isPanelFullscreen,
} from './panel-fullscreen.js';
import { getAllAgents } from './agent-store.js';
import {
  getAvailableModels,
  getAgentDisplayName,
  getAgentDisplayDesc,
  fetchKnowledgeCollections,
} from './agent-at-selector.js';
import { getOpenTabs } from './page-selector.js';
import { getState as getModelProfilesState, resolveAgentProviderFromState, requiresReasoningContentHistory, attachReasoningContentToHistory } from '../shared/model-profiles.js';
import { saveCustomQaSession, getCustomQaSession, deleteCustomQaSession } from '../storage/custom-qa-store.js';
import {
  getVisibleSkills,
  getSkillScopeLabel,
  getMcpServices,
  getSkillContextText,
  getMcpContextText,
} from './skill-selector.js';
import { PROMPT_ICON_SVG } from './prompt-manager.js';
import { createSpeakButton, stopSpeechWithin } from './message-speech.js';
import { buildArtifactsForMessage, showArtifactsModal, preFilterDeletedArtifacts, validateArtifactsAsync } from './artifacts-manager.js';

// 浮层自有文案：模块自注册，保证独立可测（不依赖 index.js 的注册时机）
registerTranslations('zh', {
  sidePanel: {
    popupTitle: '浮层解答',
    popupCustomTitle: '自定义问答',
    popupCustomPlaceholder: '想知道这段内容的什么？',
    popupFollowupPlaceholder: '继续追问...',
    popupSend: '发送',
    popupSendHint: 'Enter 发送，Shift+Enter 换行',
    popupStopTask: '停止生成',
    popupStopped: '已中断',
    popupLoading: '思考中...',
    popupCopy: '复制',
    popupCopied: '已复制到剪贴板',
    popupTransfer: '转入对话',
    popupTransferred: '已转入对话',
    popupRegenerate: '重新生成',
    popupExport: '导出',
    popupExportWord: '导出 Word',
    popupExportPdf: '导出 PDF',
    popupExportImage: '导出图片',
    popupExportMarkdown: '导出 Markdown',
    popupExportFailed: '导出失败，请重试',
    popupClose: '关闭（Ctrl/Cmd+点击直接销毁，不留存）',
    popupDestroyed: '自定义问答已销毁，不留存到收纳箱',
    popupMinimize: '最小化',
    popupRestore: '展开',
    popupStatusRunning: '执行中',
    popupStatusDone: '已完成',
    popupMiniRestoreHint: '点击展开「{title}」',
    popupCloseRunningTitle: '任务执行中',
    popupCloseRunningMessage: '当前任务仍在执行中，关闭后任务将中断，且无法再查看执行结果。确定要关闭吗？',
    popupRequestFailed: '请求失败',
    popupContextLabel: '上下文',
    popupContextTruncated: '（已截断）',
    popupSystemPrompt: '用户在阅读 AI 回答时选中了其中的片段，希望理解选中内容。请结合上下文，只针对选中片段回答，简洁清楚，不要展开与选中内容无关的长论述。',
    popupUseTools: '允许使用工具',
    popupUseToolsHint: '开启后由 AI 调用工具完成任务，浮层只显示执行中与最终结果',
    popupExecuting: '执行中...',
    popupStepThinking: '思考中...',
    popupStepTool: '正在调用 {name}',
    popupStatusSteps: '{count} 个操作',
    popupStatusStepsTitle: '本轮已执行 {count} 个操作',
    popupTurnSteps: '执行了 {count} 个操作',
    popupSelectedLabel: '选中内容',
    popupPromptHint: '方向键切换 · Enter发送 · Ctrl+Enter带入文本框',
    popupPromptEmpty: '暂无匹配的指令',
    popupAttachAdd: '添加图片或文件',
    popupAttachRemove: '移除',
    popupAttachExtracting: '解析中...',
    popupAttachFailed: '解析失败',
    popupImageNotEnabled: '请先在设置中开启图片识别',
    popupImageFailed: '图片处理失败',
    popupFileFailed: '文件解析失败: {error}',
    popupFileSelectorHint: '方向键切换 · Enter添加文件 · Esc取消',
    popupFileSelectorSearching: '搜索中...',
    popupFileSelectorEmpty: '没有匹配的文件',
    popupFileSelectorNoWorkspace: '暂无工作目录，请先连接 Agent',
    popupFileSelectorLoadFailed: '加载失败: {error}',
    popupAttachedImagesHint: '已附带 {count} 张图片，请结合图片内容回答。',
    popupFilesOmitted: '（其余文件内容因总长度限制已省略）',
    popupTokenUsageTitle: 'Token 消耗: {total} (Prompt: {prompt}, Completion: {completion})',
    popupAtPages: '网页',
    popupAtKnowledge: '知识库',
    popupAtAgents: '助手',
    popupAtModels: '模型',
    popupAtTabCount: '{label} ({count})',
    popupAtHint: '方向键切换 · Enter选中并关闭 · Esc取消',
    popupAtHintMulti: '方向键切换 · Enter选中并关闭 · Ctrl+Enter多选/反选 · Esc取消',
    popupAtMergedTitle: '聚合搜索 ({count})',
    popupAtNoMatch: '没有匹配的选项',
    popupAtKnowledgeEmpty: '暂无知识库',
    popupAtKnowledgeUnavailable: '知识库不可用',
    popupAtAssistantChip: '👤 助手：{name}',
    popupAtModelChip: '模型：{model}',
    popupAtPageChip: '🌐 网页：{title}',
    popupAtKnowledgeChip: '📚 知识库：{name}',
    popupAtRemove: '移除',
    popupAtCurrent: '当前',
    popupSlashPrompts: '指令',
    popupSlashSkills: '技能',
    popupSlashMcp: 'MCP',
    popupSlashTabCount: '{label} ({count})',
    popupSlashMergedTitle: '聚合搜索 ({count})',
    popupSlashHintMulti: '方向键切换 · Enter选中并关闭 · Ctrl+Enter多选/反选 · Esc取消',
    popupSlashNoMatch: '没有匹配的指令',
    popupSlashNoMatchSkill: '没有匹配的技能',
    popupSlashNoMatchMcp: '没有匹配的 MCP 服务',
    popupSlashNoSkills: '暂无可用技能',
    popupSlashNoMcp: '暂无可用 MCP 服务',
    popupSkillChip: '🧩 技能：{name}',
    popupMcpChip: '🔌 MCP：{name}',
    popupScrollBottom: '跳到最新内容',
    popupJumpToSession: '跳转到主会话',
    popupJumpSessionMissing: '主会话已不存在',
    popupSavedToArchive: '自定义问答已留存到「收纳箱 → 自定义问答」',
    popupUserCopy: '复制',
    popupUserEdit: '编辑',
    popupUserDelete: '删除',
    popupQuestionCopied: '已复制问题',
    popupDeleteConfirmTitle: '删除消息',
    popupDeleteConfirmMessage: '删除后该轮问答将从当前浮层历史中移除，且无法恢复。确定要删除吗？',
    popupQuotedContentLabel: '选中内容',
    popupNavTitle: '问题列表',
    popupNavPinLabel: '钉住',
    popupNavUnpinLabel: '取消钉住',
    popupNavPosition: '{current}/{total}',
    popupNavNoText: '（无标题）',
    popupNavInsert: '带入输入框',
    popupNavFork: '基于该问答分叉会话（含此轮 AI 回答）',
    popupFork: '从此处分叉会话（仅复制到此条消息）',
    popupForkSuffix: '分叉',
    popupForked: '已分叉为新窗口「{title}」',
    popupForkFailed: '分叉会话失败，请重试',
    popupScreenshot: '页面截图',
    popupScreenshotFull: '整页截图',
    popupScreenshotRegion: '区域截图',
    popupScreenshotSuccess: '截图成功',
    popupScreenshotFailed: '截图失败，请重试',
    popupScreenshotRegionFailed: '区域截图失败，请确保页面已加载且未被浏览器限制',
    popupScreenshotNoTab: '无法获取当前标签页',
  },
});

registerTranslations('en', {
  sidePanel: {
    popupTitle: 'Popup Answer',
    popupCustomTitle: 'Custom Question',
    popupCustomPlaceholder: 'What would you like to know about this?',
    popupFollowupPlaceholder: 'Ask a follow-up...',
    popupSend: 'Send',
    popupSendHint: 'Enter to send, Shift+Enter for a new line',
    popupStopTask: 'Stop generating',
    popupStopped: 'Interrupted',
    popupLoading: 'Thinking...',
    popupCopy: 'Copy',
    popupCopied: 'Copied to clipboard',
    popupTransfer: 'Move to chat',
    popupTransferred: 'Moved to chat',
    popupRegenerate: 'Regenerate',
    popupExport: 'Export',
    popupExportWord: 'Export Word',
    popupExportPdf: 'Export PDF',
    popupExportImage: 'Export image',
    popupExportMarkdown: 'Export Markdown',
    popupExportFailed: 'Export failed, please try again',
    popupClose: 'Close (Ctrl/Cmd+click to destroy without saving)',
    popupDestroyed: 'Custom Q&A destroyed and not saved',
    popupMinimize: 'Minimize',
    popupRestore: 'Expand',
    popupStatusRunning: 'Running',
    popupStatusDone: 'Completed',
    popupMiniRestoreHint: 'Click to expand "{title}"',
    popupCloseRunningTitle: 'Task in progress',
    popupCloseRunningMessage: 'The task is still running. Closing will interrupt it and you will not be able to view the result. Close anyway?',
    popupRequestFailed: 'Request failed',
    popupContextLabel: 'Context',
    popupContextTruncated: '(truncated)',
    popupSystemPrompt: 'The user selected a fragment while reading an AI answer and wants to understand it. Using the surrounding context, answer only about the selected fragment, concisely and clearly, without expanding into unrelated long discussion.',
    popupUseTools: 'Allow tools',
    popupUseToolsHint: 'Let the AI call tools. Only the running state and final result are shown.',
    popupExecuting: 'Running...',
    popupStepThinking: 'Thinking...',
    popupStepTool: 'Calling {name}',
    popupStatusSteps: '{count} actions',
    popupStatusStepsTitle: '{count} action(s) executed in this turn',
    popupTurnSteps: 'Executed {count} action(s)',
    popupSelectedLabel: 'Selected text',
    popupPromptHint: 'Arrow keys to switch · Enter to send · Ctrl+Enter to insert',
    popupPromptEmpty: 'No matching instructions',
    popupAttachAdd: 'Add image or file',
    popupAttachRemove: 'Remove',
    popupAttachExtracting: 'Extracting...',
    popupAttachFailed: 'Extraction failed',
    popupImageNotEnabled: 'Enable image recognition in settings first',
    popupImageFailed: 'Image processing failed',
    popupFileFailed: 'File extraction failed: {error}',
    popupFileSelectorHint: '↑↓ navigate · Enter attach · Esc cancel',
    popupFileSelectorSearching: 'Searching...',
    popupFileSelectorEmpty: 'No matching files',
    popupFileSelectorNoWorkspace: 'No workspace directory. Connect an Agent first.',
    popupFileSelectorLoadFailed: 'Load failed: {error}',
    popupAttachedImagesHint: '{count} image(s) attached; please use them when answering.',
    popupFilesOmitted: '(Remaining file contents omitted due to total length limit)',
    popupTokenUsageTitle: 'Token usage: {total} (Prompt: {prompt}, Completion: {completion})',
    popupAtPages: 'Pages',
    popupAtKnowledge: 'Knowledge',
    popupAtAgents: 'Assistants',
    popupAtModels: 'Models',
    popupAtTabCount: '{label} ({count})',
    popupAtHint: 'Arrow keys · Enter to select & close · Esc to cancel',
    popupAtHintMulti: 'Arrow keys · Enter to select & close · Ctrl+Enter to multi-select · Esc to cancel',
    popupAtMergedTitle: 'Search ({count})',
    popupAtNoMatch: 'No matching options',
    popupAtKnowledgeEmpty: 'No knowledge base',
    popupAtKnowledgeUnavailable: 'Knowledge unavailable',
    popupAtAssistantChip: '👤 Assistant: {name}',
    popupAtModelChip: 'Model: {model}',
    popupAtPageChip: '🌐 Page: {title}',
    popupAtKnowledgeChip: '📚 Knowledge: {name}',
    popupAtRemove: 'Remove',
    popupAtCurrent: 'Current',
    popupSlashPrompts: 'Instructions',
    popupSlashSkills: 'Skills',
    popupSlashMcp: 'MCP',
    popupSlashTabCount: '{label} ({count})',
    popupSlashMergedTitle: 'Search ({count})',
    popupSlashHintMulti: 'Arrow keys · Enter to select & close · Ctrl+Enter to multi-select · Esc to cancel',
    popupSlashNoMatch: 'No matching instructions',
    popupSlashNoMatchSkill: 'No matching skills',
    popupSlashNoMatchMcp: 'No matching MCP services',
    popupSlashNoSkills: 'No available skills',
    popupSlashNoMcp: 'No available MCP services',
    popupSkillChip: '🧩 Skill: {name}',
    popupMcpChip: '🔌 MCP: {name}',
    popupScrollBottom: 'Scroll to latest',
    popupJumpToSession: 'Open source session',
    popupJumpSessionMissing: 'The source session no longer exists',
    popupSavedToArchive: 'Custom Q&A saved to Storage → Q&A',
    popupUserCopy: 'Copy',
    popupUserEdit: 'Edit',
    popupUserDelete: 'Delete',
    popupQuestionCopied: 'Question copied',
    popupDeleteConfirmTitle: 'Delete message',
    popupDeleteConfirmMessage: 'This Q&A turn will be removed from the popup history and cannot be recovered. Delete anyway?',
    popupQuotedContentLabel: 'Selected content',
    popupNavTitle: 'Questions',
    popupNavPinLabel: 'Pin',
    popupNavUnpinLabel: 'Unpin',
    popupNavPosition: '{current}/{total}',
    popupNavNoText: '(Untitled)',
    popupNavInsert: 'Fill input box',
    popupNavFork: 'Fork session from this Q&A (including this answer)',
    popupFork: 'Fork session from here (copy up to this message only)',
    popupForkSuffix: 'Fork',
    popupForked: 'Forked into a new window "{title}"',
    popupForkFailed: 'Failed to fork session, please retry',
    popupScreenshot: 'Page screenshot',
    popupScreenshotFull: 'Full page screenshot',
    popupScreenshotRegion: 'Region screenshot',
    popupScreenshotSuccess: 'Screenshot captured',
    popupScreenshotFailed: 'Screenshot failed, please retry',
    popupScreenshotRegionFailed: 'Region screenshot failed. Make sure the page is loaded and not restricted by the browser.',
    popupScreenshotNoTab: 'Unable to get the current tab',
  },
});

// 上下文 token 预算（超出时以选中点为中心截断）
const CONTEXT_TOKEN_BUDGET = 1500;
// 「允许使用工具」开关偏好的持久化 key
const STORAGE_POPUP_USE_TOOLS = 'selectionPopupUseTools';
// 浮层单文件 / 单轮附件文件内容总字符上限（与纯函数、窗口实例共用）
const POPUP_FILE_MAX_TEXT = 50000;
const POPUP_FILES_TOTAL_MAX_CHARS = 60000;
// 输入区主按钮图标：空闲为发送，执行中切换为停止
const POPUP_SEND_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor"><path d="M12 4l-1.41 1.41L16.17 11H4v2h12.17l-5.58 5.59L12 20l8-8-8-8z"/></svg>';
const POPUP_STOP_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect></svg>';

// ==================== 纯函数（可独立单测） ====================

// 推荐追问的修饰键提示按平台区分（与主会话同一口径）
function isMacPlatform() {
  try {
    const nav = globalThis.navigator;
    if (!nav) return false;
    const platform = nav.userAgentData?.platform || nav.platform || nav.userAgent || '';
    return /mac/i.test(String(platform));
  } catch {
    return false;
  }
}

/**
 * 归一化渲染后消息的空白：已渲染的 Markdown（表格/代码块等）其 textContent 会带大量
 * 连续换行与缩进空格，直接拼进对话消息会撑出整屏空白行。
 * 规则：行内连续空白压成单个空格；换行符两侧空白去掉；3+ 连续换行压成一个空行。
 */
function normalizeContextWhitespace(text) {
  return (text || '')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * 从选中位置提取上下文（所在整条消息文本 + 预算截断）
 * @param {Range} range - 选中的 Range
 * @param {string} selectedText - 选中文本
 * @returns {{ context: string, truncated: boolean }}
 */
export function extractSelectionContext(range, selectedText) {
  if (!range) return { context: '', truncated: false };

  // 反查选中节点所属的消息元素（主会话消息或浮层内某轮问答/问题气泡）
  const anchorNode = range.startContainer;
  const anchorEl = anchorNode?.nodeType === 1 ? anchorNode : anchorNode?.parentElement;
  const messageEl = anchorEl?.closest?.('.message, .sap-turn-answer, .sap-turn-q-text');
  if (!messageEl) return { context: '', truncated: false };

  const fullText = normalizeContextWhitespace(messageEl.textContent);
  if (!fullText) return { context: '', truncated: false };

  // 预算内直接返回整条消息
  const tokens = estimateTokens(fullText);
  if (tokens <= CONTEXT_TOKEN_BUDGET) {
    return { context: fullText, truncated: false };
  }

  // 超预算：以选中点在消息中的偏移位置为中心，向两侧扩展截取
  const selOffset = fullText.indexOf(selectedText);
  const centerPos = selOffset >= 0 ? selOffset + selectedText.length / 2 : fullText.length / 2;

  // 二分搜索合适的窗口大小
  const halfBudget = CONTEXT_TOKEN_BUDGET / 2;
  let windowSize = Math.floor(fullText.length * CONTEXT_TOKEN_BUDGET / Math.max(tokens, 1));
  // 确保选中内容在窗口内
  let start = Math.max(0, Math.floor(centerPos - windowSize / 2));
  let end = Math.min(fullText.length, start + windowSize);
  // 如果选中内容被截掉，调整窗口
  if (selOffset >= 0) {
    const selEnd = selOffset + selectedText.length;
    if (selOffset < start) start = Math.max(0, selOffset - 50);
    if (selEnd > end) end = Math.min(fullText.length, selEnd + 50);
  }

  let context = fullText.slice(start, end).trim();
  // 最终校验 token 预算
  if (estimateTokens(context) > CONTEXT_TOKEN_BUDGET) {
    const ratio = CONTEXT_TOKEN_BUDGET / estimateTokens(context);
    context = context.slice(0, Math.floor(context.length * ratio));
  }

  return { context, truncated: true };
}

export function buildPopupMessages(selectedText, contextText, promptContent, truncated) {
  const systemContent = t('sidePanel.popupSystemPrompt');

  let userContent = '';
  if (contextText) {
    userContent += `[${t('sidePanel.popupContextLabel')}${truncated ? t('sidePanel.popupContextTruncated') : ''}]\n${contextText}\n\n`;
  }
  userContent += `[${t('sidePanel.selectedContentLabel')}]\n${selectedText}\n\n`;
  userContent += `[${t('sidePanel.userQuestionLabel')}]\n${promptContent}`;

  return [
    { role: 'system', content: systemContent },
    { role: 'user', content: userContent },
  ];
}

/**
 * 把浮层本轮已解析完成的文件内容拼成上下文文本
 * 工作目录文件额外保留路径标记，便于模型知道来源
 * @param {Array} files - 文件附件条目
 * @returns {string} 拼接后的文件内容文本（无文件时返回空串）
 */
export function buildPopupFileContent(files) {
  const done = (files || []).filter((f) => f && f.status === 'done');
  if (done.length === 0) return '';
  const parts = [];
  let remainingChars = POPUP_FILES_TOTAL_MAX_CHARS;
  let omitted = false;
  for (let i = 0; i < done.length; i++) {
    if (remainingChars <= 0) {
      omitted = true;
      break;
    }
    const file = done[i];
    const rawText = file.text || '';
    const charLimit = Math.min(POPUP_FILE_MAX_TEXT, remainingChars);
    let text = rawText;
    if (rawText.length > charLimit) {
      text = rawText.substring(0, charLimit) + '\n' + t('fileExtract.truncated');
      // charLimit 小于单文件上限 → 说明被总长度预算截断；单文件本身撑满上限不算总长度省略
      if (charLimit < POPUP_FILE_MAX_TEXT) omitted = true;
    }
    remainingChars -= Math.min(rawText.length, charLimit);
    const header = file.path
      ? `${t('fileExtract.workspaceFileMarker', { path: file.path, name: file.name })}\n`
      : '';
    parts.push(header + t('fileExtract.fileContentMarker', { name: file.name }) + '\n' + text);
  }
  const content = '\n\n' + parts.join('\n\n---\n\n');
  return omitted ? content + '\n\n' + t('sidePanel.popupFilesOmitted') : content;
}

/**
 * 按 token 预算裁剪浮层多轮历史（从最新轮次往前保留完整问答对）
 * 历史轮次中的图片在送入模型前剥离，避免每次追问重复传输旧图 base64
 * @param {Array<{role:string, content:any}>} history - 按 user/assistant 成对排列的历史消息
 * @param {number} budget - 允许占用的 token 预算
 * @returns {Array<{role:string, content:any}>}
 */
export function selectPopupHistoryForBudget(history, budget) {
  if (!Array.isArray(history) || history.length === 0 || budget <= 0) return [];
  const stripped = history.map((m) => ({
    ...m,
    content: stripImagesFromContent(m.content),
  }));
  const pairs = [];
  for (let i = 0; i + 1 < stripped.length; i += 2) {
    pairs.push([stripped[i], stripped[i + 1]]);
  }
  const kept = [];
  let used = 0;
  for (let i = pairs.length - 1; i >= 0; i--) {
    const pair = pairs[i];
    const tokens = estimateMessagesTokens(pair);
    // 只保留完整且落在预算内的最近轮次；最近一轮本身超预算时整体丢弃，避免总上下文超限
    if (used + tokens > budget) break;
    kept.unshift(pair[0], pair[1]);
    used += tokens;
  }
  return kept;
}

/**
 * 归一化浮层单轮 Token 消耗：兼容 API 原始 usage（snake_case）与汇总对象（camelCase）
 * @param {Object|null} usage
 * @returns {{ promptTokens: number, completionTokens: number, totalTokens: number } | null}
 */
export function normalizePopupTokenUsage(usage) {
  if (!usage) return null;
  const promptTokens = Number(usage.prompt_tokens ?? usage.promptTokens ?? 0) || 0;
  const completionTokens = Number(usage.completion_tokens ?? usage.completionTokens ?? 0) || 0;
  const totalTokens = Number(usage.total_tokens ?? usage.totalTokens ?? 0) || (promptTokens + completionTokens);
  if (totalTokens <= 0) return null;
  return { promptTokens, completionTokens, totalTokens };
}

// ==================== 浮层实例（多窗口） ====================

/**
 * 创建一个浮层窗口实例。
 * 窗口的 DOM、请求状态、多轮历史、附件与选择器状态全部收在实例内部；
 * 模块级只负责窗口层级、Esc 关闭最前窗口与流式消息路由，因此多个窗口可并存互不干扰。
 */
function createPopupInstance() {
  // 实例对外句柄：模块级路由与全局语音回调通过它间接操作窗口，不直接接触内部状态
  const api = {
    el: null,
    openPrompt: null,
    openCustom: null,
    openRecord: null,
    getRecordId: null,
    bringToFront: null,
    close: null,
    isVisible: null,
    handleStreamMessage: null,
    syncUseToolsPref: (value) => syncUseToolsPref(value),
    refreshInputState: () => updateSendState(),
    updateVoiceButton: (armed) => updatePopupVoiceButton(armed),
    onVoiceIdle: () => { if (popupVoiceOwned) restorePopupVoiceState(); },
    onVoiceDraft: () => { if (!isPopupVisible()) return; autoResizeInput(); updateSendState(); },
    cancelOnPageHide: () => cancelOnPageHide(),
  };

  // 本窗口 DOM（每次打开新建，关闭即销毁）
  let popupEl = null;
  // 输入框内联补全实例（每次打开新建，关闭时销毁，避免 window 级监听跨实例累积）
  let popupInlineCompletion = null;
  // 实例级事件解绑信号：关闭窗口时统一移除挂在 document/window 上的拖拽与缩放监听
  let instanceAbort = null;
  let currentSessionId = null;
  let currentResult = '';
  // ===== 来源会话快照（打开浮层那一刻取，之后不再跟随） =====
  // 浮层是「基于某段上下文」的旁支：用户可能打开它之后切去别的会话做别的事，
  // 此时工作目录 / 助手 / 模型都必须仍是打开时那个会话的，
  // 否则提示词里注入的目录与后台实际执行的目录都会变成新会话的 —— 上下文就串了。
  let sourceSessionId = null;
  let sourceAgentId = null;
  let sourceAgentToolIds = null;
  let sourceAgentSkillIds = null;
  let sourceAgentMcpExcludedServerIds = null;
  let sourceModel = '';
  let sourceImageModel = '';
  // 采样参数也是会话级的（每个会话有自己的温度/核采样），一并快照
  let sourceTemperature = null;
  let sourceTopP = null;
  let sourceReasoningEffort = null;

  // 当前问题文案：预置指令取其 content，自定义问答取用户输入。两种模式共用一条请求链路。
  let currentQuestion = '';
  // 自定义问答模式：打开时先展示输入框，用户输入后才发请求
  let isCustomMode = false;
  let currentSelectedText = '';
  let currentContextText = '';
  let currentTruncated = false;
  let isStreaming = false;
  // 最小化：收起为状态胶囊（按窗口右上角原地收起），DOM 与在途任务全部保留，点击胶囊恢复原窗口
  let minimized = false;
  // 收起前的窗口位置：展开时反向还原回原处（胶囊是往窗口右上角收的，展开再长回原位）
  let preMinimizePos = null;
  // 收起后胶囊又被拖动过：展开时以胶囊当前位置为准，不再回到收起前的窗口位置
  let miniDragged = false;
  // 拖动胶囊后紧跟着的那次 click 不能当成「点胶囊展开」（否则拖完立刻弹开）
  let suppressMiniClickUntil = 0;
  // 当前窗口标题（最小化后标题栏改为展示执行状态，恢复时用这份原文还原）
  let popupTitleText = '';
  // 自定义问答是否允许调用工具：初始值来自全局偏好，仅自定义模式生效
  let useTools = popupUseToolsPref;
  // 推荐追问：在途请求（关闭窗口/发起新一轮时中断，避免结果挂到别的轮次）
  let followupController = null;
  let followupSeq = 0;
  // 关闭推荐追问的确认框是否在途（防止重复弹确认）
  let followupDismissing = false;
  // 导出菜单（fixed 定位挂在窗口上，避免被内容区滚动裁剪）
  let exportMenuEl = null;
  let exportMenuAbort = null;
  // 输入区截图菜单（整页 / 区域）
  let shotMenuEl = null;
  let shotMenuAbort = null;
  // 本轮已发送的用户消息（DONE 时与答案一起写入多轮历史）
  let pendingUserContent = '';
  // 当前浮层内的多轮问答历史：关闭/重新打开浮层即清空
  let popupHistory = [];
  // 历史条数上限（user/assistant 成对追加，偶数裁剪不会拆散问答对）
  const POPUP_HISTORY_LIMIT = 8;
  // 输入历史浏览下标（-1 表示未在浏览历史）；与主输入框共用 state.inputHistory
  let inputHistoryIndex = -1;
  // / 选择器（指令 + 技能 + MCP）状态
  let popupPromptResults = [];
  let popupPromptIndex = -1;
  let popupPromptTab = 'prompts';
  let popupPromptMerged = false;
  let popupPromptToken = 0;
  let popupPromptData = null;
  let popupPromptDataPromise = null;
  let popupSelectedSkills = [];       // [{ name, description, type, stepCount, parameters, enabled }]
  let popupSelectedMcpServices = [];  // [{ serverId, serverName, toolCount }]
  // 最近一轮发送时使用的 @ / / 选择快照：仅用于「重新生成」沿用同一轮配置
  let lastTurnAtSelection = null;
  // @ 选择器（助手/模型/网页/知识库）状态：选中项仅作用于当前浮层会话，不影响主会话
  let popupAtTab = 'pages';
  let popupAtResults = [];
  let popupAtIndex = -1;
  let popupAtMerged = false;
  let popupAtToken = 0;
  let popupAtData = null;
  let popupAtDataPromise = null;
  let popupSelectedAgent = null;   // { id, name, icon, systemPrompt, toolIds, skillIds, mcpExcludedServerIds, model, temperature, topP }
  let popupSelectedModel = null;   // { name, profileId, providerName }
  let popupSelectedPage = null;    // { id, title, url }
  let popupKnowledgeRefs = [];     // [{ id, name, enabled }]
  // 语音输入是否由浮层发起（用于归还录音条与输入目标）
  let popupVoiceOwned = false;
  // 录音条被临时搬进浮层前的原位置（关闭/结束时归位）
  let voiceBarHome = null;
  // 上一轮请求实际是否带工具（重新生成沿用同一模式，避免持久化开关改变首轮预置提问语义）
  let lastRequestWithTools = false;
  // 用户是否已在本次面板生命周期内手动改过工具开关（避免异步偏好加载覆盖用户选择）
  let useToolsPrefDirty = false;
  // 当前正在流式输出的那一轮 DOM / 数据（多轮问答历史流中只更新这一轮的答案区）
  let currentTurnEl = null;
  let currentTurnAnswerEl = null;
  // 界面历史流中的全部轮次（含问题、答案、附件快照、操作按钮）
  let popupTurns = [];
  let currentTurnData = null;
  // ===== 浮层内再次划词：选中内容上下文 chips 与逐级浮窗菜单 =====
  // 基础选中内容（打开浮层时带进来的那段）；额外划词追加进 popupExtraSelections
  let popupBaseSelection = { text: '', context: '', truncated: false };
  let popupExtraSelections = [];
  let popupSelectionMenuEl = null;
  let popupSelectionMenuText = '';
  let popupSelectionMenuRange = null;
  let popupSelectionMenuContext = { context: '', truncated: false };
  let popupSelectionMenuMouseX = 0;
  let popupSelectionMenuMouseY = 0;
  // 「在当前会话中执行」时本轮单独携带的选中引用（不进入输入区 chips，发送后即消耗）
  let pendingPromptSelection = null;
  // 重新生成时还原该轮引用内容展示
  let pendingQuoteSelection = null;

  // ===== 留存（收纳箱 → 自定义问答） =====
  // 记录 id：新开自定义问答时生成，从收纳箱恢复时沿用，保证续聊覆盖同一条记录
  let recordId = null;
  let recordCreatedAt = null;
  // 记录标题覆盖（分叉会话保留「- 分叉」后缀，后续续聊保存不被首条问题覆盖回去）
  let recordTitle = '';
  // 分叉元信息：记录来源自定义问答记录与分叉点
  let forkMetadata = null;
  // 本次打开期间是否有新的完成轮次：没有新轮次时关闭不重写记录，避免无意义写盘
  let recordDirty = false;
  // 在途落库任务：销毁记录前需等它们结束，避免旧写盘晚于删除完成把记录“复活”
  const pendingPersistPromises = new Set();

  // ==================== 浮层附件与 $ 工作目录文件选择器 ====================
  // 浮层自有图片/文件附件（不复用主输入框 state，避免污染主输入区）
  let popupImages = [];
  let popupFiles = [];
  // 上一轮发送用掉的附件快照：重新生成时需要带上同一批附件
  let lastTurnImages = [];
  let lastTurnFiles = [];
  // 附件代数：清空浮层/关闭时递增，丢弃仍在途的异步解析结果
  let popupAttachmentVersion = 0;
  // $ 工作目录文件选择器状态
  let popupFileResults = [];
  let popupFileIndex = -1;
  let popupFileSearchSeq = 0;
  let popupFileSearchTimer = null;
  const POPUP_FILE_MAX_VISIBLE = 30;
  // 浮层上下文预算：输出预留 + 安全余量（与主会话 trimMessagesByBudget 同口径）
  const POPUP_OUTPUT_RESERVE_TOKENS = 4096;
  const POPUP_SAFETY_MARGIN_TOKENS = 1000;

  // ==================== 浮层 UI ====================

  function ensurePopupEl() {
    if (popupEl) return popupEl;

    popupEl = document.createElement('div');
    popupEl.className = 'selection-answer-popup';
    popupEl.dataset.popupInstance = String(Date.now()) + Math.random().toString(36).slice(2, 6);
    popupEl.innerHTML = `
      <div class="sap-header">
        <span class="sap-mini-status" aria-hidden="true"></span>
        <span class="sap-title"></span>
        <div class="sap-header-actions">
          <button class="sap-jump-btn" type="button" style="display:none;">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17L17 7"/><path d="M9 7h8v8"/></svg>
          </button>
          <button class="sap-min-btn" type="button"></button>
          <button class="sap-fs-btn" type="button"></button>
          <button class="sap-close" title="">&times;</button>
        </div>
      </div>
      <div class="sap-body">
        <div class="sap-selection">
          <div class="sap-selection-label"></div>
          <div class="sap-selection-text"></div>
        </div>
        <div class="sap-answer"></div>
        <div class="sap-scroll-bottom">
          <button class="sap-scroll-bottom-btn" type="button">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polyline points="6 9 12 15 18 9"/>
            </svg>
            <span class="sap-scroll-bottom-badge"></span>
          </button>
        </div>
      </div>
      <div class="sap-nav" style="display:none;">
        <button class="sap-nav-handle" type="button" aria-pressed="false">
          <span class="sap-nav-density" aria-hidden="true"></span>
        </button>
        <div class="sap-nav-panel" role="navigation">
          <div class="sap-nav-header">
            <span class="sap-nav-title"></span>
            <button class="sap-nav-pin" type="button"></button>
            <span class="sap-nav-count"></span>
          </div>
          <div class="sap-nav-list"></div>
        </div>
      </div>
      <div class="sap-status" hidden>
        <span class="sap-loading-spinner sap-status-spinner" aria-hidden="true"></span>
        <div class="sap-status-main">
          <span class="sap-status-text"></span>
          <span class="sap-status-params" hidden></span>
        </div>
        <span class="sap-status-count" hidden></span>
        <button class="sap-status-stop sap-loading-stop" type="button" title="${escapeHtml(t('sidePanel.popupStopTask'))}" aria-label="${escapeHtml(t('sidePanel.popupStopTask'))}"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect></svg></button>
      </div>
      <div class="sap-input-area">
        <div class="sap-at-selector">
          <div class="sap-at-tabs prompt-dropdown-tabs"></div>
          <div class="sap-at-header sap-prompt-header"></div>
          <div class="sap-at-list sap-prompt-list"></div>
        </div>
        <div class="sap-prompt-selector">
          <div class="sap-slash-tabs prompt-dropdown-tabs"></div>
          <div class="sap-prompt-header"></div>
          <div class="sap-prompt-list"></div>
        </div>
        <div class="sap-file-selector">
          <div class="sap-file-header"></div>
          <div class="sap-file-list"></div>
        </div>
        <div class="sap-attachments" style="display:none;">
          <div class="sap-attachment-images"></div>
          <div class="sap-attachment-files"></div>
        </div>
        <div class="sap-selection-chips" style="display:none;"></div>
        <div class="sap-at-chips" style="display:none;"></div>
        <div class="sap-input-box">
          <textarea class="sap-input" rows="1"></textarea>
          <div class="sap-input-toolbar">
            <div class="sap-input-toolbar-left">
              <button class="sap-attach-btn" type="button">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
              </button>
              <button class="sap-screenshot-btn" type="button">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
              </button>
              <span class="sap-toolbar-divider" aria-hidden="true"></span>
              <label class="sap-tools sap-tools-switch">
                <input type="checkbox" class="sap-tools-checkbox" />
                <span class="sap-switch-track"><span class="sap-switch-thumb"></span></span>
                <span class="sap-tools-label"></span>
              </label>
            </div>
            <div class="sap-input-actions">
              <button class="sap-voice-btn" type="button" style="display:none;" aria-pressed="false">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/></svg>
              </button>
              <button class="sap-send" type="button">
                <svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor"><path d="M12 4l-1.41 1.41L16.17 11H4v2h12.17l-5.58 5.59L12 20l8-8-8-8z"/></svg>
              </button>
            </div>
          </div>
        </div>
        <input type="file" class="sap-file-input" multiple hidden>
      </div>
      <div class="sap-resize-handle sap-resize-n" data-resize="n"></div>
      <div class="sap-resize-handle sap-resize-s" data-resize="s"></div>
      <div class="sap-resize-handle sap-resize-e" data-resize="e"></div>
      <div class="sap-resize-handle sap-resize-w" data-resize="w"></div>
      <div class="sap-resize-handle sap-resize-ne" data-resize="ne"></div>
      <div class="sap-resize-handle sap-resize-nw" data-resize="nw"></div>
      <div class="sap-resize-handle sap-resize-sw" data-resize="sw"></div>
      <div class="sap-resize-handle sap-resize-se" data-resize="se">
        <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M11 5L5 11M11 9L9 11"/></svg>
      </div>
    `;
    document.body.appendChild(popupEl);
    api.el = popupEl;
    instanceAbort = new AbortController();
    // 点击窗口任意位置即置顶：多窗口并存时由用户决定谁在前
    popupEl.addEventListener('pointerdown', () => bringPopupToFront(popupEl), { capture: true, signal: instanceAbort.signal });
    // 执行中状态条的中断按钮：始终固定在窗口上方，不随内容区滚动
    popupEl.querySelector('.sap-status-stop')?.addEventListener('click', stopPopupTask);

    // 关闭（叉号）：按住 Ctrl/Cmd 点击直接销毁，不留存到收纳箱
    popupEl.querySelector('.sap-close').addEventListener('click', (e) => {
      closePopup(e.ctrlKey || e.metaKey ? { destroy: true } : undefined);
    });
    // 最小化：收起为右上角胶囊，任务照常执行；胶囊内再点一次恢复
    popupEl.querySelector('.sap-min-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      setMinimized(!minimized);
    });
    // 胶囊形态下点标题栏空白处即可展开（刚拖动完的那次 click 除外）
    popupEl.querySelector('.sap-header').addEventListener('click', (e) => {
      if (!minimized) return;
      if (e.target.closest('button')) return;
      if (Date.now() < suppressMiniClickUntil) return;
      setMinimized(false);
    });
    // 视口缩小（浏览器窗口 / 侧栏 / 独立窗口尺寸变化）后浮层可能落到可视区外
    window.addEventListener('resize', () => {
      if (minimized) clampMiniToViewport();
      else clampPopupToViewport();
    }, { signal: instanceAbort.signal });
    // 复制 / 转入对话 / 重新生成按钮已按轮次附着在每条回答下方（由 appendPopupTurn 创建并绑定）
    // 自定义提问/连续追问：输入后 Enter 或点发送
    initAskInput();
    // @ 选择器（助手/模型/网页/知识库）与已选 chips
    initPopupAtSelector();
    renderPopupAtChips();
    // 工具开关：仅自定义模式可见，控制本轮是否带工具执行
    initToolsToggle();
    // 浮层内语音输入（复用主输入框的语音链路，录音期间临时接管目标）
    initPopupVoice();
    // 图片/文件附件：粘贴截图、上传、拖拽、$ 引用工作目录文件
    initPopupAttachments();
    // 页面截图：整页 / 自定义区域，结果作为浮层图片附件
    initPopupScreenshot();
    // 浮层内划词：弹出与主会话一致的菜单，可逐级打开下一级浮层/追加选中内容
    initPopupSelectionMenu();
    // 全屏切换：右上角按钮 + 双击标题栏（与其它侧边浮层同一套语义）
    bindFullscreenButton(
      popupEl.querySelector('.sap-fs-btn'),
      popupEl,
      { headerEl: popupEl.querySelector('.sap-header') }
    );
    // 拖拽
    initDrag(popupEl.querySelector('.sap-header'));
    // 拖拽调整窗口大小（边缘/四角）
    initResize();
    // 滚动区：跟踪用户是否主动上滚，回答完成后据此决定是否回顶到最新回答
    initPopupScrollTracking();
    // 一键滚到底部（与主会话同一套交互）：用户上滚时浮出，点击回到最新内容
    initPopupScrollBottomButton();
    // 左侧问题列表：悬停展开、可钉住，点击条目定位到对应问答
    initPopupQuestionNav();
    // 跳到来源主会话：当前已在主会话时隐藏
    initSessionJumpButton();
    // 最小化按钮图标/文案初始化
    syncMiniUI();

    return popupEl;
  }

  // 回答完成后回顶的判定状态：流式过程中用户主动上滚查看旧内容时，结束时不抢回视口
  let popupUserScrolledUp = false;
  // 用户上滚期间是否有新内容到达：决定按钮右上角状态点是否点亮（与主会话一致）
  let popupHasPendingContent = false;
  let popupLastUserScrollIntent = 0;
  const POPUP_USER_SCROLL_INTENT_MS = 600;
  const POPUP_SCROLL_BOTTOM_TOLERANCE = 80;
  // 「滚到底部」按钮状态刷新帧（流式 chunk 合并为每帧一次）
  let popupScrollBtnRaf = 0;

  // ===== 左侧问题列表（参考主会话消息跳转：把手悬停展开/可钉住，点击定位到对应问答） =====
  let popupNavEl = null;
  let popupNavPinned = false;
  let popupNavHideTimer = null;
  let popupNavPointerInPanel = false;
  let popupNavBuckets = [];
  const POPUP_NAV_RAIL_HEIGHT = 64;

  function markPopupUserScrollIntent() {
    popupLastUserScrollIntent = Date.now();
  }

  function initPopupScrollTracking() {
    const body = popupEl?.querySelector('.sap-body');
    if (!body) return;
    ['wheel', 'touchmove', 'pointerdown', 'mousedown'].forEach((evt) => {
      body.addEventListener(evt, markPopupUserScrollIntent, { passive: true });
    });
    body.addEventListener('keydown', (e) => {
      if (['PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'Home', 'End', ' '].includes(e.key)) {
        markPopupUserScrollIntent();
      }
    });
    body.addEventListener('scroll', () => {
      const atBottom = body.scrollHeight - body.scrollTop - body.clientHeight < POPUP_SCROLL_BOTTOM_TOLERANCE;
      if (atBottom) {
        popupUserScrolledUp = false;
        popupHasPendingContent = false;
      } else if (Date.now() - popupLastUserScrollIntent < POPUP_USER_SCROLL_INTENT_MS) {
        popupUserScrolledUp = true;
      }
      updatePopupScrollButton();
    }, { passive: true });
  }

  /** 立即刷新「滚到底部」按钮显隐与右上角新内容状态点 */
  function updatePopupScrollButton() {
    const body = popupEl?.querySelector('.sap-body');
    const btn = popupEl?.querySelector('.sap-scroll-bottom-btn');
    if (!body || !btn) return;
    // 左侧问题列表跟随滚动位置更新当前高亮并对齐位置
    if (popupNavEl && popupNavEl.style.display !== 'none') updatePopupNavActive();
    const badge = btn.querySelector('.sap-scroll-bottom-badge');
    // 平滑回底动画期间不要因为中途经过中部又闪出按钮
    if (Date.now() < popupAutoScrollUntil) {
      btn.classList.remove('visible');
      if (badge) badge.classList.remove('active', 'pulsing');
      return;
    }
    const atBottom = body.scrollHeight - body.scrollTop - body.clientHeight < POPUP_SCROLL_BOTTOM_TOLERANCE;
    if (atBottom) popupHasPendingContent = false;
    btn.classList.toggle('visible', !atBottom);
    if (badge) {
      // 任务执行中也要有状态：只要按钮可见（用户离开底部），执行中即脉冲；
      // 执行结束后若无未看新内容则熄灭，有则保留静态圆点。
      const showBadge = !atBottom && (isStreaming || popupHasPendingContent);
      badge.classList.toggle('active', showBadge);
      badge.classList.toggle('pulsing', showBadge && isStreaming);
    }
  }

  /** 合并到下一帧刷新按钮：流式输出每块都会重建内容，避免每块同步读一次布局 */
  function schedulePopupScrollButtonUpdate() {
    if (popupScrollBtnRaf) return;
    if (typeof requestAnimationFrame !== 'function') {
      updatePopupScrollButton();
      return;
    }
    popupScrollBtnRaf = requestAnimationFrame(() => {
      popupScrollBtnRaf = 0;
      updatePopupScrollButton();
    });
  }

  // 「滚到底部」按钮可横向拖拽并吸附到左/中/右三档（与主会话同一套交互）
  const POPUP_SCROLL_POS_KEY = 'popupScrollBtnPosition';

  function initPopupScrollBottomButton() {
    const btn = popupEl?.querySelector('.sap-scroll-bottom-btn');
    if (!btn) return;

    // 恢复上次拖拽吸附的位置（插件级存储；旧 localStorage 值首次读取时迁移）
    let posDirty = false;
    const applySavedPos = (pos) => {
      const valid = (pos === 'left' || pos === 'center' || pos === 'right') ? pos : 'center';
      btn.classList.remove('pos-left', 'pos-center', 'pos-right');
      btn.classList.add(`pos-${valid}`);
    };
    btn.classList.add('pos-center');
    void getUiPref(POPUP_SCROLL_POS_KEY, POPUP_SCROLL_POS_KEY, 'center').then((savedPos) => {
      if (posDirty) return;
      applySavedPos(savedPos);
    });

    // ---------- 拖拽相关状态 ----------
    let dragActive = false;
    let dragStartX = 0;
    let dragStartLeft = 0;
    let dragMoved = false;
    let dragLastLeft = 0;
    let dragStarted = false;
    // 拖拽结束浏览器仍会补发一次 click，需要吞掉，避免拖完又触发回底
    let justDragged = false;

    const getWrap = () => popupEl?.querySelector('.sap-scroll-bottom');

    /** 拖拽结束 → 吸附到最近的左/中/右三档并持久化 */
    function snapToNearest() {
      const wrap = getWrap();
      if (!wrap) return;
      const cw = wrap.clientWidth;
      // 与 CSS 的贴边尺度对齐：左右各留 6px，中间取 1/2
      const edge = btn.offsetWidth / 2 + 6;
      const positions = { left: edge, center: cw / 2, right: Math.max(edge, cw - edge) };
      let best = 'center';
      let bestDist = Infinity;
      for (const [key, val] of Object.entries(positions)) {
        const dist = Math.abs(dragLastLeft - val);
        if (dist < bestDist) { bestDist = dist; best = key; }
      }
      posDirty = true;
      btn.classList.remove('pos-left', 'pos-center', 'pos-right');
      btn.classList.add(`pos-${best}`);
      btn.style.left = '';
      btn.style.marginLeft = '';
      btn.style.right = '';
      setUiPref(POPUP_SCROLL_POS_KEY, best);
    }

    /** 首次实质移动后切换为内联 left，自由跟手 */
    function switchToInlineLeft() {
      posDirty = true;
      const wrap = getWrap();
      const btnRect = btn.getBoundingClientRect();
      const wrapRect = wrap ? wrap.getBoundingClientRect() : null;
      const currentLeft = wrapRect ? btnRect.left - wrapRect.left + btnRect.width / 2 : dragStartX;
      btn.classList.remove('pos-left', 'pos-center', 'pos-right');
      // 内部统一用「按钮中心」参与计算，落到 left 时要减去半径，否则右侧会溢出产生横向滚动条
      btn.style.left = `${currentLeft - btnRect.width / 2}px`;
      btn.style.marginLeft = '0';
      btn.style.right = 'auto';
      btn.classList.add('dragging');
      dragStartLeft = currentLeft;
      dragStarted = true;
    }

    function onDragStart(e) {
      if (e.type === 'mousedown' && e.button !== 0) return;
      e.preventDefault();
      dragActive = true;
      dragMoved = false;
      dragStarted = false;
      justDragged = false;
      dragStartX = e.touches ? e.touches[0].clientX : e.clientX;
    }

    function onDragMove(e) {
      if (!dragActive) return;
      const clientX = e.touches ? e.touches[0].clientX : e.clientX;
      if (!dragStarted) {
        if (Math.abs(clientX - dragStartX) <= 3) return;
        dragMoved = true;
        switchToInlineLeft();
      }
      const wrap = getWrap();
      if (!wrap) return;
      const halfW = btn.offsetWidth / 2;
      let newLeft = dragStartLeft + (clientX - dragStartX);
      // 边界限制：按钮中心不能超出内容区（左右各留半个按钮）
      newLeft = Math.max(halfW, Math.min(wrap.clientWidth - halfW, newLeft));
      dragLastLeft = newLeft;
      btn.style.left = `${newLeft - halfW}px`;
    }

    function onDragEnd() {
      if (!dragActive) return;
      dragActive = false;
      if (dragMoved) {
        btn.classList.remove('dragging');
        snapToNearest();
        justDragged = true;
        // click 在 mouseup 之后同步触发，下一轮事件循环再复位
        setTimeout(() => { justDragged = false; }, 0);
      }
      dragMoved = false;
      dragStarted = false;
    }

    btn.addEventListener('mousedown', onDragStart);
    btn.addEventListener('touchstart', onDragStart, { passive: false });
    document.addEventListener('mousemove', onDragMove, { signal: instanceAbort?.signal });
    document.addEventListener('touchmove', onDragMove, { passive: false, signal: instanceAbort?.signal });
    document.addEventListener('mouseup', onDragEnd, { signal: instanceAbort?.signal });
    document.addEventListener('touchend', onDragEnd, { signal: instanceAbort?.signal });

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      // 拖拽后的补发 click 不当作点击
      if (justDragged) { justDragged = false; return; }
      scrollPopupToBottomReliably();
    });
  }

  // 平滑滚到底并在动画结束后补齐：图片/代码块渲染会继续改变内容高度，
  // 单次 scrollTo 算出的目标常偏低（表现为需要点第二次才真正贴底）
  let popupScrollBottomSeq = 0;
  // 回底动画期间抑制按钮重显（动画中途会经过非底部位置）
  let popupAutoScrollUntil = 0;

  function scrollPopupToBottomReliably() {
    const body = popupEl?.querySelector('.sap-body');
    if (!body) return;
    popupUserScrolledUp = false;
    popupHasPendingContent = false;
    popupAutoScrollUntil = Date.now() + 460;
    const seq = ++popupScrollBottomSeq;
    if (typeof body.scrollTo === 'function') {
      body.scrollTo({ top: body.scrollHeight, behavior: 'smooth' });
    } else {
      body.scrollTop = body.scrollHeight;
    }
    setTimeout(() => {
      if (seq !== popupScrollBottomSeq || !body.isConnected) return;
      if (body.scrollHeight - body.scrollTop - body.clientHeight >= 2) {
        body.scrollTop = body.scrollHeight;
      }
      popupUserScrolledUp = false;
      // 先退出「动画期间强制隐藏」的抑制窗口，否则下面这次收尾刷新会命中提前返回、等于没刷新
      popupAutoScrollUntil = 0;
      updatePopupScrollButton();
    }, 420);
  }

  // ==================== 左侧问题列表（参考主会话消息跳转） ====================

  function getPopupNavPreview(turn) {
    const text = String(turn?.question || '').replace(/\s+/g, ' ').trim();
    return text || t('sidePanel.popupNavNoText');
  }

  /** 当前阅读位置对应的轮次：优先取跨越内容区顶部的轮次，否则取上下最近的 */
  function getPopupCurrentTurnIndex() {
    const body = popupEl?.querySelector('.sap-body');
    if (!body || popupTurns.length === 0) return -1;
    const rect = body.getBoundingClientRect();
    const anchor = rect.top + 12;
    let best = -1;
    let bestDist = Infinity;
    for (let i = 0; i < popupTurns.length; i += 1) {
      const el = popupTurns[i]?.el;
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.top <= anchor && r.bottom >= anchor) return i;
      const dist = r.top > anchor ? r.top - anchor : anchor - r.bottom;
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    }
    return best >= 0 ? best : 0;
  }

  // 把把手和列表挂到内容区垂直中心，并在窗口缩放/内容区高度变化时保持对齐
  function updatePopupNavPosition() {
    if (!popupEl || !popupNavEl || popupNavEl.style.display === 'none') return;
    const body = popupEl.querySelector('.sap-body');
    const rect = popupEl.getBoundingClientRect();
    const br = body?.getBoundingClientRect();
    if (!body || !br || !rect.height || !br.height) return;
    const center = Math.round(br.top - rect.top + br.height / 2);
    popupNavEl.style.setProperty('--sap-nav-top', `${center}px`);
    const panel = popupNavEl.querySelector('.sap-nav-panel');
    if (panel) panel.style.maxHeight = `${Math.max(56, Math.round(br.height))}px`;
  }

  function updatePopupNavActive() {
    if (!popupEl || !popupNavEl || popupNavEl.style.display === 'none') return;
    const total = popupTurns.length;
    if (total === 0) return;
    const active = getPopupCurrentTurnIndex();
    const items = popupNavEl.querySelectorAll('.sap-nav-item');
    items.forEach((item) => {
      const gi = Number(item.dataset.turnIndex);
      const isCurrent = gi === active;
      item.classList.toggle('current', isCurrent);
      item.setAttribute('aria-current', isCurrent ? 'true' : 'false');
    });
    const countEl = popupNavEl.querySelector('.sap-nav-count');
    if (countEl) {
      countEl.textContent = t('sidePanel.popupNavPosition', {
        current: active >= 0 ? active + 1 : total,
        total,
      });
    }
    const dots = popupNavEl.querySelectorAll('.sap-nav-density .sap-nav-dot');
    const bucketIndex = popupNavBuckets.findIndex((b) => active >= b.start && active < b.end);
    dots.forEach((dot, i) => dot.classList.toggle('current', i === bucketIndex));
    // 指针在面板内时用户可能正在滚动列表，别抢回当前项（与主会话一致）
    if (!popupNavPointerInPanel && active >= 0) {
      const activeItem = Array.from(items).find((item) => Number(item.dataset.turnIndex) === active);
      activeItem?.scrollIntoView?.({ block: 'nearest' });
    }
    updatePopupNavPosition();
  }

  // 问题列表单条操作按钮：复制 / 带入输入框（回填问题与附件） / 分叉（含该轮 AI 回答）/ 删除
  function buildPopupNavActionsHtml(turn) {
    const canFork = !!(turn?.completed && turn.answer);
    const defs = [
      { key: 'copy', title: t('sidePanel.popupUserCopy') },
      { key: 'insert', title: t('sidePanel.popupNavInsert') },
      ...(canFork ? [{ key: 'fork', title: t('sidePanel.popupNavFork') }] : []),
      { key: 'del', title: t('sidePanel.popupUserDelete'), danger: true },
    ];
    return defs.map((def) => {
      const cls = `sap-nav-action sap-nav-action-${def.key}${def.danger ? ' sap-nav-action-del' : ''}`;
      return `<button type="button" class="${cls}" data-nav-action="${def.key}" title="${escapeAttr(def.title)}" aria-label="${escapeAttr(def.title)}">${QUESTION_ACTION_ICONS[def.key] || ''}</button>`;
    }).join('');
  }

  /** 执行问题列表条目上的操作（不触发条目定位滚动） */
  function handlePopupNavAction(action, turnData, btn) {
    if (!turnData) return false;
    if (action === 'copy') {
      copyTurnQuestion(turnData, btn);
      return true;
    }
    if (action === 'insert') {
      handleEditQuestion(turnData);
      return true;
    }
    if (action === 'fork') {
      void handleForkTurn(turnData);
      return true;
    }
    if (action === 'del') {
      void handleDeleteTurn(turnData);
      return true;
    }
    return false;
  }

  /** 重建问题列表与把手圆点：仅在轮次数量/内容变化时调用，滚动时只更新高亮 */
  function renderPopupQuestionNav() {
    if (!popupEl) return;
    if (!popupNavEl) popupNavEl = popupEl.querySelector('.sap-nav');
    const nav = popupNavEl;
    if (!nav) return;
    const total = popupTurns.length;
    if (total === 0) {
      nav.style.display = 'none';
      nav.classList.remove('expanded', 'pinned');
      popupNavPinned = false;
      popupNavPointerInPanel = false;
      popupNavBuckets = [];
      const list = nav.querySelector('.sap-nav-list');
      if (list) list.innerHTML = '';
      return;
    }
    nav.style.display = '';
    const handle = nav.querySelector('.sap-nav-handle');
    if (handle) {
      const navLabel = t('sidePanel.popupNavTitle');
      handle.title = navLabel;
      handle.setAttribute('aria-label', navLabel);
      handle.setAttribute('aria-pressed', String(popupNavPinned));
    }
    const titleEl = nav.querySelector('.sap-nav-title');
    if (titleEl) titleEl.textContent = t('sidePanel.popupNavTitle');
    const pinBtn = nav.querySelector('.sap-nav-pin');
    if (pinBtn) {
      const pinLabel = t(popupNavPinned ? 'sidePanel.popupNavUnpinLabel' : 'sidePanel.popupNavPinLabel');
      pinBtn.textContent = pinLabel;
      pinBtn.title = pinLabel;
      pinBtn.setAttribute('aria-pressed', String(popupNavPinned));
      pinBtn.classList.toggle('on', popupNavPinned);
    }
    // 圆点：一个问题一个点，过多时按把手高度合并（与主会话同一套桶算法）
    popupNavBuckets = buildNavDensityBuckets(total, POPUP_NAV_RAIL_HEIGHT);
    const density = nav.querySelector('.sap-nav-density');
    if (density) density.innerHTML = popupNavBuckets.map(() => '<span class="sap-nav-dot"></span>').join('');
    const list = nav.querySelector('.sap-nav-list');
    if (list) {
      list.innerHTML = popupTurns.map((turn, index) => {
        const preview = getPopupNavPreview(turn);
        return `<div class="sap-nav-item" role="button" tabindex="0" data-turn-index="${index}" aria-current="false" title="${escapeAttr(preview)}"><span class="sap-nav-item-idx">${index + 1}</span><span class="sap-nav-item-text">${escapeHtml(preview)}</span><span class="sap-nav-item-actions">${buildPopupNavActionsHtml(turn)}</span></div>`;
      }).join('');
    }
    updatePopupNavActive();
  }

  function setPopupNavExpanded(expanded) {
    popupNavEl?.classList.toggle('expanded', !!expanded);
  }

  function openPopupNavPanel() {
    if (popupNavHideTimer) {
      clearTimeout(popupNavHideTimer);
      popupNavHideTimer = null;
    }
    setPopupNavExpanded(true);
  }

  function hidePopupNavPanel(immediate = false) {
    if (popupNavPinned) return;
    if (popupNavHideTimer) {
      clearTimeout(popupNavHideTimer);
      popupNavHideTimer = null;
    }
    const collapse = () => {
      popupNavHideTimer = null;
      if (!popupNavPinned) setPopupNavExpanded(false);
    };
    if (immediate) collapse();
    else popupNavHideTimer = setTimeout(collapse, 260);
  }

  function setPopupNavPinned(pinned) {
    popupNavPinned = !!pinned;
    if (!popupNavEl) return;
    popupNavEl.classList.toggle('pinned', popupNavPinned);
    const handle = popupNavEl.querySelector('.sap-nav-handle');
    if (handle) {
      handle.classList.toggle('pinned', popupNavPinned);
      handle.setAttribute('aria-pressed', String(popupNavPinned));
    }
    const pinBtn = popupNavEl.querySelector('.sap-nav-pin');
    if (pinBtn) {
      const pinLabel = t(popupNavPinned ? 'sidePanel.popupNavUnpinLabel' : 'sidePanel.popupNavPinLabel');
      pinBtn.textContent = pinLabel;
      pinBtn.title = pinLabel;
      pinBtn.setAttribute('aria-pressed', String(popupNavPinned));
      pinBtn.classList.toggle('on', popupNavPinned);
    }
    if (popupNavPinned) openPopupNavPanel();
    else hidePopupNavPanel(true);
  }

  function scrollPopupToTurn(index) {
    const body = popupEl?.querySelector('.sap-body');
    const turn = popupTurns[index];
    if (!body || !turn?.el) return;
    const bodyRect = body.getBoundingClientRect();
    const turnRect = turn.el.getBoundingClientRect();
    const targetTop = Math.max(0, body.scrollTop + (turnRect.top - bodyRect.top) - 4);
    if (typeof body.scrollTo === 'function') {
      body.scrollTo({ top: targetTop, behavior: 'smooth' });
    } else {
      body.scrollTop = targetTop;
    }
    // 轻量高亮目标轮次，便于快速确认落点
    turn.el.classList.remove('sap-nav-target');
    void turn.el.offsetWidth;
    turn.el.classList.add('sap-nav-target');
    setTimeout(() => turn.el?.classList.remove('sap-nav-target'), 1400);
    if (!popupNavPinned) {
      popupNavPointerInPanel = false;
      hidePopupNavPanel(true);
    } else {
      updatePopupNavActive();
    }
  }

  function initPopupQuestionNav() {
    const nav = popupEl?.querySelector('.sap-nav');
    if (!nav) return;
    popupNavEl = nav;
    const handle = nav.querySelector('.sap-nav-handle');
    const panel = nav.querySelector('.sap-nav-panel');
    const pinBtn = nav.querySelector('.sap-nav-pin');
    handle?.addEventListener('mouseenter', openPopupNavPanel);
    handle?.addEventListener('mouseleave', () => hidePopupNavPanel());
    handle?.addEventListener('focus', openPopupNavPanel);
    handle?.addEventListener('blur', () => hidePopupNavPanel());
    handle?.addEventListener('click', (e) => {
      e.stopPropagation();
      setPopupNavPinned(!popupNavPinned);
    });
    panel?.addEventListener('mouseenter', () => {
      popupNavPointerInPanel = true;
      openPopupNavPanel();
    });
    panel?.addEventListener('mouseleave', () => {
      popupNavPointerInPanel = false;
      hidePopupNavPanel();
    });
    panel?.addEventListener('focusin', openPopupNavPanel);
    panel?.addEventListener('focusout', () => {
      if (!nav.contains(document.activeElement)) hidePopupNavPanel();
    });
    pinBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      setPopupNavPinned(!popupNavPinned);
    });
    panel?.addEventListener('click', (e) => {
      const actionBtn = e.target.closest?.('.sap-nav-action');
      if (actionBtn) {
        e.stopPropagation();
        const item = actionBtn.closest?.('.sap-nav-item');
        const index = Number(item?.dataset.turnIndex);
        if (!Number.isInteger(index)) return;
        if (handlePopupNavAction(actionBtn.dataset.navAction, popupTurns[index], actionBtn) && !popupNavPinned) {
          popupNavPointerInPanel = false;
          hidePopupNavPanel(true);
        }
        return;
      }
      const item = e.target.closest?.('.sap-nav-item');
      if (!item) return;
      const index = Number(item.dataset.turnIndex);
      if (Number.isInteger(index)) scrollPopupToTurn(index);
    });
    panel?.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (e.target.closest?.('.sap-nav-action')) return;
      const item = e.target.closest?.('.sap-nav-item');
      if (!item) return;
      e.preventDefault();
      const index = Number(item.dataset.turnIndex);
      if (Number.isInteger(index)) scrollPopupToTurn(index);
    });
    // 窗口/内容区尺寸变化时重新对齐把手与面板位置
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(() => updatePopupNavPosition());
      ro.observe(nav);
      const body = popupEl.querySelector('.sap-body');
      if (body) ro.observe(body);
      instanceAbort?.signal.addEventListener('abort', () => ro.disconnect(), { once: true });
    }
  }

  /** 刷新「跳转到主会话」按钮：当前就在来源会话（或没有来源）时隐藏 */
  function updateSessionJumpButton() {
    const btn = popupEl?.querySelector('.sap-jump-btn');
    if (!btn) return;
    const canJump = !!sourceSessionId && state.activeSessionId !== sourceSessionId;
    btn.style.display = canJump ? '' : 'none';
  }

  function initSessionJumpButton() {
    const btn = popupEl?.querySelector('.sap-jump-btn');
    if (!btn) return;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      void jumpToSourceSession();
    });
    // 会话切换后按钮显隐要立刻跟着变（用户切走 → 出现；切回 → 隐藏）
    document.addEventListener('session-switched', updateSessionJumpButton, { signal: instanceAbort?.signal });
    updateSessionJumpButton();
  }

  async function jumpToSourceSession() {
    if (!sourceSessionId || state.activeSessionId === sourceSessionId) return;
    const exists = Array.isArray(state.sessions) && state.sessions.some((s) => s.id === sourceSessionId);
    if (!exists) {
      showToast(t('sidePanel.popupJumpSessionMissing'), 'warning');
      return;
    }
    try {
      const { handleSessionSwitch } = await import('./session-manager-ui.js');
      await handleSessionSwitch(sourceSessionId);
    } catch (err) {
      logger.warn('[SelectionPopup] jump to source session failed:', err?.message || err);
      showToast(t('sidePanel.popupJumpSessionMissing'), 'warning');
    }
    updateSessionJumpButton();
  }

  // 最新回答完成后：内容较长（超出视口 60%）且用户未主动上滚时，平滑滚到回答顶部，方便从头阅读
  function scrollPopupAnswerToTop() {
    const body = popupEl?.querySelector('.sap-body');
    const answerEl = currentTurnAnswerEl;
    if (!body || !answerEl) return;
    if (popupUserScrolledUp) return;
    if (answerEl.offsetHeight <= body.clientHeight * 0.6) return;
    const bodyRect = body.getBoundingClientRect();
    const answerRect = answerEl.getBoundingClientRect();
    const targetTop = Math.max(0, body.scrollTop + (answerRect.top - bodyRect.top));
    if (typeof body.scrollTo === 'function') {
      body.scrollTo({ top: targetTop, behavior: 'smooth' });
    } else {
      body.scrollTop = targetTop;
    }
  }

  // ==================== 自定义提问输入 / 指令、技能、MCP 选择器 ====================

  function hidePopupPromptSelector() {
    popupPromptToken += 1;
    popupPromptResults = [];
    popupPromptIndex = -1;
    popupPromptMerged = false;
    popupPromptData = null;
    popupPromptDataPromise = null;
    if (!popupEl) return;
    const selector = popupEl.querySelector('.sap-prompt-selector');
    if (selector) selector.classList.remove('show');
  }

  function selectPopupPromptIndex(nextIndex) {
    popupPromptIndex = nextIndex;
    const list = popupEl?.querySelector('.sap-prompt-selector .sap-prompt-list');
    if (!list) return;
    list.querySelectorAll('.prompt-item').forEach((item, index) => {
      const selected = index === popupPromptIndex;
      item.classList.toggle('selected', selected);
      if (selected && typeof item.scrollIntoView === 'function') item.scrollIntoView({ block: 'nearest' });
    });
  }

  function scrollPopupPromptActiveTabIntoView() {
    const tabsEl = popupEl?.querySelector('.sap-slash-tabs');
    const active = tabsEl?.querySelector('.prompt-tab.active');
    if (!tabsEl || !active) return;
    const cRect = tabsEl.getBoundingClientRect();
    const tRect = active.getBoundingClientRect();
    if (!cRect.width || !tRect.width) return;
    if (tRect.left < cRect.left) tabsEl.scrollLeft -= (cRect.left - tRect.left) + 8;
    else if (tRect.right > cRect.right) tabsEl.scrollLeft += (tRect.right - cRect.right) + 8;
  }

  async function loadPopupPromptData() {
    if (popupPromptData) return popupPromptData;
    if (!popupPromptDataPromise) {
      const readFlag = (key) => new Promise((resolve) => {
        try {
          chrome.storage.local.get([key], (result) => resolve(result ? result[key] : undefined));
        } catch {
          resolve(undefined);
        }
      });
      popupPromptDataPromise = Promise.all([
        readFlag('skillsEnabled'),
        readFlag('mcpEnabled'),
        getVisibleSkills().catch(() => []),
        getMcpServices().catch(() => []),
      ]).then(([skillsEnabled, mcpEnabled, skills, mcpServices]) => {
        const connected = state.agentPlatform?.connected === true;
        popupPromptData = {
          skills,
          mcpServices,
          showSkills: connected && skillsEnabled !== false && skills.length > 0,
          showMcp: connected && !!mcpEnabled && mcpServices.length > 0,
        };
        popupPromptDataPromise = null;
        return popupPromptData;
      });
    }
    return popupPromptDataPromise;
  }

  function togglePopupSkill(skill) {
    if (!skill || !skill.name) return;
    const idx = popupSelectedSkills.findIndex(s => s.name === skill.name);
    if (idx >= 0) {
      popupSelectedSkills.splice(idx, 1);
    } else {
      popupSelectedSkills.push({
        name: skill.name,
        description: skill.description || '',
        type: skill.type || 'agent',
        stepCount: skill.stepCount || 0,
        parameters: skill.parameters || {},
        enabled: skill.enabled !== false,
      });
    }
  }

  function togglePopupMcpService(svc) {
    if (!svc) return;
    const name = svc.serverName || svc.serverId;
    if (!name) return;
    const idx = popupSelectedMcpServices.findIndex(s => s.serverName === name);
    if (idx >= 0) {
      popupSelectedMcpServices.splice(idx, 1);
    } else {
      popupSelectedMcpServices.push({
        serverId: svc.serverId || '',
        serverName: name,
        toolCount: svc.toolCount || 0,
      });
    }
  }

  function refreshPopupPromptPickedMarks() {
    const listEl = popupEl?.querySelector('.sap-prompt-selector .sap-prompt-list');
    if (!listEl) return;
    listEl.querySelectorAll('[data-prompt-index]').forEach((el) => {
      const entry = popupPromptResults[Number(el.dataset.promptIndex)];
      if (!entry) return;
      let picked = false;
      if (entry.type === 'skill') {
        picked = popupSelectedSkills.some(s => s.name === entry.skill.name);
      } else if (entry.type === 'mcp') {
        const name = entry.service.serverName || entry.service.serverId;
        picked = popupSelectedMcpServices.some(s => s.serverName === name);
      }
      el.classList.toggle('sap-slash-picked', picked);
    });
  }

  function stripPopupSlashTrigger() {
    const input = popupEl?.querySelector('.sap-input');
    if (!input) return;
    const stripped = stripActiveTrigger(input.value, input.selectionStart ?? input.value.length, 'slash');
    if (stripped) {
      input.value = stripped.value;
      input.selectionStart = input.selectionEnd = stripped.caret;
    }
    inputHistoryIndex = -1;
    autoResizeInput();
    updateSendState();
    input.focus();
  }

  function popupPromptEntryHtml(entry, index, merged = false) {
    const selectedCls = index === 0 ? ' selected' : '';
    const indexHtml = `<span class="prompt-item-index">${index + 1}</span>`;
    if (entry.type === 'prompt') {
      // 与主会话输入框选择器同构：双行展示（编码 + 指令内容）+ 全局/项目指令标识
      const prompt = entry.prompt;
      const isProject = prompt.scope === 'project';
      return `
        <div class="prompt-item prompt-instruction${selectedCls}" data-prompt-index="${index}">
          ${indexHtml}
          <span class="prompt-item-icon">${PROMPT_ICON_SVG}</span>
          <span class="prompt-item-main">
            <span class="prompt-item-code" title="${escapeAttr(prompt.code || '')}">${escapeHtml(prompt.code || '')}</span>
            <span class="prompt-item-content" title="${escapeAttr(prompt.content || '')}">${escapeHtml(prompt.content)}</span>
          </span>
          <span class="prompt-scope-badge${isProject ? ' project-scope' : ''}">${isProject ? t('promptMgr.projectPromptScope') : t('promptMgr.globalPromptScope')}</span>
        </div>`;
    }
    if (entry.type === 'skill') {
      const skill = entry.skill;
      const picked = popupSelectedSkills.some(s => s.name === skill.name);
      const isDisabled = skill.enabled === false;
      // 技能 Tab 与聚合搜索都沿用主会话的全局/项目来源角标
      const badge = getSkillScopeLabel(skill);
      return `
        <div class="prompt-item prompt-instruction merged-skill-item${selectedCls}${picked ? ' sap-slash-picked' : ''}${isDisabled ? ' merged-skill-item-disabled' : ''}" data-prompt-index="${index}">
          ${indexHtml}
          <span class="prompt-item-icon merged-skill-icon">🧩</span>
          <span class="prompt-item-main">
            <span class="prompt-item-code" title="${escapeAttr(skill.name || '')}">${escapeHtml(skill.name || '')}</span>
            ${skill.description ? `<span class="prompt-item-content" title="${escapeAttr(skill.description)}">${escapeHtml(skill.description)}</span>` : ''}
          </span>
          <span class="${merged ? 'merged-item-badge badge-skill' : 'prompt-scope-badge'}">${escapeHtml(badge)}</span>
          ${isDisabled ? `<span class="merged-item-badge badge-disabled">${t('skillSelector.disabledBadge')}</span>` : ''}
        </div>`;
    }
    const svc = entry.service;
    const svcName = svc.serverName || svc.serverId || '';
    const picked = popupSelectedMcpServices.some(s => s.serverName === svcName);
    const inactive = svc.effectiveOpen === false;
    return `
      <div class="prompt-item merged-mcp-item${selectedCls}${picked ? ' sap-slash-picked' : ''}${inactive ? ' merged-mcp-item-inactive' : ''}" data-prompt-index="${index}">
        ${indexHtml}
        <span class="prompt-item-content" title="${escapeAttr(svcName)}">🔌 ${escapeHtml(svcName)}</span>
        ${inactive ? `<span class="merged-item-badge badge-mcp-inactive">${t('skillSelector.mcpInactiveBadge')}</span>` : ''}
        <span class="merged-item-badge badge-mcp">MCP</span>
      </div>`;
  }

  function applyPopupSlashContextEntry(entry, { keepOpen = false } = {}) {
    if (!entry) return;
    if (entry.type === 'skill') togglePopupSkill(entry.skill);
    else if (entry.type === 'mcp') togglePopupMcpService(entry.service);
    stripPopupSlashTrigger();
    renderPopupAtChips();
    if (keepOpen) {
      refreshPopupPromptPickedMarks();
      popupEl?.querySelector('.sap-input')?.focus();
    } else {
      hidePopupPromptSelector();
    }
  }

  /**
   * 合并「项目指令 + 全局指令」，与主会话输入框选择器同口径：
   * 项目项排在前面并带 scope=project，全局项缺省补 global（老数据无 scope 字段）
   */
  function getPopupPrompts() {
    const projectPrompts = state.projectCommands || [];
    const globals = (state.customPrompts || []).map(prompt => ({
      ...prompt,
      key: prompt.key || prompt.code,
      scope: prompt.scope || 'global',
    }));
    return [...projectPrompts, ...globals];
  }

  async function renderPopupPromptSelector(filterText = '') {
    const selector = popupEl?.querySelector('.sap-prompt-selector');
    if (!selector) return;
    // 注意：@ 选择器复用了 sap-prompt-header / sap-prompt-list 样式类，必须限定在 .sap-prompt-selector 内查找
    const listEl = selector.querySelector('.sap-prompt-list');
    const headerEl = selector.querySelector('.sap-prompt-header');
    const tabsEl = selector.querySelector('.sap-slash-tabs');
    if (!listEl || !headerEl || !tabsEl) return;

    const token = ++popupPromptToken;
    const data = await loadPopupPromptData();
    if (token !== popupPromptToken) return;

    const promptCount = getPopupPrompts().length;
    const defs = [
      { id: 'prompts', label: t('sidePanel.popupSlashPrompts'), count: promptCount, show: true },
      { id: 'skills', label: t('sidePanel.popupSlashSkills'), count: data.skills.length, show: data.showSkills },
      { id: 'mcp', label: t('sidePanel.popupSlashMcp'), count: data.mcpServices.length, show: data.showMcp },
    ];
    if (!defs.some(d => d.id === popupPromptTab && d.show)) popupPromptTab = 'prompts';

    const merged = !!filterText;
    popupPromptMerged = merged;
    tabsEl.classList.toggle('merged-mode', merged);
    tabsEl.innerHTML = defs.filter(d => d.show).map(d => `
      <button type="button" class="prompt-tab${d.id === popupPromptTab ? ' active' : ''}" data-popup-slash-tab="${d.id}">${escapeHtml(t('sidePanel.popupSlashTabCount', { label: d.label, count: d.count }))}</button>
    `).join('');
    tabsEl.querySelectorAll('[data-popup-slash-tab]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        popupPromptTab = btn.dataset.popupSlashTab;
        renderPopupPromptSelector('');
        popupEl?.querySelector('.sap-input')?.focus();
      });
    });

    const q = String(filterText || '').toLowerCase();
    const match = (...vals) => !q || vals.some(v => String(v || '').toLowerCase().includes(q));
    const promptEntries = getPopupPrompts()
      .filter(p => match(p.code, p.content, p.description))
      .map(prompt => ({ type: 'prompt', prompt }));
    const skillEntries = data.showSkills
      ? data.skills.filter(s => match(s.name, s.description)).map(skill => ({ type: 'skill', skill }))
      : [];
    const mcpEntries = data.showMcp
      ? data.mcpServices.filter(s => match(s.serverName, s.serverId)).map(service => ({ type: 'mcp', service }))
      : [];

    let items;
    if (merged) {
      items = [...promptEntries, ...skillEntries, ...mcpEntries];
    } else if (popupPromptTab === 'skills') {
      items = skillEntries;
    } else if (popupPromptTab === 'mcp') {
      items = mcpEntries;
    } else {
      items = promptEntries;
    }
    popupPromptResults = items;
    popupPromptIndex = items.length ? 0 : -1;

    if (merged) headerEl.textContent = t('sidePanel.popupSlashMergedTitle', { count: items.length });
    else if (popupPromptTab === 'prompts') headerEl.textContent = t('sidePanel.popupPromptHint');
    else headerEl.textContent = t('sidePanel.popupSlashHintMulti');

    if (items.length === 0) {
      let emptyText = t('sidePanel.popupPromptEmpty');
      if (merged) emptyText = t('sidePanel.popupSlashNoMatch');
      else if (popupPromptTab === 'skills') emptyText = t('sidePanel.popupSlashNoSkills');
      else if (popupPromptTab === 'mcp') emptyText = t('sidePanel.popupSlashNoMcp');
      listEl.innerHTML = `<div class="prompt-empty">${escapeHtml(emptyText)}</div>`;
    } else {
      listEl.innerHTML = items.map((entry, index) => popupPromptEntryHtml(entry, index, merged)).join('');
      listEl.querySelectorAll('[data-prompt-index]').forEach((item) => {
        item.addEventListener('mousedown', (e) => e.preventDefault());
        item.addEventListener('click', (e) => {
          const entry = popupPromptResults[Number(item.dataset.promptIndex)];
          if (!entry) return;
          if (entry.type === 'prompt') {
            applyPopupPrompt(entry.prompt, { send: !(e.ctrlKey || e.metaKey) });
          } else {
            // 普通点击选中并关闭；Ctrl/Cmd+点击多选保持打开
            applyPopupSlashContextEntry(entry, { keepOpen: !!(e.ctrlKey || e.metaKey) });
          }
        });
      });
    }
    selector.classList.add('show');
    scrollPopupPromptActiveTabIntoView();
  }

  function updatePopupPromptSelector() {
    const input = popupEl?.querySelector('.sap-input');
    if (!input) return;
    const trigger = resolveActiveTrigger({ value: input.value, caret: input.selectionStart });
    if (trigger && trigger.key === 'slash') {
      renderPopupPromptSelector(trigger.filterText);
    } else {
      hidePopupPromptSelector();
    }
  }

  // 把 /code 触发 token 替换为指令正文，再按需发送（与主输入框选择器行为一致）
  function applyPopupPrompt(prompt, { send = false } = {}) {
    const input = popupEl?.querySelector('.sap-input');
    if (!input) return;
    const value = input.value;
    const caret = input.selectionStart ?? value.length;
    const replaced = replaceActiveTrigger(value, caret, 'slash', prompt.content) || {
      value: value.substring(0, caret) + prompt.content + value.substring(caret),
      caret: caret + prompt.content.length,
    };
    input.value = replaced.value;
    hidePopupPromptSelector();
    inputHistoryIndex = -1;
    autoResizeInput();
    updateSendState();

    if (send && !isStreaming) {
      submitQuestion();
      return;
    }
    input.focus();
    input.selectionStart = input.selectionEnd = replaced.caret;
  }

  // ==================== @ 选择器（助手/模型/网页/知识库） ====================

  function hidePopupAtSelector() {
    popupAtToken += 1;
    popupAtResults = [];
    popupAtIndex = -1;
    popupAtMerged = false;
    popupAtData = null;
    popupAtDataPromise = null;
    const selector = popupEl?.querySelector('.sap-at-selector');
    if (selector) selector.classList.remove('show');
  }

  function resetPopupAtState() {
    popupSelectedAgent = null;
    popupSelectedModel = null;
    popupSelectedPage = null;
    popupKnowledgeRefs = [];
    popupSelectedSkills = [];
    popupSelectedMcpServices = [];
    lastTurnAtSelection = null;
    popupAtTab = 'pages';
    popupPromptTab = 'prompts';
    hidePopupAtSelector();
    hidePopupPromptSelector();
    renderPopupAtChips();
  }

  async function loadPopupAtData() {
    if (popupAtData) return popupAtData;
    if (!popupAtDataPromise) {
      popupAtDataPromise = Promise.all([
        getAllAgents().catch(() => []),
        getAvailableModels().catch(() => []),
        getOpenTabs().catch(() => []),
        fetchKnowledgeCollections().catch(() => ({ ok: false, collections: [], disabled: true })),
      ]).then(([agents, models, tabs, kbState]) => {
        popupAtData = { agents, models, tabs, kbState };
        popupAtDataPromise = null;
        return popupAtData;
      });
    }
    return popupAtDataPromise;
  }

  function popupAtTabDefs(data) {
    const kbCollections = (data.kbState && data.kbState.collections) || [];
    return [
      { id: 'pages', label: t('sidePanel.popupAtPages'), count: data.tabs.length, show: true },
      { id: 'knowledge', label: t('sidePanel.popupAtKnowledge'), count: kbCollections.length, show: !!(data.kbState && data.kbState.ok) },
      { id: 'agents', label: t('sidePanel.popupAtAgents'), count: data.agents.length, show: data.agents.length > 1 },
      { id: 'models', label: t('sidePanel.popupAtModels'), count: data.models.length, show: data.models.length > 1 },
    ];
  }

  function filterPopupAtEntries(data, filterText) {
    const q = String(filterText || '').toLowerCase();
    const match = (...vals) => !q || vals.some(v => String(v || '').toLowerCase().includes(q));
    const kbCollections = (data.kbState && data.kbState.ok) ? (data.kbState.collections || []) : [];
    return {
      agents: data.agents.length > 1
        ? data.agents.filter(a => match(getAgentDisplayName(a), getAgentDisplayDesc(a))).map(agent => ({ type: 'agent', agent }))
        : [],
      models: data.models.length > 1
        ? data.models.filter(m => match(m.name, m.providerName)).map(model => ({ type: 'model', model }))
        : [],
      pages: data.tabs.filter(tab => tab && tab.url && match(tab.title, tab.url)).map(page => ({ type: 'page', page })),
      knowledge: kbCollections.filter(kb => match(kb.name, kb.description)).map(kb => ({ type: 'knowledge', kb })),
    };
  }

  function isSamePopupModel(entry, selected) {
    if (!entry || !selected) return false;
    return entry.name === selected.name && (entry.profileId || '') === (selected.profileId || '');
  }

  function popupAtItemHtml(entry, index) {
    const selectedCls = index === 0 ? ' selected' : '';
    const indexHtml = `<span class="prompt-item-index">${index + 1}</span>`;
    if (entry.type === 'agent') {
      const a = entry.agent;
      const isPicked = popupSelectedAgent && popupSelectedAgent.id === a.id;
      return `
        <div class="prompt-item${selectedCls}" data-popup-at-index="${index}">
          ${indexHtml}
          <span class="agent-at-icon">${escapeHtml(a.icon || '🤖')}</span>
          <span class="prompt-item-content">${escapeHtml(getAgentDisplayName(a))}</span>
          <span class="prompt-item-code">${escapeHtml(getAgentDisplayDesc(a) || '')}</span>
          ${isPicked ? '<span class="agent-active-mark">✓</span>' : ''}
        </div>`;
    }
    if (entry.type === 'model') {
      const m = entry.model;
      const isPicked = isSamePopupModel(m, popupSelectedModel);
      const providerTag = m.providerName
        ? `<span class="model-provider-tag" title="${escapeHtml(m.providerName)}">${escapeHtml(m.providerName)}</span>`
        : '';
      return `
        <div class="prompt-item prompt-item-model${selectedCls}${isPicked ? ' picked' : ''}" data-popup-at-index="${index}">
          ${indexHtml}
          <span class="agent-at-icon agent-at-icon-model" aria-hidden="true"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="7" width="10" height="10" rx="2"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/></svg></span>
          <span class="prompt-item-content">${escapeHtml(m.name)}</span>
          ${providerTag}
        </div>`;
    }
    if (entry.type === 'page') {
      const page = entry.page;
      const isPicked = popupSelectedPage && popupSelectedPage.id === page.id;
      const favIcon = page.favIconUrl
        ? `<img src="${escapeHtml(page.favIconUrl)}" width="14" height="14" style="flex-shrink:0;" class="favicon-img">`
        : '<span class="agent-at-icon">🌐</span>';
      return `
        <div class="prompt-item${selectedCls}" data-popup-at-index="${index}">
          ${indexHtml}
          ${favIcon}
          <span class="prompt-item-content">${escapeHtml(page.title || page.url || '')}</span>
          <span class="prompt-item-code">${escapeHtml(page.url || '')}</span>
          ${isPicked ? '<span class="agent-active-mark">✓</span>' : ''}
        </div>`;
    }
    const kb = entry.kb;
    const isPicked = popupKnowledgeRefs.some(r => r.id === kb.id);
    return `
      <div class="prompt-item prompt-item-knowledge${selectedCls}${isPicked ? ' picked' : ''}" data-popup-at-index="${index}">
        ${indexHtml}
        <span class="agent-at-icon">📚</span>
        <span class="prompt-item-content">${escapeHtml(kb.name || '')}</span>
        <span class="prompt-item-code">${escapeHtml(kb.description || '')}</span>
      </div>`;
  }

  function scrollPopupAtActiveTabIntoView() {
    const tabsEl = popupEl?.querySelector('.sap-at-tabs');
    const active = tabsEl?.querySelector('.prompt-tab.active');
    if (!tabsEl || !active) return;
    const cRect = tabsEl.getBoundingClientRect();
    const tRect = active.getBoundingClientRect();
    if (!cRect.width || !tRect.width) return;
    if (tRect.left < cRect.left) tabsEl.scrollLeft -= (cRect.left - tRect.left) + 8;
    else if (tRect.right > cRect.right) tabsEl.scrollLeft += (tRect.right - cRect.right) + 8;
  }

  async function renderPopupAtSelector(filterText = '') {
    const selector = popupEl?.querySelector('.sap-at-selector');
    if (!selector) return;
    const token = ++popupAtToken;
    const data = await loadPopupAtData();
    if (token !== popupAtToken) return;
    const input = popupEl?.querySelector('.sap-input');
    if (!input) return;

    const tabsEl = selector.querySelector('.sap-at-tabs');
    const headerEl = selector.querySelector('.sap-at-header');
    const listEl = selector.querySelector('.sap-at-list');
    const defs = popupAtTabDefs(data);
    const visibleDefs = defs.filter(d => d.show);
    if (!visibleDefs.some(d => d.id === popupAtTab)) popupAtTab = 'pages';

    const merged = !!filterText;
    popupAtMerged = merged;
    tabsEl.classList.toggle('merged-mode', merged);
    tabsEl.innerHTML = visibleDefs.map(d => `
      <button type="button" class="prompt-tab${d.id === popupAtTab ? ' active' : ''}" data-popup-at-tab="${d.id}">${escapeHtml(t('sidePanel.popupAtTabCount', { label: d.label, count: d.count }))}</button>
    `).join('');

    const filtered = filterPopupAtEntries(data, filterText);
    let items;
    if (merged) {
      items = [...filtered.agents, ...filtered.models, ...filtered.pages, ...filtered.knowledge];
    } else if (popupAtTab === 'knowledge') {
      items = filtered.knowledge;
    } else if (popupAtTab === 'agents') {
      items = filtered.agents;
    } else if (popupAtTab === 'models') {
      items = filtered.models;
    } else {
      items = filtered.pages;
    }
    popupAtResults = items;
    popupAtIndex = items.length ? 0 : -1;

    if (merged) headerEl.textContent = t('sidePanel.popupAtMergedTitle', { count: items.length });
    else if (popupAtTab === 'knowledge') headerEl.textContent = t('sidePanel.popupAtHintMulti');
    else headerEl.textContent = t('sidePanel.popupAtHint');

    if (items.length === 0) {
      let emptyText = t('sidePanel.popupAtNoMatch');
      if (!merged && popupAtTab === 'knowledge') {
        emptyText = (data.kbState && data.kbState.ok)
          ? t('sidePanel.popupAtKnowledgeEmpty')
          : t('sidePanel.popupAtKnowledgeUnavailable');
      }
      listEl.innerHTML = `<div class="prompt-empty">${escapeHtml(emptyText)}</div>`;
    } else {
      listEl.innerHTML = items.map((entry, idx) => popupAtItemHtml(entry, idx)).join('');
    }
    selector.classList.add('show');
    scrollPopupAtActiveTabIntoView();
  }

  function updatePopupAtSelector() {
    const input = popupEl?.querySelector('.sap-input');
    if (!input) return;
    const trigger = resolveActiveTrigger({ value: input.value, caret: input.selectionStart });
    if (trigger && trigger.key === 'at') {
      renderPopupAtSelector(trigger.filterText || '');
    } else {
      hidePopupAtSelector();
    }
  }

  function stripPopupAtTrigger() {
    const input = popupEl?.querySelector('.sap-input');
    if (!input) return;
    const stripped = stripActiveTrigger(input.value, input.selectionStart ?? input.value.length, 'at');
    if (stripped) {
      input.value = stripped.value;
      input.selectionStart = input.selectionEnd = stripped.caret;
    }
    inputHistoryIndex = -1;
    autoResizeInput();
    updateSendState();
    input.focus();
  }

  function togglePopupKnowledgeRef(kb) {
    if (!kb || !kb.id) return;
    const idx = popupKnowledgeRefs.findIndex(r => r.id === kb.id);
    if (idx >= 0) popupKnowledgeRefs.splice(idx, 1);
    else popupKnowledgeRefs.push({ id: kb.id, name: kb.name || kb.id, enabled: kb.enabled !== false });
  }

  function refreshPopupAtPickedMarks() {
    const listEl = popupEl?.querySelector('.sap-at-list');
    if (!listEl) return;
    listEl.querySelectorAll('[data-popup-at-index]').forEach((el) => {
      const entry = popupAtResults[Number(el.dataset.popupAtIndex)];
      if (entry && entry.type === 'knowledge') {
        el.classList.toggle('picked', popupKnowledgeRefs.some(r => r.id === entry.kb.id));
      }
    });
  }

  function applyPopupAtEntry(entry, { keepOpen = false } = {}) {
    if (!entry) return;
    if (entry.type === 'knowledge') {
      togglePopupKnowledgeRef(entry.kb);
      stripPopupAtTrigger();
      renderPopupAtChips();
      if (keepOpen) {
        refreshPopupAtPickedMarks();
        popupEl?.querySelector('.sap-input')?.focus();
      } else {
        hidePopupAtSelector();
      }
      return;
    }
    stripPopupAtTrigger();
    if (entry.type === 'agent') {
      const a = entry.agent;
      popupSelectedAgent = {
        id: a.id,
        name: getAgentDisplayName(a),
        icon: a.icon || '🤖',
        systemPrompt: a.systemPrompt || '',
        toolIds: a.toolIds ?? null,
        skillIds: a.skillIds ?? null,
        mcpExcludedServerIds: a.mcpExcludedServerIds ?? null,
        model: a.model || null,
        providerProfileId: a.providerProfileId || '',
        temperature: a.temperature !== undefined ? a.temperature : null,
        topP: a.topP !== undefined ? a.topP : null,
        reasoningEffort: a.reasoningEffort || null,
      };
    } else if (entry.type === 'model') {
      popupSelectedModel = {
        name: entry.model.name,
        profileId: entry.model.profileId || '',
        providerName: entry.model.providerName || '',
      };
    } else if (entry.type === 'page') {
      popupSelectedPage = {
        id: entry.page.id,
        title: entry.page.title || '',
        url: entry.page.url || '',
      };
    }
    hidePopupAtSelector();
    renderPopupAtChips();
    popupEl?.querySelector('.sap-input')?.focus();
  }

  function renderPopupAtChips() {
    const box = popupEl?.querySelector('.sap-at-chips');
    if (!box) return;
    const chips = [];
    if (popupSelectedAgent) {
      chips.push({ key: 'agent', text: t('sidePanel.popupAtAssistantChip', { name: popupSelectedAgent.name }) });
    }
    if (popupSelectedModel) {
      const modelLabel = popupSelectedModel.providerName
        ? `${popupSelectedModel.providerName} · ${popupSelectedModel.name}`
        : popupSelectedModel.name;
      chips.push({ key: 'model', text: t('sidePanel.popupAtModelChip', { model: modelLabel }), isModel: true });
    }
    if (popupSelectedPage) {
      chips.push({ key: 'page', text: t('sidePanel.popupAtPageChip', { title: popupSelectedPage.title || popupSelectedPage.url || '' }) });
    }
    popupKnowledgeRefs.forEach((kb) => {
      chips.push({ key: `kb:${kb.id}`, text: t('sidePanel.popupAtKnowledgeChip', { name: kb.name || kb.id }) });
    });
    popupSelectedSkills.forEach((skill) => {
      chips.push({ key: `skill:${skill.name}`, text: t('sidePanel.popupSkillChip', { name: skill.name }) });
    });
    popupSelectedMcpServices.forEach((svc) => {
      chips.push({ key: `mcp:${svc.serverName}`, text: t('sidePanel.popupMcpChip', { name: svc.serverName }) });
    });
    if (chips.length === 0) {
      box.style.display = 'none';
      box.innerHTML = '';
      return;
    }
    box.innerHTML = chips.map(c => `
      <span class="sap-at-chip">
        ${c.isModel ? '<span class="sap-at-chip-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="7" width="10" height="10" rx="2"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/></svg></span>' : ''}
        <span class="sap-at-chip-text">${escapeHtml(c.text)}</span>
        <button type="button" class="sap-at-chip-close" data-at-remove="${escapeHtml(c.key)}" title="${escapeHtml(t('sidePanel.popupAtRemove'))}">×</button>
      </span>
    `).join('');
    box.style.display = 'flex';
  }

  function initPopupAtSelector() {
    if (!popupEl) return;
    const selector = popupEl.querySelector('.sap-at-selector');
    if (!selector) return;

    selector.addEventListener('mousedown', (e) => {
      if (e.target.closest('.prompt-item, .prompt-tab')) e.preventDefault();
    });

    selector.addEventListener('click', (e) => {
      const tabBtn = e.target.closest('[data-popup-at-tab]');
      if (tabBtn) {
        e.stopPropagation();
        popupAtTab = tabBtn.dataset.popupAtTab;
        renderPopupAtSelector('');
        popupEl.querySelector('.sap-input')?.focus();
        return;
      }
      const item = e.target.closest('[data-popup-at-index]');
      if (!item) return;
      const entry = popupAtResults[Number(item.dataset.popupAtIndex)];
      if (!entry) return;
      if (entry.type === 'knowledge') {
        // 普通点击选中并关闭；Ctrl/Cmd+点击多选保持打开（与键盘 Enter / Ctrl+Enter 一致）
        applyPopupAtEntry(entry, { keepOpen: !!(e.ctrlKey || e.metaKey) });
      } else {
        applyPopupAtEntry(entry);
      }
    });

    // @ / 两个选择器 Tab 栏都支持纵向滚轮转横向滚动
    [selector.querySelector('.sap-at-tabs'), popupEl.querySelector('.sap-slash-tabs')].forEach((tabsEl) => {
      if (!tabsEl) return;
      tabsEl.addEventListener('wheel', (e) => {
        if (tabsEl.scrollWidth <= tabsEl.clientWidth + 1) return;
        if (e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
        if (!e.deltaY) return;
        e.preventDefault();
        tabsEl.scrollLeft += e.deltaY;
      }, { passive: false });
    });

    const chipsBox = popupEl.querySelector('.sap-at-chips');
    if (chipsBox) {
      chipsBox.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-at-remove]');
        if (!btn) return;
        e.stopPropagation();
        const key = btn.dataset.atRemove;
        if (key === 'agent') popupSelectedAgent = null;
        else if (key === 'model') popupSelectedModel = null;
        else if (key === 'page') popupSelectedPage = null;
        else if (key.startsWith('kb:')) popupKnowledgeRefs = popupKnowledgeRefs.filter(r => r.id !== key.slice(3));
        else if (key.startsWith('skill:')) popupSelectedSkills = popupSelectedSkills.filter(s => s.name !== key.slice(6));
        else if (key.startsWith('mcp:')) popupSelectedMcpServices = popupSelectedMcpServices.filter(s => s.serverName !== key.slice(4));
        renderPopupAtChips();
      });
    }
  }

  /** 生成知识库检索上下文（浮层本地实现，避免依赖主会话发送链路） */
  async function buildPopupKnowledgeContext(query, refs) {
    if (!Array.isArray(refs) || refs.length === 0) return '';
    try {
      const { ragEnabled } = await chrome.storage.local.get('ragEnabled');
      if (ragEnabled !== true) return '';
    } catch { return ''; }
    const searchResp = await new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({
          type: 'RAG_SEARCH',
          params: { query, collectionIds: refs.map(r => r.id).filter(Boolean), topK: 5 },
        }, (resp) => {
          if (chrome.runtime.lastError) { resolve(null); return; }
          resolve(resp && resp.success ? resp : null);
        });
      } catch {
        resolve(null);
      }
    });
    const names = refs.map(r => r.name).join('、');
    const lines = [`[知识库检索结果]（引用: ${names}）`];
    if (!searchResp) {
      lines.push('知识库检索失败：检索服务暂时不可用（这不代表知识库中没有相关内容）。');
    } else {
      const results = searchResp.results || [];
      if (results.length === 0) {
        lines.push('未找到与问题相关的内容。');
      } else {
        const nameById = new Map(refs.map(r => [r.id, r.name]));
        const groups = new Map();
        results.forEach((item) => {
          const cid = item.collectionId || '';
          if (!groups.has(cid)) groups.set(cid, { name: nameById.get(cid) || cid || t('contextBubble.labelKnowledge'), items: [] });
          groups.get(cid).items.push(item);
        });
        groups.forEach((group) => {
          lines.push('');
          lines.push(`【${group.name}】`);
          group.items.forEach((item) => {
            const score = typeof item.score === 'number' ? item.score.toFixed(3) : String(item.score ?? '');
            lines.push(`· 相关度 ${score}`);
            lines.push(String(item.content || '').trim().slice(0, 1500));
            lines.push('');
          });
        });
      }
    }
    lines.push('[/知识库检索结果]');
    return lines.join('\n') + '\n\n';
  }

  // ==================== 浮层内语音输入 ====================

  // 录音条是主输入框的单例节点：浮层发起录音期间临时搬进浮层，结束后原样归位（保留已绑定的取消/完成按钮）
  function moveVoiceBarToPopup() {
    const bar = document.getElementById('voiceRecorderBar');
    const box = popupEl?.querySelector('.sap-input-box');
    if (!bar || !box || voiceBarHome) return;
    voiceBarHome = { parent: bar.parentElement, nextSibling: bar.nextSibling };
    // 放进输入框块内做绝对定位悬浮层：始终浮在输入框上方，不占文档流，也不被上方附件区顶走
    box.insertBefore(bar, box.firstChild);
  }

  function restoreVoiceBar() {
    const bar = document.getElementById('voiceRecorderBar');
    const home = voiceBarHome;
    voiceBarHome = null;
    if (!bar || !home || !home.parent || !home.parent.isConnected) return;
    if (home.nextSibling && home.nextSibling.parentElement === home.parent) {
      home.parent.insertBefore(bar, home.nextSibling);
    } else {
      home.parent.appendChild(bar);
    }
  }

  function updatePopupVoiceButton(armed = isVoiceArmed()) {
    const btn = popupEl?.querySelector('.sap-voice-btn');
    if (!btn) return;
    btn.style.display = armed ? '' : 'none';
    if (!armed || popupVoiceOwned) return;
    // 未录音时 tooltip 跟随主 🎤（含快捷键提示）；录音中的文案由 voice-input 模块按状态写
    const mainBtn = document.getElementById('voiceInputBtn');
    const label = mainBtn?.getAttribute('aria-label') || t('voice.start');
    btn.title = mainBtn?.title || label;
    btn.setAttribute('aria-label', label);
  }

  // 归还录音条与输入目标，浮层语音回到待命态
  function restorePopupVoiceState() {
    if (!popupEl) return;
    popupVoiceOwned = false;
    restoreVoiceBar();
    restoreVoiceTarget();
    updatePopupVoiceButton(isVoiceArmed());
    updateSendState();
  }

  function initPopupVoice() {
    const btn = popupEl?.querySelector('.sap-voice-btn');
    if (!btn) return;
    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      // 主输入框正在录音时不抢占
      if (!popupVoiceOwned && isVoiceRecording()) return;
      if (!popupVoiceOwned) {
        moveVoiceBarToPopup();
        setVoiceTarget({
          input: popupEl.querySelector('.sap-input'),
          btn,
          adjustInputHeight: autoResizeInput,
        });
        popupVoiceOwned = true;
      }
      await toggleVoiceInput();
      // 未 armed / 启动失败直接回到 idle：立即归还目标，避免按钮与录音条悬挂
      if (popupVoiceOwned && !isVoiceRecording()) restorePopupVoiceState();
    });
    updatePopupVoiceButton(isVoiceArmed());
  }

  // ==================== 附件（图片 / 文件）与 $ 工作目录文件 ====================

  function clearPopupAttachments() {
    popupAttachmentVersion++;
    popupImages = [];
    popupFiles = [];
    renderPopupAttachments();
  }

  function renderPopupAttachments() {
    const bar = popupEl?.querySelector('.sap-attachments');
    if (!bar) return;
    const imagesEl = bar.querySelector('.sap-attachment-images');
    const filesEl = bar.querySelector('.sap-attachment-files');
    if (popupImages.length === 0 && popupFiles.length === 0) {
      bar.style.display = 'none';
      if (imagesEl) imagesEl.innerHTML = '';
      if (filesEl) filesEl.innerHTML = '';
      return;
    }
    bar.style.display = '';
    if (imagesEl) {
      imagesEl.style.display = popupImages.length ? '' : 'none';
      imagesEl.innerHTML = popupImages.map((img, index) => `
        <div class="sap-attachment-thumb" data-index="${index}">
          <img src="${escapeHtml(img.originalUrl || img.compressedUrl || '')}" alt="">
          <button type="button" class="sap-attachment-remove" data-remove-kind="image" data-index="${index}" title="${escapeHtml(t('sidePanel.popupAttachRemove'))}">×</button>
        </div>
      `).join('');
    }
    if (filesEl) {
      filesEl.style.display = popupFiles.length ? '' : 'none';
      filesEl.innerHTML = popupFiles.map((file, index) => {
        const statusText = file.status === 'extracting'
          ? t('sidePanel.popupAttachExtracting')
          : (file.status === 'error' ? (file.error || t('sidePanel.popupAttachFailed')) : '');
        return `
          <span class="sap-attachment-chip ${file.status === 'error' ? 'error' : ''}" title="${escapeHtml(file.path || file.name)}${statusText ? ` · ${escapeHtml(statusText)}` : ''}">
            <span class="sap-attachment-icon">${getFileIcon(file.name)}</span>
            <span class="sap-attachment-name">${escapeHtml(file.name)}</span>
            ${file.status === 'extracting' ? `<span class="sap-attachment-status">${escapeHtml(statusText)}</span>` : ''}
            ${file.status === 'error' ? `<span class="sap-attachment-status error">${escapeHtml(statusText)}</span>` : ''}
            <button type="button" class="sap-attachment-remove" data-remove-kind="file" data-index="${index}" title="${escapeHtml(t('sidePanel.popupAttachRemove'))}">×</button>
          </span>
        `;
      }).join('');
    }
    bar.querySelectorAll('.sap-attachment-remove').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const kind = btn.dataset.removeKind;
        const index = Number(btn.dataset.index);
        if (kind === 'image') popupImages.splice(index, 1);
        else popupFiles.splice(index, 1);
        renderPopupAttachments();
        updateSendState();
      });
    });
    imagesEl?.querySelectorAll('.sap-attachment-thumb').forEach((thumb) => {
      thumb.addEventListener('click', () => {
        const img = popupImages[Number(thumb.dataset.index)];
        if (!img) return;
        openImagePreview(img.originalUrl || img.compressedUrl, thumb.querySelector('img'), {
          // 编辑完成后回写到浮层自己的附件，避免只更新主输入框 state 导致浮层仍发旧图
          onEdited: (updated) => {
            const index = popupImages.indexOf(img);
            if (index === -1) return;
            popupImages[index] = updated;
            renderPopupAttachments();
            updateSendState();
          },
        });
      });
    });
  }

  async function addPopupImage(blob) {
    if (!state.enableImageInput) {
      showToast(t('sidePanel.popupImageNotEnabled'));
      return false;
    }
    const version = popupAttachmentVersion;
    try {
      const img = await compressImageBlob(blob);
      if (version !== popupAttachmentVersion) return false;
      if (!popupImages.some((x) => x.compressedUrl === img.compressedUrl)) {
        popupImages.push(img);
      }
      renderPopupAttachments();
      updateSendState();
      focusInput();
      return true;
    } catch (err) {
      logger.warn('[SelectionPopup] image compress failed:', err?.message);
      showToast(t('sidePanel.popupImageFailed'));
      return false;
    }
  }

  async function processPopupLocalFile(file, entry) {
    const version = popupAttachmentVersion;
    try {
      const text = await extractFileContent(file);
      if (version !== popupAttachmentVersion || !popupFiles.includes(entry)) return;
      entry.text = text || '';
      entry.status = 'done';
    } catch (err) {
      if (version !== popupAttachmentVersion || !popupFiles.includes(entry)) return;
      entry.status = 'error';
      entry.error = err?.message || t('sidePanel.popupAttachFailed');
    }
    renderPopupAttachments();
    updateSendState();
  }

  function addPopupLocalFiles(files) {
    const list = Array.from(files || []);
    if (list.length === 0) return;
    let added = false;
    for (const file of list) {
      const isImage = (file.type || '').startsWith('image/') || isImageFile(file.name);
      if (isImage) {
        addPopupImage(file);
        added = true;
        continue;
      }
      if (popupFiles.some((f) => !f.path && f.name === file.name && f.size === file.size)) continue;
      const entry = {
        name: file.name,
        size: file.size || 0,
        type: file.type || getMimeType(file.name),
        text: '',
        status: 'extracting',
      };
      popupFiles.push(entry);
      added = true;
      processPopupLocalFile(file, entry);
    }
    if (added) {
      renderPopupAttachments();
      updateSendState();
    }
  }

  async function processPopupWorkspaceFile(path, entry) {
    const version = popupAttachmentVersion;
    try {
      const result = await readFileContent(path);
      if (version !== popupAttachmentVersion || !popupFiles.includes(entry)) return;
      if (!result || result.success === false) {
        throw new Error(result?.error || t('sidePanel.popupAttachFailed'));
      }
      entry.text = result.content || '';
      if (!entry.size && result.size) entry.size = result.size;
      entry.status = 'done';
    } catch (err) {
      if (version !== popupAttachmentVersion || !popupFiles.includes(entry)) return;
      entry.status = 'error';
      entry.error = err?.message || t('sidePanel.popupAttachFailed');
    }
    renderPopupAttachments();
    updateSendState();
  }

  async function addPopupWorkspaceFiles(items) {
    for (const item of Array.from(items || [])) {
      const fullPath = typeof item === 'string' ? item : (item?.fullPath || item?.path);
      if (!fullPath) continue;
      const name = (typeof item === 'object' && item?.name) || fullPath.split(/[\\/]/).pop();
      if (isImageFile(name)) {
        if (!state.enableImageInput) {
          showToast(t('sidePanel.popupImageNotEnabled'));
          continue;
        }
        const version = popupAttachmentVersion;
        try {
          const res = await downloadFileStream(fullPath);
          if (version !== popupAttachmentVersion) return;
          if (!res?.success || !res.blob) throw new Error(res?.error || t('sidePanel.popupAttachFailed'));
          await addPopupImage(res.blob);
        } catch (err) {
          showToast(t('sidePanel.popupFileFailed', { error: err?.message || t('sidePanel.popupAttachFailed') }));
        }
        continue;
      }
      if (popupFiles.some((f) => f.path === fullPath)) continue;
      const entry = {
        name,
        size: (typeof item === 'object' && item?.size) || 0,
        type: getMimeType(name),
        text: '',
        status: 'extracting',
        path: fullPath,
      };
      popupFiles.push(entry);
      renderPopupAttachments();
      processPopupWorkspaceFile(fullPath, entry);
    }
    updateSendState();
  }

  function insertTextAtCaret(input, text) {
    if (!input || !text) return;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    input.value = input.value.slice(0, start) + text + input.value.slice(end);
    const caret = start + text.length;
    input.selectionStart = input.selectionEnd = caret;
    input.dispatchEvent(new Event('input'));
  }

  function initPopupAttachments() {
    const attachBtn = popupEl?.querySelector('.sap-attach-btn');
    const fileInput = popupEl?.querySelector('.sap-file-input');
    const inputArea = popupEl?.querySelector('.sap-input-area');
    const input = popupEl?.querySelector('.sap-input');

    if (attachBtn && fileInput) {
      attachBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (isStreaming) return;
        hidePopupPromptSelector();
        hidePopupFileSelector();
        fileInput.click();
      });
      fileInput.addEventListener('change', () => {
        const files = Array.from(fileInput.files || []);
        fileInput.value = '';
        if (files.length) addPopupLocalFiles(files);
      });
    }

    // 粘贴截图 / 粘贴文件
    input?.addEventListener('paste', (e) => {
      const items = e.clipboardData?.items;
      if (!items || items.length === 0) return;
      const files = [];
      let handled = false;
      for (const item of items) {
        if (item.kind !== 'file') continue;
        const file = item.getAsFile();
        if (!file) continue;
        if ((item.type || file.type || '').startsWith('image/')) {
          e.preventDefault();
          handled = true;
          addPopupImage(file);
          break;
        }
        e.preventDefault();
        handled = true;
        files.push(file);
      }
      if (files.length) addPopupLocalFiles(files);
      if (handled) {
        autoResizeInput();
        updateSendState();
      }
    });

    // 拖拽上传：本地文件 / 工作目录面板拖入的文件
    if (inputArea) {
      let dragDepth = 0;
      inputArea.addEventListener('dragenter', (e) => {
        e.preventDefault();
        e.stopPropagation();
        dragDepth++;
        inputArea.classList.add('drag-over');
      });
      inputArea.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      inputArea.addEventListener('dragleave', (e) => {
        e.preventDefault();
        e.stopPropagation();
        dragDepth = Math.max(0, dragDepth - 1);
        if (dragDepth === 0) inputArea.classList.remove('drag-over');
      });
      inputArea.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        dragDepth = 0;
        inputArea.classList.remove('drag-over');

        const workspaceData = e.dataTransfer?.getData?.('application/x-workspace-file');
        if (workspaceData) {
          try {
            const data = JSON.parse(workspaceData);
            const paths = Array.isArray(data.paths) && data.paths.length ? data.paths : (data.path ? [data.path] : []);
            if (paths.length) {
              addPopupWorkspaceFiles(paths);
              return;
            }
          } catch (err) {
            logger.warn('[SelectionPopup] parse workspace drag data failed:', err?.message);
          }
        }

        const files = Array.from(e.dataTransfer?.files || []);
        if (files.length) {
          addPopupLocalFiles(files);
          return;
        }
        const droppedText = e.dataTransfer?.getData?.('text/plain');
        if (droppedText) insertTextAtCaret(input, droppedText);
      });
    }
    renderPopupAttachments();
  }

  // ==================== 页面截图（整页 / 区域） ====================

  const POPUP_SHOT_ICONS = {
    full: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>',
    region: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.13 1L6 16a2 2 0 0 0 2 2h15"/><path d="M1 6.13L16 6a2 2 0 0 1 2 2v15"/></svg>',
  };

  function closeShotMenu() {
    if (shotMenuAbort) {
      try { shotMenuAbort.abort(); } catch { /* 已结束 */ }
      shotMenuAbort = null;
    }
    if (shotMenuEl) {
      shotMenuEl.remove();
      shotMenuEl = null;
    }
  }

  function openShotMenu(anchorBtn) {
    if (!popupEl || !anchorBtn) return;
    const menu = document.createElement('div');
    menu.className = 'sap-export-menu sap-shot-menu';
    menu.setAttribute('role', 'menu');
    const items = [
      { kind: 'full', labelKey: 'sidePanel.popupScreenshotFull', icon: POPUP_SHOT_ICONS.full },
      { kind: 'region', labelKey: 'sidePanel.popupScreenshotRegion', icon: POPUP_SHOT_ICONS.region },
    ];
    items.forEach((item) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sap-export-menu-item sap-shot-menu-item';
      btn.dataset.shotKind = item.kind;
      btn.setAttribute('role', 'menuitem');
      btn.innerHTML = `<span class="sap-export-menu-icon">${item.icon}</span><span>${escapeHtml(t(item.labelKey))}</span>`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        runPopupCapture(item.kind);
      });
      menu.appendChild(btn);
    });
    popupEl.appendChild(menu);
    shotMenuEl = menu;
    menu.style.left = '0px';
    menu.style.top = '0px';

    // 与导出菜单同一套定位：优先贴按钮上方，空间不足放下方，并左右收进窗口
    const rect = anchorBtn.getBoundingClientRect();
    const popupRect = popupEl.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const maxLeft = popupRect.width - menuRect.width - 8;
    let left = rect.left - popupRect.left;
    if (left > maxLeft) left = maxLeft;
    if (left < 8) left = 8;
    let top = rect.top - popupRect.top - menuRect.height - 6;
    if (top < 8) top = rect.bottom - popupRect.top + 6;
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;

    // 点击别处收起（点在截图上时交给按钮自己切换，避免刚关又开）
    shotMenuAbort = new AbortController();
    const signal = shotMenuAbort.signal;
    document.addEventListener('pointerdown', (e) => {
      if (!shotMenuEl) return;
      if (shotMenuEl.contains(e.target) || e.target.closest?.('.sap-screenshot-btn')) return;
      closeShotMenu();
    }, { capture: true, signal });
  }

  async function runPopupCapture(kind) {
    closeShotMenu();
    if (!state.enableImageInput) {
      showToast(t('sidePanel.popupImageNotEnabled'));
      return;
    }
    try {
      const mod = await import('./image-helpers.js');
      const blob = kind === 'region'
        ? await mod.captureRegionScreenshotBlob()
        : await mod.captureFullPageScreenshotBlob();
      // 区域选择被用户取消时不提示
      if (!blob) return;
      const added = await addPopupImage(blob);
      if (added !== false) showToast(t('sidePanel.popupScreenshotSuccess'));
    } catch (err) {
      if (kind === 'region') {
        if (err?.code === 'NO_ACTIVE_TAB') {
          showToast(t('sidePanel.popupScreenshotNoTab'));
          return;
        }
        logger.error('[SelectionPopup] region screenshot failed:', err);
        showToast(t('sidePanel.popupScreenshotRegionFailed'));
        return;
      }
      logger.error('[SelectionPopup] full page screenshot failed:', err);
      showToast(t('sidePanel.popupScreenshotFailed'));
    }
  }

  function initPopupScreenshot() {
    const btn = popupEl?.querySelector('.sap-screenshot-btn');
    if (!btn) return;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (isStreaming) return;
      if (!state.enableImageInput) {
        showToast(t('sidePanel.popupImageNotEnabled'));
        return;
      }
      hidePopupPromptSelector();
      hidePopupFileSelector();
      hidePopupAtSelector();
      if (shotMenuEl) {
        closeShotMenu();
        return;
      }
      openShotMenu(btn);
    });
  }

  // $ 工作目录文件选择器：悬浮在输入区上方，复用工作目录检索接口
  function hidePopupFileSelector() {
    popupFileResults = [];
    popupFileIndex = -1;
    if (popupFileSearchTimer) {
      clearTimeout(popupFileSearchTimer);
      popupFileSearchTimer = null;
    }
    popupFileSearchSeq++;
    if (!popupEl) return;
    const selector = popupEl.querySelector('.sap-file-selector');
    const list = popupEl.querySelector('.sap-file-list');
    if (selector) selector.classList.remove('show');
    if (list) list.innerHTML = '';
  }

  function selectPopupFileIndex(nextIndex) {
    popupFileIndex = nextIndex;
    popupEl?.querySelectorAll('.sap-file-list .prompt-item').forEach((item, index) => {
      const selected = index === popupFileIndex;
      item.classList.toggle('selected', selected);
      if (selected) item.scrollIntoView({ block: 'nearest' });
    });
  }

  function sortPopupFileResults(results, query) {
    const q = query.toLowerCase();
    return [...results].sort((a, b) => {
      const an = (a.name || '').toLowerCase();
      const bn = (b.name || '').toLowerCase();
      if (q) {
        const aPrefix = an.startsWith(q) ? 1 : 0;
        const bPrefix = bn.startsWith(q) ? 1 : 0;
        if (aPrefix !== bPrefix) return bPrefix - aPrefix;
      }
      const am = a.mtime || 0;
      const bm = b.mtime || 0;
      if (am !== bm) return bm - am;
      return an.localeCompare(bn);
    });
  }

  function renderPopupFileList(results, root, query) {
    const selector = popupEl?.querySelector('.sap-file-selector');
    const list = popupEl?.querySelector('.sap-file-list');
    if (!selector || !list) return;
    const files = sortPopupFileResults((results || []).filter((r) => r && r.type !== 'directory'), query);
    const items = files.slice(0, POPUP_FILE_MAX_VISIBLE);
    popupFileResults = items;
    popupFileIndex = items.length ? 0 : -1;

    if (items.length === 0) {
      list.innerHTML = `<div class="prompt-empty">${escapeHtml(t('sidePanel.popupFileSelectorEmpty'))}</div>`;
    } else {
      const normRoot = (root || '').replace(/\\/g, '/').replace(/\/+$/, '');
      list.innerHTML = items.map((item, index) => {
        const fullPath = (item.fullPath || '').replace(/\\/g, '/').replace(/\/+/g, '/');
        const relPath = normRoot && fullPath.startsWith(normRoot)
          ? fullPath.substring(normRoot.length).replace(/^\//, '')
          : fullPath;
        return `
          <div class="prompt-item ${index === 0 ? 'selected' : ''}" data-index="${index}" title="${escapeHtml(fullPath)}">
            <span class="prompt-item-index">${index + 1}</span>
            <span class="prompt-item-icon">${getFileIcon(item.name)}</span>
            <span class="prompt-item-content">${escapeHtml(item.name)}</span>
            <span class="sap-file-path">${escapeHtml(relPath)}</span>
          </div>
        `;
      }).join('');
      list.querySelectorAll('.prompt-item').forEach((item) => {
        item.addEventListener('mousedown', (e) => e.preventDefault());
        item.addEventListener('click', () => {
          const entry = popupFileResults[Number(item.dataset.index)];
          if (entry) applyPopupFile(entry);
        });
      });
    }
    selector.classList.add('show');
  }

  function refreshPopupFileSelector(filterText = '') {
    const selector = popupEl?.querySelector('.sap-file-selector');
    const list = popupEl?.querySelector('.sap-file-list');
    const header = popupEl?.querySelector('.sap-file-header');
    if (!selector || !list) return;
    const query = (filterText || '').trim();
    const seq = ++popupFileSearchSeq;
    if (popupFileSearchTimer) clearTimeout(popupFileSearchTimer);
    if (header) header.textContent = t('sidePanel.popupFileSelectorHint');

    const run = async () => {
      if (seq !== popupFileSearchSeq) return;
      list.innerHTML = `<div class="prompt-empty">${escapeHtml(t('sidePanel.popupFileSelectorSearching'))}</div>`;
      selector.classList.add('show');
      try {
        const root = await getWorkspaceRoot();
        if (seq !== popupFileSearchSeq) return;
        if (!root) {
          popupFileResults = [];
          popupFileIndex = -1;
          list.innerHTML = `<div class="prompt-empty">${escapeHtml(t('sidePanel.popupFileSelectorNoWorkspace'))}</div>`;
          return;
        }
        let results;
        if (query) {
          results = await searchFilesRemote(root, query, 200);
        } else {
          const dirResult = await listDirectory(root);
          if (!dirResult || dirResult.success === false) {
            throw new Error(dirResult?.error || 'load failed');
          }
          const normRoot = root.replace(/\\/g, '/').replace(/\/+$/, '');
          results = (dirResult.entries || []).map((e) => ({
            name: e.name,
            type: e.type || 'file',
            size: e.size,
            mtime: e.mtime,
            fullPath: `${normRoot}/${e.name}`.replace(/\\/g, '/').replace(/\/+/g, '/'),
          }));
        }
        if (seq !== popupFileSearchSeq) return;
        renderPopupFileList(results, root, query);
      } catch (err) {
        if (seq !== popupFileSearchSeq) return;
        popupFileResults = [];
        popupFileIndex = -1;
        list.innerHTML = `<div class="prompt-empty">${escapeHtml(t('sidePanel.popupFileSelectorLoadFailed', { error: err?.message || '' }))}</div>`;
      }
    };
    popupFileSearchTimer = setTimeout(run, query ? 180 : 0);
  }

  function updatePopupFileSelector() {
    const input = popupEl?.querySelector('.sap-input');
    if (!input) return;
    const trigger = resolveActiveTrigger({ value: input.value, caret: input.selectionStart });
    if (trigger && trigger.key === 'dollar') {
      refreshPopupFileSelector(trigger.filterText || '');
    } else {
      hidePopupFileSelector();
    }
  }

  // 选中工作目录文件：去掉输入框里的 $xxx 触发文本，并作为附件引用（读取内容）
  function applyPopupFile(item) {
    const input = popupEl?.querySelector('.sap-input');
    if (input) {
      const stripped = stripActiveTrigger(input.value, input.selectionStart ?? input.value.length, 'dollar');
      if (stripped) {
        input.value = stripped.value;
        input.selectionStart = input.selectionEnd = stripped.caret;
      }
    }
    hidePopupFileSelector();
    addPopupWorkspaceFiles([item]);
    if (input) {
      autoResizeInput();
      updateSendState();
      input.focus();
    }
  }

  // ==================== 浮层内划词：选中内容上下文 + 逐级浮窗菜单 ====================

  function setPopupBaseSelection(text, contextText, truncated) {
    popupBaseSelection = { text: text || '', context: contextText || '', truncated: !!truncated };
    syncPopupSelectionContext();
  }

  /** 把基础选中内容与后续划词追加的片段拼成发送用的上下文 */
  function syncPopupSelectionContext() {
    const textParts = [];
    const contextParts = [];
    let truncated = false;
    if (popupBaseSelection.text) textParts.push(popupBaseSelection.text);
    if (popupBaseSelection.context) contextParts.push(popupBaseSelection.context);
    if (popupBaseSelection.truncated) truncated = true;
    for (const item of popupExtraSelections) {
      if (item?.text) textParts.push(item.text);
      if (item?.context) contextParts.push(item.context);
      if (item?.truncated) truncated = true;
    }
    currentSelectedText = textParts.join('\n\n---\n\n');
    currentContextText = contextParts.join('\n\n---\n\n');
    currentTruncated = truncated;
    renderPopupSelectionChips();
  }

  function renderPopupSelectionChips() {
    const wrap = popupEl?.querySelector('.sap-selection-chips');
    if (!wrap) return;
    if (popupExtraSelections.length === 0) {
      wrap.style.display = 'none';
      wrap.innerHTML = '';
      return;
    }
    wrap.style.display = '';
    wrap.innerHTML = popupExtraSelections.map((item, index) => {
      const preview = (item.text || '').replace(/\s+/g, ' ').trim();
      const label = preview.length > 40 ? `${preview.slice(0, 40)}…` : preview;
      return `
        <span class="sap-selection-chip" title="${escapeAttr(item.text || '')}">
          <span class="sap-selection-chip-text">${escapeHtml(label)}</span>
          <button type="button" class="sap-selection-chip-close" data-selection-index="${index}" title="${escapeAttr(t('sidePanel.popupAtRemove'))}" aria-label="${escapeAttr(t('sidePanel.popupAtRemove'))}">×</button>
        </span>`;
    }).join('');
    wrap.querySelectorAll('.sap-selection-chip-close').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const index = Number(btn.dataset.selectionIndex);
        if (!Number.isInteger(index) || index < 0 || index >= popupExtraSelections.length) return;
        popupExtraSelections.splice(index, 1);
        syncPopupSelectionContext();
      });
    });
  }

  function addPopupSelectionEntry({ text, context = '', truncated = false } = {}, { replace = false } = {}) {
    const selected = String(text || '').trim();
    // 划词总开关开启时与主会话一致：新的一次选中顶掉上一次自动添加的选中内容
    if (replace) popupExtraSelections = [];
    if (!selected) {
      if (replace) syncPopupSelectionContext();
      return false;
    }
    if (popupBaseSelection.text === selected || popupExtraSelections.some((item) => item.text === selected)) {
      if (replace) syncPopupSelectionContext();
      return false;
    }
    popupExtraSelections.push({
      text: selected,
      context: context || '',
      truncated: !!truncated,
    });
    syncPopupSelectionContext();
    return true;
  }

  function clearPopupSelectionExtras() {
    popupExtraSelections = [];
    renderPopupSelectionChips();
  }

  function isInPopupSelectionScope(node) {
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    if (!el || !popupEl || !popupEl.contains(el)) return false;
    if (el.closest('.sap-input-area, .sap-header, .sap-status, .sap-selection, .sap-selection-chips')) return false;
    if (!el.closest('.sap-turn-answer, .sap-turn-q-text')) return false;
    if (el.closest('.sap-turn-actions, .sap-followups, .code-block-toolbar, .table-toolbar, .mermaid-toolbar')) return false;
    return true;
  }

  function ensurePopupSelectionMenu() {
    if (popupSelectionMenuEl?.isConnected) return popupSelectionMenuEl;
    const menu = document.createElement('div');
    menu.className = 'selection-floating-menu sap-selection-menu';
    menu.innerHTML = `
      <div class="menu-header">
        <span class="menu-header-title"></span>
        <div class="menu-header-actions">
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
    document.body.appendChild(menu);
    const copyBtn = menu.querySelector('.menu-copy-btn');
    copyBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!popupSelectionMenuText) return;
      const pendingText = popupSelectionMenuText;
      copyToClipboard(pendingText, copyBtn);
      showToast(t('sidePanel.popupCopied'), 'success');
      window.getSelection()?.removeAllRanges();
      hidePopupSelectionMenu();
    });
    popupSelectionMenuEl = menu;
    return menu;
  }

  function hidePopupSelectionMenu() {
    if (popupSelectionMenuEl) popupSelectionMenuEl.classList.remove('show');
    popupSelectionMenuText = '';
    popupSelectionMenuRange = null;
    popupSelectionMenuContext = { context: '', truncated: false };
  }

  function destroyPopupSelectionMenu() {
    hidePopupSelectionMenu();
    if (popupSelectionMenuEl) {
      popupSelectionMenuEl.remove();
      popupSelectionMenuEl = null;
    }
  }

  function positionSelectionContextMenu(menu, mouseX, mouseY, itemCount, showAdd) {
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const estimatedMenuHeight = 40 + itemCount * 36 + 45 + (showAdd ? 36 : 0);
    const estimatedMenuWidth = 180;
    const menuOffset = 30;
    let top = mouseY - estimatedMenuHeight - menuOffset;
    let left = mouseX - 20;
    if (top < 8) top = mouseY + menuOffset;
    if (left + estimatedMenuWidth > viewportWidth - 8) {
      left = mouseX - estimatedMenuWidth - menuOffset;
      if (left < 8) left = mouseX + 20;
    }
    if (left < 8) left = 8;
    if (top + estimatedMenuHeight > viewportHeight - 8) {
      top = mouseY - estimatedMenuHeight - menuOffset;
      if (top < 8) top = 8;
    }
    menu.style.top = top + 'px';
    menu.style.left = left + 'px';
    menu.style.maxHeight = Math.min(320, Math.max(120, viewportHeight - top - 20)) + 'px';
  }

  function openNestedPromptFromSelection(prompt, selectedText, range, anchorEl) {
    const rangeSnapshot = range ? range.cloneRange() : null;
    const rect = anchorEl?.getBoundingClientRect?.();
    const x = rect ? rect.left + rect.width / 2 : popupSelectionMenuMouseX;
    const y = rect ? rect.bottom : popupSelectionMenuMouseY;
    const source = getSourceSnapshot();
    window.getSelection()?.removeAllRanges();
    hidePopupSelectionMenu();
    openSelectionAnswerPopup(prompt, selectedText, x, y, rangeSnapshot, { source });
  }

  // 右侧图标：在当前浮层会话中执行指令（新增一轮），不另开下级浮窗。
  // 选中内容作为本轮引用内容随问题一起展示在问题气泡里，不放进输入区 chips
  function executePromptInCurrentPopup(prompt, selectedText, contextInfo) {
    if (!prompt) return;
    window.getSelection()?.removeAllRanges();
    hidePopupSelectionMenu();
    if (isStreaming) return;
    pendingPromptSelection = {
      selectedText: selectedText || '',
      contextText: contextInfo?.context || '',
      truncated: !!contextInfo?.truncated,
    };
    const input = popupEl?.querySelector('.sap-input');
    if (input) input.value = '';
    currentQuestion = prompt.content || '';
    setPopupTitle(buildPopupTitleForQuestion(currentQuestion));
    sendRequest();
  }

  function openNestedCustomAskFromSelection(selectedText, range, anchorEl) {
    const rangeSnapshot = range ? range.cloneRange() : null;
    const rect = anchorEl?.getBoundingClientRect?.();
    const x = rect ? rect.left + rect.width / 2 : popupSelectionMenuMouseX;
    const y = rect ? rect.bottom : popupSelectionMenuMouseY;
    const source = getSourceSnapshot();
    window.getSelection()?.removeAllRanges();
    hidePopupSelectionMenu();
    openSelectionCustomAskPopup(selectedText, x, y, rangeSnapshot, { source });
  }

  function addSelectedTextToPopupContext(text, contextInfo) {
    addPopupSelectionEntry({
      text,
      context: contextInfo?.context || '',
      truncated: !!contextInfo?.truncated,
    });
    window.getSelection()?.removeAllRanges();
    hidePopupSelectionMenu();
    if (popupEl && !popupEl.classList.contains('show-input')) popupEl.classList.add('show-input');
    focusInput();
  }

  function openSelectionContextMenu(selectedText, mouseX, mouseY, range, contextInfo) {
    // 同一时刻只保留当前窗口的划词菜单
    for (const inst of popupInstances) {
      if (inst !== api) inst.hideSelectionMenu?.();
    }
    const menu = ensurePopupSelectionMenu();
    const menuPrompts = (state.customPrompts || []).filter((p) => p.enabledInMenu === true);
    popupSelectionMenuText = selectedText || '';
    popupSelectionMenuRange = range ? range.cloneRange() : null;
    popupSelectionMenuContext = { context: contextInfo?.context || '', truncated: !!contextInfo?.truncated };

    menu.querySelector('.menu-header-title').textContent = t('sidePanel.askBasedOnSelection');
    const copyBtn = menu.querySelector('.menu-copy-btn');
    if (copyBtn) copyBtn.title = t('sidePanel.copySelectionTooltip');
    const itemsEl = menu.querySelector('.menu-items');
    const footerEl = menu.querySelector('.menu-footer');
    itemsEl.innerHTML = '';
    footerEl.innerHTML = '';

    menuPrompts.forEach((prompt) => {
      const raw = String(prompt.content || '');
      const displayContent = raw.length > 10 ? `${raw.substring(0, 10)}...` : raw;
      const item = document.createElement('div');
      item.className = 'menu-item';
      item.innerHTML = `
        <span class="menu-item-label">${escapeHtml(displayContent)}</span>
        <span class="menu-item-actions">
          <span class="menu-item-code">/${escapeHtml(prompt.code || '')}</span>
          <button class="menu-item-chat-btn" type="button" title="${escapeAttr(t('sidePanel.sendToChatTooltip'))}" aria-label="${escapeAttr(t('sidePanel.sendToChatTooltip'))}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8z"/>
            </svg>
          </button>
        </span>
      `;
      // 整行点击：在下一级浮窗中执行该指令
      item.addEventListener('click', (e) => {
        e.stopPropagation();
        const rangeSnapshot = popupSelectionMenuRange ? popupSelectionMenuRange.cloneRange() : null;
        const text = popupSelectionMenuText || selectedText;
        openNestedPromptFromSelection(prompt, text, rangeSnapshot, item);
      });
      // 右侧对话图标：在当前浮层会话里直接执行（与主会话菜单同一语义：在哪层菜单点，就在哪层会话执行）
      item.querySelector('.menu-item-chat-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        const text = popupSelectionMenuText || selectedText;
        const ctx = { ...popupSelectionMenuContext };
        executePromptInCurrentPopup(prompt, text, ctx);
      });
      itemsEl.appendChild(item);
    });

    const divider = document.createElement('div');
    divider.className = 'menu-divider';
    footerEl.appendChild(divider);

    const customItem = document.createElement('div');
    customItem.className = 'menu-item menu-item-custom';
    customItem.innerHTML = `
      <span class="menu-item-custom-label">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 20h9"/>
          <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/>
        </svg>
        <span>${escapeHtml(t('sidePanel.customAskMenuItem'))}</span>
      </span>
    `;
    customItem.addEventListener('click', (e) => {
      e.stopPropagation();
      const rangeSnapshot = popupSelectionMenuRange ? popupSelectionMenuRange.cloneRange() : null;
      const text = popupSelectionMenuText || selectedText;
      openNestedCustomAskFromSelection(text, rangeSnapshot, customItem);
    });
    footerEl.appendChild(customItem);

    // 与主会话一致：划词总开关关闭时，才需要手动「添加到对话」
    const showAddToConversation = !state.enableSelectionQuery;
    if (showAddToConversation) {
      const addItem = document.createElement('div');
      addItem.className = 'menu-item menu-item-custom menu-item-add-to-conversation';
      addItem.innerHTML = `
        <span class="menu-item-custom-label">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 3v12"/>
            <path d="m7 10 5 5 5-5"/>
            <path d="M4 20h16"/>
          </svg>
          <span>${escapeHtml(t('sidePanel.addToConversationMenuItem'))}</span>
        </span>
      `;
      addItem.addEventListener('click', (e) => {
        e.stopPropagation();
        const text = popupSelectionMenuText || selectedText;
        const ctx = { ...popupSelectionMenuContext };
        addSelectedTextToPopupContext(text, ctx);
      });
      footerEl.appendChild(addItem);
    }

    // 菜单挂 body 且要压过所有浮层窗口
    const topZ = POPUP_BASE_Z_INDEX + popupFrontOrder.length + 5;
    menu.style.zIndex = String(topZ);
    positionSelectionContextMenu(menu, mouseX, mouseY, menuPrompts.length, showAddToConversation);
    menu.classList.add('show');
  }

  function initPopupSelectionMenu() {
    if (!popupEl) return;
    const signal = instanceAbort?.signal;
    document.addEventListener('mousedown', (e) => {
      if (!popupEl?.contains(e.target)) return;
      if (e.target.closest?.('.sap-input-area, .sap-header, .sap-status')) return;
      popupSelectionMenuMouseX = e.clientX;
      popupSelectionMenuMouseY = e.clientY;
    }, { signal });
    document.addEventListener('mouseup', (e) => {
      if (!popupEl?.contains(e.target)) return;
      if (e.target.closest?.('.sap-input-area, .sap-header, .sap-status')) return;
      popupSelectionMenuMouseX = e.clientX;
      popupSelectionMenuMouseY = e.clientY;
      setTimeout(() => {
        if (!popupEl) return;
        const selection = window.getSelection();
        if (!selection || selection.isCollapsed || !selection.toString().trim()) {
          hidePopupSelectionMenu();
          return;
        }
        const selectedText = selection.toString().trim();
        if (!isInPopupSelectionScope(selection.anchorNode)) {
          hidePopupSelectionMenu();
          return;
        }
        const range = selection.getRangeAt(0).cloneRange();
        const { context, truncated } = extractSelectionContext(range, selectedText);
        if (state.enableSelectionQuery) {
          // 与主会话划词自动挂载一致：新选中内容替换上一次，而不是累积多条引用
          addPopupSelectionEntry({ text: selectedText, context, truncated }, { replace: true });
        }
        openSelectionContextMenu(selectedText, popupSelectionMenuMouseX, popupSelectionMenuMouseY, range, { context, truncated });
      }, 50);
    }, { signal });
    // 点击菜单以外任意位置收起菜单
    document.addEventListener('mousedown', (e) => {
      if (!popupSelectionMenuEl?.classList.contains('show')) return;
      if (popupSelectionMenuEl.contains(e.target)) return;
      hidePopupSelectionMenu();
    }, { capture: true, signal });
  }

  // 输入区：中文输入法组词时按 Enter 选词不能误发送，用 composition 状态兜底
  function initAskInput() {
    const input = popupEl.querySelector('.sap-input');
    const sendBtn = popupEl.querySelector('.sap-send');
    let composing = false;

    input.addEventListener('compositionstart', () => { composing = true; });
    input.addEventListener('compositionend', () => {
      composing = false;
      updateSendState();
    });
    input.addEventListener('input', () => {
      inputHistoryIndex = -1;
      // 仅浮层发起录音时同步手改；主输入框录音中不能把浮层的编辑误记到主草稿上
      if (popupVoiceOwned) notifyVoiceInputEdited();
      autoResizeInput();
      updateSendState();
      updatePopupPromptSelector();
      updatePopupFileSelector();
      updatePopupAtSelector();
    });
    // 内联补全与主输入框同一套实现：输入历史 + 提示词库，灰字预览、Tab 确认
    const popupSelectorOpen = () => ['.sap-prompt-selector', '.sap-file-selector', '.sap-at-selector']
      .some(sel => !!popupEl?.querySelector(sel)?.classList.contains('show'));
    const inlineCompletion = initInputCompletion({
      input,
      getCandidates: () => collectCompletionCandidates({
        history: state.inputHistory,
        prompts: state.customPrompts,
      }),
      isBlocked: () => composing || popupSelectorOpen(),
    });
    popupInlineCompletion = inlineCompletion;
    // 点击 / 选择器以外的区域即收起（与主会话一致）：不必手动删掉输入框里的触发符
    document.addEventListener('click', (e) => {
      const selector = popupEl?.querySelector('.sap-prompt-selector');
      if (!selector || !selector.classList.contains('show')) return;
      if (selector.contains(e.target)) return;
      hidePopupPromptSelector();
    }, { signal: instanceAbort?.signal });
    input.addEventListener('keydown', (e) => {
      const selector = popupEl?.querySelector('.sap-prompt-selector');
      const selectorOpen = !!selector && selector.classList.contains('show');
      const fileSelector = popupEl?.querySelector('.sap-file-selector');
      const fileOpen = !!fileSelector && fileSelector.classList.contains('show');
      const atSelector = popupEl?.querySelector('.sap-at-selector');
      const atOpen = !!atSelector && atSelector.classList.contains('show');

      // Tab：确认内联补全。没有灰字建议时返回 false，保持原有 Tab 行为
      if (e.key === 'Tab' && !e.shiftKey && inlineCompletion.accept()) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      // Esc：录音中优先取消录音并回滚草稿（与主输入框一致），不误清空输入框
      if (e.key === 'Escape' && handleVoiceEscape()) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      // @ 助手/模型/网页/知识库选择器打开时：上下键切换、Enter 选中、Tab 切换 Tab、Esc 收起
      if (atOpen) {
        const count = popupAtResults.length;
        if (e.key === 'Tab' && !popupAtMerged) {
          e.preventDefault();
          const tabBtns = Array.from(popupEl.querySelectorAll('.sap-at-tabs .prompt-tab'));
          if (tabBtns.length > 0) {
            const curIdx = tabBtns.findIndex(b => b.dataset.popupAtTab === popupAtTab);
            const dir = e.shiftKey ? -1 : 1;
            const nextBtn = tabBtns[(curIdx + dir + tabBtns.length) % tabBtns.length];
            if (nextBtn) {
              popupAtTab = nextBtn.dataset.popupAtTab;
              renderPopupAtSelector('');
            }
          }
          return;
        }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          if (count > 0) {
            popupAtIndex = e.key === 'ArrowDown'
              ? (popupAtIndex + 1) % count
              : (popupAtIndex <= 0 ? count - 1 : popupAtIndex - 1);
            const items = popupEl.querySelectorAll('.sap-at-list .prompt-item');
            items.forEach((item, idx) => {
              const sel = idx === popupAtIndex;
              item.classList.toggle('selected', sel);
              if (sel && typeof item.scrollIntoView === 'function') item.scrollIntoView({ block: 'nearest' });
            });
          }
          return;
        }
        if (e.key === 'Enter' && !e.shiftKey && !(composing || e.isComposing)) {
          e.preventDefault();
          const entry = popupAtIndex >= 0 ? popupAtResults[popupAtIndex] : null;
          if (entry) {
            if (entry.type === 'knowledge') {
              applyPopupAtEntry(entry, { keepOpen: !!(e.ctrlKey || e.metaKey) });
            } else {
              applyPopupAtEntry(entry);
            }
          }
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          hidePopupAtSelector();
          return;
        }
      }

      // $ 工作目录文件选择器打开时：上下键切换、Enter 引用文件、Esc 收起
      if (fileOpen) {
        const count = popupFileResults.length;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          // 空结果（搜索中/无匹配）也要拦住方向键，避免落入历史输入回填把 $ 触发文本冲掉
          e.preventDefault();
          if (count > 0) {
            selectPopupFileIndex(
              e.key === 'ArrowDown'
                ? (popupFileIndex + 1) % count
                : (popupFileIndex <= 0 ? count - 1 : popupFileIndex - 1)
            );
          }
          return;
        }
        if (e.key === 'Enter' && !e.shiftKey && !(composing || e.isComposing)) {
          // 结果为空/加载中时同样拦住 Enter，避免把带 $ 的文本当成问题直接发送
          e.preventDefault();
          const entry = popupFileIndex >= 0 ? popupFileResults[popupFileIndex] : null;
          if (entry) applyPopupFile(entry);
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          hidePopupFileSelector();
          return;
        }
      }

      // / 指令/技能/MCP 选择器打开时：上下键切换、Tab 切 Tab、Enter 选中、Esc 收起
      if (selectorOpen) {
        const count = popupPromptResults.length;
        if (e.key === 'Tab' && !popupPromptMerged) {
          e.preventDefault();
          const tabBtns = Array.from(popupEl.querySelectorAll('.sap-slash-tabs .prompt-tab'));
          if (tabBtns.length > 0) {
            const curIdx = tabBtns.findIndex(b => b.dataset.popupSlashTab === popupPromptTab);
            const dir = e.shiftKey ? -1 : 1;
            const nextBtn = tabBtns[(curIdx + dir + tabBtns.length) % tabBtns.length];
            if (nextBtn) {
              popupPromptTab = nextBtn.dataset.popupSlashTab;
              renderPopupPromptSelector('');
            }
          }
          return;
        }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          if (count > 0) {
            popupPromptIndex = e.key === 'ArrowDown'
              ? (popupPromptIndex + 1) % count
              : (popupPromptIndex <= 0 ? count - 1 : popupPromptIndex - 1);
            selectPopupPromptIndex(popupPromptIndex);
          }
          return;
        }
        if (e.key === 'Enter' && !e.shiftKey && !(composing || e.isComposing)) {
          e.preventDefault();
          const entry = popupPromptIndex >= 0 ? popupPromptResults[popupPromptIndex] : null;
          if (entry) {
            if (entry.type === 'prompt') {
              applyPopupPrompt(entry.prompt, { send: !(e.ctrlKey || e.metaKey) });
            } else {
              applyPopupSlashContextEntry(entry, { keepOpen: !!(e.ctrlKey || e.metaKey) });
            }
          }
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          hidePopupPromptSelector();
          return;
        }
      }

      // Esc 清空输入内容；输入框已空时不拦截，交给浮层的 Esc 关闭逻辑
      if (e.key === 'Escape') {
        // 灰字建议随输入清空一起消失，Esc 不做「先收建议」的分层
        inlineCompletion.hide();
        if (input.value) {
          e.preventDefault();
          e.stopPropagation();
          input.value = '';
          inputHistoryIndex = -1;
          hidePopupPromptSelector();
          hidePopupFileSelector();
          hidePopupAtSelector();
          autoResizeInput();
          updateSendState();
        }
        return;
      }

      // 上下键翻输入历史：与主输入框共用 state.inputHistory 及同一套边界判定
      if (!selectorOpen && !fileOpen && !atOpen && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        const nav = resolveHistoryNav({
          key: e.key,
          value: input.value,
          caret: input.selectionStart,
          history: state.inputHistory,
          index: inputHistoryIndex,
        });
        if (nav.handled) {
          e.preventDefault();
          inputHistoryIndex = nav.index;
          input.value = nav.value;
          autoResizeInput();
          updateSendState();
          input.setSelectionRange(nav.value.length, nav.value.length);
          updatePopupPromptSelector();
          updatePopupFileSelector();
          updatePopupAtSelector();
          return;
        }
      }

      if (e.key !== 'Enter' || e.shiftKey) return;
      if (composing || e.isComposing) return;
      e.preventDefault();
      submitQuestion();
    });
    sendBtn.addEventListener('click', () => {
      if (isStreaming) {
        stopPopupTask();
        return;
      }
      submitQuestion();
    });

    // 点击输入区/选择器以外的地方时收起指令、文件与 @ 列表
    popupEl.addEventListener('mousedown', (e) => {
      if (e.target.closest?.('.sap-input, .sap-prompt-selector, .sap-file-selector, .sap-at-selector, .sap-at-chips, .sap-attachments')) return;
      hidePopupPromptSelector();
      hidePopupFileSelector();
      hidePopupAtSelector();
    });
  }

  // 工具开关：勾选后本轮自定义问答走带工具的 ReAct 执行；勾选状态持久化
  function initToolsToggle() {
    const checkbox = popupEl?.querySelector('.sap-tools-checkbox');
    if (!checkbox) return;
    checkbox.addEventListener('change', () => {
      useToolsPrefDirty = true;
      useTools = checkbox.checked;
      saveUseToolsPref(useTools);
    });
  }

  function autoResizeInput() {
    const input = popupEl?.querySelector('.sap-input');
    if (!input) return;
    // 浮层不可见时不量高：display:none 下 scrollHeight 为 0，会把高度写死成一条线
    if (!popupEl.classList.contains('show')) return;
    input.style.height = 'auto';
    // border-box 下 scrollHeight 不含边框，补上边框再判定，否则单行也会因 2px 溢出冒出滚动条
    const border = input.offsetHeight - input.clientHeight;
    const contentHeight = input.scrollHeight + border;
    input.style.height = Math.min(contentHeight, 96) + 'px';
    // 超过上限才允许滚动；删回单行时立刻关掉，滚动条不会残留
    input.style.overflowY = contentHeight > 96 ? 'auto' : 'hidden';
  }

  function updateSendState() {
    if (!popupEl) return;
    const input = popupEl.querySelector('.sap-input');
    const sendBtn = popupEl.querySelector('.sap-send');
    const checkbox = popupEl.querySelector('.sap-tools-checkbox');
    const attachBtn = popupEl.querySelector('.sap-attach-btn');
    const screenshotBtn = popupEl.querySelector('.sap-screenshot-btn');
    if (!input || !sendBtn) return;
    const wasStop = sendBtn.classList.contains('is-stop');
    if (isStreaming !== wasStop) {
      sendBtn.innerHTML = isStreaming ? POPUP_STOP_ICON : POPUP_SEND_ICON;
    }
    sendBtn.classList.toggle('is-stop', isStreaming);
    if (isStreaming) {
      // 执行中：发送按钮变成终止按钮，始终可点
      sendBtn.title = t('sidePanel.popupStopTask');
      sendBtn.setAttribute('aria-label', t('sidePanel.popupStopTask'));
      sendBtn.disabled = false;
    } else {
      // 文件仍在解析时不允许发送，避免把半截/空文件内容带进请求
      const extracting = popupFiles.some((f) => f.status === 'extracting');
      sendBtn.title = t('sidePanel.popupSendHint');
      sendBtn.setAttribute('aria-label', t('sidePanel.popupSend'));
      sendBtn.disabled = !input.value.trim() || extracting;
    }
    if (checkbox) checkbox.disabled = isStreaming;
    if (attachBtn) attachBtn.disabled = isStreaming;
    if (screenshotBtn) {
      screenshotBtn.disabled = isStreaming;
      // 图片识别关闭时与主会话一致：隐藏截图入口
      screenshotBtn.style.display = state.enableImageInput ? '' : 'none';
      if (!state.enableImageInput && shotMenuEl) closeShotMenu();
    }
    // 最小化时标题栏就是状态胶囊：执行中/已完成跟随本轮状态即时切换
    if (minimized) syncMiniUI();
  }

  // 中断当前任务：通知后台取消，并把当前轮的加载态/按钮/输入区立即恢复为可继续提问
  function stopPopupTask() {
    if (!isStreaming) return;
    const sessionId = currentSessionId;
    const turnData = currentTurnData;
    const answerEl = currentTurnAnswerEl;
    isStreaming = false;
    currentSessionId = null;
    pendingUserContent = '';
    hidePopupStatus();
    if (sessionId) {
      try {
        chrome.runtime.sendMessage({ type: 'CANCEL_REACT', sessionId }).catch(() => {});
      } catch {
        // 扩展上下文失效时忽略
      }
    }
    // 仅收尾本轮真正在执行的加载态：避免在异步准备阶段点停止时误改上一轮已完成回答
    if (turnData?.isActive) {
      turnData.isActive = false;
      const partial = currentResult.trim();
      if (partial) {
        // 已经流式输出部分内容：保留已生成内容并标注已中断，允许复制/转入/重新生成
        turnData.answer = currentResult;
        turnData.completed = true;
        updatePopupContent(formatMessageContent(currentResult));
        const content = answerEl?.querySelector('.sap-content');
        if (content) {
          const note = document.createElement('div');
          note.className = 'sap-stopped';
          note.textContent = t('sidePanel.popupStopped');
          // 放在正文之外，避免“已中断”提示混入复制/转入对话的内容
          content.insertAdjacentElement('afterend', note);
        }
        rebuildPopupHistory();
        ensureTurnSpeakButton(turnData);
        // 中断保留的部分回答同样计入留存，关闭/刷新后仍可在收纳箱找回
        recordDirty = true;
        persistCustomQaRecord();
        schedulePersistOpenPopupStates();
      } else {
        // 还没输出内容：用“已中断”替换加载条
        turnData.answer = '';
        turnData.completed = false;
        if (answerEl) {
          answerEl.innerHTML = `<div class="sap-stopped">${escapeHtml(t('sidePanel.popupStopped'))}</div>`;
        }
      }
    }
    syncInputPlaceholder();
    showTurnActions();
    updateSendState();
  }

  // 提交输入框里的问题：一次提交即一轮独立问答，沿用同一份选中内容与原文上下文
  function submitQuestion() {
    if (isStreaming) return;
    const input = popupEl?.querySelector('.sap-input');
    const question = (input?.value || '').trim();
    if (!question) return;
    input.value = '';
    autoResizeInput();
    // 写入共享输入历史，供本次及下次 ↑/↓ 回填
    addToInputHistory(question);
    inputHistoryIndex = -1;
    hidePopupPromptSelector();
    hidePopupFileSelector();
    hidePopupAtSelector();
    // 录音中直接发送：先收尾浮层语音，避免录音条与输入目标悬挂
    if (popupVoiceOwned && isVoiceRecording()) {
      abortVoiceInput();
      restorePopupVoiceState();
    }
    currentQuestion = question;
    // 追问立即刷新窗口标题（预置指令、分叉、自定义问答统一跟随最新提问）
    setPopupTitle(buildPopupTitleForQuestion(question));
    sendRequest();
  }

  function syncInputPlaceholder() {
    const input = popupEl?.querySelector('.sap-input');
    if (!input) return;
    // 自定义模式下首次提问前提示“问什么”，出过结果后就变成追问语义
    const firstAsk = isCustomMode && !popupEl.classList.contains('has-result');
    input.placeholder = firstAsk
      ? t('sidePanel.popupCustomPlaceholder')
      : t('sidePanel.popupFollowupPlaceholder');
  }

  function focusInput() {
    const input = popupEl?.querySelector('.sap-input');
    if (!input) return;
    // 等浮层显示完成后再聚焦/量高，否则 display:none 阶段两者都无效
    requestAnimationFrame(() => {
      autoResizeInput();
      input.focus();
    });
  }

  // 每次打开时刷新静态文案（支持 i18n 热切换，不缓存翻译结果）
  function applyPopupLabels() {
    if (!popupEl) return;
    popupEl.querySelector('.sap-close').title = t('sidePanel.popupClose');
    const jumpBtn = popupEl.querySelector('.sap-jump-btn');
    if (jumpBtn) {
      jumpBtn.title = t('sidePanel.popupJumpToSession');
      jumpBtn.setAttribute('aria-label', t('sidePanel.popupJumpToSession'));
    }
    const scrollBtn = popupEl.querySelector('.sap-scroll-bottom-btn');
    if (scrollBtn) {
      scrollBtn.title = t('sidePanel.popupScrollBottom');
      scrollBtn.setAttribute('aria-label', t('sidePanel.popupScrollBottom'));
    }
    // 每条回答下方的操作按钮（按轮次动态创建；只刷新文案，保留前置图标）
    [
      ['.sap-turn-copy', 'sidePanel.popupCopy'],
      ['.sap-turn-fork', 'sidePanel.popupFork'],
      ['.sap-turn-transfer', 'sidePanel.popupTransfer'],
      ['.sap-turn-regen', 'sidePanel.popupRegenerate'],
    ].forEach(([selector, key]) => {
      popupEl.querySelectorAll(selector).forEach((btn) => {
        const label = btn.querySelector('.sap-turn-action-label');
        if (label) label.textContent = t(key);
        btn.title = t(key);
        btn.setAttribute('aria-label', t(key));
      });
    });
    [
      ['.sap-turn-q-copy', 'sidePanel.popupUserCopy'],
      ['.sap-turn-q-edit', 'sidePanel.popupUserEdit'],
      ['.sap-turn-q-del', 'sidePanel.popupUserDelete'],
    ].forEach(([selector, key]) => {
      popupEl.querySelectorAll(selector).forEach((btn) => {
        btn.title = t(key);
        btn.setAttribute('aria-label', t(key));
      });
    });
    const attachBtn = popupEl.querySelector('.sap-attach-btn');
    if (attachBtn) {
      attachBtn.title = t('sidePanel.popupAttachAdd');
      attachBtn.setAttribute('aria-label', t('sidePanel.popupAttachAdd'));
    }
    const screenshotBtn = popupEl.querySelector('.sap-screenshot-btn');
    if (screenshotBtn) {
      screenshotBtn.title = t('sidePanel.popupScreenshot');
      screenshotBtn.setAttribute('aria-label', t('sidePanel.popupScreenshot'));
    }
    const toolsLabel = popupEl.querySelector('.sap-tools-label');
    if (toolsLabel) {
      toolsLabel.textContent = t('sidePanel.popupUseTools');
      toolsLabel.title = t('sidePanel.popupUseToolsHint');
    }
    const toolsCheckbox = popupEl.querySelector('.sap-tools-checkbox');
    if (toolsCheckbox) toolsCheckbox.checked = useTools;
    const selLabel = popupEl.querySelector('.sap-selection-label');
    if (selLabel) selLabel.textContent = t('sidePanel.popupSelectedLabel');
    syncFullscreenButton(popupEl.querySelector('.sap-fs-btn'), isPanelFullscreen(popupEl));
    syncMiniUI();
    updatePopupVoiceButton(isVoiceArmed());
    renderPopupAtChips();
    syncInputPlaceholder();
    updateSendState();
    updateSessionJumpButton();
  }

  function positionPopup(mouseX, mouseY) {
    const el = ensurePopupEl();
    // 浮层采用 fixed 定位，mouseX/mouseY 为视口坐标，直接 clamp 到视口内
    const w = 320;
    const h = 280;
    const offset = 12;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // 多窗口并存时按前台顺序向右下错开，避免新窗口完全盖住旧窗口
    const cascade = Math.min(Math.max(popupFrontOrder.length - 1, 0), 6) * 20;

    let top = mouseY + offset + cascade;
    let left = mouseX - w / 2 + cascade;

    if (left < 8) left = 8;
    if (left + w > vw - 8) left = Math.max(8, vw - w - 8 - cascade);
    if (top + h > vh - 8) top = mouseY - h - offset + cascade;
    if (top < 8) top = 8;
    if (top + h > vh - 8) top = Math.max(8, vh - h - 8);

    el.style.position = 'fixed';
    el.style.top = top + 'px';
    el.style.left = left + 'px';
  }

  // ==================== 最小化（收起到右上角胶囊） ====================

  const MINI_ICON_MINIMIZE = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg>';
  const MINI_ICON_RESTORE = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/></svg>';
  const MINI_ICON_DONE = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
  // 胶囊与视口的最小边距（拖动与夹取共用）
  const POPUP_DRAG_EDGE = 8;

  /** 窗口内是否已有完成的问答轮次（胶囊「已完成」状态的判据） */
  function hasCompletedTurn() {
    return popupTurns.some((turn) => !!turn?.completed);
  }

  /** 正常态展示窗口标题；最小化态改为「执行中 / 已完成 / 标题」 */
  function renderPopupTitle() {
    if (!popupEl) return;
    const titleEl = popupEl.querySelector('.sap-title');
    if (!titleEl) return;
    const baseTitle = popupTitleText || t('sidePanel.popupTitle');
    let text = baseTitle;
    if (minimized) {
      if (isStreaming) text = t('sidePanel.popupStatusRunning');
      else if (hasCompletedTurn()) text = t('sidePanel.popupStatusDone');
      else text = isCustomMode ? t('sidePanel.popupCustomTitle') : baseTitle;
      popupEl.title = t('sidePanel.popupMiniRestoreHint', { title: baseTitle });
    } else {
      popupEl.removeAttribute('title');
    }
    titleEl.textContent = text;
  }

  /** 胶囊左侧状态图标：执行中转圈 / 完成对勾 / 空闲不占位 */
  function renderMiniStatus() {
    const el = popupEl?.querySelector('.sap-mini-status');
    if (!el) return;
    const running = minimized && isStreaming;
    const done = minimized && !isStreaming && hasCompletedTurn();
    el.classList.toggle('is-running', running);
    el.classList.toggle('is-done', done);
    if (running) el.innerHTML = '<span class="sap-mini-spinner"></span>';
    else if (done) el.innerHTML = MINI_ICON_DONE;
    else el.innerHTML = '';
  }

  /** 同步最小化相关 UI（按钮图标/文案 + 标题 + 状态图标） */
  function syncMiniUI() {
    if (!popupEl) return;
    const btn = popupEl.querySelector('.sap-min-btn');
    if (btn) {
      btn.innerHTML = minimized ? MINI_ICON_RESTORE : MINI_ICON_MINIMIZE;
      const label = t(minimized ? 'sidePanel.popupRestore' : 'sidePanel.popupMinimize');
      btn.title = label;
      btn.setAttribute('aria-label', label);
      btn.setAttribute('aria-pressed', String(minimized));
    }
    renderPopupTitle();
    renderMiniStatus();
  }

  /** 设置窗口标题（最小化时标题位展示状态，原文留作恢复与提示） */
  function setPopupTitle(title) {
    popupTitleText = title || '';
    renderPopupTitle();
  }

  /** 由问题生成窗口标题：标题跟随最新提问，不再重复追加「- 分叉」后缀 */
  function buildPopupTitleForQuestion(question) {
    return String(question || '').trim() || t('sidePanel.popupCustomTitle');
  }

  /**
   * 视口尺寸变化后把浮层夹回可视区。
   * 浮层几何是打开/拖拽时按当时的视口写死的内联值，主窗口或侧栏缩小后
   * 会整块落到可视区外（用户看不到也点不到）；缩放过（sap-resized）的窗口
   * 宽高也是内联固定值，需要一并收敛。
   */
  function clampPopupToViewport() {
    if (!popupEl || minimized) return;
    if (!popupEl.classList.contains('show')) return;
    if (isPanelFullscreen(popupEl)) return;
    const rect = popupEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const gap = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let width = rect.width;
    let height = rect.height;
    if (popupEl.classList.contains('sap-resized')) {
      width = Math.min(width, Math.max(160, vw - gap * 2));
      height = Math.min(height, Math.max(120, vh - gap * 2));
      popupEl.style.width = `${Math.round(width)}px`;
      popupEl.style.height = `${Math.round(height)}px`;
    }
    const left = Math.min(Math.max(gap, rect.left), Math.max(gap, vw - gap - width));
    const top = Math.min(Math.max(gap, rect.top), Math.max(gap, vh - gap - height));
    popupEl.style.position = 'fixed';
    popupEl.style.left = `${Math.round(left)}px`;
    popupEl.style.top = `${Math.round(top)}px`;
  }

  /** 胶囊被拖动过（已是显式坐标）时，把整颗夹回可视区；贴边态无需处理 */
  function clampMiniToViewport() {
    if (!popupEl || !minimized) return;
    if (!popupEl.classList.contains('sap-mini-detached')) return;
    const rect = popupEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const gap = POPUP_DRAG_EDGE;
    const left = Math.min(Math.max(gap, rect.left), Math.max(gap, window.innerWidth - gap - rect.width));
    const top = Math.min(Math.max(gap, rect.top), Math.max(gap, window.innerHeight - gap - rect.height));
    popupEl.style.left = `${Math.round(left)}px`;
    popupEl.style.top = `${Math.round(top)}px`;
  }

  /** 切换最小化：全屏态先退出（全屏 inset 会压掉胶囊定位），恢复时夹回可视区 */
  function setMinimized(next) {
    if (!popupEl) return;
    const target = !!next;
    if (target === minimized) return;
    if (target) hidePopupSelectionMenu();
    if (target && isPanelFullscreen(popupEl)) {
      exitPanelFullscreen(popupEl);
      syncFullscreenButton(popupEl.querySelector('.sap-fs-btn'), false);
    }
    // 收起前的窗口矩形：胶囊统一按它的右上角「原地收起」
    const prevRect = target && !minimized ? popupEl.getBoundingClientRect() : null;
    // 展开前的胶囊矩形：拖动过的胶囊展开时要保持它（即窗口右上角）不动
    const miniRect = !target && minimized ? popupEl.getBoundingClientRect() : null;
    if (prevRect) preMinimizePos = { left: prevRect.left, top: prevRect.top };
    minimized = target;
    popupEl.classList.toggle('sap-minimized', minimized);
    popupEl.classList.remove('resizing');
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    syncMiniUI();
    if (minimized) {
      // 新一次收起：胶囊位置从窗口右上角重新算，拖动标记归零
      miniDragged = false;
      // 原地收起：胶囊贴到窗口右上角（右边、顶边分别对齐窗口的右/上边），
      // 首次收起与拖动过之后一致；随后再夹回可视区，避免窗口本就在屏幕边缘时飞出。
      popupEl.classList.add('sap-mini-detached');
      popupEl.style.position = 'fixed';
      popupEl.style.top = `${Math.round(prevRect ? prevRect.top : POPUP_DRAG_EDGE)}px`;
      // 先落到 0 再量宽度：胶囊宽度由内容自适应，量到之后再算出右边对齐的 left
      popupEl.style.left = '0px';
      const capsuleWidth = popupEl.getBoundingClientRect().width || 0;
      const anchorRight = prevRect ? prevRect.right : window.innerWidth - POPUP_DRAG_EDGE;
      popupEl.style.left = `${Math.round(anchorRight - capsuleWidth)}px`;
      clampMiniToViewport();
    } else {
      // 反方向展开：胶囊没被拖动过就回到收起前的原窗口位置；
      // 胶囊被拖动过则保持胶囊的右上角不动，窗口向左展开（右上角不位移）。
      if (preMinimizePos && !miniDragged) {
        popupEl.style.position = 'fixed';
        popupEl.style.left = `${Math.round(preMinimizePos.left)}px`;
        popupEl.style.top = `${Math.round(preMinimizePos.top)}px`;
      } else if (miniRect) {
        popupEl.style.position = 'fixed';
        popupEl.style.top = `${Math.round(miniRect.top)}px`;
        // 先落 0 再量展开后的窗口宽度，让窗口右边与胶囊右边对齐
        popupEl.style.left = '0px';
        const expandedWidth = popupEl.getBoundingClientRect().width || 0;
        popupEl.style.left = `${Math.round(miniRect.right - expandedWidth)}px`;
      }
      preMinimizePos = null;
      miniDragged = false;
      clampPopupToViewport();
    }
    schedulePersistOpenPopupStates();
  }

  /**
   * 窗口持久化快照：只有已有留存记录（recordId）的窗口才参与恢复。
   * 收起且未脱离贴边时，内联 left/top 是展开后的窗口位置，胶囊位置由 CSS 决定。
   */
  function getWindowState() {
    if (!popupEl || !recordId) return null;
    if (!popupEl.classList.contains('show')) return null;
    const rect = popupEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const detached = popupEl.classList.contains('sap-mini-detached');
    const resized = popupEl.classList.contains('sap-resized');
    const inlineLeft = parseFloat(popupEl.style.left);
    const inlineTop = parseFloat(popupEl.style.top);
    const useRect = detached || !minimized;
    const inlineW = resized ? parseFloat(popupEl.style.width) : NaN;
    const inlineH = resized ? parseFloat(popupEl.style.height) : NaN;
    return {
      recordId,
      minimized,
      detached,
      resized,
      left: useRect ? Math.round(rect.left) : (Number.isFinite(inlineLeft) ? Math.round(inlineLeft) : null),
      top: useRect ? Math.round(rect.top) : (Number.isFinite(inlineTop) ? Math.round(inlineTop) : null),
      width: Number.isFinite(inlineW) ? Math.round(inlineW) : null,
      height: Number.isFinite(inlineH) ? Math.round(inlineH) : null,
      // 收起状态额外存展开锚点：刷新恢复后展开同样回到收起前的窗口位置
      windowLeft: minimized && preMinimizePos ? Math.round(preMinimizePos.left) : null,
      windowTop: minimized && preMinimizePos ? Math.round(preMinimizePos.top) : null,
      // 收起后胶囊又被拖动：刷新恢复后展开应以胶囊位置为准
      miniDragged: minimized && miniDragged,
    };
  }

  /** 恢复窗口几何与收起状态：坐标会再夹一次视口，避免换分辨率后跑到屏幕外 */
  function restoreWindowState(state) {
    if (!popupEl || !state) return;
    const left = Number(state.left);
    const top = Number(state.top);
    const hasPos = Number.isFinite(left) && Number.isFinite(top);
    const width = Number(state.width);
    const height = Number(state.height);
    if (state.resized && Number.isFinite(width) && Number.isFinite(height)) {
      popupEl.classList.add('sap-resized');
      popupEl.style.width = `${Math.round(width)}px`;
      popupEl.style.height = `${Math.round(height)}px`;
    }
    if (hasPos) {
      popupEl.style.position = 'fixed';
      popupEl.style.left = `${Math.round(left)}px`;
      popupEl.style.top = `${Math.round(top)}px`;
    }
    if (state.minimized) {
      setMinimized(true);
      // 展开锚点：优先用快照里的「收起前窗口位置」，展开时回到原处
      const windowLeft = Number(state.windowLeft);
      const windowTop = Number(state.windowTop);
      if (Number.isFinite(windowLeft) && Number.isFinite(windowTop)) {
        preMinimizePos = { left: windowLeft, top: windowTop };
      }
      // 收起后被拖动过的胶囊：展开按拖动后的位置，不回到旧窗口位置
      miniDragged = !!state.miniDragged;
      if (state.detached && hasPos) {
        // 胶囊独立坐标：按原位置还原，而不是重新按窗口右上角收一次
        popupEl.classList.add('sap-mini-detached');
        popupEl.style.position = 'fixed';
        popupEl.style.left = `${Math.round(left)}px`;
        popupEl.style.top = `${Math.round(top)}px`;
        clampMiniToViewport();
      }
    } else {
      clampPopupToViewport();
    }
    schedulePersistOpenPopupStates();
  }

  // 清空浮层问答历史流（选中内容块保留）
  function clearPopupTurns() {
    // 本轮气泡即将被清掉：正在朗读这条回答时先停掉，避免播报串到新内容
    stopSpeechWithin(popupEl);
    currentTurnEl = null;
    currentTurnAnswerEl = null;
    currentTurnData = null;
    popupTurns = [];
    const answer = popupEl?.querySelector('.sap-answer');
    if (answer) answer.innerHTML = '';
    renderPopupQuestionNav();
  }

  // 依据界面历史流重建发送给模型的多轮上下文（失败/未完成的轮次不进入历史）
  function rebuildPopupHistory() {
    const pairs = [];
    for (const turn of popupTurns) {
      if (!turn.completed || !turn.answer) continue;
      pairs.push({ role: 'user', content: turn.userContent });
      // 保留思考内容：DeepSeek 思考模式 + 工具的多轮追问要求回传历史 reasoning_content
      pairs.push({ role: 'assistant', content: turn.answer, reasoningContent: turn.reasoningContent || undefined });
    }
    popupHistory = pairs.slice(-POPUP_HISTORY_LIMIT);
  }


  // 操作数量摘要：齿轮/终端图标与主会话工具组标题同风格
  const STEPS_ICON_SVG = '<svg class="sap-turn-steps-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>';

  // 本轮操作数量：执行中实时累加，完成后作为历史摘要常驻
  function renderTurnSteps(turnData) {
    if (!turnData) return;
    const el = turnData.stepsEl;
    if (!el) return;
    const count = turnData.toolStepCount || 0;
    if (count <= 0) {
      el.style.display = 'none';
      el.innerHTML = '';
      return;
    }
    el.style.display = '';
    el.title = t('sidePanel.popupStatusStepsTitle', { count });
    el.innerHTML = `${STEPS_ICON_SVG}<span>${escapeHtml(t('sidePanel.popupTurnSteps', { count }))}</span>`;
  }

  // 执行中状态条右侧的操作计数（与历史摘要同口径）
  function renderPopupStatusStepCount() {
    const el = popupEl?.querySelector('.sap-status-count');
    if (!el) return;
    const count = currentTurnData?.toolStepCount || 0;
    if (count <= 0) {
      el.hidden = true;
      el.textContent = '';
      el.removeAttribute('title');
      return;
    }
    el.hidden = false;
    el.textContent = t('sidePanel.popupStatusSteps', { count });
    el.title = t('sidePanel.popupStatusStepsTitle', { count });
  }

  // 在当前轮底部工具条里展示本轮 Token 消耗（无数据时隐藏）
  function renderTurnTokenUsage(turnData, usage) {
    const summary = normalizePopupTokenUsage(usage);
    turnData.tokenUsage = summary;
    const tag = turnData.tokenTagEl;
    if (!tag) return;
    if (!summary) {
      tag.style.display = 'none';
      return;
    }
    tag.style.display = 'inline-flex';
    tag.style.cursor = 'pointer';
    tag.title = t('sidePanel.popupTokenUsageTitle', {
      total: formatTokenCount(summary.totalTokens),
      prompt: formatTokenCount(summary.promptTokens),
      completion: formatTokenCount(summary.completionTokens),
    });
    tag.innerHTML = `<span class="token-tag-icon">⬤</span><span class="token-tag-value">${formatTokenCount(summary.totalTokens)}</span>`;
  }

  // 用户问题气泡上的操作条：复制 / 编辑（回填输入框，重新发送会新增一轮）/ 删除整轮
  function createQuestionActions(turnData) {
    const actions = document.createElement('div');
    actions.className = 'sap-turn-q-actions';
    const icons = {
      copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>',
      edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
      del: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>',
    };
    const defs = [
      { className: 'sap-turn-q-btn sap-turn-q-copy', icon: icons.copy, labelKey: 'sidePanel.popupUserCopy', onClick: (e) => copyTurnQuestion(turnData, e.currentTarget) },
      { className: 'sap-turn-q-btn sap-turn-q-edit', icon: icons.edit, labelKey: 'sidePanel.popupUserEdit', onClick: () => handleEditQuestion(turnData) },
      { className: 'sap-turn-q-btn sap-turn-q-del', icon: icons.del, labelKey: 'sidePanel.popupUserDelete', onClick: () => handleDeleteTurn(turnData) },
    ];
    for (const def of defs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = def.className;
      btn.innerHTML = `<span class="sap-turn-q-icon">${def.icon}</span>`;
      btn.title = t(def.labelKey);
      btn.setAttribute('aria-label', t(def.labelKey));
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        def.onClick(e);
      });
      actions.appendChild(btn);
    }
    return actions;
  }

  function copyTurnQuestion(turnData, btn) {
    const text = turnData?.question || '';
    if (!text) return;
    copyToClipboard(text, btn);
    showToast(t('sidePanel.popupQuestionCopied'), 'success');
  }

  // 编辑：把该轮问题与附件回填到输入框；不删除原轮次，重新发送按主会话语义在末尾新增一轮
  function handleEditQuestion(turnData) {
    if (isStreaming || !turnData) return;
    const input = popupEl?.querySelector('.sap-input');
    if (!input) return;
    popupAttachmentVersion++;
    popupImages = (turnData.images || [])
      .map((img) => {
        const compressedUrl = img?.compressedUrl || img?.dataUrl || img?.originalUrl || '';
        const originalUrl = img?.originalUrl || compressedUrl;
        if (!compressedUrl && !originalUrl) return null;
        return {
          originalUrl,
          compressedUrl: compressedUrl || originalUrl,
          dataUrl: img?.dataUrl || compressedUrl,
          width: img?.width,
          height: img?.height,
        };
      })
      .filter(Boolean);
    popupFiles = (turnData.files || []).map((file) => {
      const entry = {
        name: file?.name || '',
        size: file?.size || 0,
        type: file?.type || '',
        text: file?.text || '',
        status: file?.status === 'error' ? 'error' : 'done',
        path: file?.path || '',
      };
      if (!entry.text && entry.path) entry.status = 'extracting';
      return entry;
    });
    renderPopupAttachments();
    popupFiles
      .filter((entry) => entry.status === 'extracting' && entry.path)
      .forEach((entry) => { processPopupWorkspaceFile(entry.path, entry); });
    input.value = turnData.question || '';
    input.style.height = '';
    input.style.overflowY = '';
    inputHistoryIndex = -1;
    hidePopupPromptSelector();
    hidePopupFileSelector();
    hidePopupAtSelector();
    if (popupEl && !popupEl.classList.contains('show-input')) popupEl.classList.add('show-input');
    autoResizeInput();
    updateSendState();
    focusInput();
    const body = popupEl?.querySelector('.sap-body');
    if (body) body.scrollTop = body.scrollHeight;
  }

  // 删除：确认后移除整轮问答（问题 + 答案），并同步多轮上下文与留存
  async function handleDeleteTurn(turnData) {
    if (isStreaming || !turnData) return;
    const showConfirm = typeof window !== 'undefined' && typeof window.showCustomConfirm === 'function'
      ? window.showCustomConfirm.bind(window)
      : null;
    if (!showConfirm) return;
    let confirmed = false;
    try {
      confirmed = await showConfirm(t('sidePanel.popupDeleteConfirmMessage'), t('sidePanel.popupDeleteConfirmTitle'));
    } catch {
      confirmed = false;
    }
    if (!confirmed) return;
    const index = popupTurns.indexOf(turnData);
    if (index === -1) return;
    stopSpeechWithin(turnData.el);
    turnData.el?.remove();
    popupTurns.splice(index, 1);
    if (currentTurnData === turnData) {
      currentTurnData = null;
      currentTurnEl = null;
      currentTurnAnswerEl = null;
    }
    clearPopupFollowups();
    rebuildPopupHistory();
    showTurnActions();
    if (!popupTurns.some((turn) => turn.completed && turn.answer)) {
      popupEl?.classList.remove('has-result');
    }
    recordDirty = true;
    if (popupTurns.some((turn) => turn.completed && turn.answer)) {
      persistCustomQaRecord();
    } else if (recordId) {
      // 所有轮次都删光了：同步清理已留存的旧记录，避免重开收纳箱/刷新后已删内容又回来
      const staleId = recordId;
      recordId = null;
      recordCreatedAt = null;
      recordTitle = '';
      forkMetadata = null;
      recordDirty = false;
      deletePersistedRecord(staleId);
    }
    schedulePersistOpenPopupStates();
    updateSendState();
  }

  // 操作条：只展示图标（窗口小、工具多，带文字容易展示不全），文案走 title / aria-label
  function createTurnActions(turnData) {
    const actions = document.createElement('div');
    actions.className = 'sap-turn-actions';
    actions.style.display = 'none';

    const icons = {
      copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>',
      fork: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="M6 8.5v7"/><path d="M6 12h8a4 4 0 0 0 4-4V6"/></svg>',
      export: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v10"/><path d="M8 10l4 4 4-4"/><path d="M5 19h14"/></svg>',
      transfer: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h13"/><path d="M13 6l6 6-6 6"/></svg>',
      regen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.34 6.34"/><path d="M20 4v7h-7"/></svg>',
    };
    const defs = [
      { className: 'sap-turn-action sap-turn-copy', icon: icons.copy, labelKey: 'sidePanel.popupCopy', onClick: (e) => handleCopy(turnData, e) },
      { className: 'sap-turn-action sap-turn-export', icon: icons.export, labelKey: 'sidePanel.popupExport', onClick: (e) => toggleTurnExportMenu(turnData, e.currentTarget) },
      { className: 'sap-turn-action sap-turn-transfer', icon: icons.transfer, labelKey: 'sidePanel.popupTransfer', onClick: () => handleTransferToChat(turnData) },
      { className: 'sap-turn-action sap-turn-fork', icon: icons.fork, labelKey: 'sidePanel.popupFork', onClick: () => handleForkTurn(turnData) },
      { className: 'sap-turn-action sap-turn-regen', icon: icons.regen, labelKey: 'sidePanel.popupRegenerate', onClick: () => handleRegenerateTurn(turnData) },
    ];
    for (const def of defs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = def.className;
      btn.innerHTML = `<span class="sap-turn-action-icon">${def.icon}</span>`;
      btn.title = t(def.labelKey);
      btn.setAttribute('aria-label', t(def.labelKey));
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        def.onClick(e);
      });
      actions.appendChild(btn);
      if (def.className.includes('sap-turn-export')) turnData.exportBtn = btn;
    }
    // 本轮 Token 消耗标签：初始隐藏，回答完成后按实际 usage 展示，点击可看明细
    const tokenTag = document.createElement('span');
    tokenTag.className = 'token-usage-tag sap-turn-token';
    tokenTag.style.display = 'none';
    tokenTag.addEventListener('click', (e) => {
      e.stopPropagation();
      if (turnData.tokenUsage) {
        showTokenPopup(turnData.tokenUsage, tokenTag, {
          model: turnData.modelName || '',
          providerProfileId: turnData.providerProfileId || '',
          providerName: turnData.providerName || '',
        });
      }
    });
    // 右侧操作区：文件产物按钮与 Token 消耗标签固定在工具条右侧展示
    const rightGroup = document.createElement('div');
    rightGroup.className = 'sap-turn-actions-right';
    rightGroup.appendChild(tokenTag);
    actions.appendChild(rightGroup);
    turnData.tokenTagEl = tokenTag;
    return actions;
  }

  // 回答完成后刷新各轮操作按钮：仅最新一轮已完成且无工具执行记录的回答显示「重新生成」，
  // 历史轮/工具执行过的轮次只保留复制、转入对话等操作（避免重新生成导致工具副作用重复执行）
  function showTurnActions() {
    popupTurns.forEach((turn, index) => {
      if (!turn.actionsEl) return;
      const isLatest = index === popupTurns.length - 1;
      turn.actionsEl.style.display = turn.completed ? '' : 'none';
      const regenBtn = turn.actionsEl.querySelector('.sap-turn-regen');
      const hasToolSteps = (turn.toolStepCount || 0) > 0;
      if (regenBtn) regenBtn.style.display = (isLatest && turn.completed && !hasToolSteps) ? '' : 'none';
    });
    renderPopupQuestionNav();
  }

  /**
   * 为已完成轮次补挂文件产物按钮（与主会话一致：文件图标 + 数量角标，点击弹出产物列表）。
   * 无产物时不创建按钮；已挂过则复用，避免重复挂载。
   */
  function ensureTurnArtifactsButton(turnData) {
    if (!turnData?.actionsEl || !turnData.completed) return;
    if (turnData.actionsEl.querySelector('.sap-turn-artifacts')) return;
    const artifacts = Array.isArray(turnData.artifacts) ? turnData.artifacts : [];
    if (artifacts.length === 0) return;
    preFilterDeletedArtifacts(artifacts);
    if (artifacts.length === 0) return;
    turnData.artifacts = artifacts;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'artifacts-btn sap-turn-action sap-turn-artifacts';
    btn.title = t('artifacts.btnTitle', { count: artifacts.length });
    btn.setAttribute('aria-label', t('artifacts.btnTitle', { count: artifacts.length }));
    btn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
        <polyline points="14 2 14 8 20 8"/>
        <line x1="12" y1="18" x2="12" y2="12"/>
        <line x1="9" y1="15" x2="15" y2="15"/>
      </svg>
      <span class="artifacts-btn-count">${artifacts.length}</span>
    `;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      showArtifactsModal(artifacts, btn, { abovePopup: true });
    });
    // 放在工具条右侧操作区（位于 Token 标签右侧），不再占据左侧主操作按钮首位
    const rightGroup = turnData.actionsEl.querySelector('.sap-turn-actions-right');
    if (rightGroup) rightGroup.appendChild(btn);
    else turnData.actionsEl.appendChild(btn);
    // 异步过滤工作目录外/不存在的文件并同步角标，全部失效时隐藏按钮
    validateArtifactsAsync(artifacts, btn);
  }

  /**
   * 为已完成轮次补挂语音播报按钮（与主会话页脚同一套图标与状态机）。
   * 播报脚本取自渲染后的 .markdown-body，必须等该轮回答渲染完再创建；
   * 全局同一时刻只有一条在播（message-speech 里的单例会话 + speechSynthesis），
   * 因此主会话、多个自定义问答窗口之间互斥：点哪一条，正在播的那条自动停止。
   */
  function ensureTurnSpeakButton(turnData) {
    if (!turnData?.actionsEl || !turnData.answerEl || !turnData.completed) return;
    if (turnData.actionsEl.querySelector('.sap-turn-speech')) return;
    const btn = createSpeakButton(turnData.answerEl, 'sap-turn-action sap-turn-speech', { iconOnly: true });
    if (!btn) return;
    const exportBtn = turnData.actionsEl.querySelector('.sap-turn-export');
    if (exportBtn) turnData.actionsEl.insertBefore(btn, exportBtn);
    else turnData.actionsEl.appendChild(btn);
  }

  // ==================== 导出（Word / PDF / 图片 / Markdown） ====================

  const POPUP_EXPORT_ICONS = {
    word: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 1.8H4.3a1 1 0 0 0-1 1v10.4a1 1 0 0 0 1 1h7.4a1 1 0 0 0 1-1V5z"/><path d="M9.5 1.8V5h3.2"/><path d="M5.9 8l.8 3 1-2 1 2 .8-3"/></svg>',
    pdf: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 1.8H4.3a1 1 0 0 0-1 1v10.4a1 1 0 0 0 1 1h7.4a1 1 0 0 0 1-1V5z"/><path d="M9.5 1.8V5h3.2"/><path d="M6.1 12V8h1.2a1.2 1.2 0 0 1 0 2.4H6.1"/></svg>',
    image: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.2" y="3.2" width="11.6" height="9.6" rx="1.4"/><circle cx="5.9" cy="6.4" r="1"/><path d="M3.4 11.4l3.1-3.1 2 2 1.7-1.7 2.4 2.4"/></svg>',
    markdown: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 1.8H4.3a1 1 0 0 0-1 1v10.4a1 1 0 0 0 1 1h7.4a1 1 0 0 0 1-1V5z"/><path d="M9.5 1.8V5h3.2"/><path d="M5.6 12V8.4l1.4 1.8 1.4-1.8V12"/><path d="M10.6 9v2.4"/><path d="M9.8 10.6l.8.8.8-.8"/></svg>',
  };

  function closeTurnExportMenu() {
    if (exportMenuAbort) {
      try { exportMenuAbort.abort(); } catch { /* 已结束 */ }
      exportMenuAbort = null;
    }
    if (exportMenuEl) {
      exportMenuEl.remove();
      exportMenuEl = null;
    }
  }

  /**
   * 打开本轮回答的导出菜单（参考主会话的四种导出：Word / PDF / 图片 / Markdown）。
   * 菜单用 fixed 定位挂在窗口上：内容区可滚动，绝对定位会被 .sap-body 裁剪。
   * @param {Object} turnData
   * @param {HTMLElement} anchorBtn - 导出触发按钮
   */
  function toggleTurnExportMenu(turnData, anchorBtn) {
    if (exportMenuEl) {
      closeTurnExportMenu();
      return;
    }
    if (!popupEl || !anchorBtn) return;

    const menu = document.createElement('div');
    menu.className = 'sap-export-menu';
    menu.setAttribute('role', 'menu');
    const items = [
      { kind: 'docx', labelKey: 'sidePanel.popupExportWord', icon: POPUP_EXPORT_ICONS.word },
      { kind: 'pdf', labelKey: 'sidePanel.popupExportPdf', icon: POPUP_EXPORT_ICONS.pdf },
      { kind: 'image', labelKey: 'sidePanel.popupExportImage', icon: POPUP_EXPORT_ICONS.image },
      { kind: 'md', labelKey: 'sidePanel.popupExportMarkdown', icon: POPUP_EXPORT_ICONS.markdown },
    ];
    items.forEach((item) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sap-export-menu-item';
      btn.setAttribute('role', 'menuitem');
      btn.innerHTML = `<span class="sap-export-menu-icon">${item.icon}</span><span>${escapeHtml(t(item.labelKey))}</span>`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeTurnExportMenu();
        exportTurnAnswer(turnData, item.kind, anchorBtn);
      });
      menu.appendChild(btn);
    });
    popupEl.appendChild(menu);
    exportMenuEl = menu;
    // 先归零再量尺寸，避免收缩宽度受插入时的静态位置影响
    menu.style.left = '0px';
    menu.style.top = '0px';

    // 定位：相对窗口（.sap-export-menu 是 absolute，定位上下文即浮层本身）。
    // 优先贴按钮上方，空间不足则放下方，并左右收进窗口
    const rect = anchorBtn.getBoundingClientRect();
    const popupRect = popupEl.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const maxLeft = popupRect.width - menuRect.width - 8;
    let left = rect.left - popupRect.left;
    if (left > maxLeft) left = maxLeft;
    if (left < 8) left = 8;
    let top = rect.top - popupRect.top - menuRect.height - 6;
    if (top < 8) top = rect.bottom - popupRect.top + 6;
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;

    // 点击别处 / 内容区滚动时收起（菜单 fixed 定位，滚动后会与按钮错位）
    exportMenuAbort = new AbortController();
    const signal = exportMenuAbort.signal;
    document.addEventListener('pointerdown', (e) => {
      if (!exportMenuEl) return;
      if (exportMenuEl.contains(e.target) || e.target.closest?.('.sap-turn-export')) return;
      closeTurnExportMenu();
    }, { capture: true, signal });
    popupEl.querySelector('.sap-body')?.addEventListener('scroll', closeTurnExportMenu, { passive: true, signal });
  }

  /**
   * 导出本轮回答：复用主会话的导出实现（Word / PDF / 图片 / Markdown）。
   * 导出函数从 messageDiv.dataset.rawMarkdown + .markdown-body 取内容，
   * 这里构造临时节点，避免搬动浮层 DOM。
   * @param {Object} turnData
   * @param {'docx'|'pdf'|'image'|'md'} kind
   * @param {HTMLElement} btn - 导出触发按钮（复用其 loading / success 状态）
   */
  async function exportTurnAnswer(turnData, kind, btn) {
    const text = turnData?.answer || currentResult;
    if (!text) return;
    const messageDiv = document.createElement('div');
    messageDiv.className = 'message assistant';
    messageDiv.dataset.rawMarkdown = text;
    const markdownBody = turnData?.answerEl?.querySelector('.markdown-body');
    if (markdownBody) {
      const finalAnswer = document.createElement('div');
      finalAnswer.className = 'final-answer';
      finalAnswer.appendChild(markdownBody.cloneNode(true));
      messageDiv.appendChild(finalAnswer);
    }
    try {
      const mod = await import('./chat-export.js');
      if (kind === 'docx') mod.exportAssistantMessageToDocx(messageDiv, btn, null);
      else if (kind === 'pdf') mod.exportAssistantMessageToPdf(messageDiv, btn, null);
      else if (kind === 'image') mod.exportAssistantMessageToImage(messageDiv, btn, null);
      else mod.exportAssistantMessageToMarkdown(messageDiv, btn, null);
    } catch (err) {
      logger.error('[SelectionPopup] export failed:', err?.message || err);
      showToast(t('sidePanel.popupExportFailed'), 'error');
    }
  }

  // ==================== 推荐追问 ====================

  // 收起推荐追问（新一轮开始 / 关闭窗口时调用）：同时中断在途生成
  function clearPopupFollowups() {
    followupSeq += 1;
    if (followupController) {
      try { followupController.abort(); } catch { /* 已结束 */ }
      followupController = null;
    }
    popupEl?.querySelectorAll('.sap-followups').forEach((el) => el.remove());
  }

  /**
   * 回答完成后生成推荐追问，作为独立块挂在最新一轮回答下方（与主会话推荐追问同一套交互）。
   * 失败/关闭/被新一轮取代时静默放弃，不影响主流程。
   * @param {Object} turnData
   */
  async function renderPopupFollowups(turnData) {
    if (!turnData?.completed || !turnData.answer) return;
    if (state.chatConfig?.enableFollowupSuggestions === false) return;
    const question = (turnData.question || '').trim();
    if (!question) return;
    const token = ++followupSeq;
    const controller = new AbortController();
    followupController = controller;
    const timeoutId = setTimeout(() => {
      try { controller.abort(); } catch { /* 已结束 */ }
    }, 30000);
    try {
      const items = await generateFollowups({
        question,
        answer: turnData.answer,
        // 兜底模型取来源会话快照，避免切走会话后追问用了别的会话的模型
        model: turnData.modelName || sourceModel || '',
        providerProfileId: turnData.providerProfileId || '',
        // 浮层无真实会话：并入 selection_popup 伪会话（aux，不计会话数/占比）
        sessionId: 'selection_popup',
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      if (token !== followupSeq) return;
      followupController = null;
      if (!Array.isArray(items) || items.length === 0) return;
      // 结果回来时窗口可能已关闭 / 已有更新的一轮：直接丢弃
      if (!popupEl || !turnData.el?.isConnected) return;
      if (popupTurns[popupTurns.length - 1] !== turnData) return;
      mountPopupFollowups(turnData, items.slice(0, 3));
    } catch (err) {
      clearTimeout(timeoutId);
      logger.debug('[SelectionPopup] followups failed:', err?.message || err);
    }
  }

  /**
   * 换一批推荐追问（与主会话刷新按钮同一交互）：带上已展示的追问重新生成并替换当前块。
   * 失败/被新一轮取代时保留旧追问，不打扰主流程。
   * @param {Object} turnData
   * @param {HTMLButtonElement} refreshBtn
   */
  async function refreshPopupFollowups(turnData, refreshBtn) {
    if (!turnData || !refreshBtn) return;
    if (refreshBtn.disabled || refreshBtn.classList.contains('loading')) return;
    if (isStreaming) return;
    if (state.chatConfig?.enableFollowupSuggestions === false) return;
    if (!popupEl || !turnData.el?.isConnected) return;
    if (popupTurns[popupTurns.length - 1] !== turnData) return;
    const question = (turnData.question || '').trim();
    const answer = (turnData.answer || '').trim();
    if (!question || !answer) return;

    // 已展示过的追问作为排除项，让模型换一批不同角度
    const exclude = Array.from(turnData.el.querySelectorAll('.sap-followups .followup-text'))
      .map(node => node.textContent || '')
      .filter(Boolean);

    const token = ++followupSeq;
    const controller = new AbortController();
    followupController = controller;
    const timeoutId = setTimeout(() => {
      try { controller.abort(); } catch { /* 已结束 */ }
    }, 30000);
    refreshBtn.classList.add('loading');
    refreshBtn.disabled = true;
    try {
      const items = await generateFollowups({
        question,
        answer,
        exclude,
        // 兜底模型取来源会话快照，避免切走会话后追问用了别的会话的模型
        model: turnData.modelName || sourceModel || '',
        providerProfileId: turnData.providerProfileId || '',
        // 浮层无真实会话：并入 selection_popup 伪会话（aux，不计会话数/占比）
        sessionId: 'selection_popup',
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      if (token !== followupSeq) return;
      followupController = null;
      if (!Array.isArray(items) || items.length === 0) return;
      // 结果回来时窗口可能已关闭 / 已有更新的一轮：直接丢弃
      if (!popupEl || !turnData.el?.isConnected) return;
      if (popupTurns[popupTurns.length - 1] !== turnData) return;
      mountPopupFollowups(turnData, items.slice(0, 3));
    } catch (err) {
      clearTimeout(timeoutId);
      logger.debug('[SelectionPopup] refresh followups failed:', err?.message || err);
    } finally {
      // 成功替换后旧按钮已脱离文档，无需恢复
      if (refreshBtn.isConnected) {
        refreshBtn.classList.remove('loading');
        refreshBtn.disabled = false;
      }
    }
  }

  /**
   * 把推荐追问挂到该轮回答下方
   * @param {Object} turnData
   * @param {string[]} items
   */
  function mountPopupFollowups(turnData, items) {
    if (!turnData?.el) return;
    turnData.el.querySelectorAll('.sap-followups').forEach((el) => el.remove());
    const wrap = document.createElement('div');
    wrap.className = 'followup-suggestions sap-followups';
    wrap.setAttribute('aria-label', t('followupSuggestions.ariaLabel'));
    const header = document.createElement('div');
    header.className = 'followup-header';
    header.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" width="13" height="13" aria-hidden="true"><path d="M8 1.8l1.45 3.75L13.2 7l-3.75 1.45L8 12.2 6.55 8.45 2.8 7l3.75-1.45L8 1.8z"/><path d="M12.6 10.6l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6.6-1.4z"/></svg>';
    const title = document.createElement('span');
    title.textContent = t('followupSuggestions.title');
    header.appendChild(title);
    // 换一批：与主会话一致，右上角刷新图标重新生成三条推荐追问
    const refreshBtn = document.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'followup-refresh-btn';
    refreshBtn.title = t('followupSuggestions.refreshTitle');
    refreshBtn.setAttribute('aria-label', t('followupSuggestions.refreshTitle'));
    refreshBtn.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" width="13" height="13" aria-hidden="true"><path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9"/><path d="M13.5 2.5v3h-3"/></svg>';
    refreshBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      refreshPopupFollowups(turnData, refreshBtn);
    });
    header.appendChild(refreshBtn);

    // 关闭推荐追问：与主会话共用同一套确认文案与配置开关
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'followup-close-btn';
    closeBtn.title = t('followupSuggestions.closeTitle');
    closeBtn.setAttribute('aria-label', t('followupSuggestions.closeTitle'));
    closeBtn.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" width="12" height="12" aria-hidden="true"><path d="M3.5 3.5l9 9"/><path d="M12.5 3.5l-9 9"/></svg>';
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      dismissPopupFollowups();
    });
    header.appendChild(closeBtn);
    wrap.appendChild(header);

    const sendHint = isMacPlatform() ? t('followupSuggestions.sendHintMac') : t('followupSuggestions.sendHint');
    const importTitle = isMacPlatform() ? t('followupSuggestions.importTitleMac') : t('followupSuggestions.importTitle');
    items.forEach((raw) => {
      const text = String(raw || '').trim();
      if (!text) return;
      const row = document.createElement('div');
      row.className = 'followup-item';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'followup-text-btn';
      btn.title = sendHint;
      const label = document.createElement('span');
      label.className = 'followup-text';
      label.textContent = text;
      btn.appendChild(label);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (isStreaming) return;
        const input = popupEl?.querySelector('.sap-input');
        if (!input) return;
        // 普通点击直接发送；按住 Ctrl/Cmd 点击带入输入框继续编辑
        if (e.ctrlKey || e.metaKey) {
          insertFollowupToPopupInput(text);
          return;
        }
        input.value = text;
        submitQuestion();
      });
      // 带入输入框：与主会话一致的独立按钮（空框直接填入，有草稿换行追加）
      const importBtn = document.createElement('button');
      importBtn.type = 'button';
      importBtn.className = 'followup-import-btn';
      importBtn.title = importTitle;
      importBtn.setAttribute('aria-label', importTitle);
      importBtn.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" width="14" height="14" aria-hidden="true"><path d="M11.3 2.7a1.5 1.5 0 0 1 2.1 2.1L6.2 12l-3 .7.7-3 7.4-7z"/><path d="M9.8 4.2l2 2"/></svg>';
      importBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (isStreaming) return;
        insertFollowupToPopupInput(text);
      });
      row.appendChild(btn);
      row.appendChild(importBtn);
      wrap.appendChild(row);
    });
    if (!wrap.querySelector('.followup-item')) return;
    // 只挂节点、不动滚动位置：追问是回答结束后异步回来的，若在这里追随到底部，
    // 会把「完成后把回答顶部滚入视野」的结果顶掉，用户又被弹到最下面
    turnData.el.appendChild(wrap);
  }

  /** 带入浮层输入框：空框直接填入，已有草稿换行追加，不覆盖原草稿 */
  function insertFollowupToPopupInput(text) {
    const input = popupEl?.querySelector('.sap-input');
    const value = String(text || '').trim();
    if (!input || !value) return;
    const current = input.value || '';
    input.value = current.trim()
      ? `${current}${current.endsWith('\n') ? '' : '\n'}${value}`
      : value;
    autoResizeInput();
    updateSendState();
    input.focus();
    try { input.setSelectionRange(input.value.length, input.value.length); } catch { /* 忽略 */ }
  }

  /**
   * 关闭推荐追问：确认后与主会话共用同一个配置开关（enableFollowupSuggestions），
   * 主会话的 storage 监听会同步收起主会话里的追问块。
   */
  async function dismissPopupFollowups() {
    if (followupDismissing) return;
    followupDismissing = true;
    try {
      let confirmed = false;
      if (typeof window !== 'undefined' && typeof window.showCustomConfirm === 'function') {
        confirmed = await window.showCustomConfirm(
          t('followupSuggestions.closeConfirmMessage'),
          t('followupSuggestions.closeConfirmTitle')
        );
      }
      if (!confirmed) return;
      if (state.chatConfig) state.chatConfig.enableFollowupSuggestions = false;
      clearPopupFollowups();
      try {
        chrome.storage.local.set({ enableFollowupSuggestions: false }).catch(() => {});
      } catch { /* 忽略 */ }
    } finally {
      followupDismissing = false;
    }
  }

  // 在历史流末尾追加一轮问答：右侧问题气泡（含引用上下文/图片/文件附件）+ 回答 + 附着在该轮的操作按钮
  function appendPopupTurn(question, { showQuestion = true, images = [], files = [], refs = [], quotedSelection = '' } = {}) {
    const answer = popupEl?.querySelector('.sap-answer');
    if (!answer) return;
    const turn = document.createElement('div');
    turn.className = 'sap-turn';

    const hasAttachments = images.length > 0 || files.length > 0;
    let questionEl = null;
    if (showQuestion || hasAttachments || refs.length > 0 || quotedSelection) {
      const q = document.createElement('div');
      q.className = 'sap-turn-question';
      questionEl = q;
      if (refs.length > 0) {
        const refsWrap = document.createElement('div');
        refsWrap.className = 'sap-turn-files sap-turn-refs';
        for (const refText of refs) {
          const chip = document.createElement('span');
          chip.className = 'sap-turn-file sap-turn-ref';
          chip.title = refText;
          chip.textContent = refText;
          refsWrap.appendChild(chip);
        }
        q.appendChild(refsWrap);
      }
      if (quotedSelection) {
        const quote = document.createElement('div');
        quote.className = 'sap-turn-q-quote';
        const label = document.createElement('div');
        label.className = 'sap-turn-q-quote-label';
        label.textContent = t('sidePanel.popupQuotedContentLabel');
        const quoteText = document.createElement('div');
        quoteText.className = 'sap-turn-q-quote-text';
        quoteText.textContent = quotedSelection;
        quote.append(label, quoteText);
        q.appendChild(quote);
      }
      if (showQuestion && question) {
        const text = document.createElement('div');
        text.className = 'sap-turn-q-text';
        text.textContent = question;
        q.appendChild(text);
      }
      if (images.length > 0) {
        const imagesWrap = document.createElement('div');
        imagesWrap.className = 'sap-turn-images';
        for (const img of images) {
          const src = img?.originalUrl || img?.compressedUrl || '';
          if (!src) continue;
          const thumb = document.createElement('button');
          thumb.type = 'button';
          thumb.className = 'sap-turn-image';
          const imgEl = document.createElement('img');
          imgEl.src = src;
          imgEl.alt = '';
          thumb.appendChild(imgEl);
          thumb.addEventListener('click', (e) => {
            e.stopPropagation();
            openImagePreview(src, imgEl);
          });
          imagesWrap.appendChild(thumb);
        }
        q.appendChild(imagesWrap);
      }
      if (files.length > 0) {
        const filesWrap = document.createElement('div');
        filesWrap.className = 'sap-turn-files';
        for (const file of files) {
          const chip = document.createElement('span');
          chip.className = `sap-turn-file${file?.status === 'error' ? ' error' : ''}`;
          chip.title = file?.path || file?.name || '';
          const icon = document.createElement('span');
          icon.className = 'sap-turn-file-icon';
          icon.innerHTML = getFileIcon(file?.name || '');
          const name = document.createElement('span');
          name.className = 'sap-turn-file-name';
          name.textContent = file?.name || '';
          chip.append(icon, name);
          filesWrap.appendChild(chip);
        }
        q.appendChild(filesWrap);
      }
      turn.appendChild(q);
    }

    const ans = document.createElement('div');
    ans.className = 'sap-turn-answer';
    // 执行过程由窗口上方的固定状态条展示（不随内容区滚动），回答区只承载最终结果
    ans.classList.add('is-pending');
    turn.appendChild(ans);

    const turnData = {
      question: question || '',
      answer: '',
      userContent: null,
      images: images.slice(),
      files: files.slice(),
      refs: refs.slice(),
      quotedSelection: quotedSelection || '',
      modelName: '',
      providerProfileId: '',
      providerName: '',
      withTools: false,
      completed: false,
      isActive: true,
      tokenUsage: null,
      // 本轮已执行的工具操作数量（只记数量，不记明细，避免长任务下留存膨胀）
      toolStepCount: 0,
      createdAt: new Date().toISOString(),
      el: turn,
      answerEl: ans,
      stepsEl: null,
      actionsEl: null,
      tokenTagEl: null,
    };
    // 历史轮次的操作数量摘要：执行中实时更新，完成后随记录一起留存
    const stepsEl = document.createElement('div');
    stepsEl.className = 'sap-turn-steps';
    stepsEl.style.display = 'none';
    turn.appendChild(stepsEl);
    turnData.stepsEl = stepsEl;
    const actionsEl = createTurnActions(turnData);
    turnData.actionsEl = actionsEl;
    turn.appendChild(actionsEl);
    if (questionEl && showQuestion && question) {
      const qActions = createQuestionActions(turnData);
      questionEl.appendChild(qActions);
      turnData.questionEl = questionEl;
      turnData.qActionsEl = qActions;
    }

    answer.appendChild(turn);
    popupTurns.push(turnData);
    // 新轮次开始后，上一轮不再是“最新回答”，隐藏它的重新生成按钮
    showTurnActions();
    currentTurnData = turnData;
    currentTurnEl = turn;
    currentTurnAnswerEl = ans;
    const body = popupEl?.querySelector('.sap-body');
    if (body) body.scrollTop = body.scrollHeight;
    schedulePopupScrollButtonUpdate();
  }

  function showPopup(title, loadingText, meta = {}) {
    const el = ensurePopupEl();
    bringPopupToFront(el);
    applyPopupLabels();
    // 新一轮开始：上一轮的导出菜单/推荐追问都过期，先收起
    closeTurnExportMenu();
    closeShotMenu();
    setPopupTitle(title || t('sidePanel.popupTitle'));
    const answer = el.querySelector('.sap-answer');
    const hasPreviousTurns = !!(answer && answer.querySelector('.sap-turn'));
    // 新一轮开始：上一轮的推荐追问已过期，先收起
    clearPopupFollowups();
    // 多轮历史流：新一轮追加在已有问答下方，不再清空之前的问答
    // 预置指令首次回答同样展示用户问题气泡，与自定义问答统一为「引用内容 + 用户提问 + 回答」的一问一答形式
    appendPopupTurn(currentQuestion, {
      showQuestion: true,
      images: meta.images || [],
      files: meta.files || [],
      refs: meta.refs || [],
      quotedSelection: meta.quotedSelection || '',
    });
    // 首轮问答：隐藏操作区直到结果出现；追问时保留已有轮次的操作区避免布局跳动
    if (!hasPreviousTurns) el.classList.remove('has-result');
    el.classList.add('show');
    // 不写内联 display，交给 .show / .panel-fullscreen.show 决定 block 或 flex
    el.style.display = '';
    // 执行中状态条固定在窗口上方（头部之下、内容区之外），长内容滚动时始终可见
    showPopupStatus(loadingText || t('sidePanel.popupLoading'));
    // 状态条一出现就压缩滚动区高度：等它占位后再贴底，避免刚发出的问题被遮住一截
    scrollPopupToBottom();
    updateSendState();
  }

  function isPopupVisible() {
    return !!popupEl && popupEl.classList.contains('show');
  }

  // ==================== 执行中状态条（固定在窗口上方） ====================

  function showPopupStatus(text) {
    const bar = popupEl?.querySelector('.sap-status');
    if (!bar) return;
    bar.hidden = false;
    setPopupStatusText(text);
    renderPopupStatusStepCount();
  }

  function hidePopupStatus() {
    const bar = popupEl?.querySelector('.sap-status');
    if (!bar) return;
    bar.hidden = true;
    setPopupStatusText('');
  }

  /**
   * 贴到滚动区底部。状态条显隐会改变 .sap-body 的可视高度，
   * 必须在布局落定后再量一次，否则刚追加的问题会被状态条挤掉最后一段。
   */
  function scrollPopupToBottom() {
    const body = popupEl?.querySelector('.sap-body');
    if (!body) return;
    popupHasPendingContent = false;
    body.scrollTop = body.scrollHeight;
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        body.scrollTop = body.scrollHeight;
      });
    }
    schedulePopupScrollButtonUpdate();
  }

  /**
   * 更新状态条文案与工具参数摘要
   * @param {string} text - 当前步骤文案（思考中 / 正在调用工具）
   * @param {string} [params] - 工具关键参数摘要（与主会话工具卡片同口径）
   * @param {string} [fallback] - 参数为空时的兜底摘要
   */
  function setPopupStatusText(text, params = '', fallback = '') {
    const textEl = popupEl?.querySelector('.sap-status-text');
    if (!textEl) return;
    textEl.textContent = text || '';
    textEl.title = params || text || '';
    const paramsEl = popupEl?.querySelector('.sap-status-params');
    if (!paramsEl) return;
    const value = params || fallback;
    paramsEl.textContent = value || '';
    paramsEl.title = value || '';
    paramsEl.hidden = !value;
  }

  function updatePopupContent(html, scrollToEnd = true) {
    const body = popupEl?.querySelector('.sap-body');
    if (!body) return;
    const target = currentTurnAnswerEl || popupEl?.querySelector('.sap-answer');
    if (!target) return;
    // 内容更新前判断是否在底部：用户上滚查看旧问答时不强制拉回底部
    const nearBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 40;
    // 上滚状态下仍有新内容到达 → 点亮按钮右上角状态点（流式期间脉冲）
    if (!nearBottom) popupHasPendingContent = true;
    target.innerHTML = `<div class="sap-content markdown-body">${html}</div>`;
    target.classList.remove('is-pending');
    enhancePopupMarkdown(target);
    if (scrollToEnd && nearBottom) body.scrollTop = body.scrollHeight;
    popupEl.classList.add('has-result');
    schedulePopupScrollButtonUpdate();
  }

  /**
   * 让浮层里的 Markdown 产物与主会话具备同样的交互能力。
   * 代码块/表格工具栏按钮依赖 document 级委托，主会话在渲染时顺带绑定，
   * 浮层此前从未绑定过，导致「复制代码」「复制表格」等按钮点了没反应。
   * @param {HTMLElement} root - 本轮回答容器
   */
  function enhancePopupMarkdown(root) {
    if (!root) return;
    try {
      addCodeCopyButtons();
      addTableToolbarEvents();
    } catch (err) {
      logger.debug('[SelectionPopup] bind markdown toolbar failed:', err?.message || err);
    }
    // Mermaid：流式输出期间每来一个 chunk 都会重建 innerHTML，此时渲染只会白跑；
    // 等这一轮输出结束（DONE / 中断）后再渲染成图并补工具栏
    if (!isStreaming) {
      renderPopupMermaid(root).catch((err) => {
        logger.debug('[SelectionPopup] mermaid render failed:', err?.message || err);
      });
    }
  }

  /**
   * 渲染浮层回答里的 Mermaid 图表。
   * 必须先 loadMermaid()：主会话是在自己的渲染流程里按需加载 3.2MB 库的，
   * 浮层此前直接调 renderSingleMermaid，库未加载时 `mermaid` 未定义会直接抛错，
   * 图表就一直是原始代码块。
   * @param {HTMLElement} root - 本轮回答容器
   */
  async function renderPopupMermaid(root) {
    if (!root) return;
    const containers = Array.from(root.querySelectorAll('.mermaid'))
      .filter((el) => !el.querySelector('svg'));
    if (containers.length === 0) return;
    try {
      await loadMermaid();
    } catch (err) {
      logger.warn('[SelectionPopup] mermaid lib load failed:', err?.message || err);
      return;
    }
    for (const container of containers) {
      // 渲染期间用户可能已发起新一轮（innerHTML 被替换），跳过已脱离文档的节点
      if (!container.isConnected) continue;
      try {
        const result = await renderSingleMermaid(container);
        if (result?.success) addMermaidControls(container);
      } catch (err) {
        logger.debug('[SelectionPopup] mermaid render failed:', err?.message || err);
      }
    }
  }

  function showPopupError(msg) {
    const target = currentTurnAnswerEl || popupEl?.querySelector('.sap-answer');
    if (!target) return;
    target.classList.remove('is-pending');
    target.innerHTML = `<div class="sap-error">${escapeHtml(msg)}</div>`;
    const body = popupEl?.querySelector('.sap-body');
    if (body) {
      popupHasPendingContent = false;
      body.scrollTop = body.scrollHeight;
    }
    schedulePopupScrollButtonUpdate();
  }

  let closeConfirmPending = false;

  function closePopup(options = {}) {
    const destroy = options?.destroy === true;
    // 任务执行中关闭浮层：先二次确认。浮层是一次性窗口，误关后拿不到结果，确认后再中断并关闭。
    if (isStreaming && !options?.skipConfirm) {
      if (closeConfirmPending) return;
      closeConfirmPending = true;
      const title = t('sidePanel.popupCloseRunningTitle');
      const message = t('sidePanel.popupCloseRunningMessage');
      const showConfirm = typeof window !== 'undefined' && typeof window.showCustomConfirm === 'function'
        ? window.showCustomConfirm.bind(window)
        : (msg) => Promise.resolve(
          typeof window !== 'undefined' && typeof window.confirm === 'function' ? window.confirm(msg) : false
        );
      Promise.resolve(showConfirm(message, title)).then((confirmed) => {
        closeConfirmPending = false;
        if (confirmed) closePopup({ ...options, skipConfirm: true });
      }).catch(() => {
        closeConfirmPending = false;
      });
      return;
    }
    // 关闭前落库：把已完成的问答留存到「收纳箱 → 自定义问答」（无新轮次时不重复写盘）。
    // 按住 Ctrl/Cmd 点击关闭 = 直接销毁：不落库，并清理已留存的同条记录（含从收纳箱恢复的记录）。
    if (destroy) {
      recordDirty = false;
      if (recordId) deletePersistedRecord(recordId);
    } else {
      persistCustomQaRecord();
    }
    // 浮层会话（自定义问答、预置指令首轮、分叉窗口）有完整问答即已留存并提示。
    // 转入对话等复合操作传 skipArchiveHint，避免与该操作的 Toast 抢提示。
    const showArchiveHint = !destroy && !options?.skipArchiveHint && hasPersistableTurns();
    const showDestroyHint = destroy && hasPersistableTurns();
    if (isStreaming && currentSessionId) {
      // 中断在途请求
      chrome.runtime.sendMessage({ type: 'CANCEL_REACT', sessionId: currentSessionId }).catch(() => {});
    }
    // 推荐追问在途请求随窗口销毁一起中断，避免结果回来挂到已关闭的窗口
    if (followupController) {
      try { followupController.abort(); } catch { /* 已结束 */ }
      followupController = null;
    }
    closeTurnExportMenu();
    closeShotMenu();
    if (popupNavHideTimer) {
      clearTimeout(popupNavHideTimer);
      popupNavHideTimer = null;
    }
    popupNavPinned = false;
    popupNavPointerInPanel = false;
    popupNavEl = null;
    destroyPopupSelectionMenu();
    if (popupEl) {
      // 关闭前收尾：本窗口正在朗读的回答先停掉，再销毁 DOM（避免播放态残留）
      stopSpeechWithin(popupEl);
      // 关闭前收尾浮层发起的语音，并归还录音条 / 输入目标 / 退出全屏
      if (popupVoiceOwned) {
        if (isVoiceRecording()) abortVoiceInput();
        restorePopupVoiceState();
      }
      exitPanelFullscreen(popupEl);
      syncFullscreenButton(popupEl.querySelector('.sap-fs-btn'), isPanelFullscreen(popupEl));
      popupEl.classList.remove('show', 'sap-resized', 'resizing', 'sap-minimized');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      // 窗口是一次性实例：关闭即销毁 DOM 与实例级监听，重开不再复用旧窗口
      popupInlineCompletion?.destroy();
      popupInlineCompletion = null;
      try { instanceAbort?.abort(); } catch { /* 忽略 */ }
      instanceAbort = null;
      const el = popupEl;
      popupEl = null;
      unregisterPopupInstance(api);
      el.remove();
    } else {
      unregisterPopupInstance(api);
    }
    currentSessionId = null;
    currentResult = '';
    currentQuestion = '';
    isCustomMode = false;
    isStreaming = false;
    minimized = false;
    popupTitleText = '';
    inputHistoryIndex = -1;
    hidePopupPromptSelector();
    hidePopupFileSelector();
    resetPopupAtState();
    clearPopupAttachments();
    resetPopupHistory();
    // 窗口关闭后记录 id 一并清空：重开是另一段独立问答
    recordId = null;
    recordCreatedAt = null;
    recordTitle = '';
    forkMetadata = null;
    recordDirty = false;
    // 收尾完成后再提示：全屏浮层已退出，Toast 不会被覆盖层遮住
    if (showArchiveHint) {
      showToast(t('sidePanel.popupSavedToArchive'), 'info');
    } else if (showDestroyHint) {
      showToast(t('sidePanel.popupDestroyed'), 'info');
    }
    // 窗口已销毁：从持久化列表里摘掉（实例已注销，收集时自然不含它）
    schedulePersistOpenPopupStates();
  }

  // ==================== 拖拽 ====================

  /* 拖拽时必须留在视口内的「抓取区」：水平 80px 宽、标题栏 36px 高。
     只约束可抓取的那一段，而不是把整窗锁在视口内——窗口主体仍允许移出视口，
     但鼠标永远能落回标题栏把窗口拖回来（否则拖出去就再也点不到）。
     最小化胶囊很小，改为整颗保持在视口内（留 POPUP_DRAG_EDGE 边距）。 */
  const POPUP_DRAG_KEEP_X = 80;
  const POPUP_DRAG_KEEP_Y = 36;

  function initDrag(handle) {
    let dragging = false;
    let moved = false;
    let startX, startY, origTop, origLeft, popupWidth, headerHeight;

    handle.addEventListener('mousedown', (e) => {
      // 标题栏上的按钮不参与拖拽；全屏铺满视口时也不拖
      if (e.target.closest('button')) return;
      if (isPanelFullscreen(popupEl)) return;
      dragging = true;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
      const rect = popupEl.getBoundingClientRect();
      origTop = rect.top;
      origLeft = rect.left;
      popupWidth = rect.width;
      // 抓取区高度按标题栏实际高度收敛，窗口比抓取区还窄/矮时退化为整窗可见
      headerHeight = handle.getBoundingClientRect().height || POPUP_DRAG_KEEP_Y;
      // 胶囊形态：贴边定位是 CSS !important，第一次拖动时换成显式坐标接管，
      // 起手位置保持不变（不会先跳回右上角再跟手）
      if (minimized) {
        popupEl.classList.add('sap-mini-detached');
        popupEl.style.position = 'fixed';
        popupEl.style.left = Math.round(rect.left) + 'px';
        popupEl.style.top = Math.round(rect.top) + 'px';
      }
      e.preventDefault();
    });

    document.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!dx && !dy) return;
      moved = true;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      popupEl.style.position = 'fixed';
      if (minimized) {
        // 胶囊：整颗留在视口内，避免拖到边缘后只剩一条露出、再也点不到
        miniDragged = true;
        const keepW = Math.min(popupWidth, Math.max(40, vw - POPUP_DRAG_EDGE * 2));
        const keepH = Math.min(headerHeight, Math.max(24, vh - POPUP_DRAG_EDGE * 2));
        const left = Math.min(Math.max(origLeft + dx, POPUP_DRAG_EDGE), Math.max(POPUP_DRAG_EDGE, vw - POPUP_DRAG_EDGE - keepW));
        const top = Math.min(Math.max(origTop + dy, POPUP_DRAG_EDGE), Math.max(POPUP_DRAG_EDGE, vh - POPUP_DRAG_EDGE - keepH));
        popupEl.style.top = top + 'px';
        popupEl.style.left = left + 'px';
        return;
      }
      // 水平：左右两侧都要留出 POPUP_DRAG_KEEP_X 可见；垂直：标题栏留出 POPUP_DRAG_KEEP_Y 可见
      const keepX = Math.min(POPUP_DRAG_KEEP_X, popupWidth);
      const keepY = Math.min(POPUP_DRAG_KEEP_Y, headerHeight);
      const minLeft = keepX - popupWidth;
      const maxLeft = Math.max(minLeft, vw - keepX);
      const minTop = keepY - headerHeight;
      const maxTop = Math.max(minTop, vh - keepY);
      const left = Math.min(Math.max(origLeft + dx, minLeft), maxLeft);
      const top = Math.min(Math.max(origTop + dy, minTop), maxTop);
      popupEl.style.top = top + 'px';
      popupEl.style.left = left + 'px';
    }, { signal: instanceAbort?.signal });

    document.addEventListener('mouseup', () => {
      // 拖动结束后浏览器仍会补一个 click：胶囊形态下不能让这次 click 误触「展开」
      if (dragging && moved) {
        suppressMiniClickUntil = Date.now() + 300;
        // 位置变化落盘：刷新/重启后按最后的位置恢复
        schedulePersistOpenPopupStates();
      }
      dragging = false;
    }, { signal: instanceAbort?.signal });
  }

  // ==================== 窗口缩放 ====================

  const POPUP_MIN_WIDTH = 260;
  const POPUP_MIN_HEIGHT = 180;
  const POPUP_VIEWPORT_GAP = 8;

  function initResize() {
    if (!popupEl) return;
    let resizing = null;

    popupEl.querySelectorAll('.sap-resize-handle').forEach((handle) => {
      handle.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        // 全屏铺满视口时不支持缩放
        if (isPanelFullscreen(popupEl)) return;
        // 胶囊形态不支持缩放
        if (minimized) return;
        e.preventDefault();
        e.stopPropagation();

        const rect = popupEl.getBoundingClientRect();
        resizing = {
          dir: handle.dataset.resize || 'se',
          startX: e.clientX,
          startY: e.clientY,
          startWidth: rect.width,
          startHeight: rect.height,
          startLeft: rect.left,
          startTop: rect.top,
          right: rect.right,
          bottom: rect.bottom,
        };
        // 进入缩放态：固定当前尺寸，切换为显式宽高（高度可随之撑开内容区）
        popupEl.classList.add('sap-resized', 'resizing');
        popupEl.style.position = 'fixed';
        popupEl.style.width = rect.width + 'px';
        popupEl.style.height = rect.height + 'px';
        popupEl.style.top = rect.top + 'px';
        popupEl.style.left = rect.left + 'px';
        popupEl.style.maxWidth = 'none';
        popupEl.style.maxHeight = 'none';
        const cursor = getComputedStyle(handle).cursor || 'nwse-resize';
        document.body.style.cursor = cursor;
        document.body.style.userSelect = 'none';
        popupEl.style.userSelect = 'none';
      });
    });

    document.addEventListener('mousemove', (e) => {
      if (!resizing) return;
      e.preventDefault();
      const dx = e.clientX - resizing.startX;
      const dy = e.clientY - resizing.startY;
      const { dir } = resizing;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const minW = Math.min(POPUP_MIN_WIDTH, Math.max(160, vw - POPUP_VIEWPORT_GAP * 2));
      const minH = Math.min(POPUP_MIN_HEIGHT, Math.max(120, vh - POPUP_VIEWPORT_GAP * 2));
      let width = resizing.startWidth;
      let height = resizing.startHeight;
      let left = resizing.startLeft;
      let top = resizing.startTop;

      if (dir.includes('e')) {
        const maxW = Math.max(minW, vw - POPUP_VIEWPORT_GAP - resizing.startLeft);
        width = Math.min(Math.max(minW, resizing.startWidth + dx), maxW);
      } else if (dir.includes('w')) {
        const maxW = Math.max(minW, resizing.right - POPUP_VIEWPORT_GAP);
        width = Math.min(Math.max(minW, resizing.startWidth - dx), maxW);
        left = resizing.right - width;
        if (left < POPUP_VIEWPORT_GAP) left = POPUP_VIEWPORT_GAP;
      }
      if (dir.includes('s')) {
        const maxH = Math.max(minH, vh - POPUP_VIEWPORT_GAP - resizing.startTop);
        height = Math.min(Math.max(minH, resizing.startHeight + dy), maxH);
      } else if (dir.includes('n')) {
        const maxH = Math.max(minH, resizing.bottom - POPUP_VIEWPORT_GAP);
        height = Math.min(Math.max(minH, resizing.startHeight - dy), maxH);
        top = resizing.bottom - height;
        if (top < POPUP_VIEWPORT_GAP) top = POPUP_VIEWPORT_GAP;
      }

      popupEl.style.width = width + 'px';
      popupEl.style.height = height + 'px';
      popupEl.style.left = left + 'px';
      popupEl.style.top = top + 'px';
    }, { signal: instanceAbort?.signal });

    const stopResize = () => {
      if (!resizing) return;
      resizing = null;
      popupEl.classList.remove('resizing');
      popupEl.style.userSelect = '';
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      // 尺寸/位置变化落盘：刷新/重启后按最后的几何恢复
      schedulePersistOpenPopupStates();
    };
    document.addEventListener('mouseup', stopResize, { signal: instanceAbort?.signal });
    window.addEventListener('blur', stopResize, { signal: instanceAbort?.signal });
  }

  // ==================== 操作按钮 ====================

  function handleCopy(turnData, event) {
    const text = turnData?.answer || currentResult;
    if (!text) return;
    // 复用主会话助手消息复制：默认复制 Markdown 原文；按住 Ctrl/Cmd 点击复制富文本
    // 构造含 rawMarkdown 与渲染后 markdown-body 的临时节点，避免直接搬动浮层 DOM
    const tempDiv = document.createElement('div');
    tempDiv.dataset.rawMarkdown = text;
    const markdownBody = turnData?.answerEl?.querySelector('.markdown-body');
    if (markdownBody) {
      const finalAnswer = document.createElement('div');
      finalAnswer.className = 'final-answer';
      finalAnswer.appendChild(markdownBody.cloneNode(true));
      tempDiv.appendChild(finalAnswer);
    }
    const btn = event?.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    copyAssistantMessage(tempDiv, btn, event);
  }

  function handleTransferToChat(turnData) {
    const answerText = turnData?.answer || currentResult;
    const questionText = turnData?.question || currentQuestion;
    if (!answerText || !questionText) return;

    // 「转入对话」的产物是写进 #chatContainer 的两条消息，而全屏阅读时对话流就在覆盖层
    // 之下（且正在阅读的那条被迁出了容器）——先退出全屏，才能与非全屏模式下一致：
    // 消息落在列表里、滚到底部、Toast 可见。必须在上面的早退之后，避免中途失败白退全屏。
    if (isFullscreenActive()) {
      closeMessageFullscreen();
    }

    // 快照当前结果：closePopup() 会同步清空模块级 currentResult/currentQuestion / 轮次数据，
    // 而下面写入对话流走的是异步回调，若直接引用模块变量会读到空值（助手气泡变空白）。
    const assistantContent = answerText;
    const questionContent = questionText;

    // 构造与对话流一致的消息格式，写入会话（优先用该轮实际发送时的选中内容快照，追加选中内容发送后已从输入区清除）
    const transferSelectedText = turnData?.selectedTextSnapshot ?? currentSelectedText;
    const transferContextText = turnData?.contextTextSnapshot ?? currentContextText;
    const compressedCtx = transferContextText
      ? `[${t('sidePanel.popupContextLabel')}]\n${transferContextText}\n\n`
      : '';
    const userMessage = `${compressedCtx}[${t('sidePanel.selectedContentLabel')}]\n${transferSelectedText}\n\n[${t('sidePanel.userQuestionLabel')}]\n${questionContent}`;

    // 动态导入避免循环依赖
    import('./chat-manager.js').then(({ addMessage }) => {
      // messageId 取自 addMessage 的返回值，保证历史与 DOM 同 id；
      // 缺 id 的消息一旦成为压缩点，压缩记录会永久失效
      const { messageId: userMsgId } = addMessage('user', questionContent, true, [], null, false, userMessage);
      state.messageHistory.push({ role: 'user', content: userMessage, messageId: userMsgId, timestamp: new Date().toISOString() });
      const { messageId: assistantMsgId } = addMessage('assistant', assistantContent, true);
      state.messageHistory.push({ role: 'assistant', content: assistantContent, messageId: assistantMsgId });
      import('./session-manager.js').then(({ saveCurrentSession }) => {
        saveCurrentSession();
      });

      // 显式「转入对话」是用户主动把注意力移回对话流的动作，因此无视"用户已上滚"状态强制滚到底部，
      // 并给出 Toast 反馈——否则不在底部时看不到任何效果，误以为没反应。
      Promise.all([
        import('./chat-streaming.js'),
        new Promise((resolve) => requestAnimationFrame(resolve)),
      ]).then(([{ autoScrollToBottom }]) => {
        const chatContainer = document.getElementById('chatContainer');
        autoScrollToBottom(chatContainer, { force: true, smooth: true });
        showToast(t('sidePanel.popupTransferred'));
      });
    });

    closePopup({ skipArchiveHint: true });
  }

  /**
   * 从此轮 AI 回复分叉会话（参考主会话消息级分叉）：
   * 复制到该轮（含）为止的已完成问答，生成新的自定义问答记录，并以独立浮层窗口打开；
   * 原窗口保留不变，分叉后的窗口继续问答只覆盖新记录，互不影响。
   */
  async function handleForkTurn(turnData) {
    if (!turnData || !turnData.completed || !turnData.answer) return;
    const index = popupTurns.indexOf(turnData);
    if (index === -1) return;
    const turns = popupTurns.slice(0, index + 1).map(serializeTurnForRecord).filter(Boolean);
    if (turns.length === 0) return;
    const firstQuestion = (turns[0].question || '').trim();
    const baseTitle = recordTitle || firstQuestion.slice(0, 80) || t('sidePanel.popupCustomTitle');
    const now = new Date().toISOString();
    const hasSnapshot = typeof turnData.selectedTextSnapshot === 'string';
    // 所有浮层会话都参与留存，分叉出的新窗口同样立即写入归档区
    const forkedRecord = {
      id: `cqa_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      parentSessionId: sourceSessionId || null,
      parentSessionTitle: resolveParentSessionTitle(),
      title: `${baseTitle} - ${t('sidePanel.popupForkSuffix')}`,
      selectedText: hasSnapshot ? turnData.selectedTextSnapshot : currentSelectedText,
      contextText: hasSnapshot ? (turnData.contextTextSnapshot || '') : currentContextText,
      truncated: hasSnapshot ? !!turnData.truncatedSnapshot : !!currentTruncated,
      turns,
      source: getSourceSnapshot(),
      forkMetadata: {
        sourceRecordId: recordId || null,
        sourceTitle: baseTitle,
        upToQuestion: turnData.question || '',
        forkedAt: now,
      },
      createdAt: now,
      updatedAt: now,
    };
    const saved = await saveCustomQaSession(forkedRecord);
    if (!saved) {
      showToast(t('sidePanel.popupForkFailed'), 'error');
      return;
    }
    const anchorRect = popupEl?.getBoundingClientRect?.() || null;
    const forked = openForkedRecordPopup(forkedRecord, anchorRect);
    if (!forked) {
      showToast(t('sidePanel.popupForkFailed'), 'error');
      return;
    }
    showToast(t('sidePanel.popupForked', { title: forkedRecord.title }), 'success');
  }

  // ==================== 留存（收纳箱 → 自定义问答） ====================

  function ensureRecordId() {
    if (!recordId) {
      recordId = `cqa_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      recordCreatedAt = recordCreatedAt || new Date().toISOString();
    }
    return recordId;
  }

  function resolveParentSessionTitle() {
    const list = Array.isArray(state.sessions) ? state.sessions : [];
    return list.find((s) => s.id === sourceSessionId)?.title || '';
  }

  /**
   * 单轮转成留存结构：只保留可展示与可续聊的最小集合。
   * - 图片只存压缩图（原图 base64 很大，续聊也只发送压缩图）
   * - 文件正文已并入 userContent，这里只留展示元信息，避免重复占用存储
   */
  function serializeTurnForRecord(turn) {
    if (!turn?.completed || !turn.answer) return null;
    const images = (turn.images || [])
      .map((img) => ({
        compressedUrl: img?.compressedUrl || img?.dataUrl || '',
        width: img?.width,
        height: img?.height,
      }))
      .filter((img) => !!img.compressedUrl);
    return {
      question: turn.question || '',
      answer: turn.answer,
      reasoningContent: turn.reasoningContent || null,
      userContent: turn.userContent ?? null,
      images,
      files: (turn.files || []).map((file) => ({
        name: file?.name || '',
        size: file?.size,
        type: file?.type || '',
        path: file?.path || '',
        status: 'done',
      })),
      refs: (turn.refs || []).slice(),
      quotedSelection: turn.quotedSelection || '',
      // 该轮实际发送时的选中内容快照：重开/重新生成/转入对话需要还原本轮追加的引用上下文
      ...(typeof turn.selectedTextSnapshot === 'string'
        ? {
          selectedTextSnapshot: turn.selectedTextSnapshot,
          contextTextSnapshot: turn.contextTextSnapshot || '',
          truncatedSnapshot: !!turn.truncatedSnapshot,
        }
        : {}),
      withTools: !!turn.withTools,
      modelName: turn.modelName || '',
      providerProfileId: turn.providerProfileId || '',
      providerName: turn.providerName || '',
      tokenUsage: turn.tokenUsage || null,
      // 文件产物只留存展示所需字段（不含执行明细），用于恢复历史时还原产物按钮
      artifacts: Array.isArray(turn.artifacts)
        ? turn.artifacts.map((a) => ({
          path: a.path || '',
          fileName: a.fileName || '',
          toolName: a.toolName || '',
          action: a.action || 'typeCreate',
          size: a.size || 0,
          timestamp: a.timestamp || null,
          status: a.status || 'unknown',
          type: a.type || 'file',
          source: a.source || '',
          note: a.note || '',
        }))
        : [],
      // 只留存本轮操作数量（明细不入库，避免长任务记录膨胀）
      toolStepCount: turn.toolStepCount || 0,
      createdAt: turn.createdAt || null,
    };
  }

  function buildCustomQaRecord() {
    const turns = popupTurns.map(serializeTurnForRecord).filter(Boolean);
    if (turns.length === 0) return null;
    // 标题跟随最新一轮提问；分叉记录仅在未继续追问时保留初始的「- 分叉」标题
    const latestQuestion = (turns[turns.length - 1].question || '').trim();
    const baseTitle = latestQuestion.slice(0, 80) || recordTitle || t('sidePanel.popupCustomTitle');
    const isInitialFork = !!forkMetadata
      && latestQuestion === String(forkMetadata.upToQuestion || '').trim();
    return {
      id: ensureRecordId(),
      parentSessionId: sourceSessionId || null,
      parentSessionTitle: resolveParentSessionTitle(),
      title: isInitialFork
        ? (recordTitle || `${baseTitle} - ${t('sidePanel.popupForkSuffix')}`)
        : baseTitle,
      selectedText: currentSelectedText || '',
      contextText: currentContextText || '',
      truncated: !!currentTruncated,
      turns,
      source: getSourceSnapshot(),
      ...(forkMetadata ? { forkMetadata } : {}),
      createdAt: recordCreatedAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }

  /**
   * 落库：浮层会话（含预置指令首轮、分叉窗口）已有完成的问答轮次即留存到收纳箱。
   * 异步执行，不阻塞流式输出；失败只记日志，不影响用户继续使用浮层。
   */
  function persistCustomQaRecord({ force = false } = {}) {
    if (!force && !recordDirty) return;
    const record = buildCustomQaRecord();
    if (!record) return;
    recordDirty = false;
    const pending = saveCustomQaSession(record).catch((err) => {
      logger.debug('[SelectionPopup] persist custom qa failed:', err?.message || err);
    }).finally(() => {
      pendingPersistPromises.delete(pending);
    });
    pendingPersistPromises.add(pending);
  }

  /** 删除已留存记录；若仍有在途落库，先等其结束再删，避免写盘晚于删除导致记录复活 */
  function deletePersistedRecord(id) {
    if (!id) return;
    const remove = () => {
      deleteCustomQaSession(id).catch((err) => {
        logger.debug('[SelectionPopup] delete custom qa record failed:', err?.message || err);
      });
    };
    if (pendingPersistPromises.size > 0) {
      Promise.allSettled(Array.from(pendingPersistPromises)).then(remove);
    } else {
      remove();
    }
  }

  /** 是否已有可留存的完整问答轮次（决定关闭时是否提示「已移入收纳箱」） */
  function hasPersistableTurns() {
    return popupTurns.some((turn) => turn.completed && turn.answer);
  }

  // ==================== 请求发送 ====================

  // 预置指令：直接带着问题发请求
  function doRequest(prompt, selectedText, range) {
    const { context: contextText, truncated } = extractSelectionContext(range, selectedText);

    currentQuestion = prompt.content;
    setPopupBaseSelection(selectedText, contextText, truncated);

    // 与自定义问答一致：顶部展示本次划选的原文，方便用户对照答案
    const selectionEl = ensurePopupEl().querySelector('.sap-selection-text');
    if (selectionEl) selectionEl.textContent = selectedText;

    // 预置指令首次提问保持轻量问答（不带工具）
    sendRequest({ forceNoTools: true });
  }

  // 自定义问答：先打开输入框，用户输入后再发请求
  function openCustomAsk(selectedText, range) {
    const { context: contextText, truncated } = extractSelectionContext(range, selectedText);

    currentQuestion = '';
    setPopupBaseSelection(selectedText, contextText, truncated);
    currentResult = '';
    isStreaming = false;
    inputHistoryIndex = -1;
    // 每次新开自定义问答都是一条独立留存记录
    recordId = `cqa_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    recordCreatedAt = new Date().toISOString();
    recordTitle = '';
    forkMetadata = null;
    recordDirty = false;
    hidePopupPromptSelector();
    hidePopupFileSelector();
    clearPopupAttachments();
    resetPopupHistory();

    const el = ensurePopupEl();
    resetPopupAtState();
    setPopupTitle(t('sidePanel.popupCustomTitle'));
    // 顶部展示本次划选的原文，方便用户对照提问（与答案同处一个滚动区域）
    const selectionEl = el.querySelector('.sap-selection-text');
    if (selectionEl) selectionEl.textContent = selectedText;
    el.querySelector('.sap-answer').innerHTML = '';
    // 重置输入框：清掉上一次残留的内联高度/滚动状态，避免打开时就是一条线或带滚动条
    const input = el.querySelector('.sap-input');
    if (input) {
      input.value = '';
      input.style.height = '';
      input.style.overflowY = '';
    }
    // 还没提问：结果区与操作区都收起，只留输入框
    el.classList.remove('has-result');
    el.classList.add('sap-custom', 'show-input', 'show');
    el.style.display = '';
    applyPopupLabels();
    focusInput();
  }

  // 重新生成：只允许针对最新一轮回答，替换该轮答案并完整保留之前的问答历史
  function handleRegenerateTurn(turnData) {
    if (isStreaming) return;
    const index = popupTurns.indexOf(turnData);
    if (index === -1 || index !== popupTurns.length - 1) return;
    if (!turnData.completed || !turnData.answer) return;
    // 有工具执行记录的轮次不允许重新生成，避免工具副作用被重复触发
    if ((turnData.toolStepCount || 0) > 0) return;
    if (!currentSelectedText) return;

    // 仅移除最后一轮；之前的问答流不受影响
    stopSpeechWithin(turnData.el);
    turnData.el?.remove();
    popupTurns.pop();
    currentTurnData = null;
    currentTurnEl = null;
    currentTurnAnswerEl = null;
    rebuildPopupHistory();
    lastTurnImages = turnData.images.slice();
    lastTurnFiles = turnData.files.slice();
    currentQuestion = turnData.question;
    lastRequestWithTools = turnData.withTools;
    // 重新生成沿用该轮发送时的选中内容快照（输入区里追加的选中上下文已在发送后清除）
    if (turnData.selectedTextSnapshot !== undefined) {
      currentSelectedText = turnData.selectedTextSnapshot;
      currentContextText = turnData.contextTextSnapshot || '';
      currentTruncated = !!turnData.truncatedSnapshot;
    }
    pendingQuoteSelection = turnData.quotedSelection || '';
    sendRequest({ regenerate: true });
  }

  // 浮层重新打开/关闭时清空多轮上下文，避免把上一次选区的问答带进来
  function resetPopupHistory() {
    popupHistory = [];
    pendingUserContent = '';
    lastTurnImages = [];
    lastTurnFiles = [];
    pendingPromptSelection = null;
    pendingQuoteSelection = null;
    clearPopupTurns();
    clearPopupSelectionExtras();
  }

  // 用已存快照（问题/选中/上下文）发起一次请求；重新生成、追问复用同一份上下文
  async function sendRequest({ regenerate = false, forceNoTools = false } = {}) {
    currentResult = '';
    isStreaming = true;
    popupUserScrolledUp = false;
    popupHasPendingContent = false;
    // 执行一开始就刷新按钮右上角状态（用户此时若在查看旧内容，应立刻看到脉冲）
    schedulePopupScrollButtonUpdate();
    // 新请求尚未真正发出前清掉旧 sessionId，避免停止/关闭时误取消上一轮已结束的会话
    currentSessionId = null;

    // 工具开关对追问同样生效：预置指令的首次提问保持原来的轻量问答，
    // 答案出来后的追问可以按用户勾选决定是否带工具；重新生成沿用上一轮模式。
    const withTools = regenerate ? lastRequestWithTools : (forceNoTools ? false : useTools);
    lastRequestWithTools = withTools;

    // 捕获本轮 @ / / 选择快照：一次性消费，仅本轮生效；重新生成沿用上一轮发送时的快照
    const cloneSelection = (sel) => ({
      agent: sel.agent ? { ...sel.agent } : null,
      model: sel.model ? { ...sel.model } : null,
      page: sel.page ? { ...sel.page } : null,
      knowledgeRefs: (sel.knowledgeRefs || []).map(r => ({ ...r })),
      skills: (sel.skills || []).map(s => ({
        ...s,
        parameters: s.parameters && typeof s.parameters === 'object' ? { ...s.parameters } : s.parameters,
      })),
      mcpServices: (sel.mcpServices || []).map(s => ({ ...s })),
    });
    const liveSelection = {
      agent: popupSelectedAgent,
      model: popupSelectedModel,
      page: popupSelectedPage,
      knowledgeRefs: popupKnowledgeRefs,
      skills: popupSelectedSkills,
      mcpServices: popupSelectedMcpServices,
    };
    const turnSelection = cloneSelection(regenerate && lastTurnAtSelection ? lastTurnAtSelection : liveSelection);
    const selectedAgent = turnSelection.agent;
    let selectedModel = turnSelection.model;
    const selectedPage = turnSelection.page;
    const knowledgeRefs = turnSelection.knowledgeRefs;
    const selectedSkills = turnSelection.skills;
    const selectedMcpServices = turnSelection.mcpServices;
    if (!regenerate) {
      lastTurnAtSelection = cloneSelection(turnSelection);
      // 一次性消费：发送后清空输入区已选的 @ / / 上下文，下一轮回到主会话配置
      popupSelectedAgent = null;
      popupSelectedModel = null;
      popupSelectedPage = null;
      popupKnowledgeRefs = [];
      popupSelectedSkills = [];
      popupSelectedMcpServices = [];
      renderPopupAtChips();
      hidePopupAtSelector();
      hidePopupPromptSelector();
      const chipsEl = popupEl?.querySelector('.sap-at-chips');
      if (chipsEl) chipsEl.style.display = 'none';
    }

    // 解析临时模型所属厂商（跨厂商）；厂商已删除则提示并回退当前会话模型
    let popupProviderProfileId = null;
    if (selectedModel) {
      try {
        const profilesState = await getModelProfilesState();
        const profile = selectedModel.profileId
          ? profilesState.profiles.find(p => p.id === selectedModel.profileId)
          : profilesState.profiles.find(p => p.id === profilesState.activeProfileId);
        if (profile) popupProviderProfileId = profile.id;
        else if (selectedModel.profileId) {
          showToast(t('turnOverride.providerMissing', { name: selectedModel.providerName || selectedModel.name }), 'warning');
          popupSelectedModel = null;
          selectedModel = null;
          renderPopupAtChips();
        }
      } catch { /* 读取厂商配置失败：按当前厂商配置尝试 */ }
    } else if (selectedAgent && selectedAgent.model) {
      // 未显式选模型：显式绑定厂商优先；旧助手（无厂商绑定）默认沿用当前激活厂商，
      // 激活厂商不包含该模型且能唯一匹配其它厂商时再补齐，否则保持当前激活厂商 + 原模型兜底
      try {
        const profilesState = await getModelProfilesState();
        const resolved = resolveAgentProviderFromState(profilesState, selectedAgent, selectedAgent.model);
        if (resolved.profile && resolved.profileId && (selectedAgent.providerProfileId || !resolved.fallbackToActive)) {
          popupProviderProfileId = resolved.profileId;
        }
      } catch { /* 读取厂商配置失败：按当前厂商配置尝试 */ }
    }
    if (!isStreaming) return;

    // 本轮附件快照先取出（问题气泡需要展示图片/文件），再清空输入区附件
    const imagesSnapshot = regenerate ? lastTurnImages.slice() : popupImages.slice();
    const filesSnapshot = regenerate ? lastTurnFiles.slice() : popupFiles.slice();
    if (!regenerate) {
      lastTurnImages = imagesSnapshot.slice();
      lastTurnFiles = filesSnapshot.slice();
      popupAttachmentVersion++;
      popupImages = [];
      popupFiles = [];
      renderPopupAttachments();
    }

    // 本轮引用的 @ / / 上下文：展示在历史问题气泡中（与输入区 chips 口径一致）
    const turnRefs = [];
    if (selectedAgent) {
      turnRefs.push(t('sidePanel.popupAtAssistantChip', { name: selectedAgent.name }));
    }
    if (selectedModel) {
      const modelLabel = selectedModel.providerName
        ? `${selectedModel.providerName} · ${selectedModel.name}`
        : selectedModel.name;
      turnRefs.push(t('sidePanel.popupAtModelChip', { model: modelLabel }));
    }
    if (selectedPage) {
      turnRefs.push(t('sidePanel.popupAtPageChip', { title: selectedPage.title || selectedPage.url || '' }));
    }
    knowledgeRefs.forEach((kb) => {
      turnRefs.push(t('sidePanel.popupAtKnowledgeChip', { name: kb.name || kb.id }));
    });
    selectedSkills.forEach((skill) => {
      turnRefs.push(t('sidePanel.popupSkillChip', { name: skill.name }));
    });
    selectedMcpServices.forEach((svc) => {
      turnRefs.push(t('sidePanel.popupMcpChip', { name: svc.serverName }));
    });

    // 本轮额外引用内容（输入区 chips / 菜单「在当前会话中执行」携带的选中内容）：
    // 只对本轮生效，既进入发送上下文，也作为引用块展示在问题气泡中
    let turnQuoteSelection = '';
    let consumedExtraSelection = false;
    if (!regenerate) {
      const extraTexts = [];
      const extraContexts = [];
      let extraTruncated = false;
      for (const item of popupExtraSelections) {
        if (item?.text) extraTexts.push(item.text);
        if (item?.context) extraContexts.push(item.context);
        if (item?.truncated) extraTruncated = true;
      }
      if (pendingPromptSelection) {
        // 划词总开关开启时，mouseup 已把同一段选中文本自动加入 popupExtraSelections，
        // 菜单「在当前会话中执行」再带同一份会重复，按文本去重只保留一份
        const pendingText = (pendingPromptSelection.selectedText || '').trim();
        const alreadyAdded = pendingText
          && popupExtraSelections.some((item) => (item?.text || '').trim() === pendingText);
        if (!alreadyAdded) {
          if (pendingPromptSelection.selectedText) extraTexts.push(pendingPromptSelection.selectedText);
          if (pendingPromptSelection.contextText) extraContexts.push(pendingPromptSelection.contextText);
          if (pendingPromptSelection.truncated) extraTruncated = true;
        }
      }
      if (extraTexts.length > 0 || extraContexts.length > 0) {
        const baseTexts = popupBaseSelection.text ? [popupBaseSelection.text] : [];
        const baseContexts = popupBaseSelection.context ? [popupBaseSelection.context] : [];
        currentSelectedText = [...baseTexts, ...extraTexts].join('\n\n---\n\n');
        currentContextText = [...baseContexts, ...extraContexts].join('\n\n---\n\n');
        currentTruncated = !!popupBaseSelection.truncated || extraTruncated;
        turnQuoteSelection = extraTexts.join('\n\n---\n\n');
        consumedExtraSelection = true;
      }
      pendingPromptSelection = null;
    } else {
      turnQuoteSelection = pendingQuoteSelection || '';
      pendingQuoteSelection = null;
    }

    // 重新生成的历史已在 handleRegenerateTurn 中重建，这里统一追加新一轮问答
    const turnMeta = { images: imagesSnapshot, files: filesSnapshot, refs: turnRefs };
    showPopup(
      // 标题跟随本次提问；分叉窗口初始带「- 分叉」，继续发消息后切换为新问题且不再追加后缀
      regenerate
        ? (popupTitleText || buildPopupTitleForQuestion(currentQuestion))
        : buildPopupTitleForQuestion(currentQuestion),
      withTools ? t('sidePanel.popupExecuting') : null,
      { ...turnMeta, quotedSelection: turnQuoteSelection }
    );

    // 记录本轮实际使用的选中内容快照，供重新生成 / 转入对话 / 留存恢复复用
    if (currentTurnData) {
      currentTurnData.selectedTextSnapshot = currentSelectedText;
      currentTurnData.contextTextSnapshot = currentContextText;
      currentTurnData.truncatedSnapshot = currentTruncated;
    }
    const messages = buildPopupMessages(currentSelectedText, currentContextText, currentQuestion, currentTruncated);
    // 通过菜单「添加到对话」或划词自动追加的选中内容只对本轮生效：
    // 发送后立即清掉输入框上方引用的上下文 chips，保留本次浮层打开时的顶部原始选区
    if (!regenerate && consumedExtraSelection) {
      clearPopupSelectionExtras();
      syncPopupSelectionContext();
    }
    // 与主会话共享同一份系统提示词（助手 / 工作目录 / 执行环境 / 工具与产物规则），
    // 再追加划词场景的语境约束；否则浮层拿不到工作目录等前置信息，任务执行结果会与主会话不一致。
    // 会话取打开浮层时的来源会话：中途切走的会话与这次提问无关，不能改变提示词里的目录/助手。
    try {
      const promptAgent = selectedAgent || await getCurrentAgentPrompt(sourceAgentId);
      if (!isStreaming) return;
      const mainSystemPrompt = await getSystemPrompt(promptAgent, {
        sessionId: sourceSessionId,
        useTools: withTools,
      });
      if (!isStreaming) return;
      messages[0] = {
        role: 'system',
        content: `${mainSystemPrompt}\n\n${t('sidePanel.popupSystemPrompt')}`,
      };
    } catch (err) {
      // 取不到主提示词时降级为划词语境提示，保证仍能回答
      logger.warn('[SelectionPopup] build system prompt failed:', err?.message || err);
      messages[0] = {
        role: 'system',
        content: `${t('util.defaultPromptIntro')}\n\n${t('sidePanel.popupSystemPrompt')}`,
      };
    }
    // 网页/知识库引用：注入本轮用户消息开头（与主会话 @ 上下文口径一致）
    let extraContext = '';
    if (selectedPage) {
      extraContext += `[网页上下文]\n标题: ${selectedPage.title}\nURL: ${selectedPage.url}\ntabId: ${selectedPage.id}\n`;
    }
    if (knowledgeRefs.length > 0) {
      try {
        const kbText = await buildPopupKnowledgeContext(currentQuestion, knowledgeRefs);
        if (!isStreaming) return;
        if (kbText) extraContext += kbText;
      } catch (err) {
        logger.warn('[SelectionPopup] knowledge search failed:', err?.message || err);
      }
    }
    if (selectedSkills.length > 0) {
      try {
        const skillText = await getSkillContextText(selectedSkills);
        if (!isStreaming) return;
        if (skillText) extraContext += `${skillText}\n\n`;
      } catch (err) {
        logger.warn('[SelectionPopup] skill context failed:', err?.message || err);
      }
    }
    if (selectedMcpServices.length > 0) {
      const mcpText = getMcpContextText(selectedMcpServices);
      if (mcpText) extraContext += mcpText;
    }
    if (extraContext && messages[1] && typeof messages[1].content === 'string') {
      messages[1] = { ...messages[1], content: extraContext + messages[1].content };
    }

    const hasImages = imagesSnapshot.length > 0;
    const explicitModelName = selectedModel?.name || (selectedAgent && selectedAgent.model ? selectedAgent.model : '');
    // 默认模型同样取来源会话：切走的会话换了模型/视觉模型，不该影响这个浮层
    const popupDefaultModel = hasImages
      ? (sourceImageModel || sourceModel || '')
      : (sourceModel || '');
    const popupModel = explicitModelName || popupDefaultModel;

    const lastMsg = messages[messages.length - 1];
    let userText = (lastMsg?.content || '') + buildPopupFileContent(filesSnapshot);
    if (hasImages) {
      userText += `\n\n${t('sidePanel.popupAttachedImagesHint', { count: imagesSnapshot.length })}`;
    }
    let userContent = userText;
    if (hasImages) {
      userContent = [
        { type: 'text', text: userText },
        ...imagesSnapshot.map((img) => ({
          type: 'image_url',
          image_url: {
            // 只发送压缩图；不把原图 base64 写进浮层历史，避免后续追问重复传输大图
            url: img.compressedUrl || img.dataUrl,
            width: img.width,
            height: img.height,
          },
        })),
      ];
    }
    if (lastMsg) lastMsg.content = userContent;

    // 带上本浮层内的历史问答，让“继续追问”能记住上文；
    // 按模型上下文窗口做 token 预算裁剪（保留最近完整轮次），历史轮次剥离旧图片避免重复传输
    if (popupHistory.length > 0) {
      const effectiveModel = popupModel || sourceModel || '';
      const contextWindow = getContextWindow(effectiveModel, 0, state.customModelMap);
      const systemTokens = estimateTokens(messages[0]?.content || '');
      const messageBudget = Math.max(
        contextWindow - systemTokens - POPUP_OUTPUT_RESERVE_TOKENS - POPUP_SAFETY_MARGIN_TOKENS,
        2000
      );
      const currentTokens = lastMsg ? estimateMessagesTokens([lastMsg]) : 0;
      const historyBudget = Math.max(messageBudget - currentTokens, 0);
      const historyMessages = selectPopupHistoryForBudget(popupHistory, historyBudget);
      if (historyMessages.length > 0) {
        messages.splice(1, 0, ...historyMessages);
      }
    }

    // DeepSeek / Kimi / GLM 等需要保留历史思考的模型：完整回传历史 assistant 的 reasoning_content
    if (requiresReasoningContentHistory(popupModel)) {
      const mapped = attachReasoningContentToHistory(messages);
      messages.length = 0;
      messages.push(...mapped);
    }

    // 记录本轮用户消息与附件，DONE 时写入界面轮次并重建多轮历史
    pendingUserContent = userContent;
    if (currentTurnData) {
      currentTurnData.userContent = userContent;
      currentTurnData.withTools = withTools;
      // 记录本轮实际使用的模型/厂商，供 Token 明细弹窗判断是否展示对应官方 DeepSeek 余额
      currentTurnData.modelName = popupModel || '';
      currentTurnData.providerProfileId = popupProviderProfileId || '';
      currentTurnData.providerName = selectedModel?.providerName || '';
    }

    const sessionId = `${withTools ? 'popup_tools' : 'popup'}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    const payload = {
      type: withTools ? 'SIDEPANEL_POPUP_TOOL_ASK' : 'SIDEPANEL_POPUP_ASK',
      sessionId,
      // 浮层用临时 sessionId：带上来源会话，后台据此沿用该会话的工作目录执行工具。
      // 必须是打开浮层时锁定的 sourceSessionId —— 中途切走的会话与这次提问无关
      parentSessionId: sourceSessionId,
      messages,
    };
    const hasSamplingOverride = !!(selectedAgent && (
      (selectedAgent.temperature !== null && selectedAgent.temperature !== undefined)
      || (selectedAgent.topP !== null && selectedAgent.topP !== undefined)
      || !!selectedAgent.reasoningEffort
    ));
    if (withTools || hasImages || explicitModelName || popupProviderProfileId || hasSamplingOverride) {
      // 采样参数取来源会话快照（缺失时回落当前面板值）
      const apiParams = await getApiParams({
        temperature: sourceTemperature, topP: sourceTopP,
        reasoningEffort: sourceReasoningEffort || undefined,
      });
      // 等待参数期间用户可能已关闭浮层：不再发起请求
      if (!isStreaming) return;
      if (selectedAgent && selectedAgent.temperature !== null && selectedAgent.temperature !== undefined) {
        apiParams.temperature = parseFloat(selectedAgent.temperature.toFixed(2));
      }
      if (selectedAgent && selectedAgent.topP !== null && selectedAgent.topP !== undefined) {
        apiParams.top_p = parseFloat(selectedAgent.topP.toFixed(2));
      }
      // 助手级推理强度：由后台按模型能力决定是否真正下发
      if (selectedAgent && selectedAgent.reasoningEffort) {
        apiParams.reasoningEffort = selectedAgent.reasoningEffort;
      }
      if (popupProviderProfileId) apiParams.providerProfileId = popupProviderProfileId;
      payload.apiParams = apiParams;
    }
    if (withTools || hasImages || explicitModelName) {
      payload.model = popupModel || undefined;
    }
    if (withTools) {
      payload.tabId = state.currentTabId || undefined;
      if (selectedAgent) {
        payload.agentId = selectedAgent.id;
        payload.agentToolIds = selectedAgent.toolIds ?? null;
        payload.agentSkillIds = selectedAgent.skillIds ?? null;
        payload.agentMcpExcludedServerIds = selectedAgent.mcpExcludedServerIds ?? null;
      } else {
        // 未在浮层内显式选助手：沿用来源会话当时生效的助手与工具白名单
        payload.agentId = sourceAgentId;
        payload.agentToolIds = sourceAgentToolIds;
        payload.agentSkillIds = sourceAgentSkillIds;
        payload.agentMcpExcludedServerIds = sourceAgentMcpExcludedServerIds;
      }
      // 手动 / 选中的 MCP 服务：本次请求强制下发（绕过关闭/助手排除列表）
      const forcedMcpServerIds = selectedMcpServices.map(s => s.serverId).filter(Boolean);
      if (forcedMcpServerIds.length > 0) payload.forcedMcpServerIds = forcedMcpServerIds;
    }
    if (hasImages) {
      payload.imageApiBase = state.imageApiBase || '';
      payload.imageApiKey = state.imageApiKey || '';
    }

    currentSessionId = sessionId;

    chrome.runtime.sendMessage(payload).catch(err => {
      logger.error('[SelectionPopup] sendMessage failed:', err);
      pendingUserContent = '';
      if (currentTurnData) currentTurnData.isActive = false;
      // 执行中状态条固定在窗口上方，必须显式收起：否则发送失败后转圈会一直留在窗口里
      hidePopupStatus();
      showPopupError(t('sidePanel.popupRequestFailed'));
      isStreaming = false;
      currentSessionId = null;
      updateSendState();
    });
  }

  // ==================== 流式消息监听 ====================

  // 更新窗口上方固定状态条的步骤文案（思考中 / 正在调用 xxx），并附上工具关键参数
  function updatePopupStep(message) {
    if (!isStreaming) return;
    if (message.kind === 'tool' && message.toolName) {
      const params = formatPopupToolParams(message.toolName, message.toolArgs);
      setPopupStatusText(t('sidePanel.popupStepTool', { name: message.toolName }), params.summary, params.title);
      // 每个工具步骤计一次操作：只累加数量供状态条与历史摘要展示，不保存明细
      if (currentTurnData) {
        currentTurnData.toolStepCount = (currentTurnData.toolStepCount || 0) + 1;
        renderTurnSteps(currentTurnData);
        renderPopupStatusStepCount();
      }
      return;
    }
    if (message.kind === 'thinking') {
      setPopupStatusText(t('sidePanel.popupStepThinking'));
    }
  }

  /**
   * 工具参数摘要：优先取主会话工具卡片展示的关键字段（命令 / 文件路径 / URL / 查询词），
   * 其余工具退化为首个非空字符串参数，保证状态条始终能说明「正在做什么」。
   * @param {string} toolName
   * @param {Object|null} args
   * @returns {{ summary: string, title: string }}
   */
  function formatPopupToolParams(toolName, args) {
    if (!args || typeof args !== 'object') return { summary: '', title: '' };
    const pick = (...keys) => {
      for (const key of keys) {
        const value = args[key];
        if (typeof value === 'string' && value.trim()) return value.trim();
      }
      return '';
    };
    let value = '';
    if (toolName === 'execute_command' || toolName === 'agent_exec') {
      const cmd = pick('command', 'cmd');
      // 与主会话工具卡片同口径：前置 cd 链按展示规则压缩，真实命令不受影响
      const displayCmd = compactCdCommandForDisplay(cmd);
      value = displayCmd ? `$ ${displayCmd}` : '';
    } else if (toolName === 'agent_file' || toolName === 'file_upload' || toolName === 'download_file') {
      value = pick('file_path', 'filePath', 'path', 'filename', 'fileName', 'url');
    } else if (['fetch_url', 'interact_element', 'fill_form', 'manage_tab', 'preview_ui'].includes(toolName)) {
      value = pick('url', 'href', 'selector', 'action');
    } else if (toolName === 'search_browser_data' || toolName === 'search_in_page' || toolName === 'exec_log') {
      value = pick('query', 'keyword', 'text');
    } else if (toolName === 'dispatch_task') {
      value = pick('task', 'prompt');
    } else {
      value = pick(...Object.keys(args));
    }
    const title = value.replace(/\s+/g, ' ').trim();
    // 不按固定字符数裁剪：状态条可见宽度随浮层变化，固定裁剪会让宽屏下本可完整展示的
    // 命令提前出现省略号。展示宽度交给 CSS 省略号按实际可视区裁切，完整内容放 title。
    return { summary: title, title };
  }

  // 流式消息消费：只处理本窗口发起的会话（多窗口并发时互不串流）
  function handleStreamMessage(message) {
    if (!message || !message.type) return false;
    if (!message.type.startsWith('SIDEPANEL_POPUP_')) return false;
    if (message.sessionId !== currentSessionId) return false;

    if (message.type === 'SIDEPANEL_POPUP_STREAM_STEP') {
      updatePopupStep(message);
    } else if (message.type === 'SIDEPANEL_POPUP_STREAM_CHUNK') {
      if (message.delta) {
        currentResult += message.delta;
        updatePopupContent(formatMessageContent(currentResult));
      }
    } else if (message.type === 'SIDEPANEL_POPUP_STREAM_DONE') {
      isStreaming = false;
      // 任务已终结：清掉当前会话 ID，确保随后（如确认关闭弹窗）不会对已完成任务再发 CANCEL_REACT
      currentSessionId = null;
      hidePopupStatus();
      if (currentTurnData) currentTurnData.isActive = false;
      // 使用 finalContent（可能比累积的 currentResult 更完整）
      if (message.finalContent) {
        currentResult = message.finalContent;
      }
      // 记录本轮问答，供同窗口继续追问；迟到/重复的 DONE 不会重复写入
      if (pendingUserContent) {
        if (currentTurnData) {
          currentTurnData.answer = currentResult;
          currentTurnData.reasoningContent = message.reasoningContent || null;
          currentTurnData.completed = !!currentResult;
          if (currentTurnData.completed) {
            renderTurnTokenUsage(currentTurnData, message.usage);
            // 与主会话同口径提取本轮文件产物：静态分析工具写文件记录 + AI 声明标记
            currentTurnData.artifacts = buildArtifactsForMessage(message.executionLog || null, currentResult);
            rebuildPopupHistory();
            showTurnActions();
            ensureTurnArtifactsButton(currentTurnData);
            renderPopupFollowups(currentTurnData);
            // 每轮完成即留存：关闭窗口/面板刷新后仍可在收纳箱找回
            recordDirty = true;
            persistCustomQaRecord();
            // 首次留存后 recordId 才有值：立即把窗口纳入持久化列表
            schedulePersistOpenPopupStates();
          }
        }
        pendingUserContent = '';
      }
      updatePopupContent(formatMessageContent(currentResult));
      // 朗读按钮依赖渲染后的正文，放在本轮内容刷新之后补挂
      if (currentTurnData?.completed) ensureTurnSpeakButton(currentTurnData);
      syncInputPlaceholder();
      updateSendState();
      // 长回答完成后把最新回答顶部滚入视野，方便用户从头阅读
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => scrollPopupAnswerToTop());
      } else {
        setTimeout(() => scrollPopupAnswerToTop(), 0);
      }
    } else if (message.type === 'SIDEPANEL_POPUP_STREAM_ERROR') {
      // DONE 与 ERROR 竞争防护：流已结束（或窗口已关）时后到的 ERROR 不再覆盖已展示结果
      if (!isStreaming) return true;
      isStreaming = false;
      currentSessionId = null;
      hidePopupStatus();
      // 失败的一轮不写入历史，避免把半截问答带进后续上下文
      pendingUserContent = '';
      if (currentTurnData) {
        currentTurnData.isActive = false;
        currentTurnData.completed = false;
        currentTurnData.answer = '';
      }
      showTurnActions();
      showPopupError(message.error || t('sidePanel.popupRequestFailed'));
      updateSendState();
    }
    return true;
  }

  /**
   * 用留存记录里的来源快照覆盖实例上下文：
   * 从收纳箱恢复时当前会话可能已经换过，必须回到当初这段问答的来源会话配置。
   * @param {Object} source
   */
  /** 当前实例锁定的来源会话快照：留存与下级浮窗都继承同一份配置 */
  function getSourceSnapshot() {
    return {
      sessionId: sourceSessionId || null,
      agentId: sourceAgentId || null,
      agentToolIds: sourceAgentToolIds ?? null,
      agentSkillIds: sourceAgentSkillIds ?? null,
      agentMcpExcludedServerIds: sourceAgentMcpExcludedServerIds ?? null,
      model: sourceModel || '',
      imageModel: sourceImageModel || '',
      temperature: sourceTemperature,
      topP: sourceTopP,
      reasoningEffort: sourceReasoningEffort,
    };
  }

  function applySourceSnapshot(source = {}) {
    sourceSessionId = source.sessionId || null;
    sourceAgentId = source.agentId || null;
    sourceAgentToolIds = source.agentToolIds ?? null;
    sourceAgentSkillIds = source.agentSkillIds ?? null;
    sourceAgentMcpExcludedServerIds = source.agentMcpExcludedServerIds ?? null;
    sourceModel = source.model || '';
    sourceImageModel = source.imageModel || '';
    sourceTemperature = Number.isFinite(source.temperature) ? source.temperature : null;
    sourceTopP = Number.isFinite(source.topP) ? source.topP : null;
    sourceReasoningEffort = source.reasoningEffort || null;
  }

  /** 把留存的一轮问答还原成界面历史流里的一个轮次（答案直接按完成态渲染） */
  function restoreTurn(turn) {
    if (!turn) return;
    appendPopupTurn(turn.question || '', {
      images: turn.images || [],
      files: turn.files || [],
      refs: turn.refs || [],
      quotedSelection: turn.quotedSelection || '',
    });
    const turnData = currentTurnData;
    if (!turnData) return;
    turnData.userContent = turn.userContent ?? null;
    turnData.withTools = !!turn.withTools;
    turnData.modelName = turn.modelName || '';
    turnData.providerProfileId = turn.providerProfileId || '';
    turnData.providerName = turn.providerName || '';
    turnData.answer = turn.answer || '';
    turnData.reasoningContent = turn.reasoningContent || null;
    if (typeof turn.selectedTextSnapshot === 'string') {
      turnData.selectedTextSnapshot = turn.selectedTextSnapshot;
      turnData.contextTextSnapshot = turn.contextTextSnapshot || '';
      turnData.truncatedSnapshot = !!turn.truncatedSnapshot;
    }
    turnData.completed = !!turn.answer;
    turnData.isActive = false;
    turnData.createdAt = turn.createdAt || null;
    turnData.toolStepCount = turn.toolStepCount || 0;
    // 优先用留存的产物；旧记录没有该字段时退化为从回答文本里的声明标记解析
    const storedArtifacts = Array.isArray(turn.artifacts) ? turn.artifacts.map((a) => ({ ...a })) : [];
    turnData.artifacts = storedArtifacts.length ? storedArtifacts : buildArtifactsForMessage(null, turn.answer || '');
    renderTurnSteps(turnData);
    turnData.answerEl.classList.remove('is-pending');
    currentTurnAnswerEl = turnData.answerEl;
    updatePopupContent(formatMessageContent(turn.answer || ''), false);
    ensureTurnArtifactsButton(turnData);
    ensureTurnSpeakButton(turnData);
    if (turn.tokenUsage) renderTurnTokenUsage(turnData, turn.tokenUsage);
  }

  /**
   * 从收纳箱恢复一条自定义问答：还原选中内容、全部轮次与来源会话配置，
   * 输入框立即可用，继续追问会沿用同一份多轮上下文并覆盖同一条记录。
   * @param {Object} record
   */
  function openRecord(record, { focus = true, anchorRect = null } = {}) {
    if (!record?.id) return;
    const el = ensurePopupEl();
    bringPopupToFront(el);
    if (anchorRect) {
      // 分叉自某窗口时：贴着来源窗口右下错开，便于同时看到两个窗口
      const rect = anchorRect;
      positionPopup(
        Math.round(rect.left + rect.width / 2 + 24),
        Math.round(rect.top + 16)
      );
    } else {
      // 没有鼠标锚点：落在视口上部居中，避免贴着边缘
      positionPopup(Math.round(window.innerWidth / 2), Math.max(120, Math.round(window.innerHeight * 0.18)));
    }

    recordId = record.id;
    recordCreatedAt = record.createdAt || new Date().toISOString();
    recordTitle = record.title || '';
    forkMetadata = record.forkMetadata || null;
    recordDirty = false;
    applySourceSnapshot(record.source || {});

    isCustomMode = true;
    isStreaming = false;
    currentSessionId = null;
    currentResult = '';
    const turns = Array.isArray(record.turns) ? record.turns : [];
    currentQuestion = turns[turns.length - 1]?.question || '';
    setPopupBaseSelection(record.selectedText || '', record.contextText || '', !!record.truncated);
    inputHistoryIndex = -1;

    hidePopupPromptSelector();
    hidePopupFileSelector();
    resetPopupAtState();
    clearPopupAttachments();
    resetPopupHistory();

    // 恢复记录打开时标题取最新一轮提问；尚未继续追问的分叉记录保留初始「- 分叉」标题
    const restoredQuestion = (currentQuestion || '').trim();
    const isInitialFork = !!forkMetadata
      && restoredQuestion === String(forkMetadata.upToQuestion || '').trim();
    setPopupTitle(
      restoredQuestion
        ? (isInitialFork && recordTitle ? recordTitle : buildPopupTitleForQuestion(restoredQuestion))
        : (forkMetadata && recordTitle ? recordTitle : t('sidePanel.popupCustomTitle'))
    );
    const selectionEl = el.querySelector('.sap-selection-text');
    if (selectionEl) selectionEl.textContent = currentSelectedText;
    el.querySelector('.sap-answer').innerHTML = '';
    const input = el.querySelector('.sap-input');
    if (input) {
      input.value = '';
      input.style.height = '';
      input.style.overflowY = '';
    }
    el.classList.remove('sap-custom', 'show-input', 'has-result');
    el.classList.add('sap-custom', 'show-input', 'show');
    el.style.display = '';
    applyPopupLabels();

    turns.forEach((turn) => restoreTurn(turn));
    rebuildPopupHistory();
    showTurnActions();
    scrollPopupToBottom();
    updateSendState();
    updateSessionJumpButton();
    if (focus) focusInput();
    // 从收纳箱恢复、上次会话恢复或分叉窗口都进持久化列表
    schedulePersistOpenPopupStates();
  }

  // 实例入口：从收纳箱恢复一条留存记录（沿用记录 id，续聊覆盖同一条）
  function openPersisted(record, options) {
    openRecord(record, options);
  }

  /**
   * 快照「打开浮层那一刻」的来源会话上下文。
   * 只在打开时调用一次：用户随后切到别的会话做别的事，浮层仍应基于原会话执行
   * （工作目录、助手工具白名单、默认模型都取原会话，提示词与后台执行目录才能对齐）。
   */
  function captureSourceContext() {
    sourceSessionId = state.activeSessionId || null;
    sourceAgentId = state.activeAgentId || null;
    sourceAgentToolIds = state.activeAgentToolIds ?? null;
    sourceAgentSkillIds = state.activeAgentSkillIds ?? null;
    sourceAgentMcpExcludedServerIds = state.activeAgentMcpExcludedServerIds ?? null;
    sourceModel = state.currentModel || '';
    sourceImageModel = state.imageModelName || '';
    sourceTemperature = Number.isFinite(state.temperature) ? state.temperature : null;
    sourceTopP = Number.isFinite(state.topP) ? state.topP : null;
    sourceReasoningEffort = state.reasoningEffort || null;
  }

  // 实例入口：每次打开新建一个窗口，互不复用 DOM / 状态
  function openPrompt(prompt, selectedText, mouseX, mouseY, range, options = {}) {
    ensurePopupEl();
    bringPopupToFront(popupEl);
    positionPopup(mouseX, mouseY);
    if (options?.source) {
      applySourceSnapshot(options.source);
    } else {
      captureSourceContext();
    }
    isCustomMode = false;
    inputHistoryIndex = -1;
    // 预置指令浮层同样参与留存：清掉可能残留的记录 id，回答完成后即落入收纳箱
    recordId = null;
    recordCreatedAt = null;
    recordTitle = '';
    forkMetadata = null;
    recordDirty = false;
    hidePopupPromptSelector();
    hidePopupFileSelector();
    resetPopupAtState();
    clearPopupAttachments();
    resetPopupHistory();
    // 预置指令首轮请求就展示输入区（执行中发送按钮为停止按钮），与自定义问答底部一致，
    // 也避免执行中状态条直接贴窗口底部盖住圆角
    popupEl.classList.remove('sap-custom', 'has-result');
    popupEl.classList.add('show-input');
    doRequest(prompt, selectedText, range || state.currentSelectionRange);
  }

  function openCustom(selectedText, mouseX, mouseY, range, options = {}) {
    ensurePopupEl();
    bringPopupToFront(popupEl);
    positionPopup(mouseX, mouseY);
    // 自定义问答可能打开很久后才输入发送：来源会话必须在这里就锁定；
    // 从浮层菜单继续打开下级浮窗时继承上级锁定的来源快照，不跟随当前实时会话
    if (options?.source) {
      applySourceSnapshot(options.source);
    } else {
      captureSourceContext();
    }
    isCustomMode = true;
    openCustomAsk(selectedText, range || state.currentSelectionRange);
  }

  // 工具开关偏好同步（模块级偏好变化时刷新已打开窗口）
  function syncUseToolsPref(value) {
    if (useToolsPrefDirty) return;
    useTools = value;
    const checkbox = popupEl?.querySelector('.sap-tools-checkbox');
    if (checkbox) checkbox.checked = value;
  }

  // 面板关闭/刷新：取消本窗口仍在执行的任务（没有可接收结果的 UI，避免后台幽灵执行）
  function cancelOnPageHide() {
    if (!isStreaming || !currentSessionId || !isEphemeralSessionId(currentSessionId)) return;
    try {
      chrome.runtime.sendMessage({ type: 'CANCEL_REACT', sessionId: currentSessionId }).catch(() => {});
    } catch {
      // 扩展卸载/重载时 context 已失效，忽略即可
    }
  }

  api.openPrompt = openPrompt;
  api.openCustom = openCustom;
  api.openRecord = openPersisted;
  api.getRecordId = () => recordId;
  // 窗口持久化：模块级收集快照 / 恢复快照（仅对已有留存记录的窗口生效）
  api.getWindowState = getWindowState;
  api.restoreWindowState = restoreWindowState;
  api.bringToFront = () => {
    // 收起到胶囊时被再次打开（如从收纳箱重开同一条记录）：直接展开，否则用户看不到窗口
    if (minimized) setMinimized(false);
    bringPopupToFront(popupEl);
  };
  api.close = closePopup;
  api.isVisible = isPopupVisible;
  api.handleStreamMessage = handleStreamMessage;
  api.hideSelectionMenu = hidePopupSelectionMenu;
  api.handleEscape = () => {
    if (!popupSelectionMenuEl?.classList.contains('show')) return false;
    window.getSelection()?.removeAllRanges();
    hidePopupSelectionMenu();
    return true;
  };
  return api;
}

// ==================== 多窗口管理（层级 / 路由 / Esc） ====================

// 存活窗口：一个窗口一个实例，关闭即销毁（不再复用单例 DOM）
const popupInstances = new Set();
// 前台顺序：末尾最前。层级按顺序重排，保证多窗口并存时点击谁谁在前
const popupFrontOrder = [];
// 层级基准：需高于 AI 回答全屏覆盖层（10005），且低于图片预览（10020）/ 澄清确认弹窗
const POPUP_BASE_Z_INDEX = 10009;

// 与浮层并存、且可能属于同一轮工具执行的模态弹窗（澄清/风险确认/自定义确认等）。
// 在它们之上按 Esc 不应关闭浮层 —— 否则会连带取消后台正在跑的任务。
const MODAL_OVERLAY_SELECTOR = '.clarify-overlay, .modal-overlay, .delete-confirm-overlay, .artifacts-modal-overlay, .sched-modal-overlay, .todo-stats-overlay, .todo-io-overlay';

function isModalOverlayOpen() {
  return Array.from(document.querySelectorAll(MODAL_OVERLAY_SELECTOR))
    .some((el) => getComputedStyle(el).display !== 'none');
}

/**
 * 把窗口提到最前：重排全部窗口的层级并标记前台窗口
 * @param {HTMLElement} el
 */
function bringPopupToFront(el) {
  if (!el) return;
  const index = popupFrontOrder.indexOf(el);
  if (index >= 0) popupFrontOrder.splice(index, 1);
  popupFrontOrder.push(el);
  popupFrontOrder.forEach((item, i) => {
    item.style.zIndex = String(POPUP_BASE_Z_INDEX + i);
    item.classList.toggle('sap-front', item === el);
  });
}

function unregisterPopupInstance(api) {
  popupInstances.delete(api);
  if (api?.el) {
    const index = popupFrontOrder.indexOf(api.el);
    if (index >= 0) popupFrontOrder.splice(index, 1);
  }
  bringPopupToFront(popupFrontOrder[popupFrontOrder.length - 1] || null);
}

// 工具开关偏好：所有窗口共享同一份偏好，勾选状态跨窗口/跨会话保持
let popupUseToolsPref = false;

// 读取已保存的工具开关偏好，并同步到已打开的窗口
function loadUseToolsPref() {
  try {
    chrome.storage.local.get([STORAGE_POPUP_USE_TOOLS]).then((stored) => {
      if (!stored || stored[STORAGE_POPUP_USE_TOOLS] === undefined) return;
      popupUseToolsPref = !!stored[STORAGE_POPUP_USE_TOOLS];
      popupInstances.forEach((inst) => inst.syncUseToolsPref?.(popupUseToolsPref));
    }).catch(() => {});
  } catch {
    // 扩展上下文失效或测试环境无 chrome.storage 时忽略
  }
}

function saveUseToolsPref(value) {
  popupUseToolsPref = !!value;
  // 工具开关是全局偏好：任一窗口切换后同步其他已打开窗口，避免同一时刻口径不一致
  popupInstances.forEach((inst) => inst.syncUseToolsPref?.(popupUseToolsPref));
  try {
    chrome.storage.local.set({ [STORAGE_POPUP_USE_TOOLS]: !!value }).catch(() => {});
  } catch {
    // 忽略
  }
}

// ==================== 已打开窗口的持久化（刷新/重启后恢复） ====================

// 只存 recordId + 收起状态 + 几何信息；问答正文仍在 customQaSessions 里，避免重复占空间
const STORAGE_POPUP_WINDOWS = 'selectionPopupOpenWindows';
let popupRestorePromise = null;
let popupRestoreDone = false;
let persistPopupStatesTimer = null;

function collectOpenPopupStates() {
  const states = [];
  for (const inst of popupInstances) {
    const state = inst.getWindowState?.();
    if (state) states.push(state);
  }
  return states;
}

function persistOpenPopupStatesNow() {
  // 恢复完成前不落盘：否则刚打开的新窗口会把还没恢复的旧列表覆盖掉
  if (!popupRestoreDone) return;
  try {
    chrome.storage.local.set({ [STORAGE_POPUP_WINDOWS]: collectOpenPopupStates() }).catch(() => {});
  } catch {
    // 扩展上下文失效或测试环境无 chrome.storage 时忽略
  }
}

function schedulePersistOpenPopupStates() {
  if (persistPopupStatesTimer) return;
  persistPopupStatesTimer = setTimeout(() => {
    persistPopupStatesTimer = null;
    persistOpenPopupStatesNow();
  }, 300);
}

/**
 * 恢复上次退出时仍打开的自定义问答窗口：按留存记录 id 重开并还原收起状态与几何位置。
 * 记录已被删除的条目直接跳过，并以本次实际恢复结果覆盖列表。
 */
async function restoreOpenPopupWindows() {
  let saved = [];
  try {
    const stored = await chrome.storage.local.get([STORAGE_POPUP_WINDOWS]);
    saved = stored?.[STORAGE_POPUP_WINDOWS];
  } catch {
    return;
  }
  if (!Array.isArray(saved) || saved.length === 0) return;
  for (const state of saved) {
    const id = state?.recordId;
    if (!id) continue;
    // 同一记录已经打开（恢复期间用户又从收纳箱点开）：只还原位置，不重复开窗
    const existing = [...popupInstances].find((inst) => inst.getRecordId?.() === id);
    if (existing) {
      existing.restoreWindowState?.(state);
      continue;
    }
    const record = await getCustomQaSession(id);
    if (!record) continue;
    const instance = createPopupInstance();
    popupInstances.add(instance);
    // 恢复不抢输入焦点：用户可能正在面板里做别的事
    instance.openRecord(record, { focus: false });
    instance.restoreWindowState?.(state);
  }
}

function ensurePopupWindowsRestored() {
  if (!popupRestorePromise) {
    popupRestorePromise = restoreOpenPopupWindows()
      .catch(() => {})
      .finally(() => {
        popupRestoreDone = true;
        // 恢复期间可能有新窗口打开，这里统一落一次最终列表
        persistOpenPopupStatesNow();
      });
  }
  return popupRestorePromise;
}

// ==================== 流式消息监听（按 sessionId 路由到对应窗口） ====================

let listenerRegistered = false;

function ensureStreamListener() {
  if (listenerRegistered) return;
  listenerRegistered = true;

  chrome.runtime.onMessage.addListener((message) => {
    if (!message || !message.type) return;
    if (!message.type.startsWith('SIDEPANEL_POPUP_')) return;
    // 只交给匹配 sessionId 的那个窗口消费（多窗口并发时互不串流）
    for (const inst of popupInstances) {
      if (inst.handleStreamMessage?.(message)) return;
    }
  });
}

// Esc 关闭最前面的窗口：浮层不因点击外部关闭，也不因 Esc 一次关掉全部窗口
function handleEscapeKey(e) {
  if (e.key !== 'Escape') return;
  // 已被更早的处理者消费（如语音录音中 Esc 取消录音）时不再关闭浮层
  if (e.defaultPrevented) return;
  // 有其他模态弹窗压在上面时不响应，避免把等待用户作答的任务取消掉
  if (isModalOverlayOpen()) return;
  const target = [...popupFrontOrder].reverse().find((el) => el.classList.contains('show'));
  if (!target) return;
  const inst = [...popupInstances].find((item) => item.el === target);
  if (inst?.handleEscape?.()) return;
  inst?.close?.();
}

// 模块级初始化只做一次（注册全局监听）
let popupModuleInitialized = false;

// ==================== 公开 API ====================

/**
 * 初始化浮层模块（注册流式消息路由 + Esc 关闭；不随点击外部自动关闭，由用户主动关闭）
 */
export function initSelectionAnswerPopup() {
  // 幂等：重复初始化会让 Esc 监听叠加，一次 Esc 关掉多个窗口
  if (popupModuleInitialized) return;
  popupModuleInitialized = true;
  ensureStreamListener();
  loadUseToolsPref();
  // 图片识别开关变化：同步浮层截图入口显隐（与主会话一致）
  try {
    chrome.storage.onChanged?.addListener((changes, areaName) => {
      if (areaName !== 'local' || !changes?.enableImageInput) return;
      state.enableImageInput = changes.enableImageInput.newValue === true;
      popupInstances.forEach((inst) => inst.refreshInputState?.());
    });
  } catch { /* 忽略 */ }
  // 刷新/重启后恢复上次仍打开的自定义问答窗口（收起状态与位置一并还原）
  ensurePopupWindowsRestored();
  // 浮层语音：门控变化同步 🎤 显隐；录音回到空闲后归还录音条与输入目标
  onVoiceArmedChange((armed) => {
    popupInstances.forEach((inst) => inst.updateVoiceButton?.(armed));
  });
  onVoiceIdle(() => {
    popupInstances.forEach((inst) => inst.onVoiceIdle?.());
  });
  // 语音草稿是程序化写入（不派发 input），靠专用信号刷新发送按钮与高度
  document.addEventListener('voice-draft-written', () => {
    popupInstances.forEach((inst) => inst.onVoiceDraft?.());
  });
  refreshVoiceGating().catch(() => {});
  document.addEventListener('keydown', handleEscapeKey);
  // 面板关闭/刷新会销毁浮层：仍在跑的旁支任务没有可接收结果的 UI，这里逐个取消，
  // 避免它在后台悄悄继续执行工具（重开浮层也接不上这次运行）
  window.addEventListener('pagehide', () => {
    popupInstances.forEach((inst) => inst.cancelOnPageHide?.());
    // 关闭/刷新前同步落盘窗口列表：下次打开面板时按这份快照恢复
    persistOpenPopupStatesNow();
  });
}

/**
 * 打开浮层解答（由划词菜单项点击触发），每次打开都是独立窗口
 * @param {Object} prompt - 指令对象 { content, code, ... }
 * @param {string} selectedText - 选中的文本
 * @param {number} mouseX - 鼠标 x 坐标（视口坐标，用于定位浮层）
 * @param {number} mouseY - 鼠标 y 坐标
 * @param {Range} [range] - 选区 Range 快照（调用方需在清除选区前先 cloneRange 传入）
 * @returns {Object} 窗口实例句柄
 */
export function openSelectionAnswerPopup(prompt, selectedText, mouseX, mouseY, range, options = {}) {
  if (!selectedText || !prompt) return null;

  ensureStreamListener();
  const instance = createPopupInstance();
  popupInstances.add(instance);
  instance.openPrompt(prompt, selectedText, mouseX, mouseY, range, options);
  return instance;
}

/**
 * 分叉自定义问答：把已生成的分叉记录以独立浮层窗口打开
 * @param {Object} record - 已落库的分叉记录
 * @param {DOMRect|null} [anchorRect] - 来源窗口矩形，用于贴靠定位
 * @returns {Object|null} 新窗口实例句柄
 */
function openForkedRecordPopup(record, anchorRect = null) {
  if (!record?.id) return null;
  ensureStreamListener();
  const instance = createPopupInstance();
  popupInstances.add(instance);
  instance.openRecord(record, { anchorRect });
  return instance;
}

/**
 * 打开自定义问答浮层（由划词菜单「自定义问答」触发）：先输入问题，提交后才发起请求
 * @param {string} selectedText - 选中的文本
 * @param {number} mouseX - 鼠标 x 坐标（视口坐标，用于定位浮层）
 * @param {number} mouseY - 鼠标 y 坐标
 * @param {Range} [range] - 选区 Range 快照（调用方需在清除选区前先 cloneRange 传入）
 * @returns {Object} 窗口实例句柄
 */
export function openSelectionCustomAskPopup(selectedText, mouseX, mouseY, range, options = {}) {
  if (!selectedText) return null;

  ensureStreamListener();
  const instance = createPopupInstance();
  popupInstances.add(instance);
  instance.openCustom(selectedText, mouseX, mouseY, range, options);
  return instance;
}

/**
 * 从「收纳箱 → 自定义问答」恢复一条留存记录：还原全部轮次与来源上下文，可继续问答。
 * 同一记录已经打开时只把它提到最前，避免同一记录开出两个窗口互相覆盖。
 * @param {string} recordId - 自定义问答记录 id
 * @returns {Promise<Object|null>} 窗口实例句柄；记录不存在时返回 null
 */
export async function openPersistedCustomAskPopup(recordId) {
  if (!recordId) return null;
  ensureStreamListener();

  for (const inst of popupInstances) {
    if (inst.getRecordId?.() === recordId && inst.isVisible?.()) {
      inst.bringToFront?.();
      return inst;
    }
  }

  const record = await getCustomQaSession(recordId);
  if (!record) return null;

  const instance = createPopupInstance();
  popupInstances.add(instance);
  instance.openRecord(record);
  return instance;
}
