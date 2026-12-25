// @vitest-environment jsdom
// commit-message-generator 单测：纯函数解析 + 端到端编排（diff 拉取 / 模型调用 / 错误分支）
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../src/shared/i18n.js';

const mocks = vi.hoisted(() => ({
  gitGetCommitDiff: vi.fn(),
  callChatCompletion: vi.fn(),
  readStreamEnabledFromStorage: vi.fn(),
}));

vi.mock('../../src/side_panel/workspace-manager.js', () => ({
  gitGetCommitDiff: (...args) => mocks.gitGetCommitDiff(...args),
}));
vi.mock('../../src/shared/chat-client.js', () => ({
  callChatCompletion: (...args) => mocks.callChatCompletion(...args),
  readStreamEnabledFromStorage: (...args) => mocks.readStreamEnabledFromStorage(...args),
}));

const { generateCommitMessage, buildCommitMessagePrompt, parseCommitMessage, extractModelContent } = await import('../../src/side_panel/commit-message-generator.js');

function setStorage(cfg) {
  globalThis.chrome = {
    storage: {
      local: {
        get: (_keys, cb) => {
          if (cb) cb(cfg);
          return Promise.resolve(cfg);
        },
      },
    },
  };
}

beforeEach(() => {
  mocks.gitGetCommitDiff.mockReset();
  mocks.callChatCompletion.mockReset();
  mocks.readStreamEnabledFromStorage.mockReset();
  mocks.readStreamEnabledFromStorage.mockResolvedValue(true);
});

describe('parseCommitMessage', () => {
  it('保留 subject 后的要点列表并压缩多余空行', () => {
    expect(parseCommitMessage('feat: 加功能\n\n\n- 细节一\n- 细节二\n\n'))
      .toBe('feat: 加功能\n\n- 细节一\n- 细节二');
  });
  it('去掉首个非空行之前的空白', () => {
    expect(parseCommitMessage('\n\nfix: 修 bug\n- 补充说明')).toBe('fix: 修 bug\n- 补充说明');
  });
  it('去掉整段 markdown 代码围栏', () => {
    expect(parseCommitMessage('```\nfix: 修 bug\n```')).toBe('fix: 修 bug');
    expect(parseCommitMessage('```text\nchore: 清理\n```')).toBe('chore: 清理');
  });
  it('去掉首尾零散围栏与外层引号', () => {
    expect(parseCommitMessage('"feat: 引号"')).toBe('feat: 引号');
    expect(parseCommitMessage('```\ndocs: 文档\n```\n')).toBe('docs: 文档');
  });
  it('空输入返回空串', () => {
    expect(parseCommitMessage('')).toBe('');
    expect(parseCommitMessage(null)).toBe('');
    expect(parseCommitMessage(undefined)).toBe('');
  });
});

describe('extractModelContent', () => {
  it('兼容字符串 content', () => {
    expect(extractModelContent({ choices: [{ message: { content: 'feat: x' } }] })).toBe('feat: x');
  });
  it('兼容数组 content 与 choices[0].text', () => {
    expect(extractModelContent({ choices: [{ message: { content: [{ type: 'text', text: 'fix: ' }, { type: 'text', text: 'a' }] } }] }))
      .toBe('fix: a');
    expect(extractModelContent({ choices: [{ text: 'chore: c' }] })).toBe('chore: c');
  });
  it('缺失内容返回空串', () => {
    expect(extractModelContent({})).toBe('');
    expect(extractModelContent(null)).toBe('');
  });
});

describe('buildCommitMessagePrompt', () => {
  it('包含 diff 内容与关键约束', () => {
    const p = buildCommitMessagePrompt('diff --git a/x b/x\n+hello');
    expect(p).toContain('diff --git a/x b/x');
    expect(p).toContain('标准化');
    expect(p).toContain('type');
    expect(p).toContain('dist/');
    expect(p).toContain('中文');
  });

  it('自定义模板后面自动附加 diff', () => {
    expect(buildCommitMessagePrompt('+x', '我的规则')).toBe('我的规则\n\nGit diff:\n+x');
  });

  it('默认模板不暴露 diff 占位符', () => {
    expect(buildCommitMessagePrompt('+x')).not.toContain('{{diff}}');
  });

  it('空模板回退到默认中文模板', () => {
    expect(buildCommitMessagePrompt('+x', '   ')).toContain('中文');
  });
});

describe('generateCommitMessage', () => {
  it('diff 为空时返回 noChanges 错误且不调用模型', async () => {
    mocks.gitGetCommitDiff.mockResolvedValue({ success: true, diff: '   ', staged: false, truncated: false });
    setStorage({ apiBase: 'https://x', modelName: 'm', apiKey: 'k' });
    const res = await generateCommitMessage('/repo');
    expect(res.ok).toBe(false);
    expect(res.error).toBe(t('commitMsg.noChanges'));
    expect(mocks.callChatCompletion).not.toHaveBeenCalled();
  });

  it('未配置模型时返回 noModelConfig 错误', async () => {
    mocks.gitGetCommitDiff.mockResolvedValue({ success: true, diff: '+hello', staged: false, truncated: false });
    setStorage({});
    const res = await generateCommitMessage('/repo');
    expect(res.ok).toBe(false);
    expect(res.error).toBe(t('commitMsg.noModelConfig'));
    expect(mocks.callChatCompletion).not.toHaveBeenCalled();
  });

  it('成功时调用模型并返回解析后的单行信息', async () => {
    mocks.gitGetCommitDiff.mockResolvedValue({ success: true, diff: '+new code', staged: true, truncated: false });
    setStorage({ apiBase: 'https://api.openai.com/v1', modelName: 'gpt-4o', apiKey: 'sk-xxx' });
    mocks.callChatCompletion.mockResolvedValue({
      ok: true,
      status: 200,
      data: { choices: [{ message: { role: 'assistant', content: 'feat: 新增自动生成提交信息按钮' } }] },
    });

    const res = await generateCommitMessage('/repo');

    expect(res.ok).toBe(true);
    expect(res.message).toBe('feat: 新增自动生成提交信息按钮');
    expect(mocks.callChatCompletion).toHaveBeenCalledTimes(1);
    const [url, opts] = mocks.callChatCompletion.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(opts.body.model).toBe('gpt-4o');
    expect(opts.headers.Authorization).toBe('Bearer sk-xxx');
    expect(opts.useStream).toBe(true);
  });

  it('使用存储的自定义模板生成提示词', async () => {
    mocks.gitGetCommitDiff.mockResolvedValue({ success: true, diff: '+x', staged: false, truncated: false });
    setStorage({
      apiBase: 'https://x',
      modelName: 'm',
      commitMessagePromptTemplates: { zh: '自定义规则' },
    });
    mocks.callChatCompletion.mockResolvedValue({
      ok: true,
      status: 200,
      data: { choices: [{ message: { content: 'feat: 自定义' } }] },
    });

    const res = await generateCommitMessage('/repo');

    expect(res.ok).toBe(true);
    const [, opts] = mocks.callChatCompletion.mock.calls[0];
    expect(opts.body.messages[1].content).toBe('自定义规则\n\nGit diff:\n+x');
  });

  it('空内容时以非流式重试一次，并透传 staged/truncated', async () => {
    mocks.gitGetCommitDiff.mockResolvedValue({ success: true, diff: '+x', staged: false, truncated: true });
    setStorage({ apiBase: 'https://x', modelName: 'deepseek-reasoner', apiKey: 'k' });
    mocks.callChatCompletion
      .mockResolvedValueOnce({ ok: true, status: 200, data: { choices: [{ message: { content: '' } }] } })
      .mockResolvedValueOnce({ ok: true, status: 200, data: { choices: [{ message: { content: 'feat: 新增功能' } }] } });

    const res = await generateCommitMessage('/repo');

    expect(res.ok).toBe(true);
    expect(res.message).toBe('feat: 新增功能');
    expect(res.truncated).toBe(true);
    expect(mocks.callChatCompletion).toHaveBeenCalledTimes(2);
    expect(mocks.callChatCompletion.mock.calls[1][1].useStream).toBe(false);
  });

  it('重试后仍为空则返回 emptyResult', async () => {
    mocks.gitGetCommitDiff.mockResolvedValue({ success: true, diff: '+x', staged: false, truncated: false });
    setStorage({ apiBase: 'https://x', modelName: 'm' });
    mocks.callChatCompletion.mockResolvedValue({
      ok: true,
      status: 200,
      data: { choices: [{ message: { content: '   ' } }] },
    });

    const res = await generateCommitMessage('/repo');

    expect(res.ok).toBe(false);
    expect(res.error).toBe(t('commitMsg.emptyResult'));
    expect(mocks.callChatCompletion).toHaveBeenCalledTimes(2);
  });

  it('模型返回非 2xx 时返回 generateFailed 错误', async () => {
    mocks.gitGetCommitDiff.mockResolvedValue({ success: true, diff: '+x', staged: false, truncated: false });
    setStorage({ apiBase: 'https://x', modelName: 'm' });
    mocks.callChatCompletion.mockResolvedValue({ ok: false, status: 401, errorText: 'unauthorized' });

    const res = await generateCommitMessage('/repo');
    expect(res.ok).toBe(false);
    expect(res.error).toBe(t('commitMsg.generateFailed', { detail: 'unauthorized' }));
  });

  it('Agent 拉取 diff 失败时透传错误', async () => {
    mocks.gitGetCommitDiff.mockResolvedValue({ success: false, error: '读取变更差异失败: boom' });
    setStorage({ apiBase: 'https://x', modelName: 'm' });

    const res = await generateCommitMessage('/repo');
    expect(res.ok).toBe(false);
    expect(res.error).toContain('boom');
    expect(mocks.callChatCompletion).not.toHaveBeenCalled();
  });

  it('模型输出被代码围栏包裹时仍能正确解析', async () => {
    mocks.gitGetCommitDiff.mockResolvedValue({ success: true, diff: '+x', staged: false, truncated: false });
    setStorage({ apiBase: 'https://x', modelName: 'm' });
    mocks.callChatCompletion.mockResolvedValue({
      ok: true,
      status: 200,
      data: { choices: [{ message: { content: '```\nrefactor: 重构提交区布局\n```' } }] },
    });

    const res = await generateCommitMessage('/repo');
    expect(res.ok).toBe(true);
    expect(res.message).toBe('refactor: 重构提交区布局');
  });
});
