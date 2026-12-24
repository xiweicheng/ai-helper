// project/context.js - 项目级资产缓存 + 系统提示词上下文构建
//
// 缓存策略：按 workdir 缓存一次完整解析结果，用「目录 + 关键文件 mtime/size」做签名。
// 用户手动改文件后下一次请求即失效，不需要重启代理，也不需要文件监听。
import { readdirSync, statSync } from 'fs';
import { join } from 'path';
import { t as translate } from '../i18n.js';
import { loadProjectAssets, getProjectPaths } from './loader.js';
import { PROJECT_DIR_NAME } from './templates.js';

// 当前模块语言（server.js 在请求入口处同步，与其它模块一致）
let currentLang = 'zh';

/**
 * 设置项目模块语言
 * @param {'zh'|'en'} lang
 */
export function setProjectLang(lang) {
  if (lang) currentLang = lang;
}

function tr(key, params) {
  return translate(currentLang, key, params);
}

/**
 * 资产相对路径 → 提示词中可直接读取的路径（相对工作目录）
 * @param {string} relPath
 */
function projectRef(relPath) {
  return `${PROJECT_DIR_NAME}/${relPath}`;
}

// workdir → { sig, value }
const assetsCache = new Map();
const MAX_CACHE_ENTRIES = 20;
// 规则/技能索引最多注入的条数（索引只用于指路，避免极端目录撑大提示词）
const MAX_INDEX_ITEMS = 40;

function fileSig(filePath) {
  try {
    const stat = statSync(filePath);
    return `${stat.mtimeMs}:${stat.size}`;
  } catch {
    return '-';
  }
}

/**
 * 计算项目目录签名（用于缓存失效判断）
 * @param {ReturnType<typeof getProjectPaths>} paths
 */
function computeSignature(paths) {
  const parts = [fileSig(paths.dir), fileSig(paths.projectFile), fileSig(paths.instructionsFile)];

  for (const dir of [paths.rulesDir, paths.commandsDir, paths.skillsDir]) {
    let entries = [];
    try {
      entries = readdirSync(dir).sort();
    } catch { /* 目录不存在视为空 */ }
    const inner = entries.map((name) => {
      const fullPath = join(dir, name);
      let sig = fileSig(fullPath);
      try {
        if (statSync(fullPath).isDirectory()) {
          sig += `|${fileSig(join(fullPath, 'SKILL.md'))}`;
        }
      } catch { /* 忽略不可访问的条目 */ }
      return `${name}=${sig}`;
    }).join(',');
    parts.push(`${dir}[${inner}]`);
  }

  return parts.join(';');
}

/**
 * 获取项目资产（带缓存）
 * @param {string} workdir
 */
export function getProjectAssets(workdir) {
  // 没有有效工作目录时不构造 .ai-helper 路径（join(null) 会抛错）
  if (!workdir || typeof workdir !== 'string') {
    const meta = { schema: 1, name: '', budget: { instructionsMaxChars: 6000, rulesMaxChars: 6000 }, disabled: [] };
    return {
      exists: false,
      root: '',
      dir: '',
      meta,
      metaExists: false,
      instructions: null,
      rules: [],
      commands: [],
      skills: [],
      warnings: [],
    };
  }
  const paths = getProjectPaths(workdir);
  const sig = computeSignature(paths);
  const hit = assetsCache.get(workdir);
  if (hit && hit.sig === sig) return hit.value;

  const value = loadProjectAssets(workdir);
  assetsCache.set(workdir, { sig, value });
  if (assetsCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = assetsCache.keys().next().value;
    if (oldestKey !== undefined) assetsCache.delete(oldestKey);
  }
  return value;
}

/**
 * 清空缓存
 * @param {string} [workdir] - 不传则清空全部
 */
export function invalidateProjectCache(workdir) {
  if (workdir) assetsCache.delete(workdir);
  else assetsCache.clear();
}

/**
 * 统计各类型资产数量
 * @param {ReturnType<typeof loadProjectAssets>} assets
 */
function buildCounts(assets) {
  const countEnabled = (list) => list.filter(item => item.enabled !== false).length;
  return {
    instructions: assets.instructions ? 1 : 0,
    rules: countEnabled(assets.rules),
    commands: countEnabled(assets.commands),
    skills: countEnabled(assets.skills),
    totalRules: assets.rules.length,
    totalCommands: assets.commands.length,
    totalSkills: assets.skills.length,
    disabled: (assets.meta?.disabled || []).length,
    warnings: assets.warnings.length,
  };
}

/**
 * 截断文本到预算内（尽量在行边界截断）
 * @param {string} text
 * @param {number} maxChars
 * @returns {{ text: string, truncated: boolean }}
 */
function clampText(text, maxChars) {
  if (!text) return { text: '', truncated: false };
  if (text.length <= maxChars) return { text, truncated: false };
  const sliced = text.slice(0, Math.max(0, maxChars));
  const lastBreak = sliced.lastIndexOf('\n');
  return {
    text: (lastBreak > maxChars * 0.6 ? sliced.slice(0, lastBreak) : sliced).trimEnd(),
    truncated: true,
  };
}

/**
 * 构建注入系统提示词的项目上下文
 * - 项目提示词：全文（受 budget.instructionsMaxChars 限制）
 * - 常驻规则（alwaysApply）：全文（受 budget.rulesMaxChars 限制）
 * - 带 globs 的规则 / 项目技能：只给索引，AI 需要时自行读取
 *
 * @param {string} workdir
 * @returns {{
 *   exists: boolean, root: string, dir: string, prompt: string,
 *   instructions: Object|null, rules: Object[], commands: Object[], skills: Object[],
 *   counts: Object, warnings: string[], budget: Object, meta: Object
 * }}
 */
export function buildProjectContext(workdir) {
  const assets = getProjectAssets(workdir);
  const budget = {
    instructionsMaxChars: assets.meta?.budget?.instructionsMaxChars || 6000,
    rulesMaxChars: assets.meta?.budget?.rulesMaxChars || 6000,
  };
  const counts = buildCounts(assets);

  const base = {
    exists: !!assets.exists,
    root: assets.root,
    dir: assets.dir,
    instructions: assets.instructions,
    rules: assets.rules,
    commands: assets.commands,
    skills: assets.skills,
    counts,
    warnings: assets.warnings,
    budget,
    meta: assets.meta,
  };

  if (!assets.exists) {
    return { ...base, prompt: '' };
  }

  const lines = [];
  let hasContent = false;

  if (assets.instructions?.content?.trim()) {
    const clamped = clampText(assets.instructions.content.trim(), budget.instructionsMaxChars);
    lines.push(tr('project.instructionsHeader'));
    lines.push(clamped.text);
    if (clamped.truncated) {
      lines.push(tr('project.truncated', { path: projectRef(assets.instructions.relPath) }));
    }
    lines.push('');
    hasContent = true;
  }

  const enabledRules = assets.rules.filter(rule => rule.enabled !== false);
  const alwaysRules = enabledRules.filter(rule => rule.alwaysApply && rule.body);
  const scopedRules = enabledRules.filter(rule => !rule.alwaysApply || !rule.body);

  if (alwaysRules.length > 0) {
    const alwaysLines = [];
    const overflow = [];
    let used = 0;
    for (const rule of alwaysRules) {
      const header = tr('project.ruleItemHeader', { name: rule.name });
      const remaining = Math.max(0, budget.rulesMaxChars - used);
      // 预留标题与换行，剩余空间太小就降级为索引行，避免把提示词预算吃穿
      const available = remaining - header.length - 2;
      if (available < 80) {
        overflow.push(rule);
        continue;
      }
      const clamped = clampText(rule.body, available);
      const truncatedNote = clamped.truncated
        ? `\n${tr('project.truncated', { path: projectRef(rule.relPath) })}`
        : '';
      const block = `${header}\n${clamped.text}${truncatedNote}\n`;
      alwaysLines.push(block);
      used += block.length;
    }
    if (alwaysLines.length > 0) {
      lines.push(tr('project.rulesAlwaysHeader'));
      lines.push(alwaysLines.join('\n').trimEnd());
      lines.push('');
      hasContent = true;
    }
    for (const rule of overflow) scopedRules.push(rule);
  }

  if (scopedRules.length > 0) {
    lines.push(tr('project.rulesIndexHeader'));
    // 索引只用于指路，限制条数避免极端情况下把提示词撑大
    for (const rule of scopedRules.slice(0, MAX_INDEX_ITEMS)) {
      if (rule.globs?.length > 0) {
        lines.push(tr('project.rulesIndexLineWithGlobs', {
          name: rule.name,
          description: rule.description || '',
          globs: rule.globs.join(', '),
          path: projectRef(rule.relPath),
        }));
      } else {
        lines.push(tr('project.rulesIndexLine', {
          name: rule.name,
          description: rule.description || '',
          path: projectRef(rule.relPath),
        }));
      }
    }
    lines.push('');
    hasContent = true;
  }

  const enabledSkills = assets.skills.filter(skill => skill.enabled !== false);
  if (enabledSkills.length > 0) {
    lines.push(tr('project.skillsHeader'));
    for (const skill of enabledSkills.slice(0, MAX_INDEX_ITEMS)) {
      lines.push(tr('project.skillLine', {
        name: skill.name,
        slug: skill.slug,
        description: skill.description || '',
      }));
    }
    lines.push('');
    hasContent = true;
  }

  if (!hasContent) {
    return { ...base, prompt: '' };
  }

  const prompt = `${tr('project.contextHeader', { dir: assets.dir })}\n${lines.join('\n').trimEnd()}`;
  return { ...base, prompt };
}

/**
 * 名称归一化（与全局技能注册表保持一致的模糊匹配语义）
 * @param {string} name
 */
function normalizeName(name) {
  return String(name || '').toLowerCase().replace(/[\s_]+/g, '-').trim();
}

/**
 * 在项目技能中查找（优先级：精确 name → 目录名 → 归一化匹配）
 * @param {string} workdir
 * @param {string} name
 */
export function findProjectSkill(workdir, name) {
  if (!name) return null;
  const assets = getProjectAssets(workdir);
  const skills = assets.skills || [];

  const exact = skills.find(skill => skill.name === name);
  if (exact) return exact;

  const byDir = skills.find(skill => skill.slug === name);
  if (byDir) return byDir;

  const target = normalizeName(name);
  if (!target) return null;
  return skills.find(skill => normalizeName(skill.name) === target || normalizeName(skill.slug) === target) || null;
}

/**
 * 项目技能的完整 Prompt（供 agent_skill 工具按需加载）
 * @param {string} workdir
 * @param {string} name
 * @returns {{ success: boolean, skill?: Object, prompt?: string, error?: string }|null}
 *   未命中项目技能时返回 null，交由调用方回落到全局技能
 */
export function getProjectSkillPrompt(workdir, name) {
  const skill = findProjectSkill(workdir, name);
  if (!skill) return null;

  const prompt = tr('skill.skillPromptWorkdir', {
    path: skill.dirPath,
    prompt: skill.content.trim(),
  });

  return {
    success: true,
    source: 'project',
    skill: {
      name: skill.name,
      description: skill.description,
      version: skill.version,
      resources: skill.resources?.map(item => ({ name: item.name, type: item.type, size: item.size })),
      dirPath: skill.dirPath,
    },
    prompt,
  };
}
