import { describe, test, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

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

  test('执行搜索、切换目录和刷新都沿用当前范围', () => {
    expect(bodyOf('async function performSearch('))
      .toContain('searchFilesRemote(currentPath, searchQuery, 200, searchRecursive)');
    expect(bodyOf('async function navigateToPath('))
      .toContain('searchFilesRemote(path, searchQuery, 200, searchRecursive)');
    expect(bodyOf('async function refreshCurrent('))
      .toContain('searchFilesRemote(currentPath, searchQuery, 200, searchRecursive)');
  });
});
