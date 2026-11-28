// Git 状态解析单测：porcelain v1 -z 的边界（空格路径、重命名、未跟踪、冲突）
import { describe, expect, it } from 'vitest';
import { classifyChange, getScopePrefix, normalizeScopedPath, parsePorcelainZ } from '../../agent/src/git.js';

describe('parsePorcelainZ', () => {
  it('解析普通状态与未跟踪文件', () => {
    const output = ' M src/a.js\0?? notes/new file.txt\0A  added.js\0';
    expect(parsePorcelainZ(output)).toEqual([
      { x: ' ', y: 'M', path: 'src/a.js' },
      { x: '?', y: '?', path: 'notes/new file.txt' },
      { x: 'A', y: ' ', path: 'added.js' },
    ]);
  });

  it('重命名条目把旧路径作为下一个 token', () => {
    const output = 'R  src/new.js\0src/old.js\0M  b.js\0';
    expect(parsePorcelainZ(output)).toEqual([
      { x: 'R', y: ' ', path: 'src/new.js', oldPath: 'src/old.js' },
      { x: 'M', y: ' ', path: 'b.js' },
    ]);
  });

  it('忽略空 token 与不完整条目', () => {
    expect(parsePorcelainZ('\0\0 M ok.js\0')).toEqual([
      { x: ' ', y: 'M', path: 'ok.js' },
    ]);
  });
});

describe('classifyChange', () => {
  it('标记未跟踪', () => {
    expect(classifyChange({ x: '?', y: '?' })).toMatchObject({
      kind: 'untracked', staged: false, unstaged: true, code: 'U',
    });
  });

  it('区分已暂存与未暂存', () => {
    expect(classifyChange({ x: 'M', y: ' ' })).toMatchObject({ staged: true, unstaged: false, code: 'M' });
    expect(classifyChange({ x: ' ', y: 'M' })).toMatchObject({ staged: false, unstaged: true, code: 'M' });
  });

  it('同时存在暂存与工作区改动时优先展示工作区状态', () => {
    expect(classifyChange({ x: 'M', y: 'D' })).toMatchObject({
      staged: true, unstaged: true, code: 'D',
    });
  });

  it('未合并状态归类为冲突', () => {
    expect(classifyChange({ x: 'U', y: 'U' })).toMatchObject({
      kind: 'conflicted', conflicted: true, code: '!',
    });
    expect(classifyChange({ x: 'A', y: 'A' }).kind).toBe('conflicted');
  });
});

describe('工作目录范围', () => {
  it('工作目录就是仓库根时前缀为空', () => {
    expect(getScopePrefix('/repo', '/repo')).toBe('');
  });

  it('工作目录是仓库子目录时得到相对前缀', () => {
    expect(getScopePrefix('/repo', '/repo/app')).toBe('app');
    expect(getScopePrefix('/repo', '/repo/packages/web')).toBe('packages/web');
  });

  it('只允许操作工作目录范围内的文件', () => {
    expect(normalizeScopedPath('/repo', 'app', 'app/a.js')).toEqual({ rel: 'app/a.js' });
    expect(normalizeScopedPath('/repo', 'app', 'app')).toEqual({ rel: 'app' });
    expect(normalizeScopedPath('/repo', 'app', 'other/a.js')).toEqual({ error: 'path_out_of_scope' });
    // 通过 ../ 逃出仓库也要拒绝
    expect(normalizeScopedPath('/repo', 'app', '../outside.js').error).toBeTruthy();
  });
});
