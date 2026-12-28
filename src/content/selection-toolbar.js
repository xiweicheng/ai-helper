// content/selection-toolbar.js - 选中文本浮动工具栏（豆包风格）

import DOMPurify from 'dompurify';
import { deepGetSelection, deepGetText, getRangeViewportPosition, attachSelectionListeners, removeSelectionListeners } from './shadow-dom-utils.js';
import { injectStyles, applyToolbarTheme } from './selection-toolbar-styles.js';
import logger from '../shared/logger.js';
import { t, registerTranslations, subscribe } from '../shared/i18n.js';

// 注册工具名称翻译（与 options/constants.js 共享 key，content script 上下文独立）
registerTranslations('zh', {
  optionsConst: {
    aiSearch: 'AI搜索',
    explain: '解释',
    translate: '翻译',
    summary: '总结',
    copy: '复制',
  },
});

registerTranslations('en', {
  optionsConst: {
    aiSearch: 'AI Search',
    explain: 'Explain',
    translate: 'Translate',
    summary: 'Summarize',
    copy: 'Copy',
  },
});

// 内置工具名称 i18n key 映射（用于运行时动态获取当前语言的名称）
const BUILTIN_TOOL_NAME_KEYS = {
  'ai-search': 'optionsConst.aiSearch',
  'explain': 'optionsConst.explain',
  'translate': 'optionsConst.translate',
  'summary': 'optionsConst.summary',
  'copy': 'optionsConst.copy',
};

/** 获取内置工具的当前语言名称 */
function getBuiltinToolName(toolId) {
  const key = BUILTIN_TOOL_NAME_KEYS[toolId];
  return key ? t(key) : undefined;
}

registerTranslations('zh', {
  selToolbar: {
    settings: '设置',
    settingsTitle: '打开配置页面',
    disableTemporarily: '本次临时禁用',
    disableTemporarilyTitle: '暂时隐藏直到页面刷新',
    disableOnSite: '在此网站禁用',
    disableOnSiteTitle: '在此网站禁用工具栏',
    dragToMove: '拖拽移动',
    moreTools: '更多工具',
    contextAware: '结合网页上下文',
    contextAwareTitle: '回答时参考选中内容所在段落及页面信息',
    addToConversation: '添加到对话',
    copySelectedTitle: '复制选中内容',
    askPlaceholder: '问问...',
    sendTitle: '发送',
    aiAnswer: 'AI 回答',
    lockWindow: '锁定窗口',
    unlockWindow: '解除锁定',
    close: '关闭',
    copyAll: '复制',
    copyRichTitle: '复制 Markdown 文本（Ctrl/⌘ + 单击复制富文本）',
    regenerate: '重新生成',
    suggestedFollowups: '💡 下一步建议',
    followupPlaceholder: '继续提问...',
    sendToSidebar: '发送到侧边栏',
    aiThinking: 'AI 正在思考...',
    requestFailed: '请求失败: {msg}',
    copyFailed: '复制失败，请手动复制',
    copied: '已复制',
    copiedMarkdown: '已复制 Markdown',
    copiedRich: '已复制富文本',
    tokenUsageTitle: 'Token 消耗：输入 {input} / 输出 {output}，点击查看明细',
    tokenPopupTitle: 'Token 消耗明细',
    tokenPopupTotal: '总计',
    tokenPopupInput: '输入',
    tokenPopupOutput: '输出',
    noResponse: '无响应',
    sysPromptAisearch: '你正在处理用户在网页上选中的内容。使用ReAct Agent模式，通过多轮思考、搜索和推理来回答选中的问题。',
    sysPromptExplain: '你正在处理用户在网页上选中的内容。用1-3句简洁解释选中内容，必要时补充一个简短示例。不要展开长篇论述。',
    sysPromptTranslate: '你正在处理用户在网页上选中的内容。自动检测语言：中文→英文，英文→中文，其他语言→同时给出中英文。只输出翻译结果，不添加额外说明。',
    sysPromptSummary: '你正在处理用户在网页上选中的内容。用3-5个要点总结选中内容，每条要点一句话，提炼核心信息即可。',
    sysPromptCopy: '将选中内容复制到剪贴板。',
    userMsgAisearch: '搜索并分析以下内容：\n\n{text}',
    userMsgExplain: '用1-3句话简洁解释以下内容，不需要展开说明。\n\n{text}\n\n---\n回答完毕后，请在最后另起一行，严格按以下格式提供3个用户可能追问的问题：\n---SUGGESTIONS---\n问题1\n问题2\n问题3',
    userMsgTranslate: '翻译以下内容，只输出翻译结果：\n\n{text}',
    userMsgSummary: '用3-5个要点总结以下内容，每条要点一句话。\n\n{text}\n\n---\n回答完毕后，请在最后另起一行，严格按以下格式提供3个用户可能追问的问题：\n---SUGGESTIONS---\n问题1\n问题2\n问题3',
  },
});

registerTranslations('en', {
  selToolbar: {
    settings: 'Settings',
    settingsTitle: 'Open settings page',
    disableTemporarily: 'Disable temporarily',
    disableTemporarilyTitle: 'Temporarily hide until page refresh',
    disableOnSite: 'Disable on this site',
    disableOnSiteTitle: 'Disable toolbar on this website',
    dragToMove: 'Drag to move',
    moreTools: 'More tools',
    contextAware: 'Include page context',
    contextAwareTitle: 'Use the surrounding paragraph and page info when answering',
    addToConversation: 'Add to conversation',
    copySelectedTitle: 'Copy selected content',
    askPlaceholder: 'Ask...',
    sendTitle: 'Send',
    aiAnswer: 'AI Answer',
    lockWindow: 'Lock panel',
    unlockWindow: 'Unlock panel',
    close: 'Close',
    copyAll: 'Copy',
    copyRichTitle: 'Copy Markdown text (Ctrl/⌘+Click to copy rich text)',
    regenerate: 'Regenerate',
    suggestedFollowups: '💡 Suggested next steps',
    followupPlaceholder: 'Ask a follow-up...',
    sendToSidebar: 'Send to sidebar',
    aiThinking: 'AI is thinking...',
    requestFailed: 'Request failed: {msg}',
    copyFailed: 'Copy failed, please copy manually',
    copied: 'Copied',
    copiedMarkdown: 'Markdown copied',
    copiedRich: 'Rich text copied',
    tokenUsageTitle: 'Token usage: {input} input / {output} output, click for details',
    tokenPopupTitle: 'Token Usage Details',
    tokenPopupTotal: 'Total',
    tokenPopupInput: 'Input',
    tokenPopupOutput: 'Output',
    noResponse: 'No response',
    sysPromptAisearch: 'You are processing content selected by the user on a web page. Use ReAct Agent mode to answer selected questions through multiple rounds of thinking, searching, and reasoning.',
    sysPromptExplain: 'You are processing content selected by the user on a web page. Explain the selected content in 1-3 concise sentences, supplementing with a brief example if necessary. Do not expand into lengthy discussions.',
    sysPromptTranslate: 'You are processing content selected by the user on a web page. Auto-detect language: Chinese→English, English→Chinese, other languages→provide both Chinese and English. Output only the translation result, no additional explanations.',
    sysPromptSummary: 'You are processing content selected by the user on a web page. Summarize the selected content in 3-5 bullet points, one sentence per point, distilling the core information.',
    sysPromptCopy: 'Copy the selected content to the clipboard.',
    userMsgAisearch: 'Search and analyze the following content:\n\n{text}',
    userMsgExplain: 'Explain the following content in 1-3 concise sentences without expanding.\n\n{text}\n\n---\nAfter answering, please provide 3 follow-up questions on a new line in the following format:\n---SUGGESTIONS---\nQuestion 1\nQuestion 2\nQuestion 3',
    userMsgTranslate: 'Translate the following content, output only the translation:\n\n{text}',
    userMsgSummary: 'Summarize the following content in 3-5 bullet points, one sentence per point.\n\n{text}\n\n---\nAfter answering, please provide 3 follow-up questions on a new line in the following format:\n---SUGGESTIONS---\nQuestion 1\nQuestion 2\nQuestion 3',
  },
});

// ==================== SVG 图标 ====================
const ICONS = {
  search: `<svg class="aih-ic" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>`,
  explain: `<svg class="aih-ic" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-7 7c0 2.4 1.2 4.5 3 5.7V17h8v-2.3c1.8-1.2 3-3.3 3-5.7a7 7 0 0 0-7-7Z"/></svg>`,
  translate: `<svg class="aih-ic" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>`,
  summary: `<svg class="aih-ic" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/><path d="M8 13h2"/><path d="M8 17h2"/><path d="M14 13h2"/><path d="M14 17h2"/></svg>`,
  copy: `<svg class="aih-ic" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`,
  close: `<svg class="aih-ic" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>`,
  sparkle: `<svg class="aih-ic" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/></svg>`,
  lock: `<svg class="aih-ic" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`,
  unlock: `<svg class="aih-ic" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>`,
  copyLarge: `<svg class="aih-ic" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`,
  grip: `<svg class="aih-ic aih-ic-solid" width="12" height="12" viewBox="0 0 24 24" fill="currentColor" stroke="none"><circle cx="8" cy="6" r="1.5"/><circle cx="16" cy="6" r="1.5"/><circle cx="8" cy="12" r="1.5"/><circle cx="16" cy="12" r="1.5"/><circle cx="8" cy="18" r="1.5"/><circle cx="16" cy="18" r="1.5"/></svg>`,
  send: `<svg class="aih-ic" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>`,
  more: `<svg class="aih-ic aih-ic-solid" width="15" height="15" viewBox="0 0 24 24" fill="currentColor" stroke="none"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>`,
  gear: `<svg class="aih-ic" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
  refresh: `<svg class="aih-ic" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>`,
  block: `<svg class="aih-ic" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>`,
  eyeOff: `<svg class="aih-ic" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`,
  check: `<svg class="aih-ic" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`,
  addToChat: `<svg class="aih-ic" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 20h16"/></svg>`
};

// ==================== DOM 元素 ====================
let toolbarEl = null;
let resultPanelEl = null;
let isToolbarVisible = false;
let isAskMode = false; // 问问AI 输入框模式
let askSavedSelectedText = ''; // 进入问问模式时保存的选中文本
let askSavedRange = null; // 进入问问模式时保存的选中范围
let askSavedLeft = ''; // 进入问问模式时保存的工具栏 left 值
let isResultVisible = false;
let isResultLocked = false;
let resultRawContent = '';     // 回答原始文本（不含追问）
let savedActionText = '';      // 触发工具操作时的选中文本（用于继续提问）
let lastActionType = '';       // 上次操作类型（用于重新生成）
let lastActionCustomPrompt = ''; // 上次操作的自定义系统提示词
let currentSelectedText = '';
let enableSelectionToolbar = true;
let selectionQueryEnabled = false; // 侧边栏「划词」总开关：开启时选中即自动引用，无需菜单入口
let blockedDomains = []; // 域名屏蔽列表
let toolbarTemporarilyHidden = false; // 临时隐藏（页面刷新后恢复）
let suppressNextClick = false;
let lastToolbarShowTime = 0; // 最后一次显示工具栏时间（IFRAME_CLICK_DISMISS 防误关窗口）
let toolbarInteracting = false; // 鼠标在工具栏/下拉浮层内按下的交互窗口期

// 交互锁复位：必须同时监听 mouseup 与 window blur——
// 用户在浮层内按下后在页面外释放（拖到别的窗口/切走/原生菜单）时 document 收不到 mouseup，
// 若无其它复位通道则锁永久为 true，工具栏粘死且后续动作作用在过期选区上。
// 监听器为模块级单例（注册幂等），不在 createToolbar/renderOverflowDropdown 内
// 逐个注册——否则语言切换重建时匿名监听器在 document 上线性累积且无法移除。
function resetToolbarInteracting() { toolbarInteracting = false; }
let interactingListenersBound = false;
// 复位监听随 content script 生命周期常驻（仅复位一个布尔，开销可忽略）：
// 语言切换/工具栏重建只 bind 一次，页外释放靠 blur 兜底，无需拆除通道。
function bindInteractingReset() {
  if (interactingListenersBound) return;
  document.addEventListener('mouseup', resetToolbarInteracting, true);
  window.addEventListener('blur', resetToolbarInteracting);
  interactingListenersBound = true;
}
let lastPanelPos = { x: 0, y: 0 };  // 保存面板位置，避免工具栏隐藏后无法获取
let pendingSelection = null;  // 鼠标拖动选中时暂存，抬起时再显示工具栏
let toolbarTools = null;  // 工具栏工具配置缓存
let toolbarMaxVisible = 5;  // 直接显示的工具数量（固定为5）
let toolbarIconOnly = false; // 图标精简模式
let includePageContext = false; // 划词动作是否结合网页上下文（默认关闭，保持现状）
let currentSelectionRange = null; // 当前选区的克隆 Range，用于动作触发时按需采集段落上下文
let currentSelectionContext = ''; // 来自子 frame 的选区上下文（子 frame 内 Range 无法跨帧复用）
let overflowDropdownEl = null;  // 溢出下拉菜单
let streamContent = '';       // 流式模式下累积的内容
let streamRenderPending = false; // 流式 Markdown 渲染的 rAF 节流标记
let streamRenderToken = 0;    // 渲染令牌：STREAM_DONE/新会话时递增，作废挂起的 rAF 渲染
let currentTokenUsage = null; // 当前结果面板的 Token 消耗数据（点击标签弹明细用）
let tokenPopupOpen = false;   // Token 明细弹窗是否打开
let shadowSelectionListeners = new Set(); // Shadow DOM 选择监听器集合
let shadowSelectionObserver = null;        // 维持 shadow root selectionchange 覆盖的 MutationObserver（仅在功能开启时创建）
let shadowRescanTimer = null;              // 合并高频 DOM 变更的重扫节流句柄
let toggleGeneration = 0;                   // 开关读取代号：使 loadToggleState 异步回写不覆盖更新的 onChanged 结果
let isTopFrame = window.top === window;   // 是否为顶层 frame

// frameset 页面：顶层有 frameset 元素，直接子 frame 成为工具栏宿主
if (!isTopFrame) {
  try {
    if (window.parent === window.top && window.top.document.querySelector('frameset')) {
      isTopFrame = true;
    }
  } catch {
    // 跨域无法访问 top.document，保持默认行为
  }
}
logger.debug('[SelectionToolbar] moduleload isTopFrame:', isTopFrame, 'top===window:', window.top === window, 'hasBody:', !!document.body, 'parent===top:', window.parent === window.top);

let lastSentIframeText = '';              // 防止iframe重复发送相同选区
let pendingIframeSelection = null;       // iframe中等待鼠标抬起的选区数据 { text, x, y }
let currentSelectionFromIframe = false;  // 当前工具条对应的选区是否来自子 frame

// 浮层专用挂载容器：挂到 documentElement（<body> 的父级），确保浮层节点绝不落入任何
// 可编辑子树——无论是 iframe 型富文本编辑器（其 designMode body 即编辑区，content script
// 因 all_frames + match_origin_as_fallback 会注入其中），还是顶层文档里的 contenteditable。
// 否则宿主保存时会连同工具条文字一起被序列化进正文（Jira 描述/备注污染 bug 的根因）。
// display:contents 不生成盒子，fixed/popover 子节点仍按视口定位并进入 top layer。
function getOverlayHost() {
  let host = document.getElementById('aih-overlay-host');
  if (!host) {
    host = document.createElement('div');
    host.id = 'aih-overlay-host';
    host.setAttribute('data-aih', '');
    host.setAttribute('contenteditable', 'false');
    host.style.display = 'contents';
    (document.documentElement || document.body).appendChild(host);
  }
  return host;
}

// 追加到专用 host 末尾，保留“移动到末尾=置顶”的原有 z-order 语义（frameset 无 body 亦可用）
function appendToDoc(el) {
  getOverlayHost().appendChild(el);
}

// ==================== 浮层 top layer 管理 ====================
// 同文档遮挡治理：宿主页面（如飞书）的超高 z-index / popover 悬浮条会压住我方浮层，
// z-index 已是 CSS 最大值无法再抬升；交互浮层统一经 Popover API 进入 top layer，
// 仍被遮挡时探测出遮挡源临时隐藏、我方全部收起后还原。
// 不支持 Popover API 的老 Chromium 回退为 body 挂载 + 内联 display（既有行为）。

/** 标记为我方浮层节点：遮挡探测据此豁免；contenteditable=false 向富文本声明非编辑区 */
function markAih(el) {
  el.setAttribute('data-aih', '');
  el.setAttribute('contenteditable', 'false');
}

function openFloat(el, displayValue) {
  if (!el) return;
  try { el.showPopover(); } catch { /* 不支持或状态异常，回退路径靠内联 display */ }
  el.style.display = displayValue;
}

function closeFloat(el) {
  if (!el) return;
  try { el.hidePopover(); } catch { /* 同上 */ }
  el.style.display = 'none';
}

/** 浮层是否处于打开状态（内联 display 为唯一事实源，popover 与之同步） */
function isFloatOpen(el) {
  return !!el && el.style.display !== '' && el.style.display !== 'none';
}

const hiddenOccluders = new Map(); // 被临时隐藏的遮挡源 → 原 inline display

function anyFloatOpen() {
  return isFloatOpen(toolbarEl) || isFloatOpen(overflowDropdownEl)
    || isFloatOpen(resultPanelEl) || tokenPopupOpen;
}

function restoreOccluders() {
  hiddenOccluders.forEach((prev, el) => {
    if (prev === null) el.style.removeProperty('display');
    else el.style.display = prev;
  });
  hiddenOccluders.clear();
}

/** 显示并定位完成后采样浮层矩形，命中非我方元素则临时隐藏 */
function probeFloatOcclusion(el) {
  if (!el || typeof el.getBoundingClientRect !== 'function' || !document.elementFromPoint) return;
  const rect = el.getBoundingClientRect();
  if (!(rect.width > 0) || !(rect.height > 0)) return;
  const xs = [rect.left + rect.width * 0.25, rect.left + rect.width / 2, rect.left + rect.width * 0.75];
  const ys = [rect.top + rect.height / 2, rect.bottom - 2];
  for (const px of xs) {
    for (const py of ys) {
      const hit = document.elementFromPoint(px, py);
      if (!hit || hit.closest('[data-aih]')) continue;
      if (hiddenOccluders.has(hit)) continue;
      hiddenOccluders.set(hit, hit.style.display);
      hit.style.display = 'none';
    }
  }
}

/** 浮层关闭后调用：我方浮层全部收起时还原被临时隐藏的遮挡源 */
function releaseOcclusionIfIdle() {
  if (hiddenOccluders.size && !anyFloatOpen()) restoreOccluders();
}

// 拖拽状态
let dragState = null;

// 通用拖拽实现
function makeDraggable(element, handleSelector) {
  const handle = handleSelector ? element.querySelector(handleSelector) : element;
  if (!handle) return;
  
  handle.style.cursor = 'grab';
  
  handle.addEventListener('mousedown', (e) => {
    // 不拦截按钮点击
    if (e.target.closest('[role="button"]')) return;
    // 右键不拖拽
    if (e.button !== 0) return;
    
    e.preventDefault();
    e.stopPropagation();
    
    const rect = element.getBoundingClientRect();
    dragState = {
      el: element,
      startX: e.clientX,
      startY: e.clientY,
      startLeft: rect.left,
      startTop: rect.top,
      pointerId: e.pointerId || 0
    };
    
    handle.style.cursor = 'grabbing';
    element.style.transition = 'none';
  });
}

// 全局拖拽事件
document.addEventListener('mousemove', (e) => {
  if (!dragState) return;
  
  const dx = e.clientX - dragState.startX;
  const dy = e.clientY - dragState.startY;
  
  let newLeft = dragState.startLeft + dx;
  let newTop = dragState.startTop + dy;
  
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const rect = dragState.el.getBoundingClientRect();
  
  newLeft = Math.max(0, Math.min(newLeft, viewportWidth - rect.width));
  newTop = Math.max(0, Math.min(newTop, viewportHeight - rect.height));
  
  dragState.el.style.left = newLeft + 'px';
  dragState.el.style.top = newTop + 'px';
});

document.addEventListener('mouseup', () => {
  if (!dragState) return;
  
  // 恢复 transition
  dragState.el.style.transition = '';
  
  // 恢复 cursor
  const handle = dragState.el.querySelector('.aih-result-header') || dragState.el;
  handle.style.cursor = 'grab';
  
  dragState = null;
});

// 检查扩展上下文是否还有效
export function isExtensionValid() {
  try {
    if (typeof chrome !== 'object' || !chrome) return false;
    if (typeof chrome.runtime !== 'object' || !chrome.runtime) return false;
    return !!chrome.runtime.id;
  } catch {
    return false;
  }
}

// ==================== 工具栏工具加载 ====================
const DEFAULT_TOOLS = [
  { id: 'ai-search',  name: t('optionsConst.aiSearch'), systemPrompt: t('selToolbar.sysPromptAisearch'), builtin: true, order: 0 },
  { id: 'explain',   name: t('optionsConst.explain'),   systemPrompt: t('selToolbar.sysPromptExplain'), builtin: true, order: 1 },
  { id: 'translate', name: t('optionsConst.translate'), systemPrompt: t('selToolbar.sysPromptTranslate'), builtin: true, order: 2 },
  { id: 'summary',   name: t('optionsConst.summary'),   systemPrompt: t('selToolbar.sysPromptSummary'), builtin: true, order: 3 },
  { id: 'copy',      name: t('optionsConst.copy'),      systemPrompt: t('selToolbar.sysPromptCopy'), builtin: true, order: 99 }
];

/** 为 DEFAULT_TOOLS 应用当前语言的名称（用于 fallback 场景） */
function applyI18nNames(tools) {
  return tools.map(tool => {
    const i18nName = getBuiltinToolName(tool.id);
    return i18nName ? { ...tool, name: i18nName } : tool;
  });
}

function loadToolbarTools() {
  return new Promise((resolve) => {
    if (!isExtensionValid()) {
      toolbarTools = applyI18nNames([...DEFAULT_TOOLS]);
      resolve(toolbarTools);
      return;
    }
    if (toolbarTools) {
      resolve(toolbarTools);
      return;
    }
    try {
      chrome.storage.local.get(['toolbarTools', 'toolbarIconOnly'], (result) => {
        const rawTools = (result.toolbarTools && result.toolbarTools.length > 0) 
          ? result.toolbarTools 
          : DEFAULT_TOOLS;
        const defaultMap = new Map(DEFAULT_TOOLS.map(t => [t.id, t]));
        toolbarTools = rawTools.map(tool => {
          if (tool.builtin && defaultMap.has(tool.id)) {
            const i18nName = getBuiltinToolName(tool.id);
            return { ...tool, systemPrompt: defaultMap.get(tool.id).systemPrompt, name: i18nName || tool.name };
          }
          return tool;
        });
        toolbarIconOnly = result.toolbarIconOnly || false;
        resolve(toolbarTools);
      });
    } catch {
      toolbarTools = applyI18nNames([...DEFAULT_TOOLS]);
      resolve(toolbarTools);
    }
  });
}

function refreshToolbarCache() {
  toolbarTools = null;
  toolbarIconOnly = false;
  loadToolbarTools();
}

function getToolIcon(toolId) {
  const iconMap = {
    'ai-search': ICONS.search,
    'explain': ICONS.explain,
    'translate': ICONS.translate,
    'summary': ICONS.summary,
    'copy': ICONS.copy,
  };
  return iconMap[toolId] || ICONS.sparkle;
}

function createOverflowDropdown() {
  if (overflowDropdownEl) return;
  
  overflowDropdownEl = document.createElement('div');
  overflowDropdownEl.id = 'aih-overflow-dropdown';
  overflowDropdownEl.className = 'aih-overflow-dropdown';
  overflowDropdownEl.setAttribute('popover', 'manual');
  markAih(overflowDropdownEl);
  overflowDropdownEl.style.display = 'none';
  appendToDoc(overflowDropdownEl);
  
  document.addEventListener('click', (e) => {
    if (overflowDropdownEl && isFloatOpen(overflowDropdownEl)) {
      if (!overflowDropdownEl.contains(e.target) && !e.target.closest('.aih-tb-btn-overflow')) {
        closeFloat(overflowDropdownEl);
        releaseOcclusionIfIdle();
      }
    }
  });
}

function renderOverflowDropdown(overflowTools) {
  if (!overflowDropdownEl) createOverflowDropdown();
  
  let itemsHtml = overflowTools.map(tool => {
    const icon = getToolIcon(tool.id);
    const displayName = tool.builtin ? (getBuiltinToolName(tool.id) || tool.name) : tool.name;
    // 工具名/ID 来自用户配置，拼入 HTML 前先转义
    const safeName = escapeHtml(String(displayName ?? ''));
    const safeId = escapeHtml(String(tool.id ?? ''));
    return `<div class="aih-dropdown-item" role="button" tabindex="0" data-action="${safeId}">
      <span class="aih-tb-icon">${icon}</span>${safeName}
    </div>`;
  }).join('');
  
  itemsHtml += `<div class="aih-dropdown-divider"></div>`;
  itemsHtml += `<div class="aih-dropdown-item aih-dropdown-settings" role="button" tabindex="0" title="${t('selToolbar.settingsTitle')}">
    <span class="aih-tb-icon">${ICONS.gear}</span>${t('selToolbar.settings')}
  </div>`;

  // 「添加到对话」：归入下方设置区块（与上方直接触发指令的 AI 操作区隔）；
  // 仅当侧边栏「划词」总开关关闭时展示（开启时选中已自动引用到输入框）
  itemsHtml += `<div class="aih-dropdown-item aih-dropdown-add-to-conversation" role="button" tabindex="0"${selectionQueryEnabled ? ' style="display:none"' : ''}>
    <span class="aih-tb-icon">${ICONS.addToChat}</span>${t('selToolbar.addToConversation')}
  </div>`;
  
  // 配置项：是否结合网页上下文（跟随「设置」，勾选态即时切换，不关闭菜单）
  itemsHtml += `<div class="aih-dropdown-item aih-dropdown-context" role="button" tabindex="0" title="${t('selToolbar.contextAwareTitle')}" aria-pressed="${includePageContext ? 'true' : 'false'}">
    <span class="aih-tb-icon aih-context-check">${includePageContext ? ICONS.check : ''}</span>${t('selToolbar.contextAware')}
  </div>`;
  
  itemsHtml += `<div class="aih-dropdown-item aih-dropdown-hide" role="button" tabindex="0" title="${t('selToolbar.disableTemporarilyTitle')}">
    <span class="aih-tb-icon">${ICONS.eyeOff}</span>${t('selToolbar.disableTemporarily')}
  </div>`;
  itemsHtml += `<div class="aih-dropdown-item aih-dropdown-block" role="button" tabindex="0" title="${t('selToolbar.disableOnSiteTitle')}">
    <span class="aih-tb-icon">${ICONS.block}</span>${t('selToolbar.disableOnSite')}
  </div>`;
  
  overflowDropdownEl.innerHTML = itemsHtml;
  
  overflowDropdownEl._clickHandler = (e) => {
    if (e.target.closest('.aih-dropdown-add-to-conversation')) {
      e.stopPropagation();
      e.preventDefault();
      closeFloat(overflowDropdownEl);
      releaseOcclusionIfIdle();
      sendSelectionToConversation(currentSelectedText);
      return;
    }

    if (e.target.closest('.aih-dropdown-settings')) {
      e.stopPropagation();
      closeFloat(overflowDropdownEl);
      releaseOcclusionIfIdle();
      try {
        chrome.runtime.sendMessage({ type: 'OPEN_OPTIONS_PAGE', hash: 'toolbar' }).catch(() => {});
      } catch {
        // 扩展上下文失效时静默忽略
      }
      return;
    }
    
    if (e.target.closest('.aih-dropdown-block')) {
      e.stopPropagation();
      e.preventDefault();
      closeFloat(overflowDropdownEl);
      releaseOcclusionIfIdle();
      blockCurrentDomain();
      return;
    }
    
    if (e.target.closest('.aih-dropdown-hide')) {
      e.stopPropagation();
      e.preventDefault();
      closeFloat(overflowDropdownEl);
      releaseOcclusionIfIdle();
      toolbarTemporarilyHidden = true;
      hideToolbar();
      hideResultPanel();
      currentSelectedText = '';
      currentSelectionRange = null;
      currentSelectionContext = '';
      return;
    }
    
    if (e.target.closest('.aih-dropdown-context')) {
      e.stopPropagation();
      e.preventDefault();
      toggleIncludePageContext();
      return;
    }
    
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    e.stopPropagation();
    closeFloat(overflowDropdownEl);
    releaseOcclusionIfIdle();
    handleAction(btn.dataset.action, currentSelectedText);
  };
  overflowDropdownEl.addEventListener('click', overflowDropdownEl._clickHandler);
  
  // 键盘支持：Enter/Space 触发点击
  overflowDropdownEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      const target = e.target.closest('[role="button"]');
      if (target) {
        e.preventDefault();
        target.click();
      }
    }
  });
  
  // 富文本宿主页面（如飞书文档）在 mousedown 阶段会清除页面选区触发 selectionchange，
  // 若不加保护会在 click 派发前就把工具栏隐藏，导致按钮点不了；与工具栏同策略保护
  overflowDropdownEl.addEventListener('mousedown', () => { toolbarInteracting = true; });
}

/** 同步「结合网页上下文」菜单项的勾选态 */
function updateContextMenuCheck() {
  if (!overflowDropdownEl) return;
  const item = overflowDropdownEl.querySelector('.aih-dropdown-context');
  if (!item) return;
  item.setAttribute('aria-pressed', includePageContext ? 'true' : 'false');
  const icon = item.querySelector('.aih-context-check');
  if (icon) icon.innerHTML = includePageContext ? ICONS.check : '';
}

/** 同步「添加到对话」菜单项显隐：划词总开关开启时隐藏（选中已自动引用到输入框） */
function updateAddToConversationMenuVisibility() {
  if (!overflowDropdownEl) return;
  const item = overflowDropdownEl.querySelector('.aih-dropdown-add-to-conversation');
  if (item) item.style.display = selectionQueryEnabled ? 'none' : '';
}

/** 通知子 frame 用当前选区重新采集上下文（开关开启后立即生效，含嵌套 iframe） */
function refreshIframeSelectionContext() {
  // 携带开关状态：子 frame 的 storage.onChanged 可能晚于本消息到达
  const msg = { type: 'IFRAME_CONTEXT_REFRESH', enabled: true };
  try {
    for (let i = 0; i < window.frames.length; i++) {
      window.frames[i].postMessage(msg, '*');
    }
  } catch {
    // 跨域 frame 访问失败时忽略
  }
}

/** 切换「结合网页上下文」开关并持久化（菜单保持打开） */
function toggleIncludePageContext() {
  includePageContext = !includePageContext;
  if (includePageContext) {
    // 仅当当前工具条对应 iframe 选区时才需要子 frame 补采，避免唤醒其他 frame 的残留选区
    if (currentSelectionFromIframe) refreshIframeSelectionContext();
  } else {
    currentSelectionContext = '';
  }
  try {
    chrome.storage.local.set({ selectionToolbarIncludeContext: includePageContext }).catch(() => {});
  } catch {
    // 扩展上下文失效时静默忽略
  }
  updateContextMenuCheck();
}

// ==================== 工具栏创建 ====================
async function createToolbar() {
  if (toolbarEl) return;
  
  await loadToolbarTools();
  // AI搜索固定在最前，复制固定在最后，均不参与排序
  const tools = [...toolbarTools].sort((a, b) => a.order - b.order);
  const aiSearchTool = tools.find(t => t.id === 'ai-search');
  const configurableTools = tools.filter(t => t.id !== 'ai-search' && t.id !== 'copy');
  const visibleTools = configurableTools.slice(0, toolbarMaxVisible - 1); // 留一位给AI搜索
  const overflowTools = configurableTools.slice(toolbarMaxVisible - 1);
  
  toolbarEl = document.createElement('div');
  toolbarEl.id = 'aih-selection-toolbar';
  toolbarEl.setAttribute('popover', 'manual');
  markAih(toolbarEl);
  
  let buttonsHtml = `<span class="aih-tb-buttons">`;
  buttonsHtml += `<span class="aih-tb-grip" title="${t('selToolbar.dragToMove')}">${ICONS.grip}</span>`;
  
  const iconMode = toolbarIconOnly; // 图标精简模式：仅显示图标
  
  // AI搜索固定在第一个，始终显示
  if (aiSearchTool) {
    buttonsHtml += `<div class="aih-tb-btn primary" role="button" tabindex="0" data-action="ai-search" title="${t('optionsConst.aiSearch')}">
      <span class="aih-tb-icon">${ICONS.search}</span>${iconMode ? '' : t('optionsConst.aiSearch')}
    </div>`;
  }
  
  visibleTools.forEach((tool) => {
    const icon = getToolIcon(tool.id);
    const displayName = tool.builtin ? (getBuiltinToolName(tool.id) || tool.name) : tool.name;
    // 工具名/ID 来自用户配置，拼入 HTML 前先转义
    const safeName = escapeHtml(String(displayName ?? ''));
    const safeId = escapeHtml(String(tool.id ?? ''));
    buttonsHtml += `<div class="aih-tb-btn" role="button" tabindex="0" data-action="${safeId}" title="${safeName}">
      <span class="aih-tb-icon">${icon}</span>${iconMode ? '' : safeName}
    </div>`;
  });
  
  // "更多"按钮始终显示，提供溢出工具 + 设置/屏蔽入口
  buttonsHtml += `<div class="aih-tb-btn aih-tb-btn-overflow" role="button" tabindex="0" title="${t('selToolbar.moreTools')}">
    <span class="aih-tb-icon">${ICONS.more}</span>
  </div>`;
  renderOverflowDropdown(overflowTools);
  
  // 复制按钮固定在最后
  buttonsHtml += `<div class="aih-tb-btn" role="button" tabindex="0" data-action="copy" title="${t('selToolbar.copySelectedTitle')}">
    <span class="aih-tb-icon">${ICONS.copy}</span>${iconMode ? '' : t('optionsConst.copy')}
  </div>`;
  buttonsHtml += `</span>`; // close .aih-tb-buttons

  // 问问AI 输入框（紧凑内联形态）
  buttonsHtml += `<span class="aih-tb-ask-wrap">
    <input type="text" class="aih-tb-ask-input" placeholder="${t('selToolbar.askPlaceholder')}" />
    <div class="aih-tb-btn aih-tb-ask-send" role="button" tabindex="0" title="${t('selToolbar.sendTitle')}">
      <span class="aih-tb-icon">${ICONS.send}</span>
    </div>
  </span>`;
  
  toolbarEl.innerHTML = buttonsHtml;
  
  toolbarEl.addEventListener('click', (e) => {
    if (e.target.closest('.aih-tb-btn-overflow')) {
      e.stopPropagation();
      const btn = e.target.closest('.aih-tb-btn-overflow');
      const rect = btn.getBoundingClientRect();
      if (overflowDropdownEl) {
        if (isFloatOpen(overflowDropdownEl)) {
          closeFloat(overflowDropdownEl);
          releaseOcclusionIfIdle();
        } else {
          openFloat(overflowDropdownEl, 'block');
          overflowDropdownEl.style.top = (rect.bottom + 4) + 'px';
          overflowDropdownEl.style.left = (rect.right - 160) + 'px';
          requestAnimationFrame(() => probeFloatOcclusion(overflowDropdownEl));
        }
      }
      return;
    }
    
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    e.stopPropagation();
    
    const action = btn.dataset.action;
    handleAction(action, currentSelectedText);
  });
  
  // 键盘支持：Enter/Space 触发点击
  toolbarEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      const target = e.target.closest('[role="button"]');
      if (target && !target.classList.contains('aih-tb-ask-send')) {
        e.preventDefault();
        target.click();
      }
    }
  });
  
  // 交互窗口期标记：鼠标在工具栏内按下期间，宿主页面清选区触发的
  // selectionchange 不得隐藏工具栏（飞书等富文本编辑器在 mousedown 时就清选区）；
  // 复位监听为模块级单例（mouseup + window blur），重复 init 不累积监听器
  toolbarEl.addEventListener('mousedown', () => { toolbarInteracting = true; });
  bindInteractingReset();
  
  appendToDoc(toolbarEl);
  
  // 问问AI 输入框事件
  const askInput = toolbarEl.querySelector('.aih-tb-ask-input');
  const askSend = toolbarEl.querySelector('.aih-tb-ask-send');
  const buttonsWrap = toolbarEl.querySelector('.aih-tb-buttons');
  
  const doSend = () => {
    const val = askInput.value.trim();
    if (val) {
      const savedText = askSavedSelectedText; // 先保存，exitAskMode 会清空
      exitAskMode();
      askInput.value = '';
      sendToSidePanelInputWithContext(val, savedText);
      hideToolbar();
    }
  };
  
  const enterAskMode = () => {
    if (isAskMode) return;
    isAskMode = true;
    // 保存当前选中的文本和范围
    askSavedSelectedText = currentSelectedText || '';
    const selection = window.getSelection();
    if (selection.rangeCount > 0) {
      askSavedRange = selection.getRangeAt(0).cloneRange();
    }
    // 保存展开前右侧边缘位置，展开后使用 width 直接限制为 360px
    const oldRight = toolbarEl.getBoundingClientRect().right;
    askSavedLeft = toolbarEl.style.left;
    toolbarEl.classList.add('aih-ask-mode');
    toolbarEl.style.width = '360px';
    // 调整 left 使右侧位置保持不变
    const newLeft = Math.max(8, oldRight - 360);
    toolbarEl.style.left = newLeft + 'px';
    
    // 恢复选中高亮，并聚焦输入框（双重 rAF 确保 DOM 更新完成）
    requestAnimationFrame(() => {
      if (askSavedRange) {
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(askSavedRange);
      }
      requestAnimationFrame(() => {
        askInput.focus();
      });
    });
  };
  
  const exitAskMode = () => {
    if (!isAskMode) return;
    isAskMode = false;
    askSavedSelectedText = '';
    askSavedRange = null;
    toolbarEl.classList.remove('aih-ask-mode');
    toolbarEl.style.width = '';
    // 恢复原始 left 位置
    if (askSavedLeft) {
      toolbarEl.style.left = askSavedLeft;
      askSavedLeft = '';
    }
  };
  
  askInput.addEventListener('focus', () => {
    // 如果还没展开（mousedown 没来得及处理），补调
    if (!isAskMode) enterAskMode();
  });
  
  // mousedown 提前展开工具栏，阻止原生聚焦避免 DOM 变化时失焦
  askInput.addEventListener('mousedown', (e) => {
    if (!isAskMode) {
      e.preventDefault(); // 阻止原生 focus
      enterAskMode();
    }
  });
  
  askInput.addEventListener('blur', () => {
    // 延迟检查，以便点击发送按钮时能触发 doSend
    setTimeout(() => {
      if (isAskMode && !toolbarEl.contains(document.activeElement)) {
        exitAskMode();
        hideToolbar();
      }
    }, 150);
  });
  
  askInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      exitAskMode();
      askInput.blur();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      doSend();
    }
  });
  
  askSend.addEventListener('mousedown', (e) => {
    e.preventDefault(); // 防止 blur 先触发
    e.stopPropagation();
    doSend();
  });
  
  makeDraggable(toolbarEl, '.aih-tb-grip');
}

// ==================== 结果面板 ====================
function createResultPanel() {
  if (resultPanelEl) return;
  
  resultPanelEl = document.createElement('div');
  resultPanelEl.id = 'aih-selection-result';
  resultPanelEl.setAttribute('popover', 'manual');
  markAih(resultPanelEl);
  resultPanelEl.innerHTML = `
    <div class="aih-result-header">
      <span>${ICONS.sparkle} ${t('selToolbar.aiAnswer')}</span>
      <div class="aih-result-header-actions">
        <div class="aih-result-lock" role="button" tabindex="0" title="${t('selToolbar.lockWindow')}">${ICONS.unlock}</div>
        <div class="aih-result-close" role="button" tabindex="0" title="${t('selToolbar.close')}">${ICONS.close}</div>
      </div>
    </div>
    <div class="aih-result-scroll">
      <div class="aih-result-body"></div>
      <div class="aih-result-footer">
        <div class="aih-result-footer-btn" role="button" tabindex="0" data-action="copy-result" title="${t('selToolbar.copyRichTitle')}">
          <span class="aih-tb-icon">${ICONS.copyLarge}</span>${t('selToolbar.copyAll')}
        </div>
        <div class="aih-result-footer-btn" role="button" tabindex="0" data-action="regenerate-result" title="${t('selToolbar.regenerate')}">
          <span class="aih-tb-icon">${ICONS.refresh}</span>${t('selToolbar.regenerate')}
        </div>
        <div class="aih-result-token" style="display:none;"></div>
      </div>
      <div class="aih-result-suggestions" style="display:none;">
        <div class="aih-suggestions-label">${t('selToolbar.suggestedFollowups')}</div>
        <div class="aih-suggestions-list"></div>
      </div>
    </div>
    <div class="aih-result-followup">
      <span class="aih-followup-wrap">
        <input type="text" class="aih-followup-input" placeholder="${t('selToolbar.followupPlaceholder')}" />
        <div class="aih-followup-send" role="button" tabindex="0" title="${t('selToolbar.sendToSidebar')}">${ICONS.send}</div>
      </span>
    </div>
  `;
  
  resultPanelEl.querySelector('.aih-result-close').addEventListener('click', (e) => {
    e.stopPropagation();
    hideResultPanel();
  });
  
  resultPanelEl.querySelector('.aih-result-lock').addEventListener('click', (e) => {
    e.stopPropagation();
    toggleResultLock();
  });
  
  resultPanelEl.querySelector('.aih-result-footer').addEventListener('click', (e) => {
    e.stopPropagation();
    const tokenEl = e.target.closest('.aih-result-token');
    if (tokenEl) {
      // 点击 Token 标签：开关消耗明细弹窗（与侧边栏 token 标签交互一致）
      showTokenUsagePopup(tokenEl);
      return;
    }
    const action = e.target.closest('[data-action]')?.dataset?.action;
    if (action === 'regenerate-result') {
      if (!lastActionType || !savedActionText) return;
      sendToAI(lastActionType, savedActionText, lastActionCustomPrompt,
        lastActionType === 'ai-search' ? null : buildPageContextPayload(savedActionText));
    } else if (action === 'copy-result') {
      // Ctrl/⌘ + 单击：复制富文本；普通单击：复制 Markdown 原文
      if (e.ctrlKey || e.metaKey) {
        copyResultRichContent();
      } else {
        copyResultContent();
      }
    }
  });
  
  // 追问输入框事件
  const followupInput = resultPanelEl.querySelector('.aih-followup-input');
  const followupSend = resultPanelEl.querySelector('.aih-followup-send');
  
  followupSend.addEventListener('click', (e) => {
    e.stopPropagation();
    const text = followupInput.value.trim();
    if (text) {
      sendToSidePanelInput(text);
      followupInput.value = '';
    }
  });
  
  followupInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const text = followupInput.value.trim();
      if (text) {
        sendToSidePanelInput(text);
        followupInput.value = '';
      }
    }
  });
  
  // 推荐追问点击事件（委托在 suggestions-list 上）
  resultPanelEl.querySelector('.aih-suggestions-list').addEventListener('click', (e) => {
    const chip = e.target.closest('.aih-suggestion-chip');
    if (!chip) return;
    e.stopPropagation();
    const question = chip.dataset.question;
    if (question) {
      sendToSidePanelInput(question);
    }
  });
  
  // 键盘支持：Enter/Space 触发点击
  resultPanelEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      const target = e.target.closest('[role="button"]');
      if (target) {
        e.preventDefault();
        target.click();
      }
    }
  });
  
  appendToDoc(resultPanelEl);
  
  // 结果面板通过标题栏拖拽
  makeDraggable(resultPanelEl, '.aih-result-header');
}

function showResultPanel(x, y, content, suggestions = []) {
  if (!resultPanelEl) return;
  
  // 流式 → 最终渲染：面板已在显示中，原地更新内容，
  // 不再移出屏外测量重定位，避免面板消失又重现的闪烁
  const alreadyVisible = isResultVisible && resultPanelEl.style.display !== 'none';
  
  const body = resultPanelEl.querySelector('.aih-result-body');
  
  // 保持滚动行为：用户未手动上滚时，吸底展示最新内容
  const scrollEl = resultPanelEl.querySelector('.aih-result-scroll');
  const stickBottom = !scrollEl || scrollEl.scrollTop + scrollEl.clientHeight >= scrollEl.scrollHeight - 24;
  // 写入前再次清洗并以 DOM 片段挂载，避免动态字符串进入 innerHTML
  body.replaceChildren(DOMPurify.sanitize(content, {
    ...RESULT_HTML_SANITIZE_CONFIG,
    RETURN_DOM_FRAGMENT: true
  }));
  if (stickBottom && scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight;
  
  // 渲染推荐追问
  const suggestionsEl = resultPanelEl.querySelector('.aih-result-suggestions');
  const suggestionsList = resultPanelEl.querySelector('.aih-suggestions-list');
  if (suggestions.length > 0 && suggestionsEl && suggestionsList) {
    suggestionsList.innerHTML = suggestions.map(s => 
      `<div class="aih-suggestion-chip" role="button" tabindex="0" data-question="${escapeHtml(s)}">${escapeHtml(s)}</div>`
    ).join('');
    suggestionsEl.style.display = 'block';
  } else if (suggestionsEl) {
    suggestionsEl.style.display = 'none';
  }
  
  // 已显示时保留当前位置（含用户拖拽后的位置），跳过重新定位
  if (alreadyVisible) return;
  
  // 确保面板始终在 body 最末尾，处于最顶层
  appendToDoc(resultPanelEl);
  
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  
  openFloat(resultPanelEl, 'flex');
  resultPanelEl.style.left = '-9999px';
  resultPanelEl.style.top = '-9999px';
  
  requestAnimationFrame(() => {
    const rect = resultPanelEl.getBoundingClientRect();
    const panelWidth = rect.width || 420;
    const panelHeight = Math.min(rect.height || 200, 520);

    let left = x - panelWidth / 2;
    if (left < 8) left = 8;
    if (left + panelWidth > viewportWidth - 8) left = viewportWidth - panelWidth - 8;
    
    let top = y - panelHeight - 8;
    if (top < 8) {
      top = y + 8;
    }
    
    resultPanelEl.style.left = left + 'px';
    resultPanelEl.style.top = top + 'px';
    resultPanelEl.style.maxHeight = Math.min(520, viewportHeight - top - 16) + 'px';
    
    isResultVisible = true;
    
    // 再次确保在最顶层（防止 requestAnimationFrame 期间有其他元素插入）
    appendToDoc(resultPanelEl);
  });
}

function showResultLoading(x, y) {
  if (!resultPanelEl) return;
  
  // 保存面板位置，后续显示结果时复用
  lastPanelPos = { x, y };
  
  // 重置锁定状态
  isResultLocked = false;
  updateLockButton();
  
  // 隐藏推荐追问区域
  const suggestionsEl = resultPanelEl.querySelector('.aih-result-suggestions');
  if (suggestionsEl) suggestionsEl.style.display = 'none';
  
  // 清空追问输入框
  const followupInput = resultPanelEl.querySelector('.aih-followup-input');
  if (followupInput) followupInput.value = '';
  
  // 隐藏上一次的 Token 消耗
  updateResultTokenUsage(null);
  removeTokenUsagePopup();
  
  // 确保面板始终在 body 最末尾，处于最顶层
  appendToDoc(resultPanelEl);
  
  openFloat(resultPanelEl, 'flex');
  
  const body = resultPanelEl.querySelector('.aih-result-body');
  body.innerHTML = `<div class="aih-result-loading"><div class="aih-spinner"></div>${t('selToolbar.aiThinking')}</div>`;
  
  positionPanel(resultPanelEl, x, y);
  isResultVisible = true;
  
  hideToolbar();
}

function showResultError(x, y, errorMsg) {
  if (!resultPanelEl) return;
  
  // 重置锁定状态
  isResultLocked = false;
  resultRawContent = '';
  updateResultTokenUsage(null);
  updateLockButton();
  
  // 确保面板始终在 body 最末尾，处于最顶层
  appendToDoc(resultPanelEl);
  
  openFloat(resultPanelEl, 'flex');
  
  const body = resultPanelEl.querySelector('.aih-result-body');
  body.innerHTML = `<div class="aih-result-error">${t('selToolbar.requestFailed', { msg: escapeHtml(errorMsg) })}</div>`;
  
  positionPanel(resultPanelEl, x, y);
  isResultVisible = true;
}

function positionPanel(panel, x, y) {
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  
  panel.style.left = '-9999px';
  panel.style.top = '-9999px';
  
  requestAnimationFrame(() => {
    const rect = panel.getBoundingClientRect();
    const panelWidth = rect.width || 420;
    const panelHeight = Math.min(rect.height || 200, 520);
    
    let left = x - panelWidth / 2;
    if (left < 8) left = 8;
    if (left + panelWidth > viewportWidth - 8) left = viewportWidth - panelWidth - 8;
    
    let top = y - panelHeight - 8;
    if (top < 8) {
      top = y + 8;
    }
    
    panel.style.left = left + 'px';
    panel.style.top = top + 'px';
    panel.style.maxHeight = Math.min(520, viewportHeight - top - 16) + 'px';
    
    // 再次确保在最顶层（防止 requestAnimationFrame 期间有其他元素插入）
    appendToDoc(panel);
    probeFloatOcclusion(panel);
  });
}

function hideResultPanel() {
  if (!resultPanelEl) return;
  closeFloat(resultPanelEl);
  releaseOcclusionIfIdle();
  isResultVisible = false;
  isResultLocked = false;
  resultRawContent = '';
  removeTokenUsagePopup();
  updateLockButton();
}

function toggleResultLock() {
  isResultLocked = !isResultLocked;
  updateLockButton();
}

function updateLockButton() {
  if (!resultPanelEl) return;
  const lockBtn = resultPanelEl.querySelector('.aih-result-lock');
  if (!lockBtn) return;
  if (isResultLocked) {
    lockBtn.innerHTML = ICONS.lock;
    lockBtn.classList.add('locked');
    lockBtn.title = t('selToolbar.unlockWindow');
  } else {
    lockBtn.innerHTML = ICONS.unlock;
    lockBtn.classList.remove('locked');
    lockBtn.title = t('selToolbar.lockWindow');
  }
}

function sendToSidePanelInput(text) {
  if (!text || !isExtensionValid()) return;
  
  const selText = currentSelectedText || savedActionText || '';
  // 原始消息可同时到 Side Panel，background 也会转发；两处必须凭同一 ID 去重。
  const requestId = `direct_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
  try {
    chrome.runtime.sendMessage({
      type: 'DIRECT_SEND',
      text: text,
      selectedText: selText,
      requestId: requestId
    }).catch(err => {
      logger.error('[SelectionToolbar] sendfollow-up tosidebar failed:', err);
    });
  } catch {
    // 扩展上下文失效时静默忽略
  }
}

// 「添加到对话」：把选中内容挂到侧边栏输入框上方做引用效果，不发送
function sendSelectionToConversation(text) {
  if (!text || !isExtensionValid()) return;
  try {
    chrome.runtime.sendMessage({ type: 'ADD_SELECTION_TO_CONVERSATION', text }).catch(err => {
      logger.error('[SelectionToolbar] add to conversation failed:', err);
    });
  } catch {
    // 扩展上下文失效时静默忽略
  }
  // 收口工具栏与选区状态，避免残留触发重复交互
  hideToolbar();
  window.getSelection()?.removeAllRanges();
  currentSelectedText = '';
  currentSelectionRange = null;
  currentSelectionContext = '';
  currentSelectionFromIframe = false;
}

function sendToSidePanelInputWithContext(text, selectedText) {
  if (!text || !isExtensionValid()) return;
  
  const requestId = `direct_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
  try {
    chrome.runtime.sendMessage({
      type: 'DIRECT_SEND',
      text: text,
      selectedText: selectedText || '',
      requestId: requestId
    }).catch(err => {
      logger.error('[SelectionToolbar] send to sidesidebar failed:', err);
    });
  } catch {
    // 扩展上下文失效时静默忽略
  }
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// ==================== 不可信内容清洗 ====================
// AI 响应属于外部数据（并非扩展代码），渲染为 HTML 前必须清洗，
// 保证远程返回的内容只能作为普通标记展示，不能引入脚本或事件处理器。
const RESULT_HTML_SANITIZE_CONFIG = {
  FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'link', 'meta', 'base'],
  FORBID_ATTR: [
    'onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur',
    'onchange', 'oninput', 'onkeydown', 'onkeyup', 'onkeypress'
  ],
  ADD_ATTR: ['target']
};

/** 将 Markdown 渲染为经过清洗的安全 HTML */
function renderMarkdownToSafeHtml(text) {
  const html = typeof marked !== 'undefined'
    ? marked.parse(text)
    : escapeHtml(text).replace(/\n/g, '<br>');
  return DOMPurify.sanitize(html, RESULT_HTML_SANITIZE_CONFIG);
}

/** 将 Markdown 渲染为安全 DOM 片段（直接挂载，避免动态字符串进入 innerHTML） */
function renderMarkdownToSafeFragment(text) {
  const html = typeof marked !== 'undefined'
    ? marked.parse(text)
    : escapeHtml(text).replace(/\n/g, '<br>');
  return DOMPurify.sanitize(html, {
    ...RESULT_HTML_SANITIZE_CONFIG,
    RETURN_DOM_FRAGMENT: true
  });
}

// ==================== 流式 Markdown 实时渲染 ====================
/** rAF 节流：每帧最多渲染一次，避免高频 chunk 造成重复解析 */
function scheduleStreamRender() {
  if (streamRenderPending) return;
  streamRenderPending = true;
  const token = streamRenderToken;
  requestAnimationFrame(() => {
    streamRenderPending = false;
    // 令牌已变（流已结束或新会话开始），丢弃本次挂起的渲染，避免覆盖最终结果
    if (token !== streamRenderToken) return;
    renderStreamContent();
  });
}

/** 将累积的流式内容实时渲染为 Markdown */
function renderStreamContent() {
  if (!resultPanelEl || !isResultVisible) return;
  if (!streamContent) return;
  const body = resultPanelEl.querySelector('.aih-result-body');
  if (!body) return;

  // 流式期间剥离 ---SUGGESTIONS--- 之后的内容，避免追问建议提前闪现
  let text = streamContent;
  const suggestIdx = text.indexOf('---SUGGESTIONS---');
  if (suggestIdx !== -1) text = text.substring(0, suggestIdx);

  // 用户未手动上滚时，渲染后自动吸底展示最新内容
  const scrollEl = resultPanelEl.querySelector('.aih-result-scroll');
  const stickBottom = !scrollEl || scrollEl.scrollTop + scrollEl.clientHeight >= scrollEl.scrollHeight - 24;
  const wrapper = document.createElement('div');
  wrapper.className = 'aih-result-content-stream';
  wrapper.appendChild(renderStreamFragment(text));
  body.replaceChildren(wrapper);
  if (stickBottom && scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight;
}

/** 流式 Markdown 渲染：未闭合的代码围栏临时补全，避免流式中途内容错乱 */
function renderStreamFragment(text) {
  if (typeof marked === 'undefined') {
    return renderMarkdownToSafeFragment(text);
  }
  const fenceCount = (text.match(/```/g) || []).length;
  const normalized = fenceCount % 2 === 1 ? text + '\n```' : text;
  return renderMarkdownToSafeFragment(normalized);
}

// ==================== Token 消耗展示 ====================
/** Token 数量紧凑格式化（与侧边栏 formatTokenCount 一致）：1200 → "1.2K" */
function formatTokenCount(n) {
  if (!n || n <= 0) return '0';
  if (n < 1000) return String(n);
  if (n < 10000) return (Math.round(n / 100) / 10) + 'K';
  if (n < 1000000) return Math.round(n / 1000) + 'K';
  return (Math.round(n / 100000) / 10) + 'M';
}

/** 在结果面板底部工具栏展示本次大模型调用的 Token 消耗，无数据时隐藏 */
function updateResultTokenUsage(usage) {
  if (!resultPanelEl) return;
  currentTokenUsage = usage || null;
  const tokenEl = resultPanelEl.querySelector('.aih-result-token');
  if (!tokenEl) return;
  const total = usage && (usage.total_tokens || ((usage.prompt_tokens || 0) + (usage.completion_tokens || 0)));
  if (!total) {
    tokenEl.style.display = 'none';
    tokenEl.textContent = '';
    tokenEl.removeAttribute('title');
    return;
  }
  tokenEl.innerHTML = `<span class="aih-token-dot">⬤</span>${formatTokenCount(total)} tokens`;
  tokenEl.title = t('selToolbar.tokenUsageTitle', {
    input: formatTokenCount(usage.prompt_tokens || 0),
    output: formatTokenCount(usage.completion_tokens || 0)
  });
  tokenEl.style.display = 'inline-flex';
}

/** Token 数量完整显示（千位分隔，弹窗明细用） */
function formatTokenFull(n) {
  if (!n && n !== 0) return '0';
  return Number(n).toLocaleString('en-US');
}

/** 关闭 Token 明细弹窗 */
function removeTokenUsagePopup() {
  const existing = document.querySelector('.aih-token-popup');
  if (existing) {
    closeFloat(existing);
    existing.remove();
  }
  tokenPopupOpen = false;
  releaseOcclusionIfIdle();
}

/** 点击 Token 标签开关消耗明细弹窗（视觉与交互对齐侧边栏 showTokenPopup） */
function showTokenUsagePopup(anchorEl) {
  const usage = currentTokenUsage;
  if (!usage) return;
  const total = usage.total_tokens || ((usage.prompt_tokens || 0) + (usage.completion_tokens || 0));
  if (!total) return;

  // 已打开则关闭（同一锚点再次点击即收起）
  if (tokenPopupOpen) {
    removeTokenUsagePopup();
    return;
  }
  removeTokenUsagePopup();

  const input = usage.prompt_tokens || 0;
  const output = usage.completion_tokens || 0;
  const inputPercent = Math.round(input / total * 100);
  const outputPercent = Math.round(output / total * 100);

  const popup = document.createElement('div');
  popup.className = 'aih-token-popup';
  popup.setAttribute('popover', 'manual');
  markAih(popup);
  popup.innerHTML = `
    <div class="aih-token-popup-header">
      <span class="aih-token-popup-title">${t('selToolbar.tokenPopupTitle')}</span>
      <button class="aih-token-popup-close" type="button" aria-label="close">×</button>
    </div>
    <div class="aih-token-popup-body">
      <div class="aih-token-popup-row aih-token-popup-total">
        <span class="aih-token-popup-label">${t('selToolbar.tokenPopupTotal')}</span>
        <span class="aih-token-popup-value">${formatTokenFull(total)}</span>
      </div>
      <div class="aih-token-popup-divider"></div>
      <div class="aih-token-popup-row">
        <span class="aih-token-popup-label">${t('selToolbar.tokenPopupInput')}</span>
        <div class="aih-token-popup-right">
          <span class="aih-token-popup-value">${formatTokenFull(input)}</span>
          <span class="aih-token-popup-percent">${inputPercent}%</span>
        </div>
      </div>
      <div class="aih-token-popup-row">
        <span class="aih-token-popup-label">${t('selToolbar.tokenPopupOutput')}</span>
        <div class="aih-token-popup-right">
          <span class="aih-token-popup-value">${formatTokenFull(output)}</span>
          <span class="aih-token-popup-percent">${outputPercent}%</span>
        </div>
      </div>
    </div>
  `;
  appendToDoc(popup);
  openFloat(popup, 'flex');
  tokenPopupOpen = true;

  // 定位：优先锚点上方，空间不足时放下方，并做视口边界约束（与侧边栏一致）
  const rect = anchorEl.getBoundingClientRect();
  const popupRect = popup.getBoundingClientRect();
  let top = rect.top - popupRect.height - 8 > 0
    ? rect.top - popupRect.height - 8
    : rect.bottom + 8;
  let left = rect.left + rect.width / 2 - popupRect.width / 2;
  left = Math.max(8, Math.min(left, window.innerWidth - popupRect.width - 8));
  if (top + popupRect.height > window.innerHeight - 8) {
    top = window.innerHeight - popupRect.height - 8;
  }
  popup.style.top = top + 'px';
  popup.style.left = left + 'px';
  probeFloatOcclusion(popup);

  popup.querySelector('.aih-token-popup-close').addEventListener('click', (e) => {
    e.stopPropagation();
    removeTokenUsagePopup();
  });

  // 点击外部关闭（延迟注册，避免本次点击立即触发）
  const outsideHandler = (e) => {
    if (!popup.contains(e.target) && !anchorEl.contains(e.target)) {
      removeTokenUsagePopup();
      document.removeEventListener('click', outsideHandler, true);
    }
  };
  setTimeout(() => {
    document.addEventListener('click', outsideHandler, true);
  }, 0);
}

// ==================== 显示/隐藏 ====================
function showToolbar(x, y) {
  if (!toolbarEl || !currentSelectedText || isResultVisible) return;
  
  // 确保工具栏始终在 body 最末尾，处于最顶层
  appendToDoc(toolbarEl);
  
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  
  openFloat(toolbarEl, 'flex');
  lastToolbarShowTime = Date.now();
  
  requestAnimationFrame(() => {
    const rect = toolbarEl.getBoundingClientRect();
    const toolbarWidth = rect.width || 300;
    const toolbarHeight = rect.height || 40;
    
    let left = x - toolbarWidth / 2;
    if (left < 8) left = 8;
    if (left + toolbarWidth > viewportWidth - 8) left = viewportWidth - toolbarWidth - 8;
    
    // 首选位置：选中内容上方
    let top = y - toolbarHeight - 10;
    // 如果上方空间不够，放到下方
    if (top < 8) {
      top = y + 10;
    }
    // 最终兜底：确保工具栏一定在可视区域内
    if (top < 8) top = 8;
    if (top + toolbarHeight > viewportHeight - 8) {
      top = viewportHeight - toolbarHeight - 8;
    }
    
    toolbarEl.style.left = left + 'px';
    toolbarEl.style.top = top + 'px';
    
    // top layer 仍可能被宿主 modal/dialog 压住，采样探测遮挡源
    probeFloatOcclusion(toolbarEl);
    
    if (!isToolbarVisible) {
      toolbarEl.classList.add('aih-show');
      isToolbarVisible = true;
    }
  });
}

function hideToolbar() {
  if (!toolbarEl || !isToolbarVisible) return;
  // 工具栏收起即交互窗口期结束：复位锁防粘死（显示期间无鼠标按下会重新置位）
  toolbarInteracting = false;
  
  if (isAskMode) {
    isAskMode = false;
    askSavedSelectedText = '';
    askSavedRange = null;
    toolbarEl.classList.remove('aih-ask-mode');
    toolbarEl.style.width = '';
    if (askSavedLeft) {
      toolbarEl.style.left = askSavedLeft;
      askSavedLeft = '';
    }
  }
  
  toolbarEl.classList.remove('aih-show');
  closeFloat(toolbarEl);
  releaseOcclusionIfIdle();
  isToolbarVisible = false;
}

// 获取工具栏当前的屏幕位置（用于结果面板定位）
function getToolbarPosition() {
  if (!toolbarEl) return { x: 0, y: 0 };
  const rect = toolbarEl.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top };
}

function getPanelCenter(panel) {
  const rect = panel.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top };
}

// ==================== 选中检测 ====================
function onSelectionChange() {
  if (!isExtensionValid()) return;
  if (!enableSelectionToolbar) return;
  if (!isTopFrame) {
    const result = deepGetSelection();
    logger.debug('[SelectionToolbar] iframe onSelectionChange text:', result.text?.substring(0, 30), 'currentSelectedText:', !!currentSelectedText, 'pendingIframeSelection:', !!pendingIframeSelection);
    if (result.text && result.text.length >= 2) {
      // 暂存选区数据，等待 mouseup 时再发送（与顶层 frame 行为一致）
      const pos = getRangeViewportPosition(result.range);
      pendingIframeSelection = {
        text: result.text,
        x: pos.x,
        y: pos.y,
        range: result.range ? result.range.cloneRange() : null   // 子 frame 的上下文只能在本地采集
      };
      logger.debug('[SelectionToolbar] iframe pendingIframeSelection set');
    } else if (currentSelectedText) {
      // 选区被清除，通知顶层 frame 隐藏工具栏；交互窗口期内不上报（宿主 mousedown 清选区）
      if (!toolbarInteracting) {
        currentSelectedText = '';
        currentSelectionContext = '';
        lastSentIframeText = '';
        pendingIframeSelection = null;
        try {
          chrome.runtime.sendMessage({ type: 'IFRAME_SELECTION_CLEAR' }).catch(() => {});
        } catch {
          // 扩展上下文失效时静默忽略
        }
      }
    }
    return;
  }
  if (blockedDomains.length > 0 && blockedDomains.includes(window.location.hostname)) return;
  if (toolbarTemporarilyHidden) return;
  
  const mainSelection = window.getSelection();
  let text = mainSelection ? mainSelection.toString().trim() : '';
  let range = null;
  
  if (text && text.length >= 2 && mainSelection.rangeCount > 0) {
    range = mainSelection.getRangeAt(0);
  } else {
    const shadowResult = deepGetSelection();
    if (shadowResult.text && shadowResult.text.length >= 2) {
      text = shadowResult.text;
      range = shadowResult.range;
    }
  }
  
  if (!text || text.length < 2) {
    // 鼠标在工具栏浮层内按下期间（mousedown→mouseup），宿主清选区不隐藏工具栏，
    // 否则 click 尚未派发浮层已消失，按钮全部失效（飞书在线文档等富文本页面）
    if (!isAskMode && !toolbarInteracting) hideToolbar();
    if (!toolbarInteracting) {
      currentSelectedText = '';
      currentSelectionRange = null;
      currentSelectionContext = '';
      currentSelectionFromIframe = false;
      pendingSelection = null;
    }
    return;
  }
  
  const maxLength = 5000;
  const displayText = text.length > maxLength ? text.substring(0, maxLength) + '...' : text;
  
  if (range) {
    const container = range.commonAncestorContainer;
    const editable = container.nodeType === Node.TEXT_NODE 
      ? container.parentElement.closest('[contenteditable], input, textarea')
      : container.closest && container.closest('[contenteditable], input, textarea');
    
    if (editable instanceof HTMLElement) {
      if (editable.tagName === 'INPUT' || editable.tagName === 'TEXTAREA') {
        hideToolbar();
        currentSelectedText = '';
        currentSelectionRange = null;
        currentSelectionContext = '';
        currentSelectionFromIframe = false;
        pendingSelection = null;
        return;
      }
    }
  }
  
  currentSelectedText = displayText;
  // 缓存选区副本：动作触发时页面选区可能已折叠，按需从中采集段落上下文
  currentSelectionRange = range ? range.cloneRange() : null;
  currentSelectionContext = '';
  currentSelectionFromIframe = false;
  
  // 不在这里计算位置，等到鼠标抬起时再计算
  // 这样可以确保位置是在选区完全稳定后才计算的
  pendingSelection = true;
}

let lastIframeDismissTime = 0;           // 最后一次 iframe 关闭请求时间

// ==================== 点击外部隐藏 ====================
function onDocumentClick(e) {
  // 点击在工具栏或结果面板内部，不处理
  if (toolbarEl && toolbarEl.contains(e.target)) return;
  if (resultPanelEl && resultPanelEl.contains(e.target)) return;
  // 点击在 Token 明细弹窗内部，不关闭面板（弹窗有自己的外部点击关闭逻辑）
  if (e.target.closest && e.target.closest('.aih-token-popup')) return;
  
  // 抑制点击（鼠标抬起后立即触发的点击事件）
  if (suppressNextClick) {
    suppressNextClick = false;
    return;
  }
  
  // 隐藏本地工具栏和结果面板
  if (isResultVisible && !isResultLocked) {
    hideResultPanel();
  }
  if (isToolbarVisible && !isAskMode) {
    hideToolbar();
  }
  
  // 通知所有 frame 关闭工具栏和结果面板
  try { chrome.runtime.sendMessage({ type: 'IFRAME_CLICK_DISMISS' }).catch(() => {}); } catch { /* 扩展上下文失效时静默忽略 */ }
}

function onMouseUp(e) {
  logger.debug('[SelectionToolbar] onMouseUp isTopFrame:', isTopFrame, 'pendingSelection:', pendingSelection, 'pendingIframeSelection:', !!pendingIframeSelection, 'currentSelectedText:', !!currentSelectedText, 'isToolbarVisible:', isToolbarVisible, 'toolbarEl:', !!toolbarEl);
  
  // 三击（段落全选）：双击已显示的工具栏会被随后的第三次 click 关闭，
  // 提前抑制该 click，保留工具栏；子 iframe 中同样避免上报关闭事件
  if ((e.detail || 1) >= 3) {
    suppressNextClick = true;
  }
  
  // 子iframe：在 mouseup 时发送选区消息（与顶层 frame 行为一致）
  if (!isTopFrame) {
    if (pendingIframeSelection) {
      suppressNextClick = true;
      lastSentIframeText = pendingIframeSelection.text;
      currentSelectedText = pendingIframeSelection.text;
      currentSelectionRange = null; // 子 frame 选区无法跨帧复用
      currentSelectionContext = includePageContext
        ? collectSelectionContext(pendingIframeSelection.range, pendingIframeSelection.text)
        : '';
      try {
        // 直接发送给父 frame（避免 background 广播到所有 frame）
        window.parent.postMessage({
          type: 'IFRAME_SELECTION',
          text: pendingIframeSelection.text,
          x: pendingIframeSelection.x,
          y: pendingIframeSelection.y,
          context: currentSelectionContext || undefined
        }, '*');
      } catch {
        // postMessage 失败时忽略
      }
      try {
        chrome.runtime.sendMessage({
          type: 'IFRAME_SELECTION',
          text: pendingIframeSelection.text,
          x: pendingIframeSelection.x,
          y: pendingIframeSelection.y,
          context: currentSelectionContext || undefined
        }).catch(() => {});
      } catch {
        // 扩展上下文失效时静默忽略
      }
      pendingIframeSelection = null;
    } else if ((e.detail || 1) >= 3) {
      // 三击（段落全选）：选区在 mouseup 之后才稳定，延迟重读选区再上报；无选中内容时不发送
      setTimeout(() => {
        const result = deepGetSelection();
        if (!result.text || result.text.length < 2) return;
        const pos = getRangeViewportPosition(result.range);
        lastSentIframeText = result.text;
        currentSelectedText = result.text;
        currentSelectionRange = null;
        currentSelectionContext = includePageContext
          ? collectSelectionContext(result.range, result.text)
          : '';
        try {
          window.parent.postMessage({
            type: 'IFRAME_SELECTION',
            text: result.text,
            x: pos.x,
            y: pos.y,
            context: currentSelectionContext || undefined
          }, '*');
        } catch {
          // postMessage 失败时忽略
        }
        try {
          chrome.runtime.sendMessage({
            type: 'IFRAME_SELECTION',
            text: result.text,
            x: pos.x,
            y: pos.y,
            context: currentSelectionContext || undefined
          }).catch(() => {});
        } catch {
          // 扩展上下文失效时静默忽略
        }
      }, 60);
    }
    return;
  }
  
  // 工具栏已显示时，不重新定位（点击工具栏按钮导致；三击时保留双击已显示的选区工具栏）
  if (isToolbarVisible) return;
  
  // 结果面板显示时，页面点击属于面板交互（如点击 Token 消耗标签），
  // 不响应残留选区重新弹出工具栏——否则 showToolbarFromSelection 会广播
  // IFRAME_CLICK_DISMISS，经后台中继后反过来关闭正在显示的结果面板
  if (isResultVisible) return;
  
  if (pendingSelection && currentSelectedText) {
    suppressNextClick = true;
    showToolbarFromSelection();
  } else if ((e.detail || 1) >= 3) {
    // 三击（段落全选）：第三次 mousedown 会先折叠选区导致 pendingSelection 被清空，
    // 段落选区在 mouseup 之后才稳定，延迟重新检测；无有效选区则不显示工具栏
    setTimeout(() => {
      if (isAskMode) return;
      onSelectionChange();
      if (pendingSelection && currentSelectedText) {
        showToolbarFromSelection();
      }
    }, 60);
  }
}

/** 基于当前选区计算位置并显示工具栏 */
function showToolbarFromSelection() {
  if (!pendingSelection || !currentSelectedText || isToolbarVisible) return;
  let x = window.innerWidth / 2;
  let y = window.innerHeight / 2;
  
  const selection = window.getSelection();
  if (selection && selection.rangeCount > 0) {
    const range = selection.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) {
      x = rect.left + rect.width / 2;
      y = rect.top;
    }
  }
  
  if (x === window.innerWidth / 2 && y === window.innerHeight / 2) {
    const shadowResult = deepGetSelection();
    if (shadowResult.text && shadowResult.text.length >= 2) {
      const pos = getRangeViewportPosition(shadowResult.range);
      x = pos.x;
      y = pos.y;
    }
  }
  
  // 显示工具栏前，先通知所有 frame 关闭已有的工具栏和结果面板
  try { chrome.runtime.sendMessage({ type: 'IFRAME_CLICK_DISMISS' }).catch(() => {}); } catch { /* 扩展上下文失效时静默忽略 */ }
  
  showToolbar(x, y);
  pendingSelection = null;
}

// ==================== 滚动/缩放时的处理 ====================
function onScrollOrResize() {
  if (isAskMode) return;
  
  // 子iframe中：滚动时重新发送选区位置到顶层frame
  if (!isTopFrame && currentSelectedText) {
    const result = deepGetSelection();
    if (result.text) {
      const pos = getRangeViewportPosition(result.range);
      try {
        window.parent.postMessage({
          type: 'IFRAME_SELECTION',
          text: result.text,
          x: pos.x,
          y: pos.y,
          context: currentSelectionContext || undefined
        }, '*');
      } catch {
        // postMessage 失败时忽略
      }
      try {
        chrome.runtime.sendMessage({
          type: 'IFRAME_SELECTION',
          text: result.text,
          x: pos.x,
          y: pos.y,
          context: currentSelectionContext || undefined
        }).catch(() => {});
      } catch {
        // 扩展上下文失效时静默忽略
      }
    }
    return;
  }
  
  if (!isToolbarVisible) return;
  
  // 滚动时：尝试根据当前选中内容重新定位工具栏
  // 先尝试获取普通选区
  const selection = window.getSelection();
  if (selection && selection.rangeCount > 0 && currentSelectedText) {
    const range = selection.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) {
      showToolbar(rect.left + rect.width / 2, rect.top);
      return;
    }
  }
  
  // 再尝试获取 Shadow DOM 中的选区
  const shadowResult = deepGetSelection();
  if (shadowResult.text && shadowResult.text.length >= 2 && currentSelectedText) {
    const pos = getRangeViewportPosition(shadowResult.range);
    showToolbar(pos.x, pos.y);
    return;
  }
  
  hideToolbar();
}
function onResize() {
  if (isAskMode) return;
  if (isToolbarVisible) hideToolbar();
}

// ==================== 操作处理 ====================
const PAGE_CONTEXT_MAX_CHARS = 3000; // 网页上下文注入上限（约 800~1200 tokens）

/** 归一化空白，避免段落内换行/缩进占用上下文预算 */
function normalizeContextText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

/** 跨 Shadow DOM 向上取父元素（普通树到顶后通过 host 继续向上） */
function getParentElement(el) {
  if (!el) return null;
  if (el.parentElement) return el.parentElement;
  try {
    return el.getRootNode?.()?.host || null;
  } catch {
    return null;
  }
}

/** 估算选区起点在容器文本中的字符偏移，用于超长文本居中开窗 */
function estimateSelectionOffset(container, range) {
  if (!container || !range) return -1;
  try {
    const preRange = document.createRange();
    preRange.selectNodeContents(container);
    preRange.setEnd(range.startContainer, range.startOffset);
    return normalizeContextText(preRange.toString()).length;
  } catch {
    return -1;
  }
}

/**
 * 在超长文本中围绕选中内容开窗，避免直接保留文本开头导致上下文与选区无关。
 * @param {string} text 已归一化的文本
 * @param {string} needle 已归一化的选中文本
 * @param {Range} range 选区
 * @param {Element|null} container 用于定位的容器
 * @param {number} idxHint 已知的命中位置
 */
function centerContextText(text, needle, range, container = null, idxHint = -1) {
  if (!text) return '';
  if (text.length <= PAGE_CONTEXT_MAX_CHARS) return text;
  
  let idx = -1;
  if (needle && idxHint >= 0) {
    // 优先校验偏移附近是否就是当前选区，避免命中页面中重复出现的同一段文字
    const near = text.indexOf(needle, Math.max(0, idxHint - 200));
    if (near >= 0 && near <= idxHint + 200) idx = near;
  }
  if (idx < 0 && needle) idx = text.indexOf(needle);
  if (idx < 0 && container) idx = estimateSelectionOffset(container, range);
  if (idx < 0) return '';
  
  const half = Math.max(300, Math.floor((PAGE_CONTEXT_MAX_CHARS - (needle?.length || 0)) / 2));
  const start = Math.max(0, idx - half);
  return text.slice(start, start + PAGE_CONTEXT_MAX_CHARS);
}

/** 从选区向上找最近的、包含选中文本的容器；超长时围绕选中内容开窗，找不到则返回空 */
function collectSelectionContext(range, selectedText) {
  if (!range) return '';
  const needle = normalizeContextText(selectedText);
  if (!needle) return '';
  
  let el = null;
  try {
    const node = range.commonAncestorContainer;
    el = node?.nodeType === Node.TEXT_NODE
      ? node.parentElement
      : (node?.nodeType === Node.ELEMENT_NODE ? node : null);
  } catch {
    // 选区节点已失效，走整页兜底
  }
  
  let bestShort = '';
  let oversized = '';
  let current = el;
  for (let depth = 0; current && current !== document.body && depth < 5; depth++) {
    let text = '';
    try {
      text = normalizeContextText(current.innerText || current.textContent);
    } catch {
      // 跳过读取失败的节点
    }
    if (text && text.includes(needle)) {
      if (text.length <= PAGE_CONTEXT_MAX_CHARS) {
        // 容器需比选中内容明显更宽，避免只拿到按钮/链接本身的文字
        if (text.length >= needle.length + 60) return text;
        if (!bestShort) bestShort = text;
      } else if (!oversized) {
        oversized = text; // 记录最近的超长容器
      }
    }
    current = getParentElement(current);
  }
  
  if (oversized) {
    const centered = centerContextText(oversized, needle, range, el);
    if (centered) return centered;
  }
  if (bestShort) return bestShort;
  
  // 整页兜底：只接受能定位到选中文本的情况，避免发送与选区无关的页首内容
  try {
    const pageText = normalizeContextText(deepGetText());
    if (!pageText) return '';
    const hint = estimateSelectionOffset(document.body, range);
    return centerContextText(pageText, needle, range, null, hint);
  } catch {
    return '';
  }
}

/** 按开关构建随动作发送的网页上下文（关闭或采集失败时返回 null，保持现状） */
function buildPageContextPayload(selectedText) {
  if (!includePageContext) return null;
  let context = currentSelectionContext;
  if (!context && currentSelectionRange) {
    context = collectSelectionContext(currentSelectionRange, selectedText);
  }
  if (!context) return null;
  return {
    title: document.title || '',
    url: window.location.href,
    text: context,
  };
}

function handleAction(action, text) {
  if (!text) return;
  
  savedActionText = text; // 保存用于继续提问时带入选中的内容
  if (action === 'copy') {
    copySelectedText(text);
    hideToolbar();
    return;
  }
  
  lastActionType = action;
  lastActionCustomPrompt = '';
  
  const BUILTIN_ACTIONS = ['ai-search', 'explain', 'translate', 'summary'];
  if (BUILTIN_ACTIONS.includes(action)) {
    // AI 搜索走 Agent（本身可读页面），保持现状；其余内置动作按开关携带上下文
    sendToAI(action, text, undefined, action === 'ai-search' ? null : buildPageContextPayload(text));
    return;
  }
  
  // 自定义工具
  const tool = toolbarTools.find(t => t.id === action);
  if (tool) {
    lastActionCustomPrompt = tool.systemPrompt || '';
    sendToAI(action, text, tool.systemPrompt, buildPageContextPayload(text));
  }
}

function copySelectedText(text) {
  copyToClipboard(text).then(() => {
    showCopyToast();
  }).catch(err => {
    logger.error('[SelectionToolbar] copy failed:', err);
    showCopyErrorToast();
  });
}

function copyResultContent() {
  const text = resultRawContent;
  if (!text) return;
  copyToClipboard(text).then(() => {
    showCopyToast(t('selToolbar.copiedMarkdown'));
  }).catch(err => {
    logger.error('[SelectionToolbar] copyresult failed:', err);
    showCopyErrorToast();
  });
}

/** 一键复制富文本（渲染后的 Markdown，同时附带纯文本） */
function copyResultRichContent() {
  const text = resultRawContent;
  if (!text) return;
  const html = renderMarkdownToSafeHtml(text);
  // 包裹完整文档与内联样式，保证粘贴到第三方编辑器时列表等元素展示与面板一致
  const htmlDoc = wrapResultHtmlWithStyles(html);

  if (navigator.clipboard && typeof ClipboardItem !== 'undefined') {
    try {
      const item = new ClipboardItem({
        'text/html': new Blob([htmlDoc], { type: 'text/html' }),
        'text/plain': new Blob([text], { type: 'text/plain' }),
      });
      navigator.clipboard.write([item]).then(() => {
        showCopyToast(t('selToolbar.copiedRich'));
      }).catch(err => {
        logger.error('[SelectionToolbar] richcopy failed:', err);
        fallbackRichCopy();
      });
      return;
    } catch (err) {
      logger.error('[SelectionToolbar] richcopy failed:', err);
    }
  }
  fallbackRichCopy();
}

/** 为富文本复制包裹完整文档样式（与 Side Panel chat-copy.js 的 wrapHtmlWithStyles 保持一致） */
function wrapResultHtmlWithStyles(html) {
  const styles = `
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; font-size: 14px; line-height: 1.6; color: #24292f; }
      h1 { font-size: 24px; font-weight: bold; margin: 16px 0 8px; }
      h2 { font-size: 20px; font-weight: bold; margin: 14px 0 6px; }
      h3 { font-size: 18px; font-weight: bold; margin: 12px 0 6px; }
      h4 { font-size: 16px; font-weight: bold; margin: 10px 0 6px; }
      p { margin: 6px 0; line-height: 1.6; }
      ul, ol { margin: 8px 0; padding-left: 24px; }
      li { margin: 4px 0; }
      blockquote { border-left: 4px solid #ddd; padding-left: 12px; margin: 8px 0; color: #666; }
      code { background: #f4f4f4; padding: 2px 6px; border-radius: 3px; font-family: monospace; }
      pre {
        background: #f6f8fa;
        border: 1px solid #e1e4e8;
        border-radius: 6px;
        padding: 14px 16px;
        margin: 12px 0;
        overflow-x: auto;
        font-family: 'SF Mono', 'JetBrains Mono', 'Fira Code', Consolas, Menlo, monospace;
        font-size: 13px;
        line-height: 1.6;
        color: #24292f;
        white-space: pre-wrap;
        word-break: break-word;
      }
      pre code {
        background: none;
        padding: 0;
        border: none;
        border-radius: 0;
      }
      table { border-collapse: collapse; width: auto; margin: 8px 0; }
      th, td { border: 1px solid #ddd; padding: 6px 12px; text-align: left; }
      th { background: #f9f9f9; font-weight: bold; }
      strong { font-weight: bold; }
      em { font-style: italic; }
      a { color: #007bff; text-decoration: underline; }
      img { max-width: 100%; }
    </style>
  `;
  return `<!DOCTYPE html><html><head>${styles}</head><body>${html}</body></html>`;
}

/** 富文本复制兜底：选中已渲染内容区域后用 execCommand 复制，完成后恢复页面原选区 */
function fallbackRichCopy() {
  const body = resultPanelEl && resultPanelEl.querySelector('.aih-result-body');
  if (!body) {
    showCopyErrorToast();
    return;
  }
  const sel = window.getSelection();
  const prevRanges = [];
  for (let i = 0; i < sel.rangeCount; i++) prevRanges.push(sel.getRangeAt(i).cloneRange());
  const range = document.createRange();
  range.selectNodeContents(body);
  sel.removeAllRanges();
  sel.addRange(range);
  try {
    if (document.execCommand('copy')) {
      showCopyToast(t('selToolbar.copiedRich'));
    } else {
      showCopyErrorToast();
    }
  } catch (err) {
    logger.error('[SelectionToolbar] fallback richcopy failed:', err);
    showCopyErrorToast();
  } finally {
    sel.removeAllRanges();
    prevRanges.forEach(r => sel.addRange(r));
  }
}

async function copyToClipboard(text) {
  if (!navigator.clipboard) {
    return fallbackCopy(text);
  }
  
  try {
    await navigator.clipboard.writeText(text);
  } catch (err) {
    if (err.name === 'NotAllowedError' || err.name === 'SecurityError') {
      return fallbackCopy(text);
    }
    throw err;
  }
}

function fallbackCopy(text) {
  return new Promise((resolve, reject) => {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    appendToDoc(textarea);
    
    try {
      textarea.select();
      textarea.setSelectionRange(0, text.length);
      
      const success = document.execCommand('copy');
      if (success) {
        resolve();
      } else {
        reject(new Error('execCommand copy failed'));
      }
    } catch (err) {
      reject(err);
    } finally {
      textarea.remove();
    }
  });
}

function showCopyErrorToast() {
  const oldToast = document.getElementById('aih-copy-toast');
  if (oldToast) oldToast.remove();
  
  const toast = document.createElement('div');
  toast.id = 'aih-copy-toast';
  toast.setAttribute('data-aih', '');
  toast.textContent = t('selToolbar.copyFailed');
  toast.style.cssText = `
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    background: rgba(239, 68, 68, 0.9);
    color: #fff;
    padding: 10px 24px;
    border-radius: 8px;
    font-size: 14px;
    z-index: 2147483647;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    pointer-events: none;
    animation: aih-toast-in 0.2s ease-out, aih-toast-out 0.2s 1.5s ease-in forwards;
  `;
  
  appendToDoc(toast);
  toast.style.zIndex = '2147483647';
  setTimeout(() => toast.remove(), 1800);
}

function showCopyToast(text) {
  const oldToast = document.getElementById('aih-copy-toast');
  if (oldToast) oldToast.remove();
  
  const toast = document.createElement('div');
  toast.id = 'aih-copy-toast';
  toast.setAttribute('data-aih', '');
  toast.setAttribute('contenteditable', 'false');
  toast.textContent = text || t('selToolbar.copied');
  toast.style.cssText = `
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    background: rgba(0, 0, 0, 0.75);
    color: #fff;
    padding: 10px 24px;
    border-radius: 8px;
    font-size: 14px;
    z-index: 2147483647;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    pointer-events: none;
    animation: aih-toast-in 0.2s ease-out, aih-toast-out 0.2s 1s ease-in forwards;
  `;
  
  if (!document.getElementById('aih-toast-anim')) {
    const anim = document.createElement('style');
    anim.id = 'aih-toast-anim';
    anim.textContent = `
      @keyframes aih-toast-in { from { opacity: 0; transform: translate(-50%, -50%) scale(0.9); } to { opacity: 1; transform: translate(-50%, -50%) scale(1); } }
      @keyframes aih-toast-out { from { opacity: 1; } to { opacity: 0; } }
    `;
    document.head.appendChild(anim);
  }
  
  appendToDoc(toast);
  // 确保 toast 在最顶层
  toast.style.zIndex = '2147483647';
  setTimeout(() => toast.remove(), 1300);
}

function sendToAI(action, text, customSystemPrompt, pageContext = null) {
  if (!isExtensionValid()) {
    logger.warn('[SelectionToolbar] extensiontextexpired,pleaserefreshpage');
    return;
  }
  
  const actionLabels = {
    'ai-search': t('selToolbar.userMsgAisearch', { text }),
    'explain': t('selToolbar.userMsgExplain', { text }),
    'translate': t('selToolbar.userMsgTranslate', { text }),
    'summary': t('selToolbar.userMsgSummary', { text }),
  };
  
  const message = customSystemPrompt ? `请处理以下内容：\n\n${text}` : (actionLabels[action] || text);
  
  // AI搜索：打开侧边栏，不显示浮动面板
  if (action === 'ai-search') {
    hideToolbar();
    
    // 清除页面选中文本，避免 Side Panel 的 setInterval 重复检测到选中内容
    window.getSelection().removeAllRanges();
    
    try {
      chrome.runtime.sendMessage({
        type: 'SELECTION_TOOLBAR_ACTION',
        action: action,
        text: text,
        prompt: message
      }).catch(err => {
        logger.error('[SelectionToolbar] sendmessage failed:', err);
      });
    } catch {
      // 扩展上下文失效时静默忽略
    }
    return;
  }
  
  createResultPanel();
  
  const actionTitles = {
    'ai-search': t('optionsConst.aiSearch'),
    'explain': t('optionsConst.explain'),
    'translate': t('optionsConst.translate'),
    'summary': t('optionsConst.summary')
  };
  let panelTitle = actionTitles[action];
  if (!panelTitle && toolbarTools) {
    const tool = toolbarTools.find(t => t.id === action);
    if (tool) {
      panelTitle = tool.builtin ? (getBuiltinToolName(tool.id) || tool.name) : tool.name;
    } else {
      panelTitle = t('selToolbar.aiAnswer');
    }
  }
  const titleSpan = resultPanelEl.querySelector('.aih-result-header span');
  if (titleSpan) {
    // 图标为包内常量，标题文本用 textContent 写入，避免动态字符串进入 innerHTML
    titleSpan.replaceChildren();
    const iconEl = document.createElement('span');
    iconEl.className = 'aih-result-title-icon';
    iconEl.innerHTML = ICONS.sparkle;
    titleSpan.appendChild(iconEl);
    titleSpan.appendChild(document.createTextNode(` ${panelTitle || t('selToolbar.aiAnswer')}`));
  }
  
  const pos = isResultVisible && resultPanelEl
    ? getPanelCenter(resultPanelEl)
    : getToolbarPosition();
  showResultLoading(pos.x, pos.y);
  
  try {
    chrome.runtime.sendMessage({
      type: 'SELECTION_TOOLBAR_ACTION',
      action: action,
      text: text,
      prompt: message,
      systemPrompt: customSystemPrompt || '',
      pageContext: pageContext || undefined
    }).catch(err => {
      logger.error('[SelectionToolbar] sendmessage failed:', err);
      showResultError(pos.x, pos.y, err.message);
    });
  } catch {
    // 扩展上下文失效时静默忽略
  }
}

// ==================== 监听 AI 响应 ====================
if (isExtensionValid()) {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!isExtensionValid()) return;
  
  if (message.type === 'IFRAME_SELECTION') {
    if (!isTopFrame) return;
    
    logger.debug('[SelectionToolbar] recei to  IFRAME_SELECTION text:', message.text?.substring(0, 30), 'isToolbarVisible:', isToolbarVisible, 'isResultVisible:', isResultVisible);
    
    currentSelectedText = message.text;
    currentSelectionRange = null; // 子 frame 选区无法跨帧复用
    currentSelectionContext = typeof message.context === 'string' ? message.context : '';
    
    // 如果宿主 frame 不是顶层窗口（如 frameset 子 frame），将顶层视口坐标转换为当前 frame 视口坐标
    let adjX = message.x;
    let adjY = message.y;
    if (window.top !== window && window.frameElement) {
      try {
        const frameRect = window.frameElement.getBoundingClientRect();
        adjX = message.x - frameRect.left;
        adjY = message.y - frameRect.top;
      } catch {
        // frameElement 访问失败，使用原始坐标
      }
    }
    
    // 工具栏已显示时，只更新位置，不重新show（避免跳动）
    if (isToolbarVisible && toolbarEl && currentSelectedText) {
      requestAnimationFrame(() => {
        const viewportWidth = window.innerWidth;
        const toolbarWidth = toolbarEl.offsetWidth || 300;
        const toolbarHeight = toolbarEl.offsetHeight || 40;
        let left = adjX - toolbarWidth / 2;
        if (left < 8) left = 8;
        if (left + toolbarWidth > viewportWidth - 8) left = viewportWidth - toolbarWidth - 8;
        let top = adjY - toolbarHeight - 8;
        if (top < 8) top = adjY + 8;
        toolbarEl.style.left = left + 'px';
        toolbarEl.style.top = top + 'px';
      });
      return;
    }
    
    pendingSelection = { x: adjX, y: adjY };
    
    if (currentSelectedText && currentSelectedText.length >= 2) {
      showToolbar(adjX, adjY);
    }
    return;
  }
  
  if (message.type === 'IFRAME_SELECTION_CLEAR') {
    if (!isTopFrame) return;
    if (toolbarInteracting) return;
    if (isToolbarVisible && !isAskMode) {
      hideToolbar();
      currentSelectedText = '';
      currentSelectionContext = '';
      currentSelectionFromIframe = false;
    }
    return;
  }
  
  if (message.type === 'IFRAME_CLICK_DISMISS') {
    const now = Date.now();
    if (isToolbarVisible && toolbarEl && now - lastToolbarShowTime > 300) {
      hideToolbar();
      currentSelectedText = '';
      currentSelectionRange = null;
      currentSelectionContext = '';
      currentSelectionFromIframe = false;
    }
    if (isResultVisible && !isResultLocked) {
      hideResultPanel();
    }
    return;
  }
  
  if (!isTopFrame) {
    return;
  }
  
  // 流式输出：开始（保留 loading 动画，等第一个 chunk 到达后再替换）
  if (message.type === 'SELECTION_TOOLBAR_STREAM_START') {
    streamContent = '';
    streamRenderPending = false;
    streamRenderToken++;
    return;
  }
  
  // 流式输出：内容增量（rAF 节流，实时渲染 Markdown）
  if (message.type === 'SELECTION_TOOLBAR_STREAM_CHUNK') {
    streamContent += (message.delta || '');
    scheduleStreamRender();
    return;
  }
  
  // 流式输出：完成
  if (message.type === 'SELECTION_TOOLBAR_STREAM_DONE') {
    // 先作废挂起的流式渲染，防止其用已清空的内容覆盖最终结果
    streamRenderToken++;
    // 确保收到所有内容
    if (message.finalContent) {
      streamContent = message.finalContent;
    }
    
    const rawContent = streamContent || t('selToolbar.noResponse');
    resultRawContent = streamContent;
    
    // 解析 ---SUGGESTIONS--- 分隔符
    let answerContent = rawContent;
    let suggestions = [];
    const suggestIdx = rawContent.indexOf('---SUGGESTIONS---');
    if (suggestIdx !== -1) {
      answerContent = rawContent.substring(0, suggestIdx).trim();
      resultRawContent = answerContent;
      const suggestBlock = rawContent.substring(suggestIdx + '---SUGGESTIONS---'.length);
      suggestions = suggestBlock
        .split('\n')
        .map(s => s.replace(/^[\d]+[\.\、\s]+/, '').trim())
        .filter(s => s.length > 0)
        .slice(0, 3);
    }
    
    // 用 marked 解析 Markdown，清洗后渲染最终结果
    const htmlContent = renderMarkdownToSafeHtml(answerContent);
    showResultPanel(lastPanelPos.x, lastPanelPos.y, htmlContent, suggestions);
    updateResultTokenUsage(message.usage);
    
    streamContent = '';
    return;
  }
  
  // 非流式：一次性返回完整结果
  if (message.type === 'SELECTION_TOOLBAR_RESULT') {
    if (message.error) {
      resultRawContent = '';
      updateResultTokenUsage(null);
      showResultError(lastPanelPos.x, lastPanelPos.y, message.error);
    } else {
      const rawContent = message.content || t('selToolbar.noResponse');
      
      // 解析 ---SUGGESTIONS--- 分隔符，分离回答和追问
      let answerContent = rawContent;
      resultRawContent = rawContent;
      let suggestions = [];
      const suggestIdx = rawContent.indexOf('---SUGGESTIONS---');
      if (suggestIdx !== -1) {
        answerContent = rawContent.substring(0, suggestIdx).trim();
        resultRawContent = answerContent;  // 复制时只复制回答部分
        const suggestBlock = rawContent.substring(suggestIdx + '---SUGGESTIONS---'.length);
        suggestions = suggestBlock
          .split('\n')
          .map(s => s.replace(/^[\d]+[\.\、\s]+/, '').trim())  // 去掉序号前缀
          .filter(s => s.length > 0)
          .slice(0, 3);
      }
      
      // 使用 marked 解析 Markdown 内容，清洗后渲染
      const htmlContent = renderMarkdownToSafeHtml(answerContent);
      showResultPanel(lastPanelPos.x, lastPanelPos.y, htmlContent, suggestions);
      updateResultTokenUsage(message.usage);
    }
  }
});
}

// ==================== 域名屏蔽 ====================
function blockCurrentDomain() {
  if (!isExtensionValid()) return;
  const hostname = window.location.hostname;
  try {
    chrome.storage.local.get(['blockedDomains'], (result) => {
      try {
        const list = result.blockedDomains || [];
        if (!list.includes(hostname)) {
          list.push(hostname);
          chrome.storage.local.set({ blockedDomains: list }, () => {
            blockedDomains = list;
            hideToolbar();
            hideResultPanel();
            currentSelectedText = '';
          });
        }
      } catch {
        // 扩展上下文失效时静默忽略
      }
    });
  } catch {
    // 扩展上下文失效时静默忽略
  }
}

// ==================== 监听开关状态变化 ====================
function loadToggleState() {
  if (!isExtensionValid()) return;
  
  const gen = ++toggleGeneration;
  chrome.storage.local.get(['enableSelectionToolbar', 'blockedDomains', 'selectionToolbarIncludeContext', 'enableSelectionQuery'], (result) => {
    // 发出与回包之间若发生过 onChanged，则本快照已陈旧，直接丢弃，避免旧值回写开开关并重建 observer
    if (gen !== toggleGeneration) return;
    enableSelectionToolbar = result.enableSelectionToolbar !== undefined ? !!result.enableSelectionToolbar : true;
    blockedDomains = result.blockedDomains || [];
    includePageContext = !!result.selectionToolbarIncludeContext;
    selectionQueryEnabled = !!result.enableSelectionQuery;
    updateContextMenuCheck();
    updateAddToConversationMenuVisibility();
    logger.debug('[SelectionToolbar] toggle state:', enableSelectionToolbar ? 'enabled' : 'disabled', 'blocked domains:', blockedDomains.length);
    // shadow 监听覆盖依赖异步读取的真实开关：开启时才建立 observer 与初次挂载，
    // 关闭时完全不挂 shadow 监听（与 onSelectionChange 首行 return 的现有行为等价，无功能损失）
    if (enableSelectionToolbar) startShadowSelectionObserver();
    else stopShadowSelectionObserver();
  });
}

// 重扫整棵 DOM，为各 shadow root 补挂 selectionchange 监听器（成本高，需节流）
function rescanShadowSelectionListeners() {
  removeSelectionListeners(shadowSelectionListeners);
  shadowSelectionListeners = attachSelectionListeners(onSelectionChange);
}

// 仅在功能开启时创建 observer；关闭时不挂任何 shadow 监听
function startShadowSelectionObserver() {
  if (!isTopFrame || !isExtensionValid() || shadowSelectionObserver) return;
  rescanShadowSelectionListeners();
  const observer = new MutationObserver(() => {
    // 合并高频 DOM 变更，避免自动化任务时每批变更都全树重扫导致主线程卡顿与 GC 抖动。
    // 仍是「全量重扫」，只是时间上合并；对「新插入的子树」最终会补挂覆盖（既有元素后挂 shadowRoot 两种实现都不覆盖）。
    if (shadowRescanTimer) return;
    shadowRescanTimer = setTimeout(() => {
      shadowRescanTimer = null;
      if (enableSelectionToolbar) rescanShadowSelectionListeners();
    }, 300);
  });
  // 先 observe 成功才登记到模块变量：避免 frameset 无 body 时抛错留下「非空但未观察」的僵尸句柄，
  // 被下方幂等守卫永久拒绝重试；回退到 documentElement 与 getOverlayHost 的既有防御一致。
  try {
    observer.observe(document.body || document.documentElement, { childList: true, subtree: true });
  } catch {
    return;
  }
  shadowSelectionObserver = observer;
}

// 停止 observer：断开并清理已挂的 shadow 监听（重扫句柄一并清除）
function stopShadowSelectionObserver() {
  if (shadowRescanTimer) { clearTimeout(shadowRescanTimer); shadowRescanTimer = null; }
  if (shadowSelectionObserver) { shadowSelectionObserver.disconnect(); shadowSelectionObserver = null; }
  removeSelectionListeners(shadowSelectionListeners);
}

// ==================== 主题跟随（独立开关 selectionToolbarFollowTheme）====================
// 划词浮层注入宿主页面，不能借用扩展页 :root 的 theme.css 变量；这里本地解析生效主题，
// 通过 applyToolbarTheme 把自带 token 子集变量块切到 light/dark。
// followTheme=true：跟随 appTheme（light/dark/system）；false：恒 light（老用户零感知）。
let toolbarFollowTheme = true;
let appThemePref = 'light';

function resolveToolbarTheme() {
  if (!toolbarFollowTheme) return 'light';
  if (appThemePref === 'system') {
    return (typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
  }
  return appThemePref === 'dark' ? 'dark' : 'light';
}

function applyResolvedToolbarTheme() {
  applyToolbarTheme(resolveToolbarTheme());
}

function loadThemeState() {
  if (!isExtensionValid()) return;
  chrome.storage.local.get(['appTheme', 'selectionToolbarFollowTheme'], (result) => {
    appThemePref = ['light', 'dark', 'system'].includes(result.appTheme) ? result.appTheme : 'light';
    toolbarFollowTheme = result.selectionToolbarFollowTheme !== undefined ? !!result.selectionToolbarFollowTheme : true;
    applyResolvedToolbarTheme();
  });
}

if (isExtensionValid()) {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (!isExtensionValid()) return;
    
    if (areaName === 'local' && changes.enableSelectionToolbar) {
      toggleGeneration++; // 作废可能仍在飞行中的 loadToggleState 回包
      enableSelectionToolbar = !!(changes.enableSelectionToolbar.newValue);
      if (enableSelectionToolbar) {
        startShadowSelectionObserver();
      } else {
        stopShadowSelectionObserver();
        hideToolbar();
        hideResultPanel();
        currentSelectedText = '';
      }
    }
    
    if (areaName === 'local' && changes.blockedDomains) {
      toggleGeneration++; // 同样作废陈旧回包（get 回包会一并写 blockedDomains）
      blockedDomains = changes.blockedDomains.newValue || [];
    }
    
    if (areaName === 'local' && changes.selectionToolbarIncludeContext) {
      includePageContext = !!changes.selectionToolbarIncludeContext.newValue;
      if (!includePageContext) currentSelectionContext = '';
      updateContextMenuCheck();
    }

    if (areaName === 'local' && changes.enableSelectionQuery) {
      selectionQueryEnabled = !!changes.enableSelectionQuery.newValue;
      updateAddToConversationMenuVisibility();
    }
    
    if (areaName === 'local' && changes.toolbarTools) {
      refreshToolbarCache();
    }

    if (areaName === 'local' && (changes.appTheme || changes.selectionToolbarFollowTheme)) {
      if (changes.appTheme) appThemePref = ['light', 'dark', 'system'].includes(changes.appTheme.newValue) ? changes.appTheme.newValue : appThemePref;
      if (changes.selectionToolbarFollowTheme) toolbarFollowTheme = !!changes.selectionToolbarFollowTheme.newValue;
      applyResolvedToolbarTheme();
    }
  });
}

// 语言切换时刷新工具栏缓存并重建 DOM（内置工具名称随语言变化）
subscribe(() => {
  refreshToolbarCache();
  // 仅渲染帧（顶层）重建浮层 DOM；子帧本就未创建，避免在此重新注入编辑器 iframe
  if (!isTopFrame) return;
  // 重建工具栏 DOM 以反映新语言的工具名称
  if (toolbarEl) {
    toolbarEl.remove();
    toolbarEl = null;
  }
  createToolbar();
  // 重建结果面板以确保新语言文本立即生效
  if (resultPanelEl) {
    resultPanelEl.remove();
    resultPanelEl = null;
    isResultVisible = false;
    isResultLocked = false;
    resultRawContent = '';
  }
});

// ==================== 导出的启动/停止函数 ====================
export function initSelectionToolbar() {
  injectStyles();
  // 浮层 DOM 只在渲染帧（顶层）创建：子 iframe 仅检测选区并上报给顶层帧渲染，
  // 自身那份工具条从不显示、也无任何路径引用（各 showToolbar 调用点均有 isTopFrame
  // 门控，hideToolbar/hideResultPanel/IFRAME_CLICK_DISMISS 均对空值做了保护），无需创建；
  // 若在编辑器 iframe 里创建，仍会被宿主保存时误序列化进正文。
  if (isTopFrame) {
    createToolbar();
    createResultPanel();
  }
  loadToggleState();
  loadThemeState();

  // system 偏好下跟随 OS 明暗切换
  if (typeof matchMedia !== 'undefined') {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const onScheme = () => { if (toolbarFollowTheme && appThemePref === 'system') applyResolvedToolbarTheme(); };
    if (mq.addEventListener) mq.addEventListener('change', onScheme);
    else if (mq.addListener) mq.addListener(onScheme);
  }
  
  document.addEventListener('selectionchange', onSelectionChange);
  document.addEventListener('click', onDocumentClick, true);
  document.addEventListener('mouseup', onMouseUp, true);
  window.addEventListener('scroll', onScrollOrResize, true);
  window.addEventListener('resize', onResize);
  
  // 监听来自子 iframe 的消息（选区、点击关闭等）
  window.addEventListener('message', (event) => {
    // 开关开启后通知各层子 frame 用当前选区重新采集上下文
    if (event.data?.type === 'IFRAME_CONTEXT_REFRESH') {
      // 顶层只负责广播；子 frame 仅接受来自父 frame 的刷新，避免页面脚本伪造
      if (isTopFrame || event.source !== window.parent) return;
      
      // 消息携带的状态优先，避免 storage.onChanged 晚于刷新到达导致仍按旧值采集
      const enabled = typeof event.data.enabled === 'boolean' ? event.data.enabled : includePageContext;
      includePageContext = enabled;
      
      // 继续向下转发，支持嵌套 iframe
      try {
        for (let i = 0; i < window.frames.length; i++) {
          window.frames[i].postMessage({ type: 'IFRAME_CONTEXT_REFRESH', enabled }, '*');
        }
      } catch {
        // 跨域 frame 访问失败时忽略
      }
      
      const result = deepGetSelection();
      if (!result.text || result.text.length < 2) return;
      currentSelectedText = result.text;
      currentSelectionRange = result.range ? result.range.cloneRange() : null;
      currentSelectionContext = enabled
        ? collectSelectionContext(result.range, result.text)
        : '';
      const pos = getRangeViewportPosition(result.range);
      try {
        window.parent.postMessage({
          type: 'IFRAME_SELECTION',
          text: result.text,
          x: pos.x,
          y: pos.y,
          context: currentSelectionContext || undefined
        }, '*');
      } catch {
        // postMessage 失败时忽略
      }
      try {
        chrome.runtime.sendMessage({
          type: 'IFRAME_SELECTION',
          text: result.text,
          x: pos.x,
          y: pos.y,
          context: currentSelectionContext || undefined
        }).catch(() => {});
      } catch {
        // 扩展上下文失效时静默忽略
      }
      return;
    }
    
    // 处理来自子 iframe 的选区消息（直接发给父 frame，避免 background 广播到所有 frame）
    if (event.data?.type === 'IFRAME_SELECTION' && isTopFrame) {
      // 结果面板显示时不响应子 frame 选区，避免残留选区状态在后续点击中
      // 触发 showToolbarFromSelection 广播 IFRAME_CLICK_DISMISS 关闭结果面板；
      // 同时清掉本地残留选区状态，防止关闭面板后被误用
      if (isResultVisible) {
        currentSelectedText = '';
        currentSelectionRange = null;
        currentSelectionContext = '';
        currentSelectionFromIframe = false;
        pendingSelection = null;
        return;
      }
      currentSelectedText = event.data.text;
      currentSelectionRange = null; // 子 frame 选区无法跨帧复用
      currentSelectionContext = typeof event.data.context === 'string' ? event.data.context : '';
      currentSelectionFromIframe = true;
      
      // 将顶层视口坐标转换为当前 frame 视口坐标
      let adjX = event.data.x;
      let adjY = event.data.y;
      if (window.top !== window && window.frameElement) {
        try {
          const frameRect = window.frameElement.getBoundingClientRect();
          adjX = event.data.x - frameRect.left;
          adjY = event.data.y - frameRect.top;
        } catch {
          // frameElement 访问失败，使用原始坐标
        }
      }
      
      // 工具栏已显示时，只更新位置
      if (isToolbarVisible && toolbarEl && currentSelectedText) {
        requestAnimationFrame(() => {
          const viewportWidth = window.innerWidth;
          const toolbarWidth = toolbarEl.offsetWidth || 300;
          const toolbarHeight = toolbarEl.offsetHeight || 40;
          let left = adjX - toolbarWidth / 2;
          if (left < 8) left = 8;
          if (left + toolbarWidth > viewportWidth - 8) left = viewportWidth - toolbarWidth - 8;
          let top = adjY - toolbarHeight - 8;
          if (top < 8) top = adjY + 8;
          toolbarEl.style.left = left + 'px';
          toolbarEl.style.top = top + 'px';
        });
        return;
      }
      
      pendingSelection = { x: adjX, y: adjY };
      
      if (currentSelectedText && currentSelectedText.length >= 2) {
        showToolbar(adjX, adjY);
      }
      return;
    }
    
    if (event.data?.type === 'IFRAME_CLICK_DISMISS' && isTopFrame) {
      // 工具栏由 IFRAME_SELECTION_CLEAR 消息驱动隐藏，此处只处理结果面板
      if (isResultVisible && !isResultLocked) {
        hideResultPanel();
      }
    }
  });
  
  // shadow 选区监听与 MutationObserver 的建立/拆除完全交由 loadToggleState 的
  // storage.get 回调（读到真实开关后 start/stop）与 storage.onChanged 驱动，
  // 此处不再重复同步 start，避免实际关闭时多一次「建→全树扫描→立即拆」的浪费。
  
  logger.debug('[SelectionToolbar] initialization complete', isTopFrame ? '(toplayerframe)' : '(subframe)');
}

export function destroySelectionToolbar() {
  document.removeEventListener('selectionchange', onSelectionChange);
  document.removeEventListener('click', onDocumentClick, true);
  document.removeEventListener('mouseup', onMouseUp, true);
  window.removeEventListener('scroll', onScrollOrResize, true);
  window.removeEventListener('resize', onResize);
  
  stopShadowSelectionObserver();
  
  hideToolbar();
  hideResultPanel();
  removeTokenUsagePopup();
  // 还原被临时隐藏的宿主遮挡源，避免卸载后页面残留空白
  restoreOccluders();
  
  if (toolbarEl) {
    toolbarEl.remove();
    toolbarEl = null;
  }
  if (resultPanelEl) {
    resultPanelEl.remove();
    resultPanelEl = null;
  }
  
  const style = document.getElementById('aih-selection-toolbar-styles');
  if (style) style.remove();
}