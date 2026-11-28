// Git 状态解析单测：porcelain v1 -z 的边界（空格路径、重命名、未跟踪、冲突）
import { describe, expect, it } from 'vitest';
import { classifyChange, getScopePrefix, normalizeScopedPath, parseBlamePorcelain, parseBranchOutput, parseGraphLogOutput, parseLogOutput, parsePorcelainZ, parseReflogOutput, parseRemoteBranchOutput, parseStashOutput, parseTagOutput, parseWorktreePorcelain } from '../../agent/src/git.js';

describe('parseGraphLogOutput', () => {
  it('保留提交前的拓扑连接线与图形前缀', () => {
    const output = [
      '* \x1faaa\x1f1111111\x1fAlice\x1f1700000000\x1fmerge\x1fHEAD -> main\x1e',
      '|\\\n| * \x1fbbb\x1f2222222\x1fBob\x1f1700000001\x1ffeat: x\x1f\x1e',
      '|/\n* \x1fccc\x1f3333333\x1fAlice\x1f1700000002\x1finit\x1f\x1e',
    ].join('');
    const commits = parseGraphLogOutput(output);
    expect(commits).toHaveLength(3);
    expect(commits[0]).toMatchObject({ hash: 'aaa', graph: '*', graphAbove: [] });
    expect(commits[1]).toMatchObject({ hash: 'bbb', graph: '| *', graphAbove: ['|\\'] });
    expect(commits[2]).toMatchObject({ hash: 'ccc', graph: '*', graphAbove: ['|/'] });
    expect(commits[0].author).toBe('Alice');
  });

  it('忽略不完整记录', () => {
    expect(parseGraphLogOutput('\x1fonly-prefix\x1e')).toEqual([]);
  });
});

describe('parseReflogOutput', () => {
  it('解析 hash、选择器与操作说明', () => {
    const output = 'abc1234\x1fabc1234\x1fHEAD@{0}\x1freset: moving to HEAD~1\n';
    expect(parseReflogOutput(output)).toEqual([{
      hash: 'abc1234', shortHash: 'abc1234', selector: 'HEAD@{0}', subject: 'reset: moving to HEAD~1',
    }]);
  });

  it('跳过空行', () => {
    expect(parseReflogOutput('\n')).toEqual([]);
  });
});

describe('parseWorktreePorcelain', () => {
  it('解析主工作区与链接工作区', () => {
    const output = [
      'worktree /repo',
      'HEAD abc123',
      'branch refs/heads/main',
      '',
      'worktree /tmp/wt feature',
      'HEAD def456',
      'detached',
      'locked',
      '',
    ].join('\n');
    const list = parseWorktreePorcelain(output);
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({
      path: '/repo', head: 'abc123', branch: 'main', main: true, detached: false,
    });
    expect(list[1]).toMatchObject({
      path: '/tmp/wt feature', head: 'def456', detached: true, locked: true, main: false,
    });
    expect(list[1].name).toBe('wt feature');
  });
});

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

describe('提交历史解析', () => {
  it('解析多条记录与装饰引用', () => {
    const output = 'h1\x1fs1\x1fAlice\x1f1700000000\x1ffeat: one\x1fHEAD -> main, origin/main\x1fp1 p2\x1fG\x1e\n'
      + 'h2\x1fs2\x1fBob\x1f1700000100\x1ffix: two\x1f\x1f\x1e\n';
    const commits = parseLogOutput(output);
    expect(commits).toHaveLength(2);
    expect(commits[0]).toMatchObject({
      hash: 'h1',
      shortHash: 's1',
      author: 'Alice',
      timestamp: 1700000000,
      subject: 'feat: one',
      refs: 'HEAD -> main, origin/main',
      parents: ['p1', 'p2'],
      signature: 'G',
    });
    expect(commits[1].refs).toBe('');
    expect(commits[1].parents).toEqual([]);
    expect(commits[1].signature).toBe('N');
  });

  it('空输出返回空列表', () => {
    expect(parseLogOutput('')).toEqual([]);
    expect(parseLogOutput(null)).toEqual([]);
  });
});

describe('分支列表解析', () => {
  it('解析分支名、上游、更新时间与最新提交信息', () => {
    const output = 'main\x1fd1c061e\x1forigin/main\x1f1700000000\x1fxiweicheng\x1ffix: 修复路径\n'
      + 'dev\x1fc9ccc84\x1f\x1f1700000100\x1fAlice\x1ffeat: 新功能\n';
    const branches = parseBranchOutput(output);
    expect(branches).toHaveLength(2);
    expect(branches[0]).toMatchObject({
      name: 'main',
      sha: 'd1c061e',
      upstream: 'origin/main',
      updatedAt: 1700000000,
      author: 'xiweicheng',
      subject: 'fix: 修复路径',
    });
    expect(branches[1].upstream).toBe('');
  });

  it('提交说明含制表符时仍能正确解析（0x1F 分隔）', () => {
    const branches = parseBranchOutput('dev\x1fabc1234\x1f\x1f1700000200\x1fBob\x1fchore:\tformat\n');
    expect(branches[0]).toMatchObject({ name: 'dev', author: 'Bob', subject: 'chore:\tformat' });
  });

  it('空输出返回空列表', () => {
    expect(parseBranchOutput('')).toEqual([]);
    expect(parseBranchOutput(null)).toEqual([]);
  });
});

describe('远程分支解析', () => {
  it('解析远程分支并过滤 origin/HEAD', () => {
    const output = 'origin/HEAD\x1fabc\x1f0\x1f\x1f\n'
      + 'origin/main\x1fd1c061e\x1f1700000000\x1fxiweicheng\x1ffix: 路径\n'
      + 'gitee/dev\x1fc9ccc84\x1f1700000100\x1fAlice\x1ffeat: 新功能\n';
    const remotes = parseRemoteBranchOutput(output);
    expect(remotes).toHaveLength(2);
    expect(remotes[0]).toMatchObject({
      name: 'origin/main',
      sha: 'd1c061e',
      author: 'xiweicheng',
      subject: 'fix: 路径',
    });
    expect(remotes.some(item => item.name.endsWith('/HEAD'))).toBe(false);
  });

  it('空输出返回空列表', () => {
    expect(parseRemoteBranchOutput('')).toEqual([]);
  });
});

describe('stash 列表解析', () => {
  it('解析 stash ref、时间与说明', () => {
    const output = 'stash@{0}\x1f1700000100\x1fWIP on main: 1234567 feat: x\n'
      + 'stash@{1}\x1f1700000000\x1fOn main: 手动暂存\n';
    expect(parseStashOutput(output)).toEqual([
      { ref: 'stash@{0}', timestamp: 1700000100, subject: 'WIP on main: 1234567 feat: x' },
      { ref: 'stash@{1}', timestamp: 1700000000, subject: 'On main: 手动暂存' },
    ]);
  });

  it('过滤非法 ref 与空输出', () => {
    expect(parseStashOutput('not-a-stash\x1f1700000000\x1fx\n')).toEqual([]);
    expect(parseStashOutput('')).toEqual([]);
    expect(parseStashOutput(null)).toEqual([]);
  });
});

describe('tag 列表解析', () => {
  it('解析标签名、时间与说明', () => {
    const output = 'v1.0.0\x1f1700000000\x1frelease\nv1.1.0\x1f1700000100\x1ffix\n';
    expect(parseTagOutput(output)).toEqual([
      { name: 'v1.0.0', timestamp: 1700000000, subject: 'release' },
      { name: 'v1.1.0', timestamp: 1700000100, subject: 'fix' },
    ]);
  });

  it('空输出返回空列表', () => {
    expect(parseTagOutput('')).toEqual([]);
    expect(parseTagOutput(null)).toEqual([]);
  });
});

describe('blame 输出解析', () => {
  it('按行解析哈希、作者、时间与内容', () => {
    const output = [
      'abc1234 1 1 2',
      'author Alice',
      'author-time 1700000000',
      'summary init',
      'filename a.txt',
      '\tline one',
      'def5678 2 2 1',
      'author Bob',
      'author-time 1700000100',
      'summary second',
      'filename a.txt',
      '\tline two',
    ].join('\n');
    expect(parseBlamePorcelain(output)).toEqual([
      { hash: 'abc1234', line: 1, author: 'Alice', timestamp: 1700000000, content: 'line one' },
      { hash: 'def5678', line: 2, author: 'Bob', timestamp: 1700000100, content: 'line two' },
    ]);
  });

  it('空行内容保留为空字符串', () => {
    const output = 'abc1234 1 1 1\nauthor Alice\nauthor-time 1700000000\n\t\n';
    const lines = parseBlamePorcelain(output);
    expect(lines).toHaveLength(1);
    expect(lines[0].content).toBe('');
  });
});
