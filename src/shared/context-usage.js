// shared/context-usage.js - 上下文占用计算与发送历史选择
// 指示器预览与实际发送共用本模块，保证"显示值"与"发送的消息"完全同源。
import {
  estimateTokens,
  estimateMessagesTokens,
  getContextWindow,
  getCalibratedTokens,
  assessContextPressure,
  stripImagesFromContent,
  generateMessagesSummary,
  OUTPUT_BUDGET,
} from './token-counter.js';
import { t, registerTranslations } from './i18n.js';
import { OLD_SUMMARY_MARKER, MATERIAL_TOTAL_MAX_CHARS, sanitizeMaterialContent } from './compaction-prompt.js';
import { expandHistoryMessageForSend } from './execution-evidence.js';

registerTranslations('zh', {
  contextUsage: {
    compactionInjection: '[上下文摘要｜压缩了{count}条历史]',
  },
});
registerTranslations('en', {
  contextUsage: {
    compactionInjection: '[Context Summary | {count} messages compacted]',
  },
});

// 安全余量（与发送路径现行口径一致）
export const SAFETY_MARGIN = 2000;
// 历史预算占消息预算比例（与发送路径现行口径一致）
export const HISTORY_BUDGET_RATIO = 0.7;
// 被裁消息规则摘要的注入上限（与 chat-manager.js 现行实现一致：1000 tokens ≈ 4000 字符）
const SUMMARY_MAX_TOKENS = 1000;

/**
 * 过滤不可用的压缩记录。
 * 没有锚点 ID 时无法定位"哪些消息已被摘要替代"（旧版本存在缺 messageId 的消息，
 * 压缩点会落成 undefined），这类记录永远不可能生效，一律视为无压缩，
 * 避免界面一直提示"压缩点已失效"却不给出可用入口。
 * @param {{summary?: string, upToMessageId?: string}|null} compaction
 * @returns {object|null}
 */
export function normalizeCompaction(compaction) {
  return compaction && compaction.summary && compaction.upToMessageId ? compaction : null;
}

/**
 * 选择发送用历史消息（记忆层 → 窗口层 → 压缩层 → 预算层）
 *
 * 约定：history 为"历史部分"（不含当前待发送消息）；currentMessage 单独传入。
 * 发送路径：history = state.messageHistory.slice(0, -1)，currentMessage = 最后一条
 * 预览路径：history = state.messageHistory，currentMessage = { role:'user', content: inputText }
 */
export function selectHistoryForSend(history, {
  isolateChat = true,
  maxMemoryMessages = null,
  compaction = null,
  historyBudget = Number.POSITIVE_INFINITY,
  currentMessage = null,
  // 历史消息跨轮执行证据（过渡开关，默认开；关闭时完全按旧行为不补附录）
  includeExecutionEvidence = true,
} = {}) {
  const current = currentMessage || { role: 'user', content: '' };

  // 记忆层：不携带历史
  if (!isolateChat) {
    return { messages: [current], keptHistory: [], sendHistory: [], compactionApplied: false, trimmedCount: 0, historySummaryText: null };
  }

  const all = Array.isArray(history) ? history : [];

  // 压缩层定位：upToMessageId 必须能在历史中找到，否则本次忽略压缩（不自动删数据）
  let compactionApplied = false;
  let compactionIdx = -1;
  if (compaction && compaction.summary && compaction.upToMessageId) {
    compactionIdx = all.findIndex(m => m.messageId === compaction.upToMessageId);
    compactionApplied = compactionIdx >= 0;
  }

  // 窗口层：maxMemoryMessages 决定携带范围（最近 N 条；null/0 = 全部）
  let candidates = all;
  let candidateIndexes = all.map((_, i) => i);
  if (maxMemoryMessages && maxMemoryMessages > 0 && all.length > maxMemoryMessages) {
    candidates = all.slice(all.length - maxMemoryMessages);
    candidateIndexes = candidateIndexes.slice(all.length - maxMemoryMessages);
  }

  // 压缩层过滤：窗口内仅在压缩点之后的消息参与发送（压缩点及之前由摘要 S 替代）
  const historyWithoutCurrent = [];
  for (let k = 0; k < candidates.length; k++) {
    if (compactionApplied && candidateIndexes[k] <= compactionIdx) continue;
    historyWithoutCurrent.push(candidates[k]);
  }

  // 预算层：从后往前保留至 historyBudget（与现有发送路径实现一致）
  const keptHistory = [];
  // sendHistory 是发送用的展开序列：历史 assistant 消息若带真实工具执行记录，
  // 会展开为原生 tool_calls + tool 结果消息对（结构化证据，不往正文塞文字），整组计入预算
  const sendHistory = [];
  let keptTokens = estimateMessagesTokens([current]);
  for (let i = historyWithoutCurrent.length - 1; i >= 0; i--) {
    const msg = historyWithoutCurrent[i];
    const preparedList = includeExecutionEvidence
      ? expandHistoryMessageForSend(msg, msg.messageId || i)
      : [msg];
    // 剥离图片后估算，避免图片 token 导致过度裁剪
    const strippedList = preparedList.map((m) => ({ ...m, content: stripImagesFromContent(m.content) }));
    const groupTokens = estimateMessagesTokens(strippedList);
    if (keptTokens + groupTokens <= historyBudget) {
      keptHistory.unshift(msg);
      sendHistory.unshift(...preparedList);
      keptTokens += groupTokens;
    } else {
      break;
    }
  }

  // 被预算裁掉的消息 → 规则摘要（调用方注入 system prompt，现有兜底逻辑）
  let historySummaryText = null;
  const trimmedCount = historyWithoutCurrent.length - keptHistory.length;
  if (trimmedCount > 0) {
    const summary = generateMessagesSummary(historyWithoutCurrent.slice(0, trimmedCount));
    if (summary) {
      const summaryTokens = estimateTokens(summary);
      historySummaryText = summaryTokens > SUMMARY_MAX_TOKENS
        ? summary.substring(0, SUMMARY_MAX_TOKENS * 4) + '\n...[历史摘要已截断]'
        : summary;
    }
  }

  return {
    messages: [...sendHistory, current],
    keptHistory,
    sendHistory,
    compactionApplied,
    trimmedCount,
    historySummaryText,
  };
}

/**
 * 将压缩摘要拼入 system prompt（与规则摘要注入方式一致）。
 * S 在 system 中，天然受 trimMessagesByBudget 的 preserveSystem 保护，不会被自动裁剪丢弃。
 */
export function appendCompactionToSystemPrompt(systemContent, compaction) {
  if (!compaction || !compaction.summary) return systemContent;
  const header = t('contextUsage.compactionInjection', { count: compaction.compressedCount || 0 });
  return `${systemContent}\n\n${header}\n${compaction.summary}`;
}

/**
 * 将压缩摘要注入待发送消息的 system 位（发送链路唯一出口）。
 *
 * 侧边栏有多条发送链路（主链路 / 提示词一键发送 / 兼容入口），
 * 内联重复此段会导致任一侧改动静默漂移，因此统一收敛到这里。
 *
 * @param {Array<{role: string, content: string}>} messages - 已含 system 头的待发送消息（就地修改并返回同一引用）
 * @param {{compactionApplied: boolean}} selection - selectHistoryForSend 结果
 * @param {{summary?: string}} [compaction] - state.activeCompaction
 * @param {{warn?: Function}} [logger] - 压缩点失效时的告警出口
 * @returns {Array<{role: string, content: string}>} 同一 messages 引用
 */
export function applyCompactionInjection(messages, selection, compaction, logger) {
  if (selection?.compactionApplied && compaction?.summary) {
    messages[0] = { ...messages[0], content: appendCompactionToSystemPrompt(messages[0].content, compaction) };
  } else if (compaction?.summary) {
    logger?.warn('[SidePanel] contextCompaction invalid (upToMessageId not found), ignored this send');
  }
  return messages;
}

/**
 * 计算上下文占用（指示器预览；与发送路径同源）
 *
 * 与发送路径同序：先用原始 system 算预算 → 选择历史 → 注入摘要后再算最终 system 分解。
 */
export function computeContextUsage({
  model,
  customModelMap = null,
  systemPromptText = '',
  toolCount = 0,
  toolTokens: explicitToolTokens = null,
  history = [],
  inputText = '',
  extraInputTokens = 0,
  maxMemoryMessages = null,
  compaction = null,
  isolateChat = true,
  userConfiguredWindow = 0,
  includeExecutionEvidence = true,
} = {}) {
  const contextWindow = getContextWindow(model, userConfiguredWindow, customModelMap);

  // 主发送路径现行口径：messageBudget = 窗口 - system - 输出预留 - 安全余量；historyBudget = 70%
  const rawSystemTokens = estimateTokens(systemPromptText);
  const messageBudget = contextWindow - rawSystemTokens - OUTPUT_BUDGET - SAFETY_MARGIN;
  const historyBudget = Math.floor(Math.max(messageBudget, 0) * HISTORY_BUDGET_RATIO);

  const current = { role: 'user', content: inputText };
  const effectiveCompaction = isolateChat ? compaction : null;

  // 占用口径 A（指示器/压缩触发）：不按发送预算裁剪的“完整可携带上下文”。
  // 若按发送预算裁剪后再算，历史部分永远被压在 70% 预算内，占用比上限只有 ~70%，
  // 85% 的自动压缩阈值几乎永远触发不了 —— 压缩就失去意义。因此占用按完整可携带历史算。
  const fullSelection = selectHistoryForSend(history, {
    isolateChat,
    maxMemoryMessages,
    compaction: effectiveCompaction,
    historyBudget: Number.POSITIVE_INFINITY,
    currentMessage: current,
    includeExecutionEvidence,
  });

  // 发送口径 B：与真实发送同源，按 historyBudget 从后往前保留并生成规则摘要
  // 发送路径会剥离历史消息里的旧图片（仅当前消息保留图片），估算历史时同口径处理
  const stripHistoryImages = (messages) => (Array.isArray(messages)
    ? messages.map(m => {
      if (!m || typeof m.content === 'string') return m;
      const stripped = stripImagesFromContent(m.content);
      return stripped === m.content ? m : { ...m, content: stripped };
    })
    : []);
  const eligibleForEstimate = stripHistoryImages(fullSelection.sendHistory || fullSelection.keptHistory);
  const fullHistoryRaw = estimateMessagesTokens(eligibleForEstimate);
  const currentRaw = inputText && inputText.trim() ? estimateMessagesTokens([current]) : 0;
  let sentSelection = fullSelection;
  if (Number.isFinite(historyBudget) && currentRaw + fullHistoryRaw > historyBudget) {
    sentSelection = selectHistoryForSend(history, {
      isolateChat,
      maxMemoryMessages,
      compaction: effectiveCompaction,
      historyBudget,
      currentMessage: current,
      includeExecutionEvidence,
    });
  }

  // 注入后 system（含压缩摘要段）——与发送路径最终消息一致
  const injectedSystem = fullSelection.compactionApplied
    ? appendCompactionToSystemPrompt(systemPromptText, effectiveCompaction)
    : systemPromptText;
  // 发送路径还会把被预算裁掉的消息摘要（规则摘要）拼进 system，发送口径要计入
  const sentSystemRaw = estimateTokens(injectedSystem) + (sentSelection.historySummaryText
    ? estimateTokens('\n\n' + sentSelection.historySummaryText)
    : 0);

  // 立即数按校准因子逐项换算，保证明细合计仍等于总量
  const systemTokens = getCalibratedTokens(estimateTokens(injectedSystem), model);
  const toolTokens = getCalibratedTokens(
    typeof explicitToolTokens === 'number' && Number.isFinite(explicitToolTokens) && explicitToolTokens >= 0
      ? explicitToolTokens
      : toolCount * 200,
    model
  );
  const historyTokens = getCalibratedTokens(fullHistoryRaw, model);
  const inputTokens = getCalibratedTokens(currentRaw + Math.max(0, Number(extraInputTokens) || 0), model);
  const usedTokens = systemTokens + toolTokens + historyTokens + inputTokens;

  const sentHistoryTokens = getCalibratedTokens(
    estimateMessagesTokens(stripHistoryImages(sentSelection.sendHistory || sentSelection.keptHistory)),
    model
  );
  const sentTokens = getCalibratedTokens(sentSystemRaw, model) + toolTokens + sentHistoryTokens + inputTokens;

  const pressure = assessContextPressure(usedTokens, contextWindow);

  return {
    usedTokens,
    sentTokens,
    contextWindow,
    ratio: contextWindow > 0 ? usedTokens / contextWindow : 0,
    level: pressure.level,
    breakdown: {
      system: systemTokens,
      tools: toolTokens,
      history: historyTokens,
      input: inputTokens,
      sentHistory: sentHistoryTokens,
      outputReserve: OUTPUT_BUDGET,
      safetyMargin: SAFETY_MARGIN,
      selectedCount: sentSelection.keptHistory.length,
      totalCount: history.length,
      trimmedCount: sentSelection.trimmedCount,
      compactionApplied: fullSelection.compactionApplied,
      compactionInvalid: !!(effectiveCompaction && effectiveCompaction.summary && !fullSelection.compactionApplied),
      historyBudget,
    },
  };
}

/**
 * 组装压缩素材（点击"压缩上下文"那一刻，按记忆设置窗口选出的全部携带内容）
 * - 素材 = 【已有摘要】条目（若有）+ 窗口内压缩点之后的消息
 * - 超长时只压"最旧的一段连续前缀"（见 materialBudgetTokens），更新的消息保持原样继续下发
 * - 当前输入框未发送的内容不参与压缩素材
 */
export function assembleCompactionMaterial(history, { maxMemoryMessages = null, compaction = null, materialBudgetTokens = Number.POSITIVE_INFINITY, includeExecutionEvidence = true } = {}) {
  const selection = selectHistoryForSend(history, {
    isolateChat: true,
    maxMemoryMessages,
    includeExecutionEvidence,
    compaction,
    historyBudget: Number.POSITIVE_INFINITY,
    currentMessage: null,
  });

  const hasOldSummary = !!(selection.compactionApplied && compaction?.summary);
  const summaryContent = hasOldSummary ? `${OLD_SUMMARY_MARKER}\n${compaction.summary}` : null;
  const messages = [];
  for (const m of selection.keptHistory) {
    const raw = stripImagesFromContent(m.content);
    messages.push({
      role: m.role,
      content: typeof raw === 'string' ? raw : (JSON.stringify(raw ?? '') || ''),
      // 锚点定位靠它：压缩点必须落在"真正被摘要覆盖"的那条消息上
      messageId: m.messageId || undefined,
    });
  }

  // 模型窗口层：压缩请求本身也要塞进当前模型的上下文，超了会直接 400 / 返回空。
  // 关键安全语义：超预算时只取"最旧的一段连续前缀"作为素材，锚点落在该前缀最后一条，
  // 更旧的消息本来就在前缀里被摘要覆盖，更新的消息继续原样下发 —— 不允许从最旧侧丢弃，
  // 否则被丢的消息既没进摘要、又会被锚点挡在发送之外，等于静默丢上下文。
  let kept = messages;
  let budgetTrimmed = 0;
  if (Number.isFinite(materialBudgetTokens)) {
    const summaryTokens = summaryContent ? estimateTokens(summaryContent) + 4 : 0;
    const tokenBudget = Math.max(materialBudgetTokens - summaryTokens, 0);
    // 同时受提示词字符上限约束：与后台 buildCompactionPrompt 同口径，
    // 否则后台还会再裁一次，锚点就会指向并未被摘要覆盖的消息。
    // 后台每行是 "[Role]\n" + 内容（≤11 字符前缀），这里按每条 +12、摘要条 +8 的
    // 保守口径计数：面板算出来"塞得下"的，后台一定也算塞得下，绝不会从最旧侧再丢。
    const summaryChars = summaryContent ? sanitizeMaterialContent(summaryContent).length + 8 : 0;
    const charBudget = Math.max(MATERIAL_TOTAL_MAX_CHARS - summaryChars, 0);
    const picked = [];
    let usedTokens = 0;
    let usedChars = 0;
    for (const msg of messages) {
      const tokens = estimateTokens(msg.content) + 4;
      const chars = sanitizeMaterialContent(msg.content).length + 12;
      if (picked.length > 0 && (usedTokens + tokens > tokenBudget || usedChars + chars > charBudget)) break;
      picked.push(msg);
      usedTokens += tokens;
      usedChars += chars;
    }
    budgetTrimmed = messages.length - picked.length;
    kept = picked;
  }

  const material = summaryContent
    ? [{ role: 'user', content: summaryContent }, ...kept]
    : kept;
  return {
    material,
    includedCount: kept.length,
    hasOldSummary,
    budgetTrimmed,
    // 被摘要覆盖的消息数（前缀长度）：调用方据此把锚点落在正确的那条消息上
    coveredCount: kept.length,
  };
}
