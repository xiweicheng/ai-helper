// @vitest-environment jsdom
// 验证推荐追问：提示词构建、解析清洗、DOM 挂载与点击带入/恢复逻辑
import { describe, test, expect, beforeAll, beforeEach, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  generateFollowups: vi.fn(),
  sendSuggestedQuestion: vi.fn(),
  saveChatHistory: vi.fn(),
}));

vi.mock('../../src/side_panel/followup-generator.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, generateFollowups: mocks.generateFollowups };
});

vi.mock('../../src/side_panel/chat-manager.js', () => ({
  saveChatHistory: mocks.saveChatHistory,
  sendSuggestedQuestion: mocks.sendSuggestedQuestion,
}));

const noop = () => {};

globalThis.chrome = {
  storage: {
    local: {
      get: (keys, cb) => {
        const result = {};
        if (typeof cb === 'function') cb(result);
        else return Promise.resolve(result);
      },
      set: noop,
    },
    onChanged: { addListener: noop },
    session: { set: () => Promise.resolve(), get: () => Promise.resolve({}), remove: () => Promise.resolve() },
  },
  runtime: {
    lastError: null,
    getManifest: () => ({ content_scripts: [{ js: [] }] }),
    getURL: (p) => p,
    sendMessage: () => Promise.resolve({}),
    connect: () => ({ onMessage: { addListener: noop }, postMessage: noop, disconnect: noop }),
    onMessage: { addListener: noop, removeListener: noop },
    getContexts: noop,
  },
  tabs: {
    query: noop, get: noop, sendMessage: noop, create: noop, update: noop,
    remove: noop, reload: noop, goBack: noop, goForward: noop,
    captureVisibleTab: noop, onUpdated: { addListener: noop }, onActivated: { addListener: noop },
  },
  scripting: { executeScript: noop },
  bookmarks: { getTree: noop, search: noop },
  history: { search: noop },
  cookies: { get: noop, getAll: noop, set: noop, remove: noop },
  downloads: { download: noop },
  notifications: { create: noop },
  offscreen: { createDocument: noop, hasDocument: noop },
};

let generator;
let suggestions;
let state;

beforeAll(async () => {
  generator = await import('../../src/side_panel/followup-generator.js');
  state = (await import('../../src/side_panel/state.js')).default;
  suggestions = await import('../../src/side_panel/followup-suggestions.js');
  suggestions.initFollowupSuggestions();
});

beforeEach(() => {
  suggestions.__resetFollowupSuggestionsForTest();
  document.body.innerHTML = `
    <div id="chatContainer"></div>
    <textarea id="userInput"></textarea>
  `;
  state.activeSessionId = 'test-session-followup';
  state.messageHistory = [];
  state.chatConfig.enableFollowupSuggestions = true;
  state.generatingSessionIds.clear();
  state.pendingCallApiSessionIds?.clear?.();
  mocks.generateFollowups.mockReset();
  mocks.sendSuggestedQuestion.mockReset();
  mocks.saveChatHistory.mockReset();
});

function makeAssistantMessage(messageId, body = '回答正文') {
  const el = document.createElement('div');
  el.className = 'message assistant';
  el.dataset.messageId = messageId;
  el.innerHTML = `<div class="message-content">${body}</div><div class="message-footer"></div>`;
  document.getElementById('chatContainer').appendChild(el);
  return el;
}

describe('followup-generator 解析与提示词', () => {
  test('解析纯 JSON 数组', () => {
    expect(generator.parseFollowups('["什么是 X？","如何配置 Y？"]')).toEqual(['什么是 X？', '如何配置 Y？']);
  });

  test('解析代码围栏 / 对象字段 / 带编号列表并去重限 3 条', () => {
    expect(generator.parseFollowups('```json\n["运行测试","提交变更"]\n```')).toEqual(['运行测试', '提交变更']);
    expect(generator.parseFollowups('{"suggestions":["运行测试","提交变更"]}')).toEqual(['运行测试', '提交变更']);
    expect(generator.parseFollowups('1. 运行测试\n2. 提交变更\n- 运行测试\n\n3) 修复告警\n4. 部署上线'))
      .toEqual(['运行测试', '提交变更', '修复告警']);
  });

  test('非法或空输入返回空数组', () => {
    expect(generator.parseFollowups('')).toEqual([]);
    expect(generator.parseFollowups('   ')).toEqual([]);
    expect(generator.parseFollowups('没有可解析的内容')).toEqual([]);
  });

  test('兜底解析接受动作指令行，同时忽略解释性引导语与问句', () => {
    expect(generator.parseFollowups('下一步可以按方案 B 修改并运行测试\n运行 npm run build 验证\n以下是一些建议：\n希望对你有帮助\n要不要继续修改？\n需要我做别的吗？'))
      .toEqual(['下一步可以按方案 B 修改并运行测试', '运行 npm run build 验证']);
  });

  test('提示词要求下一步建议全部为可执行指令并放首位', () => {
    const { system } = generator.buildFollowupPrompt({ question: '帮我改一下', answer: '下一步建议运行测试' });
    expect(system).toContain('指令句');
    expect(system).toContain('不要生成追问问题');
    expect(system).toContain('不要改写成问句');
    expect(system).toContain('选择/确认型指令');
    expect(system).toContain('放在数组第一位');
  });

  test('工具摘要提炼工具名/关键参数/状态，重复操作合并并保留最差状态', () => {
    const summary = generator.buildToolSummary([
      { nodeType: 'thinking', status: 'success' },
      { nodeType: 'tool_exec', status: 'processing', nodeName: '工具执行开始' },
      { nodeType: 'tool_exec', status: 'success', action: { name: 'execute_command', params: { command: 'npm run build' } } },
      { nodeType: 'tool_exec', status: 'failed', action: { name: 'execute_command', params: { command: 'npm test' } } },
      { nodeType: 'tool_exec', status: 'success', action: { name: 'agent_file', params: { action: 'edit', path: 'src/a.js' } } },
      { nodeType: 'tool_exec', status: 'failed', action: { name: 'execute_command', params: { command: 'npm run build' } } },
    ]);
    expect(summary).toContain('- execute_command: npm run build（失败）');
    expect(summary).toContain('- execute_command: npm test（失败）');
    expect(summary).toContain('- agent_file: edit src/a.js（成功）');
    expect(summary.split('\n').filter(l => l.includes('npm run build'))).toHaveLength(1);
    expect(generator.buildToolSummary([])).toBe('');
    expect(generator.buildToolSummary([{ nodeType: 'tool_exec', status: 'success' }])).toBe('');
  });

  test('工具摘要作为独立区块追加，不挤占问答字符额度', () => {
    const longA = '答'.repeat(7000);
    const longSummary = `- execute_command: ${'x'.repeat(1000)}`;
    const { user } = generator.buildFollowupPrompt({ question: '问'.repeat(1500), answer: longA, toolSummary: longSummary });
    expect(user).toContain('[本轮已执行的工具操作');
    const answerBlock = user.split('[AI 回答]\n')[1].split('\n\n[本轮已执行的工具操作')[0];
    expect(answerBlock.length).toBeLessThanOrEqual(6000);
    const summaryBlock = user.split('基于结果提出后续步骤）]\n')[1];
    expect(summaryBlock.length).toBeLessThanOrEqual(600);
  });

  test('提示词会截断过长的问题与回答，且保留回答末尾的下一步建议', () => {
    const longQ = '问'.repeat(1500);
    const longA = `${'答'.repeat(7000)}【建议下一步：先运行 npm run build 验证】`;
    const { system, user } = generator.buildFollowupPrompt({ question: longQ, answer: longA });
    expect(system).toContain('JSON');
    expect(system).toContain('第一位');
    expect(user).toContain('问'.repeat(1000));
    expect(user).not.toContain('问'.repeat(1001));
    expect(user).toContain('答'.repeat(5000));
    expect(user).not.toContain('答'.repeat(5001));
    // 末尾建议必须进入提示词，不能因截断丢失
    expect(user).toContain('【建议下一步：先运行 npm run build 验证】');
    // 总长度仍受 MAX_ANSWER_CHARS + 省略标记约束
    const answerBlock = user.split('[AI 回答]\n')[1];
    expect(answerBlock.length).toBeLessThanOrEqual(6000);
  });
});

describe('清理范围：主会话不得误删划词浮层的追问块', () => {
  function addPopupBlock() {
    const el = document.createElement('div');
    el.className = 'followup-suggestions sap-followups';
    document.body.appendChild(el);
    return el;
  }

  test('主会话开始生成只清主会话块，浮层块保留', () => {
    const el = makeAssistantMessage('msg_scope_1');
    suggestions.mountFollowups(el, ['继续追问 A？']);
    const popupBlock = addPopupBlock();
    state.isGenerating = true;
    try {
      document.dispatchEvent(new CustomEvent('generating-state-changed'));
    } finally {
      state.isGenerating = false;
    }
    expect(el.querySelector('.followup-suggestions')).toBeNull();
    expect(popupBlock.isConnected).toBe(true);
  });

  test('历史重渲染只清主会话块，浮层块保留', () => {
    const el = makeAssistantMessage('msg_scope_2');
    suggestions.mountFollowups(el, ['继续追问 B？']);
    const popupBlock = addPopupBlock();
    suggestions.restoreFollowupsForActiveSession();
    expect(el.querySelector('.followup-suggestions')).toBeNull();
    expect(popupBlock.isConnected).toBe(true);
  });

  test('整体关闭功能时连浮层块一起清', () => {
    const el = makeAssistantMessage('msg_scope_3');
    suggestions.mountFollowups(el, ['继续追问 C？']);
    const popupBlock = addPopupBlock();
    state.chatConfig.enableFollowupSuggestions = false;
    suggestions.syncFollowupSettingFromConfig();
    expect(el.querySelector('.followup-suggestions')).toBeNull();
    expect(popupBlock.isConnected).toBe(false);
  });
});

describe('followup-suggestions DOM 与交互', () => {
  test('挂载在 footer 之后，文本按纯文本写入', () => {
    const el = makeAssistantMessage('msg_1');
    suggestions.mountFollowups(el, ['<img src=x onerror=alert(1)>', '第二条追问？']);
    const block = el.querySelector('.followup-suggestions');
    expect(block).toBeTruthy();
    expect(el.lastElementChild).toBe(block);
    expect(block.firstElementChild?.classList.contains('followup-header')).toBe(true);
    expect(block.querySelector('.followup-header')?.textContent).toBeTruthy();
    expect(block.querySelector('.followup-header .followup-close-btn')).toBeTruthy();
    const texts = [...block.querySelectorAll('.followup-text')].map(n => n.textContent);
    expect(texts).toEqual(['<img src=x onerror=alert(1)>', '第二条追问？']);
    expect(block.querySelector('img')).toBeNull();
    expect(block.querySelectorAll('.followup-item')).toHaveLength(2);
  });

  test('点击带入图标 / 修饰键点击：填入输入框（已有草稿时换行追加）', () => {
    const el = makeAssistantMessage('msg_2');
    suggestions.mountFollowups(el, ['推荐问题 A？']);
    const input = document.getElementById('userInput');

    el.querySelector('.followup-import-btn').click();
    expect(input.value).toBe('推荐问题 A？');
    expect(document.activeElement).toBe(input);

    input.value = '已有草稿';
    const textBtn = el.querySelector('.followup-text-btn');
    textBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true, ctrlKey: true }));
    expect(input.value).toBe('已有草稿\n推荐问题 A？');
  });

  test('右上角关闭按钮：确认后关闭推荐追问并移除块，取消则保持不变', async () => {
    const el = makeAssistantMessage('msg_close');
    suggestions.mountFollowups(el, ['追问 A？']);
    const closeBtn = el.querySelector('.followup-close-btn');
    expect(closeBtn).toBeTruthy();

    const setCalls = [];
    chrome.storage.local.set = (payload) => { setCalls.push(payload); };

    // 取消确认：块保留、开关不变、不写 storage
    window.showCustomConfirm = async () => false;
    closeBtn.click();
    await new Promise(r => setTimeout(r, 0));
    expect(document.querySelectorAll('.followup-suggestions')).toHaveLength(1);
    expect(state.chatConfig.enableFollowupSuggestions).toBe(true);
    expect(setCalls).toHaveLength(0);

    // 确认关闭：块移除、开关置为关闭、写入 storage
    let confirmMessage = '';
    window.showCustomConfirm = async (message) => { confirmMessage = message; return true; };
    closeBtn.click();
    await new Promise(r => setTimeout(r, 0));
    expect(confirmMessage).toContain('设置');
    expect(document.querySelectorAll('.followup-suggestions')).toHaveLength(0);
    expect(state.chatConfig.enableFollowupSuggestions).toBe(false);
    expect(setCalls).toEqual([{ enableFollowupSuggestions: false }]);

    delete window.showCustomConfirm;
    state.chatConfig.enableFollowupSuggestions = true;
  });

  test('恢复只给最后一条助手消息挂载，且受开关控制', () => {
    state.messageHistory = [
      { role: 'user', content: '问题', messageId: 'u1' },
      { role: 'assistant', content: '回答', messageId: 'msg_last', followups: ['追问一？', '追问二？'] },
    ];
    makeAssistantMessage('msg_last');

    suggestions.restoreFollowupsForActiveSession();
    expect(document.querySelectorAll('.followup-suggestions')).toHaveLength(1);

    state.chatConfig.enableFollowupSuggestions = false;
    suggestions.restoreFollowupsForActiveSession();
    expect(document.querySelectorAll('.followup-suggestions')).toHaveLength(0);

    state.chatConfig.enableFollowupSuggestions = true;
    state.messageHistory.push({ role: 'user', content: '新问题', messageId: 'u2' });
    suggestions.restoreFollowupsForActiveSession();
    expect(document.querySelectorAll('.followup-suggestions')).toHaveLength(0);
  });

  test('发送未成功时保留推荐追问块，发送成功后才移除', async () => {
    const el = makeAssistantMessage('msg_send');
    suggestions.mountFollowups(el, ['追问发送？']);
    const textBtn = el.querySelector('.followup-text-btn');

    mocks.sendSuggestedQuestion.mockResolvedValueOnce({ ok: false, reason: 'generating' });
    textBtn.click();
    await new Promise(r => setTimeout(r, 0));
    expect(el.querySelector('.followup-suggestions')).toBeTruthy();
    expect(mocks.sendSuggestedQuestion).toHaveBeenCalledTimes(1);

    mocks.sendSuggestedQuestion.mockResolvedValueOnce({ ok: true, delivered: true });
    textBtn.click();
    await new Promise(r => setTimeout(r, 0));
    expect(mocks.sendSuggestedQuestion).toHaveBeenCalledTimes(2);
    expect(document.querySelector('.followup-suggestions')).toBeNull();
  });

  test('JSON 模式：400/422 去参重试一次并记住该模型，后续不再携带 response_format', async () => {
    const actualGenerator = await vi.importActual('../../src/side_panel/followup-generator.js');
    const storageData = {
      apiBase: 'https://api.test/v1',
      modelName: 'test-model',
      streamEnabled: false,
    };
    const prevGet = chrome.storage.local.get;
    const prevSet = chrome.storage.local.set;
    chrome.storage.local.get = (keys, cb) => {
      const result = {};
      for (const key of (Array.isArray(keys) ? keys : [keys])) {
        if (key in storageData) result[key] = storageData[key];
      }
      if (typeof cb === 'function') { cb(result); return; }
      return Promise.resolve(result);
    };
    chrome.storage.local.set = async (payload) => { Object.assign(storageData, payload); };
    const bodies = [];
    const fakeFetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      bodies.push(body);
      if (body.response_format) {
        return {
          ok: false,
          status: 400,
          headers: { get: () => 'application/json' },
          text: async () => 'response_format is not supported',
        };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        text: async () => '',
        json: async () => ({ choices: [{ message: { content: '{"suggestions":["运行测试"]}' } }] }),
      };
    };
    try {
      const first = await actualGenerator.generateFollowups({
        question: '帮我改代码',
        answer: '已改完',
        executionLog: [{ nodeType: 'tool_exec', status: 'success', action: { name: 'agent_file', params: { action: 'edit', path: 'src/a.js' } } }],
        model: 'test-model',
        fetchImpl: fakeFetch,
      });
      expect(first).toEqual(['运行测试']);
      expect(bodies).toHaveLength(2);
      expect(bodies[0].response_format).toEqual({ type: 'json_object' });
      expect(bodies[0].messages[1].content).toContain('agent_file: edit src/a.js');
      expect(bodies[1].response_format).toBeUndefined();
      expect(storageData.jsonModeUnsupportedModels['https://api.test/v1|test-model']).toBeTruthy();

      const second = await actualGenerator.generateFollowups({
        question: '再改一个',
        answer: '改完',
        model: 'test-model',
        fetchImpl: fakeFetch,
      });
      expect(second).toEqual(['运行测试']);
      expect(bodies).toHaveLength(3);
      expect(bodies[2].response_format).toBeUndefined();
      expect(bodies[2].messages[1].content).not.toContain('[本轮已执行的工具操作');
    } finally {
      chrome.storage.local.get = prevGet;
      chrome.storage.local.set = prevSet;
    }
  });

  test('历史重渲染不会中止在途推荐追问，完成后挂载到新渲染的 DOM', async () => {
    state.messageHistory = [
      { role: 'user', content: '问题', messageId: 'u_hist' },
      { role: 'assistant', content: '回答正文', messageId: 'msg_hist' },
    ];
    makeAssistantMessage('msg_hist');

    let resolveGenerate;
    mocks.generateFollowups.mockImplementationOnce(() => new Promise((resolve) => {
      resolveGenerate = resolve;
    }));
    suggestions.handleAnswerCompleted({ sessionId: state.activeSessionId, messageId: 'msg_hist' });
    expect(mocks.generateFollowups).toHaveBeenCalledTimes(1);
    const callOpts = mocks.generateFollowups.mock.calls[0][0];
    expect(callOpts.signal.aborted).toBe(false);

    // 模拟会话历史重渲染替换掉旧消息 DOM
    document.getElementById('chatContainer').innerHTML = '';
    makeAssistantMessage('msg_hist', '回答正文');
    document.dispatchEvent(new CustomEvent('chat-history-rendered', { detail: { sessionId: state.activeSessionId } }));
    expect(callOpts.signal.aborted).toBe(false);

    resolveGenerate(['重渲染后的追问？']);
    await new Promise(r => setTimeout(r, 0));
    const el = document.querySelector('[data-message-id="msg_hist"]');
    expect(el.querySelector('.followup-suggestions')).toBeTruthy();
    expect(el.querySelector('.followup-text').textContent).toBe('重渲染后的追问？');
    expect(mocks.saveChatHistory).toHaveBeenCalled();
  });
});
