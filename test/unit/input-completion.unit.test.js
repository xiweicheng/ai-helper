// @vitest-environment jsdom
// input-completion.unit.test.js - 输入框内联补全（记忆匹配）
//
// 锁定三条交互约定：只在光标末尾按当前行前缀匹配、灰字只预览不改输入、
// Tab 才真正把后缀写入输入框。数据源顺序是「最近的输入历史 → 提示词库」。
import { describe, test, expect, beforeEach, afterEach } from 'vitest';
import {
  collectCompletionCandidates,
  findInlineCompletion,
  initInputCompletion,
  MAX_SUFFIX_CHARS,
} from '../../src/side_panel/input-completion.js';

describe('collectCompletionCandidates：候选来源与顺序', () => {
  test('输入历史最新的在前，提示词库排在其后', () => {
    const list = collectCompletionCandidates({
      history: ['第一句', '第二句'],
      prompts: [{ content: '提示词内容' }],
    });
    expect(list).toEqual(['第二句', '第一句', '提示词内容']);
  });

  test('重复与空内容去重、剔除', () => {
    const list = collectCompletionCandidates({
      history: ['同一句', '同一句', '  ', ''],
      prompts: [{ content: '同一句' }, { content: null }, {}],
    });
    expect(list).toEqual(['同一句']);
  });
});

describe('findInlineCompletion：前缀匹配', () => {
  const candidates = ['帮我review一下这个文件', 'UI panels should remain visible'];

  test('光标在末尾且当前行是候选前缀 → 返回剩余后缀', () => {
    expect(findInlineCompletion({ value: '帮我re', caret: 4, candidates }))
      .toEqual({ value: '帮我review一下这个文件', suffix: 'view一下这个文件' });
  });

  test('光标不在末尾（中途编辑）不补全', () => {
    expect(findInlineCompletion({ value: '帮我re', caret: 2, candidates })).toBeNull();
  });

  test('当前行不足最小字符数不补全', () => {
    expect(findInlineCompletion({ value: '帮', caret: 1, candidates })).toBeNull();
  });

  test('英文大小写不敏感，保留候选原文大小写', () => {
    expect(findInlineCompletion({ value: 'ui ', caret: 3, candidates }))
      .toEqual({ value: 'UI panels should remain visible', suffix: 'panels should remain visible' });
  });

  test('多行输入只看最后一行', () => {
    const value = '第一行\n帮我re';
    expect(findInlineCompletion({ value, caret: value.length, candidates })?.suffix)
      .toBe('view一下这个文件');
  });

  test('已输入内容与候选完全一致时不再补全', () => {
    expect(findInlineCompletion({ value: '帮我review一下这个文件', caret: 11, candidates })).toBeNull();
  });

  test('/ @ $ 触发符让位给对应选择器', () => {
    expect(findInlineCompletion({ value: '/帮我', caret: 3, candidates })).toBeNull();
    expect(findInlineCompletion({ value: '@帮我', caret: 3, candidates })).toBeNull();
    expect(findInlineCompletion({ value: '$帮我', caret: 3, candidates })).toBeNull();
  });

  test('候选按给定顺序取第一条命中的（最近的输入历史优先）', () => {
    const list = ['帮我review一下这个文件（旧）', '帮我review一下这个文件（新）'];
    expect(findInlineCompletion({ value: '帮我re', caret: 4, candidates: list })?.value)
      .toBe('帮我review一下这个文件（旧）');
  });

  test('过长的历史整段消息不参与补全', () => {
    const long = `帮我re${'很长的内容'.repeat(MAX_SUFFIX_CHARS)}`;
    expect(findInlineCompletion({ value: '帮我re', caret: 4, candidates: [long] })).toBeNull();
  });
});

describe('initInputCompletion：灰字预览与 Tab 确认', () => {
  let wrapper;
  let textarea;
  let completion;

  beforeEach(() => {
    wrapper = document.createElement('div');
    wrapper.className = 'input-wrapper';
    textarea = document.createElement('textarea');
    wrapper.append(textarea);
    document.body.append(wrapper);
    textarea.focus();
    completion = initInputCompletion({
      input: textarea,
      getCandidates: () => ['帮我review一下这个文件'],
    });
  });

  afterEach(() => {
    completion.destroy();
    wrapper.remove();
  });

  test('挂载后在 textarea 之前插入不可交互的镜像层', () => {
    const ghost = wrapper.querySelector('.input-ghost');
    expect(ghost).toBeTruthy();
    expect(ghost.getAttribute('aria-hidden')).toBe('true');
    expect(ghost.style.display).toBe('none');
    expect(wrapper.firstElementChild).toBe(ghost);
  });

  test('Tab 确认：把后缀写入输入框并把光标落到末尾', () => {
    textarea.value = '帮我re';
    textarea.setSelectionRange(4, 4);
    expect(completion.accept()).toBe(true);
    expect(textarea.value).toBe('帮我review一下这个文件');
    expect(textarea.selectionStart).toBe(textarea.value.length);
  });

  test('没有可补全内容时 Tab 不接管（返回 false）', () => {
    textarea.value = '你好';
    textarea.setSelectionRange(2, 2);
    expect(completion.accept()).toBe(false);
    expect(textarea.value).toBe('你好');
  });

  test('Esc 清空输入前可先收起灰字：只隐藏镜像层，不阻断调用方清空输入', () => {
    textarea.value = '帮我re';
    textarea.setSelectionRange(4, 4);
    // 手动把镜像层置为可见，模拟一帧渲染后的状态
    const ghost = wrapper.querySelector('.input-ghost');
    ghost.style.display = 'block';
    completion.hide();
    expect(ghost.style.display).toBe('none');
    expect(textarea.value).toBe('帮我re');
  });
});
