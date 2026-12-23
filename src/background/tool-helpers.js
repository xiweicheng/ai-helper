// background/tool-helpers.js - 工具执行辅助函数
// 从 tool-executor.js 拆分，提供参数解析、结果格式化、统计、消息重试等通用能力

import logger from '../shared/logger.js';
import { t, registerTranslations } from '../shared/i18n.js';
import { isExtensionPageUrl } from '../shared/utils.js';

// 注册 toolHelpers 命名空间翻译
registerTranslations('zh', {
  toolHelpers: {
    operationFailed: '操作失败: {error}',
    unknownResultFormat: '未知结果格式',
    cannotAccessTab: '无法访问该标签页: {message}',
    cannotUseOnSystemPage: '无法在系统页面使用工具: {url}',
    contentScriptNotFound: '无法找到 content script 文件',
    injectContentScriptFailed: '注入 Content Script 失败: {message}',
  },
});

registerTranslations('en', {
  toolHelpers: {
    operationFailed: 'Operation failed: {error}',
    unknownResultFormat: 'Unknown result format',
    cannotAccessTab: 'Cannot access this tab: {message}',
    cannotUseOnSystemPage: 'Cannot use tools on system pages: {url}',
    contentScriptNotFound: 'Cannot find content script file',
    injectContentScriptFailed: 'Failed to inject Content Script: {message}',
  },
});

/**
 * 自动补全截断的 JSON 字符串
 * - 追踪引号状态（处理转义 \"）和括号栈（{ [ (）
 * - 字符串结束时引号未闭合 → 补上 "
 * - 移除末尾残留的尾随逗号
 * - 根据栈中剩余的未闭合括号，按相反顺序补全 } ] )
 */
export function autoCompleteJson(str) {
  if (!str || typeof str !== 'string') return str;

  let inString = false;
  let escapeNext = false;
  const bracketStack = []; // 存储 '{' '[' '('

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];

    if (escapeNext) {
      escapeNext = false;
      continue;
    }

    if (ch === '\\' && inString) {
      escapeNext = true;
      continue;
    }

    if (ch === '"' && !escapeNext) {
      inString = !inString;
      continue;
    }

    if (!inString) {
      if (ch === '{' || ch === '[' || ch === '(') {
        bracketStack.push(ch);
      } else if (ch === '}' || ch === ']' || ch === ')') {
        const expected = ch === '}' ? '{' : ch === ']' ? '[' : '(';
        if (bracketStack.length > 0 && bracketStack[bracketStack.length - 1] === expected) {
          bracketStack.pop();
        }
      }
    }
  }

  let result = str;

  // 补全未闭合的引号
  if (inString) {
    result += '"';
  }

  // 移除末尾残留的尾随逗号（在补引号之后，因为逗号可能在引号内）
  result = result.replace(/,\s*$/, '');

  // 按相反顺序补全缺失的闭合括号
  const closingMap = { '{': '}', '[': ']', '(': ')' };
  while (bracketStack.length > 0) {
    const open = bracketStack.pop();
    result += closingMap[open];
  }

  return result;
}

/**
 * 清除数组中混入的对象键值对
 * LLM 有时会把 "key": value 风格的对象字段错误放进数组中，例如：
 *   ["a", "recommendedOption": 1, "b"] → ["a", "b"]
 * 通过字符扫描追踪括号上下文，仅在数组内检测并移除这些非法条目
 */
export function fixArrayObjectMismatch(str) {
  if (!str || typeof str !== 'string') return str;

  const result = [];
  let inString = false;
  let escapeNext = false;
  const bracketStack = [];

  let i = 0;
  while (i < str.length) {
    const ch = str[i];

    if (escapeNext) {
      result.push(ch);
      escapeNext = false;
      i++;
      continue;
    }

    if (ch === '\\' && inString) {
      result.push(ch);
      escapeNext = true;
      i++;
      continue;
    }

    // 在数组上下文中优先检测 "key": value 模式（必须在引号切换之前）
    if (ch === '"' && bracketStack.length > 0 && bracketStack[bracketStack.length - 1] === '[') {
      const remaining = str.substring(i);
      const kvMatch = remaining.match(/^"[^"]+"\s*:\s*(true|false|null|-?\d+(?:\.\d+)?|"[^"]*")/);

      if (kvMatch) {
        // 跳过输入中的 key-value 对及其前后逗号
        // （逗号清理放到最后统一处理，避免误删相邻有效条目间的逗号）
        i += kvMatch[0].length;
        // 跳过尾部空白和逗号
        while (i < str.length && ' \t\n\r'.includes(str[i])) i++;
        if (i < str.length && str[i] === ',') i++;
        while (i < str.length && ' \t\n\r'.includes(str[i])) i++;
        continue;
      }
    }

    if (ch === '"') {
      inString = !inString;
      result.push(ch);
      i++;
      continue;
    }

    if (inString) {
      result.push(ch);
      i++;
      continue;
    }

    if (ch === '{' || ch === '[') {
      bracketStack.push(ch);
      result.push(ch);
      i++;
      continue;
    }

    if (ch === '}' || ch === ']') {
      if (bracketStack.length > 0) bracketStack.pop();
      result.push(ch);
      i++;
      continue;
    }

    result.push(ch);
    i++;
  }

  let fixed = result.join('');
  // 统一清理：处理移除 KV 对后残留的逗号问题
  fixed = fixed.replace(/,\s*,/g, ',');       // 双逗号 → 单逗号
  fixed = fixed.replace(/,\s*([}\]])/g, '$1'); // 逗号在括号前
  fixed = fixed.replace(/\[\s*,/g, '[');       // 数组开场逗号
  fixed = fixed.replace(/,\s*\]/g, ']');       // 数组结尾逗号

  return fixed;
}

/**
 * 位置引导修复：模型偶发多写转义反斜杠（如 "write\" 本应为 "write"），
 * 利用 JSON.parse 报错位置回溯定位"后接 JSON 结构符"的多余 \" 并删除反斜杠；
 * 每轮删一处后重新解析（最多 4 轮），返回修复后的串（可能仍不可解析，由调用方继续传统修复）
 */
function repairByParsePosition(str) {
  let s = str;
  for (let attempt = 0; attempt < 4; attempt++) {
    let errPos;
    try {
      JSON.parse(s);
      return s;
    } catch (e) {
      const m = /position\s+(\d+)/.exec(e.message);
      if (!m) return s;
      errPos = Number(m[1]);
    }
    // 在报错位置前 40 字符窗口内找最后一个候选：\" 后接 , ] } 或下一个 "key":
    // 候选前一位不能是反斜杠（保护合法 \\\" 序列）；找不到候选则停止
    const winStart = Math.max(0, errPos - 40);
    const win = s.slice(winStart, errPos + 2);
    const re = /(?<!\\)\\"(?=\s*(?:[,}\]]|"(?:[^"\\]|\\.)*"\s*:))/g;
    let rel = -1;
    let mm;
    while ((mm = re.exec(win)) !== null) rel = mm.index;
    if (rel < 0) return s;
    const abs = winStart + rel;
    s = s.slice(0, abs) + '"' + s.slice(abs + 2);
  }
  return s;
}

/**
 * 两阶段解析工具参数：
 * 1. 先尝试标准 JSON.parse
 * 2. 失败后尝试修复常见问题：尾随逗号、未加引号的字符串值、嵌套对象
 * 返回 null 表示所有解析尝试均失败
 */
export function tryParseToolArgs(argsStr) {
  // 如果已经是对象，直接返回（部分模型/SDK 已解析参数）
  if (argsStr && typeof argsStr === 'object') return argsStr;
  if (!argsStr || typeof argsStr !== 'string') return null;

  const trimmed = argsStr.trim();
  if (!trimmed) return null;

  // 阶段 1: 标准 JSON 解析
  try {
    return JSON.parse(trimmed);
  } catch {
    logger.warn('[Background] tool parameterdirectparse failed,attemptrepair...');
  }

  // 安全检查：输入过长（>100KB）跳过正则修复，避免 ReDoS
  if (trimmed.length > 102400) {
    logger.warn('[Background] tool parameteroverlong (' + trimmed.length + ' chars),skip regexrepair');
    return null;
  }

  // 阶段 2: 修复常见问题后重试
  let fixed = trimmed;

  // 2g. 位置引导修复：模型偶发多写转义反斜杠（如 "write\" 本应为 "write"），
  // 利用 JSON.parse 报错位置精准删除多余反斜杠（带解析验证，修好立即返回）
  fixed = repairByParsePosition(fixed);
  try {
    const guided = JSON.parse(fixed);
    logger.debug('[Background] tool parameterposition-guidedrepair successful:', guided);
    return guided;
  } catch {
    // 未完全修复，继续下面的传统修复流程
  }

  // 2a. 移除尾随逗号（对象和数组）
  fixed = fixed.replace(/,\s*([}\]])/g, '$1');

  // 2b. 修复未加引号的字符串值
  // 匹配模式: "key": value 其中 value 是未加引号的中文/英文/数字组合
  // 支持包含空格、特殊字符的值，直到遇到 , 或 } 或换行符
  fixed = fixed.replace(/"([^"]+)":\s*([^",\{\}\[\]]+?)(\s*[,}\]])/g, (match, key, value, delimiter) => {
    const trimmedValue = value.trim();
    // 跳过已经是数字、布尔值、null 的值
    if (/^(true|false|null|-?\d+(\.\d+)?)$/.test(trimmedValue)) {
      return match;
    }
    // 转义值内部的双引号
    const escapedValue = trimmedValue.replace(/"/g, '\\"');
    return `"${key}": "${escapedValue}"${delimiter}`;
  });

  // 2c. 递归修复嵌套对象中的未加引号字符串值
  // 使用深度优先策略：从内层向外层修复，最多迭代 10 次防 ReDoS
  const MAX_FIX_ITERATIONS = 10;
  let prevFixed;
  let fixIterations = 0;
  do {
    prevFixed = fixed;
    fixIterations++;
    fixed = fixed.replace(/"([^"]+)":\s*([^",\{\}\[\]]+?)(\s*[,}\]])/g, (match, key, value, delimiter) => {
      const trimmedValue = value.trim();
      if (/^(true|false|null|-?\d+(\.\d+)?)$/.test(trimmedValue)) {
        return match;
      }
      // 转义值内部的双引号
      const escapedValue = trimmedValue.replace(/"/g, '\\"');
      return `"${key}": "${escapedValue}"${delimiter}`;
    });
  } while (fixed !== prevFixed && fixIterations < MAX_FIX_ITERATIONS);

  if (fixIterations >= MAX_FIX_ITERATIONS && fixed !== prevFixed) {
    logger.warn('[Background] tool parameterrepair iterationreach to limit (' + MAX_FIX_ITERATIONS + ' times),stop repair');
    return null;
  }

  // 2d. 修复已加引号但内部双引号未转义的情况
  // 匹配模式: "key": "value" 其中 value 内部包含未转义的双引号
  fixed = fixed.replace(/"([^"]+)":\s*"([^"]*)(")([^"]*)"/g, (match, key, part1, unescapedQuote, part2) => {
    return `"${key}": "${part1}\\"${part2}"`;
  });

  // 2e. 自动补全缺失的闭合引号和括号（处理 LLM 截断输出）
  fixed = autoCompleteJson(fixed);

  // 2f. 清除数组中混入的对象键值对（LLM 有时把 "key": value 错误放进数组）
  fixed = fixArrayObjectMismatch(fixed);

  // 阶段 2 最终尝试
  try {
    const result = JSON.parse(fixed);
    logger.debug('[Background] tool parameterrepairparse successful:', result);
    return result;
  } catch (e) {
    logger.error('[Background] tool parameterrepairparse also failed:', e, 'after repaircharsstring:', fixed.substring(0, 200));
    return null;
  }
}

/**
 * 创建统一格式的工具返回结果
 * @param {boolean} success - 是否成功
 * @param {string} content - 给大模型读的内容（必须）
 * @param {Object} [extra] - 额外的元数据字段
 * @returns {{ success: boolean, content: string, tool_call_id?: string }}
 */
export function makeResult(success, content, extra = {}) {
  return { success, content, ...extra };
}

/**
 * 创建统一格式的工具错误结果（增量规范版）。
 * 保留旧有 error 字符串与 content 字段以兼容现有链路，同时补充机器可读的 errorCode / retryable / hint。
 * 新工具或后续修改的工具优先使用；不要求存量工具批量迁移。
 * @param {string} errorCode - 机器可读错误码，如 AUTH_FAILED / RATE_LIMITED
 * @param {string} message - 给大模型和用户看的错误信息
 * @param {Object} [options] - 可选配置
 * @param {boolean} [options.retryable=false] - 是否建议重试同一调用
 * @param {string} [options.hint=''] - 下一步处理建议
 * @param {string} [options.content] - 自定义给大模型读的内容；缺省与 message 一致
 * @param {Object} [options.extra={}] - 额外元数据字段（如 tool_call_id）
 * @returns {{ success: false, content: string, error: string, errorCode: string, retryable: boolean, hint?: string }}
 */
export function makeErrorResult(errorCode, message, options = {}) {
  const { retryable = false, hint = '', content, extra = {} } = options;
  const errorMessage = message == null ? '' : String(message);
  const result = {
    success: false,
    content: content !== undefined ? String(content) : errorMessage,
    error: errorMessage,
    errorCode: String(errorCode || 'UNKNOWN_ERROR'),
    retryable: Boolean(retryable),
    ...extra,
  };
  if (hint) result.hint = String(hint);
  return result;
}

/**
 * 安全网：统一工具结果格式为 { success, content, error?, ... }
 * 所有 handler 都应该使用 makeResult() 返回，此函数仅处理异常情况
 */
export function normalizeToolResult(result, toolCallId) {
  if (result && typeof result === 'object' && 'success' in result) {
    // 标准对象格式：补充缺失的 content 和 tool_call_id
    if (!('content' in result)) {
      if (result.message) {
        result.content = result.message;
      } else if (!result.success && result.error) {
        // 失败且有 error 时，将错误信息作为内容展示，确保 LLM 和用户能看到失败原因
        result.content = t('toolHelpers.operationFailed', { error: result.error });
        result.message = result.error;
      } else {
        const { success, error, tool_call_id, ...rest } = result;
        result.content = JSON.stringify(rest);
        result.metadata = rest;
      }
      logger.debug('[Background] toolreturnformatnon-standard (missing content field),auto-filled');
    }
    if (!result.tool_call_id) result.tool_call_id = toolCallId;
    return result;
  }
  if (typeof result === 'string') {
    logger.warn('[Background] toolreturnpurecharsstring but non-standardobject,use instead with  makeResult()');
    return { success: true, content: result, tool_call_id: toolCallId };
  }
  return { success: false, error: t('toolHelpers.unknownResultFormat'), content: '', tool_call_id: toolCallId };
}

/**
 * 解析用户正在使用的活跃标签页（绝不会返回本扩展自身页面）。
 *
 * 独立窗口（面板脱离为 popup）里 `currentWindow` 就是那个弹窗，它的活跃 tab 是
 * side_panel.html 扩展页；把它交给工具会让截图/切换标签页去激活该 tab，从而把
 * 独立窗口提到系统最前、打断用户在其他软件里的工作。
 * 因此这里跳过扩展页面，回退到最近聚焦的普通浏览器窗口的活跃页。
 * @returns {Promise<chrome.tabs.Tab|null>}
 */
export function getActiveUserTab() {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs && tabs[0];
      if (tab?.id != null && !isExtensionPageUrl(tab.url)) {
        resolve(tab);
        return;
      }
      // chrome.windows 在部分测试/受限环境里不存在：按“无可用普通窗口”处理，
      // 不能把异常抛进 Promise executor（会让调用方拿到未捕获错误）
      if (!chrome.windows?.getAll) {
        resolve(null);
        return;
      }
      chrome.windows.getAll({ populate: true }, (wins) => {
        if (chrome.runtime.lastError) {
          resolve(null);
          return;
        }
        const pickActive = (win) => {
          const active = (win?.tabs || []).find((t) => t.active);
          resolve(active?.id != null && !isExtensionPageUrl(active.url) ? active : null);
        };
        const candidates = (wins || []).filter((w) => w.type === 'normal');
        const focusedWin = candidates.find((w) => w.focused);
        if (focusedWin) {
          pickActive(focusedWin);
          return;
        }
        // 没有任何普通窗口处于焦点时（脱离窗口场景的常态），枚举顺序并不等于最近使用
        // 顺序：用最近聚焦的普通窗口替代“取列表首项”，避免工具作用到无关窗口的页面。
        if (!chrome.windows?.getLastFocused) {
          resolve(null);
          return;
        }
        chrome.windows.getLastFocused({ populate: true, windowTypes: ['normal'] }, (lastWin) => {
          if (chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          pickActive(lastWin);
        });
      });
    });
  });
}

/**
 * 获取当前活跃标签页 ID（跳过本扩展页面，见 getActiveUserTab）
 */
export async function getActiveTabId() {
  const tab = await getActiveUserTab();
  return tab?.id ?? null;
}

/**
 * 向 Content Script 发送消息，失败时自动注入并重试
 * @param {number} tabId - 目标标签页 ID
 * @param {Object} message - 要发送的消息（需包含 type 字段）
 * @param {string} toolCallId - 工具调用 ID
 * @returns {Promise<Object>} 带有 tool_call_id 的结果对象
 */
export async function sendToContentScriptWithRetry(tabId, message, toolCallId) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, message, (response) => {
      if (chrome.runtime.lastError) {
        const errorMsg = chrome.runtime.lastError.message;
        logger.warn('[Background] sendmessage to  content script failed:', errorMsg);

        chrome.tabs.get(tabId, (tab) => {
          if (chrome.runtime.lastError || !tab) {
            resolve({ success: false, error: t('toolHelpers.cannotAccessTab', { message: errorMsg }), tool_call_id: toolCallId });
            return;
          }

          const url = tab.url || '';
          if (url.startsWith('chrome://') || url.startsWith('chrome-extension://') || url.startsWith('about:')) {
            resolve({ success: false, error: t('toolHelpers.cannotUseOnSystemPage', { url }), tool_call_id: toolCallId });
            return;
          }

          logger.debug('[Background] attempt autoinject content script  to  Tab:', tabId);
          const manifest = chrome.runtime.getManifest();
          const contentJsFiles = manifest.content_scripts?.[0]?.js || [];
          const contentFileIdx = contentJsFiles.findIndex(f => /content/i.test(f) && f.endsWith('.js'));
          if (contentFileIdx === -1) {
            resolve({ success: false, error: t('toolHelpers.contentScriptNotFound'), tool_call_id: toolCallId });
            return;
          }
          const contentFilePath = contentJsFiles[contentFileIdx];
          // 直接注入包内脚本文件（与 tool-executor 一致），不向页面插入 script 标签，
          // 避免被误判为动态加载外部代码
          chrome.scripting.executeScript({
            target: { tabId: tabId },
            files: [contentFilePath]
          })
            .then(() => {
              logger.debug('[Background] Content script inject successful, retrysendmessage');
              setTimeout(() => {
                chrome.tabs.sendMessage(tabId, message, (retryResponse) => {
                  if (chrome.runtime.lastError) {
                    logger.warn('[Background] retrysendmessage also failed:', chrome.runtime.lastError.message);
                    resolve({ success: false, error: chrome.runtime.lastError.message, tool_call_id: toolCallId });
                  } else {
                    resolve({ ...retryResponse, tool_call_id: toolCallId });
                  }
                });
              }, 500);
            })
            .catch(err => {
              logger.error('[Background] inject content script failed:', err);
              resolve({ success: false, error: t('toolHelpers.injectContentScriptFailed', { message: err.message }), tool_call_id: toolCallId });
            });
        });
      } else {
        resolve({ ...response, tool_call_id: toolCallId });
      }
    });
  });
}
