// background/tool-executor.js - 工具定义与执行
import { BUILTIN_TOOLS, TOOL_EXECUTION_MAP, RAW_TOOLS, PARALLELIZABLE_TOOLS, PARALLELIZABLE_ACTION_MAP, CONFIRMATION_REQUIRED_TOOLS, INTERACTION_PANEL_POLL_MS, PRESELECT_MIN_TOOL_COUNT } from './constants.js';
import { PLAN_TASK_DONE_CRITERIA_ITEM } from './tools/ai-tools.js';
import { getStoredConfig } from './config.js';
import { searchActiveSessionsMessages, getArchivedSessionsMessages, getActiveSessionId, saveUiPrototype, getUiPrototype, getSession } from '../storage/db.js';
import * as AgentClient from './local-agent-client.js';
import { sendAgentStream, sendAgentStreamDone } from './stream-controller.js';
import { decodeSecret } from '../shared/secret.js';
import { estimateTokens } from '../shared/token-counter.js';
import { recordTokenUsage } from './token-recorder.js';
import { finalizeModelBody } from '../shared/model-profiles.js';
import { callChatCompletion, readStreamEnabledFromStorage, readAssistantText } from '../shared/chat-client.js';
import { detectImageMimeFromBase64 } from '../shared/image-signature.js';
import { executeDispatchSubAgent } from './agent-dispatcher.js';
import { triggerScreenshotDownload } from './tool-screenshot.js';
import { tryParseToolArgs, getActiveUserTab } from './tool-helpers.js';
import { appendAuditLog, recordToolStats } from './activity-store.js';
import { decideNetworkAccess } from '../shared/network-scope.js';
import { clampTimeoutMs, TOOL_TIMEOUT_BOUNDS } from '../shared/tool-timeout.js';
import { getEffectiveWorkdir, getAgentDefaultWorkdir, resolveScopeCwd } from '../shared/workdir-scope.js';
import { executeAgentMemory } from './tool-memory.js';
import { executeDebugPage } from './tool-debugger.js';
import { executeWebSearch } from './tool-web-search.js';
import { normalizeWebSearchConfig, isWebSearchConfigured } from '../shared/web-search-config.js';
import { isExtensionPageUrl } from '../shared/utils.js';
import { DEBUG_SCREENSHOT_DESC_ANALYZE, DEBUG_SCREENSHOT_DESC_DOWNLOAD } from './tools/debugger-tools.js';
import { setLastOperatedTab, getLastOperatedTab, getKeepalivePort } from './state.js';
import { logger } from '../shared/logger.js';
import { t, registerTranslations, getLanguage } from '../shared/i18n.js';
import { RAG_TOOLS } from './tools/rag-tools.js';
import { executeSnapshotQuery, shouldRouteRefTool, routeSingleRefTool, routeFillForm } from './tools/snapshot-orchestrator.js';
import { executeManageTodo, executeManageSchedule } from './tools/productivity-actions.js';
import { notifyInteractionRequired, clearInteractionNotification } from './notifier.js';
import { hasInteractivePanel } from './panel-visibility.js';
import { requestToolConfirmation, hasLoopApproval, hasGoalUnattended, consumeNetworkAccessGrant } from './react-loop.js';

// 注册 toolExecutor 命名空间翻译
registerTranslations('zh', {
  toolExec: {
    unknown: '未知',
    unknownResultFormat: '未知结果格式',
    tabAccessDenied: '无法访问该标签页: {error}',
    tabErrorPage: '该标签页显示错误页面，页面未能成功加载。请检查 URL 是否正确、网络是否可达',
    systemPageNotAllowed: '无法在系统页面使用工具: {url}',
    contentScriptNotFound: '无法找到 content script 文件',
    contentScriptInjectFailed: '注入 Content Script 失败: {error}',
    unknownError: '未知错误',
    argParseFailed: '工具参数解析失败',
    unknownTool: '未知工具: {name}',
    noTabAvailable: '没有可用的标签页',
    noTitle: '(无标题)',
    clarifyDialogFailed: '无法显示澄清对话框: {error}',
    clarifyUnattended: '目标模式无人值守，无法向用户提问（原问题：{question}）。请基于现有信息自行做出最合理的决定并继续执行，不要重复调用澄清工具。若信息确实不足，选择风险最低且可回退的方案，并在最终回答里说明你的假设。',
    clarifyTimeout: '用户未在规定时间内完成澄清 ({seconds}秒)',
    clarifyTimeoutDefaulted: '澄清弹窗超时（{seconds}秒），用户未作答，已按推荐项「{option}」继续。请不要就同一个问题再次追问；若后续发现新信息与该假设冲突，再告知用户并重新确认。',
    clarifyPanelClosed: 'Side Panel 已关闭，澄清操作中止',
    missingUrlParam: '缺少 URL 参数',
    invalidUrlFormat: '无效的 URL 格式: {url}',
    schemeBlocked: '出于安全限制，仅允许 http/https 协议，已拒绝访问 {scheme} 目标。请改用完整的 http(s) 地址后重试。',
    networkGateClosed: '目标 {hostname} 属于本机/内网地址，当前未开启「内网地址访问」，请求已被拒绝。若确实需要访问，请让用户在扩展设置页「推理」标签的「内网地址访问」中打开总开关，并把该主机加入允许列表；未获得用户明确同意前不要反复重试同一个内网地址。',
    networkNoAllowlist: '总开关已开启，但内网允许列表为空，因此仍拒绝访问 {hostname}。请让用户在扩展设置页「推理」标签的内网允许列表中填写具体主机（如 127.0.0.1 或 intranet.example.com）；不要建议用户放开整个内网。',
    networkHostNotAllowed: '目标 {hostname} 未命中内网允许列表，请求已被拒绝。请让用户把该主机加入允许列表，或改用公网可访问的地址。',
    readResponseFailed: '读取响应内容失败: {error}',
    tabNotFound: '未找到当前标签页',
    getRequiresName: 'get操作需要提供name参数',
    setRequiresNameValue: 'set操作需要提供name和value参数',
    removeRequiresName: 'remove操作需要提供name参数',
    unknownAction: '未知操作: {action}',
    missingTaskDesc: '缺少任务描述参数',
    emptySubtasks: '子任务列表不能为空',
    invalidSubtaskStructure: '子任务结构不完整，缺少id/name/description',
    cannotGetCurrentTab: '无法获取当前标签页',
    cannotParseTabUrl: '无法解析当前标签页 URL',
    missingPrototypeId: '缺少 prototypeId 参数',
    prototypeNotFound: '未找到原型: {id}',
    fetchFailed: '获取失败: {error}',
    missingHtmlParam: '缺少 HTML 参数',
    missingTitleParam: '缺少 title 参数',
    savePrototypeFailed: '保存原型失败',
    executionFailed: '执行失败: {error}',
    missingNameParam: '缺少 name 参数',
    skillExecFailed: 'Skill 执行失败',
    skillExecException: 'Skill 执行异常: {error}',
    skillLoadFailed: 'Skill 加载失败',
    skillLoadException: 'Skill 加载异常: {error}',
    missingPathParam: '缺少 path 参数',
    tabNotExistOrAccessible: '标签页 {tabId} 不存在或无法访问',
    screenshotDownloaded: '截图已下载到本地（{size} KB）',
    screenshotSuccess: '截图成功！\n图片大小约 {size} MB\n格式: {format}\n质量: {quality}\n截图已自动下载到浏览器默认下载目录',
    screenshotFailed: '截图失败: {error}',
    unknownManageTabAction: '未知的 manage_tab action: {action}',
    unknownSearchBrowserDataAction: '未知的 search_browser_data action: {action}',
    unknownManageAgentAction: '未知的 manage_agent action: {action}',
    unknownAgentFileAction: '未知的 agent_file action: {action}',
    unknownAgentSearchType: '未知的 agent_search searchType: {type}',
    cannotGetSessionId: '无法获取会话ID，请指定 sessionId 参数',
    sessionNotFound: '会话不存在: {id}',
    noExecutionLog: '当前会话没有执行日志。',
    bookmarkApiUnavailable: '浏览器不支持书签 API',
    bookmarkFetchFailed: '获取书签失败: {error}',
    noBookmarks: '浏览器中暂无书签',
    bookmarkSearchFailed: '搜索书签失败: {error}',
    bookmarkNoMatch: '未找到匹配的书签。提示：尝试使用具体关键词搜索',
    historyApiUnavailable: '浏览器不支持历史 API',
    historySearchFailed: '搜索历史失败: {error}',
    historyNoMatch: '未找到匹配的访问记录。提示：尝试使用具体关键词搜索',
    noChatRecords: '未找到任何对话记录。',
    chatNoMatch: '未找到与 "{query}" 相关的对话记录。请尝试使用其他关键词搜索。',
    chatSearchError: '搜索对话记录时出错: {error}',
    notificationFailed: '通知创建失败: {error}',
    notificationSent: '通知已发送',
    notificationSentFallback: '通知已发送（自定义图标 "{icon}" 无效或加载失败，已回退默认图标: {error}）',
    tabClosed: '已关闭当前标签页',
    tabClosedWithId: '已关闭标签页 {tabId}',
    tabUnavailable: '标签页不可用',
    pageLoaded: '页面已加载完成',
    domReady: '页面 DOM 已就绪',
    networkIdle: '网络空闲，页面加载完成',
    missingContent: '缺少 content 参数',
    missingTrashId: '缺少 trashId 参数，请先调用 agent_file(action=trash_list) 获取要恢复条目的 id',
    missingCommand: '缺少 command 参数',
    userCancelled: '用户取消',
    commandCancelled: '命令已取消',
    commandCancelledWithOutput: '命令已取消\n\n已收集的输出:\n',
    missingPattern: '缺少 pattern 参数',
    missingDataType: '缺少 dataType 参数',
    missingAction: '缺少 action 参数',
    missingText: '缺少 text 参数',
    missingAgentId: '请提供 agentId 或 agentName 参数',
    copiedToClipboard: '已复制到剪贴板',
    copyFailed: '复制失败',
    commandExecDenied: '命令执行被拒绝',
    commandDeniedNoRetry: '这类命令被安全策略永久拒绝：重试、换成 doas 之类的写法、拆成多条或加管道都不会通过。请改用其他方式完成目标。',
    bookmarksCount: '浏览器中共有 {total} 个书签，显示前 {shown} 个：',
    historyResultsCount: '找到 {count} 个匹配的访问记录：',
    chatResultsCount: '找到 {count} 条相关对话记录：',
    chatMessagesCount: '共 {total} 条消息，返回 {shown} 条：',
    roleUser: '用户',
    roleAssistant: '助手',
    chatMessageLabel: '消息',
    fileWritten: '文件已写入: {path} ({size} 字节)',
    dirContent: '目录 "{path}" 包含 {count} 个项目:',
    operationFailed: '操作失败: {error}',
    noClarification: '未提供澄清信息',
    selectedOption: '已选择: {option}',
    customInput: '自定义输入: {input}',
    requestTimeout: '请求超时 ({timeout}ms)，目标服务器响应过慢。如需获取数据，可尝试：\n1. 适当增大 timeout 参数重新请求\n2. 检查该 URL 在浏览器中是否能快速访问\n3. 如果是 API 接口，尝试缩小请求范围',
    requestFailed: '无法访问目标 URL，可能原因：\n1. 目标服务器不可达\n2. URL 不存在或已失效\n3. 目标服务器拒绝连接\n4. 网络连接问题',
    downloadStarted: '文件下载已开始',
    missingDownloadAction: '缺少 action 参数（start/list/status/cancel）',
    unknownDownloadAction: '未知的 download_file action: {action}（可选：start/list/status/cancel）',
    missingDownloadId: '缺少 downloadId 参数，请先通过 download_file(action=list) 获取下载 ID',
    invalidDownloadId: '无效的 downloadId: {id}',
    unsupportedDownloadState: '不支持的 state: {state}，可选: in_progress, complete, interrupted',
    noDownloads: '没有匹配的下载记录。',
    downloadsListed: '找到 {count} 条下载记录：\n{json}',
    downloadNotFound: '未找到下载记录（downloadId={id}）',
    downloadStatus: '下载 {id} 当前状态：\n{json}',
    downloadNotCancellable: '下载 {id} 当前状态为 {state}，无法取消（仅 in_progress 状态可取消）',
    downloadCancelled: '已取消下载 {id}（{filename}）',
    downloadCancelFailed: '取消下载失败: {error}',
    downloadSearchFailed: '查询下载记录失败: {error}',
    tabOpened: '已打开标签页 tabId={tabId}。{hint}',
    tabOpenTimeout: '标签页已打开但加载超时（{timeout}ms），页面可能较慢或无法访问。{hint}',
    tabLoaded: '已打开并加载完成: {url}。{hint}',
    tabSwitched: '已切换到标签页 tabId={tabId}。后续操作此页的工具请传 tabId={tabId}（不传则默认用此页）',
    cannotSwitchOwnPage: '不能切换到插件自身的页面（独立窗口里的面板页），请改用普通网页标签页',
    cannotOperateOwnPage: '不能对插件自身的页面（独立窗口里的面板页）执行该操作，请改用普通网页标签页',
    screenshotTargetReplaced: '注意：请求的标签页是插件自身页面，已改为截取当前页面「{title}」{url}',
    cookieSet: '已设置Cookie: {name}',
    cookieDeleted: '已删除Cookie: {name}',
    cookiesCleared: '已清除 {domain} 的 {count} 条 Cookie',
    noCookiesForDomain: '{domain} 没有 Cookie 可清除',
    clearCookiesNeedsDomain: '无法确定目标域名：请提供 domain 参数，或确保当前活动标签页是 http(s) 页面',
    prototypeCodeLoaded: '已获取原型 "{title}" 的代码',
    skillLoadedCached: '已加载 Agent Skill "{name}" 的完整说明：\n\n{prompt}',
    skillLoaded: '已加载 Agent Skill "{name}" 的完整说明：\n\n{prompt}',
    navWaitTimeout: '等待导航超时 ({timeout}ms)',
    pageLoadComplete: '页面加载完成',
    trashDeleted: '已删除{typeLabel}: {path}，可在回收站中恢复（7天后自动清理）',
    trashEmpty: '回收站为空，没有可恢复的{typeHint}。',
    trashRestored: '已恢复: {path}',
    typeDirectory: '目录',
    typeFile: '文件',
    downloadTriggerFailed: '下载触发失败: {error}',
    unsupportedFormat: '不支持的格式: {format}，可选: text, html',
    unsupportedDataType: '不支持的数据类型: {dataType}，可选: table, metadata, links, forms, images',
    unsupportedClipboardAction: '不支持的操作: {action}，可选: copy, paste, get_selected',
    agentListContent: '已配对代理列表：\n{summary}\n\n完整数据：{data}',
    agentListFailed: '查询代理列表失败: {error}',
    agentNotFound: '未找到代理 "{id}"。当前可用的代理：\n{list}',
    agentDisabled: '代理 "{name}" 已停用，请先启用后再切换',
    onlyShowFirst: '... (仅显示前 {count} 条)',
    agentSwitchSuccess: '已成功切换到代理 "{name}" ({id}){warning}',
    agentSwitchFailed: '切换代理失败: {error}',
    agentSwitchFailedSimple: '切换到代理 "{name}" 失败',
    agentOfflineWarning: '（注意：该代理当前离线）',
    agentStatusDisabled: '已停用',
    agentStatusOnline: '在线',
    agentStatusOffline: '离线',
    agentStatusUnknown: '状态未知',
    agentStatusActive: ' ★当前活跃',
    commandExecFailed: '命令执行失败',
    commandNeedConfirm: '⚠️ 命令 `{command}` 需要用户确认（{reason}），但确认流程不可用，已中止执行。请改用无需确认的替代方案，或请用户手动执行。',
    commandUserDenied: '用户拒绝了该命令的执行。',
    commandConfirmArgsReason: '确认原因',
    commandExecFailedWithOutput: '命令执行失败：{error}\n\n已收集的输出:\n{output}',
    exitCodeInfo: '(exitCode: {code})',
    noExitCodeInfo: '(无 exitCode)',
    commandKilledWarning: '⚠️ 命令因超时被强制终止',
    commandNoExitCodeWarning: '⚠️ 代理未返回 exitCode',
    commandExecComplete: '命令执行完毕 {exitInfo}',
    execTotalTimeout: '命令执行总超时（{seconds}s），已由扩展端保险层终止',
    execHardTimeout: '命令执行超时（保险上限 {seconds}s）',
    execTimedByAgent: '命令执行超时（已运行 {seconds}s：静默超过预算，或达到延长上限）',
    cwdConvergedNotice: '注意：请求的 cwd {requested} 不在本会话目录内，实际执行目录为 {workdir}。',
    collectedOutput: '已收集输出:\n',
    commandExitCodeError: '命令执行失败，exitCode: {code}',
    commandNoExitCodeErrorMsg: '命令执行失败，代理未返回 exitCode',
    stdoutOutput: '输出:\n```\n{stdout}\n```',
    stderrOutput: '[stderr]\n```\n{stderr}\n```',
    agentSearchFilesResult: '找到 {total} 个文件{engineLabel}',
    agentSearchContentResult: '找到 {total} 条匹配{engineLabel}',
    engineLabelFd: ' (引擎: fd)',
    engineLabelNodejs: ' (引擎: Node.js)',
    engineLabelRipgrep: ' (引擎: ripgrep)',
    fileListLimitHint: '\n\n... (仅显示前 {count} 条)',
    matchListLimitHint: '\n\n... (仅显示前 {count} 条)',
    searchTruncatedHint: '\n\n[结果已达 maxResults 上限被截断：可细化 pattern、加 excludeGlobs 或缩小 path 后重试]',
    additionalParamsDesc: '其他 {count} 个参数已省略: {names}',
    captureDownloadAction: '操作模式：download=下载截图',
    captureDownloadDesc: '页面截图并下载到本地',
    debugCaptureDownloadAction: 'action=screenshot 操作模式：download=下载截图到本地（图片识别未开启）',
    planTaskDesc: '任务规划与拆解，将复杂任务分解为子任务。重要：必须为每个子任务的 requiredTools 字段指定所需工具ID列表，子任务仅继承此处指定的工具。调用 plan_task 时必须单独调用，同一轮不要同时调用其他工具；其他想执行的动作请编入子任务描述。',
    requiredToolsDesc: '该子任务所需的工具ID列表（必填）。可用工具: {tools}。根据子任务描述选择所需工具，填 [] 表示继承全部工具。',
    screenshotBasicInfo: '页面截图已获取。\n\n- 页面标题: {title}\n- 页面地址: {url}\n\n请根据页面 URL 和标题信息进行分析。如需启用图片识别分析，请在设置页面配置图片识别 API。',
    visionPrompt: '请详细描述这张网页截图的内容，包括：\n1. 页面整体布局和主要区块\n2. 可见的文本内容（标题、段落、按钮文字等）\n3. UI 元素（导航栏、按钮、输入框、表格、图片等）\n4. 页面的视觉状态和风格\n5. 如有明显错误、异常或问题，请指出\n\n截图来源: {title} ({url})',
    screenshotAnalysisFailed: '页面截图已获取。\n\n- 页面标题: {title}\n- 页面地址: {url}\n\n图片识别分析失败（API 返回 {status}），请检查图片识别 API 配置。',
    screenshotAnalysisEmpty: '页面截图已获取。\n\n- 页面标题: {title}\n- 页面地址: {url}\n\n图片识别返回结果为空，请重试。',
    screenshotAnalysisResult: '页面截图分析结果：\n\n**页面**: {title}\n**地址**: {url}\n\n{analysis}',
    screenshotAnalysisTimeout: '页面截图已获取。\n\n- 页面标题: {title}\n- 页面地址: {url}\n\n图片识别分析超时（60秒），请检查图片识别 API 是否可用或尝试重新截图。',
    screenshotAnalysisError: '页面截图已获取。\n\n- 页面标题: {title}\n- 页面地址: {url}\n\n图片识别分析失败: {error}',
    dialogAccept: '自动确认（accept）',
    dialogDismiss: '自动取消（dismiss）',
    dialogRestore: '恢复原生弹窗',
    dialogSet: '弹窗处理已设置: {mode}。后续 alert/confirm/prompt 将按此模式自动处理',
    // RAG 知识库工具
    knowledgeQueryRequired: '缺少 query 参数，请提供检索关键词',
    knowledgeSearchFailed: '知识库检索失败: {error}',
    knowledgeSearchNoResult: '未在知识库中找到与 "{query}" 相关的内容',
    knowledgeSearchResult: '知识库检索到 {count} 条相关内容：\n\n{results}',
    knowledgeResultHeader: '[{index}] 相关度 {score}{sourcePart}',
    knowledgeSourcePart: '，来源: {source}',
    knowledgeIngestParamsRequired: '缺少 collectionId/type/content 参数',
    knowledgeIngestBadType: '不支持的导入类型: {type}，可选: text, file, url',
    knowledgeIngestSuccess: '已导入「{name}」到知识库（{chunks} 个分块）',
    knowledgeIngestFailed: '导入知识库失败: {error}',
    knowledgeListEmpty: '暂无知识库。请提示用户在扩展设置页「知识库」标签创建知识库并导入文档。',
    knowledgeListResult: '共 {count} 个知识库：\n{list}',
    knowledgeListItem: '- {name} (id: {id})：{docs} 个文档 · {chunks} 个分块',
    knowledgeListFailed: '获取知识库列表失败: {error}',
    knowledgeSearchDisabled: '该知识库已停用，无法检索。如需使用，请让用户在扩展设置页「知识库」标签启用后重试。',
    knowledgeIngestDisabled: '该知识库已停用，无法导入。如需使用，请让用户在扩展设置页「知识库」标签启用后重试。',
    docImageFileNotFound: '附件 {file} 不在当前会话的图片清单中，可用附件：{files}',
    docImageIndexOutOfRange: '图片序号 {image} 越界（{file} 共 {total} 张，可用序号：{avail}）',
    docImageEvicted: '图片 {image}（{file}）已被清理以释放快照缓存，无法再次读取；请让用户重新发送该图片或重新附加该文件',
    docImageCacheLost: '图片缓存已失效，请重新附加该文件后再试',
    docImageAgentFetchFailed: '读取 {file} 的第 {image} 张图片失败（{detail}）。',
    docImageFetchOffline: 'Agent 不在线或取图请求未送达',
    docImageFetchNotFound: '落盘的图片文件已不存在',
    docImageFetchBlocked: '图片落盘路径被沙箱拒绝',
    docImageVisionNotConfigured: '未配置图片识别 API（可在设置中开启图片识别并配置端点），无法深读图片',
    docImageVisionFailed: '图片识别 API 调用失败：{detail}',
    docImageNoAttachment: '无',
    docImageNoSource: '请提供图片来源：文档附件（file + image 序号）或代理端图片路径（path），二选一',
    docImageMultipleSources: '图片来源请二选一：文档附件（file + image 序号）或代理端图片路径（path），不能同时提供',
    docImagePathInvalid: 'path 参数无效：必须为非空字符串（代理端图片文件路径）：{path}',
    docImagePathNotImage: '代理端文件不是可识别的图片（png/jpeg/gif/bmp/webp），已拒绝深读：{path}',
    docImagePathTooLarge: '代理端图片文件过大（超过单图上限），已拒绝深读：{path}',
    docImagePathFailed: '无法连接代理端（Agent 不在线或取图请求未送达），暂时无法读取图片：{path}',
    docImagePathNotFound: '代理端文件不存在：{path}。这通常是路径拼错了——请勿凭猜测拼路径。先用文件工具（agent_file 列目录，或 agent_exec 的 ls/dir）确认工作目录里的真实文件名与相对路径后再深读。若这张图其实是会话中附加文档里的图片、或用户贴进对话的图片，请改用 file + image 来源而不是 path。',
    docImagePathBlocked: '路径被代理端沙箱拒绝（不在本会话工作目录或已授权范围内）：{path}。请把图片放到工作目录内（用相对路径）再读；越权路径无法深读。',
    docImagePathError: '读取代理端图片失败：{detail}（路径：{path}）',
    docImageDeepReadPrompt: '详细完整描述图片内容，逐项转录图中全部可读文字与数值。',
    docImageDeepReadPromptQuestion: '请结合以下问题重点分析图片，并逐项转录图中相关可读文字与数值。问题：{question}',
  },
});
registerTranslations('en', {
  toolExec: {
    unknown: 'Unknown',
    unknownResultFormat: 'Unknown result format',
    tabAccessDenied: 'Cannot access this tab: {error}',
    tabErrorPage: 'This tab shows an error page that failed to load. Please check if the URL is correct and network is reachable',
    systemPageNotAllowed: 'Cannot use tools on system page: {url}',
    contentScriptNotFound: 'Content script file not found',
    contentScriptInjectFailed: 'Content script injection failed: {error}',
    unknownError: 'Unknown error',
    argParseFailed: 'Tool argument parsing failed',
    unknownTool: 'Unknown tool: {name}',
    noTabAvailable: 'No tab available',
    noTitle: '(No title)',
    clarifyDialogFailed: 'Cannot show clarify dialog: {error}',
    clarifyUnattended: 'Goal mode is running unattended, so the user cannot be asked (original question: {question}). Decide on the most reasonable option yourself and keep going; do not call the clarify tool again. If information is genuinely missing, pick the lowest-risk reversible path and state the assumption in your final answer.',
    clarifyTimeout: 'User did not complete clarification within the time limit ({seconds}s)',
    clarifyTimeoutDefaulted: 'The clarification dialog timed out ({seconds}s) with no answer, so the recommended option "{option}" was applied by default. Do not ask the same question again; if later evidence contradicts this assumption, tell the user and re-confirm.',
    clarifyPanelClosed: 'Side Panel closed, clarification aborted',
    missingUrlParam: 'Missing URL parameter',
    invalidUrlFormat: 'Invalid URL format: {url}',
    schemeBlocked: 'For security reasons only http/https are allowed; the {scheme} target was blocked. Retry with a full http(s) URL.',
    networkGateClosed: 'Target {hostname} is a loopback/private address and "Allow private network access" is turned off, so the request was blocked. If it is really needed, ask the user to enable the master switch in Settings → ReAct → Private network access and add this host to the allowlist. Do not retry the same private address repeatedly without the user\'s explicit consent.',
    networkNoAllowlist: 'The master switch is on but the private-network allowlist is empty, so {hostname} is still blocked. Ask the user to add the specific host (e.g. 127.0.0.1 or intranet.example.com) to the allowlist; never suggest opening up the whole private network.',
    networkHostNotAllowed: 'Target {hostname} does not match the private-network allowlist, so the request was blocked. Ask the user to add this host to the allowlist, or use a public address instead.',
    readResponseFailed: 'Failed to read response content: {error}',
    tabNotFound: 'Current tab not found',
    getRequiresName: 'get operation requires name parameter',
    setRequiresNameValue: 'set operation requires name and value parameters',
    removeRequiresName: 'remove operation requires name parameter',
    unknownAction: 'Unknown action: {action}',
    missingTaskDesc: 'Missing task description parameter',
    emptySubtasks: 'Subtask list cannot be empty',
    invalidSubtaskStructure: 'Invalid subtask structure, missing id/name/description',
    cannotGetCurrentTab: 'Cannot get current tab',
    cannotParseTabUrl: 'Cannot parse current tab URL',
    missingPrototypeId: 'Missing prototypeId parameter',
    prototypeNotFound: 'Prototype not found: {id}',
    fetchFailed: 'Fetch failed: {error}',
    missingHtmlParam: 'Missing HTML parameter',
    missingTitleParam: 'Missing title parameter',
    savePrototypeFailed: 'Failed to save prototype',
    executionFailed: 'Execution failed: {error}',
    missingNameParam: 'Missing name parameter',
    skillExecFailed: 'Skill execution failed',
    skillExecException: 'Skill execution exception: {error}',
    skillLoadFailed: 'Skill loading failed',
    skillLoadException: 'Skill loading exception: {error}',
    missingPathParam: 'Missing path parameter',
    tabNotExistOrAccessible: 'Tab {tabId} does not exist or is not accessible',
    screenshotDownloaded: 'Screenshot downloaded locally ({size} KB)',
    screenshotSuccess: 'Screenshot successful!\nImage size approx {size} MB\nFormat: {format}\nQuality: {quality}\nScreenshot auto-downloaded to browser default download directory',
    screenshotFailed: 'Screenshot failed: {error}',
    unknownManageTabAction: 'Unknown manage_tab action: {action}',
    unknownSearchBrowserDataAction: 'Unknown search_browser_data action: {action}',
    unknownManageAgentAction: 'Unknown manage_agent action: {action}',
    unknownAgentFileAction: 'Unknown agent_file action: {action}',
    unknownAgentSearchType: 'Unknown agent_search searchType: {type}',
    cannotGetSessionId: 'Cannot get session ID, please specify sessionId parameter',
    sessionNotFound: 'Session not found: {id}',
    noExecutionLog: 'No execution log for current session.',
    bookmarkApiUnavailable: 'Browser does not support bookmarks API',
    bookmarkFetchFailed: 'Failed to get bookmarks: {error}',
    noBookmarks: 'No bookmarks in browser',
    bookmarkSearchFailed: 'Bookmark search failed: {error}',
    bookmarkNoMatch: 'No matching bookmarks found. Tip: try using specific keywords to search',
    historyApiUnavailable: 'Browser does not support history API',
    historySearchFailed: 'History search failed: {error}',
    historyNoMatch: 'No matching visit records found. Tip: try using specific keywords to search',
    noChatRecords: 'No chat records found.',
    chatNoMatch: 'No chat records related to "{query}" found. Try using other keywords.',
    chatSearchError: 'Error searching chat records: {error}',
    notificationFailed: 'Notification creation failed: {error}',
    notificationSent: 'Notification sent',
    notificationSentFallback: 'Notification sent (custom icon "{icon}" was invalid or failed to load, fell back to default icon: {error})',
    tabClosed: 'Current tab closed',
    tabClosedWithId: 'Tab {tabId} closed',
    tabUnavailable: 'Tab unavailable',
    pageLoaded: 'Page loaded',
    domReady: 'Page DOM ready',
    networkIdle: 'Network idle, page loaded',
    missingContent: 'Missing content parameter',
    missingTrashId: 'Missing trashId parameter, please call agent_file(action=trash_list) first to get the item id to restore',
    missingCommand: 'Missing command parameter',
    userCancelled: 'User cancelled',
    commandCancelled: 'Command cancelled',
    commandCancelledWithOutput: 'Command cancelled\n\nCollected output:\n',
    missingPattern: 'Missing pattern parameter',
    missingDataType: 'Missing dataType parameter',
    missingAction: 'Missing action parameter',
    missingText: 'Missing text parameter',
    missingAgentId: 'Please provide agentId or agentName parameter',
    copiedToClipboard: 'Copied to clipboard',
    copyFailed: 'Copy failed',
    commandExecDenied: 'Command execution denied',
    commandDeniedNoRetry: 'This command is permanently blocked by the security policy: retrying it, rewording it (e.g. doas), splitting it into several commands, or piping it will not pass. Use a different approach to reach the goal.',
    bookmarksCount: 'Total {total} bookmarks in browser, showing first {shown}:',
    historyResultsCount: 'Found {count} matching visit records:',
    chatResultsCount: 'Found {count} relevant chat records:',
    chatMessagesCount: 'Total {total} messages, returning {shown}:',
    roleUser: 'User',
    roleAssistant: 'Assistant',
    chatMessageLabel: 'Message',
    fileWritten: 'File written: {path} ({size} bytes)',
    dirContent: 'Directory "{path}" contains {count} items:',
    operationFailed: 'Operation failed: {error}',
    noClarification: 'No clarification provided',
    selectedOption: 'Selected: {option}',
    customInput: 'Custom input: {input}',
    requestTimeout: 'Request timed out ({timeout}ms), target server is slow. To get data, try:\n1. Increase timeout parameter and retry\n2. Check if the URL is accessible quickly in browser\n3. If it is an API, try narrowing the request scope',
    requestFailed: 'Cannot access target URL, possible reasons:\n1. Target server is unreachable\n2. URL does not exist or has expired\n3. Target server refused connection\n4. Network connection issue',
    downloadStarted: 'File download started',
    missingDownloadAction: 'Missing action parameter (start/list/status/cancel)',
    unknownDownloadAction: 'Unknown download_file action: {action} (options: start/list/status/cancel)',
    missingDownloadId: 'Missing downloadId parameter; call download_file(action=list) to get download IDs first',
    invalidDownloadId: 'Invalid downloadId: {id}',
    unsupportedDownloadState: 'Unsupported state: {state}; options: in_progress, complete, interrupted',
    noDownloads: 'No matching downloads.',
    downloadsListed: 'Found {count} download(s):\n{json}',
    downloadNotFound: 'Download not found (downloadId={id})',
    downloadStatus: 'Download {id} status:\n{json}',
    downloadNotCancellable: 'Download {id} is in state {state} and cannot be cancelled (only in_progress downloads can be cancelled)',
    downloadCancelled: 'Cancelled download {id} ({filename})',
    downloadCancelFailed: 'Failed to cancel download: {error}',
    downloadSearchFailed: 'Failed to query downloads: {error}',
    tabOpened: 'Opened tab tabId={tabId}. {hint}',
    tabOpenTimeout: 'Tab opened but loading timed out ({timeout}ms), page may be slow or inaccessible. {hint}',
    tabLoaded: 'Opened and loaded: {url}. {hint}',
    tabSwitched: 'Switched to tab tabId={tabId}. For subsequent tools on this page, pass tabId={tabId} (omit to use this tab by default)',
    cannotSwitchOwnPage: "Cannot switch to the extension's own page (the detached panel window). Choose a normal web tab",
    cannotOperateOwnPage: "Cannot perform this action on the extension's own page (the detached panel window). Choose a normal web tab",
    screenshotTargetReplaced: 'Note: the requested tab is the extension\'s own page, so the current page was captured instead: "{title}" {url}',
    cookieSet: 'Cookie set: {name}',
    cookieDeleted: 'Cookie deleted: {name}',
    cookiesCleared: 'Cleared {count} cookies of {domain}',
    noCookiesForDomain: 'No cookies to clear for {domain}',
    clearCookiesNeedsDomain: 'Cannot determine target domain: provide the domain parameter or ensure the active tab is an http(s) page',
    prototypeCodeLoaded: 'Loaded prototype "{title}" code',
    skillLoadedCached: 'Loaded Agent Skill "{name}" full description:\n\n{prompt}',
    skillLoaded: 'Loaded Agent Skill "{name}" full description:\n\n{prompt}',
    navWaitTimeout: 'Navigation wait timed out ({timeout}ms)',
    pageLoadComplete: 'Page load complete',
    trashDeleted: 'Deleted {typeLabel}: {path}, can be restored from trash (auto-cleaned after 7 days)',
    trashEmpty: 'Trash is empty, no {typeHint} to restore.',
    trashRestored: 'Restored: {path}',
    typeDirectory: 'directory',
    typeFile: 'file',
    downloadTriggerFailed: 'Download trigger failed: {error}',
    unsupportedFormat: 'Unsupported format: {format}, options: text, html',
    unsupportedDataType: 'Unsupported data type: {dataType}, options: table, metadata, links, forms, images',
    unsupportedClipboardAction: 'Unsupported action: {action}, options: copy, paste, get_selected',
    agentListContent: 'Paired agent list:\n{summary}\n\nFull data: {data}',
    agentListFailed: 'Failed to query agent list: {error}',
    agentNotFound: 'Agent "{id}" not found. Available agents:\n{list}',
    agentDisabled: 'Agent "{name}" is disabled, please enable it first before switching',
    onlyShowFirst: '... (showing first {count} only)',
    agentSwitchSuccess: 'Successfully switched to agent "{name}" ({id}){warning}',
    agentSwitchFailed: 'Failed to switch agent: {error}',
    agentSwitchFailedSimple: 'Failed to switch to agent "{name}"',
    agentOfflineWarning: ' (Note: This agent is currently offline)',
    agentStatusDisabled: 'Disabled',
    agentStatusOnline: 'Online',
    agentStatusOffline: 'Offline',
    agentStatusUnknown: 'Unknown',
    agentStatusActive: ' ★Active',
    commandExecFailed: 'Command execution failed',
    commandNeedConfirm: 'Command `{command}` requires user confirmation ({reason}), but the confirmation flow is unavailable and execution was aborted. Use an alternative that needs no confirmation, or ask the user to run it manually.',
    commandUserDenied: 'The user declined this command execution.',
    commandConfirmArgsReason: 'Reason',
    commandExecFailedWithOutput: 'Command execution failed: {error}\n\nCollected output:\n{output}',
    exitCodeInfo: '(exitCode: {code})',
    noExitCodeInfo: '(no exitCode)',
    commandKilledWarning: 'Command was terminated due to timeout',
    commandNoExitCodeWarning: 'Agent did not return exitCode',
    commandExecComplete: 'Command execution complete {exitInfo}',
    execTotalTimeout: 'Command total timeout ({seconds}s), terminated by extension-side guard',
    execHardTimeout: 'Command execution timeout (guard limit {seconds}s)',
    execTimedByAgent: 'Command timed out after {seconds}s (silent past its budget, or extension limit reached)',
    cwdConvergedNotice: 'Note: requested cwd {requested} is outside this session directory; the command ran in {workdir}.',
    collectedOutput: 'Collected output:\n',
    commandExitCodeError: 'Command execution failed, exitCode: {code}',
    commandNoExitCodeErrorMsg: 'Command execution failed, agent did not return exitCode',
    stdoutOutput: 'stdout:\n```\n{stdout}\n```',
    stderrOutput: '[stderr]\n```\n{stderr}\n```',
    agentSearchFilesResult: 'Found {total} files{engineLabel}',
    agentSearchContentResult: 'Found {total} matches{engineLabel}',
    engineLabelFd: ' (engine: fd)',
    engineLabelNodejs: ' (engine: Node.js)',
    engineLabelRipgrep: ' (engine: ripgrep)',
    fileListLimitHint: '\n\n... (showing first {count} only)',
    matchListLimitHint: '\n\n... (showing first {count} only)',
    searchTruncatedHint: '\n\n[Truncated at the maxResults cap: refine pattern, add excludeGlobs, or narrow path and retry]',
    additionalParamsDesc: '{count} additional parameters omitted: {names}',
    captureDownloadAction: 'Action mode: download=download screenshot',
    captureDownloadDesc: 'Take a page screenshot and download it locally',
    debugCaptureDownloadAction: 'action=screenshot mode: download=save the screenshot locally (image recognition is disabled)',
    planTaskDesc: 'Plan and decompose complex tasks into subtasks. Important: you MUST specify the tool ID list for the requiredTools field of every subtask; subtasks only inherit the tools specified here. Call plan_task alone: do not combine it with other tool calls in the same turn; put other intended actions into the subtask descriptions.',
    requiredToolsDesc: 'Tool ID list required for this subtask (required). Available tools: {tools}. Select tools based on the subtask description, use [] to inherit all tools.',
    screenshotBasicInfo: 'Page screenshot captured.\n\n- Page title: {title}\n- Page URL: {url}\n\nPlease analyze based on the page URL and title. To enable image recognition analysis, configure the image recognition API in the settings page.',
    visionPrompt: 'Please describe this webpage screenshot in detail, including:\n1. Overall page layout and main sections\n2. Visible text content (headings, paragraphs, button text, etc.)\n3. UI elements (navigation bar, buttons, input fields, tables, images, etc.)\n4. Visual state and style of the page\n5. Point out any obvious errors, anomalies, or issues\n\nScreenshot source: {title} ({url})',
    screenshotAnalysisFailed: 'Page screenshot captured.\n\n- Page title: {title}\n- Page URL: {url}\n\nImage recognition analysis failed (API returned {status}), please check the image recognition API configuration.',
    screenshotAnalysisEmpty: 'Page screenshot captured.\n\n- Page title: {title}\n- Page URL: {url}\n\nImage recognition returned an empty result, please retry.',
    screenshotAnalysisResult: 'Page screenshot analysis result:\n\n**Page**: {title}\n**URL**: {url}\n\n{analysis}',
    screenshotAnalysisTimeout: 'Page screenshot captured.\n\n- Page title: {title}\n- Page URL: {url}\n\nImage recognition analysis timed out (60 seconds), please check if the image recognition API is available or try taking a new screenshot.',
    screenshotAnalysisError: 'Page screenshot captured.\n\n- Page title: {title}\n- Page URL: {url}\n\nImage recognition analysis failed: {error}',
    dialogAccept: 'auto-accept',
    dialogDismiss: 'auto-dismiss',
    dialogRestore: 'restore native dialogs',
    dialogSet: 'Dialog handling set to: {mode}. Subsequent alert/confirm/prompt will be handled accordingly',
    // RAG knowledge base tools
    knowledgeQueryRequired: 'Missing query parameter. Please provide a search keyword.',
    knowledgeSearchFailed: 'Knowledge search failed: {error}',
    knowledgeSearchNoResult: 'No content related to "{query}" found in the knowledge bases.',
    knowledgeSearchResult: 'Found {count} relevant entries in the knowledge bases:\n\n{results}',
    knowledgeResultHeader: '[{index}] Relevance {score}{sourcePart}',
    knowledgeSourcePart: ', Source: {source}',
    knowledgeIngestParamsRequired: 'Missing collectionId/type/content parameter.',
    knowledgeIngestBadType: 'Unsupported ingest type: {type}. Available: text, file, url',
    knowledgeIngestSuccess: 'Ingested "{name}" into knowledge base ({chunks} chunks)',
    knowledgeIngestFailed: 'Knowledge ingest failed: {error}',
    knowledgeListEmpty: 'No knowledge bases yet. Ask the user to create one and import documents in the extension settings "Knowledge" tab.',
    knowledgeListResult: '{count} knowledge base(s):\n{list}',
    knowledgeListItem: '- {name} (id: {id}): {docs} documents · {chunks} chunks',
    knowledgeListFailed: 'Failed to list knowledge bases: {error}',
    knowledgeSearchDisabled: 'This knowledge base is disabled and cannot be searched. Ask the user to enable it in the extension settings "Knowledge" tab and retry.',
    knowledgeIngestDisabled: 'This knowledge base is disabled; ingest is not allowed. Ask the user to enable it in the extension settings "Knowledge" tab and retry.',
    docImageFileNotFound: 'Attachment {file} is not in the image manifest of this session. Available: {files}',
    docImageIndexOutOfRange: 'Image index {image} out of range ({file} has {total} images in total; available indexes: {avail})',
    docImageEvicted: 'Image {image} of {file} was evicted to free snapshot cache and can no longer be read; ask the user to re-send the image or re-attach the file',
    docImageCacheLost: 'Image cache expired, please re-attach this file and try again',
    docImageAgentFetchFailed: 'Failed to read image {image} of {file} ({detail}).',
    docImageFetchOffline: 'Agent is offline or the fetch request did not reach it',
    docImageFetchNotFound: 'the saved image file no longer exists',
    docImageFetchBlocked: 'the saved image path was blocked by the sandbox',
    docImageVisionNotConfigured: 'Image recognition API is not configured (enable it in settings and set an endpoint), cannot deep-read the image',
    docImageVisionFailed: 'Image recognition API call failed: {detail}',
    docImageNoAttachment: 'none',
    docImageNoSource: 'Provide an image source: a document attachment (file + image index) or an agent-side image path (path) — one of the two',
    docImageMultipleSources: 'Image source must be exactly one of: document attachment (file + image index) or agent-side path — not both',
    docImagePathInvalid: 'Invalid path argument: must be a non-empty string (agent-side image file path): {path}',
    docImagePathNotImage: 'The agent-side file is not a recognized image (png/jpeg/gif/bmp/webp); deep read refused: {path}',
    docImagePathTooLarge: 'The agent-side image file exceeds the single-image size limit; deep read refused: {path}',
    docImagePathFailed: 'Cannot reach the agent (offline or the fetch did not get through); the image cannot be read right now: {path}',
    docImagePathNotFound: 'The agent-side file does not exist: {path}. This is usually a wrong/guessed path — do not keep guessing. List the working directory first (agent_file, or agent_exec ls/dir) to confirm the real file name and relative path, then deep-read. If the image is actually inside a document attached to this chat or one the user pasted, use the file + image source instead of path.',
    docImagePathBlocked: 'The path was rejected by the agent sandbox (not inside this session working dir or the allowed scope): {path}. Save the image inside the working directory (a relative path) and read it again; out-of-scope paths cannot be read.',
    docImagePathError: 'Failed to read the agent-side image: {detail} (path: {path})',
    docImageDeepReadPrompt: 'Describe the image in full detail, transcribing every readable text and numeric value item by item.',
    docImageDeepReadPromptQuestion: 'Analyze the image focusing on the question below, transcribing related readable text and numeric values item by item. Question: {question}',
  },
});

// 跟踪正在运行的 Agent 命令（sessionId → { execId, ws, resolve }）
// 用于在用户取消任务时关闭 WebSocket 连接，防止旧命令输出污染新任务
// resolve 存储 Promise 的 resolve 函数，以便取消时直接 resolve，不依赖 WebSocket 事件
const runningAgentCommands = new Map();

// 跟踪已取消的会话（sessionId 集合）
// 用于在 WebSocket 的 onclose/onerror handler 中判断是否用户主动终止
// 因为 onclose 和 onerror 可能会先后触发，先触发的会删除 runningAgentCommands 中的 entry
const cancelledSessions = new Set();

// ==================== MCP 工具动态注册 ====================

// 已动态注册的 MCP 工具 ID 集合（用于去重和清理）
const mcpToolIds = new Set();

// MCP 工具 ID → { serverId, serverName } 映射（服务级开关判定用，不依赖 toolId 字符串解析）
const mcpToolMetaMap = new Map();

// 互斥锁：防止 loadMcpTools / unloadMcpTools 并发执行
let mcpLoadLock = null;

// MCP schema 压缩配置
const MCP_DESC_MAX_LEN = 150;        // description 最大长度
const MCP_SCHEMA_MAX_DEPTH = 3;      // properties 嵌套最大深度
const MCP_SCHEMA_MAX_PARAMS = 20;    // 单个工具最大参数数量

/**
 * 压缩 description 文本（截断到最大长度）
 */
function compressDescription(desc, maxLen = MCP_DESC_MAX_LEN) {
  if (!desc || typeof desc !== 'string') return desc;
  if (desc.length <= maxLen) return desc;
  return desc.slice(0, maxLen - 3) + '...';
}

/**
 * 递归压缩 properties（限制嵌套深度，截断 description）
 */
function compressProperties(properties, depth = 0) {
  if (!properties || typeof properties !== 'object' || depth >= MCP_SCHEMA_MAX_DEPTH) {
    return properties;
  }
  const result = {};
  for (const [key, val] of Object.entries(properties)) {
    if (!val || typeof val !== 'object') {
      result[key] = val;
      continue;
    }
    const compressed = { ...val };
    // 移除冗余字段
    delete compressed.$schema;
    delete compressed.$ref;
    delete compressed.definitions;
    delete compressed.additionalProperties;
    // 截断 description
    if (compressed.description) {
      compressed.description = compressDescription(compressed.description);
    }
    // 递归处理嵌套 properties
    if (compressed.properties) {
      compressed.properties = compressProperties(compressed.properties, depth + 1);
    }
    // 处理 items（数组类型）
    if (compressed.items && typeof compressed.items === 'object') {
      if (compressed.items.properties) {
        compressed.items.properties = compressProperties(compressed.items.properties, depth + 1);
      }
      if (compressed.items.description) {
        compressed.items.description = compressDescription(compressed.items.description);
      }
    }
    result[key] = compressed;
  }
  return result;
}

/**
 * 压缩 MCP 工具的 inputSchema，防止撑爆上下文
 * - 移除 $schema/$ref/definitions/additionalProperties 等冗余字段
 * - 截断过长的 description
 * - 限制嵌套深度
 * - 限制参数数量（超出部分截断）
 */
function compressMcpSchema(schema) {
  if (!schema || typeof schema !== 'object') return { type: 'object', properties: {} };
  const { $schema, $ref, definitions, additionalProperties, ...rest } = schema;
  if (!rest.type) rest.type = 'object';
  if (rest.description) rest.description = compressDescription(rest.description);
  if (rest.properties) {
    rest.properties = compressProperties(rest.properties, 0);
    const propKeys = Object.keys(rest.properties);
    if (propKeys.length > MCP_SCHEMA_MAX_PARAMS) {
      // 超出参数上限，截断并合并为 additionalParams
      const kept = propKeys.slice(0, MCP_SCHEMA_MAX_PARAMS);
      const truncated = propKeys.slice(MCP_SCHEMA_MAX_PARAMS);
      const newProps = {};
      kept.forEach(k => { newProps[k] = rest.properties[k]; });
      newProps.additionalParams = {
        type: 'object',
        description: t('toolExec.additionalParamsDesc', { count: truncated.length, names: truncated.join(', ').slice(0, 100) })
      };
      rest.properties = newProps;
    }
  }
  return rest;
}

Promise.resolve();

/**
 * 从 Agent 拉取 MCP 工具列表并动态注入到 RAW_TOOLS 和 TOOL_HANDLERS
 * Agent 未连通或不支持 MCP 时自动跳过
 */
export async function loadMcpTools() {
  // 互斥锁：等待上一次操作完成
  const prevLock = mcpLoadLock;
  let releaseLock;
  mcpLoadLock = new Promise(resolve => { releaseLock = resolve; });
  await prevLock;

  try {
    // 检查全局 MCP 开关
    const { mcpEnabled } = await chrome.storage.local.get(['mcpEnabled']);
    if (mcpEnabled !== true) {
      logger.debug('[Background] MCP globaltoggleclosed,skip toolload');
      return 0;
    }

    // 先清理之前注册的 MCP 工具
    unloadMcpToolsInternal();

    // 并行获取工具列表和服务器状态
    const [toolsResult, serversResult] = await Promise.all([
      AgentClient.getMcpTools(),
      AgentClient.getMcpServers()
    ]);

    if (!toolsResult.success || !toolsResult.tools || toolsResult.tools.length === 0) {
      logger.debug('[Background] no available MCP tool');
      return 0;
    }

    // 构建已禁用服务器的 ID 集合
    const disabledServerIds = new Set();
    if (serversResult?.servers) {
      for (const server of serversResult.servers) {
        if (server.enabled === false) {
          disabledServerIds.add(server.id);
        }
      }
    }

    let registered = 0;
    for (const tool of toolsResult.tools) {
      if (disabledServerIds.has(tool.serverId)) {
        logger.debug(`[Background] skip disabled MCP server "${tool.serverName}"  tool: ${tool.name}`);
        continue;
      }

      const toolId = `mcp_${tool.serverId}_${tool.name}`;
      if (mcpToolIds.has(toolId)) continue;

      const rawToolDef = {
        id: toolId,
        category: 'mcp',
        execution: 'background',
        parallelizable: true,
        requiresConfirmation: false,
        type: 'function',
        function: {
          name: toolId,
          description: compressDescription(`[MCP:${tool.serverName}] ${tool.description || tool.name}`, 200),
          parameters: compressMcpSchema(tool.inputSchema)
        }
      };
      RAW_TOOLS.push(rawToolDef);
      BUILTIN_TOOLS.push({ id: rawToolDef.id, type: rawToolDef.type, function: rawToolDef.function });
      TOOL_EXECUTION_MAP[toolId] = 'background';
      TOOL_HANDLERS[toolId] = async (args, toolCallId) => {
        const result = await AgentClient.callMcpTool(tool.serverId, tool.name, args);
        return { success: result.success, content: result.content || result.error || '', tool_call_id: toolCallId };
      };
      mcpToolIds.add(toolId);
      mcpToolMetaMap.set(toolId, { serverId: tool.serverId, serverName: tool.serverName, toolName: tool.name });
      registered++;
    }

    rebuildBgHandlers();

    const rawToolById = new Map(RAW_TOOLS.map(item => [item.id, item]));
    const mcpToolsForUI = toolsResult.tools
      .filter(t => !disabledServerIds.has(t.serverId))
      .map(t => {
        const id = `mcp_${t.serverId}_${t.name}`;
        let estimatedTokens = 0;
        try {
          const rawDef = rawToolById.get(id);
          if (rawDef) {
            const { id: _ignoredId, ...clean } = rawDef;
            estimatedTokens = estimateTokens(JSON.stringify(clean));
          }
        } catch { /* 估算失败由侧边栏兜底 */ }
        return {
          id,
          name: t.name,
          description: `[MCP:${t.serverName}] ${t.description || t.name}`,
          category: 'mcp',
          execution: 'background',
          parallelizable: true,
          requiresConfirmation: false,
          enabled: true,
          serverId: t.serverId,
          serverName: t.serverName,
          estimatedTokens
        };
      });
    await chrome.storage.local.set({ mcpTools: mcpToolsForUI });

    logger.debug(`[Background] loaded ${registered}  MCP tool`);
    return registered;
  } catch (err) {
    logger.warn('[Background] load MCP tool failed (Agent may not be supported MCP):', err.message);
    return 0;
  } finally {
    releaseLock();
  }
}

/**
 * 清理所有动态注册的 MCP 工具（内部版本，不加锁，由 loadMcpTools 调用）
 */
function unloadMcpToolsInternal() {
  for (const toolId of mcpToolIds) {
    let idx = RAW_TOOLS.findIndex(t => t.id === toolId);
    if (idx >= 0) RAW_TOOLS.splice(idx, 1);
    idx = BUILTIN_TOOLS.findIndex(t => t.id === toolId);
    if (idx >= 0) BUILTIN_TOOLS.splice(idx, 1);
    delete TOOL_EXECUTION_MAP[toolId];
    delete TOOL_HANDLERS[toolId];
  }
  mcpToolIds.clear();
  mcpToolMetaMap.clear();
  rebuildBgHandlers();
  chrome.storage.local.remove('mcpTools');
}

/**
 * 清理所有动态注册的 MCP 工具（公开版本，带互斥锁）
 */
export async function unloadMcpTools() {
  const prevLock = mcpLoadLock;
  let releaseLock;
  mcpLoadLock = new Promise(resolve => { releaseLock = resolve; });
  await prevLock;
  try {
    unloadMcpToolsInternal();
  } finally {
    releaseLock();
  }
}

/**
 * 获取 MCP 工具的注册元信息（serverId / serverName / 原始工具名），未注册时返回 null
 * @param {string} toolId
 * @returns {{serverId: string, serverName: string, toolName: string}|null}
 */
export function getMcpToolMetaById(toolId) {
  return mcpToolMetaMap.get(toolId) || null;
}

/**
 * 获取指定 MCP 服务下的全部已注册工具 ID（服务 → 工具集反查）
 * @param {Iterable<string>|null} serverIds
 * @returns {string[]}
 */
export function getMcpToolIdsForServers(serverIds) {
  if (!serverIds) return [];
  const idSet = serverIds instanceof Set ? serverIds : new Set(serverIds);
  if (idSet.size === 0) return [];
  const ids = [];
  for (const [toolId, meta] of mcpToolMetaMap) {
    if (idSet.has(meta.serverId)) ids.push(toolId);
  }
  return ids;
}

// ==================== 会话级强制 MCP 服务（/ 触发器手动指定） ====================
// 用户通过 / 手动指定 MCP 服务后，该服务的全部工具随本次请求强制下发（绕过关闭/排除列表）。
// 主请求由 background CALL_API 写入；同一会话内的澄清重筛（react-loop）读取，
// 保证强制工具不会在预筛选/重筛环节被丢弃。不在请求完成时清除：
// 会话恢复（RESUME_REACT）复用同一 sessionId，恢复时仍需感知强制服务；
// 条目在下一次 CALL_API 未携带强制服务时被覆盖/移除。
const sessionForcedMcpServers = new Map();

/**
 * 记录会话强制下发的 MCP 服务（传空值表示清除该会话的强制状态）
 * @param {string} sessionId
 * @param {string[]|null} serverIds
 */
export function setSessionForcedMcpServers(sessionId, serverIds) {
  if (!sessionId) return;
  if (Array.isArray(serverIds) && serverIds.length > 0) {
    sessionForcedMcpServers.set(sessionId, [...serverIds]);
  } else {
    sessionForcedMcpServers.delete(sessionId);
  }
}

/**
 * 读取会话强制下发的 MCP 服务列表（无则返回 null）
 * @param {string} sessionId
 * @returns {string[]|null}
 */
export function getSessionForcedMcpServers(sessionId) {
  return sessionId ? (sessionForcedMcpServers.get(sessionId) || null) : null;
}

/**
 * 将「强制下发的 MCP 服务」工具补回工具集（预筛选可能将其丢弃）
 * @param {Array} selectedTools - 预筛选后的工具列表
 * @param {Array} fullTools - 预筛选前的全量工具列表
 * @param {string[]|null} serverIds - 强制下发的 MCP 服务 ID 列表
 * @returns {Array} 补回后的工具列表
 */
export function mergeForcedMcpTools(selectedTools, fullTools, serverIds) {
  if (!Array.isArray(serverIds) || serverIds.length === 0) return selectedTools;
  const forcedToolIds = new Set(getMcpToolIdsForServers(serverIds));
  if (forcedToolIds.size === 0) return selectedTools;
  const existing = new Set(selectedTools.map(t => t.id));
  const merged = [...selectedTools];
  for (const tool of fullTools) {
    if (forcedToolIds.has(tool.id) && !existing.has(tool.id)) merged.push(tool);
  }
  return merged;
}

/**
 * 重建 BG_HANDLERS（RAW_TOOLS 变化后需要重新派生）
 */
function rebuildBgHandlers() {
  for (const key of Object.keys(BG_HANDLERS)) {
    delete BG_HANDLERS[key];
  }
  // 同步重建 PARALLELIZABLE_TOOLS / PARALLELIZABLE_ACTION_MAP / CONFIRMATION_REQUIRED_TOOLS，确保 MCP 工具也被纳入
  PARALLELIZABLE_TOOLS.clear();
  CONFIRMATION_REQUIRED_TOOLS.clear();
  for (const key of Object.keys(PARALLELIZABLE_ACTION_MAP)) delete PARALLELIZABLE_ACTION_MAP[key];
  for (const tool of RAW_TOOLS) {
    if (tool.execution === 'background' && TOOL_HANDLERS[tool.id]) {
      BG_HANDLERS[tool.id] = TOOL_HANDLERS[tool.id];
    }
    if (tool.parallelizable) PARALLELIZABLE_TOOLS.add(tool.id);
    if (Array.isArray(tool.parallelizableActions) && tool.parallelizableActions.length > 0) {
      PARALLELIZABLE_ACTION_MAP[tool.id] = new Set(tool.parallelizableActions.map(a => String(a).toLowerCase()));
    }
    if (tool.requiresConfirmation) CONFIRMATION_REQUIRED_TOOLS.add(tool.id);
  }
}

// ==================== RAG 知识库工具动态注册 ====================

// 已动态注册的 RAG 工具 ID 集合（用于去重和清理）
const ragToolIds = new Set();

// 互斥锁：防止 loadRagTools / unloadRagTools 并发执行
let ragLoadLock = null;

/**
 * knowledge_search - 检索知识库（指定 collectionId 时只搜该库，否则跨库检索）
 */
async function executeKnowledgeSearch(args, toolCallId) {
  const { query, collectionId, topK } = args || {};
  if (!query || !String(query).trim()) {
    return makeResult(false, t('toolExec.knowledgeQueryRequired'), { tool_call_id: toolCallId });
  }

  const params = { query: String(query) };
  if (collectionId) {
    // 停用库对 LLM 不可见：knowledge_list 不展示，指名调用（历史上下文/注入夹带 ID）直接拒绝
    const disabledMsg = await getDisabledCollectionMessage(collectionId, 'toolExec.knowledgeSearchDisabled');
    if (disabledMsg) {
      return makeResult(false, disabledMsg, { tool_call_id: toolCallId });
    }
    params.collectionIds = [collectionId];
  }
  if (topK) params.topK = topK;

  const res = await AgentClient.ragSearch(params);
  if (!res || res.success !== true) {
    return makeResult(false, t('toolExec.knowledgeSearchFailed', { error: res?.error || t('toolExec.unknownError') }), { tool_call_id: toolCallId });
  }

  const results = Array.isArray(res.results) ? res.results : [];
  if (results.length === 0) {
    return makeResult(true, t('toolExec.knowledgeSearchNoResult', { query: String(query) }), { tool_call_id: toolCallId });
  }

  const lines = results.map((r, i) => {
    const meta = r.metadata || {};
    const source = meta.documentName || meta.source || '';
    const sourcePart = source ? t('toolExec.knowledgeSourcePart', { source }) : '';
    const score = typeof r.score === 'number' ? r.score.toFixed(3) : '-';
    return `${t('toolExec.knowledgeResultHeader', { index: i + 1, score, sourcePart })}\n${r.content || ''}`;
  });
  return makeResult(true, t('toolExec.knowledgeSearchResult', { count: results.length, results: lines.join('\n\n') }), { tool_call_id: toolCallId });
}

/**
 * 停用库检查（LLM 工具侧过滤，指名 collectionId 时使用）
 * fail-open：列表拉取失败（代理不可用等）时放行，由后续调用自然报错，避免状态查询抖动误伤检索
 * @param {string} collectionId
 * @param {string} messageKey - 命中停用库时的 i18n 拒绝文案 key
 * @returns {Promise<string|null>} 停用时返回拒绝文案，否则 null
 */
async function getDisabledCollectionMessage(collectionId, messageKey) {
  try {
    const res = await AgentClient.ragListCollections();
    if (!res || res.success !== true) return null;
    const target = (Array.isArray(res.collections) ? res.collections : []).find(c => c.id === collectionId);
    if (target && target.enabled === false) return t(messageKey);
  } catch {
    // fail-open：状态查询失败不阻断后续调用
  }
  return null;
}

/**
 * knowledge_ingest - 导入内容到知识库（text/file/url）
 */
async function executeKnowledgeIngest(args, toolCallId, sessionId = null) {
  const { collectionId, type, content, name, metadata } = args || {};
  if (!collectionId || !type || !content) {
    return makeResult(false, t('toolExec.knowledgeIngestParamsRequired'), { tool_call_id: toolCallId });
  }

  // 停用库禁止 LLM 导入（与检索同一可见性语义；用户可在设置页「知识库」手动导入）
  const disabledMsg = await getDisabledCollectionMessage(collectionId, 'toolExec.knowledgeIngestDisabled');
  if (disabledMsg) {
    return makeResult(false, disabledMsg, { tool_call_id: toolCallId });
  }

  // 按来源类型映射到 agent ingest 接口字段
  let payload;
  if (type === 'text') {
    payload = { type, content, name, metadata };
  } else if (type === 'file') {
    payload = { type, path: content, metadata };
  } else if (type === 'url') {
    payload = { type, url: content, metadata };
  } else {
    return makeResult(false, t('toolExec.knowledgeIngestBadType', { type }), { tool_call_id: toolCallId });
  }

  // 带会话作用域：type=file 时代理端按该会话目录做沙箱校验，
  // 否则会话绑定目录里的文件会被判成越界（会话绑定故意不写 allowedPaths）
  const res = await AgentClient.ragIngest(collectionId, payload, sessionId);
  if (!res || res.success !== true) {
    return makeResult(false, t('toolExec.knowledgeIngestFailed', { error: res?.error || t('toolExec.unknownError') }), { tool_call_id: toolCallId });
  }

  return makeResult(true, t('toolExec.knowledgeIngestSuccess', { name: res.name || name || '', chunks: res.chunkCount || 0 }), { tool_call_id: toolCallId });
}

/**
 * knowledge_list - 列出知识库及文档数
 */
async function executeKnowledgeList(args, toolCallId) {
  const res = await AgentClient.ragListCollections();
  if (!res || res.success !== true) {
    return makeResult(false, t('toolExec.knowledgeListFailed', { error: res?.error || t('toolExec.unknownError') }), { tool_call_id: toolCallId });
  }

  // 停用库不展示给模型（对模型完全不可见；用户仍可在 @ 选择器中手动引用）
  const collections = (Array.isArray(res.collections) ? res.collections : []).filter(c => c.enabled !== false);
  if (collections.length === 0) {
    return makeResult(true, t('toolExec.knowledgeListEmpty'), { tool_call_id: toolCallId });
  }

  const lines = collections.map(c => t('toolExec.knowledgeListItem', {
    name: c.name || c.id,
    id: c.id,
    docs: c.documentCount || 0,
    chunks: c.chunkCount || 0
  }));
  return makeResult(true, t('toolExec.knowledgeListResult', { count: collections.length, list: lines.join('\n') }), { tool_call_id: toolCallId });
}

/**
 * RAG 工具 handler 注册表（独立持有引用，unload 仅删除 TOOL_HANDLERS 中的登记，便于重新注册）
 * 导出供单测直接调用（test/unit/knowledge-disabled-tools.unit.test.js）
 */
export const RAG_TOOL_HANDLERS = {
  knowledge_search: executeKnowledgeSearch,
  knowledge_ingest: executeKnowledgeIngest,
  knowledge_list: executeKnowledgeList
};

/**
 * 检测当前活跃 Agent 是否支持 RAG（GET /api/status 的 ragAvailable）
 * /api/status 免认证；5 秒超时避免阻塞
 */
async function checkAgentRagAvailable() {
  const result = await chrome.storage.local.get(['pairedAgents', 'activeAgentId']);
  const agents = result.pairedAgents || [];
  const active = agents.find(a => a.id === result.activeAgentId);
  if (!active) return false;

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    const response = await fetch(`${active.url}/api/status`, { signal: controller.signal, cache: 'no-cache' });
    clearTimeout(timeoutId);
    if (!response.ok) return false;
    const data = await response.json();
    return data?.ragAvailable === true;
  } catch (err) {
    logger.debug('[Background] RAG availability check failed:', err.message);
    return false;
  }
}

/**
 * 加载并动态注册 RAG 工具（ragEnabled=true 且 Agent 支持 RAG 时）
 * 与 MCP 工具注册模式一致：注入 RAW_TOOLS / BUILTIN_TOOLS / TOOL_EXECUTION_MAP / TOOL_HANDLERS
 */
export async function loadRagTools() {
  const prevLock = ragLoadLock;
  let releaseLock;
  ragLoadLock = new Promise(resolve => { releaseLock = resolve; });
  await prevLock;

  try {
    const { ragEnabled } = await chrome.storage.local.get(['ragEnabled']);
    if (ragEnabled !== true) {
      unloadRagToolsInternal();
      logger.debug('[Background] RAG globaltoggleclosed,skip toolload');
      return 0;
    }

    unloadRagToolsInternal();

    const available = await checkAgentRagAvailable();
    if (!available) {
      logger.debug('[Background] Agent RAG not available, skip tool load');
      return 0;
    }

    for (const tool of RAG_TOOLS) {
      RAW_TOOLS.push(tool);
      BUILTIN_TOOLS.push({ id: tool.id, type: tool.type, function: tool.function });
      TOOL_EXECUTION_MAP[tool.id] = 'background';
      TOOL_HANDLERS[tool.id] = RAG_TOOL_HANDLERS[tool.id];
      ragToolIds.add(tool.id);
    }

    rebuildBgHandlers();
    syncRagToolsToStorage();
    logger.debug(`[Background] loaded ${ragToolIds.size} RAG tool`);
    return ragToolIds.size;
  } catch (err) {
    logger.warn('[Background] load RAG tool failed:', err.message);
    return 0;
  } finally {
    releaseLock();
  }
}

/**
 * 清理所有动态注册的 RAG 工具（内部版本，不加锁，由 loadRagTools 调用）
 */
function unloadRagToolsInternal() {
  for (const toolId of ragToolIds) {
    let idx = RAW_TOOLS.findIndex(t => t.id === toolId);
    if (idx >= 0) RAW_TOOLS.splice(idx, 1);
    idx = BUILTIN_TOOLS.findIndex(t => t.id === toolId);
    if (idx >= 0) BUILTIN_TOOLS.splice(idx, 1);
    delete TOOL_EXECUTION_MAP[toolId];
    delete TOOL_HANDLERS[toolId];
  }
  ragToolIds.clear();
  rebuildBgHandlers();
  syncRagToolsToStorage();
}

/**
 * 同步 RAG 工具注册状态到 storage（供侧边栏工具配置弹窗读取，与 mcpTools 模式一致）
 */
function syncRagToolsToStorage() {
  const tools = RAG_TOOLS
    .filter(t => ragToolIds.has(t.id))
    .map(t => ({
      id: t.id,
      name: t.function?.name || t.id,
      description: t.function?.description || '',
      category: t.category || 'knowledge',
      execution: t.execution || 'background',
      parallelizable: t.parallelizable !== false,
      requiresConfirmation: t.requiresConfirmation || false,
      enabled: true
    }));
  chrome.storage.local.set({ ragTools: tools }).catch(() => {});
}

/**
 * 清理所有动态注册的 RAG 工具（公开版本，带互斥锁）
 */
export async function unloadRagTools() {
  const prevLock = ragLoadLock;
  let releaseLock;
  ragLoadLock = new Promise(resolve => { releaseLock = resolve; });
  await prevLock;
  try {
    unloadRagToolsInternal();
  } finally {
    releaseLock();
  }
}

// ==================== Sensitive Operation Audit Log ====================
// appendAuditLog / recordToolStats 已迁至 activity-store.js（PERF-08）：
// 旧内联实现每次写入全数组/全对象 get→改→set，且并行工具组下读-改-写跨 await 交错会丢更新；
// 新实现为内存权威态 + 防抖合并落盘，关键审计（Cookie/清数据/删文件/拒绝命令）即时刷。

// Agent 连通性缓存（按 agentId 隔离，避免切换代理后命中旧缓存）
const agentConnectivityCacheMap = new Map(); // Map<agentId, { connected: boolean, checkedAt: number }>
const AGENT_CACHE_TTL = 30000; // 30 秒内复用缓存

export function clearAgentConnectivityCache(agentId) {
  if (agentId) {
    agentConnectivityCacheMap.delete(agentId);
  } else {
    agentConnectivityCacheMap.clear();
  }
}

/**
 * 检测 Agent 是否真正连通（storage 有凭据且服务可达）
 * 有缓存时直接返回，避免每次调用都发网络请求
 */
async function checkAgentConnectivity() {
  // 第一步：检查 storage 是否有已配对的活跃代理
  const result = await chrome.storage.local.get(['pairedAgents', 'activeAgentId']);
  const agents = result.pairedAgents || [];
  const active = agents.find(a => a.id === result.activeAgentId);

  if (!active) {
    agentConnectivityCacheMap.clear();
    AgentClient.setAgentReachable('__global__', false);
    return false;
  }

  // 第二步：检查缓存（按 agentId 隔离）
  const now = Date.now();
  const cached = agentConnectivityCacheMap.get(active.id);
  if (cached && cached.connected !== null && (now - cached.checkedAt) < AGENT_CACHE_TTL) {
    return cached.connected;
  }

  // 第三步：有凭据，但需确认代理服务是否可达（5 秒超时，给远程代理充足时间）
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    const response = await fetch(`${active.url}/api/status`, {
      signal: controller.signal,
      cache: 'no-cache'
    });
    clearTimeout(timeoutId);
    const connected = response.ok;
    agentConnectivityCacheMap.set(active.id, { connected, checkedAt: now });
    AgentClient.setAgentReachable(active.id, connected);
    console.log('[Background] Agent connectivity check:', connected ? 'reachable' : 'unreachable (status=' + response.status + ')');
    return connected;
  } catch (err) {
    agentConnectivityCacheMap.set(active.id, { connected: false, checkedAt: now });
    AgentClient.setAgentReachable(active.id, false);
    console.log('[Background] Agent connectivity check: unreachable (' + (err.name === 'AbortError' ? 'timeout' : err.message) + ')');
    return false;
  }
}

/**
 * 获取启用的工具列表
 * 会自动隐藏不可用的工具（如 Agent 未连通时隐藏 agent_* 工具）
 * MCP 工具按「服务级开关」（deny-list）判定：不在关闭/排除列表中的服务整体开放；
 * 用户通过 / 手动指定的服务（forcedMcpServerIds）强制下发，绕过两个列表
 * @param {string[]|null} agentToolIds - Agent 指定的工具 ID 列表，null = 使用全局 enabledTools
 * @param {string|null} agentId - Agent ID
 * @param {string[]|null} agentSkillIds - Agent 绑定的技能名称列表，非空时自动包含 skill 工具
 * @param {string[]|null} forcedMcpServerIds - 手动指定（/ 触发器）强制下发的 MCP 服务 ID 列表
 * @param {string[]|null} agentMcpExcludedServerIds - Agent 编辑器排除的 MCP 服务 ID 列表
 * @param {{assumeAgentConnected?: boolean}} [options] - assumeAgentConnected：跳过连通性探测，
 *   按「代理可用」下发工具。只给子助手派发这类「父任务已经在用这些工具」的场景用：
 *   探测一次超时就把整组 agent_* / knowledge_* 工具摘掉，会让子助手凭空变成无工具问答
 */
export async function getTools(agentToolIds = null, agentId = null, agentSkillIds = null, forcedMcpServerIds = null, agentMcpExcludedServerIds = null, options = {}) {
  return new Promise((resolve) => {
    const agentToolsKey = `agentEnabledTools_${agentId || 'default'}`;
    const agentMcpClosedKey = `agentMcpClosedServers_${agentId || 'default'}`;
    chrome.storage.local.get([agentToolsKey, 'enabledTools', 'enableImageInput', 'pairedAgents', 'enableToolPreselect', 'completionVerificationConfig', agentMcpClosedKey, 'webSearchConfig'], async (result) => {
      // 优先读取 agent-specific key。
      // 旧的全局 enabledTools 只是 default 助手的历史基线，只有「当前就是 default 作用域」
      // 时才可以拿它兜底：指定了具体助手（尤其子助手）却没有自己的键时，用别的助手的
      // 关闭项去取交集，会把本助手已勾选的工具整组清零 —— 现场表现就是子助手明明
      // 配了工具，执行时却报「没有工具」（随后降级成无工具的普通问答）。
      const isDefaultAgentScope = !agentId || agentId === 'default';
      let enabledTools = result[agentToolsKey];
      if (!Array.isArray(enabledTools) && isDefaultAgentScope) enabledTools = result.enabledTools;

      // 配置缺失（从未保存过）或数据非法时，使用默认值（全部启用）；
      // 空数组是用户显式保存的「全部禁用」，必须尊重，不能回落为全启用
      if (!Array.isArray(enabledTools)) {
        // web_search 为功能开关 + 工具配置勾选的可选工具，不随默认全量启用自动打开
        enabledTools = BUILTIN_TOOLS.filter(t => t.id !== 'web_search').map(t => t.id);
        console.log('[Background] tool configuration not found, using default value (all enabled except opt-in tools)');
      }

      // 旧工具名迁移：合并前的工具名映射到合并后的新工具名
      const TOOL_NAME_MIGRATION = {
        open_tab: 'manage_tab', switch_tab: 'manage_tab', close_tab: 'manage_tab',
        reload_tab: 'manage_tab', navigate_back_forward: 'manage_tab',
        search_bookmarks: 'search_browser_data', search_history: 'search_browser_data',
        agent_trash: 'agent_file', agent_list_trash: 'agent_file', agent_restore_trash: 'agent_file',
        ai_agent_list: 'manage_agent', ai_agent_switch: 'manage_agent',
        manage_ai_agent: 'manage_agent',
        dispatch_sub_agent: 'dispatch_task',
        search_conversation_memory: 'search_chats',
        preview_ui_prototype: 'preview_ui',
        agent_read_file: 'agent_file', agent_write_file: 'agent_file', agent_list_dir: 'agent_file', agent_delete_file: 'agent_file', agent_download_file: 'agent_file',
        agent_search_files: 'agent_search', agent_search_content: 'agent_search',
        agent_skill_load: 'agent_skill', agent_workflow_run: 'agent_skill',
        click_element: 'interact_element', hover_element: 'interact_element',
        // 方案C工具名简化迁移
        agent_exec_command: 'agent_exec',
        get_page_content: 'page_content', get_iframe_content: 'iframe_content',
        get_tabs: 'list_tabs',
        wait_for_element: 'wait_element', wait_for_navigation: 'wait_navigation',
        query_interactive_elements: 'query_elements',
        scroll_and_collect: 'scroll_collect', // drag_and_drop/drag_drop 已删除，陈旧 ID 被 BUILTIN_TOOLS 过滤自然丢弃
        show_notification: 'notify', generate_qrcode: 'qrcode',
        clear_page_data: 'manage_cookies', clear_data: 'manage_cookies', search_chat_history: 'search_chats',
        ui_prototype: 'preview_ui',
        // read_document_image → read_image 泛化改名：旧 ID 必须迁移，
        // 否则曾显式保存勾选的老用户存储里是旧 ID，新工具不再下发且下次保存时被宇宙清洗不可自愈
        read_document_image: 'read_image',
      };
      let migrated = false;
      enabledTools = enabledTools.map(id => {
        if (TOOL_NAME_MIGRATION[id]) { migrated = true; return TOOL_NAME_MIGRATION[id]; }
        return id;
      });
      // 去重（多个旧工具映射到同一新工具）
      enabledTools = [...new Set(enabledTools)];
      if (migrated) console.log('[Background] detected old tool name,migrated to merged new tool name');

      // 如果 Agent 指定了工具列表，先迁移旧工具名再与全局启用列表取交集
      const migratedAgentToolIds = Array.isArray(agentToolIds)
        ? [...new Set(agentToolIds.map(id => TOOL_NAME_MIGRATION[id] || id))]
        : agentToolIds;
      const finalToolIds = migratedAgentToolIds ? enabledTools.filter(id => migratedAgentToolIds.includes(id)) : enabledTools;
      if (agentToolIds) {
        console.log(`[Background] tool filter: ${enabledTools.length} global → ${finalToolIds.length} final`);
        // 助手显式配了工具却被交集清空：这种静默降级会让子助手退化成无工具问答，
        // 表面现象是「明明有工具却说没有工具」，必须留一条可排查的痕迹
        if (finalToolIds.length === 0 && Array.isArray(migratedAgentToolIds) && migratedAgentToolIds.length > 0) {
          console.warn(`[Background] tool filter emptied agent tools: agentId=${agentId || 'default'}, configured=${migratedAgentToolIds.join(',')}, baseEnabled=${enabledTools.join(',')}`);
        }
      }

      // 如果 Agent 绑定了技能，自动加入技能工具（agent_skill）
      const hasSkillIds = agentSkillIds != null && Array.isArray(agentSkillIds) && agentSkillIds.length > 0;
      if (hasSkillIds) {
        if (!finalToolIds.includes('agent_skill')) {
          finalToolIds.push('agent_skill');
          console.log('[Background] auto-adding skill tool: agent_skill');
        }
      }

      // RAG 知识库工具：首次向用户引入前自动加入；侧边栏完成引入（ragToolsIntroduced）后
      // 完全跟随用户在工具配置弹窗中的勾选，取消勾选持久生效
      if (ragToolIds.size > 0) {
        const { ragToolsIntroduced } = await chrome.storage.local.get(['ragToolsIntroduced']);
        if (ragToolsIntroduced !== true) {
          for (const tid of ragToolIds) {
            if (!finalToolIds.includes(tid)) finalToolIds.push(tid);
          }
          console.log(`[Background] auto-adding ${ragToolIds.size} RAG knowledge tools (not yet introduced)`);
        }
      }

      // 读取图片识别开关状态
      const visionEnabled = result.enableImageInput === true;

      // 联网搜索：需同时满足「配置页总开关开启」+「搜索供应商配置完整」+「工具配置中勾选」才下发
      const webSearchCfg = normalizeWebSearchConfig(result.webSearchConfig);
      const webSearchEnabled = webSearchCfg.enabled === true;
      const webSearchConfigured = isWebSearchConfigured({
        ...webSearchCfg,
        apiKey: decodeSecret(webSearchCfg.apiKey) || '',
      });
      const webSearchAvailable = webSearchEnabled && webSearchConfigured;

      // 读取子任务工具筛选（复用 enableToolPreselect 开关）
      const enableToolPreselect = result.enableToolPreselect === true;
      console.log('[Background] getTools - enableToolPreselect:', enableToolPreselect);
      // M-new-1：完成度校验开关——仅开启时才向 plan_task 下发 doneCriteria schema（关=逐字节基线）
      const completionVerificationEnabled = result.completionVerificationConfig && result.completionVerificationConfig.enabled === true;
      
      // 检测 Agent 是否真正连通（不仅检查凭据，还要确认服务可达）
      // 子助手派发路径跳过这次探测：父任务此刻正在使用同一批工具，一次 5s 超时
      // （长任务把代理压满时很容易超时）不该把子助手的工具整组摘掉
      const agentConnected = options.assumeAgentConnected === true
        ? true
        : await checkAgentConnectivity();
      
      // 配对代理数量：小于 2 个时，隐藏代理管理工具（无需切换/查询）
      const pairedCount = (result.pairedAgents || []).length;
      
      console.log(`[Background] tool configuration: ${finalToolIds.length} enable, Agent=${agentConnected}, image recognition=${visionEnabled}`);
      
      // 读取 MCP 全局开关和 Agent 连接状态
      const { mcpEnabled, skillsEnabled } = await chrome.storage.local.get(['mcpEnabled', 'skillsEnabled']);

      // MCP 服务级开关判定集（deny-list 模型）：
      // - closed：用户在工具配置弹窗关闭的服务（agentMcpClosedServers_${agentId}）
      // - excluded：助手编辑器排除的服务（agent.mcpExcludedServerIds 随消息传入）
      // - forced：/ 触发器手动指定的服务，强制下发并绕过前两者
      const closedMcpServerIds = new Set(Array.isArray(result[agentMcpClosedKey]) ? result[agentMcpClosedKey] : []);
      const excludedMcpServerIds = new Set(Array.isArray(agentMcpExcludedServerIds) ? agentMcpExcludedServerIds : []);
      const forcedMcpServerIdSet = new Set(Array.isArray(forcedMcpServerIds) ? forcedMcpServerIds : []);

      const filteredTools = BUILTIN_TOOLS
        .filter(tool => {
          // MCP 工具按服务级开关判定，不再参与 enabledTools 勾选过滤
          if (tool.id.startsWith('mcp_')) return true;
          return finalToolIds.includes(tool.id);
        })
        .filter(tool => {
          // Agent 未连通时，隐藏所有 agent_* 工具
          if (tool.id.startsWith('agent_') && !agentConnected) return false;
          // 图片识别总开关关闭时，不下发图片深读工具（无源可读，按需传递省 token）
          if (tool.id === 'read_image' && !visionEnabled) return false;
          // 联网搜索总开关关闭或供应商未配置完成时不下发
          if (tool.id === 'web_search' && !webSearchAvailable) return false;
          // 配对代理不足 2 个时，隐藏代理管理工具
          if (tool.id === 'manage_agent' && pairedCount < 2) return false;
          // Skill 全局开关关闭时，过滤掉 Skill 工具
          if (tool.id === 'agent_skill' && skillsEnabled === false) return false;
          // MCP 工具：全局开关关闭 / Agent 未连通 / 未注册 / 服务被关闭或排除时过滤
          if (tool.id.startsWith('mcp_')) {
            if (mcpEnabled !== true || !agentConnected) return false;
            if (!mcpToolIds.has(tool.id)) return false;
            const meta = mcpToolMetaMap.get(tool.id);
            if (meta) {
              // 手动指定（/ 触发器）的服务强制下发，绕过关闭/排除列表
              if (forcedMcpServerIdSet.has(meta.serverId)) return true;
              if (closedMcpServerIds.has(meta.serverId)) return false;
              if (excludedMcpServerIds.has(meta.serverId)) return false;
            }
            return true;
          }
          // RAG 知识库工具：未动态注册（开关关闭 / Agent 不支持 RAG）或 Agent 未连通时过滤
          if (tool.id.startsWith('knowledge_')) {
            if (!ragToolIds.has(tool.id) || !agentConnected) return false;
          }
          return true;
        });

      const tools = filteredTools.map(tool => {
          // 深拷贝避免修改原始 BUILTIN_TOOLS
          const cloned = JSON.parse(JSON.stringify(tool));

          // capture_page 工具：根据图片识别开关动态调整 action 枚举
          if (tool.id === 'capture_page') {
            const actionProp = cloned.function.parameters.properties.action;
            if (!visionEnabled) {
              // 关闭图片识别时，仅保留 download 模式
              actionProp.enum = ['download'];
              actionProp.description = t('toolExec.captureDownloadAction');
              actionProp.default = 'download';
              cloned.function.description = t('toolExec.captureDownloadDesc');
            }
          }

          // debug_page 工具：关闭图片识别时，screenshotMode 仅保留 download
          if (tool.id === 'debug_page') {
            const modeProp = cloned.function.parameters.properties.screenshotMode;
            if (!visionEnabled) {
              modeProp.enum = ['download'];
              modeProp.description = t('toolExec.debugCaptureDownloadAction');
              modeProp.default = 'download';
              cloned.function.description = cloned.function.description.replace(
                DEBUG_SCREENSHOT_DESC_ANALYZE,
                DEBUG_SCREENSHOT_DESC_DOWNLOAD
              );
            }
          }

          // plan_task 工具：工具预筛选开关开启 且 工具数超过阈值时，动态添加 requiredTools 参数
          if (tool.id === 'plan_task') {
            // 预筛选阈值为固定常量（非配置项），统一引用 PRESELECT_MIN_TOOL_COUNT
            const preselectMinToolCount = PRESELECT_MIN_TOOL_COUNT;
            const shouldAddRequiredTools = enableToolPreselect && filteredTools.length > preselectMinToolCount;
            console.log('[Background] getTools - processing plan_task, enableToolPreselect:', enableToolPreselect, 'toolCount:', filteredTools.length, 'threshold:', preselectMinToolCount, 'shouldAdd:', shouldAddRequiredTools);
            if (shouldAddRequiredTools) {
              // 1. 修改 plan_task 描述，强引导大模型填写 requiredTools
              cloned.function.description = t('toolExec.planTaskDesc');

              // 2. 添加 requiredTools 参数，并在描述中列出可用工具ID帮助选择
              const subtaskItemProps = cloned.function.parameters.properties.subtasks.items.properties;
              subtaskItemProps.requiredTools = {
                type: 'array',
                items: { type: 'string' },
                description: t('toolExec.requiredToolsDesc', { tools: filteredTools.map(t => t.id).join(', ') })
              };

              // 3. 将 requiredTools 加入 required 数组，强制大模型必须填写
              const requiredArr = cloned.function.parameters.properties.subtasks.items.required;
              if (!requiredArr.includes('requiredTools')) {
                requiredArr.push('requiredTools');
              }

              console.log('[Background] getTools - added requiredTools  to  plan_task (required)');
            }
          }

          // M-new-1：开启完成度校验时，动态注入 doneCriteria 子任务断言 schema；
          // 关闭时静态 AI_TOOLS 已无此字段，下发给模型的请求体逐字节=基线。
          if (tool.id === 'plan_task' && completionVerificationEnabled) {
            const subtaskItemProps = cloned.function.parameters.properties.subtasks.items.properties;
            subtaskItemProps.doneCriteria = PLAN_TASK_DONE_CRITERIA_ITEM;
          }

          return cloned;
        });
      
      console.log(`[Background] finalavailable tools: ${tools.length} `);
      resolve(tools);
    });
  });
}

// 监听全局 MCP 开关变化（SW 终止竞态下 storage 可能被剥离：可选链保护）
chrome.storage?.onChanged?.addListener?.((changes) => {
  if (changes.mcpEnabled) {
    const enabled = changes.mcpEnabled.newValue === true;
    logger.debug('[Background] MCP globaltoggle changed:', enabled);
    if (enabled) {
      loadMcpTools().then(count => {
        logger.debug('[Background] MCP tools re-load:', count, '');
      });
    } else {
      unloadMcpTools().then(() => {
        logger.debug('[Background] MCP all toolsunload');
      });
    }
  }
  if (changes.skillsEnabled) {
    // Skill 开关变更时，由侧边栏 fetchAgentSkillPrompts 自行判断，无需额外处理
    console.log('[Background] Skill global toggle changed:', changes.skillsEnabled.newValue !== false);
  }
  if (changes.ragEnabled) {
    const enabled = changes.ragEnabled.newValue === true;
    logger.debug('[Background] RAG globaltoggle changed:', enabled);
    if (enabled) {
      loadRagTools().then(count => {
        logger.debug('[Background] RAG tools re-load:', count, '');
      });
    } else {
      unloadRagTools().then(() => {
        logger.debug('[Background] RAG all toolsunload');
      });
    }
  }
});

/**
 * 执行页面截图工具
 * 支持三种模式：analyze（视觉分析，默认）、download（下载）、both（下载+分析）
 * action 参数的可用选项会根据 enableImageInput 开关动态变化
 */
export async function executeCapturePage(args, toolCallId, sessionId = null) {
  const {
    action: requestedAction,
    tabId,
    format = 'jpeg',
    quality = 60,
    visionMaxDim = 1024,
    visionQuality = 65
  } = args;

  // 图片识别开关兜底控制：开启→默认 analyze；关闭→强制 download（即使模型显式传入 analyze/both）
  let action = requestedAction;
  if (action !== 'download') {
    const { enableImageInput } = await chrome.storage.local.get(['enableImageInput']);
    const visionEnabled = enableImageInput === true;
    if (!visionEnabled) {
      action = 'download';
    } else if (!action) {
      action = 'analyze';
    }
  }

  try {
    let targetTabId;
    let targetWindowId;
    let targetUrl = '';
    let targetTitle = '';

    // 目标标签页：显式 tabId 优先；若指向本扩展自身页面（独立窗口里的面板页）或
    // 未指定 tabId，回退到用户真正在用的普通页面 —— 否则截图会激活扩展页所在窗口，
    // 把独立面板窗口提到系统最前、打断用户在其他软件里的工作。
    let targetTab = null;
    if (tabId) {
      targetTab = await chrome.tabs.get(tabId).catch(() => null);
      if (!targetTab) {
        return makeResult(false, t('toolExec.tabNotExistOrAccessible', { tabId }), { tool_call_id: toolCallId });
      }
    }
    // 显式目标命中扩展页时属于“被替换”：结果里必须告知实际截取的页面，
    // 否则纯下载模式只看得到大小/格式，模型会误以为截的就是它请求的页面。
    const targetReplaced = !!targetTab && isExtensionPageUrl(targetTab.url);
    if (!targetTab || targetReplaced) {
      targetTab = await getActiveUserTab();
    }
    if (!targetTab) {
      return makeResult(false, t('toolExec.cannotGetCurrentTab'), { tool_call_id: toolCallId });
    }
    targetTabId = targetTab.id;
    targetWindowId = targetTab.windowId;
    targetUrl = targetTab.url || '';
    targetTitle = targetTab.title || '';
    const targetNote = targetReplaced && targetUrl
      ? `\n\n${t('toolExec.screenshotTargetReplaced', { title: targetTitle || targetUrl, url: targetUrl })}`
      : '';
    // 已经是所在窗口的活跃页时不再重复激活（激活标签页会把该窗口提到系统最前）
    if (!targetTab.active) {
      await chrome.tabs.update(targetTabId, { active: true });
      await new Promise(r => setTimeout(r, 300));
    }

    console.log('[Background] taking screenshot: tabId=', targetTabId, 'url=', targetUrl, 'action=', action,
      'format=', format, 'quality=', quality, 'visionMaxDim=', visionMaxDim, 'visionQuality=', visionQuality);

    const dataUrl = await new Promise((resolve, reject) => {
      chrome.tabs.captureVisibleTab(
        targetWindowId,
        { format, quality },
        (capturedDataUrl) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
          } else {
            resolve(capturedDataUrl);
          }
        }
      );
    });

    const sizeKB = (dataUrl.length / 1024).toFixed(1);
    console.log('[Background] screenshot complete,size:', sizeKB, 'KB');

    // 存储截图供 side_panel 展示
    chrome.storage.local.set({ _lastVisionScreenshot: { dataUrl, sizeKB, url: targetUrl, title: targetTitle, timestamp: Date.now() } }).catch(() => {});

    // 根据 action 执行不同操作
    const needDownload = (action === 'download' || action === 'both');
    const needAnalyze = (action === 'analyze' || action === 'both');

    if (needDownload) {
      triggerScreenshotDownload(dataUrl, format);
    }

    if (needAnalyze) {
      // 使用大模型指定的参数压缩截图
      const compressedDataUrl = await compressImageForVision(dataUrl, visionMaxDim, visionQuality / 100);
      const compressedKB = (compressedDataUrl.length / 1024).toFixed(1);
      console.log('[Background] screenshot compressed size:', compressedKB, 'KB (maxDim:', visionMaxDim, 'quality:', visionQuality, ')');

      // 调用图片识别 API 对压缩后的截图进行视觉分析
      const visionResult = await analyzeScreenshotWithVision(compressedDataUrl, targetUrl, targetTitle, sessionId);

      if (needDownload) {
        // both 模式：下载 + 分析
        return makeResult(true, `${t('toolExec.screenshotDownloaded', { size: sizeKB })}。\n\n${visionResult}${targetNote}`, { tool_call_id: toolCallId });
      }
      return makeResult(true, `${visionResult}${targetNote}`, { tool_call_id: toolCallId });
    }

    // 纯 download 模式
    const imageSizeMB = (dataUrl.length / 1024 / 1024).toFixed(2);
    const fmt = format === 'png' ? 'png' : 'jpg';
    return makeResult(true, `${t('toolExec.screenshotSuccess', { size: imageSizeMB, format: fmt, quality })}${targetNote}`, { tool_call_id: toolCallId });
  } catch (err) {
    return makeResult(false, t('toolExec.screenshotFailed', { error: err.message }), { tool_call_id: toolCallId });
  }
}

/**
 * 使用 OffscreenCanvas 压缩截图图片
 * @param {string} dataUrl - 原始截图 data URL
 * @param {number} maxDim - 最大长边像素（大模型可动态指定）
 * @param {number} jpegQuality - JPEG 质量 0-1（大模型可动态指定）
 */
export async function compressImageForVision(dataUrl, maxDim = 1024, jpegQuality = 0.65) {
  try {
    const response = await fetch(dataUrl);
    const blob = await response.blob();
    const bitmap = await createImageBitmap(blob);

    let { width, height } = bitmap;

    if (width > maxDim || height > maxDim) {
      if (width > height) {
        height = Math.round(height * (maxDim / width));
        width = maxDim;
      } else {
        width = Math.round(width * (maxDim / height));
        height = maxDim;
      }
    }

    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, width, height);

    const compressedBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: jpegQuality });

    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(compressedBlob);
    });
  } catch (err) {
    console.warn('[Background] image compression failed, using original screenshot:', err.message);
    return dataUrl;
  }
}

/**
 * 调用图片识别 API 对截图进行视觉分析
 * 返回文本描述结果
 */
export async function analyzeScreenshotWithVision(dataUrl, pageUrl, pageTitle, sessionId = null) {
  // 读取图片识别配置（独立 API 端点、Key、模型）+ 流式开关
  const visionConfig = await new Promise((resolve) => {
    chrome.storage.local.get(['imageApiBase', 'imageApiKey', 'imageModelName', 'apiBase', 'apiKey', 'modelName', 'streamEnabled'], resolve);
  });

  const apiBase = visionConfig.imageApiBase || visionConfig.apiBase;
  const apiKey = decodeSecret(visionConfig.imageApiKey) || decodeSecret(visionConfig.apiKey);
  const model = visionConfig.imageModelName || visionConfig.modelName;
  const useStream = visionConfig.streamEnabled !== false; // 默认 true

  if (!apiBase || !apiKey) {
    console.log('[Background] image recognition API not configured,returnscreenshotbasicinfo');
    return t('toolExec.screenshotBasicInfo', { title: pageTitle, url: pageUrl });
  }

  console.log('[Background] calling image recognition API to analyze screenshot,model:', model, 'endpoint:', apiBase, 'streaming:', useStream);

  const visionPrompt = t('toolExec.visionPrompt', { title: pageTitle, url: pageUrl });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);

  try {
    const fetchBody = {
      model: model,
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: visionPrompt },
          { type: 'image_url', image_url: { url: dataUrl, detail: 'auto' } }
        ]
      }],
      max_tokens: 2000
    };

    // 根据流式开关决定是否启用 stream
    if (useStream) {
      fetchBody.stream = true;
      fetchBody.stream_options = { include_usage: true };
    }

    const response = await fetch(`${apiBase}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify(finalizeModelBody(fetchBody)),
      signal: controller.signal
    });

    clearTimeout(timeout);

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      console.error('[Background] image recognition API request failed:', response.status, errorText);
      return `页面截图已获取。\n\n- 页面标题: ${pageTitle}\n- 页面地址: ${pageUrl}\n\n图片识别分析失败（API 返回 ${response.status}），请检查图片识别 API 配置。`;
    }

    let analysis;
    let rawResponse; // 仅非流式模式赋值：空结果时输出原始响应片段用于诊断

    if (useStream) {
      // 流式模式：SSE 逐块读取，实时推送到 side panel
      const usageSink = {};
      analysis = await readVisionSSEStream(response, controller, sessionId, usageSink);
      Promise.resolve(recordTokenUsage({
        sessionId: sessionId || 'aux_global',
        model,
        usage: usageSink.usage,
        callType: 'vision_screenshot',
        category: 'aux',
      })).catch(() => {});
    } else {
      // 非流式模式：JSON 一次性返回（推理型模型可能只给 reasoning_content）
      const data = await response.json();
      rawResponse = data;
      Promise.resolve(recordTokenUsage({
        sessionId: sessionId || 'aux_global',
        model,
        usage: data?.usage,
        callType: 'vision_screenshot',
        category: 'aux',
      })).catch(() => {});
      const { content, reasoning } = readAssistantText(data);
      analysis = content.trim() || reasoning.trim();
    }

    if (!analysis) {
      if (useStream) {
        console.error('[Background] image recognition API result is empty (streaming), model:', model,
          'check vision API SSE/streaming compatibility if this persists');
      } else {
        console.error('[Background] image recognition API result is empty (non-streaming), model:', model,
          'raw response:', JSON.stringify(rawResponse)?.substring(0, 300));
      }
      return `页面截图已获取。\n\n- 页面标题: ${pageTitle}\n- 页面地址: ${pageUrl}\n\n图片识别返回结果为空，请重试。`;
    }

    console.log('[Background] image recognition analysis complete,result length:', analysis.length);
    return `页面截图分析结果：\n\n**页面**: ${pageTitle}\n**地址**: ${pageUrl}\n\n${analysis}`;

  } catch (err) {
    clearTimeout(timeout);
    console.error('[Background] image recognition API call exception:', err.message);
    if (err.name === 'AbortError') {
      return `页面截图已获取。\n\n- 页面标题: ${pageTitle}\n- 页面地址: ${pageUrl}\n\n图片识别分析超时（60秒），请检查图片识别 API 是否可用或尝试重新截图。`;
    }
    return t('toolExec.screenshotAnalysisError', { title: pageTitle, url: pageUrl, error: err.message });
  }
}

/**
 * 流式读取视觉 API 的 SSE 响应，逐块推送到 side panel 实时展示，完成后返回完整文本
 */
export async function readVisionSSEStream(response, abortController, sessionId = null, usageSink = null) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullContent = '';
  let fullReasoning = '';
  let lastUsage = null;

  try {
    while (true) {
      let readResult;
      if (abortController && abortController.signal) {
        readResult = await Promise.race([
          reader.read(),
          new Promise((_, reject) => {
            if (abortController.signal.aborted) {
              reject(new DOMException('Aborted', 'AbortError'));
              return;
            }
            const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
            abortController.signal.addEventListener('abort', onAbort, { once: true });
          })
        ]);
      } else {
        readResult = await reader.read();
      }

      const { done, value } = readResult;
      if (done) {
        // 流结束：末行数据可能未以换行结尾（部分网关如此），直接丢弃会导致内容丢失甚至结果为空；
        // 补一个换行符（charCode 10）使其走下方统一的按行解析逻辑
        buffer += String.fromCharCode(10);
      } else {
        buffer += decoder.decode(value, { stream: false });
      }
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        let data = '';
        if (line.startsWith('data:')) {
          data = line.substring(5).replace(/^\s+/, '');
        }
        
        if (!data || data === '[DONE]') continue;

        try {
          const parsed = JSON.parse(data);
          if (parsed.usage) lastUsage = parsed.usage;
          const choice = parsed.choices?.[0];
          // 推理增量单独累积：推理型模型可能只吐 reasoning_content，content 一直为空
          const reasoningDelta = choice?.delta?.reasoning_content
            || choice?.delta?.reasoning
            || choice?.message?.reasoning_content
            || '';
          if (reasoningDelta) fullReasoning += reasoningDelta;
          // 兼容多种 SSE 格式：delta.content / message.content / text
          const delta = choice?.delta?.content
            || choice?.message?.content
            || choice?.text
            || '';
          if (delta) {
            fullContent += delta;
            // 这里原来会逐 delta 广播 VISION_ANALYSIS_CHUNK，但全项目没有任何监听方
            // （视觉分析结果只通过函数返回值消费）。流式识别时每吐一个字就向所有标签页
            // 的所有 frame 派发一次消息，属于纯无效负载，已移除。
          }
        } catch (err) {
          // 解析失败时记录原始数据，方便排查不同模型的格式差异
          console.warn('[Background] image recognition SSE parse failed,raw data:', data.substring(0, 200), 'error:', err.message);
        }
      }

      if (done) break;
    }
  } finally {
    reader.releaseLock();
  }

  if (usageSink && lastUsage) {
    try { usageSink.usage = lastUsage; } catch { /* ignore */ }
  }

  // 正文为空时用推理内容兜底：避免把「只有思考增量」的成功响应判成空结果
  return fullContent || fullReasoning;
}

/**
 * 创建统一格式的工具返回结果
 * @param {boolean} success - 是否成功
 * @param {string} content - 给大模型读的内容（必须）
 * @param {Object} [extra] - 额外的元数据字段
 * @returns {{ success: boolean, content: string, tool_call_id?: string }}
 */
function makeResult(success, content, extra = {}) {
  return { success, content, ...extra };
}

/**
 * 格式化文件大小为可读字符串
 */
function formatFileSize(bytes) {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const k = 1024;
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  const value = bytes / Math.pow(k, i);
  return `${value.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

/**
 * 安全网：统一工具结果格式为 { success, content, error?, ... }
 * 所有 handler 都应该使用 makeResult() 返回，此函数仅处理异常情况
 */
function normalizeToolResult(result, toolCallId) {
  if (result && typeof result === 'object' && 'success' in result) {
    // 标准对象格式：补充缺失的 content 和 tool_call_id
    if (!('content' in result)) {
      if (result.message) {
        result.content = result.message;
      } else if (!result.success && result.error) {
        const escapedError = String(result.error).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        result.content = t('toolExec.operationFailed', { error: escapedError });
        result.message = result.error;
      } else {
        const { success, error, tool_call_id, ...rest } = result;
        result.content = JSON.stringify(rest);
        result.metadata = rest;
      }
      console.warn('[Background] toolreturnformatnon-standard (missing content field),auto-filled');
    }
    if (!result.tool_call_id) result.tool_call_id = toolCallId;
    return result;
  }
  if (typeof result === 'string') {
    console.warn('[Background] toolreturnpurecharsstring but non-standardobject,use instead with  makeResult()');
    return { success: true, content: result, tool_call_id: toolCallId };
  }
  return { success: false, error: t('toolExec.unknownResultFormat'), content: '', tool_call_id: toolCallId };
}

/**
 * 获取当前活跃标签页 ID
 */
function getActiveTabId() {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      resolve(tabs && tabs.length > 0 ? tabs[0].id : null);
    });
  });
}

/**
 * 向 Content Script 发送消息，失败时自动注入并重试
 * @param {number} tabId - 目标标签页 ID
 * @param {Object} message - 要发送的消息（需包含 type 字段）
 * @param {string} toolCallId - 工具调用 ID
 * @returns {Promise<Object>} 带有 tool_call_id 的结果对象
 */
async function sendToContentScriptWithRetry(tabId, message, toolCallId) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, message, (response) => {
      if (chrome.runtime.lastError) {
        const errorMsg = chrome.runtime.lastError.message;
        console.warn('[Background] sendmessage to  content script failed:', errorMsg);

        chrome.tabs.get(tabId, (tab) => {
          if (chrome.runtime.lastError || !tab) {
            resolve({ success: false, error: t('toolExec.tabAccessDenied', { error: errorMsg }), tool_call_id: toolCallId });
            return;
          }

          const url = tab.url || '';
          if (url.startsWith('chrome://') || url.startsWith('chrome-extension://') || url.startsWith('about:') || url.startsWith('chrome-error://')) {
            if (url.startsWith('chrome-error://')) {
              resolve({ success: false, error: t('toolExec.tabErrorPage'), tool_call_id: toolCallId });
            } else {
              resolve({ success: false, error: t('toolExec.systemPageNotAllowed', { url }), tool_call_id: toolCallId });
            }
            return;
          }

          console.log('[Background] attempt autoinject content script  to  Tab:', tabId);
          const manifest = chrome.runtime.getManifest();
          const contentJsFiles = manifest.content_scripts?.[0]?.js || [];
          // 查找包含 "content" 关键词的脚本文件，兼容源/构建两种 manifest 路径格式
           const contentFileIdx = contentJsFiles.findIndex(f => /content/i.test(f) && f.endsWith('.js'));
           const injectFiles = contentFileIdx !== -1 ? [contentJsFiles[contentFileIdx]] : contentJsFiles;
           if (contentFileIdx === -1 && injectFiles.length === 0) {
             resolve({ success: false, error: t('toolExec.contentScriptNotFound'), tool_call_id: toolCallId });
             return;
           }
          chrome.scripting.executeScript({
            target: { tabId: tabId },
            files: injectFiles
          })
            .then(() => {
              console.log('[Background] Content script inject successful, startretrysendmessage');
              // 注入后多次重试，应对页面加载慢导致 content script 初始化延迟的情况
              retrySendAfterInjection(tabId, message, 0);
            })
            .catch(err => {
              console.warn('[Background] inject content script failed:', err.message);
              if (err.message && err.message.includes('error page')) {
                resolve({ success: false, error: t('toolExec.tabErrorPage'), tool_call_id: toolCallId });
              } else {
                resolve({ success: false, error: t('toolExec.contentScriptInjectFailed', { error: err.message }), tool_call_id: toolCallId });
              }
            });
          
          // 注入后重试发送，最多 3 次，指数退避
          function retrySendAfterInjection(retryTabId, retryMessage, attempt) {
            const delays = [300, 600, 1200];
            const maxAttempts = delays.length;
            
            setTimeout(() => {
              chrome.tabs.sendMessage(retryTabId, retryMessage, (retryResponse) => {
                if (chrome.runtime.lastError) {
                  if (attempt < maxAttempts - 1) {
                    console.warn(`[Background] retry ${attempt + 2}/${maxAttempts + 1} failed, ${delays[attempt + 1]}ms  after retry:`, chrome.runtime.lastError.message);
                    retrySendAfterInjection(retryTabId, retryMessage, attempt + 1);
                  } else {
                    console.warn('[Background] all has retryaverage failed:', chrome.runtime.lastError.message);
                    resolve({ success: false, error: chrome.runtime.lastError.message, tool_call_id: toolCallId });
                  }
                } else {
                  console.log('[Background] retry successful (' + (attempt + 2) + ' times)');
                  resolve({ ...retryResponse, tool_call_id: toolCallId });
                }
              });
            }, delays[attempt]);
          }
        });
      } else {
        resolve({ ...response, tool_call_id: toolCallId });
      }
    });
  });
}

// ==================== 合并工具执行器（按 action 分发到原执行函数） ====================

async function executeManageTab(args, toolCallId, sessionId) {
  const { action } = args;
  switch (action) {
    case 'open': return executeOpenTab(args, toolCallId, sessionId);
    case 'switch': return executeSwitchTab(args, toolCallId, sessionId);
    case 'close': return executeCloseTab(args, toolCallId);
    case 'reload': return executeReloadTab(args, toolCallId);
    case 'navigate': return executeNavigateBackForward(args, toolCallId);
    default: return makeResult(false, t('toolExec.unknownManageTabAction', { action }), { tool_call_id: toolCallId });
  }
}

async function executeSearchBrowserData(args, toolCallId) {
  const { action } = args;
  switch (action) {
    case 'bookmark': return executeSearchBookmarks(args, toolCallId);
    case 'history': return executeSearchHistory(args, toolCallId);
    default: return makeResult(false, t('toolExec.unknownSearchBrowserDataAction', { action }), { tool_call_id: toolCallId });
  }
}

async function executeManageAiAgent(args, toolCallId) {
  const { action } = args;
  switch (action) {
    case 'list': return executeAgentList(args, toolCallId);
    case 'switch': return executeAgentSwitch(args, toolCallId);
    default: return makeResult(false, t('toolExec.unknownManageAgentAction', { action }), { tool_call_id: toolCallId });
  }
}

async function executeAgentFile(args, toolCallId, sessionId = null) {
  const { action } = args;
  // 会话上下文必须一路透传：代理端按会话注册表校验路径，漏传会退回全局目录
  switch (action) {
    case 'read': return executeAgentReadFile(args, toolCallId, sessionId);
    case 'write': return executeAgentWriteFile(args, toolCallId, sessionId);
    case 'list': return executeAgentListDir(args, toolCallId, sessionId);
    case 'delete': return executeAgentDeleteFile(args, toolCallId, sessionId);
    case 'download': return executeAgentDownloadFile(args, toolCallId, sessionId);
    case 'trash_list': return executeAgentListTrash(args, toolCallId);
    case 'trash_restore': return executeAgentRestoreTrash(args, toolCallId);
    default: return makeResult(false, t('toolExec.unknownAgentFileAction', { action }), { tool_call_id: toolCallId });
  }
}

async function executeAgentSearch(args, toolCallId, sessionId = null) {
  const { searchType } = args;
  switch (searchType) {
    case 'file': return executeAgentSearchFiles(args, toolCallId, sessionId);
    case 'content': return executeAgentSearchContent(args, toolCallId, sessionId);
    default: return makeResult(false, t('toolExec.unknownAgentSearchType', { type: searchType }), { tool_call_id: toolCallId });
  }
}

/**
 * 执行日志提炼工具：从会话的 messageHistory 中提取 executionLog，
 * 分析成功路径、失败教训和反思建议，返回结构化结果供模型分析。
 */
async function executeExtractExecutionLog(args, toolCallId, currentSessionId) {
  const { scope = 'last_n_rounds', rounds = 3, sessionId } = args;

  const sid = sessionId || currentSessionId || await getActiveSessionId();
  if (!sid) {
    return makeResult(false, t('toolExec.cannotGetSessionId'), { tool_call_id: toolCallId });
  }

  const session = await getSession(sid);
  if (!session) {
    return makeResult(false, t('toolExec.sessionNotFound', { id: sid }), { tool_call_id: toolCallId });
  }

  const messageHistory = session.messageHistory || [];

  // 收集所有带 executionLog 的 assistant 消息（每条代表一轮 ReAct 循环）
  const roundsWithLog = messageHistory
    .map((msg, idx) => ({ msg, idx }))
    .filter(({ msg }) => msg.role === 'assistant' && Array.isArray(msg.executionLog) && msg.executionLog.length > 0);

  if (roundsWithLog.length === 0) {
    return makeResult(true, t('toolExec.noExecutionLog'), { tool_call_id: toolCallId });
  }

  // 根据 scope 过滤目标轮次
  let targetRounds;
  if (scope === 'full_session') {
    targetRounds = roundsWithLog;
  } else {
    targetRounds = roundsWithLog.slice(-Math.min(rounds, roundsWithLog.length));
  }

  // 从目标轮次中提炼信息
  const successPaths = [];
  const failures = [];
  const reflections = [];
  const timeline = [];

  for (const { msg, idx } of targetRounds) {
    const roundNum = idx + 1;
    const log = msg.executionLog || [];

    for (const entry of log) {
      const nodeType = entry.nodeType;

      // 记录时间线条目
      timeline.push({
        round: roundNum,
        nodeType,
        nodeName: entry.nodeName || entry.action?.name || t('toolExec.unknown'),
        status: entry.status || 'unknown',
        timestamp: entry.timestamp || null,
        toolName: entry.action?.name || null
      });

      // 工具执行结果
      if (nodeType === 'tool_exec') {
        const toolName = entry.action?.name || entry.nodeName || t('toolExec.unknownTool', { name: 'unknown' });
        const toolArgs = entry.action?.arguments || entry.action?.args || {};
        const status = entry.status;

        if (status === 'success') {
          successPaths.push({
            round: roundNum,
            tool: toolName,
            args: toolArgs,
            result: entry.observation || entry.result || '成功',
            description: entry.nodeName || ''
          });
        } else if (status === 'failed' || status === 'cancelled') {
          failures.push({
            round: roundNum,
            tool: toolName,
            args: toolArgs,
            status,
            error: entry.error || entry.observation || entry.result || t('toolExec.unknownError'),
            description: entry.nodeName || ''
          });
        }
      }

      // 反思节点
      if (nodeType === 'reflection') {
        reflections.push({
          round: roundNum,
          tool: entry.action?.name || entry.nodeName || t('toolExec.unknown'),
          effective: entry.effective !== undefined ? entry.effective : null,
          reasoning: entry.reasoning || entry.analysis || '',
          suggestion: entry.suggestion || entry.advice || '',
          reflectionType: entry.reflectionType || ''
        });
      }
    }
  }

  // 统计数据
  const totalRounds = targetRounds.length;
  const totalSteps = timeline.length;
  const successCount = timeline.filter(t => t.status === 'success').length;
  const failCount = timeline.filter(t => t.status === 'failed' || t.status === 'cancelled').length;

  // 构建结构化结果
  const result = {
    sessionId: sid,
    scope,
    roundsAnalyzed: totalRounds,
    stats: {
      totalSteps,
      successCount,
      failCount,
      successRate: totalSteps > 0 ? ((successCount / totalSteps) * 100).toFixed(1) + '%' : '0%'
    },
    successPaths,
    failures,
    reflections,
    timeline
  };

  // 构建可读的 Markdown 摘要
  const mdLines = [];
  mdLines.push(`## 执行日志提炼报告`);
  mdLines.push('');
  mdLines.push(`**会话**: ${session.title || sid.slice(0, 8)}`);
  mdLines.push(`**分析范围**: ${scope}（${totalRounds} 轮）`);
  mdLines.push(`**统计**: 共 ${totalSteps} 步，成功 ${successCount}，失败 ${failCount}，成功率 ${result.stats.successRate}`);
  mdLines.push('');

  if (successPaths.length > 0) {
    mdLines.push('### ✅ 成功路径');
    mdLines.push('');
    for (const s of successPaths) {
      mdLines.push(`- **[轮次${s.round}]** 工具 \`${s.tool}\` → ${typeof s.result === 'string' ? s.result.substring(0, 100) : '执行成功'}`);
    }
    mdLines.push('');
  }

  if (failures.length > 0) {
    mdLines.push('### ❌ 失败教训');
    mdLines.push('');
    for (const f of failures) {
      mdLines.push(`- **[轮次${f.round}]** 工具 \`${f.tool}\` ${f.status}: ${typeof f.error === 'string' ? f.error.substring(0, 150) : '未知错误'}`);
    }
    mdLines.push('');
  }

  if (reflections.length > 0) {
    mdLines.push('### 🎯 反思建议');
    mdLines.push('');
    for (const r of reflections) {
      mdLines.push(`- **[轮次${r.round}]** 工具 \`${r.tool}\``);
      if (r.reasoning) mdLines.push(`  - 推理: ${r.reasoning.substring(0, 200)}`);
      if (r.suggestion) mdLines.push(`  - 建议: ${r.suggestion.substring(0, 200)}`);
    }
    mdLines.push('');
  }

  return makeResult(true, mdLines.join('\n'), {
    tool_call_id: toolCallId,
    extractedData: result
  });
}

// ==================== 工具路由（基于 RAW_TOOLS 自动派生） ====================

// 单图原始字节上限：与 side_panel/doc-images.js 的 VISION_CONSTANTS.MAX_RAW_BYTES 同值
//（BG 不导入 side_panel 模块避免打包交叉，两处常量同口径注释同步）
const VISION_MAX_RAW_BYTES = 5 * 1024 * 1024;

/**
 * downloadFile 结果的扩展侧硬闸门：先按字节上限拦体量，再按 magic bytes 判类型
 * （声明 mimeType 不可信）。两来源（path / file+image 落盘路径）共用同一口径，
 * 避免来源一已挡、来源二漏挡——超大或非图片内容一律不得送外部视觉端点。
 * @param {string} content - downloadFile 返回的裸 base64
 * @returns {{ ok: true, mime: string } | { ok: false, reason: 'tooLarge' | 'notImage' }}
 */
function guardDownloadedImageBase64(content) {
  const rawBytes = Math.floor(String(content || '').length * 3 / 4);
  if (rawBytes > VISION_MAX_RAW_BYTES) return { ok: false, reason: 'tooLarge' };
  const mime = detectImageMimeFromBase64(content);
  if (!mime) return { ok: false, reason: 'notImage' };
  return { ok: true, mime };
}

// read_image 视觉结果缓存：同一图片 + 同一问题（同视觉端点/模型）不重复调用视觉模型；
// 存 chrome.storage.session（SW 重启仍有效，浏览器关闭自动清），失败降级到内存/忽略。
const READ_IMAGE_CACHE_MAX = 50;
const READ_IMAGE_CACHE_STORE_KEY = '_readImageVisionCache';
const readImageCacheMemory = new Map();

function storageAreaGet(area, keys) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v || {}); } };
    try {
      const ret = area.get(keys, done);
      if (ret && typeof ret.then === 'function') ret.then(done, () => done({}));
    } catch { done({}); }
  });
}

function storageAreaSet(area, obj) {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => { if (!settled) { settled = true; resolve(); } };
    try {
      const ret = area.set(obj, done);
      if (ret && typeof ret.then === 'function') ret.then(done, done);
    } catch { done(); }
  });
}

function visionCacheHash(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${(h >>> 0).toString(36)}:${s.length}`;
}

async function readVisionCacheStore() {
  try {
    const area = chrome.storage && chrome.storage.session;
    if (!area || typeof area.get !== 'function') return {};
    const res = await storageAreaGet(area, [READ_IMAGE_CACHE_STORE_KEY]);
    const map = res[READ_IMAGE_CACHE_STORE_KEY];
    return map && typeof map === 'object' ? map : {};
  } catch { return {}; }
}

async function getCachedVisionAnalysis(cacheKey) {
  if (readImageCacheMemory.has(cacheKey)) return readImageCacheMemory.get(cacheKey);
  const persisted = await readVisionCacheStore();
  const hit = persisted[cacheKey];
  if (hit && typeof hit.text === 'string') {
    readImageCacheMemory.set(cacheKey, hit.text);
    return hit.text;
  }
  return null;
}

async function setCachedVisionAnalysis(cacheKey, text) {
  readImageCacheMemory.set(cacheKey, text);
  while (readImageCacheMemory.size > READ_IMAGE_CACHE_MAX) {
    readImageCacheMemory.delete(readImageCacheMemory.keys().next().value);
  }
  try {
    const area = chrome.storage && chrome.storage.session;
    if (!area || typeof area.set !== 'function') return;
    const persisted = await readVisionCacheStore();
    persisted[cacheKey] = { text, at: Date.now() };
    const keys = Object.keys(persisted);
    if (keys.length > READ_IMAGE_CACHE_MAX) {
      keys.sort((a, b) => (persisted[a]?.at || 0) - (persisted[b]?.at || 0));
      for (const k of keys.slice(0, keys.length - READ_IMAGE_CACHE_MAX)) delete persisted[k];
    }
    await storageAreaSet(area, { [READ_IMAGE_CACHE_STORE_KEY]: persisted });
  } catch { /* 缓存写入失败不影响主流程 */ }
}

function isRetryableVisionStatus(status) {
  return status === 408 || status === 429 || (Number(status) >= 500 && Number(status) <= 599);
}

/**
 * 图片视觉分析公共尾段：配置回落链 → 结果缓存 → 压缩 → 视觉调用（瞬态错误重试一次）→ 文本返回。
 * dataUrl 已就绪；question 可选（省略则全量重述）。仅 apiBase 必需。
 */
async function analyzeImageWithVision(dataUrl, question, toolCallId) {
  const prompt = question
    ? t('toolExec.docImageDeepReadPromptQuestion', { question: String(question).slice(0, 500) })
    : t('toolExec.docImageDeepReadPrompt');

  const cfg = await new Promise((r) => chrome.storage.local.get(['imageApiBase', 'imageApiKey', 'imageModelName', 'apiBase', 'apiKey', 'modelName'], r));
  const apiBase = cfg.imageApiBase || cfg.apiBase;
  const apiKey = decodeSecret(cfg.imageApiKey) || decodeSecret(cfg.apiKey);
  const model = cfg.imageModelName || cfg.modelName;
  if (!apiBase) {
    return makeResult(false, t('toolExec.docImageVisionNotConfigured'), { tool_call_id: toolCallId });
  }

  const cacheKey = visionCacheHash(dataUrl) + '|' + visionCacheHash(String(question || '')) + '|' + visionCacheHash(`${apiBase}|${model}`);
  const cached = await getCachedVisionAnalysis(cacheKey);
  if (cached) return makeResult(true, cached, { tool_call_id: toolCallId });

  const compressed = await compressImageForVision(dataUrl, 1024, 0.65) || dataUrl;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = 'Bearer ' + apiKey;
    // 跟随流式总开关：部分企业网关会在非流式请求上追加 stream_options 导致报错
    const useStream = await readStreamEnabledFromStorage();
    let lastFailure = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const isRetry = attempt > 0;
      let res;
      try {
        res = await callChatCompletion(apiBase.replace(/\/$/, '') + '/chat/completions', {
          headers,
          body: {
            model,
            // 重试轮加大预算：推理型模型首轮可能把 2000 token 全花在思考上，
            // 导致 finish_reason=length 且 content 为空
            max_tokens: isRetry ? 4000 : 2000,
            messages: [{ role: 'user', content: [
              { type: 'text', text: prompt },
              { type: 'image_url', image_url: { url: compressed, detail: 'auto' } },
            ] }],
          },
          // 空结果重试改用非流式：规避只回思考增量的网关
          useStream: isRetry ? false : useStream,
          signal: controller.signal,
        });
      } catch (err) {
        lastFailure = t('toolExec.docImageVisionFailed', { detail: err.message });
        if (attempt === 0 && !controller.signal.aborted) {
          await new Promise((r) => setTimeout(r, 300));
          continue;
        }
        return makeResult(false, lastFailure, { tool_call_id: toolCallId });
      }
      // 记录 read_image 视觉调用消耗（aux 全局桶，失败静默）
      Promise.resolve(recordTokenUsage({
        sessionId: 'aux_global',
        model,
        usage: res?.data?.usage,
        callType: 'read_image_vision',
        category: 'aux',
      })).catch(() => {});

      if (res.ok) {
        const { content, reasoning, finishReason } = readAssistantText(res.data);
        const text = content.trim();
        // 正文为空：先按非流式 + 更大预算重试一次；重试仍无正文才用推理内容兜底
        if (!text && attempt === 0 && !controller.signal.aborted) {
          lastFailure = t('toolExec.docImageVisionFailed', {
            detail: `empty response (finish_reason=${finishReason || 'unknown'}, model=${model || 'unknown'})`,
          });
          await new Promise((r) => setTimeout(r, 300));
          continue;
        }
        // 推理型模型可能只产出 reasoning_content，不能当作空响应失败
        const analysis = text || reasoning.trim();
        if (!analysis) {
          lastFailure = t('toolExec.docImageVisionFailed', {
            detail: `empty response (finish_reason=${finishReason || 'unknown'}, model=${model || 'unknown'})`,
          });
          return makeResult(false, lastFailure, { tool_call_id: toolCallId });
        }
        await setCachedVisionAnalysis(cacheKey, analysis);
        return makeResult(true, analysis, { tool_call_id: toolCallId });
      }
      // 后端正文含真实根因时一并透出（与压缩链路口径一致）
      const detail = res.errorText ? `HTTP ${res.status}: ${String(res.errorText).slice(0, 200)}` : 'HTTP ' + res.status;
      lastFailure = t('toolExec.docImageVisionFailed', { detail });
      if (attempt === 0 && isRetryableVisionStatus(res.status)) {
        await new Promise((r) => setTimeout(r, 300));
        continue;
      }
      break;
    }
    return makeResult(false, lastFailure || t('toolExec.docImageVisionFailed', { detail: 'HTTP error' }), { tool_call_id: toolCallId });
  } catch (err) {
    return makeResult(false, t('toolExec.docImageVisionFailed', { detail: err.message }), { tool_call_id: toolCallId });
  } finally {
    // 异常路径也要清理：否则 60s 定时器残留至触发才失效
    clearTimeout(timer);
  }
}

/**
 * 将代理端 /api/fs/download 的失败响应归类为具体原因。
 * 代理端已用 httpStatus 区分「404 文件不存在」「403 越权」「无 httpStatus = 离线/网络」
 * （口径同 local-agent-client 的 statFile）。早前一律回「Agent 不在线或越权」，
 * 会把 AI 自己拼错的路径误报成环境问题，误导它反复重试错路径而不是纠正文件名。
 * @param {{ httpStatus?: number, error?: string }} dl downloadFile 的失败返回
 * @returns {{ reason: 'offline'|'notFound'|'blocked'|'error', detail?: string }}
 */
function describeAgentFetchFailure(dl) {
  if (!dl || dl.httpStatus == null) return { reason: 'offline' };
  if (dl.httpStatus === 404) return { reason: 'notFound' };
  if (dl.httpStatus === 403) return { reason: 'blocked' };
  return { reason: 'error', detail: String(dl.error || ('HTTP ' + dl.httpStatus)) };
}

/**
 * read_image：按需深读图片并返回视觉模型文本分析。两个来源二选一：
 *  - path：代理端任意图片文件（AI 生成/落盘的截图等），经 downloadFile 现拉；
 *          越权读由代理端 /api/fs/download 的 checkPath 沙箱兜底（工作目录内永远放行）。
 *  - file+image：会话附件文档抠出的图片，数据源为发送链路写入的 _docImageSnapshot 中转快照；
 *          agent 来源经 downloadFile 现拉，local 来源直读快照 dataUrl。
 * 视觉配置回落链与 analyzeScreenshotWithVision 一致（image* → 主配置）；口径同转述链路：仅 apiBase 必需。
 * 深读文本属不可信内容，经现有 tool message 通道回注，不新增拼接格式。
 */
// 与 side_panel/doc-images.js 的 sessionSnapshotKey 保持同步：快照按会话独立 key 存储
const READ_IMAGE_SNAPSHOT_PREFIX = '_docImageSnapshot:';

function normalizeSnapshotFileName(s) {
  return String(s ?? '').trim().toLowerCase();
}

function baseNameOf(s) {
  const t = String(s ?? '').replace(/\\/g, '/').trim();
  return t.slice(t.lastIndexOf('/') + 1);
}

/** 文件名容错匹配：精确 → 忽略首尾空白/大小写 → 忽略路径前缀（模型偶发传 ./x.pdf 或全路径） */
function findSnapshotFileEntry(snap, requested) {
  const files = snap && Array.isArray(snap.files) ? snap.files : [];
  const req = String(requested ?? '').trim();
  if (!req || files.length === 0) return null;
  return files.find((f) => f.name === req)
    || files.find((f) => normalizeSnapshotFileName(f.name) === normalizeSnapshotFileName(req))
    || files.find((f) => normalizeSnapshotFileName(baseNameOf(f.name)) === normalizeSnapshotFileName(baseNameOf(req)))
    || null;
}

/** 把序号列表压缩成区间串（1,2,3,5 → 1-3,5），便于错误提示里告诉模型真实可用序号 */
function formatIndexRanges(indexes) {
  const nums = Array.from(new Set((indexes || []).map(Number).filter(Number.isFinite))).sort((a, b) => a - b);
  if (nums.length === 0) return '-';
  const parts = [];
  let start = nums[0];
  let prev = nums[0];
  for (let i = 1; i < nums.length; i += 1) {
    if (nums[i] === prev + 1) { prev = nums[i]; continue; }
    parts.push(start === prev ? String(start) : `${start}-${prev}`);
    start = prev = nums[i];
  }
  parts.push(start === prev ? String(start) : `${start}-${prev}`);
  return parts.join(',');
}

async function executeReadImage(args, toolCallId, sessionId) {
  const hasPath = args.path !== undefined && args.path !== null && args.path !== '';
  const hasDocSource = !!args.file || args.image != null;
  // 两源同时给出：静默取一会让模型收到错误来源的结果且无从纠正，显式二选一报错
  if (hasPath && hasDocSource) {
    return makeResult(false, t('toolExec.docImageMultipleSources'), { tool_call_id: toolCallId });
  }

  // 来源一：代理端任意图片路径——复用已沙箱化的 /api/fs/download，零新增网络代码；
  // 但代理沙箱对工作目录永远放行且本工具属不可信内容入口无需确认，
  // 扩展侧必须硬校验类型与大小：声明 mimeType 不可信，按 magic bytes 判定，
  // 防止提示注入借任意工作目录文件 → 外部视觉端点外泄内容
  if (hasPath) {
    if (typeof args.path !== 'string' || !args.path.trim()) {
      return makeResult(false, t('toolExec.docImagePathInvalid', { path: String(args.path) }), { tool_call_id: toolCallId });
    }
    const dl = await AgentClient.downloadFile(args.path, sessionId);
    if (!dl || !dl.success || !dl.content) {
      // 按代理端真实状态码分类报错，不能把「文件不存在」误报成「离线/越权」而误导模型继续用错路径
      const path = String(args.path);
      const f = describeAgentFetchFailure(dl);
      const key = f.reason === 'notFound' ? 'toolExec.docImagePathNotFound'
        : f.reason === 'blocked' ? 'toolExec.docImagePathBlocked'
        : f.reason === 'error' ? 'toolExec.docImagePathError'
        : 'toolExec.docImagePathFailed';
      return makeResult(false, t(key, { path, detail: f.detail || '' }), { tool_call_id: toolCallId });
    }
    const guard = guardDownloadedImageBase64(dl.content);
    if (!guard.ok) {
      const key = guard.reason === 'tooLarge' ? 'toolExec.docImagePathTooLarge' : 'toolExec.docImagePathNotImage';
      return makeResult(false, t(key, { path: String(args.path) }), { tool_call_id: toolCallId });
    }
    return analyzeImageWithVision('data:' + guard.mime + ';base64,' + dl.content, args.question, toolCallId);
  }

  // 来源二：会话附件文档中的图片（file + image 序号）
  if (!args.file || args.image == null) {
    return makeResult(false, t('toolExec.docImageNoSource'), { tool_call_id: toolCallId });
  }
  // 模型偶发把序号传成字符串，严格比较会误报越界；先归一为数字
  const imageIndex = Number(args.image);
  const sessionKey = READ_IMAGE_SNAPSHOT_PREFIX + sessionId;
  const store = await new Promise((r) => chrome.storage.local.get(['_docImageSnapshot', sessionKey], r));
  // 新格式按会话独立 key 存储；读不到时回落旧版单 key（兼容升级前数据与测试桩）
  const snap = store[sessionKey] || (store._docImageSnapshot || {})[sessionId];
  const fileEntry = findSnapshotFileEntry(snap, args.file);
  if (!fileEntry) {
    return makeResult(false, t('toolExec.docImageFileNotFound', { file: String(args.file), files: ((snap && snap.files) || []).map((f) => f.name).join(', ') || t('toolExec.docImageNoAttachment') }), { tool_call_id: toolCallId });
  }
  const fileName = fileEntry.name || String(args.file);
  const images = fileEntry.images || [];
  const img = images.find((im) => im.index === imageIndex);
  const evictedIndexes = new Set(Array.isArray(fileEntry.evictedIndexes) ? fileEntry.evictedIndexes : []);
  const evicted = evictedIndexes.has(imageIndex);
  if (!img) {
    if (evicted) {
      return makeResult(false, t('toolExec.docImageEvicted', {
        image: String(args.image),
        file: fileName,
      }), { tool_call_id: toolCallId });
    }
    const available = images
      .filter((im) => im && !evictedIndexes.has(im.index) && (im.dataUrl || im.path))
      .map((im) => im.index);
    return makeResult(false, t('toolExec.docImageIndexOutOfRange', {
      image: String(args.image),
      file: fileName,
      total: String(images.length),
      avail: formatIndexRanges(available),
    }), { tool_call_id: toolCallId });
  }

  let dataUrl = img.dataUrl || '';
  if (!dataUrl && img.path) {
    // agent 来源：落盘路径现拉（跨会话仍可用）；同样过 magic bytes 硬校验（纵深防御）
    const dl = await AgentClient.downloadFile(img.path, sessionId);
    if (!dl || !dl.success || !dl.content) {
      // 落盘路径由发送链路写入（非模型自拼），仍细化真实原因供诊断
      const f = describeAgentFetchFailure(dl);
      const detail = f.reason === 'notFound' ? t('toolExec.docImageFetchNotFound')
        : f.reason === 'blocked' ? t('toolExec.docImageFetchBlocked')
        : f.reason === 'error' ? f.detail
        : t('toolExec.docImageFetchOffline');
      return makeResult(false, t('toolExec.docImageAgentFetchFailed', { file: fileName, image: String(args.image), detail }), { tool_call_id: toolCallId });
    }
    // 与 path 来源同口径：先体积闸门再 magic bytes，堵来源二漏挡
    const guard = guardDownloadedImageBase64(dl.content);
    if (!guard.ok) {
      const key = guard.reason === 'tooLarge' ? 'toolExec.docImagePathTooLarge' : 'toolExec.docImagePathNotImage';
      return makeResult(false, t(key, { path: String(img.path) }), { tool_call_id: toolCallId });
    }
    dataUrl = 'data:' + guard.mime + ';base64,' + dl.content;
  }
  if (!dataUrl) {
    return makeResult(false, evicted
      ? t('toolExec.docImageEvicted', { image: String(args.image), file: fileName })
      : t('toolExec.docImageCacheLost'), { tool_call_id: toolCallId });
  }

  return analyzeImageWithVision(dataUrl, args.question, toolCallId);
}

// Background 工具处理器注册表（单一数据源）
// 新增 background 工具时：只需在 RAW_TOOLS 添加定义 + 在此注册 handler
const TOOL_HANDLERS = {
  capture_page: executeCapturePage,
  clarify_question: executeClarifyQuestion,
  notify: executeShowNotification,
  fetch_url: executeFetchUrl,
  web_search: executeWebSearch,
  list_tabs: executeGetTabs,
  download_file: executeDownloadFile,
  manage_cookies: executeManageCookies,
  plan_task: executePlanTask,
  take_note: executeTakeNote,
  search_chats: executeSearchConversationMemory,
  preview_ui: executePreviewUiPrototype,
  agent_file: executeAgentFile,
  agent_exec: executeAgentExecCommand,
  agent_search: executeAgentSearch,
  agent_skill: executeAgentSkill,
  wait_navigation: executeWaitForNavigation,
  handle_dialog: executeHandleDialog,
  dispatch_task: executeDispatchSubAgent,
  agent_memory: async (args, toolCallId, sessionId) => executeAgentMemory(args, toolCallId, sessionId),
  debug_page: executeDebugPage,
  // ── 合并后的工具 ──
  page_content: executeGetPageContent,
  extract_data: executeExtractData,
  clipboard: executeClipboard,
  manage_tab: executeManageTab,
  search_browser_data: executeSearchBrowserData,
  manage_agent: executeManageAiAgent,
  exec_log: executeExtractExecutionLog,
  query_elements: executeSnapshotQuery,
  read_image: executeReadImage,
  manage_todo: executeManageTodo,
  manage_schedule: executeManageSchedule,
};

// 从 RAW_TOOLS 自动派生 BG_HANDLERS（仅包含 execution: 'background' 且有 handler 的工具）
const BG_HANDLERS = {};
for (const tool of RAW_TOOLS) {
  if (tool.execution === 'background' && TOOL_HANDLERS[tool.id]) {
    BG_HANDLERS[tool.id] = TOOL_HANDLERS[tool.id];
  }
}

// 从 RAW_TOOLS 自动派生 CONTENT_PAYLOADS（根据 function.parameters.properties 自动透传所有参数）
// 新增 content_script 工具时：只需在 RAW_TOOLS 添加定义，payload 自动生成
const CONTENT_PAYLOADS = {};
for (const tool of RAW_TOOLS) {
  if (tool.execution === 'content_script') {
    const props = tool.function.parameters?.properties;
    if (props) {
      const propKeys = Object.keys(props);
      CONTENT_PAYLOADS[tool.id] = (a) => {
        const payload = {};
        for (const key of propKeys) {
          payload[key] = a[key];
        }
        return payload;
      };
    } else {
      CONTENT_PAYLOADS[tool.id] = () => ({});
    }
  }
}

// 特殊覆盖：需要别名或默认值处理的工具
// search_in_page: 兼容 pattern 别名（模型可能传 pattern 而非 query）
CONTENT_PAYLOADS.search_in_page = a => ({
  query: a.query || a.pattern, mode: a.mode, caseSensitive: a.caseSensitive,
  contextLength: a.contextLength, maxResults: a.maxResults, highlight: a.highlight
});

/**
 * ref 跨帧路由分派（阶段三）：上次快照含可见 iframe（mode=global）时，
 * 把带 ref 的交互工具按全局编号定向发送到元素所属帧；其余情况返回 null 走 legacy 直通。
 */
async function maybeRouteRefTool(toolName, args, toolCallId, targetTabId) {
  if (!shouldRouteRefTool(toolName, args, targetTabId)) return null;
  if (toolName === 'fill_form') return routeFillForm(args, toolCallId, targetTabId);
  return routeSingleRefTool(toolName, args, toolCallId, targetTabId);
}

/**
 * 执行工具调用
 */
export async function executeTool(toolCall, tabId, sessionId = null) {
  const startTime = Date.now();
  const { name, arguments: argsStr, id, function: functionObj, index } = toolCall;
  
  // 兼容不同的工具调用格式
  let toolName = name || (functionObj && functionObj.name);
  // 关联 ID 兜底：部分流式响应不返 tool_call.id。留空会让同名工具的并行调用
  // 共用一个确认关联键（一次点击集体放行 + 面板去重吞掉后续请求），此处补唯一 ID
  let toolCallId = id || `tc_fb_${crypto.randomUUID().slice(0, 8)}`;
  let args = {};
  
  console.log('[Background] tool callraw data:', JSON.stringify(toolCall));
  
  // 解析参数
  if (functionObj && functionObj.arguments) {
    console.log('[Background] toolCall.function.arguments type:', typeof functionObj.arguments);
    try {
      const parsed = tryParseToolArgs(functionObj.arguments);
      args = parsed || {};
    } catch (e) {
      console.error('[Background] parsetool parameter failed:', e, 'originalvalue:', JSON.stringify(functionObj.arguments).substring(0, 300));
      return { success: false, error: t('toolExec.argParseFailed'), tool_call_id: toolCallId };
    }
    const rawArgs = typeof functionObj.arguments === 'string' ? functionObj.arguments.trim() : JSON.stringify(functionObj.arguments);
    if (Object.keys(args).length === 0 && rawArgs.length > 0 && rawArgs !== '{}') {
      console.error('[Background] parameterparse after empty object!original arguments:', JSON.stringify(functionObj.arguments).substring(0, 300));
    }
  } else if (typeof argsStr === 'object') {
    args = argsStr || {};
  } else if (typeof argsStr === 'string') {
    console.log('[Background] using backup argsStr parse:', argsStr.substring(0, 300));
    try {
      const parsed = tryParseToolArgs(argsStr);
      args = parsed || {};
    } catch (e) {
      console.error('[Background] parsetool parameter failed:', e, 'originalvalue:', argsStr);
      return { success: false, error: t('toolExec.argParseFailed'), tool_call_id: toolCallId };
    }
  }
  
  console.log('[Background] exec tool:', toolName, args, 'id:', toolCallId);

  const executionType = TOOL_EXECUTION_MAP[toolName];
  let result;

  if (executionType === 'background') {
    const handler = BG_HANDLERS[toolName];
    if (handler) {
      console.log(`[Background] ${toolName} directly execute, not passed content script`);
      // tabId 由模型主导：模型传了就用模型指定的，没传则各 handler 内部用当前活动 tab 兜底。
      // 不再用会话绑定的 tabId 注入，避免自动化中新打开 tab 后仍指向任务初始页。
      result = await handler(args, toolCallId, sessionId, tabId);
    } else {
      result = { success: false, error: t('toolExec.unknownTool', { name: toolName }), tool_call_id: toolCallId };
    }
  } else if (executionType === 'content_script') {
    const buildPayload = CONTENT_PAYLOADS[toolName];
    if (buildPayload) {
      const messageType = toolName.toUpperCase();
      const messagePayload = buildPayload(args);
      // 模型主导 tabId：传了就用模型指定的（可操作任意 tab，含后台 tab）；
      // 没传则用"最近操作 tab"（模型自己 open_tab/switch_tab 的结果）作 fallback，
      // 比 getActiveTabId() 更贴近模型意图；都没有则取当前活动 tab。
      const lastOperatedTab = sessionId ? getLastOperatedTab(sessionId) : null;
      const targetTabId = args.tabId || lastOperatedTab || await getActiveTabId();
      // ref 跨帧路由（阶段三）：上次快照含可见 iframe（mode=global）时，ref 工具定向发送到所属帧
      const routed = targetTabId ? await maybeRouteRefTool(toolName, args, toolCallId, targetTabId) : null;
      if (routed) {
        result = routed;
      } else if (targetTabId) {
        result = await sendToContentScriptWithRetry(targetTabId, { type: messageType, ...messagePayload }, toolCallId);
      } else {
        result = { success: false, error: t('toolExec.noTabAvailable'), tool_call_id: toolCallId };
      }
    } else {
      result = { success: false, error: t('toolExec.unknownTool', { name: toolName }), tool_call_id: toolCallId };
    }
  } else {
    result = { success: false, error: t('toolExec.unknownTool', { name: toolName }), tool_call_id: toolCallId };
  }

  // 统一结果格式
  result = normalizeToolResult(result, toolCallId);

  // 记录工具使用统计
  const duration = Date.now() - startTime;
  recordToolStats(toolName, result, duration);

  return result;
}

/**
 * 执行书签搜索
 */
export function executeSearchBookmarks(args, toolCallId) {
  const query = args.query || '';
  const maxResults = parseInt(args.maxResults, 10) || 10;
  
  console.log('[Background] exec bookmarksearch:', 'query=', JSON.stringify(query), 'maxResults=', maxResults);
  
  return new Promise((resolve) => {
    if (!chrome.bookmarks) {
      console.error('[Background] chrome.bookmarks API non- with ');
      resolve(makeResult(false, t('toolExec.bookmarkApiUnavailable')));
      return;
    }
    
    // 如果查询为空，获取书签树根节点来列出所有书签
    if (!query || query.trim() === '') {
      console.log('[Background] emptyquery,getbookmark rootnode...');
      chrome.bookmarks.getTree((bookmarksTree) => {
        console.log('[Background] chrome.bookmarks.getTree callback, tree node count:', bookmarksTree ? bookmarksTree.length : 'null');
        
        if (chrome.runtime.lastError) {
          console.error('[Background] chrome.bookmarks.getTree error:', chrome.runtime.lastError.message);
          resolve(makeResult(false, t('toolExec.bookmarkFetchFailed', { error: chrome.runtime.lastError.message })));
          return;
        }
        
        // 递归收集所有书签（排除文件夹）
        const allBookmarks = [];
        function collectBookmarks(nodes) {
          if (!nodes) return;
          nodes.forEach(node => {
            if (node.url) {
              allBookmarks.push(node);
            }
            if (node.children && node.children.length > 0) {
              collectBookmarks(node.children);
            }
          });
        }
        collectBookmarks(bookmarksTree);
        
        console.log('[Background] receiset to  total bookmarks:', allBookmarks.length);
        
        if (allBookmarks.length === 0) {
          resolve(makeResult(true, t('toolExec.noBookmarks')));
          return;
        }
        
        // 限制结果数量
        const limitedResults = allBookmarks.slice(0, maxResults);
        
        // 格式化结果
        const formattedResults = limitedResults.map(bookmark => ({
          title: bookmark.title || t('toolExec.noTitle'),
          url: bookmark.url || '',
          dateAdded: bookmark.dateAdded ? new Date(bookmark.dateAdded).toLocaleString(getLanguage() === 'en' ? 'en-US' : 'zh-CN') : null
        }));
        
        const resultText = `${t('toolExec.bookmarksCount', { total: allBookmarks.length, shown: formattedResults.length })}\n` +
          formattedResults.map((b, i) => `${i+1}. ${b.title}\n   URL: ${b.url}`).join('\n\n');
        
        console.log('[Background] bookmark search successful,return result:', formattedResults.length);
        resolve(makeResult(true, resultText));
      });
      return;
    }
    
    // 有查询关键词，执行搜索
    console.log('[Background] call with  chrome.bookmarks.search...');
    chrome.bookmarks.search(query, (results) => {
      console.log('[Background] chrome.bookmarks.search callback, result count:', results ? results.length : 'null');
      
      if (chrome.runtime.lastError) {
        console.error('[Background] chrome.bookmarks.search error:', chrome.runtime.lastError.message);
        resolve(makeResult(false, t('toolExec.bookmarkSearchFailed', { error: chrome.runtime.lastError.message })));
        return;
      }
      
      if (!results || results.length === 0) {
        console.log('[Background] not foundmatched bookmarks');
        resolve(makeResult(true, t('toolExec.bookmarkNoMatch')));
        return;
      }
      
      // 限制结果数量
      const limitedResults = results.slice(0, maxResults);
      
      // 格式化结果
      const formattedResults = limitedResults.map(bookmark => ({
        title: bookmark.title || '(无标题)',
        url: bookmark.url || '',
        dateAdded: bookmark.dateAdded ? new Date(bookmark.dateAdded).toLocaleString('zh-CN') : null
      }));
      
      const resultText = `找到 ${results.length} 个匹配的书签，显示前 ${formattedResults.length} 个：\n` +
        formattedResults.map((b, i) => `${i+1}. ${b.title}\n   URL: ${b.url}`).join('\n\n');
      
      console.log('[Background] bookmark search successful,return result:', formattedResults.length);
      resolve(makeResult(true, resultText));
    });
  });
}

/**
 * 执行历史记录搜索
 */
export function executeSearchHistory(args, toolCallId) {
  const query = args.query || '';
  const maxResults = parseInt(args.maxResults, 10) || 10;
  const startTime = args.startTime || null;
  const endTime = args.endTime || null;
  
  console.log('[Background] exec historyrecordsearch:', 'query=', JSON.stringify(query), 'maxResults=', maxResults, 'time range:', startTime, '-', endTime);
  
  return new Promise((resolve) => {
    if (!chrome.history) {
      console.error('[Background] chrome.history API non- with ');
      resolve(makeResult(false, t('toolExec.historyApiUnavailable')));
      return;
    }
    
    const searchOptions = {
      text: query,
      maxResults: maxResults
    };
    
    if (startTime) {
      searchOptions.startTime = startTime;
    }
    if (endTime) {
      searchOptions.endTime = endTime;
    }
    
    console.log('[Background] call with  chrome.history.search, options:', JSON.stringify(searchOptions));
    chrome.history.search(searchOptions, (results) => {
      console.log('[Background] chrome.history.search callback, result count:', results ? results.length : 'null');
      
      if (chrome.runtime.lastError) {
        console.error('[Background] chrome.history.search error:', chrome.runtime.lastError.message);
        resolve(makeResult(false, t('toolExec.historySearchFailed', { error: chrome.runtime.lastError.message })));
        return;
      }
      
      if (!results || results.length === 0) {
        console.log('[Background] not foundmatched visitsrecord');
        resolve(makeResult(true, t('toolExec.historyNoMatch')));
        return;
      }
      
      // 格式化结果
      const formattedResults = results.map(history => ({
        title: history.title || '(无标题)',
        url: history.url,
        lastVisitTime: history.lastVisitTime ? new Date(history.lastVisitTime).toLocaleString(getLanguage() === 'en' ? 'en-US' : 'zh-CN') : null,
        visitCount: history.visitCount || 0
      }));
      
      const resultText = `${t('toolExec.historyResultsCount', { count: results.length })}\n` +
        formattedResults.map((h, i) => `${i+1}. ${h.title}\n   URL: ${h.url}\n   最后访问: ${h.lastVisitTime}\n   访问次数: ${h.visitCount}`).join('\n\n');
      
      console.log('[Background] historyrecordsearch successful,return result:', formattedResults.length);
      resolve(makeResult(true, resultText));
    });
  });
}

/**
 * 执行对话记忆搜索
 * 搜索当前会话和/或历史会话中的对话记录
 */
async function executeSearchConversationMemory(args, toolCallId, sessionId = null) {
  const query = (args.query || '').toLowerCase();
  // query 为空时默认返回更多消息（用于总结整个会话场景）
  const maxResults = parseInt(args.maxResults, 10) || (query ? 5 : 100);
  const searchScope = args.searchScope || 'current_session';

  console.log('[Background] exec conversation memorysearch:', 'query=', JSON.stringify(query), 'maxResults=', maxResults, 'scope=', searchScope, 'sessionId=', sessionId);

  try {
    // 收集所有可搜索的消息
    let allMessages = [];

    // 活跃会话消息：使用传入的 sessionId，避免多会话切换时读到错误会话
    let activeFilter = null;
    if (searchScope !== 'all_sessions') {
      activeFilter = sessionId || await getActiveSessionId();
    }
    const activeMessages = await searchActiveSessionsMessages(activeFilter);
    allMessages = activeMessages.map((m) => ({
      session: m.sessionLabel,
      index: m.index,
      role: m.role,
      content: m.content,
    }));

    // 归档会话消息（仅在 all_sessions 时）
    if (searchScope === 'all_sessions') {
      const archivedMessages = await getArchivedSessionsMessages();
      archivedMessages.forEach((m) => {
        allMessages.push({
          session: m.sessionLabel,
          index: m.index,
          role: m.role,
          content: m.content,
        });
      });
    }

    if (allMessages.length === 0) {
      return makeResult(true, t('toolExec.noChatRecords'));
    }

    // query 为空时，直接返回全部消息（按原顺序），不评分过滤
    if (!query) {
      const allResult = allMessages.slice(0, maxResults);
      const resultText =
        `${t('toolExec.chatMessagesCount', { total: allMessages.length, shown: allResult.length })}\n\n` +
        allResult
          .map((m, i) => {
            const text = typeof m.content === 'string' ? m.content : (Array.isArray(m.content) ? m.content.filter(c => c.type === 'text').map(c => c.text).join('') : '');
            const contentPreview = text.length > 500 ? text.substring(0, 500) + '...' : text;
            return `### ${i + 1}. [${m.session}] ${m.role === 'user' ? t('toolExec.roleUser') : t('toolExec.roleAssistant')}${t('toolExec.chatMessageLabel')}\n${contentPreview}`;
          })
          .join('\n\n---\n\n');
      return makeResult(true, resultText);
    }

    // 关键词匹配搜索（分词 + 包含匹配）
    const keywords = query.split(/\s+/).filter((k) => k.length > 0);
    const scoredMessages = allMessages.map((msg) => {
      const text = typeof msg.content === 'string' ? msg.content : (Array.isArray(msg.content) ? msg.content.filter(c => c.type === 'text').map(c => c.text).join('') : '');
      const contentLower = text.toLowerCase();
      let score = 0;

      // 精确匹配整句加分
      if (contentLower.includes(query)) {
        score += 10;
      }

      // 每个关键词匹配加分
      for (const kw of keywords) {
        if (contentLower.includes(kw)) {
          score += 3;
        }
        // 关键词出现次数加权
        const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const count = (contentLower.match(new RegExp(escaped, 'g')) || []).length;
        score += count * 0.5;
      }

      // 标题/引用标记等更相关
      if (contentLower.includes('[引用内容]') || contentLower.includes('[选中内容]')) {
        score += 1;
      }

      return { ...msg, score };
    });

    // 按分数排序，过滤零分
    const relevant = scoredMessages
      .filter((m) => m.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, maxResults);

    if (relevant.length === 0) {
      return makeResult(true, t('toolExec.chatNoMatch', { query: args.query }));
    }

    // 格式化结果
    const resultText =
      `${t('toolExec.chatResultsCount', { count: relevant.length })}\n\n` +
      relevant
        .map((m, i) => {
          const text = typeof m.content === 'string' ? m.content : (Array.isArray(m.content) ? m.content.filter(c => c.type === 'text').map(c => c.text).join('') : '');
          const contentPreview =
            text.length > 500 ? text.substring(0, 500) + '...' : text;
          return `### ${i + 1}. [${m.session}] ${m.role === 'user' ? t('toolExec.roleUser') : t('toolExec.roleAssistant')}${t('toolExec.chatMessageLabel')} (相关度: ${m.score.toFixed(1)})\n${contentPreview}`;
        })
        .join('\n\n---\n\n');

    console.log('[Background] conversation memorysearch successful,return:', relevant.length, 'result');
    return makeResult(true, resultText);
  } catch (err) {
    console.error('[Background] conversation memorysearch failed:', err);
    return makeResult(false, t('toolExec.chatSearchError', { error: err.message }));
  }
}

/**
 * 执行问题澄清工具
 * 通过 Side Panel 弹窗让用户选择或输入澄清信息
 * 注意：此工具需要用户交互，使用独立的澄清超时配置
 */
export async function executeClarifyQuestion(args, toolCallId, sessionId = null) {
  const { question, recommendedOption, allowCustomInput = true, allowAdditionalInfo = true } = args;
  
  // 确保 options 是数组，防止 LLM 返回非数组类型
  const options = Array.isArray(args.options) ? args.options : (args.options ? [String(args.options)] : []);

  // recommendedOption 来自 LLM 生成的 JSON，可能是数字字符串（"2"）或越界值；先归一成合法索引，
  // 让面板预选高亮与超时兜底取到同一个值——否则会出现「推荐徽标在第3项、超时却按第1项继续」的自相矛盾。
  const parsedRecommended = Number.parseInt(recommendedOption, 10);
  const recommendedIndex = Number.isInteger(parsedRecommended) && parsedRecommended >= 0 && parsedRecommended < options.length
    ? parsedRecommended
    : 0;
  
  // 目标模式无人值守兜底：工具表已在 reactLoopImpl 里摘掉 clarify_question，此处是第二道闸——
  // 技能 / 自动化 / MCP 等非 ReAct 通道的工具集不经过那层过滤，弹出来同样会把目标卡在
  // clarifyTimeout 上空等。直接告知模型「问不到人，自己决策」，让循环继续往前走。
  if (hasGoalUnattended(sessionId)) {
    logger.debug('[Background] clarify skipped (goal unattended):', String(question || '').slice(0, 120));
    return makeResult(true, t('toolExec.clarifyUnattended', { question: String(question || '-') }));
  }
  
  console.log('[Background] exec clarificationtool:', args, 'toolCallId:', toolCallId, 'sessionId:', sessionId);
  
  // 获取配置以使用合适的超时时间
  const config = await getStoredConfig();
  const clarifyTimeout = config.reactConfig.clarifyTimeout;
  
  return new Promise((resolve) => {
    const clarifyData = {
      question,
      options: options,
      recommendedOption: recommendedIndex,
      allowCustomInput,
      allowAdditionalInfo,
      toolCallId,
      timeout: clarifyTimeout,  // 传递超时时间给前端显示倒计时
      sessionId  // 携带 sessionId 让前端知道是哪个会话的澄清
    };
    
    let timeoutId = null;
    let clarifyResponseHandler = null;
    let sidePanelCheckId = null;
    let countdownStarted = false;
    // 用户手动延长倒计时的次数上限（防被遗忘后无限延长→任务悬挂）；每次延长一个完整超时窗口
    const CLARIFY_MAX_EXTENDS = 3;
    let extendCount = 0;

    // 超时兜底值：弹窗里的「推荐」只是预选高亮，用户没看到 / 没点选时不能既不算答也不作数——
    // 任务会白白等下去（澄清等待不计入循环预算，可无限期挂着）。口径与面板预选一致：直接取上面
    // 归一化好的 recommendedIndex；options 为空则无值可兜底，退回未澄清失败。
    const fallbackOption = options.length > 0 ? options[recommendedIndex] : null;
    
    /**
     * 清理函数：确保监听器和计时器都被正确清理
     */
    const cleanup = () => {
      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
      if (sidePanelCheckId) {
        clearInterval(sidePanelCheckId);
        sidePanelCheckId = null;
      }
      if (clarifyResponseHandler) {
        chrome.runtime.onMessage.removeListener(clarifyResponseHandler);
        clarifyResponseHandler = null;
      }
    };
    
    /**
     * 面板真正把这一条澄清呈现出来后启动超时计时（计时约定见 constants）：
     * 面板侧确认与澄清共用单模态闸门，排队而未被看到的澄清不得消耗用户时间。
     */
    const armCountdown = (ms) => {
      if (timeoutId) clearTimeout(timeoutId);
      timeoutId = setTimeout(() => {
        console.error('[Background] clarification dialogtimeout');
        cleanup(); // 确保清理
        // 澄清等待超时 → 清除交互提醒
        clearInteractionNotification(sessionId);

        // 通知前端倒计时结束（与初始发送同通道：定向优先，避免其他实例误响铃）。
        // defaultOption 让面板能直接说出「替你选了哪一项」，不必自己重算一遍推荐值
        sendToInitiator({
          type: 'CLARIFY_TIMEOUT',
          toolCallId: toolCallId,
          sessionId,
          reason: 'timeout',
          defaultOption: fallbackOption
        });

        if (fallbackOption) {
          // 有兜底值 → 按推荐项结算：success 为真（这确实是一个可用的答案），
          // 但内容里写明「这是超时默认值」，并要求模型回显、不得就同一问题重问
          resolve(makeResult(true, t('toolExec.clarifyTimeoutDefaulted', {
            seconds: Math.round(clarifyTimeout / 1000),
            option: fallbackOption,
          }), { tool_call_id: toolCallId }));
        } else {
          // 连选项都没有（options 为空）→ 无值可代选，只能按未澄清失败收口
          resolve({
            success: false,
            error: t('toolExec.clarifyTimeout', { seconds: Math.round(clarifyTimeout / 1000) }),
            tool_call_id: toolCallId
          });
        }
      }, ms);
    };

    const startCountdown = () => {
      if (countdownStarted) return;
      countdownStarted = true;
      console.log('[Background] clarification dialogdisplayed, timeout:', clarifyTimeout, 'ms');
      armCountdown(clarifyTimeout);
    };

    /**
     * 处理面板上来的澄清相关消息：呈现回执（启动计时）与用户响应（结算）
     * 关联靠每次调用唯一的 toolCallId，不得比会话或工具名，否则并行子任务会串台。
     */
    const handleMessage = (msg) => {
      if (
        msg.type === 'INTERACTION_DISPLAYED' &&
        msg.data?.kind === 'clarify' &&
        msg.data.toolCallId === toolCallId
      ) {
        startCountdown();
        return;
      }

      // 用户请求延长倒计时：仅在已呈现起计后、未结算时有效
      // （结算后 cleanup 已移除本监听器，迟到的延长消息会被自然忽略）
      if (msg.type === 'CLARIFY_EXTEND' && msg.toolCallId === toolCallId) {
        if (!countdownStarted) return;
        if (extendCount >= CLARIFY_MAX_EXTENDS) {
          sendToInitiator({
            type: 'CLARIFY_EXTENDED',
            toolCallId, sessionId,
            remainingMs: null, extendsLeft: 0, denied: true,
          });
          return;
        }
        extendCount++;
        armCountdown(clarifyTimeout);
        console.log(`[Background] clarify extended (${extendCount}/${CLARIFY_MAX_EXTENDS}): ${toolCallId}`);
        sendToInitiator({
          type: 'CLARIFY_EXTENDED',
          toolCallId, sessionId,
          remainingMs: clarifyTimeout,
          extendsLeft: CLARIFY_MAX_EXTENDS - extendCount,
        });
        return;
      }

      if (msg.type === 'CLARIFY_RESPONSE' && msg.toolCallId === toolCallId) {
        cleanup();
        // 用户已响应 → 清除交互提醒（未创建时为无操作）
        clearInteractionNotification(sessionId);
        
        console.log('[Background] received clarificationresponse:', msg);
        
        const { selectedOption, customInput, additionalInfo } = msg;
        
        let result = '';
        if (selectedOption >= 0 && options[selectedOption]) {
          result = t('toolExec.selectedOption', { option: options[selectedOption] });
        } else if (customInput && customInput.trim()) {
          result = t('toolExec.customInput', { input: customInput.trim() });
        } else {
          result = t('toolExec.noClarification');
        }
        
        if (additionalInfo && additionalInfo.trim()) {
          result += `\n补充说明: ${additionalInfo.trim()}`;
        }
        
        resolve(makeResult(true, result));
      }
    };
    
    /**
     * 尝试向发起实例定向发送（keepalive port 点对点送达，只有发起实例能收到）
     * @returns {boolean} port 存在且发送成功
     */
    const trySendViaPort = (msg) => {
      const port = getKeepalivePort(sessionId);
      if (!port) return false;
      try {
        port.postMessage(msg);
        return true;
      } catch (e) {
        logger.debug('[Background] clarify port postMessage failed, fallback to broadcast:', e?.message);
        return false;
      }
    };

    /**
     * 发送通知类澄清消息（如 CLARIFY_TIMEOUT）：port 定向优先，无 port 回退广播
     */
    const sendToInitiator = (msg) => {
      if (!trySendViaPort(msg)) {
        chrome.runtime.sendMessage(msg).catch(() => {});
      }
    };

    /**
     * 开始等待：Side Panel 存活性轮询 + 消息监听。
     * 必须早于发出弹窗完成注册：面板的呈现回执（INTERACTION_DISPLAYED）与
     * 用户响应可能紧挨着送达，监听器后挂就会错过计时起点。
     */
    const startListening = () => {
      console.log('[Background] clarification dialogwaiting started, timeout:', clarifyTimeout, 'ms (从呈现回执起计)');

      // 定期检测 Side Panel 是否关闭，避免监听器和计时器泄漏
      // 若 Side Panel 已关闭，提前终止等待（无需等到超时，也不依赖呈现回执）
      // 判据必须同时认「脱离为独立窗口」的面板实例（见 hasInteractivePanel）：
      // 只查 SIDE_PANEL 上下文会把弹窗刚呈现的澄清当成面板已关闭，几秒内结算掉
      if (typeof chrome?.runtime?.getContexts === 'function') {
        sidePanelCheckId = setInterval(async () => {
          try {
            if (await hasInteractivePanel(sessionId)) return;
            console.warn('[Background] Side Panel closed,early terminateclarificationwaiting');
            cleanup();
            // 面板已关闭、无人处理 → 清除交互提醒
            clearInteractionNotification(sessionId);
            sendToInitiator({
              type: 'CLARIFY_TIMEOUT',
              toolCallId: toolCallId,
              sessionId,
              // 面板被主动关掉不算「等满时限」：不代选，任务按未澄清中止
              reason: 'panel_closed',
              defaultOption: null
            });
            resolve({
              success: false,
              error: t('toolExec.clarifyPanelClosed'),
              tool_call_id: toolCallId
            });
          } catch {
            // getContexts 不可用时静默忽略（回退到超时机制）
          }
        }, INTERACTION_PANEL_POLL_MS);
      }

      // 监听呈现回执与用户的澄清响应
      clarifyResponseHandler = (msg) => {
        handleMessage(msg);
      };

      chrome.runtime.onMessage.addListener(clarifyResponseHandler);
    };

    // 发送澄清请求到 Side Panel 显示澄清弹窗：
    // 定向优先（keepalive port 点对点）——本实例发起的澄清只弹在发起实例上，
    // 避免 chrome.runtime.sendMessage 广播导致所有 Tab 的侧边栏都弹框；
    // 无 port（定时任务发起、实例已关闭/刷新）或 port 失效时回退广播兜底。
    const initMsg = { type: 'SHOW_CLARIFY_DIALOG', sessionId, data: clarifyData };
    startListening();
    if (trySendViaPort(initMsg)) {
      // 弹窗已送达发起实例；看不到面板时由通知中心补桌面提醒（可见性判定在 notifier 内）
      // 超时倒计时不在此处启动，等面板回发 INTERACTION_DISPLAYED（可能在排队）
      notifyInteractionRequired({ kind: 'clarify', sessionId, detail: question }).catch(() => {});
    } else {
      chrome.runtime.sendMessage(initMsg, (response) => {
        if (chrome.runtime.lastError) {
          console.error('[Background] send clarificationmessage failed:', chrome.runtime.lastError.message);
          cleanup(); // 确保清理
          resolve({ 
            success: false, 
            error: t('toolExec.clarifyDialogFailed', { error: chrome.runtime.lastError.message }),
            tool_call_id: toolCallId 
          });
          return;
        }
        console.log('[Background] clarification dialogsent to  Side Panel');
        // 广播送达兜底（无 port 场景）：同样在看不到面板时补桌面提醒
        notifyInteractionRequired({ kind: 'clarify', sessionId, detail: question }).catch(() => {});
      });
    }
  });
}

/**
 * 执行浏览器通知工具
 * 使用 chrome.notifications API 显示桌面通知
 */
export function executeShowNotification(args, toolCallId) {
  const { 
    title, 
    message, 
    icon, 
    silent = false, 
    requireInteraction = false, 
    playSound = false, 
    soundType = 'default' 
  } = args;
  
  console.log('[Background] exec browser notification:', args, 'toolCallId:', toolCallId);
  
  // 安全：通知图标由浏览器进程代取，不经过扩展自身的 SSRF 闸门（decideNetworkAccess），
  // 若允许模型传入远端 http(s)/file/blob URL 会形成内网探测与本地文件读取旁路。
  // 因此仅接受两类自包含/本地来源：扩展内相对路径（解析为 chrome-extension 绝对 URL）
  // 与限长的 data:image；其余（远端 URL、file:/blob: 等带 scheme 的串、SVG）一律判为无效，
  // 直接回退默认图标，从根本上避免坏图标和网络副作用。
  const DATA_IMAGE_MAX = 64 * 1024;
  const resolveIconUrl = (raw) => {
    if (!raw || typeof raw !== 'string') return null;
    const s = raw.trim();
    if (!s) return null;
    // 仅接受自包含的 data:image（无网络请求），并限长防止超长串
    if (/^data:image\//i.test(s)) return s.length <= DATA_IMAGE_MAX ? s : null;
    // 拒绝任何带 scheme 的 URL（http/https/file/blob/chrome-extension 等）
    if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return null;
    // 拒绝 SVG（通知图标官方禁止，仓库存在 .svg 资源易被误传）
    if (/\.svg(\?|#|$)/i.test(s)) return null;
    // 扩展内相对路径 → 解析为绝对 URL；去掉前导斜杠避免 getURL('/x') 产出 '//x'
    try {
      return chrome.runtime.getURL(s.replace(/^\/+/, ''));
    } catch {
      return null;
    }
  };

  // 默认图标始终用 getURL 解析为绝对 URL
  let defaultIconUrl = 'icons/icon128.png';
  try {
    defaultIconUrl = chrome.runtime.getURL('icons/icon128.png') || defaultIconUrl;
  } catch {
    // getURL 抛异常意味着 chrome.runtime 已异常，下方 create 会同步抛错使 Promise reject，
    // 保留相对路径仅作可读性兜底，不会静默产出一条错误通知。
  }

  const customIconUrl = resolveIconUrl(icon);
  // 有有效自定义图标才走“自定义 + 失败回退”链路；否则直接用默认图标
  const usingCustom = !!customIconUrl && customIconUrl !== defaultIconUrl;
  const iconUrl = usingCustom ? customIconUrl : defaultIconUrl;

  const buildOptions = (url) => ({
    type: 'basic',
    title: title,
    message: message,
    iconUrl: url,
    silent: silent === true || silent === 'true',
    requireInteraction: requireInteraction === true || requireInteraction === 'true'
  });

  // fallbackError 非空表示自定义图标失败后已回退默认图标，需在结果里可机读地告知模型
  const finish = (notificationId, resolveFn, fallbackError) => {
    console.log('[Background] notification created,ID:', notificationId);
    // 播放提示音 - 发送消息到 side_panel 播放（MV3 下无接收方会 reject，.catch 避免未处理拒绝）
    if (playSound) {
      try {
        const p = chrome.runtime.sendMessage({
          type: 'PLAY_NOTIFICATION_SOUND',
          soundType: soundType
        });
        p?.catch?.(() => {});
      } catch {
        // 同步抛错（无接收方）时忽略，不影响通知结果
      }
    }
    const resultMsg = fallbackError
      ? t('toolExec.notificationSentFallback', { icon: String(icon ?? '').slice(0, 80), error: fallbackError })
      : t('toolExec.notificationSent');
    resolveFn(makeResult(true, resultMsg));
  };

  return new Promise((resolve) => {
    chrome.notifications.create(buildOptions(iconUrl), (notificationId) => {
      const err = chrome.runtime.lastError;
      if (!err) {
        finish(notificationId, resolve);
        return;
      }
      // 用了自定义图标且创建失败：此时通知并未被创建（无副作用），无条件换默认图标重试一次。
      // 不以本地化的错误文案做门栓（否则中文 UI 下整个修复会失效）。
      if (usingCustom) {
        console.warn('[Background] custom icon create failed, retrying with default icon:', err.message);
        chrome.notifications.create(buildOptions(defaultIconUrl), (retryId) => {
          if (chrome.runtime.lastError) {
            // 合并首（自定义图标）与重试（默认图标）两次错误，避免真实首因被静默改写
            const merged = `${err.message}; retry with default icon: ${chrome.runtime.lastError.message}`;
            console.error('[Background] create notification failed:', merged);
            resolve(makeResult(false, t('toolExec.notificationFailed', { error: merged })));
            return;
          }
          finish(retryId, resolve, err.message);
        });
        return;
      }
      console.error('[Background] create notification failed:', err.message);
      resolve(makeResult(false, t('toolExec.notificationFailed', { error: err.message })));
    });
  });
}

/**
 * 带超时控制的 fetch 请求
 *
 * 核心设计：
 * 1. 超时用 AbortSignal.timeout()（浏览器引擎级，不受 SW setTimeout 节流影响）
 * 2. 外部取消用 addEventListener('abort') 桥接到同一个 AbortController
 * 3. 不使用 AbortSignal.any()（Chrome 有已知 bug，abort 传播可能不生效）
 *
 * @param {string} url
 * @param {Object} options - fetch options（可包含外部 signal）
 * @param {number} timeoutMs
 */
export async function fetchWithTimeout(url, options, timeoutMs) {
  // 确保 timeoutMs 是有效的正整数，防止 AbortSignal.timeout() 报错
  const safeTimeoutMs = Math.max(1, Math.floor(Number(timeoutMs) || 60000));
  const controller = new AbortController();
  const externalSignal = options?.signal;

  // AbortSignal.timeout() 是浏览器引擎级超时，不受 SW 定时器节流影响
  // 低版本 Chrome（<103）不支持，使用 setTimeout 作为回退
  let timeoutSignal;
  let timeoutId;
  if (typeof AbortSignal.timeout === 'function') {
    timeoutSignal = AbortSignal.timeout(safeTimeoutMs);
  } else {
    // 回退：使用 setTimeout 模拟超时
    timeoutSignal = controller.signal;
    timeoutId = setTimeout(() => controller.abort(), safeTimeoutMs);
  }

  // 统一 abort 通道：超时和外部取消都通过 controller.abort() 触发
  const onAbort = () => controller.abort();
  timeoutSignal.addEventListener('abort', onAbort, { once: true });

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onAbort, { once: true });
    }
  }

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal   // 始终使用内部 signal，避免 AbortSignal.any 潜在 bug
    });
    // 清理监听器
    timeoutSignal.removeEventListener('abort', onAbort);
    if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
    if (timeoutId) clearTimeout(timeoutId);
    return response;
  } catch (error) {
    // 清理监听器
    timeoutSignal.removeEventListener('abort', onAbort);
    if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
    if (timeoutId) clearTimeout(timeoutId);

    if (error.name === 'AbortError') {
      // 外部取消 → 传播原始 AbortError（fetchWithRetry 不重试）
      if (externalSignal?.aborted) {
        throw error;
      }
      // 内部超时 → 包装为超时错误（fetchWithRetry 会重试）
      throw new Error(`请求超时 (${safeTimeoutMs}ms)`);
    }
    throw error;
  }
}

/**
 * 解析 Retry-After 响应头（支持秒数与 HTTP-date 两种格式），返回毫秒数或 null
 * （导出供单元测试验证两种格式与边界行为）
 */
export function parseRetryAfterMs(value) {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) {
    // 负数显式拒绝（Date.parse 会把 '-5' 当成年份解析，不能落入 date 分支）
    return seconds >= 0 ? seconds * 1000 : null;
  }
  const date = Date.parse(value);
  if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
  return null;
}

/**
 * 带重试的 fetch 请求
 * 可重试的错误：网络错误、超时、5xx、429（Rate Limit）
 * 不重试的错误：4xx（除429外）、取消
 * 退避策略：baseDelay * 2^attempt 叠加 ±20% 随机抖动（防并发重试惊群）；
 * 服务端返回 Retry-After 时作为延迟下限（封顶 60s，避免长时间挂起）
 *
 * @param {string} url
 * @param {Object} options - fetch options
 * @param {number} timeoutMs - 单次请求超时时间
 * @param {number} maxRetries - 最大重试次数（默认3）
 * @param {number} baseDelay - 基础延迟毫秒数（默认1000）
 * @param {Function} onRetry - 重试回调 (attempt, error, delay) => void
 * @returns {Promise<Response>}
 */
export async function fetchWithRetry(url, options, timeoutMs, maxRetries = 3, baseDelay = 1000, onRetry = null) {
  let lastError;

  // 指数退避 + ±20% jitter；Retry-After（已解析毫秒）作为下限，封顶 60s
  const computeDelay = (attempt, retryAfterMs = null) => {
    const backoff = baseDelay * Math.pow(2, attempt);
    const jittered = Math.round(backoff * (0.8 + Math.random() * 0.4));
    if (retryAfterMs != null) {
      return Math.max(jittered, Math.min(retryAfterMs, 60000));
    }
    return jittered;
  };

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetchWithTimeout(url, options, timeoutMs);

      // 5xx 或 429 可重试
      if ((response.status >= 500 || response.status === 429) && attempt < maxRetries) {
        const errorText = await response.text().catch(() => '');
        lastError = new Error(`HTTP ${response.status}: ${errorText.substring(0, 200)}`);
        // 429 尊重服务端 Retry-After 头（秒/HTTP-date），与退避 jitter 取大
        const retryAfterMs = response.status === 429
          ? parseRetryAfterMs(response.headers?.get?.('Retry-After'))
          : null;
        const delay = computeDelay(attempt, retryAfterMs);
        console.log(`[Background] API returned ${response.status}, retrying in ${delay}ms (attempt ${attempt + 1}/${maxRetries})`);
        if (onRetry) onRetry(attempt + 1, lastError, delay);
        await new Promise(resolve => setTimeout(resolve, delay));
        continue;
      }

      return response;
    } catch (error) {
      lastError = error;

      if (attempt >= maxRetries) break;

      // 被取消（AbortError 且不是超时）不重试
      if (error.name === 'AbortError' && !error.message.includes('超时')) {
        break;
      }

      const delay = computeDelay(attempt);
      console.log('[Background] API call failed, retrying in ' + delay + 'ms (attempt ' + (attempt + 1) + '/' + maxRetries + '):', error.message);
      if (onRetry) onRetry(attempt + 1, error, delay);
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }

  throw lastError;
}

// fetch_url 的 timeout 参数契约：单位毫秒。模型常按"秒"理解，传 30 这类值按毫秒执行等于秒挂
// （实测在控制台留下 "请求超时 (30ms)"）。schema 已声明 minimum/maximum，但 schema 不参与执行，
// 执行侧必须再钳一次，两端共同兜住。边界与其它工具共用 shared/tool-timeout.js 的同一张表。
export const FETCH_URL_TIMEOUT_DEFAULT_MS = TOOL_TIMEOUT_BOUNDS.fetchUrl.fallback;
export const FETCH_URL_TIMEOUT_MIN_MS = TOOL_TIMEOUT_BOUNDS.fetchUrl.min;
export const FETCH_URL_TIMEOUT_MAX_MS = TOOL_TIMEOUT_BOUNDS.fetchUrl.max;

export function normalizeFetchUrlTimeout(value) {
  return clampTimeoutMs(value, TOOL_TIMEOUT_BOUNDS.fetchUrl);
}

export async function executeFetchUrl(args, toolCallId) {
  const { url, method = 'GET', headers = {}, body, timeout = FETCH_URL_TIMEOUT_DEFAULT_MS } = args;
  const effectiveTimeout = normalizeFetchUrlTimeout(timeout);
  
  console.log('[Background] exec  HTTP request:', 'method=', method, 'url=', url, 'timeout=', effectiveTimeout);
  
  // 验证 URL 格式
  if (!url) {
    return { 
      success: false, 
      error: t('toolExec.missingUrlParam'),
      tool_call_id: toolCallId 
    };
  }
  
  // 检查 URL 是否有效
  try {
    new URL(url);
  } catch (e) {
    return { 
      success: false, 
      error: t('toolExec.invalidUrlFormat', { url }),
      tool_call_id: toolCallId 
    };
  }
  
  // 内网/本机访问拦截（SEC-03）：扩展自身发起的 fetch 不受 Chrome PNA 预检约束，
  // 127.0.0.1 / localhost / ::1 可直达，因此这里做唯一的一道闸门：
  // scheme 限 http/https，内网目标必须「总开关开 + 命中白名单」才放行。
  // 判定实现见 src/shared/network-scope.js（B2 语义）。
  const config = await getStoredConfig();
  const decision = decideNetworkAccess(url, {
    enabled: config.reactConfig.networkAccessEnabled,
    allowedHosts: config.reactConfig.allowedNetworkHosts,
  });
  if (!decision.allowed && consumeNetworkAccessGrant(toolCallId, decision.hostname)) {
    // 用户在本次调用的确认弹窗里选择了「本次放行」：一次性凭据，仅放行这一次
    // （不改全局总闸与白名单；凭据消费后立即作废）
    console.log('[Background] fetch_url allowed by one-time network grant:', decision.hostname);
  } else if (!decision.allowed) {
    const errorKey = {
      schemeBlocked: 'toolExec.schemeBlocked',
      gateClosed: 'toolExec.networkGateClosed',
      noAllowlistedHost: 'toolExec.networkNoAllowlist',
      hostNotAllowlisted: 'toolExec.networkHostNotAllowed',
    }[decision.reason];
    console.log('[Background] fetch_url blocked by network scope:', decision.reason, 'host=', decision.hostname, 'scheme=', decision.scheme);
    return {
      success: false,
      error: t(errorKey || 'toolExec.invalidUrlFormat', { url, scheme: decision.scheme, hostname: decision.hostname }),
      tool_call_id: toolCallId
    };
  }

  // Service Worker 的 fetch() 对 headers 类型校验严格，所有值必须是 ByteString。
  // AI 模型可能传入 non-string 类型的 header 值（如 number、boolean、null），
  // 需要先做类型清洗，避免 "is not of type '(record<ByteString, ByteString>'" 错误。
  const sanitizedHeaders = {};
  if (headers && typeof headers === 'object') {
    for (const [key, value] of Object.entries(headers)) {
      sanitizedHeaders[key] = String(value ?? '');
    }
  }

  const fetchOptions = {
    method: method.toUpperCase(),
    headers: sanitizedHeaders
  };
  
  // 只在有 body 且不是 GET/HEAD 方法时添加 body
  if (body && method.toUpperCase() !== 'GET' && method.toUpperCase() !== 'HEAD') {
    fetchOptions.body = typeof body === 'object' ? JSON.stringify(body) : body;
  }
  
  console.log('[Background] fetch options:', JSON.stringify(fetchOptions));
  
  try {
    const response = await fetchWithRetry(url, fetchOptions, effectiveTimeout, 1);
    console.log('[Background] HTTP response status:', response.status, response.statusText);
    
    try {
      const text = await response.text();
      const result = {
        success: response.status >= 200 && response.status < 300,
        status: response.status,
        statusText: response.statusText,
        content: text.substring(0, 10000),
        contentLength: text.length,
        url: response.url
      };
      console.log('[Background] HTTP response contentlength:', text.length);
      return { ...result, tool_call_id: toolCallId };
    } catch (textError) {
      console.error('[Background] readresponse content failed:', textError);
      return {
        success: false,
        error: t('toolExec.readResponseFailed', { error: textError.message }),
        status: response.status,
        tool_call_id: toolCallId
      };
    }
  } catch (error) {
    let errorMessage = error.message;
    
    if (error.name === 'AbortError') {
      console.warn('[Background] HTTP request timed out:', url, `(${effectiveTimeout}ms)`);
      errorMessage = t('toolExec.requestTimeout', { timeout: effectiveTimeout });
    } else {
      console.error('[Background] HTTP request failed:', error.name, error.message);
      if (error.message === 'Failed to fetch') {
        errorMessage = t('toolExec.requestFailed');
      } else if (error.message.includes('CORS')) {
        errorMessage = `CORS 跨域限制，目标服务器不允许跨域访问`;
      }
    }
    
    return { 
      success: false, 
      error: errorMessage,
      originalError: error.message,
      url: url,
      tool_call_id: toolCallId 
    };
  }
}

/**
 * 处理页面弹窗（alert/confirm/prompt）
 * 通过注入脚本到页面 MAIN world 覆盖原生弹窗行为
 */
export async function executeHandleDialog(args, toolCallId, sessionId) {
  const action = args.action;
  if (!action) {
    return { success: false, error: t('toolExec.missingAction'), tool_call_id: toolCallId };
  }

  const lastOperatedTab = sessionId ? getLastOperatedTab(sessionId) : null;
  const targetTabId = args.tabId || lastOperatedTab || await getActiveTabId();
  if (!targetTabId) {
    return { success: false, error: t('toolExec.noTabAvailable'), tool_call_id: toolCallId };
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId: targetTabId },
      world: 'MAIN',
      func: (dialogAction) => {
        if (dialogAction === 'restore') {
          // 恢复原生弹窗
          if (window.__aihOriginalAlert) {
            window.alert = window.__aihOriginalAlert;
            window.confirm = window.__aihOriginalConfirm;
            window.prompt = window.__aihOriginalPrompt;
            delete window.__aihOriginalAlert;
            delete window.__aihOriginalConfirm;
            delete window.__aihOriginalPrompt;
          }
          return 'restored';
        }
        // 保存原始方法（仅首次）
        if (!window.__aihOriginalAlert) {
          window.__aihOriginalAlert = window.alert;
          window.__aihOriginalConfirm = window.confirm;
          window.__aihOriginalPrompt = window.prompt;
        }
        if (dialogAction === 'accept') {
          window.alert = function() {};
          window.confirm = function() { return true; };
          window.prompt = function() { return ''; };
        } else if (dialogAction === 'dismiss') {
          window.alert = function() {};
          window.confirm = function() { return false; };
          window.prompt = function() { return null; };
        }
        return dialogAction;
      },
      args: [action]
    });

    const actionLabels = {
      accept: t('toolExec.dialogAccept'),
      dismiss: t('toolExec.dialogDismiss'),
      restore: t('toolExec.dialogRestore')
    };
    return makeResult(true, t('toolExec.dialogSet', { mode: actionLabels[action] || action }), { tool_call_id: toolCallId });
  } catch (e) {
    return { success: false, error: t('toolExec.executionFailed', { error: e.message }), tool_call_id: toolCallId };
  }
}

/**
 * 下载文件与管理下载任务（start / list / status / cancel）
 */
const DOWNLOAD_STATES = ['in_progress', 'complete', 'interrupted'];
const DEFAULT_DOWNLOAD_LIST_LIMIT = 20;
const MAX_DOWNLOAD_LIST_LIMIT = 100;
const MAX_DOWNLOAD_SCAN = 500;

function summarizeDownloadUrl(url) {
  const s = String(url || '');
  if (s.startsWith('data:')) {
    return s.length > 64 ? `${s.slice(0, 64)}…[data URL truncated, ${s.length} chars]` : s;
  }
  return s.length > 2048 ? `${s.slice(0, 2048)}…` : s;
}

function serializeDownloadItem(item) {
  const totalBytes = Number.isFinite(item.totalBytes) && item.totalBytes > 0 ? item.totalBytes : null;
  const bytesReceived = Number.isFinite(item.bytesReceived) ? item.bytesReceived : 0;
  const out = {
    downloadId: item.id,
    filename: item.filename || '',
    url: summarizeDownloadUrl(item.url || item.finalUrl || ''),
    state: item.state || 'unknown',
    paused: !!item.paused,
    bytesReceived,
    totalBytes,
  };
  if (totalBytes) out.percent = Math.min(100, Math.round((bytesReceived / totalBytes) * 100));
  if (typeof item.exists === 'boolean') out.exists = item.exists;
  if (item.mime) out.mime = item.mime;
  if (item.error) out.error = item.error;
  if (item.canResume != null) out.canResume = !!item.canResume;
  if (item.startTime) out.startTime = item.startTime;
  if (item.endTime) out.endTime = item.endTime;
  return out;
}

function deriveDownloadFilename(url) {
  const s = String(url || '').trim();
  if (s.startsWith('data:')) {
    const header = s.slice(5, s.indexOf(',') > -1 ? s.indexOf(',') : 64);
    const mime = header.split(';')[0] || 'application/octet-stream';
    const ext = mime.includes('/') ? mime.split('/')[1].split('+')[0] : '';
    return `download${ext && ext !== 'octet-stream' ? `.${ext}` : ''}`;
  }
  const withoutHash = s.split('#')[0].split('?')[0];
  const last = withoutHash.split('/').filter(Boolean).pop();
  if (last) {
    try { return decodeURIComponent(last) || 'download'; } catch { return last; }
  }
  return 'download';
}

function searchDownloads(query) {
  return new Promise((resolve, reject) => {
    chrome.downloads.search(query, (items) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message || String(chrome.runtime.lastError)));
      } else {
        resolve(Array.isArray(items) ? items : []);
      }
    });
  });
}

function parseDownloadId(args, toolCallId) {
  const raw = args.downloadId;
  if (raw === undefined || raw === null || raw === '') {
    return { error: makeResult(false, t('toolExec.missingDownloadId'), { tool_call_id: toolCallId }) };
  }
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    return { error: makeResult(false, t('toolExec.invalidDownloadId', { id: raw }), { tool_call_id: toolCallId }) };
  }
  return { downloadId: id };
}

function startDownload(args, toolCallId) {
  const { url } = args;
  if (!url) return Promise.resolve(makeResult(false, t('toolExec.missingUrlParam'), { tool_call_id: toolCallId }));

  const saveAs = !(args.saveAs === false || args.saveAs === 'false');
  const rawFilename = typeof args.filename === 'string' ? args.filename.trim() : '';
  const downloadFilename = rawFilename || deriveDownloadFilename(url);

  return new Promise((resolve) => {
    chrome.downloads.download({
      url,
      filename: downloadFilename,
      saveAs,
    }, (downloadId) => {
      if (chrome.runtime.lastError) {
        const err = chrome.runtime.lastError.message || String(chrome.runtime.lastError);
        resolve(makeResult(false, t('toolExec.downloadTriggerFailed', { error: err }), { tool_call_id: toolCallId }));
      } else {
        resolve(makeResult(true, t('toolExec.downloadStarted'), {
          downloadId,
          filename: downloadFilename,
          tool_call_id: toolCallId,
        }));
      }
    });
  });
}

async function listDownloads(args, toolCallId) {
  const rawLimit = Number(args.limit);
  const limit = Number.isFinite(rawLimit)
    ? Math.min(MAX_DOWNLOAD_LIST_LIMIT, Math.max(1, Math.floor(rawLimit)))
    : DEFAULT_DOWNLOAD_LIST_LIMIT;
  const state = args.state ? String(args.state).toLowerCase() : '';
  if (state && !DOWNLOAD_STATES.includes(state)) {
    return makeResult(false, t('toolExec.unsupportedDownloadState', { state }), { tool_call_id: toolCallId });
  }
  const query = String(args.query || '').trim().toLowerCase();

  let items;
  try {
    items = await searchDownloads({ orderBy: ['-startTime'], limit: MAX_DOWNLOAD_SCAN });
  } catch (e) {
    return makeResult(false, t('toolExec.downloadSearchFailed', { error: e.message }), { tool_call_id: toolCallId });
  }

  let filtered = items;
  if (state) filtered = filtered.filter(item => item.state === state);
  if (query) {
    filtered = filtered.filter(item =>
      `${item.filename || ''}\n${item.url || ''}\n${item.finalUrl || ''}`.toLowerCase().includes(query)
    );
  }
  const downloads = filtered.slice(0, limit).map(serializeDownloadItem);
  if (downloads.length === 0) {
    return makeResult(true, t('toolExec.noDownloads'), { downloads: [], tool_call_id: toolCallId });
  }
  return makeResult(true, t('toolExec.downloadsListed', {
    count: downloads.length,
    json: JSON.stringify(downloads, null, 2),
  }), { downloads, tool_call_id: toolCallId });
}

async function getDownloadStatus(args, toolCallId) {
  const { downloadId, error } = parseDownloadId(args, toolCallId);
  if (error) return error;

  let items;
  try {
    items = await searchDownloads({ id: downloadId });
  } catch (e) {
    return makeResult(false, t('toolExec.downloadSearchFailed', { error: e.message }), { tool_call_id: toolCallId });
  }
  const item = items[0];
  if (!item) return makeResult(false, t('toolExec.downloadNotFound', { id: downloadId }), { tool_call_id: toolCallId });

  const download = serializeDownloadItem(item);
  return makeResult(true, t('toolExec.downloadStatus', {
    id: downloadId,
    json: JSON.stringify(download, null, 2),
  }), { download, tool_call_id: toolCallId });
}

async function cancelDownload(args, toolCallId) {
  const { downloadId, error } = parseDownloadId(args, toolCallId);
  if (error) return error;

  let items;
  try {
    items = await searchDownloads({ id: downloadId });
  } catch (e) {
    return makeResult(false, t('toolExec.downloadSearchFailed', { error: e.message }), { tool_call_id: toolCallId });
  }
  const item = items[0];
  if (!item) return makeResult(false, t('toolExec.downloadNotFound', { id: downloadId }), { tool_call_id: toolCallId });
  if (item.state !== 'in_progress') {
    return makeResult(false, t('toolExec.downloadNotCancellable', { id: downloadId, state: item.state || 'unknown' }), { tool_call_id: toolCallId });
  }

  try {
    await new Promise((resolve, reject) => {
      chrome.downloads.cancel(downloadId, () => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message || String(chrome.runtime.lastError)));
        } else {
          resolve();
        }
      });
    });
  } catch (e) {
    return makeResult(false, t('toolExec.downloadCancelFailed', { error: e.message }), { tool_call_id: toolCallId });
  }

  let after = null;
  try {
    after = (await searchDownloads({ id: downloadId }))[0] || null;
  } catch { /* 取消已成功，状态回读失败不影响结果 */ }
  const download = serializeDownloadItem(after || item);
  return makeResult(true, t('toolExec.downloadCancelled', {
    id: downloadId,
    filename: download.filename,
  }), { download, tool_call_id: toolCallId });
}

export async function executeDownloadFile(args, toolCallId) {
  const action = String(args.action || '').toLowerCase();
  if (!action) {
    return makeResult(false, t('toolExec.missingDownloadAction'), { tool_call_id: toolCallId });
  }
  if (action === 'start') return startDownload(args, toolCallId);
  if (action === 'list') return listDownloads(args, toolCallId);
  if (action === 'status') return getDownloadStatus(args, toolCallId);
  if (action === 'cancel') return cancelDownload(args, toolCallId);
  return makeResult(false, t('toolExec.unknownDownloadAction', { action: args.action }), { tool_call_id: toolCallId });
}

/**
 * 打开新标签页
 * 支持 waitForLoad 参数：等待页面加载完成再返回，避免后续工具因页面未就绪而失败
 */
export async function executeOpenTab(args, toolCallId, sessionId) {
  const { url, active: rawActive = true, waitForLoad = false, loadTimeout } = args;
  // loadTimeout 单位毫秒；模型按"秒"传 30 时若不归一，页面只会得到 1s 以内的加载预算
  const safeLoadTimeout = clampTimeoutMs(loadTimeout, TOOL_TIMEOUT_BOUNDS.tabLoad);
  const active = typeof rawActive === 'boolean' ? rawActive : String(rawActive).toLowerCase() === 'true';

  // SEC-03 残余闸门：开 tab 带用户 cookie、在用户浏览器里执行 JS，比 fetch_url 更强打击面。
  // 口径与 executeFetchUrl 完全对齐（判定唯一源 network-scope.js，B2 语义）：
  // scheme 限 http/https，内网目标必须「总开关开 + 命中白名单」才放行；
  // 拒绝必须在 tabs.create 之前发生——不能"开了才发现被拦"。公网目标行为逐字节不变。
  if (!url) {
    return { success: false, error: t('toolExec.missingUrlParam'), tool_call_id: toolCallId };
  }
  const openConfig = await getStoredConfig();
  const openDecision = decideNetworkAccess(url, {
    enabled: openConfig.reactConfig.networkAccessEnabled,
    allowedHosts: openConfig.reactConfig.allowedNetworkHosts,
  });
  if (!openDecision.allowed && consumeNetworkAccessGrant(toolCallId, openDecision.hostname)) {
    // 本次放行一次性凭据：放行这一次 open，不写入白名单
    console.log('[Background] manage_tab(open) allowed by one-time network grant:', openDecision.hostname);
  } else if (!openDecision.allowed) {
    const errorKey = {
      schemeBlocked: 'toolExec.schemeBlocked',
      gateClosed: 'toolExec.networkGateClosed',
      noAllowlistedHost: 'toolExec.networkNoAllowlist',
      hostNotAllowlisted: 'toolExec.networkHostNotAllowed',
    }[openDecision.reason] || 'toolExec.invalidUrlFormat';
    console.log('[Background] manage_tab(open) blocked by network scope:', openDecision.reason, 'host=', openDecision.hostname, 'scheme=', openDecision.scheme);
    return {
      success: false,
      error: t(errorKey || 'toolExec.invalidUrlFormat', { url, scheme: openDecision.scheme, hostname: openDecision.hostname }),
      tool_call_id: toolCallId
    };
  }

  console.log('[Background] opennewlabelpage:', 'url=', url, 'active=', active, 'waitForLoad=', waitForLoad, 'loadTimeout=', safeLoadTimeout);

  return new Promise((resolve) => {
    chrome.tabs.create({ url: url, active: active }, (tab) => {
      if (chrome.runtime.lastError) {
        console.error('[Background] openlabelpage failed:', chrome.runtime.lastError.message);
        resolve({ success: false, error: chrome.runtime.lastError.message, tool_call_id: toolCallId });
        return;
      }

      // 记录"最近操作 tab"：模型若下一步忘记传 tabId，fallback 用此值而非全局活动 tab
      if (sessionId) {
        setLastOperatedTab(sessionId, tab.id);
      }

      // 返回值突出 tabId，提示模型后续操作此页必须传递，避免操作错误页面
      const hint = `后续操作此页的工具请传 tabId=${tab.id}（不传则默认用此页）`;

      if (!waitForLoad) {
        resolve({
          success: true,
          message: t('toolExec.tabOpened', { tabId: tab.id, hint }),
          tabId: tab.id,
          url: tab.url,
          tool_call_id: toolCallId
        });
        return;
      }

      // 等待页面加载完成（或超时）
      let resolved = false;

      const timeoutId = setTimeout(() => {
        if (resolved) return;
        resolved = true;
        chrome.tabs.onUpdated.removeListener(listener);
        console.warn('[Background] page loadtimeout:', url, `(${safeLoadTimeout}ms)`);
        resolve({
          success: true,
          message: t('toolExec.tabOpenTimeout', { timeout: safeLoadTimeout, hint }),
          tabId: tab.id,
          url: tab.url,
          loadTimedOut: true,
          tool_call_id: toolCallId
        });
      }, safeLoadTimeout);

      const listener = (updatedTabId, changeInfo, updatedTab) => {
        if (updatedTabId === tab.id && changeInfo.status === 'complete') {
          if (resolved) return;
          resolved = true;
          clearTimeout(timeoutId);
          chrome.tabs.onUpdated.removeListener(listener);
          console.log('[Background] page loadcomplete:', updatedTab.url);
          resolve({
            success: true,
            message: t('toolExec.tabLoaded', { url: updatedTab.url, hint }),
            tabId: tab.id,
            url: updatedTab.url,
            tool_call_id: toolCallId
          });
        }
      };
      chrome.tabs.onUpdated.addListener(listener);
    });
  });
}

/**
 * 切换到指定标签页
 */
export function executeSwitchTab(args, toolCallId, sessionId) {
  const { tabId: rawTabId } = args;
  const tabId = parseInt(rawTabId, 10);

  console.log('[Background] switchlabelpage:', 'tabId=', tabId);

  return new Promise((resolve) => {
    chrome.tabs.get(tabId, (tab) => {
      if (chrome.runtime.lastError || !tab) {
        resolve({ success: false, error: chrome.runtime.lastError?.message || t('toolExec.tabNotFound') });
        return;
      }
      // 插件自身页面（独立窗口里的面板页）不能作为切换目标：激活它会把弹窗窗口提到最前
      if (isExtensionPageUrl(tab.url)) {
        resolve({ success: false, error: t('toolExec.cannotSwitchOwnPage') });
        return;
      }
      chrome.tabs.update(tabId, { active: true }, (updated) => {
        if (chrome.runtime.lastError) {
          console.error('[Background] switchlabelpage failed:', chrome.runtime.lastError.message);
          resolve({ success: false, error: chrome.runtime.lastError.message });
        } else {
          // 切换后更新"最近操作 tab"，后续工具不传 tabId 时 fallback 用此值
          if (sessionId) {
            setLastOperatedTab(sessionId, tab.id);
          }
          resolve({
            success: true,
            message: t('toolExec.tabSwitched', { tabId: tab.id }),
            tabId: tab.id,
            url: tab.url
          });
        }
      });
    });
  });
}

/**
 * 关闭指定标签页
 */
export async function executeCloseTab(args, toolCallId) {
  const { tabId: rawTabId } = args;
  const tabId = rawTabId !== undefined ? parseInt(rawTabId, 10) : undefined;

  console.log('[Background] closelabelpage:', 'tabId=', tabId);

  // 未传 tabId 时取用户正在用的普通页面；显式目标若是插件自身页面（独立窗口里的面板页）
  // 则拒绝：该窗口只有一个标签页，关掉它会连窗带在途任务一起销毁。
  const targetTab = tabId === undefined
    ? await getActiveUserTab()
    : await chrome.tabs.get(tabId).catch(() => null);

  if (!targetTab) {
    return { success: false, error: tabId === undefined ? t('toolExec.cannotGetCurrentTab') : t('toolExec.tabNotFound') };
  }
  if (isExtensionPageUrl(targetTab.url)) {
    return { success: false, error: t('toolExec.cannotOperateOwnPage') };
  }

  return new Promise((resolve) => {
    chrome.tabs.remove(targetTab.id, () => {
      if (chrome.runtime.lastError) {
        resolve({ success: false, error: chrome.runtime.lastError.message });
      } else {
        resolve({
          success: true,
          message: tabId === undefined
            ? t('toolExec.tabClosed')
            : t('toolExec.tabClosedWithId', { tabId: targetTab.id })
        });
      }
    });
  });
}

/**
 * 获取当前窗口的所有标签页
 */
export function executeGetTabs(args, toolCallId) {
  const { mode = 'all', includeUrl = true, includeTitle = true } = args;
  
  console.log('[Background] getlabelpage column table:', 'mode=', mode, 'includeUrl=', includeUrl, 'includeTitle=', includeTitle);

  // 过滤插件自身页面（独立窗口里的面板页）：模型不该把它当成可操作网页，
  // 一旦被后续工具当作目标激活，就会把独立窗口提到系统最前
  const build = (tabs) => (tabs || [])
    .filter((tab) => !isExtensionPageUrl(tab.url))
    .map((tab) => {
      const item = { id: tab.id };
      if (includeUrl) item.url = tab.url;
      if (includeTitle) item.title = tab.title;
      item.active = tab.active;
      return item;
    });
  
  return new Promise((resolve) => {
    const queryOptions = mode === 'active' 
      ? { active: true, currentWindow: true } 
      : { currentWindow: true };
      
    chrome.tabs.query(queryOptions, (tabs) => {
      if (chrome.runtime.lastError) {
        console.error('[Background] getlabelpage failed:', chrome.runtime.lastError.message);
        resolve({ success: false, error: chrome.runtime.lastError.message });
        return;
      }
      const list = build(tabs);
      if (list.length > 0) {
        resolve({ success: true, count: list.length, tabs: list });
        return;
      }
      // 独立窗口里 currentWindow 是弹窗自身（只有一个扩展页，已被过滤）：
      // - mode=active：回退到“用户活跃页”，仍只返回一个，保持该模式的语义
      // - mode=all：回退到普通窗口的全部标签页，避免模型看到空列表
      if (mode === 'active') {
        getActiveUserTab().then((tab) => {
          const single = build(tab ? [tab] : []);
          resolve({ success: true, count: single.length, tabs: single });
        });
        return;
      }
      chrome.tabs.query({ windowType: 'normal' }, (allTabs) => {
        if (chrome.runtime.lastError) {
          console.error('[Background] getlabelpage fallback failed:', chrome.runtime.lastError.message);
          resolve({ success: false, error: chrome.runtime.lastError.message });
          return;
        }
        const fallback = build(allTabs);
        resolve({ success: true, count: fallback.length, tabs: fallback });
      });
    });
  });
}

/**
 * Cookie管理工具
 */
export function executeManageCookies(args, toolCallId) {
  return new Promise((resolve) => {
    const { action, name, value, domain, path = '/', secure: rawSecure = false, httpOnly: rawHttpOnly = false, expirationDate: rawExpirationDate } = args;
    const secure = rawSecure === true || rawSecure === 'true';
    const httpOnly = rawHttpOnly === true || rawHttpOnly === 'true';
    const expirationDate = rawExpirationDate !== undefined ? parseFloat(rawExpirationDate) : undefined;
    
    const getCurrentDomain = (callback) => {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs && tabs[0] && tabs[0].url) {
          try {
            const url = new URL(tabs[0].url);
            callback(url.hostname);
          } catch (e) {
            callback('');
          }
        } else {
          callback('');
        }
      });
    };
    
    getCurrentDomain((currentDomain) => {
      const cookieDomain = domain || currentDomain;
      
      switch (action) {
        case 'get':
          if (!name) {
            resolve({ success: false, error: t('toolExec.getRequiresName'), tool_call_id: toolCallId });
            return;
          }
          chrome.cookies.get({ url: `https://${cookieDomain}`, name }, (cookie) => {
            if (chrome.runtime.lastError) {
              resolve({ success: false, error: chrome.runtime.lastError.message, tool_call_id: toolCallId });
            } else {
              resolve({ success: true, cookie: cookie, tool_call_id: toolCallId });
            }
          });
          break;
          
        case 'set':
          if (!name || value === undefined) {
            resolve({ success: false, error: t('toolExec.setRequiresNameValue'), tool_call_id: toolCallId });
            return;
          }
          const cookieData = {
            url: `https://${cookieDomain}`,
            name,
            value,
            path,
            secure,
            httpOnly,
            domain: cookieDomain.startsWith('.') ? cookieDomain : '.' + cookieDomain
          };
          if (expirationDate) {
            cookieData.expirationDate = expirationDate;
          }
          chrome.cookies.set(cookieData, (cookie) => {
            if (chrome.runtime.lastError) {
              resolve({ success: false, error: chrome.runtime.lastError.message, tool_call_id: toolCallId });
            } else {
              resolve({ success: true, cookie: cookie, message: t('toolExec.cookieSet', { name }), tool_call_id: toolCallId });
            }
          });
          break;
          
        case 'remove':
          if (!name) {
            resolve({ success: false, error: t('toolExec.removeRequiresName'), tool_call_id: toolCallId });
            return;
          }
          chrome.cookies.remove({ url: `https://${cookieDomain}`, name }, (details) => {
            if (chrome.runtime.lastError) {
              resolve({ success: false, error: chrome.runtime.lastError.message, tool_call_id: toolCallId });
            } else {
              resolve({ success: true, message: t('toolExec.cookieDeleted', { name }), tool_call_id: toolCallId });
              appendAuditLog('cookie_write', `Delete cookie: ${name}`, { domain: cookieDomain, name });
            }
          });
          break;
          
        case 'clear': {
          // 批量清除目标域名的全部 Cookie（承接原 clear_data 的域内批删能力）
          if (!cookieDomain) {
            resolve({ success: false, error: t('toolExec.clearCookiesNeedsDomain'), tool_call_id: toolCallId });
            return;
          }
          chrome.cookies.getAll({ domain: cookieDomain }, (cookies) => {
            if (chrome.runtime.lastError) {
              resolve({ success: false, error: chrome.runtime.lastError.message, tool_call_id: toolCallId });
              return;
            }
            if (cookies.length === 0) {
              resolve({ success: true, cleared: 0, domain: cookieDomain, message: t('toolExec.noCookiesForDomain', { domain: cookieDomain }), tool_call_id: toolCallId });
              return;
            }
            let removed = 0;
            cookies.forEach((cookie) => {
              const protocol = cookie.secure ? 'https:' : 'http:';
              const cookieUrl = `${protocol}//${cookie.domain.replace(/^\./, '')}${cookie.path}`;
              chrome.cookies.remove({ url: cookieUrl, name: cookie.name }, () => {
                removed++;
                if (removed === cookies.length) {
                  appendAuditLog('cookie_write', `Cleared cookies for domain: ${cookieDomain}`, { domain: cookieDomain, count: removed });
                  resolve({ success: true, cleared: removed, domain: cookieDomain, message: t('toolExec.cookiesCleared', { domain: cookieDomain, count: removed }), tool_call_id: toolCallId });
                }
              });
            });
          });
          break;
        }

        case 'list':
          chrome.cookies.getAll({ domain: cookieDomain }, (cookies) => {
            if (chrome.runtime.lastError) {
              resolve({ success: false, error: chrome.runtime.lastError.message, tool_call_id: toolCallId });
            } else {
              resolve({ success: true, cookies: cookies, total: cookies.length, tool_call_id: toolCallId });
            }
          });
          break;
          
        default:
          resolve({ success: false, error: t('toolExec.unknownAction', { action }), tool_call_id: toolCallId });
      }
    });
  });
}

/**
 * 任务规划工具执行函数
 */
export async function executePlanTask(args, toolCallId) {
  const {
    taskDescription,
    subtasks = [],
    isComplex = true,
    strategy = 'sequential',
    failureStrategy = 'continue',
    maxRetries = 1,
    maxParallel = 3
  } = args;
  
  console.log('[Background] exec task planningtool:', JSON.stringify(args));
  
  // 验证执行策略：与 executeSubtasks 实现的策略集保持一致（sequential/parallel/dependency），
  // 未知策略不再静默降级，直接返回明确错误让模型重选
  const VALID_STRATEGIES = ['sequential', 'parallel', 'dependency'];
  if (!VALID_STRATEGIES.includes(strategy)) {
    return Promise.resolve({
      success: false,
      error: `Unknown execution strategy "${strategy}". Valid values: ${VALID_STRATEGIES.join(' / ')}. Use "dependency" to schedule subtasks by their dependencies ("conditional" is not supported; express conditional intent in the subtask descriptions).`,
      tool_call_id: toolCallId
    });
  }
  const VALID_FAILURE_STRATEGIES = ['stop', 'continue', 'skip'];
  const effectiveFailureStrategy = VALID_FAILURE_STRATEGIES.includes(failureStrategy) ? failureStrategy : 'continue';
  const effectiveMaxRetries = Math.max(0, Math.min(3, parseInt(maxRetries, 10) || 0));
  const effectiveMaxParallel = Math.max(1, Math.min(8, parseInt(maxParallel, 10) || 3));
  
  // 验证必要参数
  if (!taskDescription) {
    return Promise.resolve({ 
      success: false, 
      error: t('toolExec.missingTaskDesc'),
      tool_call_id: toolCallId 
    });
  }
  
  if (!Array.isArray(subtasks) || subtasks.length === 0) {
    return Promise.resolve({ 
      success: false, 
      error: t('toolExec.emptySubtasks'),
      tool_call_id: toolCallId 
    });
  }
  
  // 验证子任务结构
  const invalidSubtasks = subtasks.filter(st => !st.id || !st.name || !st.description);
  if (invalidSubtasks.length > 0) {
    return Promise.resolve({ 
      success: false, 
      error: t('toolExec.invalidSubtaskStructure'),
      tool_call_id: toolCallId 
    });
  }
  
  // 生成任务规划摘要
  // M-new-1：读取完成度校验开关——关闭时 planSummary 不带 doneCriteria、回显不作取证承诺（逐字节=基线）。
  // 套防御超时：配置读取异常/不可用（如 storage 未就绪）一律安全回落"关闭"，绝不阻塞整个 plan_task 规划。
  let cvEnabled = false;
  let cvTimer;
  try {
    const cvCfg = await Promise.race([
      getStoredConfig(),
      new Promise((resolve) => { cvTimer = setTimeout(() => resolve(null), 1000); }),
    ]);
    cvEnabled = !!(cvCfg && cvCfg.reactConfig && cvCfg.reactConfig.completionVerification && cvCfg.reactConfig.completionVerification.enabled);
  } catch { cvEnabled = false; }
  finally { if (cvTimer) clearTimeout(cvTimer); }

  const planSummary = {
    taskDescription: taskDescription,
    isComplex: isComplex,
    strategy: strategy,
    failureStrategy: effectiveFailureStrategy,
    maxRetries: effectiveMaxRetries,
    maxParallel: effectiveMaxParallel,
    totalSubtasks: subtasks.length,
    estimatedTotalSteps: subtasks.reduce((sum, st) => sum + (st.estimatedSteps || 1), 0),
    subtasks: subtasks.map(st => ({
      id: st.id,
      name: st.name,
      description: st.description,
      dependencies: st.dependencies || [],
      requiredTools: st.requiredTools || [],
      estimatedSteps: st.estimatedSteps || 1,
      ...(cvEnabled ? { doneCriteria: Array.isArray(st.doneCriteria) ? st.doneCriteria : [] } : {})
    })),
    planId: toolCallId || crypto.randomUUID(),
    createdAt: new Date().toISOString()
  };
  
  // 格式化返回结果
  const formatResult = () => {
    let result = `📋 任务规划完成\n\n`;
    result += `**原始任务**: ${taskDescription}\n\n`;
    result += `**任务复杂度**: ${isComplex ? '复杂任务（已拆解）' : '简单任务'}\n`;
    result += `**执行策略**: ${({ sequential: '顺序执行', parallel: '并行执行', dependency: '依赖拓扑执行' })[strategy] || strategy}\n`;
    result += `**子任务数量**: ${subtasks.length}\n\n`;
    result += `**子任务列表**:\n`;
    
    subtasks.forEach((st, index) => {
      result += `\n${index + 1}. **${st.name}**\n`;
      result += `   - ID: ${st.id}\n`;
      result += `   - 描述: ${st.description}\n`;
      if (st.dependencies && st.dependencies.length > 0) {
        result += `   - 依赖: ${st.dependencies.join(', ')}\n`;
      }
      if (st.requiredTools && st.requiredTools.length > 0) {
        result += `   - 所需工具: ${st.requiredTools.join(', ')}\n`;
      }
      result += `   - 预估步骤: ${st.estimatedSteps || 1}\n`;
      if (cvEnabled && Array.isArray(st.doneCriteria) && st.doneCriteria.length > 0) {
        result += `   - 达标标准（完成后将独立取证核验）: ${st.doneCriteria.map(c => c.check + (c.target ? '(' + c.target + ')' : '')).join('; ')}\n`;
      }
    });
    
    return result;
  };
  
  return Promise.resolve({
    success: true,
    data: planSummary,
    message: formatResult(),
    tool_call_id: toolCallId
  });
}

// take_note 便签单条字符上限（对齐长期记忆 Tier1 单条 500 字符先例）
const TAKE_NOTE_MAX_CHARS = 500;

/**
 * 记录一条工作便签（scratchpad）。handler 只做入参校验与规整（trim + 长度截断），
 * 不持有 loop 级 notesState——笔记的实际存储/锚点回注/checkpoint 持久化均由 react-loop 拦截本结果完成。
 * 空内容返回 success:false，不入便签。
 */
export function executeTakeNote(args, toolCallId) {
  const rawContent = typeof args?.content === 'string' ? args.content.trim() : '';
  if (!rawContent) {
    return Promise.resolve({
      success: false,
      error: 'note content is empty',
      tool_call_id: toolCallId
    });
  }
  const truncated = rawContent.length > TAKE_NOTE_MAX_CHARS;
  const content = truncated ? rawContent.slice(0, TAKE_NOTE_MAX_CHARS) : rawContent;
  const label = typeof args?.label === 'string' ? args.label.trim().slice(0, 40) : '';
  return Promise.resolve({
    success: true,
    data: { content, label },
    message: truncated ? 'note saved (truncated)' : 'note saved',
    tool_call_id: toolCallId
  });
}

/**
 * 导航前进/后退
 */
export async function executeNavigateBackForward(args, toolCallId) {
  const { direction = 'back' } = args;

  // 默认目标同样跳过扩展页：独立窗口里 currentWindow 是面板自身，
  // 对它前进/后退没有意义（多数情况只会报错）
  const targetTab = await getActiveUserTab();
  if (!targetTab) {
    return { success: false, error: t('toolExec.cannotGetCurrentTab'), tool_call_id: toolCallId };
  }
  const tabId = targetTab.id;

  return new Promise((resolve) => {
    if (direction === 'forward') {
      chrome.tabs.goForward(tabId, () => {
        if (chrome.runtime.lastError) {
          resolve({
            success: false,
            error: chrome.runtime.lastError.message,
            direction,
            tool_call_id: toolCallId
          });
        } else {
          resolve({ success: true, direction, tool_call_id: toolCallId });
        }
      });
    } else {
      chrome.tabs.goBack(tabId, () => {
        if (chrome.runtime.lastError) {
          resolve({
            success: false,
            error: chrome.runtime.lastError.message,
            direction,
            tool_call_id: toolCallId
          });
        } else {
          resolve({ success: true, direction, tool_call_id: toolCallId });
        }
      });
    }
  });
}

/**
 * 重新加载标签页
 */
export async function executeReloadTab(args, toolCallId) {
  const { tabId: rawTabId, bypassCache = false } = args;
  const tabId = rawTabId !== undefined ? parseInt(rawTabId, 10) : undefined;

  // 与关闭一致：未传 tabId 时取用户普通页面；显式目标若是插件自身页面则拒绝，
  // 否则刷新会重载独立窗口里的面板页，界面与运行态一起被重置。
  const targetTab = tabId !== undefined
    ? await chrome.tabs.get(tabId).catch(() => null)
    : await getActiveUserTab();

  if (!targetTab) {
    return {
      success: false,
      error: tabId !== undefined ? t('toolExec.tabNotFound') : t('toolExec.cannotGetCurrentTab'),
      tabId,
      bypassCache: !!bypassCache,
      tool_call_id: toolCallId
    };
  }
  if (isExtensionPageUrl(targetTab.url)) {
    return {
      success: false,
      error: t('toolExec.cannotOperateOwnPage'),
      tabId: targetTab.id,
      bypassCache: !!bypassCache,
      tool_call_id: toolCallId
    };
  }

  return new Promise((resolve) => {
    chrome.tabs.reload(targetTab.id, { bypassCache: !!bypassCache }, () => {
      if (chrome.runtime.lastError) {
        resolve({
          success: false,
          error: chrome.runtime.lastError.message,
          tabId: targetTab.id,
          bypassCache: !!bypassCache,
          tool_call_id: toolCallId
        });
      } else {
        resolve({
          success: true,
          tabId: targetTab.id,
          bypassCache: !!bypassCache,
          tool_call_id: toolCallId
        });
      }
    });
  });
}

/**
 * 执行 UI 原型预览/获取工具
 * action=preview: 创建并预览原型（需要 html + title）
 * action=get: 根据 prototypeId 获取原型代码（需要 prototypeId）
 */
export async function executePreviewUiPrototype(args, toolCallId, sessionId = null) {
  const { action = 'preview', html, title, description, prototypeId } = args;
  
  // ── action=get：获取已创建的原型代码 ──
  if (action === 'get') {
    console.log('[Background] exec get UI prototype:', 'prototypeId=', prototypeId);
    
    if (!prototypeId || !prototypeId.trim()) {
      return { success: false, error: t('toolExec.missingPrototypeId'), tool_call_id: toolCallId };
    }
    
    try {
      const prototype = await getUiPrototype(prototypeId.trim());
      
      if (!prototype) {
        return { success: false, error: t('toolExec.prototypeNotFound', { id: prototypeId }), tool_call_id: toolCallId };
      }
      
      console.log('[Background] get prototype successful:', prototype.title, 'HTMLlength:', prototype.html?.length);
      
      return { 
        success: true, 
        message: t('toolExec.prototypeCodeLoaded', { title: prototype.title }),
        prototypeId: prototype.id,
        title: prototype.title,
        description: prototype.description || '',
        html: prototype.html,
        tool_call_id: toolCallId 
      };
    } catch (err) {
      console.error('[Background] get UI prototype failed:', err);
      return { success: false, error: t('toolExec.fetchFailed', { error: err.message }), tool_call_id: toolCallId };
    }
  }
  
  // ── action=preview：创建并预览原型 ──
  console.log('[Background] exec  UI prototype preview:', 'title=', title, 'sessionId=', sessionId);
  
  if (!html || !html.trim()) {
    return { success: false, error: t('toolExec.missingHtmlParam'), tool_call_id: toolCallId };
  }
  
  if (!title || !title.trim()) {
    return { success: false, error: t('toolExec.missingTitleParam'), tool_call_id: toolCallId };
  }
  
  try {
    const newPrototypeId = 'proto_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
    
    const prototypeData = {
      id: newPrototypeId,
      title: title.trim(),
      description: description || '',
      html: html.trim(),
      sessionId: sessionId || null,
      createdAt: Date.now()
    };
    
    const saved = await saveUiPrototype(prototypeData);
    
    if (!saved) {
      return { success: false, error: t('toolExec.savePrototypeFailed'), tool_call_id: toolCallId };
    }
    
    console.log('[Background] UI prototype saved,ID:', newPrototypeId);

    // ── 尝试通过 Agent 写入文件并打开 ──
    let localOpened = false;
    let localPath = null;
    let isRemoteAgent = false;

    try {
      const config = await AgentClient.getAgentConfig();
      if (config.connected) {
        // 应用内部产物固定落代理全局默认目录的绝对路径：不随会话绑定漂移，
        // 否则切会话后预览会 404（产物不属于任何会话）
        const defaultWorkdir = (await getAgentDefaultWorkdir()) || '';
        const relativePath = defaultWorkdir
          ? `${String(defaultWorkdir).replace(/[/\\]+$/, '')}/prototypes/${newPrototypeId}/index.html`
          : `prototypes/${newPrototypeId}/index.html`;
        const writeResult = await AgentClient.writeFile(relativePath, html.trim());

        if (writeResult.success) {
          localPath = writeResult.path; // agent 返回的绝对路径
          console.log('[Background] prototype written Agent:', localPath);

          // 更新 IndexedDB 记录，保存 localPath
          await saveUiPrototype({ ...prototypeData, localPath });

          // 判断代理是否在本地
          const isLocal = await AgentClient.isLocalAgent();
          
          if (isLocal) {
            // 本地代理：直接在代理端浏览器打开
            const openResult = await AgentClient.openBrowser(localPath);
            if (openResult.success) {
              localOpened = true;
              console.log('[Background] prototype inagent-side browseropen:', localPath);
            } else {
              console.warn('[Background] agent-side browseropen failed:', openResult.error);
            }
          } else {
            // 远端代理：不在远端浏览器打开，标记由浏览器端打开
            isRemoteAgent = true;
            console.log('[Background] agent is remote,in browser sidelabelpageopenprototype');
          }
        } else {
          console.warn('[Background] Agent filewrite failed:', writeResult.error);
        }
      }
    } catch (err) {
      console.warn('[Background] Agent prototype write/open failed,fallback to Side Panel:', err.message);
    }

    chrome.runtime.sendMessage({
      type: 'SHOW_UI_PROTOTYPE',
      data: {
        prototypeId: newPrototypeId,
        title: prototypeData.title,
        description: prototypeData.description,
        localOpened,       // 是否已在代理端浏览器打开
        localPath,         // 代理端文件路径
        isRemoteAgent,     // 是否为远端代理（需浏览器端打开）
      }
    }).catch(() => {});
    
    return { 
      success: true, 
      message: localOpened ? `UI 原型 "${title}" 已创建并在代理端浏览器打开` : `UI 原型 "${title}" 已创建`,
      prototypeId: newPrototypeId,
      localOpened,
      isRemoteAgent,
      localPath,
      tool_call_id: toolCallId 
    };
  } catch (err) {
    console.error('[Background] exec  UI prototype preview failed:', err);
    return { success: false, error: t('toolExec.executionFailed', { error: err.message }), tool_call_id: toolCallId };
  }
}

// ========== 本地 Agent 工具处理函数 ==========

/**
 * Skill 加载/执行（合并后）
 * action=load: 加载 Skill 说明文档（带缓存）
 * action=run:  执行 Workflow Skill
 */
// 单次会话中已加载的 Skill 缓存（避免重复网络请求）
// 键必须带会话与工作目录维度：项目级技能按会话工作目录解析，同名技能在不同项目里内容不同
const skillLoadCache = new Map(); // `${sessionId||''}:${workdir}:${name}` → { timestamp, prompt, skill }

/**
 * 清空 Skill 加载缓存（切换代理时调用）
 */
export function clearSkillLoadCache() {
  skillLoadCache.clear();
}

async function executeAgentSkill(args, toolCallId, sessionId = null) {
  const { action, name, params = {} } = args;
  if (!name) return { success: false, error: t('toolExec.missingNameParam'), tool_call_id: toolCallId };

  // action=run: 执行 Workflow Skill
  if (action === 'run') {
    try {
      const result = await AgentClient.runSkill(name, params, sessionId);
      if (result.success) {
        return {
          success: true,
          content: result.message || `Skill "${name}" 执行完成`,
          execId: result.execId,
          partial: result.partial || false,
          results: result.results,
          tool_call_id: toolCallId
        };
      }
      return { success: false, error: result.error || t('toolExec.skillExecFailed'), tool_call_id: toolCallId };
    } catch (err) {
      return { success: false, error: t('toolExec.skillExecException', { error: err.message }), tool_call_id: toolCallId };
    }
  }

  // action=load（默认）: 加载 Skill 说明文档
  // 检查缓存（60 秒内有效；按「会话 + 有效目录 + 技能名」隔离，避免项目技能串味）
  // 目录是最小必要维度：同一会话切换项目后，同名技能的 prompt 完全不同
  let cacheWorkdir = '';
  if (sessionId) {
    try { cacheWorkdir = (await getEffectiveWorkdir(sessionId)) || ''; } catch { /* 目录解析失败时退回会话级缓存 */ }
  }
  const cacheKey = `${sessionId || ''}:${cacheWorkdir}:${name}`;
  const cached = skillLoadCache.get(cacheKey);
  if (cached && (Date.now() - cached.timestamp < 60000)) {
    return {
      success: true,
      content: t('toolExec.skillLoadedCached', { name, prompt: cached.prompt }),
      skill: cached.skill,
      tool_call_id: toolCallId
    };
  }

  try {
    // 带会话作用域：代理端会优先在 <workdir>/.ai-helper/skills 中查找同名技能
    const result = await AgentClient.getAgentSkillPrompt(name, sessionId);
    if (result.success) {
      // 写入缓存
      skillLoadCache.set(cacheKey, { timestamp: Date.now(), prompt: result.prompt, skill: result.skill });
      return {
        success: true,
        content: t('toolExec.skillLoaded', { name, prompt: result.prompt }),
        skill: result.skill,
        tool_call_id: toolCallId
      };
    }
    return { success: false, error: result.error || t('toolExec.skillLoadFailed'), tool_call_id: toolCallId };
  } catch (err) {
    return { success: false, error: t('toolExec.skillLoadException', { error: err.message }), tool_call_id: toolCallId };
  }
}

/**
 * Agent 文件读取
 */
async function executeAgentReadFile(args, toolCallId, sessionId = null) {
  const { path } = args;
  if (!path) return { success: false, error: t('toolExec.missingPathParam'), tool_call_id: toolCallId };
  
  const result = await AgentClient.readFile(path, sessionId);
  if (result.success) {
    return { success: true, content: result.content, size: result.size, path: result.path, tool_call_id: toolCallId };
  }
  return { success: false, error: result.error, tool_call_id: toolCallId };
}

// ========== P0/P1 新增工具 (2026-06-28) ==========

/**
 * 等待页面导航完成
 * 监听 tab 更新事件，等待页面加载到指定状态
 */
async function executeWaitForNavigation(args, toolCallId, sessionId) {
  // timeout 单位毫秒；不归一时模型按"秒"传 30 会让监听在 30ms 后就判超时
  const safeTimeout = clampTimeoutMs(args.timeout, TOOL_TIMEOUT_BOUNDS.navigation);
  const { waitUntil = 'load', tabId: argsTabId } = args;

  try {
    const lastOperatedTab = sessionId ? getLastOperatedTab(sessionId) : null;
    const tabId = argsTabId || lastOperatedTab || await getActiveTabId();
    if (!tabId) return { success: false, error: t('toolExec.noTabAvailable'), tool_call_id: toolCallId };

    console.log('[Background] waitingpage navigationcomplete: tabId=', tabId, 'waitUntil=', waitUntil, 'timeout=', safeTimeout);

    return new Promise((resolve) => {
      let resolved = false;
      const timeoutId = setTimeout(() => {
        if (!resolved) {
          resolved = true;
          chrome.tabs.onUpdated.removeListener(listener);
          console.warn('[Background] waitingnavigatetimeout:', safeTimeout + 'ms');
          resolve({ success: false, error: t('toolExec.navWaitTimeout', { timeout: safeTimeout }), tool_call_id: toolCallId });
        }
      }, safeTimeout);

      // 立刻检查一次：如果当前 tab 已经是 complete 状态则立即返回
      chrome.tabs.get(tabId, (tab) => {
        if (chrome.runtime.lastError || !tab) {
          clearTimeout(timeoutId);
          if (!resolved) { resolved = true; resolve({ success: false, error: t('toolExec.tabUnavailable'), tool_call_id: toolCallId }); }
          return;
        }
        if (tab.status === 'complete' && waitUntil === 'load') {
          clearTimeout(timeoutId);
          if (!resolved) { resolved = true; resolve({ success: true, status: 'complete', url: tab.url, message: t('toolExec.pageLoaded'), tool_call_id: toolCallId }); }
          return;
        }
        if (tab.status === 'complete' && waitUntil === 'domcontentloaded') {
          clearTimeout(timeoutId);
          if (!resolved) { resolved = true; resolve({ success: true, status: 'complete', url: tab.url, message: t('toolExec.domReady'), tool_call_id: toolCallId }); }
          return;
        }
      });

      const listener = (updatedTabId, changeInfo, tab) => {
        if (updatedTabId !== tabId) return;
        if (resolved) return;

        if (waitUntil === 'networkidle') {
          // networkIdle 策略：状态为 complete 后，再等 500ms 无新网络活动
          if (changeInfo.status === 'complete') {
            setTimeout(() => {
              if (!resolved) {
                resolved = true;
                clearTimeout(timeoutId);
                chrome.tabs.onUpdated.removeListener(listener);
                resolve({ success: true, status: 'complete', url: tab.url, message: t('toolExec.networkIdle'), tool_call_id: toolCallId });
              }
            }, 500);
          }
        } else if (changeInfo.status === 'complete') {
          resolved = true;
          clearTimeout(timeoutId);
          chrome.tabs.onUpdated.removeListener(listener);
          resolve({ success: true, status: 'complete', url: tab.url, message: t('toolExec.pageLoadComplete'), tool_call_id: toolCallId });
        } else if (changeInfo.status === 'loading' && waitUntil === 'domcontentloaded') {
          // 对于 domcontentloaded，loading 状态已经意味着 DOM 开始解析
          // 但我们仍然等 complete（稳妥）
        }
      };

      chrome.tabs.onUpdated.addListener(listener);
    });
  } catch (err) {
    return { success: false, error: t('toolExec.executionFailed', { error: err.message }), tool_call_id: toolCallId };
  }
}



/**
 * Agent 文件写入
 */
async function executeAgentWriteFile(args, toolCallId, sessionId = null) {
  const { path, content } = args;
  if (!path) return { success: false, error: t('toolExec.missingPathParam'), tool_call_id: toolCallId };
  if (content === undefined || content === null) return { success: false, error: t('toolExec.missingContent'), tool_call_id: toolCallId };
  
  const result = await AgentClient.writeFile(path, content, sessionId);
  if (result.success) {
    appendAuditLog('file_write', `Write file: ${result.path}`, { path: result.path, size: result.size });
    return { success: true, message: t('toolExec.fileWritten', { path: result.path, size: result.size }), path: result.path, size: result.size, tool_call_id: toolCallId };
  }
  return { success: false, error: result.error, tool_call_id: toolCallId };
}

/**
 * Agent 目录列表
 */
async function executeAgentListDir(args, toolCallId, sessionId = null) {
  const { path } = args;
  
  const result = await AgentClient.listDir(path || '.', sessionId);
  if (result.success) {
    const files = result.entries?.filter(e => e.type === 'file') || [];
    const dirs = result.entries?.filter(e => e.type === 'directory') || [];
    const text = `${t('toolExec.dirContent', { path: result.path, count: result.entries?.length || 0 })}\n` +
      `  📁 ${dirs.length} 个目录\n` +
      `  📄 ${files.length} 个文件\n\n` +
      (result.entries || []).map(e => `  ${e.type === 'directory' ? '📁' : '📄'} ${e.name}${e.type === 'file' ? ` (${e.size} 字节)` : ''}`).join('\n');
    return { success: true, content: text, path: result.path, entries: result.entries, tool_call_id: toolCallId };
  }
  return { success: false, error: result.error, tool_call_id: toolCallId };
}

/**
 * Agent 文件删除
 */
async function executeAgentDeleteFile(args, toolCallId, sessionId = null) {
  const { path } = args;
  if (!path) return { success: false, error: t('toolExec.missingPathParam'), tool_call_id: toolCallId };
  
  const result = await AgentClient.deleteFile(path, sessionId);
  if (result.success) {
    const typeLabel = t(result.isDir ? 'toolExec.typeDirectory' : 'toolExec.typeFile');
    const typeLabelEn = result.isDir ? 'directory' : 'file';
    appendAuditLog('file_delete', `Delete ${typeLabelEn}: ${result.path}`, { path: result.path, isDir: result.isDir });
    return { success: true, message: t('toolExec.trashDeleted', { typeLabel, path: result.path }), path: result.path, isDir: result.isDir, tool_call_id: toolCallId };
  }
  return { success: false, error: result.error, tool_call_id: toolCallId };
}

/**
 * Agent 回收站列表
 */
async function executeAgentListTrash(args, toolCallId) {
  const result = await AgentClient.getTrashList();
  if (result.success) {
    let entries = result.entries || [];
    // 按可选的 type 参数过滤文件/目录
    if (args.type === 'file') {
      entries = entries.filter(e => !e.isDir);
    } else if (args.type === 'directory') {
      entries = entries.filter(e => e.isDir);
    }
    // 按可选的 hours 参数过滤时间范围
    if (args.hours && typeof args.hours === 'number' && args.hours > 0) {
      const cutoff = Date.now() - args.hours * 3600 * 1000;
      entries = entries.filter(e => e.deletedAt >= cutoff);
    }
    if (entries.length === 0) {
      const typeHint = args.type === 'file' ? '文件' : args.type === 'directory' ? '目录' : '项目';
      return { success: true, content: t('toolExec.trashEmpty', { typeHint }), entries: [], tool_call_id: toolCallId };
    }
    const now = Date.now();
    const text = `回收站中共有 ${entries.length} 个项目（7天后自动清理）:\n\n` +
      entries.map((e, i) => {
        const age = Math.round((now - e.deletedAt) / (1000 * 60 * 60));
        const ageStr = age < 1 ? '刚刚' : age < 24 ? `${age}小时前` : `${Math.round(age / 24)}天前`;
        const typeLabel = e.isDir ? '📁 目录' : '📄 文件';
        return `  ${i + 1}. trashId: ${e.id}\n     ${typeLabel}: ${e.name}\n     原路径: ${e.originalPath}\n     大小: ${e.size} 字节 · ${ageStr}`;
      }).join('\n\n');
    return { success: true, content: text, entries, tool_call_id: toolCallId };
  }
  return { success: false, error: result.error, tool_call_id: toolCallId };
}

/**
 * Agent 回收站恢复
 */
async function executeAgentRestoreTrash(args, toolCallId) {
  const { trashId } = args;
  if (!trashId) return { success: false, error: t('toolExec.missingTrashId'), tool_call_id: toolCallId };

  const result = await AgentClient.restoreTrash(trashId);
  if (result.success) {
    appendAuditLog('file_restore', `Restore file: ${result.restoredPath}`, { trashId, restoredPath: result.restoredPath });
    return { success: true, message: t('toolExec.trashRestored', { path: result.restoredPath }), restoredPath: result.restoredPath, tool_call_id: toolCallId };
  }
  return { success: false, error: result.error, tool_call_id: toolCallId };
}

/**
 * Agent 文件/目录下载
 * 单文件直接返回 base64 内容触发下载，目录自动打包为 zip
 */
async function executeAgentDownloadFile(args, toolCallId, sessionId = null) {
  const { path } = args;
  if (!path) return { success: false, error: t('toolExec.missingPathParam'), tool_call_id: toolCallId };

  const result = await AgentClient.downloadFile(path, sessionId);
  if (!result.success) {
    return { success: false, error: result.error, tool_call_id: toolCallId };
  }

  try {
    const mimeType = result.mimeType || 'application/octet-stream';
    const dataUrl = `data:${mimeType};base64,${result.content}`;

    const downloadId = await new Promise((resolve, reject) => {
      chrome.downloads.download({
        url: dataUrl,
        filename: result.name,
        saveAs: false
      }, (id) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
        } else {
          resolve(id);
        }
      });
    });

    const desc = result.type === 'directory'
      ? `目录 "${path}" 已打包为 ${result.name} 并开始下载 (${formatFileSize(result.size)})`
      : `文件 "${result.name}" 已开始下载 (${formatFileSize(result.size)})`;
    return {
      success: true,
      content: desc,
      name: result.name,
      size: result.size,
      type: result.type,
      downloadId,
      tool_call_id: toolCallId
    };
  } catch (err) {
    return { success: false, error: `下载触发失败: ${err.message}`, tool_call_id: toolCallId };
  }
}

/**
 * 可取消的命令执行包装器
 * 用于非流式命令执行路径（execCommandWait），使其支持用户取消
 * 
 * @param {string} sessionId 
 * @param {string} toolCallId
 * @param {Promise} taskPromise - 实际的异步任务（如 execCommandWait）
 * @returns {Promise<{ cancelled: true } | { cancelled: false, value: any }>}
 */
async function executeWithCancel(sessionId, toolCallId, taskPromise) {
  let resolveCancel;
  const cancelPromise = new Promise(r => { resolveCancel = () => r(true); });
  
  // 注册到 runningAgentCommands，供 cancelRunningAgentCommands 调用
  if (sessionId) {
    runningAgentCommands.set(sessionId, { execId: null, ws: null, toolCallId, resolve: resolveCancel });
  }
  
  try {
    const result = await Promise.race([taskPromise, cancelPromise]);
    if (result === true) {
      // cancelPromise 胜出，返回取消标记
      return { cancelled: true };
    }
    return { cancelled: false, value: result };
  } finally {
    if (sessionId) {
      runningAgentCommands.delete(sessionId);
    }
  }
}

/**
 * 灰名单命令的用户确认（真实 UI 弹窗，复用敏感工具确认通道）。
 * 命令三级分级语义：黑名单直接拒用（agent 端不可绕过）、灰名单需用户确认、
 * 其余直接执行。确认放行与浏览器侧敏感工具共用同一语义：
 *   - 单次放行：仅覆盖本次命令；
 *   - 本次任务放行（hasLoopApproval）：同任务内后续灰名单命令自动放行。
 * 确认结果只由用户点击弹窗决定，模型无法绕过；超时/弹窗失败默认拒绝（fail-closed）。
 * @param {string} command
 * @param {string} reason - agent 端安全分级给出的确认原因
 * @param {string|null} sessionId
 * @param {string|null} toolCallId - 本次工具调用的唯一 ID，作为确认关联键
 *   （并行子任务各自等待命令确认时，一次点击只释放自己那条）
 * @returns {Promise<boolean>}
 */
async function requestCommandUserConfirmation(command, reason, sessionId, toolCallId) {
  // 任务级放行已授予：后续灰名单命令自动通过，不再弹窗
  if (hasLoopApproval(sessionId)) {
    logger.debug('[AgentExec] session got task-level approval, auto-pass command confirmation');
    return true;
  }
  try {
    return await requestToolConfirmation('agent_exec', { command, reason: reason || '' }, null, sessionId, toolCallId || null);
  } catch (err) {
    logger.debug('[AgentExec] command confirm dialog failed, default deny:', err?.message);
    return false;
  }
}

/**
 * 构建用户拒绝命令的标准结果（含审计留痕）
 */
function commandDeniedResult(command, cwd, toolCallId) {
  appendAuditLog('command_exec', `User denied command: ${command}`, { command, cwd });
  return {
    success: false,
    error: t('toolExec.commandUserDenied'),
    content: t('toolExec.commandUserDenied'),
    tool_call_id: toolCallId
  };
}

/**
 * 黑名单（deny）命令的标准结果。
 *
 * agent 端 checkCommand 里黑名单先于 force 判定，扩展端和模型都绕不过；这里除了透传
 * 拒绝原因，还必须明确告诉模型「换写法也不会过」——模型最常见的反应是把同一条命令
 * 拆开、把 sudo 换成 doas、或者加个管道再试一遍，撞的仍是同一堵墙，白烧轮数预算
 * （目标模式下直接吃掉 turnBudget，严重时把整个目标拖到 budget_limited）。
 * 这是「拒绝要生效得彻底」，不是给用户加确认——目标模式的前提就是无人值守，
 * 弹窗拦不住任何东西，只会超时变拒绝。
 * @param {string} [reason] agent 端给出的拒绝原因（含命中规则的细节）
 * @param {string} toolCallId
 * @returns {{success: boolean, level: string, error: string, content: string, tool_call_id: string}}
 */
function commandBlockedResult(reason, toolCallId) {
  const message = `${reason || t('toolExec.commandExecDenied')} ${t('toolExec.commandDeniedNoRetry')}`;
  return { success: false, level: 'deny', error: message, content: message, tool_call_id: toolCallId };
}

// ===== 插件端超时保险参数（决策权威在 Agent 端，此处只做外层兜底） =====
export const EXEC_MAX_EXTENSIONS = 5;           // 与 agent 端 MAX_TIMEOUT_EXTENSIONS 对齐
export const EXEC_TOTAL_BUDGET_CAP_MS = 600000; // 与 agent 端 TOTAL_BUDGET_CAP_MS 对齐
export const EXEC_GUARD_MARGIN_MS = 30000;

/** Agent 端理论最大预算（含全部延长并封顶） */
export function computeExecMaxTotalMs(effectiveTimeout) {
  return Math.min(effectiveTimeout * (1 + EXEC_MAX_EXTENSIONS), EXEC_TOTAL_BUDGET_CAP_MS);
}
/** 插件端硬保险：Agent 裁决失效/不可达时到点终止并杀进程 */
export function computeExecGuardMs(effectiveTimeout) {
  return computeExecMaxTotalMs(effectiveTimeout) + EXEC_GUARD_MARGIN_MS;
}

/**
 * agent_exec 的 cwd 收敛到本会话冻结目录：
 * - 相对路径按冻结目录拼接；绝对路径越界则丢弃并写审计日志
 * - 最终仍由代理端（按会话注册表）复核，这里只是不让模型/陈旧路径把目录带偏
 * @param {string|undefined} cwd
 * @param {string|null} sessionId
 * @returns {Promise<{cwd: string|undefined, requested: string, dropped: boolean}>}
 */
async function convergeSessionCwd(cwd, sessionId) {
  const requested = typeof cwd === 'string' ? cwd.trim() : '';
  if (!sessionId) return { cwd, requested, dropped: false };
  let root = '';
  try {
    root = (await getEffectiveWorkdir(sessionId)) || '';
  } catch (err) {
    logger.warn('[AgentExec] resolve session workdir failed:', err?.message || err);
    return { cwd, requested, dropped: false };
  }
  if (!root) return { cwd, requested, dropped: false };
  const { cwd: scoped, dropped, original } = resolveScopeCwd(cwd, root);
  if (dropped) {
    logger.warn('[AgentExec] cwd converged to session workdir:', original, '->', scoped);
    appendAuditLog('cwd_converged', `cwd converged: ${original} -> ${scoped}`, {
      sessionId, requested: original, workdir: scoped,
    });
  }
  return { cwd: scoped, requested: original || requested, dropped };
}

export async function executeAgentExecCommand(args, toolCallId, sessionId) {
  const { command, timeoutMs } = args;
  // 执行目录一律收敛到本会话的冻结目录（并行会话之间互不影响）
  const { cwd, requested: cwdRequested, dropped: cwdDropped } = await convergeSessionCwd(args.cwd, sessionId);
  // 收敛必须让模型看见：否则模型会把「cwd 不生效」当成参数被忽略，反复重试或按错误目录解释输出
  const withCwdNotice = (result) => {
    if (!cwdDropped || !result) return result;
    const notice = t('toolExec.cwdConvergedNotice', { requested: cwdRequested, workdir: cwd });
    // 不能凭空给没有 content 的结果补一个「只有提示」的 content：
    // 上层按 `content ?? JSON.stringify(toolResult)` 取模型可见文本，补了会把命令输出整个盖掉
    if (result.content) result.content = `${notice}\n\n${result.content}`;
    if (result.message) result.message = `${notice}\n\n${result.message}`;
    if (!result.content && !result.message) result.message = notice;
    result.cwd = cwd;
    result.cwdConverged = true;
    return result;
  };
  if (!command) return { success: false, error: t('toolExec.missingCommand'), tool_call_id: toolCallId };

  const config = await getStoredConfig();
  // 安全语义（与 agent 端 security.js 命令分级联动）：
  // - 开关打开（默认）：灰名单命令必须经真实用户确认弹窗放行。模型自带的 force 参数
  //   不可信（等于模型自我批准），一律忽略；force 只能由用户点击弹窗后由扩展端授予。
  // - 开关关闭：用户已明确选择"灰名单自动放行"，此时才以 force 跳过灰名单
  //   （黑名单始终不可绕过，见 agent 端 checkCommand）。
  const confirmationEnabled = config.reactConfig.toolConfirmationEnabled !== false;
  let effectiveForce = !confirmationEnabled;
  const useAgentStream = config.streamConfig?.streamEnabled !== false;
  
  const MIN_TIMEOUT_MS = 5000;
  const effectiveTimeout = typeof timeoutMs === 'number' && timeoutMs > 0 
    ? Math.max(MIN_TIMEOUT_MS, timeoutMs)
    : config.reactConfig.toolTimeout;
  const idleTimeoutMs = Math.max(120000, Math.min(effectiveTimeout * 0.8, 600000));

  if (useAgentStream) {
    let initResult = await AgentClient.execCommand(command, cwd, effectiveForce, effectiveTimeout, sessionId);
    
    if (initResult.level === 'deny') {
      return commandBlockedResult(initResult.error, toolCallId);
    }
    if (!initResult.success && !initResult.level) {
      return { success: false, error: initResult.error || t('toolExec.commandExecFailed'), tool_call_id: toolCallId };
    }
    if (initResult.level === 'confirm') {
      // 灰名单：弹真实用户确认框（模型无法绕过；超时/弹窗失败默认拒绝）
      const confirmed = await requestCommandUserConfirmation(command, initResult.reason, sessionId, toolCallId);
      if (!confirmed) {
        return commandDeniedResult(command, cwd, toolCallId);
      }
      // 用户已在弹窗确认 → 以 force 重新初始化（跳过灰名单，黑名单仍生效）
      effectiveForce = true;
      initResult = await AgentClient.execCommand(command, cwd, true, effectiveTimeout, sessionId);
      if (initResult.level === 'deny') {
        return commandBlockedResult(initResult.error, toolCallId);
      }
      if (!initResult.success && !initResult.level) {
        return { success: false, error: initResult.error || t('toolExec.commandExecFailed'), tool_call_id: toolCallId };
      }
    }

    const { execId, wsUrl } = initResult;
    const execStartedAt = Date.now();
    let stdoutCollected = '';
    let stderrCollected = '';
    let exitCode = null;
    let killed = false;
    let ws = null;
    let normalExit = false; // 标记是否正常收到 exit 消息
    let idleTimeout = false; // 标记是否因空闲超时结束（挂起型命令，进程仍存活）
    let timedOutByAgent = false; // Agent 上报 exit.timedOut → 预算耗尽被杀（区别于正常退出）
    // 注：cancelledSessions Set 替代了原来的 cancelled 局部变量，用于跨 handler 共享取消状态

    const cleanupAndStop = async (reason) => {
      // 关闭 WebSocket
      if (ws) {
        try { ws.close(); } catch {}
      }
      // 非正常退出时，终止后台进程，防止孤儿进程持续运行
      if (!normalExit && execId) {
        try {
          await AgentClient.stopCommand(execId, sessionId);
          console.log('[AgentExec] terminated commandprocess:', execId, reason ? `(origin reason : ${reason})` : '');
        } catch (stopErr) {
          console.warn('[AgentExec] terminate commandprocess failed:', stopErr.message);
        }
      }
    };

    try {
      ws = await AgentClient.createExecWebSocket(wsUrl, (data) => {
        if (data.type === 'stdout') {
          stdoutCollected += data.data;
          sendAgentStream(sessionId, execId, toolCallId, 'stdout', data.data);
        } else if (data.type === 'stderr') {
          stderrCollected += data.data;
          sendAgentStream(sessionId, execId, toolCallId, 'stderr', data.data);
        } else if (data.type === 'exit') {
          exitCode = data.exitCode;
          killed = data.killed;
          timedOutByAgent = data.timedOut === true;
          normalExit = true; // 竞态修复：回放消息可能在 wrapper 设置前到达
          sendAgentStreamDone(sessionId, execId, toolCallId, exitCode);
        }
      }, () => {
        // WebSocket 正常关闭后的处理已由 Promise 的 onclose 统一管理
        // 此处不再重复处理，避免与 Promise 的 resolve/reject 冲突
      }, (err) => {
        console.warn('[AgentExec] WebSocket error:', err);
      }, idleTimeoutMs);

      if (!ws) {
        throw new Error('创建 WebSocket 连接失败');
      }

      // 注册到 runningAgentCommands，以便取消时能关闭 WebSocket
      if (sessionId) {
        runningAgentCommands.set(sessionId, { execId, ws, toolCallId });
      }

      await new Promise((resolve, reject) => {
        // 将 resolve 函数存入 runningAgentCommands，以便取消时直接 resolve Promise
        // 不依赖 WebSocket 的 onclose/onerror 事件
        if (sessionId) {
          const entry = runningAgentCommands.get(sessionId);
          if (entry) entry.resolve = resolve;
        }
        
        // 竞态修复：exit 回放消息已在 onMessage 回调中处理完毕，无需包装 handler
        if (normalExit) {
          resolve();
          return;
        }
        
        const commandStartTime = Date.now();
        let totalTimeoutId = null;
        let lastOutputTime = Date.now();
        let resolved = false; // 防止 resolve/reject 被调用多次

        // 决策权威在 Agent 端：插件端不再自行延长，只派生“理论最大预算 + 保险余量”的外层兜底。
        const maxTotalMs = computeExecMaxTotalMs(effectiveTimeout);
        const guardMs = computeExecGuardMs(effectiveTimeout);

        // 取消兜底超时：当会话被标记为已取消后，如果3秒内没有正常 resolve/reject，强制 resolve
        // 防止 WebSocket 异常导致前端任务卡住
        const checkCancelledAndResolve = () => {
          if (cancelledSessions.has(sessionId)) {
            console.warn('[AgentExec] cancelfallbacktimeouttrigger,force resolve:', sessionId);
            exitCode = -1;
            sendAgentStreamDone(sessionId, execId, toolCallId, -1);
            clearInterval(cancelTimeoutId);
            clearTimeout(hardTimeoutId);
            resolve();
            return true;
          }
          return false;
        };
        const cancelTimeoutId = setInterval(checkCancelledAndResolve, 500);

        // 硬保险：Agent 端超时裁决失效/不可达时，到点终止并杀进程，防止命令永久挂起
        const hardTimeoutId = setTimeout(() => {
          const guardMsg = t('toolExec.execHardTimeout', { seconds: Math.round(guardMs / 1000) });
          console.error('[AgentExec] guard hard-timeout triggered:', guardMsg);
          clearInterval(cancelTimeoutId);
          clearTimeout(totalTimeoutId);
          exitCode = -1;
          sendAgentStreamDone(sessionId, execId, toolCallId, -1);
          cleanupAndStop(guardMsg).then(() => {
            reject(new Error(guardMsg));
          });
        }, guardMs);

        const finish = (result) => {
          if (resolved) return;
          resolved = true;
          clearTimeout(totalTimeoutId);
          clearInterval(cancelTimeoutId);
          clearTimeout(hardTimeoutId);
          if (result === 'resolve') {
            resolve();
          } else {
            reject(result);
          }
        };

        /**
         * 调度下一次超时检查（插件端只做观察/兜底，进程生命周期权威在 Agent 端）
         * 1. 空闲：无输出超过 idleTimeoutMs → 判定挂起型 daemon，显式 detach 交还 Agent 管理，关 WS 返回部分结果
         * 2. 总预算：elapsed >= maxTotalMs（Agent 理论上限 + 全部延长并封顶）仍无 exit → Agent 裁决失效，插件端保险终止
         */
        const scheduleTimeoutCheck = () => {
          if (totalTimeoutId) clearTimeout(totalTimeoutId);

          const now = Date.now();
          const elapsed = now - commandStartTime;
          const idleTime = now - lastOutputTime;

          // 空闲：长时间无输出 → 显式 daemon 豁免（先 detach 通知 Agent 保留进程，再关 WS）
          // 替代“WS 断连即清定时器”的隐式推断，通讯故障不再意外保活
          if (idleTime >= idleTimeoutMs) {
            idleTimeout = true;
            console.warn('[AgentExec] idle no output for', Math.round(idleTime / 1000), 's, detach to agent-managed daemon');
            AgentClient.detachCommand(execId, sessionId).catch(() => {});
            if (ws) { try { ws.close(); } catch {} }
            if (totalTimeoutId) clearTimeout(totalTimeoutId);
            finish('resolve');
            return;
          }

          // 总预算耗尽：Agent 端应已裁决 kill，若此处仍未收到 exit → 视为 Agent 裁决失效，插件端兜底终止
          if (elapsed >= maxTotalMs) {
            const errMsg = t('toolExec.execTotalTimeout', { seconds: Math.round(maxTotalMs / 1000) });
            console.warn('[AgentExec] execTotalTimeout reached (agent 裁决失效兜底):', errMsg);
            cleanupAndStop(errMsg).then(() => {
              finish(new Error(errMsg));
            });
            return;
          }

          // 正常调度：取空闲超时和剩余总预算中较小的值
          const remainingTotal = maxTotalMs - elapsed;
          const nextCheck = Math.min(idleTimeoutMs, remainingTotal);
          totalTimeoutId = setTimeout(scheduleTimeoutCheck, nextCheck);
        };

        scheduleTimeoutCheck();

        const originalOnMessage = ws.onmessage;
        ws.onmessage = (event) => {
          originalOnMessage(event);
          try {
            const data = JSON.parse(event.data);
            if (data.type === 'stdout' || data.type === 'stderr') {
              // 有输出，更新最后输出时间，重新调度超时检查
              lastOutputTime = Date.now();
              scheduleTimeoutCheck();
            } else if (data.type === 'exit') {
              normalExit = true;
              timedOutByAgent = data.timedOut === true;
              if (totalTimeoutId) clearTimeout(totalTimeoutId);
              try { ws.close(); } catch {}
              finish('resolve');
            } else if (data.type === 'error') {
              // Agent 端返回错误（如进程不存在、spawn 失败等），立即结束不等待超时
              console.warn('[AgentExec] Agent return error:', data.error, 'execId:', data.execId);
              if (totalTimeoutId) clearTimeout(totalTimeoutId);
              try { ws.close(); } catch {}
              cleanupAndStop(data.error || 'Agent 执行错误').then(() => {
                finish(new Error(data.error || 'Agent 端命令执行失败'));
              });
            }
          } catch {}
        };

        const originalOnClose = ws.onclose;
        ws.onclose = () => {
          if (totalTimeoutId) clearTimeout(totalTimeoutId);
          runningAgentCommands.delete(sessionId);
          // 用户主动取消：走正常结束路径，不触发错误处理
          const isCancelled = cancelledSessions.has(sessionId);
          if (isCancelled) {
            exitCode = -1;
            sendAgentStreamDone(sessionId, execId, toolCallId, -1);
            finish('resolve');
            return;
          }
          if (originalOnClose) originalOnClose();
          // 空闲超时：进程保留，不杀进程，不 reject
          if (idleTimeout) {
            finish('resolve');
            return;
          }
          // 非正常退出时终止后台进程，防止孤儿进程
          if (!normalExit) {
            exitCode = -1;
            sendAgentStreamDone(sessionId, execId, toolCallId, -1);
            cleanupAndStop('WebSocket 连接意外关闭').then(() => {
              finish(new Error('命令执行中断：WebSocket 连接意外关闭'));
            });
          } else {
            finish('resolve');
          }
        };

        const originalOnError = ws.onerror;
        ws.onerror = (err) => {
          if (totalTimeoutId) clearTimeout(totalTimeoutId);
          runningAgentCommands.delete(sessionId);
          // 用户主动取消：不触发错误处理，走正常结束路径
          const isCancelled = cancelledSessions.has(sessionId);
          if (isCancelled) {
            exitCode = -1;
            sendAgentStreamDone(sessionId, execId, toolCallId, -1);
            finish('resolve');
            return;
          }
          if (originalOnError) originalOnError(err);
          cleanupAndStop(err.message).then(() => {
            finish(err);
          });
        };
      });
    } catch (wsError) {
      const errorMessage = wsError.message || (wsError instanceof Error ? '未知错误' : String(wsError));
      console.warn('[AgentExec] WebSocket streaming failed:', errorMessage);
      // 确保关闭 WebSocket，防止连接泄露
      if (ws) { try { ws.close(); } catch {} }
      runningAgentCommands.delete(sessionId);
      // 用户主动取消：走正常结束路径，不触发错误处理或回退到同步模式
      const isCancelled = cancelledSessions.has(sessionId);
      if (isCancelled) {
        sendAgentStreamDone(sessionId, execId, toolCallId, -1);
        appendAuditLog('command_exec', `Command cancelled: ${command}`, { command, cwd, exitCode: -1, error: t('toolExec.userCancelled') });
        return {
          success: false,
          level: 'allow',
          execId,
          exitCode: -1,
          stdout: stdoutCollected,
          stderr: stderrCollected,
          killed: true,
          content: `${t('toolExec.commandCancelledWithOutput')}${stdoutCollected ? 'stdout:\n\`\`\`\n' + stdoutCollected + '\n\`\`\`' : ''}${stderrCollected ? '\nstderr:\n\`\`\`\n' + stderrCollected + '\n\`\`\`' : ''}`,
          message: `${t('toolExec.commandCancelledWithOutput')}${stdoutCollected ? 'stdout:\n\`\`\`\n' + stdoutCollected + '\n\`\`\`' : ''}${stderrCollected ? '\nstderr:\n\`\`\`\n' + stderrCollected + '\n\`\`\`' : ''}`,
          error: t('toolExec.userCancelled')
        };
      }
      // 进程已在 Agent 端启动（拿到过 execId）→ 绝不同步重跑，防止副作用双重执行；
      // 仅 init 本身失败（无 execId，进程未启动）才允许回退到同步模式
      const processStarted = !!execId;
      if (processStarted) {
        sendAgentStreamDone(sessionId, execId, toolCallId, -1);
        appendAuditLog('command_exec', `Command failed: ${command}`, { command, cwd, exitCode: -1, error: errorMessage });
        return withCwdNotice({
          success: false,
          level: 'allow',
          execId,
          exitCode: -1,
          stdout: stdoutCollected,
          stderr: stderrCollected,
          killed: true,
          message: t('toolExec.commandExecFailedWithOutput', {
            error: errorMessage,
            output: (stdoutCollected ? 'stdout:\n\`\`\`\n' + stdoutCollected + '\n\`\`\`' : '') + (stderrCollected ? '\nstderr:\n\`\`\`\n' + stderrCollected + '\n\`\`\`' : '')
          }),
          error: errorMessage
        });
      }
      console.warn('[AgentExec] exec init failed before process start, fallback to sync mode:', errorMessage);
      // 为同步回退路径也注册取消机制
      let result = await executeWithCancel(sessionId, toolCallId, 
        AgentClient.execCommandWait(command, cwd, effectiveForce, effectiveTimeout, sessionId, computeExecGuardMs(effectiveTimeout))
      );
      if (result.cancelled) {
        return { success: false, content: t('toolExec.commandCancelled'), error: t('toolExec.userCancelled'), tool_call_id: toolCallId };
      }
      // 灰名单：弹真实用户确认框，确认后以 force 重试（黑名单始终不可绕过）
      if (result.value?.level === 'confirm') {
        const confirmed = await requestCommandUserConfirmation(command, result.value.reason, sessionId, toolCallId);
        if (!confirmed) {
          return commandDeniedResult(command, cwd, toolCallId);
        }
        result = await executeWithCancel(sessionId, toolCallId,
          AgentClient.execCommandWait(command, cwd, true, effectiveTimeout, sessionId, computeExecGuardMs(effectiveTimeout))
        );
        if (result.cancelled) {
          return { success: false, content: t('toolExec.commandCancelled'), error: t('toolExec.userCancelled'), tool_call_id: toolCallId };
        }
      }
      return withCwdNotice(formatAgentExecResult(result.value, command, cwd, toolCallId));
    }

    appendAuditLog('command_exec', `Execute command: ${command}`, { command, cwd, exitCode });
    
    // 空闲超时：挂起型命令（如服务启动），返回已收集的输出作为部分结果
    if (idleTimeout) {
      sendAgentStreamDone(sessionId, execId, toolCallId, 0);
      console.log('[AgentExec] idletimeout,returned partialresult (command possibly stillbackgroundrun )');
      const message = `命令仍在后台运行（已空闲超时，进程未终止）。\n\n执行期间输出:\n${stdoutCollected ? 'stdout:\n\`\`\`\n' + stdoutCollected + '\n\`\`\`' : '(无输出)'}${stderrCollected ? '\nstderr:\n\`\`\`\n' + stderrCollected + '\n\`\`\`' : ''}\n\n⚠️ 注意：此命令为挂起型进程（如服务/守护进程），进程仍在后台运行中。`;
      return withCwdNotice({
        success: true,
        level: 'allow',
        execId,
        partial: true,
        stdout: stdoutCollected,
        stderr: stderrCollected,
        content: message,
        message,
        hint: '命令为挂起型进程，仍在后台运行',
        tool_call_id: toolCallId
      });
    }
    
    // Agent 端超时权威裁决后上报 timedOut → 返回本地化的超时失败结果（预算耗尽/静默被杀）
    if (timedOutByAgent) {
      // 报「实际运行时长」而不是理论最大预算（timeoutMs×6）：后者并不等于真实耗时，会把正常到点杀说成 30s/36s
      const elapsedSeconds = Math.max(1, Math.round((Date.now() - execStartedAt) / 1000));
      const errMsg = t('toolExec.execTimedByAgent', { seconds: elapsedSeconds });
      appendAuditLog('command_exec', `Command timed out by agent: ${command}`, { command, cwd, exitCode, elapsedSeconds });
      sendAgentStreamDone(sessionId, execId, toolCallId, exitCode);
      return withCwdNotice({
        success: false,
        level: 'allow',
        execId,
        exitCode,
        stdout: stdoutCollected,
        stderr: stderrCollected,
        killed: true,
        timedOut: true,
        content: `${errMsg}\n${t('toolExec.collectedOutput')}${stdoutCollected ? 'stdout:\n```\n' + stdoutCollected + '\n```' : ''}${stderrCollected ? '\nstderr:\n```\n' + stderrCollected + '\n```' : ''}`,
        message: errMsg,
        error: errMsg,
        tool_call_id: toolCallId
      });
    }

    const hasExitCode = exitCode !== null && exitCode !== undefined;
    const isSuccess = hasExitCode && exitCode >= 0 && exitCode <= 127;
    const exitInfo = hasExitCode
      ? t('toolExec.exitCodeInfo', { code: exitCode })
      : t('toolExec.noExitCodeInfo');
    let message = t('toolExec.commandExecComplete', { exitInfo });
    if (stdoutCollected) message += '\n\n' + t('toolExec.stdoutOutput', { stdout: stdoutCollected });
    if (stderrCollected) message += '\n' + t('toolExec.stderrOutput', { stderr: stderrCollected });
    if (killed) message += '\n' + t('toolExec.commandKilledWarning');
    if (!hasExitCode) message += '\n' + t('toolExec.commandNoExitCodeWarning');
    return withCwdNotice({
      success: isSuccess,
      level: 'allow',
      execId,
      exitCode: hasExitCode ? exitCode : undefined,
      stdout: stdoutCollected,
      stderr: stderrCollected,
      killed,
      content: message,
      message,
      error: !isSuccess ? (hasExitCode ? t('toolExec.commandExitCodeError', { code: exitCode }) : t('toolExec.commandNoExitCodeErrorMsg')) : undefined,
      tool_call_id: toolCallId
    });
  }

  let result = await executeWithCancel(sessionId, toolCallId,
    AgentClient.execCommandWait(command, cwd, effectiveForce, effectiveTimeout, sessionId, computeExecGuardMs(effectiveTimeout))
  );
  if (result.cancelled) {
    return { success: false, content: t('toolExec.commandCancelled'), error: t('toolExec.userCancelled'), tool_call_id: toolCallId };
  }
  // 灰名单：弹真实用户确认框，确认后以 force 重试（黑名单始终不可绕过）
  if (result.value?.level === 'confirm') {
    const confirmed = await requestCommandUserConfirmation(command, result.value.reason, sessionId, toolCallId);
    if (!confirmed) {
      return commandDeniedResult(command, cwd, toolCallId);
    }
    result = await executeWithCancel(sessionId, toolCallId,
      AgentClient.execCommandWait(command, cwd, true, effectiveTimeout, sessionId, computeExecGuardMs(effectiveTimeout))
    );
    if (result.cancelled) {
      return { success: false, content: t('toolExec.commandCancelled'), error: t('toolExec.userCancelled'), tool_call_id: toolCallId };
    }
  }
  return withCwdNotice(formatAgentExecResult(result.value, command, cwd, toolCallId));
}

/**
 * 格式化 Agent 命令执行结果（非流式模式）
 */
function formatAgentExecResult(result, command, cwd, toolCallId) {
  // 黑名单拦截
  if (result.level === 'deny') {
    return commandBlockedResult(result.error, toolCallId);
  }

  // 网络/认证错误
  if (!result.success && !result.level) {
    return { success: false, error: result.error || t('toolExec.commandExecFailed'), tool_call_id: toolCallId };
  }
  
  // 灰名单 - 需要确认
  if (result.level === 'confirm') {
    return {
      success: true,
      level: 'confirm',
      message: t('toolExec.commandNeedConfirm', { reason: result.reason, command }),
      reason: result.reason,
      command,
      cwd,
      tool_call_id: toolCallId
    };
  }
  
  // 命令执行完毕，返回完整输出
  appendAuditLog('command_exec', `Execute command: ${command}`, { command, cwd, exitCode: result.exitCode });
  const hasExitCode = result.exitCode !== null && result.exitCode !== undefined;
  const isSuccess = hasExitCode && result.exitCode >= 0 && result.exitCode <= 127;
  const exitInfo2 = hasExitCode
    ? t('toolExec.exitCodeInfo', { code: result.exitCode })
    : t('toolExec.noExitCodeInfo');
  let msg2 = t('toolExec.commandExecComplete', { exitInfo: exitInfo2 });
  if (result.stdout) msg2 += '\n\n' + t('toolExec.stdoutOutput', { stdout: result.stdout });
  if (result.stderr) msg2 += '\n' + t('toolExec.stderrOutput', { stderr: result.stderr });
  if (result.killed) msg2 += '\n' + t('toolExec.commandKilledWarning');
  if (!hasExitCode) msg2 += '\n' + t('toolExec.commandNoExitCodeWarning');
  return {
    success: isSuccess,
    level: 'allow',
    execId: result.execId,
    exitCode: hasExitCode ? result.exitCode : undefined,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    killed: result.killed || false,
    message: msg2,
    error: !isSuccess ? (hasExitCode ? t('toolExec.commandExitCodeError', { code: result.exitCode }) : t('toolExec.commandNoExitCodeErrorMsg')) : undefined,
    tool_call_id: toolCallId
  };
}

/**
 * Agent 文件名搜索
 */
async function executeAgentSearchFiles(args, toolCallId, sessionId = null) {
  const { path, pattern, recursive, maxResults, excludeGlobs } = args;
  if (!path) return { success: false, error: t('toolExec.missingPathParam'), tool_call_id: toolCallId };
  const excludeList = Array.isArray(excludeGlobs) ? excludeGlobs : (typeof excludeGlobs === 'string' ? [excludeGlobs] : []);
  
  const result = await AgentClient.searchFiles(path, pattern || '*', recursive !== false, maxResults || 200, sessionId, excludeList);
  if (result.success) {
    const engineLabel = result.engine === 'fd' ? t('toolExec.engineLabelFd') : t('toolExec.engineLabelNodejs');
    const fileList = result.results.slice(0, 50).map(r => `${r.path} (${r.size} bytes)`).join('\n');
    const truncatedHint = result.truncated ? t('toolExec.searchTruncatedHint') : '';
    return {
      success: true,
      results: result.results,
      total: result.total,
      engine: result.engine,
      truncated: !!result.truncated,
      message: t('toolExec.agentSearchFilesResult', { total: result.total, engineLabel }) + '\n\n' + fileList + (result.total > 50 ? t('toolExec.fileListLimitHint', { count: 50 }) : '') + truncatedHint,
      tool_call_id: toolCallId
    };
  }
  return { success: false, error: result.error, tool_call_id: toolCallId };
}

/**
 * 把一条匹配结果格式化为「定位头 + 上下文行」
 */
function formatSearchMatch(r) {
  const header = `${r.file}:${r.line}`;
  if (!Array.isArray(r.context) || r.context.length === 0) {
    return `${header}\n${r.content}`;
  }
  const lines = r.context.map(c => `  ${c.line}${c.isMatch ? '>' : '|'} ${c.content}`).join('\n');
  return `${header}\n${lines}`;
}

/**
 * Agent 文件内容搜索
 */
async function executeAgentSearchContent(args, toolCallId, sessionId = null) {
  const { path, pattern, filePattern, caseSensitive, recursive, maxResults, contextLines, excludeGlobs } = args;
  if (!path) return { success: false, error: t('toolExec.missingPathParam'), tool_call_id: toolCallId };
  if (!pattern) return { success: false, error: t('toolExec.missingPattern'), tool_call_id: toolCallId };

  const ctxLines = Math.max(0, Math.min(Number(contextLines) || 0, 5));
  // 兼容模型偶尔传字符串 "true"/"false" 的情况，避免 "false" 被当成真值
  const isCaseSensitive = caseSensitive === true || caseSensitive === 'true' || caseSensitive === 1;
  const excludeList = Array.isArray(excludeGlobs) ? excludeGlobs : (typeof excludeGlobs === 'string' ? [excludeGlobs] : []);
  const result = await AgentClient.searchContent(
    path, pattern, filePattern || null,
    isCaseSensitive, recursive !== false, maxResults || 100,
    ctxLines,
    sessionId,
    excludeList
  );
  if (result.success) {
    const engineLabel = result.engine === 'rg' ? t('toolExec.engineLabelRipgrep') : t('toolExec.engineLabelNodejs');
    const matchList = result.results.slice(0, 30).map(formatSearchMatch).join('\n\n');
    const truncatedHint = result.truncated ? t('toolExec.searchTruncatedHint') : '';
    return {
      success: true,
      results: result.results,
      total: result.total,
      engine: result.engine,
      truncated: !!result.truncated,
      message: t('toolExec.agentSearchContentResult', { total: result.total, engineLabel }) + '\n\n' + matchList + (result.total > 30 ? t('toolExec.matchListLimitHint', { count: 30 }) : '') + truncatedHint,
      tool_call_id: toolCallId
    };
  }
  return { success: false, error: result.error, tool_call_id: toolCallId };
}

// ==================== 剪贴板工具（使用 Offscreen Document） ====================

let creatingOffscreenDocument = null;

async function ensureOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL('offscreen/offscreen.html');
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [offscreenUrl]
  });

  if (existingContexts.length > 0) {
    return;
  }

  if (creatingOffscreenDocument) {
    await creatingOffscreenDocument;
    return;
  }

  creatingOffscreenDocument = chrome.offscreen.createDocument({
    url: 'offscreen/offscreen.html',
    reasons: ['CLIPBOARD'],
    justification: '用于读写系统剪贴板内容'
  });

  try {
    await creatingOffscreenDocument;
  } finally {
    creatingOffscreenDocument = null;
  }
}

// ── 合并后的工具处理函数 ──

/**
 * page_content：合并 get_page_text/get_full_html/page_to_markdown/page_to_json
 * 根据 format 参数路由到对应的 content script 消息类型
 */
async function executeGetPageContent(args, toolCallId, sessionId, _sessionTabId) {
  const { format = 'text', selector, maxLength = 15000, tabId: argsTabId } = args;

  const messageTypeMap = {
    text: 'GET_PAGE_TEXT',
    html: 'GET_FULL_HTML'
  };

  const messageType = messageTypeMap[format];
  if (!messageType) {
    return { success: false, error: `不支持的格式: ${format}，可选: text, html`, tool_call_id: toolCallId };
  }

  try {
    // 模型主导 tabId，没传则用最近操作 tab，再没有则取当前活动 tab
    const lastOperatedTab = sessionId ? getLastOperatedTab(sessionId) : null;
    const targetTabId = argsTabId || lastOperatedTab || await getActiveTabId();
    if (!targetTabId) {
      return { success: false, error: t('toolExec.noTabAvailable'), tool_call_id: toolCallId };
    }
    const message = { type: messageType, selector, maxLength };
    return await sendToContentScriptWithRetry(targetTabId, message, toolCallId);
  } catch (e) {
    return { success: false, error: e.message, tool_call_id: toolCallId };
  }
}

/**
 * extract_data：合并 extract_table/extract_metadata/extract_links/extract_forms/extract_images
 * 根据 dataType 参数路由到对应的 content script 消息类型
 */
async function executeExtractData(args, toolCallId, sessionId, _sessionTabId) {
  const {
    dataType,
    selector,
    filterType = 'all',
    includeHeaders = true,
    format = 'json',
    includeImages = false,
    minWidth = 0,
    minHeight = 0,
    maxResults = 100,
    tabId: argsTabId
  } = args;

  if (!dataType) {
    return { success: false, error: t('toolExec.missingDataType'), tool_call_id: toolCallId };
  }

  const messageTypeMap = {
    table: 'EXTRACT_TABLE',
    metadata: 'EXTRACT_METADATA',
    links: 'EXTRACT_LINKS',
    forms: 'EXTRACT_FORMS',
    images: 'EXTRACT_IMAGES'
  };

  const messageType = messageTypeMap[dataType];
  if (!messageType) {
    return { success: false, error: `不支持的数据类型: ${dataType}，可选: table, metadata, links, forms, images`, tool_call_id: toolCallId };
  }

  try {
    // 模型主导 tabId，没传则用最近操作 tab，再没有则取当前活动 tab
    const lastOperatedTab = sessionId ? getLastOperatedTab(sessionId) : null;
    const targetTabId = argsTabId || lastOperatedTab || await getActiveTabId();
    if (!targetTabId) {
      return { success: false, error: t('toolExec.noTabAvailable'), tool_call_id: toolCallId };
    }

    const message = { type: messageType, selector, filterType, includeHeaders, format, includeImages, minWidth, minHeight, maxResults };
    return await sendToContentScriptWithRetry(targetTabId, message, toolCallId);
  } catch (e) {
    return { success: false, error: e.message, tool_call_id: toolCallId };
  }
}

/**
 * clipboard：合并 copy_to_clipboard/paste_from_clipboard/get_selected_content
 * 根据 action 参数路由到对应的处理器
 */
async function executeClipboard(args, toolCallId) {
  const { action, text, format = 'text' } = args;

  if (!action) {
    return { success: false, error: t('toolExec.missingAction'), tool_call_id: toolCallId };
  }

  if (action === 'copy') {
    return executeCopyToClipboard({ text }, toolCallId);
  }

  if (action === 'paste') {
    return executePasteFromClipboard({}, toolCallId);
  }

  if (action === 'get_selected') {
    try {
      const tabId = await getActiveTabId();
      if (!tabId) {
        return { success: false, error: t('toolExec.noTabAvailable'), tool_call_id: toolCallId };
      }
      return await sendToContentScriptWithRetry(tabId, { type: 'GET_SELECTED_CONTENT', format }, toolCallId);
    } catch (e) {
      return { success: false, error: e.message, tool_call_id: toolCallId };
    }
  }

  return { success: false, error: `不支持的操作: ${action}，可选: copy, paste, get_selected`, tool_call_id: toolCallId };
}

export async function executeCopyToClipboard(args, toolCallId) {
  const { text } = args;
  if (text === undefined || text === null) {
    return { success: false, error: t('toolExec.missingText'), tool_call_id: toolCallId };
  }

  try {
    await ensureOffscreenDocument();
    const response = await chrome.runtime.sendMessage({
      type: 'COPY_TO_CLIPBOARD',
      text: text
    });
    if (response?.success) {
      return { success: true, message: response.message || t('toolExec.copiedToClipboard'), tool_call_id: toolCallId };
    } else {
      return { success: false, error: response?.error || t('toolExec.copyFailed'), tool_call_id: toolCallId };
    }
  } catch (e) {
    return { success: false, error: e.message, tool_call_id: toolCallId };
  }
}

export async function executePasteFromClipboard(args, toolCallId) {
  try {
    await ensureOffscreenDocument();
    const response = await chrome.runtime.sendMessage({
      type: 'PASTE_FROM_CLIPBOARD'
    });
    if (response?.success) {
      return { success: true, text: response.text, tool_call_id: toolCallId };
    } else {
      return { success: false, error: response?.error || '粘贴失败', tool_call_id: toolCallId };
    }
  } catch (e) {
    return { success: false, error: e.message, tool_call_id: toolCallId };
  }
}

/**
 * 取消指定会话中正在运行的 Agent 命令
 * @param {string} sessionId - 会话 ID
 * @param {string} [mode='kill'] - 终止模式
 *   - 'kill': 关闭 WebSocket + 停止命令进程（默认）
 *   - 'wait': 仅关闭 WebSocket，进程继续运行
 */
export async function cancelRunningAgentCommands(sessionId, mode = 'kill') {
  console.log('[Background] cancelrunning Agent command,sessionId:', sessionId, 'mode:', mode);
  
  // 在全局 Set 中标记为已取消
  cancelledSessions.add(sessionId);
  
  const entry = runningAgentCommands.get(sessionId);
  if (!entry) {
    console.warn('[Background] runningAgentCommands not found entry:', sessionId);
    setTimeout(() => { cancelledSessions.delete(sessionId); }, 3000);
    return;
  }
  
  const { execId, ws, resolve, toolCallId } = entry;
  console.log('[Background] find to runningcommand,execId:', execId);
  
  // 清理 Map，防止重复触发
  runningAgentCommands.delete(sessionId);
  
  // ★ 先发送"执行完毕"消息给 UI，让界面停止显示"执行中"
  sendAgentStreamDone(sessionId, execId, toolCallId, -1);
  
  // ★ 直接 resolve Promise，不等待 WebSocket 事件
  // 无论 WebSocket 是否报错、onclose/onerror 是否触发，Promise 都会被 resolve
  if (resolve) {
    resolve();
    console.log('[Background] Promise direct resolve,task continuesexec ');
  }
  
  // 关闭 WebSocket（后台操作，可能触发 onclose/onerror，但不影响已 resolve 的 Promise）
  try { ws.close(); } catch (e) { /* ignore */ }
  
  // 异步停止进程，不阻塞返回
  if (mode === 'kill') {
    AgentClient.stopCommand(execId, sessionId).then(() => {
      console.log('[Background] stopped Agent command process:', execId);
    }).catch((err) => {
      console.warn('[Background] stop Agent command process failed:', err.message);
    });
  } else {
    console.log('[Background]  only disconnect WebSocket,command process continuesrun :', execId);
  }
  
  // 延迟清理取消标记
  setTimeout(() => {
    cancelledSessions.delete(sessionId);
  }, 3000);
}

// ========== 本地代理管理工具 ==========

/**
 * agent_list - 查询所有已配对的本地代理及其状态
 */
async function executeAgentList(args, toolCallId) {
  try {
    const agents = await AgentClient.getPairedAgents();
    const activeAgent = await AgentClient.getActiveAgent();
    
    const list = [];
    for (const agent of agents) {
      const reachable = AgentClient.isAgentReachable(agent.id);
      list.push({
        id: agent.id,
        name: agent.name,
        url: agent.url,
        reachable: reachable,           // null=未知, true=在线, false=离线
        disabled: agent.disabled || false,
        isActive: activeAgent?.id === agent.id
      });
    }
    
    const summary = list.map(a => {
      const status = a.disabled ? t('toolExec.agentStatusDisabled') : (a.reachable === true ? t('toolExec.agentStatusOnline') : a.reachable === false ? t('toolExec.agentStatusOffline') : t('toolExec.agentStatusUnknown'));
      const activeMark = a.isActive ? t('toolExec.agentStatusActive') : '';
      return `- ${a.name} (${a.id}): ${status}${activeMark}`;
    }).join('\n');
    
    return {
      success: true,
      content: t('toolExec.agentListContent', { summary, data: JSON.stringify(list, null, 2) }),
      agents: list,
      activeAgentId: activeAgent?.id || null,
      tool_call_id: toolCallId
    };
  } catch (err) {
    return { success: false, error: t('toolExec.agentListFailed', { error: err.message }), tool_call_id: toolCallId };
  }
}

/**
 * agent_switch - 切换到指定的本地代理
 */
async function executeAgentSwitch(args, toolCallId) {
  const { agentId, agentName } = args;
  
  if (!agentId && !agentName) {
    return { success: false, error: t('toolExec.missingAgentId'), tool_call_id: toolCallId };
  }
  
  try {
    const agents = await AgentClient.getPairedAgents();
    
    let targetAgent;
    if (agentId) {
      targetAgent = agents.find(a => a.id === agentId);
    }
    if (!targetAgent && agentName) {
      // 精确匹配
      targetAgent = agents.find(a => a.name === agentName);
      // 模糊匹配
      if (!targetAgent) {
        targetAgent = agents.find(a => a.name && a.name.toLowerCase().includes(agentName.toLowerCase()));
      }
    }
    
    if (!targetAgent) {
      const availableList = agents.map(a => `- ${a.name} (${a.id})`).join('\n');
      return {
        success: false,
        error: t('toolExec.agentNotFound', { id: agentId || agentName, list: availableList }),
        tool_call_id: toolCallId
      };
    }
    
    if (targetAgent.disabled) {
      return {
        success: false,
        error: t('toolExec.agentDisabled', { name: targetAgent.name }),
        tool_call_id: toolCallId
      };
    }
    
    const switched = await AgentClient.switchActiveAgent(targetAgent.id);
    if (!switched) {
      return {
        success: false,
        error: t('toolExec.agentSwitchFailedSimple', { name: targetAgent.name }),
        tool_call_id: toolCallId
      };
    }
    
    const reachable = AgentClient.isAgentReachable(targetAgent.id);
    const warning = reachable !== true ? t('toolExec.agentOfflineWarning') : '';
    
    return {
      success: true,
      content: t('toolExec.agentSwitchSuccess', { name: targetAgent.name, id: targetAgent.id, warning }),
      agentId: targetAgent.id,
      agentName: targetAgent.name,
      offline: reachable !== true,
      tool_call_id: toolCallId
    };
  } catch (err) {
    return { success: false, error: t('toolExec.agentSwitchFailed', { error: err.message }), tool_call_id: toolCallId };
  }
}
