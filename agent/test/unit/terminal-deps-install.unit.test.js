// agent/test/unit/terminal-deps-install.unit.test.js
// 终端 PTY 依赖的隔离安装：清单来源、安装命令构建、隔离目录落盘
// 运行：node --test agent/test/unit/terminal-deps-install.unit.test.js
import { test, describe, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const AGENT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const pkg = JSON.parse(readFileSync(join(AGENT_ROOT, 'package.json'), 'utf-8'));

const {
  OPTIONAL_DEPS_ROOT_ENV,
  getComponentDepsDir,
  writeComponentManifest,
} = await import('../../src/optional-deps.js');
const {
  TERMINAL_INSTALL_PACKAGES,
  getTerminalInstallSpecs,
  buildTerminalInstallCommand,
} = await import('../../src/terminal/install.js');

let root;
let prevRoot;

before(() => {
  prevRoot = process.env[OPTIONAL_DEPS_ROOT_ENV];
});

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'terminal-deps-'));
  process.env[OPTIONAL_DEPS_ROOT_ENV] = root;
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

after(() => {
  if (prevRoot === undefined) delete process.env[OPTIONAL_DEPS_ROOT_ENV];
  else process.env[OPTIONAL_DEPS_ROOT_ENV] = prevRoot;
});

describe('终端依赖清单', () => {
  test('包名与安装 spec 来自 package.json 的 terminalDependencies', () => {
    assert.deepEqual(TERMINAL_INSTALL_PACKAGES, Object.keys(pkg.terminalDependencies));
    assert.ok(TERMINAL_INSTALL_PACKAGES.includes('@homebridge/node-pty-prebuilt-multiarch'));
    // spec 为 name@^version，供 npm install 显式携带
    for (const spec of getTerminalInstallSpecs()) {
      assert.match(spec, /@\^\d/);
    }
  });

  test('终端依赖不再写进 optionalDependencies（-g 安装不自动下载）', () => {
    assert.equal(pkg.optionalDependencies, undefined);
  });
});

describe('buildTerminalInstallCommand', () => {
  const specs = ['@homebridge/node-pty-prebuilt-multiarch@^0.15.0'];

  test('POSIX：shell:false，显式携带 spec，cwd 为隔离目录', () => {
    const cmd = buildTerminalInstallCommand({ isWin: false, specs, registry: 'https://registry.npmmirror.com', cwd: '/tmp/deps/terminal' });
    assert.equal(cmd.command, 'npm');
    assert.equal(cmd.shell, false);
    assert.deepEqual(cmd.args.slice(0, 4), ['install', '--no-save', '--no-audit', '--no-fund']);
    assert.ok(cmd.args.includes('--registry=https://registry.npmmirror.com'));
    assert.deepEqual(cmd.args.slice(-specs.length), specs);
    assert.equal(cmd.cwd, '/tmp/deps/terminal');
  });

  test('POSIX：未配置镜像时不带 --registry', () => {
    const cmd = buildTerminalInstallCommand({ isWin: false, specs, registry: null, cwd: '/tmp/deps/terminal' });
    assert.ok(!cmd.args.some((a) => a.startsWith('--registry=')));
  });

  test('Windows：优先用当前 Node 直执行 npm-cli.js（shell:false）', () => {
    // 造一个与 execPath 同级的 npm-cli.js
    const execDir = join(root, 'node');
    const cli = join(execDir, 'node_modules', 'npm', 'bin', 'npm-cli.js');
    mkdirSync(dirname(cli), { recursive: true });
    writeFileSync(cli, '', 'utf-8');

    const cmd = buildTerminalInstallCommand({ isWin: true, execPath: join(execDir, 'node.exe'), specs, registry: null, cwd: 'C:\\deps\\terminal' });
    assert.equal(cmd.command, join(execDir, 'node.exe'));
    assert.equal(cmd.shell, false);
    assert.equal(cmd.args[0], cli);
    assert.deepEqual(cmd.args.slice(-specs.length), specs);
  });

  test('Windows：探测不到 npm-cli 时降级 npm.cmd + shell，且 spec 带引号', () => {
    const cmd = buildTerminalInstallCommand({ isWin: true, execPath: join(root, 'nowhere', 'node.exe'), specs, registry: null, cwd: 'C:\\deps\\terminal' });
    assert.equal(cmd.command, 'npm.cmd');
    assert.equal(cmd.shell, true);
    assert.deepEqual(cmd.args.slice(-specs.length), specs.map((s) => `"${s}"`));
  });

  test('清单缺失时拒绝构建（避免无包名的 npm install 重算目录）', () => {
    assert.throws(() => buildTerminalInstallCommand({ specs: [] }), /terminalDependencies missing/);
  });
});

describe('隔离目录落盘', () => {
  test('清单写入 deps/terminal，依赖与 terminalDependencies 一致', () => {
    writeComponentManifest('terminal');
    const manifest = JSON.parse(readFileSync(join(getComponentDepsDir('terminal'), 'package.json'), 'utf-8'));
    assert.deepEqual(manifest.dependencies, pkg.terminalDependencies);
    assert.equal(manifest.private, true);
  });
});
