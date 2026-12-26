// agent/src/openapi/routes.js - 外部任务的两组 HTTP 端点
//
// 1) 公开接口 /open/v1/*：第三方用 API 密钥（Authorization: Bearer aih_live_...）调用，
//    不做 CORS（面向服务端调用），只暴露「提交 / 查询 / 撤销」三件事。
// 2) 插件接口 /api/ext/*：沿用配对 token 鉴权（server.js 已完成），
//    额外用 X-AIH-Identity 头声明安装身份，承载「拉任务 / 抢任务 / 写回结果 / 管理密钥」。

import { loadSettings } from './store.js';
import {
  verifyApiKey,
  resolveIdentityForRequest,
  createKey,
  listKeys,
  revokeKey,
} from './registry.js';
import {
  STATE,
  TERMINAL_STATES,
  createTask,
  readTask,
  listTasks,
  listExecutorTasks,
  beginTask,
  finishTask,
  rejectTask,
  cancelTask,
  appendProgress,
  countPendingByKey,
  findByIdempotency,
  submitterView,
  executorView,
} from './tasks.js';
import { validateCallbackUrl } from './callbacks.js';

const MAX_BODY_SIZE = 1024 * 1024; // 1MB：外部任务是「问题 + 元数据」，不需要更大

/**
 * 响应辅助：默认带扩展来源的 CORS；/open/* 不设 ACAO（面向服务端调用）
 */
function respond(res, status, data, { cors = true } = {}) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8' };
  if (cors) {
    headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization, X-AIH-Identity';
    headers['Access-Control-Allow-Methods'] = 'GET, POST, DELETE, OPTIONS';
    const origin = res.req?.headers?.origin;
    if (typeof origin === 'string' && origin.startsWith('chrome-extension://')) {
      headers['Access-Control-Allow-Origin'] = origin;
      headers['Vary'] = 'Origin';
    }
  }
  res.writeHead(status, headers);
  res.end(JSON.stringify(data));
}

/** 统一错误体：第三方按 code 分支，message 仅供人看 */
function fail(res, status, code, message, cors = true) {
  return respond(res, status, { error: { code, message: message || code } }, { cors });
}

/** 读取 JSON body（公开接口自行解析，认证区的 body 由 server.js 解析后传入） */
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const declared = parseInt(req.headers['content-length'] || '0', 10);
    if (declared > MAX_BODY_SIZE) {
      reject(Object.assign(new Error('body_too_large'), { code: 'body_too_large' }));
      return;
    }
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_SIZE) {
        reject(Object.assign(new Error('body_too_large'), { code: 'body_too_large' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf-8').trim();
      if (!raw) { resolve({}); return; }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('invalid_json'), { code: 'invalid_json' }));
      }
    });
    req.on('error', () => reject(Object.assign(new Error('read_failed'), { code: 'read_failed' })));
  });
}

/** 对外错误码 → 文案（agent 语言包 openApi.*；缺失时回落 code 本身） */
function messageOf(t, code) {
  const text = t(`openApi.${code}`);
  return text === `openApi.${code}` ? code : text;
}

// ==================== 公开接口 /open/v1 ====================

/**
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 * @param {string} pathname
 * @param {URL} url
 * @param {Function} t 请求级翻译函数
 */
export async function openApiRouter(req, res, pathname, url, t) {
  const settings = loadSettings();
  if (!settings.enabled) {
    return fail(res, 503, 'openapi_disabled', messageOf(t, 'openapi_disabled'), false);
  }

  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) {
    return fail(res, 401, 'missing_api_key', messageOf(t, 'missing_api_key'), false);
  }
  const verified = verifyApiKey(auth.slice(7));
  if (!verified.ok) {
    return fail(res, 401, verified.code, messageOf(t, verified.code), false);
  }
  const { key } = verified;

  // GET /open/v1/capabilities
  if (req.method === 'GET' && pathname === '/open/v1/capabilities') {
    return respond(res, 200, {
      states: Object.values(STATE),
      pending_ttl_days: settings.pendingTtlDays,
      keep_days: settings.keepDays,
      max_pending_per_key: settings.maxPendingPerKey,
      callback: {
        method: 'POST',
        signature: 'X-AIH-Signature: sha256=<HMAC-SHA256(api_secret, "<timestamp>.<body>")>',
        retries_seconds: [10, 30, 120, 600, 1800],
        authoritative: 'GET /open/v1/tasks/{task_id}',
      },
    }, { cors: false });
  }

  // POST /open/v1/tasks
  if (req.method === 'POST' && pathname === '/open/v1/tasks') {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return fail(res, 400, err.code || 'invalid_json', messageOf(t, 'invalid_json'), false);
    }
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text) {
      return fail(res, 400, 'text_required', messageOf(t, 'text_required'), false);
    }
    if (body.metadata !== undefined && body.metadata !== null
      && (typeof body.metadata !== 'object' || Array.isArray(body.metadata))) {
      return fail(res, 400, 'invalid_metadata', messageOf(t, 'invalid_metadata'), false);
    }
    let callbackUrl = null;
    if (body.callback_url) {
      try {
        callbackUrl = (await validateCallbackUrl(String(body.callback_url))).toString();
      } catch (err) {
        return fail(res, 400, err.code || 'invalid_callback_url', messageOf(t, err.code || 'invalid_callback_url'), false);
      }
    }
    const idempotencyKey = typeof body.idempotency_key === 'string' ? body.idempotency_key.slice(0, 120) : null;
    // 幂等命中优先于「待处理上限」：提交方网络重试应拿回原任务，
    // 否则 Key 已满时重试会被 429 挡住，看起来像提交失败
    const dedupHit = findByIdempotency(key.id, idempotencyKey);
    if (!dedupHit && countPendingByKey(key.id) >= settings.maxPendingPerKey) {
      return fail(res, 429, 'too_many_pending', messageOf(t, 'too_many_pending'), false);
    }

    const { task, deduped } = await createTask({
      identityId: key.identityId,
      apiKeyId: key.id,
      input: { title: body.title || text.slice(0, 40), text, metadata: body.metadata || null },
      callbackUrl,
      expiresInDays: body.expires_in_days,
      idempotencyKey,
    });
    return respond(res, 202, {
      task_id: task.id,
      state: task.state,
      submitted_at: task.submittedAt,
      expires_at: task.expiresAt,
      deduped,
    }, { cors: false });
  }

  // GET /open/v1/tasks
  if (req.method === 'GET' && pathname === '/open/v1/tasks') {
    const stateParam = (url.searchParams.get('state') || '').split(',').map((s) => s.trim()).filter(Boolean);
    const since = Number(url.searchParams.get('since')) || 0;
    const limit = Number(url.searchParams.get('limit')) || 50;
    const tasks = listTasks({
      identityId: key.identityId,
      states: stateParam.length ? stateParam : null,
      since,
      limit,
    }).filter((task) => task.apiKeyId === key.id);
    return respond(res, 200, { tasks: tasks.map(submitterView) }, { cors: false });
  }

  // GET /open/v1/tasks/{id}
  const detail = /^\/open\/v1\/tasks\/([A-Za-z0-9_]+)$/.exec(pathname);
  if (req.method === 'GET' && detail) {
    const task = readTask(detail[1]);
    if (!task || task.apiKeyId !== key.id) {
      return fail(res, 404, 'task_not_found', messageOf(t, 'task_not_found'), false);
    }
    return respond(res, 200, submitterView(task), { cors: false });
  }

  // POST /open/v1/tasks/{id}/cancel
  const cancel = /^\/open\/v1\/tasks\/([A-Za-z0-9_]+)\/cancel$/.exec(pathname);
  if (req.method === 'POST' && cancel) {
    const result = await cancelTask(cancel[1], key.id);
    if (!result.ok) {
      if (result.code === 'forbidden') return fail(res, 404, 'task_not_found', messageOf(t, 'task_not_found'), false);
      if (result.code === 'not_found') return fail(res, 404, 'task_not_found', messageOf(t, 'task_not_found'), false);
      return fail(res, 409, result.code, messageOf(t, result.code), false);
    }
    return respond(res, 200, submitterView(result.task), { cors: false });
  }

  return fail(res, 404, 'unknown_path', messageOf(t, 'unknown_path'), false);
}

// ==================== 插件接口 /api/ext ====================

/** 解析 state 查询参数：缺省只回「待处理 + 执行中」 */
function parseStates(raw) {
  const list = String(raw || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (list.length) return list;
  return [STATE.PENDING, STATE.RUNNING];
}

/**
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 * @param {string} pathname
 * @param {URL} url
 * @param {Function} t 请求级翻译函数
 * @param {string} extId 已通过配对 token 验出的扩展 ID
 * @param {object|null} requestBody server.js 已解析的 body（GET 为 null）
 */
export async function extApiRouter(req, res, pathname, url, t, extId, requestBody) {
  const identity = await resolveIdentityForRequest(extId, req.headers['x-aih-identity']);
  if (!identity) {
    return fail(res, 400, 'invalid_identity', messageOf(t, 'invalid_identity'));
  }
  const identityId = identity.identityId;
  const body = requestBody && typeof requestBody === 'object' ? requestBody : {};
  const settings = loadSettings();

  // GET /api/ext/identity：插件端初始化时读身份 + 密钥列表 + 全局策略
  if (req.method === 'GET' && pathname === '/api/ext/identity') {
    return respond(res, 200, {
      success: true,
      identityId,
      extensionId: extId,
      legacy: identity.legacy === true,
      openapi: {
        enabled: settings.enabled,
        pendingTtlDays: settings.pendingTtlDays,
        keepDays: settings.keepDays,
        maxPendingPerKey: settings.maxPendingPerKey,
      },
      keys: listKeys(identityId),
    });
  }

  // GET /api/ext/external-tasks
  if (req.method === 'GET' && pathname === '/api/ext/external-tasks') {
    const since = Number(url.searchParams.get('since')) || 0;
    const limit = Number(url.searchParams.get('limit')) || 200;
    const { tasks, total } = listExecutorTasks({
      identityId,
      states: parseStates(url.searchParams.get('state')),
      since,
      limit,
    });
    // total 供插件端判断是否被截断（列表只保证未终态任务不丢）
    return respond(res, 200, { success: true, tasks: tasks.map(executorView), total, serverTime: Date.now() });
  }

  const action = /^\/api\/ext\/external-tasks\/([A-Za-z0-9_]+)\/(begin|finish|reject|progress)$/.exec(pathname);
  if (req.method === 'POST' && action) {
    const [, taskId, verb] = action;
    if (verb === 'begin') {
      // retry=true：用户对失败任务主动重试（failed → running），其余状态一律不允许复活
      const result = await beginTask(taskId, identityId, body.executor || {}, { retry: body.retry === true });
      if (!result.ok) {
        const status = result.code === 'not_found' || result.code === 'forbidden' ? 404 : 409;
        return respond(res, status, { success: false, code: result.code, error: messageOf(t, result.code) });
      }
      return respond(res, 200, { success: true, task: executorView(result.task) });
    }
    if (verb === 'finish') {
      const result = await finishTask(taskId, identityId, {
        success: body.success !== false,
        content: body.content,
        error: body.error,
        usage: body.usage,
        executionLog: body.executionLog,
        durationMs: body.durationMs,
      });
      if (!result.ok) {
        const status = result.code === 'not_found' || result.code === 'forbidden' ? 404 : 409;
        return respond(res, status, { success: false, code: result.code, error: messageOf(t, result.code) });
      }
      return respond(res, 200, { success: true, task: executorView(result.task) });
    }
    if (verb === 'reject') {
      const result = await rejectTask(taskId, identityId, body.reason);
      if (!result.ok) {
        const status = result.code === 'not_found' || result.code === 'forbidden' ? 404 : 409;
        return respond(res, status, { success: false, code: result.code, error: messageOf(t, result.code) });
      }
      return respond(res, 200, { success: true, task: executorView(result.task) });
    }
    const task = await appendProgress(taskId, identityId, body.text);
    if (!task) return respond(res, 404, { success: false, code: 'not_found', error: messageOf(t, 'not_found') });
    return respond(res, 200, { success: true, task: executorView(task) });
  }

  // GET /api/ext/openapi/keys
  if (req.method === 'GET' && pathname === '/api/ext/openapi/keys') {
    return respond(res, 200, { success: true, identityId, keys: listKeys(identityId) });
  }

  // POST /api/ext/openapi/keys：创建并自动绑定调用方身份（明文只回这一次）
  if (req.method === 'POST' && pathname === '/api/ext/openapi/keys') {
    const created = await createKey({
      identityId,
      name: body.name,
      expiresInDays: body.expiresInDays,
    });
    if (!created) return respond(res, 400, { success: false, code: 'invalid_identity', error: messageOf(t, 'invalid_identity') });
    return respond(res, 200, { success: true, key: created.key, token: created.token });
  }

  // DELETE /api/ext/openapi/keys/{id}
  const keyPath = /^\/api\/ext\/openapi\/keys\/([A-Za-z0-9_]+)$/.exec(pathname);
  if (req.method === 'DELETE' && keyPath) {
    const ok = await revokeKey(identityId, keyPath[1]);
    if (!ok) return respond(res, 404, { success: false, code: 'key_not_found', error: messageOf(t, 'key_not_found') });
    return respond(res, 200, { success: true, keys: listKeys(identityId) });
  }

  return respond(res, 404, { success: false, code: 'unknown_path', error: messageOf(t, 'unknown_path') });
}

/** 终态集合导出（面板/文档用） */
export { TERMINAL_STATES };
