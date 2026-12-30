// side_panel/chat-streaming.js - 流式输出相关函数
// 从 chat-manager.js 拆分，包含流式消息创建/更新/完成、工具调用卡片渲染、
// 任务取消清理、流式元素重连等函数。
// 共享状态（_streamingElements / _streamedContentMap / _pendingPreselectLog /
// _thinkingStartTime / _processStartTime / _reasoningContent）由本模块统一持有，
// 通过访问器函数提供给 chat-manager.js 的 callApi 使用。

import state from './state.js';
import { escapeHtml, formatDuration, formatTokenCount, aggregateTokenUsage, showTokenPopup } from './utils.js';
import { formatMessageContent, formatMarkdown, addCodeCopyButtons, renderMessageMermaid, applyFilePathLinks, stripArtifactMarkers } from './markdown-render.js';
import { ICON_IMAGE_24 } from './icons.js';
import { loadAndShowPrototype } from './ui-prototype.js';
import { copyAssistantMessage, quoteAndAsk } from './chat-copy.js';
import { addBookmark, removeBookmark, isBookmarked } from './bookmark-manager.js';
import { updateBookmarkBtnState } from './bookmark-panel.js';
import { handleDuplicateSession } from './session-manager-ui.js';
import { buildArtifactsForMessage, parseDeclaredArtifactsFromText, showArtifactsModal, preFilterDeletedArtifacts, validateArtifactsAsync } from './artifacts-manager.js';
import { t, registerTranslations } from '../shared/i18n.js';
import { createFullscreenButton } from './message-fullscreen.js';
import { getMessageExecutionLog, getMessageTextContent, writeMessageDatasetAttrs } from './message-dataset.js';
import { createSpeakButton } from './message-speech.js';
import { scheduleStreamSnapshot, cancelPendingStreamSnapshot, clearStreamSnapshot } from './stream-snapshot.js';
import { getUiPref, setUiPref } from '../shared/ui-prefs.js';

registerTranslations('zh', {
  chatStream: {
    thinking: '思考中...',
    outputting: '输出中...',
    retrying: '连接异常，正在重试 ({attempt}/{max})...',
    stopGenerating: '停止生成',
    thinkingResult: '思考结果',
    toolActionOperate: '操作',
    toolActionUpload: '上传',
    toolActionDownload: '下载',
    toolActionRequest: '请求',
    toolActionInteract: '交互',
    toolActionFill: '填写',
    toolActionDispatch: '分派',
    toolActionPreview: '预览',
    toolActionRead: '读取',
    toolActionWrite: '写入',
    terminateCommand: '终止命令',
    abortWaiting: '终止等待（跳过当前工具执行等待，不终止实际进程）',
    executing: '执行中...',
    terminating: '正在终止...',
    copyCode: '复制代码',
    truncatedTitle: '原始结果过大，已截断显示',
    truncatedNote: '(输出过长已截断)',
    noOutput: '(无输出)',
    execFailed: '执行失败',
    clickToExpand: '\n... (点击展开查看完整输出)',
    execResult: '执行结果',
    statusFailed: '失败',
    statusCompleted: '完成',
    preselectFiltered: '从 {total} 个工具中筛选出 <strong>{count}</strong> 个：',
    preselectSkippedAll: '跳过筛选（{reason}），使用全部工具',
    preselectSkippedCount: '跳过筛选（{reason}），工具总数 {count}',
    preselectDirectAnswer: '模型直接回答：',
    toolPreselect: '工具预筛选',
    toolsAfterFilter: '筛选后工具数：<strong>{count}</strong>',
    listSeparator: '、',
    totalNodes: '总节点',
    successLabel: '成功',
    failedLabel: '失败',
    tokenLabel: 'Token',
    tokenUsageTitle: 'Token 消耗: {total} (Prompt: {prompt}, Completion: {completion})',
    thinkingProcess: '思考过程',
    copyMarkdown: '复制 Markdown 内容 (Ctrl/Cmd + 点击复制富文本)',
    copy: '复制',
    quoteTitle: '引用该内容问答',
    quote: '引用',
    export: '导出',
    exportWord: '导出 Word',
    exportPdf: '导出 PDF',
    exportImage: '导出图片',
    exportMarkdown: '导出 Markdown',
    executionLog: '执行日志',
    reflectionRoundsTag: ' ({count}轮)',
    qualityAssessmentTitle: 'AI 质量评估: {score}/10{rounds}\n点击查看评估详情',
    reflectionFailedTitle: '反思评估失败（点击查看执行日志）',
    reflectionFailedBadge: '⚠️ 反思失败',
    prototypeOpenedLocal: '已在本地浏览器打开，点击可在面板内查看',
    viewUiPrototype: '查看 UI 原型',
    bookmarkMessage: '收藏消息',
    removeBookmark: '取消收藏',
    forkSession: '从此处分叉会话（仅复制到此条消息）',
    deleteMessage: '删除消息',
    stopping: '停止中...',
    taskStopped: '任务已被用户停止',
    cancelled: '已取消',
    toolGroupCommands: '执行了 {count} 条命令',
    toolGroupActions: '执行了 {count} 个操作',
    toolGroupRunning: '正在执行...',
    toolGroupRunningPrefix: '正在执行：',
    toolGroupDuration: '总耗时 {duration}',
  },
});

registerTranslations('en', {
  chatStream: {
    thinking: 'Thinking...',
    outputting: 'Outputting...',
    retrying: 'Connection unstable, retrying ({attempt}/{max})...',
    stopGenerating: 'Stop generating',
    thinkingResult: 'Thinking result',
    toolActionOperate: 'Operate',
    toolActionUpload: 'Upload',
    toolActionDownload: 'Download',
    toolActionRequest: 'Request',
    toolActionInteract: 'Interact',
    toolActionFill: 'Fill',
    toolActionDispatch: 'Dispatch',
    toolActionPreview: 'Preview',
    toolActionRead: 'Read',
    toolActionWrite: 'Write',
    terminateCommand: 'Terminate command',
    abortWaiting: 'Abort waiting (skip current tool wait, does not terminate the actual process)',
    executing: 'Executing...',
    terminating: 'Terminating...',
    copyCode: 'Copy code',
    truncatedTitle: 'Original result too large, truncated for display',
    truncatedNote: '(output too long, truncated)',
    noOutput: '(no output)',
    execFailed: 'Execution failed',
    clickToExpand: '\n... (click to expand and view full output)',
    execResult: 'Execution result',
    statusFailed: 'Failed',
    statusCompleted: 'Completed',
    preselectFiltered: 'Filtered <strong>{count}</strong> of {total} tools: ',
    preselectSkippedAll: 'Skipped filtering ({reason}), using all tools',
    preselectSkippedCount: 'Skipped filtering ({reason}), total tools: {count}',
    preselectDirectAnswer: 'Model direct answer: ',
    toolPreselect: 'Tool Pre-filter',
    toolsAfterFilter: 'Tools after filtering: <strong>{count}</strong>',
    listSeparator: ', ',
    totalNodes: 'Total nodes',
    successLabel: 'Success',
    failedLabel: 'Failed',
    tokenLabel: 'Token',
    tokenUsageTitle: 'Token usage: {total} (Prompt: {prompt}, Completion: {completion})',
    thinkingProcess: 'Thinking process',
    copyMarkdown: 'Copy Markdown content (Ctrl/Cmd + click to copy rich text)',
    copy: 'Copy',
    quoteTitle: 'Quote this content for Q&A',
    quote: 'Quote',
    export: 'Export',
    exportWord: 'Export Word',
    exportPdf: 'Export PDF',
    exportImage: 'Export Image',
    exportMarkdown: 'Export Markdown',
    executionLog: 'Execution log',
    reflectionRoundsTag: ' ({count} rounds)',
    qualityAssessmentTitle: 'AI quality assessment: {score}/10{rounds}\nClick to view assessment details',
    reflectionFailedTitle: 'Reflection assessment failed (click to view execution log)',
    reflectionFailedBadge: '⚠️ Reflection failed',
    prototypeOpenedLocal: 'Already opened in local browser, click to view in panel',
    viewUiPrototype: 'View UI prototype',
    bookmarkMessage: 'Bookmark message',
    removeBookmark: 'Remove bookmark',
    forkSession: 'Fork session from here (copy up to this message only)',
    deleteMessage: 'Delete message',
    stopping: 'Stopping...',
    taskStopped: 'Task stopped by user',
    cancelled: 'Cancelled',
    toolGroupCommands: 'Executed {count} commands',
    toolGroupActions: 'Executed {count} actions',
    toolGroupRunning: 'Executing...',
    toolGroupRunningPrefix: 'Running: ',
    toolGroupDuration: 'Total {duration}',
  },
});

// Agent 名称缓存（用于 dispatch_task 工具卡片显示名称而非 ID）
let agentNameCache = new Map(); // agentId -> agentName

// ============================================================
// 流式滚动控制：区分程序自动滚动与用户手动滚动
// 用于「AI 回答完成后回顶」功能：若用户在流式过程中主动上滚查看，
// 则回答完成后不强制滚回顶部，尊重用户当前阅读位置。
//
// 智能滚动：流式输出过程中，若用户滚到底部，则自动跟随下滚；
// 若用户上滚查看，则暂停自动滚动，并在右侧显示"滚动到底部"按钮。
// ============================================================
let _isProgramScroll = false;      // 程序自动滚动标志（避免误判为用户滚动）
let _userScrolledUp = false;       // 用户是否在流式过程中主动上滚
let _scrollListenerBound = false;  // scroll 监听是否已绑定（防止重复绑定）
let _hasPendingContent = false;    // 用户上滚后，是否有新的流式内容产生（用于按钮 badge）
// 最近一次"真实用户滚动输入"（滚轮/触摸/指针按下/方向键）的时间戳。
// 只用它来判定"用户上滚"：工具结果批量插入、content-visibility 正文渲染等布局变化
// 同样会触发 scroll 事件并让离底距离变大，若直接据此判定，会把一次布局抖动当成
// 用户上滚，自动跟随从此永久停摆（表现为偶发滚不到底、之后再也不跟）。
let _lastUserScrollIntent = 0;
// 用户输入到 scroll 事件的合理时间窗：超过这个窗口的位移一律视为内容/布局变化。
const USER_SCROLL_INTENT_WINDOW_MS = 800;

// 滚动合并：流式 chunk 约 30ms 一个，每个都同步读 scrollHeight 会把强制布局插到
// 任意任务中间（历史越长越贵）。这里改为只登记目标，由同一帧的 rAF 统一读一次、
// 写一次——一帧最多一次布局，且与渲染对齐。
let _scrollFlushRaf = 0;           // 已登记的滚动帧（0 = 未登记）
let _scrollTarget = null;          // 待滚动容器
let _scrollForce = false;          // 本次是否强制（忽略用户上滚）
let _scrollSmooth = false;         // 本次是否平滑（以最后一次登记为准）
let _scrollResetRaf = 0;           // 补滚完成后的标志复位帧
let _scrollFixRaf = 0;             // 补滚帧（高度延后稳定时再滚一次）
let _programScrollResetTimer = 0;  // 平滑程序滚动的标志复位定时器
// 回答完成后“回顶”期间抑制自动跟随：回顶是平滑滚动，而流式最后一帧的“跟随到底”
// 可能排在回顶之后执行，若不抑制会把视口又拉回底部（历史行为：回顶必须生效）。
let _suppressAutoScrollUntil = 0;

/** 更新滚动到底部按钮的显示状态 */
function updateScrollButtonState() {
  const btn = document.getElementById('scrollToBottomBtn');
  const badge = document.getElementById('scrollToBottomBadge');
  if (!btn) return;
  const cc = document.getElementById('chatContainer');
  if (!cc) return;

  const atBottom = cc.scrollHeight - cc.scrollTop - cc.clientHeight < 80;

  if (!atBottom) {
    btn.classList.add('visible');
  } else {
    btn.classList.remove('visible');
    _hasPendingContent = false;
  }

  if (badge) {
    if (_hasPendingContent && !atBottom) {
      badge.classList.add('active');
      // 流式输出中 → 脉冲动画；流式结束后 → 静态圆点（提醒用户下面还有未看内容）
      if (state.isGenerating) {
        badge.classList.add('pulsing');
      } else {
        badge.classList.remove('pulsing');
      }
    } else {
      badge.classList.remove('active', 'pulsing');
    }
  }
}

/** 确保 chatContainer 的 scroll 监听已绑定（仅绑一次） */
function ensureScrollListener() {
  if (_scrollListenerBound) return;
  const cc = document.getElementById('chatContainer');
  if (!cc) return;
  _scrollListenerBound = true;
  // 记录真实用户滚动输入：只有这些输入之后紧邻的 scroll 才可能是"用户上滚"。
  // pointerdown 覆盖拖拽滚动条，wheel/touchmove 覆盖滚轮与触摸，方向键覆盖键盘滚动。
  const markIntent = () => { _lastUserScrollIntent = Date.now(); };
  cc.addEventListener('wheel', markIntent, { passive: true });
  cc.addEventListener('touchmove', markIntent, { passive: true });
  cc.addEventListener('pointerdown', markIntent, { passive: true });
  cc.addEventListener('mousedown', markIntent, { passive: true });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'PageUp'
      || e.key === 'PageDown' || e.key === 'Home' || e.key === 'End' || e.key === ' ') {
      markIntent();
    }
  });

  cc.addEventListener('scroll', () => {
    if (_isProgramScroll) return;
    // 距底部超过 80px 视为离开底部
    const atBottom = cc.scrollHeight - cc.scrollTop - cc.clientHeight < 80;
    // 只有存在近期真实用户输入才判定为用户上滚；否则这是内容高度变化（批量插入工具
    // 执行结果、长正文渲染等）带来的位移，应继续自动跟随，而不是停摆。
    if (atBottom) {
      _userScrolledUp = false;
      _hasPendingContent = false;
    } else if (Date.now() - _lastUserScrollIntent < USER_SCROLL_INTENT_WINDOW_MS) {
      _userScrolledUp = true;
      if (state.isGenerating) {
        _hasPendingContent = true;
      }
    }
    updateScrollButtonState();
  }, { passive: true });

  // 监听生成状态变化：生成开始时标记待处理内容（防止非流式模式执行过程中 badge 不出现），
  // 生成结束后刷新按钮状态将 pulse 转为静态。
  document.addEventListener('generating-state-changed', () => {
    if (state.isGenerating) {
      _hasPendingContent = true;
    }
    requestAnimationFrame(() => updateScrollButtonState());
  });
}

/**
 * 智能滚动到底部
 * @param {HTMLElement} chatContainer
 * @param {Object} [options]
 * @param {boolean} [options.force=false] - 是否强制滚动（忽略用户上滚状态）
 * @param {boolean} [options.smooth=false] - 是否平滑滚动
 */
function autoScrollToBottom(chatContainer, options = {}) {
  if (!chatContainer) return;
  ensureScrollListener();

  const { force = false, smooth = false } = options;

  // 回顶动画期间不跟随到底（force 除外：用户显式点“滚动到底部”总要生效）
  if (!force && Date.now() < _suppressAutoScrollUntil) return;

  if (!force && _userScrolledUp) {
    // 用户已上滚查看，不自动滚动，但标记有新内容等待查看
    _hasPendingContent = true;
    updateScrollButtonState();
    return;
  }

  // 只登记，不立即读 scrollHeight：同帧内的多次调用（chunk、补滚、按钮）合并为一次
  _scrollTarget = chatContainer;
  _scrollForce = _scrollForce || force;
  _scrollSmooth = smooth;

  if (_scrollFlushRaf) return;
  _isProgramScroll = true;
  _scrollFlushRaf = requestAnimationFrame(() => {
    _scrollFlushRaf = 0;
    const el = _scrollTarget;
    const isForce = _scrollForce;
    const isSmooth = _scrollSmooth;
    _scrollTarget = null;
    _scrollForce = false;
    _scrollSmooth = false;

    // 容器已脱落（切换会话/后台会话）：不滚，且别把标志留在 true
    if (!el || !el.isConnected) {
      _isProgramScroll = false;
      return;
    }
    // 登记到执行之间用户可能上滚了
    if (!isForce && _userScrolledUp) {
      _hasPendingContent = true;
      updateScrollButtonState();
      _isProgramScroll = false;
      return;
    }

    if (isSmooth) {
      // 平滑滚动取代排队中的补滚帧，避免旧的补滚把动画打断成跳变
      if (_scrollFixRaf) { cancelAnimationFrame(_scrollFixRaf); _scrollFixRaf = 0; }
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      // 平滑滚动自身会持续动画到底，无需补帧；下一帧复位标志
      requestAnimationFrame(() => { _isProgramScroll = false; });
      return;
    }

    el.scrollTop = el.scrollHeight;

    // 流式每块用 innerHTML 重渲染整段内容（含代码块/图片/思考指示器折叠），其真实高度
    // 常在下一帧才最终确定。此外一次工具执行可能在同一帧插入多条结果，单帧补滚仍会
    // 落不到底。这里连续补滚少量帧，直到贴底或用户上滚（保持 _isProgramScroll 跨越
    // 补滚帧，避免把程序滚动误判为用户上滚而停跟随）。
    if (_scrollFixRaf) cancelAnimationFrame(_scrollFixRaf);
    let fixFrames = 0;
    const fixToBottom = () => {
      _scrollFixRaf = 0;
      if (el.isConnected && !_userScrolledUp
        && el.scrollHeight - el.scrollTop - el.clientHeight > 2 && fixFrames++ < 4) {
        el.scrollTop = el.scrollHeight;
        _scrollFixRaf = requestAnimationFrame(fixToBottom);
        return;
      }
      // 补滚完成后再下一帧复位标志（scroll 事件通常在同步或下一帧触发）
      if (_scrollResetRaf) cancelAnimationFrame(_scrollResetRaf);
      _scrollResetRaf = requestAnimationFrame(() => {
        _scrollResetRaf = 0;
        _isProgramScroll = false;
      });
    };
    _scrollFixRaf = requestAnimationFrame(fixToBottom);
  });
}

/**
 * 取消排队中的自动滚动（合并帧 + 补滚帧）。
 * 用于「回答完成后回顶」：回顶前必须清掉上一批 chunk 已登记的跟随到底，
 * 否则它们会在下一帧把视口重新拉到答案底部。
 * 只清待执行的滚动，不碰 _isProgramScroll——回顶自己会接管程序滚动标志。
 * 调用方必须自行安排 _isProgramScroll 的复位（如回顶路径的 450ms 定时器）：
 * 若被取消的是尚未执行的合并帧，标志已置 true 且没有复位帧在队列里，漏复位会让
 * 用户上滚再也无法被检测到。
 */
function cancelPendingAutoScroll() {
  if (_scrollFlushRaf) { cancelAnimationFrame(_scrollFlushRaf); _scrollFlushRaf = 0; }
  if (_scrollFixRaf) { cancelAnimationFrame(_scrollFixRaf); _scrollFixRaf = 0; }
  // 补滚帧可能已经执行过、复位帧还在队列里：它会在回顶动画中把 _isProgramScroll
  // 提前置回 false，导致回顶的 scroll 事件被误判为用户上滚。回顶路径会自己安排复位。
  if (_scrollResetRaf) { cancelAnimationFrame(_scrollResetRaf); _scrollResetRaf = 0; }
  _scrollTarget = null;
  _scrollForce = false;
  _scrollSmooth = false;
}

/**
 * 点击「滚动到底部」后可靠地滚到底。
 * 长会话里历史消息正文启用了 content-visibility:auto，屏幕外的正文只按占位高度
 * 参与 scrollHeight 计算：平滑滚动过程中它们才渲染出真实高度，scrollHeight 随之
 * 变大，首次算出的目标偏低，会停在离底部还差一截的位置（表现为需要点两次）。
 * 这里在平滑动画结束后按真实高度补滚几帧，直到真正贴底。
 */
let _toBottomSeq = 0;

function scrollToBottomReliably(chatContainer) {
  if (!chatContainer) return;
  const seq = ++_toBottomSeq; // 新的一次点击作废上一轮补滚
  autoScrollToBottom(chatContainer, { force: true, smooth: true });

  setTimeout(() => {
    let attempts = 0;
    const settle = () => {
      if (seq !== _toBottomSeq || !chatContainer.isConnected) return;
      if (_userScrolledUp) return; // 期间用户主动上滚，尊重其位置
      if (chatContainer.scrollHeight - chatContainer.scrollTop - chatContainer.clientHeight < 8) return;
      if (attempts++ >= 8) return;
      chatContainer.scrollTop = chatContainer.scrollHeight;
      requestAnimationFrame(settle);
    };
    requestAnimationFrame(settle);
  }, 420);
}

/**
 * 流式消息底部新增内容后补滚到位。
 * 用于"尚未产生 STREAM_CHUNK、但底部刚刚追加了新元素"的场景：后续 ReAct 轮次的
 * 新"思考中"指示器、以及预筛选卡片插入。这些插入增加了高度，却要等到下一个 token
 * 才由 updateStreamingMessage 触发滚动，导致新"思考中"在思考阶段下半部被遮挡。
 * 这里按智能滚动（尊重用户上滚）立即补一次到底。
 * @param {HTMLElement} element - 流式消息元素（脱离 DOM 或后台会话时不滚动）
 */
function scrollStreamingToBottom(element) {
  if (!element || !element.isConnected) return;
  const chatContainer = document.getElementById('chatContainer');
  if (!chatContainer) return;
  autoScrollToBottom(chatContainer);
}

/** 重置滚动状态（新对话开始时调用） */
function resetScrollState() {
  _userScrolledUp = false;
  _hasPendingContent = false;
  _suppressAutoScrollUntil = 0;
  // 重置后若正在生成中，立即标记有待处理内容，确保 badge 能正常显示
  if (state.isGenerating) {
    _hasPendingContent = true;
  }
  updateScrollButtonState();
}

/** 初始化滚动到底部按钮的事件绑定（同时绑定 scroll 监听供全场景使用） */
function initScrollToBottomBtn() {
  // 确保 scroll 监听在页面加载时就绑定（无论流式/非流式模式）
  ensureScrollListener();
  const btn = document.getElementById('scrollToBottomBtn');
  if (!btn || btn.dataset.bound) return;
  btn.dataset.bound = '1';

  // 恢复保存的按钮位置（插件级存储；旧 localStorage 值首次读取时迁移）
  const SCROLL_BTN_POS_KEY = 'scrollBtnPosition';
  let posDirty = false;
  const applySavedPos = (pos) => {
    const valid = (pos === 'left' || pos === 'center' || pos === 'right') ? pos : 'center';
    btn.classList.remove('pos-left', 'pos-center', 'pos-right');
    btn.classList.add(`pos-${valid}`);
  };
  btn.classList.add('pos-center');
  void getUiPref(SCROLL_BTN_POS_KEY, SCROLL_BTN_POS_KEY, 'center').then((savedPos) => {
    if (posDirty) return;
    applySavedPos(savedPos);
  });

  // ---------- 拖拽相关状态 ----------
  let dragActive = false;      // 是否正在拖拽
  let dragStartX = 0;         // 拖拽起始指针 X（页面坐标）
  let dragStartLeft = 0;      // 拖拽起始按钮 left（相对于容器）
  let dragMoved = false;      // 本次是否发生实质拖拽（>3px）
  let dragLastLeft = 0;       // 拖拽过程中最后记录的 left
  let dragStarted = false;    // 是否已从 CSS 类切换为内联 left

  /** 拖拽结束 → 吸附到最近的三个位置之一 */
  function snapToNearest() {
    const container = document.getElementById('chatContainer');
    if (!container) return;
    const cw = container.clientWidth;
    // 三档：左 1/6，中 1/2，右 5/6
    const positions = { left: cw / 6, center: cw / 2, right: cw * 5 / 6 };
    let best = 'center';
    let bestDist = Infinity;
    for (const [key, val] of Object.entries(positions)) {
      const dist = Math.abs(dragLastLeft - val);
      if (dist < bestDist) { bestDist = dist; best = key; }
    }
    // 应用位置类（清除旧类、内联样式，设置新类）
    posDirty = true;
    btn.classList.remove('pos-left', 'pos-center', 'pos-right');
    btn.classList.add(`pos-${best}`);
    btn.style.left = '';
    btn.style.marginLeft = '';
    btn.style.right = '';
    // 持久化到插件级存储
    setUiPref(SCROLL_BTN_POS_KEY, best);
  }

  /** 切换到内联 left 以便自由拖拽（仅在首次实质移动时调用） */
  function switchToInlineLeft() {
    posDirty = true;
    const container = document.getElementById('chatContainer');
    const btnRect = btn.getBoundingClientRect();
    const containerRect = container ? container.getBoundingClientRect() : null;
    const currentLeft = containerRect ? btnRect.left - containerRect.left + btnRect.width / 2 : dragStartX;
    btn.classList.remove('pos-left', 'pos-center', 'pos-right');
    btn.style.left = `${currentLeft}px`;
    btn.style.marginLeft = '0';
    btn.style.right = 'auto';
    btn.classList.add('dragging');
    dragStartLeft = currentLeft;
    dragStarted = true;
  }

  /** 拖拽开始：纯记录坐标，不改变 CSS，避免纯点击时晃动 */
  function onDragStart(e) {
    // 只响应主按键（鼠标左键）或触摸
    if (e.type === 'mousedown' && e.button !== 0) return;
    e.preventDefault();
    dragActive = true;
    dragMoved = false;
    dragStarted = false;
    dragStartX = e.touches ? e.touches[0].clientX : e.clientX;
  }

  /** 拖拽移动：首次移动 > 3px 时才从 CSS 类切换到内联 left */
  function onDragMove(e) {
    if (!dragActive) return;
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    if (!dragStarted) {
      // 还未切换为内联 left：检查是否已移动超过阈值
      if (Math.abs(clientX - dragStartX) <= 3) return;
      dragMoved = true;
      switchToInlineLeft();
    }
    const container = document.getElementById('chatContainer');
    if (!container) return;
    const containerRect = container.getBoundingClientRect();
    let newLeft = dragStartLeft + (clientX - dragStartX);
    // 边界限制：按钮左边缘不低于 0，右边缘不超出容器
    const halfW = btn.offsetWidth / 2;
    newLeft = Math.max(halfW, Math.min(containerRect.width - halfW, newLeft));
    dragLastLeft = newLeft;
    btn.style.left = `${newLeft}px`;
  }

  /** 拖拽结束：已拖拽则吸附，未拖拽则直接滚到底部 */
  function onDragEnd() {
    if (!dragActive) return;
    dragActive = false;
    if (dragMoved) {
      // 发生了实质拖拽 → 吸附到最近位置
      btn.classList.remove('dragging');
      snapToNearest();
    } else {
      // 纯点击（无拖拽）→ 直接滚到底部，不经过 click 事件
      if (dragStarted) {
        // 切换过内联但没有实质移动（理论上不应发生，做防护）
        btn.classList.remove('dragging');
        btn.style.left = '';
        btn.style.marginLeft = '';
        btn.style.right = '';
      }
      const cc = document.getElementById('chatContainer');
      if (cc) {
        _userScrolledUp = false;
        _hasPendingContent = false;
        updateScrollButtonState();
        scrollToBottomReliably(cc);
      }
    }
    dragMoved = false;
    dragStarted = false;
  }

  // 绑定拖拽事件
  btn.addEventListener('mousedown', onDragStart);
  btn.addEventListener('touchstart', onDragStart, { passive: false });
  document.addEventListener('mousemove', onDragMove);
  document.addEventListener('touchmove', onDragMove, { passive: false });
  document.addEventListener('mouseup', onDragEnd);
  document.addEventListener('touchend', onDragEnd);

  // 初始化后立即更新按钮状态（处理页面刷新/恢复会话等场景）
  updateScrollButtonState();
}

/**
 * 非流式内容到达时：若用户已上滚，标记有待处理内容并显示静态 badge
 * 供 chat-manager.js 在非流式 addMessage 后调用
 */
function notifyNonStreamContentArrived() {
  ensureScrollListener();
  const cc = document.getElementById('chatContainer');
  if (!cc) return;
  const atBottom = cc.scrollHeight - cc.scrollTop - cc.clientHeight < 80;
  if (!atBottom) {
    _hasPendingContent = true;
  }
  updateScrollButtonState();
}

/**
 * 按节点状态筛选思考过程内的工具卡片
 * @param {HTMLElement} processHistory - .thinking-process 元素
 * @param {string} filter - 'all' | 'success' | 'failed'
 */
function applyNodeFilter(processHistory, filter) {
  const processContent = processHistory.querySelector('.thinking-process-content');
  if (!processContent) return;
  processHistory.dataset.activeFilter = filter;
  // 更新统计项高亮
  processHistory.querySelectorAll('.thinking-process-stat[data-filter]').forEach(s => {
    s.classList.toggle('active', s.dataset.filter === filter);
  });
  const matchFilter = (status) => filter === 'all' || status === filter;
  // 筛选 tool-call-item（preselect-card 始终保留，非工具节点不参与筛选）
  processContent.querySelectorAll('.tool-call-item').forEach(item => {
    if (item.classList.contains('preselect-card')) return;
    item.style.display = matchFilter(item.dataset.status) ? '' : 'none';
  });
  // 思考结果块（badge + 跟随的思考内容）对应 api_call 节点，仅在调用成功时产生，
  // 按 success 状态参与筛选（兼容旧缓存 HTML 无 status 标记：默认 success）
  processContent.querySelectorAll('.thinking-badge').forEach(badge => {
    const visible = matchFilter(badge.dataset.status || 'success');
    badge.style.display = visible ? '' : 'none';
    // 思考内容块与其 badge 同步显隐
    const content = badge.nextElementSibling;
    if (content && content.classList.contains('thinking-content')) {
      content.style.display = visible ? '' : 'none';
    }
  });
  // 无 badge 跟随的孤立思考内容（历史数据）同样按 success 节点筛选
  processContent.querySelectorAll('.thinking-content').forEach(content => {
    const prev = content.previousElementSibling;
    if (prev && prev.classList.contains('thinking-badge')) return;
    content.style.display = matchFilter('success') ? '' : 'none';
  });
  // 折叠分组的标题统计与显隐需要跟随筛选结果（无匹配卡片时隐藏整个分组）
  refreshToolGroupHeaders(processHistory);
}

/**
 * 绑定思考过程折叠头点击：点击统计数字按状态筛选，点击其他区域折叠/展开
 * 供 finalizeStreamingMessage 与 rebindAllMessages 共用
 * @param {HTMLElement} header - .thinking-process-header 元素
 */
export function bindProcessHeaderClick(header) {
  if (!header || header._filterBound) return;
  header._filterBound = true;
  // 只给"成功/失败"统计项标记 data-filter（总节点为纯展示，不参与筛选）
  const filters = ['', 'success', 'failed'];
  header.querySelectorAll('.thinking-process-stat').forEach((s, i) => {
    if (filters[i]) {
      s.dataset.filter = filters[i];
      s.classList.add('filterable');
    }
  });
  // Token 统计项标记可点击
  header.querySelectorAll('.token-stat').forEach(s => {
    s.style.cursor = 'pointer';
  });
  header.addEventListener('click', (e) => {
    // Ctrl/Meta + Click 用于复制，不触发筛选或折叠
    if (e.ctrlKey || e.metaKey) return;
    const stat = e.target.closest('.thinking-process-stat');
    const processHistory = header.closest('.thinking-process');
    if (!processHistory) return;
    // Token 统计点击：弹出明细弹窗
    if (stat && stat.classList.contains('token-stat')) {
      const messageEl = processHistory.closest('.message');
      if (messageEl) {
        try {
          const log = getMessageExecutionLog(messageEl);
          const tokenSummary = aggregateTokenUsage(log);
          if (tokenSummary) {
            showTokenPopup(tokenSummary, stat);
          }
        } catch {}
      }
      return;
    }
    if (stat && stat.dataset.filter) {
      // 成功/失败：点击切换筛选，再次点击已激活的项则取消（恢复显示全部）
      const nextFilter = (processHistory.dataset.activeFilter === stat.dataset.filter) ? 'all' : stat.dataset.filter;
      applyNodeFilter(processHistory, nextFilter);
    } else {
      // 点击总节点（不参与筛选）或其他区域：折叠/展开
      processHistory.classList.toggle('collapsed');
    }
  });
  // 恢复筛选态（rebind 后从 dataset 恢复）；无筛选时显示全部且不选中任何统计项
  const processHistory = header.closest('.thinking-process');
  if (processHistory) {
    applyNodeFilter(processHistory, processHistory.dataset.activeFilter || 'all');
  }
}

/**
 * 刷新 Agent 名称缓存
 */
export async function refreshAgentNames() {
  try {
    const { getAllAgents } = await import('./agent-store.js');
    const agents = await getAllAgents();
    agentNameCache.clear();
    for (const a of agents) {
      agentNameCache.set(a.id, a.name || a.id);
    }
  } catch (e) {
    // 静默失败
  }
}

/**
 * 根据 agentId 获取 agent 名称，找不到则返回 id 本身
 */
function getAgentName(agentId) {
  return agentNameCache.get(agentId) || agentId;
}
// 导出函数改为按需加载，避免 chat-export 的 docx 依赖进入首屏 chunk（PERF-05）
import logger from '../shared/logger.js';

// 从 chat-manager.js 反向导入（依赖注入方向：chat-manager → chat-streaming）
// 注意：ES Module 循环依赖安全，只要不在模块顶层立即调用即可
import {
  extractTextContent,
  deleteMessage,
  bindExecutionLogDelegate,
  bindReflectionBadgeDelegate,
  showCommandTerminateDialog,
} from './chat-manager.js';

// ============================================================
// 流式输出共享状态（由本模块统一持有）
// ============================================================

const _streamingElements = new Map();  // sessionId -> HTMLElement
const _streamedContentMap = new Map();  // sessionId -> accumulated content string
let _pendingPreselectLog = null;  // 缓存的预筛选日志，STREAM_START 时添加到流式元素

let _thinkingStartTime = 0;

let _processStartTime = 0;

let _reasoningContent = '';

// ============================================================
// 状态访问器（供 chat-manager.js 的 callApi 使用，避免直接操作内部变量）
// ============================================================

/**
 * 创建按 sessionId 隔离的流式元素访问器（防止多会话并行时串台）
 * @param {string} sessionId - 会话 ID
 * @returns {(val?: HTMLElement) => HTMLElement|null} val 为 undefined 时返回当前元素，否则设置并返回
 */
export function createStreamingElementAccessor(sessionId) {
  return (val) => {
    if (val === undefined) return _streamingElements.get(sessionId) || null;
    _streamingElements.set(sessionId, val);
    return val;
  };
}

/**
 * 删除指定会话的所有流式状态（callApi 清理时调用）
 * 气泡快照也属于「这一轮流式记账」：正常错误路径只删气泡、不走 finalize，
 * 不一起清就得留到 TTL 才过期 —— 白占 storage.session，还把作废的一轮
 * 留在能被下一次接管读回的位置上。
 */
export function deleteStreamingState(sessionId) {
  _streamingElements.delete(sessionId);
  _streamedContentMap.delete(sessionId);
  clearStreamSnapshot(sessionId);
}

/** 获取指定会话的累积流式内容（reconnectStreamingElement 内部使用，外部一般通过局部变量） */
export function getStreamedContent(sessionId) {
  return _streamedContentMap.get(sessionId) || '';
}

/**
 * 设置指定会话的累积流式内容。
 * 顺带排一次气泡快照：抓拍要跟着正文走，不能只跟着 DOM 更新走 —— 用户切到别的
 * 会话时气泡脱离文档，chat-manager 会跳过 updateStreamingMessage（只往 Map 里攒正文），
 * 只挂在 DOM 更新上的话「切走 → 再关掉面板」这一整条路径一个快照都没有，重开时无从还原。
 * 清零时反过来：把节流窗口里攒着的抓拍撤掉，别让它带着空正文落盘顶掉上一轮的有效快照。
 */
export function setStreamedContent(sessionId, content) {
  _streamedContentMap.set(sessionId, content);
  if (!content) {
    cancelPendingStreamSnapshot(sessionId);
    return;
  }
  snapshotStreamingBubble(_streamingElements.get(sessionId));
}

/** 获取缓存的预筛选日志 */
export function getPendingPreselectLog() {
  return _pendingPreselectLog;
}

/** 设置缓存的预筛选日志 */
export function setPendingPreselectLog(log) {
  _pendingPreselectLog = log;
}

/** 获取思考开始时间戳 */
export function getThinkingStartTime() {
  return _thinkingStartTime;
}

/** 设置思考开始时间戳 */
export function setThinkingStartTime(ts) {
  _thinkingStartTime = ts;
}

/** 获取处理开始时间戳 */
export function getProcessStartTime() {
  return _processStartTime;
}

/** 设置处理开始时间戳 */
export function setProcessStartTime(ts) {
  _processStartTime = ts;
}

/** 获取推理内容 */
export function getReasoningContent() {
  return _reasoningContent;
}

/** 设置推理内容 */
export function setReasoningContent(content) {
  _reasoningContent = content;
}

// ============================================================
// 流式消息创建与更新
// ============================================================

/**
 * 思考指示器内部标记（初始那份与后续轮次共用，避免两处标记各自演化）
 * @returns {string}
 */
function thinkingIndicatorHtml() {
  return `
    <svg class="thinking-icon pulse-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M12 2a3 3 0 0 0-3 3v1a3 3 0 0 0 3 3 3 3 0 0 1 3 3v1a3 3 0 0 1-3 3 3 3 0 0 0-3 3v1a3 3 0 0 0 3 3"/>
      <circle cx="8" cy="12" r="1.5"/>
      <circle cx="16" cy="12" r="1.5"/>
    </svg>
    <div class="thinking-dots">
      <span></span><span></span><span></span>
    </div>
    <span class="thinking-label">${t('chatStream.thinking')}</span>
    <button class="streaming-stop-btn" title="${t('chatStream.stopGenerating')}">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
      </svg>
    </button>
  `;
}

/**
 * 给指示器上的停止按钮接线（初始与后续轮次同一口径）。
 * 必须全量绑：多轮 ReAct 的气泡里上一轮只是被加了 .hidden（节点还在），
 * 于是同时存在多颗停止按钮，DOM 顺序第一颗往往是看不见的那轮 ——
 * 只 querySelector 单颗就会把监听挂在用户点不到的按钮上。
 */
function bindStreamingStopButton(scope) {
  if (!scope) return;
  scope.querySelectorAll('.streaming-stop-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      cancelStreamingTask(btn);
    });
  });
}

/**
 * 创建流式消息容器（包含思考指示器、停止按钮）
 * @param {string} [targetSessionId] - 目标会话 ID，仅当与当前活跃会话匹配时才挂载到 DOM
 *   不传则始终挂载到 DOM（兼容旧调用）
 * @returns {HTMLElement} 流式消息 wrapper
 */
export function addStreamingMessage(targetSessionId) {
  const chatContainer = document.getElementById('chatContainer');
  const wrapper = document.createElement('div');
  wrapper.className = 'message-wrapper assistant streaming';
  const messageId = 'msg_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 8);
  wrapper.dataset.messageId = messageId;
  wrapper.dataset.sessionId = targetSessionId || '';
  wrapper.innerHTML = `
    <div class="message-content">
      <div class="stream-content"></div>
      <div class="thinking-indicator">${thinkingIndicatorHtml()}</div>
      <div class="stream-status hidden"></div>
    </div>
  `;

  const shouldMount = !targetSessionId || targetSessionId === state.activeSessionId;
  if (shouldMount && chatContainer) {
    chatContainer.appendChild(wrapper);
    resetScrollState(); // 新流式消息开始，重置滚动状态
    updateScrollButtonState(); // 初始隐藏按钮
    requestAnimationFrame(() => {
      autoScrollToBottom(chatContainer, { force: true });
    });
  }

  bindStreamingStopButton(wrapper);

  return wrapper;
}

/**
 * 气泡内容变了就排一次快照（节流在 stream-snapshot 里）。
 * sessionId / callId 都取自身 dataset：正常路径与接管路径都在建气泡时写好，
 * 两处共用同一个抓拍点，不必各自再传一遍。
 * @param {HTMLElement} element 流式消息 wrapper
 */
function snapshotStreamingBubble(element) {
  const sessionId = element?.dataset?.sessionId;
  const callId = element?.dataset?.callId;
  if (!sessionId || !callId) return;
  scheduleStreamSnapshot(sessionId, callId, () => ({
    html: element.innerHTML,
    accumulated: getStreamedContent(sessionId),
  }));
}

/**
 * 还原面板脱落期间的气泡快照（接管新实例用）。
 * innerHTML 一换，绑在旧节点上的事件全丢，这里只补回「活气泡」必需的那几件：
 * 停止按钮、工具卡片折叠、长结果展开。代码块复制走 document 委托，无需逐个绑。
 * @param {HTMLElement} element 流式消息 wrapper
 * @param {string} html 快照里的气泡 innerHTML
 * @returns {boolean} 是否还原成功（空 HTML / 非法元素返回 false）
 */
export function applyStreamSnapshot(element, html) {
  if (!element || !html) return false;
  element.innerHTML = html;

  bindStreamingStopButton(element);
  // 快照可能抓在轮次活动态中途：先清掉临时「思考中/输出中」活动痕迹再归一化分组
  _clearRoundActivity(element);
  normalizeToolCallGroups(element);
  refreshToolGroupHeaders(element);
  bindToolGroupHeaders(element);

  element.querySelectorAll('.tool-call-header').forEach((header) => {
    header.addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey) return;
      header.closest('.tool-call-item')?.classList.toggle('expanded');
    });
  });

  element.querySelectorAll('.tool-call-result').forEach((resultDiv) => {
    const codeBlock = resultDiv.querySelector('code');
    const fullContent = codeBlock?.dataset.fullContent;
    if (!fullContent || fullContent.length <= 500) return;
    const preview = codeBlock.textContent || '';
    let isExpanded = false;
    resultDiv.style.cursor = 'pointer';
    resultDiv.addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey) return;
      e.stopPropagation();
      isExpanded = !isExpanded;
      codeBlock.textContent = isExpanded ? fullContent : preview;
    });
  });

  addCodeCopyButtons();
  return true;
}

/**
 * 重试提示：就地把可见的「思考中」文案改成「正在重试 (n/m)」。
 * 正常流式路径与接管路径共用这一处，避免两套文案各自演化。
 * dataset.retrying 是标记位：首个数据块到达时由 updateStreamingMessage 恢复为「输出中」。
 * @param {HTMLElement} element 流式消息 wrapper
 * @param {number} attempt 当前重试次数
 * @param {number} maxRetries 最大重试次数
 * @returns {boolean} 是否写到了可见指示器上
 */
export function markStreamingRetrying(element, attempt, maxRetries) {
  const label = element?.querySelector('.thinking-indicator:not(.hidden) .thinking-label');
  if (!label) return false;
  label.textContent = t('chatStream.retrying', { attempt, max: maxRetries });
  label.dataset.retrying = '1';
  return true;
}

/**
 * 新一轮思考开始：在 stream-content 末尾补一个可见的思考指示器。
 * 上一轮的指示器已由 appendToolCallItems 隐藏并移除，不补就会出现
 * 「工具执行完到下一段输出之间界面是死的」。
 * @param {HTMLElement} element 流式消息 wrapper
 * @returns {HTMLElement|null} 已有可见指示器时返回 null（与正常路径一致，不重复挂）
 */
export function appendThinkingIndicator(element) {
  const contentDiv = element?.querySelector('.stream-content');
  if (!contentDiv) return null;
  if (element.querySelector('.thinking-indicator:not(.hidden)')) return null;
  const node = document.createElement('div');
  node.className = 'thinking-indicator';
  node.innerHTML = thinkingIndicatorHtml();
  contentDiv.appendChild(node);
  bindStreamingStopButton(node);
  return node;
}

function _roundActivityText(phase) {
  return phase === 'outputting' ? t('chatStream.outputting') : t('chatStream.thinking');
}

/** 在工具卡片标题栏/分组标题上显示临时轮次状态，避免独立「思考中」整行反复插入消失造成跳动 */
function _renderToolCardRoundActivity(card, phase) {
  if (!card) return;
  let el = card.querySelector('.tool-call-round-activity');
  if (!el) {
    el = document.createElement('span');
    el.className = 'tool-call-round-activity';
    const header = card.querySelector('.tool-call-header');
    const chevron = header?.querySelector('.tool-call-chevron');
    if (chevron) chevron.before(el);
    else if (header) header.appendChild(el);
  }
  el.innerHTML = `<span class="tool-call-round-spinner"></span><span>${_roundActivityText(phase)}</span>`;
}

function _setRoundActivity(element, host, phase) {
  if (!element || !host) return;
  if (element._roundActivityHost === host && element._roundActivityPhase === phase) return;
  _clearRoundActivity(element);
  element._roundActivityHost = host;
  element._roundActivityPhase = phase;
  if (host.classList.contains('tool-call-group')) {
    host._roundActivity = phase;
    updateToolGroupHeader(host);
  } else {
    _renderToolCardRoundActivity(host, phase);
  }
}

function _clearRoundActivity(element) {
  if (!element) return;
  const host = element._roundActivityHost;
  if (host) {
    if (host.classList.contains('tool-call-group')) {
      delete host._roundActivity;
      updateToolGroupHeader(host);
    }
    delete element._roundActivityHost;
    delete element._roundActivityPhase;
  }
  element.querySelectorAll('.tool-call-round-activity').forEach(el => el.remove());
  element.querySelectorAll('.tool-call-group').forEach(group => {
    if (!group._roundActivity) return;
    delete group._roundActivity;
    updateToolGroupHeader(group);
  });
}

function _getLastMeaningfulStreamNode(contentDiv) {
  let node = contentDiv?.lastChild;
  while (node && _isIgnorableToolGroupNode(node)) node = node.previousSibling;
  return node;
}

/**
 * 新一轮思考开始：连续工具调用阶段把「思考中」显示在已有工具卡片/分组头部，
 * 不再额外插入整行指示器，避免每条命令之间 46px 高度反复出现/消失造成界面跳动。
 * 没有可复用的工具节点时仍按原逻辑插入独立思考指示器。
 * @param {HTMLElement} element 流式消息 wrapper
 * @returns {HTMLElement|null}
 */
export function beginThinkingRound(element) {
  if (!element) return null;
  if (element.querySelector('.thinking-indicator:not(.hidden)')) return null;
  const contentDiv = element.querySelector('.stream-content');
  if (!contentDiv) return null;
  const last = _getLastMeaningfulStreamNode(contentDiv);
  if (last && last.nodeType === 1) {
    if (last.classList.contains('tool-call-group')) {
      _setRoundActivity(element, last, 'thinking');
      return last.querySelector('.tool-call-group-header');
    }
    if (_isGroupableToolCard(last)) {
      _setRoundActivity(element, last, 'thinking');
      return last.querySelector('.tool-call-header');
    }
  }
  return appendThinkingIndicator(element);
}

/**
 * 一轮思考收口：把「思考结果」badge 插进 .stream-content 里的正确位置。
 * 落位口径必须和 updateStreamingMessage 的查找一致（它认「可见指示器」或
 * 「stream-content 里最后一个 badge 的下一个兄弟」）——badge 掉到 .stream-content
 * 外面就两条全落空，之后每条增量都另 append 一整份全量正文，界面上同一段话重复好几遍。
 * @param {HTMLElement} contentDiv .stream-content
 * @param {HTMLElement} badge 待插入的思考结果 badge
 * @param {HTMLElement} visibleThinking 本轮被收口的思考指示器（第一轮时它在 contentDiv 外）
 */
function insertThinkingBadge(contentDiv, badge, visibleThinking) {
  if (contentDiv.contains(visibleThinking)) {
    // 指示器在 stream-content 内：badge 插在当前轮正文与指示器之间
    const prevSibling = visibleThinking.previousElementSibling;
    if (prevSibling && prevSibling.classList.contains('thinking-content')) {
      contentDiv.insertBefore(badge, prevSibling);
    } else {
      contentDiv.insertBefore(badge, visibleThinking);
    }
    return;
  }

  // 指示器在 message-content 里（第一轮）：badge 要跟着本轮正文落在 stream-content 内
  const thinkingContents = contentDiv.querySelectorAll('.thinking-content');
  const lastContent = thinkingContents[thinkingContents.length - 1];
  const nextSibling = lastContent ? lastContent.nextElementSibling : null;
  if (lastContent && (!nextSibling || !nextSibling.classList.contains('thinking-badge'))) {
    contentDiv.insertBefore(badge, lastContent);
  } else {
    contentDiv.appendChild(badge);
  }
}

/**
 * 判断思考内容容器里是否有实际可见内容。
 * 空容器（例如只有空白的 chunk 或被清理后的节点）不能当作「有正文」：
 * 否则耗时会被挂到空容器上，CSS 的 float:right 会让它跑到整行最右侧。
 * @param {HTMLElement|null} el .thinking-content 容器
 * @returns {boolean}
 */
export function thinkingContentHasContent(el) {
  if (!el) return false;
  const clone = el.cloneNode(true);
  // 历史恢复后 badge 可能已并入正文内部，判断正文不能把图标/耗时算进去
  clone.querySelectorAll('.thinking-badge').forEach(b => b.remove());
  if ((clone.textContent || '').replace(/[\s\u200b\u3000]+/g, '')) return true;
  return !!clone.querySelector('img, video, canvas, svg, table, .mermaid');
}

/**
 * 修复历史 HTML 里「空 thinking-content 被挂了 data-duration」的旧数据：
 * 耗时挪回 badge（显示在左侧）并移除空容器。
 * @param {HTMLElement} scope - 消息或容器元素
 */
export function repairEmptyThinkingDurations(scope) {
  if (!scope || typeof scope.querySelectorAll !== 'function') return;
  scope.querySelectorAll('.thinking-content[data-duration]').forEach(content => {
    if (thinkingContentHasContent(content)) return;
    const duration = content.dataset.duration;
    delete content.dataset.duration;
    const prev = content.previousElementSibling;
    if (prev && prev.classList.contains('thinking-badge') && duration && !prev.querySelector('.thinking-duration')) {
      const span = document.createElement('span');
      span.className = 'thinking-duration';
      span.textContent = duration;
      prev.appendChild(span);
    }
    content.remove();
  });
}

/**
 * 把耗时交给紧随其后的思考正文：CSS 会把它渲染到首行末尾右侧（类似工具行的耗时列）。
 * 若这一轮没有正文（只发起了工具调用），耗时直接跟在图标后面，
 * 让「这里发生过一次思考」留在时间线上，而不是整行消失。
 */
function applyThinkingDuration(badge, duration) {
  let next = badge.nextElementSibling;
  // 空正文容器不参与耗时展示：移除它，避免 badge 被 :has(+ .thinking-content) 影响
  if (next && next.classList.contains('thinking-content') && !thinkingContentHasContent(next)) {
    next.remove();
    next = badge.nextElementSibling;
  }
  const hasContent = !!next && next.classList.contains('thinking-content') && thinkingContentHasContent(next);
  if (!duration) {
    // 既没有正文、也没有耗时，图标说明不了任何信息
    if (!hasContent) badge.remove();
    return;
  }
  if (hasContent) {
    next.dataset.duration = duration;
    return;
  }
  const span = document.createElement('span');
  span.className = 'thinking-duration';
  span.textContent = duration;
  badge.appendChild(span);
}

/**
 * 把已登记的流式气泡挂回会话区末尾（接管路径专用，只挪位置不动内容）。
 * 与 reconnectStreamingElement 的区别：接管气泡一直是活的（镜像每条增量都在原地
 * 更新），既不需要回填正文，也不能把可见指示器收成「思考结果」——那颗指示器上
 * 挂着「输出中」文案和停止按钮，收掉就是「还在输出但界面看着像已结束、也停不下来」。
 * @param {string} sessionId - 会话 ID
 * @returns {boolean} 是否完成挂载
 */
export function mountStreamingElement(sessionId) {
  const el = _streamingElements.get(sessionId);
  if (!el) return false;
  if (el.dataset.sessionId && el.dataset.sessionId !== sessionId) return false;

  const chatContainer = document.getElementById('chatContainer');
  if (!chatContainer) return false;

  chatContainer.appendChild(el);
  requestAnimationFrame(() => {
    chatContainer.scrollTop = chatContainer.scrollHeight;
  });
  return true;
}

/**
 * 重连流式元素：将旧元素重新插入 DOM，并补充脱落后缺失的文本内容
 * @param {string} sessionId - 会话 ID
 */
export function reconnectStreamingElement(sessionId) {
  const oldEl = _streamingElements.get(sessionId);
  if (!oldEl) {
    return;
  }

  if (oldEl.dataset.sessionId && oldEl.dataset.sessionId !== sessionId) {
    return;
  }

  const chatContainer = document.getElementById('chatContainer');
  if (!chatContainer) return;

  chatContainer.appendChild(oldEl);

  // 补充脱落后缺失的文本内容（STREAM_CHUNK 在脱落期间跳过了 DOM 更新）
  const accumulated = _streamedContentMap.get(sessionId) || '';
  if (accumulated) {
    updateStreamingMessage(oldEl, accumulated);

    // 关闭当前可见的思考指示器：正常 ReAct 流程中，每次 STREAM_TOOL_CALL 之后
    // 会由 appendToolCallItems 隐藏思考指示器并插入"思考结果"badge。但元素脱落期间
    // 如果错过了工具调用（或当前轮次没有工具调用），思考指示器会残留在可见状态。
    // 这会导致后续 STREAM_START 触发 "已有可见的思考指示器" 警告并跳过创建新指示器。
    // 主动隐藏残留指示器，确保后续迭代能正常创建新的思考指示器。
    // 注意：仅在 accumulated 非空时才执行，避免在内容被 STREAM_START 重置后
    // 创建出"有 badge 但无对应思考内容"的空洞。
    const contentDiv = oldEl.querySelector('.stream-content');
    const visibleIndicators = oldEl.querySelectorAll('.thinking-indicator:not(.hidden)');
    visibleIndicators.forEach(indicator => {
      indicator.classList.add('hidden');
      if (!contentDiv) return;
      const badge = document.createElement('span');
      badge.className = 'thinking-badge';
      badge.dataset.status = 'success';
      badge.innerHTML = '<svg class="thinking-icon-static" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2a3 3 0 0 0-3 3v1a3 3 0 0 0 3 3 3 3 0 0 1 3 3v1a3 3 0 0 1-3 3 3 3 0 0 0-3 3v1a3 3 0 0 0 3 3"/><circle cx="8" cy="12" r="1.5"/><circle cx="16" cy="12" r="1.5"/></svg>';
      insertThinkingBadge(contentDiv, badge, indicator);
    });
  }

  // 滚动到底部
  requestAnimationFrame(() => {
    chatContainer.scrollTop = chatContainer.scrollHeight;
  });
}

/**
 * ===== 流式增量渲染 =====
 * 已经完成的段落只渲染一次并留在 DOM 里，后续每个 chunk 只重渲染「最后一个未闭合的段落」。
 * 这样做既保留 30ms 的更新节奏和完整内容，又避免每次都对全文做 Markdown 解析 + sanitize + innerHTML。
 * 每个轮次边界（工具调用 / 取消）都会调用 renderStreamingContentFull 做全文兜底，
 * 保证最终 DOM 与整段重渲染完全一致；历史消息与会话切回走的是各自既有路径。
 */
const _liteRenderStates = new WeakMap();
const LITE_RENDER_LOOKAHEAD_LINES = 5;

/** 找到/创建「本轮思考内容」容器，选择规则与旧实现逐条一致 */
function _ensureThinkingContent(element, preferEnd = false) {
  const contentDiv = element.querySelector('.stream-content');
  if (!contentDiv) return null;

  // 连续命令阶段正文必须落在工具分组/卡片之后，不能塞进分组 body
  if (preferEnd) {
    const lastEl = contentDiv.lastElementChild;
    if (lastEl && lastEl.classList.contains('thinking-content')) return lastEl;
    const wrapper = document.createElement('div');
    wrapper.className = 'thinking-content';
    contentDiv.appendChild(wrapper);
    return wrapper;
  }

  const visibleThinking = contentDiv.querySelector('.thinking-indicator:not(.hidden)')
    || element.querySelector('.thinking-indicator:not(.hidden)');

  if (visibleThinking) {
    if (contentDiv.contains(visibleThinking)) {
      const prevSibling = visibleThinking.previousElementSibling;
      if (prevSibling && prevSibling.classList.contains('thinking-content')) {
        return prevSibling;
      }
      const wrapper = document.createElement('div');
      wrapper.className = 'thinking-content';
      contentDiv.insertBefore(wrapper, visibleThinking);
      return wrapper;
    }

    const thinkingContents = contentDiv.querySelectorAll('.thinking-content');
    if (thinkingContents.length === 0) {
      const wrapper = document.createElement('div');
      wrapper.className = 'thinking-content';
      contentDiv.appendChild(wrapper);
      return wrapper;
    }
    const lastContent = thinkingContents[thinkingContents.length - 1];
    const nextSibling = lastContent.nextElementSibling;
    if (!nextSibling || !nextSibling.classList.contains('thinking-badge')) {
      return lastContent;
    }
    const wrapper = document.createElement('div');
    wrapper.className = 'thinking-content';
    contentDiv.appendChild(wrapper);
    return wrapper;
  }

  const badges = contentDiv.querySelectorAll('.thinking-badge');
  if (badges.length > 0) {
    const lastBadge = badges[badges.length - 1];
    const contentAfter = lastBadge.nextElementSibling;
    if (contentAfter && contentAfter.classList.contains('thinking-content')) {
      return contentAfter;
    }
    const wrapper = document.createElement('div');
    wrapper.className = 'thinking-content';
    lastBadge.after(wrapper);
    return wrapper;
  }

  // 与旧实现一致：既无 badge 也无指示器时新建容器
  const wrapper = document.createElement('div');
  wrapper.className = 'thinking-content';
  contentDiv.appendChild(wrapper);
  return wrapper;
}

/**
 * 块延续行判定：列表 / 引用 / 表格 / 缩进代码块 / 块级 HTML / 链接引用定义。
 * 在这些位置切块会改变 Markdown 语义，因此不能作为增量渲染的切点。
 */
function _isBlockContinuation(line) {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (/^(```|~~~)/.test(trimmed)) return true;
  if (/^([-*+]|\d+[.)])\s/.test(trimmed)) return true;
  if (/^>/.test(trimmed)) return true;
  if (/^\|/.test(trimmed)) return true;
  if (/^\s{2,}\S/.test(line)) return true;
  // 块级 HTML（<details>/<div>/<table>…）与链接引用定义（[1]: url）都是「跨空行」的块：
  // 从中间切开会让两半各自解析 —— HTML 半截被当正文、引用定义与使用处分离导致链接失效
  if (trimmed.startsWith('<')) return true;
  if (/^\[[^\]]+\]:/.test(trimmed)) return true;
  return false;
}

/**
 * 从 start 之后找最后一个可安全切块的位置：
 * 空行、不在代码围栏内、且前后都不是块延续行。找不到就返回 start（只重渲尾部）。
 * start 必须是 0 或上一次的 cut —— 这两处都在代码围栏之外，所以围栏状态从「关闭」起算。
 */
function _findStableCut(content, start) {
  let pos = start;
  let open = false;
  let cut = start;
  let prevNonEmptyLine = '';

  while (pos <= content.length) {
    const nl = content.indexOf('\n', pos);
    const lineEnd = nl === -1 ? content.length : nl;
    const line = content.slice(pos, lineEnd);
    const trimmed = line.trim();
    const isFenceLine = trimmed.startsWith('```') || trimmed.startsWith('~~~');

    if (isFenceLine) open = !open;

    if (!open && !isFenceLine && trimmed === '') {
      // 向后看下一行非空内容（最多看几行，避免极端内容的重复扫描）
      let nextLine = '';
      let q = nl === -1 ? content.length : nl + 1;
      for (let i = 0; i < LITE_RENDER_LOOKAHEAD_LINES && q < content.length; i++) {
        const n2 = content.indexOf('\n', q);
        const e2 = n2 === -1 ? content.length : n2;
        const l2 = content.slice(q, e2);
        if (l2.trim()) {
          nextLine = l2;
          break;
        }
        q = e2 + 1;
        if (n2 === -1) break;
      }
      if (nextLine && !_isBlockContinuation(nextLine) && !_isBlockContinuation(prevNonEmptyLine)) {
        cut = nl + 1;
      }
    }

    if (trimmed) prevNonEmptyLine = line;
    if (nl === -1) break;
    pos = nl + 1;
  }

  return cut;
}

function _htmlToFragment(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  return template.content;
}

/**
 * 把容器重建为「稳定前缀 + 尾部」两段结构：
 * 前缀一次渲染后不再动，尾部留给后续 chunk 反复重渲。
 * 首帧同样走这里（而不是整段渲染后把已渲染位置记成 content.length）：
 * 首帧经常停在半个代码块 / 半个段落里，从那里续写会把代码当成普通段落另起一段，
 * 也会把一个段落拆成两段。按稳定切点建结构后，两种情况都不会发生。
 * 容器里已有的旧节点（快照回填等）一并清掉，顺带收敛成单个 .markdown-body，
 * 与旧实现的 DOM 结构保持一致。
 */
function _rebuildLiteContent(container, content) {
  container.innerHTML = '';
  const body = document.createElement('div');
  body.className = 'markdown-body';
  container.appendChild(body);

  const cut = _findStableCut(content, 0);
  if (cut > 0) {
    body.appendChild(_htmlToFragment(formatMarkdown(content.slice(0, cut))));
  }

  let firstTailNode = null;
  const tail = content.slice(cut);
  if (tail) {
    const fragment = _htmlToFragment(formatMarkdown(tail));
    firstTailNode = fragment.firstChild;
    body.appendChild(fragment);
  }

  _liteRenderStates.set(container, { content, renderedChars: cut, firstTailNode, body });
}

function _renderLiteContent(container, fullContent) {
  const content = fullContent || '';
  const st = _liteRenderStates.get(container);

  // 首次渲染 / 内容被整体替换（反思修订、新一轮、快照回填）→ 重建
  if (!st || !content.startsWith(st.content)) {
    _rebuildLiteContent(container, content);
    return;
  }

  // 正文容器被外部换掉（快照回填 innerHTML）→ 旧状态里的尾部节点已脱离文档，必须重建
  const body = st.body;
  if (!body || body.parentNode !== container) {
    _rebuildLiteContent(container, content);
    return;
  }

  // 1. 移除上一次的尾部（只动尾部，已完成的段落保持不动）
  let node = st.firstTailNode;
  while (node) {
    const next = node.nextSibling;
    node.remove();
    node = next;
  }
  st.firstTailNode = null;

  // 2. 把新完成的段落一次性渲染进来
  const cut = _findStableCut(content, st.renderedChars);
  if (cut > st.renderedChars) {
    body.appendChild(_htmlToFragment(formatMarkdown(content.slice(st.renderedChars, cut))));
    st.renderedChars = cut;
  }

  // 3. 只重渲染最后一个未完成的段落
  const tail = content.slice(st.renderedChars);
  if (tail) {
    const fragment = _htmlToFragment(formatMarkdown(tail));
    st.firstTailNode = fragment.firstChild;
    body.appendChild(fragment);
  }

  st.content = content;
}

/**
 * 全文兜底渲染：轮次边界（工具调用 / 取消）调用。
 * 走与增量渲染同一套「稳定前缀 + 尾部」结构，既保证已累积内容一字不漏地渲染出来，
 * 也保证边界之后如果还有增量（同级轮次/反思续写），仍然可以安全地增量续写。
 */
export function renderStreamingContentFull(element, content) {
  if (!element || !content) return;
  const container = _ensureThinkingContent(element, !!element._roundActivityHost);
  if (!container) return;
  _rebuildLiteContent(container, content);
}

/**
 * 更新流式消息内容（增量渲染 Markdown）
 * 流式输出过程中思考指示器保持可见，仅在一轮思考完成后才隐藏并显示思考结果badge
 * 支持多轮 ReAct 迭代：每轮追加独立的思考标记
 */
export function updateStreamingMessage(element, fullContent) {
  const contentDiv = element.querySelector('.stream-content');
  if (!contentDiv) return;
  
  // 查找当前可见的思考指示器（判断是否正在思考中）
  // 优先查找 stream-content 内的指示器，然后查找 message-content 内的
  const visibleThinking = contentDiv.querySelector('.thinking-indicator:not(.hidden)')
    || element.querySelector('.thinking-indicator:not(.hidden)');

  // 连续工具调用阶段没有独立指示器：沿用卡片/分组标题上的活动态并切成"输出中"
  const inlineHost = element._roundActivityHost;
  if (!visibleThinking && inlineHost) {
    _setRoundActivity(element, inlineHost, 'outputting');
  }
  
  if (visibleThinking) {
    // 当前正在思考中：检查是否是第一次收到内容，如果是，将"思考中"改为"输出中"
    const thinkingLabel = visibleThinking.querySelector('.thinking-label');
    if (thinkingLabel && (thinkingLabel.textContent === t('chatStream.thinking') || thinkingLabel.dataset.retrying === '1')) {
      thinkingLabel.textContent = t('chatStream.outputting');
      delete thinkingLabel.dataset.retrying;
    }
  }

  const container = _ensureThinkingContent(element, !!inlineHost && !visibleThinking);
  if (container) _renderLiteContent(container, fullContent);
  
  snapshotStreamingBubble(element);

  // 自动滚动（等浏览器完成布局后再滚动，确保 scrollHeight 已更新）
  // 仅当该流式消息属于当前会话时才滚动，防止后台会话串台滚动
  if (element.isConnected) {
    requestAnimationFrame(() => {
      const chatContainer = document.getElementById('chatContainer');
      if (chatContainer) autoScrollToBottom(chatContainer);
    });
  }
}

// ============================================================
// 连续工具调用分组折叠
// 同一段流程中连续执行、中间没有思考正文的工具卡片收进一个折叠组：
// 默认收起只显示「执行了 N 条命令」摘要，最后一条还在跑时在组标题展示动态执行状态；
// 一旦中间夹杂了有内容的思考正文/其它流式内容，就断开分组重新开始。
// ============================================================

function _isGroupableToolCard(node) {
  return !!node && node.nodeType === 1
    && node.classList.contains('tool-call-item')
    && !node.classList.contains('preselect-card');
}

/** 卡片之间可被吸收进分组的中性节点：无正文的思考标记、空思考容器、已隐藏指示器、空白文本 */
function _isIgnorableToolGroupNode(node) {
  if (!node) return false;
  if (node.nodeType === 8) return true;
  if (node.nodeType === 3) return !node.nodeValue.trim();
  if (node.nodeType !== 1) return false;
  const el = node;
  if (el.classList.contains('tool-call-group')) return false;
  if (el.classList.contains('thinking-indicator')) return el.classList.contains('hidden');
  if (el.classList.contains('thinking-content')) return !thinkingContentHasContent(el);
  if (el.classList.contains('thinking-badge')) {
    const next = el.nextElementSibling;
    if (next && next.classList.contains('thinking-content') && thinkingContentHasContent(next)) return false;
    return true;
  }
  return false;
}

function _createToolGroupElement() {
  const group = document.createElement('div');
  group.className = 'tool-call-group' + (state.chatConfig?.streamExpandTools ? ' expanded' : '');
  group.innerHTML = `
    <div class="tool-call-group-header">
      <svg class="tool-call-group-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>
      </svg>
      <span class="tool-call-group-title"></span>
      <span class="tool-call-group-status"></span>
      <div class="tool-call-group-meta">
        <span class="tool-call-group-duration"></span>
        <svg class="tool-call-group-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>
      </div>
    </div>
    <div class="tool-call-group-body"></div>
  `;
  return group;
}

function _toolGroupBody(group) {
  return group ? group.querySelector('.tool-call-group-body') : null;
}

/**
 * 解析 shell 命令的顶层片段，保留分隔符信息并尊重引号/转义
 * @param {string} command
 * @returns {Array<{text:string,start:number,end:number,sepBefore:string}>}
 */
function _splitShellSegments(command) {
  const segments = [];
  let start = 0;
  let sepBefore = '';
  let quote = null;
  let escaped = false;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (escaped) { escaped = false; continue; }
    if (quote) {
      if (ch === quote) quote = null;
      else if (ch === '\\' && quote === '"') escaped = true;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '\\') { escaped = true; continue; }
    let sep = '';
    if (ch === '&' && command[i + 1] === '&') sep = '&&';
    else if (ch === '|' && command[i + 1] === '|') sep = '||';
    else if (ch === ';') sep = ';';
    else if (ch === '\n') sep = '\n';
    if (!sep) continue;
    segments.push({ text: command.slice(start, i), start, end: i, sepBefore });
    sepBefore = sep;
    start = i + sep.length;
    i += sep.length - 1;
  }
  segments.push({ text: command.slice(start), start, end: command.length, sepBefore });
  return segments;
}

// 单条 cd 至少需要省出这么多字符才值得裁剪，避免把 /tmp 这类短路径也变成 …/tmp
const CD_COMPACT_MIN_SAVED_CHARS = 8;

function _compactCdTarget(target, hadMultipleCds) {
  let raw = target.trim();
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
    raw = raw.slice(1, -1).trim();
  }
  if (!raw) return '';
  const normalized = raw.replace(/\\/g, '/').replace(/\/+$/, '');
  const parts = normalized.split('/').filter(Boolean);
  if (!parts.length) return normalized.startsWith('/') ? '/' : raw;
  const base = parts[parts.length - 1];
  // 连续 cd 链必须保留省略号以表示前面还有被折叠的 cd 段
  if (hadMultipleCds) return `…/${base}`;
  // 单条 cd：目标只有一个目录层级（如 /tmp、~、..、sub）时不做裁剪；
  // 多级路径也仅在裁剪后能明显节省宽度时才处理
  if (parts.length <= 1) return null;
  const compacted = `…/${base}`;
  return raw.length - compacted.length >= CD_COMPACT_MIN_SAVED_CHARS ? compacted : null;
}

/**
 * 精简执行命令开头的 cd 前缀：连续 cd 或很长的 cd 路径压缩为 `cd …/最后一级目录`，
 * 让真正要执行的命令在前面可见。仅影响展示文本，不修改实际命令。
 * @param {string} command
 * @returns {string}
 */
export function compactCdCommandForDisplay(command) {
  if (typeof command !== 'string') return command == null ? '' : String(command);
  const trimmed = command.trim();
  if (!/^cd(?:\s|$)/.test(trimmed)) return command;
  const segments = _splitShellSegments(command);
  const cds = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (i > 0 && seg.sepBefore === '||') break;
    if (!/^cd(?:\s|$)/.test(seg.text.trim())) break;
    cds.push(seg);
  }
  if (!cds.length) return command;
  const lastCd = cds[cds.length - 1];
  const match = lastCd.text.trim().match(/^cd\s+([\s\S]*)$/);
  if (!match) return command;
  let target = match[1].trim();
  if (/^--\s+/.test(target)) target = target.replace(/^--\s+/, '');
  const compactTarget = _compactCdTarget(target, cds.length > 1);
  // 单条且路径很短/仅一级目录时保持原命令展示
  if (!compactTarget) return command;
  const remainder = command.slice(lastCd.end).replace(/^\s+/, '');
  return remainder ? `cd ${compactTarget} ${remainder}` : `cd ${compactTarget}`;
}

/** 取工具卡片用于分组运行态展示的当前命令/操作摘要 */
function _toolCardRunningSummary(card) {
  if (!card) return '';
  const summary = card.querySelector('.tool-call-summary');
  const raw = (summary?.getAttribute('title') || summary?.textContent || '').trim();
  if (raw) {
    const normalized = raw.replace(/^\$\s*/, '').replace(/\s+/g, ' ');
    return compactCdCommandForDisplay(normalized);
  }
  return (card.querySelector('.tool-call-name')?.textContent || '').trim();
}

/** 取单张工具卡片的耗时（优先 data-duration，兼容旧快照里的格式化文本） */
function toolCardDurationMs(card) {
  if (!card) return 0;
  const raw = card.dataset?.duration;
  if (raw !== undefined && raw !== '' && Number.isFinite(Number(raw))) return Number(raw);
  const text = card.querySelector?.('.tool-result-duration')?.textContent?.trim();
  if (!text) return 0;
  const m = text.match(/^([\d.]+)\s*(ms|s|min|h)$/);
  if (!m) return 0;
  const value = parseFloat(m[1]);
  if (!Number.isFinite(value)) return 0;
  const unit = { ms: 1, s: 1000, min: 60000, h: 3600000 }[m[2]] || 0;
  return value * unit;
}

/**
 * 重算分组标题（数量/类型）、总耗时与执行状态（是否还有卡片在执行/已取消）
 * @param {HTMLElement} group .tool-call-group
 */
function updateToolGroupHeader(group) {
  if (!group) return;
  const body = _toolGroupBody(group);
  if (!body) return;
  const allCards = Array.from(body.children).filter(_isGroupableToolCard);
  if (!allCards.length) return;

  // 分组位于思考过程内且处于状态筛选时，标题统计只计算匹配筛选的卡片；
  // 没有任何匹配卡片时隐藏整个分组，恢复到「全部」时由下方清空 display 还原。
  const activeFilter = group.closest?.('.thinking-process')?.dataset.activeFilter || 'all';
  const cards = activeFilter === 'all'
    ? allCards
    : allCards.filter(card => card.dataset.status === activeFilter);
  group.style.display = cards.length ? '' : 'none';
  if (!cards.length) return;

  const allCommands = cards.every(card => card.getAttribute('data-meta-type') === 'exec');
  const title = group.querySelector('.tool-call-group-title');
  if (title) {
    title.textContent = allCommands
      ? t('chatStream.toolGroupCommands', { count: cards.length })
      : t('chatStream.toolGroupActions', { count: cards.length });
  }

  // 总耗时/折叠箭头收进右侧 meta：兼容旧快照里没有 meta 包裹的旧结构，
  // 否则缺少 margin-left:auto 的旧 DOM 会把耗时和箭头都留在左侧
  const header = group.querySelector('.tool-call-group-header');
  let meta = group.querySelector('.tool-call-group-meta');
  if (!meta && header) {
    meta = document.createElement('div');
    meta.className = 'tool-call-group-meta';
    header.appendChild(meta);
  }
  let durationEl = group.querySelector('.tool-call-group-duration');
  if (!durationEl) {
    durationEl = document.createElement('span');
    durationEl.className = 'tool-call-group-duration';
  }
  const chevron = group.querySelector('.tool-call-group-chevron');
  if (meta) {
    if (durationEl.parentElement !== meta) meta.insertBefore(durationEl, meta.firstChild);
    if (chevron && chevron.parentElement !== meta) meta.appendChild(chevron);
  } else if (!durationEl.parentElement) {
    if (chevron) chevron.before(durationEl);
    else if (title) title.after(durationEl);
  }
  if (durationEl) {
    const totalMs = cards.reduce((sum, card) => sum + toolCardDurationMs(card), 0);
    durationEl.textContent = totalMs > 0
      ? t('chatStream.toolGroupDuration', { duration: formatDuration(Math.round(totalMs)) })
      : '';
  }

  const status = group.querySelector('.tool-call-group-status');
  if (status) {
    const executingCards = cards.filter(card => {
      const badge = card.querySelector('.tool-call-executing');
      return !!badge && !badge.classList.contains('tool-call-cancelled');
    });
    const executing = executingCards.length > 0;
    const cancelled = !executing && cards.some(card => !!card.querySelector('.tool-call-executing.tool-call-cancelled'));
    if (executing) {
      status.className = 'tool-call-group-status running';
      // 正在执行时显示当前命令摘要，空间不足时由 CSS 截断并显示省略号
      const runningCommand = _toolCardRunningSummary(executingCards[executingCards.length - 1]);
      if (runningCommand) {
        status.innerHTML = `<span class="tool-call-group-spinner"></span><span class="tool-call-group-running-label">${escapeHtml(t('chatStream.toolGroupRunningPrefix'))}</span><span class="tool-call-group-running-command"></span>`;
        const commandEl = status.querySelector('.tool-call-group-running-command');
        commandEl.textContent = runningCommand;
        commandEl.title = runningCommand;
      } else {
        status.innerHTML = `<span class="tool-call-group-spinner"></span><span>${t('chatStream.toolGroupRunning')}</span>`;
      }
    } else if (group._roundActivity) {
      status.className = 'tool-call-group-status thinking';
      status.innerHTML = `<span class="tool-call-group-spinner"></span><span>${_roundActivityText(group._roundActivity)}</span>`;
    } else if (cancelled) {
      status.className = 'tool-call-group-status cancelled';
      status.textContent = t('chatStream.cancelled');
    } else {
      status.className = 'tool-call-group-status';
      status.textContent = '';
    }
  }
}

/**
 * 绑定分组折叠头点击（用 DOM 属性做幂等守卫，不写入 HTML，避免快照恢复后失效）
 * @param {HTMLElement} scope
 */
export function bindToolGroupHeaders(scope) {
  if (!scope || typeof scope.querySelectorAll !== 'function') return;
  const headers = [];
  if (scope.nodeType === 1 && scope.classList.contains('tool-call-group-header')) headers.push(scope);
  scope.querySelectorAll('.tool-call-group-header').forEach(h => headers.push(h));
  headers.forEach(header => {
    if (header._toolGroupBound) return;
    header._toolGroupBound = true;
    header.addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey) return;
      header.closest('.tool-call-group')?.classList.toggle('expanded');
    });
  });
}

/** 刷新范围内全部分组的标题与执行状态（不改变用户展开状态） */
export function refreshToolGroupHeaders(scope) {
  if (!scope || typeof scope.querySelectorAll !== 'function') return;
  const groups = [];
  if (scope.nodeType === 1 && scope.classList.contains('tool-call-group')) groups.push(scope);
  scope.querySelectorAll('.tool-call-group').forEach(g => groups.push(g));
  groups.forEach(updateToolGroupHeader);
}

/**
 * 把新工具卡片放进合适的分组：连续的第二张卡片会创建折叠组并吸收前一张及其中间的
 * 中性节点；已有分组则直接追加并刷新标题/运行状态。
 * @param {HTMLElement} contentDiv .stream-content
 * @param {HTMLElement} item 新卡片
 */
function _placeToolCard(contentDiv, item) {
  const trailing = [];
  let node = contentDiv.lastChild;
  while (node && _isIgnorableToolGroupNode(node)) {
    trailing.unshift(node);
    node = node.previousSibling;
  }
  const anchor = node;

  if (anchor && anchor.nodeType === 1 && anchor.classList.contains('tool-call-group')) {
    const body = _toolGroupBody(anchor);
    if (body) {
      trailing.forEach(n => body.appendChild(n));
      body.appendChild(item);
      bindToolGroupHeaders(anchor);
      updateToolGroupHeader(anchor);
      return;
    }
  }

  if (_isGroupableToolCard(anchor)) {
    // 吸收紧邻在锚点卡片前面的中性节点（如无正文的思考耗时标记），折叠时一并收起
    const leading = [];
    let prev = anchor.previousSibling;
    while (prev && _isIgnorableToolGroupNode(prev)) {
      leading.unshift(prev);
      prev = prev.previousSibling;
    }
    const group = _createToolGroupElement();
    contentDiv.insertBefore(group, leading.length ? leading[0] : anchor);
    const body = _toolGroupBody(group);
    if (body) {
      leading.forEach(n => body.appendChild(n));
      body.appendChild(anchor);
      trailing.forEach(n => body.appendChild(n));
      body.appendChild(item);
    }
    bindToolGroupHeaders(group);
    updateToolGroupHeader(group);
    return;
  }

  contentDiv.appendChild(item);
}

/**
 * 历史消息/缓存恢复时补齐分组：把直接相邻的连续工具卡片收进折叠组（已有分组跳过，幂等）
 * @param {HTMLElement} scope - 消息或容器元素
 */
export function normalizeToolCallGroups(scope) {
  if (!scope || typeof scope.querySelectorAll !== 'function') return;
  const containers = [];
  if (scope.nodeType === 1 && (scope.classList.contains('stream-content') || scope.classList.contains('thinking-process-content'))) {
    containers.push(scope);
  }
  scope.querySelectorAll('.stream-content, .thinking-process-content').forEach(c => containers.push(c));

  containers.forEach(container => {
    const nodes = Array.from(container.childNodes);
    let i = 0;
    while (i < nodes.length) {
      if (!_isGroupableToolCard(nodes[i])) { i++; continue; }
      const runNodes = [nodes[i]];
      let cardCount = 1;
      let j = i + 1;
      while (j < nodes.length) {
        if (_isGroupableToolCard(nodes[j])) {
          runNodes.push(nodes[j]);
          cardCount++;
          j++;
          continue;
        }
        if (_isIgnorableToolGroupNode(nodes[j])) {
          let k = j;
          while (k < nodes.length && _isIgnorableToolGroupNode(nodes[k])) k++;
          if (k < nodes.length && _isGroupableToolCard(nodes[k])) {
            for (let t = j; t < k; t++) runNodes.push(nodes[t]);
            runNodes.push(nodes[k]);
            cardCount++;
            j = k + 1;
            continue;
          }
          break;
        }
        break;
      }
      if (cardCount >= 2) {
        let start = i;
        while (start > 0 && _isIgnorableToolGroupNode(nodes[start - 1])) start--;
        const leading = nodes.slice(start, i);
        const group = _createToolGroupElement();
        container.insertBefore(group, leading.length ? leading[0] : nodes[i]);
        const body = _toolGroupBody(group);
        if (body) {
          leading.forEach(n => body.appendChild(n));
          runNodes.forEach(n => body.appendChild(n));
        }
        bindToolGroupHeaders(group);
        updateToolGroupHeader(group);
      }
      i = j;
    }
    refreshToolGroupHeaders(container);
    bindToolGroupHeaders(container);
  });
}

/**
 * 追加工具调用卡片到流式消息
 * 一轮思考结束：隐藏思考指示器，添加思考结果badge（在思考内容上面）
 */
export function appendToolCallItems(element, toolCalls) {
  if (!element || !toolCalls?.length) return;
  
  const contentDiv = element.querySelector('.stream-content');
  if (!contentDiv) return;

  // 工具调用到达：结束卡片/分组标题上的临时轮次活动态
  _clearRoundActivity(element);
  
  // 一轮思考结束：隐藏思考指示器，添加思考结果badge（在思考内容上面）
  // 查找所有可见的思考指示器（可能在 message-content 或 stream-content 中）
  const visibleThinking = element.querySelector('.thinking-indicator:not(.hidden)');
  if (visibleThinking) {
    const duration = _thinkingStartTime > 0 ? formatDuration(Date.now() - _thinkingStartTime) : '';
    const badge = document.createElement('span');
    badge.className = 'thinking-badge';
    badge.innerHTML = `<svg class="thinking-icon-static" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2a3 3 0 0 0-3 3v1a3 3 0 0 0 3 3 3 3 0 0 1 3 3v1a3 3 0 0 1-3 3 3 3 0 0 0-3 3v1a3 3 0 0 0 3 3"/><circle cx="8" cy="12" r="1.5"/><circle cx="16" cy="12" r="1.5"/></svg>`;
    badge.dataset.status = 'success';

    insertThinkingBadge(contentDiv, badge, visibleThinking);
    applyThinkingDuration(badge, duration);
    visibleThinking.classList.add('hidden');
    // 第一轮的指示器挂在 message-content 上，留着就是一颗不会再被收口的空转圈
    if (!contentDiv.contains(visibleThinking)) visibleThinking.remove();
  }

  // 工具分类配置：{ toolName: { icon, label, summaryFn } }
  const toolMeta = {
    execute_command:       { metaType: 'exec' },
    agent_exec:            { metaType: 'exec' },
    agent_file:            { metaType: 'file', action: t('chatStream.toolActionOperate') },
    file_upload:           { metaType: 'file', action: t('chatStream.toolActionUpload') },
    download_file:         { metaType: 'file', action: t('chatStream.toolActionDownload') },
    fetch_url:             { metaType: 'web', action: t('chatStream.toolActionRequest') },
    interact_element:      { metaType: 'web', action: t('chatStream.toolActionInteract') },
    fill_form:             { metaType: 'web', action: t('chatStream.toolActionFill') },
    manage_tab:            { metaType: 'web', action: t('chatStream.toolActionOperate') },
    search_browser_data:   { metaType: 'search' },
    search_in_page:        { metaType: 'search' },
    dispatch_task:         { metaType: 'subagent', action: t('chatStream.toolActionDispatch') },
    exec_log:              { metaType: 'search' },
    preview_ui:            { metaType: 'web', action: t('chatStream.toolActionPreview') },
  };
  
  // 防御：消息经 chrome.runtime.sendMessage 的 JSON 序列化后，上游稀疏数组的空洞会变成 null
  // （服务商 tool_calls index 跳号场景），过滤无效元素避免读取 tc.function 抛 TypeError
  toolCalls.filter(tc => tc && typeof tc === 'object').forEach(tc => {
    const toolName = tc.function?.name || 'unknown';
    const meta = toolMeta[toolName] || { metaType: 'other' };
    let args;
    try {
      args = JSON.parse(tc.function?.arguments || '{}');
    } catch {
      args = { raw: tc.function?.arguments || '' };
    }
    
    const formattedArgs = JSON.stringify(args, null, 2);
    
    // 根据工具类型构建摘要行
    let summaryHtml = '';
    let summaryTitle = '';  // 完整内容，用于 title 提示
    if (meta.metaType === 'exec') {
      const cmd = args.command || args.cmd || JSON.stringify(args);
      summaryTitle = cmd;
      const displayCmd = compactCdCommandForDisplay(cmd);
      summaryHtml = `<code class="tool-call-cmd">$ ${escapeHtml(displayCmd)}</code>`;
    } else if (meta.metaType === 'file') {
      const path = args.file_path || args.filePath || args.path || args.filename || args.fileName || args.url || '';
      const icon = meta.action === t('chatStream.toolActionRead') ? '📖' : meta.action === t('chatStream.toolActionWrite') ? '📝' : meta.action === t('chatStream.toolActionUpload') ? '📤' : '📥';
      summaryTitle = path || toolName;
      summaryHtml = `<span class="tool-call-file">${icon} ${escapeHtml(path) || escapeHtml(toolName)}</span>`;
    } else if (meta.metaType === 'web') {
      const url = args.url || args.href || args.selector || '';
      summaryTitle = url || JSON.stringify(args);
      summaryHtml = `<span class="tool-call-web">${escapeHtml(meta.action)}: ${escapeHtml(url) || escapeHtml(JSON.stringify(args).substring(0, 80))}</span>`;
    } else if (meta.metaType === 'search') {
      const query = args.query || args.keyword || args.text || '';
      summaryTitle = query || toolName;
      summaryHtml = `<span class="tool-call-search">🔍 ${escapeHtml(query) || escapeHtml(toolName)}</span>`;
    } else if (meta.metaType === 'subagent') {
      // 子 Agent 分派：优先显示 Agent 名称而非 ID
      const agentId = args.subAgentId || args.agent_id || '';
      const agentName = agentId ? getAgentName(agentId) : '';
      const taskPreview = (args.task || '').substring(0, 80);
      if (agentName && agentName !== agentId) {
        summaryTitle = `${agentName} (${agentId}): ${taskPreview}`;
        summaryHtml = `<span class="tool-call-subagent">🤖 <strong>${escapeHtml(agentName)}</strong> <span class="tool-call-subagent-id">(${escapeHtml(agentId)})</span>: ${escapeHtml(taskPreview)}</span>`;
      } else {
        summaryTitle = `${agentId}: ${taskPreview}`;
        summaryHtml = `<span class="tool-call-subagent">🤖 <strong>${escapeHtml(agentId)}</strong>: ${escapeHtml(taskPreview)}</span>`;
      }
    } else {
      const keys = Object.keys(args);
      if (keys.length === 0) {
        summaryTitle = toolName;
        summaryHtml = `<span>${escapeHtml(toolName)}</span>`;
      } else if (keys.length === 1) {
        const val = JSON.stringify(args[keys[0]]);
        summaryTitle = `${keys[0]}: ${val}`;
        summaryHtml = `<span>${escapeHtml(keys[0])}: ${escapeHtml(val.substring(0, 80))}</span>`;
      } else {
        summaryTitle = keys.map(k => `${k}=${JSON.stringify(args[k])}`).join(', ');
        const preview = keys.slice(0, 2).map(k => `${escapeHtml(k)}=${escapeHtml(JSON.stringify(args[k]).substring(0, 30))}`).join(', ');
        summaryHtml = `<span>${preview}${keys.length > 2 ? ' ...' : ''}</span>`;
      }
    }
    
    // 图标
    const iconSvg = meta.metaType === 'exec'
      ? `<svg class="tool-call-icon exec" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>
         </svg>`
      : meta.metaType === 'file'
      ? `<svg class="tool-call-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
          <polyline points="14 2 14 8 20 8"/>
         </svg>`
      : `<svg class="tool-call-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>
         </svg>`;
    
    const item = document.createElement('div');
    // 默认折叠工具卡片（仅显示标题与状态），用户可在配置页开启「流式工具卡片默认展开」
    item.className = 'tool-call-item' + (state.chatConfig?.streamExpandTools ? ' expanded' : '');
    item.setAttribute('data-tool-call-id', tc.id || '');
    item.setAttribute('data-meta-type', meta.metaType);
    item.setAttribute('data-created-at', Date.now());
    // 命令执行类工具：添加终止按钮
    const isExecCommand = toolName === 'agent_exec';
    const terminateBtnHtml = isExecCommand ? `
        <button class="tool-call-terminate-btn" title="${t('chatStream.terminateCommand')}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14">
            <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
          </svg>
        </button>` : '';
    // 所有非命令执行工具：添加"终止等待"按钮（跳过当前工具等待，不杀进程）
    // 命令执行工具已有独立的终止按钮（弹框两种终止模式），不需要此按钮
    const abortToolBtnHtml = isExecCommand ? '' : `
        <button class="tool-call-abort-btn" title="${t('chatStream.abortWaiting')}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14">
            <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>`;
    item.innerHTML = `
      <div class="tool-call-header">
        ${iconSvg}
        <span class="tool-call-name">${escapeHtml(toolName)}</span>
        <div class="tool-call-summary">${summaryHtml}</div>
        <span class="tool-call-executing">${t('chatStream.executing')}</span>
        ${terminateBtnHtml}
        ${abortToolBtnHtml}
        <svg class="tool-call-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>
      </div>
      <div class="tool-call-body">
        ${createCodeBlockHtml(escapeHtml(formattedArgs))}
      </div>
    `;
    
    // 设置摘要的 title 属性（完整内容，通过 JS 直接赋值避免 HTML 转义截断）
    if (summaryTitle) {
      const summaryDiv = item.querySelector('.tool-call-summary');
      if (summaryDiv) summaryDiv.title = summaryTitle;
    }
    
    // 绑定代码块复制按钮
    addCodeCopyButtons();
    
    // 绑定终止按钮事件（仅命令执行工具）
    if (isExecCommand) {
      const terminateBtn = item.querySelector('.tool-call-terminate-btn');
      if (terminateBtn) {
        terminateBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          showCommandTerminateDialog(state.activeSessionId);
        });
      }
    }
    
    // 绑定"终止等待"按钮事件（所有工具）
    const abortBtn = item.querySelector('.tool-call-abort-btn');
    if (abortBtn) {
      abortBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        // 发送终止等待消息到后台，不弹确认框
        chrome.runtime.sendMessage({ type: 'ABORT_CURRENT_TOOL', sessionId: state.activeSessionId });
        // 按钮变为已点击状态
        abortBtn.disabled = true;
        abortBtn.title = t('chatStream.terminating');
      });
    }
    
    // 点击展开/折叠（Ctrl/Meta + Click 用于复制代码段，不触发折叠）
    item.querySelector('.tool-call-header').addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey) return;
      item.classList.toggle('expanded');
    });
    
    _placeToolCard(contentDiv, item);
  });

  // 卡片刚渲染出来：把先前因找不到卡片而暂存的命令输出回填进去
  flushPendingAgentStreams(null, element);

  snapshotStreamingBubble(element);

  // 滚动到底部（等浏览器完成布局后）
  // 仅当该流式消息属于当前会话时才滚动，防止后台会话串台滚动
  if (element.isConnected) {
    requestAnimationFrame(() => {
      const chatContainer = document.getElementById('chatContainer');
      if (chatContainer) autoScrollToBottom(chatContainer);
    });
  }
}

/**
 * 生成带复制按钮的代码块 HTML
 * @param {string} codeContent - 代码内容（已转义）
 * @param {string} extraPreClass - 额外给 <pre> 添加的 CSS 类名（可选）
 * @returns {string} 完整的代码块 HTML
 */
export function createCodeBlockHtml(codeContent, extraPreClass = '') {
  const preClass = extraPreClass ? ` class="${extraPreClass}"` : '';
  return `<div class="code-block-container" style="position: relative;">
        <button class="code-copy-btn" title="${t('chatStream.copyCode')}">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
            <path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25zM5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25z"/>
          </svg>
        </button>
        <pre${preClass}><code>${codeContent}</code></pre>
      </div>`;
}

/**
 * 创建 Agent 命令流式输出容器，并决定挂载位置
 * 优先放进对应工具卡片的 body（折叠时随卡片一起隐藏），卡片缺失时才退回 stream-content。
 *
 * 判定"是否已放进卡片"必须靠显式的挂载结果，不能用 outputDiv.isConnected：
 * 用户切换会话期间流式消息元素整体脱离文档，此时整棵子树 isConnected 恒为 false，
 * 旧写法会把已放进 tool-call-body 的输出再搬去 stream-content，切回会话后
 * 命令执行结果就落在折叠区外，单独显示成一块。
 * @param {HTMLElement|null} card - 对应的工具卡片（找不到时为 null）
 * @param {HTMLElement|null} streamContent - 卡片缺失时的兜底挂载点
 * @returns {HTMLElement} 输出容器（始终返回，未找到挂载点时保持游离）
 */
export function createAgentStreamOutput(card, streamContent) {
  const outputDiv = document.createElement('div');
  outputDiv.className = 'agent-stream-output';
  outputDiv.innerHTML = `
    <div class="tool-result-title">${t('chatMsg.toolResultTitle')}</div>
    ${createCodeBlockHtml('', 'agent-stream-content')}
  `;
  // 放入 body 内，使折叠时输出一并隐藏
  const body = card ? (card.querySelector('.tool-call-body') || card) : null;
  const mount = body || streamContent;
  if (mount) mount.appendChild(outputDiv);
  return outputDiv;
}

// ============================================================
// 命令实时输出（AGENT_STREAM）归位
//
// 输出块必须挂在对应的工具卡片里。只在当前流式气泡里找卡片不够稳：
// 气泡重建（接管还原）、消息乱序（AGENT_STREAM 早于 STREAM_TOOL_CALL）、
// 上一轮迟到的增量，都会让卡片查不到 —— 旧实现此时退回 .stream-content，
// 于是对话流底部堆出一串孤立的「执行结果」块（用户实际反馈的图1）。
// 现在的口径：卡片暂不可得就先把增量暂存（pending），等卡片渲染出来再回填，
// 既不丢内容，也不产生游离块。
// ============================================================
const _agentStreamStores = new WeakMap(); // streamingElement -> Map<execId, entry>

/** 登记流式元素对应的命令输出状态表（供 appendToolCallItems / appendToolResult 回填 pending） */
export function registerAgentStreamStore(element, store) {
  if (element && store) _agentStreamStores.set(element, store);
}

/** CSS 选择器转义：tool call id 含引号/反斜杠时不至于打碎选择器 */
function _escapeSelectorValue(value) {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(String(value));
  }
  return String(value).replace(/["\\]/g, '\\$&');
}

/**
 * 定位命令输出所属的工具卡片：先查当前气泡，再查整篇文档。
 * 文档级兜底覆盖「气泡已切换/快照还原后增量迟到」的场景。
 */
export function resolveToolCallCard(element, toolCallId) {
  if (!toolCallId) return null;
  const selector = `.tool-call-item[data-tool-call-id="${_escapeSelectorValue(toolCallId)}"]`;
  const local = element && typeof element.querySelector === 'function'
    ? element.querySelector(selector)
    : null;
  if (local) return local;
  if (typeof document === 'undefined') return null;
  // 文档级兜底取最后一个：同一 toolCallId 理论上唯一，若有重放副本则优先最新气泡里的卡片
  const matches = document.querySelectorAll(selector);
  return matches.length ? matches[matches.length - 1] : null;
}

/**
 * 取卡片内已有的命令输出块，没有才新建。
 * 复用很关键：接管还原（快照回填）后卡片里已经带着之前的输出，
 * 若再新建一块，就会在同一个卡片里出现两个「执行结果」。
 */
function _ensureAgentOutput(card) {
  const existing = card.querySelector('.agent-stream-output');
  const existingCode = existing ? existing.querySelector('code') : null;
  if (existing && existingCode) {
    // 接管还原/快照回填后卡片里已有输出：把已有长度算进上限基准，否则裁剪永远不会触发
    return { element: existing, codeEl: existingCode, textLength: (existingCode.textContent || '').length };
  }
  const outputDiv = createAgentStreamOutput(card, null);
  return { element: outputDiv, codeEl: outputDiv.querySelector('code'), textLength: 0 };
}

// 命令输出渲染上限：agent_exec 可能刷出几十 MB 日志，全量留在 DOM 里会让后续每次
// 追加都要重排越来越大的文本节点，长任务越跑越卡。超过上限只保留最近一段，并在开头
// 标注已省略的字符数（不静默丢内容）。
const AGENT_OUTPUT_MAX_CHARS = 200_000;
const AGENT_OUTPUT_KEEP_CHARS = 150_000;

/** 超出上限时把 code 内容裁到最近一段；stderr 分隔节点一并重置 */
function _trimAgentOutput(entry) {
  const codeEl = entry && entry.codeEl;
  if (!codeEl) return;
  const full = codeEl.textContent || '';
  if (full.length <= AGENT_OUTPUT_KEEP_CHARS) {
    entry.textLength = full.length;
    return;
  }
  const kept = full.slice(full.length - AGENT_OUTPUT_KEEP_CHARS);
  const notice = `… 已省略前 ${full.length - kept.length} 字符（仅保留最近 ${AGENT_OUTPUT_KEEP_CHARS} 字符）\n`;
  entry.stderrSeparator = null;
  codeEl.textContent = notice + kept;
  entry.textLength = notice.length + kept.length;
}

/** 按既有规则把一段输出写进 entry（stdout 始终排在 stderr 之前） */
function _writeAgentText(entry, streamType, data) {
  const codeEl = entry.codeEl;
  if (!codeEl || !data) return;
  const textNode = document.createTextNode(data);
  if (streamType === 'stderr') {
    if (!entry.stderrSeparator) {
      const separator = document.createTextNode('\n');
      codeEl.appendChild(separator);
      entry.stderrSeparator = separator;
    }
    codeEl.appendChild(textNode);
  } else if (entry.stderrSeparator) {
    // 后续 stdout 追加到分隔符之前，等价于 stdout + '\n' + stderr
    codeEl.insertBefore(textNode, entry.stderrSeparator);
  } else {
    codeEl.appendChild(textNode);
  }
  entry.textLength = (entry.textLength || 0) + data.length;
  if (entry.textLength > AGENT_OUTPUT_MAX_CHARS) _trimAgentOutput(entry);
}

/**
 * 处理一条 AGENT_STREAM 增量。
 * @param {Map|Object} store execId -> entry 的状态表
 * @param {HTMLElement} element 当前流式气泡
 * @param {Object} message { execId, toolCallId, streamType, data }
 * @returns {Object|null} entry
 */
export function attachAgentStreamChunk(store, element, message) {
  if (!store || !message || !message.execId) return null;
  let entry = typeof store.get === 'function' ? store.get(message.execId) : store[message.execId];
  if (!entry) {
    const card = resolveToolCallCard(element, message.toolCallId);
    if (!card) {
      if (!message.toolCallId) {
        // 没有 toolCallId 的旧协议消息：保留 stream-content 兜底，避免兼容性回退
        const outputDiv = createAgentStreamOutput(null, element ? element.querySelector('.stream-content') : null);
        entry = {
          element: outputDiv,
          codeEl: outputDiv.querySelector('code'),
          stderrSeparator: null,
          toolCallId: '',
          pending: null
        };
        addCodeCopyButtons();
      } else {
        // 卡片还没渲染出来：只暂存增量，不建 DOM
        entry = {
          element: null,
          codeEl: null,
          stderrSeparator: null,
          toolCallId: message.toolCallId,
          pending: { stdout: '', stderr: '' }
        };
      }
    } else {
      const { element: outputDiv, codeEl, textLength } = _ensureAgentOutput(card);
      entry = {
        element: outputDiv,
        codeEl,
        stderrSeparator: null,
        toolCallId: message.toolCallId || '',
        pending: null,
        textLength
      };
      addCodeCopyButtons();
    }
    if (typeof store.set === 'function') store.set(message.execId, entry);
    else store[message.execId] = entry;
  }

  const data = message.data || '';
  if (entry.codeEl) {
    _writeAgentText(entry, message.streamType, data);
    const preEl = entry.codeEl.parentElement;
    if (preEl) preEl.scrollTop = preEl.scrollHeight;
  } else if (entry.pending && data) {
    // 卡片未就绪时的暂存同样要限量，否则一次大输出会先在内存里攒成巨串
    const key = message.streamType === 'stderr' ? 'stderr' : 'stdout';
    const next = entry.pending[key] + data;
    entry.pending[key] = next.length > AGENT_OUTPUT_MAX_CHARS
      ? next.slice(next.length - AGENT_OUTPUT_KEEP_CHARS)
      : next;
  }
  return entry;
}

/**
 * 卡片渲染后回填暂存的命令输出。
 * @param {Map|Object} [store] 省略时按 element 反查登记表
 * @param {HTMLElement} element 流式气泡
 */
export function flushPendingAgentStreams(store, element) {
  const target = store || (element ? _agentStreamStores.get(element) : null);
  if (!target) return;
  const entries = typeof target.values === 'function' ? [...target.values()] : Object.values(target);
  for (const entry of entries) {
    if (!entry || entry.codeEl || !entry.pending) continue;
    const card = resolveToolCallCard(element, entry.toolCallId);
    if (!card) continue;
    const { element: outputDiv, codeEl, textLength } = _ensureAgentOutput(card);
    const { stdout, stderr } = entry.pending;
    entry.element = outputDiv;
    entry.codeEl = codeEl;
    entry.stderrSeparator = null;
    entry.pending = null;
    entry.textLength = textLength;
    // 复用同一套 stderr 规则：stdout 先写，stderr 带分隔符跟在后面
    if (stdout) _writeAgentText(entry, 'stdout', stdout);
    if (stderr) _writeAgentText(entry, 'stderr', stderr);
    const preEl = codeEl.parentElement;
    if (preEl) preEl.scrollTop = preEl.scrollHeight;
    addCodeCopyButtons();
  }
}

/**
 * 在流式消息的工具卡片中添加执行结果
 * @param {Object} result - { toolCallId, toolName, success, content, truncated, duration }
 */
export function appendToolResult(result, streamingElement) {
  if (!result?.toolCallId) return;
  
  // 在当前流式消息中查找对应的工具卡片
  const element = streamingElement;
  if (!element) return;
  
  const card = element.querySelector(`.tool-call-item[data-tool-call-id="${result.toolCallId}"]`);
  if (!card) return;
  
  // 标记为已有结果，停止执行中动画；记录状态供思考过程筛选
  card.classList.add('has-result');
  card.dataset.status = result.success ? 'success' : 'failed';

  // 卡片此时确定存在：把暂存的命令输出回填（结果晚于 AGENT_STREAM 到达的乱序场景）
  flushPendingAgentStreams(null, element);

  // 对于极快完成的工具（如 agent_file 仅 7ms），STREAM_TOOL_CALL 和
  // STREAM_TOOL_RESULT 几乎同时到达，浏览器来不及渲染"执行中..."状态。
  // 因此设置最小显示延迟 400ms，确保用户能看到执行中的过渡状态。
  const createdTs = parseInt(card.getAttribute('data-created-at'), 10);
  const elapsed = Date.now() - createdTs;
  const MIN_DISPLAY_MS = 400;
  const delay = elapsed < MIN_DISPLAY_MS && elapsed >= 0 ? MIN_DISPLAY_MS - elapsed : 0;
  
  const renderResult = () => {
    // 记录数值耗时，供分组头部汇总「总耗时」（历史/快照回填也能直接读）
    if (result.duration) card.dataset.duration = String(result.duration);
    // 移除执行中状态标识
    const executingBadge = card.querySelector('.tool-call-executing');
    if (executingBadge) executingBadge.remove();
    // 命令已完成，隐藏终止按钮和终止等待按钮
    const terminateBtn = card.querySelector('.tool-call-terminate-btn');
    if (terminateBtn) {
      terminateBtn.style.display = 'none';
    }
    const abortBtn = card.querySelector('.tool-call-abort-btn');
    if (abortBtn) {
      abortBtn.style.display = 'none';
    }
    
    // 移除旧的结果（如果有）
    const oldResult = card.querySelector('.tool-call-result');
    if (oldResult) oldResult.remove();
    
    // 截断提示
    const truncateNote = result.truncated
      ? `<span class="tool-result-truncated" title="${t('chatStream.truncatedTitle')}">${t('chatStream.truncatedNote')}</span>`
      : '';
    
    // 通过 data-meta-type 判断是否为命令执行工具
    // 命令执行工具有独立的流式输出区域（agent-stream-output），
    // 此处只展示状态行，不重复展示完整输出内容
    const isExecCommand = card.getAttribute('data-meta-type') === 'exec';
    
    // 将耗时和状态插入到标题栏中（耗时在左、打勾状态在右，保证多行状态图标垂直对齐）
    const header = card.querySelector('.tool-call-header');
    const statusHtml = `
      ${result.duration ? `<span class="tool-result-duration">${formatDuration(result.duration)}</span>` : ''}
      <span class="tool-result-status ${result.success ? 'success' : 'fail'}">
        ${result.success 
          ? '<svg viewBox="0 0 24 24" fill="currentColor" width="16" height="16"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg>' 
          : '<svg viewBox="0 0 24 24" fill="currentColor" width="16" height="16"><path d="M12 2C6.47 2 2 6.47 2 12s4.47 10 10 10 10-4.47 10-10S17.53 2 12 2zm5 13.59L15.59 17 12 13.41 8.41 17 7 15.59 10.59 12 7 8.41 8.41 7 12 10.59 15.59 7 17 8.41 13.41 12 17 15.59z"/></svg>'}
      </span>
      ${truncateNote}
    `;
    // 状态信息插入到 chevron 前面，使 chevron 始终在最末尾（与思考过程 header 一致）
    const chevron = header.querySelector('.tool-call-chevron');
    if (chevron) {
      chevron.insertAdjacentHTML('beforebegin', statusHtml);
    } else {
      header.insertAdjacentHTML('beforeend', statusHtml);
    }
    
    // 命令执行类工具：已有流式输出，不再创建下方结果区（状态已移到标题栏）
    // 失败时也只有「拿不到流式输出」才补一块错误信息（如被安全规则拦截），
    // 否则卡片里会同时出现两块「执行结果」（实时输出 + 结果区），内容重复。
    const streamedCode = card.querySelector('.agent-stream-output code');
    const hasStreamedOutput = !!(streamedCode && streamedCode.textContent.trim());
    if (!isExecCommand || (!result.success && !hasStreamedOutput)) {
      // 非命令执行工具，或命令执行工具失败时：展示结果内容（不含状态行，状态已在标题栏）
      const contentText = result.content || (result.success ? t('chatStream.noOutput') : t('chatStream.execFailed'));
      const contentPreview = contentText.length > 500
        ? contentText.substring(0, 500) + t('chatStream.clickToExpand')
        : contentText;
      const fullContent = contentText;
      
      const resultDiv = document.createElement('div');
      resultDiv.className = 'tool-call-result';
      resultDiv.innerHTML = `
        <div class="tool-result-title">${t('chatStream.execResult')}</div>
        <div class="tool-result-content">
          ${createCodeBlockHtml(escapeHtml(contentPreview))}
        </div>
      `;
      
      if (fullContent.length > 500) {
        const codeBlock = resultDiv.querySelector('code');
        codeBlock.dataset.fullContent = fullContent;
        let isExpanded = false;
        resultDiv.style.cursor = 'pointer';
        resultDiv.addEventListener('click', (e) => {
          if (e.ctrlKey || e.metaKey) return;
          isExpanded = !isExpanded;
          codeBlock.textContent = isExpanded ? fullContent : contentPreview;
        });
      }
      
      // 将结果放入 body 内，使折叠时输入输出一并隐藏
      const body = card.querySelector('.tool-call-body');
      if (body) body.appendChild(resultDiv); else card.appendChild(resultDiv);
    }
    
    // 绑定代码块复制按钮
    addCodeCopyButtons();
    // 分组头部同步执行状态（最后一条完成后去掉「正在执行」动态）
    const group = card.closest('.tool-call-group');
    if (group) updateToolGroupHeader(group);
    snapshotStreamingBubble(streamingElement);
    
    // 滚动到底部（等浏览器完成布局后）
    // 仅当该流式消息属于当前会话时才滚动，防止后台会话串台滚动
    if (streamingElement.isConnected) {
      requestAnimationFrame(() => {
        const chatContainer = document.getElementById('chatContainer');
        if (chatContainer) autoScrollToBottom(chatContainer);
      });
    }
  };
    
  // 根据延迟决定是否立即渲染或延迟渲染
  if (delay > 0) {
    setTimeout(renderResult, delay);
  } else {
    renderResult();
  }
}

/**
 * 创建工具预筛选卡片（用于流式过程折叠区的最前面）
 * @param {Object} entry - preselect 执行日志条目
 * @returns {HTMLElement}
 */
export function createPreSelectCard(entry) {
  const card = document.createElement('div');
  // 折叠状态跟随 streamExpandTools 配置，与其他工具卡片一致
  card.className = 'tool-call-item preselect-card' + (state.chatConfig?.streamExpandTools ? ' expanded' : '');
  
  const isFailed = entry.status === 'failed';

  // 标题区摘要：显示筛选结果概要（与其他工具卡片的 tool-call-summary 对齐）
  let headerInfoHtml = '';
  let bodySummaryHtml = '';
  if (entry.action?.params?.selected) {
    const selected = entry.action.params.selected;
    const toolCount = entry.apiRequest?.toolCount || '?';
    headerInfoHtml = `<div class="tool-call-summary"><span>${t('chatStream.preselectFiltered', { total: toolCount, count: selected.length })}</span></div>`;
    bodySummaryHtml = `<span class="preselect-summary">${selected.map(n => `<code>${escapeHtml(n)}</code>`).join(t('chatStream.listSeparator'))}</span>`;
  } else if (entry.action?.name === 'all_tools') {
    headerInfoHtml = `<div class="tool-call-summary"><span>${escapeHtml(entry.action.params.reason || '')}</span></div>`;
    bodySummaryHtml = `<span class="preselect-summary">${t('chatStream.preselectSkippedAll', { reason: escapeHtml(entry.action.params.reason || '') })}</span>`;
  } else if (entry.action?.name === 'skip') {
    headerInfoHtml = `<div class="tool-call-summary"><span>${escapeHtml(entry.action.params.reason || '')}</span></div>`;
    bodySummaryHtml = `<span class="preselect-summary">${t('chatStream.preselectSkippedCount', { reason: escapeHtml(entry.action.params.reason || ''), count: entry.action.params.toolCount || '?' })}</span>`;
  } else if (entry.error) {
    headerInfoHtml = `<div class="tool-call-summary"><span style="color:var(--danger-500);">${escapeHtml(entry.error)}</span></div>`;
    bodySummaryHtml = `<span class="preselect-summary" style="color:var(--danger-500);">${escapeHtml(entry.error)}</span>`;
  } else if (entry.thought) {
    headerInfoHtml = `<div class="tool-call-summary"><span>${t('chatStream.preselectDirectAnswer')}</span></div>`;
    bodySummaryHtml = `<span class="preselect-summary">${t('chatStream.preselectDirectAnswer')}${escapeHtml(entry.thought).substring(0, 200)}</span>`;
  }
  
  const duration = entry.duration ? formatDuration(entry.duration) : '';
  
  // 状态图标：与其他工具卡片一致，使用 tool-result-status + SVG 打勾/叉号
  const statusSvg = isFailed
    ? '<svg viewBox="0 0 24 24" fill="currentColor" width="16" height="16"><path d="M12 2C6.47 2 2 6.47 2 12s4.47 10 10 10 10-4.47 10-10S17.53 2 12 2zm5 13.59L15.59 17 12 13.41 8.41 17 7 15.59 10.59 12 7 8.41 8.41 7 12 10.59 15.59 7 17 8.41 13.41 12 17 15.59z"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="currentColor" width="16" height="16"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg>';
  
  card.innerHTML = `
    <div class="tool-call-header">
      <svg class="tool-call-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
      </svg>
      <span class="tool-call-name">${t('chatStream.toolPreselect')}</span>
      ${headerInfoHtml}
      ${duration ? `<span class="tool-result-duration">${duration}</span>` : ''}
      <span class="tool-result-status ${isFailed ? 'fail' : 'success'}">${statusSvg}</span>
      <svg class="tool-call-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>
    </div>
    <div class="tool-call-body">
      ${bodySummaryHtml}
      ${entry.apiResponse?.toolCountAfter !== undefined ? `<div class="preselect-meta">${t('chatStream.toolsAfterFilter', { count: entry.apiResponse.toolCountAfter })}</div>` : ''}
    </div>
  `;
  
  card.querySelector('.tool-call-header').addEventListener('click', (e) => {
    if (e.ctrlKey || e.metaKey) return;
    card.classList.toggle('expanded');
  });
  
  return card;
}

/**
 * 完成流式消息：移除状态文本，添加底部工具栏（复制/引用/导出/执行日志）
 * 如果包含 ReAct 工具调用过程，自动将思考过程包装到可折叠区域，最终答案始终可见
 * @param {HTMLElement} element - 流式消息容器元素
 * @param {string} content - 最终内容
 * @param {Array} executionLog - 执行日志
 * @param {number|null} reflectionScore - 反思评分
 * @param {string|null} reasoningContent - 推理/思考过程内容
 */
export function finalizeStreamingMessage(element, content, executionLog = [], reflectionScore = null, reasoningContent = null, wasRevised = false) {
  if (!element) return;

  // 本轮已经收口：快照必须一起清掉，否则下一次接管会把上一轮的半截流接进来
  if (element.dataset.sessionId) clearStreamSnapshot(element.dataset.sessionId);

  // 收口后不再显示任何「思考中/输出中」临时活动态
  _clearRoundActivity(element);
  
  const messageContent = element.querySelector('.message-content');
  const streamContent = element.querySelector('.stream-content');
  
  // 最后一轮思考结束：隐藏思考指示器，添加思考结果badge（在思考内容上面）
  const visibleThinking = element.querySelector('.thinking-indicator:not(.hidden)');
  if (visibleThinking && streamContent) {
    const duration = _thinkingStartTime > 0 ? formatDuration(Date.now() - _thinkingStartTime) : '';
    const badge = document.createElement('span');
    badge.className = 'thinking-badge';
    badge.innerHTML = `<svg class="thinking-icon-static" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2a3 3 0 0 0-3 3v1a3 3 0 0 0 3 3 3 3 0 0 1 3 3v1a3 3 0 0 1-3 3 3 3 0 0 0-3 3v1a3 3 0 0 0 3 3"/><circle cx="8" cy="12" r="1.5"/><circle cx="16" cy="12" r="1.5"/></svg>`;
    badge.dataset.status = 'success';
    
    if (streamContent.contains(visibleThinking)) {
      // 思考指示器在 stream-content 内：找到当前轮的 thinking-content，在它前面插入 badge
      const prevSibling = visibleThinking.previousElementSibling;
      if (prevSibling && prevSibling.classList.contains('thinking-content')) {
        // thinking-content 在 thinking-indicator 前面，在 content 前面插入 badge
        streamContent.insertBefore(badge, prevSibling);
      } else {
        // 没有 thinking-content，在 thinking-indicator 前面插入 badge
        streamContent.insertBefore(badge, visibleThinking);
      }
      visibleThinking.classList.add('hidden');
    } else {
      // 思考指示器在 message-content 中（第一轮迭代）：找到最后一个 thinking-content，在它前面插入 badge
      const thinkingContents = streamContent.querySelectorAll('.thinking-content');
      if (thinkingContents.length > 0) {
        const lastContent = thinkingContents[thinkingContents.length - 1];
        const nextSibling = lastContent.nextElementSibling;
        if (!nextSibling || !nextSibling.classList.contains('thinking-badge')) {
          // 最后一个 thinking-content 是当前轮的，在它前面插入 badge
          streamContent.insertBefore(badge, lastContent);
        } else {
          // 最后一个 thinking-content 已经是上一轮的，在末尾插入 badge
          streamContent.appendChild(badge);
        }
      } else {
        // 没有 thinking-content，追加到末尾
        streamContent.appendChild(badge);
      }
      visibleThinking.classList.add('hidden');
      visibleThinking.remove();
    }
    applyThinkingDuration(badge, duration);
  }
  
  // 隐藏所有剩余的思考指示器（确保全部隐藏）
  element.querySelectorAll('.thinking-indicator').forEach(el => el.classList.add('hidden'));
  
  const statusDiv = element.querySelector('.stream-status');
  if (statusDiv) statusDiv.remove();
  element.classList.remove('streaming');
  
  // 检测是否为 ReAct 过程（包含工具调用卡片）
  const hasToolCalls = (messageContent && messageContent.querySelector('.tool-call-item'))
    || (streamContent && streamContent.querySelector('.tool-call-item'));
  
  if (hasToolCalls) {
    // ============================================
    // ReAct 模式：包装思考过程到可折叠区域
    // ============================================
    
    // 计算整体思考耗时
    const totalDuration = _processStartTime > 0 ? formatDuration(Date.now() - _processStartTime) : '';
    
    // 统计 ReAct 过程节点数量、成功数和失败数
    const reactNodes = (executionLog || []).filter(e => e.nodeType === 'api_call' || e.nodeType === 'tool_exec');
    const successCount = reactNodes.filter(e => e.status === 'success').length;
    const failCount = reactNodes.filter(e => e.status === 'failed').length;
    const nodeCount = reactNodes.length;
    
    // 汇总 Token 消耗
    const tokenSummary = aggregateTokenUsage(executionLog);
    
    // 创建可折叠的思考过程区域
    const processHistory = document.createElement('div');
    processHistory.className = 'thinking-process collapsed';
    
    const processHeader = document.createElement('div');
    processHeader.className = 'thinking-process-header';
    const statsHtml = nodeCount > 0 ? `
      <span class="thinking-process-stat">
        <span class="stat-icon node-icon">◉</span>
        <span class="stat-label">${t('chatStream.totalNodes')}</span>
        <span class="stat-value">${nodeCount}</span>
      </span>
      <span class="thinking-process-divider">|</span>
      <span class="thinking-process-stat success">
        <span class="stat-icon success-icon">✓</span>
        <span class="stat-label">${t('chatStream.successLabel')}</span>
        <span class="stat-value">${successCount}</span>
      </span>
      <span class="thinking-process-stat failed">
        <span class="stat-icon failed-icon">✗</span>
        <span class="stat-label">${t('chatStream.failedLabel')}</span>
        <span class="stat-value">${failCount}</span>
      </span>
    ` : '';
    // Token 统计 HTML（有数据时才展示）
    const tokenStatsHtml = tokenSummary ? `
      ${nodeCount > 0 ? '<span class="thinking-process-divider">|</span>' : ''}
      <span class="thinking-process-stat token-stat" title="${t('chatStream.tokenUsageTitle', { total: formatTokenCount(tokenSummary.totalTokens), prompt: formatTokenCount(tokenSummary.promptTokens), completion: formatTokenCount(tokenSummary.completionTokens) })}">
        <span class="stat-icon token-icon">⬤</span>
        <span class="stat-label">${t('chatStream.tokenLabel')}</span>
        <span class="stat-value">${formatTokenCount(tokenSummary.totalTokens)}</span>
      </span>
    ` : '';
    processHeader.innerHTML = `
      <svg class="thinking-process-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 2a3 3 0 0 0-3 3v1a3 3 0 0 0 3 3 3 3 0 0 1 3 3v1a3 3 0 0 1-3 3 3 3 0 0 0-3 3v1a3 3 0 0 0 3 3"/>
        <circle cx="8" cy="12" r="1.5"/><circle cx="16" cy="12" r="1.5"/>
      </svg>
      <span class="thinking-process-title">${t('chatStream.thinkingProcess')}</span>
      <div class="thinking-process-stats">${statsHtml}${tokenStatsHtml}</div>
      <span class="thinking-process-duration">${totalDuration}</span>
      <svg class="thinking-process-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <polyline points="6 9 12 15 18 9"/>
      </svg>
    `;
    
    // Token 统计点击事件（弹出明细弹窗）
    if (tokenSummary) {
      const tokenStat = processHeader.querySelector('.token-stat');
      if (tokenStat) {
        tokenStat.style.cursor = 'pointer';
        tokenStat.addEventListener('click', (e) => {
          e.stopPropagation();
          showTokenPopup(tokenSummary, tokenStat);
        });
      }
    }
    
    const processBody = document.createElement('div');
    processBody.className = 'thinking-process-body';
    const processContent = document.createElement('div');
    processContent.className = 'thinking-process-content';
    processBody.appendChild(processContent);
    
    // 移动 stream-content 的内容到 process-content
    if (streamContent) {
      while (streamContent.firstChild) {
        processContent.appendChild(streamContent.firstChild);
      }
    }
    
    // 移动所有 tool-call-item 到 process-content
    const toolItems = messageContent.querySelectorAll('.tool-call-item');
    toolItems.forEach(item => processContent.appendChild(item));
    
    // 移除流式过程中可能已添加的预筛选卡片（避免重复），然后统一从 executionLog 重建
    processContent.querySelectorAll('.preselect-card').forEach(el => el.remove());
    const preselectEntries = (executionLog || []).filter(e => e.nodeType === 'preselect');
    logger.debug('[finalizeStreamingMessage] executionLog length:', (executionLog || []).length, 'preselectEntries:', preselectEntries.length);
    preselectEntries.forEach(entry => {
      logger.debug('[finalizeStreamingMessage] creating preselect card for entry:', entry);
      const preselectCard = createPreSelectCard(entry);
      processContent.insertBefore(preselectCard, processContent.firstChild);
    });
    
    // 移除与最终答案重复的 thinking-badge/thinking-content（最终答案统一由 final-answer 展示）
    // 在 ReAct 模式下，最后一个 thinking-content 就是最终答案，应该始终移除它和它前面的 badge
    // 除非 wasRevised 为 true（反思修改了答案，此时最终答案与最后一个 thinking-content 不同）
    const thinkingContents = processContent.querySelectorAll('.thinking-content');
    const finalText = extractTextContent(content).trim();
    
    if (thinkingContents.length > 0) {
      const lastContent = thinkingContents[thinkingContents.length - 1];
      const lastContentText = lastContent.textContent.trim();
      
      // 判断是否需要移除：
      // 1. 未修订时：始终移除最后一个 thinking-content（因为它就是最终答案）
      // 2. 已修订时：只有当内容相同时才移除（反思没有实际改变内容）
      const shouldRemove = !wasRevised || (wasRevised && lastContentText === finalText);
      
      if (shouldRemove) {
        // 通过 DOM 关系查找对应的 thinking-badge（在 thinking-content 前面）
        let prevSibling = lastContent.previousElementSibling;
        while (prevSibling) {
          if (prevSibling.classList.contains('thinking-badge')) {
            prevSibling.remove();
            break;
          }
          prevSibling = prevSibling.previousElementSibling;
        }
        
        lastContent.remove();
      }
    }
    
    // 检查 processContent 是否还有实际内容
    // 如果为空，则不显示思考过程区域，只显示最终答案
    const hasProcessContent = processContent.children.length > 0 && processContent.textContent.trim();
    
    if (hasProcessContent) {
      processHistory.appendChild(processHeader);
      processHistory.appendChild(processBody);
      
      // 创建最终答案区域（始终可见，不折叠）
      const finalAnswer = document.createElement('div');
      finalAnswer.className = 'final-answer';
      const textContent = extractTextContent(content);
      if (textContent && textContent.trim()) {
        finalAnswer.innerHTML = formatMessageContent(textContent);
      }
      
      // 清理 message-content 中的残留元素
      // 移除原始的 thinking-indicator（来自 addStreamingMessage 模板）
      const origThinking = messageContent.querySelector('.thinking-indicator');
      if (origThinking) origThinking.remove();
      // 清空 stream-content（所有子节点已移入思考过程区域）
      if (streamContent) streamContent.innerHTML = '';
      
      // 插入 process-history 和 final-answer
      messageContent.appendChild(processHistory);
      messageContent.appendChild(finalAnswer);
      
      // 点击头部：统计数字可按状态筛选，其他区域折叠/展开
      bindProcessHeaderClick(processHeader);
    } else {
      // 思考过程区域为空：直接渲染最终答案，不显示思考过程区域
      const origThinking = messageContent.querySelector('.thinking-indicator');
      if (origThinking) origThinking.remove();
      if (streamContent) {
        const textContent = extractTextContent(content);
        if (textContent && textContent.trim()) {
          streamContent.innerHTML = formatMessageContent(textContent);
        }
      }
    }
    
  } else {
    // ============================================
    // 非 ReAct 模式：普通流式回答
    // ============================================
    if (streamContent) {
      const textContent = extractTextContent(content);
      // 如果 stream-content 中已有 thinking-content（流式过程中创建），也包装到可折叠区域
      const hasThinkingContent = streamContent.querySelector('.thinking-content');
      
      if (hasThinkingContent) {
        // 有思考内容：包装到 thinking-process 区域，创建独立的 final-answer 显示最终答案
        const totalDuration = _processStartTime > 0 ? formatDuration(Date.now() - _processStartTime) : '';
        
        // 统计 ReAct 过程节点数量、成功数和失败数（非 ReAct 模式只有 api_call）
        const reactNodes = (executionLog || []).filter(e => e.nodeType === 'api_call' || e.nodeType === 'tool_exec');
        const successCount = reactNodes.filter(e => e.status === 'success').length;
        const failCount = reactNodes.filter(e => e.status === 'failed').length;
        const nodeCount = reactNodes.length;
        
        // 汇总 Token 消耗
        const tokenSummary = aggregateTokenUsage(executionLog);
        
        const processHistory = document.createElement('div');
        processHistory.className = 'thinking-process collapsed';
        
        const processHeader = document.createElement('div');
        processHeader.className = 'thinking-process-header';
        const statsHtml = nodeCount > 0 ? `
          <span class="thinking-process-stat">
            <span class="stat-icon node-icon">◉</span>
            <span class="stat-label">${t('chatStream.totalNodes')}</span>
            <span class="stat-value">${nodeCount}</span>
          </span>
          <span class="thinking-process-divider">|</span>
          <span class="thinking-process-stat success">
            <span class="stat-icon success-icon">✓</span>
            <span class="stat-label">${t('chatStream.successLabel')}</span>
            <span class="stat-value">${successCount}</span>
          </span>
          <span class="thinking-process-stat failed">
            <span class="stat-icon failed-icon">✗</span>
            <span class="stat-label">${t('chatStream.failedLabel')}</span>
            <span class="stat-value">${failCount}</span>
          </span>
        ` : '';
        // Token 统计 HTML（有数据时才展示）
        const tokenStatsHtml = tokenSummary ? `
          ${nodeCount > 0 ? '<span class="thinking-process-divider">|</span>' : ''}
          <span class="thinking-process-stat token-stat" title="${t('chatStream.tokenUsageTitle', { total: formatTokenCount(tokenSummary.totalTokens), prompt: formatTokenCount(tokenSummary.promptTokens), completion: formatTokenCount(tokenSummary.completionTokens) })}">
            <span class="stat-icon token-icon">⬤</span>
            <span class="stat-label">${t('chatStream.tokenLabel')}</span>
            <span class="stat-value">${formatTokenCount(tokenSummary.totalTokens)}</span>
          </span>
        ` : '';
        processHeader.innerHTML = `
          <svg class="thinking-process-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 2a3 3 0 0 0-3 3v1a3 3 0 0 0 3 3 3 3 0 0 1 3 3v1a3 3 0 0 1-3 3 3 3 0 0 0-3 3v1a3 3 0 0 0 3 3"/>
            <circle cx="8" cy="12" r="1.5"/><circle cx="16" cy="12" r="1.5"/>
          </svg>
          <span class="thinking-process-title">${t('chatStream.thinkingProcess')}</span>
          <div class="thinking-process-stats">${statsHtml}${tokenStatsHtml}</div>
          <span class="thinking-process-duration">${totalDuration}</span>
          <svg class="thinking-process-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="6 9 12 15 18 9"/>
          </svg>
        `;
        
        // Token 统计点击事件（弹出明细弹窗）
        if (tokenSummary) {
          const tokenStat = processHeader.querySelector('.token-stat');
          if (tokenStat) {
            tokenStat.style.cursor = 'pointer';
            tokenStat.addEventListener('click', (e) => {
              e.stopPropagation();
              showTokenPopup(tokenSummary, tokenStat);
            });
          }
        }
        
        const processBody = document.createElement('div');
        processBody.className = 'thinking-process-body';
        const processContent = document.createElement('div');
        processContent.className = 'thinking-process-content';
        processBody.appendChild(processContent);
        
        // 移动 stream-content 的内容到 process-content
        while (streamContent.firstChild) {
          processContent.appendChild(streamContent.firstChild);
        }
        
        // 移除与最终答案重复的最后一个 thinking-content 和对应的 badge
        const thinkingContents = processContent.querySelectorAll('.thinking-content');
        const finalText = textContent.trim();
        if (thinkingContents.length > 0) {
          const lastContent = thinkingContents[thinkingContents.length - 1];
          const lastContentText = lastContent.textContent.trim();
          const shouldRemove = !wasRevised || (wasRevised && lastContentText === finalText);
          if (shouldRemove) {
            let prevSibling = lastContent.previousElementSibling;
            while (prevSibling) {
              if (prevSibling.classList.contains('thinking-badge')) {
                prevSibling.remove();
                break;
              }
              prevSibling = prevSibling.previousElementSibling;
            }
            lastContent.remove();
          }
        }
        
        // 检查 processContent 是否还有实际内容
        // 如果为空，则不显示思考过程区域，只显示最终答案
        const hasProcessContent = processContent.children.length > 0 && processContent.textContent.trim();
        
        if (hasProcessContent) {
          processHistory.appendChild(processHeader);
          processHistory.appendChild(processBody);
          
          // 创建最终答案区域（始终可见，不折叠）
          const finalAnswer = document.createElement('div');
          finalAnswer.className = 'final-answer';
          if (textContent && textContent.trim()) {
            finalAnswer.innerHTML = formatMessageContent(textContent);
          }
          
          // 清理 message-content 中的残留元素
          const origThinking = messageContent.querySelector('.thinking-indicator');
          if (origThinking) origThinking.remove();
          
          // 插入 process-history 和 final-answer
          messageContent.appendChild(processHistory);
          messageContent.appendChild(finalAnswer);
          
          // 点击头部：统计数字可按状态筛选，其他区域折叠/展开
          bindProcessHeaderClick(processHeader);
        } else {
          // 思考过程区域为空：直接渲染最终答案，不显示思考过程区域
          const origThinking = messageContent.querySelector('.thinking-indicator');
          if (origThinking) origThinking.remove();
          if (textContent && textContent.trim()) {
            streamContent.innerHTML = formatMessageContent(textContent);
          }
        }
      } else if (textContent && textContent.trim()) {
        // 没有思考内容：直接渲染最终答案
        streamContent.innerHTML = formatMessageContent(textContent);
      }
    }
  }
  
  // 设置数据属性（供工具栏按钮使用）
  element.classList.add('assistant', 'message');
  refreshToolGroupHeaders(element);
  writeMessageDatasetAttrs(element, {
    role: 'assistant',
    content,
    executionLog,
    messageId: element.dataset.messageId || null,
    rawTextContent: extractTextContent(content),
  });
  
  // 添加底部工具栏
  const footer = document.createElement('div');
  footer.className = 'message-footer';
  
  // 复制按钮
  const copyBtn = document.createElement('button');
  copyBtn.className = 'copy-btn';
  copyBtn.title = t('chatStream.copyMarkdown');
  copyBtn.setAttribute('aria-label', t('chatStream.copy'));
  copyBtn.innerHTML = [
    '<svg viewBox="0 0 16 16" fill="currentColor">',
    '<path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25zM5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25z"/>',
    '</svg>',
    '<span>' + t('chatStream.copy') + '</span>'
  ].join('');
  copyBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    copyAssistantMessage(element, copyBtn, e);
  });
  footer.appendChild(copyBtn);
  
  // 引用按钮
  const quoteBtn = document.createElement('button');
  quoteBtn.className = 'quote-btn';
  quoteBtn.title = t('chatStream.quoteTitle');
  quoteBtn.setAttribute('aria-label', t('chatStream.quote'));
  quoteBtn.innerHTML = [
    '<svg t="1781246498458" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="9645" width="14" height="14"><path d="M156.09136 606.57001a457.596822 457.596822 0 0 1 221.680239-392.516385 50.844091 50.844091 0 1 1 50.844091 86.943396 355.90864 355.90864 0 0 0-138.804369 152.532274h16.77855a152.532274 152.532274 0 1 1-152.532274 152.532274z m406.752731 0a457.596822 457.596822 0 0 1 221.680239-392.007944 50.844091 50.844091 0 1 1 50.844091 86.943396 355.90864 355.90864 0 0 0-138.804369 152.532274h16.77855a152.532274 152.532274 0 1 1-152.532274 152.532274z" fill="#8a8a8a" p-id="9646"></path></svg>',
    '<span>' + t('chatStream.quote') + '</span>'
  ].join('');
  quoteBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    quoteAndAsk(element);
  });
  footer.appendChild(quoteBtn);

  // 语音朗读按钮：仅正文足够且非代码主导的回答显示
  const speakBtn = createSpeakButton(element);
  if (speakBtn) footer.appendChild(speakBtn);

  // 全屏查看按钮（点击由 message-fullscreen 的 document 委托处理）
  footer.appendChild(createFullscreenButton());
  
  // 导出菜单
  const exportMenuContainer = document.createElement('div');
  exportMenuContainer.className = 'export-menu-container';
  
  const exportTriggerBtn = document.createElement('button');
  exportTriggerBtn.className = 'export-trigger-btn';
  exportTriggerBtn.title = t('chatStream.export');
  exportTriggerBtn.setAttribute('aria-label', t('chatStream.export'));
  exportTriggerBtn.innerHTML = '<svg t="1781245244396" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="5115" width="14" height="14"><path d="M496.213333 739.84c2.133333 2.133333 4.693333 3.84 7.68 5.12 0.853333 0.426667 2.133333 0.426667 2.986667 0.853333 1.706667 0.426667 2.986667 0.853333 4.693333 0.853334 5.546667 0 11.093333-2.133333 14.933334-6.4l256-256c8.533333-8.533333 8.533333-21.76 0-30.293334s-21.76-8.533333-30.293334 0L533.333333 674.133333V128c0-11.946667-9.386667-21.333333-21.333333-21.333333s-21.333333 9.386667-21.333333 21.333333v545.706667l-219.306667-219.306667c-8.533333-8.533333-21.76-8.533333-30.293333 0s-8.533333 21.76 0 30.293333l255.146666 255.146667zM768 874.666667H256c-11.946667 0-21.333333 9.386667-21.333333 21.333333s9.386667 21.333333 21.333333 21.333333h512c11.946667 0 21.333333-9.386667 21.333333-21.333333s-9.386667-21.333333-21.333333-21.333333z" fill="#8a8a8a" p-id="5116"></path></svg><span>' + t('chatStream.export') + '</span><svg class="dropdown-arrow" width="8" height="6" viewBox="0 0 8 6" fill="currentColor"><path d="M0 0l4 6 4-6z"/></svg>';
  
  const exportDropdown = document.createElement('div');
  exportDropdown.className = 'export-dropdown';
  exportDropdown.innerHTML = [
    '<button class="export-dropdown-item export-docx-item" type="button">',
    '<svg t="1781245550030" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="6544" width="32" height="32"><path d="M747.936 901.171H276.819c-72.2 0-130.953-55.224-130.953-123.078V244.721c0-67.854 58.752-123.078 130.953-123.078h383.525c6.597 0 12.937 2.505 17.795 6.954l192.363 178.046c5.317 4.96 8.386 11.914 8.386 19.227v452.223c0 67.854-58.752 123.078-130.952 123.078zM276.819 174.004c-43.31 0-78.592 31.703-78.592 70.717v533.372c0 39.015 35.282 70.718 78.592 70.718h471.117c43.31 0 78.592-31.703 78.592-70.718V337.324l-176.461-163.32H276.819z" fill="#8a8a8a" p-id="6545"></path><path d="M830.567 331.546H669.446c-14.471 0-26.18-11.71-26.18-26.181V156.209c0-14.471 11.709-26.18 26.18-26.18s26.181 11.709 26.181 26.18v122.976h134.94c14.471 0 26.181 11.709 26.181 26.18s-11.711 26.181-26.181 26.181z" fill="#8a8a8a" p-id="6546"></path><path d="M730.214 428.749l-92.04 343.616h-53.179L511.363 498.29l-75.677 274.074h-53.179l-92.04-343.616h49.088l69.542 255.667 69.541-255.667h63.406l69.541 255.667 69.541-255.667h49.088z" fill="#8a8a8a" p-id="6547"></path></svg>',
    '<span>' + t('chatStream.exportWord') + '</span>',
    '</button>',
    '<button class="export-dropdown-item export-pdf-item" type="button">',
    '<svg t="1781245863206" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="8152" width="32" height="32"><path d="M582.4 864H170.666667c-6.4 0-10.666667-4.266667-10.666667-10.666667V170.666667c0-6.4 4.266667-10.666667 10.666667-10.666667h309.333333V320c0 40.533333 34.133333 74.666667 74.666667 74.666667h160v38.4c0 17.066667 14.933333 32 32 32s32-14.933333 32-32V298.666667c0-8.533333-4.266667-17.066667-8.533334-23.466667l-170.666666-170.666667c-6.4-6.4-14.933333-8.533333-23.466667-8.533333H170.666667C130.133333 96 96 130.133333 96 170.666667v682.666666c0 40.533333 34.133333 74.666667 74.666667 74.666667h411.733333c17.066667 0 32-14.933333 32-32s-14.933333-32-32-32z m132.266667-550.4v17.066667H554.666667c-6.4 0-10.666667-4.266667-10.666667-10.666667V160h19.2l151.466667 153.6z" fill="#8a8a8a" p-id="8153"></path><path d="M332.8 533.333333c-12.8 0-19.2 2.133333-25.6 6.4-6.4 4.266667-8.533333 12.8-8.533333 23.466667v206.933333c0 6.4 2.133333 12.8 6.4 19.2 4.266667 4.266667 10.666667 8.533333 21.333333 8.533334s17.066667-4.266667 21.333333-8.533334c4.266667-4.266667 6.4-10.666667 6.4-19.2v-64h32c57.6 0 89.6-29.866667 89.6-87.466666 0-27.733333-8.533333-51.2-23.466666-64-14.933333-14.933333-36.266667-21.333333-66.133334-21.333334h-53.333333z m87.466667 85.333334c0 12.8-2.133333 23.466667-8.533334 27.733333-4.266667 4.266667-14.933333 8.533333-27.733333 8.533333h-32v-70.4H384c12.8 0 21.333333 2.133333 27.733333 8.533334 6.4 4.266667 8.533333 12.8 8.533334 25.6zM667.733333 571.733333c-8.533333-12.8-21.333333-21.333333-34.133333-29.866666-14.933333-4.266667-32-8.533333-51.2-8.533334h-61.866667c-8.533333 0-17.066667 0-23.466666 8.533334-2.133333 4.266667-4.266667 10.666667-4.266667 19.2V768c0 8.533333 2.133333 14.933333 4.266667 19.2 6.4 8.533333 14.933333 8.533333 23.466666 8.533333h64c19.2 0 34.133333-4.266667 49.066667-10.666666 12.8-6.4 25.6-17.066667 34.133333-29.866667 8.533333-12.8 14.933333-25.6 19.2-42.666667 4.266667-14.933333 6.4-32 6.4-49.066666 0-17.066667-2.133333-34.133333-6.4-49.066667-4.266667-14.933333-10.666667-29.866667-19.2-42.666667z m-42.666666 153.6c-8.533333 12.8-21.333333 19.2-38.4 19.2h-38.4v-160H576c21.333333 0 38.4 6.4 46.933333 19.2 10.666667 12.8 14.933333 34.133333 14.933334 59.733334 2.133333 27.733333-4.266667 46.933333-12.8 61.866666zM851.2 533.333333h-106.666667c-8.533333 0-17.066667 2.133333-21.333333 6.4-6.4 4.266667-8.533333 12.8-8.533333 21.333334v209.066666c0 6.4 2.133333 12.8 6.4 17.066667 4.266667 6.4 10.666667 8.533333 21.333333 8.533333 8.533333 0 17.066667-2.133333 21.333333-8.533333 2.133333-4.266667 6.4-8.533333 6.4-19.2v-85.333333h72.533334c12.8 0 23.466667-6.4 25.6-17.066667 2.133333-8.533333 2.133333-14.933333 0-17.066667-2.133333-4.266667-6.4-17.066667-25.6-17.066666H768v-49.066667h81.066667c8.533333 0 14.933333-2.133333 19.2-4.266667 4.266667-2.133333 8.533333-8.533333 8.533333-21.333333 2.133333-12.8-8.533333-23.466667-25.6-23.466667z" fill="#8a8a8a" p-id="8154"></path></svg>',
    '<span>' + t('chatStream.exportPdf') + '</span>',
    '</button>',
    '<button class="export-dropdown-item export-image-item" type="button">',
    '<svg t="1784207887308" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="5993" width="32" height="32"><path d="M400.696 268.795c-17.249 0-31.233 13.986-31.233 31.233v30.471c0 17.249 13.986 31.233 31.233 31.233s31.233-13.986 31.233-31.233v-30.471c0-17.249-13.985-31.233-31.233-31.233z" fill="#8a8a8a" p-id="5994"></path><path d="M623.649 361.734c17.249 0 31.234-13.986 31.234-31.233v-30.471c0-17.249-13.986-31.233-31.234-31.233s-31.233 13.986-31.233 31.233v30.471c-0.001 17.248 13.985 31.233 31.233 31.233z" fill="#8a8a8a" p-id="5995"></path><path d="M438.295 388.804c-14.656 9.104-19.155 28.362-10.050 43.013 11.209 18.047 41.976 48.59 86.157 48.59 43.958 0 75.1-30.313 86.574-48.223 9.303-14.529 5.068-33.847-9.455-43.15-14.539-9.298-33.852-5.068-43.15 9.455-0.122 0.199-13.38 19.45-33.969 19.45-20.009 0-32.444-18.128-33.278-19.373-9.166-14.423-28.28-18.805-42.829-9.761z" fill="#8a8a8a" p-id="5996"></path><path d="M824.508503 116.690676 571.592236 116.690676c-17.248849 0-31.233352 13.985526-31.233352 31.233352s13.985526 31.233352 31.233352 31.233352l252.916267 0c40.181141 0 72.878844 32.692586 72.878844 72.878844l0 396.966057-189.334159-165.29465c-12.20088-10.655687-30.517037-10.207479-42.173518 0.9967L468.578048 674.16231 309.521472 517.519714c-11.895935-11.70253-30.903847-12.002358-43.154869-0.645706L126.957507 646.163629l0-394.126382c0-40.186258 32.692586-72.878844 72.878844-72.878844l252.916267 0c17.248849 0 31.233352-13.985526 31.233352-31.233352S470.000444 116.690676 452.751594 116.690676L199.836351 116.690676c-74.632791 0-135.346571 60.71378-135.346571 135.346571l0 520.56405c0 74.632791 60.71378 135.346571 135.346571 135.346571l252.916267 0c17.248849 0 31.233352-13.985526 31.233352-31.233352s-13.985526-31.233352-31.233352-31.233352L199.836351 845.481164c-40.186258 0-72.878844-32.692586-72.878844-72.878844l0-41.23924 160.003134-148.385539 159.428036 157.007917c12.048407 11.865235 31.361265 11.981892 43.546795 0.274246l198.576661-190.68697 208.876238 182.346001 0 40.683585c0 40.186258-32.697703 72.878844-72.878844 72.878844L571.592236 845.481164c-17.248849 0-31.233352 13.985526-31.233352 31.233352s13.985526 31.233352 31.233352 31.233352l252.916267 0c74.627674 0 135.346571-60.71378 135.346571-135.346571L959.855074 252.037247C959.855074 177.404456 899.136178 116.690676 824.508503 116.690676z" fill="#8a8a8a" p-id="5997"></path></svg>',
    '<span>' + t('chatStream.exportImage') + '</span>',
    '</button>',
    '<button class="export-dropdown-item export-md-item" type="button">',
    '<svg t="1784038824502" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="1666" width="32" height="32"><path d="M601.216 85.333333a42.666667 42.666667 0 0 1 30.485333 12.821334l209.450667 213.973333a42.666667 42.666667 0 0 1 12.181333 29.866667V853.333333a85.333333 85.333333 0 0 1-85.333333 85.333334H256a85.333333 85.333333 0 0 1-85.333333-85.333334V170.666667a85.333333 85.333333 0 0 1 85.333333-85.333334h345.216z m-35.584 64H256a21.333333 21.333333 0 0 0-21.333333 21.333334v682.666666a21.333333 21.333333 0 0 0 21.333333 21.333334h512a21.333333 21.333333 0 0 0 21.333333-21.333334V395.413333h-191.68a32 32 0 0 1-32-32L565.632 149.333333z m64 38.186667v143.893333h140.821333L629.632 187.52z" fill="#8a8a8a" p-id="1667"></path><path d="M384.341333 800l-3.072-0.106667a32 32 0 0 1-29.162666-34.624l21.973333-256c2.752-32.256 46.165333-40.490667 60.544-11.477333l77.290667 156.010667 78.805333-156.224c14.08-27.925333 55.082667-20.906667 60.074667 8.789333l0.384 3.050667 20.714666 256a32 32 0 0 1-63.786666 5.162666l-11.541334-142.549333-56.341333 111.722667c-11.413333 22.613333-42.88 23.381333-55.744 2.517333l-1.493333-2.730667-54.912-110.826666-12.181334 142.016a32 32 0 0 1-31.552 29.269333z" fill="#8a8a8a" p-id="1668"></path></svg>',
    '<span>' + t('chatStream.exportMarkdown') + '</span>',
    '</button>'
  ].join('');
  
  const docxBtn = exportDropdown.querySelector('.export-docx-item');
  docxBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    const { exportAssistantMessageToDocx } = await import('./chat-export.js');
    exportAssistantMessageToDocx(element, docxBtn, exportDropdown);
  });
  
  const mdBtn = exportDropdown.querySelector('.export-md-item');
  mdBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    const { exportAssistantMessageToMarkdown } = await import('./chat-export.js');
    exportAssistantMessageToMarkdown(element, mdBtn, exportDropdown);
  });
  
  const pdfBtn = exportDropdown.querySelector('.export-pdf-item');
  pdfBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    const { exportAssistantMessageToPdf } = await import('./chat-export.js');
    exportAssistantMessageToPdf(element, pdfBtn, exportDropdown);
  });
  
  const imageBtn = exportDropdown.querySelector('.export-image-item');
  imageBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    const { exportAssistantMessageToImage } = await import('./chat-export.js');
    exportAssistantMessageToImage(element, imageBtn, exportDropdown);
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

  // Token 消耗小标签（方案三：footer 快速概览）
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

  // 文件产物按钮：静态分析 + AI 声明合并
  const declaredList = parseDeclaredArtifactsFromText(content);
  const artifacts = buildArtifactsForMessage(executionLog, content);
  if (declaredList.length) element.dataset.declaredArtifacts = JSON.stringify(declaredList);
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
  applyFilePathLinks(element, artifacts.map(a => a.path)).catch(() => {});

  // 执行日志按钮（如果启用且有日志）
  if (executionLog && executionLog.length > 0 && state.chatConfig?.enableExecutionLog) {
    const logBtn = document.createElement('button');
    logBtn.className = 'execution-log-btn';
    logBtn.type = 'button';
    logBtn.title = t('chatStream.executionLog');
    logBtn.innerHTML = [
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">',
      '<circle cx="12" cy="12" r="10"></circle>',
      '<polyline points="12 6 12 12 16 14"></polyline>',
      '</svg>'
    ].join('');
    rightActionsContainer.appendChild(logBtn);
  }
  
  // 质量评估徽章（反思评分）
  const hasReflection = reflectionScore !== null && reflectionScore !== undefined;
  const reflectionRounds = executionLog 
    ? executionLog.filter(e => e.nodeType === 'reflection' && e.reflectionType === 'post' && e.status === 'success').length 
    : 0;
  const postReflection = executionLog?.find(e => e.nodeType === 'reflection' && e.reflectionType === 'post');
  
  if (hasReflection && state.chatConfig?.enableExecutionLog) {
    const scoreColor = reflectionScore >= 8 ? 'score-high' : (reflectionScore >= 5 ? 'score-mid' : 'score-low');
    const scoreEmoji = reflectionScore >= 8 ? '✅' : (reflectionScore >= 5 ? '🔍' : '⚠️');
    const roundsTag = reflectionRounds > 1 ? t('chatStream.reflectionRoundsTag', { count: reflectionRounds }) : '';

    const scoreBadge = document.createElement('button');
    scoreBadge.className = 'reflection-score-btn';
    scoreBadge.type = 'button';
    scoreBadge.title = t('chatStream.qualityAssessmentTitle', { score: reflectionScore, rounds: roundsTag });
    scoreBadge.innerHTML = `<span class="reflection-badge ${scoreColor}"><span class="reflection-badge-emoji">${scoreEmoji}</span> ${reflectionScore}/10</span>`;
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
      wasRevised: false
    });
    
    rightActionsContainer.appendChild(scoreBadge);
  } else if (!hasReflection && postReflection && postReflection.status === 'failed' && state.chatConfig?.enableExecutionLog) {
    const warnBadge = document.createElement('button');
    warnBadge.className = 'reflection-score-btn';
    warnBadge.type = 'button';
    warnBadge.title = t('chatStream.reflectionFailedTitle');
    warnBadge.innerHTML = `<span class="reflection-badge score-low">${t('chatStream.reflectionFailedBadge')}</span>`;
    rightActionsContainer.appendChild(warnBadge);
  }
  
  // 原型预览按钮
  const prototypeCall = executionLog?.slice().reverse().find(e => e.nodeType === 'tool_exec' && (e.action?.name === 'preview_ui' || e.action?.name === 'preview_ui_prototype') && e.status === 'success');
  if (prototypeCall) {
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
    prototypeBtn.title = localOpened ? t('chatStream.prototypeOpenedLocal') : t('chatStream.viewUiPrototype');
    prototypeBtn.innerHTML = ICON_IMAGE_24;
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
    rightActionsContainer.appendChild(prototypeBtn);
  }

  // 收藏按钮
  const bookmarkBtn = document.createElement('button');
  bookmarkBtn.className = 'bookmark-btn';
  bookmarkBtn.title = t('chatStream.bookmarkMessage');
  bookmarkBtn.innerHTML = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>
    </svg>
  `;
  if (isBookmarked(state.activeSessionId, element.dataset.messageId)) {
    bookmarkBtn.classList.add('bookmarked');
    bookmarkBtn.title = t('chatStream.removeBookmark');
    bookmarkBtn.querySelector('svg').setAttribute('fill', 'currentColor');
  }
  bookmarkBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    const sid = state.activeSessionId;
    const mid = element.dataset.messageId;
    if (bookmarkBtn.classList.contains('bookmarked')) {
      await removeBookmark(sid, mid);
      updateBookmarkBtnState(bookmarkBtn, sid, mid);
      const { refreshBookmarkPanel } = await import('./bookmark-panel.js');
      refreshBookmarkPanel();
    } else {
      const textContent = getMessageTextContent(element);
      const sessionTitle = state.sessions.find(s => s.id === sid)?.title || '';
      await addBookmark(sid, mid, textContent, sessionTitle);
      updateBookmarkBtnState(bookmarkBtn, sid, mid);
      const { refreshBookmarkPanel } = await import('./bookmark-panel.js');
      refreshBookmarkPanel();
    }
  });
  rightActionsContainer.appendChild(bookmarkBtn);

  // 分叉按钮：基于此条 AI 回复创建消息级分叉（仅复制到此消息为止）
  const forkBtn = document.createElement('button');
  forkBtn.className = 'fork-btn';
  forkBtn.title = t('chatStream.forkSession');
  forkBtn.innerHTML = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/>
      <path d="M6 8.5v7"/><path d="M6 12h8a4 4 0 0 0 4-4V6"/>
    </svg>
  `;
  forkBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    const mid = element.dataset.messageId;
    if (!mid) return;
    await handleDuplicateSession(state.activeSessionId, mid);
  });
  rightActionsContainer.appendChild(forkBtn);

  const deleteBtn = document.createElement('button');
  deleteBtn.className = 'delete-btn';
  deleteBtn.title = t('chatStream.deleteMessage');
  deleteBtn.innerHTML = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <polyline points="3 6 5 6 21 6"></polyline>
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
    </svg>
  `;
  deleteBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    deleteMessage(element);
  });
  rightActionsContainer.appendChild(deleteBtn);

  footer.appendChild(rightActionsContainer);

  element.querySelector('.message-content').appendChild(footer);
  
  // 绑定事件委托（执行日志/反思弹窗点击）
  bindExecutionLogDelegate();
  bindReflectionBadgeDelegate();
  
  // 添加代码复制按钮、Mermaid 渲染等后处理
  addCodeCopyButtons();
  // Mermaid 异步渲染。持久化 HTML 由消费端（chat-manager 的
  // `dataset.htmlContent || outerHTML`）在捕获时直接读活 DOM 的 outerHTML，
  // 无需在此把整段 outerHTML 回写 dataset —— 旧写法既会让活 DOM 自我嵌套膨胀，
  // 且 renderMessageMermaid().then() 里那次异步写对同步捕获从不生效。详见 PERF-11。
  renderMessageMermaid(element);

  // AI 回答完成后：若用户未在流式过程中主动上滚，将该消息顶部滚入视图，方便从顶部阅读
  requestAnimationFrame(() => {
    ensureScrollListener();
    if (!_userScrolledUp) {
      const cc = document.getElementById('chatContainer');
      // 仅当该消息较高（超出视口 60%）时才回顶，避免短回答突兀跳动
      if (cc && element.offsetHeight > cc.clientHeight * 0.6) {
        // 回顶是平滑滚动，而流式最后一帧的“跟随到底”可能排在它之后执行：
        // 先清掉排队的滚动帧，并在动画期间抑制自动跟随，否则会被拉回底部。
        cancelPendingAutoScroll();
        _suppressAutoScrollUntil = Date.now() + 1000;
        _isProgramScroll = true;
        element.scrollIntoView({ behavior: 'smooth', block: 'start' });
        // 平滑滚动约 300ms，期间持续发 scroll 事件；动画结束后再开放用户滚动判定
        clearTimeout(_programScrollResetTimer);
        _programScrollResetTimer = setTimeout(() => { _isProgramScroll = false; }, 450);
      }
    }
    // 流式结束后保留待处理内容标记（转为静态圆点，提醒用户下面还有未看内容）
    // _hasPendingContent 仅当用户点击按钮或滚回底部时才清除
    updateScrollButtonState();
  });
}

/**
 * 统一的停止任务处理函数：供输入区停止按钮和流式消息内停止按钮共用
 * @param {HTMLElement} stopBtn - 被点击的停止按钮元素
 */
export function cancelStreamingTask(stopBtn) {
  if (!stopBtn || stopBtn.disabled) return false;

  // 通知队列：这是用户的"停"意图，本会话的自动接力必须暂停，
  // 否则下一条排队任务会立刻把刚停下来的任务重新拉起来
  try {
    document.dispatchEvent(new CustomEvent('task-stop-requested', { detail: { sessionId: state.activeSessionId } }));
  } catch { /* 非浏览器环境忽略 */ }

  stopBtn.disabled = true;
  stopBtn.style.opacity = '0.4';
  stopBtn.style.cursor = 'not-allowed';

  // 同时更新加载消息中的停止按钮（如果还存在）
  const loadingStopBtn = document.querySelector('.loading-message .stop-task-btn');
  if (loadingStopBtn) {
    loadingStopBtn.disabled = true;
    loadingStopBtn.style.opacity = '0.6';
    loadingStopBtn.style.cursor = 'not-allowed';
    const loadingText = document.querySelector('.loading-message .loading-text');
    if (loadingText) loadingText.textContent = t('chatStream.stopping');
  }

  // 发送取消消息到后台
  chrome.runtime.sendMessage({
    type: 'CANCEL_REACT',
    tabId: null,
    sessionId: state.activeSessionId
  });

  // 立即清理前端状态
  if (state.pendingCancelApi) {
    state.pendingCancelApi({
      message: t('chatStream.taskStopped'),
      executionLog: state.currentExecutionStatus?.executionLog || []
    });
  }

  // 返回是否真的发出了停止请求：调用方（停止并发送）据此决定是否需要补偿
  return true;
}

/**
 * 清理被取消的流式消息：移除思考中占位和状态文本，更新所有"执行中"状态为"已取消"
 */
export function finalizeCancelledStream(element) {
  if (!element) return;

  _clearRoundActivity(element);

  // 隐藏所有思考指示器
  element.querySelectorAll('.thinking-indicator').forEach(el => el.classList.add('hidden'));

  // 更新状态文本为"已取消"
  const statusDiv = element.querySelector('.stream-status');
  if (statusDiv) {
    statusDiv.textContent = '';
  }

  // 工具调用卡片：将"执行中..."替换为"已取消"
  element.querySelectorAll('.tool-call-executing').forEach(el => {
    el.textContent = t('chatStream.cancelled');
    el.classList.add('tool-call-cancelled');
  });

  // 子任务状态：将"执行中..."替换为"已取消"
  element.querySelectorAll('.subtask-status-label').forEach(el => {
    const spinner = el.querySelector('.subtask-spinner');
    if (spinner) spinner.remove();
    if (el.textContent.includes(t('chatStream.executing'))) {
      el.textContent = t('chatStream.cancelled');
    }
  });

  // 取消后不该再显示「正在执行」：摘掉卡片活动态（节点旋转环/呼吸底随之静止），
  // 并把节点状态位还原成静态 ○——否则被取消的节点会一直转圈，看起来还在跑
  element.querySelectorAll('.subtask-progress-active').forEach(el => el.classList.remove('subtask-progress-active'));
  element.querySelectorAll('.subtask-node-spinner').forEach(el => el.replaceWith('○'));

  // 移除所有 spinner 动画
  element.querySelectorAll('.subtask-spinner, .thinking-spinner, .loading-dots').forEach(el => el.remove());

  // 移除 streaming 动画类
  element.classList.remove('streaming');
  element.classList.add('stream-cancelled');

  // 隐藏所有"终止等待"按钮
  element.querySelectorAll('.tool-call-abort-btn').forEach(el => el.style.display = 'none');
  // 隐藏所有"终止命令"按钮
  element.querySelectorAll('.tool-call-terminate-btn').forEach(el => el.style.display = 'none');

  // 分组头部同步为已取消状态（停止转圈）
  refreshToolGroupHeaders(element);
}

export { initScrollToBottomBtn, updateScrollButtonState, resetScrollState, notifyNonStreamContentArrived, autoScrollToBottom, scrollStreamingToBottom, cancelPendingAutoScroll };
