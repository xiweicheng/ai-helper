// background/context-compactor.js - 会话上下文压缩摘要生成
// 用户手动触发"压缩上下文"时，将由侧边栏清洗后的对话素材交给当前模型生成结构化摘要；
// 失败不静默降级（用户显式操作，需明确反馈）。
import { fetchWithRetry } from './tool-executor.js';
import { callChatCompletion, resolveUseStream } from '../shared/chat-client.js';
import { getStoredConfig } from './config.js';
import { recordTokenUsage } from './token-recorder.js';
import { buildCompactionPrompt, COMPACTION_OUTPUT_TOKENS, OLD_SUMMARY_MARKER } from '../shared/compaction-prompt.js';
import { getLanguage } from '../shared/i18n.js';
import logger from '../shared/logger.js';

// 超时（用户手动触发，允许比 ReAct 摘要更长）
const COMPACT_TIMEOUT_MS = 60000;
// 最多尝试次数：素材超模型窗口时，减半重试一次（再多会变成反复花钱）
const MAX_ATTEMPTS = 2;

/**
 * 摘要语言：跟随 UI 语言，仅 zh / en 两套模板，其余回落 zh
 * @returns {'zh'|'en'}
 */
function resolveSummaryLang() {
  return getLanguage() === 'en' ? 'en' : 'zh';
}

/**
 * 素材减半：保留最旧的一半，已有摘要条固定保留在最前。
 * 必须保留"前缀"而不是最近一半：锚点落在被摘要覆盖的最后一条上，
 * 没进摘要的消息要留在历史里继续下发，不能被锚点吞掉。
 */
function shrinkMaterial(material) {
  const head = material.length > 1 && String(material[0]?.content || '').startsWith(OLD_SUMMARY_MARKER)
    ? material[0]
    : null;
  const body = head ? material.slice(1) : material;
  const keep = Math.max(1, Math.floor(body.length / 2));
  return [...(head ? [head] : []), ...body.slice(0, keep)];
}

/**
 * 失败是否值得降半素材重试：
 * - 空摘要：可能是上下文太长被网关截断，或输出预算被推理过程吃光
 * - 4xx 里的 400/413/422：典型的超长/体积超限
 * - 异常文本里带 context/length/token 等超限线索
 * 超时不重试（减半解决不了网络卡顿，只会把用户等待翻倍）；
 * 401/403/404 等配置类错误也不重试（重试不会好，只会多花钱）
 */
function isRetryableFailure(error) {
  const e = String(error || '');
  if (e === 'empty_summary') return true;
  if (/^http_(400|413|422)/.test(e)) return true;
  return /context|length|too long|maximum|token/i.test(e);
}

/**
 * 单次摘要请求（不含重试决策）
 */
async function requestSummary({ apiUrl, config, useModel, material, lang, sessionId, timeoutMs }) {
  const prompt = buildCompactionPrompt(material, lang);
  const requestTimeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0
    ? Math.min(timeoutMs, COMPACT_TIMEOUT_MS)
    : COMPACT_TIMEOUT_MS;
  try {
    // 跟随流式总开关：部分企业网关会在非流式请求上追加 stream_options 导致报错
    const { ok, status, data, errorText } = await callChatCompletion(apiUrl, {
      headers: {
        'Authorization': `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json'
      },
      body: {
        model: useModel,
        messages: [{ role: 'user', content: prompt }],
        max_tokens: COMPACTION_OUTPUT_TOKENS,
        temperature: 0.2
      },
      useStream: resolveUseStream(config),
      fetchImpl: (url, options) => fetchWithRetry(url, options, requestTimeoutMs, 1, 1000), // 用户手动触发，快速失败并明确报错
    });

    if (!ok) {
      // 携带网关响应正文：报错根因（如 stream_options 不匹配）只在 4xx body 里，
      // 只回状态码则侧边栏 toast 无法暴露真实原因
      logger.warn(`[ContextCompactor] request failed: ${status}`, errorText || '');
      return { success: false, error: errorText ? `http_${status}: ${errorText}` : `http_${status}` };
    }
    const summary = (data.choices?.[0]?.message?.content || '').trim();
    if (!summary) {
      logger.warn('[ContextCompactor] empty summary (stream aggregation got no content)');
      return { success: false, error: 'empty_summary' };
    }

    // token 统计（内部静默失败）
    recordTokenUsage({ sessionId, model: useModel, usage: data.usage, callType: 'context_compaction' }).catch(() => {});

    logger.debug(`[ContextCompactor] summary done, ${summary.length} chars`);
    // 回报"实际被摘要覆盖的消息条数"：侧边栏据此把压缩锚点落在正确位置
    const headCount = material.length > 1 && String(material[0]?.content || '').startsWith(OLD_SUMMARY_MARKER) ? 1 : 0;
    return { success: true, summary, coveredMessageCount: material.length - headCount };
  } catch (error) {
    logger.warn('[ContextCompactor] exception:', error.message);
    return { success: false, error: error.message || 'request_failed' };
  }
}

/**
 * 生成压缩摘要
 *
 * 素材超长（撞模型上下文窗口）时网关可能直接 400，也可能静默截断导致空返回。
 * 因此对「超限/空返回/超时」类失败做一次降半素材重试，仍失败才把原始原因抛给用户。
 * @param {Object} params
 * @param {Array<{role: string, content: string}>} params.material - 已清洗素材
 * @param {string} [params.model] - 模型名（默认取配置）
 * @param {string} [params.sessionId] - 会话 ID（token 统计用）
 * @returns {Promise<{ success: boolean, summary?: string, error?: string }>}
 */
export async function generateCompactionSummary({ material, model, sessionId, timeoutMs, maxAttempts } = {}) {
  if (!Array.isArray(material) || material.length === 0) {
    return { success: false, error: 'material_empty' };
  }
  const config = await getStoredConfig();
  if (!config?.apiBase || !config?.apiKey) {
    return { success: false, error: 'config_missing' };
  }

  const apiUrl = `${config.apiBase}/chat/completions`;
  const useModel = model || config.modelName;
  const lang = resolveSummaryLang();
  const attempts = Number.isFinite(maxAttempts) && maxAttempts > 0
    ? Math.max(1, Math.floor(maxAttempts))
    : MAX_ATTEMPTS;

  let current = material;
  let lastResult = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    lastResult = await requestSummary({ apiUrl, config, useModel, material: current, lang, sessionId, timeoutMs });
    if (lastResult.success) return lastResult;
    if (attempt >= attempts || !isRetryableFailure(lastResult.error)) return lastResult;

    const shrunk = shrinkMaterial(current);
    // 已经减无可减（只剩一条且无旧摘要）→ 重试只是重复花钱
    if (shrunk.length >= current.length) return lastResult;
    logger.warn(`[ContextCompactor] retry with halved material (${current.length} → ${shrunk.length}) after: ${lastResult.error}`);
    current = shrunk;
  }
  return lastResult || { success: false, error: 'request_failed' };
}
