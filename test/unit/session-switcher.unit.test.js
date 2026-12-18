// @vitest-environment jsdom
// 会话切换器（Alt+W，类 Alt+Tab）单元测试：
// - 按 Alt+W 高亮上一个使用的会话，松开 Alt 确认切换
// - 按住 Alt 连按循环，Alt+Shift+W 反向
// - Esc 取消不切换
import { describe, test, expect, beforeAll, beforeEach, vi } from 'vitest';

const switchCalls = vi.hoisted(() => []);
const newSessionCalls = vi.hoisted(() => []);
const storageWrites = vi.hoisted(() => []);
vi.mock('../../src/side_panel/session-manager-ui.js', () => ({
  handleSessionSwitch: vi.fn(async (id) => { switchCalls.push(id); }),
  newSession: vi.fn(async () => { newSessionCalls.push(true); }),
}));

// 模拟 chrome.storage.local：持久化 MRU 会写到 sessionSwitcherMru
globalThis.chrome = {
  storage: {
    local: {
      get: async () => ({}),
      set: (obj) => { storageWrites.push(obj); return Promise.resolve(); },
    },
  },
};

let state;
let switcher;

function keydown(init) {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  document.dispatchEvent(e);
  return e;
}

function keyup(init) {
  const e = new KeyboardEvent('keyup', { bubbles: true, cancelable: true, ...init });
  document.dispatchEvent(e);
  return e;
}

function pressSwitch(shift = false) {
  return keydown({ key: 'w', code: 'KeyW', altKey: true, shiftKey: shift });
}

function releaseAlt() {
  return keyup({ key: 'Alt', altKey: false });
}

beforeAll(async () => {
  state = (await import('../../src/side_panel/state.js')).default;
  switcher = await import('../../src/side_panel/session-switcher.js');
  switcher.initSessionSwitcher();
});

beforeEach(() => {
  switchCalls.length = 0;
  newSessionCalls.length = 0;
  storageWrites.length = 0;
  sessionStorage.clear();
});

describe('session-switcher', () => {
  test('Alt+W 高亮上一个会话，松开 Alt 确认切换', async () => {
    state.sessions = [
      { id: 'a1', title: 'A' },
      { id: 'b1', title: 'B' },
      { id: 'c1', title: 'C' },
    ];
    state.activeSessionId = 'a1';

    const down = pressSwitch();
    expect(down.defaultPrevented).toBe(true);
    const overlay = document.querySelector('.session-switcher-overlay');
    expect(overlay.classList.contains('show')).toBe(true);
    expect(overlay.querySelector('.session-switcher-item.selected').dataset.sessionId).toBe('b1');
    // 当前会话标签应走中文文案，不能露出原始 i18n key
    expect(overlay.querySelector('.session-switcher-tag').textContent).toBe('当前会话');

    releaseAlt();
    await Promise.resolve();
    expect(switchCalls).toEqual(['b1']);
    expect(overlay.classList.contains('show')).toBe(false);

    // 模拟切换完成后的 session-switched 事件：MRU 应持久化到 chrome.storage.local
    document.dispatchEvent(new CustomEvent('session-switched', { detail: { sessionId: 'b1' } }));
    const persisted = storageWrites.find(w => Array.isArray(w['aiHelper.sessionSwitcherMru']));
    expect(persisted['aiHelper.sessionSwitcherMru'][0]).toBe('b1');
  });

  test('按住 Alt 连按循环，Shift 反向', async () => {
    state.sessions = [
      { id: 'a2', title: 'A' },
      { id: 'b2', title: 'B' },
      { id: 'c2', title: 'C' },
    ];
    state.activeSessionId = 'a2';

    pressSwitch();
    pressSwitch();
    const overlay = document.querySelector('.session-switcher-overlay');
    expect(overlay.querySelector('.session-switcher-item.selected').dataset.sessionId).toBe('c2');

    pressSwitch();
    expect(overlay.querySelector('.session-switcher-item.selected').dataset.sessionId).toBe('a2');

    pressSwitch(true);
    expect(overlay.querySelector('.session-switcher-item.selected').dataset.sessionId).toBe('c2');

    releaseAlt();
    await Promise.resolve();
    expect(switchCalls).toEqual(['c2']);
  });

  test('Esc 取消不切换', async () => {
    state.sessions = [
      { id: 'a3', title: 'A' },
      { id: 'b3', title: 'B' },
    ];
    state.activeSessionId = 'a3';

    pressSwitch();
    const esc = keydown({ key: 'Escape' });
    expect(esc.defaultPrevented).toBe(true);
    const overlay = document.querySelector('.session-switcher-overlay');
    expect(overlay.classList.contains('show')).toBe(false);
    releaseAlt();
    await Promise.resolve();
    expect(switchCalls).toEqual([]);
  });

  test('未进 MRU 的会话按 updatedAt 倒序兜底，并清理失效 MRU 记录', () => {
    state.sessions = [
      { id: 'a6', title: 'A', updatedAt: '2026-01-01T00:00:00.000Z' },
      { id: 'b6', title: 'B', updatedAt: '2026-01-02T00:00:00.000Z' },
      { id: 'c6', title: 'C', updatedAt: '2026-01-03T00:00:00.000Z' },
    ];
    state.activeSessionId = 'a6';

    // 先制造一条已失效的 MRU 记录，再确认打开浮层时会顺手裁剪并写回
    document.dispatchEvent(new CustomEvent('session-switched', { detail: { sessionId: 'ghost' } }));
    storageWrites.length = 0;

    pressSwitch();
    const overlay = document.querySelector('.session-switcher-overlay');
    const order = Array.from(overlay.querySelectorAll('.session-switcher-item'))
      .map(el => el.dataset.sessionId);
    keydown({ key: 'Escape' });

    expect(order).toEqual(['a6', 'c6', 'b6']);
    const persisted = [...storageWrites].reverse()
      .find(w => Array.isArray(w['aiHelper.sessionSwitcherMru']));
    expect(persisted['aiHelper.sessionSwitcherMru']).not.toContain('ghost');
  });

  test('仅一个会话也能打开浮层，点击顶部“新建会话”创建并关闭浮层', async () => {
    state.sessions = [{ id: 'only1', title: '唯一会话' }];
    state.activeSessionId = 'only1';

    const down = pressSwitch();
    expect(down.defaultPrevented).toBe(true);
    const overlay = document.querySelector('.session-switcher-overlay');
    expect(overlay.classList.contains('show')).toBe(true);
    expect(overlay.querySelector('.session-switcher-counter').textContent).toBe('1 / 1');

    const newBtn = overlay.querySelector('.session-switcher-new');
    expect(newBtn).toBeTruthy();
    newBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await Promise.resolve();
    expect(newSessionCalls).toEqual([true]);
    expect(overlay.classList.contains('show')).toBe(false);
    // 新建后不应触发会话切换
    expect(switchCalls).toEqual([]);
  });

  test('鼠标悬停不改变键盘选中起点，单击直接切换到所点项', async () => {
    state.sessions = [
      { id: 'a5', title: 'A' },
      { id: 'b5', title: 'B' },
      { id: 'c5', title: 'C' },
    ];
    state.activeSessionId = 'a5';

    pressSwitch();
    const overlay = document.querySelector('.session-switcher-overlay');
    const items = overlay.querySelectorAll('.session-switcher-item');

    // 悬停其它项后，键盘选中项与计数保持不变
    items[2].dispatchEvent(new MouseEvent('mouseenter'));
    expect(overlay.querySelector('.session-switcher-item.selected').dataset.sessionId).toBe('b5');
    expect(overlay.querySelector('.session-switcher-counter').textContent).toBe('2 / 3');

    // 单击直接切换被点击的项（即使它不是当前键盘选中项）
    items[2].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await Promise.resolve();
    expect(switchCalls).toEqual(['c5']);
    expect(overlay.classList.contains('show')).toBe(false);
  });
});
