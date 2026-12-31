// side_panel/agent-manager.js - Agent 管理 UI
import state from './state.js';
import { getAllAgents, createAgent, updateAgent, deleteAgent, getAgent, setActiveAgentId, getActiveAgentId, createAgentFromTemplate, activateAgentProvider } from './agent-store.js';
import { AGENT_TEMPLATES } from '../shared/agent-defaults.js';
import { BUILTIN_TOOLS } from './constants.js';
import { PRESET_MODES } from './constants.js';
import { showToast } from './utils.js';
import { saveCurrentSession } from './session-manager.js';
import { renderToolsPopupList, updateCategoryBadges, updateToolsPopupTitle, updateToolsToggleState, getToolDesc, getMcpToolDisplayDesc, applyRagToolIntroduction, getValidToolIdUniverse } from './tool-panel.js';
import { filterAgentToolEntries } from './agent-tool-filter.js';
import { getEnabledSkills } from './skill-selector.js';
import { loadAgentCatalog } from './agent-catalog.js';
import { openAgentBuilder, initAgentBuilder } from './agent-builder.js';
import { EMOJI_DATA } from './emoji-data.js';
import logger from '../shared/logger.js';
import { t, registerTranslations, getLanguage } from '../shared/i18n.js';
import { supportsReasoningEffort, getReasoningEffortLevels, isFixedSamplingModel } from '../shared/model-profiles.js';

registerTranslations('zh', {
  agentMgr: {
    allTools: '全部',
    defaultAgentName: '默认助手',
    defaultAgentDesc: '全能 AI 助手，拥有所有工具能力',
    switchedTo: '已切换到：{name}',
    editAgent: '编辑助手',
    templateLoaded: '已加载模板：{name}',
    noSkillsHint: '暂无启用技能（请先确认 Agent 已连接且技能开关已开启）',
    nameRequired: '请输入助手名称',
    agentUpdated: '助手已更新',
    agentCreated: '助手 "{name}" 已创建',
    saveFailed: '保存失败：{message}',
    confirmDeleteAgentMessage: '确定要删除助手 "{name}" 吗？\n正在使用该助手的会话将恢复为默认助手。',
    deleteAgentTitle: '删除助手',
    agentDeleted: '助手已删除',
    deleteFailed: '删除失败：{message}',
    cannotDeleteDefault: '默认助手不支持删除',
    emojiCatSmileys: '笑脸与表情',
    emojiCatPeople: '人物与身体',
    emojiCatAnimals: '动物与自然',
    emojiCatFood: '食物与饮品',
    emojiCatTravel: '旅行与交通',
    emojiCatActivity: '活动与运动',
    emojiCatObjects: '物品',
    emojiCatSymbols: '符号',
    emojiCatFlags: '旗帜',
    emojiSearchPlaceholder: '搜索 Emoji（英文名 / 中文关键词）',
    emojiSearchClear: '清空搜索',
    emojiNoMatch: '未找到匹配的 Emoji',
    confirm: '确认',
  },
  agentTemplates: {
    codeReviewName: '代码审查专家',
    codeReviewDesc: '专注于代码审查和质量保证',
    webAutomationName: '网页自动化助手',
    webAutomationDesc: '专注于网页交互和自动化',
    dataAnalystName: '数据分析师',
    dataAnalystDesc: '专注于数据提取、分析和可视化',
    documentationName: '文档助手',
    documentationDesc: '专注于技术文档和内容整理',
  },
});

registerTranslations('en', {
  agentMgr: {
    allTools: 'All',
    defaultAgentName: 'Default Assistant',
    defaultAgentDesc: 'All-purpose AI assistant with all tool capabilities',
    switchedTo: 'Switched to: {name}',
    editAgent: 'Edit assistant',
    templateLoaded: 'Template loaded: {name}',
    noSkillsHint: 'No enabled skills (please confirm Agent is connected and skill switch is on)',
    nameRequired: 'Please enter assistant name',
    agentUpdated: 'Assistant updated',
    agentCreated: 'Assistant "{name}" created',
    saveFailed: 'Save failed: {message}',
    confirmDeleteAgentMessage: 'Are you sure you want to delete assistant "{name}"?\nSessions using this assistant will revert to the default assistant.',
    deleteAgentTitle: 'Delete assistant',
    agentDeleted: 'Assistant deleted',
    deleteFailed: 'Delete failed: {message}',
    cannotDeleteDefault: 'Default assistant cannot be deleted',
    emojiCatSmileys: 'Smileys & Emotion',
    emojiCatPeople: 'People & Body',
    emojiCatAnimals: 'Animals & Nature',
    emojiCatFood: 'Food & Drink',
    emojiCatTravel: 'Travel & Places',
    emojiCatActivity: 'Activities',
    emojiCatObjects: 'Objects',
    emojiCatSymbols: 'Symbols',
    emojiCatFlags: 'Flags',
    emojiSearchPlaceholder: 'Search emoji (name / keyword)',
    emojiSearchClear: 'Clear search',
    emojiNoMatch: 'No matching emoji',
    confirm: 'Confirm',
  },
  agentTemplates: {
    codeReviewName: 'Code Review Expert',
    codeReviewDesc: 'Focused on code review and quality assurance',
    webAutomationName: 'Web Automation Assistant',
    webAutomationDesc: 'Focused on web interaction and automation',
    dataAnalystName: 'Data Analyst',
    dataAnalystDesc: 'Focused on data extraction, analysis, and visualization',
    documentationName: 'Documentation Assistant',
    documentationDesc: 'Focused on technical documentation and content organization',
  },
});

/**
 * 初始化 Agent 管理
 */
export async function initAgentManager() {
  await loadAgentState();
  await renderAgentSelector();
  initAgentSelectorEvents();
  initAgentModalEvents();
  initAgentBuilder();
  logger.debug('[AgentMgr] Agent managerinitialization complete, activeAgentId:', state.activeAgentId);
}

/**
 * 加载 Agent 状态
 */
async function loadAgentState() {
  const [activeId, allAgents] = await Promise.all([
    getActiveAgentId(),
    getAllAgents(),
  ]);
  // 如果会话已加载了 agentId，以会话绑定的为准，不覆盖
  if (!state.activeSessionId) {
    state.activeAgentId = activeId;
  }
  state.customAgents = allAgents.filter(a => !a.isBuiltin);
  // 初始化当前智能体的工具限定列表
  const currentAgentId = state.activeAgentId || activeId;
  const activeAgent = allAgents.find(a => a.id === currentAgentId || (!currentAgentId && a.id === 'default'));
  state.activeAgentToolIds = activeAgent ? activeAgent.toolIds : null;
  state.activeAgentSkillIds = activeAgent ? (activeAgent.skillIds ?? null) : null;
  state.activeAgentMcpExcludedServerIds = activeAgent ? (activeAgent.mcpExcludedServerIds ?? null) : null;
  logger.debug('[AgentMgr] Agent state loaded, activeAgentId:', state.activeAgentId, 'total:', allAgents.length, 'toolIds:', state.activeAgentToolIds);
}

/**
 * 渲染 Agent 选择器
 */
export async function renderAgentSelector() {
  const listContainer = document.getElementById('agentListItems');
  const footerContainer = document.getElementById('agentDropdownFooter');
  if (!listContainer) return;

  const allAgents = await getAllAgents();
  const activeId = state.activeAgentId;

  let html = '';
  for (const agent of allAgents) {
    const isActive = agent.id === activeId || (!activeId && agent.id === 'default');
    const toolCount = agent.toolIds ? agent.toolIds.length : t('agentMgr.allTools');
    // 对内置默认 Agent 使用翻译后的名称和描述
    const displayName = agent.id === 'default' ? t('agentMgr.defaultAgentName') : agent.name;
    const displayDesc = agent.id === 'default' ? t('agentMgr.defaultAgentDesc') : (agent.description || t('agentConfig.toolCount', { count: toolCount }));
    html += `
      <div class="agent-item ${isActive ? 'active' : ''} ${!agent.isBuiltin ? 'is-editable' : ''}" data-agent-id="${escapeAttr(agent.id)}">
        <span class="agent-item-icon">${escapeHtml(agent.icon)}</span>
        <div class="agent-item-info">
          <span class="agent-item-name">${escapeHtml(displayName)}</span>
          <span class="agent-item-desc" title="${escapeAttr(displayDesc)}">${escapeHtml(displayDesc)}</span>
        </div>
        <div class="agent-item-actions">
          ${!agent.isBuiltin ? `<button class="agent-item-edit" data-action="edit" data-agent-id="${escapeAttr(agent.id)}" title="${escapeAttr(t('common.edit'))}">✎</button>` : ''}
          ${!agent.isBuiltin ? `<button class="agent-item-delete" data-action="delete" data-agent-id="${escapeAttr(agent.id)}" title="${escapeAttr(t('common.delete'))}">✕</button>` : ''}
          ${isActive ? '<span class="agent-item-check">✓</span>' : ''}
        </div>
      </div>`;
  }

  listContainer.innerHTML = html;

  // 固定底部：创建按钮
  if (footerContainer) {
    footerContainer.innerHTML = `
      <div class="agent-item" id="agentAIBuildBtn" style="color:var(--brand-500);">
        <span class="agent-item-icon" style="color:var(--brand-500);">✨</span>
        <span class="agent-item-name">${t('agentBuilder.entry')}</span>
      </div>
      <div class="agent-item" id="agentAddBtn" style="color:var(--brand-500);">
        <span class="agent-item-icon" style="color:var(--brand-500);">＋</span>
        <span class="agent-item-name">${t('agentEditor.createNew')}</span>
      </div>`;
  }

  updateAgentSelectorButton(allAgents, activeId);
}

/**
 * 更新 Agent 选择器按钮显示
 */
function updateAgentSelectorButton(allAgents, activeId) {
  const btn = document.getElementById('agentSelectorBtn');
  const text = document.getElementById('agentSelectorText');
  const emoji = document.getElementById('agentSelectorEmoji');
  if (!btn || !text) return;

  const activeAgent = allAgents.find(a => a.id === activeId) 
    || allAgents.find(a => a.id === 'default');
  
  if (activeAgent) {
    // 内置默认 Agent 使用翻译后的名称
    const displayName = activeAgent.id === 'default' ? t('agentMgr.defaultAgentName') : activeAgent.name;
    text.textContent = `${activeAgent.icon} ${displayName}`;
    if (emoji) emoji.textContent = activeAgent.icon;
    btn.title = `${t('header.switchAgent')}: ${activeAgent.icon} ${displayName}`;
  } else {
    text.textContent = t('header.defaultAssistant');
    if (emoji) emoji.textContent = '🤖';
    btn.title = t('header.switchAgent');
  }
}

/**
 * 动态定位下拉框：水平居中于按钮上方，clamp 在面板边界内
 */
function positionDropdown() {
  const btn = document.getElementById('agentSelectorBtn');
  const dropdown = document.getElementById('agentSelectorDropdown');
  const wrapper = document.getElementById('agentSelectorWrapper');
  if (!btn || !dropdown || !wrapper) return;

  const wrapperRect = wrapper.getBoundingClientRect();
  const panelWidth = document.body.clientWidth;

  // 重置左定位并固定宽度约束：若 left/right 并存且宽度自适应，绝对定位元素会被
  // 拉伸为 wrapperWidth - left，导致宽度随开合次数累积变宽；列表项 nowrap 的完整
  // 文本宽度是 shrink-to-fit 的下限，max-width 必须为固定上限而非面板全宽
  dropdown.style.left = '';
  dropdown.style.right = 'auto';
  dropdown.style.maxWidth = Math.min(320, panelWidth - 16) + 'px';

  // 受 max-width 约束后测量实际宽度（内容短时自适应，长时取上限），用于居中定位
  const naturalWidth = dropdown.getBoundingClientRect().width;
  const width = Math.min(naturalWidth, panelWidth - 16);

  // 按钮中心相对于视口，理想位置：下拉框中心对齐按钮中心
  const btnRect = btn.getBoundingClientRect();
  const btnCenter = btnRect.left + btnRect.width / 2;

  // clamp 在面板边界内（左右各留 8px 边距）
  const minLeft = 8;
  const maxLeft = panelWidth - width - 8;
  const idealLeft = Math.max(minLeft, Math.min(maxLeft, btnCenter - width / 2));

  dropdown.style.left = (idealLeft - wrapperRect.left) + 'px';
}

/**
 * 初始化 Agent 选择器事件
 */
function initAgentSelectorEvents() {
  const btn = document.getElementById('agentSelectorBtn');
  const dropdown = document.getElementById('agentSelectorDropdown');

  if (!btn || !dropdown) return;

  // 点击按钮切换下拉
  btn.addEventListener('click', async (e) => {
    e.stopPropagation();
    const isOpen = dropdown.style.display === 'flex';
    if (isOpen) {
      dropdown.style.display = 'none';
    } else {
      // 先清除残留定位并应用宽度约束再显示，避免显示瞬间被 nowrap 内容撑满；
      // 立即预定位一次，渲染完成后再按实际内容精确定位
      dropdown.style.left = '';
      dropdown.style.right = 'auto';
      dropdown.style.maxWidth = Math.min(320, document.body.clientWidth - 16) + 'px';
      dropdown.style.display = 'flex';
      positionDropdown();
      try {
        await renderAgentSelector();
      } catch (e) { /* 渲染失败不影响定位 */ }
      positionDropdown();
    }
  });

  // 点击外部关闭
  document.addEventListener('click', () => {
    dropdown.style.display = 'none';
  });

  // 选择 Agent
  dropdown.addEventListener('click', async (e) => {
    const item = e.target.closest('.agent-item');
    if (!item) return;

    const action = e.target.closest('[data-action]');
    if (action && action.dataset.action === 'edit') {
      e.stopPropagation();
      const agentId = action.dataset.agentId;
      openAgentEditor(agentId);
      return;
    }
    if (action && action.dataset.action === 'delete') {
      e.stopPropagation();
      await deleteAgentWithConfirm(action.dataset.agentId);
      return;
    }

    if (item.id === 'agentAIBuildBtn') {
      dropdown.style.display = 'none';
      openBuilderFromManager();
      return;
    }

    if (item.id === 'agentAddBtn') {
      openAgentEditor(null);
      return;
    }

    const agentId = item.dataset.agentId;
    if (agentId) {
      await switchAgent(agentId);
      dropdown.style.display = 'none';
    }
  });
}

/**
 * 切换 Agent
 */
export async function switchAgent(agentId) {
  const agent = agentId ? await getAgent(agentId) : null;
  state.activeAgentId = agentId;
  state.activeAgentToolIds = agent ? agent.toolIds : null;
  state.activeAgentSkillIds = agent ? (agent.skillIds ?? null) : null;
  state.activeAgentMcpExcludedServerIds = agent ? (agent.mcpExcludedServerIds ?? null) : null;
  await setActiveAgentId(agentId);
  // 立即保存当前会话，确保刷新后数据不丢失
  saveCurrentSession().catch(() => {});

  // 加载 Agent 绑定的模型和温度
  // 自定义助手：仅更新 state，不写入 chrome.storage.local 全局键，避免覆盖默认助手全局值
  if (agent && !agent.isBuiltin) {
    // 助手绑定跨厂商模型时，联动切换到对应厂商（单次写入，storage 监听会刷新模型选择 UI）
    await activateAgentProvider(agent);
    if (agent.model) {
      state.currentModel = agent.model;
    }
    if (agent.temperature !== null && agent.temperature !== undefined) {
      state.temperature = agent.temperature;
      state.topP = agent.topP !== null && agent.topP !== undefined ? agent.topP : 1.0;
    }
    // 助手级推理强度：未配置（null）则回退全局值，与派发侧 agent.reasoningEffort || 全局 保持一致
    if (agent.reasoningEffort) {
      state.reasoningEffort = agent.reasoningEffort;
    } else {
      try {
        const globalReasoning = await chrome.storage.local.get('reasoningEffort');
        if (globalReasoning.reasoningEffort !== undefined) state.reasoningEffort = globalReasoning.reasoningEffort;
      } catch { /* ignore */ }
    }
    // 触发 UI 更新事件
    document.dispatchEvent(new CustomEvent('agent-model-changed'));
  } else if (!agent || agent.isBuiltin) {
    // 切换到默认助手：从全局 storage 恢复模型/温度
    try {
      const global = await chrome.storage.local.get(['modelName', 'temperature', 'topP', 'reasoningEffort']);
      if (global.modelName) state.currentModel = global.modelName;
      if (global.temperature !== undefined) state.temperature = global.temperature;
      if (global.topP !== undefined) state.topP = global.topP;
      if (global.reasoningEffort !== undefined) state.reasoningEffort = global.reasoningEffort;
      document.dispatchEvent(new CustomEvent('agent-model-changed'));
    } catch { /* ignore */ }
  }

  await renderAgentSelector();

  // 加载当前智能体的工具启用/禁用状态
  const agentMcpClosedKey = `agentMcpClosedServers_${agentId || 'default'}`;
  const mcpToolsResult = await chrome.storage.local.get([agentMcpClosedKey, 'ragTools', 'ragToolsIntroduced']);
  const ragTools = mcpToolsResult.ragTools || [];
  // MCP 服务级关闭列表（deny-list：不在列表中 = 开放；新服务默认开放）
  state.mcpClosedServers = mcpToolsResult[agentMcpClosedKey] || [];
  const agentToolsKey = `agentEnabledTools_${agentId || 'default'}`;
  const saved = await chrome.storage.local.get([agentToolsKey, 'enabledTools']);
  const isAgentSpecific = !!saved[agentToolsKey]; // 是否命中 agent-specific key
  const savedTools = saved[agentToolsKey] || saved.enabledTools;
  // 空数组是用户的显式配置（全部禁用），不能被当作"未配置"而回落默认启用
  if (isAgentSpecific || (savedTools && savedTools.length > 0)) {
    // 常规工具（内置 + RAG）；MCP 已改为服务级开关，不再参与工具级勾选
    // 有效性全集含 RAG 静态全集：代理离线时知识库工具临时卸载不能丢用户勾选
    const validToolIds = getValidToolIdUniverse(ragTools);
    const existing = savedTools.filter(id => validToolIds.has(id));
    if (isAgentSpecific) {
      // Agent-specific：使用用户保存的列表
      state.enabledTools = existing;
    } else {
      // 全局降级：保留自动添加新 builtin 工具的行为
      const newBuiltin = BUILTIN_TOOLS.filter(t => t.enabled && t.id !== 'web_search' && !existing.includes(t.id)).map(t => t.id);
      state.enabledTools = [...existing, ...newBuiltin];
    }
    // RAG 知识库工具一次性引入（首次默认启用，之后完全跟随用户勾选）
    const ragIntro = applyRagToolIntroduction(state.enabledTools, ragTools, mcpToolsResult.ragToolsIntroduced);
    state.enabledTools = ragIntro.tools;
    if (state.enabledTools.length !== savedTools.length) {
      chrome.storage.local.set({
        [agentToolsKey]: state.enabledTools,
        ...(ragIntro.migrated ? { ragToolsIntroduced: true } : {})
      });
    }
  } else {
    // web_search 为可选的联网搜索工具，需用户在工具配置中显式勾选
    state.enabledTools = BUILTIN_TOOLS.filter(t => t.enabled && t.id !== 'web_search').map(t => t.id);
    // RAG 知识库工具（若已注册且未引入）：默认并入并固化配置
    const ragIntro = applyRagToolIntroduction(state.enabledTools, ragTools, mcpToolsResult.ragToolsIntroduced);
    state.enabledTools = ragIntro.tools;
    if (ragIntro.migrated) {
      chrome.storage.local.set({ ragToolsIntroduced: true, [agentToolsKey]: state.enabledTools });
    }
  }
  
  // 如果工具弹窗打开，联动刷新（Agent 限定范围变化）
  const toolsPopupOverlay = document.getElementById('toolsPopupOverlay');
  if (toolsPopupOverlay && toolsPopupOverlay.classList.contains('show')) {
    renderToolsPopupList();
    updateCategoryBadges();
    updateToolsPopupTitle();
  }
  // 始终更新工具栏按钮（工具数量可能变化）
  updateToolsToggleState();
  
  const agentName = (agent && agent.id !== 'default') ? agent.name : t('agentMgr.defaultAgentName');
  showToast(t('agentMgr.switchedTo', { name: agentName }), 'info', 2000);
  
  logger.debug('[AgentMgr] switched Agent:', agentId, agentName);
}

/**
 * 初始化 Agent 编辑模态框事件
 */
function initAgentModalEvents() {
  const modal = document.getElementById('agentEditModal');
  if (!modal) return;

  // 关闭按钮
  modal.querySelector('#agentModalCloseBtn')?.addEventListener('click', closeAgentEditor);

  // AI 入口：新建模式进入创建向导；编辑模式基于已保存配置进入编辑向导
  modal.querySelector('#agentAiBuildBtn')?.addEventListener('click', async () => {
    const agentId = modal.querySelector('#agentEditId')?.value || '';
    if (!agentId) {
      closeAgentEditor();
      openBuilderFromManager();
      return;
    }

    const confirmed = await showCustomConfirm(
      t('agentBuilder.editConfirmMessage'),
      t('agentBuilder.editConfirmTitle')
    );
    if (!confirmed) return;

    const agent = await getAgent(agentId);
    if (!agent || agent.isBuiltin) return;
    closeAgentEditor();
    openBuilderFromManager(agent);
  });
  
  // 保存按钮
  modal.querySelector('#agentSaveBtn')?.addEventListener('click', saveAgent);

  // 删除按钮
  modal.querySelector('#agentDeleteBtn')?.addEventListener('click', deleteCurrentAgent);

  // 模板选择
  modal.querySelector('#agentTemplateSelect')?.addEventListener('change', onTemplateSelect);

  // Emoji 选择器
  initEmojiPicker();

  // 工具快捷操作按钮
  const toolActions = document.getElementById('agentToolActions');
  if (toolActions) {
    toolActions.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === 'selectAll') selectAllTools();
      else if (action === 'deselectAll') deselectAllTools();
      else if (action === 'toggleSelectedOnly') {
        // 只看已勾选：切换过滤态并从缓存重渲染（勾选状态不依赖 DOM）
        agentToolRenderCache.selectedOnly = !agentToolRenderCache.selectedOnly;
        renderAgentToolListFromCache();
      }
    });
  }

  // 工具搜索框：150ms 防抖后按名称/描述过滤可见行；有输入时显示右侧一键清除
  const toolSearchInput = document.getElementById('agentToolSearchInput');
  if (toolSearchInput) {
    let searchTimer = null;
    const searchClearBtn = document.getElementById('agentToolSearchClear');
    // 显式设 block/none：隐藏态写在 CSS 类里，置空内联会回落类规则导致永远不显示
    const syncSearchClearBtn = () => {
      if (searchClearBtn) searchClearBtn.style.display = toolSearchInput.value ? 'block' : 'none';
    };
    toolSearchInput.addEventListener('input', () => {
      syncSearchClearBtn();
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        agentToolRenderCache.searchText = toolSearchInput.value;
        renderAgentToolListFromCache();
      }, 150);
    });
    if (searchClearBtn) {
      searchClearBtn.addEventListener('click', () => {
        clearTimeout(searchTimer);
        toolSearchInput.value = '';
        syncSearchClearBtn();
        agentToolRenderCache.searchText = '';
        renderAgentToolListFromCache();
        toolSearchInput.focus();
      });
    }
    syncSearchClearBtn();
  }

  // 技能快捷操作按钮（与工具区块同模式：全选/取消作用于缓存全量，过滤态单独切换）
  const skillActions = document.getElementById('agentSkillActions');
  if (skillActions) {
    skillActions.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === 'selectAllSkills') selectAllSkills();
      else if (action === 'deselectAllSkills') deselectAllSkills();
      else if (action === 'toggleSelectedOnlySkills') {
        // 只看已勾选：只切过滤态不改勾选集合
        agentSkillRenderCache.selectedOnly = !agentSkillRenderCache.selectedOnly;
        renderAgentSkillListFromCache();
      }
    });
  }

  // 技能搜索框：150ms 防抖后按名称/描述过滤可见行；有输入时显示右侧一键清除
  const skillSearchInput = document.getElementById('agentSkillSearchInput');
  if (skillSearchInput) {
    let skillSearchTimer = null;
    const skillClearBtn = document.getElementById('agentSkillSearchClear');
    // 显式设 block/none：隐藏态写在 CSS 类里，置空内联会回落类规则导致永远不显示
    const syncSkillClearBtn = () => {
      if (skillClearBtn) skillClearBtn.style.display = skillSearchInput.value ? 'block' : 'none';
    };
    skillSearchInput.addEventListener('input', () => {
      syncSkillClearBtn();
      clearTimeout(skillSearchTimer);
      skillSearchTimer = setTimeout(() => {
        agentSkillRenderCache.searchText = skillSearchInput.value;
        renderAgentSkillListFromCache();
      }, 150);
    });
    if (skillClearBtn) {
      skillClearBtn.addEventListener('click', () => {
        clearTimeout(skillSearchTimer);
        skillSearchInput.value = '';
        syncSkillClearBtn();
        agentSkillRenderCache.searchText = '';
        renderAgentSkillListFromCache();
        skillSearchInput.focus();
      });
    }
    syncSkillClearBtn();
  }

  // 工具分类标题点击：切换该分类全选/取消；MCP 服务行展开按钮：切换只读工具列表
  const toolList = document.getElementById('agentToolList');
  if (toolList) {
    toolList.addEventListener('click', (e) => {
      const expandBtn = e.target.closest('.agent-mcp-expand-btn');
      if (expandBtn) {
        // 阻止 label 默认行为（避免点击展开按钮时切换服务的 checkbox）
        e.preventDefault();
        toggleMcpServiceToolList(expandBtn.dataset.serverId, expandBtn);
        return;
      }
      // MCP 服务行：点击行内任意处（checkbox 除外）展开/收起该服务的工具列表
      const svcItem = e.target.closest('.agent-mcp-service-item');
      if (svcItem && !e.target.closest('input[type="checkbox"]')) {
        // 阻止 label 默认行为（避免点击行文本时切换服务的 checkbox）
        e.preventDefault();
        toggleMcpServiceToolList(svcItem.dataset.mcpServerId, svcItem.querySelector('.agent-mcp-expand-btn'));
        return;
      }
      const catHeader = e.target.closest('.agent-tool-category-clickable');
      if (!catHeader) return;
      toggleCategorySelection(catHeader.dataset.category);
    });
    // 工具勾选变化：先同步到渲染缓存（保存/计数/过滤重渲染都以缓存为准），再联动刷新计数
    toolList.addEventListener('change', (e) => {
      if (!e.target.matches('input[type="checkbox"]')) return;
      const cache = agentToolRenderCache;
      const toolId = e.target.dataset.toolId;
      const serverId = e.target.dataset.mcpServerId;
      cache.inheritMode = false;
      if (toolId) {
        if (e.target.checked) cache.selectedSet.add(toolId);
        else cache.selectedSet.delete(toolId);
      } else if (serverId) {
        if (e.target.checked) cache.excludedSet.delete(serverId);
        else cache.excludedSet.add(serverId);
      }
      // 「只看已勾选」下取消勾选会让行退出视图，需重渲染；否则只刷新计数
      if (cache.selectedOnly) {
        renderAgentToolListFromCache();
      } else {
        updateAgentToolCounts();
      }
    });
  }

  // 技能勾选变化：先同步到渲染缓存（保存/计数/过滤重渲染都以缓存为准），再联动刷新
  const skillList = document.getElementById('agentSkillList');
  if (skillList) {
    skillList.addEventListener('change', (e) => {
      if (!e.target.matches('input[type="checkbox"]')) return;
      const cache = agentSkillRenderCache;
      cache.inheritMode = false;
      if (e.target.checked) cache.selectedSet.add(e.target.value);
      else cache.selectedSet.delete(e.target.value);
      // 「只看已勾选」下取消勾选会让行退出视图，需重渲染；否则只刷新计数
      if (cache.selectedOnly && !e.target.checked) {
        renderAgentSkillListFromCache();
      } else {
        updateAgentSkillCount();
      }
    });
  }

  // 点击外部关闭 emoji picker
  document.addEventListener('click', (e) => {
    const picker = document.getElementById('emojiPicker');
    const btn = document.getElementById('agentEditIconBtn');
    if (picker && btn && picker.style.display === 'block' && !btn.contains(e.target) && !picker.contains(e.target)) {
      picker.style.display = 'none';
    }
  });
}

// Emoji 分类标签（id 对应 emoji-data.js 中的分类字段）
const EMOJI_CATEGORY_KEYS = [
  ['smileys', 'emojiCatSmileys'],
  ['people', 'emojiCatPeople'],
  ['animals', 'emojiCatAnimals'],
  ['food', 'emojiCatFood'],
  ['travel', 'emojiCatTravel'],
  ['activity', 'emojiCatActivity'],
  ['objects', 'emojiCatObjects'],
  ['symbols', 'emojiCatSymbols'],
  ['flags', 'emojiCatFlags'],
];

// 条目格式：[emoji字符, 英文名, 分类, 中文关键词]
function emojiMatches(entry, query) {
  if (entry[1].includes(query)) return true;
  if (entry[3] && entry[3].includes(query)) return true;
  return false;
}

// 渲染全量分类网格
function renderEmojiGrid(body) {
  let html = '';
  for (const [catId, labelKey] of EMOJI_CATEGORY_KEYS) {
    const items = EMOJI_DATA.filter(e => e[2] === catId);
    if (!items.length) continue;
    html += `<div class="emoji-category-label">${t('agentMgr.' + labelKey)}</div>`;
    html += '<div class="emoji-picker-grid">';
    for (const entry of items) {
      html += `<button type="button" class="emoji-picker-item" data-emoji="${escapeAttr(entry[0])}" title="${escapeAttr(entry[1])}">${entry[0]}</button>`;
    }
    html += '</div>';
  }
  body.innerHTML = html;
}

// 渲染搜索结果网格
function renderEmojiSearch(body, query) {
  const matched = EMOJI_DATA.filter(e => emojiMatches(e, query));
  if (!matched.length) {
    body.innerHTML = `<div class="emoji-picker-empty">${t('agentMgr.emojiNoMatch')}</div>`;
    return;
  }
  let html = '<div class="emoji-picker-grid">';
  for (const entry of matched) {
    html += `<button type="button" class="emoji-picker-item" data-emoji="${escapeAttr(entry[0])}" title="${escapeAttr(entry[1])}">${entry[0]}</button>`;
  }
  html += '</div>';
  body.innerHTML = html;
}

function initEmojiPicker() {
  const picker = document.getElementById('emojiPicker');
  const btn = document.getElementById('agentEditIconBtn');
  const hidden = document.getElementById('agentEditIcon');
  const input = document.getElementById('emojiSearchInput');
  const clearBtn = document.getElementById('emojiSearchClear');
  const body = document.getElementById('emojiPickerBody');
  if (!picker || !btn) return;

  const render = () => {
    const query = input ? input.value.trim().toLowerCase() : '';
    if (query) {
      renderEmojiSearch(body, query);
    } else {
      renderEmojiGrid(body);
    }
    if (clearBtn) clearBtn.style.display = query ? 'flex' : 'none';
  };

  // 点击按钮切换 picker
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (picker.style.display === 'block') {
      picker.style.display = 'none';
      return;
    }
    // 每次打开重置搜索并重新渲染（当前图标可能已变化）
    if (input) input.value = '';
    render();
    // 动态定位：判断按钮右侧空间，不够则靠右展开
    const btnRect = btn.getBoundingClientRect();
    const panelWidth = document.body.clientWidth;
    const pickerWidth = 330;
    const spaceRight = panelWidth - btnRect.left;
    if (spaceRight >= pickerWidth) {
      picker.style.left = '0';
      picker.style.right = 'auto';
    } else {
      picker.style.left = 'auto';
      picker.style.right = '0';
    }
    picker.style.display = 'block';
  });

  // 搜索过滤
  if (input) {
    input.addEventListener('input', render);
  }

  // 一键清空搜索
  if (clearBtn) {
    clearBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (input) input.value = '';
      render();
      if (input) input.focus();
    });
  }

  // 选择 emoji
  picker.addEventListener('click', (e) => {
    const item = e.target.closest('.emoji-picker-item');
    if (!item) return;
    const emoji = item.dataset.emoji;
    btn.textContent = emoji;
    if (hidden) hidden.value = emoji;
    picker.style.display = 'none';
  });
}

function selectAllTools() {
  // 作用于全量（含被搜索/只看已勾选隐藏的行）：勾选状态以渲染缓存为准
  const cache = agentToolRenderCache;
  cache.inheritMode = false;
  cache.allTools.forEach(tool => cache.selectedSet.add(tool.id));
  cache.mcpServices.forEach(svc => cache.excludedSet.delete(svc.serverId));
  renderAgentToolListFromCache();
}

function deselectAllTools() {
  const cache = agentToolRenderCache;
  cache.inheritMode = false;
  cache.allTools.forEach(tool => cache.selectedSet.delete(tool.id));
  cache.mcpServices.forEach(svc => cache.excludedSet.add(svc.serverId));
  renderAgentToolListFromCache();
}

function selectAllSkills() {
  const cache = agentSkillRenderCache;
  cache.inheritMode = false;
  cache.skills.forEach(skill => cache.selectedSet.add(skill.name));
  renderAgentSkillListFromCache();
}

function deselectAllSkills() {
  const cache = agentSkillRenderCache;
  cache.inheritMode = false;
  cache.selectedSet.clear();
  renderAgentSkillListFromCache();
}

/**
 * 分类标题点击：对该分类全量项全选/取消（与搜索、只看已勾选过滤无关）
 * @param {string} category
 */
function toggleCategorySelection(category) {
  const cache = agentToolRenderCache;
  if (category === 'mcp') {
    if (cache.mcpServices.length === 0) return;
    // 与其余勾选路径口径一致：发生过显式交互即退出继承展示态，计数按实算
    cache.inheritMode = false;
    const allOpen = cache.mcpServices.every(svc => !cache.excludedSet.has(svc.serverId));
    cache.mcpServices.forEach(svc => {
      if (allOpen) cache.excludedSet.add(svc.serverId);
      else cache.excludedSet.delete(svc.serverId);
    });
    document.querySelectorAll('#agentToolList .agent-mcp-service-item input[type="checkbox"]')
      .forEach(cb => { cb.checked = !allOpen; });
  } else {
    const catTools = cache.allTools.filter(tool => (tool.category || 'other') === category);
    if (catTools.length === 0) return;
    cache.inheritMode = false;
    const allChecked = catTools.every(tool => cache.selectedSet.has(tool.id));
    catTools.forEach(tool => {
      if (allChecked) cache.selectedSet.delete(tool.id);
      else cache.selectedSet.add(tool.id);
    });
    document.querySelectorAll(`#agentToolList .agent-tool-item[data-category="${category}"] input[type="checkbox"]`)
      .forEach(cb => { cb.checked = !allChecked; });
  }
  // 「只看已勾选」下勾选变化会引发行显隐，需整体重渲染；否则只刷新计数
  if (cache.selectedOnly) {
    renderAgentToolListFromCache();
  } else {
    updateAgentToolCounts();
  }
}

/**
 * 基于渲染缓存刷新工具分类计数和总计数（过滤可能隐藏行，不能依赖 DOM checkbox）
 */
function updateAgentToolCounts() {
  const cache = agentToolRenderCache;
  const container = document.getElementById('agentToolList');
  if (!container) return;

  const openSvcCount = cache.mcpServices.filter(svc => !cache.excludedSet.has(svc.serverId)).length;
  container.querySelectorAll('.agent-tool-category-clickable').forEach(catEl => {
    const cat = catEl.dataset.category;
    const countSpan = catEl.querySelector('.agent-tool-cat-count');
    if (!countSpan) return;
    if (cat === 'mcp') {
      // MCP 分类按服务粒度计数（全量口径）
      countSpan.textContent = `${openSvcCount}/${cache.mcpServices.length}`;
    } else {
      const catAll = cache.allTools.filter(tool => (tool.category || 'other') === cat);
      const catSelected = catAll.filter(tool => cache.selectedSet.has(tool.id)).length;
      countSpan.textContent = `${catSelected}/${catAll.length}`;
    }
  });

  const countEl = document.getElementById('agentToolCount');
  if (countEl) {
    const selToolCount = cache.allTools.filter(tool => cache.selectedSet.has(tool.id)).length;
    const total = cache.allTools.length + cache.mcpServices.length;
    // 新建/未交互时保持「继承全局=全部」的展示语义
    const selected = cache.inheritMode ? total : selToolCount + openSvcCount;
    countEl.textContent = t('agentConfig.selectedTotalCount', { selected, total });
  }
}

/**
 * 基于渲染缓存刷新技能总计数（inheritMode 下展示「全部继承」语义：已选=总数）
 */
function updateAgentSkillCount() {
  const countEl = document.getElementById('agentSkillCount');
  if (!countEl) return;
  const cache = agentSkillRenderCache;
  const total = cache.skills.length;
  const selected = cache.inheritMode ? total : cache.selectedSet.size;
  countEl.textContent = t('agentConfig.selectedTotalCount', { selected, total });
}

/**
 * 打开 AI 创建助手向导
 * 通过回调注入保存后的联动逻辑，避免 agent-builder 反向依赖本模块
 */
function openBuilderFromManager(agent = null) {
  openAgentBuilder({
    agent,
    onAgentSaved: async (savedAgent) => {
      await loadAgentState();
      await switchAgent(savedAgent.id);
      updateToolsToggleState();
    },
    onEditAgent: (agentId) => openAgentEditor(agentId),
  });
}

/**
 * 打开 Agent 编辑器
 * @param {string|null} agentId - null 表示新建
 */
export async function openAgentEditor(agentId) {
  const modal = document.getElementById('agentEditModal');
  if (!modal) return;

  // 填充模型跨厂商下拉 + 温度预设下拉
  await populateAgentModelOptions();
  populateTempPresetDropdown(-1);

  // 重置表单
  modal.querySelector('#agentEditId').value = '';
  modal.querySelector('#agentEditName').value = '';
  modal.querySelector('#agentEditIcon').value = '🤖';
  const iconBtn = modal.querySelector('#agentEditIconBtn');
  if (iconBtn) iconBtn.textContent = '🤖';
  modal.querySelector('#agentEditDesc').value = '';
  modal.querySelector('#agentEditPrompt').value = '';
  modal.querySelector('#agentEditAllowSub').checked = false;
  modal.querySelector('#agentTemplateSelect').value = '';
  setAgentModelField('', '');
  setAgentReasoningValue('');
  updateAgentReasoningVisibility();

  const deleteBtn = modal.querySelector('#agentDeleteBtn');
  const titleEl = modal.querySelector('#agentEditTitle');
  const aiBuildBtn = modal.querySelector('#agentAiBuildBtn');
  const setAiBuildMode = (mode) => {
    if (!aiBuildBtn) return;
    const key = mode === 'edit' ? 'agentBuilder.editBanner' : 'agentBuilder.editorBanner';
    aiBuildBtn.dataset.i18n = key;
    aiBuildBtn.textContent = t(key);
    aiBuildBtn.style.display = 'block';
  };
  setAiBuildMode('create');

  if (agentId) {
    // 编辑模式
    const agent = await getAgent(agentId);
    if (!agent || agent.isBuiltin) {
      if (aiBuildBtn) aiBuildBtn.style.display = 'none';  // 内置不可编辑
      return;
    }
    setAiBuildMode('edit');

    titleEl.textContent = t('agentMgr.editAgent');
    modal.querySelector('#agentEditId').value = agent.id;
    modal.querySelector('#agentEditName').value = agent.name;
    modal.querySelector('#agentEditIcon').value = agent.icon || '🤖';
    const iconBtn = modal.querySelector('#agentEditIconBtn');
    if (iconBtn) iconBtn.textContent = agent.icon || '🤖';
    modal.querySelector('#agentEditDesc').value = agent.description || '';
    modal.querySelector('#agentEditPrompt').value = agent.systemPrompt || '';
    modal.querySelector('#agentEditAllowSub').checked = agent.allowSubDispatch || false;
    setAgentReasoningValue(agent.reasoningEffort || '');
    setAgentModelField(agent.model || '', agent.providerProfileId || '');
    // 反查温度预设档位
    const presetIdx = findTempPresetIndex(agent.temperature, agent.topP);
    populateTempPresetDropdown(presetIdx);
    deleteBtn.style.display = 'block';

    // 渲染工具选择（第 2 参数：MCP 服务排除列表）
    renderAgentToolSelector(agent.toolIds, agent.mcpExcludedServerIds ?? []);
    // 渲染技能选择
    renderAgentSkillSelector(agent.skillIds);
  } else {
    // 新建模式
    titleEl.textContent = t('agentEditor.createNew');
    deleteBtn.style.display = 'none';
    
    // 渲染空工具选择（新建：无 MCP 排除）
    renderAgentToolSelector(null, []);
    // 渲染空技能选择
    renderAgentSkillSelector(null);
  }

  // 渲染模板选项（新建和编辑模式均支持切换模板）
  renderTemplateOptions();

  modal.style.display = 'flex';

  // 模型字段：聚焦展开下拉、点击外部关闭（一次性绑定，避免重复叠加事件）
  bindAgentModelField();
  bindAgentReasoningSegments();
  updateAgentReasoningVisibility();
}

/**
 * 关闭 Agent 编辑器
 */
function closeAgentEditor() {
  const modal = document.getElementById('agentEditModal');
  if (modal) modal.style.display = 'none';
}

/**
 * 渲染模板下拉选项
 */
function renderTemplateOptions() {
  const select = document.getElementById('agentTemplateSelect');
  if (!select) return;

  const templateNames = [
    t('agentTemplates.codeReviewName'),
    t('agentTemplates.webAutomationName'),
    t('agentTemplates.dataAnalystName'),
    t('agentTemplates.documentationName'),
  ];

  let html = `<option value="">${t('agentEditor.selectTemplate')}</option>`;
  for (let i = 0; i < AGENT_TEMPLATES.length; i++) {
    const tmpl = AGENT_TEMPLATES[i];
    html += `<option value="${i}">${tmpl.icon} ${templateNames[i]}</option>`;
  }
  select.innerHTML = html;
}

/**
 * 模板选择回调
 */
function onTemplateSelect(e) {
  const idx = parseInt(e.target.value);
  if (isNaN(idx) || idx < 0 || idx >= AGENT_TEMPLATES.length) return;

  const template = AGENT_TEMPLATES[idx];
  const modal = document.getElementById('agentEditModal');
  if (!modal) return;

  const templateNameKeys = [
    'agentTemplates.codeReviewName',
    'agentTemplates.webAutomationName',
    'agentTemplates.dataAnalystName',
    'agentTemplates.documentationName',
  ];
  const templateDescKeys = [
    'agentTemplates.codeReviewDesc',
    'agentTemplates.webAutomationDesc',
    'agentTemplates.dataAnalystDesc',
    'agentTemplates.documentationDesc',
  ];

  modal.querySelector('#agentEditName').value = t(templateNameKeys[idx]);
  modal.querySelector('#agentEditIcon').value = template.icon;
  const iconBtn = modal.querySelector('#agentEditIconBtn');
  if (iconBtn) iconBtn.textContent = template.icon;
  modal.querySelector('#agentEditDesc').value = t(templateDescKeys[idx]);
  modal.querySelector('#agentEditPrompt').value = getLanguage() === 'en' ? template.systemPrompt : (template.systemPromptZh || template.systemPrompt);
  modal.querySelector('#agentEditAllowSub').checked = template.allowSubDispatch || false;
  setAgentModelField(template.model || '', '');
  setAgentReasoningValue('');
  // 反查温度预设档位
  const presetIdx = findTempPresetIndex(template.temperature, template.topP);
  populateTempPresetDropdown(presetIdx);
  
  // 渲染工具选择（模板：无 MCP 排除）
  renderAgentToolSelector(template.toolIds, []);
  // 渲染技能选择
  renderAgentSkillSelector(template.skillIds || null);

  showToast(t('agentMgr.templateLoaded', { name: template.name }), 'info', 2000);
}

/**
 * 助手编辑器工具列表渲染缓存
 *
 * 过滤（搜索/只看已勾选）时隐藏项不在 DOM 中，勾选状态不能再从 DOM 读取，
 * 因此以缓存为准维护全量 allTools/mcpServices + selectedSet/excludedSet，
 * 任何过滤切换都从缓存重渲染：过滤不丢勾选、保存也不漏被隐藏项
 */
const agentToolRenderCache = {
  allTools: [],           // 全量常规工具（内置 + RAG）
  mcpServices: [],        // 全量 MCP 服务行
  selectedSet: new Set(), // 已勾选工具 ID（保留已保存但当前不可渲染的 ID，如代理离线时的知识库工具）
  excludedSet: new Set(), // 已排除 MCP 服务 ID
  searchText: '',         // 搜索词
  selectedOnly: false,    // 只看已勾选
  inheritMode: false,     // 新建未勾选时的「继承全局=全部」展示语义
};

/**
 * 渲染工具选择列表：构建全量缓存、重置过滤态，再交由缓存渲染
 */
async function renderAgentToolSelector(selectedToolIds, excludedMcpServerIds) {
  const container = document.getElementById('agentToolList');
  if (!container) return;

  // 能力目录与 AI 创建向导共用（内置 + 知识库工具；MCP 仅服务级）
  const catalog = await loadAgentCatalog();
  const allTools = catalog.tools;
  const mcpServices = catalog.mcpServices;
  const excludedSet = new Set(Array.isArray(excludedMcpServerIds) ? excludedMcpServerIds : []);

  // 写入渲染缓存并重置过滤态（每次进入编辑器/切换模板都回到全量视图）
  const cache = agentToolRenderCache;
  cache.allTools = allTools;
  cache.mcpServices = mcpServices;
  cache.selectedSet = new Set(selectedToolIds || []);
  cache.excludedSet = excludedSet;
  cache.searchText = '';
  cache.selectedOnly = false;
  cache.inheritMode = !selectedToolIds;
  const searchInput = document.getElementById('agentToolSearchInput');
  if (searchInput) searchInput.value = '';
  const searchClearBtn = document.getElementById('agentToolSearchClear');
  if (searchClearBtn) searchClearBtn.style.display = 'none';

  renderAgentToolListFromCache();
}

/**
 * 从渲染缓存重渲染工具列表（搜索 + 只看已勾选两种过滤叠加）
 * 分类计数与总数始终按全量口径展示，不受过滤影响
 */
function renderAgentToolListFromCache() {
  const container = document.getElementById('agentToolList');
  if (!container) return;
  const cache = agentToolRenderCache;

  const visible = filterAgentToolEntries({
    tools: cache.allTools,
    services: cache.mcpServices,
    selectedSet: cache.selectedSet,
    excludedSet: cache.excludedSet,
    query: cache.searchText,
    selectedOnly: cache.selectedOnly,
    getDesc: getToolDesc,
  });
  const openSvcCount = cache.mcpServices.filter(svc => !cache.excludedSet.has(svc.serverId)).length;

  // 可见项按分类分组
  const grouped = {};
  for (const tool of visible.tools) {
    const cat = tool.category || 'other';
    if (!grouped[cat]) grouped[cat] = [];
    grouped[cat].push(tool);
  }

  let html = '';
  for (const [cat, tools] of Object.entries(grouped)) {
    const catName = t(`toolCategory.${cat}`) !== `toolCategory.${cat}` ? t(`toolCategory.${cat}`) : cat;
    const catAll = cache.allTools.filter(tt => (tt.category || 'other') === cat);
    const catSelected = catAll.filter(tt => cache.selectedSet.has(tt.id)).length;
    html += `<div class="agent-tool-category agent-tool-category-clickable" data-category="${escapeAttr(cat)}" title="${escapeAttr(t('agentConfig.toggleCategoryAll'))}">${catName} <span class="agent-tool-cat-count" style="font-weight:400;color:var(--text-tertiary);">${catSelected}/${catAll.length}</span></div>`;
    for (const tool of tools) {
      const checked = cache.selectedSet.has(tool.id) ? 'checked' : '';
      const desc = getToolDesc(tool);
      const truncated = desc.length > 40 ? desc.substring(0, 40) + '...' : desc;
      html += `
        <label class="agent-tool-item" data-category="${escapeAttr(cat)}">
          <input type="checkbox" value="${escapeAttr(tool.id)}" ${checked} data-tool-id="${escapeAttr(tool.id)}">
          <span class="agent-tool-name" title="${escapeAttr(tool.name)}">${escapeHtml(tool.name)}</span>
          <span class="agent-tool-desc" title="${escapeAttr(desc)}">${escapeHtml(truncated)}</span>
        </label>`;
    }
  }

  // MCP 服务级行（固定排在最后；checkbox 勾选 = 开放，取消 = 排除该服务）
  if (visible.services.length > 0) {
    const mcpCatName = t('toolCategory.mcp') !== 'toolCategory.mcp' ? t('toolCategory.mcp') : 'mcp';
    html += `<div class="agent-tool-category agent-tool-category-clickable" data-category="mcp" title="${escapeAttr(t('agentConfig.toggleCategoryAll'))}">${mcpCatName} <span class="agent-tool-cat-count" style="font-weight:400;color:var(--text-tertiary);">${openSvcCount}/${cache.mcpServices.length}</span></div>`;
    for (const svc of visible.services) {
      const checked = cache.excludedSet.has(svc.serverId) ? '' : 'checked';
      const countText = t('toolPanel.mcpServiceToolCount', { count: svc.tools.length });
      const names = svc.tools.map(tw => tw.name).join(', ');
      const toolRows = svc.tools.map(tw => {
        const toolName = tw.name || '';
        const toolDesc = getMcpToolDisplayDesc(tw);
        const rowTitle = toolDesc ? `${toolName}：${toolDesc}` : toolName;
        return `<div class="agent-mcp-tool-row" title="${escapeAttr(rowTitle)}">`
          + `<div class="agent-mcp-tool-name">${escapeHtml(toolName)}</div>`
          + (toolDesc ? `<div class="agent-mcp-tool-desc">${escapeHtml(toolDesc)}</div>` : '')
          + '</div>';
      }).join('');
      html += `
        <label class="agent-tool-item agent-mcp-service-item" data-category="mcp" data-mcp-server-id="${escapeAttr(svc.serverId)}">
          <input type="checkbox" ${checked} data-mcp-server-id="${escapeAttr(svc.serverId)}">
          <span class="agent-tool-name" title="${escapeAttr(svc.serverName)}">${escapeHtml(svc.serverName)}</span>
          <span class="agent-tool-desc" title="${escapeAttr(names)}">${escapeHtml(countText)}</span>
          <span class="agent-mcp-service-id" title="ID: ${escapeAttr(svc.serverId)}">ID: ${escapeHtml(svc.serverId)}</span>
          <button type="button" class="agent-mcp-expand-btn" data-server-id="${escapeAttr(svc.serverId)}" title="${escapeAttr(t('toolPanel.mcpServiceExpand'))}">▶</button>
        </label>
        <div class="agent-mcp-tool-list collapsed" data-server-id="${escapeAttr(svc.serverId)}">${toolRows}</div>`;
    }
  }

  // 过滤后无可见项
  if (!html) {
    html = `<div class="agent-tool-empty">${escapeHtml(t('toolPanel.noMatch'))}</div>`;
  }

  container.innerHTML = html;

  // 同步「只看已勾选」按钮外观：激活态 + 文案切换 + 悬停提示已勾选数
  const onlyBtn = document.getElementById('agentToolSelectedOnlyBtn');
  if (onlyBtn) {
    onlyBtn.classList.toggle('active', cache.selectedOnly);
    onlyBtn.textContent = t(cache.selectedOnly ? 'agentEditor.showAllTools' : 'agentEditor.selectedOnlyFilter');
    const selToolCount = cache.allTools.filter(tt => cache.selectedSet.has(tt.id)).length;
    onlyBtn.title = t('agentToolFilter.selectedCountHint', { count: selToolCount + openSvcCount });
  }

  // 更新总数（MCP 按服务粒度计数：一个服务算一个）
  updateAgentToolCounts();
}

/**
 * 切换某个 MCP 服务的只读工具列表展开/收起（同步 ▶/▼ 指示）
 * @param {string} serverId
 * @param {HTMLElement|null} [btn] 该服务的展开指示按钮
 */
function toggleMcpServiceToolList(serverId, btn) {
  const container = document.getElementById('agentToolList');
  if (!container || !serverId) return;
  const list = Array.from(container.querySelectorAll('.agent-mcp-tool-list')).find(el => el.dataset.serverId === serverId);
  if (!list) return;
  const collapsed = list.classList.toggle('collapsed');
  const button = btn || list.previousElementSibling?.querySelector('.agent-mcp-expand-btn');
  if (button) button.textContent = collapsed ? '▶' : '▼';
}

/**
 * 获取当前选中的工具 ID 列表（读渲染缓存而非 DOM：被过滤隐藏的行无 checkbox）
 */
function getSelectedToolIds() {
  const cache = agentToolRenderCache;
  const known = cache.allTools.filter(tool => cache.selectedSet.has(tool.id)).map(tool => tool.id);
  const knownSet = new Set(known);
  // 保留勾选集合中当前不可渲染的 ID（如代理离线时的知识库工具），保存时不丢勾选
  const retained = [...cache.selectedSet].filter(id => !knownSet.has(id));
  const ids = [...known, ...retained];
  return ids.length > 0 ? ids : null;
}

/**
 * 获取 MCP 服务排除列表（编辑器层 deny-list：未勾选 = 排除；读渲染缓存）
 * @returns {string[]|undefined} 未渲染 MCP 服务行时返回 undefined（保持原值不变）
 */
function getSelectedMcpExcludedServerIds() {
  const cache = agentToolRenderCache;
  if (cache.mcpServices.length === 0) return undefined;
  return cache.mcpServices.filter(svc => cache.excludedSet.has(svc.serverId)).map(svc => svc.serverId);
}

/**
 * 技能渲染缓存：与 agentToolRenderCache 同模式——过滤会隐藏 DOM 行，
 * 勾选状态/过滤态必须以缓存为准，保存时也从缓存读取，不依赖 DOM
 */
const agentSkillRenderCache = {
  skills: [],
  selectedSet: new Set(),
  searchText: '',
  selectedOnly: false,
  inheritMode: false,
};

/**
 * 渲染技能选择列表（构建渲染缓存并重置过滤态，再按缓存渲染）
 * @param {string[]|null} selectedSkillNames - 已选技能名称列表，null 表示全部继承（未交互态）
 */
async function renderAgentSkillSelector(selectedSkillNames) {
  const container = document.getElementById('agentSkillList');
  if (!container) return;

  let skills = [];
  try {
    skills = await getEnabledSkills();
  } catch { /* ignore */ }

  const cache = agentSkillRenderCache;
  cache.skills = skills;
  cache.selectedSet = new Set(selectedSkillNames || []);
  cache.searchText = '';
  cache.selectedOnly = false;
  cache.inheritMode = selectedSkillNames == null; // 宽松判等：历史助手 skillIds 为 undefined 同属「继承全部」

  const searchInput = document.getElementById('agentSkillSearchInput');
  if (searchInput) searchInput.value = '';
  const searchClearBtn = document.getElementById('agentSkillSearchClear');
  if (searchClearBtn) searchClearBtn.style.display = 'none';

  renderAgentSkillListFromCache();
}

/**
 * 按渲染缓存重新渲染技能列表（应用搜索 + 只看已勾选过滤）
 * 过滤复用 filterAgentToolEntries：技能以名称作为 ID 口径
 */
function renderAgentSkillListFromCache() {
  const container = document.getElementById('agentSkillList');
  if (!container) return;

  const cache = agentSkillRenderCache;

  if (cache.skills.length === 0) {
    container.innerHTML = `<div style="color:var(--text-tertiary);font-size:calc(12px * var(--ui-font-scale, 1));padding:8px;text-align:center;">${t('agentMgr.noSkillsHint')}</div>`;
  } else {
    const entries = cache.skills.map(skill => ({ id: skill.name, name: skill.name, description: skill.description || '' }));
    const visible = filterAgentToolEntries({
      tools: entries,
      services: [],
      selectedSet: cache.selectedSet,
      excludedSet: new Set(),
      query: cache.searchText,
      selectedOnly: cache.selectedOnly,
    }).tools;

    if (visible.length === 0) {
      container.innerHTML = `<div class="agent-tool-empty">${escapeHtml(t('toolPanel.noMatch'))}</div>`;
    } else {
      container.innerHTML = visible.map(skill => {
        const checked = cache.selectedSet.has(skill.name) ? 'checked' : '';
        const desc = skill.description || '';
        return `
          <label class="agent-tool-item">
            <input type="checkbox" value="${escapeAttr(skill.name)}" ${checked}>
            <span class="agent-tool-name" title="${escapeAttr(skill.name)}">${escapeHtml(skill.name)}</span>
            <span class="agent-tool-desc" title="${escapeAttr(desc)}">${escapeHtml(desc.substring(0, 40))}${desc.length > 40 ? '...' : ''}</span>
          </label>`;
      }).join('');
    }
  }

  const onlyBtn = document.getElementById('agentSkillSelectedOnlyBtn');
  if (onlyBtn) {
    onlyBtn.classList.toggle('active', cache.selectedOnly);
    onlyBtn.textContent = t(cache.selectedOnly ? 'agentEditor.showAllSkills' : 'agentEditor.selectedOnlyFilter');
    onlyBtn.title = t('agentToolFilter.selectedCountHint', { count: cache.selectedSet.size });
  }

  updateAgentSkillCount();
}

/**
 * 获取当前选中的技能名称列表（读渲染缓存而非 DOM：被过滤隐藏的行无 checkbox）
 */
function getSelectedSkillNames() {
  const cache = agentSkillRenderCache;
  const known = cache.skills.filter(skill => cache.selectedSet.has(skill.name)).map(skill => skill.name);
  const knownSet = new Set(known);
  // 保留勾选集合中当前不可渲染的名称（如打开后技能被全局禁用），保存时不丢勾选
  const retained = [...cache.selectedSet].filter(name => !knownSet.has(name));
  const names = [...known, ...retained];
  return names.length > 0 ? names : null;
}

// 助手编辑器「模型」字段的跨厂商候选缓存（厂商 + 模型）
let agentModelOptions = [];

/**
 * 填充模型跨厂商下拉（覆盖所有已配置厂商，展示「厂商 / 模型」）
 */
async function populateAgentModelOptions() {
  const menu = document.getElementById('agentModelMenu');
  if (!menu) return;

  // 动态导入避免与 agent-at-selector 的循环依赖（其反向 import 了本模块的 openAgentEditor）
  const { getAvailableModels } = await import('./agent-at-selector.js');
  agentModelOptions = await getAvailableModels();

  renderAgentModelMenu('');

  // 事件委托：候选列表会随输入过滤重渲染，只绑定一次点击监听
  if (!menu.dataset._bound) {
    menu.dataset._bound = '1';
    menu.addEventListener('click', (e) => {
      const el = e.target.closest('.agent-model-option');
      if (!el) return;
      selectAgentModel(el.dataset.model, el.dataset.profile || '');
    });
  }
}

/**
 * 按关键词渲染候选：同时匹配模型名与厂商名（不区分大小写）
 * @param {string} keyword
 */
function renderAgentModelMenu(keyword) {
  const menu = document.getElementById('agentModelMenu');
  if (!menu) return;
  const kw = (keyword || '').trim().toLowerCase();
  const matched = kw
    ? agentModelOptions.filter((m) => `${m.name} ${m.providerName || ''}`.toLowerCase().includes(kw))
    : agentModelOptions;

  if (!matched.length) {
    menu.innerHTML = `<div class="agent-model-empty">${escapeHtml(t('agentEditor.modelNoMatch'))}</div>`;
    return;
  }

  menu.innerHTML = matched.map((m) => `<div class="agent-model-option" data-profile="${escapeAttr(m.profileId || '')}" data-model="${escapeAttr(m.name)}">
      <span class="agent-model-option-name">${escapeHtml(m.name)}</span>
      <span class="agent-model-option-provider">${escapeHtml(m.providerName || '')}</span>
    </div>`).join('');
}

/** 选择某项候选：输入框展示「厂商 / 模型」，隐藏字段记录真实模型名与厂商 id */
function selectAgentModel(model, profileId) {
  const input = document.getElementById('agentEditModel');
  const hiddenValue = document.getElementById('agentEditModelValue');
  const hiddenProvider = document.getElementById('agentEditModelProviderId');
  const entry = agentModelOptions.find((m) => m.name === model && (m.profileId || '') === profileId);
  const display = entry && entry.providerName ? `${entry.providerName} / ${model}` : model;
  if (input) input.value = display;
  if (hiddenValue) hiddenValue.value = model;
  if (hiddenProvider) hiddenProvider.value = profileId || '';
  closeAgentModelMenu();
  updateAgentReasoningVisibility();
}

/** 助手编辑器里当前生效的模型名：助手绑定值优先，未绑定则用当前全局模型 */
function getAgentEditModelName() {
  const hiddenValue = document.getElementById('agentEditModelValue');
  const typed = document.getElementById('agentEditModel');
  return ((hiddenValue && hiddenValue.value) || '').trim() || ((typed && typed.value) || '').trim();
}

// 推理档位文案（与侧栏主设置同一套 i18n 键）
const AGENT_REASONING_LEVEL_META = {
  low: { key: 'model.reasoningLow', tipKey: 'model.reasoningLowTip' },
  medium: { key: 'model.reasoningMedium', tipKey: 'model.reasoningMediumTip' },
  high: { key: 'model.reasoningHigh', tipKey: 'model.reasoningHighTip' },
  max: { key: 'model.reasoningMax', tipKey: 'model.reasoningMaxTip' },
};

/**
 * 助手编辑器内按当前模型能力动态重建档位按钮（含「跟随全局」），
 * 不同模型档位集合不同（DeepSeek 三档 / Kimi K3、GLM 三档 / 其他三档）；
 * 支持推理强度的模型必须在档位中选择一个，不提供「关」
 */
function renderAgentReasoningSegments(model) {
  const container = document.getElementById('agentEditReasoningSegments');
  if (!container) return;
  const levels = getReasoningEffortLevels(model);
  const signature = levels.join(',');
  if (container.dataset.levels === signature) return;
  const prevSelected = container.querySelector('.reasoning-seg.selected');
  const prevLevel = prevSelected ? (prevSelected.dataset.level || '') : '';
  container.dataset.levels = signature;
  const inherit = `<button type="button" class="reasoning-seg" data-level="" data-i18n="agentEditor.reasoningInherit" data-i18n-title="agentEditor.reasoningInheritTip" title="${t('agentEditor.reasoningInheritTip')}">${t('agentEditor.reasoningInherit')}</button>`;
  const buttons = levels.map((level) => {
    const meta = AGENT_REASONING_LEVEL_META[level];
    if (!meta) return '';
    return `<button type="button" class="reasoning-seg" data-level="${level}" data-i18n="${meta.key}" data-i18n-title="${meta.tipKey}" title="${t(meta.tipKey)}">${t(meta.key)}</button>`;
  }).join('');
  container.innerHTML = inherit + buttons;
  // 切换模型后原档位仍在新模型档位表内则保留，否则回到「跟随全局」
  setAgentReasoningValue(prevLevel && levels.includes(prevLevel) ? prevLevel : '');
}

/**
 * 推理强度行仅在「该助手生效的模型支持 reasoning_effort」时显示；
 * 温度预设仅在不支持推理强度且非固定采样的模型上显示（与主输入区 isTemperatureEditable 规则一致）
 */
function updateAgentReasoningVisibility() {
  const row = document.getElementById('agentEditReasoningRow');
  const tempWrap = document.getElementById('agentEditTempPresetWrap');
  const model = getAgentEditModelName() || state.currentModel || '';
  const supported = supportsReasoningEffort(model);
  const tempEditable = !supported && !isFixedSamplingModel(model);
  if (tempWrap) tempWrap.style.display = tempEditable ? '' : 'none';
  if (row) row.style.display = supported ? 'flex' : 'none';
  // 若切换到不支持档位的模型，清空已选档位，避免保存一个不会生效的配置
  if (!supported) {
    setAgentReasoningValue('');
    return;
  }
  renderAgentReasoningSegments(model);
}

/** 回填助手编辑器推理强度档位（'' 表示跟随全局） */
function setAgentReasoningValue(level) {
  const container = document.getElementById('agentEditReasoningSegments');
  if (!container) return;
  const btns = Array.from(container.querySelectorAll('.reasoning-seg'));
  const current = level || '';
  // 历史数据里可能存有已下线的档位（如 off），不在当前模型可选档位内时回落到「跟随全局」
  const target = btns.some((btn) => (btn.dataset.level || '') === current) ? current : '';
  btns.forEach((btn) => {
    const active = (btn.dataset.level || '') === target;
    btn.classList.toggle('selected', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

/** 读取助手编辑器推理强度档位（null 表示跟随全局） */
function getAgentReasoningValue() {
  const container = document.getElementById('agentEditReasoningSegments');
  if (!container) return null;
  const active = container.querySelector('.reasoning-seg.selected');
  return active && active.dataset.level ? active.dataset.level : null;
}

/** 绑定推理强度三档点击（一次性绑定，避免重复叠加监听） */
function bindAgentReasoningSegments() {
  const container = document.getElementById('agentEditReasoningSegments');
  if (!container || container.dataset._bound) return;
  container.dataset._bound = '1';
  container.addEventListener('click', (e) => {
    const btn = e.target.closest('.reasoning-seg');
    if (!btn) return;
    setAgentReasoningValue(btn.dataset.level || '');
  });
}

/** 打开/关闭模型下拉 */
function toggleAgentModelMenu(forceOpen) {
  const menu = document.getElementById('agentModelMenu');
  if (!menu) return;
  const willOpen = forceOpen !== undefined ? forceOpen : menu.style.display === 'none';
  if (willOpen) positionAgentModelMenu();
  menu.style.display = willOpen ? 'block' : 'none';
}

const AGENT_MODEL_MENU_MAX_HEIGHT = 220;

/**
 * 计算下拉菜单的 fixed 坐标：贴在输入框下方，空间不足时翻到上方，
 * 避免菜单撑大弹窗内容区滚动高度
 */
function positionAgentModelMenu() {
  const menu = document.getElementById('agentModelMenu');
  const input = document.getElementById('agentEditModel');
  if (!menu || !input) return;
  const rect = input.getBoundingClientRect();
  const gap = 4;
  const margin = 8;
  const spaceBelow = window.innerHeight - rect.bottom - gap - margin;
  const spaceAbove = rect.top - gap - margin;
  const openAbove = spaceBelow < 140 && spaceAbove > spaceBelow;
  const maxHeight = Math.max(80, Math.min(AGENT_MODEL_MENU_MAX_HEIGHT, openAbove ? spaceAbove : spaceBelow));

  menu.style.left = `${rect.left}px`;
  menu.style.width = `${rect.width}px`;
  menu.style.maxHeight = `${maxHeight}px`;
  if (openAbove) {
    menu.style.top = 'auto';
    menu.style.bottom = `${window.innerHeight - rect.top + gap}px`;
  } else {
    menu.style.top = `${rect.bottom + gap}px`;
    menu.style.bottom = 'auto';
  }
}

function closeAgentModelMenu() {
  toggleAgentModelMenu(false);
}

/**
 * 设置模型字段值：编辑/模板加载时，回填输入框与隐藏字段
 * @param {string} model 真实模型名
 * @param {string} providerProfileId 厂商 id（可空）
 */
function setAgentModelField(model, providerProfileId) {
  const input = document.getElementById('agentEditModel');
  const hiddenValue = document.getElementById('agentEditModelValue');
  const hiddenProvider = document.getElementById('agentEditModelProviderId');
  let entry = providerProfileId
    ? agentModelOptions.find((m) => (m.profileId || '') === providerProfileId && m.name === model)
    : null;
  if (!providerProfileId && model) {
    // 旧助手只存了模型名、没有厂商绑定：展示时按当前激活厂商（或唯一匹配厂商）补齐前缀，
    // 实际执行仍为「未绑定厂商 → 沿用当前激活厂商 + 原模型」兜底
    const sameModel = agentModelOptions.filter((m) => m.name === model);
    entry = sameModel.find((m) => m.isActiveProfile) || (sameModel.length === 1 ? sameModel[0] : null);
  }
  const display = entry && entry.providerName ? `${entry.providerName} / ${model}` : (model || '');
  if (input) input.value = display;
  if (hiddenValue) hiddenValue.value = model || '';
  if (hiddenProvider) hiddenProvider.value = providerProfileId || '';
  updateAgentReasoningVisibility();
}

/** 绑定模型字段的下拉交互（focus 展开、点击外部关闭） */
function bindAgentModelField() {
  const input = document.getElementById('agentEditModel');
  const menu = document.getElementById('agentModelMenu');
  if (!input || !menu) return;
  if (input.dataset._bound) return;
  input.dataset._bound = '1';

  input.addEventListener('focus', () => {
    // 聚焦时展示全部候选并全选文本，用户直接输入即可替换并过滤
    renderAgentModelMenu('');
    toggleAgentModelMenu(true);
    input.select();
  });
  input.addEventListener('click', () => {
    // 选中候选后菜单会关闭而输入框仍保持焦点，再次点击需重新展开
    if (menu.style.display === 'none') {
      renderAgentModelMenu('');
      toggleAgentModelMenu(true);
      input.select();
    }
  });
  input.addEventListener('input', () => {
    // 手动输入时清空厂商绑定，回退为「使用当前厂商」的自由模型名
    const hiddenValue = document.getElementById('agentEditModelValue');
    const hiddenProvider = document.getElementById('agentEditModelProviderId');
    if (hiddenValue) hiddenValue.value = '';
    if (hiddenProvider) hiddenProvider.value = '';
    // 按输入内容过滤候选（匹配模型名或厂商名）
    renderAgentModelMenu(input.value);
    toggleAgentModelMenu(true);
    updateAgentReasoningVisibility();
  });
  document.addEventListener('click', (e) => {
    if (!menu.contains(e.target) && e.target !== input) closeAgentModelMenu();
  });
  // 弹窗内容滚动或窗口尺寸变化时，重新贴合输入框位置（捕获阶段监听所有滚动容器）
  const reposition = () => {
    if (menu.style.display !== 'none') positionAgentModelMenu();
  };
  window.addEventListener('scroll', reposition, true);
  window.addEventListener('resize', reposition);
}

/**
 * 填充温度预设下拉框
 */
function populateTempPresetDropdown(selectedIndex) {
  const select = document.getElementById('agentEditTempPreset');
  if (!select) return;

  // 保留第一个"不设置"选项，追加预设档位
  while (select.options.length > 1) select.remove(1);

  PRESET_MODES.forEach((mode, index) => {
    const option = document.createElement('option');
    option.value = index;
    option.textContent = `${t(mode.labelKey)}（${mode.temp.toFixed(2)}）`;
    select.appendChild(option);
  });

  // 设置选中项
  if (selectedIndex !== undefined && selectedIndex >= 0) {
    select.value = selectedIndex;
  } else {
    select.value = '';
  }
}

/**
 * 获取温度预设选择结果
 * @returns {{ temperature: number|null, topP: number|null }}
 */
function getSelectedTempPreset() {
  const select = document.getElementById('agentEditTempPreset');
  if (!select || select.value === '') {
    return { temperature: null, topP: null };
  }
  const index = parseInt(select.value);
  if (isNaN(index) || index < 0 || index >= PRESET_MODES.length) {
    return { temperature: null, topP: null };
  }
  const mode = PRESET_MODES[index];
  return { temperature: mode.temp, topP: mode.topP };
}

/**
 * 从 Agent 的 temperature/topP 反查预设档位索引
 */
function findTempPresetIndex(temperature, topP) {
  if (temperature === null || temperature === undefined) return -1;
  for (let i = 0; i < PRESET_MODES.length; i++) {
    const m = PRESET_MODES[i];
    if (Math.abs(m.temp - temperature) < 0.001 && Math.abs(m.topP - (topP || 1.0)) < 0.001) {
      return i;
    }
  }
  return -1;
}

/**
 * 保存 Agent
 */
async function saveAgent() {
  const modal = document.getElementById('agentEditModal');
  if (!modal) return;

  const agentId = modal.querySelector('#agentEditId').value;
  const name = modal.querySelector('#agentEditName').value.trim();
  const icon = modal.querySelector('#agentEditIcon').value.trim() || '🤖';
  const description = modal.querySelector('#agentEditDesc').value.trim();
  const systemPrompt = modal.querySelector('#agentEditPrompt').value.trim();
  const allowSubDispatch = modal.querySelector('#agentEditAllowSub').checked;
  const toolIds = getSelectedToolIds();
  const mcpExcludedServerIds = getSelectedMcpExcludedServerIds();
  const skillIds = getSelectedSkillNames();
  const modelVal = (modal.querySelector('#agentEditModelValue').value || '').trim() || modal.querySelector('#agentEditModel').value.trim();
  const providerProfileId = (modal.querySelector('#agentEditModelProviderId').value || '').trim() || null;
  const model = modelVal || null;
  const { temperature, topP } = getSelectedTempPreset();
  // 推理强度：未选（跟随全局）存 null，与 temperature 的「不设置」语义一致
  const reasoningEffort = getAgentReasoningValue();

  if (!name) {
    showToast(t('agentMgr.nameRequired'), 'warning');
    return;
  }

  const data = { name, icon, description, systemPrompt, allowSubDispatch, toolIds, skillIds, model, providerProfileId, temperature, topP, reasoningEffort };
  // MCP 服务排除列表仅在渲染了服务行时更新（未渲染时保持原值，避免误清空）
  if (mcpExcludedServerIds !== undefined) data.mcpExcludedServerIds = mcpExcludedServerIds;

  try {
    if (agentId) {
      await updateAgent(agentId, data);
      // 若编辑的是当前选中的助手，同步更新 MCP 服务排除状态（工具弹窗联动）
      if (agentId === state.activeAgentId && mcpExcludedServerIds !== undefined) {
        state.activeAgentMcpExcludedServerIds = mcpExcludedServerIds;
      }
      // 编辑的是当前激活助手时，推理强度立即生效（未配置则回退全局值）
      if (agentId === state.activeAgentId) {
        if (reasoningEffort) {
          state.reasoningEffort = reasoningEffort;
        } else {
          try {
            const globalReasoning = await chrome.storage.local.get('reasoningEffort');
            if (globalReasoning.reasoningEffort !== undefined) state.reasoningEffort = globalReasoning.reasoningEffort;
          } catch { /* ignore */ }
        }
        document.dispatchEvent(new CustomEvent('agent-model-changed'));
      }
      showToast(t('agentMgr.agentUpdated'), 'success');
    } else {
      const newAgent = await createAgent(data);
      showToast(t('agentMgr.agentCreated', { name: newAgent.name }), 'success');
    }

    // 刷新状态
    await loadAgentState();
    await renderAgentSelector();
    closeAgentEditor();
    // 当前助手保存后工具限定/排除列表可能变化，刷新工具栏按钮数字
    updateToolsToggleState();
  } catch (err) {
    logger.error('[AgentMgr] save Agent failed:', err);
    showToast(t('agentMgr.saveFailed', { message: err.message }), 'error');
  }
}

/**
 * 删除当前编辑的 Agent
 */
async function deleteCurrentAgent() {
  const modal = document.getElementById('agentEditModal');
  if (!modal) return;

  const agentId = modal.querySelector('#agentEditId')?.value;
  if (!agentId) return;

  const agent = await getAgent(agentId);
  const agentName = agent ? agent.name : '';
  const confirmed = await showCustomConfirm(
    t('agentMgr.confirmDeleteAgentMessage', { name: agentName }),
    t('agentMgr.deleteAgentTitle')
  );
  if (!confirmed) return;

  try {
    await deleteAgent(agentId);
    showToast(t('agentMgr.agentDeleted'), 'success');
    await loadAgentState();
    await renderAgentSelector();
    closeAgentEditor();
  } catch (err) {
    logger.error('[AgentMgr] delete Agent failed:', err);
    showToast(t('agentMgr.deleteFailed', { message: err.message }), 'error');
  }
}

/**
 * 从列表直接删除指定 Agent（带确认弹窗，标明助手名称）
 * 供下拉列表和 @ 选择器共用
 * @returns {Promise<boolean>} 是否删除成功
 */
export async function deleteAgentWithConfirm(agentId) {
  if (!agentId) return false;
  const agent = await getAgent(agentId);
  if (!agent || agent.isBuiltin) {
    showToast(t('agentMgr.cannotDeleteDefault'), 'warning');
    return false;
  }
  const confirmed = await showCustomConfirm(
    t('agentMgr.confirmDeleteAgentMessage', { name: agent.name }),
    t('agentMgr.deleteAgentTitle')
  );
  if (!confirmed) return false;
  try {
    await deleteAgent(agentId);
    showToast(t('agentMgr.agentDeleted'), 'success');
    await loadAgentState();
    await renderAgentSelector();
    return true;
  } catch (err) {
    logger.error('[AgentMgr] delete Agent failed:', err);
    showToast(t('agentMgr.deleteFailed', { message: err.message }), 'error');
    return false;
  }
}

/**
 * 获取当前 Agent 的提示词（供 chat-manager 使用）
 * @param {string|null} [agentId] 显式指定（跨会话接力时传目标会话的 agentId），缺省读面板当前会话
 * @returns {Promise<Object|null>}
 */
export async function getCurrentAgentPrompt(agentId = state.activeAgentId) {
  const agent = agentId ? await getAgent(agentId) : null;
  // getSystemPrompt 现在在 utils.js 中，不再需要重复 import
  return agent;
}

/**
 * 获取当前 Agent 的工具 ID 列表
 * 返回 null = 使用全局 enabledTools，返回 [] = 不使用工具
 */
export function getCurrentAgentToolIds(agent) {
  if (!agent) return null;
  return agent.toolIds;  // null = 继承全局，[] = 无工具
}

function escapeHtml(str) {
  if (!str) return '';
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function escapeAttr(str) {
  if (!str) return '';
  return str.replace(/["&<>]/g, (c) => ({
    '"': '&quot;', '&': '&amp;', '<': '&lt;', '>': '&gt;',
  })[c]);
}

/**
 * 自定义确认弹窗（如果全局有 showCustomConfirm 则使用，否则用 confirm）
 */
async function showCustomConfirm(message, title) {
  // 检查是否有全局的自定义确认函数
  if (typeof window.showCustomConfirm === 'function') {
    return window.showCustomConfirm(message, title);
  }
  // 降级方案
  return new Promise((resolve) => {
    const modal = document.getElementById('agentConfirmModal');
    if (!modal) {
      resolve(confirm(message));
      return;
    }
    
    modal.querySelector('#agentConfirmMessage').textContent = message;
    modal.querySelector('#agentConfirmTitle').textContent = title || t('agentMgr.confirm');
    modal.style.display = 'flex';

    const cleanup = () => {
      modal.style.display = 'none';
      modal.querySelector('#agentConfirmOk').removeEventListener('click', onOk);
      modal.querySelector('#agentConfirmCancel').removeEventListener('click', onCancel);
      modal.removeEventListener('click', onOverlay);
    };

    const onOk = () => { cleanup(); resolve(true); };
    const onCancel = () => { cleanup(); resolve(false); };
    const onOverlay = (e) => { if (e.target === modal) { cleanup(); resolve(false); } };

    modal.querySelector('#agentConfirmOk').addEventListener('click', onOk);
    modal.querySelector('#agentConfirmCancel').addEventListener('click', onCancel);
    modal.addEventListener('click', onOverlay);
  });
}
