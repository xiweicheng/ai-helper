// state.js - 全局状态变量
// 同时导出命名 let 绑定（供 named import 使用）和 default 对象（供 import state 使用）
// default 对象通过 getter/setter 代理到同名 let 变量，确保两种导入方式共享同一份数据

export let generatingSessionIds = new Set();  // Set of sessionIds currently generating
// 后台任务已完成、但用户尚未切回查看的会话 ID 集合
// 用于在会话标签上显示"完成待查看"提示，用户切回该会话后清除
export let completedSessionIds = new Set();
export let messageHistory = [];
export let currentModel = 'deepseek-v4-pro';
export let activeSessionId = null;   // 当前活跃会话 ID
export let sessions = [];             // 所有会话列表缓存
export let useTools = true;
export let isolateChat = true;
// 入队模式（消息粒度）：输入区当前选择的排队模式，true=插队、false=顺序执行。
// 只影响“接下来入队的那条消息”，由输入区模式药丸切换；面板重载后回到默认的插队。
export let queueDefaultInterject = true;
// 目标模式（Goal）开关：会话级，随会话持久化。仅为意图表达，
// 真正的目标对象与状态机在后台（goal-store / react-loop）
export let goalMode = false;
// 当前会话的目标快照（后台 GOAL_UPDATE 回推 / GET_GOAL 拉取），供 goal bar 渲染
// 结构与 shared/goal.js 的 goal 一致；null = 无目标
export let goalSnapshot = null;
// 当前会话的上下文压缩记录（会话级，随会话持久化；null 表示未压缩）
export let activeCompaction = null;
export let enableSelectionQuery = false;
export let currentTabId = null;
export let selectedContextText = '';
export let quotedContextText = '';
export let customPrompts = [];
// 项目级资产（.ai-helper）：跟随当前会话工作目录解析
// projectContext 保存最近一次 /api/project/context 结果（含 prompt / counts / warnings）
export let projectContext = null;
// 项目指令（合并进 / 菜单展示）
export let projectCommands = [];
// 项目技能（合并进技能选择器展示）
export let projectSkills = [];
export let selectedPromptIndex = -1;
export let selectedSkillIndex = -1;   // 技能选择器当前选中索引
export let selectedSkills = [];       // 当前选中的技能列表（支持多选）[{ name, description, type }]
export let selectedMcpServices = [];  // 当前选中的 MCP 服务列表（支持多选）[{ serverId, serverName, toolCount }]
export let selectedMcpServiceIndex = -1; // MCP 服务选择器当前选中索引
export let selectedPage = null;  // 当前选中的网页 { id, title, url, favIconUrl }
export let selectedPageIndex = -1; // 页面选择器当前选中索引
export let knowledgeRefs = [];  // 已引用的知识库列表 [{ id, name }]
export let selectedKnowledgeAtIndex = -1; // @ 知识库选择器当前选中索引
export let activeDropdownTab = 'prompts'; // 下拉框当前激活的 Tab
export let lastActiveDropdownTab = 'prompts'; // 上次激活的 Tab（用于记忆）
export let showMergedList = false;   // 是否显示合并列表（搜索模式）
export let selectedAgentAtIndex = -1; // @ Agent 选择器当前选中索引
export let selectedProxyAtIndex = -1; // @ 代理选择器当前选中索引
export let selectedModelAtIndex = -1; // @ 模型选择器当前选中索引
// 单轮临时指定（仅下一次发送生效，不持久化）：{ agent: {id,name,icon}|null, model: string|null } | null
export let turnOverrides = null;
export let selectedFileAtIndex = -1;  // $ 工作目录文件选择器当前选中索引
export let draggedItemIndex = null;
export let systemPrompt = '';
export let inputHistory = [];
export let inputHistoryIndex = -1;

// 自定义 Agent 相关
export let activeAgentId = null;   // 当前选中的 Agent ID
export let activeAgentToolIds = null; // 当前 Agent 限定的工具列表（null=继承全局）
export let activeAgentMcpExcludedServerIds = null; // 当前 Agent 排除的 MCP 服务 ID 列表（服务级；null=不限）
export let activeAgentSkillIds = null; // 当前 Agent 绑定的技能名称列表（null=全部启用）
export let customAgents = [];      // 用户自定义 Agent 列表缓存

// Agent 平台信息（从 Agent 获取，用于系统提示词注入）
// 注意：workdir 字段已降级为「代理默认目录缓存」，禁止在提示词拼装路径上直接读取，
// 会话级目录一律走 shared/workdir-scope.js 的 resolveWorkdirForSession(sessionId)
export let agentPlatform = {
  platformName: 'Unknown',
  platform: 'unknown',
  arch: 'unknown',
  shell: '/bin/sh',
  homeDir: '/home/user',
  workdir: '',
  connected: false
};

// 会话级工作目录绑定值（null = 跟随代理默认目录）
// 唯一写入者：本会话显式切换 / 本会话恢复默认（切换会话只读取，不改其他会话）
export let sessionWorkdir = null;
// 绑定时生效的代理 id；换代理后绑定仍保留（切回原代理仍生效），是否生效由 resolveWorkdirForSession 判定
export let workdirAgentId = null;
// 上面两个字段当前属于哪个会话（水合标记）。
// saveCurrentSession 只在本标记 === activeSessionId 时回写 workdir / workdirAgentId，
// 否则保留库里已有值 —— 历史上「启动只恢复了消息和模型、没恢复目录」的路径
// 会用 null 覆盖掉真实绑定，导致扩展端回落到默认目录、代理端注册表还留着旧绑定。
export let sessionWorkdirOwner = null;
// 代理全局默认工作目录（/api/status/detail 的 defaultWorkdir），未绑定会话的兜底与展示用
export let defaultWorkdir = '';

// 配置常量 - 从 storage 获取，使用默认值作为后备
export let chatConfig = {
  maxMemoryMessages: 20,
  enableExecutionLog: false,
  showMessageTimestamp: true,
  // 上下文压缩：自动压缩默认关（额外调用），摘要沉淀默认开
  autoCompaction: false,
  autoCompactionThreshold: 0.85,
  persistSummaryToMemory: true,
  // 队列「自动顺带」：开关默认开，至少间隔 3 轮才再带一条
  queueAutoCarry: true,
  queueAutoCarryEveryNIterations: 3,
  // AI 推荐追问：回答完成后额外调用一次模型生成 2~3 条追问，默认开
  enableFollowupSuggestions: true,
  // 历史消息执行证据（跨轮工具记录附录），默认开
  executionEvidenceEnabled: true
};

// 温度设置
export let temperature = 0.2;
export let topP = 1.0;
export let selectedTempIndex = 0;
// 推理强度档位（low/medium/high）：仅支持 reasoning_effort 的模型会真正下发；
// 默认 medium 与各厂商隐式默认一致，显式下发不改变行为
export let reasoningEffort = 'medium';

// 工具弹窗搜索和分类状态
export let currentCategory = 'all';
export let currentSearch = '';

// 当前启用的工具列表（不含 MCP 工具，MCP 按服务级开关管理）
export let enabledTools = [];

// 当前智能体上下文中被用户关闭的 MCP 服务 ID 列表（deny-list：不在列表中 = 开放）
export let mcpClosedServers = [];

// 分类折叠状态
export const collapsedCategories = {};

// 当前执行状态（按 sessionId 隔离，key 为 sessionId）
export let sessionExecutionStatus = new Map();
export let executionLogListener = null;

// 当前 API 调用的取消函数，按 sessionId 隔离，防止多会话并行时互相覆盖
export let pendingCancelApiMap = new Map();

// 记录有 pending callApi 的会话 ID 集合（支持多会话同时有后台任务）
export let pendingCallApiSessionIds = new Set();

// 切换回原会话后，重新创建的加载指示器 ID 集合（按 sessionId 索引）
export let substituteLoadingIds = new Map();

// 澄清对话框相关状态
export let currentClarifyToolCallId = null;
export let currentClarifySessionId = null;  // 当前澄清所属的会话 ID
export let currentConfirmToolCallId = null; // 当前确认对话框所属的 toolCallId
export let currentConfirmSessionId = null;  // 当前确认对话框所属的会话 ID
export let clarifyTimerInterval = null;
export let clarifyTimeoutValue = 300000;  // 默认 5 分钟

// 消息目录状态
export let messageTocContainer = null;
export let isMouseOverToc = false;
export let tocHideTimer = null;

// 消息收藏
export let bookmarks = [];

// 待办事项（全局一份，不随会话切换）
export let todos = [];

// 划词问答弹出菜单状态
export let lastSelectedText = '';
export let currentSelectionRange = null;
export let lastMouseX = 0;
export let lastMouseY = 0;

// 待删除的提示词索引
export let pendingDeleteIndex = -1;

// 图片识别
export let enableImageInput = false;
export let imageModelName = '';         // 图片识别模型，为空则使用 currentModel
export let imageApiBase = '';   // 图片识别独立 API Base，为空则使用主配置
export let imageApiKey = '';    // 图片识别独立 API Token，为空则使用主配置
export let attachedImages = [];  // [{ originalUrl: 'data:image/jpeg;base64,...', compressedUrl: 'data:image/jpeg;base64,...' }]

// 文件上传问答
export let enableFileInput = true;   // 文件上传开关
export let attachedFiles = [];        // [{ name, size, type, dataUrl, text, status: 'pending'|'extracting'|'done'|'error' }]

// 代理版本号缓存 (agentId -> version string)
export let agentVersions = new Map();

// 代理工作目录缓存 (agentId -> workdir string)
export let agentWorkdirs = new Map();

// 代理用户主目录缓存 (agentId -> homeDir string)，用于将工作目录前缀替换为 ~
export let agentHomeDirs = new Map();

// 代理系统信息缓存 (agentId -> "macOS (x64)" 格式字符串)
export let agentSystemInfos = new Map();

// 标志位
export let isScrolling = false;
export let isComposing = false;

// 自定义模型上下文窗口映射（modelName → contextWindow）
export let customModelMap = new Map();

// ============================================================
// default 导出：通过 getter/setter 代理到同名 let 变量
// 使用方式: import state from './state.js'; state.xxx = value;
// ============================================================
export default {
  get isGenerating() { return generatingSessionIds.has(activeSessionId); },
  set isGenerating(v) { 
    if (v) generatingSessionIds.add(activeSessionId); 
    else generatingSessionIds.delete(activeSessionId);
    document.dispatchEvent(new CustomEvent('generating-state-changed'));
  },
  get generatingSessionIds() { return generatingSessionIds; },
  get completedSessionIds() { return completedSessionIds; },
  set completedSessionIds(v) { completedSessionIds = v; },
  get messageHistory() { return messageHistory; },
  set messageHistory(v) { messageHistory = v; },
  get currentModel() { return currentModel; },
  set currentModel(v) { currentModel = v; },
  get activeSessionId() { return activeSessionId; },
  set activeSessionId(v) { activeSessionId = v; },
  get sessions() { return sessions; },
  set sessions(v) { sessions = v; },
  get useTools() { return useTools; },
  set useTools(v) { useTools = v; },
  get isolateChat() { return isolateChat; },
  set isolateChat(v) { isolateChat = v; },
  get queueDefaultInterject() { return queueDefaultInterject; },
  set queueDefaultInterject(v) { queueDefaultInterject = v !== false; },
  get goalMode() { return goalMode; },
  set goalMode(v) { goalMode = v; },
  get goalSnapshot() { return goalSnapshot; },
  set goalSnapshot(v) { goalSnapshot = v; },
  get activeCompaction() { return activeCompaction; },
  set activeCompaction(v) { activeCompaction = v; },
  get enableSelectionQuery() { return enableSelectionQuery; },
  set enableSelectionQuery(v) { enableSelectionQuery = v; },
  get currentTabId() { return currentTabId; },
  set currentTabId(v) { currentTabId = v; },
  get selectedContextText() { return selectedContextText; },
  set selectedContextText(v) { selectedContextText = v; },
  get quotedContextText() { return quotedContextText; },
  set quotedContextText(v) { quotedContextText = v; },
  get customPrompts() { return customPrompts; },
  set customPrompts(v) { customPrompts = v; },
  get projectContext() { return projectContext; },
  set projectContext(v) { projectContext = v; },
  get projectCommands() { return projectCommands; },
  set projectCommands(v) { projectCommands = v; },
  get projectSkills() { return projectSkills; },
  set projectSkills(v) { projectSkills = v; },
  get selectedPromptIndex() { return selectedPromptIndex; },
  set selectedPromptIndex(v) { selectedPromptIndex = v; },
  get selectedSkillIndex() { return selectedSkillIndex; },
  set selectedSkillIndex(v) { selectedSkillIndex = v; },
  get selectedSkills() { return selectedSkills; },
  set selectedSkills(v) { selectedSkills = v; },
  get selectedMcpServices() { return selectedMcpServices; },
  set selectedMcpServices(v) { selectedMcpServices = v; },
  get selectedMcpServiceIndex() { return selectedMcpServiceIndex; },
  set selectedMcpServiceIndex(v) { selectedMcpServiceIndex = v; },
  get selectedPage() { return selectedPage; },
  set selectedPage(v) { selectedPage = v; },
  get selectedPageIndex() { return selectedPageIndex; },
  set selectedPageIndex(v) { selectedPageIndex = v; },
  get knowledgeRefs() { return knowledgeRefs; },
  set knowledgeRefs(v) { knowledgeRefs = v; },
  get selectedKnowledgeAtIndex() { return selectedKnowledgeAtIndex; },
  set selectedKnowledgeAtIndex(v) { selectedKnowledgeAtIndex = v; },
  get activeDropdownTab() { return activeDropdownTab; },
  set activeDropdownTab(v) { activeDropdownTab = v; },
  get lastActiveDropdownTab() { return lastActiveDropdownTab; },
  set lastActiveDropdownTab(v) { lastActiveDropdownTab = v; },
  get showMergedList() { return showMergedList; },
  set showMergedList(v) { showMergedList = v; },
  get selectedAgentAtIndex() { return selectedAgentAtIndex; },
  set selectedAgentAtIndex(v) { selectedAgentAtIndex = v; },
  get selectedProxyAtIndex() { return selectedProxyAtIndex; },
  set selectedProxyAtIndex(v) { selectedProxyAtIndex = v; },
  get selectedModelAtIndex() { return selectedModelAtIndex; },
  set selectedModelAtIndex(v) { selectedModelAtIndex = v; },
  get turnOverrides() { return turnOverrides; },
  set turnOverrides(v) { turnOverrides = v; },
  get selectedFileAtIndex() { return selectedFileAtIndex; },
  set selectedFileAtIndex(v) { selectedFileAtIndex = v; },
  get draggedItemIndex() { return draggedItemIndex; },
  set draggedItemIndex(v) { draggedItemIndex = v; },
  get systemPrompt() { return systemPrompt; },
  set systemPrompt(v) { systemPrompt = v; },
  get activeAgentId() { return activeAgentId; },
  set activeAgentId(v) { activeAgentId = v; },
  get activeAgentToolIds() { return activeAgentToolIds; },
  set activeAgentToolIds(v) { activeAgentToolIds = v; },
  get activeAgentMcpExcludedServerIds() { return activeAgentMcpExcludedServerIds; },
  set activeAgentMcpExcludedServerIds(v) { activeAgentMcpExcludedServerIds = v; },
  get activeAgentSkillIds() { return activeAgentSkillIds; },
  set activeAgentSkillIds(v) { activeAgentSkillIds = v; },
  get customAgents() { return customAgents; },
  set customAgents(v) { customAgents = v; },
  get agentPlatform() { return agentPlatform; },
  set agentPlatform(v) { Object.assign(agentPlatform, v); },
  get sessionWorkdir() { return sessionWorkdir; },
  set sessionWorkdir(v) { sessionWorkdir = v; },
  get workdirAgentId() { return workdirAgentId; },
  set workdirAgentId(v) { workdirAgentId = v; },
  get sessionWorkdirOwner() { return sessionWorkdirOwner; },
  set sessionWorkdirOwner(v) { sessionWorkdirOwner = v; },
  get defaultWorkdir() { return defaultWorkdir; },
  set defaultWorkdir(v) { defaultWorkdir = v; },
  get inputHistory() { return inputHistory; },
  set inputHistory(v) { inputHistory = v; },
  get inputHistoryIndex() { return inputHistoryIndex; },
  set inputHistoryIndex(v) { inputHistoryIndex = v; },
  get chatConfig() { return chatConfig; },
  set chatConfig(v) { chatConfig = v; },
  get temperature() { return temperature; },
  set temperature(v) { temperature = v; },
  get topP() { return topP; },
  set topP(v) { topP = v; },
  get selectedTempIndex() { return selectedTempIndex; },
  set selectedTempIndex(v) { selectedTempIndex = v; },
  get reasoningEffort() { return reasoningEffort; },
  set reasoningEffort(v) { reasoningEffort = v; },
  get currentCategory() { return currentCategory; },
  set currentCategory(v) { currentCategory = v; },
  get currentSearch() { return currentSearch; },
  set currentSearch(v) { currentSearch = v; },
  get enabledTools() { return enabledTools; },
  set enabledTools(v) { enabledTools = v; },
  get mcpClosedServers() { return mcpClosedServers; },
  set mcpClosedServers(v) { mcpClosedServers = v; },
  get collapsedCategories() { return collapsedCategories; },
  // collapsedCategories is const, no setter needed
  get sessionExecutionStatus() { return sessionExecutionStatus; },
  set sessionExecutionStatus(v) { sessionExecutionStatus = v; },
  // 兼容旧代码：currentExecutionStatus 通过 getter/setter 操作当前活跃会话
  get currentExecutionStatus() { return sessionExecutionStatus.get(activeSessionId) || null; },
  set currentExecutionStatus(v) { 
    if (v === null) {
      sessionExecutionStatus.delete(activeSessionId);
    } else {
      sessionExecutionStatus.set(activeSessionId, v);
    }
  },
  get executionLogListener() { return executionLogListener; },
  set executionLogListener(v) { executionLogListener = v; },
  get pendingCancelApi() { return pendingCancelApiMap.get(activeSessionId) || null; },
  set pendingCancelApi(v) {
    if (v === null) {
      pendingCancelApiMap.delete(activeSessionId);
    } else {
      pendingCancelApiMap.set(activeSessionId, v);
    }
  },
  get pendingCancelApiMap() { return pendingCancelApiMap; },
  get pendingCallApiSessionIds() { return pendingCallApiSessionIds; },
  set pendingCallApiSessionIds(v) { pendingCallApiSessionIds = v; },
  get substituteLoadingIds() { return substituteLoadingIds; },
  set substituteLoadingIds(v) { substituteLoadingIds = v; },
  get currentClarifyToolCallId() { return currentClarifyToolCallId; },
  set currentClarifyToolCallId(v) { currentClarifyToolCallId = v; },
  get currentClarifySessionId() { return currentClarifySessionId; },
  set currentClarifySessionId(v) { currentClarifySessionId = v; },
  get currentConfirmToolCallId() { return currentConfirmToolCallId; },
  set currentConfirmToolCallId(v) { currentConfirmToolCallId = v; },
  get currentConfirmSessionId() { return currentConfirmSessionId; },
  set currentConfirmSessionId(v) { currentConfirmSessionId = v; },
  get clarifyTimerInterval() { return clarifyTimerInterval; },
  set clarifyTimerInterval(v) { clarifyTimerInterval = v; },
  get clarifyTimeoutValue() { return clarifyTimeoutValue; },
  set clarifyTimeoutValue(v) { clarifyTimeoutValue = v; },
  get messageTocContainer() { return messageTocContainer; },
  set messageTocContainer(v) { messageTocContainer = v; },
  get isMouseOverToc() { return isMouseOverToc; },
  set isMouseOverToc(v) { isMouseOverToc = v; },
  get tocHideTimer() { return tocHideTimer; },
  set tocHideTimer(v) { tocHideTimer = v; },
  get bookmarks() { return bookmarks; },
  set bookmarks(v) { bookmarks = v; },
  get todos() { return todos; },
  set todos(v) { todos = v; },
  get lastSelectedText() { return lastSelectedText; },
  set lastSelectedText(v) { lastSelectedText = v; },
  get currentSelectionRange() { return currentSelectionRange; },
  set currentSelectionRange(v) { currentSelectionRange = v; },
  get lastMouseX() { return lastMouseX; },
  set lastMouseX(v) { lastMouseX = v; },
  get lastMouseY() { return lastMouseY; },
  set lastMouseY(v) { lastMouseY = v; },
  get pendingDeleteIndex() { return pendingDeleteIndex; },
  set pendingDeleteIndex(v) { pendingDeleteIndex = v; },
  get enableImageInput() { return enableImageInput; },
  set enableImageInput(v) { enableImageInput = v; },
  get imageModelName() { return imageModelName; },
  set imageModelName(v) { imageModelName = v; },
  get imageApiBase() { return imageApiBase; },
  set imageApiBase(v) { imageApiBase = v; },
  get imageApiKey() { return imageApiKey; },
  set imageApiKey(v) { imageApiKey = v; },
  get attachedImages() { return attachedImages; },
  set attachedImages(v) { attachedImages = v; },
  get enableFileInput() { return enableFileInput; },
  set enableFileInput(v) { enableFileInput = v; },
  get attachedFiles() { return attachedFiles; },
  set attachedFiles(v) { attachedFiles = v; },
  get agentVersions() { return agentVersions; },
  set agentVersions(v) { agentVersions = v; },
  get agentWorkdirs() { return agentWorkdirs; },
  set agentWorkdirs(v) { agentWorkdirs = v; },
  get agentHomeDirs() { return agentHomeDirs; },
  set agentHomeDirs(v) { agentHomeDirs = v; },
  get agentSystemInfos() { return agentSystemInfos; },
  set agentSystemInfos(v) { agentSystemInfos = v; },
  get isScrolling() { return isScrolling; },
  set isScrolling(v) { isScrolling = v; },
  get isComposing() { return isComposing; },
  set isComposing(v) { isComposing = v; },
  get customModelMap() { return customModelMap; },
  set customModelMap(v) { customModelMap = v; },
};
