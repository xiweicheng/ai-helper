// project/loader.js - 项目级资产（.ai-helper）加载器
//
// 目录协议（全部为 Markdown + frontmatter，唯一配置文件是 project.json）：
//   <workdir>/.ai-helper/
//   ├── project.json      元信息 / 启用开关 / 注入预算
//   ├── INSTRUCTIONS.md   项目提示词（全文注入）
//   ├── rules/*.md        项目规则（alwaysApply 全文注入，其余只注入索引）
//   ├── commands/*.md     项目指令（斜杠调用，用户手动触发）
//   └── skills/<slug>/SKILL.md  项目技能（与全局技能同构）
//
// 设计约束：
//   - 只读解析，绝不修改用户文件；写入统一走 writer.js
//   - 单个文件解析失败只记录 warning，不影响其他资产（手改坏格式不能阻断会话）
import { readFileSync, readdirSync, existsSync, statSync, lstatSync } from 'fs';
import { join, basename, extname } from 'path';
import { parseFrontmatter, scanResources } from '../skill/markdown-loader.js';
import {
  PROJECT_DIR_NAME,
  PROJECT_FILE_NAME,
  INSTRUCTIONS_FILE_NAME,
  RULES_DIR_NAME,
  COMMANDS_DIR_NAME,
  SKILLS_DIR_NAME,
  COMMIT_PROMPT_FILE_NAME,
  DEFAULT_BUDGET,
} from './templates.js';

// 单文件读取上限：1MB（超出视为异常文件，仅记录 warning 并截断）
const MAX_FILE_BYTES = 1024 * 1024;
// 项目提交规则最大字符数：超过视为异常文件，截断后仍可读
export const MAX_COMMIT_PROMPT_CHARS = 20 * 1024;
// 单个分类最多加载的条目数，防止超大目录拖慢提示词构建
const MAX_ENTRIES = 200;

/**
 * 项目目录结构路径集合
 * @param {string} workdir
 */
export function getProjectPaths(workdir) {
  const dir = join(workdir, PROJECT_DIR_NAME);
  return {
    root: workdir,
    dir,
    projectFile: join(dir, PROJECT_FILE_NAME),
    instructionsFile: join(dir, INSTRUCTIONS_FILE_NAME),
    rulesDir: join(dir, RULES_DIR_NAME),
    commandsDir: join(dir, COMMANDS_DIR_NAME),
    skillsDir: join(dir, SKILLS_DIR_NAME),
    commitPromptFile: join(dir, COMMIT_PROMPT_FILE_NAME),
  };
}

/**
 * 是否为符号链接
 * 打开不可信仓库时，软链接可能指向项目外的文件；读取会把外部内容注入提示词，
 * 因此项目资产一律跳过符号链接。
 * @param {string} filePath
 */
function isSymlink(filePath) {
  try {
    return lstatSync(filePath).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * 读取文本文件（带大小保护）
 * @param {string} filePath
 * @returns {{ content: string, truncated: boolean, mtimeMs: number } | null}
 */
function readTextFile(filePath) {
  try {
    if (isSymlink(filePath)) return null;
    const stat = statSync(filePath);
    if (!stat.isFile()) return null;
    let content = readFileSync(filePath, 'utf-8');
    let truncated = false;
    if (content.length > MAX_FILE_BYTES) {
      content = content.slice(0, MAX_FILE_BYTES);
      truncated = true;
    }
    return { content, truncated, mtimeMs: stat.mtimeMs };
  } catch {
    return null;
  }
}

/**
 * 读取 project.json，任何异常都降级为默认值
 * @param {ReturnType<typeof getProjectPaths>} paths
 * @returns {{ meta: Object, warnings: string[], exists: boolean }}
 */
export function readProjectMeta(paths) {
  const warnings = [];
  const defaults = {
    schema: 1,
    name: basename(paths.root || '') || '',
    budget: { ...DEFAULT_BUDGET },
    disabled: [],
  };

  if (!existsSync(paths.projectFile)) {
    return { meta: defaults, warnings, exists: false };
  }
  if (isSymlink(paths.projectFile)) {
    // 软链接指向项目外时不予解析，按默认配置处理并给出告警
    warnings.push(PROJECT_FILE_NAME);
    return { meta: defaults, warnings, exists: true };
  }

  try {
    const parsed = JSON.parse(readFileSync(paths.projectFile, 'utf-8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      warnings.push('project.json');
      return { meta: defaults, warnings, exists: true };
    }
    // 逐字段归一：手写 JSON 常见的类型漂移不应让整份配置失效
    const meta = {
      ...defaults,
      ...parsed,
      schema: Number.isFinite(parsed.schema) ? parsed.schema : 1,
      name: typeof parsed.name === 'string' ? parsed.name : defaults.name,
      budget: {
        instructionsMaxChars: Number(parsed?.budget?.instructionsMaxChars) > 0
          ? Number(parsed.budget.instructionsMaxChars)
          : DEFAULT_BUDGET.instructionsMaxChars,
        rulesMaxChars: Number(parsed?.budget?.rulesMaxChars) > 0
          ? Number(parsed.budget.rulesMaxChars)
          : DEFAULT_BUDGET.rulesMaxChars,
      },
      disabled: Array.isArray(parsed.disabled)
        ? parsed.disabled.filter(item => typeof item === 'string')
        : [],
    };
    return { meta, warnings, exists: true };
  } catch {
    warnings.push('project.json');
    return { meta: defaults, warnings, exists: true };
  }
}

/**
 * 解析 frontmatter 中的字符串数组：支持 YAML 行式数组、内联 JSON 数组、逗号分隔
 * @param {unknown} value
 * @returns {string[]}
 */
export function parseStringList(value) {
  if (Array.isArray(value)) {
    return value.map(item => String(item).trim()).filter(Boolean);
  }
  if (typeof value !== 'string') return [];
  const raw = value.trim();
  if (!raw) return [];

  if (raw.startsWith('[') && raw.endsWith(']')) {
    const inner = raw.slice(1, -1).trim();
    if (!inner) return [];
    return inner
      .split(',')
      .map(item => item.trim().replace(/^["']|["']$/g, '').trim())
      .filter(Boolean);
  }

  return raw
    .split(',')
    .map(item => item.trim().replace(/^["']|["']$/g, '').trim())
    .filter(Boolean);
}

/**
 * 读取项目级提交信息生成规则（.ai-helper/commit-message.md）
 * 单文件单语言：存在即整份生效，不做语言区分；坏内容/软链接按不存在处理。
 * @param {ReturnType<typeof getProjectPaths>} paths
 * @returns {{ exists: boolean, content: string, truncated: boolean }}
 */
export function readCommitPrompt(paths) {
  if (!paths || !paths.commitPromptFile) {
    return { exists: false, content: '', truncated: false };
  }
  const file = readTextFile(paths.commitPromptFile);
  if (!file) return { exists: false, content: '', truncated: false };
  let content = file.content.trim();
  let truncated = file.truncated;
  if (content.length > MAX_COMMIT_PROMPT_CHARS) {
    content = content.slice(0, MAX_COMMIT_PROMPT_CHARS);
    truncated = true;
  }
  return { exists: !!content, content, truncated };
}

/**
 * 条目是否启用（project.json.disabled 优先于文件内 frontmatter.enabled）
 * @param {{ meta: Object }} ctx
 * @param {string} relPath
 * @param {unknown} frontmatterEnabled
 */
function isAssetEnabled(meta, relPath, frontmatterEnabled) {
  if (frontmatterEnabled === false || frontmatterEnabled === 'false') return false;
  return !(meta.disabled || []).includes(relPath);
}

/**
 * 列出目录中的 Markdown 文件（仅一层，忽略隐藏文件与超大目录）
 * @param {string} dirPath
 * @returns {string[]}
 */
function listMarkdownFiles(dirPath) {
  if (!existsSync(dirPath)) return [];
  try {
    const entries = readdirSync(dirPath).slice(0, MAX_ENTRIES);
    return entries
      .filter(name => !name.startsWith('.') && extname(name).toLowerCase() === '.md')
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

/**
 * 加载 rules / commands 目录中的 Markdown 资产
 */
function loadMarkdownAssets(paths, dirPath, kind, meta, warnings) {
  const assets = [];
  for (const fileName of listMarkdownFiles(dirPath)) {
    const filePath = join(dirPath, fileName);
    const relPath = `${kind === 'rule' ? RULES_DIR_NAME : COMMANDS_DIR_NAME}/${fileName}`;
    const read = readTextFile(filePath);
    if (!read) {
      warnings.push(relPath);
      continue;
    }
    const slug = basename(fileName, extname(fileName));
    let frontmatter = {};
    let body = read.content;
    try {
      const parsed = parseFrontmatter(read.content);
      frontmatter = parsed.frontmatter || {};
      body = parsed.body || '';
    } catch {
      warnings.push(relPath);
    }

    const asset = {
      id: relPath,
      kind,
      slug,
      relPath,
      path: filePath,
      name: typeof frontmatter.name === 'string' && frontmatter.name.trim()
        ? frontmatter.name.trim()
        : slug,
      description: typeof frontmatter.description === 'string' ? frontmatter.description.trim() : '',
      enabled: isAssetEnabled(meta, relPath, frontmatter.enabled),
      content: read.content,
      body: body.trim(),
      frontmatter,
      truncated: read.truncated,
      updatedAt: read.mtimeMs,
    };

    if (kind === 'rule') {
      asset.priority = Number.isFinite(Number(frontmatter.priority)) ? Number(frontmatter.priority) : 0;
      asset.alwaysApply = frontmatter.alwaysApply === true || frontmatter.alwaysApply === 'true';
      asset.globs = parseStringList(frontmatter.globs);
    } else {
      asset.argumentHint = typeof frontmatter['argument-hint'] === 'string'
        ? frontmatter['argument-hint']
        : (typeof frontmatter.argumentHint === 'string' ? frontmatter.argumentHint : '');
    }

    assets.push(asset);
  }
  return assets;
}

/**
 * 加载 skills 目录（每个子目录一个 SKILL.md）
 */
function loadSkills(paths, meta, warnings) {
  const skills = [];
  if (!existsSync(paths.skillsDir)) return skills;

  let entries = [];
  try {
    entries = readdirSync(paths.skillsDir).slice(0, MAX_ENTRIES);
  } catch {
    return skills;
  }

  for (const entry of entries) {
    if (entry.startsWith('.')) continue;
    const skillDir = join(paths.skillsDir, entry);
    if (isSymlink(skillDir)) {
      warnings.push(`${SKILLS_DIR_NAME}/${entry}`);
      continue;
    }
    let isDir = false;
    try {
      isDir = statSync(skillDir).isDirectory();
    } catch {
      continue;
    }
    if (!isDir) continue;

    const skillMdPath = join(skillDir, 'SKILL.md');
    const read = readTextFile(skillMdPath);
    if (!read) {
      warnings.push(`${SKILLS_DIR_NAME}/${entry}`);
      continue;
    }

    let frontmatter = {};
    let body = read.content;
    try {
      const parsed = parseFrontmatter(read.content);
      frontmatter = parsed.frontmatter || {};
      body = parsed.body || '';
    } catch {
      warnings.push(`${SKILLS_DIR_NAME}/${entry}`);
    }

    const relPath = `${SKILLS_DIR_NAME}/${entry}`;
    const name = typeof frontmatter.name === 'string' && frontmatter.name.trim()
      ? frontmatter.name.trim()
      : entry;

    skills.push({
      id: relPath,
      kind: 'skill',
      slug: entry,
      relPath,
      path: skillMdPath,
      dirPath: skillDir,
      name,
      description: typeof frontmatter.description === 'string' ? frontmatter.description.trim() : '',
      version: typeof frontmatter.version === 'string' ? frontmatter.version : '1.0',
      enabled: isAssetEnabled(meta, relPath, frontmatter.enabled),
      content: read.content,
      body: body.trim(),
      frontmatter,
      truncated: read.truncated,
      updatedAt: read.mtimeMs,
      resources: scanResources(skillDir).map(item => ({
        name: item.name,
        type: item.type,
        size: item.size,
        path: item.path,
      })),
    });
  }

  return skills;
}

/**
 * 加载项目全部资产（不做缓存；缓存见 context.js）
 * @param {string} workdir
 * @returns {{
 *   exists: boolean, root: string, dir: string, meta: Object, metaExists: boolean,
 *   instructions: Object|null, rules: Object[], commands: Object[], skills: Object[],
 *   warnings: string[]
 * }}
 */
export function loadProjectAssets(workdir) {
  const paths = getProjectPaths(workdir);
  const { meta, warnings, exists: metaExists } = readProjectMeta(paths);

  if (!existsSync(paths.dir)) {
    return {
      exists: false,
      root: workdir,
      dir: paths.dir,
      meta,
      metaExists: false,
      instructions: null,
      rules: [],
      commands: [],
      skills: [],
      warnings,
    };
  }

  let instructions = null;
  const readInstructions = readTextFile(paths.instructionsFile);
  if (readInstructions) {
    instructions = {
      id: INSTRUCTIONS_FILE_NAME,
      kind: 'instructions',
      relPath: INSTRUCTIONS_FILE_NAME,
      path: paths.instructionsFile,
      name: INSTRUCTIONS_FILE_NAME,
      description: '',
      enabled: true,
      content: readInstructions.content,
      body: readInstructions.content,
      truncated: readInstructions.truncated,
      updatedAt: readInstructions.mtimeMs,
    };
  }

  const rules = loadMarkdownAssets(paths, paths.rulesDir, 'rule', meta, warnings);
  // 常驻规则优先注入：priority 高的在前，同优先级按名称稳定排序
  rules.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    return a.name.localeCompare(b.name);
  });

  const commands = loadMarkdownAssets(paths, paths.commandsDir, 'command', meta, warnings);
  const skills = loadSkills(paths, meta, warnings);

  return {
    exists: true,
    root: workdir,
    dir: paths.dir,
    meta,
    metaExists,
    instructions,
    rules,
    commands,
    skills,
    warnings,
  };
}
