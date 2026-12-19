// side_panel/terminal-panel.js - 交互式终端面板（xterm.js + PTY）
//
// 与阶段 1 的「命令控制台」不同：这里每个面板持有一个代理端常驻 PTY shell，
// 键盘输入直接透传给远端进程，支持 vim/top/ssh/sudo 等交互式程序、ANSI 颜色与窗口尺寸变化。
//
// 形态与搜索/收藏一致：侧栏图标 + 浮层面板 + 全屏；代理未连接时整个入口隐藏。
// 面板关闭不杀终端会话，重开时按 termId 重连并回放输出；刷新页面后按 sessionId + workdir 找回。

import state from './state.js';
import { t, registerTranslations } from '../shared/i18n.js';
import { getSideRailSlot } from './side-rail.js';
import { enablePanelFloat } from './panel-float.js';
import { clampPanelToViewport, releasePanelClamp } from './utils.js';
import { createFullscreenButton, bindFullscreenButton, exitPanelFullscreen } from './panel-fullscreen.js';
import { getResolvedTheme, subscribeTheme } from '../shared/theme.js';
import logger from '../shared/logger.js';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import {
  getTerminalContext,
  createTerminalSession,
  listTerminalSessions,
  closeTerminalSession,
  buildTerminalWsUrl,
  openTerminalSocket,
  getTerminalInstallStatus,
} from './terminal-client.js';

registerTranslations('zh', {
  terminal: {
    title: '终端',
    toggleTitle: '终端（在代理机器上打开交互式 shell）',
    closeTitle: '关闭',
    clearTitle: '清屏',
    statusConnecting: '连接中',
    statusConnected: '已连接',
    statusDisconnected: '已断开',
    statusInstalling: '安装组件中',
    agentNotPaired: '代理未配对，请先在设置中完成配对',
    agentUnavailable: '代理连接不可用',
    noAgent: '未连接代理',
    ptyUnavailable: '终端组件未安装或安装失败，请稍后重新打开终端重试',
    ptyInstalling: '终端组件正在后台自动安装，稍等几秒后重新打开终端即可',
    installWaiting: '首次使用终端需要安装组件，正在后台安装，完成后会自动连接…',
    installElapsed: '已等待 {seconds}s，安装完成后会自动连接…',
    installDone: '终端组件安装完成，正在连接…',
    installFailed: '终端组件安装失败',
    installTimeout: '等待终端组件安装超时，请稍后重新打开终端重试',
    newTabTitle: '新建终端（当前会话工作目录）',
    tabCloseTitle: '关闭此终端',
    hintOtherSession: '当前终端属于其他会话，本会话还没有终端',
    hintOtherSessionHasTab: '当前终端属于其他会话',
    hintNew: '新建本会话终端',
    hintSwitch: '切换到本会话终端',
    menuCopy: '复制',
    menuPaste: '粘贴',
    menuSelectAll: '全选',
    menuClear: '清屏',
    menuRename: '重命名此终端',
    menuNewTab: '新建终端',
    menuCloseTab: '关闭此终端',
    tooManySessions: '代理端终端数量已达上限，请关闭不用的终端后重试',
    reconnecting: '连接已断开，正在重连…',
    reconnectFailed: '自动重连失败，请关闭后重新打开该终端',
    notSupported: '当前代理版本不支持交互式终端，请更新代理',
    createFailed: '终端创建失败',
    connectTimeout: '终端连接超时',
    sessionEnded: '会话已结束',
    disconnected: '终端连接已断开',
    sessionSwitched: '会话已切换，已重建终端',
    workdirChanged: '工作目录已变更，已重建终端',
    agentSwitched: '代理已切换，已重建终端',
  },
});

registerTranslations('en', {
  terminal: {
    title: 'Terminal',
    toggleTitle: 'Terminal (open an interactive shell on the agent machine)',
    closeTitle: 'Close',
    clearTitle: 'Clear',
    statusConnecting: 'Connecting',
    statusConnected: 'Connected',
    statusDisconnected: 'Disconnected',
    statusInstalling: 'Installing',
    agentNotPaired: 'Agent not paired. Please complete pairing in Settings first.',
    agentUnavailable: 'Agent unreachable',
    noAgent: 'No agent',
    ptyUnavailable: 'Terminal component is not installed or failed to install. Reopen the terminal later to retry.',
    ptyInstalling: 'The terminal component is being installed in the background. Reopen the terminal in a few seconds.',
    installWaiting: 'Installing the terminal component on first use. It will connect automatically when done…',
    installElapsed: 'Waited {seconds}s — connecting automatically once installation finishes…',
    installDone: 'Terminal component installed, connecting…',
    installFailed: 'Terminal component installation failed',
    installTimeout: 'Timed out waiting for the terminal component. Reopen the terminal later to retry.',
    newTabTitle: 'New terminal (current session workdir)',
    tabCloseTitle: 'Close this terminal',
    hintOtherSession: 'This terminal belongs to another session; this session has none yet',
    hintOtherSessionHasTab: 'This terminal belongs to another session',
    hintNew: 'New terminal for this session',
    hintSwitch: 'Switch to this session\'s terminal',
    menuCopy: 'Copy',
    menuPaste: 'Paste',
    menuSelectAll: 'Select All',
    menuClear: 'Clear',
    menuRename: 'Rename This Terminal',
    menuNewTab: 'New Terminal',
    menuCloseTab: 'Close This Terminal',
    tooManySessions: 'The agent reached its terminal limit. Close an unused terminal and try again.',
    reconnecting: 'Connection lost, reconnecting…',
    reconnectFailed: 'Reconnect failed. Close and reopen this terminal.',
    notSupported: 'The current agent version does not support interactive terminals. Please update the agent.',
    createFailed: 'Failed to create terminal',
    connectTimeout: 'Terminal connection timed out',
    sessionEnded: 'Session ended',
    disconnected: 'Terminal connection closed',
    sessionSwitched: 'Session switched, terminal recreated',
    workdirChanged: 'Workdir changed, terminal recreated',
    agentSwitched: 'Agent switched, terminal recreated',
  },
});

// xterm 的 ANSI 调色板（亮/暗主题各一套，背景/前景/光标取当前主题 CSS 变量）
const ANSI_LIGHT = {
  black: '#24292f',
  red: '#cf222e',
  green: '#116329',
  yellow: '#4d2d00',
  blue: '#0969da',
  magenta: '#8250df',
  cyan: '#1b7c83',
  white: '#6e7781',
  brightBlack: '#57606a',
  brightRed: '#a40e26',
  brightGreen: '#1a7f37',
  brightYellow: '#633c01',
  brightBlue: '#218bff',
  brightMagenta: '#a475f9',
  brightCyan: '#3192aa',
  brightWhite: '#8c959f',
};

const ANSI_DARK = {
  black: '#484f58',
  red: '#ff7b72',
  green: '#3fb950',
  yellow: '#d29922',
  blue: '#58a6ff',
  magenta: '#bc8cff',
  cyan: '#39c5cf',
  white: '#b1bac4',
  brightBlack: '#6e7681',
  brightRed: '#ffa198',
  brightGreen: '#56d364',
  brightYellow: '#e3b341',
  brightBlue: '#79c0ff',
  brightMagenta: '#d2a8ff',
  brightCyan: '#56d4dd',
  brightWhite: '#f0f6fc',
};

let initialized = false;
let dom = {};
let ctx = null;
let contextToken = 0;
let fitTimer = null;
let openFocusTimer = null;
let stageObserver = null;
// 多终端标签：每个标签一个独立 PTY + xterm 实例
let tabs = [];
let activeTabId = null;
let tabSeq = 0;

// 断线自动重连：只在「当前激活标签」上做，指数退避，超过次数就停（交回用户手动重开）
const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 15000;
const RECONNECT_MAX_ATTEMPTS = 5;

/**
 * 初始化终端面板：创建侧栏入口与浮层 DOM（xterm 延迟到首次打开再创建）
 */
export function initTerminalPanel() {
  if (initialized) return;
  initialized = true;

  const container = document.createElement('div');
  container.className = 'terminal-panel-container';
  container.id = 'terminalPanelContainer';
  container.style.display = 'none';
  container.innerHTML = `
    <button class="terminal-panel-toggle" id="terminalPanelToggle" title="${t('terminal.toggleTitle')}">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <rect x="3" y="4" width="18" height="16" rx="2"/>
        <path d="M7 9l3 3-3 3"/>
        <path d="M13 15h4"/>
      </svg>
    </button>
    <div class="terminal-panel" id="terminalPanel">
      <div class="terminal-panel-header">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:16px;height:16px;color:var(--info-500);">
          <rect x="3" y="4" width="18" height="16" rx="2"/>
          <path d="M7 9l3 3-3 3"/>
          <path d="M13 15h4"/>
        </svg>
        <span class="terminal-panel-title">${t('terminal.title')}</span>
        <span class="terminal-agent-name" id="terminalAgentName"></span>
        <span class="terminal-status disconnected" id="terminalStatus">
          <i class="terminal-status-dot"></i>
          <span id="terminalStatusText">${t('terminal.statusDisconnected')}</span>
        </span>
        <button class="terminal-icon-btn" id="terminalNewTabBtn" title="${t('terminal.newTabTitle')}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 5v14"/>
            <path d="M5 12h14"/>
          </svg>
        </button>
        <button class="terminal-icon-btn" id="terminalClearBtn" title="${t('terminal.clearTitle')}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 6h18"/>
            <path d="M8 6V4h8v2"/>
            <path d="M19 6l-1 14H6L5 6"/>
          </svg>
        </button>
        <button class="terminal-panel-close-btn" id="terminalPanelClose" title="${t('terminal.closeTitle')}">
          <svg viewBox="0 0 16 16" fill="currentColor"><path d="M4.646 4.646a.5.5 0 0 1 .708 0L8 7.293l2.646-2.647a.5.5 0 0 1 .708.708L8.707 8l2.647 2.646a.5.5 0 0 1-.708.708L8 8.707l-2.646 2.647a.5.5 0 0 1-.708-.708L7.293 8 4.646 5.354a.5.5 0 0 1 0-.708z"/></svg>
        </button>
      </div>
      <div class="terminal-tabs" id="terminalTabs"></div>
      <div class="terminal-session-hint" id="terminalSessionHint"></div>
      <div class="terminal-stage" id="terminalXterm"></div>
    </div>
  `;
  getSideRailSlot('terminal').appendChild(container);

  dom.container = container;
  dom.panel = container.querySelector('#terminalPanel');
  dom.toggle = container.querySelector('#terminalPanelToggle');
  dom.agentName = container.querySelector('#terminalAgentName');
  dom.status = container.querySelector('#terminalStatus');
  dom.statusText = container.querySelector('#terminalStatusText');
  dom.stage = container.querySelector('#terminalXterm');
  dom.tabs = container.querySelector('#terminalTabs');
  dom.hint = container.querySelector('#terminalSessionHint');
  dom.newTabBtn = container.querySelector('#terminalNewTabBtn');
  dom.clearBtn = container.querySelector('#terminalClearBtn');
  dom.closeBtn = container.querySelector('#terminalPanelClose');

  // 支持标题栏拖拽移动 + 右下角拖拽缩放
  enablePanelFloat(dom.panel, {
    header: dom.panel.querySelector('.terminal-panel-header'),
    minWidth: 300,
    minHeight: 220,
  });

  // 所有标签共用一块 stage：尺寸变化时只需重排当前激活标签
  if (typeof ResizeObserver !== 'undefined') {
    stageObserver = new ResizeObserver(() => scheduleFit());
    stageObserver.observe(dom.stage);
  }

  bindEvents();
  // 主题订阅只注册一次：subscribeTheme 不支持取消订阅，按标签订阅会在开关标签时持续累积
  subscribeTheme(() => {
    for (const tab of tabs) {
      if (tab.term) tab.term.options.theme = buildTheme();
    }
  });
  updateTerminalPanelVisibility(state.agentPlatform?.connected === true);
  logger.debug('[TerminalPanel] xterm panel initialized');
}

/**
 * 入口可见性：与工作目录一致，代理未连接时隐藏整个入口
 * @param {boolean} connected
 */
export function updateTerminalPanelVisibility(connected) {
  if (!initialized || !dom.container) return;
  if (connected) {
    dom.container.style.display = '';
    return;
  }
  dom.container.style.display = 'none';
  closePanel();
  // 断线：断开所有标签的连接（终端内容保留，重连后按需恢复）
  contextToken++;
  ctx = null;
  for (const tab of tabs) {
    tab.connToken++;
    tab.installWatchId++;
    tab.connecting = false;
    tab.reconnectAttempt = 0;
    clearReconnectTimer(tab);
    const current = tab.socket;
    tab.socket = null;
    tab.lastSize = null;
    try { current?.close(); } catch { /* 已关闭 */ }
    setTabStatus(tab, 'disconnected');
  }
}

/**
 * 代理/工作目录变化：丢弃各标签的旧会话并按原目录重建
 * （切换聊天会话不再走这里——终端不随会话切换，见 session-switched 处理）
 * @param {string} [reason] 写入终端的提示文案
 */
export function resetTerminalContext(reason = '') {
  contextToken++;
  ctx = null;
  for (const tab of tabs) {
    tab.connToken++;
    tab.installWatchId++;
    tab.connecting = false;
    tab.reconnectAttempt = 0;
    clearReconnectTimer(tab);
    const current = tab.socket;
    tab.socket = null;
    tab.lastSize = null;
    try { current?.close(); } catch { /* 已关闭 */ }
    // 同代理内切目录时顺手回收旧 PTY；切代理时请求会落到新代理上而失败，
    // 旧会话由代理端空闲回收兜底
    if (tab.termId) closeTerminalSession(tab.termId).catch(() => {});
    tab.termId = null;
    // 旧目录只对旧代理有效：清空后按新代理的默认工作目录重建，避免 403
    tab.cwd = '';
    tab.tabEl.title = tab.title;
    tab.term?.reset();
    if (reason) tab.term?.writeln(`\x1b[2m${reason}\x1b[0m`);
    setTabStatus(tab, 'disconnected');
  }
  if (!initialized) return;

  updateHeader();
  updateSessionHint();
  if (!isOpen()) return;
  // 只重建当前可见的标签，其余标签等切到时再懒连接（避免一次拉起 N 个 shell）
  connectTab(activeTab()).catch(err => logger.warn('[TerminalPanel] rebuild session failed:', err?.message || err));
}

function isOpen() {
  return !!dom.panel?.classList.contains('expanded');
}

function bindEvents() {
  dom.toggle.addEventListener('click', () => {
    if (isOpen()) closePanel();
    else openPanel();
  });

  dom.closeBtn.addEventListener('click', () => closePanel());
  dom.newTabBtn.addEventListener('click', () => {
    newTabForCurrentSession().catch(() => {});
  });

  // 右键：接管浏览器默认菜单（也接管 xterm 的右键选词），弹终端操作菜单
  dom.stage.addEventListener('contextmenu', (event) => {
    const tab = activeTab();
    if (!tab) return;
    event.preventDefault();
    event.stopPropagation();
    openTerminalContextMenu(event, tab);
  });

  // 标签栏右键：按习惯给出「这个标签」的操作（重命名/新建/关闭），不切换当前标签
  dom.tabs.addEventListener('contextmenu', (event) => {
    const tabEl = event.target.closest('.terminal-tab');
    if (!tabEl) return;
    const tab = tabs.find(item => item.tabEl === tabEl);
    // 正在重命名的输入框保留原生菜单（复制/粘贴文本）
    if (!tab || tab.renaming) return;
    event.preventDefault();
    event.stopPropagation();
    openTerminalContextMenu(event, tab, tabMenuActions());
  });

  const fsBtn = createFullscreenButton('terminal-panel-close-btn');
  dom.closeBtn.before(fsBtn);
  bindFullscreenButton(fsBtn, dom.panel, {
    headerEl: dom.panel.querySelector('.terminal-panel-header'),
    onToggle: (on) => {
      if (!on) {
        clampPanelToViewport(dom.panel);
        setTimeout(() => clampPanelToViewport(dom.panel), 280);
      }
      // 点击按钮会把焦点从 xterm 的隐藏输入框抢到按钮上，切换后要还回去，
      // 否则用户还得再点一次终端区域才能输入。
      activeTab()?.term?.focus();
      // 全屏切换会改变终端可视尺寸，等布局稳住后重新 fit，fit 完再补一次聚焦
      setTimeout(() => {
        fitTab(activeTab(), true);
        activeTab()?.term?.focus();
      }, 300);
    },
  });

  dom.clearBtn.addEventListener('click', () => {
    const tab = activeTab();
    tab?.term?.clear();
    tab?.term?.focus();
    if (tab?.socket) tab.socket.sendInput('\f');
  });

  document.addEventListener('agent-connection-changed', (e) => {
    const connected = e?.detail?.connected === true;
    updateTerminalPanelVisibility(connected);
    // 只恢复当前可见标签；其余标签在切到时懒连接，避免一次拉起多个 shell
    if (connected && isOpen()) connectTab(activeTab()).catch(() => {});
  });

  // 切换聊天会话：终端不跟随、不重建、不新建，只刷新提示与后续新终端的工作目录
  document.addEventListener('session-switched', () => {
    invalidateContext();
    refreshContext().catch(() => {});
    updateSessionHint();
  });
  document.addEventListener('session-workdir-changed', (e) => {
    const sid = e?.detail?.sessionId;
    if (sid && sid !== state.activeSessionId) return;
    invalidateContext();
    refreshContext().catch(() => {});
    updateSessionHint();
  });
}

async function openPanel() {
  dom.panel.classList.add('expanded');
  clampPanelToViewport(dom.panel);

  // 先保证当前会话有终端（已有则激活、没有则按其工作目录新建）
  await ensureTabForCurrentSession();
  fitTab(activeTab(), true);
  // 展开有 0.25s 的 visibility/opacity 过渡：过渡结束前面板仍是 visibility:hidden，
  // 此时对 xterm 的隐藏 textarea 调 focus() 会被浏览器忽略，用户还得再点一次终端才能输入。
  requestAnimationFrame(() => {
    fitTab(activeTab(), true);
    activeTab()?.term?.focus();
  });
  clearTimeout(openFocusTimer);
  openFocusTimer = setTimeout(() => {
    openFocusTimer = null;
    if (!isOpen()) return;
    fitTab(activeTab());
    activeTab()?.term?.focus();
  }, 260);

  // 其它标签不在这里恢复：切到该标签时由 activateTab 懒连接
  updateSessionHint();
}

function closePanel() {
  if (!initialized || !dom.panel) return;
  clearTimeout(openFocusTimer);
  openFocusTimer = null;
  closeTerminalContextMenu();
  // 停止在途的依赖安装轮询与断线重连（标签与连接保留，重开面板继续用）
  for (const tab of tabs) {
    tab.installWatchId++;
    clearReconnectTimer(tab);
  }
  dom.panel.classList.remove('expanded');
  exitPanelFullscreen(dom.panel);
  releasePanelClamp(dom.panel);
}

/* ==================== xterm ==================== */

/**
 * 为一个标签创建 xterm 实例并挂到它自己的容器上
 * @param {Object} tab
 */
function createTerminalForTab(tab) {
  if (tab.term) return;
  const host = tab.el.querySelector('.xterm-host');
  if (!host) return;

  tab.term = new Terminal({
    cursorBlink: true,
    cursorStyle: 'block',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
    fontSize: 12,
    lineHeight: 1.25,
    letterSpacing: 0,
    scrollback: 5000,
    allowProposedApi: true,
    // xterm 6.x 用 VS Code 自定义滚动条组件，其宽度 verticalScrollbarSize 绑定在
    // overviewRuler.width 上（默认 14px，很粗）。设为 6 与侧栏助手列表 .agent-list-scroll 一致；
    // 同时 theme.overviewRulerBorder 设为透明，避免启用 ruler 后画出一条 1px 竖线。
    overviewRuler: { width: 6 },
    // macOS 上 xterm 默认右键选中光标下单词，会覆盖用户已有选区；这里自己接管右键菜单
    rightClickSelectsWord: false,
    theme: buildTheme(),
  });
  tab.fitAddon = new FitAddon();
  tab.term.loadAddon(tab.fitAddon);
  tab.term.open(host);

  tab.term.onData((data) => {
    if (tab.socket) tab.socket.sendInput(data);
  });
  tab.term.attachCustomKeyEventHandler(event => handleTerminalKey(tab, event));
}

/**
 * 终端快捷键：有选区时 Cmd/Ctrl+C 复制，Cmd/Ctrl+V 粘贴；
 * 其余按键原样交给 PTY（无选区时 Ctrl+C 就是 SIGINT）
 * @param {Object} tab
 * @param {KeyboardEvent} event
 * @returns {boolean}
 */
function handleTerminalKey(tab, event) {
  if (event.type !== 'keydown') return true;
  if (!(event.metaKey || event.ctrlKey)) return true;

  const key = event.key.toLowerCase();
  if (key === 'c' && tab.term?.hasSelection()) {
    navigator.clipboard?.writeText(tab.term.getSelection()).catch(() => {});
    return false;
  }
  if (key === 'v') {
    // 交给 xterm 的 paste 处理：换行归一 + bracketed paste 包裹（多行粘贴不会被逐行执行）
    // preventDefault 掉浏览器原生 paste 事件，否则会和这里重复粘贴
    event.preventDefault?.();
    navigator.clipboard?.readText()
      .then((text) => {
        if (text) tab.term?.paste(text);
      })
      .catch(() => {});
    return false;
  }
  return true;
}

/* ==================== 右键菜单 ==================== */

// 与 Git / 工作目录面板共用 .git-context-menu 样式，避免再造一套视觉
let contextMenu = null;
let contextMenuCleanup = null;

function closeTerminalContextMenu() {
  if (contextMenu) {
    contextMenu.remove();
    contextMenu = null;
  }
  if (contextMenuCleanup) {
    contextMenuCleanup();
    contextMenuCleanup = null;
  }
}

/**
 * 终端内容区右键菜单项：有选区才可以复制；其余动作对终端本身都可用
 * @param {Object} tab
 * @returns {Array<Object>}
 */
function terminalMenuActions(tab) {
  return [
    { action: 'copy', label: t('terminal.menuCopy'), disabled: !tab.term?.hasSelection() },
    { action: 'paste', label: t('terminal.menuPaste') },
    { separator: true },
    { action: 'selectAll', label: t('terminal.menuSelectAll') },
    { action: 'clear', label: t('terminal.menuClear') },
    { separator: true },
    { action: 'renameTab', label: t('terminal.menuRename') },
    { action: 'newTab', label: t('terminal.menuNewTab') },
    { action: 'closeTab', label: t('terminal.menuCloseTab') },
  ];
}

/**
 * 标签栏右键菜单项：只保留针对「这个标签」的操作
 * @returns {Array<Object>}
 */
function tabMenuActions() {
  return [
    { action: 'renameTab', label: t('terminal.menuRename') },
    { separator: true },
    { action: 'newTab', label: t('terminal.menuNewTab') },
    { action: 'closeTab', label: t('terminal.menuCloseTab') },
  ];
}

/**
 * 在鼠标位置弹出终端右键菜单（贴边夹取，避免超出侧栏视口）
 * @param {MouseEvent} event
 * @param {Object} tab
 * @param {Array<Object>} [actions] 菜单项，缺省为终端内容区菜单
 */
function openTerminalContextMenu(event, tab, actions) {
  closeTerminalContextMenu();
  if (!tab?.term) return;

  const menu = document.createElement('div');
  menu.className = 'git-context-menu terminal-context-menu';
  menu.innerHTML = (actions || terminalMenuActions(tab))
    .map(item => (item.separator
      ? '<div class="git-context-sep"></div>'
      : `<button class="git-context-item" type="button" data-terminal-action="${item.action}"${item.disabled ? ' disabled' : ''}>${item.label}</button>`))
    .join('');
  document.body.appendChild(menu);

  const margin = 8;
  menu.style.left = `${Math.max(margin, Math.min(event.clientX, window.innerWidth - menu.offsetWidth - margin))}px`;
  menu.style.top = `${Math.max(margin, Math.min(event.clientY, window.innerHeight - menu.offsetHeight - margin))}px`;
  contextMenu = menu;

  menu.addEventListener('click', (clickEvent) => {
    const btn = clickEvent.target.closest('[data-terminal-action]');
    if (!btn || btn.disabled) return;
    clickEvent.stopPropagation();
    const action = btn.dataset.terminalAction;
    closeTerminalContextMenu();
    runTerminalMenuAction(action, tab);
  });

  const onPointerDown = (downEvent) => {
    if (contextMenu?.contains(downEvent.target)) return;
    closeTerminalContextMenu();
  };
  const onKeydown = (keyEvent) => {
    if (keyEvent.key !== 'Escape') return;
    keyEvent.preventDefault();
    keyEvent.stopPropagation();
    closeTerminalContextMenu();
  };
  const closeOnScroll = () => closeTerminalContextMenu();

  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('keydown', onKeydown, true);
  window.addEventListener('resize', closeOnScroll);
  dom.stage.addEventListener('scroll', closeOnScroll, true);
  contextMenuCleanup = () => {
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('keydown', onKeydown, true);
    window.removeEventListener('resize', closeOnScroll);
    dom.stage.removeEventListener('scroll', closeOnScroll, true);
  };
}

/**
 * 执行右键菜单动作；菜单按钮会抢走焦点，操作完把焦点还给终端
 * @param {string} action
 * @param {Object} tab
 */
function runTerminalMenuAction(action, tab) {
  const refocus = () => tab.term?.focus();
  if (action === 'copy') {
    const text = tab.term?.getSelection() || '';
    if (text) navigator.clipboard?.writeText(text).catch(() => {});
    refocus();
    return;
  }
  if (action === 'paste') {
    navigator.clipboard?.readText()
      .then((text) => {
        if (text) tab.term?.paste(text);
      })
      .catch(() => {})
      .finally(refocus);
    return;
  }
  if (action === 'selectAll') {
    tab.term?.selectAll();
    refocus();
    return;
  }
  if (action === 'clear') {
    tab.term?.clear();
    tab.socket?.sendInput('\f');
    refocus();
    return;
  }
  if (action === 'renameTab') {
    startTabRename(tab);
    return;
  }
  if (action === 'newTab') {
    newTabForCurrentSession().catch(() => {});
    return;
  }
  if (action === 'closeTab') closeTab(tab);
}

function readCssVar(name) {
  try {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  } catch {
    return '';
  }
}

/**
 * 终端主题：背景/前景跟随当前亮暗主题，ANSI 颜色用两套固定调色板
 * @returns {Object}
 */
function buildTheme() {
  const dark = getResolvedTheme() === 'dark';
  const background = readCssVar('--bg-surface') || (dark ? '#1e2128' : '#ffffff');
  return {
    background,
    foreground: readCssVar('--text-primary') || (dark ? '#e8eaef' : '#333333'),
    cursor: readCssVar('--brand-500') || '#667eea',
    cursorAccent: background,
    selectionBackground: dark ? 'rgba(141, 162, 242, 0.35)' : 'rgba(102, 126, 234, 0.25)',
    // 自定义滚动条滑块颜色，与收藏/搜索等面板的 --border-default / --border-strong 一致
    scrollbar: readCssVar('--border-default') || (dark ? '#3d4452' : '#afb8c1'),
    scrollbarHover: readCssVar('--border-strong') || (dark ? '#525a6b' : '#8c959f'),
    scrollbarActive: readCssVar('--border-strong') || (dark ? '#525a6b' : '#8c959f'),
    // overviewRuler 启用后会画一条 1px 边框竖线，设为完全透明去掉它（xterm 不识别 'transparent'）
    overviewRulerBorder: '#00000000',
    ...(dark ? ANSI_DARK : ANSI_LIGHT),
  };
}

/**
 * 适配某个标签的行列数并把新尺寸同步给它的 PTY（只有当前激活且可见的标签能测量）
 * @param {Object|null} tab
 * @param {boolean} [force] 是否强制发送（全屏切换 / 首次连接）
 * @returns {{ cols: number, rows: number }|null}
 */
function fitTab(tab, force = false) {
  if (!tab?.term || !tab.fitAddon || !isOpen() || tab !== activeTab()) return null;
  try {
    tab.fitAddon.fit();
  } catch {
    return null;
  }
  const size = { cols: tab.term.cols, rows: tab.term.rows };
  if (tab.socket && (force || !tab.lastSize || size.cols !== tab.lastSize.cols || size.rows !== tab.lastSize.rows)) {
    tab.socket.resize(size.cols, size.rows);
    tab.lastSize = size;
  }
  return size;
}

function scheduleFit() {
  if (fitTimer) return;
  fitTimer = setTimeout(() => {
    fitTimer = null;
    fitTab(activeTab());
  }, 80);
}

/* ==================== 会话连接 ==================== */

async function ensureContext() {
  if (ctx) return ctx;
  return refreshContext();
}

/**
 * 让上下文缓存失效：工作目录随会话、代理变化，续用旧值会把终端建到错误目录
 * （同时作废在途的刷新，避免旧请求把缓存写回来）
 */
function invalidateContext() {
  ctx = null;
  contextToken++;
}

async function refreshContext() {
  const token = ++contextToken;
  const next = await getTerminalContext();
  if (token !== contextToken) return ctx;
  ctx = next;
  updateHeader();
  return ctx;
}

function updateHeader() {
  if (!dom.agentName) return;
  dom.agentName.textContent = ctx?.agentName || t('terminal.noAgent');
  dom.agentName.title = ctx
    ? [ctx.agentName, ctx.shell, ctx.workdir].filter(Boolean).join(' · ')
    : t('terminal.agentUnavailable');
}

function setTabStatus(tab, kind) {
  if (!tab) return;
  tab.status = kind;
  if (tab.tabEl) tab.tabEl.dataset.status = kind;
  if (tab === activeTab()) updateStatusFromActive();
}

/** 头部状态跟随当前激活标签 */
function updateStatusFromActive() {
  const kind = activeTab()?.status || 'disconnected';
  if (!dom.status) return;
  dom.status.classList.toggle('connected', kind === 'connected');
  // 安装依赖期间复用 connecting 的脉冲圆点
  dom.status.classList.toggle('connecting', kind === 'connecting' || kind === 'installing');
  dom.status.classList.toggle('disconnected', kind === 'disconnected');
  dom.statusText.textContent = kind === 'connected'
    ? t('terminal.statusConnected')
    : kind === 'installing'
      ? t('terminal.statusInstalling')
      : kind === 'connecting'
        ? t('terminal.statusConnecting')
        : t('terminal.statusDisconnected');
}

/* ==================== 标签管理 ==================== */

function activeTab() {
  return tabs.find(item => item.id === activeTabId) || null;
}

function currentSessionId() {
  return state.activeSessionId || null;
}

/** 同会话内的第几个终端，用于生成「目录名 (2)」这样的标题 */
function tabTitleFor(cwd, sessionId) {
  const base = String(cwd || '').split(/[\\/]/).filter(Boolean).pop() || t('terminal.title');
  const same = tabs.filter(item => item.sessionId === (sessionId ?? null)).length;
  return same > 0 ? `${base} (${same + 1})` : base;
}

/**
 * 新建一个标签：独立 xterm + 独立容器，并挂进标签栏
 * @param {{ cwd?: string, sessionId?: string|null, termId?: string|null }} [opts]
 * @returns {Object} tab
 */
function createTab({ cwd = '', sessionId = null, termId = null } = {}) {
  const id = `tab_${++tabSeq}`;
  const el = document.createElement('div');
  el.className = 'terminal-xterm';
  el.innerHTML = '<div class="xterm-host"></div>';
  dom.stage.appendChild(el);

  const tabEl = document.createElement('div');
  tabEl.className = 'terminal-tab';
  tabEl.dataset.tabId = id;
  tabEl.innerHTML = `
    <i class="terminal-tab-dot"></i>
    <span class="terminal-tab-title"></span>
    <button class="terminal-tab-close" title="${t('terminal.tabCloseTitle')}">
      <svg viewBox="0 0 16 16" fill="currentColor"><path d="M4.646 4.646a.5.5 0 0 1 .708 0L8 7.293l2.646-2.647a.5.5 0 0 1 .708.708L8.707 8l2.647 2.646a.5.5 0 0 1-.708.708L8 8.707l-2.646 2.647a.5.5 0 0 1-.708-.708L7.293 8 4.646 5.354a.5.5 0 0 1 0-.708z"/></svg>
    </button>`;
  dom.tabs.appendChild(tabEl);

  const tab = {
    id,
    sessionId: sessionId ?? null,
    cwd: cwd || '',
    termId: termId || null,
    title: tabTitleFor(cwd, sessionId),
    term: null,
    fitAddon: null,
    el,
    tabEl,
    socket: null,
    lastSize: null,
    status: 'connecting',
    connToken: 0,
    installWatchId: 0,
    connecting: false,
    reconnectTimer: null,
    reconnectAttempt: 0,
  };
  tabEl.querySelector('.terminal-tab-title').textContent = tab.title;
  tabEl.title = [tab.title, tab.cwd].filter(Boolean).join('\n');

  tabEl.addEventListener('click', () => activateTab(tab));
  // 双击标题重命名（关闭按钮上的双击不算）
  tabEl.addEventListener('dblclick', (event) => {
    if (event.target.closest('.terminal-tab-close')) return;
    event.preventDefault();
    startTabRename(tab);
  });
  tabEl.querySelector('.terminal-tab-close').addEventListener('click', (e) => {
    e.stopPropagation();
    closeTab(tab);
  });

  createTerminalForTab(tab);
  tabs.push(tab);
  setTabStatus(tab, 'connecting');
  // 连接交给调用方：避免「建标签」与「建连接」两处同时发起
  activateTab(tab, false);
  return tab;
}

/**
 * 激活标签：只切换可见性与懒连接，不重建已有连接
 * @param {Object} tab
 * @param {boolean} [allowConnect] 无连接时是否顺带建立（建标签后的首次连接由调用方负责）
 */
function activateTab(tab, allowConnect = true) {
  if (!tab) return;
  activeTabId = tab.id;
  for (const item of tabs) {
    const on = item === tab;
    item.el.classList.toggle('active', on);
    item.tabEl.classList.toggle('active', on);
  }
  updateStatusFromActive();
  updateSessionHint();
  if (allowConnect && !tab.socket && !tab.connecting) connectTab(tab).catch(() => {});
  requestAnimationFrame(() => {
    fitTab(tab, true);
    tab.term?.focus();
  });
}

/**
 * 标签重命名：双击标题或右键菜单进入内联编辑
 * Enter/失焦提交，Esc 取消；空标题视为取消（保留原名）
 * @param {Object} tab
 */
function startTabRename(tab) {
  if (!tab || tab.renaming) return;
  const titleEl = tab.tabEl?.querySelector('.terminal-tab-title');
  if (!titleEl) return;

  tab.renaming = true;
  const input = document.createElement('input');
  input.className = 'terminal-tab-rename-input';
  input.type = 'text';
  input.value = tab.title;
  input.maxLength = 32;
  input.spellcheck = false;
  titleEl.replaceWith(input);

  let finished = false;
  const finish = (commit) => {
    if (finished) return;
    finished = true;
    tab.renaming = false;
    const value = commit ? input.value.trim() : '';
    if (value) {
      tab.title = value;
      titleEl.textContent = value;
      tab.tabEl.title = [value, tab.cwd].filter(Boolean).join('\n');
    }
    // 编辑期间标签可能已被关闭，此时 input 已脱离文档，replaceWith 无副作用
    input.replaceWith(titleEl);
    if (tabs.includes(tab) && tab === activeTab()) tab.term?.focus();
  };

  input.addEventListener('keydown', (event) => {
    // 输入法组词中的 Enter 是确认候选词，不能当成提交
    if (event.isComposing) return;
    event.stopPropagation();
    if (event.key === 'Enter') {
      event.preventDefault();
      finish(true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      finish(false);
    }
  });
  input.addEventListener('click', event => event.stopPropagation());
  input.addEventListener('dblclick', event => event.stopPropagation());
  input.addEventListener('blur', () => finish(true));

  input.focus();
  input.select();
}

/**
 * 关闭标签：断开连接、回收代理端 PTY、销毁 xterm
 * @param {Object} tab
 */
function closeTab(tab) {
  if (!tab) return;
  tab.connToken++;
  tab.installWatchId++;
  tab.connecting = false;
  tab.reconnectAttempt = 0;
  clearReconnectTimer(tab);
  const current = tab.socket;
  tab.socket = null;
  try { current?.close(); } catch { /* 已关闭 */ }
  if (tab.termId) closeTerminalSession(tab.termId).catch(() => {});
  tab.termId = null;
  try { tab.term?.dispose(); } catch { /* 已销毁 */ }
  tab.el.remove();
  tab.tabEl.remove();
  tabs = tabs.filter(item => item !== tab);
  if (activeTabId === tab.id) {
    activeTabId = null;
    const next = tabs[tabs.length - 1] || null;
    if (next) activateTab(next);
    else updateStatusFromActive();
  }
  updateSessionHint();
  if (tabs.length === 0) closePanel();
}

/**
 * 确保当前聊天会话有终端：已有标签则激活，没有则新建
 * （面板重开时优先接管代理端仍在运行的该会话终端，避免重复建 shell）
 * @returns {Promise<Object|null>}
 */
async function ensureTabForCurrentSession() {
  const sessionId = currentSessionId();
  const existing = tabs.find(item => item.sessionId === sessionId) || null;
  if (existing) {
    // 连接由这里统一负责（activateTab 的懒连接会让下面的 await 立刻返回）
    activateTab(existing, false);
    if (!existing.socket && !existing.connecting) await connectTab(existing);
    return existing;
  }

  let workdir = '';
  try {
    const info = await ensureContext();
    workdir = info?.workdir || '';
  } catch { /* 拿不到目录就交给代理端默认值 */ }

  let termId = null;
  try {
    const list = await listTerminalSessions();
    const found = list.find(item => item.alive && item.sessionId && item.sessionId === sessionId);
    if (found) termId = found.termId;
  } catch { /* 列表失败不影响新建 */ }

  const tab = createTab({ cwd: workdir, sessionId, termId });
  await connectTab(tab);
  return tab;
}

/**
 * 用户点「+」：以当前会话的工作目录新开一个终端（可以同会话开多个）
 */
async function newTabForCurrentSession() {
  const sessionId = currentSessionId();
  let workdir = '';
  try {
    const info = await ensureContext();
    workdir = info?.workdir || '';
  } catch { /* 同上 */ }
  if (!isOpen()) {
    dom.panel.classList.add('expanded');
    clampPanelToViewport(dom.panel);
  }
  const tab = createTab({ cwd: workdir, sessionId });
  await connectTab(tab);
}

/**
 * 会话提示条：当前终端不属于「现在这个聊天会话」时，给一条轻提示 + 一键操作
 * 不做任何自动切换/自动新建
 */
function updateSessionHint() {
  if (!dom.hint) return;
  const tab = activeTab();
  const sessionId = currentSessionId();
  dom.hint.textContent = '';
  if (!tab || !sessionId || tab.sessionId === sessionId) {
    dom.hint.classList.remove('visible');
    return;
  }

  const hasTab = tabs.some(item => item.sessionId === sessionId);
  const text = document.createElement('span');
  text.textContent = hasTab ? t('terminal.hintOtherSessionHasTab') : t('terminal.hintOtherSession');

  const btn = document.createElement('button');
  btn.className = 'terminal-hint-action';
  btn.textContent = hasTab ? t('terminal.hintSwitch') : t('terminal.hintNew');
  btn.addEventListener('click', () => {
    if (hasTab) {
      const target = tabs.find(item => item.sessionId === sessionId);
      if (target) activateTab(target);
      return;
    }
    newTabForCurrentSession().catch(() => {});
  });

  dom.hint.appendChild(text);
  dom.hint.appendChild(btn);
  dom.hint.classList.add('visible');
}

/**
 * 建立/复用某个标签的终端会话与 WebSocket 通道
 * connecting 标记防止同一标签被并发建连：并发时后一次会让前一次拿到的 socket 失效，
 * 而代理端那个 PTY 已经建出来了，只能等空闲回收
 * @param {Object} tab
 * @param {boolean} [allowRetry] 复用旧会话失败时是否新建会话重试
 */
async function connectTab(tab, allowRetry = true) {
  if (!tab || tab.socket || tab.connecting || !isOpen()) return;
  tab.connecting = true;
  clearReconnectTimer(tab);
  const token = ++tab.connToken;

  setTabStatus(tab, 'connecting');
  let info = null;
  try {
    info = await ensureContext();
  } catch {
    info = null;
  }
  if (token !== tab.connToken) return;
  if (!info) {
    tab.connecting = false;
    setTabStatus(tab, 'disconnected');
    tab.term?.writeln(`\x1b[31m${t('terminal.agentNotPaired')}\x1b[0m`);
    return;
  }

  const size = fitTab(tab) || { cols: 80, rows: 24 };

  try {
    let wsUrl = null;
    if (tab.termId) wsUrl = await buildTerminalWsUrl(tab.termId);
    if (!wsUrl) {
      const created = await createTerminalSession({
        cwd: tab.cwd || info.workdir || undefined,
        cols: size.cols,
        rows: size.rows,
        // 归属按标签自己的会话上报，而不是「当前活跃会话」
        sessionId: tab.sessionId || undefined,
      });
      if (token !== tab.connToken) {
        // 期间被关闭/重置：回收刚创建的会话，否则它没有客户端，只能等 30 分钟空闲回收
        closeTerminalSession(created.termId).catch(() => {});
        return;
      }
      tab.termId = created.termId;
      wsUrl = created.wsUrl;
    }
    if (token !== tab.connToken) return;

    tab.lastSize = null;
    let instance = null;
    instance = await openTerminalSocket(wsUrl, {
      cols: size.cols,
      rows: size.rows,
      onOutput: data => tab.term?.write(data),
      onExit: ({ exitCode }) => handleTabSessionExit(tab, token, instance, exitCode),
      onClose: () => handleTabSocketClose(tab, token, instance),
      onError: (err) => {
        if (token !== tab.connToken) return;
        tab.term?.writeln(`\r\n\x1b[31m${err.message}\x1b[0m`);
      },
    });
    if (token !== tab.connToken) {
      // 期间被关闭/重置：丢弃这条迟到的连接，不能覆盖或清掉新一代连接
      try { instance.close(); } catch { /* 已关闭 */ }
      return;
    }
    tab.socket = instance;
    tab.reconnectAttempt = 0;
    setTabStatus(tab, 'connected');
    if (tab === activeTab()) tab.term?.focus();
    fitTab(tab, true);
  } catch (err) {
    if (token !== tab.connToken) return;
    tab.socket = null;
    if (err?.code === 'pty_installing') {
      // 代理端正在后台安装终端组件：就地轮询进度，装好后自动连上
      watchDependencyInstall(tab, token);
      return;
    }
    if (err?.code === 'too_many_sessions') {
      setTabStatus(tab, 'disconnected');
      tab.term?.writeln(`\r\n\x1b[31m${t('terminal.tooManySessions')}\x1b[0m`);
      return;
    }
    if (tab.termId && allowRetry) {
      tab.termId = null;
      tab.lastSize = null;
      // 重试是另一次建连，先释放标记，否则递归入口会直接返回
      tab.connecting = false;
      return connectTab(tab, false);
    }
    setTabStatus(tab, 'disconnected');
    tab.term?.writeln(`\r\n\x1b[31m${err?.message || t('terminal.createFailed')}\x1b[0m`);
    // 连接失败也继续退避重试：否则代理恢复后终端仍停在错误态，只能手动重开
    if (err?.code !== 'too_many_sessions' && err?.code !== 'pty_unavailable') scheduleReconnect(tab);
  } finally {
    // 只由「当前这次」建连收尾，避免把新一代连接的标记清掉
    if (token === tab.connToken) tab.connecting = false;
  }
}

function clearReconnectTimer(tab) {
  if (tab?.reconnectTimer) {
    clearTimeout(tab.reconnectTimer);
    tab.reconnectTimer = null;
  }
}

/**
 * 意外断线后的自动重连（仅当前激活标签，指数退避，超次数后交回用户手动重开）
 * @param {Object} tab
 */
function scheduleReconnect(tab) {
  if (!tab || tab.reconnectTimer) return;
  if (!isOpen() || tab !== activeTab() || !tabs.includes(tab)) return;
  if (tab.reconnectAttempt >= RECONNECT_MAX_ATTEMPTS) {
    tab.term?.writeln(`\r\n\x1b[31m${t('terminal.reconnectFailed')}\x1b[0m`);
    return;
  }
  const delay = Math.min(RECONNECT_BASE_MS * 2 ** tab.reconnectAttempt, RECONNECT_MAX_MS);
  tab.reconnectAttempt += 1;
  tab.reconnectTimer = setTimeout(() => {
    tab.reconnectTimer = null;
    if (!isOpen() || tab !== activeTab() || tab.socket || tab.connecting) return;
    connectTab(tab).catch(() => {});
  }, delay);
}

// 依赖安装进度轮询间隔与总等待上限
const INSTALL_POLL_INTERVAL_MS = 1500;
const INSTALL_WATCH_TIMEOUT_MS = 3 * 60 * 1000;

/**
 * 终端组件缺失时轮询安装进度，装好自动连接
 * 避免「提示等待、让用户自己猜时间并手动重开」的体验
 * @param {number} token 建立连接时的世代号
 */
async function watchDependencyInstall(tab, token) {
  const watchId = ++tab.installWatchId;
  const alive = () => watchId === tab.installWatchId && token === tab.connToken && isOpen() && tabs.includes(tab);
  const startedAt = Date.now();
  let lastElapsed = -1;

  setTabStatus(tab, 'installing');
  tab.term?.writeln(`\r\n\x1b[2m${t('terminal.installWaiting')}\x1b[0m`);

  while (alive()) {
    if (Date.now() - startedAt > INSTALL_WATCH_TIMEOUT_MS) {
      tab.term?.writeln(`\r\x1b[2K\x1b[31m${t('terminal.installTimeout')}\x1b[0m`);
      setTabStatus(tab, 'disconnected');
      return;
    }

    const status = await getTerminalInstallStatus();
    if (!alive()) return;

    if (status?.done && status.success) {
      tab.term?.writeln(`\r\x1b[2K\x1b[2m${t('terminal.installDone')}\x1b[0m`);
      setTabStatus(tab, 'connecting');
      tab.termId = null;
      tab.lastSize = null;
      return connectTab(tab);
    }
    if (status?.done && !status.success) {
      tab.term?.writeln(`\r\x1b[2K\x1b[31m${status.error || t('terminal.installFailed')}\x1b[0m`);
      setTabStatus(tab, 'disconnected');
      return;
    }

    // 进度行原地刷新（EL 清行，避免文案长度变化留下残字）
    const elapsed = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
    if (elapsed !== lastElapsed) {
      lastElapsed = elapsed;
      tab.term?.write(`\r\x1b[2K\x1b[2m${t('terminal.installElapsed', { seconds: elapsed })}\x1b[0m`);
    }
    await new Promise(resolve => setTimeout(resolve, INSTALL_POLL_INTERVAL_MS));
  }
}

/**
 * 回调是否属于该标签的当前连接：令牌与连接实例都要匹配
 * 旧连接（例如 PTY 退出后残留的那条）迟到的关闭事件不能影响新连接
 * @param {Object} tab
 * @param {number} token
 * @param {Object|null} instance
 * @returns {boolean}
 */
function isCurrentSocket(tab, token, instance) {
  return token === tab.connToken && !!instance && instance === tab.socket;
}

function handleTabSessionExit(tab, token, instance, exitCode) {
  if (!isCurrentSocket(tab, token, instance)) return;
  const closed = tab.socket;
  tab.socket = null;
  tab.termId = null;
  tab.lastSize = null;
  setTabStatus(tab, 'disconnected');
  tab.term?.writeln(`\r\n\x1b[2m[${t('terminal.sessionEnded')} · exit ${exitCode}]\x1b[0m`);
  // PTY 已退出，主动关闭这条 WebSocket，避免旧连接悬挂后迟到的关闭事件干扰新连接
  try { closed?.close(); } catch { /* 已关闭 */ }
}

function handleTabSocketClose(tab, token, instance) {
  if (!isCurrentSocket(tab, token, instance)) return;
  tab.socket = null;
  tab.lastSize = null;
  setTabStatus(tab, 'disconnected');
  tab.term?.writeln(`\r\n\x1b[2m[${t('terminal.disconnected')}]\x1b[0m`);
  // 主动关闭（关标签/切代理/断线隐藏）都会先改 connToken，走不到这里；
  // 因此这里只会是网络抖动、代理重启一类的意外断开
  if (isOpen() && tab === activeTab()) {
    tab.term?.writeln(`\x1b[2m${t('terminal.reconnecting')}\x1b[0m`);
    scheduleReconnect(tab);
  }
}
