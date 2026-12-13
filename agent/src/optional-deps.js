// agent/src/optional-deps.js - 可选依赖（RAG 知识库 / ASR 语音输入 / 终端 PTY）的隔离安装目录与加载入口
//
// 为什么需要隔离（2026-12）：
//   RAG/ASR 依赖原先以 `npm install --no-save` 装在代理包自身的 node_modules 里。升级执行
//   `npm install -g ai-helper-agent@x` 时，npm 会重算包目录的依赖树，把不在本次清单里的
//   顶层包当作 extraneous 删除 —— 每次升级都会清空这两组可选依赖，用户只能重新下载
//   200-300MB，网络不通/安装失败还会把服务带坏。
//
//   现在改为独立根目录（默认 ~/.ai-helper-agent/deps/<component>）：
//     rag/       ← package.json（ragDependencies 清单 + overrides）+ node_modules
//     asr/       ← package.json（asrDependencies 清单）+ node_modules
//     terminal/  ← package.json（terminalDependencies 清单）+ node_modules
//   代理包升级只替换全局包目录，不会触碰这里；每个目录有自己的清单，npm install 只在该
//   目录内增量执行，已装依赖不会被重复下载或删除。各组件互不共用目录，也不再互相清理。
//
// 加载约定：所有可选依赖都经 resolveOptional / loadOptionalSync / importOptional 加载。
// 独立目录尚未安装时（开发环境、迁移前的旧安装位置）回落到包自身 node_modules，
// 保证旧安装仍可继续使用；升级清理后自然回落到隔离目录。

import { createRequire } from 'module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { homedir } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

// 测试/诊断可覆盖隔离根目录（与 RAG_ROOT 的 AI_HELPER_RAG_ROOT 同一思路）
export const OPTIONAL_DEPS_ROOT_ENV = 'AI_HELPER_OPTIONAL_DEPS_ROOT';

// 代理包根目录（本文件位于 <agent>/src/）
const AGENT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// 包自身 node_modules（回落用）
const LOCAL_REQUIRE = createRequire(import.meta.url);

/**
 * 可选依赖隔离根目录
 * @returns {string}
 */
export function getOptionalDepsRoot() {
  const override = String(process.env[OPTIONAL_DEPS_ROOT_ENV] || '').trim();
  return override || join(homedir(), '.ai-helper-agent', 'deps');
}

/**
 * 单个组件的依赖目录（'rag' | 'asr' | 'terminal'）
 * @param {'rag'|'asr'|'terminal'} component
 * @returns {string}
 */
export function getComponentDepsDir(component) {
  return join(getOptionalDepsRoot(), component);
}

/**
 * 单个组件的清单文件路径（也是安装根项目的 package.json）
 * @param {'rag'|'asr'|'terminal'} component
 * @returns {string}
 */
export function getComponentManifestPath(component) {
  return join(getComponentDepsDir(component), 'package.json');
}

/**
 * 读取代理包自身 package.json（读取失败返回 null）
 * @returns {object|null}
 */
function readAgentPackageJson() {
  try {
    return JSON.parse(readFileSync(join(AGENT_ROOT, 'package.json'), 'utf-8'));
  } catch {
    return null;
  }
}

/**
 * 组件清单字段名
 * @param {'rag'|'asr'|'terminal'} component
 * @returns {'ragDependencies'|'asrDependencies'|'terminalDependencies'}
 */
function dependencyField(component) {
  if (component === 'asr') return 'asrDependencies';
  if (component === 'terminal') return 'terminalDependencies';
  return 'ragDependencies';
}

/**
 * 读取组件依赖清单（单一事实来源：包自身 package.json 的 ragDependencies / asrDependencies / terminalDependencies）
 * @param {'rag'|'asr'|'terminal'} component
 * @returns {Array<[string, string]>} [name, spec] 二元组
 */
export function getComponentSpecs(component) {
  const pkg = readAgentPackageJson();
  const field = dependencyField(component);
  const deps = pkg && typeof pkg[field] === 'object' && pkg[field] !== null ? pkg[field] : {};
  return Object.entries(deps).filter(([name, spec]) => name && typeof spec === 'string' && spec.trim());
}

/**
 * 写入组件安装目录的 package.json（安装根项目）
 *
 * 该清单让 npm 把目录当作独立根项目：overrides 生效（onnxruntime-node 钉版本只在
 * 根项目 package.json 里有效），且后续 npm install 以清单为准做增量，不会把已装依赖
 * 当 extraneous 删除。内容未变化时跳过写入（避免无谓的 mtime 变化）。
 * @param {'rag'|'asr'} component
 * @returns {object} 写入的清单
 */
export function writeComponentManifest(component) {
  const field = dependencyField(component);
  const entries = getComponentSpecs(component);
  if (entries.length === 0) {
    // 包损坏/被裁剪：拒绝安装（无清单的 npm install 会按依赖树重算目录，不可接受）
    throw new Error(`${field} missing in package.json`);
  }

  const manifest = {
    name: `ai-helper-agent-${component}-deps`,
    version: '1.0.0',
    private: true,
    description: `Optional ${component.toUpperCase()} dependencies for ai-helper-agent (isolated from npm -g upgrades)`,
    dependencies: Object.fromEntries(entries),
  };
  // overrides 只对根项目生效：RAG 依赖的 onnxruntime-node 版本必须钉住
  const agentPkg = readAgentPackageJson();
  if (component === 'rag' && agentPkg && typeof agentPkg.overrides === 'object' && agentPkg.overrides !== null) {
    manifest.overrides = agentPkg.overrides;
  }

  const dir = getComponentDepsDir(component);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'package.json');
  const text = `${JSON.stringify(manifest, null, 2)}\n`;
  try {
    if (readFileSync(file, 'utf-8') === text) return manifest;
  } catch { /* 首次写入 */ }
  writeFileSync(file, text, 'utf-8');
  return manifest;
}

/**
 * 组件目录的 require（解析与加载基准 = 该目录的 package.json）
 * @param {'rag'|'asr'|'terminal'} component
 * @returns {NodeRequire}
 */
export function getComponentRequire(component) {
  return createRequire(getComponentManifestPath(component));
}

/**
 * 解析可选依赖的入口绝对路径
 *
 * 独立目录存在时它是**权威来源**：解析失败即失败（安装不完整 → 检测判不可用并引导重装），
 * 不再回落到其他位置，避免新旧两份依赖混用导致版本不一致。
 * 只有独立目录尚未创建时（开发环境 / 迁移前的旧安装位置）才回落到包自身 node_modules。
 * @param {'rag'|'asr'|'terminal'} component
 * @param {string} name
 * @returns {string}
 */
export function resolveOptional(component, name) {
  if (existsSync(getComponentDepsDir(component))) {
    return getComponentRequire(component).resolve(name);
  }
  return LOCAL_REQUIRE.resolve(name);
}

/**
 * 同步加载可选依赖（CJS 包：vectra / mammoth / pdf-parse / sherpa-onnx-node）
 * @param {'rag'|'asr'|'terminal'} component
 * @param {string} name
 * @returns {any}
 */
export function loadOptionalSync(component, name) {
  // 按绝对路径加载：包内部依赖仍从它自己所在的目录树解析
  return LOCAL_REQUIRE(resolveOptional(component, name));
}

/**
 * 异步加载可选依赖（支持 ESM 的包：cheerio / officeparser / @huggingface/transformers）
 * @param {'rag'|'asr'} component
 * @param {string} name
 * @returns {Promise<any>}
 */
export function importOptional(component, name) {
  return import(pathToFileURL(resolveOptional(component, name)).href);
}
