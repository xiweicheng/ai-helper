// 单测：可选依赖隔离目录与加载入口（optional-deps.js）
// 覆盖：目录推导、安装清单生成、独立目录优先、目录存在时不回落到包内 node_modules
import { test, describe, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const AGENT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const pkg = JSON.parse(readFileSync(join(AGENT_ROOT, 'package.json'), 'utf-8'));

const {
  OPTIONAL_DEPS_ROOT_ENV,
  getOptionalDepsRoot,
  getComponentDepsDir,
  writeComponentManifest,
  resolveOptional,
  loadOptionalSync,
  importOptional,
} = await import('../../src/optional-deps.js');

let root;
let prevRoot;

before(() => {
  prevRoot = process.env[OPTIONAL_DEPS_ROOT_ENV];
});

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'optional-deps-'));
  process.env[OPTIONAL_DEPS_ROOT_ENV] = root;
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

after(() => {
  if (prevRoot === undefined) delete process.env[OPTIONAL_DEPS_ROOT_ENV];
  else process.env[OPTIONAL_DEPS_ROOT_ENV] = prevRoot;
});

/** 在独立目录里造一个最小可加载的假包 */
function createFakePackage(component, name, code) {
  const dir = join(getComponentDepsDir(component), 'node_modules', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0', main: 'index.js' }));
  writeFileSync(join(dir, 'index.js'), code);
}

describe('隔离目录推导', () => {
  test('环境变量覆盖根目录，组件目录在其下一级', () => {
    assert.equal(getOptionalDepsRoot(), root);
    assert.equal(getComponentDepsDir('rag'), join(root, 'rag'));
    assert.equal(getComponentDepsDir('asr'), join(root, 'asr'));
    assert.equal(getComponentDepsDir('terminal'), join(root, 'terminal'));
  });
});

describe('安装清单生成（安装根项目 package.json）', () => {
  test('RAG：dependencies 来自 ragDependencies，并带上 overrides', () => {
    writeComponentManifest('rag');
    const manifest = JSON.parse(readFileSync(join(getComponentDepsDir('rag'), 'package.json'), 'utf-8'));
    assert.deepEqual(manifest.dependencies, pkg.ragDependencies);
    assert.deepEqual(manifest.overrides, pkg.overrides);
    assert.equal(manifest.private, true);
  });

  test('ASR：dependencies 来自 asrDependencies，不带 RAG 的 overrides', () => {
    writeComponentManifest('asr');
    const manifest = JSON.parse(readFileSync(join(getComponentDepsDir('asr'), 'package.json'), 'utf-8'));
    assert.deepEqual(manifest.dependencies, pkg.asrDependencies);
    assert.equal(manifest.overrides, undefined);
  });

  test('终端：dependencies 来自 terminalDependencies，不带 RAG 的 overrides', () => {
    writeComponentManifest('terminal');
    const manifest = JSON.parse(readFileSync(join(getComponentDepsDir('terminal'), 'package.json'), 'utf-8'));
    assert.deepEqual(manifest.dependencies, pkg.terminalDependencies);
    assert.equal(manifest.overrides, undefined);
  });

  test('内容未变化时不重写清单（避免无谓的 mtime 变化）', () => {
    const file = join(getComponentDepsDir('rag'), 'package.json');
    writeComponentManifest('rag');
    const first = readFileSync(file, 'utf-8');
    writeComponentManifest('rag');
    assert.equal(readFileSync(file, 'utf-8'), first);
  });
});

describe('依赖解析来源', () => {
  test('独立目录存在时优先使用它（同步/异步加载一致）', async () => {
    createFakePackage('rag', 'fake-opt', 'module.exports = { value: 42 };\n');
    const resolved = resolveOptional('rag', 'fake-opt');
    // macOS 上 /var 是 /private/var 的软链，按路径后缀断言来源目录
    assert.ok(resolved.endsWith(join('node_modules', 'fake-opt', 'index.js')), `实际: ${resolved}`);
    assert.ok(!resolved.startsWith(AGENT_ROOT), `不应来自代理包内 node_modules: ${resolved}`);
    assert.equal(loadOptionalSync('rag', 'fake-opt').value, 42);
    const asyncMod = await importOptional('rag', 'fake-opt');
    assert.equal((asyncMod.default ?? asyncMod).value, 42);
  });

  test('独立目录存在但包缺失：直接报错，不回落到包内 node_modules', (t) => {
    // 用包自身一定存在的依赖（ws）验证"不回退"；环境未安装时跳过
    let localPath = null;
    try {
      localPath = createRequire(join(AGENT_ROOT, 'package.json')).resolve('ws');
    } catch { /* 环境未安装 ws */ }
    if (!localPath) {
      t.skip('环境未安装 ws，无法构造"本地可解析但独立目录缺失"的场景');
      return;
    }
    mkdirSync(getComponentDepsDir('rag'), { recursive: true });
    assert.equal(existsSync(join(getComponentDepsDir('rag'), 'node_modules')), false);
    assert.throws(() => resolveOptional('rag', 'ws'), /Cannot find module/);
  });

  test('独立目录从未创建时回落到包内 node_modules（开发环境/迁移前）', (t) => {
    let localPath = null;
    try {
      localPath = createRequire(join(AGENT_ROOT, 'package.json')).resolve('ws');
    } catch { /* 环境未安装 ws */ }
    if (!localPath) {
      t.skip('环境未安装 ws，跳过回落分支验证');
      return;
    }
    assert.equal(resolveOptional('rag', 'ws'), localPath);
  });
});
