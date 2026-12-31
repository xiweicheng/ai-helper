// @vitest-environment jsdom
/**
 * font-scale.js 单元测试：档位读写、持久化、跨页同步、非法值兜底
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

function mockStorage(initial = {}) {
  const data = { ...initial };
  const listeners = [];
  globalThis.chrome = {
    storage: {
      local: {
        get: vi.fn((keys, cb) => {
          const out = {};
          (Array.isArray(keys) ? keys : [keys]).forEach((k) => {
            if (k in data) out[k] = data[k];
          });
          if (cb) return cb(out);
          return Promise.resolve(out);
        }),
        set: vi.fn((obj, cb) => {
          Object.assign(data, obj);
          if (cb) cb();
          return Promise.resolve();
        })
      },
      onChanged: { addListener: (cb) => listeners.push(cb) }
    }
  };
  return { data, listeners };
}

describe('font-scale.js', () => {
  beforeEach(() => {
    vi.resetModules();
    document.documentElement.removeAttribute('style');
    document.documentElement.removeAttribute('data-font-scale');
  });

  it('默认 100% 并写入 --ui-font-scale=1', async () => {
    mockStorage({});
    const { initFontScale, getFontScale } = await import('../../src/shared/font-scale.js');
    await initFontScale();
    expect(getFontScale()).toBe(100);
    expect(document.documentElement.style.getPropertyValue('--ui-font-scale')).toBe('1');
    expect(document.documentElement.getAttribute('data-font-scale')).toBe('100');
  });

  it('setFontScale(120) 落盘 appFontScale 并立即应用', async () => {
    mockStorage({});
    const { initFontScale, setFontScale, getFontScale } = await import('../../src/shared/font-scale.js');
    await initFontScale();
    await setFontScale(120);
    expect(chrome.storage.local.set).toHaveBeenCalledWith({ appFontScale: 120 }, expect.any(Function));
    expect(getFontScale()).toBe(120);
    expect(document.documentElement.style.getPropertyValue('--ui-font-scale')).toBe('1.2');
  });

  it('支持缩小与放大，超出 80~150 自动夹紧，非法值保持默认', async () => {
    mockStorage({ appFontScale: 999 });
    const { initFontScale, getFontScale, setFontScale } = await import('../../src/shared/font-scale.js');
    await initFontScale();
    expect(getFontScale()).toBe(150);
    await setFontScale(60);
    expect(getFontScale()).toBe(80);
    expect(document.documentElement.style.getPropertyValue('--ui-font-scale')).toBe('0.8');
    await setFontScale(120);
    expect(getFontScale()).toBe(120);
    await setFontScale('abc');
    expect(getFontScale()).toBe(120);
  });

  it('storage.onChanged 跨页同步并通知订阅者', async () => {
    const s = mockStorage({});
    const { initFontScale, subscribeFontScale } = await import('../../src/shared/font-scale.js');
    await initFontScale();
    let seen = null;
    subscribeFontScale((v) => { seen = v; });
    s.listeners.forEach((cb) => cb({ appFontScale: { newValue: 130 } }, 'local'));
    expect(seen).toBe(130);
    expect(document.documentElement.style.getPropertyValue('--ui-font-scale')).toBe('1.3');
  });
});
