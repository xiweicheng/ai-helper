// @vitest-environment jsdom
// session-find：关闭时间戳显示后，隐藏的 .message-time 文本不应参与匹配与计数
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

let findMod;

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  Element.prototype.scrollIntoView = vi.fn();
  findMod = await import('../../src/side_panel/session-find.js');
});

afterEach(() => {
  try { findMod?.closeSessionFind?.(); } catch { /* ignore */ }
  vi.useRealTimers();
});

function runSearch(query) {
  findMod.openSessionFind();
  const input = document.getElementById('sessionFindInput');
  input.value = query;
  input.dispatchEvent(new Event('input'));
  vi.advanceTimersByTime(250);
}

describe('session-find 隐藏时间戳', () => {
  it('关闭时间戳显示时，隐藏的时间文本不产生匹配与计数', () => {
    document.body.innerHTML = `
      <div class="chat-container timestamps-hidden" id="chatContainer">
        <div class="message-wrapper">
          <div class="message user">
            <time class="message-time">12:34</time>
            <div class="message-body">hello world</div>
          </div>
        </div>
      </div>
    `;
    runSearch('12:34');
    expect(document.querySelectorAll('.session-find-match')).toHaveLength(0);
    expect(document.getElementById('sessionFindCount').textContent).toBe('无结果');
  });

  it('显示时间戳时，可见的时间文本仍可正常匹配', () => {
    document.body.innerHTML = `
      <div class="chat-container" id="chatContainer">
        <div class="message-wrapper">
          <div class="message user">
            <time class="message-time">12:34</time>
            <div class="message-body">hello world</div>
          </div>
        </div>
      </div>
    `;
    runSearch('12:34');
    expect(document.querySelectorAll('.session-find-match')).toHaveLength(1);
    expect(document.getElementById('sessionFindCount').textContent).toBe('1/1');
  });
});
