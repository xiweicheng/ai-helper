// project/routes.js - 项目级资产 HTTP 路由
//
// 挂在认证之后：所有请求都带会话头，由 server.js 的 resolveRequestScope 解析出
// 本会话的有效 workdir，路由自身不接受前端传入的绝对路径（避免写错项目）。
import { basename, isAbsolute } from 'path';
import { statSync } from 'fs';
import { buildProjectContext, invalidateProjectCache } from './context.js';
import { getProjectPaths, readCommitPrompt } from './loader.js';
import {
  initProject,
  saveAsset,
  duplicateAsset,
  deleteAsset,
  toggleAsset,
  getTemplate,
  copySkillToProject,
  saveCommitPrompt,
  clearCommitPrompt,
  isValidSlug,
} from './writer.js';
import { getSkill } from '../skill/registry.js';
import { importMarkdownSkillFromZip } from '../skill/markdown-loader.js';

const PROJECT_API_PREFIX = '/api/project';

/**
 * 是否为项目资产接口
 * @param {string} pathname
 */
export function isProjectApiPath(pathname) {
  return pathname === PROJECT_API_PREFIX || pathname.startsWith(`${PROJECT_API_PREFIX}/`);
}

function ok(data) {
  return { status: 200, data: { success: true, ...data } };
}

function fail(status, t, code, extra = {}) {
  return {
    status,
    data: { success: false, code, error: t(`project.${code}`), ...extra },
  };
}

/**
 * 校验请求作用域中的工作目录
 * @param {Object} scope
 * @param {Function} t
 */
function resolveWorkdir(scope, t) {
  const workdir = scope?.workdir;
  if (!workdir || typeof workdir !== 'string' || !isAbsolute(workdir)) {
    return { error: fail(400, t, 'missingWorkdir') };
  }
  try {
    if (!statSync(workdir).isDirectory()) {
      return { error: fail(400, t, 'workdirNotDirectory') };
    }
  } catch {
    return { error: fail(400, t, 'workdirNotDirectory') };
  }
  return { workdir };
}

/**
 * 在上下文中查找单个资产
 * @param {ReturnType<typeof buildProjectContext>} context
 * @param {string} id
 */
function findAsset(context, id) {
  if (!id) return null;
  if (context.instructions && context.instructions.id === id) return context.instructions;
  return [...context.rules, ...context.commands, ...context.skills].find(item => item.id === id) || null;
}

/**
 * 处理项目资产请求
 * @param {{
 *   method: string, pathname: string, url: URL, body: Object|null,
 *   scope: Object, t: Function, lang: 'zh'|'en'
 * }} options
 * @returns {Promise<{status:number, data:Object}|null>} 非项目接口返回 null
 */
export async function handleProjectRequest({ method, pathname, url, body, scope, t, lang }) {
  if (!isProjectApiPath(pathname)) return null;

  const resolved = resolveWorkdir(scope, t);
  if (resolved.error) return resolved.error;
  const { workdir } = resolved;

  // ---------- GET ----------
  if (method === 'GET') {
    if (pathname === '/api/project/context') {
      const context = buildProjectContext(workdir);
      return ok({ ...context });
    }

    if (pathname === '/api/project/summary') {
      const context = buildProjectContext(workdir);
      return ok({
        exists: context.exists,
        root: context.root,
        dir: context.dir,
        counts: context.counts,
        warnings: context.warnings,
        budget: context.budget,
        meta: context.meta,
      });
    }

    if (pathname === '/api/project/assets') {
      const context = buildProjectContext(workdir);
      return ok({
        exists: context.exists,
        root: context.root,
        dir: context.dir,
        counts: context.counts,
        warnings: context.warnings,
        instructions: context.instructions,
        rules: context.rules,
        commands: context.commands,
        skills: context.skills,
      });
    }

    if (pathname === '/api/project/asset') {
      const id = url.searchParams.get('id');
      const context = buildProjectContext(workdir);
      const asset = findAsset(context, id);
      if (!asset) return fail(404, t, 'notFound');
      return ok({ asset });
    }

    if (pathname === '/api/project/commit-prompt') {
      const file = readCommitPrompt(getProjectPaths(workdir));
      return ok({ exists: file.exists, content: file.content, truncated: file.truncated });
    }

    if (pathname === '/api/project/template') {
      const kind = url.searchParams.get('kind') || 'rule';
      const slug = url.searchParams.get('slug') || 'example';
      if (!['instructions', 'rule', 'command', 'skill'].includes(kind)) {
        return fail(400, t, 'invalidKind');
      }
      return ok({
        kind,
        slug,
        markdown: getTemplate(kind, isValidSlug(slug) ? slug : 'example', lang),
      });
    }

    return fail(404, t, 'notFound');
  }

  // ---------- POST ----------
  if (method === 'POST') {
    if (pathname === '/api/project/init') {
      const result = initProject(workdir, { lang });
      if (!result.success) return fail(500, t, result.error || 'writeFailed', { message: result.message });
      invalidateProjectCache(workdir);
      return ok(result);
    }

    if (pathname === '/api/project/reload') {
      invalidateProjectCache(workdir);
      return ok({ dir: buildProjectContext(workdir).dir });
    }

    if (pathname === '/api/project/asset') {
      const result = saveAsset({
        workdir,
        kind: body?.kind,
        id: body?.id,
        slug: body?.slug,
        markdown: body?.markdown,
      });
      if (!result.success) {
        const status = result.error === 'notFound' ? 404
          : (result.error === 'writeFailed' ? 500 : 400);
        return fail(status, t, result.error || 'writeFailed', { message: result.message });
      }
      invalidateProjectCache(workdir);
      return ok(result);
    }

    if (pathname === '/api/project/commit-prompt') {
      const result = saveCommitPrompt({ workdir, content: body?.content });
      if (!result.success) {
        const status = result.error === 'writeFailed' ? 500 : 400;
        return fail(status, t, result.error || 'writeFailed', { message: result.message });
      }
      return ok(result);
    }

    if (pathname === '/api/project/asset/duplicate') {
      const result = duplicateAsset({
        workdir,
        kind: body?.kind,
        fromSlug: body?.fromSlug,
        toSlug: body?.toSlug,
        markdown: body?.markdown,
      });
      if (!result.success) {
        const status = result.error === 'notFound' ? 404
          : (result.error === 'slugExists' ? 409
            : (result.error === 'writeFailed' ? 500 : 400));
        return fail(status, t, result.error || 'writeFailed', { message: result.message });
      }
      invalidateProjectCache(workdir);
      return ok(result);
    }

    if (pathname === '/api/project/asset/toggle') {
      const result = toggleAsset({ workdir, id: body?.id, enabled: body?.enabled !== false });
      if (!result.success) {
        const status = result.error === 'metaInvalid' ? 409
          : (result.error === 'writeFailed' ? 500 : 400);
        return fail(status, t, result.error || 'toggleFailed');
      }
      invalidateProjectCache(workdir);
      return ok(result);
    }

    if (pathname === '/api/project/skill/copy-from-global') {
      const name = body?.name;
      if (!name) return fail(400, t, 'missingName');
      const found = getSkill(name);
      if (!found.success || !found.skill || found.skill.type !== 'agent' || !found.skill.dirPath) {
        return fail(404, t, 'globalSkillNotFound', { name });
      }
      const slug = basename(found.skill.dirPath);
      const result = copySkillToProject({
        workdir,
        slug: isValidSlug(slug) ? slug : found.skill.name,
        sourceDir: found.skill.dirPath,
      });
      if (!result.success) {
        const status = result.error === 'skillExists' ? 409
          : (result.error === 'writeFailed' ? 500 : 400);
        return fail(status, t, result.error || 'writeFailed', { message: result.message });
      }
      invalidateProjectCache(workdir);
      return ok(result);
    }

    if (pathname === '/api/project/skill/import-zip') {
      if (!body?.zipData) return fail(400, t, 'missingZipData');
      const skillsDir = getProjectPaths(workdir).skillsDir;
      const result = await importMarkdownSkillFromZip(
        skillsDir,
        Buffer.from(String(body.zipData), 'base64'),
        body.name,
        { overwrite: false }
      );
      if (!result.success) {
        if (result.code === 'skillExists') return fail(409, t, 'skillExists');
        return fail(400, t, 'zipImportFailed', { message: result.error || '' });
      }
      invalidateProjectCache(workdir);
      return ok({
        skill: {
          name: result.skill?.name || '',
          slug: result.skill?.name || '',
          description: result.skill?.description || '',
        },
      });
    }

    return fail(404, t, 'notFound');
  }

  // ---------- DELETE ----------
  if (method === 'DELETE') {
    if (pathname === '/api/project/commit-prompt') {
      const result = clearCommitPrompt(workdir);
      if (!result.success) {
        const status = result.error === 'writeFailed' ? 500 : 400;
        return fail(status, t, result.error || 'writeFailed', { message: result.message });
      }
      return ok(result);
    }

    if (pathname === '/api/project/asset') {
      const id = url.searchParams.get('id') || body?.id;
      const result = deleteAsset({ workdir, id });
      if (!result.success) {
        const status = result.error === 'notFound' ? 404
          : (result.error === 'deleteFailed' ? 500 : 400);
        return fail(status, t, result.error || 'deleteFailed', { message: result.message });
      }
      invalidateProjectCache(workdir);
      return ok(result);
    }
    return fail(404, t, 'notFound');
  }

  return fail(405, t, 'methodNotAllowed');
}
