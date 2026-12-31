// utils.js - 工具函数集合

import state from './state.js';
import { getAgent, getAllAgents } from './agent-store.js';
import { DEFAULT_REACT_CONFIG } from '../background/constants.js';
import { decodeSecret } from '../shared/secret.js';
import { getState as getModelProfilesState } from '../shared/model-profiles.js';
import { getEffectiveWorkdir } from '../shared/workdir-scope.js';
import { getProjectPrompt } from './project-context.js';
import { isExtensionPageUrl } from '../shared/utils.js';
import logger from '../shared/logger.js';
import { t, registerTranslations, getLanguage } from '../shared/i18n.js';

registerTranslations('zh', {
  util: {
    cmdHintPowerShell: '（请使用 PowerShell 语法，如 `Get-ChildItem`、`Set-Content`、`Remove-Item` 等）',
    cmdHintCmd: '（请使用 CMD 语法，如 `dir`、`echo`、`del` 等）',
    cmdHintGitBash: '（请使用 Unix 命令，如 `ls`、`cat`、`rm` 等，路径使用正斜杠 `/`）',
    cmdHintPowerShellShort: '（请使用 PowerShell 语法）',
    cmdHintUnix: '（请使用 Unix 命令，如 `ls`、`cat`、`rm` 等）',
    cmdExecEnvTitle: '## 命令执行环境',
    cmdExecOsShell: '**操作系统/Shell**',
    cmdExecWorkdir: '工作目录',
    cmdExecWorkdirUnset: '未设置',
    assistantTerm: '- **助手**：用户创建的 AI 智能体，每个助手有独立的系统提示词和工具权限，可独立工作或被其他助手调度执行子任务',
    noDesc: '无描述',
    subDispatchTitle: '## 子助手调度',
    subDispatchDesc: '使用 dispatch_task(subAgentId, task) 分派子任务给其他助手执行，支持并行调用。',
    subDispatchAvailable: '可用子助手：',
    agentTerm: '- **代理**：远端执行服务，提供文件操作、命令执行等能力。可通过 manage_agent 工具查询或切换代理',
    agentHostLabel: '- 代理主机地址：',
    agentHostHint: '（访问代理端服务时请优先使用此地址）',
    terminologyTitle: '## 术语定义',
    taskPlanningTitle: '## 任务拆解',
    taskPlanningDesc: '复杂任务（多步骤、有依赖）拆解为子任务，通常 2-6 个、最多不超过 8 个；简单任务（1-2 步即可完成）直接执行，不要为凑数而拆分。使用 plan_task(taskDescription, subtasks) 提交方案。重要：调用 plan_task 时必须单独调用，同一轮响应中不要同时返回其他工具调用；其他想执行的动作请编入子任务描述，由子任务执行。',
    artifactDeclTitle: '## 文件产物声明',
    artifactDeclDesc: '当本次任务通过脚本或命令在工作目录内创建/修改了文件（尤其是运行时才确定路径的文件，如带日期的报表），请在最终回答末尾各用一行声明每个产物，格式严格为：[[artifact:相对工作目录或绝对路径|可选中文说明]]。示例：[[artifact:报表_2026-10-20.xlsx|书签统计报表]]。只列本次真实产生的文件，不要虚构、不要列未生成的文件；说明可省略。这些标记不会展示给用户。',
    completionReportTitle: '## 完成情况汇报',
    completionReportDesc: '- 计划、讨论、建议不等于已执行：只有拿到工具结果，才用完成时态（已修改 / 已修复 / 已删除）。\n- 上下文压缩后的摘要可能把计划写成「已完成」，以工具记录和文件当前内容为准；不确定就重新查看目标文件。\n- 分析、评审、解释、给建议不涉及执行，直接回答即可。',
    memoryTitle: '## 记忆',
    memoryRules: '- 统一工具 agent_memory，通过 action 区分：store(增删改)/recall(检索)/manage(审查清理)\n- store: subAction=add需type+content，update需memoryId+type，**delete仅需memoryId无需type**。**删除前先recall查id**\n- recall: query用关键词(如"考试")，不用完整句子。可选memoryType和limit\n- manage: subAction=review审查价值，compact清理低价值\n- 存长期价值信息，加tags和importance(1-10)便于检索\n- importance语义：8-10=跨对话高频相关（环境约束/技术偏好/工作习惯），会常驻系统提示词；5-7=窄场景重要信息（项目详情/配置记录），按需召回；1-4=低价值\n- 不存凭据原文（密码/授权码/密钥），只存位置指针（如"授权码存于 xxx/.env"）',
    importanceLabel: '重要性',
    tagsLabel: '标签',
    permanentNotesTitle: '## 永久注意事项',
    permanentNotesMore: '> 另有 {count} 条历史记忆（涵盖：{topics} 等主题）。回答涉及本机环境、已装工具/技能、历史项目、个人偏好或过往记录的问题前，先调用 agent_memory 检索（action=recall）再作答；不确定时宁可多召回一次。',
    permanentNotesMoreNoTopics: '> 另有 {count} 条历史记忆。回答涉及本机环境、已装工具/技能、历史项目、个人偏好或过往记录的问题前，先调用 agent_memory 检索（action=recall）再作答；不确定时宁可多召回一次。',
    currentEnvTitle: '## 当前环境',
    currentTimeLabel: '当前时间：',
    browserLabel: '浏览器：Chrome 扩展 (Side Panel)',
    defaultPromptIntro: 'AI Helper：IT技术助手。',
    capabilityTitle: '## 能力',
    capabilityDesc: '编程开发与调试（Java/Python/JavaScript/Go/C++）、架构优化、性能调优、代码审查、文档编写、浏览器工具调用',
    taskPlanningJoin: '、任务规划',
    requirementTitle: '## 要求',
    requirementDesc: '精准技术术语，代码示例可运行，Markdown格式，方案可落地，不生成安全违规代码',
    envTitle: '## 环境',
  },
});

registerTranslations('en', {
  util: {
    cmdHintPowerShell: '(Use PowerShell syntax, e.g. `Get-ChildItem`, `Set-Content`, `Remove-Item`, etc.)',
    cmdHintCmd: '(Use CMD syntax, e.g. `dir`, `echo`, `del`, etc.)',
    cmdHintGitBash: '(Use Unix commands, e.g. `ls`, `cat`, `rm`, etc. Use forward slashes `/` for paths)',
    cmdHintPowerShellShort: '(Use PowerShell syntax)',
    cmdHintUnix: '(Use Unix commands, e.g. `ls`, `cat`, `rm`, etc.)',
    cmdExecEnvTitle: '## Command Execution Environment',
    cmdExecOsShell: '**OS/Shell**',
    cmdExecWorkdir: 'Working directory',
    cmdExecWorkdirUnset: 'not set',
    assistantTerm: '- **Assistant**: An AI agent created by the user. Each assistant has its own system prompt and tool permissions, and can work independently or be dispatched by other assistants to perform subtasks',
    noDesc: 'No description',
    subDispatchTitle: '## Sub-assistant Dispatch',
    subDispatchDesc: 'Use dispatch_task(subAgentId, task) to dispatch subtasks to other assistants. Parallel calls are supported.',
    subDispatchAvailable: 'Available sub-assistants:',
    agentTerm: '- **Agent**: A remote execution service that provides file operations, command execution, and other capabilities. Use the manage_agent tool to query or switch agents',
    agentHostLabel: '- Agent host: ',
    agentHostHint: '(Please use this address first when accessing agent services)',
    terminologyTitle: '## Terminology',
    taskPlanningTitle: '## Task Decomposition',
    taskPlanningDesc: 'Break down complex tasks (multi-step, with dependencies) into subtasks — typically 2-6, at most 8; execute simple tasks (doable in 1-2 steps) directly and never split just to hit a count. Use plan_task(taskDescription, subtasks) to submit the plan. Important: when calling plan_task, call it alone — do not return other tool calls in the same turn; put any other intended actions into the subtask descriptions for the subtasks to execute.',
    artifactDeclTitle: '## File Artifact Declaration',
    artifactDeclDesc: 'When this task creates/modifies files in the working directory via scripts or commands (especially paths only determined at runtime, e.g. dated reports), append one line per artifact at the very end of your final answer, strictly formatted as: [[artifact:workspace-relative or absolute path|optional note]]. Example: [[artifact:report_2026-10-20.xlsx|bookmark stats report]]. List only files truly produced this task; never fabricate or declare files that were not generated; the note is optional. These markers are not shown to the user.',
    completionReportTitle: '## Completion Reporting',
    completionReportDesc: '- A plan, discussion, or suggestion is NOT an executed action: use past tense (modified / fixed / deleted) only when a tool result is available.\n- After context compaction, a summary may describe plans as "completed"; trust tool records and the current file content instead, and re-read the target file when unsure.\n- Analysis, review, explanation, and advice involve no execution — answer directly.',
    memoryTitle: '## Memory',
    memoryRules: '- Unified tool agent_memory, distinguished by action: store (add/update/delete) / recall (retrieve) / manage (review/cleanup)\n- store: subAction=add requires type+content, update requires memoryId+type, **delete only requires memoryId (no type)**. **Always recall first to find the id before deleting**\n- recall: use keywords for query (e.g. "exam"), not full sentences. Optional memoryType and limit\n- manage: subAction=review to assess value, compact to clean up low-value entries\n- Store long-term valuable information; add tags and importance (1-10) for easier retrieval\n- importance semantics: 8-10 = relevant across most conversations (environment constraints / tech preferences / work habits), always injected into the system prompt; 5-7 = important but narrow-scope info (project details / config records), retrieved on demand; 1-4 = low value\n- Never store raw credentials (passwords / auth codes / keys); store only a location pointer (e.g. "auth code lives in xxx/.env")',
    importanceLabel: 'Importance',
    tagsLabel: 'Tags',
    permanentNotesTitle: '## Permanent Notes',
    permanentNotesMore: '> There are {count} more historical memories (covering: {topics}, etc.). Before answering questions about the local environment, installed tools/skills, past projects, personal preferences, or prior records, retrieve them first via agent_memory (action=recall); when unsure, recall once more rather than skip.',
    permanentNotesMoreNoTopics: '> There are {count} more historical memories. Before answering questions about the local environment, installed tools/skills, past projects, personal preferences, or prior records, retrieve them first via agent_memory (action=recall); when unsure, recall once more rather than skip.',
    currentEnvTitle: '## Current Environment',
    currentTimeLabel: 'Current time: ',
    browserLabel: 'Browser: Chrome Extension (Side Panel)',
    defaultPromptIntro: 'AI Helper: IT Technical Assistant.',
    capabilityTitle: '## Capabilities',
    capabilityDesc: 'Programming & debugging (Java/Python/JavaScript/Go/C++), architecture optimization, performance tuning, code review, documentation, browser tool calls',
    taskPlanningJoin: ', task planning',
    requirementTitle: '## Requirements',
    requirementDesc: 'Precise technical terminology, runnable code examples, Markdown format, actionable solutions, no security-violating code',
    envTitle: '## Environment',
  },
});

/**
 * 显示 Toast 提示
 * @param {string} message - 提示消息
 * @param {string} type - 提示类型：success, error, warning, info
 * @param {number} duration - 显示时长（毫秒），默认 3000
 */
export function showToast(message, type = 'info', duration = 3000) {
  const container = document.getElementById('toastContainer');
  if (!container) return;
  
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  
  container.appendChild(toast);
  
  // 触发动画
  requestAnimationFrame(() => {
    toast.classList.add('toast-show');
  });
  
  // 自动移除
  setTimeout(() => {
    toast.classList.remove('toast-show');
    setTimeout(() => {
      if (toast.parentNode) {
        toast.parentNode.removeChild(toast);
      }
    }, 300);
  }, duration);
}

/**
 * 自动调整输入框高度（滚动时不调整）
 * 单行内容时移除 inline height，让 CSS min-height 统一处理，避免中英文 scrollHeight 差异导致抖动
 */
export function adjustInputHeight() {
  const userInput = document.getElementById('userInput');
  if (!userInput || state.isScrolling) return;
  userInput.style.height = 'auto';
  const scrollH = userInput.scrollHeight;
  // 单行内容时移除 inline height，让 CSS min-height 统一处理，避免中英文 scrollHeight 差异导致抖动
  // （单行 scrollHeight ≈ 8×2 padding + 18 行高 ≈ 34，阈值 40 留余量，与 min-height:34px 匹配）
  if (scrollH <= 40) {
    userInput.style.height = '';
  } else {
    userInput.style.height = Math.min(scrollH, 100) + 'px';
  }
  // 同步更新下拉弹出框定位（输入框高度变化后，下拉框需要跟着调整）
  updateDropdownPosition();
}

/**
 * 根据 input-wrapper 实际高度，动态设置弹出下拉框的 bottom 定位
 * 通过 CSS 变量 --dropdown-bottom 传递给 .prompt-dropdown
 */
export function updateDropdownPosition() {
  const inputWrapper = document.querySelector('.input-wrapper');
  const inputContainer = document.querySelector('.input-container');
  if (!inputWrapper || !inputContainer) return;
  const wrapperRect = inputWrapper.getBoundingClientRect();
  const containerRect = inputContainer.getBoundingClientRect();
  // input-wrapper 顶边 距离 input-container 底边 的距离
  const bottomOffset = containerRect.bottom - wrapperRect.top + 8;
  inputContainer.style.setProperty('--dropdown-bottom', bottomOffset + 'px');
}

/**
 * HTML 转义
 */
export function escapeHtml(text) {
  if (!text) return '';
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

/**
 * 同步下拉 Tab 栏实际高度到父容器 CSS 变量 --dropdown-tabs-height。
 * Tab 栏在窄面板/长文案下会换行变高，吸顶 header 与 scroll-padding 依赖该值避免遮挡。
 * @param {HTMLElement|string} tabsElOrId
 */
export function syncDropdownTabsHeight(tabsElOrId) {
  const tabsEl = typeof tabsElOrId === 'string' ? document.getElementById(tabsElOrId) : tabsElOrId;
  if (!tabsEl) return;
  const dropdown = tabsEl.closest('.prompt-dropdown');
  if (!dropdown) return;
  const height = tabsEl.offsetHeight;
  if (height > 0) {
    dropdown.style.setProperty('--dropdown-tabs-height', `${height}px`);
  }
}

export function escapeAttr(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * 格式化时长：按就近原则选择单一单位（ms/s/min/h）
 * - 最多保留 1 位小数，无小数时不显示小数点
 * - 例：980ms → "980ms"，1500ms → "1.5s"，2000ms → "2s"，90000ms → "1.5min"，120000ms → "2min"
 */
export function formatDuration(ms) {
  if (!ms || ms < 0) return '0ms';
  // 按就近原则选取单位：相邻单位阈值附近，值越小用更小单位更直观
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60000) return `${_oneDecimal(ms / 1000)}s`;
  if (ms < 3600000) return `${_oneDecimal(ms / 60000)}min`;
  return `${_oneDecimal(ms / 3600000)}h`;
}

/**
 * 格式化为最多一位小数；整数时不显示小数点
 */
function _oneDecimal(n) {
  const rounded = Math.round(n * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function _pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * 对话消息时间戳的智能短格式：
 * - 今天：14:32
 * - 今年内（中文）：9月12日 14:32 /（英文）：Sep 12, 14:32
 * - 更早（中文）：2025/12/3 14:32 /（英文）：12/03/2025, 14:32
 * 无法解析的时间返回空字符串
 */
export function formatChatTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const hm = `${_pad2(d.getHours())}:${_pad2(d.getMinutes())}`;
  const now = new Date();
  const isZh = getLanguage() !== 'en';

  const sameDay = d.getFullYear() === now.getFullYear()
    && d.getMonth() === now.getMonth()
    && d.getDate() === now.getDate();
  if (sameDay) return hm;

  if (isZh) {
    if (d.getFullYear() === now.getFullYear()) {
      return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
    }
    return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${hm}`;
  }

  if (d.getFullYear() === now.getFullYear()) {
    return `${d.toLocaleString('en-US', { month: 'short' })} ${d.getDate()}, ${hm}`;
  }
  return `${d.getFullYear()}/${_pad2(d.getMonth() + 1)}/${_pad2(d.getDate())}, ${hm}`;
}

/**
 * 对话消息时间戳的完整格式（用于 hover title）：
 * 中文：2026年9月15日 14:32:08 / 英文：2026-09-15 14:32:08
 */
export function formatChatTimeFull(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const hms = `${_pad2(d.getHours())}:${_pad2(d.getMinutes())}:${_pad2(d.getSeconds())}`;
  if (getLanguage() !== 'en') {
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${hms}`;
  }
  return `${d.getFullYear()}-${_pad2(d.getMonth() + 1)}-${_pad2(d.getDate())} ${hms}`;
}

/**
 * 格式化 Token 数量：紧凑显示，大数字用 K/M 缩写
 * 例：500 → "500"，1200 → "1.2K"，15000 → "15K"，1200000 → "1.2M"
 */
export function formatTokenCount(n) {
  if (!n || n <= 0) return '0';
  if (n < 1000) return String(n);
  if (n < 10000) return (Math.round(n / 100) / 10) + 'K';
  if (n < 1000000) return Math.round(n / 1000) + 'K';
  return (Math.round(n / 100000) / 10) + 'M';
}

/**
 * 格式化 Token 数量：完整显示，带千位分隔符
 */
export function formatTokenFull(n) {
  if (!n && n !== 0) return '0';
  return Number(n).toLocaleString('en-US');
}

/**
 * 从 executionLog 汇总 Token 消耗
 * @param {Array} executionLog
 * @returns {{ promptTokens: number, completionTokens: number, totalTokens: number }}
 */
export function aggregateTokenUsage(executionLog) {
  if (!executionLog || !Array.isArray(executionLog)) return null;
  let promptTokens = 0, completionTokens = 0, totalTokens = 0;
  let hasData = false;
  for (const entry of executionLog) {
    const usage = entry.apiResponse?.tokenUsage;
    if (usage) {
      promptTokens += usage.prompt_tokens || 0;
      completionTokens += usage.completion_tokens || 0;
      // 部分模型不返回 total_tokens，用输入+输出兜底（与划词面板计算方式一致）
      totalTokens += usage.total_tokens || ((usage.prompt_tokens || 0) + (usage.completion_tokens || 0));
      hasData = true;
    }
  }
  return hasData ? { promptTokens, completionTokens, totalTokens } : null;
}

// Token 弹窗 i18n 翻译
registerTranslations('zh', {
  tokenPopup: {
    title: 'Token 消耗明细',
    total: '总计',
    input: '输入',
    output: '输出',
    inputUnit: 'tokens',
    outputUnit: 'tokens',
    percent: '{p}%',
    balanceTitle: 'DeepSeek 账户余额',
    balanceHelpLabel: '余额说明',
    balanceScopeHint: '仅统计本轮实际使用模型所属的官方 DeepSeek 账户',
    balanceTotal: '总余额',
    balanceGranted: '赠送余额',
    balanceToppedUp: '充值余额',
    balanceLoading: '查询中...',
  }
});
registerTranslations('en', {
  tokenPopup: {
    title: 'Token Usage Details',
    total: 'Total',
    input: 'Input',
    output: 'Output',
    inputUnit: 'tokens',
    outputUnit: 'tokens',
    percent: '{p}%',
    balanceTitle: 'DeepSeek Account Balance',
    balanceHelpLabel: 'Balance info',
    balanceScopeHint: 'Official DeepSeek account used by this turn only',
    balanceTotal: 'Total Balance',
    balanceGranted: 'Granted',
    balanceToppedUp: 'Topped Up',
    balanceLoading: 'Loading...',
  }
});

/**
 * 显示 Token 消耗明细弹窗
 * @param {{ promptTokens: number, completionTokens: number, totalTokens: number }} tokenSummary
 * @param {HTMLElement} anchorEl - 点击的锚点元素，弹窗定位在其附近
 * @param {{ model?: string, providerProfileId?: string, providerName?: string }|null} turnModelInfo
 *   本轮实际使用的模型/厂商信息；用于决定是否展示及查询哪个官方 DeepSeek 账户余额
 */
export function showTokenPopup(tokenSummary, anchorEl, turnModelInfo = null) {
  if (!tokenSummary) return;

  // 关闭已有弹窗
  const existing = document.querySelector('.token-detail-popup');
  if (existing) {
    existing.remove();
    // 如果点击的是同一个锚点，则只是关闭
    if (anchorEl._tokenPopupOpen) {
      anchorEl._tokenPopupOpen = false;
      return;
    }
  }

  // 重置其他锚点状态
  document.querySelectorAll('[data-token-popup-open]').forEach(el => {
    el._tokenPopupOpen = false;
    el.removeAttribute('data-token-popup-open');
  });

  const { promptTokens, completionTokens, totalTokens } = tokenSummary;
  const inputPercent = totalTokens > 0 ? Math.round(promptTokens / totalTokens * 100) : 0;
  const outputPercent = totalTokens > 0 ? Math.round(completionTokens / totalTokens * 100) : 0;

  const popup = document.createElement('div');
  popup.className = 'token-detail-popup';
  popup.innerHTML = `
    <div class="token-popup-header">
      <span class="token-popup-title">${t('tokenPopup.title')}</span>
      <button class="token-popup-close" aria-label="${t('common.close')}">×</button>
    </div>
    <div class="token-popup-body">
      <div class="token-popup-row token-popup-total">
        <span class="token-popup-label">${t('tokenPopup.total')}</span>
        <span class="token-popup-value">${formatTokenFull(totalTokens)}</span>
      </div>
      <div class="token-popup-divider"></div>
      <div class="token-popup-row">
        <span class="token-popup-label">${t('tokenPopup.input')}</span>
        <div class="token-popup-right">
          <span class="token-popup-value">${formatTokenFull(promptTokens)}</span>
          <span class="token-popup-percent">${inputPercent}%</span>
        </div>
      </div>
      <div class="token-popup-row">
        <span class="token-popup-label">${t('tokenPopup.output')}</span>
        <div class="token-popup-right">
          <span class="token-popup-value">${formatTokenFull(completionTokens)}</span>
          <span class="token-popup-percent">${outputPercent}%</span>
        </div>
      </div>
      <div class="token-popup-balance-section" style="display:none;">
        <div class="token-popup-divider"></div>
        <div class="token-popup-balance-header">
          <span class="token-popup-balance-title">${t('tokenPopup.balanceTitle')}</span>
          <button class="token-popup-balance-help" type="button" aria-label="${t('tokenPopup.balanceHelpLabel')}">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
            <span class="token-popup-balance-tooltip" role="tooltip"></span>
          </button>
        </div>
        <div class="token-popup-balance-content">
          <span class="token-popup-balance-loading">${t('tokenPopup.balanceLoading')}</span>
        </div>
      </div>
    </div>
  `;

  // 定位：放在锚点元素上方或下方
  // 划词浮层（z-index:10009）内的 token 标签点击时，明细弹窗需高于浮层才能被看到
  if (anchorEl.closest?.('.selection-answer-popup')) {
    popup.style.zIndex = '10012';
  }
  document.body.appendChild(popup);

  const rect = anchorEl.getBoundingClientRect();
  const popupRect = popup.getBoundingClientRect();
  const viewportHeight = window.innerHeight;

  // 优先显示在锚点上方
  let top, left;
  if (rect.top - popupRect.height - 8 > 0) {
    top = rect.top - popupRect.height - 8;
  } else {
    top = rect.bottom + 8;
  }

  left = rect.left + rect.width / 2 - popupRect.width / 2;
  // 边界约束
  left = Math.max(8, Math.min(left, window.innerWidth - popupRect.width - 8));
  if (top + popupRect.height > viewportHeight - 8) {
    top = viewportHeight - popupRect.height - 8;
  }

  popup.style.top = top + 'px';
  popup.style.left = left + 'px';

  // 标记锚点
  anchorEl._tokenPopupOpen = true;
  anchorEl.setAttribute('data-token-popup-open', '');

  // 关闭按钮
  const closeBtn = popup.querySelector('.token-popup-close');
  closeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    popup.remove();
    anchorEl._tokenPopupOpen = false;
    anchorEl.removeAttribute('data-token-popup-open');
  });

  // 点击外部关闭
  const outsideHandler = (e) => {
    if (!popup.contains(e.target) && !anchorEl.contains(e.target)) {
      popup.remove();
      anchorEl._tokenPopupOpen = false;
      anchorEl.removeAttribute('data-token-popup-open');
      document.removeEventListener('click', outsideHandler, true);
    }
  };
  // 延迟添加，避免当前点击事件立即触发
  setTimeout(() => {
    document.addEventListener('click', outsideHandler, true);
  }, 0);

  // 仅当本轮实际使用的是官方 DeepSeek 模型时，才异步查询对应官方账户余额；
  // 第三方厂商模型 / 其他模型 / 查询失败时自动隐藏余额区块，避免余额与模型对不上
  const resolvedTurnModelInfo = turnModelInfo || _getTurnModelInfoFromAnchor(anchorEl);
  _fetchDeepSeekBalance(popup, resolvedTurnModelInfo);
}

/**
 * 从主会话消息 DOM 上读取本轮实际使用的模型/厂商信息：
 * 临时指定过的模型/厂商会记录在对应 user 消息的 dataset 上，未记录时返回 null 走当前激活配置兜底。
 */
function _getTurnModelInfoFromAnchor(anchorEl) {
  try {
    const msgEl = anchorEl?.closest?.('.message');
    if (!msgEl) return null;
    let userEl = msgEl.classList?.contains('user') ? msgEl : null;
    if (!userEl) {
      let prev = msgEl.previousElementSibling;
      while (prev && !prev.classList?.contains('message')) prev = prev.previousElementSibling;
      if (prev && prev.classList?.contains('user')) userEl = prev;
    }
    if (!userEl) return null;
    const model = userEl.dataset?.usedModel || '';
    const providerProfileId = userEl.dataset?.usedProviderId || '';
    if (!model && !providerProfileId) return null;
    return { model, providerProfileId };
  } catch {
    return null;
  }
}

/**
 * 解析本轮余额查询目标：只有「本轮实际模型 = deepseek」且「所属厂商 apiBase = DeepSeek 官方域名」才返回
 * @param {{ model?: string, providerProfileId?: string, providerName?: string }|null} turnModelInfo
 * @returns {Promise<{ apiBase: string, apiKey: string, modelName: string, providerName: string }|null>}
 */
async function _resolveDeepSeekBalanceTarget(turnModelInfo) {
  const hasTurnInfo = !!(turnModelInfo && (turnModelInfo.model || turnModelInfo.providerProfileId));
  if (hasTurnInfo) {
    const rawModel = String(turnModelInfo.model || '');
    if (rawModel && !rawModel.toLowerCase().includes('deepseek')) return null;

    if (turnModelInfo.providerProfileId) {
      // 指定了厂商：以该厂商配置为准（临时模型跨厂商 / 历史轮次）
      try {
        const profilesState = await getModelProfilesState();
        const profile = profilesState.profiles.find(p => p.id === turnModelInfo.providerProfileId);
        if (!profile) return null;
        const apiBase = (profile.apiBase || 'https://api.deepseek.com').replace(/\/+$/, '');
        if (!apiBase.includes('deepseek.com')) return null;
        const modelName = rawModel || profile.modelName || '';
        const profileModel = String(profile.modelName || '').toLowerCase();
        if (!modelName.toLowerCase().includes('deepseek') && !profileModel.includes('deepseek')) return null;
        const apiKey = decodeSecret(profile.apiKey);
        if (!apiKey) return null;
        return {
          apiBase,
          apiKey,
          modelName,
          providerName: profile.name || turnModelInfo.providerName || 'DeepSeek',
        };
      } catch {
        return null;
      }
    }

    // 仅有本轮模型名：必须当前激活厂商本身是 DeepSeek 官方才可能查询余额
    try {
      const config = await chrome.storage.local.get(['apiBase', 'apiKey']);
      const apiBase = (config.apiBase || 'https://api.deepseek.com').replace(/\/+$/, '');
      if (!apiBase.includes('deepseek.com')) return null;
      const apiKey = decodeSecret(config.apiKey);
      if (!apiKey) return null;
      let providerName = 'DeepSeek';
      try {
        const profilesState = await getModelProfilesState();
        const active = profilesState.profiles.find(p => p.id === profilesState.activeProfileId);
        if (active?.name) providerName = active.name;
      } catch { /* 读取名称失败不影响查询 */ }
      return { apiBase, apiKey, modelName: rawModel, providerName };
    } catch {
      return null;
    }
  }

  // 兼容未携带轮次信息的旧入口：按当前激活配置判断
  try {
    const config = await chrome.storage.local.get(['apiBase', 'apiKey', 'modelName']);
    const model = (config.modelName || '').toLowerCase();
    const apiBase = (config.apiBase || 'https://api.deepseek.com').replace(/\/+$/, '');
    if (!model.includes('deepseek') || !apiBase.includes('deepseek.com')) return null;
    const apiKey = decodeSecret(config.apiKey);
    if (!apiKey) return null;
    let providerName = 'DeepSeek';
    try {
      const profilesState = await getModelProfilesState();
      const active = profilesState.profiles.find(p => p.id === profilesState.activeProfileId);
      if (active?.name) providerName = active.name;
    } catch { /* 读取名称失败不影响查询 */ }
    return { apiBase, apiKey, modelName: config.modelName || '', providerName };
  } catch {
    return null;
  }
}

/**
 * 查询 DeepSeek 账户余额并更新弹窗 UI
 * 严格按本轮实际模型与所属官方厂商判定；查询失败时隐藏余额区块
 */
async function _fetchDeepSeekBalance(popup, turnModelInfo) {
  const balanceSection = popup.querySelector('.token-popup-balance-section');
  if (!balanceSection) return;
  // 失败即隐藏：余额区块仅在官方接口查询成功且有数据时展示
  const hideSection = () => {
    balanceSection.style.display = 'none';
  };

  try {
    const target = await _resolveDeepSeekBalanceTarget(turnModelInfo);
    if (!target) return;

    // 收敛说明：模型/厂商与长描述收进标题旁的帮助图标，悬停/聚焦时展示，避免标题下多行小字
    const tooltipEl = popup.querySelector('.token-popup-balance-tooltip');
    if (tooltipEl) {
      const scopeParts = [target.providerName, target.modelName].filter(Boolean);
      const metaHtml = scopeParts.length
        ? `<span class="token-popup-balance-tooltip-meta">${escapeHtml(scopeParts.join(' · '))}</span>`
        : '';
      tooltipEl.innerHTML = `${metaHtml}<span class="token-popup-balance-tooltip-desc">${escapeHtml(t('tokenPopup.balanceScopeHint'))}</span>`;
    }
    balanceSection.style.display = '';

    const resp = await fetch(`${target.apiBase}/user/balance`, {
      method: 'GET',
      headers: { 'Authorization': `Bearer ${target.apiKey}` }
    });

    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();

    if (!data.is_available || !data.balance_infos?.length) {
      hideSection();
      return;
    }

    const info = data.balance_infos[0];
    const currency = info.currency || 'CNY';
    const content = balanceSection.querySelector('.token-popup-balance-content');
    content.innerHTML = `
      <div class="token-popup-row token-popup-total">
        <span class="token-popup-label">${t('tokenPopup.balanceTotal')}</span>
        <span class="token-popup-value token-popup-balance-value">${info.total_balance} ${currency}</span>
      </div>
      <div class="token-popup-row">
        <span class="token-popup-label">${t('tokenPopup.balanceToppedUp')}</span>
        <span class="token-popup-value token-popup-balance-sub">${info.topped_up_balance} ${currency}</span>
      </div>
      <div class="token-popup-row">
        <span class="token-popup-label">${t('tokenPopup.balanceGranted')}</span>
        <span class="token-popup-value token-popup-balance-sub">${info.granted_balance} ${currency}</span>
      </div>
    `;
  } catch (e) {
    console.warn('[TokenPopup] Failed to fetch DeepSeek balance:', e);
    hideSection();
  }
}

/**
 * 获取状态文本
 */
export function getStatusText(status) {
  const statusMap = {
    'success': t('common.statusSuccess'),
    'failed': t('common.statusFailed'),
    'processing': t('common.statusProcessing')
  };
  return statusMap[status] || status;
}

/**
 * 复制到剪贴板
 */
/**
 * chrome.storage.local.get 的 Promise 封装，带错误与超时兜底。
 * 扩展上下文失效 / 回调不触发时按空结果返回，避免 await 方永久挂起。
 * @param {string|string[]} keys
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<object>} 读取结果；任何异常都返回 {}
 */
export function storageGetLocal(keys, options = {}) {
  const timeoutMs = options.timeoutMs ?? 1500;
  try {
    const storage = globalThis.chrome?.storage?.local;
    if (!storage) return Promise.resolve({});
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value || {});
      };
      const timer = setTimeout(() => finish({}), timeoutMs);
      try {
        storage.get(keys, (result) => {
          const lastError = globalThis.chrome?.runtime?.lastError;
          finish(lastError ? {} : (result || {}));
        });
      } catch {
        finish({});
      }
    });
  } catch {
    return Promise.resolve({});
  }
}

// ==================== 文件存在性批量检查 ====================
// 切换/批量渲染会话时，每条消息都会各发一次 CHECK_FILES_EXIST；
// 这里把同一时间窗口（30ms）内的路径合并成一次 IPC，再按路径把结果分发给调用方。
// 失败/不可用时返回空对象，调用方沿用各自原有的降级策略。
const FILE_CHECK_BATCH_MS = 30;
let fileCheckWaiters = []; // [{ paths: Set<string>, resolve }]
let fileCheckTimer = null;

/**
 * 批量检查文件是否存在（同一窗口内自动合并为一次 IPC）
 * @param {string[]} paths 待检查路径
 * @returns {Promise<Record<string, boolean>>} path -> 是否存在；失败时返回 {}
 */
export function checkFilesExistBatched(paths) {
  const list = Array.from(new Set((paths || []).filter(Boolean)));
  if (list.length === 0) return Promise.resolve({});
  if (!globalThis.chrome?.runtime?.sendMessage) return Promise.resolve({});

  return new Promise((resolve) => {
    fileCheckWaiters.push({ paths: new Set(list), resolve });
    if (!fileCheckTimer) {
      fileCheckTimer = setTimeout(flushFileChecks, FILE_CHECK_BATCH_MS);
    }
  });
}

function flushFileChecks() {
  fileCheckTimer = null;
  const waiters = fileCheckWaiters;
  fileCheckWaiters = [];
  if (waiters.length === 0) return;

  const allPaths = new Set();
  waiters.forEach((w) => w.paths.forEach((p) => allPaths.add(p)));

  const settle = (results) => {
    for (const w of waiters) {
      const out = {};
      for (const p of w.paths) {
        const value = results ? results[p] : undefined;
        if (value !== undefined) out[p] = value;
      }
      w.resolve(out);
    }
  };

  try {
    globalThis.chrome.runtime
      .sendMessage({ type: 'CHECK_FILES_EXIST', paths: [...allPaths] })
      .then((resp) => settle(resp && resp.success && resp.results ? resp.results : null))
      .catch(() => settle(null));
  } catch {
    settle(null);
  }
}

/**
 * 让出当前帧后再执行：先把画面画出来，再做非关键刷新。
 * 用途：切换会话这类重渲染路径上，把网络探测 / 列表刷新排到下一帧之后，
 * 避免它们和首屏渲染抢主线程（晚一拍用户感知不到）。
 * @param {() => void} fn
 */
export function runAfterPaint(fn) {
  if (typeof fn !== 'function') return;
  if (typeof requestAnimationFrame === 'function') {
    // rAF 回调仍在绘制前执行，再套一个 setTimeout 才能真正排到这一帧之后
    requestAnimationFrame(() => { setTimeout(fn, 0); });
    return;
  }
  setTimeout(fn, 0);
}

export function copyToClipboard(text, btn) {
  navigator.clipboard.writeText(text).then(() => {
    const originalHTML = btn.innerHTML;
    btn.innerHTML = `<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
      <path d="M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.75.75 0 0 1 1.06-1.06L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0z"/>
    </svg>`;
    btn.classList.add('copied');
    
    setTimeout(() => {
      btn.innerHTML = originalHTML;
      btn.classList.remove('copied');
    }, 2000);
  }).catch(err => {
    logger.error('[SidePanel] copy failed:', err);
    // 降级方案
    const textArea = document.createElement('textarea');
    textArea.value = text;
    textArea.style.position = 'fixed';
    textArea.style.left = '-999999px';
    document.body.appendChild(textArea);
    textArea.select();
    try {
      document.execCommand('copy');
      const originalHTML = btn.innerHTML;
      btn.innerHTML = `<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
        <path d="M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.75.75 0 0 1 1.06-1.06L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0z"/>
      </svg>`;
      btn.classList.add('copied');
      setTimeout(() => {
        btn.innerHTML = originalHTML;
        btn.classList.remove('copied');
      }, 2000);
    } catch (e) {
      showToast(t('common.copyFailed'), 'error');
    }
    document.body.removeChild(textArea);
  });
}

function getBrowserOS() {
  if (typeof navigator !== 'undefined' && navigator.userAgent) {
    const ua = navigator.userAgent;
    if (ua.includes('Windows')) return 'Windows';
    if (ua.includes('Mac OS') || ua.includes('Macintosh')) return 'macOS';
    if (ua.includes('Linux') && !ua.includes('Android')) return 'Linux';
  }
  return 'Unknown';
}

/**
 * 命令执行环境提示块
 * @param {string[]|null} agentToolIds
 * @param {string} workdir 本会话的有效工作目录（由调用方按 sessionId 解析后传入；
 *   此处绝不能再读 state.agentPlatform.workdir 单例，否则切会话会串目录）
 */
function getCommandExecutionEnv(agentToolIds = null, workdir = '') {
  if (!state.agentPlatform || !state.agentPlatform.connected) {
    return null;
  }

  // 全局 enabledTools 中是否包含 agent_exec
  const globalHasExec = state.enabledTools && state.enabledTools.includes('agent_exec');
  if (!globalHasExec) {
    return null;
  }

  // 如果 Agent 限制了工具列表，且不包含 agent_exec，则不注入命令环境提示
  if (agentToolIds != null && Array.isArray(agentToolIds) && !agentToolIds.includes('agent_exec')) {
    return null;
  }

  const ap = state.agentPlatform;
  let osType = 'unknown';
  let shellType = ap.shell || '/bin/sh';
  let commandHint = '';

  if (ap.platformName) {
    if (ap.platformName.toLowerCase().includes('windows')) {
      osType = 'Windows';
      if (shellType.toLowerCase().includes('powershell')) {
        shellType = 'PowerShell';
        commandHint = t('util.cmdHintPowerShell');
      } else if (shellType.toLowerCase().includes('cmd') || shellType.toLowerCase().includes('command')) {
        shellType = 'CMD';
        commandHint = t('util.cmdHintCmd');
      } else if (shellType.toLowerCase().includes('bash') || ap.platformName.toLowerCase().includes('git')) {
        shellType = 'Git Bash';
        commandHint = t('util.cmdHintGitBash');
      } else {
        shellType = 'PowerShell';
        commandHint = t('util.cmdHintPowerShellShort');
      }
    } else if (ap.platformName.toLowerCase().includes('mac') || ap.platformName.toLowerCase().includes('darwin')) {
      osType = 'macOS';
      if (shellType.toLowerCase().includes('zsh')) {
        shellType = 'zsh';
      } else if (shellType.toLowerCase().includes('bash')) {
        shellType = 'bash';
      } else {
        shellType = 'zsh';
      }
      commandHint = t('util.cmdHintUnix');
    } else if (ap.platformName.toLowerCase().includes('linux')) {
      osType = 'Linux';
      if (shellType.toLowerCase().includes('bash')) {
        shellType = 'bash';
      } else if (shellType.toLowerCase().includes('zsh')) {
        shellType = 'zsh';
      } else if (shellType.toLowerCase().includes('fish')) {
        shellType = 'fish';
      } else {
        shellType = 'bash';
      }
      commandHint = t('util.cmdHintUnix');
    }
  }

  return {
    osType,
    shellType,
    platformName: ap.platformName,
    arch: ap.arch,
    workdir: workdir || '',
    commandHint
  };
}

/**
 * 检查当前 Agent 是否拥有指定工具
 * @param {string} toolId - 工具 ID
 * @param {string[]|null|undefined} agentToolIds - Agent 的工具 ID 列表；null/undefined = 全部可用
 * @returns {boolean}
 */
function agentHasTool(toolId, agentToolIds) {
  if (agentToolIds == null) return true;
  return Array.isArray(agentToolIds) && agentToolIds.includes(toolId);
}

/**
 * 获取系统提示词
 * 优先级：Agent 自定义 > 全局自定义 > 默认
 * @param {Object} [agent] - 可选，当前使用的 Agent 对象
 * @param {{ sessionId?: string|null, workdir?: string, useTools?: boolean }} [options]
 *   sessionId：本次提示词服务的目标会话（队列接力时必须传队列所属会话，
 *   不能默认用 state.activeSessionId）；未传时回落面板当前会话。
 *   workdir：已解析好的目录（任务派发时已冻结）；不传则内部按 sessionId 解析。
 *   useTools：是否启用工具（浮层等独立入口按自己的工具开关覆盖面板开关）；不传则取 state.useTools。
 */
export async function getSystemPrompt(agent = null, options = {}) {
  const currentTime = new Date().toLocaleString('zh-CN');
  const browserOS = getBrowserOS();
  // 工具相关段落（任务拆解/产物声明/完成汇报/记忆）按调用方的工具开关注入，
  // 浮层问答的工具开关与主面板相互独立，不能读 useTools 判断
  const useTools = options.useTools !== undefined ? !!options.useTools : !!state.useTools;
  // 注入即对齐：提示词里的目录必须是「目标会话」的目录，不是某个全局单例
  const targetSessionId = options.sessionId !== undefined ? options.sessionId : state.activeSessionId;
  let workdir = options.workdir || '';
  if (!workdir && state.agentPlatform?.connected) {
    try {
      workdir = (await getEffectiveWorkdir(targetSessionId)) || '';
    } catch (e) {
      logger.warn('[SystemPrompt] resolve workdir failed:', e?.message || e);
    }
  }
  const execEnv = getCommandExecutionEnv(agent?.toolIds, workdir);

  let commandEnvSection = '';
  
  if (execEnv) {
    commandEnvSection = `

${t('util.cmdExecEnvTitle')}
- ${t('util.cmdExecOsShell')}: ${execEnv.osType} (${execEnv.arch}) / ${execEnv.shellType}
- ${t('util.cmdExecWorkdir')}: ${execEnv.workdir || t('util.cmdExecWorkdirUnset')}
- ${execEnv.commandHint}`;
  }

  // 术语定义——助手术语和代理术语独立判断
  const allAgents = await getAllAgents();
  const subAgents = allAgents.filter(a => a.allowSubDispatch && a.id !== (agent?.id || ''));
  const hasSubDispatch = subAgents.length > 0 && agentHasTool('dispatch_task', agent?.toolIds);
  
  // 判断是否有配对的代理，并获取活跃代理主机地址
  let hasPairedAgents = false;
  let activeAgentHost = null;
  try {
    const result = await chrome.storage.local.get(['pairedAgents', 'activeAgentId']);
    const agents = result.pairedAgents || [];
    hasPairedAgents = agents.length > 0;
    if (hasPairedAgents && result.activeAgentId) {
      const activeAgent = agents.find(a => a.id === result.activeAgentId);
      if (activeAgent?.url) {
        try {
          activeAgentHost = new URL(activeAgent.url).hostname;
        } catch {
          // URL 解析失败时降级：通过字符串处理提取 hostname（不含端口）
          const stripped = activeAgent.url.replace(/^https?:\/\//, '').replace(/\/.*$/, '').split(':')[0];
          if (stripped) {
            activeAgentHost = stripped;
          }
        }
      }
    }
  } catch { /* 获取失败不影响主流程 */ }
  
  // 代理主机地址注入——当代理已连接且有活跃代理 Host 时
  let agentHostSection = '';
  if (activeAgentHost) {
    agentHostSection = `\n${t('util.agentHostLabel')}${activeAgentHost}${t('util.agentHostHint')}`;
  }

  let assistantTerminology = '';
  let agentTerminology = '';
  let dispatchToolRule = '';

  if (hasSubDispatch) {
    assistantTerminology = t('util.assistantTerm');

    const subAgentList = subAgents.map(a => `- **${a.id}** (${a.icon} ${a.name}): ${a.description || t('util.noDesc')}`).join('\n');
    dispatchToolRule = `

${t('util.subDispatchTitle')}
${t('util.subDispatchDesc')}

${t('util.subDispatchAvailable')}
${subAgentList}`;
  }

  if (hasPairedAgents) {
    agentTerminology = t('util.agentTerm');
  }

  // 拼接术语定义——两个术语独立注入
  let terminologySection = '';
  if (assistantTerminology || agentTerminology) {
    const terms = [assistantTerminology, agentTerminology].filter(Boolean).join('\n');
    terminologySection = `

${t('util.terminologyTitle')}
${terms}`;
  }

  // 任务拆解相关规则——仅在启用工具且当前 Agent 拥有 plan_task 时注入
  const taskPlanningRules = (useTools && agentHasTool('plan_task', agent?.toolIds)) ? `

${t('util.taskPlanningTitle')}
${t('util.taskPlanningDesc')}` : '';

  // 文件产物声明指引——仅在启用工具时注入（无工具则无法产生脚本文件）
  const artifactDeclSection = (useTools && state.agentPlatform?.connected) ? `

${t('util.artifactDeclTitle')}
${t('util.artifactDeclDesc')}` : '';

  // 完成情况汇报规范——仅在启用工具时注入（无工具则不存在执行动作）
  const completionReportSection = useTools ? `

${t('util.completionReportTitle')}
${t('util.completionReportDesc')}` : '';

  // 长期记忆规则——仅在启用工具、Agent 已连接、且拥有记忆工具时注入
  const memoryTools = ['agent_memory'];
  const hasAnyMemoryTool = memoryTools.some(t => agentHasTool(t, agent?.toolIds));
  // 按需召回能力：记忆工具可用时才能引导 recall，否则提示会指向不存在的工具
  const canRecallMemory = useTools && hasAnyMemoryTool;
  const memoryRules = (useTools && state.agentPlatform?.connected && hasAnyMemoryTool) ? `

${t('util.memoryTitle')}
${t('util.memoryRules')}` : '';

  // 获取永久记忆（注意事项），注入系统提示词
  // 仅当本地 Agent 已连接时才获取（永久记忆存储在 Agent 本地文件系统中）
  // 分级注入：后台按 Tier1（importance≥8 常驻）+ Tier2（预算内）筛选，
  // 未注入的记忆仅保留一行按需召回索引（受 canRecallMemory 门控）
  let permanentNotesSection = '';
  if (state.agentPlatform?.connected) {
    try {
      const notes = await fetchPermanentNotes();
      const facts = notes.facts || [];
      const remainingCount = notes.remainingCount || 0;
      const hasFacts = facts.length > 0;
      const hasRecallHint = remainingCount > 0 && canRecallMemory;
      if (hasFacts || hasRecallHint) {
        let section = `

${t('util.permanentNotesTitle')}
`;
        if (hasFacts) {
          section += facts
            .map((n, i) => `${i + 1}. [${t('util.importanceLabel')}: ${n.importance || 5}] ${n.content}${n.tags && n.tags.length ? ` (${t('util.tagsLabel')}: ${n.tags.join(', ')})` : ''}`)
            .join('\n') + '\n';
        }
        if (hasRecallHint) {
          const topics = notes.remainingTags || [];
          const topicsText = topics.join(getLanguage() === 'zh' ? '、' : ', ');
          section += '\n' + (topics.length > 0
            ? t('util.permanentNotesMore', { count: remainingCount, topics: topicsText })
            : t('util.permanentNotesMoreNoTopics', { count: remainingCount })) + '\n';
        }
        permanentNotesSection = section;
      }
    } catch { /* 获取失败不影响主流程 */ }
  }

  // 确定系统提示词内容：Agent > 全局 > 默认
  let promptContent;
  if (agent && agent.systemPrompt && agent.systemPrompt.trim()) {
    promptContent = agent.systemPrompt;
  } else if (state.systemPrompt && state.systemPrompt.trim()) {
    promptContent = state.systemPrompt;
  } else {
    promptContent = null;
  }

  // 如果 Agent 有自定义 prompt，用它拼接环境信息
  if (promptContent) {
    let finalPrompt = `${promptContent}${terminologySection}${permanentNotesSection}

${t('util.currentEnvTitle')}
- ${t('util.currentTimeLabel')}${currentTime}
- ${t('util.browserLabel')} / ${browserOS}${agentHostSection}${commandEnvSection}${taskPlanningRules}${dispatchToolRule}${memoryRules}${artifactDeclSection}${completionReportSection}
`;

    // 注入项目级上下文（.ai-helper：项目提示词 + 常驻规则 + 规则/技能索引）
    const projectPrompt = await fetchProjectPrompt(targetSessionId);
    if (projectPrompt) {
      finalPrompt += `\n${projectPrompt}\n`;
    }

    // 注入 Agent Skill Prompts
    try {
      const skillPrompts = await fetchAgentSkillPrompts(agent?.toolIds, agent?.skillIds, targetSessionId);
      if (skillPrompts) {
        finalPrompt += `\n${skillPrompts}\n`;
      }
    } catch { /* 获取失败不影响主流程 */ }

    return finalPrompt;
  }
  
  // 返回默认系统提示词
  let defaultPrompt = `${t('util.defaultPromptIntro')}${terminologySection}${permanentNotesSection}

${t('util.capabilityTitle')}
${t('util.capabilityDesc')}${(useTools && agentHasTool('plan_task', agent?.toolIds)) ? t('util.taskPlanningJoin') : ''}

${t('util.requirementTitle')}
${t('util.requirementDesc')}${taskPlanningRules}${dispatchToolRule}${memoryRules}${artifactDeclSection}${completionReportSection}

${t('util.envTitle')}
${currentTime} | Chrome Side Panel / ${browserOS}${agentHostSection}${commandEnvSection}
`;

  // 注入项目级上下文（.ai-helper）
  const defaultProjectPrompt = await fetchProjectPrompt(targetSessionId);
  if (defaultProjectPrompt) {
    defaultPrompt += `\n${defaultProjectPrompt}\n`;
  }

  // 注入 Agent Skill Prompts
  try {
    const skillPrompts = await fetchAgentSkillPrompts(agent?.toolIds, agent?.skillIds, targetSessionId);
    if (skillPrompts) {
      defaultPrompt += `\n${skillPrompts}\n`;
    }
  } catch { /* 获取失败不影响主流程 */ }

  return defaultPrompt;
}

/**
 * 从后台获取项目级上下文（.ai-helper 注入文本）
 * 项目由「目标会话 → 工作目录」推导，这里只传 sessionId，路径解析交给代理端
 * @param {string|null} sessionId
 * @returns {Promise<string>}
 */
async function fetchProjectPrompt(sessionId) {
  if (state.agentPlatform?.connected !== true) return '';
  try {
    // 复用项目上下文统一缓存（15s TTL + inflight 去重），避免每轮构建系统提示词都打代理
    return await getProjectPrompt(sessionId);
  } catch {
    return '';
  }
}

/**
 * 从后台获取 Agent Skill Prompts
 * @param {string[]|null|undefined} agentToolIds - Agent 的工具 ID 列表，null/undefined 表示使用全部工具
 * @param {string[]|null|undefined} agentSkillIds - Agent 的技能名称列表，null/undefined 表示全部技能，[] 表示无技能
 * @param {string|null} [sessionId] - 目标会话（决定项目级技能的查找目录）
 * @returns {Promise<string>}
 */
async function fetchAgentSkillPrompts(agentToolIds, agentSkillIds, sessionId = null) {
  // 如果 Agent 指定了 skillIds 为空数组，则不注入任何技能
  if (Array.isArray(agentSkillIds) && agentSkillIds.length === 0) {
    return '';
  }

  // 如果 Agent 未指定技能列表（skillIds 为 null/undefined），
  // 且限定了工具列表且不含 Skill 工具，则跳过（AI 无法调用技能工具）
  const hasSkillIds = agentSkillIds != null && Array.isArray(agentSkillIds) && agentSkillIds.length > 0;
  if (!hasSkillIds) {
    if (agentToolIds != null && Array.isArray(agentToolIds)
        && !agentToolIds.includes('agent_skill')) {
      return '';
    }
  }

  return new Promise((resolve) => {
    try {
      // 检查全局 Skill 开关
      chrome.storage.local.get(['skillsEnabled'], (result) => {
        if (result.skillsEnabled === false) {
          resolve('');
          return;
        }
        const message = { type: 'GET_AGENT_SKILL_PROMPTS' };
        // 项目技能按会话工作目录解析：带上目标会话，后台才能取到项目版本
        if (sessionId) message.sessionId = sessionId;
        // 如果指定了技能名称列表，传递给后台过滤
        if (agentSkillIds != null && Array.isArray(agentSkillIds) && agentSkillIds.length > 0) {
          message.skillNames = agentSkillIds;
        }
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime.lastError) {
            resolve('');
            return;
          }
          resolve(response?.prompts || '');
        });
      });
    } catch {
      resolve('');
    }
  });
}

/**
 * 从后台获取永久记忆（注意事项），用于注入系统提示词
 * 后台已完成分级筛选：facts 为选中注入项，remainingCount/remainingTags 为按需召回索引
 * @returns {Promise<{facts: Array<{id, content, tags, importance}>, remainingCount: number, remainingTags: string[]}>}
 */
async function fetchPermanentNotes() {
  return new Promise((resolve) => {
    const empty = { facts: [], remainingCount: 0, remainingTags: [] };
    try {
      chrome.runtime.sendMessage({ type: 'GET_PERMANENT_NOTES' }, (response) => {
        if (chrome.runtime.lastError || !response?.success) {
          resolve(empty);
          return;
        }
        resolve({
          facts: response.facts || [],
          remainingCount: response.remainingCount || 0,
          remainingTags: response.remainingTags || [],
        });
      });
    } catch {
      resolve(empty);
    }
  });
}

/**
 * 获取API参数（包含temperature和top_p）
 * 定义为全局函数，避免作用域问题
 * 直接从 storage 获取最新值，避免异步加载未完成时获取到默认值
 * @param {{temperature?: number, topP?: number}|null} [overrides] 跨会话接力时传目标会话的取值，
 *   缺省（或字段为 undefined）读面板当前会话的 state
 */
export function getApiParams(overrides = null) {
  const temperature = overrides && overrides.temperature != null ? overrides.temperature : state.temperature;
  const topP = overrides && overrides.topP != null ? overrides.topP : state.topP;
  const reasoningEffort = overrides && overrides.reasoningEffort != null ? overrides.reasoningEffort : state.reasoningEffort;
  return Promise.resolve({
    temperature: parseFloat(temperature.toFixed(2)),
    top_p: parseFloat(topP.toFixed(2)),
    // 推理强度：由后台请求体收口按模型能力决定是否下发（不支持的模型忽略此字段）
    reasoningEffort,
  });
}

/**
 * 加载对话配置
 */
export function loadChatConfig() {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: 'GET_CHAT_CONFIG' }, (response) => {
      if (response) {
        state.chatConfig = response;
        logger.debug('[SidePanel] conversationconfiguration loaded:', state.chatConfig);
      }
      resolve(response);
    });
  });
}

/**
 * 确保配置已加载（同步获取）
 */
export async function ensureChatConfigLoaded() {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: 'GET_CHAT_CONFIG' }, (response) => {
      if (response) {
        state.chatConfig = response;
        logger.debug('[SidePanel] sync loadconversationconfiguration:', state.chatConfig);
      }
      resolve();
    });
  });
}

/**
 * 解析用户正在使用的活跃标签页（跳过本扩展自身页面）。
 *
 * 面板可「脱离为独立窗口」：此时本页跑在 chrome.windows.create 打开的 popup 里，
 * currentWindow 就是弹窗自身，活跃 tab 是 side_panel.html 扩展页。把它当成
 * 「当前页」会让工具调用/截图/定时任务指向扩展页，进而激活该窗口、把独立窗口
 * 提到系统最前，打断用户在其他软件里的工作。
 * 回退顺序：脱离时记录的宿主 tab → 最近聚焦普通窗口的活跃 tab。
 * @returns {Promise<chrome.tabs.Tab|null>}
 */
async function resolveUserActiveTab() {
  try {
    const stored = await chrome.storage.local.get('_detachOriginTabId');
    const originTabId = stored?._detachOriginTabId;
    if (typeof originTabId === 'number') {
      const tab = await chrome.tabs.get(originTabId);
      if (tab?.id != null && !isExtensionPageUrl(tab.url)) return tab;
    }
  } catch { /* 宿主 tab 已关闭 / storage 不可用：走窗口兜底 */ }
  try {
    const wins = await chrome.windows.getAll({ populate: true });
    const pickActive = (win) => {
      const active = (win?.tabs || []).find((t) => t.active);
      return active?.id != null && !isExtensionPageUrl(active.url) ? active : null;
    };
    const candidates = (wins || []).filter((w) => w.type === 'normal');
    const focusedWin = candidates.find((w) => w.focused);
    if (focusedWin) {
      const tab = pickActive(focusedWin);
      if (tab) return tab;
    }
    // 没有普通窗口处于焦点时（脱离窗口场景的常态），枚举顺序并不等于最近使用顺序：
    // 用最近聚焦的普通窗口替代“取列表首项”，避免把无关窗口的页面当成当前页。
    const lastWin = await chrome.windows.getLastFocused({ populate: true, windowTypes: ['normal'] });
    const lastTab = pickActive(lastWin);
    if (lastTab) return lastTab;
  } catch { /* 枚举失败：按无可用页处理 */ }
  return null;
}

/**
 * 获取当前激活的 Tab ID（绝不返回本扩展页面，原因见 resolveUserActiveTab）
 */
export async function getCurrentActiveTabId() {
  const tab = await new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => resolve(tabs?.[0] || null));
  });
  if (tab?.id && !isExtensionPageUrl(tab.url)) {
    state.currentTabId = tab.id;
    logger.debug('[SidePanel] get current Tab ID:', state.currentTabId, 'URL:', tab.url);
    return state.currentTabId;
  }
  const fallback = await resolveUserActiveTab();
  if (fallback?.id != null) {
    state.currentTabId = fallback.id;
    logger.debug('[SidePanel] fallback current Tab ID:', state.currentTabId, 'URL:', fallback.url);
    return state.currentTabId;
  }
  // 无可用页是合法状态（脱离窗口且没有宿主 tab / 只剩扩展页）：调用方会按 null 降级，不必告警
  logger.debug('[SidePanel] no valid Tab ID available');
  return null;
}

/**
 * 获取 ReAct 配置（包含超时设置）
 */
export function getReactConfig() {
  return new Promise((resolve) => {
    chrome.storage.local.get([
      'reactLoopTimeout'
    ], (result) => {
      // maxIterations / apiTimeout / toolTimeout / clarifyTimeout 均已撤出设置页（内部固定值），
      // 面板只读用户仍可调的「整体循环超时」。默认值统一取自 constants，避免两侧硬编码漂移
      // （旧 7200000 即 2h，已落后于新默认 4h）；看门狗仍要靠 toolTimeout/apiTimeout 换算余量。
      resolve({
        apiTimeout: DEFAULT_REACT_CONFIG.apiTimeout,
        // 与后台 getStoredConfig 同口径钳制上下限（10 分钟 – 24 小时）：面板看门狗要靠它换算，
        // 旧备份/残留值不能绕过滑杆档位把看门狗拉到违规的小预算
        loopTimeout: Math.min(Math.max(result.reactLoopTimeout || DEFAULT_REACT_CONFIG.loopTimeout, 600000), 86400000),
        toolTimeout: DEFAULT_REACT_CONFIG.toolTimeout,
        clarifyTimeout: DEFAULT_REACT_CONFIG.clarifyTimeout
      });
    });
  });
}

/**
 * 获取当前网页选中的内容
 */
export async function getSelectedTextFromPage() {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs && tabs.length > 0) {
        chrome.tabs.sendMessage(tabs[0].id, { action: 'getSelectedText' }, (response) => {
          if (chrome.runtime.lastError) {
            logger.warn('[SidePanel] getselected content failed:', chrome.runtime.lastError.message);
            resolve('');
          } else {
            logger.debug('[SidePanel] got selectedcontent:', response?.text);
            resolve(response?.text || '');
          }
        });
      } else {
        resolve('');
      }
    });
  });
}

/**
 * 浮层面板视口夹取：面板打开后测量实际 rect，若上下溢出视口，
 * 将偏移量写入 --clamp-y 自定义属性（面板 transform 引用该属性），
 * 保证面板在视口内完整可见；入口轨道等距分布后面板锚点随按钮移动，
 * 靠近顶/底边缘时靠此夹取避免出屏。
 * @param {HTMLElement} panel - 浮层面板元素
 */
export function clampPanelToViewport(panel, { immediate = false } = {}) {
  if (!panel) return;
  const apply = () => {
    // 已被拖拽/缩放到自由位置的面板：内联 left/top/width/height 优先，
    // --clamp-y 走 transform 会被内联 transform:none 忽略，这里直接夹取内联几何
    if (panel.classList.contains('panel-detached')) {
      clampDetachedPanelGeometry(panel);
      return;
    }
    if (immediate) {
      // 同步重新夹取（如面板内容撑高触发 ResizeObserver）：临时禁用过渡，
      // 否则读取到的 rect 是过渡中的旧值，且移除偏移本身也会被动画延迟
      panel.classList.add('panel-clamp-no-anim');
    }
    panel.style.removeProperty('--clamp-y');
    const rect = panel.getBoundingClientRect();
    if (!rect.height) {
      if (immediate) panel.classList.remove('panel-clamp-no-anim');
      return;
    }
    const margin = 8;
    let dy = 0;
    if (rect.bottom > window.innerHeight - margin) {
      dy = window.innerHeight - margin - rect.bottom;
    }
    if (rect.top + dy < margin) {
      dy = margin - rect.top;
    }
    if (dy) panel.style.setProperty('--clamp-y', `${Math.round(dy)}px`);
    if (immediate) {
      requestAnimationFrame(() => panel.classList.remove('panel-clamp-no-anim'));
    }
  };
  if (immediate) apply();
  else requestAnimationFrame(apply);
}

/**
 * 夹取自由定位/缩放面板的内联几何，保证完整落在视口内
 * @param {HTMLElement} panel - 已脱离锚点的浮层面板
 */
function clampDetachedPanelGeometry(panel) {
  const margin = 8;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const maxWidth = Math.max(120, vw - margin * 2);
  const maxHeight = Math.max(120, vh - margin * 2);
  let width = parseFloat(panel.style.width);
  let left = parseFloat(panel.style.left);
  let top = parseFloat(panel.style.top);
  if (!Number.isFinite(width)) width = panel.offsetWidth;
  if (!Number.isFinite(left)) left = panel.getBoundingClientRect().left;
  if (!Number.isFinite(top)) top = panel.getBoundingClientRect().top;
  width = Math.min(width, maxWidth);
  const autoHeight = panel.dataset.panelAutoHeight === '1';
  let height;
  if (autoHeight) {
    // 自动高度面板：不写死 height，内容撑高后只把面板位置夹回视口
    height = panel.getBoundingClientRect().height || panel.offsetHeight;
  } else {
    height = parseFloat(panel.style.height);
    if (!Number.isFinite(height)) height = panel.getBoundingClientRect().height || panel.offsetHeight;
    height = Math.min(height, maxHeight);
    panel.style.height = `${Math.round(height)}px`;
  }
  left = Math.min(Math.max(left, margin), Math.max(margin, vw - margin - width));
  top = Math.min(Math.max(top, margin), Math.max(margin, vh - margin - height));
  panel.style.left = `${Math.round(left)}px`;
  panel.style.top = `${Math.round(top)}px`;
  panel.style.width = `${Math.round(width)}px`;
}

/**
 * 清除视口夹取偏移（面板关闭时调用）
 * @param {HTMLElement} panel - 浮层面板元素
 */
export function releasePanelClamp(panel) {
  if (panel) panel.style.removeProperty('--clamp-y');
}

/** 消息跳转遍历的消息节点选择器：用户提问、助手回答、提问上方的上下文气泡 */
const JUMP_MESSAGE_SELECTOR = '.message.user, .message.assistant, .user-context-bubble';

/**
 * 把会话消息按「一次提问 + 其后的所有回答」分组成问答对。
 * 上下箭头与问题列表都基于同一份分组，编号才能一一对应；
 * 第一条提问之前的内容并入首组，否则那段跳不到。
 * @param {HTMLElement|null} container - 聊天容器
 * @returns {Array<{start: HTMLElement, userElement: HTMLElement|null, elements: HTMLElement[]}>}
 */
export function buildMessageJumpGroups(container) {
  if (!container) return [];
  const nodes = Array.from(container.querySelectorAll(JUMP_MESSAGE_SELECTOR));
  if (nodes.length === 0) return [];

  const groups = [];
  const leading = [];
  for (const node of nodes) {
    const isUser = node.classList.contains('message') && node.classList.contains('user');
    if (isUser) {
      groups.push({ start: leading.length ? leading[0] : node, userElement: node, elements: [...leading, node] });
      leading.length = 0;
    } else if (groups.length === 0) {
      leading.push(node);
    } else {
      groups[groups.length - 1].elements.push(node);
    }
  }

  if (groups.length === 0) {
    // 纯助手输出（无提问）的历史会话：整体作为一组，保证箭头仍可用
    groups.push({ start: nodes[0], userElement: null, elements: nodes });
  }
  return groups;
}

/** 定位高亮的停留时长：与收藏/搜索/问答跳转同一口径 */
const MESSAGE_HIGHLIGHT_MS = 2000;

/**
 * 把某条消息滚进聊天区视野并短暂高亮（按 messageId 定位）。
 *
 * 贴顶而不是居中：点「执行中/已完成」的停靠芯片进来时，用户要先确认
 * 「这是我问的哪件事」，再看它跑得怎么样——问题贴顶后，一屏里同时装得下
 * 原话和它下方的回答/执行日志开头。落到底部等于没定位（回到流式尾部）。
 *
 * 用遍历 dataset 比对而不是属性选择器插值：messageId 虽只含 base36 与下划线，
 * 但拼进 CSS 属性值要靠转义兜底，而 jsdom 不提供 CSS.escape，两条路径会不一致。
 * @param {string} messageId - 目标消息的 messageId
 * @returns {boolean} 是否定位成功；失败时调用方需自行回落（不能默默停在顶部）
 */
export function focusMessageInView(messageId) {
  if (!messageId || typeof document === 'undefined') return false;
  const container = document.getElementById('chatContainer');
  if (!container) return false;
  let target = null;
  for (const node of container.querySelectorAll('[data-message-id]')) {
    if (node.dataset.messageId === String(messageId)) { target = node; break; }
  }
  if (!target) return false;

  // instant：这是「点你就想看你点的」的跳转，平滑滚会让画面长途爬行，盖过定位意图
  scrollElementIntoChatView(target, { align: 'start', behavior: 'instant' });
  // 高亮沿用既有 bookmark-highlight，不再造第三种闪烁
  target.classList.add('bookmark-highlight');
  setTimeout(() => target.classList.remove('bookmark-highlight'), MESSAGE_HIGHLIGHT_MS);
  return true;
}

/**
 * 每个滚动容器最近一次定位的“代数”：同容器上新发起的定位会接管，
 * 旧的校正循环检测到代数变化立即退出，避免连按 ▲▼ 或多入口同时定位时互相拉扯。
 */
const scrollIntents = new WeakMap();

/**
 * 把元素滚进视野，并按对齐边做精度校正。
 *
 * 助手正文开了 content-visibility：屏幕外按占位高度参与布局，滚过去之后真实高度替换，
 * 落点会漂移（长会话能偏出一整屏）。这里在滚动结束后重新测量目标与容器顶/底边的差，
 * 连校几帧贴回原对齐边；平滑滚动期间不与动画抢滚动，等它停下再补差。
 *
 * 滚动容器不写死聊天区：目录也会挂在全屏阅读、工作目录预览里，按目标最近的滚动容器取。
 *
 * @param {HTMLElement} target - 目标元素
 * @param {{ align?: 'start'|'end', behavior?: 'instant'|'smooth' }} [options]
 */
export function scrollElementIntoChatView(target, { align = 'start', behavior = 'instant' } = {}) {
  if (!target || typeof target.scrollIntoView !== 'function') return;
  const container = target.closest('#chatContainer, .message-fullscreen-body, .workspace-preview-content');
  if (!container) {
    // 找不到已知滚动容器（例如未知的预览宿主）：只做浏览器原生定位，不做校正，
    // 避免拿聊天区当参照把别的区域的滚动改坏
    target.scrollIntoView({ behavior, block: align });
    return;
  }

  const intent = (scrollIntents.get(container) || 0) + 1;
  scrollIntents.set(container, intent);
  const isCurrent = () => scrollIntents.get(container) === intent;

  // 单测环境（jsdom）可能没有 rAF，退化成定时器，保证校正逻辑不因环境抛错
  const raf = typeof requestAnimationFrame === 'function'
    ? (cb) => requestAnimationFrame(cb)
    : (cb) => setTimeout(cb, 16);

  const measure = () => {
    const box = container.getBoundingClientRect();
    const rect = target.getBoundingClientRect();
    return align === 'end' ? rect.bottom - box.bottom : rect.top - box.top;
  };
  // 会话切换会重建消息 DOM：目标若已被移除（detached），它的 rect 全是 0，
  // 继续校正会把滚动拉向错误位置，这里直接放弃
  const stillValid = () => isCurrent() && target.isConnected && container.isConnected;
  const settle = () => {
    let frames = 0;
    const step = () => {
      if (!stillValid()) return;
      const delta = measure();
      if (Math.abs(delta) > 0.5 && frames < 5) {
        container.scrollTop += delta;
        frames += 1;
        raf(step);
      }
    };
    raf(step);
  };

  target.scrollIntoView({ behavior, block: align });
  if (behavior === 'instant') {
    settle();
    return;
  }

  // 平滑滚动：等滚动停下（连续两帧位置不变）再校正；期间用户主动滚轮/触摸/按键
  // 就立即放弃，避免把用户抢回目标位置
  let cancelled = false;
  let lastTop = container.scrollTop;
  let stillFrames = 0;
  let frames = 0;
  const startedAt = performance.now();
  const abort = () => { cancelled = true; };
  const cleanup = () => {
    container.removeEventListener('wheel', abort);
    container.removeEventListener('touchstart', abort);
    container.removeEventListener('keydown', abort);
  };
  container.addEventListener('wheel', abort, { passive: true, once: true });
  container.addEventListener('touchstart', abort, { passive: true, once: true });
  container.addEventListener('keydown', abort, { once: true });
  const watch = () => {
    if (cancelled || !stillValid()) {
      cleanup();
      return;
    }
    const top = container.scrollTop;
    stillFrames = Math.abs(top - lastTop) < 0.5 ? stillFrames + 1 : 0;
    lastTop = top;
    frames += 1;
    if (stillFrames >= 2 || performance.now() - startedAt > 900 || frames > 90) {
      cleanup();
      settle();
      return;
    }
    raf(watch);
  };
  raf(watch);
}

/**
 * 判定当前所在组：第一组「底边已进入视口阈值以下」的消息。
 * 被顶边切掉一半的组不算当前，避免连按上一条时原地不动。
 * @returns {number} 组下标；全部消息滚到视口上方时返回 -1
 */
export function findActiveGroupIndex(groups, viewportTop, threshold = 10) {
  for (let i = 0; i < groups.length; i++) {
    if (groups[i].start.getBoundingClientRect().bottom > viewportTop + threshold) return i;
  }
  return -1;
}

/**
 * 就近原则定位当前组（问题列表与内容区联动用）。
 *
 * 与 findActiveGroupIndex 的区别：那边回答「视口顶边落在哪一组的内容里」，
 * 适合 ▲▼ 计算上/下一条；这里回答「离当前可视区最近的提问是哪一个」，用于列表高亮：
 * 1) 视口内出现提问时取最靠上的那条——用户正在看的内容就属于这组；
 * 2) 视口内一条提问都没有（典型：长回答滚到中段，提问早被顶出屏幕）时，
 *    取上下方向离视口最近的那条，而不是回落到 -1 让列表停在顶端。
 * @param {Array} groups - buildMessageJumpGroups 的结果
 * @param {number} viewportTop - 可视区顶边（聊天容器 rect.top）
 * @param {number} viewportBottom - 可视区底边（聊天容器 rect.bottom）
 * @param {number} threshold - 顶边容差，与 findActiveGroupIndex 同口径
 * @returns {number} 组下标；无分组时返回 -1
 */
export function findNearestGroupIndex(groups, viewportTop, viewportBottom, threshold = 10) {
  if (!Array.isArray(groups) || groups.length === 0) return -1;
  let nearest = -1;
  let nearestDistance = Infinity;
  for (let i = 0; i < groups.length; i++) {
    const anchor = groups[i].userElement || groups[i].start;
    const rect = anchor.getBoundingClientRect();
    // 视口内：按文档顺序取第一条即可，它是最靠上、也是用户最先看到的提问
    if (rect.bottom > viewportTop + threshold && rect.top < viewportBottom) return i;
    // 视口外：上方按底边算距离、下方按顶边算距离，取最近的一条
    const distance = rect.bottom <= viewportTop ? viewportTop - rect.bottom : rect.top - viewportBottom;
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearest = i;
    }
  }
  return nearest;
}

/**
 * 计算上一条/下一条目标组下标。
 * @param {number} groupCount
 * @param {number} activeIndex - findActiveGroupIndex 的结果，-1 表示当前无可见组
 * @param {'prev'|'next'} direction
 * @returns {number|null} 目标下标；已在边界时返回 null
 */
export function resolveJumpTarget(groupCount, activeIndex, direction) {
  if (groupCount <= 0) return null;
  let base = activeIndex;
  if (base === -1) {
    if (direction !== 'prev') return null;
    base = groupCount;
  }
  const target = direction === 'prev' ? base - 1 : base + 1;
  return target >= 0 && target < groupCount ? target : null;
}

/**
 * 问题列表条目的展示文案：折叠空白，并按体积上限截断（省略号计入长度）。
 * 上限只是限制写进 innerHTML 的字符量（列表每次悬停/滚动都会重建），
 * 不承担视觉截断——可见的两行截断与省略号由 CSS 的 line-clamp 负责，
 * 因此该值必须明显大于条目实际能显示的长度，否则会出现两个省略号。
 * 空文本返回空串，占位文案由调用方按 i18n 决定。
 */
export function formatQuestionPreview(text, maxLength = 120) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  return flat.length > maxLength ? `${flat.slice(0, maxLength)}…` : flat;
}

/**
 * 导航条目用的提问时间：当天只显 HH:MM，跨天补 MM-DD（无效/缺失返回空串，
 * 改版前的旧消息没有 dataset.timestamp，不显示假时间）。
 */
export function formatNavTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return hm;
  return `${d.getMonth() + 1}-${d.getDate()} ${hm}`;
}

/**
 * 提取一条提问的预览文案：直接文本 → 首个附件文件名（多附 +N）→ 图片张数 → 占位。
 * 只依赖 anchor 的 childNodes/dataset/querySelectorAll，传 fake 节点时缺项安全。
 */
export function getQuestionPreview(anchor) {
  const text = Array.from((anchor && anchor.childNodes) || [])
    .filter(n => n.nodeType === TEXT_NODE_TYPE)
    .map(n => n.textContent)
    .join('');
  const flat = formatQuestionPreview(text);
  if (flat) return flat;
  let files = [];
  try {
    files = JSON.parse((anchor.dataset && anchor.dataset.attachedFiles) || '[]');
  } catch (e) { /* 非法 JSON 当无附件 */ }
  const names = (Array.isArray(files) ? files : []).map(f => f && f.name).filter(Boolean);
  if (names.length) {
    return formatQuestionPreview(names.length > 1 ? `${names[0]} +${names.length - 1}` : names[0]);
  }
  const images = anchor.querySelectorAll ? anchor.querySelectorAll('.user-message-image').length : 0;
  if (images) return t('chat.navQuestionImageCount', { count: images });
  return t('chat.navQuestionNoText');
}

/** 搜索框渲染阈值：组数少于它时列表短到无需过滤，不占 Header 空间 */
export const NAV_SEARCH_MIN_GROUPS = 6;

/**
 * 按关键词过滤问答组（大小写不敏感子串，匹配预览文案）。
 * 保留原始组下标：编号/高亮/跳转位置必须仍是「全局第几组」，不能重排。
 * @returns {Array<{group: object, index: number}>}
 */
export function filterJumpGroups(groups, query) {
  const q = String(query || '').trim().toLowerCase();
  const all = groups.map((group, index) => ({ group, index }));
  if (!q) return all;
  return all.filter(({ group }) =>
    getQuestionPreview(group.userElement || group.start).toLowerCase().includes(q)
  );
}

/** DOM 文本节点类型常量：utils.js 也被 node 环境（单测）引用，不能依赖全局 Node */
const TEXT_NODE_TYPE = 3;

/**
 * 问题列表悬停操作按钮图标（主会话与自定义问答浮层共用，保证同一功能图标一致）
 */
export const QUESTION_ACTION_ICONS = {
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>',
  insert: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 10 4 15 9 20"/><path d="M20 4v7a4 4 0 0 1-4 4H4"/></svg>',
  fork: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="M6 8.5v7"/><path d="M6 12h8a4 4 0 0 0 4-4V6"/></svg>',
  del: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>',
};

/**
 * 渲染问题列表 HTML：Header 与搜索框作为固定区，条目放进独立的滚动区，
 * 保证列表垂直滚动时 Header 始终可见。
 * @param {Array} groups - buildMessageJumpGroups 的结果（全量，未过滤）
 * @param {number} activeIndex - 当前组在 groups 中的下标，-1 表示尚无命中组
 * @param {boolean} isPinned - 是否处于钉住态
 * @param {string} query - 当前搜索关键词（非空时只渲染命中条目，编号仍是原始组序）
 */
export function renderQuestionListHtml(groups, activeIndex, isPinned, query = '') {
  const matched = filterJumpGroups(groups, query);
  const items = matched.map(({ group, index }) => {
    const anchor = group.userElement || group.start;
    const displayText = getQuestionPreview(anchor);
    const messageId = (anchor.dataset && anchor.dataset.messageId) || '';
    const time = formatNavTime(anchor.dataset && anchor.dataset.timestamp);
    const title = time ? `${displayText} · ${time}` : displayText;
    const isCurrent = index === activeIndex;
    const cls = `chat-nav-question-item${isCurrent ? ' current' : ''}`;
    // 分叉点取该问题下方的 AI 回答消息（含该回答），而不是停在用户提问本身
    const forkAnchor = [...(group.elements || [])].reverse().find(
      (el) => el && el.classList && el.classList.contains('assistant') && el.dataset && el.dataset.messageId
    );
    const forkMessageId = (forkAnchor && forkAnchor.dataset && forkAnchor.dataset.messageId) || '';
    const actionDefs = [
      { key: 'copy', label: t('chat.navActionCopy') },
      { key: 'insert', label: t('chat.navActionInsert') },
      ...(forkMessageId ? [{ key: 'fork', label: t('chat.navActionFork') }] : []),
      { key: 'del', label: t('chat.navActionDelete'), danger: true },
    ];
    const actionsHtml = `<span class="chat-nav-question-actions">${actionDefs.map((def) => {
      const actionCls = `chat-nav-question-action chat-nav-question-action-${def.key}${def.danger ? ' chat-nav-question-action-del' : ''}`;
      return `<button type="button" class="${actionCls}" data-nav-action="${def.key}" title="${escapeAttr(def.label)}" aria-label="${escapeAttr(def.label)}">${QUESTION_ACTION_ICONS[def.key] || ''}</button>`;
    }).join('')}</span>`;
    // 序号、正文、时间各是条目 flex 行的独立列：序号单独成列，正文折行的第二行
    // 才会与第一行文字左对齐（inline 序号会让折行回退到 x=0、顶到序号下方）。
    // 两行省略号的渲染前提见 styles.css 的 .chat-nav-question-text 注释（text-overflow 驱动）。
    // data-group-index 供过滤态下按原始下标反查高亮/键盘导航，aria-current 让读屏也能定位当前组。
    const idxHtml = `<span class="idx">${index + 1}</span>`;
    const textHtml = `<span class="chat-nav-question-text">${escapeAttr(displayText)}</span>`;
    const timeHtml = time ? `<span class="chat-nav-question-time">${escapeAttr(time)}</span>` : '';
    return `<div class="${cls}" data-message-id="${escapeAttr(messageId)}" role="button" tabindex="0" data-group-index="${index}" data-fork-message-id="${escapeAttr(forkMessageId)}" aria-current="${isCurrent ? 'true' : 'false'}" title="${escapeAttr(title)}">${idxHtml}${textHtml}${timeHtml}${actionsHtml}</div>`;
  }).join('');

  const pinLabel = t(isPinned ? 'chat.navUnpinLabel' : 'chat.navPinLabel');
  const current = activeIndex >= 0 ? activeIndex + 1 : groups.length;
  const header = `<div class="chat-nav-question-header"><span>${t('chat.navQuestionTitle')}</span><button type="button" class="chat-nav-pin${isPinned ? ' on' : ''}" title="${escapeAttr(pinLabel)}">${escapeAttr(pinLabel)}</button><span class="count">${t('chat.navPosition', { current, total: groups.length })}</span></div>`;
  const search = groups.length >= NAV_SEARCH_MIN_GROUPS
    ? `<div class="chat-nav-question-filter"><input type="search" class="chat-nav-question-search" data-role="nav-search" placeholder="${escapeAttr(t('chat.navSearchPlaceholder'))}" value="${escapeAttr(query)}" aria-label="${escapeAttr(t('chat.navSearchPlaceholder'))}"></div>`
    : '';
  const empty = matched.length === 0 ? `<div class="chat-nav-question-empty">${escapeAttr(t('chat.navNoMatch'))}</div>` : '';

  return `${header}${search}<div class="chat-nav-question-list">${empty || items}</div>`;
}

/**
 * 把手密度圆点的排布口径（与 styles.css 的 .chat-nav-density padding 对齐）。
 * - 高度随提问数增长，但最低仍是原来的小长条高度，最高只占对话区三成：
 *   再高就变成一整条贴着正文的竖线，既挡视线、又让悬停热区大得容易误触。
 * - 点距 7px 是「3~5px 的点 + 一点留白」的下限，比这更密就分不清颗数了。
 */
export const NAV_RAIL = {
  minHeight: 96,
  perQuestion: 10,
  maxViewportRatio: 0.3,
  dotPitch: 7,
  paddingY: 6,
};

/**
 * 把手高度：一个问题一格，问题越多把手越长，但有下限与上限。
 * @param {number} total - 提问（问答组）数量
 * @param {number} viewportHeight - 对话区可视高度
 * @returns {number} 把手高度（px）
 */
export function computeNavRailHeight(total, viewportHeight) {
  const count = Math.max(1, Math.floor(Number(total) || 1));
  const wanted = NAV_RAIL.minHeight + (count - 1) * NAV_RAIL.perQuestion;
  const max = Math.max(NAV_RAIL.minHeight, (Number(viewportHeight) || 0) * NAV_RAIL.maxViewportRatio);
  return Math.round(Math.max(NAV_RAIL.minHeight, Math.min(wanted, max)));
}

/**
 * 把提问装进把手：装得下就是一个问题一个点；高度到顶仍装不下时，
 * 把相邻问题合并成一个「密度点」（count 记录合并了几个），点径/深浅随之加深。
 * 圆点数量因此永远有上限，不会细到糊成一条线，同时“这里问题密”仍然看得出来。
 * @param {number} total - 提问数量
 * @param {number} railHeight - computeNavRailHeight 的结果（或样式实测高度）
 * @returns {Array<{start: number, end: number, count: number}>} end 为开区间，start 即该点代表的第一个组下标
 */
export function buildNavDensityBuckets(total, railHeight) {
  const count = Math.max(0, Math.floor(Number(total) || 0));
  if (count === 0) return [];
  const usable = Math.max(0, (Number(railHeight) || NAV_RAIL.minHeight) - NAV_RAIL.paddingY * 2);
  const slots = Math.max(1, Math.min(count, Math.floor(usable / NAV_RAIL.dotPitch) + 1));
  const at = (i) => Math.floor((i * count) / slots);
  return Array.from({ length: slots }, (_, s) => ({
    start: at(s),
    end: at(s + 1),
    count: at(s + 1) - at(s),
  }));
}

// ==================== 弹窗全屏切换 ====================

const MODAL_FULLSCREEN_EXPAND_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>';
const MODAL_FULLSCREEN_COLLAPSE_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3"/></svg>';

/**
 * 初始化弹窗右上角全屏切换按钮
 * 约定：modalEl 内存在 .modal-container，切换 fullscreen 类控制铺满视口
 * @param {HTMLElement} modalEl
 * @param {HTMLElement} btnEl
 * @param {(isFull: boolean) => void} [onChange]
 */
export function initModalFullscreen(modalEl, btnEl, onChange) {
  const container = modalEl ? modalEl.querySelector('.modal-container') : null;
  if (!container || !btnEl) {
    return { isFullscreen: () => false, setFullscreen: () => {} };
  }

  function isFullscreen() {
    return container.classList.contains('fullscreen');
  }

  function setFullscreen(isFull) {
    container.classList.toggle('fullscreen', isFull);
    btnEl.innerHTML = isFull ? MODAL_FULLSCREEN_COLLAPSE_SVG : MODAL_FULLSCREEN_EXPAND_SVG;
    const label = t(isFull ? 'common.exitFullscreen' : 'common.fullscreen');
    btnEl.title = label;
    btnEl.setAttribute('aria-label', label);
    if (onChange) onChange(isFull);
  }

  btnEl.addEventListener('click', (e) => {
    e.stopPropagation();
    setFullscreen(!isFullscreen());
  });

  return { isFullscreen, setFullscreen };
}
