// side_panel/terminal-client.js - 终端与代理端的通信封装
//
// 代理端每个终端会话是一个常驻 PTY（见 agent/src/terminal.js）：
//   POST   /api/terminal/sessions   创建会话 → { termId, wsUrl, cols, rows }
//   GET    /api/terminal/sessions   列出存活会话（面板刷新/重开后找回）
//   DELETE /api/terminal/sessions   关闭会话
//   WS     /ws/terminal/{termId}    双向通道：input / resize ↔ output / exit
//
// 侧边栏直连代理（与工作目录面板同一套鉴权 + 会话头），不经 background：
// service worker 会被浏览器回收，长连接必须由面板页面自己持有。

import logger from '../shared/logger.js';
import { getLanguage, t } from '../shared/i18n.js';
import { getAgentConfig, buildAgentHeaders, getAgentStatusDetail } from './workspace-manager.js';

/**
 * 由代理配置推导 WebSocket 基地址（协议 + 含端口的主机）
 * 端口必须跟着配置走：代理返回的 wsUrl 带的是它自己的监听端口，
 * 远程/反向代理场景下对外端口与代理本地监听端口并不相同。
 * @param {URL} configUrl
 * @returns {string}
 */
function wsBaseFromConfig(configUrl) {
  const wsProtocol = configUrl.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${wsProtocol}//${configUrl.host}`;
}

/**
 * 把代理返回的 wsUrl 归一化到当前配置的代理地址
 * （代理默认返回 0.0.0.0/localhost，配置成远程地址或 https 时需要替换协议、主机与端口）
 * @param {string} wsUrl
 * @param {{ url: string }} config
 * @returns {string}
 */
function normalizeWsUrl(wsUrl, config) {
  let url = wsUrl;
  try {
    const configUrl = new URL(config.url);
    const localhostPattern = /^ws[s]?:\/\/(0\.0\.0\.0|127\.0\.0\.1|localhost)(:\d+)?/;
    if (localhostPattern.test(url)) {
      // 连端口一起换成配置里的 host，避免远程/反代下连到代理本地监听端口
      url = url.replace(localhostPattern, wsBaseFromConfig(configUrl));
    }
  } catch {
    url = url.replace('0.0.0.0', '127.0.0.1');
  }
  return url;
}

/**
 * 拼接带 token 的 WebSocket 地址（沿用代理端 /ws/exec 的鉴权方式）
 * @param {string} wsUrl
 * @param {{ url: string, token: string }} config
 * @param {Object<string, string|number>} [params] 额外 query 参数（如终端初始 cols/rows）
 * @returns {string}
 */
function buildWsAuthUrl(wsUrl, config, params = {}) {
  const url = new URL(normalizeWsUrl(wsUrl, config));
  url.searchParams.set('token', config.token);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

/**
 * 带错误码的会话错误（面板据此区分「正在安装」与「装不上」）
 * @param {string} message
 * @param {string} code
 * @returns {Error}
 */
function sessionError(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/**
 * 在代理端创建交互式终端会话（常驻 PTY shell）
 * @param {{ cwd?: string, cols?: number, rows?: number, sessionId?: string|null }} [options]
 *   sessionId：该终端所属聊天会话。代理端按它记录归属，供重开面板时按会话找回；
 *   不传则回落到「当前活跃会话」（切代理重建时可能串到别的会话，所以调用方应显式传）
 * @returns {Promise<{ success: true, termId: string, cwd: string, cols: number, rows: number, wsUrl: string }>}
 */
export async function createTerminalSession({ cwd, cols, rows, sessionId } = {}) {
  const config = await getAgentConfig();
  if (!config) throw new Error(t('terminal.agentNotPaired'));

  let resp;
  try {
    resp = await fetch(`${config.url}/api/terminal/sessions`, {
      method: 'POST',
      cache: 'no-cache',
      headers: {
        'Content-Type': 'application/json',
        'Accept-Language': getLanguage(),
        ...buildAgentHeaders(config, sessionId || undefined),
      },
      body: JSON.stringify({ cwd: cwd || undefined, cols, rows }),
    });
  } catch (err) {
    throw new Error(t('terminal.agentUnavailable') + (err?.message ? `: ${err.message}` : ''));
  }

  let data;
  try {
    data = await resp.json();
  } catch {
    throw new Error(`${t('terminal.createFailed')} (HTTP ${resp.status})`);
  }

  if (data?.code === 'pty_installing') throw sessionError(t('terminal.ptyInstalling'), 'pty_installing');
  if (data?.code === 'pty_unavailable') throw sessionError(t('terminal.ptyUnavailable'), 'pty_unavailable');
  if (data?.code === 'too_many_sessions') throw sessionError(t('terminal.tooManySessions'), 'too_many_sessions');
  if (resp.status === 404) throw new Error(t('terminal.notSupported'));
  if (!data?.success) throw new Error(data?.error || t('terminal.createFailed'));
  return data;
}

/**
 * 查询代理端终端组件的安装进度（失败返回 null，由调用方继续轮询）
 * @returns {Promise<{ running: boolean, done: boolean, success: boolean, phase: string|null, logTail: string[], error: string|null }|null>}
 */
export async function getTerminalInstallStatus() {
  const config = await getAgentConfig();
  if (!config) return null;
  try {
    const resp = await fetch(`${config.url}/api/terminal/deps/install/status`, {
      cache: 'no-cache',
      headers: {
        'Accept-Language': getLanguage(),
        ...buildAgentHeaders(config),
      },
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  }
}

/**
 * 列出代理端仍存活的终端会话（面板刷新/重开后按会话找回）
 * @returns {Promise<Array<{ termId: string, cwd: string, sessionId: string|null, cols: number, rows: number, alive: boolean }>>}
 */
export async function listTerminalSessions() {
  const config = await getAgentConfig();
  if (!config) return [];
  try {
    const resp = await fetch(`${config.url}/api/terminal/sessions`, {
      cache: 'no-cache',
      headers: {
        'Accept-Language': getLanguage(),
        ...buildAgentHeaders(config),
      },
    });
    if (!resp.ok) return [];
    const data = await resp.json();
    return data?.success ? (data.sessions || []) : [];
  } catch {
    return [];
  }
}

/**
 * 关闭代理端终端会话（kill PTY）
 * @param {string} termId
 * @returns {Promise<boolean>}
 */
export async function closeTerminalSession(termId) {
  if (!termId) return false;
  const config = await getAgentConfig();
  if (!config) return false;
  try {
    const resp = await fetch(`${config.url}/api/terminal/sessions`, {
      method: 'DELETE',
      cache: 'no-cache',
      headers: {
        'Content-Type': 'application/json',
        'Accept-Language': getLanguage(),
        ...buildAgentHeaders(config),
      },
      body: JSON.stringify({ termId }),
    });
    const data = await resp.json();
    return data?.success === true;
  } catch (err) {
    logger.debug('[Terminal] close session failed:', err?.message || err);
    return false;
  }
}

/**
 * 由代理配置推导终端 WebSocket 地址（重连代理端已有会话时用）
 * @param {string} termId
 * @returns {Promise<string|null>}
 */
export async function buildTerminalWsUrl(termId) {
  const config = await getAgentConfig();
  if (!config || !termId) return null;
  try {
    const url = new URL(config.url);
    return `${wsBaseFromConfig(url)}/ws/terminal/${encodeURIComponent(termId)}`;
  } catch {
    return null;
  }
}

/**
 * 建立终端双向通道：ready 后返回控制器，输出/退出通过回调推送
 * @param {string} wsUrl
 * @param {{
 *   cols?: number, rows?: number,
 *   onOutput?: (data: string) => void,
 *   onExit?: (result: { exitCode: number, signal: string|null }) => void,
 *   onError?: (err: Error) => void,
 *   onClose?: () => void,
 * }} handlers
 * @returns {Promise<{ termId: string|null, cols: number, rows: number, sendInput: (data: string) => void, resize: (cols: number, rows: number) => void, close: () => void }>}
 */
export async function openTerminalSocket(wsUrl, { cols, rows, onOutput, onExit, onError, onClose } = {}) {
  const config = await getAgentConfig();
  if (!config) throw new Error(t('terminal.agentNotPaired'));

  const socket = new WebSocket(buildWsAuthUrl(wsUrl, config, { cols, rows }));
  let opened = false;
  let settled = false;
  let resolveReady;
  let rejectReady;
  const ready = new Promise((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });

  const timer = setTimeout(() => {
    if (settled) return;
    settled = true;
    rejectReady(new Error(t('terminal.connectTimeout')));
    try { socket.close(); } catch { /* 已关闭 */ }
  }, 10000);

  const settle = (ok, payload) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    if (ok) resolveReady(payload);
    else rejectReady(payload);
  };

  socket.onmessage = (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    if (msg.type === 'ready') {
      opened = true;
      settle(true, msg);
      return;
    }
    if (msg.type === 'output') {
      onOutput?.(msg.data || '');
      return;
    }
    if (msg.type === 'exit') {
      onExit?.({ exitCode: typeof msg.exitCode === 'number' ? msg.exitCode : -1, signal: msg.signal ?? null });
      return;
    }
    if (msg.type === 'error') {
      const error = new Error(msg.error || t('terminal.createFailed'));
      if (!opened) settle(false, error);
      onError?.(error);
    }
  };

  socket.onclose = () => {
    clearTimeout(timer);
    if (!opened) {
      settle(false, new Error(t('terminal.disconnected')));
      return;
    }
    onClose?.();
  };

  socket.onerror = () => {
    if (!opened) settle(false, new Error(t('terminal.disconnected')));
  };

  let readyMsg;
  try {
    readyMsg = await ready;
  } catch (err) {
    try { socket.close(); } catch { /* 已关闭 */ }
    throw err;
  }

  const send = (payload) => {
    if (socket.readyState !== 1) return;
    try { socket.send(JSON.stringify(payload)); } catch { /* 已断开 */ }
  };

  return {
    termId: readyMsg.termId || null,
    cols: readyMsg.cols,
    rows: readyMsg.rows,
    sendInput: data => send({ type: 'input', data }),
    resize: (nextCols, nextRows) => send({ type: 'resize', cols: nextCols, rows: nextRows }),
    close: () => {
      try { socket.close(); } catch { /* 已关闭 */ }
    },
  };
}

/**
 * 读取终端上下文：当前活跃代理、会话有效工作目录、用户主目录、平台与 shell
 * @returns {Promise<{ agentId: string, agentName: string, workdir: string|null, homeDir: string|null, platform: string, shell: string }|null>}
 */
export async function getTerminalContext() {
  const config = await getAgentConfig();
  if (!config) return null;

  const detail = await getAgentStatusDetail();
  let agentName = '';
  try {
    const storage = await chrome.storage.local.get(['pairedAgents', 'activeAgentId']);
    const agents = storage.pairedAgents || [];
    const active = agents.find(a => a.id === storage.activeAgentId) || agents.find(a => a.id === config.id) || agents[0];
    agentName = active?.name || '';
  } catch {
    // 读取名称失败不影响终端
  }

  return {
    agentId: config.id || config.url,
    agentName,
    workdir: detail?.workdir || null,
    homeDir: detail?.homeDir || null,
    platform: detail?.platform || '',
    shell: detail?.shell || '',
  };
}
