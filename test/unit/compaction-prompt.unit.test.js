// compaction-prompt 单元测试：素材限量 / 提示词构建（纯函数，node 环境）
import { describe, test, expect } from 'vitest';
import {
  buildCompactionPrompt,
  sanitizeMaterialContent,
  COMPACTION_SECTION_HEADINGS,
  MATERIAL_MAX_CHARS,
  MATERIAL_TOTAL_MAX_CHARS,
} from '../../src/shared/compaction-prompt.js';

describe('sanitizeMaterialContent', () => {
  test('短内容原样返回', () => {
    expect(sanitizeMaterialContent('hello')).toBe('hello');
  });

  test('超长内容截断并追加标记', () => {
    const long = 'x'.repeat(MATERIAL_MAX_CHARS + 100);
    const out = sanitizeMaterialContent(long);
    expect(out.length).toBeLessThanOrEqual(MATERIAL_MAX_CHARS + 10);
    expect(out.endsWith('[已截断]')).toBe(true);
  });

  test('非字符串内容 JSON 序列化', () => {
    expect(sanitizeMaterialContent({ a: 1 })).toBe('{"a":1}');
    expect(sanitizeMaterialContent(null)).toBe('');
  });
});

describe('buildCompactionPrompt', () => {
  test('包含角色标签与素材内容', () => {
    const prompt = buildCompactionPrompt([
      { role: 'user', content: '帮我写个函数' },
      { role: 'assistant', content: '好的，函数如下' },
    ]);
    expect(prompt).toContain('[User]');
    expect(prompt).toContain('[Assistant]');
    expect(prompt).toContain('帮我写个函数');
    expect(prompt).toContain('好的，函数如下');
  });

  test('包含已有摘要合并要求（提示词规则）', () => {
    const prompt = buildCompactionPrompt([{ role: 'user', content: 'x' }]);
    expect(prompt).toContain('【已有摘要】');
  });

  test('总长超限时保留最近素材、丢弃最早素材', () => {
    const chunk = 'y'.repeat(MATERIAL_MAX_CHARS);
    const material = [];
    for (let i = 0; i < 30; i++) material.push({ role: 'user', content: `标签${i}-` + chunk });
    const prompt = buildCompactionPrompt(material);
    // 最新一条必须在，最早一条必须被丢弃
    expect(prompt).toContain('标签29-');
    expect(prompt).not.toContain('标签0-');
    // 总长受控（含提示词模板余量）
    expect(prompt.length).toBeLessThan(MATERIAL_TOTAL_MAX_CHARS + 2000);
  });

  test('zh 输出要求固定四小节结构', () => {
    const prompt = buildCompactionPrompt([{ role: 'user', content: 'x' }], 'zh');
    for (const heading of COMPACTION_SECTION_HEADINGS.zh) {
      expect(prompt).toContain(heading);
    }
  });

  test('en 输出为英文模板且不含中文小节标题', () => {
    const prompt = buildCompactionPrompt([{ role: 'user', content: 'x' }], 'en');
    for (const heading of COMPACTION_SECTION_HEADINGS.en) {
      expect(prompt).toContain(heading);
    }
    expect(prompt).not.toContain('任务目标');
  });

  test('两种语言都保留已有摘要合并要求', () => {
    const m = [{ role: 'user', content: 'x' }];
    expect(buildCompactionPrompt(m, 'zh')).toContain('【已有摘要】');
    expect(buildCompactionPrompt(m, 'en')).toContain('【已有摘要】');
  });

  test('未知语言回落中文模板', () => {
    const m = [{ role: 'user', content: 'x' }];
    expect(buildCompactionPrompt(m, 'fr')).toBe(buildCompactionPrompt(m, 'zh'));
  });

  test('默认调用与显式 zh 完全一致（向后兼容）', () => {
    const m = [{ role: 'user', content: 'x' }];
    expect(buildCompactionPrompt(m)).toBe(buildCompactionPrompt(m, 'zh'));
  });

  test('语言参数不影响素材选取（限量口径一致）', () => {
    const chunk = 'y'.repeat(MATERIAL_MAX_CHARS);
    const material = [];
    for (let i = 0; i < 30; i++) material.push({ role: 'user', content: `标签${i}-` + chunk });
    const zh = buildCompactionPrompt(material, 'zh');
    const en = buildCompactionPrompt(material, 'en');
    expect(zh).toContain('标签29-');
    expect(en).toContain('标签29-');
    expect(zh).not.toContain('标签0-');
    expect(en).not.toContain('标签0-');
  });

  test('素材超限时已有摘要条不参与淘汰（否则重复压缩丢早期结论）', () => {
    const chunk = 'y'.repeat(MATERIAL_MAX_CHARS);
    const material = [{ role: 'user', content: '【已有摘要】\nOLD-KEY-FACT' }];
    for (let i = 0; i < 30; i++) material.push({ role: 'user', content: `标签${i}-` + chunk });
    const prompt = buildCompactionPrompt(material);
    expect(prompt).toContain('OLD-KEY-FACT');
    expect(prompt).toContain('标签29-');
    expect(prompt).not.toContain('标签0-');
  });
});
