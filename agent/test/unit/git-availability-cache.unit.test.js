// agent/test/unit/git-availability-cache.unit.test.js
// 验证 Git 可用性缓存策略：失败仅短缓存（可自愈），成功长缓存，resetGitAvailability 可强制重探。
// 运行：node --test --experimental-test-module-mocks agent/test/unit/git-availability-cache.unit.test.js
// （Node 24 的 mock.module 仍在实验性标志之后）
import { test, describe, mock } from 'node:test';
import assert from 'node:assert/strict';
import * as realFs from 'node:fs';

// 可在测试间切换的 spawn 结果：{ code, stdout }
let currentOutcome = { code: 1, stdout: '' };
const spawnCalls = [];

function makeFakeChild(outcome) {
  return {
    on(event, cb) {
      if (event === 'close') setTimeout(() => cb(outcome.code), 0);
      return this;
    },
    kill() {},
    stdout: {
      on(event, cb) {
        if (event === 'data' && outcome.stdout) {
          setTimeout(() => cb(Buffer.from(outcome.stdout)), 0);
        }
      },
    },
    stderr: { on() {} },
  };
}

const fakeSpawn = (...args) => {
  spawnCalls.push(args);
  return makeFakeChild(currentOutcome);
};

// 拦截 git.js 对 child_process / fs 的依赖：spawn 走 fake，existsSync 恒 false
// （这样候选列表只剩 PATH 里的 'git'，便于断言调用次数）
mock.module('node:child_process', { namedExports: { spawn: fakeSpawn } });
mock.module('node:fs', { namedExports: { ...realFs, existsSync: () => false } });

const { isGitAvailable, resetGitAvailability } = await import('../../src/git.js');

describe('git 可用性缓存', () => {
  test('失败结果仅短缓存：连续两次调用只 spawn 一次', async () => {
    spawnCalls.length = 0;
    currentOutcome = { code: 1, stdout: '' };

    const first = await isGitAvailable();
    assert.equal(first, false);
    assert.equal(spawnCalls.length, 1);

    // 紧接着第二次：命中失败缓存（3s TTL），不应再次 spawn
    const second = await isGitAvailable();
    assert.equal(second, false);
    assert.equal(spawnCalls.length, 1);
  });

  test('resetGitAvailability 清缓存后重探，检测成功则返回 true', async () => {
    spawnCalls.length = 0;
    resetGitAvailability();

    // 模拟「误判后已修复」：这次 git --version 成功
    currentOutcome = { code: 0, stdout: 'git version 2.43.0\n' };
    const result = await isGitAvailable();
    assert.equal(result, true);
    assert.equal(spawnCalls.length, 1);
    assert.equal(spawnCalls[0][1][0], '--version');
  });

  test('成功结果长缓存：重探后连续调用不再 spawn', async () => {
    const before = spawnCalls.length;
    const again = await isGitAvailable();
    assert.equal(again, true);
    // 命中成功缓存，没有新的 spawn
    assert.equal(spawnCalls.length, before);
  });
});
