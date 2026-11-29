// @vitest-environment jsdom
// subtask-execution-log-ownership.unit.test.js
//
// 回归背景：执行日志追踪视图（renderExecutionTimeline 实时面板 / renderExecutionLogOriginal
// 事后面板）曾用一个可变的 currentSubtaskIndex 按排序后的日志顺序推断节点归属——遇到 subtask
// 行就记住它的 subtaskIndex，之后的 tool_exec/api_call 都缩进归到“当前子任务”。一旦 subtask
// 行被裁剪（trimExecutionLogMemory）、排序交错，或最后一个子任务之后紧跟父级收尾节点，推断就会
// 错位：子任务的工具节点跳到顶级（⚡），或父级节点被错误缩进进最后一个子任务。
// 修复：缩进与 badge 一律直接读节点自带的 entry.subtaskIndex，不再做顺序推断。
import { describe, test, expect } from 'vitest';
import {
  renderExecutionTimeline,
  renderExecutionLogForPanel,
} from '../../src/side_panel/execution-log-render.js';

let clock = 0;
const ts = () => new Date(++clock * 1000).toISOString();

function subtaskRow(si, status = 'success') {
  return {
    id: `sub${si}`,
    iteration: 1,
    timestamp: ts(),
    nodeType: 'subtask',
    nodeName: `子任务 ${si + 1}`,
    status,
    subtaskIndex: si,
    subtaskId: `st${si}`,
  };
}

// si = null 表示父级（顶级）工具节点
function toolNode(name, si, status = 'success') {
  return {
    id: `tool-${name}`,
    iteration: 1,
    timestamp: ts(),
    nodeType: 'tool_exec',
    nodeName: `工具:${name}`,
    action: { name, params: {} },
    status,
    duration: 5,
    subtaskIndex: si,
    subtaskId: si != null ? `st${si}` : undefined,
  };
}

function parseRows(html) {
  const container = document.createElement('div');
  container.innerHTML = html;
  return Array.from(container.querySelectorAll('.timeline-item'));
}

function rowByName(rows, fragment) {
  return rows.find((r) => {
    const name = r.querySelector('.node-name')?.textContent || '';
    return name.includes(fragment);
  });
}

function hasClass(row, cls) {
  return row ? row.classList.contains(cls) : false;
}

function badgeText(row) {
  return row?.querySelector('.subtask-badge')?.textContent || '';
}

// 两套渲染路径都要钉住：实时面板（timeline）与事后无任务组面板（original）
const renderers = {
  timeline: (log) => renderExecutionTimeline(log),
  original: (log) => renderExecutionLogForPanel(log),
};

describe('子任务执行日志归属：按 entry.subtaskIndex 精确判定，不做顺序推断', () => {
  for (const [label, render] of Object.entries(renderers)) {
    describe(`${label}`, () => {
      test('缺失 subtask 行时，子任务工具节点仍折叠在子任务下（不跳到顶级 ⚡）', () => {
        // 模拟 subtask 行被 trimExecutionLogMemory 裁掉、但工具节点仍在的场景
        const log = [toolNode('a', 0), toolNode('b', 1)];
        const rows = parseRows(render(log));

        const a = rowByName(rows, '工具:a');
        const b = rowByName(rows, '工具:b');
        expect(hasClass(a, 'tool-level'), 'a 应缩进在子任务下').toBe(true);
        expect(hasClass(b, 'tool-level'), 'b 应缩进在子任务下').toBe(true);
        expect(badgeText(a)).toBe('1');
        expect(badgeText(b)).toBe('2');
        // 顶级工具的图标是 ⚡，子任务工具是 🔧
        expect(a.querySelector('.node-icon')?.textContent).toBe('🔧');
        expect(b.querySelector('.node-icon')?.textContent).toBe('🔧');
      });

      test('最后一个子任务之后的父级收尾节点，不被错误缩进进子任务', () => {
        const log = [
          subtaskRow(0),
          toolNode('t0', 0),
          subtaskRow(1),
          toolNode('t1', 1),
          toolNode('parentFinal', null), // 父级收尾：无 subtaskIndex
        ];
        const rows = parseRows(render(log));

        const parent = rowByName(rows, '工具:parentFinal');
        expect(hasClass(parent, 'tool-level'), '父级节点应为顶级，不得缩进进子任务').toBe(false);
        expect(parent.querySelector('.node-icon')?.textContent).toBe('⚡');
        expect(badgeText(parent)).toBe('');

        // 子任务自己的工具节点仍正确折叠
        expect(hasClass(rowByName(rows, '工具:t0'), 'tool-level')).toBe(true);
        expect(hasClass(rowByName(rows, '工具:t1'), 'tool-level')).toBe(true);
      });

      test('正常顺序无回归：subtask 行之后的工具归到该子任务，下一个 subtask 行切换归属', () => {
        const log = [
          subtaskRow(0),
          toolNode('a', 0),
          subtaskRow(1),
          toolNode('b', 1),
        ];
        const rows = parseRows(render(log));
        expect(hasClass(rowByName(rows, '工具:a'), 'tool-level')).toBe(true);
        expect(badgeText(rowByName(rows, '工具:a'))).toBe('1');
        expect(hasClass(rowByName(rows, '工具:b'), 'tool-level')).toBe(true);
        expect(badgeText(rowByName(rows, '工具:b'))).toBe('2');
      });
    });
  }
});
