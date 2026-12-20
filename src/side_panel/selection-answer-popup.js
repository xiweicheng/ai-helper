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
import { formatMessageContent } from './markdown-render.js';
import { copyAssistantMessage } from './chat-copy.js';
import { isFullscreenActive, closeMessageFullscreen } from './message-fullscreen.js';
import { escapeHtml, showToast, getApiParams, formatTokenCount, showTokenPopup } from './utils.js';
import { isEphemeralSessionId } from '../shared/session-id.js';
import { addToInputHistory } from './input-history.js';
import { resolveHistoryNav } from './input-history-nav.js';
import { resolveActiveTrigger, replaceActiveTrigger, stripActiveTrigger } from './input-trigger.js';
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
import { getState as getModelProfilesState } from '../shared/model-profiles.js';
import {
  getVisibleSkills,
  getMcpServices,
  getSkillContextText,
  getMcpContextText,
} from './skill-selector.js';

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
    popupClose: '关闭',
    popupCloseRunningTitle: '任务执行中',
    popupCloseRunningMessage: '当前任务仍在执行中，关闭后任务将中断，且无法再查看执行结果。确定要关闭吗？',
    popupLock: '锁定（不随 Esc 关闭）',
    popupUnlock: '解锁（可按 Esc 关闭）',
    popupRequestFailed: '请求失败',
    popupContextLabel: '上下文',
    popupContextTruncated: '（已截断）',
    popupSystemPrompt: '用户在阅读 AI 回答时选中了其中的片段，希望理解选中内容。请结合上下文，只针对选中片段回答，简洁清楚，不要展开与选中内容无关的长论述。',
    popupUseTools: '允许使用工具',
    popupUseToolsHint: '开启后由 AI 调用工具完成任务，浮层只显示执行中与最终结果',
    popupExecuting: '执行中...',
    popupStepThinking: '思考中...',
    popupStepTool: '正在调用 {name}',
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
    popupFileSearchPlaceholder: '搜索工作目录文件...',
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
    popupAtModelChip: '⚡ 模型：{model}',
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
    popupClose: 'Close',
    popupCloseRunningTitle: 'Task in progress',
    popupCloseRunningMessage: 'The task is still running. Closing will interrupt it and you will not be able to view the result. Close anyway?',
    popupLock: 'Lock (do not close with Esc)',
    popupUnlock: 'Unlock (close with Esc)',
    popupRequestFailed: 'Request failed',
    popupContextLabel: 'Context',
    popupContextTruncated: '(truncated)',
    popupSystemPrompt: 'The user selected a fragment while reading an AI answer and wants to understand it. Using the surrounding context, answer only about the selected fragment, concisely and clearly, without expanding into unrelated long discussion.',
    popupUseTools: 'Allow tools',
    popupUseToolsHint: 'Let the AI call tools. Only the running state and final result are shown.',
    popupExecuting: 'Running...',
    popupStepThinking: 'Thinking...',
    popupStepTool: 'Calling {name}',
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
    popupFileSearchPlaceholder: 'Search workspace files...',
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
    popupAtModelChip: '⚡ Model: {model}',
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
  },
});

// 上下文 token 预算（超出时以选中点为中心截断）
const CONTEXT_TOKEN_BUDGET = 1500;
// 「允许使用工具」开关偏好的持久化 key
const STORAGE_POPUP_USE_TOOLS = 'selectionPopupUseTools';
// 输入区主按钮图标：空闲为发送，执行中切换为停止
const POPUP_SEND_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor"><path d="M12 4l-1.41 1.41L16.17 11H4v2h12.17l-5.58 5.59L12 20l8-8-8-8z"/></svg>';
const POPUP_STOP_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect></svg>';

// 浮层单例 DOM + 状态
let popupEl = null;
let currentSessionId = null;
let currentResult = '';
// 当前问题文案：预置指令取其 content，自定义问答取用户输入。两种模式共用一条请求链路。
let currentQuestion = '';
// 自定义问答模式：打开时先展示输入框，用户输入后才发请求
let isCustomMode = false;
let currentSelectedText = '';
let currentContextText = '';
let currentTruncated = false;
let isStreaming = false;
let isLocked = false;
// 自定义问答是否允许调用工具：默认关闭，仅自定义模式生效
let useTools = false;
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
const POPUP_FILE_MAX_TEXT = 50000;
// 浮层单轮附件文件内容总字符上限（单文件仍受 POPUP_FILE_MAX_TEXT 限制）
const POPUP_FILES_TOTAL_MAX_CHARS = 60000;
// 浮层上下文预算：输出预留 + 安全余量（与主会话 trimMessagesByBudget 同口径）
const POPUP_OUTPUT_RESERVE_TOKENS = 4096;
const POPUP_SAFETY_MARGIN_TOKENS = 1000;

// ==================== 上下文提取 ====================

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

  // 反查选中节点所属的消息元素
  const anchorNode = range.startContainer;
  const messageEl = anchorNode?.parentElement?.closest?.('.message');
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

// ==================== 消息构建 ====================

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

// ==================== 浮层 UI ====================

function ensurePopupEl() {
  if (popupEl && document.body.contains(popupEl)) return popupEl;

  popupEl = document.createElement('div');
  popupEl.className = 'selection-answer-popup';
  popupEl.id = 'selectionAnswerPopup';
  popupEl.innerHTML = `
    <div class="sap-header">
      <span class="sap-title"></span>
      <div class="sap-header-actions">
        <button class="sap-fs-btn" type="button"></button>
        <button class="sap-lock" title=""></button>
        <button class="sap-close" title="">&times;</button>
      </div>
    </div>
    <div class="sap-body">
      <div class="sap-selection">
        <div class="sap-selection-label"></div>
        <div class="sap-selection-text"></div>
      </div>
      <div class="sap-answer"></div>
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
        <div class="sap-file-search">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
          <input type="text" class="sap-file-search-input" autocomplete="off" spellcheck="false" />
        </div>
        <div class="sap-file-header"></div>
        <div class="sap-file-list"></div>
      </div>
      <div class="sap-attachments" style="display:none;">
        <div class="sap-attachment-images"></div>
        <div class="sap-attachment-files"></div>
      </div>
      <div class="sap-at-chips" style="display:none;"></div>
      <div class="sap-input-box">
        <textarea class="sap-input" rows="1"></textarea>
        <div class="sap-input-toolbar">
          <div class="sap-input-toolbar-left">
            <button class="sap-attach-btn" type="button">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
            </button>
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

  // 浮层宽度变化（拖拽缩放 / 视口变化）时重新评估操作条是否需要隐藏文案；
  // 仅在宽度真正变化时处理，避免高度抖动触发 ResizeObserver 反复回调
  if (typeof ResizeObserver !== 'undefined') {
    let lastWidth = -1;
    new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect?.width || 0;
      if (Math.abs(width - lastWidth) < 1) return;
      lastWidth = width;
      popupTurns.forEach(turn => fitTurnActions(turn.actionsEl));
    }).observe(popupEl);
  }

  // 关闭（叉号始终可关，不受锁定影响）
  popupEl.querySelector('.sap-close').addEventListener('click', closePopup);
  // 锁定切换
  popupEl.querySelector('.sap-lock').addEventListener('click', toggleLock);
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

  return popupEl;
}

// 回答完成后回顶的判定状态：流式过程中用户主动上滚查看旧内容时，结束时不抢回视口
let popupUserScrolledUp = false;
let popupLastUserScrollIntent = 0;
const POPUP_USER_SCROLL_INTENT_MS = 600;
const POPUP_SCROLL_BOTTOM_TOLERANCE = 80;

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
    } else if (Date.now() - popupLastUserScrollIntent < POPUP_USER_SCROLL_INTENT_MS) {
      popupUserScrolledUp = true;
    }
  }, { passive: true });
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

function popupPromptEntryHtml(entry, index) {
  const selectedCls = index === 0 ? ' selected' : '';
  const indexHtml = `<span class="prompt-item-index">${index + 1}</span>`;
  if (entry.type === 'prompt') {
    return `
      <div class="prompt-item${selectedCls}" data-prompt-index="${index}">
        ${indexHtml}
        <span class="prompt-item-content">${escapeHtml(entry.prompt.content)}</span>
        <span class="prompt-item-code">/${escapeHtml(entry.prompt.code || '')}</span>
      </div>`;
  }
  if (entry.type === 'skill') {
    const skill = entry.skill;
    const picked = popupSelectedSkills.some(s => s.name === skill.name);
    return `
      <div class="prompt-item${selectedCls}${picked ? ' sap-slash-picked' : ''}" data-prompt-index="${index}">
        ${indexHtml}
        <span class="agent-at-icon">🧩</span>
        <span class="prompt-item-content">${escapeHtml(skill.name || '')}</span>
        <span class="prompt-item-code">${escapeHtml(skill.description || '')}</span>
      </div>`;
  }
  const svc = entry.service;
  const svcName = svc.serverName || svc.serverId || '';
  const picked = popupSelectedMcpServices.some(s => s.serverName === svcName);
  return `
    <div class="prompt-item${selectedCls}${picked ? ' sap-slash-picked' : ''}" data-prompt-index="${index}">
      ${indexHtml}
      <span class="agent-at-icon">🔌</span>
      <span class="prompt-item-content">${escapeHtml(svcName)}</span>
      <span class="prompt-item-code">${escapeHtml(svc.serverId || '')}${svc.toolCount ? ` · ${svc.toolCount}` : ''}</span>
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

  const promptCount = (state.customPrompts || []).length;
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
  const promptEntries = (state.customPrompts || [])
    .filter(p => match(p.code, p.content))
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
    listEl.innerHTML = items.map((entry, index) => popupPromptEntryHtml(entry, index)).join('');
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
        <span class="agent-at-icon">⚡</span>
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
      temperature: a.temperature !== undefined ? a.temperature : null,
      topP: a.topP !== undefined ? a.topP : null,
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
    chips.push({ key: 'model', text: t('sidePanel.popupAtModelChip', { model: modelLabel }) });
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
    return;
  }
  const version = popupAttachmentVersion;
  try {
    const img = await compressImageBlob(blob);
    if (version !== popupAttachmentVersion) return;
    if (!popupImages.some((x) => x.compressedUrl === img.compressedUrl)) {
      popupImages.push(img);
    }
    renderPopupAttachments();
    updateSendState();
    focusInput();
  } catch (err) {
    logger.warn('[SelectionPopup] image compress failed:', err?.message);
    showToast(t('sidePanel.popupImageFailed'));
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
  const searchInput = popupEl.querySelector('.sap-file-search-input');
  if (selector) selector.classList.remove('show');
  if (list) list.innerHTML = '';
  if (searchInput) searchInput.value = '';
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
  const selector = popupEl.querySelector('.sap-file-selector');
  const searchInput = popupEl.querySelector('.sap-file-search-input');
  const trigger = resolveActiveTrigger({ value: input.value, caret: input.selectionStart });
  if (trigger && trigger.key === 'dollar') {
    const wasShown = !!selector?.classList.contains('show');
    // 输入框里的 $关键词 与选择器搜索框保持同步（焦点在搜索框时以搜索框为准）
    if (searchInput && document.activeElement !== searchInput) {
      searchInput.value = trigger.filterText || '';
    }
    const query = searchInput && document.activeElement === searchInput
      ? searchInput.value
      : (trigger.filterText || '');
    refreshPopupFileSelector(query);
    // 首次由 $ 打开时把焦点交给搜索框，可直接输入关键词搜索整个工作目录
    if (!wasShown && searchInput && document.activeElement === input) {
      requestAnimationFrame(() => {
        if (!selector?.classList.contains('show')) return;
        searchInput.focus();
      });
    }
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
  input.addEventListener('keydown', (e) => {
    const selector = popupEl?.querySelector('.sap-prompt-selector');
    const selectorOpen = !!selector && selector.classList.contains('show');
    const fileSelector = popupEl?.querySelector('.sap-file-selector');
    const fileOpen = !!fileSelector && fileSelector.classList.contains('show');
    const atSelector = popupEl?.querySelector('.sap-at-selector');
    const atOpen = !!atSelector && atSelector.classList.contains('show');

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

  // 文件选择器内置搜索框：直接输入关键词递归搜索工作目录，方向键/Enter/Esc 与输入框保持一致
  const fileSearchInput = popupEl.querySelector('.sap-file-search-input');
  if (fileSearchInput) {
    fileSearchInput.addEventListener('input', () => {
      refreshPopupFileSelector(fileSearchInput.value);
    });
    fileSearchInput.addEventListener('keydown', (e) => {
      const fileSelector = popupEl?.querySelector('.sap-file-selector');
      if (!fileSelector?.classList.contains('show')) return;
      const count = popupFileResults.length;
      if (e.key === 'ArrowDown' && count > 0) {
        e.preventDefault();
        selectPopupFileIndex((popupFileIndex + 1) % count);
        return;
      }
      if (e.key === 'ArrowUp' && count > 0) {
        e.preventDefault();
        selectPopupFileIndex(popupFileIndex <= 0 ? count - 1 : popupFileIndex - 1);
        return;
      }
      if (e.key === 'Enter' && !e.isComposing && popupFileIndex >= 0) {
        e.preventDefault();
        const entry = popupFileResults[popupFileIndex];
        if (entry) applyPopupFile(entry);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        hidePopupFileSelector();
        input.focus();
      }
    });
  }

  // 点击输入区/选择器以外的地方时收起指令、文件与 @ 列表
  popupEl.addEventListener('mousedown', (e) => {
    if (e.target.closest?.('.sap-input, .sap-prompt-selector, .sap-file-selector, .sap-at-selector, .sap-at-chips, .sap-attachments')) return;
    hidePopupPromptSelector();
    hidePopupFileSelector();
    hidePopupAtSelector();
  });
}

// 读取已保存的工具开关偏好，下次打开浮层仍保持上次勾选状态
function loadUseToolsPref() {
  try {
    chrome.storage.local.get([STORAGE_POPUP_USE_TOOLS]).then((stored) => {
      if (useToolsPrefDirty) return;
      if (!stored || stored[STORAGE_POPUP_USE_TOOLS] === undefined) return;
      useTools = !!stored[STORAGE_POPUP_USE_TOOLS];
      const checkbox = popupEl?.querySelector('.sap-tools-checkbox');
      if (checkbox) checkbox.checked = useTools;
    }).catch(() => {});
  } catch {
    // 扩展上下文失效或测试环境无 chrome.storage 时忽略
  }
}

function saveUseToolsPref(value) {
  try {
    chrome.storage.local.set({ [STORAGE_POPUP_USE_TOOLS]: value }).catch(() => {});
  } catch {
    // 忽略
  }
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
    } else {
      // 还没输出内容：用“已中断”替换加载条
      turnData.answer = '';
      turnData.completed = false;
      if (answerEl) {
        answerEl.innerHTML = `<div class="sap-stopped">${escapeHtml(t('sidePanel.popupStopped'))}</div>`;
      }
    }
  }
  // 预置提问的浮层恢复输入框，允许继续追问
  if (!isCustomMode && popupEl) popupEl.classList.add('show-input');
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
  // 每条回答下方的操作按钮（按轮次动态创建；只刷新文案，保留前置图标）
  [
    ['.sap-turn-copy', 'sidePanel.popupCopy'],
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
  const attachBtn = popupEl.querySelector('.sap-attach-btn');
  if (attachBtn) {
    attachBtn.title = t('sidePanel.popupAttachAdd');
    attachBtn.setAttribute('aria-label', t('sidePanel.popupAttachAdd'));
  }
  const fileSearchInput = popupEl.querySelector('.sap-file-search-input');
  if (fileSearchInput) {
    fileSearchInput.placeholder = t('sidePanel.popupFileSearchPlaceholder');
    fileSearchInput.setAttribute('aria-label', t('sidePanel.popupFileSearchPlaceholder'));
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
  updatePopupVoiceButton(isVoiceArmed());
  renderPopupAtChips();
  syncInputPlaceholder();
  updateSendState();
  updateLockUI();
}

// 锁定图标：锁上/打开两态，图标随状态切换，title 动态取词
function updateLockUI() {
  if (!popupEl) return;
  const lockBtn = popupEl.querySelector('.sap-lock');
  if (!lockBtn) return;
  lockBtn.classList.toggle('locked', isLocked);
  lockBtn.title = isLocked ? t('sidePanel.popupUnlock') : t('sidePanel.popupLock');
  lockBtn.innerHTML = isLocked
    ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`
    : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>`;
}

function toggleLock() {
  isLocked = !isLocked;
  updateLockUI();
}

function positionPopup(mouseX, mouseY) {
  const el = ensurePopupEl();
  // 浮层采用 fixed 定位，mouseX/mouseY 为视口坐标，直接 clamp 到视口内
  const w = 320;
  const h = 280;
  const offset = 12;
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  let top = mouseY + offset;
  let left = mouseX - w / 2;

  if (left < 8) left = 8;
  if (left + w > vw - 8) left = vw - w - 8;
  if (top + h > vh - 8) top = mouseY - h - offset;
  if (top < 8) top = 8;

  el.style.position = 'fixed';
  el.style.top = top + 'px';
  el.style.left = left + 'px';
}

// 清空浮层问答历史流（选中内容块保留）
function clearPopupTurns() {
  currentTurnEl = null;
  currentTurnAnswerEl = null;
  currentTurnData = null;
  popupTurns = [];
  const answer = popupEl?.querySelector('.sap-answer');
  if (answer) answer.innerHTML = '';
}

// 依据界面历史流重建发送给模型的多轮上下文（失败/未完成的轮次不进入历史）
function rebuildPopupHistory() {
  const pairs = [];
  for (const turn of popupTurns) {
    if (!turn.completed || !turn.answer) continue;
    pairs.push({ role: 'user', content: turn.userContent });
    pairs.push({ role: 'assistant', content: turn.answer });
  }
  popupHistory = pairs.slice(-POPUP_HISTORY_LIMIT);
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
  fitTurnActions(turnData.actionsEl);
}

// 操作条自适应：一行放不下时（如英文文案 + 动态 Token 数字）隐藏按钮文案，仅保留图标
function fitTurnActions(actionsEl) {
  if (!actionsEl || actionsEl.style.display === 'none') return;
  actionsEl.classList.remove('sap-actions-icons-only');
  if (actionsEl.scrollWidth > actionsEl.clientWidth + 1) {
    actionsEl.classList.add('sap-actions-icons-only');
  }
}

// 为某一轮回答创建附着在其下方的操作按钮（复制 / 转入对话 / 重新生成 + Token 消耗）
function createTurnActions(turnData) {
  const actions = document.createElement('div');
  actions.className = 'sap-turn-actions';
  actions.style.display = 'none';

  const icons = {
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>',
    transfer: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h13"/><path d="M13 6l6 6-6 6"/></svg>',
    regen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.34 6.34"/><path d="M20 4v7h-7"/></svg>',
  };
  const defs = [
    { className: 'sap-turn-action sap-turn-copy', icon: icons.copy, labelKey: 'sidePanel.popupCopy', onClick: (e) => handleCopy(turnData, e) },
    { className: 'sap-turn-action sap-turn-transfer', icon: icons.transfer, labelKey: 'sidePanel.popupTransfer', onClick: () => handleTransferToChat(turnData) },
    { className: 'sap-turn-action sap-turn-regen', icon: icons.regen, labelKey: 'sidePanel.popupRegenerate', onClick: () => handleRegenerateTurn(turnData) },
  ];
  for (const def of defs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = def.className;
    btn.innerHTML = `<span class="sap-turn-action-icon">${def.icon}</span><span class="sap-turn-action-label"></span>`;
    const label = btn.querySelector('.sap-turn-action-label');
    label.textContent = t(def.labelKey);
    btn.title = t(def.labelKey);
    btn.setAttribute('aria-label', t(def.labelKey));
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      def.onClick(e);
    });
    actions.appendChild(btn);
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
  actions.appendChild(tokenTag);
  turnData.tokenTagEl = tokenTag;
  return actions;
}

// 回答完成后刷新各轮操作按钮：仅最新一轮已完成回答显示「重新生成」，历史轮只保留复制/转入对话
function showTurnActions() {
  popupTurns.forEach((turn, index) => {
    if (!turn.actionsEl) return;
    const isLatest = index === popupTurns.length - 1;
    turn.actionsEl.style.display = turn.completed ? '' : 'none';
    const regenBtn = turn.actionsEl.querySelector('.sap-turn-regen');
    if (regenBtn) regenBtn.style.display = (isLatest && turn.completed) ? '' : 'none';
    fitTurnActions(turn.actionsEl);
  });
}

// 在历史流末尾追加一轮问答：右侧问题气泡（含引用上下文/图片/文件附件）+ 回答 + 附着在该轮的操作按钮
function appendPopupTurn(question, { showQuestion = true, loadingText = '', images = [], files = [], refs = [] } = {}) {
  const answer = popupEl?.querySelector('.sap-answer');
  if (!answer) return;
  const turn = document.createElement('div');
  turn.className = 'sap-turn';

  const hasAttachments = images.length > 0 || files.length > 0;
  if (showQuestion || hasAttachments || refs.length > 0) {
    const q = document.createElement('div');
    q.className = 'sap-turn-question';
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
  ans.innerHTML = `<div class="sap-loading"><span class="sap-loading-spinner" aria-hidden="true"></span><span class="sap-loading-text">${escapeHtml(loadingText || t('sidePanel.popupLoading'))}</span><button class="sap-loading-stop" type="button" title="${escapeHtml(t('sidePanel.popupStopTask'))}" aria-label="${escapeHtml(t('sidePanel.popupStopTask'))}"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect></svg></button></div>`;
  ans.querySelector('.sap-loading-stop')?.addEventListener('click', stopPopupTask);
  turn.appendChild(ans);

  const turnData = {
    question: question || '',
    answer: '',
    userContent: null,
    images: images.slice(),
    files: files.slice(),
    refs: refs.slice(),
    modelName: '',
    providerProfileId: '',
    providerName: '',
    withTools: false,
    completed: false,
    isActive: true,
    tokenUsage: null,
    el: turn,
    answerEl: ans,
    actionsEl: null,
    tokenTagEl: null,
  };
  const actionsEl = createTurnActions(turnData);
  turnData.actionsEl = actionsEl;
  turn.appendChild(actionsEl);

  answer.appendChild(turn);
  popupTurns.push(turnData);
  // 新轮次开始后，上一轮不再是“最新回答”，隐藏它的重新生成按钮
  showTurnActions();
  currentTurnData = turnData;
  currentTurnEl = turn;
  currentTurnAnswerEl = ans;
  const body = popupEl?.querySelector('.sap-body');
  if (body) body.scrollTop = body.scrollHeight;
}

function showPopup(title, loadingText, meta = {}) {
  const el = ensurePopupEl();
  applyPopupLabels();
  el.querySelector('.sap-title').textContent = title || t('sidePanel.popupTitle');
  const answer = el.querySelector('.sap-answer');
  const hasPreviousTurns = !!(answer && answer.querySelector('.sap-turn'));
  // 多轮历史流：新一轮追加在已有问答下方，不再清空之前的问答
  // 预置指令的首次提问不重复展示问题块（标题即问题内容）
  appendPopupTurn(currentQuestion, {
    showQuestion: isCustomMode || hasPreviousTurns,
    loadingText: loadingText || t('sidePanel.popupLoading'),
    images: meta.images || [],
    files: meta.files || [],
    refs: meta.refs || [],
  });
  // 首轮问答：隐藏操作区直到结果出现；追问时保留已有轮次的操作区避免布局跳动
  if (!hasPreviousTurns) el.classList.remove('has-result');
  el.classList.add('show');
  // 不写内联 display，交给 .show / .panel-fullscreen.show 决定 block 或 flex
  el.style.display = '';
  updateSendState();
}

function isPopupVisible() {
  return !!popupEl && popupEl.classList.contains('show');
}

function updatePopupContent(html, scrollToEnd = true) {
  const body = popupEl?.querySelector('.sap-body');
  if (!body) return;
  const target = currentTurnAnswerEl || popupEl?.querySelector('.sap-answer');
  if (!target) return;
  // 内容更新前判断是否在底部：用户上滚查看旧问答时不强制拉回底部
  const nearBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 40;
  target.innerHTML = `<div class="sap-content markdown-body">${html}</div>`;
  if (scrollToEnd && nearBottom) body.scrollTop = body.scrollHeight;
  popupEl.classList.add('has-result');
}

function showPopupError(msg) {
  const target = currentTurnAnswerEl || popupEl?.querySelector('.sap-answer');
  if (!target) return;
  target.innerHTML = `<div class="sap-error">${escapeHtml(msg)}</div>`;
  const body = popupEl?.querySelector('.sap-body');
  if (body) body.scrollTop = body.scrollHeight;
}

let closeConfirmPending = false;

function closePopup(options = {}) {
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
      if (confirmed) closePopup({ skipConfirm: true });
    }).catch(() => {
      closeConfirmPending = false;
    });
    return;
  }
  if (isStreaming && currentSessionId) {
    // 中断在途请求
    chrome.runtime.sendMessage({ type: 'CANCEL_REACT', sessionId: currentSessionId }).catch(() => {});
  }
  if (popupEl) {
    // 关闭前收尾浮层发起的语音，并归还录音条 / 输入目标 / 退出全屏
    if (popupVoiceOwned) {
      if (isVoiceRecording()) abortVoiceInput();
      restorePopupVoiceState();
    }
    exitPanelFullscreen(popupEl);
    syncFullscreenButton(popupEl.querySelector('.sap-fs-btn'), isPanelFullscreen(popupEl));
    popupEl.classList.remove('show', 'sap-resized', 'resizing');
    popupEl.style.display = 'none';
    // 关闭时恢复默认尺寸：下次打开按新选区重新定位，避免沿用上次缩放尺寸溢出视口
    popupEl.style.width = '';
    popupEl.style.height = '';
    popupEl.style.maxWidth = '';
    popupEl.style.maxHeight = '';
    popupEl.style.userSelect = '';
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    const input = popupEl.querySelector('.sap-input');
    if (input) {
      input.value = '';
      // 关闭时清掉内联高度：隐藏态量不出高度，留着会让下次打开变成一条细线
      input.style.height = '';
      input.style.overflowY = '';
    }
  }
  currentSessionId = null;
  currentResult = '';
  currentQuestion = '';
  isCustomMode = false;
  isStreaming = false;
  isLocked = false;
  inputHistoryIndex = -1;
  hidePopupPromptSelector();
  hidePopupFileSelector();
  resetPopupAtState();
  clearPopupAttachments();
  resetPopupHistory();
}

// 与浮层并存、且可能属于同一轮工具执行的模态弹窗（澄清/风险确认/自定义确认等）。
// 在它们之上按 Esc 不应关闭浮层 —— 否则会连带取消后台正在跑的任务。
const MODAL_OVERLAY_SELECTOR = '.clarify-overlay, .modal-overlay, .delete-confirm-overlay, .artifacts-modal-overlay, .sched-modal-overlay, .todo-stats-overlay, .todo-io-overlay';

function isModalOverlayOpen() {
  return Array.from(document.querySelectorAll(MODAL_OVERLAY_SELECTOR))
    .some((el) => getComputedStyle(el).display !== 'none');
}

// Esc 关闭：锁定时不响应（浮层不再因点击外部关闭，由用户通过叉号或 Esc 主动关闭）
function handleEscapeKey(e) {
  if (e.key !== 'Escape') return;
  // 已被更早的处理者消费（如语音录音中 Esc 取消录音）时不再关闭浮层
  if (e.defaultPrevented) return;
  if (!isPopupVisible() || isLocked) return;
  // 有其他模态弹窗压在上面时不响应，避免把等待用户作答的任务取消掉
  if (isModalOverlayOpen()) return;
  closePopup();
}

// ==================== 拖拽 ====================

function initDrag(handle) {
  let dragging = false;
  let startX, startY, origTop, origLeft;

  handle.addEventListener('mousedown', (e) => {
    // 标题栏上的按钮不参与拖拽；全屏铺满视口时也不拖
    if (e.target.closest('button')) return;
    if (isPanelFullscreen(popupEl)) return;
    dragging = true;
    startX = e.clientX;
    startY = e.clientY;
    const rect = popupEl.getBoundingClientRect();
    origTop = rect.top;
    origLeft = rect.left;
    e.preventDefault();
  });

  document.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    popupEl.style.position = 'fixed';
    popupEl.style.top = (origTop + dy) + 'px';
    popupEl.style.left = (origLeft + dx) + 'px';
  });

  document.addEventListener('mouseup', () => { dragging = false; });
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
  });

  const stopResize = () => {
    if (!resizing) return;
    resizing = null;
    popupEl.classList.remove('resizing');
    popupEl.style.userSelect = '';
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
  };
  document.addEventListener('mouseup', stopResize);
  window.addEventListener('blur', stopResize);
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

  // 构造与对话流一致的消息格式，写入会话
  const compressedCtx = currentContextText
    ? `[${t('sidePanel.popupContextLabel')}]\n${currentContextText}\n\n`
    : '';
  const userMessage = `${compressedCtx}[${t('sidePanel.selectedContentLabel')}]\n${currentSelectedText}\n\n[${t('sidePanel.userQuestionLabel')}]\n${questionContent}`;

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

  closePopup();
}

// ==================== 请求发送 ====================

// 预置指令：直接带着问题发请求
function doRequest(prompt, selectedText, range) {
  const { context: contextText, truncated } = extractSelectionContext(range, selectedText);

  currentQuestion = prompt.content;
  currentSelectedText = selectedText;
  currentContextText = contextText;
  currentTruncated = truncated;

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
  currentSelectedText = selectedText;
  currentContextText = contextText;
  currentTruncated = truncated;
  currentResult = '';
  isStreaming = false;
  inputHistoryIndex = -1;
  hidePopupPromptSelector();
  hidePopupFileSelector();
  clearPopupAttachments();
  resetPopupHistory();

  const el = ensurePopupEl();
  resetPopupAtState();
  el.querySelector('.sap-title').textContent = t('sidePanel.popupCustomTitle');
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
  if (!currentSelectedText) return;

  // 仅移除最后一轮；之前的问答流不受影响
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
  sendRequest({ regenerate: true });
}

// 浮层重新打开/关闭时清空多轮上下文，避免把上一次选区的问答带进来
function resetPopupHistory() {
  popupHistory = [];
  pendingUserContent = '';
  lastTurnImages = [];
  lastTurnFiles = [];
  clearPopupTurns();
}

// 用已存快照（问题/选中/上下文）发起一次请求；重新生成、追问复用同一份上下文
async function sendRequest({ regenerate = false, forceNoTools = false } = {}) {
  currentResult = '';
  isStreaming = true;
  popupUserScrolledUp = false;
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

  // 重新生成的历史已在 handleRegenerateTurn 中重建，这里统一追加新一轮问答
  showPopup(
    isCustomMode ? t('sidePanel.popupCustomTitle') : currentQuestion,
    withTools ? t('sidePanel.popupExecuting') : null,
    { images: imagesSnapshot, files: filesSnapshot, refs: turnRefs }
  );

  const messages = buildPopupMessages(currentSelectedText, currentContextText, currentQuestion, currentTruncated);
  // 临时助手：附加其自定义提示词（保留浮层划词语境指令）
  if (selectedAgent && selectedAgent.systemPrompt && selectedAgent.systemPrompt.trim()) {
    messages[0] = { ...messages[0], content: `${messages[0].content}\n\n${selectedAgent.systemPrompt.trim()}` };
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
  const popupDefaultModel = hasImages
    ? (state.imageModelName || state.currentModel || '')
    : (state.currentModel || '');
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
    const effectiveModel = popupModel || state.currentModel || '';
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
    messages,
  };
  const hasSamplingOverride = !!(selectedAgent && (
    (selectedAgent.temperature !== null && selectedAgent.temperature !== undefined)
    || (selectedAgent.topP !== null && selectedAgent.topP !== undefined)
  ));
  if (withTools || hasImages || explicitModelName || popupProviderProfileId || hasSamplingOverride) {
    const apiParams = await getApiParams();
    // 等待参数期间用户可能已关闭浮层：不再发起请求
    if (!isStreaming) return;
    if (selectedAgent && selectedAgent.temperature !== null && selectedAgent.temperature !== undefined) {
      apiParams.temperature = parseFloat(selectedAgent.temperature.toFixed(2));
    }
    if (selectedAgent && selectedAgent.topP !== null && selectedAgent.topP !== undefined) {
      apiParams.top_p = parseFloat(selectedAgent.topP.toFixed(2));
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
      payload.agentId = state.activeAgentId || null;
      payload.agentToolIds = state.activeAgentToolIds ?? null;
      payload.agentSkillIds = state.activeAgentSkillIds ?? null;
      payload.agentMcpExcludedServerIds = state.activeAgentMcpExcludedServerIds ?? null;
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
    showPopupError(t('sidePanel.popupRequestFailed'));
    isStreaming = false;
    currentSessionId = null;
    updateSendState();
  });
}

// ==================== 流式消息监听 ====================

let listenerRegistered = false;

// 更新当前轮“执行中”提示的步骤文案（如 思考中 / 正在调用 xxx），不展示完整执行过程
function updatePopupStep(message) {
  if (!isStreaming) return;
  const loading = currentTurnAnswerEl?.querySelector('.sap-loading');
  if (!loading) return;
  let text = '';
  if (message.kind === 'tool' && message.toolName) {
    text = t('sidePanel.popupStepTool', { name: message.toolName });
  } else if (message.kind === 'thinking') {
    text = t('sidePanel.popupStepThinking');
  }
  if (!text) return;
  const textEl = loading.querySelector('.sap-loading-text');
  if (!textEl) return;
  textEl.textContent = text;
  textEl.title = text;
}

function ensureStreamListener() {
  if (listenerRegistered) return;
  listenerRegistered = true;

  chrome.runtime.onMessage.addListener((message) => {
    if (!message || !message.type) return;

    // 只处理 popup_ 前缀的流式消息
    if (!message.type.startsWith('SIDEPANEL_POPUP_')) return;
    if (message.sessionId !== currentSessionId) return;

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
      if (currentTurnData) currentTurnData.isActive = false;
      // 使用 finalContent（可能比累积的 currentResult 更完整）
      if (message.finalContent) {
        currentResult = message.finalContent;
      }
      // 记录本轮问答，供同浮层继续追问；迟到/重复的 DONE 不会重复写入
      if (pendingUserContent) {
        if (currentTurnData) {
          currentTurnData.answer = currentResult;
          currentTurnData.completed = !!currentResult;
          if (currentTurnData.completed) {
            renderTurnTokenUsage(currentTurnData, message.usage);
            rebuildPopupHistory();
            showTurnActions();
          }
        }
        pendingUserContent = '';
      }
      updatePopupContent(formatMessageContent(currentResult));
      // 预置提问的浮层在答案出来后露出输入框，可继续追问；自定义模式本来就常显
      if (!isCustomMode) popupEl.classList.add('show-input');
      syncInputPlaceholder();
      updateSendState();
      // 长回答完成后把最新回答顶部滚入视野，方便用户从头阅读
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => scrollPopupAnswerToTop());
      } else {
        setTimeout(() => scrollPopupAnswerToTop(), 0);
      }
    } else if (message.type === 'SIDEPANEL_POPUP_STREAM_ERROR') {
      // DONE 与 ERROR 竞争防护：流已结束（或浮层已关）时后到的 ERROR 不再覆盖已展示结果
      if (!isStreaming) return;
      isStreaming = false;
      currentSessionId = null;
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
  });
}

// ==================== 公开 API ====================

/**
 * 初始化浮层模块（注册流式消息监听 + Esc 关闭；不随点击外部自动关闭，由用户主动关闭）
 */
export function initSelectionAnswerPopup() {
  ensureStreamListener();
  loadUseToolsPref();
  // 浮层语音：门控变化同步 🎤 显隐；录音回到空闲后归还录音条与输入目标
  onVoiceArmedChange((armed) => { updatePopupVoiceButton(armed); });
  onVoiceIdle(() => { if (popupVoiceOwned) restorePopupVoiceState(); });
  // 语音草稿是程序化写入（不派发 input），靠专用信号刷新发送按钮与高度
  document.addEventListener('voice-draft-written', () => {
    if (!isPopupVisible()) return;
    autoResizeInput();
    updateSendState();
  });
  refreshVoiceGating().catch(() => {});
  document.addEventListener('keydown', handleEscapeKey);
  // 面板关闭/刷新会销毁浮层：仍在跑的旁支任务没有可接收结果的 UI，
  // 这里取消掉，避免它在后台悄悄继续执行工具（重开浮层也接不上这次运行）
  window.addEventListener('pagehide', () => {
    if (!isStreaming || !currentSessionId || !isEphemeralSessionId(currentSessionId)) return;
    try {
      chrome.runtime.sendMessage({ type: 'CANCEL_REACT', sessionId: currentSessionId }).catch(() => {});
    } catch {
      // 扩展卸载/重载时 context 已失效，忽略即可
    }
  });
}

/**
 * 打开浮层解答（由划词菜单项点击触发）
 * @param {Object} prompt - 指令对象 { content, code, ... }
 * @param {string} selectedText - 选中的文本
 * @param {number} mouseX - 鼠标 x 坐标（视口坐标，用于定位浮层）
 * @param {number} mouseY - 鼠标 y 坐标
 * @param {Range} [range] - 选区 Range 快照（调用方需在清除选区前先 cloneRange 传入）
 */
export function openSelectionAnswerPopup(prompt, selectedText, mouseX, mouseY, range) {
  if (!selectedText || !prompt) return;

  ensureStreamListener();
  positionPopup(mouseX, mouseY);
  // 新打开重置锁定态（先于 showPopup，applyPopupLabels 会刷出图标）
  isLocked = false;
  isCustomMode = false;
  inputHistoryIndex = -1;
  hidePopupPromptSelector();
  hidePopupFileSelector();
  resetPopupAtState();
  clearPopupAttachments();
  // 新的选区是新的对话：不继承上一次浮层的问答历史
  resetPopupHistory();
  popupEl.classList.remove('sap-custom', 'show-input', 'has-result');
  doRequest(prompt, selectedText, range || state.currentSelectionRange);
}

/**
 * 打开自定义问答浮层（由划词菜单「自定义问答」触发）：先输入问题，提交后才发起请求
 * @param {string} selectedText - 选中的文本
 * @param {number} mouseX - 鼠标 x 坐标（视口坐标，用于定位浮层）
 * @param {number} mouseY - 鼠标 y 坐标
 * @param {Range} [range] - 选区 Range 快照（调用方需在清除选区前先 cloneRange 传入）
 */
export function openSelectionCustomAskPopup(selectedText, mouseX, mouseY, range) {
  if (!selectedText) return;

  ensureStreamListener();
  positionPopup(mouseX, mouseY);
  isLocked = false;
  isCustomMode = true;
  openCustomAsk(selectedText, range || state.currentSelectionRange);
}
