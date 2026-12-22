// test/unit/system-prompt-writer.unit.test.js
// 设置页「AI 帮写」系统提示词：请求组装/输出清洗的纯函数契约 + 关键接线守卫
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildWriterMessages,
  normalizeWriterOutput,
  extractCompletionText,
  isWriterModelReady,
  truncateDescription,
  MAX_DESCRIPTION_CHARS,
} from '../../src/options/system-prompt-writer-core.js';

const writerSrc = readFileSync(resolve(process.cwd(), 'src/options/system-prompt-writer.js'), 'utf8');
const htmlSrc = readFileSync(resolve(process.cwd(), 'options.html'), 'utf8');
const indexSrc = readFileSync(resolve(process.cwd(), 'src/options/index.js'), 'utf8');

describe('AI 帮写：请求组装', () => {
  it('中文：固定三段结构，且禁止写工作目录/工具/环境', () => {
    const { system, user } = buildWriterMessages('做 Java 代码审查', 'zh');
    expect(system).toContain('## 角色定位');
    expect(system).toContain('## 能力范围');
    expect(system).toContain('## 工作要求');
    expect(system).toContain('不要写工作目录');
    expect(system).toContain('工具');
    expect(system).toContain('执行环境');
    expect(system).toContain('代码块围栏');
    expect(user).toContain('[用户描述]');
    expect(user).toContain('做 Java 代码审查');
  });

  it('英文：使用英文三段标题与英文指令', () => {
    const { system, user } = buildWriterMessages('review Java backend code', 'en');
    expect(system).toContain('## Role');
    expect(system).toContain('## Capabilities');
    expect(system).toContain('## Working Requirements');
    expect(system).toContain('Do NOT mention the working directory');
    expect(system).not.toContain('角色定位');
    expect(user).toContain('[User description]');
  });

  it('描述过长按上限截断', () => {
    const long = 'a'.repeat(MAX_DESCRIPTION_CHARS + 200);
    const { user } = buildWriterMessages(long, 'zh');
    expect(user).toContain('a'.repeat(MAX_DESCRIPTION_CHARS));
    expect(user).not.toContain('a'.repeat(MAX_DESCRIPTION_CHARS + 1));
    expect(truncateDescription('  hi  ')).toBe('hi');
  });
});

describe('AI 帮写：输出清洗', () => {
  it('去掉代码围栏、压缩多余空行', () => {
    const raw = '```markdown\n## 角色定位\n你是……\n\n\n\n## 能力范围\n……\n```';
    const out = normalizeWriterOutput(raw);
    expect(out.startsWith('## 角色定位')).toBe(true);
    expect(out).not.toContain('```');
    expect(out).not.toContain('\n\n\n');
  });

  it('兼容 content 数组与 choices[0].text', () => {
    expect(extractCompletionText({ choices: [{ message: { content: 'abc' } }] })).toBe('abc');
    expect(extractCompletionText({ choices: [{ message: { content: [{ text: 'a' }, { text: 'b' }] } }] })).toBe('ab');
    expect(extractCompletionText({ choices: [{ text: 'plain' }] })).toBe('plain');
    expect(extractCompletionText({})).toBe('');
  });

  it('未配置 API 或模型时视为不可用', () => {
    expect(isWriterModelReady({ apiBase: '', model: 'x' })).toBe(false);
    expect(isWriterModelReady({ apiBase: 'https://a', model: '' })).toBe(false);
    expect(isWriterModelReady({ apiBase: 'https://a', model: 'm' })).toBe(true);
  });
});

describe('AI 帮写：接线守卫', () => {
  it('设置页有入口按钮与弹窗骨架，遮罩不误关', () => {
    expect(htmlSrc).toContain('id="aiWritePromptBtn"');
    expect(htmlSrc).toContain('id="aiWriterModal"');
    expect(htmlSrc).toContain('id="aiWriterDesc"');
    expect(htmlSrc).toContain('id="aiWriterPreview"');
    expect(htmlSrc).toContain('id="aiWriterApplyBtn"');
    // 只有叉号与 Esc 能关：模块里不能出现"点遮罩即关闭"的绑定
    expect(writerSrc).not.toContain("modal.addEventListener('click'");
  });

  it('应用时覆盖前二次确认，且不自动保存', () => {
    expect(writerSrc).toContain('showCustomConfirm(');
    expect(writerSrc).toContain("t('settings.promptWriterOverwriteMessage')");
    expect(writerSrc).toContain("showToast(t('settings.promptWriterApplied'), 'success')");
    // 只写入输入框，不落库（设置页保存为全量提交）
    expect(writerSrc).not.toContain('chrome.storage.local.set');
  });

  it('跟随界面语言生成，未配置模型时按钮置灰', () => {
    expect(writerSrc).toContain('buildWriterMessages(description, getLanguage())');
    expect(writerSrc).toContain('button.disabled = !ready');
    expect(writerSrc).toContain("t('settings.aiWritePromptHint')");
  });

  it('生成按钮绑定的是 generate 函数，而不是同名的 DOM 元素', () => {
    // 曾因解构元素命名 generate 遮蔽了同名函数，监听器变成不可调用对象 → 点击静默无响应
    expect(writerSrc).toContain("generateBtn?.addEventListener('click', generate)");
    expect(writerSrc).not.toContain("generate?.addEventListener('click', generate)");
  });

  it('重置按钮有可见反馈（动画 + Toast），并初始化 AI 帮写', () => {
    expect(indexSrc).toContain('initSystemPromptWriter();');
    expect(indexSrc).toContain("classList.add('is-resetting')");
    expect(indexSrc).toContain("t('settings.systemPromptReset')");
  });
});
