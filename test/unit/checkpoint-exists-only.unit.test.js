// checkpoint-exists-only.unit.test.js - 「只问在不在」的 checkpoint 查询通道
//
// 背景（现场故障）：长任务执行中频繁切会话，扩展整体崩溃、需重新加载。
// 面板侧最高频的 checkpoint 调用方（每条 resumable 消息的按钮校验、切会话时的
// 中断现场检查）只关心「在不在」，而 GET_CHECKPOINT 每次都把整份现场
//（上下文消息 + 执行日志，MB 量级）结构化克隆进 Service Worker。
// 长任务期间反复切会话 = 把 MB 级现场反复读进 SW，内存飙高后连同扩展一起被回收。
//
// 修法：新增存在性通道（IDB getKey，不解码 value）+ 面板侧只问存在性的调用带上
// existsOnly。本测试防止「为了省事又改回整份读取」。
import { describe, test, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const DB = readFileSync(new URL('../../src/storage/db.js', import.meta.url), 'utf8');
const BG = readFileSync(new URL('../../src/background/index.js', import.meta.url), 'utf8');
const RESUME = readFileSync(new URL('../../src/side_panel/chat-resume.js', import.meta.url), 'utf8');
const STORE = readFileSync(new URL('../../src/storage/session-store.js', import.meta.url), 'utf8');

/** 取导出函数体（到下一个顶层 export 为止） */
function sliceExport(src, header) {
  const start = src.indexOf(header);
  if (start < 0) return '';
  const rest = src.slice(start + 1);
  const nextExport = rest.indexOf('\nexport ');
  return nextExport < 0 ? rest : rest.slice(0, nextExport);
}

describe('checkpoint 存在性通道（不解码现场）', () => {
  const fn = sliceExport(DB, 'export async function checkReactCheckpointExists(');

  test('能定位到 checkReactCheckpointExists 实现', () => {
    expect(fn).toContain('reactCheckpoints');
  });

  test('用 getKey 判定存在性，不读取整份现场', () => {
    expect(fn).toContain('store.getKey(');
    expect(fn).not.toContain('store.get(');
  });

  test('IDB 不可用时用 storage.local 兜底，且优先只取键名', () => {
    expect(fn).toContain('chrome.storage.local.getKeys');
    const getKeysIdx = fn.indexOf('chrome.storage.local.getKeys');
    const getIdx = fn.indexOf('chrome.storage.local.get(');
    expect(getKeysIdx).toBeGreaterThan(-1);
    expect(getIdx).toBeGreaterThan(-1);
    expect(getKeysIdx).toBeLessThan(getIdx);
  });
});

describe('GET_CHECKPOINT 的 existsOnly 分支', () => {
  const start = BG.indexOf("if (message.type === 'GET_CHECKPOINT')");
  const end = BG.indexOf("if (message.type === 'DELETE_CHECKPOINT')");
  const branch = BG.slice(start, end);

  test('能定位到 GET_CHECKPOINT 分支', () => {
    expect(start).toBeGreaterThan(-1);
    expect(branch).toContain('sessionId');
  });

  test('existsOnly 分支走存在性通道并先于整份读取返回', () => {
    const existsOnlyIdx = branch.indexOf('message.existsOnly === true');
    const existsFnIdx = branch.indexOf('checkReactCheckpointExists(sessionId)');
    const fullReadIdx = branch.indexOf('getReactCheckpoint(sessionId)');
    expect(existsOnlyIdx).toBeGreaterThan(-1);
    expect(existsFnIdx).toBeGreaterThan(existsOnlyIdx);
    expect(fullReadIdx).toBeGreaterThan(existsFnIdx);
  });

  test('existsOnly 分支不回传 checkpoint 现场字段', () => {
    const existsOnlyBlock = branch.slice(
      branch.indexOf('message.existsOnly === true'),
      branch.indexOf('return;', branch.indexOf('message.existsOnly === true'))
    );
    expect(existsOnlyBlock).not.toContain('currentMessages');
    expect(existsOnlyBlock).not.toContain('subtaskPlan');
  });
});

describe('面板侧只问存在性', () => {
  const fn = sliceExport(RESUME, 'export async function _verifyCheckpointAndHideButton(');

  test('按钮校验请求带 existsOnly', () => {
    expect(fn).toContain("type: 'GET_CHECKPOINT'");
    expect(fn).toContain('existsOnly: true');
  });
});

describe('保存会话时不再无条件复制整段历史', () => {
  const fn = sliceExport(STORE, 'export async function saveCurrentSession(');

  test('能定位到 saveCurrentSession 实现', () => {
    expect(fn).toContain('historySignature');
  });

  test('序列化发生在变化判定之后，且只在有变化时执行', () => {
    const changedIdx = fn.indexOf('historyChanged');
    const serializeIdx = fn.indexOf('serializeMessageHistory(state.messageHistory)');
    expect(changedIdx).toBeGreaterThan(-1);
    expect(serializeIdx).toBeGreaterThan(changedIdx);
    // 序列化必须被 if (historyChanged) 收口，不能回到无条件调用
    const before = fn.slice(Math.max(0, serializeIdx - 80), serializeIdx);
    expect(before).toContain('if (historyChanged)');
  });
});
