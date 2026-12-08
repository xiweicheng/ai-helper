import { describe, test, expect } from 'vitest';
import { readFileSync } from 'fs';
import { mkdtemp, mkdir, writeFile, rm } from 'fs/promises';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { searchFiles } from '../../agent/src/search.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const code = readFileSync(join(ROOT, 'src/side_panel/workspace-panel.js'), 'utf-8')
  .split('\n')
  .filter((line) => !line.trim().startsWith('//') && !line.trim().startsWith('*') && !line.trim().startsWith('/*'))
  .join('\n');

function bodyOf(signature) {
  const start = code.indexOf(signature);
  if (start === -1) return '';
  let depth = 0;
  let began = false;
  for (let i = start; i < code.length; i++) {
    if (code[i] === '{') { depth += 1; began = true; }
    else if (code[i] === '}') {
      depth -= 1;
      if (began && depth === 0) return code.slice(start, i + 1);
    }
  }
  return code.slice(start);
}

describe('工作目录搜索范围切换', () => {
  test('搜索框提供范围按钮，默认递归搜索', () => {
    expect(code).toContain('id="workspaceSearchScopeBtn"');
    expect(code).toContain('let searchRecursive = true;');
  });

  test('加载并持久化用户选择的搜索范围', () => {
    const loadBody = bodyOf('function loadSearchPreferences(');
    const toggleBody = bodyOf('async function toggleSearchScope(');
    expect(loadBody).toContain("'workspaceSearchRecursive'");
    expect(loadBody).toContain('result.workspaceSearchRecursive !== false');
    expect(loadBody).toContain('updateSearchScopeButton()');
    expect(toggleBody).toContain('searchRecursive = !searchRecursive');
    expect(toggleBody).toContain('workspaceSearchRecursive: searchRecursive');
  });

  test('搜索中切换范围会立即重新搜索', () => {
    const toggleBody = bodyOf('async function toggleSearchScope(');
    expect(toggleBody).toMatch(/if\s*\(searchQuery\)\s*await performSearch\(\)/);
    expect(code).toMatch(/getElementById\('workspaceSearchScopeBtn'\)\.addEventListener\('click',\s*toggleSearchScope\)/);
  });

  test('执行搜索时捕获路径、关键词和范围，切换目录和刷新沿用当前范围', () => {
    expect(bodyOf('async function performSearch('))
      .toContain('searchFilesRemote(path, query, 200, recursive)');
    expect(bodyOf('async function navigateToPath('))
      .toContain('searchFilesRemote(path, searchQuery, 200, searchRecursive)');
    expect(bodyOf('async function refreshCurrent('))
      .toContain('searchFilesRemote(currentPath, searchQuery, 200, searchRecursive)');
  });

  test('旧搜索响应不能覆盖新范围，清空搜索会使在途请求失效', () => {
    const searchBody = bodyOf('async function performSearch(');
    expect(searchBody).toContain('const requestId = ++searchRequestId;');
    expect(searchBody).toMatch(/requestId\s*!==\s*searchRequestId/);
    expect(searchBody).toContain('const recursive = searchRecursive;');
    expect(bodyOf('async function clearSearch(')).toContain('searchRequestId += 1;');
  });

  test('Node.js 回退的仅当前目录搜索不读取子目录内容', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ai-helper-search-scope-'));
    try {
      await writeFile(join(root, 'root-target.txt'), 'root');
      await mkdir(join(root, 'target-dir'));
      await mkdir(join(root, 'nested'));
      await writeFile(join(root, 'nested', 'nested-target.txt'), 'nested');

      const result = await searchFiles(root, '*target*', false, 200, undefined, { workdir: root });
      expect(result.success).toBe(true);
      expect(result.engine).toBe('nodejs');
      expect(result.results.map(item => item.name).sort()).toEqual(['root-target.txt', 'target-dir']);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
