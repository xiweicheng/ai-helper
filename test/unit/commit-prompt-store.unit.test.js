// @vitest-environment jsdom
// commit-prompt-store 单测：全局模板读写 + 项目级读取/保存/清除 + 优先级解析
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { resolveCommitPromptTemplate, readProjectCommitPrompt, saveProjectCommitPrompt, clearProjectCommitPrompt, readCommitPromptTemplates, saveCommitPromptTemplates, getDefaultCommitPromptTemplate } = await import('../../src/side_panel/commit-prompt-store.js');

const mocks = vi.hoisted(() => ({
  sendMessage: vi.fn(),
  storageData: {},
}));

function installChrome() {
  globalThis.chrome = {
    runtime: {
      lastError: null,
      sendMessage: (message, callback) => mocks.sendMessage(message, callback),
    },
    storage: {
      local: {
        get: (keys, callback) => callback(mocks.storageData),
        set: (payload, callback) => {
          mocks.storageData = { ...mocks.storageData, ...payload };
          if (callback) callback();
        },
      },
    },
  };
}

beforeEach(() => {
  mocks.sendMessage.mockReset();
  mocks.storageData = {};
  installChrome();
});

describe('resolveCommitPromptTemplate', () => {
  it('项目级规则存在时优先使用项目规则', async () => {
    mocks.sendMessage.mockImplementation((_message, callback) => callback({ success: true, exists: true, content: '项目规则' }));
    const res = await resolveCommitPromptTemplate('zh', 'session-1');
    expect(res).toEqual({ template: '项目规则', source: 'project' });
  });

  it('项目规则不存在时回退到全局当前语言模板', async () => {
    mocks.sendMessage.mockImplementation((_message, callback) => callback({ success: true, exists: false, content: '' }));
    mocks.storageData = { commitMessagePromptTemplates: { zh: '全局中文', en: 'global en' } };
    expect(await resolveCommitPromptTemplate('zh')).toEqual({ template: '全局中文', source: 'global' });
    expect(await resolveCommitPromptTemplate('en')).toEqual({ template: 'global en', source: 'global' });
  });

  it('代理不可用时静默回退全局', async () => {
    mocks.sendMessage.mockImplementation((_message, callback) => callback({ success: false, error: 'offline' }));
    const res = await resolveCommitPromptTemplate('zh');
    expect(res.source).toBe('global');
    expect(res.template).toBe(getDefaultCommitPromptTemplate('zh'));
  });
});

describe('项目级规则读写', () => {
  it('读取失败标记为不可用', async () => {
    mocks.sendMessage.mockImplementation((_message, callback) => callback(null));
    expect(await readProjectCommitPrompt('s')).toEqual({ available: false, exists: false, content: '' });
  });

  it('保存失败抛错，成功返回 true', async () => {
    mocks.sendMessage.mockImplementation((_message, callback) => callback({ success: false, error: '写入失败' }));
    await expect(saveProjectCommitPrompt('规则', 's')).rejects.toThrow('写入失败');

    mocks.sendMessage.mockImplementation((_message, callback) => callback({ success: true }));
    await expect(saveProjectCommitPrompt('规则', 's')).resolves.toBe(true);
    expect(mocks.sendMessage.mock.calls.at(-1)[0]).toEqual({ type: 'PROJECT_COMMIT_PROMPT_SAVE', content: '规则', sessionId: 's' });
  });

  it('清除失败抛错', async () => {
    mocks.sendMessage.mockImplementation((_message, callback) => callback({ success: false }));
    await expect(clearProjectCommitPrompt('s')).rejects.toThrow();
  });
});

describe('全局模板', () => {
  it('读写往返并保留另一种语言', async () => {
    mocks.storageData = { commitMessagePromptTemplates: { zh: '旧中文', en: 'old en' } };
    const templates = await readCommitPromptTemplates();
    expect(templates).toEqual({ zh: '旧中文', en: 'old en' });

    await saveCommitPromptTemplates({ ...templates, zh: '新中文' });
    expect(mocks.storageData.commitMessagePromptTemplates).toEqual({ zh: '新中文', en: 'old en' });
  });

  it('空值回退默认模板', async () => {
    mocks.storageData = { commitMessagePromptTemplates: { zh: '   ' } };
    const templates = await readCommitPromptTemplates();
    expect(templates.zh).toBe(getDefaultCommitPromptTemplate('zh'));
  });
});
