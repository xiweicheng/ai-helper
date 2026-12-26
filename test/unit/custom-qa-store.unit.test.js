// test/unit/custom-qa-store.unit.test.js
// 自定义问答留存的摘要契约：列表只读摘要，不能把轮次正文/原图带进列表读库路径。
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildCustomQaSummary, CUSTOM_QA_MAX_RECORDS } from '../../src/storage/custom-qa-store.js';

describe('buildCustomQaSummary', () => {
  it('保留列表必需字段，剔除轮次正文与用户消息原文', () => {
    const record = {
      id: 'cqa_1',
      parentSessionId: 's1',
      parentSessionTitle: '主会话',
      title: '第一问',
      selectedText: '很长的选中内容',
      contextText: '很长的上下文',
      turns: [
        { question: '第一问', answer: '回答', userContent: '用户消息原文', images: [{ compressedUrl: 'data:image/jpeg;base64,xxx' }] },
        { question: '第二问', answer: '回答2', userContent: '用户消息原文2' },
      ],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
    };
    const summary = buildCustomQaSummary(record);
    expect(summary).toEqual({
      id: 'cqa_1',
      parentSessionId: 's1',
      parentSessionTitle: '主会话',
      title: '第一问',
      lastQuestion: '第二问',
      turnCount: 2,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
    });
    expect(summary.turns).toBeUndefined();
    expect(summary.selectedText).toBeUndefined();
    expect(summary.contextText).toBeUndefined();
  });

  it('最近一轮提问：纯图片/纯文件用中括号占位', () => {
    const summary = buildCustomQaSummary({
      id: 'cqa_img',
      title: '第一问',
      turns: [
        { question: '第一问' },
        { question: '  ', images: [{ compressedUrl: 'data:x' }], files: [{ name: 'a.pdf' }] },
      ],
    });
    expect(summary.lastQuestion).toBe('[图片] [文件]');
  });

  it('无 id 的记录不生成摘要', () => {
    expect(buildCustomQaSummary(null)).toBeNull();
    expect(buildCustomQaSummary({})).toBeNull();
    expect(buildCustomQaSummary({ id: '' })).toBeNull();
  });

  it('缺失轮次时 turnCount 归零（老记录/异常数据不炸列表）', () => {
    const summary = buildCustomQaSummary({ id: 'cqa_2', title: 't' });
    expect(summary.turnCount).toBe(0);
    expect(summary.lastQuestion).toBe('');
    expect(summary.parentSessionId).toBeNull();
    expect(summary.parentSessionTitle).toBe('');
  });

  it('上限 100 条：超出后按最近更新时间淘汰', () => {
    expect(CUSTOM_QA_MAX_RECORDS).toBe(100);
    const src = readFileSync(resolve(process.cwd(), 'src/storage/custom-qa-store.js'), 'utf8');
    expect(src).toContain('sorted.slice(limit)');
    // 正文与摘要必须同事务双写，避免列表与正文各自漂移
    expect(src).toContain('db.transaction([STORE, INDEX_STORE], \'readwrite\')');
    // 级联删除按 parentSessionId 索引取键
    expect(src).toContain("fullStore.index('parentSessionId').getAllKeys(parentSessionId)");
  });
});
