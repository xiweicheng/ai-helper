// project/writer.js - 项目级资产（.ai-helper）写入器
//
// 所有写操作都被限制在 <workdir>/.ai-helper 之内：
//   - 路径必须相对、逐段校验（拒绝 .. / 绝对路径 / 盘符）
//   - 先写临时文件再 rename，避免半截文件
//   - project.json 解析失败时拒绝写入开关状态（不覆盖用户手写内容）
import { mkdirSync, writeFileSync, renameSync, unlinkSync, rmSync, existsSync, statSync, lstatSync, cpSync } from 'fs';
import { join, resolve, sep, basename, dirname, extname } from 'path';
import { getProjectPaths, readProjectMeta, MAX_COMMIT_PROMPT_CHARS } from './loader.js';
import {
  buildProjectMeta,
  instructionsTemplate,
  ruleTemplate,
  commandTemplate,
  skillTemplate,
  INSTRUCTIONS_FILE_NAME,
  PROJECT_FILE_NAME,
  RULES_DIR_NAME,
  COMMANDS_DIR_NAME,
  SKILLS_DIR_NAME,
  COMMIT_PROMPT_FILE_NAME,
} from './templates.js';

// 单个资产内容上限：512KB（超出属于异常用法，避免把仓库塞进一个 md）
const MAX_CONTENT_CHARS = 512 * 1024;
const VALID_KINDS = new Set(['instructions', 'rule', 'command', 'skill']);

/**
 * 资产 slug 是否合法（用于落盘文件名 / 目录名）
 * @param {unknown} slug
 * @returns {boolean}
 */
export function isValidSlug(slug) {
  if (typeof slug !== 'string') return false;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(slug)) return false;
  return !slug.includes('..');
}

/**
 * 把相对路径解析到项目目录内，越界返回 null
 * @param {string} projectDir
 * @param {string} relPath
 * @returns {string|null}
 */
export function resolveInsideProject(projectDir, relPath) {
  if (typeof relPath !== 'string') return null;
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!normalized) return null;
  if (/^[A-Za-z]:/.test(normalized)) return null;
  const segments = normalized.split('/');
  if (segments.some(seg => !seg || seg === '.' || seg === '..')) return null;

  const base = resolve(projectDir);
  const abs = resolve(base, ...segments);
  if (abs === base) return null;
  if (!abs.startsWith(base + sep)) return null;
  return abs;
}

/**
 * 绝对路径 → 相对 .ai-helper 的 posix 路径
 * @param {string} projectDir
 * @param {string} absPath
 */
function toRelPath(projectDir, absPath) {
  return absPath.slice(resolve(projectDir).length + 1).replace(/\\/g, '/');
}

/**
 * 路径链路上是否存在符号链接（含项目目录本身）
 * 打开不可信仓库时，软链接可能把写入引到项目之外，所有写操作一律拒绝。
 * @param {string} projectDir
 * @param {string} absPath
 */
function hasSymlinkComponent(projectDir, absPath) {
  const base = resolve(projectDir);
  const target = resolve(absPath);
  if (target === base) {
    try {
      return lstatSync(base).isSymbolicLink();
    } catch {
      return false;
    }
  }
  if (!target.startsWith(base + sep)) return true;

  let current = base;
  const components = [base];
  for (const segment of target.slice(base.length + 1).split(sep)) {
    current = join(current, segment);
    components.push(current);
  }

  for (const item of components) {
    try {
      if (lstatSync(item).isSymbolicLink()) return true;
    } catch {
      // 组件不存在：后续组件也不会存在，停止检查
      return false;
    }
  }
  return false;
}

/**
 * 原子写文件
 * @param {string} filePath
 * @param {string} content
 */
function writeFileAtomic(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmpPath, content, 'utf-8');
  try {
    renameSync(tmpPath, filePath);
  } catch (err) {
    try { unlinkSync(tmpPath); } catch { /* 忽略清理失败 */ }
    throw err;
  }
}

/**
 * 写入 project.json（保持既有字段，只覆盖传入的部分）
 * @param {ReturnType<typeof getProjectPaths>} paths
 * @param {Object} meta
 */
function writeProjectMeta(paths, meta) {
  if (hasSymlinkComponent(paths.dir, paths.projectFile)) {
    throw new Error('symlinkNotAllowed');
  }
  writeFileAtomic(paths.projectFile, JSON.stringify(meta, null, 2) + '\n');
}

/**
 * 初始化项目目录（幂等，不覆盖已有文件）
 * @param {string} workdir
 * @param {{ lang?: 'zh'|'en' }} [options]
 */
export function initProject(workdir, options = {}) {
  const lang = options.lang === 'en' ? 'en' : 'zh';
  const paths = getProjectPaths(workdir);
  const created = [];
  const skipped = [];

  try {
    if (existsSync(paths.dir) && lstatSync(paths.dir).isSymbolicLink()) {
      return { success: false, error: 'symlinkNotAllowed' };
    }
    mkdirSync(paths.dir, { recursive: true });

    const writeIfMissing = (filePath, content, label) => {
      if (hasSymlinkComponent(paths.dir, filePath)) {
        skipped.push(label);
        return;
      }
      if (existsSync(filePath)) {
        skipped.push(label);
        return;
      }
      writeFileAtomic(filePath, content);
      created.push(label);
    };

    writeIfMissing(
      paths.projectFile,
      JSON.stringify(buildProjectMeta(basename(paths.root)), null, 2) + '\n',
      PROJECT_FILE_NAME
    );
    writeIfMissing(paths.instructionsFile, instructionsTemplate(lang), INSTRUCTIONS_FILE_NAME);
    writeIfMissing(join(paths.rulesDir, 'example.md'), ruleTemplate(lang, { slug: 'example' }), `${RULES_DIR_NAME}/example.md`);
    writeIfMissing(join(paths.commandsDir, 'example.md'), commandTemplate(lang, { slug: 'example' }), `${COMMANDS_DIR_NAME}/example.md`);
    writeIfMissing(
      join(paths.skillsDir, 'example', 'SKILL.md'),
      skillTemplate(lang, { slug: 'example' }),
      `${SKILLS_DIR_NAME}/example/SKILL.md`
    );

    return { success: true, dir: paths.dir, created, skipped };
  } catch (err) {
    return { success: false, error: 'writeFailed', message: err.message };
  }
}

/**
 * 新建 / 更新资产
 * @param {Object} payload
 * @param {string} payload.workdir
 * @param {'instructions'|'rule'|'command'|'skill'} payload.kind
 * @param {string} [payload.id] - 编辑时的原资产 id（用于重命名后清理旧文件）
 * @param {string} [payload.slug]
 * @param {string} payload.markdown
 */
export function saveAsset(payload) {
  const { workdir, kind, id, slug, markdown } = payload || {};

  if (!VALID_KINDS.has(kind)) return { success: false, error: 'invalidKind' };
  if (typeof markdown !== 'string' || !markdown.trim()) return { success: false, error: 'emptyContent' };
  if (markdown.length > MAX_CONTENT_CHARS) return { success: false, error: 'contentTooLarge' };

  const paths = getProjectPaths(workdir);

  // 目标相对路径
  let targetSlug = typeof slug === 'string' ? slug.trim() : '';
  if (!targetSlug && typeof id === 'string' && id) {
    targetSlug = kind === 'skill' ? basename(id) : basename(id, extname(id));
  }

  let targetPath = null;
  if (kind === 'instructions') {
    targetPath = paths.instructionsFile;
  } else {
    if (!isValidSlug(targetSlug)) return { success: false, error: 'invalidSlug' };
    if (kind === 'rule') targetPath = join(paths.rulesDir, `${targetSlug}.md`);
    else if (kind === 'command') targetPath = join(paths.commandsDir, `${targetSlug}.md`);
    else targetPath = join(paths.skillsDir, targetSlug, 'SKILL.md');
  }

  try {
    if (hasSymlinkComponent(paths.dir, targetPath)) {
      return { success: false, error: 'symlinkNotAllowed' };
    }
    mkdirSync(paths.dir, { recursive: true });
    // project.json 不存在时补一份默认元信息（用户绕过界面直接建目录也能被管理）
    if (!existsSync(paths.projectFile)) {
      writeProjectMeta(paths, buildProjectMeta(basename(paths.root)));
    }

    let oldPath = typeof id === 'string' && id ? resolveInsideProject(paths.dir, id) : null;
    // 只允许清理与当前 kind 同目录的旧资产，避免通过 id 误删其他类型的文件
    if (oldPath) {
      const expectedRoot = kind === 'instructions'
        ? resolve(paths.instructionsFile)
        : resolve(dirname(targetPath));
      if (resolve(oldPath) !== expectedRoot
        && !resolve(oldPath).startsWith(`${expectedRoot}${sep}`)) {
        oldPath = null;
      }
    }

    writeFileAtomic(targetPath, markdown);

    // 重命名：写入成功后再清理旧文件，避免写失败把内容删掉
    if (oldPath && resolve(oldPath) !== resolve(targetPath) && existsSync(oldPath)
      && !hasSymlinkComponent(paths.dir, oldPath)) {
      try {
        if (statSync(oldPath).isDirectory()) rmSync(oldPath, { recursive: true, force: true });
        else unlinkSync(oldPath);
        clearDisabledEntry(paths, id);
      } catch { /* 清理失败不影响保存结果 */ }
    }

    return {
      success: true,
      id: toRelPath(paths.dir, targetPath),
      path: targetPath,
      dirPath: kind === 'skill' ? dirname(targetPath) : undefined,
    };
  } catch (err) {
    return { success: false, error: 'writeFailed', message: err.message };
  }
}

/**
 * 删除资产（INSTRUCTIONS.md / project.json 不可删，只能编辑）
 * @param {{ workdir: string, id: string }} payload
 */
export function deleteAsset(payload) {
  const { workdir, id } = payload || {};
  const paths = getProjectPaths(workdir);
  if (id === PROJECT_FILE_NAME || id === INSTRUCTIONS_FILE_NAME) {
    return { success: false, error: 'protectedAsset' };
  }

  const target = resolveInsideProject(paths.dir, id);
  if (!target) return { success: false, error: 'invalidPath' };
  if (hasSymlinkComponent(paths.dir, target)) return { success: false, error: 'symlinkNotAllowed' };
  if (!existsSync(target)) return { success: false, error: 'notFound' };

  try {
    if (statSync(target).isDirectory()) rmSync(target, { recursive: true, force: true });
    else unlinkSync(target);
    clearDisabledEntry(paths, id);
    return { success: true, id };
  } catch (err) {
    return { success: false, error: 'deleteFailed', message: err.message };
  }
}

/**
 * 保存项目级提交信息生成规则（.ai-helper/commit-message.md，单文件单语言）
 * @param {{ workdir: string, content: string }} payload
 */
export function saveCommitPrompt(payload) {
  const { workdir, content } = payload || {};
  if (typeof content !== 'string' || !content.trim()) {
    return { success: false, error: 'emptyContent' };
  }
  if (content.length > MAX_COMMIT_PROMPT_CHARS) {
    return { success: false, error: 'commitPromptTooLarge' };
  }

  const paths = getProjectPaths(workdir);
  try {
    if (hasSymlinkComponent(paths.dir, paths.commitPromptFile)) {
      return { success: false, error: 'symlinkNotAllowed' };
    }
    mkdirSync(paths.dir, { recursive: true });
    // 与 saveAsset 保持一致：只有规则文件时也补一份 project.json，项目管理里才认得出这个目录
    if (!existsSync(paths.projectFile)) {
      writeProjectMeta(paths, buildProjectMeta(basename(paths.root)));
    }
    const body = content.endsWith('\n') ? content : `${content}\n`;
    writeFileAtomic(paths.commitPromptFile, body);
    return { success: true, file: COMMIT_PROMPT_FILE_NAME };
  } catch (err) {
    return { success: false, error: 'writeFailed', message: err.message };
  }
}

/**
 * 清除项目级提交信息生成规则（删除文件即恢复为跟随全局）
 * @param {string} workdir
 */
export function clearCommitPrompt(workdir) {
  const paths = getProjectPaths(workdir);
  try {
    if (hasSymlinkComponent(paths.dir, paths.commitPromptFile)) {
      return { success: false, error: 'symlinkNotAllowed' };
    }
    if (existsSync(paths.commitPromptFile)) unlinkSync(paths.commitPromptFile);
    return { success: true };
  } catch (err) {
    return { success: false, error: 'writeFailed', message: err.message };
  }
}

/**
 * 从 project.json.disabled 中移除某个条目（best-effort）
 * @param {ReturnType<typeof getProjectPaths>} paths
 * @param {string} id
 */
function clearDisabledEntry(paths, id) {
  try {
    const { meta, warnings, exists } = readProjectMeta(paths);
    if (!exists || warnings.includes(PROJECT_FILE_NAME)) return;
    if (!Array.isArray(meta.disabled) || !meta.disabled.includes(id)) return;
    meta.disabled = meta.disabled.filter(item => item !== id);
    writeProjectMeta(paths, meta);
  } catch { /* 状态清理失败不影响主操作 */ }
}

/**
 * 启用 / 停用资产（写入 project.json.disabled）
 * @param {{ workdir: string, id: string, enabled: boolean }} payload
 */
export function toggleAsset(payload) {
  const { workdir, id, enabled } = payload || {};
  const paths = getProjectPaths(workdir);
  if (id === PROJECT_FILE_NAME) return { success: false, error: 'protectedAsset' };
  const target = resolveInsideProject(paths.dir, id);
  if (!target) return { success: false, error: 'invalidPath' };
  if (!existsSync(target)) return { success: false, error: 'notFound' };
  if (hasSymlinkComponent(paths.dir, paths.projectFile)) {
    return { success: false, error: 'symlinkNotAllowed' };
  }

  const { meta, warnings } = readProjectMeta(paths);
  if (warnings.includes(PROJECT_FILE_NAME)) {
    // project.json 解析失败：拒绝写入，避免把用户手写内容覆盖成默认值
    return { success: false, error: 'metaInvalid' };
  }

  try {
    const disabled = new Set(Array.isArray(meta.disabled) ? meta.disabled : []);
    if (enabled) disabled.delete(id);
    else disabled.add(id);
    meta.disabled = [...disabled];
    writeProjectMeta(paths, meta);
    return { success: true, id, enabled: enabled !== false };
  } catch (err) {
    return { success: false, error: 'writeFailed', message: err.message };
  }
}

/**
 * 把全局技能目录复制为项目技能
 * @param {{ workdir: string, slug: string, sourceDir: string }} payload
 */
export function copySkillToProject(payload) {
  const { workdir, slug, sourceDir } = payload || {};
  if (!isValidSlug(slug)) return { success: false, error: 'invalidSlug' };
  if (typeof sourceDir !== 'string' || !sourceDir) return { success: false, error: 'notFound' };

  const paths = getProjectPaths(workdir);
  const destDir = join(paths.skillsDir, slug);
  if (!resolveInsideProject(paths.dir, `${SKILLS_DIR_NAME}/${slug}`)) {
    return { success: false, error: 'invalidPath' };
  }
  if (hasSymlinkComponent(paths.dir, destDir)) return { success: false, error: 'symlinkNotAllowed' };
  if (!existsSync(sourceDir)) return { success: false, error: 'notFound' };
  if (existsSync(destDir)) return { success: false, error: 'skillExists' };

  try {
    mkdirSync(paths.skillsDir, { recursive: true });
    cpSync(sourceDir, destDir, { recursive: true });
    return {
      success: true,
      id: `${SKILLS_DIR_NAME}/${slug}`,
      path: join(destDir, 'SKILL.md'),
    };
  } catch (err) {
    return { success: false, error: 'writeFailed', message: err.message };
  }
}

/**
 * 复制资产（技能会把整个目录连同 scripts/templates/assets/references 一起复制）
 * @param {Object} payload
 * @param {string} payload.workdir
 * @param {'rule'|'command'|'skill'} payload.kind
 * @param {string} payload.fromSlug - 来源资产 slug
 * @param {string} payload.toSlug - 新资产 slug
 * @param {string} payload.markdown - 复制件的 SKILL.md / md 内容（可能已被用户改过）
 */
export function duplicateAsset(payload) {
  const { workdir, kind, fromSlug, toSlug, markdown } = payload || {};
  if (!VALID_KINDS.has(kind) || kind === 'instructions') return { success: false, error: 'invalidKind' };
  if (!isValidSlug(fromSlug) || !isValidSlug(toSlug)) return { success: false, error: 'invalidSlug' };
  if (fromSlug === toSlug) return { success: false, error: 'slugExists' };
  if (typeof markdown !== 'string' || !markdown.trim()) return { success: false, error: 'emptyContent' };
  if (markdown.length > MAX_CONTENT_CHARS) return { success: false, error: 'contentTooLarge' };

  const paths = getProjectPaths(workdir);
  let fromPath;
  let toPath;
  if (kind === 'rule') {
    fromPath = join(paths.rulesDir, `${fromSlug}.md`);
    toPath = join(paths.rulesDir, `${toSlug}.md`);
  } else if (kind === 'command') {
    fromPath = join(paths.commandsDir, `${fromSlug}.md`);
    toPath = join(paths.commandsDir, `${toSlug}.md`);
  } else {
    fromPath = join(paths.skillsDir, fromSlug, 'SKILL.md');
    toPath = join(paths.skillsDir, toSlug, 'SKILL.md');
  }

  try {
    if (hasSymlinkComponent(paths.dir, fromPath) || hasSymlinkComponent(paths.dir, toPath)) {
      return { success: false, error: 'symlinkNotAllowed' };
    }
    if (!existsSync(fromPath)) return { success: false, error: 'notFound' };
    // 目标存在时直接拒绝，绝不覆盖用户已有资产。
    // 技能是目录资产：按目录判断，只看 SKILL.md 会漏掉「目录在、SKILL.md 被删」的残留目录，
    // 那样 cpSync 会合并进已有目录并覆盖同名脚本/资源。
    const targetTaken = kind === 'skill' ? existsSync(dirname(toPath)) : existsSync(toPath);
    if (targetTaken) return { success: false, error: 'slugExists' };

    if (!existsSync(paths.projectFile)) {
      writeProjectMeta(paths, buildProjectMeta(basename(paths.root)));
    }

    // 技能：先整目录复制（保留脚本/模板/资源），再用编辑器内容覆盖 SKILL.md
    if (kind === 'skill') cpSync(dirname(fromPath), dirname(toPath), { recursive: true });
    writeFileAtomic(toPath, markdown);

    return {
      success: true,
      id: toRelPath(paths.dir, toPath),
      path: toPath,
      dirPath: kind === 'skill' ? dirname(toPath) : undefined,
    };
  } catch (err) {
    return { success: false, error: 'writeFailed', message: err.message };
  }
}

/**
 * 新建资产时的模板内容
 * @param {'instructions'|'rule'|'command'|'skill'} kind
 * @param {string} slug
 * @param {'zh'|'en'} lang
 */
export function getTemplate(kind, slug, lang = 'zh') {
  switch (kind) {
    case 'instructions':
      return instructionsTemplate(lang);
    case 'rule':
      return ruleTemplate(lang, { slug });
    case 'command':
      return commandTemplate(lang, { slug });
    case 'skill':
      return skillTemplate(lang, { slug });
    default:
      return '';
  }
}
