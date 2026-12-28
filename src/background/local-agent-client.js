import logger from '../shared/logger.js';
import { getLanguage, t, registerTranslations } from '../shared/i18n.js';
import { encodeSecret, decodeSecret } from '../shared/secret.js';
import { buildAgentScope, encodeWorkdirHeaderValue, resolveAgentSessionId } from '../shared/workdir-scope.js';
import { getInstallIdentityId } from '../shared/install-identity.js';

// 内部工具：从存储读取的 agents 数组解密 token
function _decodeAgents(agents) {
  return (agents || []).map(a => a.token ? { ...a, token: decodeSecret(a.token) } : a);
}

// 注册 agentClient 命名空间翻译
registerTranslations('zh', {
  agentClient: {
    pairingFailed: '配对失败',
    cannotConnectAgent: '无法连接到 Agent: {error}',
    agentNotPaired: 'Agent 未配对，请先在设置中完成配对',
    proxyNotConnected: '代理服务未连接，请确认代理服务已启动',
    requestTimeout: '请求超时 ({timeout}ms)',
    agentRequestFailed: 'Agent 请求失败: {error}',
    agentNotPairedShort: 'Agent 未配对',
    uploadTimeout: '文件上传超时 (60s)',
    uploadFailed: '文件上传失败: {error}',
    skillPromptFailed: '获取技能提示词失败',
  },
});
registerTranslations('en', {
  agentClient: {
    pairingFailed: 'Pairing failed',
    cannotConnectAgent: 'Cannot connect to Agent: {error}',
    agentNotPaired: 'Agent not paired, please complete pairing in settings first',
    proxyNotConnected: 'Proxy service not connected, please confirm the proxy service is running',
    requestTimeout: 'Request timeout ({timeout}ms)',
    agentRequestFailed: 'Agent request failed: {error}',
    agentNotPairedShort: 'Agent not paired',
    uploadTimeout: 'File upload timeout (60s)',
    uploadFailed: 'File upload failed: {error}',
    skillPromptFailed: 'Failed to get skill prompt',
  },
});

// background/local-agent-client.js - 代理通信客户端
// 封装与代理服务的 HTTP 和 WebSocket 通信
//
// ==================== Agent API 端点汇总 ====================
//
//   配对与会话:
//     POST   /api/pair                  - 配对认证
//     GET    /api/status                - 健康检查
//     GET    /api/status/detail         - 详细状态（配对码、工作目录）
//
//   文件系统:
//     POST   /api/fs/read               - 读取文件
//     POST   /api/fs/write              - 写入文件
//     POST   /api/fs/list               - 列出目录
//     POST   /api/fs/delete             - 删除文件/目录
//     POST   /api/fs/search_files       - 按模式搜索文件
//     POST   /api/fs/search_content     - 搜索文件内容
//     POST   /api/files/upload          - 上传文件到工作目录
//
//   浏览器:
//     POST   /api/browser/open          - 本地浏览器打开文件
//
//   命令执行:
//     POST   /api/exec                  - 执行命令（支持 wait/stop）
//     POST   /api/exec/stop             - 停止运行中的命令
//
//   交互式终端（PTY，侧边栏面板直连，不经本模块）:
//     POST   /api/terminal/sessions     - 创建终端会话
//     GET    /api/terminal/sessions     - 列出存活会话
//     DELETE /api/terminal/sessions     - 关闭会话
//     WS     /ws/terminal/{termId}      - 双向 input/resize/output/exit
//
//   MCP:
//     GET    /api/mcp/tools             - 工具列表 [?serverId=]
//     POST   /api/mcp/call              - 调用工具
//     GET    /api/mcp/servers           - Server 列表
//     POST   /api/mcp/servers           - 添加 Server
//     DELETE /api/mcp/servers           - 删除 Server
//     POST   /api/mcp/servers/connect   - 连接 Server
//     POST   /api/mcp/servers/disconnect- 断开 Server
//     PUT    /api/mcp/servers/toggle    - 启用/禁用 Server
//
//   Skill:
//     GET    /api/skill/list            - Skill 列表
//     GET    /api/skill/detail          - Skill 详情 [?name=]
//     POST   /api/skill/run             - 执行 Skill
//     POST   /api/skill/import          - 导入 Skill
//     DELETE /api/skill/delete          - 删除 Skill
//     POST   /api/skill/toggle          - 启用/禁用 Skill
//     POST   /api/skill/save-markdown   - 保存 Markdown
//     GET    /api/skill/markdown        - 获取 Markdown 内容
//     GET    /api/skill/resource        - 获取资源文件
//     POST   /api/skill/import-zip      - ZIP 导入（base64）
//     POST   /api/skill/import-url      - URL 导入
//
//   Agent Skill (Markdown):
//     GET    /api/skill/agent-prompts   - Prompt 汇总
//     GET    /api/skill/agent-prompt    - 单个 Prompt [?name=]
//
// 所有需认证的请求通过 Bearer Token（agentRequest/agentGet）发送

// ==================== 多代理端数据结构 ====================
// pairedAgents: [{ id, name, url, token, pairedAt, disabled }]
// activeAgentId: string — 当前活跃代理的 ID
// _agentReachability: Map<agentId, boolean|null> — 可达性内存缓存

/**
 * 代理服务可达性状态（按 agentId 区分）
 * null = 尚未检测，true = 可达，false = 不可达
 * 由 background/index.js 中的健康检查周期性更新
 */
const _agentReachability = new Map();

/**
 * 设置代理可达性状态
 * @param {string} agentId
 * @param {boolean|null} reachable
 */
function setAgentReachable(agentId, reachable) {
  const prev = _agentReachability.get(agentId);
  if (prev !== reachable) {
    logger.debug('[AgentClient] agentreachable toggle change:', agentId, reachable ? 'reachable' : 'unreachable');
  }
  _agentReachability.set(agentId, reachable);
}

/**
 * 查询指定代理是否可达
 * @param {string} agentId
 * @returns {boolean|null} null=未知, true=可达, false=不可达
 */
function isAgentReachable(agentId) {
  return _agentReachability.get(agentId) ?? null;
}

/**
 * 查询当前活跃代理是否可达（兼容旧接口）
 * @returns {boolean|null}
 */
function isActiveAgentReachable() {
  // 遍历所有代理，任一可达即认为可达
  for (const val of _agentReachability.values()) {
    if (val === true) return true;
  }
  return null;
}

/** 生成唯一代理 ID */
function generateAgentId() {
  return `pa_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * 从旧格式数据迁移到新格式（启动时调用一次）
 * @returns {Promise<boolean>} 是否发生了迁移
 */
async function migrateFromLegacyFormat() {
  try {
    const result = await chrome.storage.local.get(['agentUrl', 'agentToken', 'agentPlatform', 'pairedAgents']);
    // 已有新格式数据，跳过
    if (result.pairedAgents && result.pairedAgents.length > 0) {
      return false;
    }
    // 有旧格式数据，执行迁移
    if (result.agentUrl && result.agentToken) {
      const platformInfo = result.agentPlatform || {};
      const name = platformInfo.platformName
        ? `${platformInfo.platformName} ${platformInfo.arch || ''}`.trim()
        : '默认代理';
      const id = generateAgentId();
      const agents = [{
        id,
        name,
        url: result.agentUrl,
        token: encodeSecret(result.agentToken),
        pairedAt: new Date().toISOString()
      }];
      await chrome.storage.local.set({
        pairedAgents: agents,
        activeAgentId: id
      });
      await chrome.storage.local.remove(['agentUrl', 'agentToken', 'agentPlatform']);
      logger.debug('[AgentClient] from old formatmigrate agentconfiguration:', name);
      return true;
    }
  } catch (err) {
    logger.warn('[AgentClient] old format migration failed:', err.message);
  }
  return false;
}

/**
 * 获取当前活跃代理的连接配置
 * @returns {Promise<{url: string|null, token: string|null, connected: boolean, agentId: string|null}>}
 */
async function getAgentConfig() {
  const result = await chrome.storage.local.get(['pairedAgents', 'activeAgentId']);
  const agents = _decodeAgents(result.pairedAgents);
  const activeId = result.activeAgentId;

  if (!activeId || agents.length === 0) {
    return { url: null, token: null, connected: false, agentId: null };
  }

  const active = agents.find(a => a.id === activeId);
  if (!active) {
    // 活跃代理不在列表中，自动选第一个
    const first = agents[0];
    await chrome.storage.local.set({ activeAgentId: first.id });
    return { url: first.url, token: first.token, connected: true, agentId: first.id };
  }

  return {
    url: active.url,
    token: active.token,
    connected: true,
    agentId: active.id
  };
}

/**
 * 获取所有已配对代理列表
 * @returns {Promise<Array<{id, name, url, token, pairedAt}>>}
 */
async function getPairedAgents() {
  const result = await chrome.storage.local.get('pairedAgents');
  return _decodeAgents(result.pairedAgents);
}

/**
 * 获取活跃代理的完整信息
 * @returns {Promise<Object|null>}
 */
async function getActiveAgent() {
  const result = await chrome.storage.local.get(['pairedAgents', 'activeAgentId']);
  const agents = _decodeAgents(result.pairedAgents);
  if (!result.activeAgentId || agents.length === 0) return null;
  return agents.find(a => a.id === result.activeAgentId) || agents[0] || null;
}

/**
 * 切换活跃代理
 * @param {string} agentId
 * @returns {Promise<boolean>}
 */
async function switchActiveAgent(agentId) {
  const agents = await getPairedAgents();
  const target = agents.find(a => a.id === agentId);
  if (!target) {
    logger.warn('[AgentClient] switch failed,agent not found:', agentId);
    return false;
  }
  await chrome.storage.local.set({ activeAgentId: agentId });

  _agentReachability.delete(agentId);

  // 通知 side panel 代理已切换
  chrome.runtime.sendMessage({
    type: 'AGENT_CONNECTION_CHANGED',
    connected: true,
    agentId: agentId
  }).catch(() => {});

  logger.debug('[AgentClient] switched to agent:', agentId);
  return true;
}

/**
 * 检查 Agent 是否已配对（有任意已配对代理即可）
 */
async function isAgentPaired() {
  const agents = await getPairedAgents();
  return agents.length > 0;
}

/**
 * 发起配对请求，成功后加入列表并设为活跃
 * @param {string} agentUrl
 * @param {string} pairCode
 * @param {string} [customName] - 自定义名称，不传则自动从 /api/status 获取
 */
async function pairWithAgent(agentUrl, pairCode, customName) {
  try {
    const extensionId = chrome.runtime.id;
    const response = await fetch(`${agentUrl}/api/pair`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept-Language': getLanguage()
      },
      body: JSON.stringify({ code: pairCode, extensionId })
    });
    const data = await response.json();
    if (data.success && data.token) {
      let name = customName;
      if (!name) {
        try {
          const [statusResp, detailResp] = await Promise.all([
            fetch(`${agentUrl}/api/status`, { cache: 'no-cache', headers: { 'Accept-Language': getLanguage() } }),
            fetch(`${agentUrl}/api/status/detail`, {
              cache: 'no-cache',
              headers: { 'Authorization': `Bearer ${data.token}`, 'Accept-Language': getLanguage() }
            })
          ]);
          
          const statusData = statusResp.ok ? await statusResp.json() : {};
          const detailData = detailResp.ok ? await detailResp.json() : {};
          
          const parts = [];
          if (detailData.platformName) parts.push(detailData.platformName);
          else if (statusData.platformName) parts.push(statusData.platformName);
          if (detailData.arch) parts.push(detailData.arch);
          else if (statusData.arch) parts.push(statusData.arch);
          name = parts.length > 0 ? parts.join(' ') : new URL(agentUrl).hostname;
        } catch {
          name = new URL(agentUrl).hostname;
        }
        if (!name) name = '未命名代理';
      }

      const id = generateAgentId();
      const newAgent = { id, name, url: agentUrl, token: data.token, pairedAt: new Date().toISOString() };

      // 追加到列表并设为活跃（存储时混淆 token）
      const result = await chrome.storage.local.get('pairedAgents');
      const agents = result.pairedAgents || [];
      agents.push({ ...newAgent, token: encodeSecret(newAgent.token) });
      await chrome.storage.local.set({ pairedAgents: agents, activeAgentId: id });

      logger.debug('[AgentClient] pairing successful:', name);
      return { success: true, token: data.token, agentId: id, name };
    }
    return { success: false, error: data.error || t('agentClient.pairingFailed') };
  } catch (err) {
    return { success: false, error: t('agentClient.cannotConnectAgent', { error: err.message }) };
  }
}

/**
 * 断开指定代理的配对
 * @param {string} agentId
 */
async function unpairAgent(agentId) {
  const result = await chrome.storage.local.get(['pairedAgents', 'activeAgentId']);
  let agents = result.pairedAgents || [];
  agents = agents.filter(a => a.id !== agentId);

  // 如果删除的是活跃代理，自动切换到第一个
  if (result.activeAgentId === agentId) {
    const newActiveId = agents.length > 0 ? agents[0].id : null;
    await chrome.storage.local.set({
      pairedAgents: agents,
      activeAgentId: newActiveId
    });
  } else {
    await chrome.storage.local.set({ pairedAgents: agents });
  }

  // 清理可达性缓存
  _agentReachability.delete(agentId);
  logger.debug('[AgentClient] disconnected agent:', agentId);
}

/**
 * 更新代理名称
 * @param {string} agentId
 * @param {string} name
 */
async function updateAgentName(agentId, name) {
  const agents = await getPairedAgents();
  const idx = agents.findIndex(a => a.id === agentId);
  if (idx === -1) return false;
  agents[idx].name = name;
  await chrome.storage.local.set({ pairedAgents: agents });
  return true;
}

/**
 * 切换代理的停用状态
 * @param {string} agentId
 * @param {boolean} disabled
 */
async function toggleAgentDisabled(agentId, disabled) {
  const agents = await getPairedAgents();
  const idx = agents.findIndex(a => a.id === agentId);
  if (idx === -1) return false;
  agents[idx].disabled = !!disabled;
  await chrome.storage.local.set({ pairedAgents: agents });

  // 停用的代理清除可达性缓存
  if (disabled) {
    _agentReachability.delete(agentId);
  }

  logger.debug(`[AgentClient] agent ${agents[idx].name} ${disabled ? 'disable' : 'enable'}`);
  return true;
}

/**
 * 请求作用域：会话 + 该会话的有效工作目录（执行期冻结值优先）
 * 支持传 sessionId 字符串或已解析好的 { sessionId, workdir }；
 * 不传则请求不带会话头（MCP/RAG/Skill 等管理类接口无需会话语义）。
 * @param {string|{sessionId: string, workdir?: string}|null} scope
 * @returns {Promise<{sessionId: string, workdir: string|null}|null>}
 */
async function resolveRequestScope(scope) {
  if (!scope) return null;
  if (typeof scope === 'string') {
    try {
      return await buildAgentScope(scope);
    } catch (err) {
      logger.debug('[AgentClient] build session scope failed:', err?.message || err);
      return { sessionId: scope, workdir: null };
    }
  }
  return scope.sessionId ? scope : null;
}

/**
 * 发送带认证的 HTTP 请求到 Agent
 * @param {string} path
 * @param {Object} [body]
 * @param {string} [method='POST']
 * @param {number} [timeoutMs=60000] - 请求超时时间（毫秒）
 * @param {string|{sessionId: string, workdir?: string}|null} [scope] - 会话作用域（会话级目录隔离）
 */
async function agentRequest(path, body = {}, method = 'POST', timeoutMs = 60000, scope = null) {
  const config = await getAgentConfig();
  if (!config.connected) {
    return { success: false, error: t('agentClient.agentNotPaired') };
  }

  // 代理服务已知不可达时，直接返回错误，避免阻塞等待超时
  if (config.agentId && _agentReachability.get(config.agentId) === false) {
    return { success: false, error: t('agentClient.proxyNotConnected') };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const requestScope = await resolveRequestScope(scope);
    const headers = {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${config.token}`,
      'Accept-Language': getLanguage(),
      // 安装身份：代理端据此把开放 API 密钥/外部任务绑定到「这台插件」，
      // 而不是绑定到全体安装共享的扩展 ID（见 shared/install-identity.js）
      'X-AIH-Identity': await getInstallIdentityId()
    };
    // 会话头：代理端据此选择该会话的有效 workdir 做路径校验；
    // X-AIH-Workdir 只是执行期冻结值的声明，代理端只在与注册值一致时采纳
    if (requestScope?.sessionId) {
      // 浮层临时会话继承来源会话：代理端目录注册表按来源会话 id 存绑定
      headers['X-AIH-Session-Id'] = resolveAgentSessionId(requestScope.sessionId);
      // 必须 URL 编码：非 ASCII 路径直接进 header 会在 Headers.set 抛 TypeError，
      // 被下面的 catch 吞成「请求失败」，该会话所有 agent 读写全挂
      const encodedWorkdir = encodeWorkdirHeaderValue(requestScope.workdir);
      if (encodedWorkdir) headers['X-AIH-Workdir'] = encodedWorkdir;
    }

    const fetchOptions = {
      method,
      headers,
      signal: controller.signal
    };

    // GET/DELETE 请求不需要 body
    if (method !== 'GET' && method !== 'HEAD') {
      fetchOptions.body = JSON.stringify(body);
    }

    const response = await fetch(`${config.url}${path}`, fetchOptions);
    clearTimeout(timeoutId);
    const data = await response.json();
    // 附加 HTTP 状态码（而非 status，避免与 Agent 返回 body 中的 status 字段冲突），
    // 供调用方区分「404 文件不存在」与「Agent 离线/网络错误」
    if (data && typeof data === 'object') data.httpStatus = response.status;
    return data;
  } catch (err) {
    clearTimeout(timeoutId);
    if (err.name === 'AbortError') {
      return { success: false, error: t('agentClient.requestTimeout', { timeout: timeoutMs }) };
    }
    return { success: false, error: t('agentClient.agentRequestFailed', { error: err.message }) };
  }
}

/**
 * 发送带认证的 GET 请求
 * @param {string} path
 * @param {number} [timeoutMs=30000] - 请求超时时间（毫秒）
 * @param {string|{sessionId: string, workdir?: string}|null} [scope] - 会话作用域（项目级资产等按会话目录解析的接口需要）
 */
async function agentGet(path, timeoutMs = 30000, scope = null) {
  const config = await getAgentConfig();
  if (!config.connected) {
    return { success: false, error: t('agentClient.agentNotPairedShort') };
  }

  // 代理服务已知不可达时，直接返回错误，避免阻塞等待超时
  if (config.agentId && _agentReachability.get(config.agentId) === false) {
    return { success: false, error: t('agentClient.proxyNotConnected') };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const requestScope = await resolveRequestScope(scope);
    const headers = {
      'Authorization': `Bearer ${config.token}`,
      'Accept-Language': getLanguage(),
      'X-AIH-Identity': await getInstallIdentityId()
    };
    // 会话头：代理端据此解析该会话的有效工作目录（项目级资产必须按会话目录读写）
    if (requestScope?.sessionId) {
      headers['X-AIH-Session-Id'] = resolveAgentSessionId(requestScope.sessionId);
      const encodedWorkdir = encodeWorkdirHeaderValue(requestScope.workdir);
      if (encodedWorkdir) headers['X-AIH-Workdir'] = encodedWorkdir;
    }

    const response = await fetch(`${config.url}${path}`, {
      method: 'GET',
      headers,
      signal: controller.signal
    });
    clearTimeout(timeoutId);
    const data = await response.json();
    // 与 agentRequest 一致：附带 HTTP 状态码，供调用方区分 404（旧版代理不支持）与网络错误
    if (data && typeof data === 'object') data.httpStatus = response.status;
    return data;
  } catch (err) {
    clearTimeout(timeoutId);
    if (err.name === 'AbortError') {
      return { success: false, error: t('agentClient.requestTimeout', { timeout: timeoutMs }) };
    }
    return { success: false, error: t('agentClient.agentRequestFailed', { error: err.message }) };
  }
}

async function readFile(filePath, scope = null) {
  return agentRequest('/api/fs/read', { path: filePath }, 'POST', 60000, scope);
}

/**
 * 检查文件是否存在（调用 Agent /api/fs/stat）
 * 通过 agentRequest 附加的 httpStatus 区分「404 文件不存在」与「Agent 离线/网络错误」
 * @param {string} filePath - 文件绝对路径
 * @returns {Promise<{success: boolean, exists?: boolean, info?: object}>}
 */
async function statFile(filePath, scope = null) {
  const result = await agentRequest('/api/fs/stat', { path: filePath }, 'POST', 60000, scope);
  if (result.success) {
    return { success: true, exists: true, info: result.info };
  }
  // HTTP 404 → 文件确实不存在
  if (result.httpStatus === 404) {
    return { success: true, exists: false };
  }
  // 其他失败 → Agent 离线/网络错误，无法确认（安全策略：假设存在）
  return { success: false };
}

async function writeFile(filePath, content, scope = null) {
  return agentRequest('/api/fs/write', { path: filePath, content }, 'POST', 60000, scope);
}

/**
 * 在本地浏览器中打开文件
 * @param {string} filePath - 文件的绝对路径
 * @returns {Promise<{success: boolean, path?: string, error?: string}>}
 */
async function openBrowser(filePath, scope = null) {
  return agentRequest('/api/browser/open', { path: filePath }, 'POST', 60000, scope);
}

async function listDir(dirPath, scope = null) {
  return agentRequest('/api/fs/list', { path: dirPath }, 'POST', 60000, scope);
}

async function deleteFile(filePath, scope = null) {
  return agentRequest('/api/fs/delete', { path: filePath }, 'POST', 60000, scope);
}

/**
 * 下载文件或目录（目录自动打包为 zip，返回 base64 内容）
 * @param {string} filePath - 文件或目录路径
 * @returns {Promise<{success: boolean, type?: string, name?: string, size?: number, content?: string, mimeType?: string, error?: string}>}
 */
async function downloadFile(filePath, scope = null) {
  return agentRequest('/api/fs/download', { path: filePath }, 'POST', 120000, scope);
}

/**
 * 按文件名模式搜索文件
 */
async function searchFiles(rootPath, pattern = '*', recursive = true, maxResults = 200, scope = null, excludeGlobs = []) {
  return agentRequest('/api/fs/search_files', { path: rootPath, pattern, recursive, maxResults, excludeGlobs }, 'POST', 60000, scope);
}

/**
 * 搜索文件内容
 */
async function searchContent(rootPath, pattern, filePattern = null, caseSensitive = false, recursive = true, maxResults = 100, contextLines = 0, scope = null, excludeGlobs = []) {
  return agentRequest('/api/fs/search_content', { path: rootPath, pattern, filePattern, caseSensitive, recursive, maxResults, contextLines, excludeGlobs }, 'POST', 60000, scope);
}

/**
 * 异步初始化命令执行（流式模式）
 * @param {string} command
 * @param {string} [cwd]
 * @param {boolean} [force=false] - 强制执行（跳过安全检查）
 * @param {number} [timeoutMs=null] - 受管模式协商信号：传给 Agent 作为进程超时权威预算；
 *   不传（null）则老 Agent 保持旧语义
 */
async function execCommand(command, cwd, force = false, timeoutMs = null, scope = null) {
  const body = { command, cwd, force };
  if (Number(timeoutMs) > 0) body.timeoutMs = Math.round(Number(timeoutMs));
  return agentRequest('/api/exec', body, 'POST', 60000, scope);
}

/**
 * 同步执行命令并等待结果（用于扩展端获取完整输出）
 * @param {string} command
 * @param {string} [cwd]
 * @param {boolean} [force=false]
 * @param {number} [timeoutMs=600000] - 受管模式基线预算：必须透传给 Agent，否则它会按默认 commandTimeout 跑，
 *   插件端 HTTP 先超时后进程无人终止（孤儿进程 + 输出丢失）
 * @param {object} [scope]
 * @param {number} [requestTimeoutMs] - HTTP 等待上限（应大于 Agent 端可能的延长上限），缺省用 timeoutMs
 * @returns {Promise<Object>} { success, exitCode, stdout, stderr, execId, killed, error? }
 */
async function execCommandWait(command, cwd, force = false, timeoutMs = 600000, scope = null, requestTimeoutMs = null) {
  const body = { command, cwd, wait: true, force };
  if (Number(timeoutMs) > 0) body.timeoutMs = Math.round(Number(timeoutMs));
  const httpTimeout = Number(requestTimeoutMs) > 0 ? Math.round(Number(requestTimeoutMs)) : timeoutMs;
  return agentRequest('/api/exec', body, 'POST', httpTimeout, scope);
}

/**
 * 停止命令执行
 */
async function stopCommand(execId, scope = null) {
  return agentRequest('/api/exec/stop', { execId }, 'POST', 60000, scope);
}

/**
 * 显式声明 daemon 化：豁免 Agent 端超时（挂起型命令）
 */
async function detachCommand(execId, scope = null) {
  return agentRequest('/api/exec/detach', { execId }, 'POST', 60000, scope);
}

/**
 * 获取 Agent 详细状态（需认证）
 */
async function getAgentStatus() {
  const config = await getAgentConfig();
  if (!config.connected) {
    return { success: false, error: t('agentClient.agentNotPairedShort') };
  }
  try {
    const response = await fetch(`${config.url}/api/status`, { cache: 'no-cache', headers: { 'Accept-Language': getLanguage() } });
    return await response.json();
  } catch (err) {
    return { success: false, error: t('agentClient.cannotConnectAgent', { error: err.message }) };
  }
}

/**
 * 获取 Agent 详细信息（含配对码和工作目录，需认证）
 */
async function getAgentDetail() {
  return agentGet('/api/status/detail');
}

/**
 * 创建 WebSocket 连接，用于接收命令执行的实时输出
 * Token 通过 getAgentConfig 获取，不再从 URL 传入
 * 注意：空闲超时由调用方（tool-executor.js）的 Promise 超时统一管理，
 * 此处不再设置 WebSocket 层空闲超时，避免双重超时冲突导致连接被意外关闭。
 * @param {string} wsUrl - WebSocket 连接地址
 * @param {Function} onMessage - 消息回调
 * @param {Function} onClose - 关闭回调
 * @param {Function} onError - 错误回调
 * @param {number} [_idleTimeoutMs] - 已废弃，由调用方统一管理超时
 */
async function createExecWebSocket(wsUrl, onMessage, onClose, onError, _idleTimeoutMs) {
  const config = await getAgentConfig();
  if (!config.connected) {
    if (onError) onError(new Error(t('agentClient.agentNotPairedShort')));
    return null;
  }

  if (config.agentId && _agentReachability.get(config.agentId) === false) {
    if (onError) onError(new Error(t('agentClient.proxyNotConnected')));
    return null;
  }

  // 从用户配置的 agentUrl 中提取主机和端口，用于替换 wsUrl 中的本地地址
  // 这样可以支持连接远程 Agent（如果用户配置了远程地址）
  let normalizedWsUrl = wsUrl;
  if (config.url) {
    try {
      const configUrl = new URL(config.url);
      // 匹配本地地址：0.0.0.0、127.0.0.1、localhost
      const localhostPattern = /^ws[s]?:\/\/(0\.0\.0\.0|127\.0\.0\.1|localhost):/;
      if (localhostPattern.test(wsUrl)) {
        const wsProtocol = configUrl.protocol === 'https:' ? 'wss:' : 'ws:';
        normalizedWsUrl = wsUrl.replace(localhostPattern, `${wsProtocol}//${configUrl.hostname}:`);
      }
    } catch {
      // fallback: 尝试简单替换
      normalizedWsUrl = wsUrl.replace('0.0.0.0', '127.0.0.1');
    }
  }
  const separator = normalizedWsUrl.includes('?') ? '&' : '?';
  const authenticatedUrl = `${normalizedWsUrl}${separator}token=${encodeURIComponent(config.token)}`;

  return new Promise((resolve, reject) => {
    const ws = new WebSocket(authenticatedUrl);
    let settled = false;

    ws.onopen = () => {
      if (settled) return;
      settled = true;
      logger.debug('[AgentClient] WebSocket connected:', normalizedWsUrl, '(with token)');
      resolve(ws);
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (onMessage) onMessage(data);
      } catch {
        if (onMessage) onMessage({ type: 'raw', data: event.data });
      }
    };

    ws.onclose = () => {
      logger.debug('[AgentClient] WebSocket closed');
      if (onClose) onClose();
    };

    ws.onerror = (event) => {
      if (settled) return;
      settled = true;
      const error = event instanceof Error ? event : new Error('WebSocket 连接失败');
      logger.error('[AgentClient] WebSocket error:', error.message || event);
      if (onError) onError(error);
      reject(error);
    };
  });
}

// ========== MCP 相关 API ==========

/**
 * 获取所有 MCP 工具列表
 * @param {string} [serverId] - 可选，只获取指定 Server 的工具
 */
async function getMcpTools(serverId) {
  const path = serverId ? `/api/mcp/tools?serverId=${encodeURIComponent(serverId)}` : '/api/mcp/tools';
  return agentGet(path);
}

/**
 * 调用 MCP 工具
 */
async function callMcpTool(serverId, toolName, args) {
  return agentRequest('/api/mcp/call', { serverId, toolName, args });
}

/**
 * 获取所有 MCP Server 配置及状态
 */
async function getMcpServers() {
  return agentGet('/api/mcp/servers');
}

/**
 * 添加 MCP Server
 */
async function addMcpServer(serverConfig) {
  return agentRequest('/api/mcp/servers', serverConfig);
}

/**
 * 删除 MCP Server
 */
async function removeMcpServer(serverId) {
  return agentRequest('/api/mcp/servers', { id: serverId }, 'DELETE');
}

/**
 * 连接 MCP Server
 */
async function connectMcpServer(serverId) {
  return agentRequest('/api/mcp/servers/connect', { id: serverId });
}

/**
 * 断开 MCP Server
 */
async function disconnectMcpServer(serverId) {
  return agentRequest('/api/mcp/servers/disconnect', { id: serverId });
}

/**
 * 切换 MCP Server 启用状态
 */
async function toggleMcpServer(serverId, enabled) {
  return agentRequest('/api/mcp/servers/toggle', { id: serverId, enabled }, 'PUT');
}

// ========== RAG 知识库相关 API ==========

/**
 * 获取所有知识库列表（含 documentCount/chunkCount 统计）
 */
async function ragListCollections() {
  return agentGet('/api/rag/collections');
}

/**
 * 检索知识库（collectionIds 为空时搜索全部）
 * 首次调用可能触发 embedding 模型加载，超时放宽到 3 分钟
 * @param {{query: string, collectionIds?: string[], topK?: number, threshold?: number}} params
 */
async function ragSearch(params) {
  return agentRequest('/api/rag/search', params, 'POST', 180000);
}

/**
 * 导入内容到知识库（解析 + 分块 + 向量化，耗时较长）
 * @param {string} collectionId
 * @param {object} params - 按 type 区分：text→{content,name}，file→{path}，url→{url}；通用 {metadata, chunkConfig}
 */
async function ragIngest(collectionId, params, scope = null) {
  // scope 必须带：ingestFile 的沙箱校验按「本会话有效目录」放行，
  // 不带会话头时一律回落全局目录，会话目录内的文件会被判成越界
  return agentRequest(`/api/rag/collections/${encodeURIComponent(collectionId)}/ingest`, params, 'POST', 600000, scope);
}

// ========== Skill 相关 API ==========

/**
 * 获取 Skill 列表
 */
async function getSkillList() {
  return agentGet('/api/skill/list');
}

/**
 * 获取单个 Skill 详情
 */
async function getSkillDetail(name) {
  return agentGet(`/api/skill/detail?name=${encodeURIComponent(name)}`);
}

/**
 * 执行 Skill
 */
async function runSkill(name, params, scope = null) {
  // 技能步骤里的 agent_file / agent_exec / agent_search 走同一套沙箱，
  // 不带会话头时相对路径会按全局目录解析 → 读错文件或 403（会话级目录的核心诉求）
  return agentRequest('/api/skill/run', { name, params }, 'POST', 60000, scope);
}

/**
 * 导入 Skill
 */
async function importSkill(skillDef) {
  return agentRequest('/api/skill/import', skillDef);
}

/**
 * 删除 Skill
 */
async function deleteSkill(name) {
  return agentRequest('/api/skill/delete', { name }, 'DELETE');
}

/**
 * 切换 Skill 启用/停用状态
 */
async function toggleSkill(name) {
  return agentRequest('/api/skill/toggle', { name });
}

// ========== Agent Skill (Markdown) API ==========

// 技能列表缓存（含类型），用于过滤 Workflow 技能避免无效 API 调用
let skillsCache = null;       // { agentNames: Set<string>, workflowNames: Set<string>, loadedAt: number }
let skillsCachePromise = null;

/**
 * 清空技能缓存（切换代理时调用，避免返回旧代理的技能列表）
 */
function clearSkillsCache() {
  skillsCache = null;
  skillsCachePromise = null;
}

/**
 * 技能类型集合（带缓存，60 秒有效）：agent / workflow 两类
 * @returns {Promise<{agentNames: Set<string>, workflowNames: Set<string>}|null>}
 */
async function loadSkillTypeSets() {
  const now = Date.now();
  if (skillsCache && (now - skillsCache.loadedAt) < 60000) {
    return skillsCache;
  }

  // 防止并发重复请求
  if (skillsCachePromise) {
    await skillsCachePromise;
    return skillsCache;
  }

  skillsCachePromise = (async () => {
    try {
      const result = await agentGet('/api/skill/list');
      const skills = result?.success ? (result.skills || []) : [];
      skillsCache = {
        agentNames: new Set(skills.filter(s => s.type === 'agent').map(s => s.name)),
        workflowNames: new Set(skills.filter(s => s.type === 'workflow').map(s => s.name)),
        loadedAt: Date.now(),
      };
    } catch {
      // 获取失败时不缓存，下次重试
    } finally {
      skillsCachePromise = null;
    }
  })();

  await skillsCachePromise;
  return skillsCache;
}

/**
 * 获取 Agent Skill 的 Prompt 汇总（用于 System Prompt 注入）
 */
async function getAgentSkillPrompts() {
  return agentGet('/api/skill/agent-prompts');
}

/**
 * 获取指定技能名称的 Agent Skill Prompt 汇总（按名称过滤）
 * 自动过滤掉 Workflow 技能，仅对 Agent 类型的技能发起请求
 * @param {string[]} skillNames - 技能名称列表
 * @param {string|null} [sessionId] - 目标会话（决定项目级技能的查找目录）
 * @returns {Promise<{success: boolean, prompts: string, error?: string}>}
 */
async function getAgentSkillPromptsFiltered(skillNames, sessionId = null) {
  if (!skillNames || skillNames.length === 0) {
    return { success: true, prompts: '' };
  }
  try {
    // 只剔除明确是 Workflow 的技能。不能反过来按全局 Agent 名单做白名单：
    // 项目技能不在全局 /api/skill/list 里，白名单会把它们整批过滤掉。
    const cache = await loadSkillTypeSets();
    const workflowNames = cache?.workflowNames || new Set();
    const filteredNames = skillNames.filter(name => !workflowNames.has(name));
    if (filteredNames.length === 0) {
      return { success: true, prompts: '' };
    }
    const results = await Promise.all(
      filteredNames.map(name => getAgentSkillPrompt(name, sessionId).catch(() => null))
    );
    const prompts = results
      .filter(r => r && r.success && r.prompt)
      .map(r => r.prompt)
      .join('\n\n');
    return { success: true, prompts };
  } catch {
    return { success: false, prompts: '', error: t('agentClient.skillPromptFailed') };
  }
}

/**
 * 按需加载单个 Agent Skill 的完整内容（带会话作用域：项目技能优先）
 * @param {string} name
 * @param {string|null} [sessionId] - 目标会话（决定项目级技能的查找目录）
 */
async function getAgentSkillPrompt(name, sessionId = null) {
  return agentGet(`/api/skill/agent-prompt?name=${encodeURIComponent(name)}`, 30000, sessionId);
}

// ========== 项目级资产（.ai-helper） ==========

/**
 * 项目上下文（指令 / 规则 / 命令 / 技能索引 + 注入文本）
 * @param {string|null} sessionId
 */
async function getProjectContext(sessionId = null) {
  return agentGet('/api/project/context', 20000, sessionId);
}

/**
 * 新建资产模板
 * @param {'instructions'|'rule'|'command'|'skill'} kind
 * @param {string} slug
 * @param {string|null} sessionId
 */
async function getProjectTemplate(kind, slug, sessionId = null) {
  return agentGet(
    `/api/project/template?kind=${encodeURIComponent(kind)}&slug=${encodeURIComponent(slug || '')}`,
    20000,
    sessionId
  );
}

/**
 * 初始化项目模板目录
 * @param {string|null} sessionId
 */
async function initProject(sessionId = null) {
  return agentRequest('/api/project/init', {}, 'POST', 30000, sessionId);
}

/**
 * 保存项目资产
 * @param {{kind: string, id?: string, slug?: string, markdown: string}} payload
 * @param {string|null} sessionId
 */
async function saveProjectAsset(payload, sessionId = null) {
  return agentRequest('/api/project/asset', payload, 'POST', 30000, sessionId);
}

/**
 * 复制项目资产（技能会连同目录下的脚本/资源一起复制）
 * @param {{kind: string, fromSlug: string, toSlug: string, markdown: string}} payload
 * @param {string|null} sessionId
 */
async function duplicateProjectAsset(payload, sessionId = null) {
  return agentRequest('/api/project/asset/duplicate', payload, 'POST', 30000, sessionId);
}

/**
 * 删除项目资产
 * @param {string} id
 * @param {string|null} sessionId
 */
async function deleteProjectAsset(id, sessionId = null) {
  return agentRequest(`/api/project/asset?id=${encodeURIComponent(id)}`, {}, 'DELETE', 30000, sessionId);
}

/**
 * 启用 / 停用项目资产
 * @param {string} id
 * @param {boolean} enabled
 * @param {string|null} sessionId
 */
async function toggleProjectAsset(id, enabled, sessionId = null) {
  return agentRequest('/api/project/asset/toggle', { id, enabled }, 'POST', 30000, sessionId);
}

/**
 * 项目级提交信息生成规则（.ai-helper/commit-message.md）
 * @param {string|null} sessionId
 */
async function getProjectCommitPrompt(sessionId = null) {
  return agentGet('/api/project/commit-prompt', 20000, sessionId);
}

/**
 * 保存项目级提交信息生成规则
 * @param {string} content
 * @param {string|null} sessionId
 */
async function saveProjectCommitPrompt(content, sessionId = null) {
  return agentRequest('/api/project/commit-prompt', { content }, 'POST', 30000, sessionId);
}

/**
 * 清除项目级提交信息生成规则（恢复为跟随全局）
 * @param {string|null} sessionId
 */
async function clearProjectCommitPrompt(sessionId = null) {
  return agentRequest('/api/project/commit-prompt', {}, 'DELETE', 30000, sessionId);
}

/**
 * 清空代理端项目资产缓存（手动改文件后刷新）
 * @param {string|null} sessionId
 */
async function reloadProjectAssets(sessionId = null) {
  return agentRequest('/api/project/reload', {}, 'POST', 20000, sessionId);
}

/**
 * 把全局技能复制为项目技能
 * @param {string} name
 * @param {string|null} sessionId
 */
async function copyGlobalSkillToProject(name, sessionId = null) {
  return agentRequest('/api/project/skill/copy-from-global', { name }, 'POST', 30000, sessionId);
}

/**
 * 从本地 Zip 包导入项目技能（包内需含 SKILL.md）
 * @param {string} zipBase64 - base64 编码的 zip 文件内容
 * @param {string|null} [sessionId] - 目标会话（决定项目目录）
 */
async function importProjectSkillFromZip(zipBase64, sessionId = null) {
  return agentRequest('/api/project/skill/import-zip', { zipData: zipBase64 }, 'POST', 60000, sessionId);
}

/**
 * 保存 Agent Skill Markdown
 */
async function saveMarkdownSkill(name, markdown, description, version) {
  return agentRequest('/api/skill/save-markdown', { name, markdown, description, version });
}

/**
 * 获取 Agent Skill 的 SKILL.md 内容
 */
async function getMarkdownSkill(name) {
  return agentGet(`/api/skill/markdown?name=${encodeURIComponent(name)}`);
}

/**
 * 获取 Skill 资源文件内容
 */
async function getSkillResource(name, resource) {
  return agentGet(`/api/skill/resource?name=${encodeURIComponent(name)}&resource=${encodeURIComponent(resource)}`);
}

/**
 * 从 Zip 导入 Agent Skill
 * @param {string} zipBase64 - base64 编码的 zip 文件内容
 * @param {string} [skillName] - 可选，指定 skill 名称
 */
async function importSkillFromZip(zipBase64, skillName) {
  return agentRequest('/api/skill/import-zip', { zipData: zipBase64, name: skillName });
}

/**
 * 从 URL 导入 Agent Skill
 * @param {string} url - Skill zip 包的下载 URL
 */
async function importSkillFromUrl(url) {
  return agentRequest('/api/skill/import-url', { url });
}

// ========== Agent 管理 API ==========

/**
 * 重启代理服务
 * @returns {Promise<{success: boolean, message?: string, error?: string}>}
 */
async function restartAgent() {
  try {
    return await agentRequest('/api/agent/restart', {}, 'POST', 10000);
  } catch (err) {
    return { success: false, error: err.message };
  }
}

/**
 * 更新并重启代理服务
 * @param {string} target - 兼容版本区间（形如 ~2.7.10），由插件自身版本计算
 * @returns {Promise<{success: boolean, upToDate?: boolean, version?: string, message?: string, error?: string}>}
 */
async function updateAgent(target) {
  try {
    return await agentRequest('/api/agent/update', { target }, 'POST', 120000);
  } catch (err) {
    return { success: false, error: err.message };
  }
}

/**
 * 检测兼容区间内是否有可升级的代理版本（只读）
 * 老版本代理没有该路由，会返回 404；调用方据此静默隐藏更新角标
 * @param {string} target - 兼容版本区间（形如 ~2.7.10）
 */
async function checkAgentUpdate(target) {
  try {
    return await agentRequest(`/api/agent/update/check?target=${encodeURIComponent(target)}`, null, 'GET', 20000);
  } catch (err) {
    return { success: false, error: err.message };
  }
}

/**
 * 停止代理服务
 * @returns {Promise<{success: boolean, message?: string, error?: string}>}
 */
async function stopAgent() {
  try {
    return await agentRequest('/api/shutdown', {}, 'POST', 10000);
  } catch (err) {
    return { success: false, error: err.message };
  }
}

// ========== 审计日志 API ==========

/**
 * 查询审计日志（最近7天，最多500条）
 * @param {Object} options - { category?, limit? }
 */
async function queryAuditLogs(options = {}) {
  return agentRequest('/api/logs/query', {
    category: options.category || null,
    limit: Math.min(options.limit || 200, 500)
  });
}

// ========== 回收站 API ==========

/**
 * 获取回收站列表
 */
async function getTrashList() {
  return agentGet('/api/trash/list');
}

/**
 * 恢复回收站条目
 */
async function restoreTrash(trashId) {
  return agentRequest('/api/trash/restore', { trashId });
}

/**
 * 判断代理是否运行在本地（同一台机器）
 * 通过代理 URL 是否是 localhost 或 127.0.0.1 来判断
 * @returns {Promise<boolean>}
 */
async function isLocalAgent() {
  const config = await getAgentConfig();
  if (!config.url) return false;
  try {
    const hostname = new URL(config.url).hostname;
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
  } catch {
    return false;
  }
}

export {
  migrateFromLegacyFormat,
  generateAgentId,
  setAgentReachable,
  isAgentReachable,
  isActiveAgentReachable,
  getAgentConfig,
  getPairedAgents,
  getActiveAgent,
  switchActiveAgent,
  isAgentPaired,
  pairWithAgent,
  unpairAgent,
  updateAgentName,
  toggleAgentDisabled,
  isLocalAgent,
  agentRequest,
  agentGet,
  readFile,
  statFile,
  writeFile,
  openBrowser,
  listDir,
  deleteFile,
  downloadFile,
  searchFiles,
  searchContent,
  execCommand,
  execCommandWait,
  stopCommand,
  detachCommand,
  getAgentStatus,
  getAgentDetail,
  createExecWebSocket,
  // MCP 相关
  getMcpTools,
  callMcpTool,
  getMcpServers,
  addMcpServer,
  removeMcpServer,
  connectMcpServer,
  disconnectMcpServer,
  toggleMcpServer,
  // RAG 知识库相关
  ragListCollections,
  ragSearch,
  ragIngest,
  // Skill 相关
  getSkillList,
  getSkillDetail,
  runSkill,
  importSkill,
  deleteSkill,
  toggleSkill,
  // Agent Skill (Markdown) API
  clearSkillsCache,
  getAgentSkillPrompts,
  getAgentSkillPromptsFiltered,
  getAgentSkillPrompt,
  saveMarkdownSkill,
  getMarkdownSkill,
  getSkillResource,
  importSkillFromZip,
  importSkillFromUrl,
  // 项目级资产（.ai-helper）
  getProjectContext,
  getProjectTemplate,
  initProject,
  saveProjectAsset,
  duplicateProjectAsset,
  deleteProjectAsset,
  toggleProjectAsset,
  reloadProjectAssets,
  copyGlobalSkillToProject,
  importProjectSkillFromZip,
  getProjectCommitPrompt,
  saveProjectCommitPrompt,
  clearProjectCommitPrompt,
  // Agent 管理
  restartAgent,
  updateAgent,
  checkAgentUpdate,
  stopAgent,
  // 审计日志
  queryAuditLogs,
  // 回收站
  getTrashList,
  restoreTrash
};
