// agent/test/unit/git-init.unit.test.js
// 验证「一键初始化仓库」的 Agent 端行为：空目录建 .git、已在仓库内时拒绝、目录不存在时报错、
// rev-parse 因其它原因失败（超时/归属校验/.git 损坏）时不上手初始化。
// 运行：node --test agent/test/unit/git-init.unit.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { initRepo } from '../../src/git.js';

const gitReady = spawnSync('git', ['--version']).status === 0;
const skip = gitReady ? false : '本机未安装 git';

test('initRepo 在普通目录创建 .git 并返回该目录', { skip }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-helper-init-'));
  try {
    const result = await initRepo(dir);
    assert.equal(result.ok, true);
    assert.equal(result.root, dir);
    assert.equal(existsSync(join(dir, '.git')), true);

    // 重复初始化应被拒绝：已经在该仓库内，不能造出嵌套仓库
    const again = await initRepo(dir);
    assert.equal(again.ok, false);
    assert.equal(again.code, 'already_repo');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('initRepo 对不存在的目录返回 missing_dir', async () => {
  const result = await initRepo(join(tmpdir(), 'ai-helper-init-not-exists-123456'));
  assert.equal(result.ok, false);
  assert.equal(result.code, 'missing_dir');
});

test('initRepo 在 rev-parse 因非「不是仓库」原因失败时不上手初始化', { skip }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-helper-init-broken-'));
  try {
    // .git 是内容非法的 gitfile：rev-parse 报 invalid gitfile format，
    // 不能当成「目录不在仓库内」而继续 git init
    writeFileSync(join(dir, '.git'), 'garbage\n');
    const result = await initRepo(dir);
    assert.equal(result.ok, false);
    assert.equal(result.code, 'probe_failed');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
