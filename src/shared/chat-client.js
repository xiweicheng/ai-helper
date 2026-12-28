// src/shared/chat-client.js - 统一聊天补全客户端（辅助调用收口）
//
// 背景：所有非主循环的辅助 LLM 调用（反思/工具预筛选/上下文压缩/视觉转述等）
// 原先硬编码 stream:false。部分企业网关会在非流式请求上追加 stream_options，
// 导致模型端报 "stream 与 stream_options 必须匹配" 的错误（模型仅支持流式）。
// 本模块让这些调用统一跟随配置页"流式输出"总开关（streamEnabled）：
// 开启时以 stream:true + stream_options.include_usage 发起并静默聚合 SSE，
// 返回与非流式完全相同形状的 { choices, usage } 数据，下游解析逻辑零改动。
//
// 主对话流（react-loop）不走本模块：它需要把 chunk 实时推送到 side panel；
// 本模块只服务"拿完整结果即用"的后台辅助调用。

import { finalizeModelBody, isReasoningParamRejection, markReasoningRejected } from './model-profiles.js';

/**
 * 从配置对象解析流式开关（getStoredConfig 的 streamConfig.streamEnabled 优先，
 * 兼容直接携带 streamEnabled 的裸配置；未设置视为开启，与全局默认一致）
 * @param {Object} [config]
 * @returns {boolean}
 */
export function resolveUseStream(config) {
  const v = config?.streamConfig?.streamEnabled !== undefined
    ? config.streamConfig.streamEnabled
    : config?.streamEnabled;
  return v !== false;
}

/**
 * 无配置对象场景（side panel / 独立 storage 读取方）直接从 storage 读总开关
 * @returns {Promise<boolean>}
 */
export async function readStreamEnabledFromStorage() {
  const res = await new Promise((resolve) => {
    try {
      chrome.storage.local.get(['streamEnabled'], resolve);
    } catch {
      resolve({});
    }
  });
  return res?.streamEnabled !== false;
}

// JSON 模式不兼容模型缓存：部分网关/模型以 400/422 拒绝 response_format，
// 确认被拒后按「端点|模型」记住，后续直接不带参数，避免每次多一次失败往返
const JSON_MODE_UNSUPPORTED_STORAGE_KEY = 'jsonModeUnsupportedModels';
const JSON_MODE_UNSUPPORTED_MAX_ENTRIES = 100;

function buildJsonModeCacheKey(apiBase, model) {
  const base = String(apiBase || '').trim().replace(/\/+$/, '');
  const name = String(model || '').trim();
  return base && name ? `${base}|${name}` : '';
}

function readJsonModeUnsupportedMap() {
  return new Promise((resolve) => {
    try {
      chrome.storage.local.get([JSON_MODE_UNSUPPORTED_STORAGE_KEY], (res) => {
        const map = res?.[JSON_MODE_UNSUPPORTED_STORAGE_KEY];
        resolve(map && typeof map === 'object' && !Array.isArray(map) ? map : {});
      });
    } catch {
      resolve({});
    }
  });
}

/**
 * 该端点+模型是否已被确认不支持 response_format（json_object）
 * @param {string} apiBase
 * @param {string} model
 * @returns {Promise<boolean>}
 */
export async function isJsonModeUnsupported(apiBase, model) {
  const key = buildJsonModeCacheKey(apiBase, model);
  if (!key) return false;
  const map = await readJsonModeUnsupportedMap();
  return !!map[key];
}

/**
 * 记住某端点+模型不支持 response_format，后续调用不再携带该参数
 * @param {string} apiBase
 * @param {string} model
 * @returns {Promise<void>}
 */
export async function markJsonModeUnsupported(apiBase, model) {
  const key = buildJsonModeCacheKey(apiBase, model);
  if (!key) return;
  const map = await readJsonModeUnsupportedMap();
  if (map[key]) return;
  map[key] = Date.now();
  const entries = Object.entries(map);
  if (entries.length > JSON_MODE_UNSUPPORTED_MAX_ENTRIES) {
    entries.sort((a, b) => Number(b[1]) - Number(a[1]));
    for (const [oldKey] of entries.slice(JSON_MODE_UNSUPPORTED_MAX_ENTRIES)) delete map[oldKey];
  }
  try {
    await chrome.storage.local.set({ [JSON_MODE_UNSUPPORTED_STORAGE_KEY]: map });
  } catch { /* 存储失败不影响主流程，最多下次多一次 400 重试 */ }
}

/**
 * 按流式开关改写请求体：开启时补 stream/stream_options（含 include_usage，
 * 保证流式下 token 统计不丢），关闭时显式 stream:false 并移除 stream_options
 * @param {Object} body
 * @param {boolean} useStream
 * @returns {Object} 改写后的新对象（不修改入参）
 */
export function applyStreamToBody(body, useStream) {
  const out = { ...body };
  if (useStream) {
    out.stream = true;
    out.stream_options = { ...(out.stream_options || {}), include_usage: true };
  } else {
    out.stream = false;
    delete out.stream_options;
  }
  return out;
}

/**
 * 判断响应是否为 SSE 事件流（部分测试替身/网关无 headers 时返回 false，回落 JSON 解析）
 */
function isEventStreamResponse(response) {
  try {
    const ct = typeof response.headers?.get === 'function'
      ? response.headers.get('Content-Type') || ''
      : '';
    return String(ct).toLowerCase().includes('event-stream');
  } catch {
    return false;
  }
}

/**
 * 静默聚合 SSE 流为 OpenAI 非流式形状的响应对象。
 * 兼容 delta.content / message.content / text 三种增量格式；
 * 推理增量（reasoning_content/reasoning）单独聚合到 message.reasoning_content，由调用方决定是否兜底；
 * usage 取自 stream_options.include_usage 的最终独立 chunk；
 * done 时给残留行补换行，防止无尾换行的网关丢末块。
 * 网关在流内发 error 数据时直接抛出（上层不得误归因 empty_summary）；
 * 带空闲超时：fetchWithTimeout 预算只覆盖到响应头，headers 后卡流靠本超时兜底。
 * 本常量为全工程 SSE 空闲超时的单一来源（主循环 readSSEStream 的 STREAM_IDLE_TIMEOUT_MS 亦由此导入）。
 * @param {Response} response
 * @param {{ idleTimeoutMs?: number }} [opts]
 * @returns {Promise<{ choices: Array<{ message: { role: string, content: string, reasoning_content: string }, finish_reason: string|null }>, usage: Object|null }>}
 */
export const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 120000;

export async function readChatSSE(response, { idleTimeoutMs = DEFAULT_STREAM_IDLE_TIMEOUT_MS } = {}) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullContent = '';
  let fullReasoning = '';
  let finishReason = null;
  let usage = null;

  try {
    while (true) {
      // 空闲超时：每轮 read 与定时器 race，到点 cancel 释放挂起的读并抛可识别错误
      let timer;
      let readResult;
      try {
        readResult = await Promise.race([
          reader.read(),
          new Promise((_, reject) => {
            timer = setTimeout(
              () => reject(new Error(`响应流空闲超时 CHAT_STREAM_IDLE_TIMEOUT ${idleTimeoutMs}ms`)),
              idleTimeoutMs
            );
          }),
        ]);
      } catch (err) {
        try { await reader.cancel(); } catch { /* 替身/已关闭流可能无法 cancel */ }
        throw err;
      } finally {
        if (timer) clearTimeout(timer);
      }

      const { done, value } = readResult;
      if (done) {
        // flush：decoder 尾部残留的半个 UTF-8 序列补出；跨块多字节字符靠 stream:true 保持状态
        buffer += decoder.decode();
        buffer += String.fromCharCode(10);
      } else {
        buffer += decoder.decode(value, { stream: true });
      }
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        let data = '';
        if (line.startsWith('data:')) {
          data = line.substring(5).trim();
        }
        if (!data || data === '[DONE]') continue;

        try {
          const parsed = JSON.parse(data);
          // 网关在 SSE 流内报错：抛出带后端原因的异常，不能当非法行吞掉
          if (parsed.error) {
            const msg = typeof parsed.error === 'string' ? parsed.error : (parsed.error.message || JSON.stringify(parsed.error));
            throw new Error(`SSE_ERROR: ${msg}`);
          }
          // usage 在独立最终 chunk（choices 为空）中返回，须在取 delta 前提取
          if (parsed.usage) usage = parsed.usage;
          const choice = parsed.choices?.[0];
          if (choice?.finish_reason) finishReason = choice.finish_reason;
          // 推理型模型会把思考过程放在 reasoning_content/reasoning 里：
          // 只聚合 content 会让「all-thinking」响应被误判成空结果（empty response）
          const reasoningDelta = choice?.delta?.reasoning_content
            || choice?.delta?.reasoning
            || choice?.message?.reasoning_content
            || choice?.message?.reasoning
            || '';
          if (reasoningDelta) fullReasoning += reasoningDelta;
          const delta = choice?.delta?.content
            || choice?.message?.content
            || choice?.text
            || '';
          if (delta) fullContent += delta;
        } catch (err) {
          if (err instanceof SyntaxError) {
            // 非法行忽略（不同网关 SSE 格式差异），不中断聚合
            continue;
          }
          throw err;
        }
      }

      if (done) break;
    }
  } finally {
    try { reader.releaseLock(); } catch { /* 替身可能无 releaseLock */ }
  }

  return {
    choices: [{
      message: { role: 'assistant', content: fullContent, reasoning_content: fullReasoning },
      finish_reason: finishReason,
    }],
    usage,
  };
}

/**
 * 从（流式聚合或非流式）响应中取助手文本与推理文本。
 * content 可能为字符串或分块数组；推理型模型可能只产出 reasoning_content，
 * 调用方需要能取到它做兜底，而不是把「只有思考内容」判成空响应。
 * @param {Object} data
 * @returns {{ content: string, reasoning: string, finishReason: string|null }}
 */
export function readAssistantText(data) {
  const choice = data?.choices?.[0];
  const message = choice?.message;
  const raw = message?.content ?? choice?.text ?? '';
  const content = Array.isArray(raw)
    ? raw.map(part => (typeof part === 'string' ? part : (part?.text || ''))).join('')
    : (typeof raw === 'string' ? raw : '');
  // 非流式 message 同样要兼容两个别名：部分推理网关只返回 message.reasoning
  // （空串的 reasoning_content 不能遮蔽非空的 reasoning）
  const reasoning = (typeof message?.reasoning_content === 'string' && message.reasoning_content)
    ? message.reasoning_content
    : (typeof message?.reasoning === 'string' ? message.reasoning : '');
  return { content, reasoning, finishReason: choice?.finish_reason || null };
}

/**
 * 统一的聊天补全调用：按 useStream 决定协议形态，无论流式与否返回相同形状。
 * 非 2xx 时读取并回传响应正文（errorText）：网关的 stream/stream_options 类报错
 * 正文只出现在 4xx body 里，吞掉则 UI 只能显示裸状态码，拿不到真实根因（口径同主循环）。
 * @param {string} apiUrl - chat/completions 完整地址
 * @param {Object} options
 * @param {Object} options.headers
 * @param {Object} options.body - 请求体（stream 字段由本函数按开关改写）
 * @param {boolean} options.useStream - 是否走流式（调用方经 resolveUseStream/ storage 读取传入）
 * @param {AbortSignal} [options.signal]
 * @param {Function} [options.fetchImpl] - fetch 替身，默认全局 fetch；后台传 fetchWithRetry 包装以保留重试语义
 * @param {number} [options.streamIdleTimeoutMs] - SSE 两块间最大空闲预算（默认 120s）
 * @returns {Promise<{ ok: boolean, status: number, data: Object|null, errorText?: string }>}
 */
export async function callChatCompletion(apiUrl, { headers, body, useStream, signal, fetchImpl, streamIdleTimeoutMs } = {}) {
  const doFetch = fetchImpl || ((url, init) => fetch(url, init));
  const stream = useStream !== false;

  // 请求体收口：推理模型的温度互斥、max_tokens 迁移统一在此处理（辅助调用不注入推理强度）
  const requestBody = finalizeModelBody(applyStreamToBody(body, stream));
  const send = () => doFetch(apiUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(requestBody),
    signal,
  });

  let response = await send();

  if (!response.ok) {
    let errorText = '';
    try { errorText = String(await response.text() || ''); } catch { /* 无 text/可读性差时容错为空 */ }
    // 与主循环同口径兜底：上游以 400 明确拒绝 reasoning_effort/thinking 时剥离参数重试一次，
    // 避免辅助调用（标题/摘要/反思等）因推理参数在兼容网关上不可用而直接失败
    if (
      response.status === 400
      && (
        requestBody.reasoning_effort !== undefined
        || requestBody.thinking !== undefined
        || requestBody.enable_thinking !== undefined
      )
      && isReasoningParamRejection(400, errorText)
    ) {
      markReasoningRejected(requestBody.model);
      delete requestBody.reasoning_effort;
      delete requestBody.thinking;
      delete requestBody.enable_thinking;
      // 移除历史消息上的 reasoning_content，避免兼容网关对未知消息字段严格校验再次失败
      if (Array.isArray(requestBody.messages)) {
        for (const msg of requestBody.messages) {
          if (msg && msg.role === 'assistant' && 'reasoning_content' in msg) delete msg.reasoning_content;
        }
      }
      response = await send();
      if (!response.ok) {
        errorText = '';
        try { errorText = String(await response.text() || ''); } catch { /* 容错为空 */ }
        return { ok: false, status: response.status, data: null, errorText: errorText.slice(0, 500) };
      }
    } else {
      return { ok: false, status: response.status, data: null, errorText: errorText.slice(0, 500) };
    }
  }

  // 流式且确为 SSE 才聚合；网关忽略 stream 返回 JSON 时回落普通解析
  if (stream && response.body && isEventStreamResponse(response)) {
    const data = await readChatSSE(response, { idleTimeoutMs: streamIdleTimeoutMs });
    return { ok: true, status: response.status, data };
  }

  const data = await response.json();
  return { ok: true, status: response.status, data };
}

/**
 * 带 JSON 模式（response_format: json_object）的聊天补全：先按已缓存的模型兼容性决定是否携带；
 * 若模型/网关以 400/422 拒绝该参数，去掉参数重试一次，并在去参后确认成功时记住该模型不再携带。
 * 返回值形状与 callChatCompletion 完全一致。
 * 注意：json_object 要求消息中出现 "JSON" 字样且顶层应为 JSON 对象（非数组）。
 * @param {string} apiUrl - chat/completions 完整地址
 * @param {Object} options - 同 callChatCompletion
 * @returns {Promise<{ ok: boolean, status: number, data: Object|null, errorText?: string }>}
 */
export async function callChatCompletionWithJsonMode(apiUrl, options = {}) {
  const { body } = options;
  const apiBase = String(apiUrl || '').replace(/\/chat\/completions\/?$/, '');
  const model = body?.model;
  if (await isJsonModeUnsupported(apiBase, model)) {
    return callChatCompletion(apiUrl, options);
  }
  const result = await callChatCompletion(apiUrl, {
    ...options,
    body: { ...body, response_format: { type: 'json_object' } },
  });
  if (result.ok || ![400, 422].includes(result.status)) return result;

  // 参数类错误：去掉 response_format 重试一次；仅重试成功才确认是该参数被拒并写入缓存，
  // 避免把模型不存在、上下文超长等无关 400 误记成 JSON 模式不兼容
  const retry = await callChatCompletion(apiUrl, options);
  if (retry.ok) {
    await markJsonModeUnsupported(apiBase, model);
  }
  return retry;
}
