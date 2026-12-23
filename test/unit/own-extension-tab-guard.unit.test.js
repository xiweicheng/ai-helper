// own-extension-tab-guard.unit.test.js - 独立窗口“自动跳到最前”的根因回归测试
//
// 回归背景：侧边栏可「脱离为独立窗口」（chrome.windows.create({type:'popup'}) 打开
// side_panel.html?popup=1）。此时面板页与 background 里的 currentWindow 都指向那个
// 弹窗，它的活跃 tab 是扩展页自身。任务执行期间，只要某个工具（截图 / 切换标签页 /
// 标签页列表 / 默认页解析）把扩展页当成“用户当前页面”，就会去激活它；激活标签页会
// 把该标签页所在窗口提到系统最前 —— 表现为用户切到其他软件工作时，插件独立窗口
// 突然弹到最前、把正在用的窗口挤到后面。
//
// 本文件钉住各层防护，任何一层被回退都会让该问题复现：
//   1) 共用判定：isExtensionPageUrl 按 chrome.runtime.getURL('') 前缀识别自身页面；
//   2) 面板层：currentTabId 绝不指向扩展页，回退宿主 tab / 普通窗口活跃页；
//   3) 工具层：默认活跃页解析跳过扩展页；截图只对“非活跃页”才激活；切换标签页拒绝
//      扩展页；标签页列表过滤扩展页。
import { describe, test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (rel) => readFileSync(resolve(process.cwd(), rel), 'utf8');

/** 截取某个顶层声明到函数结束（首个顶格 "}" 行）的源码片段 */
const fnBody = (src, marker) => {
  const start = src.indexOf(marker);
  if (start < 0) return '';
  const end = src.indexOf('\n}\n', start);
  return end < 0 ? src.slice(start) : src.slice(start, end + 3);
};

const sharedUtils = read('src/shared/utils.js');
const panelUtils = read('src/side_panel/utils.js');
const panelIndex = read('src/side_panel/index.js');
const toolHelpers = read('src/background/tool-helpers.js');
const toolExecutor = read('src/background/tool-executor.js');
const snapshotOrchestrator = read('src/background/tools/snapshot-orchestrator.js');

describe('独立窗口扩展页不能当作“用户当前页面”', () => {
  test('共用判定按扩展自身 URL 前缀识别', () => {
    expect(sharedUtils).toContain('export function isExtensionPageUrl(url)');
    expect(sharedUtils).toContain("url.startsWith(chrome.runtime.getURL(''))");
  });

  test('面板层：currentTabId 跳过扩展页并回退宿主 tab / 普通窗口活跃页', () => {
    expect(panelUtils).toContain("import { isExtensionPageUrl } from '../shared/utils.js';");
    expect(panelUtils).toContain('if (tab?.id && !isExtensionPageUrl(tab.url))');
    // 回退链：脱离时落库的宿主 tab → 最近聚焦的普通窗口活跃页
    expect(panelUtils).toContain("chrome.storage.local.get('_detachOriginTabId')");
    expect(panelUtils).toContain("(wins || []).filter((w) => w.type === 'normal')");
    // tab 激活事件同样不能把 currentTabId 指到扩展页（弹窗创建/切回都会触发）
    expect(panelIndex).toContain('if (activatedTab && isExtensionPageUrl(activatedTab.url))');
    expect(panelIndex).toContain('ignore own extension tab activation');
  });

  test('工具层：默认活跃页解析跳过扩展页，且不依赖窗口枚举顺序', () => {
    expect(toolHelpers).toContain('export function getActiveUserTab()');
    expect(toolHelpers).toContain("(wins || []).filter((w) => w.type === 'normal')");
    expect(toolHelpers).toContain('return tab?.id ?? null;');
    // 没有普通窗口处于焦点时，用最近聚焦的普通窗口而不是枚举首项
    expect(toolHelpers).toContain('chrome.windows.getLastFocused({ populate: true, windowTypes: [\'normal\'] }');
    expect(toolHelpers).not.toContain('candidates[0]');
    expect(panelUtils).toContain("chrome.windows.getLastFocused({ populate: true, windowTypes: ['normal'] })");
    expect(panelUtils).not.toContain('candidates[0]');
    // query_elements 等默认目标页复用同一套解析，不再各自用 currentWindow
    expect(snapshotOrchestrator).toContain("import { getActiveTabId } from '../tool-helpers.js';");
    expect(snapshotOrchestrator).not.toContain('chrome.tabs.query({ active: true, currentWindow: true }');
  });

  test('工具层：截图/切换标签页/标签页列表都不激活扩展页', () => {
    // 截图：显式 tabId 指向扩展页时回退到用户页面；已是活跃页则不再重复激活
    expect(toolExecutor).toContain('const targetReplaced = !!targetTab && isExtensionPageUrl(targetTab.url);');
    expect(toolExecutor).toContain('targetTab = await getActiveUserTab();');
    expect(toolExecutor).toContain('if (!targetTab.active) {');
    // 目标被替换时结果里必须带上实际截取的页面，纯下载模式同样可见
    expect(toolExecutor).toContain("t('toolExec.screenshotTargetReplaced'");
    expect(toolExecutor).toContain('${targetNote}');
    // 切换标签页：明确拒绝并把原因回给模型，不调用 tabs.update
    expect(toolExecutor).toContain('if (isExtensionPageUrl(tab.url)) {');
    expect(toolExecutor).toContain("t('toolExec.cannotSwitchOwnPage')");
    // 标签页列表：过滤扩展页；mode=active 的回退仍只给一个活跃页
    expect(toolExecutor).toContain('.filter((tab) => !isExtensionPageUrl(tab.url))');
    expect(toolExecutor).toContain('chrome.tabs.query({ windowType: \'normal\' }');
    expect(toolExecutor).toContain("if (mode === 'active') {");
    expect(toolExecutor).toContain('getActiveUserTab().then((tab) => {');
  });

  test('工具层：关闭/刷新/前进后退不再作用于扩展页', () => {
    const closeBody = fnBody(toolExecutor, 'export async function executeCloseTab');
    expect(closeBody).toContain('await getActiveUserTab()');
    expect(closeBody).toContain('if (isExtensionPageUrl(targetTab.url)) {');
    expect(closeBody).toContain("t('toolExec.cannotOperateOwnPage')");
    expect(closeBody).not.toContain('chrome.tabs.query({ active: true, currentWindow: true }');

    const reloadBody = fnBody(toolExecutor, 'export async function executeReloadTab');
    expect(reloadBody).toContain('await getActiveUserTab()');
    expect(reloadBody).toContain('if (isExtensionPageUrl(targetTab.url)) {');
    expect(reloadBody).not.toContain('chrome.tabs.query({ active: true, currentWindow: true }');

    const navBody = fnBody(toolExecutor, 'export async function executeNavigateBackForward');
    expect(navBody).toContain('await getActiveUserTab()');
    expect(navBody).not.toContain('chrome.tabs.query({ active: true, currentWindow: true }');
  });
});
