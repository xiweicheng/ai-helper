// agent/test/unit/project-commit-prompt.unit.test.js
// 项目级提交信息规则（.ai-helper/commit-message.md）：读写、清除、异常内容与路径安全
// 运行：node --test agent/test/unit/project-commit-prompt.unit.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getProjectPaths, readCommitPrompt, MAX_COMMIT_PROMPT_CHARS } from '../../src/project/loader.js';
import { saveCommitPrompt, clearCommitPrompt } from '../../src/project/writer.js';

function withWorkdir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'ai-helper-commit-prompt-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('saveCommitPrompt 写入 .ai-helper/commit-message.md 并补 project.json', () => {
  withWorkdir((dir) => {
    const result = saveCommitPrompt({ workdir: dir, content: '使用 Conventional Commits' });
    assert.equal(result.success, true);
    const paths = getProjectPaths(dir);
    assert.equal(existsSync(paths.commitPromptFile), true);
    assert.equal(readFileSync(paths.commitPromptFile, 'utf-8'), '使用 Conventional Commits\n');
    assert.equal(existsSync(paths.projectFile), true);

    const read = readCommitPrompt(paths);
    assert.deepEqual(read, { exists: true, content: '使用 Conventional Commits', truncated: false });
  });
});

test('saveCommitPrompt 拒绝空内容与超长内容', () => {
  withWorkdir((dir) => {
    assert.equal(saveCommitPrompt({ workdir: dir, content: '   ' }).error, 'emptyContent');
    const tooLong = 'a'.repeat(MAX_COMMIT_PROMPT_CHARS + 1);
    assert.equal(saveCommitPrompt({ workdir: dir, content: tooLong }).error, 'commitPromptTooLarge');
  });
});

test('clearCommitPrompt 删除文件，重复清除也算成功', () => {
  withWorkdir((dir) => {
    saveCommitPrompt({ workdir: dir, content: '规则' });
    const paths = getProjectPaths(dir);
    assert.equal(clearCommitPrompt(dir).success, true);
    assert.equal(existsSync(paths.commitPromptFile), false);
    assert.equal(readCommitPrompt(paths).exists, false);
    assert.equal(clearCommitPrompt(dir).success, true);
  });
});

test('commit-message.md 是软链接时读写都被拒绝', () => {
  withWorkdir((dir) => {
    const paths = getProjectPaths(dir);
    mkdirSync(paths.dir, { recursive: true });
    const outside = join(dir, 'outside.md');
    writeFileSync(outside, '外部内容');
    symlinkSync(outside, paths.commitPromptFile);

    assert.equal(readCommitPrompt(paths).exists, false);
    assert.equal(saveCommitPrompt({ workdir: dir, content: '规则' }).error, 'symlinkNotAllowed');
    assert.equal(clearCommitPrompt(dir).error, 'symlinkNotAllowed');
  });
});
