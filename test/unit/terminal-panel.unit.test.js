// @vitest-environment jsdom
// terminal-panel.unit.test.js - 终端入口挂载、代理未连接屏蔽与 xterm 连接链路回归测试
import { describe, it, expect, vi } from 'vitest';
import { initSideRail } from '../../src/side_panel/side-rail.js';
import { initTerminalPanel, updateTerminalPanelVisibility, resetTerminalContext } from '../../src/side_panel/terminal-panel.js';
import { resetWorkspaceRoot } from '../../src/side_panel/workspace-manager.js';
import state from '../../src/side_panel/state.js';

// xterm 依赖 canvas/尺寸测量，jsdom 下用桩替代，只验证接线
const termState = vi.hoisted(() => ({ instance: null, instances: [], writes: [] }));
vi.mock('@xterm/xterm', () => {
  class Terminal {
    constructor(options = {}) {
      this.cols = 80;
      this.rows = 24;
      this.options = { ...options };
      this.host = null;
      termState.instance = this;
      termState.instances.push(this);
    }

    loadAddon() {}

    // 记录挂载点，便于测试定位「当前激活标签」对应的实例
    open(host) {
      this.host = host;
    }

    onData(cb) {
      this._onData = cb;
    }

    attachCustomKeyEventHandler(cb) {
      this._keyHandler = cb;
    }

    // 真实 xterm 的 paste 会做换行归一/bracketed paste 包裹后经 onData 发出
    paste(data) {
      this._pasted = data;
      this._onData?.(data);
    }

    focus() {}

    write(data) {
      termState.writes.push(data);
    }

    writeln(data) {
      termState.writes.push(`${data}\r\n`);
    }

    reset() {
      termState.writes = [];
    }

    clear() {}

    hasSelection() {
      return false;
    }

    getSelection() {
      return '';
    }

    dispose() {}
  }
  return { Terminal };
});

vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class {
    fit() {}
  },
}));

const STATUS_DETAIL = {
  success: true,
  workdir: '/work/proj',
  homeDir: '/home/me',
  platform: 'darwin',
  shell: '/bin/zsh',
};

/** 可手动触发服务端消息的 WebSocket 桩 */
class MockWebSocket {
  static instances = [];
  constructor(url) {
    this.url = url;
    this.readyState = 1;
    this.sent = [];
    MockWebSocket.instances.push(this);
  }

  send(data) {
    this.sent.push(JSON.parse(data));
  }

  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.();
  }

  emit(msg) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
}

function installMocks() {
  globalThis.chrome.storage.local.get = (keys, cb) => {
    const result = {
      pairedAgents: [{ id: 'a1', name: 'Mock Mac', url: 'http://127.0.0.1:1234', token: 'token-1' }],
      activeAgentId: 'a1',
    };
    if (typeof cb === 'function') {
      cb(result);
      return undefined;
    }
    return Promise.resolve(result);
  };

  vi.stubGlobal('WebSocket', MockWebSocket);
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    const path = String(url).replace('http://127.0.0.1:1234', '');
    const method = options.method || 'GET';
    let body = {};
    if (path === '/api/status/detail') {
      body = STATUS_DETAIL;
    } else if (path === '/api/terminal/sessions' && method === 'GET') {
      body = { success: true, sessions: [] };
    } else if (path === '/api/terminal/sessions' && method === 'POST') {
      body = { success: true, termId: 't_1', cwd: '/work/proj', cols: 80, rows: 24, wsUrl: 'ws://127.0.0.1:1234/ws/terminal/t_1' };
    } else if (path === '/api/terminal/sessions' && method === 'DELETE') {
      body = { success: true };
    }
    return { ok: true, status: 200, json: async () => body };
  }));
}

const flush = async (ms = 30) => {
  await new Promise(resolve => setTimeout(resolve, ms));
};

/** 当前激活标签对应的 xterm 桩（多标签下 termState.instance 只是最后创建的那个） */
const activeTerm = () => {
  const activeEl = document.querySelector('.terminal-xterm.active');
  return termState.instances.find(item => item.host && activeEl?.contains(item.host)) || null;
};

describe('terminal-panel 挂载与可见性', () => {
  it('挂入侧栏 terminal 槽位；未连接隐藏，连接后显示并可展开', async () => {
    initSideRail();
    initTerminalPanel();

    const container = document.getElementById('terminalPanelContainer');
    expect(container).toBeTruthy();
    expect(container.closest('.side-rail-slot[data-slot="terminal"]')).toBeTruthy();

    // 默认 state.agentPlatform.connected = false：入口与面板都不可见
    expect(container.style.display).toBe('none');

    updateTerminalPanelVisibility(true);
    expect(container.style.display).toBe('');

    document.getElementById('terminalPanelToggle').click();
    expect(document.getElementById('terminalPanel').classList.contains('expanded')).toBe(true);
    expect(document.getElementById('terminalXterm')).toBeTruthy();

    // 代理断开：整个入口隐藏，已展开的面板同时收起
    updateTerminalPanelVisibility(false);
    expect(container.style.display).toBe('none');
    expect(document.getElementById('terminalPanel').classList.contains('expanded')).toBe(false);

    // 等入口轨道的重新夹取定时器在 jsdom 环境内跑完，避免环境销毁后回调访问 document
    await new Promise(resolve => setTimeout(resolve, 180));
  });

  it('打开面板后创建 PTY 会话并建立双向通道：输出写入终端、按键透传', async () => {
    installMocks();
    termState.writes = [];

    updateTerminalPanelVisibility(true);
    document.getElementById('terminalPanelToggle').click();
    await flush(60);

    const createCall = globalThis.fetch.mock.calls.find(([url, options]) => String(url).endsWith('/api/terminal/sessions') && options?.method === 'POST');
    expect(createCall).toBeTruthy();
    expect(JSON.parse(createCall[1].body)).toMatchObject({ cwd: '/work/proj' });

    const socket = MockWebSocket.instances[MockWebSocket.instances.length - 1];
    expect(socket.url).toContain('/ws/terminal/t_1');

    socket.emit({ type: 'ready', termId: 't_1', cols: 80, rows: 24 });
    await flush(20);
    expect(document.getElementById('terminalStatus').classList.contains('connected')).toBe(true);

    socket.emit({ type: 'output', data: 'hello from pty\r\n' });
    expect(termState.writes.join('')).toContain('hello from pty');

    // 键盘输入经 xterm.onData 透传给远端 PTY
    activeTerm()._onData('ls -la\r');
    expect(socket.sent).toContainEqual({ type: 'input', data: 'ls -la\r' });
  });

  it('切换全屏后把输入焦点还给终端，无需再点一次终端区域', async () => {
    installMocks();
    updateTerminalPanelVisibility(true);
    const panel = document.getElementById('terminalPanel');
    if (!panel.classList.contains('expanded')) {
      document.getElementById('terminalPanelToggle').click();
      await flush(60);
    }

    const focusSpy = vi.spyOn(activeTerm(), 'focus');
    const fsBtn = panel.querySelector('.panel-fullscreen-btn');
    expect(fsBtn).toBeTruthy();

    fsBtn.click();
    // 点击按钮后立刻把焦点还给 xterm（否则焦点停在按钮上）
    expect(focusSpy).toHaveBeenCalledTimes(1);

    // 300ms 后重新 fit，并再补一次聚焦
    await flush(330);
    expect(focusSpy.mock.calls.length).toBeGreaterThanOrEqual(2);

    focusSpy.mockRestore();
    // 退出全屏，避免影响其它用例
    fsBtn.click();
    await flush(330);
  });

  it('从入口打开面板后自动聚焦终端（展开过渡结束后再兜一次）', async () => {
    installMocks();
    updateTerminalPanelVisibility(true);
    const panel = document.getElementById('terminalPanel');
    if (panel.classList.contains('expanded')) {
      document.getElementById('terminalPanelClose').click();
      await flush(20);
    }

    const focusSpy = vi.spyOn(activeTerm(), 'focus');
    document.getElementById('terminalPanelToggle').click();
    await flush(60);
    // rAF 内的即时聚焦
    expect(focusSpy).toHaveBeenCalled();

    // 0.25s 展开过渡结束后再兜一次（过渡中面板仍是 visibility:hidden，focus 会被忽略）
    await flush(280);
    expect(focusSpy.mock.calls.length).toBeGreaterThanOrEqual(2);

    focusSpy.mockRestore();
    document.getElementById('terminalPanelClose').click();
    await flush(20);
  });

  it('远程/反代配置下新建终端的 ws 地址使用配置端口，而非代理本地监听端口', async () => {
    installMocks();
    // 代理返回自身的监听地址 0.0.0.0:18910，配置的对外地址是 10.0.0.5:8443
    globalThis.chrome.storage.local.get = (keys, cb) => {
      const result = {
        pairedAgents: [{ id: 'a1', name: 'Remote', url: 'http://10.0.0.5:8443', token: 'tok-remote' }],
        activeAgentId: 'a1',
      };
      if (typeof cb === 'function') {
        cb(result);
        return undefined;
      }
      return Promise.resolve(result);
    };
    globalThis.fetch = vi.fn(async (url, options = {}) => {
      const path = String(url).replace('http://10.0.0.5:8443', '');
      const method = options.method || 'GET';
      let body = {};
      if (path === '/api/status/detail') {
        body = STATUS_DETAIL;
      } else if (path === '/api/terminal/sessions' && method === 'GET') {
        body = { success: true, sessions: [] };
      } else if (path === '/api/terminal/sessions' && method === 'POST') {
        body = {
          success: true,
          termId: 't_remote',
          cwd: '/work/proj',
          cols: 80,
          rows: 24,
          wsUrl: 'ws://0.0.0.0:18910/ws/terminal/t_remote',
        };
      } else if (path === '/api/terminal/sessions' && method === 'DELETE') {
        body = { success: true };
      }
      return { ok: true, status: 200, json: async () => body };
    });

    // 代理配置在模块内有缓存，改完 storage 桩后要清一次；同时丢弃上个用例残留的会话
    resetWorkspaceRoot();
    resetTerminalContext('');

    updateTerminalPanelVisibility(true);
    const panel = document.getElementById('terminalPanel');
    if (panel.classList.contains('expanded')) {
      document.getElementById('terminalPanelClose').click();
      await flush(20);
    }
    document.getElementById('terminalPanelToggle').click();
    await flush(60);

    const socket = MockWebSocket.instances[MockWebSocket.instances.length - 1];
    expect(socket.url).toContain('ws://10.0.0.5:8443/ws/terminal/t_remote');
    expect(socket.url).not.toContain('18910');

    document.getElementById('terminalPanelClose').click();
    await flush(20);

    // 还原默认配置，避免影响后续用例
    installMocks();
    resetWorkspaceRoot();
  });

  it('PTY 退出后关闭旧连接，旧连接迟到的关闭事件不影响新连接', async () => {
    installMocks();
    resetTerminalContext('');
    updateTerminalPanelVisibility(true);
    const panel = document.getElementById('terminalPanel');
    if (panel.classList.contains('expanded')) {
      document.getElementById('terminalPanelClose').click();
      await flush(20);
    }

    document.getElementById('terminalPanelToggle').click();
    await flush(60);
    const first = MockWebSocket.instances[MockWebSocket.instances.length - 1];
    first.emit({ type: 'ready', termId: 't_1', cols: 80, rows: 24 });
    await flush(20);
    expect(document.getElementById('terminalStatus').classList.contains('connected')).toBe(true);

    // PTY 退出：旧连接应被主动关闭，不能悬挂
    first.emit({ type: 'exit', exitCode: 0 });
    await flush(20);
    expect(first.readyState).toBe(3);
    expect(document.getElementById('terminalStatus').classList.contains('disconnected')).toBe(true);

    // 重开面板 → 新建连接
    document.getElementById('terminalPanelClose').click();
    await flush(20);
    document.getElementById('terminalPanelToggle').click();
    await flush(60);
    const second = MockWebSocket.instances[MockWebSocket.instances.length - 1];
    expect(second).not.toBe(first);
    second.emit({ type: 'ready', termId: 't_2', cols: 80, rows: 24 });
    await flush(20);
    expect(document.getElementById('terminalStatus').classList.contains('connected')).toBe(true);

    // 旧连接迟到的关闭事件不能把新连接置空/改成断开
    first.readyState = 3;
    first.onclose?.();
    await flush(10);
    expect(document.getElementById('terminalStatus').classList.contains('connected')).toBe(true);

    // 输入仍然发到新连接上
    activeTerm()._onData('pwd\r');
    expect(second.sent).toContainEqual({ type: 'input', data: 'pwd\r' });

    document.getElementById('terminalPanelClose').click();
    await flush(20);
  });

  it('意外断开后自动重连，无需用户重开面板', async () => {
    installMocks();
    resetTerminalContext('');
    updateTerminalPanelVisibility(true);
    const panel = document.getElementById('terminalPanel');
    if (!panel.classList.contains('expanded')) {
      document.getElementById('terminalPanelToggle').click();
      await flush(60);
    }

    const first = MockWebSocket.instances[MockWebSocket.instances.length - 1];
    first.emit({ type: 'ready', termId: 't_1', cols: 80, rows: 24 });
    await flush(20);
    expect(document.getElementById('terminalStatus').classList.contains('connected')).toBe(true);

    // 服务端断开（非主动关闭）：标记断开并按 1s 退避重连
    const before = MockWebSocket.instances.length;
    first.readyState = 3;
    first.onclose?.();
    await flush(20);
    expect(document.getElementById('terminalStatus').classList.contains('disconnected')).toBe(true);

    await flush(1200);
    expect(MockWebSocket.instances.length).toBe(before + 1);
    const second = MockWebSocket.instances[MockWebSocket.instances.length - 1];
    second.emit({ type: 'ready', termId: 't_1', cols: 80, rows: 24 });
    await flush(20);
    expect(document.getElementById('terminalStatus').classList.contains('connected')).toBe(true);

    document.getElementById('terminalPanelClose').click();
    await flush(20);
  });

  it('重开面板只恢复当前标签，其它标签切到时才连接', async () => {
    installMocks();
    if (document.querySelectorAll('.terminal-tab').length < 2) {
      document.getElementById('terminalPanelToggle').click();
      await flush(60);
      document.getElementById('terminalNewTabBtn').click();
      await flush(80);
    }

    // 模拟代理短暂不可达后恢复：所有连接被断开，重开面板时只应恢复当前标签
    updateTerminalPanelVisibility(false);
    updateTerminalPanelVisibility(true);
    await flush(20);
    const before = MockWebSocket.instances.length;

    document.getElementById('terminalPanelToggle').click();
    await flush(150);
    expect(MockWebSocket.instances.length).toBe(before + 1);

    const other = Array.from(document.querySelectorAll('.terminal-tab')).find(el => !el.classList.contains('active'));
    expect(other).toBeTruthy();
    other.click();
    await flush(150);
    expect(MockWebSocket.instances.length).toBe(before + 2);

    document.getElementById('terminalPanelClose').click();
    await flush(20);
  });

  it('Cmd/Ctrl+V 交给 xterm 的 paste 处理，并阻止浏览器原生粘贴重复发送', async () => {
    installMocks();
    resetTerminalContext('');
    updateTerminalPanelVisibility(true);
    const panel = document.getElementById('terminalPanel');
    if (panel.classList.contains('expanded')) {
      document.getElementById('terminalPanelClose').click();
      await flush(20);
    }
    document.getElementById('terminalPanelToggle').click();
    await flush(60);
    const socket = MockWebSocket.instances[MockWebSocket.instances.length - 1];
    socket.emit({ type: 'ready', termId: 't_1', cols: 80, rows: 24 });
    await flush(20);

    Object.defineProperty(navigator, 'clipboard', {
      value: { readText: () => Promise.resolve('echo 1\necho 2') },
      configurable: true,
    });

    activeTerm()._pasted = null;
    socket.sent.length = 0;
    const event = { type: 'keydown', key: 'v', metaKey: true, ctrlKey: false, preventDefault: vi.fn() };
    expect(activeTerm()._keyHandler(event)).toBe(false);
    // 阻止原生 paste 事件，避免与 term.paste 重复粘贴
    expect(event.preventDefault).toHaveBeenCalled();

    await flush(10);
    expect(activeTerm()._pasted).toBe('echo 1\necho 2');
    // 只经 xterm 的 onData 发一次，不再由快捷键处理器直接发送
    expect(socket.sent.filter(m => m.type === 'input')).toEqual([
      { type: 'input', data: 'echo 1\necho 2' },
    ]);

    document.getElementById('terminalPanelClose').click();
    await flush(20);
  });

  it('代理端终端依赖缺失时轮询安装进度，装好后自动连接', async () => {
    installMocks();
    resetTerminalContext('');
    let statusCalls = 0;
    const ok = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
    // 代理端 PTY 依赖未装：会话接口回 503 pty_installing，状态接口先 running 后 success
    globalThis.fetch = vi.fn(async (url, options = {}) => {
      const path = String(url).replace('http://127.0.0.1:1234', '');
      const method = options.method || 'GET';
      if (path === '/api/status/detail') return ok(STATUS_DETAIL);
      if (path === '/api/terminal/deps/install/status') {
        statusCalls += 1;
        return ok(statusCalls === 1
          ? { running: true, done: false, success: false, phase: 'installing', error: null }
          : { running: false, done: true, success: true, phase: 'done', error: null });
      }
      if (path === '/api/terminal/sessions') {
        if (statusCalls < 2) return ok({ success: false, code: 'pty_installing' }, 503);
        if (method === 'GET') return ok({ success: true, sessions: [] });
        return ok({
          success: true,
          termId: 't_1',
          cwd: '/work/proj',
          cols: 80,
          rows: 24,
          wsUrl: 'ws://127.0.0.1:1234/ws/terminal/t_1',
        });
      }
      return ok({ success: true });
    });

    termState.writes = [];
    updateTerminalPanelVisibility(true);
    const panel = document.getElementById('terminalPanel');
    if (panel.classList.contains('expanded')) {
      document.getElementById('terminalPanelClose').click();
      await flush(20);
    }
    document.getElementById('terminalPanelToggle').click();
    await flush(80);

    // 进入安装等待态：状态是「安装组件中」，终端里给出等待说明
    expect(document.getElementById('terminalStatus').classList.contains('connecting')).toBe(true);
    expect(termState.writes.join('')).toMatch(/安装/);

    // 轮询到安装成功后自动建连，无需用户重新打开面板
    await flush(1700);
    const socket = MockWebSocket.instances[MockWebSocket.instances.length - 1];
    expect(socket).toBeTruthy();
    socket.emit({ type: 'ready', termId: 't_1', cols: 80, rows: 24 });
    await flush(20);
    expect(document.getElementById('terminalStatus').classList.contains('connected')).toBe(true);

    document.getElementById('terminalPanelClose').click();
    await flush(20);
  });

  it('右键弹出终端操作菜单：复制/粘贴/全选/清屏，无选区时复制禁用', async () => {
    installMocks();
    resetTerminalContext('');
    updateTerminalPanelVisibility(true);
    const panel = document.getElementById('terminalPanel');
    if (!panel.classList.contains('expanded')) {
      document.getElementById('terminalPanelToggle').click();
      await flush(60);
    }

    const term = activeTerm();
    expect(term).toBeTruthy();
    // macOS 下 xterm 默认右键选词会覆盖用户选区，接管菜单后必须关掉
    expect(term.options.rightClickSelectsWord).toBe(false);

    const openMenu = async () => {
      document.querySelector('.terminal-xterm.active').dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 90 })
      );
      await flush(10);
      return document.querySelector('.terminal-context-menu');
    };

    // 无选区：复制项禁用，其余可用
    let menu = await openMenu();
    expect(menu).toBeTruthy();
    const item = action => menu.querySelector(`[data-terminal-action="${action}"]`);
    expect(item('copy').disabled).toBe(true);
    expect(item('paste').disabled).toBe(false);

    // 点击菜单项后菜单关闭，动作生效并回到终端
    const selectAllSpy = vi.fn();
    const clearSpy = vi.fn();
    const focusSpy = vi.spyOn(term, 'focus');
    term.selectAll = selectAllSpy;
    term.clear = clearSpy;
    item('selectAll').click();
    await flush(10);
    expect(selectAllSpy).toHaveBeenCalledTimes(1);
    expect(focusSpy).toHaveBeenCalled();
    expect(document.querySelector('.terminal-context-menu')).toBeNull();

    // 有选区时复制走剪贴板
    const writeText = vi.fn(() => Promise.resolve());
    const readText = vi.fn(() => Promise.resolve('pwd\r'));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText, readText }, configurable: true });
    term.hasSelection = () => true;
    term.getSelection = () => 'echo 1';

    menu = await openMenu();
    expect(item('copy').disabled).toBe(false);
    item('copy').click();
    await flush(10);
    expect(writeText).toHaveBeenCalledWith('echo 1');

    // 粘贴交给 xterm 的 paste（换行归一/bracketed paste），不直接发送
    menu = await openMenu();
    const pasteSpy = vi.spyOn(term, 'paste');
    item('paste').click();
    await flush(10);
    expect(pasteSpy).toHaveBeenCalledWith('pwd\r');

    // 清屏：清空视口并给 shell 发 Ctrl+L
    menu = await openMenu();
    item('clear').click();
    await flush(10);
    expect(clearSpy).toHaveBeenCalledTimes(1);

    // Esc 关闭菜单
    menu = await openMenu();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await flush(10);
    expect(document.querySelector('.terminal-context-menu')).toBeNull();

    // 收尾：删除实例上的覆写，恢复原型默认行为
    delete term.hasSelection;
    delete term.getSelection;
    delete term.selectAll;
    delete term.clear;
    focusSpy.mockRestore();
  });

  it('双击标签可重命名，Esc 取消、空标题保留原名', async () => {
    installMocks();
    updateTerminalPanelVisibility(true);
    const panel = document.getElementById('terminalPanel');
    if (!panel.classList.contains('expanded')) {
      document.getElementById('terminalPanelToggle').click();
      await flush(60);
    }

    const tabEl = document.querySelector('.terminal-tab');
    const original = tabEl.querySelector('.terminal-tab-title').textContent;
    const socketsBefore = MockWebSocket.instances.length;

    // 双击进入内联编辑
    tabEl.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    await flush(10);
    let input = tabEl.querySelector('.terminal-tab-rename-input');
    expect(input).toBeTruthy();
    expect(input.value).toBe(original);

    // Enter 提交：标题与 tooltip 更新，且不影响连接
    input.value = 'server';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await flush(10);
    expect(tabEl.querySelector('.terminal-tab-title').textContent).toBe('server');
    expect(tabEl.title).toContain('server');
    expect(MockWebSocket.instances.length).toBe(socketsBefore);

    // Esc 取消：标题不变
    tabEl.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    await flush(10);
    input = tabEl.querySelector('.terminal-tab-rename-input');
    input.value = 'discarded';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await flush(10);
    expect(tabEl.querySelector('.terminal-tab-title').textContent).toBe('server');

    // 空白标题提交视为取消
    tabEl.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    await flush(10);
    input = tabEl.querySelector('.terminal-tab-rename-input');
    input.value = '   ';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await flush(10);
    expect(tabEl.querySelector('.terminal-tab-title').textContent).toBe('server');

    // 右键菜单同样提供重命名入口
    document.querySelector('.terminal-xterm.active').dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 80 })
    );
    await flush(10);
    const menu = document.querySelector('.terminal-context-menu');
    const renameItem = menu.querySelector('[data-terminal-action="renameTab"]');
    expect(renameItem).toBeTruthy();
    renameItem.click();
    await flush(10);
    const renaming = document.querySelector('.terminal-tab-rename-input');
    expect(renaming).toBeTruthy();
    renaming.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await flush(10);
    expect(document.querySelector('.terminal-tab-rename-input')).toBeNull();
  });

  it('在标签栏右键可重命名该标签，且不切换当前标签', async () => {
    installMocks();
    updateTerminalPanelVisibility(true);
    const panel = document.getElementById('terminalPanel');
    if (!panel.classList.contains('expanded')) {
      document.getElementById('terminalPanelToggle').click();
      await flush(60);
    }
    if (document.querySelectorAll('.terminal-tab').length < 2) {
      document.getElementById('terminalNewTabBtn').click();
      await flush(80);
    }

    const tabEls = document.querySelectorAll('.terminal-tab');
    const target = tabEls[tabEls.length - 1];
    // 先让第一个标签成为激活标签，确保右键的是「非激活标签」
    tabEls[0].click();
    await flush(40);
    expect(document.querySelector('.terminal-tab.active')).toBe(tabEls[0]);

    target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 90, clientY: 60 }));
    await flush(10);
    const menu = document.querySelector('.terminal-context-menu');
    expect(menu).toBeTruthy();
    const renameItem = menu.querySelector('[data-terminal-action="renameTab"]');
    expect(renameItem).toBeTruthy();

    renameItem.click();
    await flush(10);
    // 输入框出现在被右键的标签上，且激活标签没有被切走
    expect(target.querySelector('.terminal-tab-rename-input')).toBeTruthy();
    expect(document.querySelector('.terminal-tab.active')).toBe(tabEls[0]);

    // 取消编辑
    target.querySelector('.terminal-tab-rename-input').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
    await flush(10);
    expect(target.querySelector('.terminal-tab-rename-input')).toBeNull();
  });

  it('切换聊天会话不重建/不新建终端，提示条可一键为本会话建终端', async () => {
    installMocks();
    resetTerminalContext('');
    updateTerminalPanelVisibility(true);
    const panel = document.getElementById('terminalPanel');
    if (!panel.classList.contains('expanded')) {
      document.getElementById('terminalPanelToggle').click();
      await flush(60);
    }

    const tabCount = () => document.querySelectorAll('.terminal-tab').length;
    const postCount = () => globalThis.fetch.mock.calls.filter(
      ([url, options]) => String(url).endsWith('/api/terminal/sessions') && options?.method === 'POST'
    ).length;

    // 现有终端属于会话 A 之前的状态；切到 A、再切到 B，都不应触碰终端
    state.activeSessionId = 's_a';
    document.dispatchEvent(new CustomEvent('session-switched', { detail: { sessionId: 's_a' } }));
    await flush(20);

    const tabsBefore = tabCount();
    const postsBefore = postCount();
    const socketsBefore = MockWebSocket.instances.length;
    const live = MockWebSocket.instances.filter(item => item.readyState === 1).pop();
    expect(live).toBeTruthy();

    state.activeSessionId = 's_b';
    document.dispatchEvent(new CustomEvent('session-switched', { detail: { sessionId: 's_b' } }));
    await flush(60);

    // 没有自动新建、没有发新建请求、没有断开当前连接
    expect(tabCount()).toBe(tabsBefore);
    expect(postCount()).toBe(postsBefore);
    expect(MockWebSocket.instances.length).toBe(socketsBefore);
    expect(live.readyState).toBe(1);

    // 提示条：当前终端属于其他会话，并给出「新建本会话终端」操作
    const hint = document.getElementById('terminalSessionHint');
    expect(hint.classList.contains('visible')).toBe(true);
    const action = hint.querySelector('.terminal-hint-action');
    expect(action).toBeTruthy();

    // 用户主动点提示条按钮后，才以当前会话工作目录新建终端
    action.click();
    await flush(80);
    expect(tabCount()).toBe(tabsBefore + 1);
    expect(postCount()).toBe(postsBefore + 1);
    expect(live.readyState).toBe(1);
  });

  it('点「+」以当前会话工作目录多开终端，标签可切换且互不重建', async () => {
    installMocks();
    const tabCount = () => document.querySelectorAll('.terminal-tab').length;
    const before = tabCount();

    document.getElementById('terminalNewTabBtn').click();
    await flush(80);

    expect(tabCount()).toBe(before + 1);
    const lastPost = globalThis.fetch.mock.calls.filter(
      ([url, options]) => String(url).endsWith('/api/terminal/sessions') && options?.method === 'POST'
    ).pop();
    expect(JSON.parse(lastPost[1].body)).toMatchObject({ cwd: '/work/proj' });

    // 新标签自动激活
    expect(document.querySelectorAll('.terminal-xterm.active').length).toBe(1);

    // 先把两个标签各激活一次（未连过的标签在这一步懒连接）
    const tabEls = document.querySelectorAll('.terminal-tab');
    const first = tabEls[0];
    const last = tabEls[tabEls.length - 1];
    first.click();
    await flush(120);
    last.click();
    await flush(120);
    expect(MockWebSocket.instances.filter(item => item.readyState === 1).length).toBeGreaterThanOrEqual(2);

    // 之后在「都已连接」的标签间来回切换，不应重建任何连接
    const socketsStable = MockWebSocket.instances.length;
    first.click();
    await flush(60);
    last.click();
    await flush(60);
    expect(MockWebSocket.instances.length).toBe(socketsStable);

    // 关闭新标签：移除标签并断开它自己的连接
    last.querySelector('.terminal-tab-close').click();
    await flush(40);
    expect(tabCount()).toBe(before);

    // 收尾：恢复会话状态，避免影响其它用例
    state.activeSessionId = null;
  });

  it('建会话请求在途时关闭标签，会回收刚创建的会话', async () => {
    installMocks();
    const ok = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
    let termSeq = 0;
    globalThis.fetch = vi.fn(async (url, options = {}) => {
      const path = String(url).replace('http://127.0.0.1:1234', '');
      const method = options.method || 'GET';
      if (path === '/api/status/detail') return ok(STATUS_DETAIL);
      if (path === '/api/terminal/sessions' && method === 'GET') return ok({ success: true, sessions: [] });
      if (path === '/api/terminal/sessions' && method === 'POST') {
        // 延迟返回，制造「请求在途时用户关闭标签」的窗口
        await new Promise(resolve => setTimeout(resolve, 80));
        termSeq += 1;
        return ok({
          success: true,
          termId: `t_${termSeq}`,
          cwd: '/work/proj',
          cols: 80,
          rows: 24,
          wsUrl: `ws://127.0.0.1:1234/ws/terminal/t_${termSeq}`,
        });
      }
      if (path === '/api/terminal/sessions' && method === 'DELETE') return ok({ success: true });
      return ok({ success: true });
    });

    updateTerminalPanelVisibility(true);
    const panel = document.getElementById('terminalPanel');
    if (panel.classList.contains('expanded')) {
      document.getElementById('terminalPanelClose').click();
      await flush(20);
    }
    document.getElementById('terminalPanelToggle').click();
    await flush(150);

    document.getElementById('terminalNewTabBtn').click();
    // 标签已创建但建会话请求还没返回，立刻关掉它
    await flush(20);
    const tabEls = document.querySelectorAll('.terminal-tab');
    tabEls[tabEls.length - 1].querySelector('.terminal-tab-close').click();
    await flush(200);

    const deleteCall = globalThis.fetch.mock.calls.find(
      ([url, options]) => String(url).endsWith('/api/terminal/sessions') && options?.method === 'DELETE'
    );
    expect(deleteCall).toBeTruthy();
    expect(JSON.parse(deleteCall[1].body).termId).toMatch(/^t_\d+$/);
  });

  it('连接失败后按退避继续重试，而不是只尝试一次', async () => {
    installMocks();
    const panel = document.getElementById('terminalPanel');
    if (panel.classList.contains('expanded')) {
      document.getElementById('terminalPanelClose').click();
      await flush(20);
    }
    resetTerminalContext('');
    const ok = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
    let posts = 0;
    globalThis.fetch = vi.fn(async (url, options = {}) => {
      const path = String(url).replace('http://127.0.0.1:1234', '');
      const method = options.method || 'GET';
      if (path === '/api/status/detail') return ok(STATUS_DETAIL);
      if (path === '/api/terminal/sessions' && method === 'GET') return ok({ success: true, sessions: [] });
      if (path === '/api/terminal/sessions' && method === 'POST') {
        posts += 1;
        return ok({ success: false, error: 'boom' }, 500);
      }
      return ok({ success: true });
    });

    updateTerminalPanelVisibility(true);
    document.getElementById('terminalPanelToggle').click();
    await flush(120);
    expect(posts).toBe(1);

    // 第 1 次退避（1s）后应再次尝试
    await flush(1200);
    expect(posts).toBe(2);

    // 第 2 次退避（2s）后仍继续，而不是停在一次
    await flush(2200);
    expect(posts).toBe(3);

    document.getElementById('terminalPanelClose').click();
    await flush(20);
  });

  it('切换会话后缓存立即失效，新建终端使用新会话的工作目录', async () => {
    installMocks();
    const ok = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
    globalThis.fetch = vi.fn(async (url, options = {}) => {
      const path = String(url).replace('http://127.0.0.1:1234', '');
      const method = options.method || 'GET';
      if (path === '/api/status/detail') {
        // 工作目录按会话头返回，模拟会话级目录
        const sid = options.headers?.['X-AIH-Session-Id'];
        return ok({ ...STATUS_DETAIL, workdir: sid === 's_b' ? '/work/session-b' : '/work/proj' });
      }
      if (path === '/api/terminal/sessions' && method === 'GET') return ok({ success: true, sessions: [] });
      if (path === '/api/terminal/sessions' && method === 'POST') {
        return ok({
          success: true,
          termId: 't_new',
          cwd: '/work/session-b',
          cols: 80,
          rows: 24,
          wsUrl: 'ws://127.0.0.1:1234/ws/terminal/t_new',
        });
      }
      return ok({ success: true });
    });

    const panel = document.getElementById('terminalPanel');
    if (panel.classList.contains('expanded')) {
      document.getElementById('terminalPanelClose').click();
      await flush(20);
    }
    updateTerminalPanelVisibility(true);
    document.getElementById('terminalPanelToggle').click();
    await flush(120);

    // 先切到 s_a 并等上下文刷新完成
    state.activeSessionId = 's_a';
    document.dispatchEvent(new CustomEvent('session-switched', { detail: { sessionId: 's_a' } }));
    await flush(80);

    // 再切到 s_b 后立刻新建（不给刷新留时间），目录必须使用新会话的
    state.activeSessionId = 's_b';
    document.dispatchEvent(new CustomEvent('session-switched', { detail: { sessionId: 's_b' } }));
    document.getElementById('terminalNewTabBtn').click();
    await flush(150);

    const lastPost = globalThis.fetch.mock.calls.filter(
      ([url, options]) => String(url).endsWith('/api/terminal/sessions') && options?.method === 'POST'
    ).pop();
    expect(JSON.parse(lastPost[1].body)).toMatchObject({ cwd: '/work/session-b' });

    state.activeSessionId = null;
  });
});
