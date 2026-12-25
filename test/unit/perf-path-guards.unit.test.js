// @vitest-environment jsdom
// 切换链路两个"非关键路径"优化的守卫：
//   P1 切走时先算「必然 ≤ 真实 HTML 长度」的下界，超预算就不序列化（省掉白造 MB 字符串）
//   P2 非关键刷新（上下文缓存 / 收藏面板）让出一帧，并校验会话没再变
import { describe, test, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// 注意：jsdom 环境下 import.meta.url 不可用，统一按仓库根目录解析
const read = (rel) => readFileSync(resolve(process.cwd(), rel), 'utf8');
const PANEL_INDEX_SRC = read('src/side_panel/index.js');
const CONTEXT_SRC = read('src/side_panel/context-indicator.js');
const SESSION_UI_SRC = read('src/side_panel/session-manager-ui.js');

let estimateHtmlLowerBound;
let MIN_MARKUP_CHARS_PER_ELEMENT;
let runAfterPaint;

beforeAll(async () => {
  ({ estimateHtmlLowerBound, MIN_MARKUP_CHARS_PER_ELEMENT } = await import('../../src/side_panel/message-dataset.js'));
  ({ runAfterPaint } = await import('../../src/side_panel/utils.js'));
});

describe('P1 快照长度下界（必须不高于真实 innerHTML，避免误杀可缓存会话）', () => {
  test('空容器/无节点：只返回文本长度', () => {
    expect(estimateHtmlLowerBound(null, 10)).toBe(0);
    const el = document.createElement('div');
    el.textContent = 'abc';
    expect(estimateHtmlLowerBound(el, 0)).toBe(3);
    expect(estimateHtmlLowerBound(el, 2)).toBe(3 + 2 * MIN_MARKUP_CHARS_PER_ELEMENT);
  });

  test('下界一定 ≤ 真实 innerHTML 长度（含转义与属性）', () => {
    const el = document.createElement('div');
    el.innerHTML = `
      <div class="message assistant" data-message-id="m1">
        <div class="markdown-body"><p>文本 &lt; 转义 &amp; 中文</p>
          <pre><code>const a = 1 &lt; 2;</code></pre>
        </div>
        <div class="message-footer"><button class="copy-btn">复制</button></div>
      </div>`;
    const nodes = el.getElementsByTagName('*').length;
    const bound = estimateHtmlLowerBound(el, nodes);
    expect(bound).toBeGreaterThan(0);
    expect(bound).toBeLessThanOrEqual(el.innerHTML.length);
  });

  test('下界不超过真实长度：空白文本节点/纯标记也成立', () => {
    const el = document.createElement('div');
    el.innerHTML = '<div></div><span></span><b></b>';
    const nodes = el.getElementsByTagName('*').length;
    expect(nodes).toBe(3);
    // textContent 为空，只有元素标记开销
    expect(estimateHtmlLowerBound(el, nodes)).toBe(3 * MIN_MARKUP_CHARS_PER_ELEMENT);
    expect(estimateHtmlLowerBound(el, nodes)).toBeLessThanOrEqual(el.innerHTML.length);
  });
});

describe('P1 index.js 接线：先判下界再序列化', () => {
  test('takeSessionDOMSnapshot 保留节点数上限，并新增下界判断后才 getSessionDOMSnapshot', () => {
    const fn = PANEL_INDEX_SRC.slice(
      PANEL_INDEX_SRC.indexOf('function takeSessionDOMSnapshot'),
      PANEL_INDEX_SRC.indexOf('document.addEventListener(\'DOMContentLoaded\'', PANEL_INDEX_SRC.indexOf('function takeSessionDOMSnapshot')),
    );
    expect(fn.length).toBeGreaterThan(100);
    expect(fn).toMatch(/getElementsByTagName\('\*'\)\.length/);
    expect(fn).toMatch(/estimateHtmlLowerBound\(container, nodeCount\) > SESSION_DOM_CACHE_MAX_ENTRY_CHARS/);
    // 下界判断必须早于真正的序列化
    expect(fn.indexOf('estimateHtmlLowerBound')).toBeLessThan(fn.indexOf('getSessionDOMSnapshot(container)'));
  });
});

describe('P2 runAfterPaint', () => {
  test('不在当前同步流程里执行，而是排到之后', async () => {
    let called = 0;
    const fired = new Promise((resolve) => {
      runAfterPaint(() => { called += 1; resolve(); });
    });
    expect(called, '必须让出当前帧').toBe(0);
    // 等待真实调度（rAF -> setTimeout）；超时保护避免环境不驱动帧时挂死
    await Promise.race([fired, new Promise(r => setTimeout(r, 2000))]);
    expect(called).toBe(1);
  });

  test('非函数入参安全返回', () => {
    expect(() => runAfterPaint(null)).not.toThrow();
    expect(() => runAfterPaint(undefined)).not.toThrow();
  });
});

describe('P2 上下文占用刷新：让出一帧 + 会话守卫', () => {
  test('session-switched 走 runAfterPaint，且执行前校验会话未变', () => {
    const at = CONTEXT_SRC.indexOf("document.addEventListener('session-switched'");
    expect(at).toBeGreaterThan(-1);
    const block = CONTEXT_SRC.slice(at, CONTEXT_SRC.indexOf("document.addEventListener('session-workdir-changed'", at));
    expect(block).toMatch(/runAfterPaint\(/);
    expect(block).toMatch(/state\.activeSessionId !== targetSessionId/);
    expect(block).toMatch(/refreshContextCaches\(targetSessionId\)/);
  });

  test('refreshContextCaches 结尾刷新指示器前校验会话未变', () => {
    const at = CONTEXT_SRC.indexOf('export async function refreshContextCaches');
    const fn = CONTEXT_SRC.slice(at, CONTEXT_SRC.indexOf('export function initContextIndicator', at));
    const guardIdx = fn.indexOf('state.activeSessionId !== targetSessionId) return');
    expect(guardIdx).toBeGreaterThan(-1);
    expect(guardIdx).toBeLessThan(fn.indexOf('updateContextIndicator();'));
  });
});

describe('P2 收藏面板刷新：让出一帧 + 会话守卫', () => {
  test('切换后不再同步刷新，且两处回调都校验会话未变', () => {
    const at = SESSION_UI_SRC.indexOf('refreshBookmarkPanel();');
    expect(at).toBeGreaterThan(-1);
    const block = SESSION_UI_SRC.slice(Math.max(0, at - 700), at + 400);
    expect(block).toMatch(/runAfterPaint\(/);
    expect(block).toMatch(/state\.activeSessionId !== sessionId/);
    expect(block).toMatch(/updateBookmarkButtons\(\)/);
  });
});
