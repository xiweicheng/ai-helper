// agent/src/openapi/callbacks.js - 任务终态回调投递
//
// 约定：
//   POST <callback_url>
//   Content-Type: application/json
//   X-AIH-Event: task.finished | task.expired | task.canceled
//   X-AIH-Task-Id / X-AIH-Delivery（第几次投递）/ X-AIH-Timestamp
//   X-AIH-Signature: sha256=<HMAC-SHA256(secret, `${timestamp}.${body}`)>
// 语义：回调只是通知，GET /open/v1/tasks/{id} 才是权威来源；
// 失败按 10s / 30s / 2m / 10m / 30m 重试，投递结果写回任务文件便于排查。
// SSRF 防护：默认拒绝解析到内网/本机的回调地址（settings.allowPrivateCallbacks 可放开）。

import { createHmac } from 'crypto';
import { lookup } from 'dns/promises';
import { getKeySecret } from './registry.js';
import { loadSettings } from './store.js';

const RETRY_DELAYS = [10 * 1000, 30 * 1000, 2 * 60 * 1000, 10 * 60 * 1000, 30 * 60 * 1000];
const REQUEST_TIMEOUT_MS = 10000;

/** 判断 IP 是否属于内网/本机/链路本地（IPv4 + IPv6） */
function isPrivateIp(ip) {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    return false;
  }
  const lower = ip.toLowerCase();
  if (lower === '::1' || lower === '::' || lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) {
    return true;
  }
  // IPv4-mapped IPv6
  const mapped = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(lower);
  if (mapped) return isPrivateIp(mapped[1]);
  return false;
}

/**
 * 校验回调地址；不合法时抛出带 code 的错误
 * @param {string} rawUrl
 * @returns {Promise<URL>}
 */
export async function validateCallbackUrl(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw Object.assign(new Error('invalid_callback_url'), { code: 'invalid_callback_url' });
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw Object.assign(new Error('invalid_callback_url'), { code: 'invalid_callback_url' });
  }
  if (loadSettings().allowPrivateCallbacks) return url;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || /\.local$/i.test(host)) {
    throw Object.assign(new Error('callback_url_private'), { code: 'callback_url_private' });
  }
  try {
    const { address } = await lookup(host);
    if (isPrivateIp(address)) {
      throw Object.assign(new Error('callback_url_private'), { code: 'callback_url_private' });
    }
  } catch (err) {
    if (err.code === 'callback_url_private') throw err;
    // DNS 解析失败：交给实际请求去暴露错误，不必在这里区分
  }
  return url;
}

function buildBody(task) {
  return JSON.stringify({
    event: `task.${task.state}`,
    task_id: task.id,
    state: task.state,
    finished_at: task.finishedAt || Date.now(),
    result: task.result || null,
    rejected_reason: task.rejectedReason || null,
  });
}

/**
 * 投递一次（不重试）
 * @returns {Promise<{ok: boolean, status?: number, error?: string, at: number, attempt: number}>}
 */
async function deliverOnce(task, attempt) {
  const at = Date.now();
  let url;
  try {
    url = await validateCallbackUrl(task.callback.url);
  } catch (err) {
    return { ok: false, error: err.code || err.message, at, attempt };
  }

  const body = buildBody(task);
  const timestamp = String(at);
  const secret = getKeySecret(task.apiKeyId) || '';
  const signature = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'ai-helper-agent/openapi',
        'X-AIH-Event': `task.${task.state}`,
        'X-AIH-Task-Id': task.id,
        'X-AIH-Delivery': String(attempt),
        'X-AIH-Timestamp': timestamp,
        'X-AIH-Signature': `sha256=${signature}`,
      },
      body,
      signal: controller.signal,
    });
    // 响应体必须消费或取消：undici 未读完的 body 会一直占住连接，
    // 长期运行的进程里反复投递（尤其是对方返回大响应）会积累句柄
    try { await res.body?.cancel(); } catch { /* 忽略 */ }
    // 2xx 视为成功；3xx/4xx/5xx 都继续重试（很多网关会临时 502）
    if (res.status >= 200 && res.status < 300) {
      return { ok: true, status: res.status, at, attempt };
    }
    return { ok: false, status: res.status, error: `http_${res.status}`, at, attempt };
  } catch (err) {
    return { ok: false, error: err.name === 'AbortError' ? 'timeout' : (err.message || 'request_failed'), at, attempt };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 投递终态回调（首次立即，失败按退避重试）
 * @param {object} task 任务快照
 * @param {(delivery: object) => Promise<any>} [onDelivery] 每次投递结果回写（由任务模块提供）
 */
export function deliverCallback(task, onDelivery) {
  if (!task?.callback?.url) return;
  const run = async (attempt) => {
    const delivery = await deliverOnce(task, attempt);
    try {
      await onDelivery?.(delivery);
    } catch { /* 记录失败不影响投递 */ }
    // 5 个退避间隔全部用上（10s/30s/2m/10m/30m），第 6 次投递仍是最后一次重试
    if (!delivery.ok && attempt - 1 < RETRY_DELAYS.length) {
      const delay = RETRY_DELAYS[attempt - 1];
      const timer = setTimeout(() => {
        run(attempt + 1).catch(() => {});
      }, delay);
      timer.unref?.();
    }
  };
  run(1).catch(() => {});
}
