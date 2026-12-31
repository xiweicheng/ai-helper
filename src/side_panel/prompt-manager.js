import state from './state.js';
import { showToast, adjustInputHeight, getSystemPrompt, getApiParams, ensureChatConfigLoaded, escapeHtml, escapeAttr, updateDropdownPosition } from './utils.js';
import { addToInputHistory } from './input-history.js';
import { callApi, addContextBubble, addMessage, buildUserContent, stripImagesFromContent, addLoadingMessage, removeLoadingMessage, saveChatHistory, renderMessageMermaid, buildKnowledgeContextText, renderKnowledgeContextBubbles, refreshSelectionIndicatorFromState } from './chat-manager.js';
import { markSessionCompleted } from './session-manager.js';
import { notifyGenerationEnded, notifyAssistantAnswerCompleted } from './generation-lifecycle.js';
import { compressQuotedContext, getMessageBudget } from '../shared/token-counter.js';
import { selectHistoryForSend, applyCompactionInjection } from '../shared/context-usage.js';
import { runCompaction, computeCurrentUsage } from './context-indicator.js';
import { runAutoCompactionBeforeSend } from './auto-compaction.js';
import { shouldShowSkillsTab, switchDropdownTab, getEnabledSkills, getVisibleSkills, getSkillScopeLabel, selectSkill, updateSkillSelection, shouldShowMcpTab, getMcpServices, selectMcpService, getSkillContextText, getMcpContextText, refreshSkillPickedState, refreshMcpPickedState, renderSkillIndicator, renderMcpIndicator } from './skill-selector.js';
import { clearPageSelection } from './page-selector.js';
import { refreshKnowledgePickedState, renderKnowledgeIndicator } from './agent-at-selector.js';
import { replaceActiveTrigger } from './input-trigger.js';
import { buildFileContentText, renderFilePreviews } from './file-extract.js';
import { renderImagePreviewsFromChat } from './image-preview.js';
import { saveDocImageSnapshot, buildChatImageHint } from './doc-images.js';
import logger from '../shared/logger.js';
import { t, registerTranslations } from '../shared/i18n.js';
import { playCompletionFeedback, playFailureFeedback } from './completion-feedback.js';
import { getAgent } from './agent-store.js';
import { normalizeTurnOverrides, snapshotTurnOverrides, consumeTurnOverrides, clearTurnOverrideAgent, clearTurnOverrideModel } from './turn-override.js';
import { getState as getModelProfilesState, resolveAgentProviderFromState, requiresReasoningContentHistory, attachReasoningContentToHistory } from '../shared/model-profiles.js';

registerTranslations('zh', {
  promptMgr: {
    promptsTabCount: '指令 ({count})',
    skillsTabCount: '技能 ({count})',
    mcpTabCount: 'MCP ({count})',
    noMatchPrompt: '暂无匹配的指令',
    mergedHeaderHint: '方向键切换 · Enter发送/选中并关闭 · Ctrl+Enter带入/多选反选 · Esc取消',
    noMatchResult: '暂无匹配结果',
    requestFailed: '❌ 请求失败：{message}',
    emptyPromptHint: '暂无指令，请添加',
    menuEnableTooltip: '加入右键菜单',
    menuDisableTooltip: '移出右键菜单',
    codeAndContentRequired: '请填写编码和内容',
    codeExists: '编码已存在',
    saveChanges: '保存修改',
    globalScope: '全局',
    projectScope: '项目',
    globalPromptScope: '全局指令',
    projectPromptScope: '项目指令',
    confirmDeletePrompt: '确定要删除指令 "/{code}" 吗？',
  },
});

registerTranslations('en', {
  promptMgr: {
    promptsTabCount: 'Instructions ({count})',
    skillsTabCount: 'Skills ({count})',
    mcpTabCount: 'MCP ({count})',
    noMatchPrompt: 'No matching instructions',
    mergedHeaderHint: 'Arrow keys to switch · Enter to send / select & close · Ctrl+Enter to insert / multi-select · Esc to cancel',
    noMatchResult: 'No matching results',
    requestFailed: '❌ Request failed: {message}',
    emptyPromptHint: 'No instructions yet, please add one',
    menuEnableTooltip: 'Add to right-click menu',
    menuDisableTooltip: 'Remove from right-click menu',
    codeAndContentRequired: 'Please fill in both code and content',
    codeExists: 'Code already exists',
    saveChanges: 'Save changes',
    globalScope: 'Global',
    projectScope: 'Project',
    globalPromptScope: 'Global instruction',
    projectPromptScope: 'Project instruction',
    confirmDeletePrompt: 'Are you sure you want to delete instruction "/{code}"?',
  },
});

// 指令图标 SVG（与指令管理按钮一致；加号菜单二级面板同款复用）
export const PROMPT_ICON_SVG = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="12" height="10" rx="2"/><path d="M5.5 6.5l2 2-2 2"/><path d="M9.5 11H12"/></svg>';

/**
 * 合并「项目指令 + 全局指令」：项目项排在前面，键全局唯一
 * - 全局指令沿用 code 作为 key（保持既有调用方不变）
 * - 项目指令用 `proj:<slug>` 作为 key，避免与全局同名 code 冲突
 */
function getAllPrompts() {
  const projectPrompts = state.projectCommands || [];
  const globals = (state.customPrompts || []).map(prompt => ({
    ...prompt,
    key: prompt.key || prompt.code,
    scope: prompt.scope || 'global',
  }));
  return [...projectPrompts, ...globals];
}

/**
 * 按 key（或旧 code）查找指令
 * @param {string} key
 */
function findPromptByKey(key) {
  return getAllPrompts().find(prompt => prompt.key === key || prompt.code === key) || null;
}

// ==================== 清除选中内容上下文（sendPromptByCode 依赖） ====================

/**
 * 清除选中内容上下文
 */
function clearSelectedContext() {
  logger.debug('[SidePanel] clear selectedcontenttext ');
  state.selectedContextText = '';
  state.quotedContextText = '';
  const indicator = document.getElementById('selectionIndicator');
  const userInput = document.getElementById('userInput');

  if (indicator) {
    indicator.classList.remove('show');
    logger.debug('[SidePanel] hiddenselected contentprompt');
  }

  // 隐藏浮动菜单
  if (typeof window.hideFloatingMenu === 'function') {
    window.hideFloatingMenu();
  }

  // 移除输入框中的选中内容前缀
  if (userInput && userInput.value.startsWith('[选中内容]')) {
    const lines = userInput.value.split('\n');
    let startIndex = 0;
    // 找到 [用户问题] 行的位置
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startsWith('[用户问题]')) {
        startIndex = i;
        break;
      }
    }
    if (startIndex > 0) {
      userInput.value = lines.slice(startIndex).join('\n');
      userInput.dispatchEvent(new Event('input'));
      logger.debug('[SidePanel] removedinput box selected content before suffix');
    }
  }

  // 重置选中相关状态
  state.lastSelectedText = '';
  state.currentSelectionRange = null;
}

// ==================== 指令拖拽排序 ====================

/**
 * 初始化指令拖拽排序
 */
export function initPromptDragAndDrop() {
  const list = document.getElementById('promptManageList');
  const items = list.querySelectorAll('.prompt-manage-item');

  items.forEach(item => {
    // 拖拽开始
    item.addEventListener('dragstart', (e) => {
      state.draggedItemIndex = parseInt(item.dataset.index);
      item.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', state.draggedItemIndex);
    });

    // 拖拽结束
    item.addEventListener('dragend', () => {
      item.classList.remove('dragging');
      // 清除所有 drag-over 样式
      items.forEach(i => i.classList.remove('drag-over'));
      state.draggedItemIndex = null;
    });

    // 拖拽经过
    item.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      item.classList.add('drag-over');
    });

    // 拖拽离开
    item.addEventListener('dragleave', () => {
      item.classList.remove('drag-over');
    });

    // 放置
    item.addEventListener('drop', (e) => {
      e.stopPropagation();
      e.preventDefault();

      const targetIndex = parseInt(item.dataset.index);

      if (state.draggedItemIndex !== null && state.draggedItemIndex !== targetIndex) {
        // 交换位置
        const temp = state.customPrompts[state.draggedItemIndex];
        state.customPrompts.splice(state.draggedItemIndex, 1);
        state.customPrompts.splice(targetIndex, 0, temp);

        // 保存并重新渲染
        chrome.storage.local.set({ customPrompts: state.customPrompts });
        renderPromptManageList();
      }

      item.classList.remove('drag-over');
    });
  });
}

// ==================== 指令管理按钮 ====================

/**
 * 添加指令管理按钮到工具栏
 */
export function addPromptManageButton() {
  const promptDropdownHeader = document.querySelector('#promptDropdown .prompt-dropdown-header');
  if (!promptDropdownHeader) return;

  // 检查是否已添加，防止重复
  if (promptDropdownHeader.querySelector('.prompt-manage-btn')) return;

  const manageBtn = document.createElement('button');
  manageBtn.className = 'prompt-manage-btn';
  manageBtn.title = t('promptManager.title');
  manageBtn.style.fontSize = 'calc(13px * var(--ui-font-scale, 1))';
  manageBtn.innerHTML = '✚';
  manageBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    showPromptManageModal();
  });

  promptDropdownHeader.appendChild(manageBtn);
}

// ==================== 指令选择器 ====================

/**
 * 显示指令选择器
 * @param {string} filterText - 预填过滤文本
 * @param {string|null} targetTab - 指定打开的 Tab（菜单直达）；null 时保持“记忆上次 Tab”行为
 */
export async function showPromptSelector(filterText = '', targetTab = null) {
  const promptSelector = document.getElementById('promptSelector');
  const promptDropdown = document.getElementById('promptDropdown');

  // 动态计算下拉框位置，确保紧贴在输入框上方
  updateDropdownPosition();

  promptSelector.style.display = 'block';
  promptDropdown.classList.add('show');

  // 检查是否显示技能 Tab 和 MCP Tab
  const skillsTab = document.getElementById('skillsTab');
  const mcpTab = document.getElementById('mcpTab');
  const showSkills = skillsTab ? await shouldShowSkillsTab() : false;
  const showMcp = mcpTab ? await shouldShowMcpTab() : false;
  if (skillsTab) {
    skillsTab.style.display = showSkills ? 'block' : 'none';
  }
  if (mcpTab) {
    mcpTab.style.display = showMcp ? 'block' : 'none';
  }

  // 更新 Tab 标题，附加上选项数量（异步获取，不阻塞弹窗显示）
  updateTabCounts(showSkills, showMcp);

  if (filterText) {
    // 有搜索内容：合并显示指令和技能
    await renderMergedList(filterText);
  } else {
    // 无搜索内容：Tab 模式；菜单直达的 targetTab 优先于上次记忆的 Tab
    const preferred = targetTab || state.lastActiveDropdownTab || 'prompts';
    const preferredEl = document.querySelector(`#promptDropdownTabs .prompt-tab[data-tab="${preferred}"]`);
    // 如果目标 Tab 不存在或不可见，回退到第一个可见 Tab
    let resolvedTab = 'prompts';
    if (preferredEl && preferredEl.style.display !== 'none') {
      resolvedTab = preferred;
    } else {
      // 找第一个可见的 Tab
      const tabs = document.querySelectorAll('#promptDropdownTabs .prompt-tab');
      for (const t of tabs) {
        if (t.style.display !== 'none') {
          resolvedTab = t.dataset.tab;
          break;
        }
      }
    }
    await switchDropdownTab(resolvedTab);
    renderPromptList(filterText);
  }
}

/**
 * 隐藏指令选择器
 */
export function hidePromptSelector() {
  const promptSelector = document.getElementById('promptSelector');
  const promptDropdown = document.getElementById('promptDropdown');

  promptSelector.style.display = 'none';
  promptDropdown.classList.remove('show');
  state.selectedPromptIndex = -1;
  state.showMergedList = false;

  // 恢复 Tab 栏显示
  const tabsContainer = document.getElementById('promptDropdownTabs');
  if (tabsContainer) tabsContainer.classList.remove('merged-mode');
}

/**
 * 更新 Tab 标题，附加选项数量
 * 异步获取数据，不阻塞弹窗显示
 */
async function updateTabCounts(showSkills, showMcp) {
  try {
    // 指令数量（含项目指令）
    const promptCount = getAllPrompts().length;
    const promptsTab = document.querySelector('#promptDropdownTabs .prompt-tab[data-tab="prompts"]');
    if (promptsTab) {
      promptsTab.textContent = t('promptMgr.promptsTabCount', { count: promptCount });
    }

    // 技能数量（全量可选技能，不受子助手绑定限制）
    if (showSkills) {
      const skills = await getVisibleSkills();
      const skillsTab = document.getElementById('skillsTab');
      if (skillsTab) {
        skillsTab.textContent = t('promptMgr.skillsTabCount', { count: skills.length });
      }
    }

    // MCP 服务数量
    if (showMcp) {
      const mcpServices = await getMcpServices();
      const mcpTab = document.getElementById('mcpTab');
      if (mcpTab) {
        mcpTab.textContent = t('promptMgr.mcpTabCount', { count: mcpServices.length });
      }
    }
  } catch {
    // 获取失败则保持默认标题
  }
}

/**
 * 切换指令选择器显示/隐藏
 */
export async function togglePromptSelector() {
  const promptSelector = document.getElementById('promptSelector');
  const promptDropdown = document.getElementById('promptDropdown');
  const userInput = document.getElementById('userInput');

  if (promptSelector.style.display !== 'none' && promptDropdown.classList.contains('show')) {
    hidePromptSelector();
  } else {
    await showPromptSelector();
    // 让输入框获得焦点，以便键盘事件可以触发
    userInput.focus();
  }
}

/**
 * 更新指令列表（用于输入时实时过滤）
 */
export function updatePromptList(filterText = '') {
  if (filterText) {
    renderMergedList(filterText);
  } else {
    renderPromptList(filterText);
  }
}

/**
 * 渲染指令列表
 */
export function renderPromptList(filterText = '') {
  const promptList = document.getElementById('promptList');
  const filterLower = filterText.toLowerCase();
  const filteredPrompts = getAllPrompts().filter(prompt => {
    if (!filterText) return true;
    return (prompt.code || '').toLowerCase().includes(filterLower) ||
           (prompt.content || '').toLowerCase().includes(filterLower) ||
           (prompt.description || '').toLowerCase().includes(filterLower);
  });

  if (filteredPrompts.length === 0) {
    promptList.innerHTML = `<div class="prompt-empty">${t('promptMgr.noMatchPrompt')}</div>`;
    state.selectedPromptIndex = -1;
    return;
  }

  // 默认选中第一条
  state.selectedPromptIndex = 0;

  promptList.innerHTML = filteredPrompts.map((prompt, index) => `
    <div class="prompt-item prompt-instruction ${index === state.selectedPromptIndex ? 'selected' : ''}" data-index="${index}" data-code="${escapeAttr(prompt.key)}">
      <span class="prompt-item-index">${index + 1}</span>
      <span class="prompt-item-icon">${PROMPT_ICON_SVG}</span>
      <span class="prompt-item-main">
        <span class="prompt-item-code" title="${escapeAttr(prompt.code || '')}">${escapeHtml(prompt.code)}</span>
        <span class="prompt-item-content" title="${escapeAttr(prompt.content || '')}">${escapeHtml(prompt.content)}</span>
      </span>
      <span class="prompt-scope-badge${prompt.scope === 'project' ? ' project-scope' : ''}">${prompt.scope === 'project' ? t('promptMgr.projectPromptScope') : t('promptMgr.globalPromptScope')}</span>
    </div>
  `).join('');

  // 绑定点击事件
  promptList.querySelectorAll('.prompt-item').forEach(item => {
    item.addEventListener('click', (e) => {
      const code = item.dataset.code;
      // 如果按下Ctrl键（或Mac的Cmd键），则将指令带入文本框，否则直接发送
      if (e.ctrlKey || e.metaKey) {
        insertPromptToInputByCode(code);
      } else {
        sendPromptByCode(code);
      }
    });
  });
}

/**
 * 渲染合并列表（指令 + 技能 + MCP，用于搜索模式）
 */
async function renderMergedList(filterText = '') {
  const promptList = document.getElementById('promptList');
  const skillList = document.getElementById('skillList');
  const mcpList = document.getElementById('mcpList');
  const tabsContainer = document.getElementById('promptDropdownTabs');
  const headerText = document.querySelector('#promptDropdownHeader .prompt-dropdown-header-text');
  const promptManageBtn = document.querySelector('#promptDropdownHeader .prompt-manage-btn');
  const skillManageBtn = document.querySelector('#promptDropdownHeader .skill-manage-btn');
  const mcpManageBtn = document.querySelector('#promptDropdownHeader .mcp-manage-btn');

  // 隐藏 Tab 按钮（显示聚合搜索标题）和其他列表
  if (tabsContainer) tabsContainer.classList.add('merged-mode');
  if (skillList) skillList.style.display = 'none';
  if (mcpList) mcpList.style.display = 'none';
  if (promptList) promptList.style.display = 'block';
  if (headerText) headerText.textContent = t('promptMgr.mergedHeaderHint');
  if (promptManageBtn) promptManageBtn.style.display = '';
  if (skillManageBtn) skillManageBtn.style.display = 'none';
  if (mcpManageBtn) mcpManageBtn.style.display = 'none';

  state.showMergedList = true;
  state.activeDropdownTab = 'prompts';

  const filterLower = filterText.toLowerCase();

  // 过滤指令（含项目指令）
  const filteredPrompts = getAllPrompts().filter(p => {
    if (!filterText) return true;
    return (p.code || '').toLowerCase().includes(filterLower) ||
           (p.content || '').toLowerCase().includes(filterLower) ||
           (p.description || '').toLowerCase().includes(filterLower);
  });

  // 过滤技能
  let filteredSkills = [];
  const canShowSkills = await shouldShowSkillsTab();
  if (canShowSkills) {
    const skills = await getVisibleSkills();
    filteredSkills = skills.filter(s => {
      if (!filterText) return true;
      return (s.name || '').toLowerCase().includes(filterLower) ||
             (s.description || '').toLowerCase().includes(filterLower);
    });
  }

  // 过滤 MCP 服务
  let filteredMcpServices = [];
  const canShowMcp = await shouldShowMcpTab();
  if (canShowMcp) {
    const mcpServices = await getMcpServices();
    filteredMcpServices = mcpServices.filter(s => {
      if (!filterText) return true;
      return (s.serverName || '').toLowerCase().includes(filterLower) ||
             (s.serverId || '').toLowerCase().includes(filterLower);
    });
  }

  const totalItems = filteredPrompts.length + filteredSkills.length + filteredMcpServices.length;
  // 更新聚合搜索标题，附上结果数量
  const mergedTitle = document.getElementById('promptMergedTitle');
  if (mergedTitle) mergedTitle.textContent = t('promptSelector.mergedTitleCount', { count: totalItems });
  if (totalItems === 0) {
    promptList.innerHTML = `<div class="prompt-empty">${t('promptMgr.noMatchResult')}</div>`;
    state.selectedPromptIndex = -1;
    return;
  }

  state.selectedPromptIndex = 0;
  let mergedIndex = 0;

  const promptHtml = filteredPrompts.map(p => {
    const html = `
      <div class="prompt-item prompt-instruction ${mergedIndex === 0 ? 'selected' : ''}" data-index="${mergedIndex}" data-type="prompt" data-code="${escapeAttr(p.key)}">
        <span class="prompt-item-index">${mergedIndex + 1}</span>
        <span class="prompt-item-icon">${PROMPT_ICON_SVG}</span>
        <span class="prompt-item-main">
          <span class="prompt-item-code" title="${escapeAttr(p.code || '')}">${escapeHtml(p.code)}</span>
          <span class="prompt-item-content" title="${escapeAttr(p.content || '')}">${escapeHtml(p.content)}</span>
        </span>
        <span class="prompt-scope-badge${p.scope === 'project' ? ' project-scope' : ''}">${p.scope === 'project' ? t('promptMgr.projectPromptScope') : t('promptMgr.globalPromptScope')}</span>
      </div>`;
    mergedIndex++;
    return html;
  }).join('');

  const skillHtml = filteredSkills.map(s => {
    const isDisabled = s.enabled === false;
    const itemTitle = isDisabled
      ? `${s.name}\n${t('skillSelector.disabledTooltip')}`
      : s.name;
    const html = `
      <div class="prompt-item prompt-instruction merged-skill-item ${mergedIndex === 0 ? 'selected' : ''} ${isDisabled ? 'merged-skill-item-disabled' : ''}" data-index="${mergedIndex}" data-type="skill" data-skill-name="${escapeHtml(s.name)}" title="${escapeAttr(itemTitle)}">
        <span class="prompt-item-index">${mergedIndex + 1}</span>
        <span class="prompt-item-icon merged-skill-icon">🧩</span>
        <span class="prompt-item-main">
          <span class="prompt-item-code" title="${escapeAttr(s.name || '')}">${escapeHtml(s.name)}</span>
          ${s.description ? `<span class="prompt-item-content" title="${escapeAttr(s.description)}">${escapeHtml(s.description)}</span>` : ''}
        </span>
        <span class="merged-item-badge badge-skill">${getSkillScopeLabel(s)}</span>
        ${isDisabled ? `<span class="merged-item-badge badge-disabled">${t('skillSelector.disabledBadge')}</span>` : ''}
      </div>`;
    mergedIndex++;
    return html;
  }).join('');

  const mcpHtml = filteredMcpServices.map(s => {
    const inactive = s.effectiveOpen === false;
    const html = `
      <div class="prompt-item merged-mcp-item ${mergedIndex === 0 ? 'selected' : ''} ${inactive ? 'merged-mcp-item-inactive' : ''}" data-index="${mergedIndex}" data-type="mcp" data-server-id="${escapeHtml(s.serverId)}" data-server-name="${escapeHtml(s.serverName)}">
        <span class="prompt-item-index">${mergedIndex + 1}</span>
        <span class="prompt-item-content" title="${escapeAttr(s.serverName || '')}">🔌 ${escapeHtml(s.serverName)}</span>
        ${inactive ? `<span class="merged-item-badge badge-mcp-inactive">${t('skillSelector.mcpInactiveBadge')}</span>` : ''}
        <span class="merged-item-badge badge-mcp">MCP</span>
      </div>`;
    mergedIndex++;
    return html;
  }).join('');

  promptList.innerHTML = promptHtml + skillHtml + mcpHtml;

  // 绑定点击事件
  promptList.querySelectorAll('.prompt-item').forEach(item => {
    item.addEventListener('click', async (e) => {
      const type = item.dataset.type;
      if (type === 'skill') {
        const skillName = item.dataset.skillName;
        const skills = await getVisibleSkills();
        // 多选：selectSkill 内部清除 / 触发文本并刷新标记，保持下拉框打开便于连续勾选
        selectSkill(skillName, skills);
        // Ctrl/Cmd+点击：选中后关闭下拉框（多选场景的单选快捷方式）
        if (e.ctrlKey || e.metaKey) hidePromptSelector();
      } else if (type === 'mcp') {
        const serverId = item.dataset.serverId;
        const serverName = item.dataset.serverName;
        const mcpServices = await getMcpServices();
        // 多选：selectMcpService 内部清除 / 触发文本并刷新标记，保持下拉框打开便于连续勾选
        selectMcpService(serverId, serverName, mcpServices);
        // Ctrl/Cmd+点击：选中后关闭下拉框（多选场景的单选快捷方式）
        if (e.ctrlKey || e.metaKey) hidePromptSelector();
      } else {
        const code = item.dataset.code;
        if (e.ctrlKey || e.metaKey) {
          insertPromptToInputByCode(code);
        } else {
          sendPromptByCode(code);
        }
      }
    });
  });

  // 刷新技能/MCP 已选标记（多选状态）
  refreshSkillPickedState();
  refreshMcpPickedState();
}

/**
 * 更新指令选中状态
 */
export function updatePromptSelection(promptItems) {
  promptItems.forEach((item, index) => {
    if (index === state.selectedPromptIndex) {
      item.classList.add('selected');
      item.scrollIntoView({ block: 'nearest' });
    } else {
      item.classList.remove('selected');
    }
  });
}

/**
 * 通过编码插入指令到输入框（Ctrl+Enter）
 * @param {string} code - 指令编码
 * @param {{skipTriggerStrip?: boolean}} [options] - skipTriggerStrip=true 时保留输入框全文（菜单面板场景，不按 / 截断）
 */
export function insertPromptToInputByCode(code, { skipTriggerStrip = false } = {}) {
  const prompt = findPromptByKey(code);
  if (!prompt) return;

  const userInput = document.getElementById('userInput');
  const value = userInput.value;
  const caret = userInput.selectionStart;

  let newValue;
  let newCaret;
  if (skipTriggerStrip) {
    // 菜单面板场景：无 / 触发符，输入框全文保留，在末尾追加指令
    newValue = value + (value && !value.endsWith('\n') ? '\n\n' : '') + prompt.content;
    newCaret = newValue.length;
  } else {
    // 弹窗场景：把光标前的 /code 触发 token 原地替换为指令正文，
    // token 之前与光标之后的内容（包括其他行）一律保留——填入式指令不能把
    // 用户写在其他行的内容清掉。旧实现按最后一个 / 截断到文末会一并清空下方内容。
    const replaced = replaceActiveTrigger(value, caret, 'slash', prompt.content);
    if (replaced) {
      newValue = replaced.value;
      newCaret = replaced.caret;
    } else {
      // 没有可替换的合法触发符（弹窗理论上只在合法位置打开）：退化为光标处插入
      newValue = value.substring(0, caret) + prompt.content + value.substring(caret);
      newCaret = caret + prompt.content.length;
    }
  }

  userInput.value = newValue;
  userInput.focus();
  userInput.selectionStart = userInput.selectionEnd = newCaret;

  // 隐藏指令选择器
  hidePromptSelector();

  // 自动调整输入框高度
  adjustInputHeight();

  logger.debug('[SidePanel] trackaddpromptword to input box:', prompt.code, prompt.content);
}

/**
 * 通过编码发送指令（直接发送消息）
 */
export async function sendPromptByCode(code) {
  const prompt = findPromptByKey(code);
  if (!prompt) return;

  // 防止重复点击
  if (state.isGenerating) {
    logger.debug('[SidePanel] generating,please wait...');
    return;
  }

  // 指令直发也先复用填入逻辑：替换光标前的 /code（无合法触发符则插入光标处），
  // 保留输入框其他内容；发送正文是填入后的完整输入，而不是单独的 prompt.content。
  insertPromptToInputByCode(code);

  // 草稿快照记录填入后的完整内容：收尾只清这一份；等待期间用户新敲的草稿不能抹掉。
  const draftAtEntry = document.getElementById('userInput')?.value || '';
  const promptContentAtEntry = draftAtEntry || prompt.content;

  // 上下文快照：必须在第一个 await 之前取。
  // 后面要等自动压缩、知识库检索、图片快照写入——等完再读 state，
  // 就会把用户这段时间新挂的上下文当成"本条消息的"一起发走并消费掉。
  // 会话标识同理入口固化：等待期间切换会话不能把快照/消息写到别的会话。
  const sessionIdAtEntry = state.activeSessionId;
  const ctxSnapshot = {
    quotedContextText: state.quotedContextText || '',
    selectedContextText: state.selectedContextText || '',
    selectedSkills: state.selectedSkills.slice(),
    selectedMcpServices: state.selectedMcpServices.slice(),
    knowledgeRefs: state.knowledgeRefs.slice(),
    selectedPage: state.selectedPage,
    attachedImages: state.attachedImages.slice(),
    attachedFiles: state.attachedFiles.slice(),
    turnOverrides: snapshotTurnOverrides(),
  };
  // 单轮临时指定（与主发送链路一致）：仅本轮生效，不写回会话助手/模型
  const turnOverride = normalizeTurnOverrides(ctxSnapshot.turnOverrides);
  let tempAgent = null;
  if (turnOverride && turnOverride.agent) {
    try { tempAgent = await getAgent(turnOverride.agent.id); } catch { tempAgent = null; }
    if (!tempAgent) {
      showToast(t('turnOverride.agentMissing', { name: turnOverride.agent.name || turnOverride.agent.id }), 'warning');
      if (state.turnOverrides && state.turnOverrides.agent
        && state.turnOverrides.agent.id === turnOverride.agent.id) {
        clearTurnOverrideAgent();
      }
    }
  }
  // 临时模型可来自任意已配置厂商：按 profileId 解析厂商连接信息（不存在则提示并回退会话模型）
  let tempModel = turnOverride && turnOverride.model ? turnOverride.model : null;
  let tempProviderProfileId = null;
  let tempProviderName = tempModel ? (tempModel.providerName || '') : '';
  // 临时助手绑定模型（没有临时模型）时请求仍走当前激活厂商，记录发送时的厂商快照，
  // 供该轮 Token 余额判断与推荐追问沿用，避免用户之后切厂商后误用新配置
  let activeProviderProfileId = '';
  let activeProviderName = '';
  if (tempModel || (tempAgent && tempAgent.model)) {
    try {
      const profilesState = await getModelProfilesState();
      const activeProfile = profilesState.profiles.find(p => p.id === profilesState.activeProfileId) || null;
      activeProviderProfileId = activeProfile ? (activeProfile.id || '') : '';
      activeProviderName = activeProfile ? (activeProfile.name || '') : '';
      if (tempModel) {
        const profile = tempModel.profileId
          ? profilesState.profiles.find(p => p.id === tempModel.profileId)
          : activeProfile;
        if (profile) {
          tempProviderProfileId = profile.id;
          tempProviderName = profile.name || tempProviderName;
        } else if (tempModel.profileId) {
          showToast(t('turnOverride.providerMissing', { name: tempModel.providerName || tempModel.name }), 'warning');
          if (state.turnOverrides && state.turnOverrides.model
            && (state.turnOverrides.model.profileId || '') === tempModel.profileId) {
            clearTurnOverrideModel();
          }
          tempModel = null;
          tempProviderName = '';
        }
      } else if (tempAgent && tempAgent.model) {
        // 临时助手：显式绑定厂商优先；旧助手（无厂商绑定）默认沿用当前激活厂商，
        // 仅当激活厂商不包含该模型且能唯一匹配到其它已配置厂商时补齐厂商覆盖
        const resolved = resolveAgentProviderFromState(profilesState, tempAgent, tempAgent.model);
        if (resolved.profile && resolved.profileId && (tempAgent.providerProfileId || !resolved.fallbackToActive)) {
          tempProviderProfileId = resolved.profileId;
          tempProviderName = resolved.profile.name || '';
        }
      }
    } catch { /* 读取厂商配置失败：保留模型名，按当前厂商配置尝试 */ }
  }
  // 直发链路仍以当前会话的 DOM/内存历史落消息与发起生成：等待期间切换会话会导致
  // 快照写旧会话、消息/请求落新会话，因此在关键 await 后校验会话未变，变了就放弃本次发送
  const abortDirectSendIfSessionChanged = (stage) => {
    if (state.activeSessionId === sessionIdAtEntry) return false;
    logger.warn(`[Prompt] active session changed during ${stage}, abort direct prompt send`);
    return true;
  };

  // 阈值驱动的半自动压缩：占用达到阈值则先静默压缩一次；任何失败都放行本次发送
  await runAutoCompactionBeforeSend({
    state,
    getRatio: () => computeCurrentUsage().usage?.ratio ?? 0,
    compact: runCompaction,
  });
  if (abortDirectSendIfSessionChanged('auto compaction')) {
    hidePromptSelector();
    return;
  }

  // 隐藏指令选择器
  hidePromptSelector();

  // 清除欢迎消息
  const chatContainer = document.getElementById('chatContainer');
  const welcomeMessage = chatContainer.querySelector('.welcome-message');
  if (welcomeMessage) {
    welcomeMessage.remove();
  }

  // 如果有选中内容且划词问答开启，拼接到用户消息前面，并标记为已使用
  let userMessage = promptContentAtEntry;
  const hasSelectedContext = ctxSnapshot.selectedContextText && ctxSnapshot.selectedContextText.trim();
  const hasQuotedContext = ctxSnapshot.quotedContextText && ctxSnapshot.quotedContextText.trim();

  // 收集上下文气泡信息，用于持久化保存和刷新恢复
  const contextBubbles = [];

  // 优先处理引用内容
  if (hasQuotedContext) {
    const ctx = ctxSnapshot.quotedContextText.trim();
    const { compressed: compressedCtx, wasCompressed } = compressQuotedContext(ctx);
    userMessage = `[引用内容${wasCompressed ? '摘要' : ''}]\n${compressedCtx}\n\n[用户问题]\n${promptContentAtEntry}`;
    // 先添加独立引用气泡
    addContextBubble('quoted', ctx, false);
    contextBubbles.push({ type: 'quoted', text: ctx });
    // 批次消费：只清与本条快照一致的那份（发送期间用户新挂的属于下一条消息）
    if (state.quotedContextText === ctxSnapshot.quotedContextText) state.quotedContextText = '';
  } else if (hasSelectedContext) {
    const ctx = ctxSnapshot.selectedContextText.trim();
    const { compressed: compressedCtx, wasCompressed } = compressQuotedContext(ctx);
    userMessage = `[选中内容${wasCompressed ? '摘要' : ''}]\n${compressedCtx}\n\n[用户问题]\n${promptContentAtEntry}`;
    // 先添加独立选中内容气泡
    addContextBubble('selected', ctx, false);
    contextBubbles.push({ type: 'selected', text: ctx });
    // 批次消费：只清与本条快照一致的那份（发送期间用户新挂的属于下一条消息）
    if (state.selectedContextText === ctxSnapshot.selectedContextText) state.selectedContextText = '';
  }

  // 注入技能上下文（如果已选中技能，支持多技能），与主发送链路保持对齐
  const skillsSnapshot = ctxSnapshot.selectedSkills;
  const skillContext = await getSkillContextText(skillsSnapshot);
  if (abortDirectSendIfSessionChanged('skill context')) return;
  if (skillContext) {
    userMessage = skillContext + userMessage;
    for (const skill of skillsSnapshot) {
      addContextBubble('skill', t('contextBubble.bubbleSkill', { name: skill.name, desc: skill.description ? '：' + skill.description : '' }), false);
      contextBubbles.push({ type: 'skill', name: skill.name, description: skill.description || '' });
    }
    // 批次消费本条快照里的技能：只移除那批（发送期间用户新选的技能属于下一条消息）
    const consumedSkills = new Set(skillsSnapshot);
    const keptSkills = state.selectedSkills.filter((s) => !consumedSkills.has(s));
    if (keptSkills.length !== state.selectedSkills.length) {
      state.selectedSkills = keptSkills;
      state.selectedSkillIndex = -1;
      renderSkillIndicator();
      refreshSkillPickedState();
    }
  }

  // 注入 MCP 服务上下文（如果已选中 MCP 服务，支持多服务）
  // 被选中的服务本次请求强制下发（forcedMcpServerIds），绕过弹窗关闭/助手排除列表
  let forcedMcpServerIds = null;
  const mcpSnapshot = ctxSnapshot.selectedMcpServices;
  const mcpContext = getMcpContextText(mcpSnapshot);
  if (mcpContext) {
    const forcedIds = mcpSnapshot.map(s => s.serverId).filter(Boolean);
    forcedMcpServerIds = forcedIds.length > 0 ? forcedIds : null;
    userMessage = mcpContext + userMessage;
    for (const svc of mcpSnapshot) {
      addContextBubble('mcp', t('contextBubble.bubbleMcp', { name: svc.serverName }), false);
      contextBubbles.push({ type: 'mcp', serverName: svc.serverName, serverId: svc.serverId || '' });
    }
    // 批次消费本条快照里的 MCP 服务：只移除那批（发送期间用户新选的属于下一条消息）
    const consumedMcp = new Set(mcpSnapshot);
    const keptMcp = state.selectedMcpServices.filter((s) => !consumedMcp.has(s));
    if (keptMcp.length !== state.selectedMcpServices.length) {
      state.selectedMcpServices = keptMcp;
      state.selectedMcpServiceIndex = -1;
      renderMcpIndicator();
      refreshMcpPickedState();
    }
  }

  // 注入知识库检索上下文（如果已引用知识库），与主发送链路保持对齐
  const refsSnapshot = ctxSnapshot.knowledgeRefs;
  if (refsSnapshot.length > 0) {
    const searchingBubble = addContextBubble('knowledge', t('contextBubble.bubbleKnowledgeSearching'), false);
    let kbPayload = null;
    try {
      kbPayload = await buildKnowledgeContextText(promptContentAtEntry, refsSnapshot);
    } catch (err) {
      logger.warn('[SidePanel] knowledge search failed:', err);
    }
    if (searchingBubble && searchingBubble.parentNode) searchingBubble.remove();
    if (abortDirectSendIfSessionChanged('knowledge context')) return;
    if (kbPayload) {
      userMessage = kbPayload.text + userMessage;
      renderKnowledgeContextBubbles(kbPayload.refs, kbPayload.failed === true);
      contextBubbles.push({ type: 'knowledge', refs: kbPayload.refs, failed: kbPayload.failed || undefined });
    }
    // 批次消费本条快照里的知识库引用：只移除那批（发送期间用户新引的属于下一条消息）
    const consumedRefs = new Set(refsSnapshot);
    const keptRefs = state.knowledgeRefs.filter((r) => !consumedRefs.has(r));
    if (keptRefs.length !== state.knowledgeRefs.length) {
      state.knowledgeRefs = keptRefs;
      refreshKnowledgePickedState();
      renderKnowledgeIndicator();
    }
  }

  // 注入网页上下文（如果已选中网页）
  const pageSnapshot = ctxSnapshot.selectedPage;
  if (pageSnapshot) {
    const pageCtx = `[网页上下文]\n标题: ${pageSnapshot.title}\nURL: ${pageSnapshot.url}\ntabId: ${pageSnapshot.id}\n`;
    userMessage = pageCtx + userMessage;
    addContextBubble('page', t('contextBubble.bubblePage', { title: pageSnapshot.title, url: pageSnapshot.url }), false);
    contextBubbles.push({ type: 'page', title: pageSnapshot.title, url: pageSnapshot.url });
    // 批次消费：用户已换成别的页面（引用不同）时那是下一条的，不清
    if (state.selectedPage === pageSnapshot) clearPageSelection();
  }

  // 如果选中内容或引用内容已使用，清除提示条；state 已有新内容则属于下一条消息，绝不能清。
  // 引用与选中同时挂载时本条只带走一份：另一份留着，并按它重绘提示条
  if (hasSelectedContext || hasQuotedContext) {
    if (!state.quotedContextText && !state.selectedContextText) {
      clearSelectedContext();
    } else {
      refreshSelectionIndicatorFromState();
    }
  }

  // 注入文件内容（发送给模型，但不显示在用户消息气泡中），与主发送链路保持对齐
  const attachedFilesSnapshot = ctxSnapshot.attachedFiles;
  const attachedImagesSnapshot = (ctxSnapshot.attachedImages || []).slice();
  // 贴图重取：与主发送链路对齐——先落快照拿到真实序号/同名别名，再拼清单与线索；
  // 否则第 2 轮请求起图片被剥离后既不能重读，也说不清该读第几张。
  let chatRange = null;
  if (attachedFilesSnapshot.length > 0 || attachedImagesSnapshot.length > 0) {
    try { chatRange = await saveDocImageSnapshot(sessionIdAtEntry, attachedFilesSnapshot, attachedImagesSnapshot); }
    catch (e) { logger.warn('[Prompt] save doc image snapshot failed:', e.message); }
  }
  if (abortDirectSendIfSessionChanged('image snapshot')) return;
  if (attachedFilesSnapshot.length > 0) {
    const fileContent = buildFileContentText(attachedFilesSnapshot, chatRange && (chatRange.aliases || chatRange.fileAliases)
      ? { aliases: chatRange.aliases, fileAliases: chatRange.fileAliases }
      : undefined);
    if (fileContent) {
      userMessage += fileContent;
    }
    // 收集文件信息用于持久化
    attachedFilesSnapshot.forEach(f => {
      if (f.status === 'done') {
        contextBubbles.push({ type: 'file', name: f.name, size: f.size, fileType: f.type });
      }
    });
  }
  const chatImageHint = buildChatImageHint(chatRange?.chatStart, chatRange?.chatCount);
  if (chatImageHint) userMessage += chatImageHint;

  // 构建用户消息 content（支持图片附件；用入口处取的批次快照）
  const userContent = buildUserContent(userMessage, attachedImagesSnapshot);

  // 本轮临时指定标注（仅临时换助手/模型时记录）
  const usedAgentMeta = tempAgent
    ? {
      id: tempAgent.id,
      name: tempAgent.id === 'default' ? t('agentMgr.defaultAgentName') : (tempAgent.name || tempAgent.id),
      icon: tempAgent.icon || '🤖',
    }
    : null;
  // 实际生效的模型：临时模型 > 临时助手绑定模型（都未指定则沿用会话模型，不记录）
  const effectiveTempModelName = tempModel && tempModel.name
    ? tempModel.name
    : (tempAgent && tempAgent.model ? tempAgent.model : null);
  const usedModelMeta = effectiveTempModelName;
  const fromTempModel = !!(tempModel && tempModel.name);
  const fromTempAgentModel = !fromTempModel && !!(tempAgent && tempAgent.model);
  const usedProviderMeta = fromTempModel
    ? (tempProviderName || '')
    : (fromTempAgentModel ? (tempProviderName || activeProviderName) : '');
  const usedProviderIdMeta = fromTempModel
    ? (tempProviderProfileId || '')
    : (fromTempAgentModel ? (tempProviderProfileId || activeProviderProfileId) : '');
  const usedTurnMeta = (usedAgentMeta || usedModelMeta) ? {
    usedAgent: usedAgentMeta,
    usedModel: usedModelMeta,
    usedProvider: usedProviderMeta,
    usedProviderId: usedProviderIdMeta || '',
  } : null;

  // 添加用户问题气泡（含图片），传入完整上下文格式供编辑时恢复，文件标签由 attachedFilesSnapshot 渲染
  const { messageId, timestamp } = addMessage('user', buildUserContent(promptContentAtEntry, attachedImagesSnapshot), true, [], null, false, userMessage, null, attachedFilesSnapshot, false, undefined, usedTurnMeta);

  // 更新消息历史（附带上下文气泡信息，供刷新恢复）
  state.messageHistory.push({
    role: 'user', content: userContent, messageId, timestamp, contextBubbles,
    usedAgent: usedAgentMeta || undefined,
    usedModel: usedModelMeta || undefined,
    usedProvider: usedProviderMeta || undefined,
    usedProviderId: usedProviderIdMeta || undefined,
  });

  // 单轮临时指定消费：仅清理与本次快照一致的值
  if (turnOverride) consumeTurnOverrides(ctxSnapshot.turnOverrides);

  // 保存历史
  saveChatHistory();

  // 添加到输入历史
  addToInputHistory(promptContentAtEntry);

  // 清空输入框并保持焦点（只清发送前就存在的那份：等待期间用户新敲的草稿不能抹掉）
  const userInput = document.getElementById('userInput');
  if (userInput.value === draftAtEntry) {
    userInput.value = '';
    userInput.style.height = 'auto';
  }

  // 设置生成状态（按钮切换由 generating-state-changed 事件处理）
  state.isGenerating = true;

  // 添加加载消息
  const loadingId = addLoadingMessage();
  const mySessionId = sessionIdAtEntry;

  // 模型优先级：临时模型 > 临时助手绑定模型 > 会话模型
  let resolvedModel = state.currentModel;
  if (tempAgent && tempAgent.model) resolvedModel = tempAgent.model;
  if (tempModel && tempModel.name) resolvedModel = tempModel.name;
  // 单轮临时模型是用户本轮明确指定的模型，优先于图片识别默认模型
  const tempModelSelected = !!(tempModel && tempModel.name);
  const model = !tempModelSelected && state.enableImageInput && attachedImagesSnapshot.length > 0
    ? (state.imageModelName || resolvedModel)
    : resolvedModel;

  // 图片已包含在本条 userContent 快照中：只移除"本条那批"并重绘预览栏
  // （发送期间用户新挂的图片属于下一条消息，绝不能被这次清理带走）
  if (attachedImagesSnapshot.length > 0) {
    const consumedImages = new Set(attachedImagesSnapshot);
    const keptImages = state.attachedImages.filter((img) => !consumedImages.has(img));
    if (keptImages.length !== state.attachedImages.length) {
      state.attachedImages = keptImages;
      renderImagePreviewsFromChat();
    }
  }

  // 文件已注入本条消息：只释放"本条那批"（revoke blob 句柄 + 重绘预览栏）
  if (attachedFilesSnapshot.length > 0) {
    const consumedFiles = new Set(attachedFilesSnapshot);
    const keptFiles = state.attachedFiles.filter((f) => !consumedFiles.has(f));
    if (keptFiles.length !== state.attachedFiles.length) {
      for (const f of state.attachedFiles) {
        if (consumedFiles.has(f) && f.dataUrl) URL.revokeObjectURL(f.dataUrl);
      }
      state.attachedFiles = keptFiles;
      renderFilePreviews();
    }
  }

  try {
    // 确保配置已加载
    await ensureChatConfigLoaded();

    logger.debug('[SidePanel] sendmessagedebuginfo:');
    logger.debug('  - isolateChat:', state.isolateChat);
    logger.debug('  - chatConfig:', state.chatConfig);
    logger.debug('  - messageHistory.length:', state.messageHistory.length);

    // 构建 messages
    let messages = [
      {
        role: 'system',
        // 目录注入按本次发送的目标会话解析（不能读已被就地改写的全局单例）
        content: await getSystemPrompt(tempAgent, { sessionId: mySessionId })
      }
    ];

    // 如果记忆对话，则发送历史对话；否则只发送当前最新消息
    if (state.isolateChat) {
      // Token 预算驱动：根据模型上下文窗口动态裁剪（沿用本路径原有口径）
      const configuredWindow = 0;
      const toolCount = state.enabledTools.length || 50;
      const messageBudget = getMessageBudget(model, toolCount, configuredWindow, state.customModelMap);
      const historyBudget = Math.floor(messageBudget * 0.7);

      // 记忆层 / 窗口层 / 压缩层 / 预算层统一由共享函数处理（与指示器预览同源）
      const currentMsg = state.messageHistory[state.messageHistory.length - 1];
      const selection = selectHistoryForSend(state.messageHistory.slice(0, -1), {
        isolateChat: true,
        maxMemoryMessages: state.chatConfig.maxMemoryMessages,
        compaction: state.activeCompaction,
        historyBudget,
        currentMessage: currentMsg,
        includeExecutionEvidence: state.chatConfig.executionEvidenceEnabled !== false,
      });

      // 压缩摘要注入 system prompt（S 受 preserveSystem 保护，不会被自动裁剪丢弃）
      applyCompactionInjection(messages, selection, state.activeCompaction, logger);
      // 被预算裁剪消息的规则摘要注入 system prompt（现有兜底逻辑保留）
      if (selection.historySummaryText) {
        messages[0] = { ...messages[0], content: messages[0].content + '\n\n' + selection.historySummaryText };
      }

      messages = [...messages, ...selection.messages];
      // 剥离历史消息中的旧图片数据，只保留当前最新消息的图片
      for (let i = 0; i < messages.length - 1; i++) {
        messages[i] = { ...messages[i], content: stripImagesFromContent(messages[i].content) };
      }
    } else {
      // 无记忆模式：只发送当前用户消息
      messages.push({ role: 'user', content: userContent });
    }

    // DeepSeek / Kimi / GLM 等需要保留历史思考的模型：完整回传历史 assistant 的 reasoning_content
    if (requiresReasoningContentHistory(model)) {
      messages = attachReasoningContentToHistory(messages);
    }

    // 调用 background.js 的 API（临时助手的温度/topP 若已定义则覆盖本轮采样参数）
    const apiParams = await getApiParams(
      tempAgent
        ? {
          temperature: tempAgent.temperature !== null && tempAgent.temperature !== undefined ? tempAgent.temperature : undefined,
          topP: tempAgent.topP !== null && tempAgent.topP !== undefined ? tempAgent.topP : undefined,
          reasoningEffort: tempAgent.reasoningEffort || undefined,
        }
        : null
    );
    // 临时模型/临时助手跨厂商：请求级指定厂商配置（后台按 profileId 取该厂商 apiBase/apiKey，不改当前激活配置）
    // 旧助手未绑定厂商且未匹配到唯一厂商时 tempProviderProfileId 为空，沿用当前激活厂商 + 助手原模型
    if (tempProviderProfileId && model === resolvedModel) {
      apiParams.providerProfileId = tempProviderProfileId;
    }
    // 临时助手：提示词、工具白名单、技能、MCP 排除列表同源随请求下发，不写回会话 state
    const tempAgentForSend = tempAgent
      ? {
        agentId: tempAgent.id,
        agentToolIds: tempAgent.toolIds ?? null,
        agentSkillIds: tempAgent.skillIds ?? null,
        agentMcpExcludedServerIds: tempAgent.mcpExcludedServerIds ?? null,
      }
      : null;
    let content, executionLog, reasoningContent = null, wasStreamed = false, streamingHtml = null;
    let streamingConnected = true, streamingMsgId = null;

    try {
      const result = await callApi(messages, model, state.useTools, apiParams, {
        forcedMcpServerIds,
        sessionId: mySessionId,
        ...(tempAgentForSend ? { agent: tempAgentForSend } : {}),
      });
      content = result.content;
      executionLog = result.executionLog || [];
      reasoningContent = result.reasoningContent || null;
      wasStreamed = result.wasStreamed || false;
      streamingHtml = result.streamingHtml || null;
      streamingConnected = result.streamingConnected !== undefined ? result.streamingConnected : true;
      streamingMsgId = result.streamingMsgId || null;
    } catch (errorResult) {
      // 移除加载消息
      removeLoadingMessage(loadingId);

      // 错误情况下也获取 executionLog
      content = t('promptMgr.requestFailed', { message: (errorResult.message || t('agentConfig.unknownError')) });
      executionLog = errorResult.executionLog || [];

      // 添加错误消息（传递执行日志以便用户可查看）
      const { element: messageDiv, messageId } = addMessage('assistant', content, true, executionLog);

      // 将错误回复添加到消息历史（包含执行日志）
      state.messageHistory.push({ role: 'assistant', content: content, executionLog: executionLog, messageId });

      // 保存历史
      saveChatHistory();

      // 失败反馈：用户主动取消不播放失败音；失败通知附带错误文本
      if (errorResult.message !== t('chatMsg.errTaskStopped')) {
        playFailureFeedback(mySessionId, content, promptContentAtEntry);
      }

      throw errorResult; // 重新抛出以触发 finally 块
    }

    let assistantMsgId = null;

    // 流式输出已渲染消息，跳过 removeLoadingMessage 和 addMessage
    if (!wasStreamed || !streamingHtml) {
      removeLoadingMessage(loadingId);

      if (!wasStreamed) {
        const { element: messageDiv, messageId } = addMessage('assistant', content, true, executionLog);
        assistantMsgId = messageId;
        await renderMessageMermaid(messageDiv);
      } else {
        assistantMsgId = streamingMsgId;
      }
    } else {
      // 流式模式且 streamingHtml 存在，使用流式消息的 messageId
      assistantMsgId = streamingMsgId;
    }

    // 将助手回复添加到消息历史（包含执行日志与思考内容，DeepSeek 带 tools 的下一轮需回传）
    state.messageHistory.push({ role: 'assistant', content: content, executionLog: executionLog, reasoningContent: reasoningContent, messageId: assistantMsgId });

    // 保存历史
    saveChatHistory();

    // 广播回答完成（推荐追问等后置增强功能订阅）
    notifyAssistantAnswerCompleted(mySessionId, assistantMsgId);

    // 回答成功完成：触发用户配置的反馈（音效 / 彩带 + 桌面通知），错误路径已在 catch 中提前 return，不会到达此处
    playCompletionFeedback(mySessionId, promptContentAtEntry);

  } catch (error) {
    // 已在内部 catch 块中处理并保存，这里只做清理工作
  } finally {
    // 统一收尾：清生成态 + 标记完成 + 广播事件 + 通知队列接力
    // 图片已在发送时按批次消费：这里绝不能再整栏清空（生成结束时用户可能刚为下一条挂好图片）
    notifyGenerationEnded(mySessionId);
    userInput.focus();
  }
}

// ==================== 指令管理模态框 ====================

/**
 * 显示指令管理模态框
 */
export function showPromptManageModal() {
  const modal = document.getElementById('promptManageModal');
  modal.classList.add('show');
  renderPromptManageList();
}

/**
 * 隐藏指令管理模态框
 */
export function hidePromptManageModal() {
  const modal = document.getElementById('promptManageModal');
  modal.classList.remove('show');
  // 清空输入框
  const editIndex = document.getElementById('editPromptIndex');
  const codeInput = document.getElementById('newPromptCode');
  const contentInput = document.getElementById('newPromptContent');
  const addBtn = document.getElementById('promptManageAddBtn');

  if (editIndex) editIndex.value = '';
  if (codeInput) codeInput.value = '';
  if (contentInput) contentInput.value = '';
  if (addBtn) {
    addBtn.textContent = t('promptManager.addPrompt');
    addBtn.style.background = 'var(--brand-500)';
  }
}

/**
 * 渲染指令管理列表
 */
export function renderPromptManageList() {
  const list = document.getElementById('promptManageList');

  if (state.customPrompts.length === 0) {
    list.innerHTML = `<div class="prompt-empty">${t('promptMgr.emptyPromptHint')}</div>`;
    return;
  }

  list.innerHTML = state.customPrompts.map((prompt, index) => {
    const inMenu = prompt.enabledInMenu === true;
    return `
    <div class="prompt-manage-item ${inMenu ? 'in-menu' : ''}" draggable="true" data-index="${index}">
      <div class="prompt-manage-item-left">
        <span class="prompt-drag-handle" title="${t('toolbar.dragSort')}">⋮⋮</span>
        <span class="prompt-manage-item-content">${prompt.content}</span>
      </div>
      <span class="prompt-manage-item-code">/${prompt.code}</span>
      <div class="prompt-manage-item-actions">
        <button class="prompt-sort-btn move-up-btn" data-index="${index}" title="${t('toolbar.moveUp')}" ${index === 0 ? 'disabled' : ''}>↑</button>
        <button class="prompt-sort-btn move-down-btn" data-index="${index}" title="${t('toolbar.moveDown')}" ${index === state.customPrompts.length - 1 ? 'disabled' : ''}>↓</button>
        <button class="prompt-sort-btn menu-toggle-btn ${inMenu ? 'active' : ''}" data-index="${index}" title="${t(inMenu ? 'promptMgr.menuDisableTooltip' : 'promptMgr.menuEnableTooltip')}" aria-pressed="${inMenu}">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
            <path d="M13.854 3.646a.5.5 0 0 1 0 .708l-7 7a.5.5 0 0 1-.708 0l-3.5-3.5a.5.5 0 1 1 .708-.708L6.5 10.293l6.646-6.647a.5.5 0 0 1 .708 0z"/>
          </svg>
        </button>
        <button class="edit-btn" data-index="${index}" title="${t('common.edit')}">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
            <path d="M12.146.146a.5.5 0 0 1 .708 0l2.5 2.5a.5.5 0 0 1 0 .708l-10 10a.5.5 0 0 1-.168.11l-5 2a.5.5 0 0 1-.65-.65l2-5a.5.5 0 0 1 .11-.168l10-10zM11.207 2.5 13.5 4.793 14.793 3.5 12.5 1.207 11.207 2.5zm1.586 3L10.5 3.207 4 9.707V10h.5a.5.5 0 0 1 .5.5v.5h.5a.5.5 0 0 1 .5.5v.5h.293l6.5-6.5zm-9.761 5.175-.106.106-1.528 3.821 3.821-1.528.106-.106A.5.5 0 0 1 5 12h.5a.5.5 0 0 1 .5.5v.5a.5.5 0 0 1-.5.5h-.5a.5.5 0 0 1-.468-.325z"/>
          </svg>
        </button>
        <button class="delete-btn" data-index="${index}" title="${t('common.delete')}">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
            <path d="M5.5 5.5A.5.5 0 0 1 6 6v6a.5.5 0 0 1-1 0V6a.5.5 0 0 1 .5-.5m2.5 0a.5.5 0 0 1 .5.5v6a.5.5 0 0 1-1 0V6a.5.5 0 0 1 .5-.5m3 .5a.5.5 0 0 0-1 0v6a.5.5 0 0 0 1 0z"/>
            <path d="M14.5 3a1 1 0 0 1-1 1H13v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V4h-.5a1 1 0 0 1-1-1V2a1 1 0 0 1 1-1H6a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1h3.5a1 1 0 0 1 1 1zM4.118 4 4 4.059V13a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1V4.059L11.882 4zM2.5 3h11V2h-11z"/>
          </svg>
        </button>
      </div>
    </div>
  `;
  }).join('');

  // 绑定上移按钮事件
  list.querySelectorAll('.move-up-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const index = parseInt(btn.dataset.index);
      if (index > 0) {
        const temp = state.customPrompts[index];
        state.customPrompts[index] = state.customPrompts[index - 1];
        state.customPrompts[index - 1] = temp;
        chrome.storage.local.set({ customPrompts: state.customPrompts });
        renderPromptManageList();
      }
    });
  });

  // 绑定下移按钮事件
  list.querySelectorAll('.move-down-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const index = parseInt(btn.dataset.index);
      if (index < state.customPrompts.length - 1) {
        const temp = state.customPrompts[index];
        state.customPrompts[index] = state.customPrompts[index + 1];
        state.customPrompts[index + 1] = temp;
        chrome.storage.local.set({ customPrompts: state.customPrompts });
        renderPromptManageList();
      }
    });
  });

  // 绑定菜单显示切换按钮事件
  list.querySelectorAll('.menu-toggle-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const index = parseInt(btn.dataset.index);
      state.customPrompts[index].enabledInMenu = !state.customPrompts[index].enabledInMenu;
      chrome.storage.local.set({ customPrompts: state.customPrompts });
      renderPromptManageList();
    });
  });

  // 绑定编辑事件
  list.querySelectorAll('.edit-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const index = parseInt(btn.dataset.index);
      editPrompt(index);
    });
  });

  // 绑定删除事件
  list.querySelectorAll('.delete-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const index = parseInt(btn.dataset.index);
      showDeleteConfirmModal(index);
    });
  });

  // 绑定拖拽事件
  initPromptDragAndDrop();
}

// ==================== 指令错误模态框 ====================

/**
 * 显示指令校验错误模态框
 */
export function showPromptErrorModal(message) {
  const modal = document.getElementById('promptErrorModal');
  const messageEl = document.getElementById('promptErrorMessage');
  messageEl.textContent = message;
  modal.classList.add('show');
}

/**
 * 隐藏指令校验错误模态框
 */
export function hidePromptErrorModal() {
  const modal = document.getElementById('promptErrorModal');
  modal.classList.remove('show');
}

// ==================== 指令增删改 ====================

/**
 * 添加指令
 */
export function addPrompt() {
  const editIndex = document.getElementById('editPromptIndex');
  const codeInput = document.getElementById('newPromptCode');
  const contentInput = document.getElementById('newPromptContent');

  const code = codeInput.value.trim();
  const content = contentInput.value.trim();

  if (!code || !content) {
    showPromptErrorModal(t('promptMgr.codeAndContentRequired'));
    return;
  }

  const editIdx = editIndex ? parseInt(editIndex.value) : -1;

  // 检查编码是否已存在
  const existingIndex = state.customPrompts.findIndex(p => p.code === code);
  if (existingIndex !== -1 && existingIndex !== editIdx) {
    showPromptErrorModal(t('promptMgr.codeExists'));
    return;
  }

  if (editIdx >= 0 && editIdx < state.customPrompts.length) {
    // 编辑已有指令，保留 enabledInMenu 状态
    state.customPrompts[editIdx] = { ...state.customPrompts[editIdx], code, content };
  } else {
    // 添加新指令，默认不在菜单中显示
    state.customPrompts.push({ code, content, enabledInMenu: false });
  }

  chrome.storage.local.set({ customPrompts: state.customPrompts });

  // 清空输入框
  codeInput.value = '';
  contentInput.value = '';
  if (editIndex) {
    editIndex.value = '';
  }

  // 更新按钮文字
  const addBtn = document.getElementById('promptManageAddBtn');
  addBtn.textContent = t('promptManager.addPrompt');
  addBtn.style.background = 'var(--brand-500)';

  // 重新渲染列表
  renderPromptManageList();
}

/**
 * 编辑指令
 */
export function editPrompt(index) {
  const prompt = state.customPrompts[index];
  if (!prompt) return;

  const editIndex = document.getElementById('editPromptIndex');
  const codeInput = document.getElementById('newPromptCode');
  const contentInput = document.getElementById('newPromptContent');
  const addBtn = document.getElementById('promptManageAddBtn');

  // 填充编辑索引
  if (editIndex) {
    editIndex.value = index;
  }

  // 填充表单
  codeInput.value = prompt.code;
  contentInput.value = prompt.content;

  // 更新按钮文字
  addBtn.textContent = t('promptMgr.saveChanges');
  addBtn.style.background = 'var(--warning-500)';

  // 滚动到表单区域
  codeInput.scrollIntoView({ behavior: 'smooth' });
}

/**
 * 显示删除确认模态框
 */
export function showDeleteConfirmModal(index) {
  const prompt = state.customPrompts[index];
  if (!prompt) return;

  state.pendingDeleteIndex = index;
  const modal = document.getElementById('deleteConfirmModal');
  const message = document.getElementById('deleteConfirmMessage');
  message.textContent = t('promptMgr.confirmDeletePrompt', { code: prompt.code });
  modal.classList.add('show');
}

/**
 * 隐藏删除确认模态框
 */
export function hideDeleteConfirmModal() {
  const modal = document.getElementById('deleteConfirmModal');
  modal.classList.remove('show');
  state.pendingDeleteIndex = -1;
}

/**
 * 删除指令
 */
export function deletePrompt(index) {
  state.customPrompts.splice(index, 1);
  chrome.storage.local.set({ customPrompts: state.customPrompts });
  renderPromptManageList();
}

// ==================== 初始化指令事件 ====================

/**
 * 初始化指令相关事件（原 IIFE）
 */
export function initPromptEvents() {
  // 指令管理模态框按钮
  const promptManageCancelBtn = document.getElementById('promptManageCancelBtn');
  const promptManageAddBtn = document.getElementById('promptManageAddBtn');
  const promptModalCloseBtn = document.getElementById('promptModalCloseBtn');

  if (promptManageCancelBtn) {
    promptManageCancelBtn.addEventListener('click', hidePromptManageModal);
  }

  if (promptManageAddBtn) {
    promptManageAddBtn.addEventListener('click', addPrompt);
  }

  // 关闭按钮
  if (promptModalCloseBtn) {
    promptModalCloseBtn.addEventListener('click', hidePromptManageModal);
  }

  // 删除确认模态框按钮
  const deleteCancelBtn = document.getElementById('deleteCancelBtn');
  const deleteConfirmBtn = document.getElementById('deleteConfirmBtn');

  if (deleteCancelBtn) {
    deleteCancelBtn.addEventListener('click', hideDeleteConfirmModal);
  }

  if (deleteConfirmBtn) {
    deleteConfirmBtn.addEventListener('click', () => {
      if (state.pendingDeleteIndex >= 0) {
        deletePrompt(state.pendingDeleteIndex);
      }
      hideDeleteConfirmModal();
    });
  }

  // 点击删除确认模态框外部关闭
  const deleteConfirmModal = document.getElementById('deleteConfirmModal');
  if (deleteConfirmModal) {
    deleteConfirmModal.addEventListener('click', (e) => {
      if (e.target === deleteConfirmModal) {
        hideDeleteConfirmModal();
      }
    });
  }

  // 指令错误模态框按钮
  const promptErrorConfirmBtn = document.getElementById('promptErrorConfirmBtn');
  if (promptErrorConfirmBtn) {
    promptErrorConfirmBtn.addEventListener('click', hidePromptErrorModal);
  }

  // 点击指令错误模态框外部关闭
  const promptErrorModal = document.getElementById('promptErrorModal');
  if (promptErrorModal) {
    promptErrorModal.addEventListener('click', (e) => {
      if (e.target === promptErrorModal) {
        hidePromptErrorModal();
      }
    });
  }

  // 指令下拉 mousedown 保焦：点击列表项/标签时焦点不离开输入框，选中后可直接继续输入
  const promptDropdown = document.getElementById('promptDropdown');
  if (promptDropdown) {
    promptDropdown.addEventListener('mousedown', (e) => {
      if (e.target.closest('.prompt-item, .prompt-tab, .skill-list-item, .mcp-list-item')) {
        e.preventDefault();
      }
    });
  }
}
