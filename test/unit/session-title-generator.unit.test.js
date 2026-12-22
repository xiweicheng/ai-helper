// @vitest-environment jsdom
// 会话标题生成（AI 提炼标题）单元测试：
// - 提示词携带对话摘要与「避免重复」的旧标题
// - 模型输出的清洗（代码块 / 「标题：」前缀 / 引号 / 句号 / 超长截断）
// - 对话摘要只取首尾，长会话不超预算
// - 生成成功时按模型配置发起一次补全并返回标题
import { describe, test, expect, beforeAll, vi } from 'vitest';

const storage = {
  apiBase: 'http://localhost:11434/v1',
  apiKey: 'sk-test',
  modelName: 'stored-model',
  streamEnabled: false,
};

globalThis.chrome = {
  storage: {
    local: {
      get: (keys, cb) => {
        const result = {};
        for (const key of (Array.isArray(keys) ? keys : [keys])) {
          if (key in storage) result[key] = storage[key];
        }
        if (typeof cb === 'function') { cb(result); return undefined; }
        return Promise.resolve(result);
      },
    },
  },
};

let generator;

beforeAll(async () => {
  generator = await import('../../src/side_panel/session-title-generator.js');
});

describe('session-title-generator', () => {
  test('parseTitle 清洗模型输出', () => {
    expect(generator.parseTitle('标题：“重构上传流程”')).toBe('重构上传流程');
    expect(generator.parseTitle('```\n会话标题：修复上传失败。\n```')).toBe('修复上传失败');
    expect(generator.parseTitle('Refactor auth flow.\n这里是一句多余解释')).toBe('Refactor auth flow');
    expect(generator.parseTitle('  ')).toBe('');
    expect(generator.parseTitle(null)).toBe('');
    expect(generator.parseTitle('一'.repeat(80)).length).toBe(30);
  });

  test('buildTitlePrompt 带对话摘要与避免重复的旧标题', () => {
    const { system, user } = generator.buildTitlePrompt({
      digest: '用户：帮我看看上传失败\nAI：先看日志',
      avoid: '旧的标题',
      language: 'zh',
    });
    expect(system).toContain('会话标题生成器');
    expect(system).toContain('简体中文');
    expect(system).toContain('只输出标题本身');
    expect(user).toContain('帮我看看上传失败');
    expect(user).toContain('旧的标题');
  });

  test('buildTitlePrompt 英文界面使用英文系统提示词', () => {
    const { system } = generator.buildTitlePrompt({ digest: 'user: fix upload', language: 'en' });
    expect(system).toContain('You generate titles for chat sessions');
    expect(system).toContain('MUST be written in English');
  });

  test('buildConversationDigest 只保留首尾且不超预算', () => {
    expect(generator.buildConversationDigest([])).toBe('');
    expect(generator.buildConversationDigest([{ role: 'assistant', content: '没有用户内容' }]))
      .toContain('没有用户内容');

    const middle = Array.from({ length: 40 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `中间内容${i}`.repeat(60),
    }));
    const digest = generator.buildConversationDigest([
      { role: 'user', content: '开头的问题' },
      { role: 'assistant', content: '开头的回答' },
      ...middle,
      { role: 'user', content: '最后的诉求' },
    ]);
    expect(digest).toContain('开头的问题');
    expect(digest).toContain('最后的诉求');
    expect(digest).not.toContain('中间内容0');
    expect(digest.length).toBeLessThanOrEqual(4000);
  });

  test('generateSessionTitle 调一次补全并返回清洗后的标题', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: '标题：上传失败排查。' } }] }),
    }));

    const title = await generator.generateSessionTitle({
      digest: '用户：上传失败了\nAI：发我日志',
      model: '',
      fetchImpl,
    });

    expect(title).toBe('上传失败排查');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('http://localhost:11434/v1/chat/completions');
    const body = JSON.parse(init.body);
    // 未指定会话模型时回落到 storage 里的默认模型
    expect(body.model).toBe('stored-model');
    expect(body.messages[0].role).toBe('system');
    // 未传 language 时按中文界面处理
    expect(body.messages[0].content).toContain('简体中文');
    expect(body.messages[1].content).toContain('上传失败了');
  });

  test('generateSessionTitle 缺少对话内容或请求失败时返回空串', async () => {
    expect(await generator.generateSessionTitle({ digest: '   ' })).toBe('');
    const fetchImpl = vi.fn(async () => ({ ok: false, status: 500, text: async () => 'boom' }));
    expect(await generator.generateSessionTitle({ digest: '有内容', model: 'm', fetchImpl })).toBe('');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
