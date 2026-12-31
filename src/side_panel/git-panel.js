// git-panel.js - 工作目录的 Git 源代码管理视图
//
// 只负责「展示与操作」：仓库发现、路径校验、git 命令全部在 Agent 端完成。
// 视图复用工作目录面板的容器与预览浮层，进入/退出由 workspace-panel.js 切换 class 控制。
import { t, registerTranslations, getLanguage } from '../shared/i18n.js';
import { showToast, escapeHtml, storageGetLocal } from './utils.js';
import { bindHeaderDblClick } from './panel-fullscreen.js';
import { formatFileSize, readFileContent, writeFileContent, looksLikeBinaryText } from './workspace-manager.js';
import { resolveHistoryNav } from './input-history-nav.js';
import {
  gitStatus,
  gitRecheck,
  gitInit,
  gitDiff,
  gitStage,
  gitUnstage,
  gitDiscard,
  gitCommit,
  gitLog,
  gitLogAuthors,
  gitReflog,
  gitShow,
  gitBranches,
  gitCheckout,
  gitRemote,
  gitCreateBranch,
  gitCheckoutRemote,
  gitDeleteBranch,
  gitRenameBranch,
  gitMergeBranch,
  gitSetBranchUpstream,
  gitDeleteRemoteBranch,
  gitTags,
  gitCreateTag,
  gitDeleteTag,
  gitPushTag,
  gitRevert,
  gitCherryPick,
  gitResolveConflict,
  gitContinueOperation,
  gitAbortOperation,
  gitFileHistory,
  gitBlame,
  gitAddIgnore,
  gitIgnoreList,
  gitIgnoreRemove,
  gitIgnoreSave,
  gitExcludeGet,
  gitExcludeSave,
  gitRemotes,
  gitWorktrees,
  gitWorktreeAdd,
  gitWorktreeRemove,
  gitWorktreePrune,
  gitWorktreeSetLock,
  gitReset,
  gitCheckoutDetached,
  gitCompare,
  gitSquash,
  gitCreateBranchAt,
  gitRemoteAdd,
  gitRemoteRemove,
  gitRemoteRename,
  gitRemoteSetUrl,
  gitWebUrl,
  gitStashList,
  gitStashDiff,
  gitStashSave,
  gitStashAction,
  gitUndoCommit,
  gitDiscardAll,
  gitCleanUntracked,
} from './workspace-manager.js';
import { showInputDialog } from './input-dialog.js';
import { generateCommitMessage } from './commit-message-generator.js';
import {
  readCommitPromptTemplates,
  saveCommitPromptTemplates,
  getDefaultCommitPromptTemplate,
  normalizePromptLang,
  readProjectCommitPrompt,
  saveProjectCommitPrompt,
  clearProjectCommitPrompt,
  resolveCommitPromptTemplate,
} from './commit-prompt-store.js';
import panelState from './state.js';

// 分支/HEAD 发生变化时派发的全局事件：输入区分支 chip 订阅它并强制重新取数，
// 避免「Git 面板已切分支、输入区还显示旧分支」
export const GIT_STATE_CHANGED_EVENT = 'git-state-changed';

registerTranslations('zh', {
  gitView: {
    tab: 'Git',
    refresh: '刷新 Git 状态',
    stageAll: '暂存全部',
    unstageAll: '取消全部暂存',
    staged: '已暂存',
    changes: '更改',
    changesTab: '更改',
    historyTab: '历史',
    branch: '当前分支',
    switchBranch: '切换分支',
    switchRepo: '切换仓库',
    repoSearchPlaceholder: '搜索仓库',
    repoNoMatch: '没有匹配的仓库',
    branchSearchPlaceholder: '搜索分支',
    branchBadge: '分支',
    branchNoMatch: '没有匹配的分支',
    localBranches: '本地分支',
    remoteBranches: '远程分支',
    remoteBadge: '远程',
    createBranch: '创建新分支',
    createBranchTitle: '创建并切换到新分支',
    createBranchFromTitle: '从 {branch} 创建并切换新分支',
    createBranchFromAction: '基于此分支新建',
    createBranchPlaceholder: '输入新分支名称',
    createBranchDone: '已创建并切换到 {branch}',
    createBranchFailed: '创建分支失败',
    manageBranches: '管理',
    manageBranchesTitle: '分支管理',
    branchesTab: '分支',
    branchTabSelectedCount: '已选 {count} 个分支',
    branchTabSwap: '交换方向',
    branchTabCompareSelected: '比较所选',
    branchTabClearSelection: '取消选择',
    branchTabRefresh: '刷新分支列表',
    branchTabDeleteSelected: '删除所选本地分支 ({count})',
    branchTabDeleteSelectedTitle: '批量删除本地分支',
    branchTabDeleteSelectedConfirm: '将删除以下 {count} 个本地分支：\n\n{branches}\n\n未合并分支不会被强制删除。确定继续？',
    branchTabDeleteResult: '批量删除完成：成功 {success} 个，失败 {failed} 个',
    branchCountTitle: '本地分支 {local} 个 + 远程分支 {remote} 个',
    branchCurrentBadge: '当前',
    branchActionCheckout: '切换',
    branchActionMerge: '合并到当前',
    branchActionRename: '重命名',
    branchActionDelete: '删除',
    branchMoreActions: '更多操作',
    branchUpstream: '上游',
    branchUpstreamTitle: '设置分支上游',
    branchUpstreamNone: '取消上游',
    branchUpstreamSet: '已设置上游 {upstream}',
    branchUpstreamUnset: '已取消上游',
    remoteBranchesTitle: '远程分支',
    remoteBranchesEmpty: '暂无远程分支',
    remoteBranchDelete: '删除远端',
    remoteBranchDeleteTitle: '删除远端分支',
    remoteBranchDeleteConfirm: '将从远端删除 {branch}，确定继续？',
    remoteBranchDeleted: '已删除远端分支 {branch}',
    deleteBranchTitle: '删除分支',
    deleteBranchConfirm: '确定删除本地分支 {branch}？',
    deleteBranchDone: '已删除分支 {branch}',
    forceDeleteTitle: '分支未完全合并',
    forceDeleteMessage: '分支 {branch} 还有未合并的提交，仍要强制删除吗？',
    forceDeleteConfirm: '强制删除',
    renameBranchTitle: '重命名分支',
    renameBranchPlaceholder: '输入新的分支名称',
    renameBranchDone: '已重命名为 {branch}',
    mergeBranchTitle: '合并分支',
    mergeConfirm: '把 {branch} 合并到当前分支 {current}？',
    mergeAction: '合并',
    mergeDone: '已合并 {branch}',
    mergeOptionsTitle: '合并选项',
    mergeNoFf: '禁用快进（--no-ff）',
    mergeSquash: 'Squash（仅暂存，不自动提交）',
    mergeSquashed: '已 squash 到暂存区，请提交',
    historySearchPlaceholder: '搜索提交信息、作者或哈希',
    historySearchEmpty: '没有匹配的提交',
    authorFilterAll: '全部作者',
    changesViewList: '列表',
    changesViewTree: '目录',
    treeEmpty: '没有目录内容',
    ignoreManage: '忽略规则…',
    ignoreManageTitle: '.gitignore 规则',
    ignoreAddPlaceholder: '输入要忽略的路径或规则，例如 dist/',
    ignoreAdd: '添加规则',
    ignoreRemove: '删除',
    ignoreEmpty: '暂无忽略规则',
    ignoreAddDone: '已添加忽略规则',
    ignoreExists: '该规则已存在',
    ignoreRemoved: '已删除规则 {pattern}',
    ignoreLoadFailed: '读取 .gitignore 失败',
    excludeMenu: '本地忽略（info/exclude）',
    excludeTitle: '本地忽略规则（.git/info/exclude）',
    excludeSaved: '已保存本地忽略规则',
    excludeHint: '只影响本机，不会提交到仓库',
    ignoreEditRaw: '编辑原文',
    ignoreSave: '保存',
    ignoreBack: '返回列表',
    ignoreSaved: '已保存 .gitignore',
    historyLoadMore: '加载更多',
    historyClearFilters: '清空',
    historyExpandFilters: '展开更多搜索条件',
    historyCollapseFilters: '收起搜索条件',
    historyExpandFiltersShort: '展开更多',
    historyCollapseFiltersShort: '收起',
    moreGroupStash: '贮藏（Stash）',
    moreGroupSync: '拉取 / 推送',
    moreGroupCommit: '提交操作',
    moreGroupRepo: '仓库维护',
    moreGroupDanger: '危险操作',
    signGood: '已签名',
    signBad: '签名异常',
    signUnknown: '签名未验证',
    reflogMenu: 'Reflog 恢复…',
    reflogTitle: '操作记录（reflog）',
    reflogEmpty: '暂无操作记录',
    reflogLoadFailed: '读取操作记录失败',
    reflogResetHere: '重置到此处',
    reflogBranchHere: '建分支',
    reflogView: '查看',
    reflogSearchPlaceholder: '搜索操作记录',
    reflogNoMatch: '没有匹配的记录',
    reflogLoadMore: '加载更多（剩余 {count} 条）',
    reflogTruncated: '仅显示最近 {count} 条记录',
    worktreeManage: '工作区（Worktree）…',
    worktreeManageTitle: '工作区管理',
    worktreeMainBadge: '主',
    worktreeDetached: '分离 HEAD',
    worktreeEmpty: '暂无工作区',
    worktreePathPlaceholder: '/绝对路径/工作区目录',
    worktreeRefPlaceholder: '基于分支或提交，留空为当前 HEAD',
    worktreeBranchPlaceholder: '新分支名（可选）',
    worktreeAdd: '新增',
    worktreeRemove: '移除',
    worktreeRemoveTitle: '移除工作区',
    worktreeRemoveConfirm: '确定移除工作区 {path}？其中未提交的改动会一并丢失。',
    worktreeRemoveForceTitle: '工作区有未提交改动',
    worktreeRemoveForceConfirm: '工作区 {path} 还有改动，仍要强制移除吗？',
    worktreeRemoveForce: '强制移除',
    worktreeAdded: '已新增工作区',
    worktreeRemoved: '已移除工作区',
    worktreePrune: '清理失效记录',
    worktreePruned: '已清理失效的工作区记录',
    worktreeLoadFailed: '读取工作区失败',
    worktreeLock: '锁定',
    worktreeUnlock: '解锁',
    worktreeLockedBadge: '已锁定',
    worktreeLockTitle: '锁定工作区',
    worktreeLockPlaceholder: '锁定原因，例如：临时保留',
    worktreeLocked: '已锁定工作区',
    worktreeUnlocked: '已解锁工作区',
    worktreeUnlockConfirm: '确定解锁工作区 {path}？',
    worktreeLockedRemoveHint: '工作区已锁定，请先解锁再移除',
    revertCommit: '撤销此提交',
    cherryPickCommit: 'Cherry-pick 到当前分支',
    revertTitle: '撤销提交',
    revertConfirm: '将生成一个反向提交来撤销 {hash}，确定继续？',
    revertAction: '撤销',
    revertDone: '已撤销提交 {hash}',
    cherryPickTitle: 'Cherry-pick 提交',
    cherryPickConfirm: '将把提交 {hash} 应用到当前分支，确定继续？',
    cherryPickAction: 'Cherry-pick',
    cherryPickDone: '已 Cherry-pick 提交 {hash}',
    tagsMenu: '标签…',
    tagsTitle: '标签',
    tagCreate: '新建标签',
    tagCreateTitle: '新建标签（基于当前提交）',
    tagNamePlaceholder: '输入标签名，例如 v1.0.0',
    tagCreated: '已创建标签 {tag}',
    tagPush: '推送',
    tagDelete: '删除',
    tagPushed: '已推送标签 {tag}',
    tagDeleted: '已删除标签 {tag}',
    tagEmpty: '暂无标签',
    tagDeleteConfirm: '确定删除标签 {tag}？',
    tagSearchPlaceholder: '搜索标签',
    tagNoMatch: '没有匹配的标签',
    tagLoadMore: '加载更多（剩余 {count} 个）',
    tagTruncated: '标签过多，仅显示前 {count} 个',
    tagFailed: '操作标签失败',
    operationMerge: '合并',
    operationRebase: '变基',
    operationCherryPick: 'Cherry-pick',
    operationRevert: '撤销提交',
    conflictInProgress: '{operation}进行中',
    conflictFiles: '{count} 个文件存在冲突',
    conflictResolved: '冲突已解决，可继续',
    conflictContinue: '继续',
    conflictAbort: '中止',
    conflictAbortTitle: '中止操作',
    conflictAbortConfirm: '将中止当前{operation}，并恢复到操作前的状态。确定继续？',
    conflictContinueDone: '已继续{operation}',
    conflictAbortDone: '已中止{operation}',
    useOurs: '使用我的版本',
    useTheirs: '使用对方版本',
    useOursShort: '我',
    useTheirsShort: '对',
    resolvedWithOurs: '已使用我的版本解决冲突',
    resolvedWithTheirs: '已使用对方版本解决冲突',
    pullRebase: '拉取并变基',
    pullFfOnly: '拉取（仅快进）',
    pushForce: '强制推送（--force-with-lease）',
    pushTo: '推送到指定远程…',
    pushToTitle: '推送到远程',
    pushRemoteLabel: '远程',
    pushRemotePlaceholder: '远程名称，例如 origin',
    pushBranchLabel: '远程分支',
    pushBranchPlaceholder: '留空则与本地分支同名',
    pushSetUpstream: '设置为上游分支',
    pushToDone: '已推送到 {remote}/{branch}',
    forcePushTitle: '强制推送',
    forcePushConfirm: '将使用 --force-with-lease 覆盖远程分支，确定继续？',
    forcePushAction: '强制推送',
    pullRebaseDone: '已用变基方式拉取',
    pullFfDone: '已快进拉取',
    allBranches: '全部分支',
    allRefs: '所有分支',
    currentBranchOnly: '当前分支',
    sinceDate: '起始日期',
    untilDate: '结束日期',
    dateRangeSep: '至',
    fileHistory: '查看文件历史',
    fileHistoryTitle: '文件历史',
    fileHistoryEmpty: '该文件暂无提交记录',
    fileHistoryFailed: '读取文件历史失败',
    blame: '查看 Blame',
    blameTitle: 'Blame',
    blameFailed: '读取 blame 失败',
    blameTruncated: '文件较长，仅显示前 {count} 行',
    fullscreen: '全屏',
    exitFullscreen: '退出全屏',
    ignoreFile: '忽略此文件',
    ignoreExt: '忽略此扩展名（{ext}）',
    ignoreAdded: '已写入 .gitignore：{pattern}',
    ignoreExists: '该规则已在 .gitignore 中',
    resetTitle: '重置到 {ref}',
    resetSoft: 'Soft · 改动保留在暂存区',
    resetMixed: 'Mixed · 改动保留在工作区',
    resetHard: 'Hard · 丢弃所有改动',
    resetDone: '已重置到 {ref}（{mode}）',
    checkoutCommit: '检出此提交',
    checkoutCommitTitle: '检出提交',
    checkoutCommitConfirm: '将进入分离 HEAD 状态，之后的提交不属于任何分支。确定检出 {ref}？',
    checkoutCommitAction: '检出',
    checkoutCommitDone: '已检出 {ref}',
    createBranchAt: '在此提交创建分支',
    createBranchAtTitle: '基于 {ref} 创建分支',
    createBranchAtDone: '已基于 {ref} 创建分支 {branch}',
    compareWithHead: '与当前分支比较',
    compareTitle: '提交对比',
    branchCompareTitle: '分支比较',
    compareBranch: '比较',
    historySelectedCount: '已选 {count} 个提交',
    historySelectionClear: '取消选择',
    historySelectionView: '查看变更',
    historySelectionTitle: '{count} 个提交的变更',
    historySelectionSubtitle: '所选提交合并预览',
    viewChanges: '查看变更',
    viewSelectedChanges: '查看选中 {count} 个提交的变更',
    copySelectedHashes: '复制所选 {count} 个提交的哈希',
    hashesCopied: '已复制 {count} 个提交的哈希',
    selectionTooMany: '一次最多查看 {limit} 个提交的变更，请缩小选择范围',
    squashMenu: '合并最近提交…',
    squashTitle: '合并最近提交',
    squashCount: '合并数量',
    squashCountHint: '把最近 N 个提交压缩成一个（至少 2 个）',
    squashMessage: '合并后的提交信息',
    squashDone: '已合并最近 {count} 个提交',
    remoteManage: '远程管理…',
    remoteManageTitle: '远程管理',
    remoteNamePlaceholder: '名称，如 upstream',
    remoteUrlPlaceholder: '远程地址（SSH 或 HTTPS）',
    remoteAdd: '新增',
    remoteRename: '重命名',
    remoteEditUrl: '修改地址',
    remoteUrlUpdated: '已更新 {name} 的地址',
    remoteRemove: '删除',
    remoteEmpty: '暂无远程',
    remoteAdded: '已新增远程 {name}',
    remoteRemoved: '已删除远程 {name}',
    remoteRenamed: '已重命名为 {name}',
    remoteRemoveConfirm: '删除远程 {name}？对应的远程分支引用会一并移除，确定继续？',
    copyHash: '复制哈希',
    clearSearchInput: '清空',
    closeDialog: '关闭',
    prevChangedFile: '上一个变更文件',
    nextChangedFile: '下一个变更文件',
    viewSource: '查看源文件',
    backToDiff: '返回差异',
    locateInWorkdir: '在工作目录中定位',
    locateFileFailed: '定位文件失败',
    loadingSource: '正在读取源文件…',
    sourceLineCount: '{count} 行',
    sourceTruncated: '文件较大，仅显示前 {shown} 行（共 {total} 行）',
    sourceBinary: '二进制文件，无法显示文本内容',
    sourceLoadFailed: '读取源文件失败',
    sourceEmpty: '（空文件）',
    editSource: '编辑源文件',
    saveSource: '保存',
    cancelSourceEdit: '取消',
    sourceSaved: '已保存文件',
    sourceSaveFailed: '保存文件失败',
    sourceUnsavedPrompt: '有未保存的修改，确定放弃吗？',
    hashCopied: '已复制提交哈希',
    openInWeb: '在网页中打开',
    webUrlUnavailable: '未找到可用的远程仓库地址',
    commitMoreActions: '更多',
    hashMissing: '缺少提交哈希',
    compareFailed: '比较失败',
    commitMessageRequired: '请填写提交信息',
    commitMsgTruncated: '改动较多，已基于部分差异生成，建议检查补充',
    amend: '修改上次提交',
    amendNoCommit: '没有可修改的提交',
    moreActions: '更多 Git 操作',
    stashSave: '贮藏当前改动…',
    stashList: '贮藏列表…',
    stashMessageTitle: '贮藏当前改动',
    stashMessagePlaceholder: '填写贮藏说明（可选）',
    stashDefaultMessage: 'WIP on {branch}',
    stashSaved: '已贮藏当前改动',
    stashEmpty: '暂无贮藏记录',
    stashApply: '应用',
    stashPop: '弹出',
    stashDrop: '删除',
    stashView: '查看',
    stashApplied: '已应用贮藏',
    stashPopped: '已弹出贮藏',
    stashDropped: '已删除贮藏',
    undoCommit: '撤销上次提交…',
    undoCommitTitle: '撤销上次提交',
    undoCommitConfirm: '将撤销上一次提交，改动会保留在暂存区。确定继续？',
    undoCommitDone: '已撤销上次提交，改动已保留',
    discardAll: '丢弃全部更改…',
    discardAllTitle: '丢弃全部更改',
    discardAllConfirm: '将丢弃所有已跟踪文件的改动（包括已暂存），未跟踪文件不受影响。此操作不可恢复，确定继续？',
    discardAllDone: '已丢弃全部更改',
    cleanUntracked: '清理未跟踪文件…',
    cleanUntrackedTitle: '清理未跟踪文件',
    cleanUntrackedConfirm: '未跟踪文件将被移入回收站。确定继续？',
    cleanUntrackedDone: '已清理 {count} 个未跟踪文件',
    cleanUntrackedTruncated: '仅清理前 {count} 个文件，共 {total} 个',
    fetch: '抓取',
    pull: '拉取',
    push: '推送',
    fetchDone: '已抓取远程更新',
    pullDone: '已拉取最新代码',
    pushDone: '已推送提交',
    publishDone: '已推送并设置上游分支',
    remoteFailed: '远程操作失败',
    detached: '分离 HEAD',
    scopeNote: '仅显示 {scope} 内的变更；提交作用于整个仓库',
    noChanges: '没有变更',
    noRepo: '当前工作目录不在 Git 仓库内，子目录中也未发现仓库',
    gitMissing: '未检测到 Git，请先安装并确保已加入 PATH',
    loadFailed: '读取 Git 状态失败',
    loadFailedDetail: '读取 Git 状态失败: {message}',
    untracked: '未跟踪',
    commitPlaceholder: '提交信息（Ctrl/Cmd + Enter 提交）',
    commit: '提交',
    aiGenerateTitle: '根据当前变更自动生成提交信息',
    aiMenuTitle: 'AI 提交信息',
    aiMenuGenerate: '自动生成提交内容',
    aiMenuConfigure: '配置提交信息生成规则',
    commitPromptTitle: '配置提交信息生成规则',
    commitPromptActiveProject: '当前生效：项目规则（.ai-helper/commit-message.md）',
    commitPromptActiveGlobal: '当前生效：全局规则',
    commitPromptScopeGlobal: '全局',
    commitPromptScopeProject: '项目',
    commitPromptHint: '此处只需填写生成规则（提交规范、语气、长度等），当前变更差异会自动附加在提示词末尾；规则跟随当前界面语言保存，另一种语言的规则保持不变。',
    commitPromptProjectHint: '规则保存在项目工作目录的 .ai-helper/commit-message.md，仅对项目生效；变更差异会自动附加，无需写入。',
    commitPromptProjectInherit: '未配置项目规则，默认沿用全局规则；保存后仅对项目生效。',
    commitPromptProjectUnavailable: '当前会话未连接代理或工作目录不可用，无法配置项目级规则',
    commitPromptPlaceholder: '例如：使用 Conventional Commits 规范，subject 不超过 50 字，不要包含 dist 等构建产物目录的变更…',
    commitPromptDefault: '恢复默认',
    commitPromptFollowGlobal: '跟随全局',
    commitPromptFollowGlobalDone: '已恢复为跟随全局规则',
    commitPromptResetDone: '已恢复为默认规则',
    commitPromptSave: '保存',
    commitPromptEmpty: '生成规则不能为空',
    commitPromptSaved: '提交信息生成规则已保存',
    commitPromptProjectSaved: '项目级提交信息规则已保存',
    commitPromptSaveFailed: '保存提交信息生成规则失败：{detail}',
    commitSuccess: '提交成功',
    noStaged: '请先暂存要提交的变更',
    stage: '暂存',
    unstage: '取消暂存',
    discard: '撤销更改',
    discardTitle: '撤销更改',
    discardMessage: '将丢弃 {count} 个文件的未暂存改动，且无法恢复。',
    discardUntrackedMessage: '将把 {count} 个未跟踪文件移入回收站。',
    discardConfirm: '撤销',
    cancel: '取消',
    diffEmpty: '没有可显示的差异',
    diffTruncated: '差异过大，仅显示前 {lines} 行',
    binaryDiff: '二进制文件，无法显示文本差异',
    untrackedTooLarge: '文件过大，无法预览（{size}）',
    loading: '正在读取 Git 状态…',
    loadingDiff: '正在读取差异…',
    loadingHistory: '正在读取提交历史…',
    loadingCommit: '正在读取提交详情…',
    renamedFrom: '原路径: {path}',
    operationFailed: '操作失败: {message}',
    changesTruncated: '变更过多，仅显示前 {shown} 个（共 {total} 个）',
    installGit: '前往下载 Git',
    recheckGit: '重新检测',
    recheckingGit: '检测中…',
    initRepo: '初始化 Git 仓库',
    initRepoRunning: '初始化中…',
    initRepoDone: '已初始化 Git 仓库',
    initRepoFailed: '初始化 Git 仓库失败',
    trashed: '已移入回收站',
    historyEmpty: '暂无提交记录',
    historyLoadFailed: '读取提交历史失败',
    commitDetailFailed: '读取提交详情失败',
    branchMenuEmpty: '没有本地分支',
    branchLoadFailed: '读取分支列表失败',
    checkoutTitle: '切换分支',
    checkoutDirtyMessage: '当前有未提交改动，切换后改动会保留在工作区。确定切换到 {branch} 吗？',
    checkoutConfirm: '切换',
    checkoutSuccess: '已切换到 {branch}',
    justNow: '刚刚',
    minutesAgo: '{count} 分钟前',
    hoursAgo: '{count} 小时前',
    daysAgo: '{count} 天前',
  },
});

registerTranslations('en', {
  gitView: {
    tab: 'Git',
    refresh: 'Refresh Git status',
    stageAll: 'Stage all',
    unstageAll: 'Unstage all',
    staged: 'Staged',
    changes: 'Changes',
    changesTab: 'Changes',
    historyTab: 'History',
    branch: 'Branch',
    switchBranch: 'Switch branch',
    switchRepo: 'Switch repository',
    repoSearchPlaceholder: 'Search repositories',
    repoNoMatch: 'No matching repositories',
    branchSearchPlaceholder: 'Search branches',
    branchBadge: 'Branch',
    branchNoMatch: 'No matching branches',
    localBranches: 'Local branches',
    remoteBranches: 'Remote branches',
    remoteBadge: 'remote',
    createBranch: 'Create new branch',
    createBranchTitle: 'Create and checkout a new branch',
    createBranchFromTitle: 'Create and switch to a new branch from {branch}',
    createBranchFromAction: 'Create from this branch',
    createBranchPlaceholder: 'Enter a branch name',
    createBranchDone: 'Created and checked out {branch}',
    createBranchFailed: 'Failed to create branch',
    manageBranches: 'Manage',
    manageBranchesTitle: 'Manage branches',
    branchesTab: 'Branches',
    branchTabSelectedCount: '{count} branches selected',
    branchTabSwap: 'Swap direction',
    branchTabCompareSelected: 'Compare selected',
    branchTabClearSelection: 'Clear selection',
    branchTabRefresh: 'Refresh branches',
    branchTabDeleteSelected: 'Delete selected local branches ({count})',
    branchTabDeleteSelectedTitle: 'Delete local branches',
    branchTabDeleteSelectedConfirm: 'Delete these {count} local branches?\n\n{branches}\n\nUnmerged branches will not be force-deleted.',
    branchTabDeleteResult: 'Batch delete finished: {success} succeeded, {failed} failed',
    branchCountTitle: '{local} local + {remote} remote branches',
    branchCurrentBadge: 'current',
    branchActionCheckout: 'Checkout',
    branchActionMerge: 'Merge into current',
    branchActionRename: 'Rename',
    branchActionDelete: 'Delete',
    branchMoreActions: 'More actions',
    branchUpstream: 'Upstream',
    branchUpstreamTitle: 'Set branch upstream',
    branchUpstreamNone: 'Unset upstream',
    branchUpstreamSet: 'Upstream set to {upstream}',
    branchUpstreamUnset: 'Upstream removed',
    remoteBranchesTitle: 'Remote branches',
    remoteBranchesEmpty: 'No remote branches',
    remoteBranchDelete: 'Delete remote',
    remoteBranchDeleteTitle: 'Delete remote branch',
    remoteBranchDeleteConfirm: 'Delete {branch} from the remote?',
    remoteBranchDeleted: 'Deleted remote branch {branch}',
    deleteBranchTitle: 'Delete branch',
    deleteBranchConfirm: 'Delete local branch {branch}?',
    deleteBranchDone: 'Deleted branch {branch}',
    forceDeleteTitle: 'Branch not fully merged',
    forceDeleteMessage: 'Branch {branch} has commits that are not merged. Force delete anyway?',
    forceDeleteConfirm: 'Force delete',
    renameBranchTitle: 'Rename branch',
    renameBranchPlaceholder: 'Enter a new branch name',
    renameBranchDone: 'Renamed to {branch}',
    mergeBranchTitle: 'Merge branch',
    mergeConfirm: 'Merge {branch} into the current branch {current}?',
    mergeAction: 'Merge',
    mergeDone: 'Merged {branch}',
    mergeOptionsTitle: 'Merge options',
    mergeNoFf: 'No fast-forward (--no-ff)',
    mergeSquash: 'Squash (stage only, no commit)',
    mergeSquashed: 'Squashed into staged changes; commit when ready',
    historySearchPlaceholder: 'Search commit message, author or hash',
    historySearchEmpty: 'No matching commits',
    authorFilterAll: 'All authors',
    changesViewList: 'List',
    changesViewTree: 'Tree',
    treeEmpty: 'Nothing in this folder',
    ignoreManage: 'Ignore rules…',
    ignoreManageTitle: '.gitignore rules',
    ignoreAddPlaceholder: 'Path or pattern to ignore, e.g. dist/',
    ignoreAdd: 'Add rule',
    ignoreRemove: 'Remove',
    ignoreEmpty: 'No ignore rules',
    ignoreAddDone: 'Ignore rule added',
    ignoreExists: 'This rule already exists',
    ignoreRemoved: 'Removed rule {pattern}',
    ignoreLoadFailed: 'Failed to read .gitignore',
    excludeMenu: 'Local excludes (info/exclude)',
    excludeTitle: 'Local excludes (.git/info/exclude)',
    excludeSaved: 'Local excludes saved',
    excludeHint: 'Local only; never committed',
    ignoreEditRaw: 'Edit raw',
    ignoreSave: 'Save',
    ignoreBack: 'Back to rules',
    ignoreSaved: '.gitignore saved',
    historyLoadMore: 'Load more',
    historyClearFilters: 'Clear',
    historyExpandFilters: 'More search options',
    historyCollapseFilters: 'Fewer search options',
    historyExpandFiltersShort: 'More',
    historyCollapseFiltersShort: 'Less',
    moreGroupStash: 'Stash',
    moreGroupSync: 'Pull / Push',
    moreGroupCommit: 'Commit actions',
    moreGroupRepo: 'Repository maintenance',
    moreGroupDanger: 'Dangerous actions',
    signGood: 'Signed',
    signBad: 'Bad signature',
    signUnknown: 'Unverified signature',
    reflogMenu: 'Recover with reflog…',
    reflogTitle: 'Reflog (recent operations)',
    reflogEmpty: 'No reflog entries',
    reflogLoadFailed: 'Failed to load reflog',
    reflogResetHere: 'Reset to here',
    reflogBranchHere: 'New branch',
    reflogView: 'View',
    reflogSearchPlaceholder: 'Search reflog',
    reflogNoMatch: 'No matching entries',
    reflogLoadMore: 'Load more ({count} remaining)',
    reflogTruncated: 'Showing only the latest {count} entries',
    worktreeManage: 'Worktrees…',
    worktreeManageTitle: 'Worktrees',
    worktreeMainBadge: 'Main',
    worktreeDetached: 'Detached HEAD',
    worktreeEmpty: 'No worktrees',
    worktreePathPlaceholder: '/absolute/path/to/worktree',
    worktreeRefPlaceholder: 'Base branch or commit; defaults to HEAD',
    worktreeBranchPlaceholder: 'New branch name (optional)',
    worktreeAdd: 'Add',
    worktreeRemove: 'Remove',
    worktreeRemoveTitle: 'Remove worktree',
    worktreeRemoveConfirm: 'Remove worktree {path}? Uncommitted changes there will be lost.',
    worktreeRemoveForceTitle: 'Worktree has changes',
    worktreeRemoveForceConfirm: 'Worktree {path} still has changes. Force remove it?',
    worktreeRemoveForce: 'Force remove',
    worktreeAdded: 'Worktree added',
    worktreeRemoved: 'Worktree removed',
    worktreePrune: 'Prune stale entries',
    worktreePruned: 'Stale worktree entries pruned',
    worktreeLoadFailed: 'Failed to load worktrees',
    worktreeLock: 'Lock',
    worktreeUnlock: 'Unlock',
    worktreeLockedBadge: 'Locked',
    worktreeLockTitle: 'Lock worktree',
    worktreeLockPlaceholder: 'Lock reason, e.g. keep temporarily',
    worktreeLocked: 'Worktree locked',
    worktreeUnlocked: 'Worktree unlocked',
    worktreeUnlockConfirm: 'Unlock worktree {path}?',
    worktreeLockedRemoveHint: 'Unlock this worktree before removing it',
    revertCommit: 'Revert this commit',
    cherryPickCommit: 'Cherry-pick to current branch',
    revertTitle: 'Revert commit',
    revertConfirm: 'A new commit will be created to revert {hash}. Continue?',
    revertAction: 'Revert',
    revertDone: 'Reverted commit {hash}',
    cherryPickTitle: 'Cherry-pick commit',
    cherryPickConfirm: 'Apply commit {hash} to the current branch?',
    cherryPickAction: 'Cherry-pick',
    cherryPickDone: 'Cherry-picked commit {hash}',
    tagsMenu: 'Tags…',
    tagsTitle: 'Tags',
    tagCreate: 'New tag',
    tagCreateTitle: 'New tag (at current commit)',
    tagNamePlaceholder: 'Enter a tag name, e.g. v1.0.0',
    tagCreated: 'Created tag {tag}',
    tagPush: 'Push',
    tagDelete: 'Delete',
    tagPushed: 'Pushed tag {tag}',
    tagDeleted: 'Deleted tag {tag}',
    tagEmpty: 'No tags yet',
    tagDeleteConfirm: 'Delete tag {tag}?',
    tagSearchPlaceholder: 'Search tags',
    tagNoMatch: 'No matching tags',
    tagLoadMore: 'Load more ({count} remaining)',
    tagTruncated: 'Too many tags; showing first {count}',
    tagFailed: 'Tag operation failed',
    operationMerge: 'Merge',
    operationRebase: 'Rebase',
    operationCherryPick: 'Cherry-pick',
    operationRevert: 'Revert',
    conflictInProgress: '{operation} in progress',
    conflictFiles: '{count} file(s) with conflicts',
    conflictResolved: 'Conflicts resolved — you can continue',
    conflictContinue: 'Continue',
    conflictAbort: 'Abort',
    conflictAbortTitle: 'Abort operation',
    conflictAbortConfirm: 'This will abort the current {operation} and restore the previous state. Continue?',
    conflictContinueDone: 'Continued {operation}',
    conflictAbortDone: 'Aborted {operation}',
    useOurs: 'Use my version',
    useTheirs: 'Use their version',
    useOursShort: 'O',
    useTheirsShort: 'T',
    resolvedWithOurs: 'Resolved conflict using my version',
    resolvedWithTheirs: 'Resolved conflict using their version',
    pullRebase: 'Pull with rebase',
    pullFfOnly: 'Pull (fast-forward only)',
    pushForce: 'Force push (--force-with-lease)',
    pushTo: 'Push to remote…',
    pushToTitle: 'Push to remote',
    pushRemoteLabel: 'Remote',
    pushRemotePlaceholder: 'Remote name, e.g. origin',
    pushBranchLabel: 'Remote branch',
    pushBranchPlaceholder: 'Leave empty to use the same name',
    pushSetUpstream: 'Set as upstream',
    pushToDone: 'Pushed to {remote}/{branch}',
    forcePushTitle: 'Force push',
    forcePushConfirm: 'This will overwrite the remote branch using --force-with-lease. Continue?',
    forcePushAction: 'Force push',
    pullRebaseDone: 'Pulled with rebase',
    pullFfDone: 'Pulled (fast-forward only)',
    allBranches: 'All branches',
    allRefs: 'All refs',
    currentBranchOnly: 'Current branch',
    sinceDate: 'Start date',
    untilDate: 'End date',
    dateRangeSep: 'to',
    fileHistory: 'View file history',
    fileHistoryTitle: 'File history',
    fileHistoryEmpty: 'No commits for this file yet',
    fileHistoryFailed: 'Failed to load file history',
    blame: 'View blame',
    blameTitle: 'Blame',
    blameFailed: 'Failed to load blame',
    blameTruncated: 'File is large; showing first {count} lines',
    fullscreen: 'Fullscreen',
    exitFullscreen: 'Exit fullscreen',
    ignoreFile: 'Ignore this file',
    ignoreExt: 'Ignore this extension ({ext})',
    ignoreAdded: 'Added to .gitignore: {pattern}',
    ignoreExists: 'This rule is already in .gitignore',
    resetTitle: 'Reset to {ref}',
    resetSoft: 'Soft · keep changes staged',
    resetMixed: 'Mixed · keep changes in working tree',
    resetHard: 'Hard · discard all changes',
    resetDone: 'Reset to {ref} ({mode})',
    checkoutCommit: 'Checkout this commit',
    checkoutCommitTitle: 'Checkout commit',
    checkoutCommitConfirm: 'This will enter detached HEAD state; new commits will not belong to any branch. Checkout {ref}?',
    checkoutCommitAction: 'Checkout',
    checkoutCommitDone: 'Checked out {ref}',
    createBranchAt: 'Create branch here',
    createBranchAtTitle: 'Create branch at {ref}',
    createBranchAtDone: 'Created branch {branch} at {ref}',
    compareWithHead: 'Compare with current branch',
    compareTitle: 'Commit comparison',
    branchCompareTitle: 'Branch comparison',
    compareBranch: 'Compare',
    historySelectedCount: '{count} commits selected',
    historySelectionClear: 'Clear selection',
    historySelectionView: 'View changes',
    historySelectionTitle: 'Changes in {count} commits',
    historySelectionSubtitle: 'Combined preview of selected commits',
    viewChanges: 'View changes',
    viewSelectedChanges: 'View changes in {count} selected commits',
    copySelectedHashes: 'Copy hashes of {count} selected commits',
    hashesCopied: 'Copied {count} commit hashes',
    selectionTooMany: 'You can view changes for at most {limit} commits at a time',
    squashMenu: 'Squash recent commits…',
    squashTitle: 'Squash recent commits',
    squashCount: 'Commit count',
    squashCountHint: 'Squash the last N commits into one (at least 2)',
    squashMessage: 'Squashed commit message',
    squashDone: 'Squashed the last {count} commits',
    remoteManage: 'Manage remotes…',
    remoteManageTitle: 'Manage remotes',
    remoteNamePlaceholder: 'Name, e.g. upstream',
    remoteUrlPlaceholder: 'Remote URL (SSH or HTTPS)',
    remoteAdd: 'Add',
    remoteRename: 'Rename',
    remoteEditUrl: 'Edit URL',
    remoteUrlUpdated: 'Updated the URL of {name}',
    remoteRemove: 'Remove',
    remoteEmpty: 'No remotes',
    remoteAdded: 'Added remote {name}',
    remoteRemoved: 'Removed remote {name}',
    remoteRenamed: 'Renamed to {name}',
    remoteRemoveConfirm: 'Remove remote {name}? Its remote-tracking refs will be removed too. Continue?',
    copyHash: 'Copy hash',
    clearSearchInput: 'Clear',
    closeDialog: 'Close',
    prevChangedFile: 'Previous changed file',
    nextChangedFile: 'Next changed file',
    viewSource: 'View source file',
    backToDiff: 'Back to diff',
    locateInWorkdir: 'Reveal in workspace',
    locateFileFailed: 'Failed to reveal the file',
    loadingSource: 'Reading source file…',
    sourceLineCount: '{count} lines',
    sourceTruncated: 'File is large; showing first {shown} of {total} lines',
    sourceBinary: 'Binary file — text content is not available',
    sourceLoadFailed: 'Failed to read the source file',
    sourceEmpty: '(empty file)',
    editSource: 'Edit source file',
    saveSource: 'Save',
    cancelSourceEdit: 'Cancel',
    sourceSaved: 'File saved',
    sourceSaveFailed: 'Failed to save the file',
    sourceUnsavedPrompt: 'You have unsaved changes. Discard them?',
    hashCopied: 'Commit hash copied',
    openInWeb: 'Open in browser',
    webUrlUnavailable: 'No usable remote repository URL found',
    commitMoreActions: 'More',
    hashMissing: 'Missing commit hash',
    compareFailed: 'Compare failed',
    commitMessageRequired: 'Commit message is required',
    commitMsgTruncated: 'Many changes detected; generated from partial diff, please review and refine',
    amend: 'Amend last commit',
    amendNoCommit: 'No commit to amend',
    moreActions: 'More Git actions',
    stashSave: 'Stash changes…',
    stashList: 'Stash list…',
    stashMessageTitle: 'Stash changes',
    stashMessagePlaceholder: 'Optional stash message',
    stashDefaultMessage: 'WIP on {branch}',
    stashSaved: 'Changes stashed',
    stashEmpty: 'No stashes yet',
    stashApply: 'Apply',
    stashPop: 'Pop',
    stashDrop: 'Drop',
    stashView: 'View',
    stashApplied: 'Stash applied',
    stashPopped: 'Stash popped',
    stashDropped: 'Stash dropped',
    undoCommit: 'Undo last commit…',
    undoCommitTitle: 'Undo last commit',
    undoCommitConfirm: 'The last commit will be undone and its changes kept in the index. Continue?',
    undoCommitDone: 'Last commit undone, changes kept',
    discardAll: 'Discard all changes…',
    discardAllTitle: 'Discard all changes',
    discardAllConfirm: 'All tracked changes (staged and unstaged) will be discarded. Untracked files are kept. This cannot be undone. Continue?',
    discardAllDone: 'All changes discarded',
    cleanUntracked: 'Clean untracked files…',
    cleanUntrackedTitle: 'Clean untracked files',
    cleanUntrackedConfirm: 'Untracked files will be moved to the trash. Continue?',
    cleanUntrackedDone: 'Cleaned {count} untracked file(s)',
    cleanUntrackedTruncated: 'Only the first {count} of {total} files were cleaned',
    fetch: 'Fetch',
    pull: 'Pull',
    push: 'Push',
    fetchDone: 'Fetched from remote',
    pullDone: 'Pulled latest changes',
    pushDone: 'Pushed commits',
    publishDone: 'Pushed and set upstream',
    remoteFailed: 'Remote operation failed',
    detached: 'Detached HEAD',
    scopeNote: 'Showing changes under {scope}; commit applies to the whole repository',
    noChanges: 'No changes',
    noRepo: 'The working directory is not a Git repository and no nested repository was found',
    gitMissing: 'Git was not detected. Install Git and make sure it is on PATH',
    loadFailed: 'Failed to read Git status',
    loadFailedDetail: 'Failed to read Git status: {message}',
    untracked: 'Untracked',
    commitPlaceholder: 'Commit message (Ctrl/Cmd + Enter to commit)',
    commit: 'Commit',
    aiGenerateTitle: 'Auto-generate a commit message from current changes',
    aiMenuTitle: 'AI commit message',
    aiMenuGenerate: 'Auto-generate commit message',
    aiMenuConfigure: 'Configure commit message rules',
    commitPromptTitle: 'Configure commit message rules',
    commitPromptActiveProject: 'Active now: this project\'s rules (.ai-helper/commit-message.md)',
    commitPromptActiveGlobal: 'Active now: global rules',
    commitPromptScopeGlobal: 'Global',
    commitPromptScopeProject: 'This project',
    commitPromptHint: 'Only the generation rules are needed here (conventions, tone, length, etc.). The current diff is appended automatically, and the rules are saved for the current UI language; the other language stays unchanged.',
    commitPromptProjectHint: 'Rules are stored in .ai-helper/commit-message.md of the current project and apply to this project only. The diff is appended automatically.',
    commitPromptProjectInherit: 'This project has no rules yet and currently inherits the global ones. Once saved, they apply to this project only.',
    commitPromptProjectUnavailable: 'The agent is not connected or the working directory is unavailable, so project rules cannot be configured',
    commitPromptPlaceholder: 'e.g. Follow Conventional Commits, keep the subject under 72 characters, never describe changes under build output directories such as dist…',
    commitPromptDefault: 'Reset to default',
    commitPromptFollowGlobal: 'Follow global',
    commitPromptFollowGlobalDone: 'Now following the global rules again',
    commitPromptResetDone: 'Restored to the default rules',
    commitPromptSave: 'Save',
    commitPromptEmpty: 'Rules cannot be empty',
    commitPromptSaved: 'Commit message rules saved',
    commitPromptProjectSaved: 'Project commit message rules saved',
    commitPromptSaveFailed: 'Failed to save commit message rules: {detail}',
    commitSuccess: 'Committed',
    noStaged: 'Stage changes before committing',
    stage: 'Stage',
    unstage: 'Unstage',
    discard: 'Discard changes',
    discardTitle: 'Discard changes',
    discardMessage: 'Discard unstaged changes in {count} file(s)? This cannot be undone.',
    discardUntrackedMessage: 'Move {count} untracked file(s) to the trash?',
    discardConfirm: 'Discard',
    cancel: 'Cancel',
    diffEmpty: 'No diff to display',
    diffTruncated: 'Diff is large; showing first {lines} lines',
    binaryDiff: 'Binary file — text diff is not available',
    untrackedTooLarge: 'File is too large to preview ({size})',
    loading: 'Reading Git status…',
    loadingDiff: 'Reading diff…',
    loadingHistory: 'Reading commit history…',
    loadingCommit: 'Reading commit details…',
    renamedFrom: 'Original path: {path}',
    operationFailed: 'Operation failed: {message}',
    changesTruncated: 'Too many changes; showing first {shown} of {total}',
    installGit: 'Download Git',
    recheckGit: 'Recheck',
    recheckingGit: 'Checking…',
    initRepo: 'Initialize Git repository',
    initRepoRunning: 'Initializing…',
    initRepoDone: 'Git repository initialized',
    initRepoFailed: 'Failed to initialize Git repository',
    trashed: 'Moved to trash',
    historyEmpty: 'No commits yet',
    historyLoadFailed: 'Failed to load commit history',
    commitDetailFailed: 'Failed to load commit details',
    branchMenuEmpty: 'No local branches',
    branchLoadFailed: 'Failed to load branches',
    checkoutTitle: 'Switch branch',
    checkoutDirtyMessage: 'There are uncommitted changes. They will be kept in the working tree. Switch to {branch}?',
    checkoutConfirm: 'Switch',
    checkoutSuccess: 'Switched to {branch}',
    justNow: 'just now',
    minutesAgo: '{count}m ago',
    hoursAgo: '{count}h ago',
    daysAgo: '{count}d ago',
  },
});

const MAX_DIFF_LINES = 4000;
const HISTORY_LIMIT = 50;
// 历史多选「查看变更」允许的最大提交数：每个提交都要单独请求 git show，数量过大时串行等待过久
const MAX_SELECTION_DIFF_COMMITS = 20;
const HISTORY_MAX = 300;
// 「所有分支」筛选项的哨兵值：对应 git log --all
const ALL_REFS = '__all__';
const COMMIT_HISTORY_KEY = 'gitCommitHistory';
const COMMIT_HISTORY_LIMIT = 20;
// 提交信息草稿按仓库留存，同样设上限：当前仓库始终视为最近使用，超出后淘汰最旧的仓库
const COMMIT_HISTORY_REPO_LIMIT = 20;
// 当前会话选中的仓库记忆：按会话 ID 一次性 key 存储（gitSelectedRepo_<sessionId>），
// 与 scrollPosition_* 同一生命周期约定 —— 删会话时同步清理，启动时回收孤儿 key
const REPO_MEMORY_PREFIX = 'gitSelectedRepo_';
// 更改 / 历史 / 分支按会话记忆；删会话时同步清理，启动时回收孤儿 key
const GIT_VIEW_MEMORY_PREFIX = 'gitActiveSubtab_';
const GIT_VIEWS = new Set(['changes', 'history', 'branches']);
// 仓库数量超过该阈值时，仓库下拉才展示搜索框；数量少直接选即可
const REPO_SEARCH_THRESHOLD = 8;

const state = {
  initialized: false,
  loading: false,
  loadingHistory: false,
  // 历史请求序号：切换仓库/重新发起时递增，用于丢弃过期响应
  historyRequestId: 0,
  busy: false,
  repoRoot: '',
  repos: [],
  repo: null,
  changes: [],
  gitAvailable: true,
  view: 'changes',
  history: [],
  historyLoaded: false,
  historyQuery: '',
  historySearchTimer: null,
  historyBranch: '',
  historyAuthor: '',
  historyAuthors: [],
  historyAuthorsRepo: '',
  historyGraph: false,
  historyLimit: HISTORY_LIMIT,
  historyHasMore: false,
  historySince: '',
  historyUntil: '',
  historyFiltersOpen: false,
  historyBranchesRepo: '',
  // 历史提交多选：hash 按历史列表顺序保存，anchor 用于 Shift 连选
  historySelection: [],
  historySelectionAnchor: '',
  changesView: 'list',
  collapsedDirs: {},
  contextMenu: null,
  branches: [],
  branchesRemotes: [],
  branchCurrent: '',
  branchDetached: false,
  branchesOpen: false,
  branchQuery: '',
  branchTabQuery: '',
  branchTabSelection: [],
  branchTabSelectionAnchor: '',
  branchTabLoading: false,
  branchTabRequestId: 0,
  reposOpen: false,
  repoQuery: '',
  moreOpen: false,
  amend: false,
  generatingCommit: false,
  // AI 生成提交信息入口的下拉菜单是否展开
  aiMenuOpen: false,
  autoRefreshTimer: null,
  lastStatusSignature: '',
  // 上一次的「分支/HEAD」签名：只在真正变化时通知输入区 chip，避免每次刷新都触发
  lastHeadSignature: '',
  commitHistoryMap: {},
  commitHistory: [],
  commitHistoryIndex: -1,
  commitHistoryRepo: '',
  // 已落盘的仓库记忆（用于跳过重复写；rememberedRepoSession 区分会话）
  rememberedRepo: '',
  rememberedRepoSession: '',
};

function $(id) {
  return document.getElementById(id);
}

function isGitMode() {
  const panel = $('workspacePanel');
  return !!panel && panel.classList.contains('git-mode');
}

/**
 * 切换当前仓库的提交信息记忆列表
 */
function setCommitHistoryRepo(repoRoot) {
  const next = repoRoot || '';
  if (state.commitHistoryRepo === next) return;
  state.commitHistoryRepo = next;
  state.commitHistory = next && Array.isArray(state.commitHistoryMap[next])
    ? state.commitHistoryMap[next]
    : [];
  state.commitHistoryIndex = -1;
}

/**
 * 读取提交信息记忆（按仓库保存，最多 20 条）
 */
function loadCommitHistory() {
  storageGetLocal([COMMIT_HISTORY_KEY]).then((result) => {
    const map = result && result[COMMIT_HISTORY_KEY];
    if (!map || typeof map !== 'object') return;
    state.commitHistoryMap = map;
    const root = state.repo ? state.repo.root : '';
    if (!root) return;
    state.commitHistoryRepo = root;
    state.commitHistory = Array.isArray(map[root]) ? map[root] : [];
    state.commitHistoryIndex = -1;
  });
}

/**
 * 仓库记忆的存储 key；没有当前会话时不记，避免写无主数据
 */
function repoMemoryKey(sessionId) {
  return sessionId ? `${REPO_MEMORY_PREFIX}${sessionId}` : '';
}

/**
 * 读取指定会话记住的仓库根（没有记忆时返回空串，由 Agent 选第一个）
 */
function readRememberedRepo(sessionId) {
  const key = repoMemoryKey(sessionId);
  if (!key) return Promise.resolve('');
  // 统一走带超时/错误兜底的读取：扩展上下文失效时按「无记忆」处理，不会挂起
  return storageGetLocal([key]).then((result) => {
    const value = result && result[key];
    return typeof value === 'string' ? value : '';
  });
}

/**
 * 记住当前会话选中的仓库（与已落盘值一致时跳过写入，避免自动刷新重复落盘）
 */
function rememberRepo(sessionId, repoRoot) {
  const key = repoMemoryKey(sessionId);
  if (!key || !repoRoot) return;
  if (state.rememberedRepo === repoRoot && state.rememberedRepoSession === sessionId) return;
  state.rememberedRepo = repoRoot;
  state.rememberedRepoSession = sessionId;
  try {
    globalThis.chrome?.storage?.local?.set({ [key]: repoRoot });
  } catch {
    // 存储不可用时只是没有记忆，不影响 Git 操作
  }
}

/**
 * 读取会话记住的仓库根（供输入区分支 chip 复用，保证两处选中一致）
 */
export function getRememberedRepo(sessionId) {
  return readRememberedRepo(sessionId);
}

/**
 * 写入会话记住的仓库根（输入区分支 chip 切换仓库时调用）
 */
export function setRememberedRepo(sessionId, repoRoot) {
  rememberRepo(sessionId, repoRoot);
}

/**
 * 输入区分支 chip 切换仓库后同步 Git 视图：
 * 面板没开着时只落记忆（下次打开自动对齐），开着时立即切过去。
 */
export function syncGitRepoFromChip(repoRoot) {
  const sid = panelState.activeSessionId || '';
  rememberRepo(sid, repoRoot);
  if (!isGitMode()) return;
  selectRepo(repoRoot);
}

/**
 * 提交成功后记住这条提交信息（去重、最新在末尾）
 */
function rememberCommitMessage(repoRoot, message) {
  const text = String(message || '').trim();
  if (!repoRoot || !text) return;
  const list = Array.isArray(state.commitHistoryMap[repoRoot])
    ? [...state.commitHistoryMap[repoRoot]]
    : [];
  const existing = list.indexOf(text);
  if (existing !== -1) list.splice(existing, 1);
  list.push(text);
  while (list.length > COMMIT_HISTORY_LIMIT) list.shift();
  // 先删再写，让当前仓库处于"最近使用"位置；随后只可能淘汰到其它更旧的仓库
  delete state.commitHistoryMap[repoRoot];
  state.commitHistoryMap[repoRoot] = list;
  const roots = Object.keys(state.commitHistoryMap);
  for (let i = 0; i < roots.length - COMMIT_HISTORY_REPO_LIMIT; i++) {
    delete state.commitHistoryMap[roots[i]];
  }
  if (state.commitHistoryRepo === repoRoot) {
    state.commitHistory = list;
    state.commitHistoryIndex = -1;
  }
  try {
    globalThis.chrome?.storage?.local?.set({ [COMMIT_HISTORY_KEY]: state.commitHistoryMap });
  } catch {
    // 忽略存储失败
  }
}

function displayPath(repoRelativePath) {
  const repo = state.repo;
  if (!repo || !repo.scopeLimited || !repo.scope) return repoRelativePath;
  const prefix = `${repo.scope}/`;
  return repoRelativePath.startsWith(prefix)
    ? repoRelativePath.slice(prefix.length)
    : repoRelativePath;
}

function changeGroups() {
  const staged = [];
  const unstaged = [];
  for (const change of state.changes) {
    if (change.staged) staged.push(change);
    if (change.unstaged) unstaged.push(change);
  }
  return { staged, unstaged };
}

function statusClass(code) {
  if (code === 'U') return 'untracked';
  if (code === 'A') return 'added';
  if (code === 'D') return 'deleted';
  if (code === 'R' || code === 'C') return 'renamed';
  if (code === '!') return 'conflict';
  return 'modified';
}

function setBusy(busy) {
  state.busy = busy;
  const refreshBtn = $('gitRefreshBtn');
  const stageAllBtn = $('gitStageAllBtn');
  const commitBtn = $('gitCommitBtn');
  const branchBtn = $('gitBranchBtn');
  if (refreshBtn) refreshBtn.disabled = busy;
  if (stageAllBtn) stageAllBtn.disabled = busy || !state.repo || state.view !== 'changes';
  if (commitBtn) commitBtn.disabled = busy || !canCommit();
  if (branchBtn) branchBtn.disabled = busy || !state.repo;
  const aiGenBtn = $('gitAiGenerateBtn');
  if (aiGenBtn) aiGenBtn.disabled = busy || state.generatingCommit || !state.repo;
  const aiMenuBtn = $('gitAiMenuBtn');
  if (aiMenuBtn) aiMenuBtn.disabled = busy || !state.repo;
  if (busy) closeAiMenu();
  const repoBtn = $('gitRepoBtn');
  if (repoBtn) repoBtn.disabled = busy || !state.repo;
  ['gitFetchBtn', 'gitPullBtn', 'gitPushBtn', 'gitMoreBtn'].forEach((id) => {
    const btn = $(id);
    if (btn) btn.disabled = busy || !state.repo;
  });
  updateConflictBanner();
  resizeCommitInput();
}

/**
 * 提交信息输入框按内容自动撑高（28px 起，上限 120px，超出上限出现滚动条）。
 * AI 按钮是输入框容器内的独立 flex 项，不在 textarea 上方，因此无需再避让滚动条。
 * 输入、AI 回填、窗口宽度变化（换行随之变化）、清空草稿后都需要重新计算。
 */
function resizeCommitInput() {
  const input = $('gitCommitMessage');
  if (!input) return;
  // +2 补偿上下边框（box-sizing: border-box 下 scrollHeight 不含边框）
  input.style.height = 'auto';
  input.style.height = `${Math.max(28, Math.min(input.scrollHeight + 2, 120))}px`;
}

function canCommit() {
  const message = ($('gitCommitMessage')?.value || '').trim();
  // 提交语义：有暂存 → 只提交暂存；无暂存 → 提交全部变更（Agent 端自动 add -A）。
  // 因此只要存在变更（或 amend）且填了提交信息，提交按钮就可用
  return !!state.repo && state.view === 'changes' && (state.changes.length > 0 || state.amend) && !!message;
}

/**
 * 渲染一条变更
 * @param {object} change
 * @param {'staged'|'unstaged'} group
 * @param {{ depth?: number }} [options] depth > 0 时用于目录树缩进
 */
/**
 * 文件名区域：目录与文件名拆成独立 flex 项，宽度不足时优先压缩目录并省略号，
 * 保持末尾文件名完整可见（整体文本内容仍为完整路径）。
 */
function renderChangeLabel(label) {
  const idx = label.lastIndexOf('/');
  if (idx <= 0 || idx === label.length - 1) {
    return `<span class="git-change-file">${escapeHtml(label)}</span>`;
  }
  const dir = label.slice(0, idx);
  // 文件项带上前导 '/'，目录被压缩省略后仍显示为 路径…/文件名
  const file = label.slice(idx);
  return `<span class="git-change-dir">${escapeHtml(dir)}</span><span class="git-change-file">${escapeHtml(file)}</span>`;
}

/**
 * 增删行数标记：仅展示非零项（如 +12、-3），无数据时不展示
 * @param {number} additions
 * @param {number} deletions
 * @param {string} [extraClass] 附加样式类（如分组总计）
 */
function renderStatsMarkup(additions, deletions, extraClass = '') {
  if (additions <= 0 && deletions <= 0) return '';
  const parts = [];
  if (additions > 0) parts.push(`<span class="git-change-stat-add">+${additions}</span>`);
  if (deletions > 0) parts.push(`<span class="git-change-stat-del">-${deletions}</span>`);
  return `<span class="git-change-stats${extraClass ? ` ${extraClass}` : ''}">${parts.join('')}</span>`;
}

/**
 * 文件增删行数：仅展示非零项（如 +12、-3），二进制或无法统计时不展示
 * @param {object} change
 * @param {'staged'|'unstaged'} group
 */
function renderChangeStats(change, group) {
  const stat = change.stats && change.stats[group];
  if (!stat) return '';
  return renderStatsMarkup(Number(stat.additions) || 0, Number(stat.deletions) || 0);
}

/**
 * 分组内所有文件的增删行数合计（用于在分组标题展示总变更行数）
 * @param {Array<object>} changes
 * @param {'staged'|'unstaged'} group
 */
function sumGroupStats(changes, group) {
  let additions = 0;
  let deletions = 0;
  for (const change of changes) {
    const stat = change.stats && change.stats[group];
    if (!stat) continue;
    additions += Math.max(0, Number(stat.additions) || 0);
    deletions += Math.max(0, Number(stat.deletions) || 0);
  }
  return { additions, deletions };
}

function renderChangeRow(change, group, options = {}) {
  const label = options.label !== undefined ? options.label : displayPath(change.path);
  const title = change.oldPath
    ? `${displayPath(change.path)}\n${t('gitView.renamedFrom', { path: change.oldPath })}`
    : displayPath(change.path);
  const rowClass = group === 'staged' ? 'staged' : 'unstaged';
  const depth = Number(options.depth) || 0;
  const indent = depth > 0 ? ` style="padding-left:${depth * 14}px"` : '';
  const action = group === 'staged'
    ? `<button class="git-change-action" data-action="unstage" title="${t('gitView.unstage')}">−</button>`
    : `<button class="git-change-action" data-action="stage" title="${t('gitView.stage')}">+</button>`;

  const canDiscard = group === 'unstaged'
    && (change.kind === 'tracked' || change.kind === 'untracked');
  const discard = canDiscard
    ? `<button class="git-change-action" data-action="discard" title="${t('gitView.discard')}">↺</button>`
    : '';
  const conflictActions = change.conflicted
    ? `<button class="git-change-action conflict" data-action="ours" title="${t('gitView.useOurs')}">${escapeHtml(t('gitView.useOursShort'))}</button>`
      + `<button class="git-change-action conflict" data-action="theirs" title="${t('gitView.useTheirs')}">${escapeHtml(t('gitView.useTheirsShort'))}</button>`
    : '';

  return `
    <div class="git-change-item ${rowClass}" data-path="${escapeHtml(change.path)}" data-group="${group}" title="${escapeHtml(title)}"${indent}>
      <span class="git-status-badge ${statusClass(change.code)}">${escapeHtml(change.code)}</span>
      <span class="git-change-name">${renderChangeLabel(label)}</span>
      ${renderChangeStats(change, group)}
      <span class="git-change-actions">
        ${conflictActions}
        ${action}
        ${discard}
      </span>
    </div>`;
}

function renderGroup(group, title, changes, extraHtml = '') {
  if (changes.length === 0) return '';
  const allAction = group === 'staged'
    ? `<button class="git-group-btn" data-action="unstage-all" title="${t('gitView.unstageAll')}">−</button>`
    : `<button class="git-group-btn" data-action="stage-all" title="${t('gitView.stageAll')}">+</button>`;
  const totals = sumGroupStats(changes, group);
  const totalStats = renderStatsMarkup(totals.additions, totals.deletions, 'git-group-stats');
  const rows = state.changesView === 'tree'
    ? renderTreeNodes(buildChangeTree(changes), group, 0, '')
    : changes.map(change => renderChangeRow(change, group)).join('');
  return `
    <section class="git-group" data-group="${group}">
      <div class="git-group-header">
        <span class="git-group-title">${escapeHtml(title)}</span>
        <span class="git-group-count">${changes.length}</span>
        ${totalStats}
        <span class="git-group-actions">${allAction}</span>
        ${extraHtml ? `<span class="git-group-extra">${extraHtml}</span>` : ''}
      </div>
      ${rows}
    </section>`;
}

/**
 * 把变更列表构建成目录树（目录在前，文件在后）
 * @param {Array<object>} changes
 */
function buildChangeTree(changes) {
  const root = { dirs: new Map(), files: [] };
  for (const change of changes) {
    const parts = displayPath(change.path).split('/').filter(Boolean);
    const fileName = parts.pop();
    if (!fileName) continue;
    let node = root;
    for (const part of parts) {
      if (!node.dirs.has(part)) node.dirs.set(part, { name: part, dirs: new Map(), files: [] });
      node = node.dirs.get(part);
    }
    node.files.push({ change, label: fileName });
  }
  return root;
}

function countTreeFiles(node) {
  let count = node.files.length;
  for (const child of node.dirs.values()) count += countTreeFiles(child);
  return count;
}

/**
 * 递归渲染目录树节点
 * @param {{ dirs: Map<string, object>, files: Array<object> }} node
 * @param {'staged'|'unstaged'} group
 * @param {number} depth
 * @param {string} basePath
 */
function renderTreeNodes(node, group, depth, basePath) {
  const dirs = Array.from(node.dirs.values()).sort((a, b) => a.name.localeCompare(b.name));
  const files = node.files.slice().sort((a, b) => a.label.localeCompare(b.label));
  let html = '';
  for (const dir of dirs) {
    const dirPath = basePath ? `${basePath}/${dir.name}` : dir.name;
    const key = `${group}:${dirPath}`;
    const collapsed = !!state.collapsedDirs[key];
    html += `
      <div class="git-tree-dir" data-tree-dir="${escapeHtml(key)}" data-group="${group}" style="padding-left:${depth * 14}px">
        <span class="git-tree-caret">${collapsed ? '▸' : '▾'}</span>
        <span class="git-tree-name">${escapeHtml(dir.name)}</span>
        <span class="git-tree-count">${countTreeFiles(dir)}</span>
      </div>`;
    if (!collapsed) html += renderTreeNodes(dir, group, depth + 1, dirPath);
  }
  for (const file of files) {
    html += renderChangeRow(file.change, group, { depth, label: file.label });
  }
  return html;
}

/**
 * 渲染变更列表（列表 / 目录树两种视图）
 */
function renderChangesView() {
  if (!isGitMode()) return;
  if (!state.repo) return;
  const { staged, unstaged } = changeGroups();
  if (staged.length === 0 && unstaged.length === 0) {
    renderEmpty(t('gitView.noChanges'));
    return;
  }
  const content = $('workspacePanelContent');
  if (!content) return;
  const truncatedNote = state.repo.truncatedChanges
    ? `<div class="git-changes-note">${escapeHtml(t('gitView.changesTruncated', {
      shown: state.changes.length,
      total: state.repo.totalChanges,
    }))}</div>`
    : '';
  const viewToggle = `
    <div class="git-changes-view-toggle">
      <button class="git-view-mode${state.changesView === 'list' ? ' active' : ''}" type="button" data-changes-view="list">${escapeHtml(t('gitView.changesViewList'))}</button>
      <button class="git-view-mode${state.changesView === 'tree' ? ' active' : ''}" type="button" data-changes-view="tree">${escapeHtml(t('gitView.changesViewTree'))}</button>
    </div>`;
  // 视图切换放在第一个分组标题行，避免单独占一行留下空白带
  const toggleGroup = staged.length > 0 ? 'staged' : 'unstaged';
  content.innerHTML = `
    <div class="git-changes">
      ${truncatedNote}
      ${renderGroup('staged', t('gitView.staged'), staged, toggleGroup === 'staged' ? viewToggle : '')}
      ${renderGroup('unstaged', t('gitView.changes'), unstaged, toggleGroup === 'unstaged' ? viewToggle : '')}
    </div>`;
}

function renderLoading(message) {
  const content = $('workspacePanelContent');
  if (content) content.innerHTML = `<div class="workspace-panel-loading">${escapeHtml(message)}</div>`;
}

/**
 * 渲染空状态/错误
 */
function renderEmpty(message, options = {}) {
  if (!isGitMode()) return;
  const content = $('workspacePanelContent');
  if (!content) return;
  const actions = [];
  if (options.recheck) {
    actions.push(`<button class="git-empty-action" id="gitRecheckBtn" type="button">${escapeHtml(t('gitView.recheckGit'))}</button>`);
  }
  if (options.install) {
    actions.push(`<button class="git-empty-action" id="gitInstallBtn" type="button">${escapeHtml(t('gitView.installGit'))}</button>`);
  }
  if (options.initRepo) {
    actions.push(`<button class="git-empty-action" id="gitInitBtn" type="button">${escapeHtml(t('gitView.initRepo'))}</button>`);
  }
  content.innerHTML = `
    <div class="workspace-panel-empty git-empty">
      <div>${escapeHtml(message)}</div>
      ${actions.length ? `<div class="git-empty-actions">${actions.join('')}</div>` : ''}
    </div>`;
  if (options.recheck) {
    const btn = $('gitRecheckBtn');
    if (btn) btn.addEventListener('click', handleRecheckGit);
  }
  if (options.initRepo) {
    const btn = $('gitInitBtn');
    if (btn) btn.addEventListener('click', handleInitRepo);
  }
  if (options.install) {
    const btn = $('gitInstallBtn');
    if (btn) {
      btn.addEventListener('click', () => {
        const url = 'https://git-scm.com/downloads';
        if (globalThis.chrome?.tabs?.create) globalThis.chrome.tabs.create({ url });
        else window.open(url, '_blank');
      });
    }
  }
}

/**
 * 「未检测到 Git」空态下重新检测：清代理端缓存后重探，再重新加载状态。
 * 成功则面板自愈渲染仓库；仍失败则回到空态（按钮重新可用）。
 */
async function handleRecheckGit() {
  const btn = $('gitRecheckBtn');
  if (btn) { btn.disabled = true; btn.textContent = t('gitView.recheckingGit'); }
  try {
    await gitRecheck();
    // 若后台静默刷新正在在途，先等它结束，确保随后的刷新是最后一次写入、
    // 不会命中 loadGitStatus 的 loading 守卫而变成 no-op。
    await waitForStatusIdle();
    await loadGitStatus();
  } catch {
    // 忽略：无论 gitRecheck 是否失败，下面 finally 都会恢复按钮，状态以最新一次加载为准
  } finally {
    // 自愈成功时空态已被替换（按钮不存在），此处仅在仍失败时恢复按钮，避免卡在「检测中…」
    const current = $('gitRecheckBtn');
    if (current) {
      current.disabled = false;
      current.textContent = t('gitView.recheckGit');
    }
  }
}

/**
 * 「当前目录不是仓库」空态下的一键初始化：Agent 端执行 git init 后重新加载状态。
 * 成功后空态会被正常的更改视图替换，按钮自然消失；失败则提示并恢复按钮。
 */
async function handleInitRepo() {
  const btn = $('gitInitBtn');
  if (btn) { btn.disabled = true; btn.textContent = t('gitView.initRepoRunning'); }
  try {
    const result = await gitInit();
    if (!result || result.success === false) {
      showToast((result && result.error) || t('gitView.initRepoFailed'), 'error');
      return;
    }
    showToast(t('gitView.initRepoDone'), 'success');
    // 与重新检测同理：等静默刷新收尾，避免随后这次加载被 loading 守卫吞掉
    await waitForStatusIdle();
    await loadGitStatus();
  } catch {
    showToast(t('gitView.initRepoFailed'), 'error');
  } finally {
    const current = $('gitInitBtn');
    if (current) {
      current.disabled = false;
      current.textContent = t('gitView.initRepo');
    }
  }
}

function updateToolbar() {
  const repoWrap = $('gitRepoWrap');
  if (!repoWrap) return;

  if (state.repos.length > 1) {
    repoWrap.style.display = '';
    const repoName = $('gitRepoName');
    if (repoName) repoName.textContent = state.repo ? state.repo.name : '';
    renderRepoMenu();
  } else {
    repoWrap.style.display = 'none';
    closeRepoMenu();
  }
  const repoBtn = $('gitRepoBtn');
  if (repoBtn) repoBtn.disabled = state.busy || !state.repo;
  const aiMenuBtn = $('gitAiMenuBtn');
  if (aiMenuBtn) aiMenuBtn.disabled = state.busy || !state.repo;

  // 无仓库时的工具栏：刷新之外的按钮（暂存全部、fetch/pull/push、更多）都依赖
  // state.repo，保持可点只会让人误以为能操作，统一置灰；刷新保留，它负责重新发现仓库
  ['gitFetchBtn', 'gitPullBtn', 'gitPushBtn', 'gitMoreBtn'].forEach((id) => {
    const btn = $(id);
    if (btn) btn.disabled = state.busy || !state.repo;
  });
  if (!state.repo) {
    closeMoreMenu();
    closeAiMenu();
  }

  const branchWrap = $('gitBranchWrap');
  const branchName = $('gitBranchName');
  if (branchWrap) branchWrap.style.display = state.repo ? '' : 'none';
  if (branchName) {
    const repo = state.repo;
    if (!repo) {
      branchName.textContent = '';
    } else {
      const parts = [];
      if (repo.branch) parts.push(repo.detached ? t('gitView.detached') : repo.branch);
      if (repo.ahead) parts.push(`↑${repo.ahead}`);
      if (repo.behind) parts.push(`↓${repo.behind}`);
      branchName.textContent = parts.join(' ');
    }
  }
  const branchBtn = $('gitBranchBtn');
  if (branchBtn) {
    branchBtn.title = state.repo ? t('gitView.switchBranch') : '';
    branchBtn.disabled = state.busy || !state.repo;
  }
  updateBranchManageCount();

  const scopeNote = $('gitScopeNote');
  if (scopeNote) {
    if (state.repo && state.repo.scopeLimited) {
      scopeNote.textContent = t('gitView.scopeNote', { scope: state.repo.scope });
      scopeNote.style.display = '';
    } else {
      scopeNote.textContent = '';
      scopeNote.style.display = 'none';
    }
  }

  const subtabs = $('gitSubtabs');
  if (subtabs) subtabs.style.display = state.repo ? '' : 'none';
  const historySearchWrap = $('gitHistorySearchWrap');
  if (historySearchWrap) {
    historySearchWrap.style.display = state.repo && state.view === 'history' ? '' : 'none';
  }
  const changesTab = $('gitTabChanges');
  const historyTab = $('gitTabHistory');
  const branchesTab = $('gitTabBranches');
  if (changesTab) changesTab.classList.toggle('active', state.view === 'changes');
  if (historyTab) historyTab.classList.toggle('active', state.view === 'history');
  if (branchesTab) branchesTab.classList.toggle('active', state.view === 'branches');

  const commitBox = $('workspaceGitCommit');
  if (commitBox) commitBox.style.display = state.repo && state.view === 'changes' ? '' : 'none';

  const { unstaged } = changeGroups();
  const stageAllBtn = $('gitStageAllBtn');
  if (stageAllBtn) {
    stageAllBtn.style.display = state.view === 'changes' ? '' : 'none';
    stageAllBtn.disabled = state.busy || unstaged.length === 0;
  }
  const commitBtn = $('gitCommitBtn');
  if (commitBtn) commitBtn.disabled = state.busy || !canCommit();
  // 输入 / AI 回填都会走到这里：内容行数变化后输入框要重新撑高
  resizeCommitInput();
}

// 等待在途刷新结束的队列：重新检测必须保证自己的刷新是最后一次写入，
// 否则同时进行的后台静默刷新可能用旧结果把面板覆盖回「不可用」。
let statusIdleWaiters = [];

function waitForStatusIdle() {
  if (!state.loading) return Promise.resolve();
  return new Promise((resolve) => statusIdleWaiters.push(resolve));
}

/**
 * 全量刷新状态
 */
export async function loadGitStatus(options = {}) {
  // 已有刷新在途：直接返回，避免并发请求互相覆盖（调用方可用 waitForStatusIdle 等待）
  if (state.loading) return;
  state.loading = true;
  // 请求发出时的会话：回包时已切走就不要把上一个会话的仓库写进新会话的记忆
  const requestSessionId = panelState.activeSessionId || '';
  if (state.view === 'changes' && !options.silent) {
    renderLoading(t('gitView.loading'));
  }

  try {
    const result = await gitStatus(state.repoRoot || undefined);
    // 请求期间已切离 Git 视图（切会话常伴随按会话恢复「文件」视图）：
    // 迟到的回包不能再渲染，否则会用 Git 列表覆盖文件列表，出现「文件 tab + Git 内容」的错位
    if (!isGitMode()) return;
    if (!result || result.success === false) {
      // 未安装 git / 未配对等：统一走空态，避免面板里出现一长串原始错误
      state.repo = null;
      state.repos = [];
      state.changes = [];
      updateToolbar();
      renderEmpty((result && result.error) || t('gitView.loadFailed'));
      return;
    }

    state.gitAvailable = result.gitAvailable !== false;
    state.repos = Array.isArray(result.repos) ? result.repos : [];
    state.repo = result.repo || null;
    state.changes = state.repo && Array.isArray(state.repo.changes) ? state.repo.changes : [];
    if (state.repo) {
      state.repoRoot = state.repo.root;
      // 记忆仓库被删除/移出工作目录时 Agent 会回落到第一个仓库，这里把记忆修正为实际选中的仓库
      if (requestSessionId && requestSessionId === (panelState.activeSessionId || '')) {
        rememberRepo(requestSessionId, state.repo.root);
      }
    }
    // 分支/HEAD 有变化（切分支、提交、合并等最终都会刷新到这里）才通知输入区 chip，
    // 首次加载只记签名，避免面板刚打开就白跑一次请求
    const headSignature = buildHeadSignature(state.repo);
    if (state.lastHeadSignature && headSignature !== state.lastHeadSignature) {
      document.dispatchEvent(new CustomEvent(GIT_STATE_CHANGED_EVENT));
    }
    state.lastHeadSignature = headSignature;
    state.branchesRemotes = Array.isArray(result.remotes) ? result.remotes : [];
    setCommitHistoryRepo(state.repo ? state.repo.root : '');

    // 自动刷新：状态没有任何变化时跳过渲染，避免列表闪烁和滚动位置跳动
    const signature = buildStatusSignature(state.repo, state.repos);
    if (options.auto && signature === state.lastStatusSignature) return;
    state.lastStatusSignature = signature;

    updateToolbar();
    updateConflictBanner();

    if (!state.gitAvailable) {
      renderEmpty(t('gitView.gitMissing'), { install: true, recheck: true });
      return;
    }
    if (!state.repo) {
      renderEmpty(t('gitView.noRepo'), { initRepo: true });
      return;
    }

    if (state.view === 'history') {
      await loadHistory();
      return;
    }
    if (state.view === 'branches') {
      await loadBranchTab({ silent: !!options.silent });
      return;
    }

    renderChangesView();
  } finally {
    state.loading = false;
    if (statusIdleWaiters.length) {
      const waiters = statusIdleWaiters;
      statusIdleWaiters = [];
      waiters.forEach((resolve) => resolve());
    }
  }
}

function formatCommitTime(timestamp) {
  if (!timestamp) return '';
  const date = new Date(timestamp * 1000);
  const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (seconds < 60) return t('gitView.justNow');
  if (seconds < 3600) return t('gitView.minutesAgo', { count: Math.floor(seconds / 60) });
  if (seconds < 86400) return t('gitView.hoursAgo', { count: Math.floor(seconds / 3600) });
  if (seconds < 86400 * 7) return t('gitView.daysAgo', { count: Math.floor(seconds / 86400) });
  return date.toLocaleDateString();
}

function commitRefsHtml(refs) {
  return String(refs || '')
    .split(',')
    .map(ref => ref.trim())
    .filter(ref => ref && !ref.startsWith('HEAD ->') && !ref.startsWith('HEAD,'))
    .slice(0, 3)
    .map(ref => `<span class="git-commit-ref">${escapeHtml(ref.replace(/^tag:\s*/, ''))}</span>`)
    .join('');
}

/**
 * 搜索关键字高亮：文本先转义，再用 <mark> 包裹命中片段
 * @param {string} text
 * @param {string} query
 */
function highlightQuery(text, query) {
  const source = String(text || '');
  const needle = String(query || '').trim().toLowerCase();
  if (!needle) return escapeHtml(source);
  const lower = source.toLowerCase();
  let html = '';
  let cursor = 0;
  let index = lower.indexOf(needle, cursor);
  while (index !== -1) {
    html += escapeHtml(source.slice(cursor, index));
    html += `<mark class="git-search-hit">${escapeHtml(source.slice(index, index + needle.length))}</mark>`;
    cursor = index + needle.length;
    index = lower.indexOf(needle, cursor);
  }
  return html + escapeHtml(source.slice(cursor));
}

/**
 * 提交签名状态徽标（%G?：G 好签名，B 坏签名，U 未验证的好签名，E 无法检查，N 无签名）
 * @param {string} signature
 */
function signatureBadgeHtml(signature) {
  const code = String(signature || 'N');
  if (code === 'N') return '';
  if (code === 'G') {
    return `<span class="git-sign-badge good">${escapeHtml(t('gitView.signGood'))}</span>`;
  }
  // U：签名本身有效但信任未知；E：无法检查，都归为未验证
  if (code === 'U' || code === 'E') {
    return `<span class="git-sign-badge unknown">${escapeHtml(t('gitView.signUnknown'))}</span>`;
  }
  return `<span class="git-sign-badge bad">${escapeHtml(t('gitView.signBad'))}</span>`;
}

function hasHistoryFilters() {
  return !!(
    (state.historyQuery || '').trim()
    || state.historyBranch
    || state.historyAuthor
    || state.historySince
    || state.historyUntil
  );
}

const GRAPH_LANE_W = 14;
const GRAPH_ROW_H = 40;
const GRAPH_PALETTE = 6;

/**
 * 选一个当前没被占用的泳道颜色，保证相邻分支颜色不同
 * @param {Array<{color: number}|null>} columns
 */
function pickGraphColor(columns) {
  const used = new Set();
  for (const col of columns) {
    if (col) used.add(col.color);
  }
  for (let i = 0; i < GRAPH_PALETTE; i += 1) {
    if (!used.has(i)) return i;
  }
  return 0;
}

/**
 * 根据提交的父子关系计算泳道布局
 * 每行记录：节点所在列、上方各列状态、汇合列、分叉列
 * @param {Array<{hash: string, parents?: string[]}>} commits
 */
function buildGraphLayout(commits) {
  const columns = [];
  const rows = [];
  for (const commit of commits) {
    let idx = columns.findIndex(col => col && col.hash === commit.hash);
    if (idx === -1) {
      // 新的分支起点：优先复用空列，避免拓扑图越来越宽
      idx = columns.findIndex(col => !col);
      if (idx === -1) {
        idx = columns.length;
        columns.push(null);
      }
      columns[idx] = { hash: commit.hash, color: pickGraphColor(columns) };
    }
    const color = columns[idx].color;
    const top = columns.map(col => (col ? { ...col } : null));

    // 其他泳道也指向当前提交：说明分支在这里汇合
    const collapses = [];
    for (let i = columns.length - 1; i >= 0; i -= 1) {
      if (i !== idx && columns[i] && columns[i].hash === commit.hash) {
        collapses.push(i);
        columns[i] = null;
      }
    }

    const parents = Array.isArray(commit.parents) ? commit.parents : [];
    columns[idx] = parents.length > 0 ? { hash: parents[0], color } : null;

    // 合并提交的第二个及之后的父提交：各自占用一条泳道
    const forks = [];
    for (let k = 1; k < parents.length; k += 1) {
      const parent = parents[k];
      const existing = columns.findIndex((col, i) => i !== idx && col && col.hash === parent);
      if (existing !== -1) {
        forks.push({ col: existing, color: columns[existing].color });
        continue;
      }
      let slot = columns.findIndex(col => !col);
      if (slot === -1) {
        slot = columns.length;
        columns.push(null);
      }
      const forkColor = pickGraphColor(columns);
      columns[slot] = { hash: parent, color: forkColor };
      forks.push({ col: slot, color: forkColor });
    }

    rows.push({ idx, color, top, collapses, forks, hasParent: parents.length > 0, commit });
  }

  let laneCount = 1;
  for (const row of rows) {
    laneCount = Math.max(laneCount, row.top.length, row.idx + 1);
    for (const col of row.collapses) laneCount = Math.max(laneCount, col + 1);
    for (const fork of row.forks) laneCount = Math.max(laneCount, fork.col + 1);
  }
  // 按实际泳道数渲染，避免在 10 条以上时节点被 SVG 宽度裁掉
  return { rows, laneCount };
}

/**
 * 当前行对应的提交是否是 HEAD（%D 中包含 HEAD）
 * @param {string} refs
 */
function isHeadCommit(refs) {
  return String(refs || '').split(',').some(part => part.trim().split(' -> ')[0].trim() === 'HEAD');
}

/**
 * 渲染单行拓扑 SVG：竖线 + 汇合/分叉曲线 + 节点
 * @param {{laneCount: number}} layout
 * @param {object} row
 */
function renderGraphSvg(layout, row) {
  const width = Math.max(GRAPH_LANE_W, layout.laneCount * GRAPH_LANE_W);
  const midY = GRAPH_ROW_H / 2;
  const x = col => col * GRAPH_LANE_W + GRAPH_LANE_W / 2;
  const cls = color => `g${color % GRAPH_PALETTE}`;
  const parts = [];

  // 上方连线：指向当前提交的列收束到节点，其余列直通
  for (let i = 0; i < row.top.length; i += 1) {
    const col = row.top[i];
    if (!col) continue;
    if (col.hash === row.commit.hash) {
      const d = i === row.idx
        ? `M ${x(i)} 0 L ${x(i)} ${midY}`
        : `M ${x(i)} 0 Q ${x(i)} ${midY * 0.72}, ${x(row.idx)} ${midY}`;
      parts.push(`<path class="${cls(col.color)}" d="${d}"/>`);
    } else {
      parts.push(`<path class="${cls(col.color)}" d="M ${x(i)} 0 L ${x(i)} ${GRAPH_ROW_H}"/>`);
    }
  }

  // 下方连线：第一父提交直连，其余父提交从节点曲线分叉
  if (row.hasParent) {
    parts.push(`<path class="${cls(row.color)}" d="M ${x(row.idx)} ${midY} L ${x(row.idx)} ${GRAPH_ROW_H}"/>`);
    for (const fork of row.forks) {
      parts.push(`<path class="${cls(fork.color)}" d="M ${x(row.idx)} ${midY} Q ${x(fork.col)} ${midY + 8}, ${x(fork.col)} ${GRAPH_ROW_H}"/>`);
    }
  }

  const head = isHeadCommit(row.commit.refs);
  parts.push(head
    ? `<circle class="${cls(row.color)} head" cx="${x(row.idx)}" cy="${midY}" r="4"/>`
    : `<circle class="${cls(row.color)}" cx="${x(row.idx)}" cy="${midY}" r="3.5"/>`);

  return `<svg class="git-commit-graph" width="${width}" height="${GRAPH_ROW_H}" viewBox="0 0 ${width} ${GRAPH_ROW_H}" aria-hidden="true">${parts.join('')}</svg>`;
}

function renderHistory() {
  if (!isGitMode()) return;
  if (!state.repo) return;
  if (state.history.length === 0) {
    renderEmpty(t(hasHistoryFilters() ? 'gitView.historySearchEmpty' : 'gitView.historyEmpty'));
    return;
  }
  const content = $('workspacePanelContent');
  if (!content) return;
  const showGraph = state.historyGraph;
  const graphLayout = showGraph ? buildGraphLayout(state.history) : null;
  const query = (state.historyQuery || '').trim();
  const moreBtn = state.historyHasMore
    ? `<button class="git-history-more" type="button" data-history-more="1">${escapeHtml(t('gitView.historyLoadMore'))}</button>`
    : '';
  content.innerHTML = `
    <div class="git-history${showGraph ? ' with-graph' : ''}">
      ${state.history.map((commit, index) => {
        const subject = commit.subject || commit.shortHash;
        const selected = state.historySelection.includes(commit.hash);
        const graphHtml = showGraph && graphLayout.rows[index]
          ? renderGraphSvg(graphLayout, graphLayout.rows[index])
          : '';
        return `
        <div class="git-commit-item${selected ? ' selected' : ''}" data-hash="${escapeHtml(commit.hash)}" data-selected="${selected ? '1' : '0'}" aria-selected="${selected ? 'true' : 'false'}" title="${escapeHtml(subject)}">
          ${graphHtml}
          <div class="git-commit-body">
            <div class="git-commit-row">
              <span class="git-commit-subject">${highlightQuery(subject, query)}</span>
              ${commitRefsHtml(commit.refs)}
            </div>
            <div class="git-commit-meta">
              <code>${highlightQuery(commit.shortHash, query)}</code>
              <span>${highlightQuery(commit.author, query)}</span>
              <span>${escapeHtml(formatCommitTime(commit.timestamp))}</span>
              ${signatureBadgeHtml(commit.signature)}
            </div>
          </div>
        </div>`;
      }).join('')}
      ${moreBtn}
    </div>`;
  updateHistorySelectionView();
}

/**
 * 刷新历史提交的选中态与多选操作条（不重渲染列表，避免丢失滚动位置）
 */
function updateHistorySelectionView() {
  const content = $('workspacePanelContent');
  if (!content) return;
  content.querySelectorAll('.git-commit-item').forEach((el) => {
    const selected = state.historySelection.includes(el.dataset.hash);
    el.classList.toggle('selected', selected);
    el.dataset.selected = selected ? '1' : '0';
    el.setAttribute('aria-selected', selected ? 'true' : 'false');
  });
  const history = content.querySelector('.git-history');
  let bar = content.querySelector('.git-history-selection-bar');
  const count = state.historySelection.length;
  if (count < 2) {
    if (bar) bar.remove();
    return;
  }
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'git-history-selection-bar';
    if (history) history.insertBefore(bar, history.firstChild);
    else content.appendChild(bar);
  }
  bar.innerHTML = `
    <span class="git-history-selection-count">${escapeHtml(t('gitView.historySelectedCount', { count }))}</span>
    <button class="git-history-selection-btn" type="button" data-history-selection-view>${escapeHtml(t('gitView.historySelectionView'))}</button>
    <button class="git-history-selection-btn" type="button" data-history-selection-clear>${escapeHtml(t('gitView.historySelectionClear'))}</button>`;
}

/**
 * 历史提交单击：普通点击单选、Ctrl/Cmd 追加或取消、Shift 连选。
 * 双击才进入提交变更预览（见 init 里的 dblclick 监听）。
 */
function handleCommitSelectionClick(event, hash) {
  const order = state.history.map(item => item.hash);
  const index = order.indexOf(hash);
  if (index < 0) return;
  if (event.shiftKey && state.historySelectionAnchor) {
    const anchorIndex = order.indexOf(state.historySelectionAnchor);
    if (anchorIndex >= 0) {
      const from = Math.min(anchorIndex, index);
      const to = Math.max(anchorIndex, index);
      state.historySelection = order.slice(from, to + 1);
      updateHistorySelectionView();
      return;
    }
  }
  if (event.ctrlKey || event.metaKey) {
    const next = new Set(state.historySelection);
    if (next.has(hash)) next.delete(hash);
    else next.add(hash);
    state.historySelection = order.filter(item => next.has(item));
  } else {
    state.historySelection = [hash];
  }
  state.historySelectionAnchor = hash;
  updateHistorySelectionView();
}

/**
 * 查看所选提交的变更：只拼接选中提交各自的 diff，按时间从早到晚展示
 */
async function openHistorySelectionDiff() {
  if (!state.repo) return;
  const root = state.repo.root;
  // state.history 为新→旧，展示时按旧→新拼接
  const selected = state.history
    .filter(item => state.historySelection.includes(item.hash))
    .reverse();
  if (selected.length < 2) return;
  if (selected.length > MAX_SELECTION_DIFF_COMMITS) {
    showToast(t('gitView.selectionTooMany', { limit: MAX_SELECTION_DIFF_COMMITS }), 'info');
    return;
  }
  const content = preparePreview({
    fileName: t('gitView.historySelectionTitle', { count: selected.length }),
    subtitle: t('gitView.historySelectionSubtitle'),
    path: root,
  });
  if (!content) return;
  const token = previewToken;
  content.innerHTML = `<div class="workspace-panel-loading">${t('gitView.loadingDiff')}</div>`;
  const parts = [];
  for (const commit of selected) {
    const result = await gitShow(root, commit.hash);
    // 期间切了仓库或打开了别的预览：丢弃本次拼接结果
    if (!state.repo || state.repo.root !== root || token !== previewToken) return;
    if (!result || !result.success) {
      content.innerHTML = `<div class="workspace-panel-error">${escapeHtml((result && result.error) || t('gitView.commitDetailFailed'))}</div>`;
      return;
    }
    parts.push(`
      <div class="git-history-selection-commit">
        <code>${escapeHtml(result.shortHash || commit.shortHash)}</code>
        <span>${escapeHtml(result.subject || commit.subject || '')}</span>
      </div>`);
    parts.push(renderDiffHtml(result.diff || '', { truncated: !!result.truncated }));
  }
  if (token !== previewToken) return;
  content.innerHTML = parts.join('');
}

function currentHistoryFilters() {
  const all = state.historyBranch === ALL_REFS;
  const filters = {
    query: (state.historyQuery || '').trim(),
    branch: all ? '' : state.historyBranch,
    author: state.historyAuthor,
    since: state.historySince,
    until: state.historyUntil,
  };
  if (all) filters.all = true;
  return filters;
}

async function loadHistory(options = {}) {
  if (!state.repo || state.loadingHistory) return;
  if (state.historyLoaded && !options.force) {
    renderHistory();
    return;
  }
  state.loadingHistory = true;
  const root = state.repo.root;
  const requestId = ++state.historyRequestId;
  updateHistoryClearButton();
  renderLoading(t('gitView.loadingHistory'));
  try {
    const filters = currentHistoryFilters();
    const hasFilters = !!(filters.query || filters.branch || filters.author || filters.since || filters.until || filters.all);
    const result = hasFilters
      ? await gitLog(root, state.historyLimit, filters)
      : await gitLog(root, state.historyLimit);
    // 过期响应：请求期间切换了仓库/视图或已离开 Git 视图，不能再写入当前界面
    if (requestId !== state.historyRequestId || !state.repo || state.repo.root !== root || state.view !== 'history' || !isGitMode()) {
      return;
    }
    if (!result || !result.success) {
      renderEmpty((result && result.error) || t('gitView.historyLoadFailed'));
      return;
    }
    state.history = Array.isArray(result.commits) ? result.commits : [];
    state.historyGraph = !!result.graph;
    state.historyHasMore = !!result.hasMore;
    state.historyLoaded = true;
    state.historySelection = [];
    state.historySelectionAnchor = '';
    renderHistory();
  } finally {
    if (requestId === state.historyRequestId) state.loadingHistory = false;
  }
}

/**
 * 追加更早的历史提交（重新取更大 limit，保持滚动位置）
 */
async function loadMoreHistory() {
  if (!state.repo || state.loadingHistory || !state.historyHasMore) return;
  if (state.historyLimit >= HISTORY_MAX) return;
  const nextLimit = Math.min(HISTORY_MAX, state.historyLimit + HISTORY_LIMIT);
  state.loadingHistory = true;
  const root = state.repo.root;
  const requestId = ++state.historyRequestId;
  try {
    const filters = currentHistoryFilters();
    const hasFilters = !!(filters.query || filters.branch || filters.author || filters.since || filters.until || filters.all);
    const result = hasFilters
      ? await gitLog(root, nextLimit, filters)
      : await gitLog(root, nextLimit);
    if (requestId !== state.historyRequestId || !state.repo || state.repo.root !== root || state.view !== 'history' || !isGitMode()) {
      return;
    }
    if (!result || !result.success) {
      showToast((result && result.error) || t('gitView.historyLoadFailed'), 'error');
      return;
    }
    state.historyLimit = nextLimit;
    state.history = Array.isArray(result.commits) ? result.commits : [];
    state.historyGraph = !!result.graph;
    state.historyHasMore = !!result.hasMore;
    const content = $('workspacePanelContent');
    const scrollTop = content ? content.scrollTop : 0;
    renderHistory();
    if (content) content.scrollTop = scrollTop;
  } finally {
    if (requestId === state.historyRequestId) state.loadingHistory = false;
  }
}

/**
 * 变更 diff 预览内的「上一个 / 下一个文件」导航。
 * 顺序与列表分组一致：已暂存在前、未暂存在后，不关窗即可逐个翻看。
 */
let diffNavState = null;

function diffNavList() {
  const { staged, unstaged } = changeGroups();
  return [
    ...staged.map(change => ({ path: change.path, group: 'staged' })),
    ...unstaged.map(change => ({ path: change.path, group: 'unstaged' })),
  ];
}

function updateDiffNavButtons() {
  const prevBtn = $('workspacePreviewPrevDiffBtn');
  const nextBtn = $('workspacePreviewNextDiffBtn');
  // 「查看源文件」「在工作目录中定位」只在变更 diff 预览里出现（提交详情没有对应工作区文件）
  const sourceBtn = $('workspacePreviewSourceBtn');
  if (sourceBtn) sourceBtn.style.display = diffNavState ? '' : 'none';
  const locateBtn = $('workspacePreviewLocateBtn');
  if (locateBtn) locateBtn.style.display = diffNavState ? '' : 'none';
  if (!prevBtn || !nextBtn) return;
  const active = !!diffNavState && diffNavState.list.length > 1;
  prevBtn.style.display = active ? '' : 'none';
  nextBtn.style.display = active ? '' : 'none';
  if (!active) return;
  const { list, index, label } = diffNavState;
  prevBtn.disabled = index <= 0;
  nextBtn.disabled = index >= list.length - 1;
  const countEl = $('workspacePreviewLineCount');
  if (countEl) countEl.textContent = `${label} · ${index + 1}/${list.length}`;
}

function navigateDiff(step) {
  if (!diffNavState) return;
  const target = diffNavState.list[diffNavState.index + step];
  if (!target) return;
  const change = findChange(target.path, target.group);
  if (!change) return;
  openDiff(change, target.group);
}

/**
 * 源文件浮层：叠加在当前 diff 预览之上（同尺寸、z-index 更高），关闭即移除。
 * diff 的 DOM 与滚动位置原样保留，所以「返回差异」不需要重新请求。
 * 全屏时浮层跟着铺满：因为挂在 #workspacePreviewArea 内部，不用单独切模式。
 */
const SOURCE_VIEW_MAX_LINES = 4000;
const SOURCE_FS_EXPAND_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>';
const SOURCE_FS_COLLAPSE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3"/></svg>';
let sourceViewerEl = null;
let sourceViewerEscHandler = null;
// 当前源文件浮层的上下文：{ el, change, group, filePath, text, editing, dirty, saving }
let sourceViewerState = null;

export function closeSourceViewer() {
  if (sourceViewerEl) {
    sourceViewerEl.remove();
    sourceViewerEl = null;
  }
  if (sourceViewerEscHandler) {
    document.removeEventListener('keydown', sourceViewerEscHandler, true);
    sourceViewerEscHandler = null;
  }
  sourceViewerState = null;
}

/**
 * 关闭浮层前的脏数据确认（返回/关闭/Esc 走这里；面板销毁等程序化清理直接调 closeSourceViewer）
 */
function requestCloseSourceViewer() {
  if (sourceViewerState && sourceViewerState.editing && sourceViewerState.dirty) {
    if (!window.confirm(t('gitView.sourceUnsavedPrompt'))) return;
  }
  closeSourceViewer();
}

function currentDiffTarget() {
  if (!diffNavState) return null;
  return diffNavState.list[diffNavState.index] || null;
}

/**
 * 跳到工作目录并定位文件（复用文件视图的定位 + 高亮能力）。
 * 动态引入避免 workspace-panel 与本模块的循环依赖。
 * @param {string} relPath 相对仓库根目录的文件路径
 */
async function locateInWorkdir(relPath) {
  if (!state.repo || !relPath) return;
  const filePath = `${state.repo.root}/${relPath}`;
  try {
    const wp = await import('./workspace-panel.js');
    await wp.revealFileInWorkdir(filePath);
  } catch {
    showToast(t('gitView.locateFileFailed'), 'error');
  }
}

/**
 * 按编辑态切换头部按钮：查看时显示「编辑」，编辑时显示「保存 / 取消」
 */
function syncSourceButtons() {
  const s = sourceViewerState;
  if (!s) return;
  const { el, editing, saving, editable } = s;
  const editBtn = el.querySelector('.git-source-edit');
  const saveBtn = el.querySelector('.git-source-save');
  const cancelBtn = el.querySelector('.git-source-cancel');
  if (editBtn) editBtn.style.display = editable && !editing ? '' : 'none';
  if (saveBtn) {
    saveBtn.style.display = editing ? '' : 'none';
    saveBtn.disabled = !!saving;
  }
  if (cancelBtn) cancelBtn.style.display = editing ? '' : 'none';
}

/**
 * 只读视图：带行号渲染文本
 */
function renderSourceReadView(s) {
  const body = s.el.querySelector('.git-source-body');
  if (!body) return;
  body.classList.remove('editing');
  const metaEl = s.el.querySelector('.git-source-meta');

  if (!s.text) {
    if (metaEl) metaEl.textContent = t('gitView.sourceLineCount', { count: 0 });
    body.innerHTML = `<div class="workspace-panel-empty">${escapeHtml(t('gitView.sourceEmpty'))}</div>`;
    return;
  }

  const lines = s.text.split('\n');
  const total = lines.length;
  const shown = Math.min(total, SOURCE_VIEW_MAX_LINES);
  const truncated = total > shown;
  let html = '<table class="workspace-preview-code-table"><tbody>';
  for (let i = 0; i < shown; i++) {
    html += `<tr><td class="line-num">${i + 1}</td><td class="line-content"><code>${escapeHtml(lines[i])}</code></td></tr>`;
  }
  html += '</tbody></table>';

  if (metaEl) metaEl.textContent = t('gitView.sourceLineCount', { count: total });
  body.innerHTML = (truncated
    ? `<div class="git-source-notice">${escapeHtml(t('gitView.sourceTruncated', { shown, total }))}</div>`
    : '') + html;
  body.scrollTop = 0;
}

/**
 * 进入编辑态：正文换成等宽文本域，原内容原样带入
 */
function enterSourceEditMode() {
  const s = sourceViewerState;
  if (!s || s.editing || !s.editable) return;
  const body = s.el.querySelector('.git-source-body');
  if (!body) return;

  s.editing = true;
  s.dirty = false;
  const textarea = document.createElement('textarea');
  textarea.className = 'git-source-editor';
  textarea.value = s.text;
  textarea.spellcheck = false;
  textarea.addEventListener('input', () => {
    s.dirty = textarea.value !== s.text;
    syncSourceButtons();
  });
  body.innerHTML = '';
  body.classList.add('editing');
  body.appendChild(textarea);
  textarea.focus();
  textarea.setSelectionRange(0, 0);
  syncSourceButtons();
}

/**
 * 取消编辑：回到只读视图，丢弃文本域里的改动
 */
function cancelSourceEdit() {
  const s = sourceViewerState;
  if (!s || !s.editing) return;
  if (s.dirty && !window.confirm(t('gitView.sourceUnsavedPrompt'))) return;
  s.editing = false;
  s.dirty = false;
  renderSourceReadView(s);
  syncSourceButtons();
}

/**
 * 保存编辑：写回工作区，成功后刷新只读视图，并让下面的 diff / 变更列表跟上最新内容
 */
async function saveSourceEdits() {
  const s = sourceViewerState;
  if (!s || !s.editing || s.saving) return;
  const textarea = s.el.querySelector('.git-source-editor');
  if (!textarea) return;
  const next = textarea.value;

  // 没有实际改动，直接退出编辑态
  if (next === s.text) {
    s.editing = false;
    s.dirty = false;
    renderSourceReadView(s);
    syncSourceButtons();
    return;
  }

  s.saving = true;
  syncSourceButtons();
  const result = await writeFileContent(s.filePath, next);
  // 保存期间浮层可能已被关闭
  if (sourceViewerState !== s) return;
  s.saving = false;
  if (!result || !result.success) {
    syncSourceButtons();
    showToast((result && result.error) || t('gitView.sourceSaveFailed'), 'error');
    return;
  }

  s.text = next;
  s.editing = false;
  s.dirty = false;
  renderSourceReadView(s);
  syncSourceButtons();
  showToast(t('gitView.sourceSaved'), 'success');
  refreshDiffBehind(s.change, s.group);
}

/**
 * 打开源文件浮层
 * @param {object} change 变更项（用 path 定位工作区文件）
 * @param {'staged'|'unstaged'} group 变更分组（保存后刷新 diff 用）
 */
async function openSourceViewer(change, group) {
  const overlay = $('workspacePreviewArea');
  if (!overlay || !state.repo || !change) return;
  closeSourceViewer();

  const el = document.createElement('div');
  el.className = 'git-source-overlay';
  el.innerHTML = `
    <div class="git-source-header">
      <button class="git-source-back" type="button" title="${escapeHtml(t('gitView.backToDiff'))}" aria-label="${escapeHtml(t('gitView.backToDiff'))}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="13" height="13">
          <line x1="19" y1="12" x2="5" y2="12"/>
          <polyline points="12 19 5 12 12 5"/>
        </svg>
        <span>${escapeHtml(t('gitView.backToDiff'))}</span>
      </button>
      <span class="git-source-name">${escapeHtml(displayPath(change.path))}</span>
      <span class="git-source-meta"></span>
      <button class="git-source-locate" type="button" title="${escapeHtml(t('gitView.locateInWorkdir'))}" aria-label="${escapeHtml(t('gitView.locateInWorkdir'))}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14">
          <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>
        </svg>
      </button>
      <button class="git-source-edit" type="button" style="display:none;" title="${escapeHtml(t('gitView.editSource'))}" aria-label="${escapeHtml(t('gitView.editSource'))}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14">
          <path d="M12 20h9"/>
          <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/>
        </svg>
      </button>
      <button class="git-source-save" type="button" style="display:none;">${escapeHtml(t('gitView.saveSource'))}</button>
      <button class="git-source-cancel" type="button" style="display:none;">${escapeHtml(t('gitView.cancelSourceEdit'))}</button>
      <button class="git-source-fs" type="button">${SOURCE_FS_EXPAND_ICON}</button>
      <button class="git-source-close" type="button" title="${escapeHtml(t('gitView.closeDialog'))}" aria-label="${escapeHtml(t('gitView.closeDialog'))}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" width="14" height="14">
          <path d="M18 6L6 18M6 6l12 12"/>
        </svg>
      </button>
    </div>
    <div class="git-source-body">
      <div class="workspace-panel-loading">${escapeHtml(t('gitView.loadingSource'))}</div>
    </div>`;
  overlay.appendChild(el);
  sourceViewerEl = el;

  el.querySelector('.git-source-back').addEventListener('click', () => requestCloseSourceViewer());
  el.querySelector('.git-source-close').addEventListener('click', () => requestCloseSourceViewer());
  el.querySelector('.git-source-edit').addEventListener('click', () => enterSourceEditMode());
  el.querySelector('.git-source-locate').addEventListener('click', () => {
    const s = sourceViewerState;
    // 定位会离开 Git 视图（浮层随之关闭），先把未保存的编辑确认掉
    if (s && s.editing && s.dirty && !window.confirm(t('gitView.sourceUnsavedPrompt'))) return;
    locateInWorkdir(change.path);
  });
  el.querySelector('.git-source-save').addEventListener('click', () => saveSourceEdits());
  el.querySelector('.git-source-cancel').addEventListener('click', () => cancelSourceEdit());

  // 全屏切换：直接复用预览层自带的按钮，保证面板 class / 图标状态与主预览完全一致
  const fsBtn = el.querySelector('.git-source-fs');
  const mainFsBtn = $('workspacePreviewFullscreenBtn');
  const syncSourceFs = () => {
    const on = overlay.classList.contains('fullscreen');
    fsBtn.innerHTML = on ? SOURCE_FS_COLLAPSE_ICON : SOURCE_FS_EXPAND_ICON;
    const label = t(on ? 'workspace.exitFullscreen' : 'workspace.fullscreenPreview');
    fsBtn.title = label;
    fsBtn.setAttribute('aria-label', label);
  };
  syncSourceFs();
  fsBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    if (mainFsBtn) mainFsBtn.click();
    syncSourceFs();
  });
  // Esc / Ctrl+S：编辑态优先处理（不关闭浮层），只读态才关浮层
  sourceViewerEscHandler = (event) => {
    if (sourceViewerState && sourceViewerState.editing) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        event.stopPropagation();
        saveSourceEdits();
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        cancelSourceEdit();
      }
      return;
    }
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    requestCloseSourceViewer();
  };
  document.addEventListener('keydown', sourceViewerEscHandler, true);

  const filePath = `${state.repo.root}/${change.path}`;
  const result = await readFileContent(filePath);
  // 打开期间用户可能已经关闭浮层或翻到了别的文件
  if (sourceViewerEl !== el) return;
  const body = el.querySelector('.git-source-body');
  if (!body) return;

  if (!result || !result.success) {
    body.innerHTML = `<div class="workspace-panel-error">${escapeHtml((result && result.error) || t('gitView.sourceLoadFailed'))}</div>`;
    return;
  }

  const text = result.content || '';
  if (looksLikeBinaryText(text)) {
    body.innerHTML = `<div class="workspace-panel-empty">${escapeHtml(t('gitView.sourceBinary'))}</div>`;
    return;
  }

  sourceViewerState = {
    el,
    change,
    group: group === 'staged' ? 'staged' : 'unstaged',
    filePath,
    text,
    editable: true,
    editing: false,
    dirty: false,
    saving: false,
  };
  renderSourceReadView(sourceViewerState);
  syncSourceButtons();
}

/**
 * 从当前 diff 预览跳转到对应源文件
 */
function openSourceForCurrentDiff() {
  const target = currentDiffTarget();
  if (!target) return;
  const change = findChange(target.path, target.group);
  if (!change) return;
  openSourceViewer(change, target.group);
}

/**
 * 从变更列表（右键菜单）直接查看源文件：
 * 先打开该文件的 diff 作为返回目标，再叠加源文件浮层。
 */
async function openSourceFromList(change, group) {
  if (!change || !state.repo) return;
  await openDiff(change, group);
  await openSourceViewer(change, group);
}

/**
 * 预览浮层公共部分：显示、清空、隐藏文件操作按钮
 */
// 预览代次：每次 preparePreview 递增，异步写入前比对，避免迟到的结果覆盖后来打开的预览
let previewToken = 0;

function preparePreview({ fileName, subtitle, path }) {
  const overlay = $('workspacePreviewArea');
  const content = $('workspacePreviewContent');
  if (!overlay || !content) return null;
  previewToken += 1;

  // 复用预览层的任何入口（diff / 提交详情）都先收起源文件浮层，避免叠在别的文件上
  closeSourceViewer();

  overlay.style.display = 'flex';
  content.classList.remove('markdown-rendered', 'xlsx-mode');
  content.innerHTML = '';
  $('workspacePreviewFilename').textContent = fileName;
  $('workspacePreviewLineCount').textContent = subtitle || '';
  overlay.dataset.gitDiff = 'true';
  overlay.dataset.previewPath = path || '';
  overlay.dataset.previewName = fileName;
  // 非变更 diff 的预览（提交详情等）没有可跳转的文件，先收起导航按钮
  diffNavState = null;
  updateDiffNavButtons();

  // 隐藏文件预览专属按钮，只保留全屏与关闭
  [
    'workspacePreviewCopyBtn',
    'workspacePreviewDownloadBtn',
    'workspacePreviewOpenBrowserBtn',
    'workspacePreviewMdToggleBtn',
    'workspacePreviewEditBtn',
    'workspacePreviewSaveBtn',
    'workspacePreviewCancelBtn',
  ].forEach((id) => {
    const el = $(id);
    if (el) el.style.display = 'none';
  });
  // diff / commit 预览同样支持全屏
  const fullscreenBtn = $('workspacePreviewFullscreenBtn');
  if (fullscreenBtn) fullscreenBtn.style.display = '';
  const exportMenu = $('workspacePreviewExportMenu');
  if (exportMenu) exportMenu.style.display = 'none';

  return content;
}

/**
 * 渲染差异正文（openDiff 与保存源文件后的刷新共用）
 */
async function renderDiffBody(content, change, group) {
  const staged = group === 'staged';
  content.innerHTML = `<div class="workspace-panel-loading">${t('gitView.loadingDiff')}</div>`;

  const result = await gitDiff(state.repo.root, change.path, staged);
  if (!result || !result.success) {
    content.innerHTML = `<div class="workspace-panel-error">${escapeHtml((result && result.error) || t('gitView.loadFailed'))}</div>`;
    return;
  }

  if (result.untracked) {
    if (result.tooLarge) {
      content.innerHTML = `<div class="workspace-panel-error">${escapeHtml(t('gitView.untrackedTooLarge', { size: formatFileSize(result.size) }))}</div>`;
      return;
    }
    content.innerHTML = renderDiffHtml(result.content || '', { untracked: true });
    return;
  }

  if (result.binary) {
    content.innerHTML = `<div class="workspace-panel-empty">${escapeHtml(t('gitView.binaryDiff'))}</div>`;
    return;
  }

  if (!result.diff) {
    content.innerHTML = `<div class="workspace-panel-empty">${escapeHtml(t('gitView.diffEmpty'))}</div>`;
    return;
  }

  content.innerHTML = renderDiffHtml(result.diff, { truncated: !!result.truncated });
}

/**
 * 源文件保存后：刷新变更列表，并重渲染浮层下面的 diff，避免返回时看到旧内容
 */
async function refreshDiffBehind(change, group) {
  if (!state.repo) return;
  await loadGitStatus({ silent: true });
  if (!state.repo) return;
  const content = $('workspacePreviewContent');
  if (!content) return;

  const list = diffNavList();
  const index = list.findIndex(item => item.path === change.path && item.group === group);
  if (index < 0) {
    // 改动已经回退到与 HEAD 一致：文件从变更列表消失，diff 收起为空态
    diffNavState = null;
    updateDiffNavButtons();
    content.innerHTML = `<div class="workspace-panel-empty">${escapeHtml(t('gitView.diffEmpty'))}</div>`;
    return;
  }
  const label = group === 'staged' ? t('gitView.staged') : t('gitView.changes');
  diffNavState = { list, index, label };
  updateDiffNavButtons();
  await renderDiffBody(content, change, group);
}

/**
 * 打开差异预览
 */
async function openDiff(change, group) {
  if (!state.repo) return;
  const staged = group === 'staged';
  const fileName = displayPath(change.path);
  const label = staged ? t('gitView.staged') : t('gitView.changes');
  const content = preparePreview({
    fileName,
    subtitle: label,
    path: `${state.repo.root}/${change.path}`,
  });
  if (!content) return;

  // 记录当前文件在变更列表中的位置，供头部上一个/下一个按钮跳转
  const list = diffNavList();
  const index = list.findIndex(item => item.path === change.path && item.group === group);
  diffNavState = { list, index: index < 0 ? 0 : index, label };
  updateDiffNavButtons();
  await renderDiffBody(content, change, group);
}

/**
 * 提交详情操作按钮：按可用宽度把放不下的按钮收进「更多」溢出菜单。
 * 无法测量的环境（如 jsdom，clientWidth 为 0）下直接 no-op，按钮保持全部内联。
 */
function layoutCommitActions(root) {
  const row = root && root.querySelector('[data-actions-row]');
  if (!row) return;
  const moreBtn = row.querySelector('[data-actions-more]');
  const overflow = root && root.querySelector('[data-actions-overflow]');
  if (!moreBtn || !overflow) return;

  // 先把溢出区的按钮移回主行，重置为全部内联
  Array.from(overflow.children).forEach((el) => row.appendChild(el));
  const buttons = Array.from(row.querySelectorAll('.git-commit-detail-btn'));
  buttons.forEach((btn) => { btn.style.display = ''; });
  moreBtn.style.display = 'none';
  overflow.style.display = 'none';
  moreBtn.setAttribute('aria-expanded', 'false');

  const rowWidth = row.clientWidth;
  if (!rowWidth || buttons.length <= 1) return;

  const gap = 8;
  const widths = buttons.map((btn) => btn.offsetWidth);
  const total = widths.reduce((sum, w) => sum + (w || 0), 0) + gap * (buttons.length - 1);
  if (total <= rowWidth) return; // 全部放得下，无需折叠

  // 需要折叠：为「更多」按钮预留空间，从尾部开始把溢出的按钮移进溢出区
  moreBtn.style.display = '';
  const moreWidth = moreBtn.offsetWidth || 56;
  const available = Math.max(0, rowWidth - moreWidth - gap);
  let used = 0;
  let visible = 0;
  const moved = [];
  buttons.forEach((btn, i) => {
    const w = widths[i] || btn.offsetWidth || 0;
    const need = used + (visible > 0 ? gap : 0) + w;
    if (need <= available) {
      used = need;
      visible += 1;
    } else {
      moved.push(btn);
    }
  });
  if (!moved.length) {
    moreBtn.style.display = 'none';
    return;
  }
  moved.forEach((btn) => overflow.appendChild(btn));
  // 兜底：字体加载 / 取整误差可能让实际宽度略超预算，继续把尾部按钮移入溢出区，避免被裁切
  while (row.scrollWidth > row.clientWidth + 1) {
    const tail = Array.from(row.querySelectorAll('.git-commit-detail-btn')).pop();
    if (!tail) break;
    overflow.appendChild(tail);
  }
  // 溢出区默认收起，用户点「更多」再展开
}

/**
 * 监听预览区宽度变化，重新计算操作按钮折叠。
 * 覆盖侧栏拖拽、窗口缩放、字体加载、面板从隐藏切到可见等场景（这些不一定触发 window resize）。
 */
let commitActionsObserver = null;
function observeCommitActionsLayout() {
  const preview = $('workspacePreviewContent');
  if (!preview) return;
  // 字体异步就绪后按钮文字会变宽，但容器宽度不变，ResizeObserver 不会触发，
  // 因此在字体就绪后补排一次（与 message-footer-adapt 的处理一致）。
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      const current = $('workspacePreviewContent');
      if (current) layoutCommitActions(current);
    }).catch(() => {});
  }
  if (typeof ResizeObserver === 'undefined') return;
  if (commitActionsObserver) commitActionsObserver.disconnect();
  let lastWidth = 0;
  commitActionsObserver = new ResizeObserver((entries) => {
    const width = Math.round(entries[0].contentRect.width);
    if (!width || width === lastWidth) return;
    lastWidth = width;
    layoutCommitActions(preview);
  });
  commitActionsObserver.observe(preview);
}

/**
 * 把「更多」浮层对齐到触发按钮下方（右对齐），并夹紧在操作区宽度内。
 * 无法测量时（如 jsdom）直接跳过，不影响显隐逻辑。
 */
function positionCommitActionsOverflow(root) {
  const actions = root && root.querySelector('.git-commit-detail-actions');
  const row = root && root.querySelector('[data-actions-row]');
  const moreBtn = root && root.querySelector('[data-actions-more]');
  const overflow = root && root.querySelector('[data-actions-overflow]');
  if (!actions || !row || !moreBtn || !overflow) return;
  const flyWidth = overflow.offsetWidth;
  const btnWidth = moreBtn.offsetWidth;
  const rowWidth = row.clientWidth || actions.clientWidth;
  if (!flyWidth || !btnWidth || !rowWidth) return;
  // 右边界与「更多」按钮对齐，空间不足时向左展开
  const maxLeft = Math.max(0, rowWidth - flyWidth);
  const left = Math.min(Math.max(0, moreBtn.offsetLeft + btnWidth - flyWidth), maxLeft);
  overflow.style.left = `${Math.round(left)}px`;
}

function toggleCommitActionsOverflow(root) {
  const moreBtn = root && root.querySelector('[data-actions-more]');
  const overflow = root && root.querySelector('[data-actions-overflow]');
  if (!moreBtn || !overflow) return;
  const open = overflow.style.display !== 'none';
  overflow.style.display = open ? 'none' : '';
  moreBtn.setAttribute('aria-expanded', open ? 'false' : 'true');
  if (!open) positionCommitActionsOverflow(root);
}

function closeCommitActionsOverflow(root) {
  const moreBtn = root && root.querySelector('[data-actions-more]');
  const overflow = root && root.querySelector('[data-actions-overflow]');
  if (overflow && overflow.style.display !== 'none') {
    overflow.style.display = 'none';
    if (moreBtn) moreBtn.setAttribute('aria-expanded', 'false');
  }
}

/**
 * 单次提交支持的操作：详情页操作按钮与历史列表右键菜单共用同一份定义，避免两处漂移
 */
function commitActionItems(hash) {
  return [
    { action: 'revert', label: t('gitView.revertCommit') },
    { action: 'cherry-pick', label: t('gitView.cherryPickCommit') },
    { action: 'branch-at', label: t('gitView.createBranchAt') },
    { action: 'checkout', label: t('gitView.checkoutCommit') },
    { action: 'reset', label: t('gitView.resetTitle', { ref: hash.slice(0, 7) }) },
    { action: 'compare', label: t('gitView.compareWithHead') },
    { action: 'copy-hash', label: t('gitView.copyHash') },
    { action: 'open-web', label: t('gitView.openInWeb') },
  ];
}

/**
 * 打开单次提交详情
 */
async function openCommit(hash) {
  if (!state.repo) return;
  const commit = state.history.find(item => item.hash === hash);
  const content = preparePreview({
    fileName: commit ? commit.shortHash : hash.slice(0, 7),
    subtitle: commit ? `${commit.author} · ${formatCommitTime(commit.timestamp)}` : '',
    path: state.repo.root,
  });
  if (!content) return;
  content.innerHTML = `<div class="workspace-panel-loading">${t('gitView.loadingCommit')}</div>`;

  const result = await gitShow(state.repo.root, hash);
  if (!result || !result.success) {
    content.innerHTML = `<div class="workspace-panel-error">${escapeHtml((result && result.error) || t('gitView.commitDetailFailed'))}</div>`;
    return;
  }

  if (result.subject) {
    $('workspacePreviewFilename').textContent = result.shortHash;
    $('workspacePreviewLineCount').textContent = `${result.author} · ${formatCommitTime(result.timestamp)}`;
  }

  const header = `
    <div class="git-commit-detail">
      <div class="git-commit-detail-subject">${escapeHtml(result.subject || '')}</div>
      ${result.body ? `<div class="git-commit-detail-body">${escapeHtml(result.body)}</div>` : ''}
      <div class="git-commit-detail-actions">
        <div class="git-commit-detail-actions-row" data-actions-row>
          ${commitActionItems(result.hash).map(item => `<button class="git-commit-detail-btn" type="button" data-commit-action="${item.action}" data-hash="${escapeHtml(result.hash)}">${escapeHtml(item.label)}</button>`).join('')}
          <button class="git-commit-detail-more-btn" type="button" data-actions-more aria-expanded="false" style="display:none;" title="${escapeHtml(t('gitView.commitMoreActions'))}">⋯ <span class="git-commit-detail-more-label">${escapeHtml(t('gitView.commitMoreActions'))}</span></button>
        </div>
        <div class="git-commit-detail-overflow" data-actions-overflow style="display:none;"></div>
      </div>
    </div>`;
  content.innerHTML = header + renderDiffHtml(result.diff || '', { truncated: !!result.truncated });
  layoutCommitActions(content);
}

/**
 * 把 diff 文本渲染成带行级配色的列表
 */
function renderDiffHtml(text, options = {}) {
  const lines = String(text || '').split('\n');
  const total = lines.length;
  const shown = lines.slice(0, MAX_DIFF_LINES);
  let html = '<pre class="git-diff-pre">';
  for (const line of shown) {
    let cls = '';
    if (options.untracked) {
      cls = 'add';
    } else if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ')
      || line.startsWith('index ') || line.startsWith('new file') || line.startsWith('deleted file')
      || line.startsWith('similarity') || line.startsWith('rename')) {
      cls = 'meta';
    } else if (line.startsWith('@@')) {
      cls = 'hunk';
    } else if (line.startsWith('+')) {
      cls = 'add';
    } else if (line.startsWith('-')) {
      cls = 'del';
    }
    html += `<span class="git-diff-line ${cls}">${line === '' ? ' ' : escapeHtml(line)}</span>`;
  }
  html += '</pre>';

  const truncated = options.truncated || total > MAX_DIFF_LINES;
  if (truncated) {
    html += `<div class="git-diff-note">${escapeHtml(t('gitView.diffTruncated', { lines: MAX_DIFF_LINES }))}</div>`;
  }
  return html;
}

/**
 * 自定义确认弹窗（不使用浏览器原生 confirm）；输入区分支 chip 复用以确认带脏改动切换
 * @param {{onConfirm?: () => void, onCancel?: () => void}} options
 *   onCancel 用于调用方需要知道“用户放弃了”（例如队列越序插队确认）
 */
export function confirmModal({ title, message, confirmText, danger = false, onConfirm, onCancel }) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay show';
  overlay.innerHTML = `
    <div class="modal-container" style="max-width:360px;width:90%;box-sizing:border-box;">
      <div class="modal-title">${escapeHtml(title)}</div>
      <div style="font-size:calc(13px * var(--ui-font-scale, 1));color:var(--text-secondary);line-height:1.6;margin:8px 0 16px;">
        ${escapeHtml(message)}
      </div>
      <div class="modal-actions" style="display:flex;justify-content:flex-end;gap:8px;">
        <button class="modal-btn-cancel" style="padding:6px 16px;border:1px solid var(--border-default);border-radius:6px;background:var(--bg-surface);cursor:pointer;">${escapeHtml(t('gitView.cancel'))}</button>
        <button class="modal-btn-confirm" style="padding:6px 16px;border:none;border-radius:6px;background:${danger ? 'var(--danger-500, #e8463a)' : 'var(--brand-fill, #2878ff)'};color:#fff;cursor:pointer;">${escapeHtml(confirmText)}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  const confirmBtn = overlay.querySelector('.modal-btn-confirm');
  const cancelBtn = overlay.querySelector('.modal-btn-cancel');
  let settled = false;
  const close = (confirmed = false) => {
    if (settled) return;
    settled = true;
    overlay.remove();
    document.removeEventListener('keydown', onKeydown, true);
    if (!confirmed && typeof onCancel === 'function') onCancel();
  };
  attachDialogClose(overlay, () => close(false));
  const onKeydown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close(false);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      close(true);
      onConfirm();
    }
  };
  cancelBtn.addEventListener('click', () => close(false));
  confirmBtn.addEventListener('click', () => {
    close(true);
    onConfirm();
  });
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close(false);
  });
  document.addEventListener('keydown', onKeydown, true);
  confirmBtn.focus();
}

async function runStage(paths) {
  if (!state.repo || state.busy || paths.length === 0) return;
  setBusy(true);
  try {
    const result = await gitStage(state.repo.root, paths);
    if (!result.success) {
      showToast(result.error || t('gitView.operationFailed', { message: '' }), 'error');
      return;
    }
    await loadGitStatus({ silent: true });
  } finally {
    setBusy(false);
  }
}

async function runUnstage(paths) {
  if (!state.repo || state.busy || paths.length === 0) return;
  setBusy(true);
  try {
    const result = await gitUnstage(state.repo.root, paths);
    if (!result.success) {
      showToast(result.error || t('gitView.operationFailed', { message: '' }), 'error');
      return;
    }
    await loadGitStatus({ silent: true });
  } finally {
    setBusy(false);
  }
}

async function runDiscard(paths) {
  if (!state.repo || state.busy || paths.length === 0) return;
  setBusy(true);
  try {
    const result = await gitDiscard(state.repo.root, paths);
    if (!result.success) {
      showToast(result.error || t('gitView.operationFailed', { message: '' }), 'error');
      return;
    }
    if (Array.isArray(result.trashed) && result.trashed.length > 0) {
      showToast(t('gitView.trashed'), 'success');
    }
    await loadGitStatus({ silent: true });
  } finally {
    setBusy(false);
  }
}

async function runCommit() {
  if (!state.repo || state.busy) return;
  const input = $('gitCommitMessage');
  const message = (input?.value || '').trim();
  if (!message) {
    showToast(t('gitView.noStaged'), 'error');
    return;
  }
  setBusy(true);
  try {
    const amend = !!state.amend;
    const result = await gitCommit(state.repo.root, message, { amend });
    if (!result.success) {
      showToast(result.error || t('gitView.operationFailed', { message: '' }), 'error');
      return;
    }
    if (input) input.value = '';
    if (amend) {
      state.amend = false;
      const checkbox = $('gitAmendCheckbox');
      if (checkbox) checkbox.checked = false;
    }
    rememberCommitMessage(state.repo.root, message);
    showToast(t('gitView.commitSuccess'), 'success');
    state.historyLoaded = false;
    await loadGitStatus({ silent: true });
  } finally {
    setBusy(false);
  }
}

/**
 * 根据当前变更自动生成提交信息并回填输入框
 */
async function runGenerateCommitMessage() {
  if (!state.repo || state.busy || state.generatingCommit) return;
  state.generatingCommit = true;
  const btn = $('gitAiGenerateBtn');
  const input = $('gitCommitMessage');
  if (btn) {
    btn.disabled = true;
    btn.classList.add('loading');
  }
  try {
    const result = await generateCommitMessage(state.repo.root, { sessionId: panelState.activeSessionId || null });
    if (!result.ok) {
      showToast(result.error || t('gitView.operationFailed', { message: '' }), 'error');
      return;
    }
    if (input) {
      input.value = result.message;
      input.dispatchEvent(new Event('input'));
      input.focus();
      // 光标移到末尾，方便用户继续编辑
      try { input.setSelectionRange(result.message.length, result.message.length); } catch { /* 兼容旧环境 */ }
    }
    if (result.truncated) {
      showToast(t('gitView.commitMsgTruncated'), 'info', 4000);
    }
  } finally {
    state.generatingCommit = false;
    if (btn) {
      btn.classList.remove('loading');
      btn.disabled = false;
    }
  }
}

/**
 * 刷新 AI 菜单里的「当前生效来源」标签（项目 / 全局），异步执行不阻塞菜单展开
 */
async function refreshAiPromptSourceTag() {
  const tag = document.querySelector('#gitAiMenu [data-prompt-source-tag]');
  if (!tag) return;
  try {
    const resolved = await resolveCommitPromptTemplate(getLanguage(), panelState.activeSessionId || null);
    tag.dataset.source = resolved.source;
    tag.textContent = resolved.source === 'project'
      ? t('gitView.commitPromptScopeProject')
      : t('gitView.commitPromptScopeGlobal');
  } catch {
    tag.textContent = '';
  }
}

function openAiMenu() {
  const menu = $('gitAiMenu');
  const btn = $('gitAiMenuBtn');
  if (!menu || !btn) return;
  state.aiMenuOpen = true;
  menu.style.display = '';
  btn.classList.add('open');
  btn.setAttribute('aria-expanded', 'true');
  refreshAiPromptSourceTag();
}

function closeAiMenu() {
  if (!state.aiMenuOpen) return;
  state.aiMenuOpen = false;
  const menu = $('gitAiMenu');
  const btn = $('gitAiMenuBtn');
  if (menu) menu.style.display = 'none';
  if (btn) {
    btn.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
  }
}

function toggleAiMenu() {
  if (state.aiMenuOpen) closeAiMenu();
  else openAiMenu();
}

/**
 * 提交信息生成规则弹窗，两个作用域：
 * - 全局：插件端保存，按当前界面语言编辑，另一种语言的模板原样保留
 * - 项目：<workdir>/.ai-helper/commit-message.md，单文件单语言，存在即整份生效
 * diff 由代码拼接，不暴露给用户。
 */
async function showCommitPromptDialog() {
  const sessionId = panelState.activeSessionId || null;
  const lang = normalizePromptLang(getLanguage());
  // 等两个来源都读完再渲染，避免弹窗出现后文案跳变
  const [globalTemplates, project] = await Promise.all([
    readCommitPromptTemplates(),
    readProjectCommitPrompt(sessionId),
  ]);
  const projectAvailable = !!sessionId && project.available;
  const drafts = {
    global: globalTemplates[lang],
    project: project.content || globalTemplates[lang],
  };
  let projectExists = project.exists;
  // 默认停在「当前生效」的作用域上，打开就明确看到用的是哪一层
  let scope = projectExists ? 'project' : 'global';

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay show';
  overlay.innerHTML = `
    <div class="modal-container git-commit-prompt-dialog">
      <div class="modal-title">${escapeHtml(t('gitView.commitPromptTitle'))}</div>
      <div class="git-commit-prompt-status">
        <span class="git-commit-prompt-status-dot"></span>
        <span class="git-commit-prompt-status-text"></span>
      </div>
      <div class="git-commit-prompt-switch" role="tablist">
        <button class="git-commit-prompt-tab" type="button" role="tab" data-prompt-scope="global">${escapeHtml(t('gitView.commitPromptScopeGlobal'))}</button>
        <button class="git-commit-prompt-tab" type="button" role="tab" data-prompt-scope="project"${projectAvailable ? '' : ' disabled title="' + escapeHtml(t('gitView.commitPromptProjectUnavailable')) + '"'}>${escapeHtml(t('gitView.commitPromptScopeProject'))}</button>
      </div>
      <div class="git-commit-prompt-body">
        <div class="git-commit-prompt-hint"></div>
        <textarea class="git-commit-prompt-textarea" spellcheck="false" placeholder="${escapeHtml(t('gitView.commitPromptPlaceholder'))}"></textarea>
      </div>
      <div class="git-commit-prompt-actions">
        <button class="git-commit-prompt-reset" type="button"></button>
        <button class="modal-btn-cancel" type="button">${escapeHtml(t('gitView.cancel'))}</button>
        <button class="modal-btn-confirm" type="button">${escapeHtml(t('gitView.commitPromptSave'))}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  const textarea = overlay.querySelector('.git-commit-prompt-textarea');
  const hintEl = overlay.querySelector('.git-commit-prompt-hint');
  const resetBtn = overlay.querySelector('.git-commit-prompt-reset');
  const saveBtn = overlay.querySelector('.modal-btn-confirm');
  const statusEl = overlay.querySelector('.git-commit-prompt-status');
  const statusTextEl = overlay.querySelector('.git-commit-prompt-status-text');
  const tabs = Array.from(overlay.querySelectorAll('[data-prompt-scope]'));
  const close = () => overlay.remove();
  attachDialogClose(overlay, close);

  // 生效来源只看持久化状态：项目文件存在即项目规则，否则全局
  const renderStatus = () => {
    const source = projectExists ? 'project' : 'global';
    statusEl.dataset.source = source;
    statusTextEl.textContent = source === 'project'
      ? t('gitView.commitPromptActiveProject')
      : t('gitView.commitPromptActiveGlobal');
  };

  const render = () => {
    tabs.forEach((tab) => {
      const active = tab.dataset.promptScope === scope;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    textarea.value = drafts[scope];
    if (scope === 'global') {
      hintEl.textContent = t('gitView.commitPromptHint');
      resetBtn.textContent = t('gitView.commitPromptDefault');
      resetBtn.disabled = false;
    } else {
      hintEl.textContent = projectExists
        ? t('gitView.commitPromptProjectHint')
        : t('gitView.commitPromptProjectInherit');
      resetBtn.textContent = t('gitView.commitPromptFollowGlobal');
      // 没有项目规则时本身就是跟随全局，无需该操作
      resetBtn.disabled = !projectExists;
    }
    saveBtn.disabled = !textarea.value.trim();
    renderStatus();
    textarea.scrollTop = 0;
  };

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      if (tab.disabled) return;
      drafts[scope] = textarea.value;
      scope = tab.dataset.promptScope;
      render();
      textarea.focus();
    });
  });
  textarea.addEventListener('input', () => {
    drafts[scope] = textarea.value;
    saveBtn.disabled = !textarea.value.trim();
  });

  // 「恢复默认 / 跟随全局」立即生效，不再依赖点保存
  resetBtn.addEventListener('click', async () => {
    resetBtn.disabled = true;
    try {
      if (scope === 'global') {
        const value = getDefaultCommitPromptTemplate(lang);
        await saveCommitPromptTemplates({ ...globalTemplates, [lang]: value });
        globalTemplates[lang] = value;
        drafts.global = value;
        textarea.value = value;
        saveBtn.disabled = false;
        showToast(t('gitView.commitPromptResetDone'), 'success');
      } else {
        await clearProjectCommitPrompt(sessionId);
        projectExists = false;
        drafts.project = globalTemplates[lang];
        textarea.value = drafts.project;
        saveBtn.disabled = false;
        showToast(t('gitView.commitPromptFollowGlobalDone'), 'success');
        refreshAiPromptSourceTag();
      }
      render();
      textarea.focus();
    } catch (err) {
      showToast(t('gitView.commitPromptSaveFailed', { detail: String(err?.message || err) }), 'error');
    } finally {
      resetBtn.disabled = scope === 'project' && !projectExists;
    }
  });

  overlay.querySelector('.modal-btn-cancel').addEventListener('click', close);
  saveBtn.addEventListener('click', async () => {
    drafts[scope] = textarea.value;
    const value = textarea.value.trim();
    if (!value) {
      showToast(t('gitView.commitPromptEmpty'), 'error');
      return;
    }
    if (scope === 'project' && !projectAvailable) return;
    saveBtn.disabled = true;
    try {
      if (scope === 'global') {
        // 只覆盖当前语言，另一种语言保持原有模板
        await saveCommitPromptTemplates({ ...globalTemplates, [lang]: value });
        globalTemplates[lang] = value;
        showToast(t('gitView.commitPromptSaved'), 'success');
      } else {
        await saveProjectCommitPrompt(value, sessionId);
        projectExists = true;
        showToast(t('gitView.commitPromptProjectSaved'), 'success');
        refreshAiPromptSourceTag();
      }
      // 保存后窗口保持打开：状态行、提示与按钮就地刷新，由用户自己关闭
      render();
    } catch (err) {
      showToast(t('gitView.commitPromptSaveFailed', { detail: String(err?.message || err) }), 'error');
      saveBtn.disabled = false;
    }
  });
  // 不响应遮罩点击关闭：模板可能已编辑但未保存，误触关闭会丢失内容
  overlay.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') close();
  });
  render();
  textarea.focus();
  // 光标落到末尾，方便接着补充规则
  try { textarea.setSelectionRange(textarea.value.length, textarea.value.length); } catch { /* 兼容旧环境 */ }
}

function findChange(path, group) {
  const { staged, unstaged } = changeGroups();
  const list = group === 'staged' ? staged : unstaged;
  return list.find(change => change.path === path) || null;
}

/**
 * 视口/面板过窄时，收紧仓库下拉的最大宽度：
 * 右侧既不能超出面板（.workspace-panel overflow:hidden 会裁切），
 * 也要避开固定在视口右侧的入口轨道（side-rail，宽 28px + 留白）。
 * 打开时测量一次；缩放时由 resize 监听重新夹紧。
 */
function clampRepoMenuWidth() {
  const menu = $('gitRepoMenu');
  if (!menu) return;
  menu.style.maxWidth = '';
  const rect = menu.getBoundingClientRect();
  if (!rect.width) return;
  const panel = $('workspacePanel');
  const panelRight = panel ? panel.getBoundingClientRect().right : window.innerWidth;
  const railReserve = 32; // side-rail 28px + 4px 间隙
  const rightLimit = Math.min(panelRight, window.innerWidth - railReserve);
  const available = rightLimit - rect.left - 4;
  if (available > 0) {
    menu.style.maxWidth = `${Math.floor(available)}px`;
  }
}

function closeRepoMenu() {
  state.reposOpen = false;
  state.repoQuery = '';
  const menu = $('gitRepoMenu');
  if (menu) {
    menu.style.display = 'none';
    menu.style.maxWidth = '';
  }
  const search = $('gitRepoSearch');
  if (search) search.value = '';
  toggleSearchClear(search);
}

function renderRepoMenu() {
  const menu = $('gitRepoMenu');
  if (!menu) return;
  const keyword = String(state.repoQuery || '').trim().toLowerCase();
  const filtered = keyword
    ? state.repos.filter((repo) => `${repo.name} ${repo.root}`.toLowerCase().includes(keyword))
    : state.repos;

  // 仓库较少时不展示搜索框，直接点选即可
  const searchWrap = $('gitRepoSearchWrap');
  if (searchWrap) {
    searchWrap.style.display = state.repos.length > REPO_SEARCH_THRESHOLD ? '' : 'none';
  }

  const rowsHtml = filtered.map((repo) => {
    const isCurrent = !!state.repo && repo.root === state.repo.root;
    return `
      <button class="git-repo-item${isCurrent ? ' current' : ''}" data-repo="${escapeHtml(repo.root)}" title="${escapeHtml(repo.root)}">
        <span class="git-repo-item-icon" aria-hidden="true">
          <svg viewBox="0 0 16 16" fill="currentColor" width="12" height="12">
            <path d="M2 2.5A2.5 2.5 0 0 1 4.5 0h8.75a.75.75 0 0 1 .75.75v12.5a.75.75 0 0 1-.75.75h-2.5a.75.75 0 0 1 0-1.5h1.75v-2h-8a1 1 0 0 0-.714 1.7.75.75 0 1 1-1.072 1.05A2.495 2.495 0 0 1 2 11.5Zm10.5-1h-8a1 1 0 0 0-1 1v6.708A2.486 2.486 0 0 1 4.5 9h8ZM5 12.25a.25.25 0 0 1 .25-.25h3.5a.25.25 0 0 1 .25.25v3.25a.25.25 0 0 1-.4.2l-1.45-1.087a.249.249 0 0 0-.3 0L5.4 15.7a.25.25 0 0 1-.4-.2Z"/>
          </svg>
        </span>
        <span class="git-repo-item-name">${escapeHtml(repo.name)}</span>
        ${isCurrent ? '<span class="git-repo-item-check">✓</span>' : ''}
      </button>`;
  }).join('');
  const body = keyword && filtered.length === 0
    ? `<div class="git-repo-empty">${escapeHtml(t('gitView.repoNoMatch'))}</div>`
    : rowsHtml;

  // 优先写入独立列表容器（搜索框保持静态，避免输入时失焦）；
  // 容器不存在时退化为直接写入菜单，兼容旧结构。
  const list = $('gitRepoList');
  if (list) list.innerHTML = body;
  else menu.innerHTML = body;
}

function toggleRepoMenu() {
  if (state.busy || state.repos.length === 0) return;
  if (state.reposOpen) {
    closeRepoMenu();
    return;
  }
  closeBranchMenu();
  state.repoQuery = '';
  const search = $('gitRepoSearch');
  if (search) search.value = '';
  renderRepoMenu();
  const menu = $('gitRepoMenu');
  if (!menu) return;
  menu.style.display = '';
  state.reposOpen = true;
  // 窄视图下收紧宽度，避免右侧被面板裁切或被入口轨道遮挡
  clampRepoMenuWidth();
  // 仓库较多时打开即聚焦搜索框，方便快速过滤
  if (state.repos.length > REPO_SEARCH_THRESHOLD) {
    setTimeout(() => {
      if (state.reposOpen && search) search.focus();
    }, 0);
  }
}

function selectRepo(repoRoot) {
  closeRepoMenu();
  if (!repoRoot || (state.repo && repoRoot === state.repo.root)) return;
  rememberRepo(panelState.activeSessionId, repoRoot);
  state.repoRoot = repoRoot;
  state.historyLoaded = false;
  // 让在途的历史请求失效，并解除 loading 锁，避免新仓库被旧请求挡住
  state.historyRequestId += 1;
  state.branchTabRequestId += 1;
  state.branchTabSelection = [];
  state.branchTabSelectionAnchor = '';
  state.branchTabQuery = '';
  state.loadingHistory = false;
  state.history = [];
  state.historyGraph = false;
  state.collapsedDirs = {};
  clearHistorySearch();
  closeBranchMenu();
  loadGitStatus();
}

function closeBranchMenu() {
  state.branchesOpen = false;
  state.branchQuery = '';
  const menu = $('gitBranchMenu');
  if (menu) menu.style.display = 'none';
  const search = $('gitBranchSearch');
  if (search) search.value = '';
  toggleSearchClear(search);
}

const BRANCH_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="12" height="12"><line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg>`;

/**
 * 「管理分支」按钮右侧的分支总数徽标（本地 + 远程）
 */
function updateBranchManageCount() {
  const el = $('gitBranchManageCount');
  if (!el) return;
  const total = (state.branches?.length || 0) + (state.branchesRemotes?.length || 0);
  el.textContent = total ? String(total) : '';
  el.style.display = total ? '' : 'none';
}

function renderBranchMenu() {
  const list = $('gitBranchList');
  if (!list) return;
  const keyword = String(state.branchQuery || '').trim().toLowerCase();
  const branches = keyword
    ? state.branches.filter((branch) => `${branch.name} ${branch.upstream || ''}`.toLowerCase().includes(keyword))
    : state.branches;
  const remotes = keyword
    ? state.branchesRemotes.filter((item) => item.name.toLowerCase().includes(keyword))
    : state.branchesRemotes;

  if (branches.length === 0 && remotes.length === 0) {
    const message = state.branches.length === 0 && state.branchesRemotes.length === 0
      ? t('gitView.branchMenuEmpty')
      : t('gitView.branchNoMatch');
    list.innerHTML = `<div class="git-branch-empty">${escapeHtml(message)}</div>`;
    updateBranchManageCount();
    return;
  }

  const renderRow = (item, isRemote) => {
    const isCurrent = !isRemote && !state.branchDetached && item.name === state.branchCurrent;
    const badge = isRemote ? t('gitView.remoteBadge') : (item.upstream || t('gitView.branchBadge'));
    const meta = [item.author, item.sha, item.subject]
      .filter(Boolean)
      .map(entry => escapeHtml(entry))
      .join(' · ');
    const time = formatCommitTime(item.updatedAt);
    const dataAttr = isRemote
      ? `data-remote-ref="${escapeHtml(item.name)}"`
      : `data-branch="${escapeHtml(item.name)}"`;
    return `
      <button class="git-branch-item${isCurrent ? ' current' : ''}${isRemote ? ' remote' : ''}" ${dataAttr} title="${escapeHtml(item.name)}">
        <span class="git-branch-item-icon">${BRANCH_ICON}</span>
        <span class="git-branch-item-main">
          <span class="git-branch-item-top">
            <span class="git-branch-item-name">${escapeHtml(item.name)}</span>
            ${time ? `<span class="git-branch-item-time">${escapeHtml(time)}</span>` : ''}
            <span class="git-branch-item-badge">${escapeHtml(badge)}</span>
          </span>
          ${meta ? `<span class="git-branch-item-sub">${meta}</span>` : ''}
        </span>
        <span class="git-branch-item-check">${isCurrent ? '✓' : ''}</span>
      </button>`;
  };

  const showLocalHeader = branches.length > 0;
  const section = (label, count) => `<div class="git-branch-section"><span>${escapeHtml(label)}</span><span class="git-branch-section-count">${count}</span></div>`;
  list.innerHTML = [
    showLocalHeader ? section(t('gitView.localBranches'), branches.length) : '',
    branches.map(item => renderRow(item, false)).join(''),
    remotes.length ? section(t('gitView.remoteBranches'), remotes.length) : '',
    remotes.map(item => renderRow(item, true)).join(''),
  ].join('');

  // 「管理分支」右侧的总数徽标：本地 + 远程
  updateBranchManageCount();
}

async function toggleBranchMenu() {
  if (state.branchesOpen) {
    closeBranchMenu();
    return;
  }
  if (!state.repo || state.busy) return;
  closeRepoMenu();
  const menu = $('gitBranchMenu');
  if (!menu) return;
  const search = $('gitBranchSearch');
  state.branchQuery = '';
  if (search) search.value = '';
  toggleSearchClear(search);
  const list = $('gitBranchList');
  if (list) list.innerHTML = `<div class="git-branch-empty">${escapeHtml(t('gitView.loading'))}</div>`;
  menu.style.display = '';
  state.branchesOpen = true;
  setTimeout(() => {
    if (state.branchesOpen && search) search.focus();
  }, 0);

  const result = await gitBranches(state.repo.root);
  if (!result.success) {
    closeBranchMenu();
    showToast(result.error || t('gitView.branchLoadFailed'), 'error');
    return;
  }
  state.branches = Array.isArray(result.branches) ? result.branches : [];
  state.branchesRemotes = Array.isArray(result.remotes) ? result.remotes : [];
  state.branchCurrent = result.current || '';
  state.branchDetached = !!result.detached;
  renderBranchMenu();
}

function branchTabItems() {
  return [
    ...state.branches.map(item => ({ ...item, kind: 'local' })),
    ...state.branchesRemotes.map(item => ({ ...item, kind: 'remote' })),
  ];
}

function branchTabKey(item) {
  return `${item.kind}:${item.name}`;
}

function branchTabVisibleItems() {
  const keyword = String(state.branchTabQuery || '').trim().toLowerCase();
  const items = branchTabItems();
  if (!keyword) return items;
  return items.filter(item => `${item.name} ${item.subject || ''} ${item.upstream || ''}`.toLowerCase().includes(keyword));
}

function branchTabSelectedItems() {
  const byKey = new Map(branchTabItems().map(item => [branchTabKey(item), item]));
  return state.branchTabSelection.map(key => byKey.get(key)).filter(Boolean);
}

function branchTabDeletionCandidates() {
  const selected = branchTabSelectedItems();
  if (selected.some(item => item.kind !== 'local')) return [];
  const current = state.branchCurrent || (state.repo && state.repo.branch) || '';
  return selected.filter(item => item.name !== current).map(item => item.name);
}

async function loadBranchTab(options = {}) {
  if (!state.repo || state.view !== 'branches') return;
  if (state.branchTabLoading && !options.force) return;
  const root = state.repo.root;
  const requestId = ++state.branchTabRequestId;
  state.branchTabLoading = true;
  if (!options.silent) renderLoading(t('gitView.loading'));
  try {
    const result = await gitBranches(root);
    if (requestId !== state.branchTabRequestId || state.view !== 'branches'
      || !state.repo || state.repo.root !== root || !isGitMode()) return;
    if (!result || !result.success) {
      renderEmpty((result && result.error) || t('gitView.branchLoadFailed'));
      return;
    }
    state.branches = Array.isArray(result.branches) ? result.branches : [];
    state.branchesRemotes = Array.isArray(result.remotes) ? result.remotes : [];
    state.branchCurrent = result.current || '';
    state.branchDetached = !!result.detached;
    const validKeys = new Set(branchTabItems().map(branchTabKey));
    state.branchTabSelection = state.branchTabSelection.filter(key => validKeys.has(key));
    if (!validKeys.has(state.branchTabSelectionAnchor)) state.branchTabSelectionAnchor = '';
    renderBranchTab();
  } finally {
    if (requestId === state.branchTabRequestId) state.branchTabLoading = false;
  }
}

function renderBranchTab() {
  if (!isGitMode() || !state.repo || state.view !== 'branches') return;
  const content = $('workspacePanelContent');
  if (!content) return;
  const query = state.branchTabQuery || '';
  content.innerHTML = `
    <div class="git-branch-tab">
      <div class="git-branch-tab-header">
        <div class="git-branch-tab-toolbar">
          <div class="git-search-field git-branch-tab-search">
            <span class="git-branch-tab-search-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>
            </span>
            <input id="gitBranchTabSearch" type="text" value="${escapeHtml(query)}" autocomplete="off"
              placeholder="${escapeHtml(t('gitView.branchSearchPlaceholder'))}" aria-label="${escapeHtml(t('gitView.branchSearchPlaceholder'))}" />
            <span class="git-branch-tab-count" data-branch-tab-count></span>
            <button class="git-search-clear" type="button" data-search-clear data-branch-tab-search-clear
              title="${escapeHtml(t('gitView.clearSearchInput'))}" aria-label="${escapeHtml(t('gitView.clearSearchInput'))}" style="display:${query ? '' : 'none'};">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
            </button>
          </div>
          <button class="git-branch-tab-tool" type="button" data-branch-tab-create title="${escapeHtml(t('gitView.createBranch'))}" aria-label="${escapeHtml(t('gitView.createBranch'))}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
          </button>
          <button class="git-branch-tab-tool" type="button" data-branch-tab-refresh title="${escapeHtml(t('gitView.branchTabRefresh'))}" aria-label="${escapeHtml(t('gitView.branchTabRefresh'))}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 0 0-14.9-4M4 4v5h5M4 13a8 8 0 0 0 14.9 4M20 20v-5h-5"/></svg>
          </button>
        </div>
        <div class="git-branch-tab-selection-bar" style="display:none;"></div>
      </div>
      <div class="git-branch-tab-list"></div>
    </div>`;
  renderBranchTabList();
}

function renderBranchTabRow(item) {
  const key = branchTabKey(item);
  const selected = state.branchTabSelection.includes(key);
  const isCurrent = item.kind === 'local' && item.name === (state.branchCurrent || (state.repo && state.repo.branch));
  const meta = [item.sha, item.author, formatCommitTime(item.updatedAt)].filter(Boolean).join(' · ');
  return `
    <div class="git-branch-tab-row${selected ? ' selected' : ''}${isCurrent ? ' current' : ''}"
      data-branch-tab-key="${escapeHtml(key)}" data-branch-tab-ref="${escapeHtml(item.name)}" data-branch-tab-kind="${item.kind}"
      data-selected="${selected ? '1' : '0'}" aria-selected="${selected ? 'true' : 'false'}">
      <div class="git-branch-tab-info">
        <div class="git-branch-tab-name-row">
          <span class="git-branch-tab-icon">${BRANCH_ICON}</span>
          <span class="git-branch-tab-name" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</span>
          ${isCurrent ? `<span class="git-branch-manage-current">${escapeHtml(t('gitView.branchCurrentBadge'))}</span>` : ''}
          ${item.kind === 'remote' ? `<span class="git-branch-tab-remote-badge">${escapeHtml(t('gitView.remoteBadge'))}</span>` : ''}
        </div>
        ${item.upstream ? `<div class="git-branch-tab-sub">↗ ${escapeHtml(item.upstream)}</div>` : ''}
        ${item.subject ? `<div class="git-branch-tab-sub" title="${escapeHtml(item.subject)}">${escapeHtml(item.subject)}</div>` : ''}
        ${meta ? `<div class="git-branch-tab-meta">${escapeHtml(meta)}</div>` : ''}
      </div>
      <button class="git-branch-manage-more" type="button" data-branch-tab-more title="${escapeHtml(t('gitView.branchMoreActions'))}" aria-label="${escapeHtml(t('gitView.branchMoreActions'))}">⋯</button>
    </div>`;
}

function renderBranchTabList() {
  const content = $('workspacePanelContent');
  const list = content && content.querySelector('.git-branch-tab-list');
  if (!list) return;
  const visible = branchTabVisibleItems();
  const local = visible.filter(item => item.kind === 'local');
  const remote = visible.filter(item => item.kind === 'remote');
  const empty = `<div class="git-branch-empty">${escapeHtml(t('gitView.branchNoMatch'))}</div>`;
  const section = (kind, title, items, count) => `
    <section class="git-branch-tab-section" data-branch-tab-section="${kind}">
      <div class="git-branch-section-title">${escapeHtml(title)}<span>${count}</span></div>
      ${items.length ? items.map(renderBranchTabRow).join('') : empty}
    </section>`;
  list.innerHTML = [
    section('local', t('gitView.localBranches'), local, local.length),
    state.branchesRemotes.length ? section('remote', t('gitView.remoteBranchesTitle'), remote, remote.length) : '',
  ].join('');
  const count = content.querySelector('[data-branch-tab-count]');
  if (count) {
    const total = state.branches.length + state.branchesRemotes.length;
    count.textContent = state.branchTabQuery ? `${visible.length}/${total}` : String(total);
    count.title = t('gitView.branchCountTitle', { local: state.branches.length, remote: state.branchesRemotes.length });
  }
  updateBranchTabSelection();
}

function updateBranchTabSelection() {
  const content = $('workspacePanelContent');
  if (!content) return;
  content.querySelectorAll('.git-branch-tab-row').forEach((row) => {
    const selected = state.branchTabSelection.includes(row.dataset.branchTabKey);
    row.classList.toggle('selected', selected);
    row.dataset.selected = selected ? '1' : '0';
    row.setAttribute('aria-selected', String(selected));
  });
  const bar = content.querySelector('.git-branch-tab-selection-bar');
  if (!bar) return;
  const selected = branchTabSelectedItems();
  if (selected.length < 2) {
    bar.style.display = 'none';
    bar.innerHTML = '';
    return;
  }
  const deletable = branchTabDeletionCandidates();
  bar.style.display = '';
  bar.innerHTML = `
    <span class="git-branch-tab-selection-count">${escapeHtml(t('gitView.branchTabSelectedCount', { count: selected.length }))}</span>
    ${selected.length === 2 ? `<span class="git-branch-tab-direction">${escapeHtml(selected[0].name)} → ${escapeHtml(selected[1].name)}</span>` : ''}
    ${selected.length === 2 ? `<button type="button" data-branch-tab-swap>${escapeHtml(t('gitView.branchTabSwap'))}</button>` : ''}
    ${selected.length === 2 ? `<button type="button" data-branch-tab-compare>${escapeHtml(t('gitView.branchTabCompareSelected'))}</button>` : ''}
    ${deletable.length && selected.length > 1 ? `<button type="button" class="danger" data-branch-tab-batch-delete>${escapeHtml(t('gitView.branchTabDeleteSelected', { count: deletable.length }))}</button>` : ''}
    <button type="button" data-branch-tab-clear>${escapeHtml(t('gitView.branchTabClearSelection'))}</button>`;
}

function handleBranchTabSelectionClick(event, row) {
  const key = row.dataset.branchTabKey;
  const order = branchTabVisibleItems().map(branchTabKey);
  const index = order.indexOf(key);
  if (index < 0) return;
  if (event.shiftKey && state.branchTabSelectionAnchor) {
    const anchorIndex = order.indexOf(state.branchTabSelectionAnchor);
    if (anchorIndex >= 0) {
      state.branchTabSelection = order.slice(Math.min(anchorIndex, index), Math.max(anchorIndex, index) + 1);
      updateBranchTabSelection();
      return;
    }
  }
  const toggle = event.ctrlKey || event.metaKey;
  if (toggle) {
    if (state.branchTabSelection.includes(key)) state.branchTabSelection = state.branchTabSelection.filter(item => item !== key);
    else state.branchTabSelection.push(key);
  } else {
    state.branchTabSelection = [key];
  }
  state.branchTabSelectionAnchor = key;
  updateBranchTabSelection();
}

function clearBranchTabSearch() {
  const input = $('gitBranchTabSearch');
  if (input) {
    input.value = '';
    toggleSearchClear(input);
  }
  state.branchTabQuery = '';
  renderBranchTabList();
  if (input) input.focus();
}

function compareBranchTabSelection() {
  const selected = branchTabSelectedItems();
  if (selected.length !== 2) return;
  showCompareDiffDialog(selected[0].name, selected[1].name, selected[0].name, selected[1].name, { directional: true });
}

function confirmDeleteSelectedBranches() {
  const branches = branchTabDeletionCandidates();
  if (!branches.length || !state.repo || state.busy) return;
  confirmModal({
    title: t('gitView.branchTabDeleteSelectedTitle'),
    message: t('gitView.branchTabDeleteSelectedConfirm', { count: branches.length, branches: branches.join('\n') }),
    confirmText: t('gitView.branchActionDelete'),
    danger: true,
    onConfirm: () => runDeleteBranches(branches),
  });
}

async function runDeleteBranches(branches) {
  if (!state.repo || state.busy || !branches.length) return;
  const root = state.repo.root;
  let succeeded = 0;
  let failed = 0;
  setBusy(true);
  try {
    for (const branch of branches) {
      try {
        const result = await gitDeleteBranch(root, branch, false);
        if (result && result.success) succeeded += 1;
        else failed += 1;
      } catch {
        failed += 1;
      }
    }
    showToast(t('gitView.branchTabDeleteResult', { success: succeeded, failed }), failed ? 'info' : 'success');
    state.historyBranchesRepo = '';
    await loadGitStatus({ silent: true });
    refreshBranchManageDialog();
  } finally {
    setBusy(false);
  }
}

async function runBranchTabAction(action) {
  const selected = branchTabSelectedItems();
  if (action === 'compare') {
    compareBranchTabSelection();
    return;
  }
  if (action === 'delete-selected') {
    confirmDeleteSelectedBranches();
    return;
  }
  if (selected.length !== 1) return;
  const item = selected[0];
  const current = state.branchCurrent || (state.repo && state.repo.branch) || 'HEAD';
  if (action === 'checkout') requestCheckout(item.name);
  else if (action === 'create-from') promptCreateBranch(item);
  else if (action === 'checkout-remote') requestCheckoutRemote(item.name);
  else if (action === 'merge') showMergeDialog(item.name, current);
  else if (action === 'compare-current') showCompareDiffDialog(item.name, current, item.name, current);
  else if (action === 'upstream') showUpstreamDialog(item.name, item.upstream || '', state.branchesRemotes);
  else if (action === 'rename') {
    const newName = await showInputDialog(t('gitView.renameBranchTitle'), item.name, t('gitView.renameBranchPlaceholder'));
    if (newName && newName !== item.name) await runRenameBranch(item.name, newName);
  } else if (action === 'delete') confirmDeleteBranch(item.name);
  else if (action === 'delete-remote') {
    confirmModal({
      title: t('gitView.remoteBranchDeleteTitle'),
      message: t('gitView.remoteBranchDeleteConfirm', { branch: item.name }),
      confirmText: t('gitView.remoteBranchDelete'),
      danger: true,
      onConfirm: () => runDeleteRemoteBranch(item.name),
    });
  }
}

function openBranchTabMenu(event, key) {
  if (!state.repo) return;
  event.preventDefault();
  event.stopPropagation();
  if (!state.branchTabSelection.includes(key)) {
    state.branchTabSelection = [key];
    state.branchTabSelectionAnchor = key;
    updateBranchTabSelection();
  }
  closeContextMenu();
  const selected = branchTabSelectedItems();
  const items = [];
  if (selected.length === 2) items.push({ action: 'compare', label: t('gitView.branchTabCompareSelected') });
  if (selected.length === 1) {
    const item = selected[0];
    items.push({ action: 'create-from', label: t('gitView.createBranchFromAction') });
    const isCurrent = item.kind === 'local' && item.name === (state.branchCurrent || (state.repo && state.repo.branch));
    if (item.kind === 'remote') {
      items.push(
        { action: 'checkout-remote', label: t('gitView.branchActionCheckout') },
        { action: 'merge', label: t('gitView.branchActionMerge') },
        { action: 'compare-current', label: t('gitView.compareWithHead') },
        { action: 'delete-remote', label: t('gitView.remoteBranchDelete'), danger: true },
      );
    } else {
      if (!isCurrent) {
        items.push(
          { action: 'checkout', label: t('gitView.branchActionCheckout') },
          { action: 'merge', label: t('gitView.branchActionMerge') },
          { action: 'compare-current', label: t('gitView.compareWithHead') },
        );
      }
      items.push({ action: 'upstream', label: t('gitView.branchUpstream') }, { action: 'rename', label: t('gitView.branchActionRename') });
      if (!isCurrent) items.push({ action: 'delete', label: t('gitView.branchActionDelete'), danger: true });
    }
  } else {
    const deletable = branchTabDeletionCandidates();
    if (deletable.length) items.push({ action: 'delete-selected', label: t('gitView.branchTabDeleteSelected', { count: deletable.length }), danger: true });
  }
  if (!items.length) return;
  const menu = document.createElement('div');
  menu.className = 'git-context-menu';
  menu.innerHTML = items.map(item => `<button class="git-context-item${item.danger ? ' danger' : ''}" type="button" data-branch-tab-action="${item.action}">${escapeHtml(item.label)}</button>`).join('');
  placeContextMenu(menu, event);
  menu.addEventListener('click', (clickEvent) => {
    const btn = clickEvent.target.closest('[data-branch-tab-action]');
    if (!btn) return;
    const action = btn.dataset.branchTabAction;
    closeContextMenu();
    runBranchTabAction(action);
  });
}

function handleBranchTabClick(event) {
  if (event.target.closest('[data-branch-tab-search-clear]')) {
    clearBranchTabSearch();
    return true;
  }
  if (event.target.closest('[data-branch-tab-create]')) {
    const selected = branchTabSelectedItems();
    promptCreateBranch(selected.length === 1 ? selected[0] : null);
    return true;
  }
  if (event.target.closest('[data-branch-tab-refresh]')) {
    loadBranchTab({ force: true });
    return true;
  }
  if (event.target.closest('[data-branch-tab-compare]')) {
    compareBranchTabSelection();
    return true;
  }
  if (event.target.closest('[data-branch-tab-swap]')) {
    state.branchTabSelection.reverse();
    updateBranchTabSelection();
    return true;
  }
  if (event.target.closest('[data-branch-tab-batch-delete]')) {
    confirmDeleteSelectedBranches();
    return true;
  }
  if (event.target.closest('[data-branch-tab-clear]')) {
    state.branchTabSelection = [];
    state.branchTabSelectionAnchor = '';
    updateBranchTabSelection();
    return true;
  }
  const more = event.target.closest('[data-branch-tab-more]');
  if (more) {
    const row = more.closest('.git-branch-tab-row');
    if (row) {
      state.branchTabSelection = [row.dataset.branchTabKey];
      state.branchTabSelectionAnchor = row.dataset.branchTabKey;
      updateBranchTabSelection();
      openBranchTabMenu(event, row.dataset.branchTabKey);
    }
    return true;
  }
  const row = event.target.closest('.git-branch-tab-row');
  if (row) {
    handleBranchTabSelectionClick(event, row);
    return true;
  }
  return false;
}

async function runRemoteAction(action, options = {}) {
  if (!state.repo || state.busy) return;
  setBusy(true);
  try {
    const hasOptions = Object.keys(options).length > 0;
    const result = hasOptions
      ? await gitRemote(state.repo.root, action, options)
      : await gitRemote(state.repo.root, action);
    if (!result || !result.success) {
      showToast((result && result.error) || t('gitView.remoteFailed'), 'error');
      return;
    }
    let doneKey = 'gitView.fetchDone';
    if (action === 'pull') {
      doneKey = options.strategy === 'rebase'
        ? 'gitView.pullRebaseDone'
        : (options.strategy === 'ff-only' ? 'gitView.pullFfDone' : 'gitView.pullDone');
    } else if (action === 'push') {
      doneKey = result.published ? 'gitView.publishDone' : 'gitView.pushDone';
    }
    showToast(t(doneKey), 'success');
    await loadGitStatus({ silent: true });
    if (state.view === 'history') loadHistory({ force: true });
  } finally {
    setBusy(false);
  }
}

async function requestCheckoutRemote(remoteRef) {
  if (!state.repo || state.busy || !remoteRef) return;
  closeBranchMenu();
  setBusy(true);
  try {
    const result = await gitCheckoutRemote(state.repo.root, remoteRef);
    if (!result || !result.success) {
      showToast((result && result.error) || t('gitView.checkoutFailed'), 'error');
      return;
    }
    state.historyLoaded = false;
    await loadGitStatus({ silent: true });
  } finally {
    setBusy(false);
  }
}

async function promptCreateBranch(source = null) {
  if (!state.repo || state.busy) return;
  closeBranchMenu();
  const hasSource = !!(source && source.sha);
  const name = await showInputDialog(
    hasSource ? t('gitView.createBranchFromTitle', { branch: source.name }) : t('gitView.createBranchTitle'),
    '',
    t('gitView.createBranchPlaceholder'),
  );
  if (!name) return;
  setBusy(true);
  try {
    const result = hasSource
      ? await gitCreateBranchAt(state.repo.root, source.sha, name, true)
      : await gitCreateBranch(state.repo.root, name);
    if (!result || !result.success) {
      showToast((result && result.error) || t('gitView.createBranchFailed'), 'error');
      return;
    }
    showToast(t('gitView.createBranchDone', { branch: result.branch || name }), 'success');
    state.historyLoaded = false;
    await loadGitStatus({ silent: true });
  } finally {
    setBusy(false);
  }
}

/**
 * 分支管理弹窗打开时暴露的刷新入口：子弹窗（确认框 / 输入框 / 合并 / 上游等）
 * 中的操作完成后刷新分支列表，弹窗保持打开，无需重新进入分支管理。
 */
let branchManageDialogRefresh = null;

function refreshBranchManageDialog() {
  if (!branchManageDialogRefresh) return;
  Promise.resolve(branchManageDialogRefresh()).catch(() => {});
}

async function showBranchManageDialog() {
  closeBranchMenu();
  if (!state.repo || state.busy) return;
  const root = state.repo.root;
  const result = await gitBranches(root);
  if (!result || !result.success) {
    showToast((result && result.error) || t('gitView.branchLoadFailed'), 'error');
    return;
  }
  let branches = Array.isArray(result.branches) ? result.branches : [];
  let remoteBranches = Array.isArray(result.remotes) ? result.remotes : [];
  let current = result.current || '';
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay show';
  overlay.innerHTML = `
    <div class="modal-container git-branch-manage-dialog">
      <div class="modal-title">
        <span>${escapeHtml(t('gitView.manageBranchesTitle'))}</span>
        <span class="git-branch-manage-count" data-manage-count title="${escapeHtml(t('gitView.branchCountTitle', { local: branches.length, remote: remoteBranches.length }))}">${branches.length + remoteBranches.length}</span>
      </div>
      <div class="git-branch-manage-search-wrap">
        <div class="git-search-field">
          <input class="git-branch-manage-search" type="text" autocomplete="off"
            placeholder="${escapeHtml(t('gitView.branchSearchPlaceholder'))}"
            aria-label="${escapeHtml(t('gitView.branchSearchPlaceholder'))}" />
          <button class="git-search-clear" type="button" data-search-clear title="${escapeHtml(t('gitView.clearSearchInput'))}" aria-label="${escapeHtml(t('gitView.clearSearchInput'))}" style="display:none;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
          </button>
        </div>
      </div>
      <div class="git-branch-manage-list" data-manage-list="local"></div>
      <div class="git-branch-manage-remote" data-manage-section="remote" style="display:none">
        <div class="git-branch-section-title">${escapeHtml(t('gitView.remoteBranchesTitle'))}</div>
        <div class="git-branch-manage-list" data-manage-list="remote"></div>
      </div>
      <div class="modal-actions">
        <button class="modal-btn-cancel" type="button">${escapeHtml(t('gitView.cancel'))}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  let refreshManage = null;
  const close = () => {
    if (branchManageDialogRefresh === refreshManage) branchManageDialogRefresh = null;
    closeRowMenu();
    overlay.remove();
  };
  attachDialogClose(overlay, close);

  const searchInput = overlay.querySelector('.git-branch-manage-search');
  const localListEl = overlay.querySelector('[data-manage-list="local"]');
  const remoteListEl = overlay.querySelector('[data-manage-list="remote"]');
  const remoteSection = overlay.querySelector('[data-manage-section="remote"]');
  const countEl = overlay.querySelector('[data-manage-count]');

  // 行内「⋯」下拉：合并/比较/上游/重命名/删除都收进菜单，避免每行铺满按钮
  let rowMenu = null;
  const closeRowMenu = () => {
    if (!rowMenu) return;
    rowMenu.remove();
    rowMenu = null;
  };
  const toggleRowMenu = (btn) => {
    const row = btn.closest('[data-branch]');
    const branch = row && row.dataset.branch;
    if (!branch) return;
    if (rowMenu && rowMenu.dataset.branch === branch) {
      closeRowMenu();
      return;
    }
    closeRowMenu();
    const isCurrent = branch === current;
    const items = [];
    if (!isCurrent) {
      items.push(['merge', t('gitView.branchActionMerge'), '']);
      items.push(['compare', t('gitView.compareBranch'), '']);
    }
    items.push(['upstream', t('gitView.branchUpstream'), '']);
    items.push(['rename', t('gitView.branchActionRename'), '']);
    if (!isCurrent) items.push(['delete', t('gitView.branchActionDelete'), 'danger']);

    const menu = document.createElement('div');
    menu.className = 'git-branch-more-menu';
    menu.dataset.branch = branch;
    menu.innerHTML = items.map(([action, label, cls]) => `
      <button class="git-branch-more-item${cls ? ` ${cls}` : ''}" type="button" data-manage-action="${action}" data-branch="${escapeHtml(branch)}">${escapeHtml(label)}</button>
    `).join('');
    overlay.appendChild(menu);
    rowMenu = menu;

    const overlayRect = overlay.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    let left = btnRect.right - overlayRect.left - menuRect.width;
    left = Math.max(8, Math.min(left, overlayRect.width - menuRect.width - 8));
    let top = btnRect.bottom - overlayRect.top + 4;
    if (top + menuRect.height > overlayRect.height - 8) {
      top = Math.max(8, btnRect.top - overlayRect.top - menuRect.height - 4);
    }
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  };

  overlay.querySelectorAll('.git-branch-manage-list').forEach((el) => {
    el.addEventListener('scroll', closeRowMenu);
  });

  // 按关键字过滤本地 + 远程分支；标题旁的计数在检索时显示「命中/总数」
  const renderLocalRow = (item) => {
    const isCurrent = item.name === current;
    return `
      <div class="git-branch-manage-row" data-branch="${escapeHtml(item.name)}">
        <div class="git-branch-manage-info">
          <div class="git-branch-manage-name">
            ${escapeHtml(item.name)}
            ${isCurrent ? `<span class="git-branch-manage-current">${escapeHtml(t('gitView.branchCurrentBadge'))}</span>` : ''}
          </div>
          ${item.subject ? `<div class="git-branch-manage-sub">${escapeHtml(item.subject)}</div>` : ''}
          ${item.upstream ? `<div class="git-branch-manage-sub">↗ ${escapeHtml(item.upstream)}</div>` : ''}
        </div>
        <div class="git-branch-manage-actions">
          ${isCurrent ? '' : `<button class="git-branch-manage-action" data-manage-action="checkout" type="button">${escapeHtml(t('gitView.branchActionCheckout'))}</button>`}
          <button class="git-branch-manage-more" data-manage-more type="button" title="${escapeHtml(t('gitView.branchMoreActions'))}" aria-label="${escapeHtml(t('gitView.branchMoreActions'))}">⋯</button>
        </div>
      </div>`;
  };
  const renderRemoteRow = (item) => `
    <div class="git-branch-manage-row">
      <div class="git-branch-manage-info">
        <div class="git-branch-manage-name">${escapeHtml(item.name)}</div>
        ${item.subject ? `<div class="git-branch-manage-sub">${escapeHtml(item.subject)}</div>` : ''}
      </div>
      <div class="git-branch-manage-actions">
        <button class="git-branch-manage-action" data-remote-merge="${escapeHtml(item.name)}" type="button">${escapeHtml(t('gitView.branchActionMerge'))}</button>
        <button class="git-branch-manage-action danger" data-remote-delete="${escapeHtml(item.name)}" type="button">${escapeHtml(t('gitView.remoteBranchDelete'))}</button>
      </div>
    </div>`;
  const filterByKeyword = (list, keyword) => {
    if (!keyword) return list;
    return list.filter((item) => `${item.name} ${item.subject || ''} ${item.upstream || ''}`.toLowerCase().includes(keyword));
  };
  const renderManageLists = () => {
    closeRowMenu();
    const keyword = String(searchInput.value || '').trim().toLowerCase();
    const localFiltered = filterByKeyword(branches, keyword);
    const remoteFiltered = filterByKeyword(remoteBranches, keyword);

    localListEl.innerHTML = localFiltered.length
      ? localFiltered.map(renderLocalRow).join('')
      : `<div class="git-branch-empty">${escapeHtml(branches.length === 0 ? t('gitView.branchMenuEmpty') : t('gitView.branchNoMatch'))}</div>`;

    if (remoteBranches.length > 0) {
      remoteSection.style.display = '';
      remoteListEl.innerHTML = remoteFiltered.length
        ? remoteFiltered.map(renderRemoteRow).join('')
        : `<div class="git-branch-empty">${escapeHtml(t('gitView.branchNoMatch'))}</div>`;
    } else {
      remoteSection.style.display = 'none';
    }

    if (countEl) {
      // 徽标统计本地 + 远程分支总数；检索时显示「命中/总数」
      const totalCount = branches.length + remoteBranches.length;
      const shownCount = localFiltered.length + remoteFiltered.length;
      countEl.textContent = keyword ? `${shownCount}/${totalCount}` : String(totalCount);
      countEl.title = t('gitView.branchCountTitle', { local: branches.length, remote: remoteBranches.length });
    }
  };
  renderManageLists();

  // 子弹窗中的操作（删除 / 重命名 / 合并 / 上游 / 检出等）完成后重新拉取分支，保持列表最新
  refreshManage = async () => {
    if (!overlay.isConnected) return;
    const res = await gitBranches(root);
    if (!res || !res.success) return;
    branches = Array.isArray(res.branches) ? res.branches : [];
    remoteBranches = Array.isArray(res.remotes) ? res.remotes : [];
    current = res.current || '';
    renderManageLists();
  };
  branchManageDialogRefresh = refreshManage;

  if (searchInput) {
    const syncClear = bindSearchClearEl(searchInput, () => renderManageLists());
    searchInput.addEventListener('input', renderManageLists);
    searchInput.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        closeRowMenu();
        // Esc 优先清空检索内容，已经没有内容时才关闭弹窗
        if (searchInput.value) {
          searchInput.value = '';
          syncClear();
          renderManageLists();
          return;
        }
        close();
      }
    });
    setTimeout(() => searchInput.focus(), 0);
  }

  overlay.querySelector('.modal-btn-cancel').addEventListener('click', () => {
    closeRowMenu();
    close();
  });
  overlay.addEventListener('click', async (event) => {
    if (event.target === overlay) {
      closeRowMenu();
      close();
      return;
    }
    const moreBtn = event.target.closest('[data-manage-more]');
    if (moreBtn) {
      event.stopPropagation();
      toggleRowMenu(moreBtn);
      return;
    }
    if (rowMenu && !rowMenu.contains(event.target)) closeRowMenu();
    const remoteMergeBtn = event.target.closest('[data-remote-merge]');
    if (remoteMergeBtn) {
      closeRowMenu();
      const fullName = remoteMergeBtn.dataset.remoteMerge;
      if (!fullName) return;
      const target = current || (state.repo && state.repo.branch) || '';
      showMergeDialog(fullName, target);
      return;
    }
    const remoteBtn = event.target.closest('[data-remote-delete]');
    if (remoteBtn) {
      closeRowMenu();
      const fullName = remoteBtn.dataset.remoteDelete;
      if (!fullName) return;
      confirmModal({
        title: t('gitView.remoteBranchDeleteTitle'),
        message: t('gitView.remoteBranchDeleteConfirm', { branch: fullName }),
        confirmText: t('gitView.remoteBranchDelete'),
        danger: true,
        onConfirm: () => runDeleteRemoteBranch(fullName),
      });
      return;
    }
    const btn = event.target.closest('[data-manage-action]');
    if (!btn) return;
    const row = btn.closest('[data-branch]');
    const branch = (row && row.dataset.branch) || btn.dataset.branch;
    if (!branch) return;
    const action = btn.dataset.manageAction;
    closeRowMenu();

    if (action === 'checkout') {
      requestCheckout(branch);
      return;
    }
    if (action === 'merge') {
      const target = current || (state.repo && state.repo.branch) || '';
      showMergeDialog(branch, target);
      return;
    }
    if (action === 'compare') {
      const target = current || (state.repo && state.repo.branch) || 'HEAD';
      showCompareDiffDialog(branch, target, branch, target);
      return;
    }
    if (action === 'upstream') {
      const branchInfo = branches.find(item => item.name === branch);
      showUpstreamDialog(branch, (branchInfo && branchInfo.upstream) || '', remoteBranches);
      return;
    }
    if (action === 'rename') {
      const newName = await showInputDialog(
        t('gitView.renameBranchTitle'),
        branch,
        t('gitView.renameBranchPlaceholder'),
      );
      if (!newName || newName === branch) return;
      await runRenameBranch(branch, newName);
      return;
    }
    if (action === 'delete') {
      confirmDeleteBranch(branch);
    }
  });
}

function confirmDeleteBranch(branch) {
  if (!state.repo || state.busy) return;
  confirmModal({
    title: t('gitView.deleteBranchTitle'),
    message: t('gitView.deleteBranchConfirm', { branch }),
    confirmText: t('gitView.branchActionDelete'),
    danger: true,
    onConfirm: () => runDeleteBranch(branch, false),
  });
}

async function runDeleteBranch(branch, force) {
  if (!state.repo || state.busy) return;
  setBusy(true);
  try {
    const result = await gitDeleteBranch(state.repo.root, branch, force);
    if (!result || !result.success) {
      if (!force && result && result.code === 'not_merged') {
        confirmModal({
          title: t('gitView.forceDeleteTitle'),
          message: t('gitView.forceDeleteMessage', { branch }),
          confirmText: t('gitView.forceDeleteConfirm'),
          danger: true,
          onConfirm: () => runDeleteBranch(branch, true),
        });
        return;
      }
      showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
      return;
    }
    showToast(t('gitView.deleteBranchDone', { branch }), 'success');
    await loadGitStatus({ silent: true });
    refreshBranchManageDialog();
  } finally {
    setBusy(false);
  }
}

async function runRenameBranch(branch, newName) {
  if (!state.repo || state.busy) return;
  setBusy(true);
  try {
    const result = await gitRenameBranch(state.repo.root, branch, newName);
    if (!result || !result.success) {
      showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
      return;
    }
    showToast(t('gitView.renameBranchDone', { branch: result.branch || newName }), 'success');
    state.historyLoaded = false;
    await loadGitStatus({ silent: true });
    refreshBranchManageDialog();
  } finally {
    setBusy(false);
  }
}

async function runMergeBranch(branch, options = {}) {
  if (!state.repo || state.busy) return;
  setBusy(true);
  try {
    const result = await gitMergeBranch(state.repo.root, branch, options);
    if (!result || !result.success) {
      showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
      return;
    }
    showToast(t(options.squash ? 'gitView.mergeSquashed' : 'gitView.mergeDone', { branch }), 'success');
    state.historyLoaded = false;
    await loadGitStatus({ silent: true });
    refreshBranchManageDialog();
  } finally {
    setBusy(false);
  }
}

/**
 * 合并选项弹窗：快进策略 / squash
 * @param {string} branch
 * @param {string} current
 */
function showMergeDialog(branch, current) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay show';
  overlay.innerHTML = `
    <div class="modal-container" style="max-width:360px;width:90%;box-sizing:border-box;">
      <div class="modal-title">${escapeHtml(t('gitView.mergeOptionsTitle'))}</div>
      <div class="git-merge-desc">${escapeHtml(t('gitView.mergeConfirm', { branch, current }))}</div>
      <label class="git-merge-option">
        <input type="checkbox" id="gitMergeNoFf">
        <span>${escapeHtml(t('gitView.mergeNoFf'))}</span>
      </label>
      <label class="git-merge-option">
        <input type="checkbox" id="gitMergeSquash">
        <span>${escapeHtml(t('gitView.mergeSquash'))}</span>
      </label>
      <div class="modal-actions" style="display:flex;justify-content:flex-end;gap:8px;">
        <button class="modal-btn-cancel" type="button">${escapeHtml(t('gitView.cancel'))}</button>
        <button class="modal-btn-confirm" type="button">${escapeHtml(t('gitView.mergeAction'))}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  attachDialogClose(overlay, close);
  const noFfInput = overlay.querySelector('#gitMergeNoFf');
  const squashInput = overlay.querySelector('#gitMergeSquash');
  // 两个选项互斥：squash 不会产生合并提交，与 --no-ff 同时生效没有意义
  const syncMergeOptions = (source) => {
    if (source === squashInput && squashInput.checked) {
      noFfInput.checked = false;
      noFfInput.disabled = true;
    } else if (source === noFfInput && noFfInput.checked) {
      squashInput.checked = false;
      squashInput.disabled = true;
    } else {
      noFfInput.disabled = false;
      squashInput.disabled = false;
    }
  };
  noFfInput.addEventListener('change', () => syncMergeOptions(noFfInput));
  squashInput.addEventListener('change', () => syncMergeOptions(squashInput));
  overlay.querySelector('.modal-btn-cancel').addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });
  overlay.querySelector('.modal-btn-confirm').addEventListener('click', () => {
    const noFf = overlay.querySelector('#gitMergeNoFf').checked;
    const squash = overlay.querySelector('#gitMergeSquash').checked;
    close();
    runMergeBranch(branch, { noFf, squash });
  });
}

/**
 * 分支上游选择弹窗：列出远程分支，或取消上游
 * @param {string} branch
 * @param {string} currentUpstream
 * @param {Array<{name: string}>} remotes
 */
function showUpstreamDialog(branch, currentUpstream, remotes) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay show';
  overlay.innerHTML = `
    <div class="modal-container git-upstream-dialog">
      <div class="modal-title">${escapeHtml(t('gitView.branchUpstreamTitle'))}</div>
      <div class="git-branch-manage-list">
        ${remotes.length === 0 ? `<div class="git-branch-empty">${escapeHtml(t('gitView.remoteBranchesEmpty'))}</div>` : remotes.map(item => `
          <div class="git-branch-manage-row">
            <div class="git-branch-manage-info">
              <div class="git-branch-manage-name">${escapeHtml(item.name)}</div>
            </div>
            <button class="git-branch-manage-action" data-upstream="${escapeHtml(item.name)}" type="button">${escapeHtml(t('gitView.branchUpstream'))}</button>
          </div>`).join('')}
      </div>
      <div class="modal-actions" style="display:flex;justify-content:flex-end;gap:8px;">
        ${currentUpstream ? `<button class="modal-btn-confirm" id="gitUpstreamUnset" type="button" style="background:var(--danger-500);">${escapeHtml(t('gitView.branchUpstreamNone'))}</button>` : ''}
        <button class="modal-btn-cancel" type="button">${escapeHtml(t('gitView.cancel'))}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  attachDialogClose(overlay, close);
  overlay.querySelector('.modal-btn-cancel').addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) {
      close();
      return;
    }
    if (event.target.closest('#gitUpstreamUnset')) {
      close();
      runSetUpstream(branch, '');
      return;
    }
    const btn = event.target.closest('[data-upstream]');
    if (!btn) return;
    const upstream = btn.dataset.upstream;
    if (!upstream) return;
    close();
    runSetUpstream(branch, upstream);
  });
}

async function runSetUpstream(branch, upstream) {
  if (!state.repo || state.busy) return;
  setBusy(true);
  try {
    const result = await gitSetBranchUpstream(state.repo.root, branch, upstream);
    if (!result || !result.success) {
      showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
      return;
    }
    showToast(upstream
      ? t('gitView.branchUpstreamSet', { upstream })
      : t('gitView.branchUpstreamUnset'), 'success');
    state.historyBranchesRepo = '';
    await loadGitStatus({ silent: true });
    refreshBranchManageDialog();
  } finally {
    setBusy(false);
  }
}

async function runDeleteRemoteBranch(fullName) {
  if (!state.repo || state.busy) return;
  const slash = fullName.indexOf('/');
  if (slash <= 0) return;
  const remote = fullName.slice(0, slash);
  const branch = fullName.slice(slash + 1);
  setBusy(true);
  try {
    const result = await gitDeleteRemoteBranch(state.repo.root, remote, branch);
    if (!result || !result.success) {
      showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
      return;
    }
    showToast(t('gitView.remoteBranchDeleted', { branch: fullName }), 'success');
    state.historyBranchesRepo = '';
    await loadGitStatus({ silent: true });
    refreshBranchManageDialog();
  } finally {
    setBusy(false);
  }
}

let activeMoreFlyout = '';
let flyoutCloseTimer = null;

function clearFlyoutCloseTimer() {
  if (flyoutCloseTimer) {
    clearTimeout(flyoutCloseTimer);
    flyoutCloseTimer = null;
  }
}

/**
 * 收起当前展开的二级菜单（不关闭一级菜单）。
 */
function closeMoreFlyout() {
  clearFlyoutCloseTimer();
  activeMoreFlyout = '';
  document.querySelectorAll('.git-more-group.open').forEach((el) => {
    el.classList.remove('open');
    el.setAttribute('aria-expanded', 'false');
  });
  document.querySelectorAll('.git-more-children.open').forEach((el) => el.classList.remove('open'));
}

/**
 * 计算二级菜单位置：相对工具栏定位（与主菜单同基准），
 * 优先放在空间足够的一侧（左/右），并夹紧在面板/视口范围内，
 * 避免被面板裁切或被右侧入口轨道（side-rail）遮挡。
 */
function positionMoreFlyout(children, group) {
  const toolbar = $('workspaceGitToolbar');
  if (!toolbar || !children || !group) return;
  children.style.position = 'absolute';
  children.style.left = '0px';
  children.style.top = '0px';
  const groupRect = group.getBoundingClientRect();
  const toolbarRect = toolbar.getBoundingClientRect();
  const flyRect = children.getBoundingClientRect();
  if (!groupRect.width || !flyRect.width) return; // 未布局（如 jsdom）
  const gap = 4;
  const margin = 8;
  const spaceRight = window.innerWidth - groupRect.right - gap - margin;
  const spaceLeft = groupRect.left - gap - margin;
  let left;
  if (spaceRight >= flyRect.width || spaceRight >= spaceLeft) {
    // 右侧放得下，或右侧空间不小于左侧 → 放右侧
    left = groupRect.right - toolbarRect.left + gap;
  } else {
    left = groupRect.left - toolbarRect.left - flyRect.width - gap;
  }
  // 水平夹紧：避开面板右边界与右侧入口轨道（32px），也不越过左边界
  const panel = $('workspacePanel');
  const panelRight = panel ? panel.getBoundingClientRect().right : window.innerWidth;
  const rightLimit = Math.min(panelRight, window.innerWidth - 32) - toolbarRect.left - margin;
  const leftLimit = margin;
  const maxLeft = Math.max(leftLimit, rightLimit - flyRect.width);
  left = Math.min(Math.max(left, leftLimit), maxLeft);
  // 垂直：与触发项顶部对齐，夹紧在视口内
  const viewTop = groupRect.top;
  const clampedViewTop = Math.min(Math.max(viewTop, margin), Math.max(margin, window.innerHeight - flyRect.height - margin));
  const top = clampedViewTop - toolbarRect.top;
  children.style.left = `${Math.round(left)}px`;
  children.style.top = `${Math.round(top)}px`;
}

/**
 * 展开指定分组的二级菜单（互斥：同时只展开一个）。
 */
function openMoreFlyout(key) {
  const menu = $('gitMoreMenu');
  const children = document.querySelector(`.git-more-children[data-more-children="${key}"]`);
  const group = menu ? menu.querySelector(`.git-more-group[data-more-group="${key}"]`) : null;
  if (!children || !group) return;
  // 已是当前展开项：仅校正位置，避免鼠标在分组项内部移动时反复收起/展开
  if (activeMoreFlyout !== key) {
    closeMoreFlyout();
    activeMoreFlyout = key;
    children.classList.add('open');
    group.classList.add('open');
    group.setAttribute('aria-expanded', 'true');
  }
  positionMoreFlyout(children, group);
}

function closeMoreMenu() {
  state.moreOpen = false;
  closeMoreFlyout();
  const menu = $('gitMoreMenu');
  if (!menu) return;
  menu.style.display = 'none';
}

/**
 * 计算更多菜单位置：以工具栏为定位基准（面板带 transform，fixed 会偏移），
 * 默认右对齐按钮，超出工具栏时夹紧在可见范围内
 */
function positionMoreMenu() {
  const menu = $('gitMoreMenu');
  const btn = $('gitMoreBtn');
  const toolbar = $('workspaceGitToolbar');
  if (!menu || !btn || !toolbar) return;
  menu.style.position = 'absolute';
  menu.style.left = '0px';
  menu.style.top = '0px';
  const btnRect = btn.getBoundingClientRect();
  const toolbarRect = toolbar.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  const margin = 8;
  const maxLeft = Math.max(margin, toolbarRect.width - menuRect.width - margin);
  const desired = btnRect.right - toolbarRect.left - menuRect.width;
  const left = Math.min(Math.max(desired, margin), maxLeft);
  const top = btnRect.bottom - toolbarRect.top + 4;
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;

  // 垂直方向：始终限制在面板剩余高度内，分组展开后超出部分可滚动
  const available = Math.max(140, window.innerHeight - btnRect.bottom - 12);
  menu.style.maxHeight = `${available}px`;
}

function toggleMoreMenu() {
  if (state.moreOpen) {
    closeMoreMenu();
    return;
  }
  if (!state.repo) return;
  closeRepoMenu();
  closeBranchMenu();
  const menu = $('gitMoreMenu');
  if (!menu) return;
  menu.style.display = '';
  positionMoreMenu();
  state.moreOpen = true;
}

async function handleStashSave() {
  closeMoreMenu();
  if (!state.repo || state.busy) return;
  const branch = state.repo.branch || '';
  const message = await showInputDialog(
    t('gitView.stashMessageTitle'),
    t('gitView.stashDefaultMessage', { branch }),
    t('gitView.stashMessagePlaceholder'),
  );
  if (!message) return;
  setBusy(true);
  try {
    const result = await gitStashSave(state.repo.root, message);
    if (!result || !result.success) {
      showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
      return;
    }
    showToast(t('gitView.stashSaved'), 'success');
    await loadGitStatus({ silent: true });
  } finally {
    setBusy(false);
  }
}

async function showStashDialog() {
  closeMoreMenu();
  if (!state.repo || state.busy) return;
  const result = await gitStashList(state.repo.root);
  if (!result || !result.success) {
    showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
    return;
  }
  const stashes = Array.isArray(result.stashes) ? result.stashes : [];
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay show';
  overlay.innerHTML = `
    <div class="modal-container git-stash-dialog">
      <div class="modal-title">${escapeHtml(t('gitView.stashList'))}</div>
      <div class="git-stash-list">
        ${stashes.length === 0 ? `<div class="git-branch-empty">${escapeHtml(t('gitView.stashEmpty'))}</div>` : stashes.map(item => `
          <div class="git-stash-row" data-ref="${escapeHtml(item.ref)}">
            <div class="git-stash-info">
              <div class="git-stash-msg">${escapeHtml(item.subject || item.ref)}</div>
              <div class="git-stash-meta">${escapeHtml(item.ref)} · ${escapeHtml(formatCommitTime(item.timestamp))}</div>
            </div>
            <button class="git-stash-action" data-stash-action="view" type="button">${escapeHtml(t('gitView.stashView'))}</button>
            <button class="git-stash-action" data-stash-action="apply" type="button">${escapeHtml(t('gitView.stashApply'))}</button>
            <button class="git-stash-action" data-stash-action="pop" type="button">${escapeHtml(t('gitView.stashPop'))}</button>
            <button class="git-stash-action danger" data-stash-action="drop" type="button">${escapeHtml(t('gitView.stashDrop'))}</button>
          </div>`).join('')}
      </div>
      <div class="modal-actions">
        <button class="modal-btn-cancel" type="button">${escapeHtml(t('gitView.cancel'))}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  const close = () => overlay.remove();
  attachDialogClose(overlay, close);
  overlay.querySelector('.modal-btn-cancel').addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) {
      close();
      return;
    }
    const btn = event.target.closest('[data-stash-action]');
    if (!btn) return;
    const row = btn.closest('[data-ref]');
    const ref = row && row.dataset.ref;
    const action = btn.dataset.stashAction;
    if (!ref) return;

    if (action === 'view') {
      close();
      openStashDiff(ref);
      return;
    }

    const runAction = async () => {
      setBusy(true);
      try {
        const res = await gitStashAction(state.repo.root, action, ref);
        if (!res || !res.success) {
          showToast((res && res.error) || t('gitView.operationFailed', { message: '' }), 'error');
          return;
        }
        const doneKey = action === 'apply'
          ? 'gitView.stashApplied'
          : action === 'pop'
            ? 'gitView.stashPopped'
            : 'gitView.stashDropped';
        showToast(t(doneKey), 'success');
        await loadGitStatus({ silent: true });
      } finally {
        setBusy(false);
      }
    };

    if (action === 'drop') {
      confirmModal({
        title: t('gitView.stashDrop'),
        message: ref,
        confirmText: t('gitView.discardConfirm'),
        danger: true,
        onConfirm: () => {
          close();
          runAction();
        },
      });
      return;
    }
    close();
    runAction();
  });
}

/**
 * 查看 stash 的补丁内容
 * @param {string} ref
 */
async function openStashDiff(ref) {
  if (!state.repo) return;
  const content = preparePreview({ fileName: ref, subtitle: t('gitView.stashView') });
  if (!content) return;
  content.innerHTML = `<div class="workspace-panel-loading">${t('gitView.loadingDiff')}</div>`;
  const result = await gitStashDiff(state.repo.root, ref);
  if (!result || !result.success) {
    content.innerHTML = `<div class="workspace-panel-error">${escapeHtml((result && result.error) || t('gitView.loadFailed'))}</div>`;
    return;
  }
  if (!result.patch) {
    content.innerHTML = `<div class="workspace-panel-empty">${escapeHtml(t('gitView.diffEmpty'))}</div>`;
    return;
  }
  content.innerHTML = renderDiffHtml(result.patch, { truncated: !!result.truncated });
}

/**
 * 关闭 diff / commit 预览浮层，并复位全屏状态
 */
function closePreview() {
  const overlay = $('workspacePreviewArea');
  if (!overlay) return;
  if (overlay.classList.contains('fullscreen')) {
    const fullscreenBtn = $('workspacePreviewFullscreenBtn');
    if (fullscreenBtn) fullscreenBtn.click();
  }
  overlay.style.display = 'none';
  delete overlay.dataset.gitDiff;
  delete overlay.dataset.previewPath;
  delete overlay.dataset.previewName;
  const content = $('workspacePreviewContent');
  if (content) content.innerHTML = '';
  diffNavState = null;
  updateDiffNavButtons();
}

function confirmRevertCommit(hash) {
  if (!state.repo || state.busy || !hash) return;
  const short = String(hash).slice(0, 7);
  confirmModal({
    title: t('gitView.revertTitle'),
    message: t('gitView.revertConfirm', { hash: short }),
    confirmText: t('gitView.revertAction'),
    danger: true,
    onConfirm: async () => {
      setBusy(true);
      try {
        const result = await gitRevert(state.repo.root, hash);
        if (!result || !result.success) {
          showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
          return;
        }
        showToast(t('gitView.revertDone', { hash: short }), 'success');
        closePreview();
        state.historyLoaded = false;
        await loadGitStatus({ silent: true });
      } finally {
        setBusy(false);
      }
    },
  });
}

function confirmCherryPick(hash) {
  if (!state.repo || state.busy || !hash) return;
  const short = String(hash).slice(0, 7);
  confirmModal({
    title: t('gitView.cherryPickTitle'),
    message: t('gitView.cherryPickConfirm', { hash: short }),
    confirmText: t('gitView.cherryPickAction'),
    onConfirm: async () => {
      setBusy(true);
      try {
        const result = await gitCherryPick(state.repo.root, hash);
        if (!result || !result.success) {
          showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
          return;
        }
        showToast(t('gitView.cherryPickDone', { hash: short }), 'success');
        closePreview();
        state.historyLoaded = false;
        await loadGitStatus({ silent: true });
      } finally {
        setBusy(false);
      }
    },
  });
}

/**
 * 标签弹窗：检索 + 分批渲染 + 新建 + 推送 + 删除
 * Agent 端最多返回 200 个标签；前端按页渲染，搜索时对已加载的标签做过滤。
 */
const TAG_PAGE_SIZE = 50;

async function showTagDialog() {
  closeMoreMenu();
  if (!state.repo || state.busy) return;
  const root = state.repo.root;
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay show';
  overlay.innerHTML = `
    <div class="modal-container git-tag-dialog">
      <div class="modal-title">${escapeHtml(t('gitView.tagsTitle'))}</div>
      <button class="git-tag-create" id="gitTagCreateBtn" type="button">＋ ${escapeHtml(t('gitView.tagCreate'))}</button>
      <div class="git-tag-search-wrap">
        <div class="git-search-field">
          <input class="git-tag-search" type="text" autocomplete="off"
            placeholder="${escapeHtml(t('gitView.tagSearchPlaceholder'))}"
            aria-label="${escapeHtml(t('gitView.tagSearchPlaceholder'))}" />
          <button class="git-search-clear" type="button" data-search-clear title="${escapeHtml(t('gitView.clearSearchInput'))}" aria-label="${escapeHtml(t('gitView.clearSearchInput'))}" style="display:none;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
          </button>
        </div>
      </div>
      <div class="git-tag-list" id="gitTagList"></div>
      <div class="modal-actions">
        <button class="modal-btn-cancel" type="button">${escapeHtml(t('gitView.cancel'))}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  const list = overlay.querySelector('#gitTagList');
  const searchInput = overlay.querySelector('.git-tag-search');
  const close = () => overlay.remove();
  attachDialogClose(overlay, close);

  let allTags = [];
  let truncated = false;
  let query = '';
  let shownCount = TAG_PAGE_SIZE;

  const filteredTags = () => {
    if (!query) return allTags;
    return allTags.filter((tag) => {
      const name = String(tag.name || '').toLowerCase();
      const subject = String(tag.subject || '').toLowerCase();
      return name.includes(query) || subject.includes(query);
    });
  };

  const renderTags = ({ preserveScroll = false } = {}) => {
    const prevScroll = preserveScroll ? list.scrollTop : 0;
    if (allTags.length === 0) {
      list.innerHTML = `<div class="git-branch-empty">${escapeHtml(t('gitView.tagEmpty'))}</div>`;
      return;
    }
    const visible = filteredTags();
    if (visible.length === 0) {
      list.innerHTML = `<div class="git-branch-empty">${escapeHtml(t('gitView.tagNoMatch'))}</div>`;
      return;
    }

    const page = visible.slice(0, shownCount);
    let html = page.map((tag) => {
      const meta = [tag.subject, formatCommitTime(tag.timestamp)].filter(Boolean).join(' · ');
      return `
        <div class="git-tag-row" data-tag="${escapeHtml(tag.name)}">
          <div class="git-tag-info">
            <div class="git-tag-name">${escapeHtml(tag.name)}</div>
            ${meta ? `<div class="git-tag-sub">${escapeHtml(meta)}</div>` : ''}
          </div>
          <button class="git-tag-action" data-tag-action="push" type="button">${escapeHtml(t('gitView.tagPush'))}</button>
          <button class="git-tag-action danger" data-tag-action="delete" type="button">${escapeHtml(t('gitView.tagDelete'))}</button>
        </div>`;
    }).join('');

    const rest = visible.length - page.length;
    if (rest > 0) {
      html += `<button class="git-tag-loadmore" type="button" data-tag-loadmore>${escapeHtml(t('gitView.tagLoadMore', { count: rest }))}</button>`;
    }
    if (truncated) {
      html += `<div class="git-tag-note">${escapeHtml(t('gitView.tagTruncated', { count: allTags.length }))}</div>`;
    }
    list.innerHTML = html;
    list.scrollTop = prevScroll;
  };

  const loadMore = () => {
    if (shownCount >= filteredTags().length) return;
    shownCount += TAG_PAGE_SIZE;
    renderTags({ preserveScroll: true });
  };

  const refresh = async () => {
    list.innerHTML = `<div class="git-branch-empty">${escapeHtml(t('gitView.loading'))}</div>`;
    const result = await gitTags(root);
    if (!result || !result.success) {
      list.innerHTML = `<div class="git-branch-empty">${escapeHtml((result && result.error) || t('gitView.tagFailed'))}</div>`;
      return;
    }
    allTags = Array.isArray(result.tags) ? result.tags : [];
    truncated = !!result.truncated;
    shownCount = TAG_PAGE_SIZE;
    renderTags();
  };

  searchInput.addEventListener('input', () => {
    query = searchInput.value.trim().toLowerCase();
    shownCount = TAG_PAGE_SIZE;
    renderTags();
  });
  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && searchInput.value) {
      event.stopPropagation();
      searchInput.value = '';
      query = '';
      shownCount = TAG_PAGE_SIZE;
      syncSearchClear();
      renderTags();
    }
  });
  const syncSearchClear = bindSearchClearEl(searchInput, () => {
    query = '';
    shownCount = TAG_PAGE_SIZE;
    renderTags();
  });

  // 滚到接近底部时自动补一页，避免只能靠按钮继续加载
  list.addEventListener('scroll', () => {
    if (list.scrollTop + list.clientHeight >= list.scrollHeight - 24) loadMore();
  });

  overlay.querySelector('.modal-btn-cancel').addEventListener('click', close);
  overlay.querySelector('#gitTagCreateBtn').addEventListener('click', async () => {
    const name = await showInputDialog(
      t('gitView.tagCreateTitle'),
      '',
      t('gitView.tagNamePlaceholder'),
    );
    if (!name) return;
    setBusy(true);
    try {
      const result = await gitCreateTag(root, name);
      if (!result || !result.success) {
        showToast((result && result.error) || t('gitView.tagFailed'), 'error');
        return;
      }
      showToast(t('gitView.tagCreated', { tag: result.tag || name }), 'success');
    } finally {
      setBusy(false);
    }
    refresh();
  });

  overlay.addEventListener('click', async (event) => {
    if (event.target === overlay) {
      close();
      return;
    }
    if (event.target.closest('[data-tag-loadmore]')) {
      loadMore();
      return;
    }
    const btn = event.target.closest('[data-tag-action]');
    if (!btn) return;
    const row = btn.closest('[data-tag]');
    const name = row && row.dataset.tag;
    if (!name) return;

    if (btn.dataset.tagAction === 'delete') {
      confirmModal({
        title: t('gitView.tagDelete'),
        message: t('gitView.tagDeleteConfirm', { tag: name }),
        confirmText: t('gitView.tagDelete'),
        danger: true,
        onConfirm: async () => {
          setBusy(true);
          try {
            const result = await gitDeleteTag(root, name);
            if (!result || !result.success) {
              showToast((result && result.error) || t('gitView.tagFailed'), 'error');
              return;
            }
            showToast(t('gitView.tagDeleted', { tag: name }), 'success');
          } finally {
            setBusy(false);
          }
          refresh();
        },
      });
      return;
    }

    setBusy(true);
    try {
      const result = await gitPushTag(root, name);
      if (!result || !result.success) {
        showToast((result && result.error) || t('gitView.tagFailed'), 'error');
        return;
      }
      showToast(t('gitView.tagPushed', { tag: name }), 'success');
    } finally {
      setBusy(false);
    }
  });

  refresh();
}

function confirmUndoCommit() {
  closeMoreMenu();
  if (!state.repo || state.busy) return;
  confirmModal({
    title: t('gitView.undoCommitTitle'),
    message: t('gitView.undoCommitConfirm'),
    confirmText: t('gitView.discardConfirm'),
    danger: true,
    onConfirm: async () => {
      setBusy(true);
      try {
        const result = await gitUndoCommit(state.repo.root);
        if (!result || !result.success) {
          showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
          return;
        }
        showToast(t('gitView.undoCommitDone'), 'success');
        state.historyLoaded = false;
        await loadGitStatus({ silent: true });
        if (state.view === 'history') loadHistory({ force: true });
      } finally {
        setBusy(false);
      }
    },
  });
}

function confirmDiscardAll() {
  closeMoreMenu();
  if (!state.repo || state.busy) return;
  confirmModal({
    title: t('gitView.discardAllTitle'),
    message: t('gitView.discardAllConfirm'),
    confirmText: t('gitView.discardConfirm'),
    danger: true,
    onConfirm: async () => {
      setBusy(true);
      try {
        const result = await gitDiscardAll(state.repo.root);
        if (!result || !result.success) {
          showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
          return;
        }
        showToast(t('gitView.discardAllDone'), 'success');
        await loadGitStatus({ silent: true });
      } finally {
        setBusy(false);
      }
    },
  });
}

function confirmCleanUntracked() {
  closeMoreMenu();
  if (!state.repo || state.busy) return;
  confirmModal({
    title: t('gitView.cleanUntrackedTitle'),
    message: t('gitView.cleanUntrackedConfirm'),
    confirmText: t('gitView.discardConfirm'),
    danger: true,
    onConfirm: async () => {
      setBusy(true);
      try {
        const result = await gitCleanUntracked(state.repo.root);
        if (!result || !result.success) {
          showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
          return;
        }
        const cleaned = Array.isArray(result.trashed) ? result.trashed.length : 0;
        showToast(t('gitView.cleanUntrackedDone', { count: cleaned }), 'success');
        if (result.truncated) {
          showToast(t('gitView.cleanUntrackedTruncated', { count: cleaned, total: result.total || cleaned }), 'info');
        }
        await loadGitStatus({ silent: true });
      } finally {
        setBusy(false);
      }
    },
  });
}

async function handleAmendToggle(checked) {
  if (!state.repo) return;
  state.amend = !!checked;
  if (!checked) {
    updateToolbar();
    return;
  }
  const input = $('gitCommitMessage');
  if (input && !input.value.trim()) {
    const result = await gitLog(state.repo.root, 1);
    const commit = result && result.success && Array.isArray(result.commits) ? result.commits[0] : null;
    if (commit && commit.subject) {
      input.value = commit.subject;
      input.dispatchEvent(new Event('input'));
    } else {
      state.amend = false;
      const checkbox = $('gitAmendCheckbox');
      if (checkbox) checkbox.checked = false;
      showToast(t('gitView.amendNoCommit'), 'error');
    }
  }
  updateToolbar();
}

function clearHistorySearch() {
  if (state.historySearchTimer) {
    clearTimeout(state.historySearchTimer);
    state.historySearchTimer = null;
  }
  state.historyQuery = '';
  state.historyBranch = '';
  state.historyAuthor = '';
  state.historyAuthors = [];
  state.historyAuthorsRepo = '';
  state.historySince = '';
  state.historyUntil = '';
  state.historyBranchesRepo = '';
  state.historyLimit = HISTORY_LIMIT;
  state.historyHasMore = false;
  const input = $('gitHistorySearch');
  if (input) input.value = '';
  toggleSearchClear(input);
  const branchSelect = $('gitHistoryBranch');
  if (branchSelect) branchSelect.value = '';
  const authorSelect = $('gitHistoryAuthor');
  if (authorSelect) authorSelect.value = '';
  const sinceInput = $('gitHistorySince');
  if (sinceInput) sinceInput.value = '';
  const untilInput = $('gitHistoryUntil');
  if (untilInput) untilInput.value = '';
  updateHistoryClearButton();
}

/**
 * 「清空」按钮只在存在筛选条件时显示；折叠时用角标提示已生效的筛选条件个数
 */
function updateHistoryClearButton() {
  const btn = $('gitHistoryClear');
  if (btn) btn.style.display = hasHistoryFilters() ? '' : 'none';
  // 角标只统计折叠区里的 4 个条件（分支/作者/起止日期），不含顶部检索框
  const badge = $('gitHistoryFilterBadge');
  if (badge) {
    const count = [state.historyBranch, state.historyAuthor, state.historySince, state.historyUntil]
      .filter(Boolean).length;
    badge.textContent = String(count);
    badge.style.display = count > 0 ? '' : 'none';
  }
}

/**
 * 展开 / 收起历史的更多搜索条件（分支、作者、日期范围）
 */
function toggleHistoryFilters() {
  const filters = $('gitHistoryFilters');
  const toggle = $('gitHistoryFilterToggle');
  if (!filters || !toggle) return;
  state.historyFiltersOpen = !state.historyFiltersOpen;
  const open = state.historyFiltersOpen;
  filters.style.display = open ? '' : 'none';
  toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  const label = toggle.querySelector('.git-history-filter-toggle-label');
  if (label) label.textContent = t(open ? 'gitView.historyCollapseFiltersShort' : 'gitView.historyExpandFiltersShort');
  toggle.title = t(open ? 'gitView.historyCollapseFilters' : 'gitView.historyExpandFilters');
}

function reloadHistory() {
  state.historyLoaded = false;
  state.historyLimit = HISTORY_LIMIT;
  state.historyHasMore = false;
  updateHistoryClearButton();
  if (state.view === 'history') loadHistory({ force: true });
}

/**
 * 历史筛选的作者下拉：首次进入历史视图时按仓库加载一次
 */
async function ensureHistoryAuthors() {
  if (!state.repo) return;
  const select = $('gitHistoryAuthor');
  if (!select || state.historyAuthorsRepo === state.repo.root) return;
  const root = state.repo.root;
  const result = await gitLogAuthors(root);
  // 请求期间切换了仓库：旧作者列表不能写给新仓库
  if (!result || !result.success || !state.repo || state.repo.root !== root) return;
  state.historyAuthorsRepo = root;
  state.historyAuthors = Array.isArray(result.authors) ? result.authors : [];
  const parts = [`<option value="">${escapeHtml(t('gitView.authorFilterAll'))}</option>`];
  for (const name of state.historyAuthors) {
    parts.push(`<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`);
  }
  select.innerHTML = parts.join('');
  select.value = state.historyAuthor;
}

/**
 * 历史筛选的分支下拉：首次进入历史视图时按仓库加载一次
 */
async function ensureHistoryBranches() {
  if (!state.repo) return;
  const select = $('gitHistoryBranch');
  if (!select || state.historyBranchesRepo === state.repo.root) return;
  const root = state.repo.root;
  const result = await gitBranches(root);
  // 请求期间切换了仓库：旧分支列表不能写给新仓库
  if (!result || !result.success || !state.repo || state.repo.root !== root) return;
  state.historyBranchesRepo = root;
  const local = Array.isArray(result.branches) ? result.branches : [];
  const remotes = Array.isArray(result.remotes) ? result.remotes : [];
  const parts = [
    `<option value="">${escapeHtml(t('gitView.currentBranchOnly'))}</option>`,
    `<option value="${ALL_REFS}">${escapeHtml(t('gitView.allRefs'))}</option>`,
  ];
  if (local.length > 0) {
    parts.push(`<optgroup label="${escapeHtml(t('gitView.localBranches'))}">`);
    for (const item of local) {
      parts.push(`<option value="${escapeHtml(item.name)}">${escapeHtml(item.name)}</option>`);
    }
    parts.push('</optgroup>');
  }
  if (remotes.length > 0) {
    parts.push(`<optgroup label="${escapeHtml(t('gitView.remoteBranches'))}">`);
    for (const item of remotes) {
      parts.push(`<option value="${escapeHtml(item.name)}">${escapeHtml(item.name)}</option>`);
    }
    parts.push('</optgroup>');
  }
  select.innerHTML = parts.join('');
  select.value = state.historyBranch;
}

function operationLabel(type) {
  if (type === 'merge') return t('gitView.operationMerge');
  if (type === 'rebase') return t('gitView.operationRebase');
  if (type === 'cherry-pick') return t('gitView.operationCherryPick');
  if (type === 'revert') return t('gitView.operationRevert');
  return type || '';
}

/**
 * 更新冲突横幅：显示进行中的操作、冲突文件数与继续/中止入口
 */
function updateConflictBanner() {
  const banner = $('gitConflictBanner');
  if (!banner) return;
  const operation = state.repo && state.repo.operation;
  if (!state.repo || !operation) {
    banner.style.display = 'none';
    return;
  }
  const label = operationLabel(operation);
  const count = Number(state.repo.conflictCount) || 0;
  const title = $('gitConflictTitle');
  const sub = $('gitConflictSub');
  if (title) title.textContent = t('gitView.conflictInProgress', { operation: label });
  if (sub) {
    sub.textContent = count > 0
      ? t('gitView.conflictFiles', { count })
      : t('gitView.conflictResolved');
  }
  const continueBtn = $('gitConflictContinue');
  const abortBtn = $('gitConflictAbort');
  if (continueBtn) continueBtn.disabled = state.busy || count > 0;
  if (abortBtn) abortBtn.disabled = state.busy;
  banner.style.display = 'flex';
}

async function runResolveConflict(path, strategy) {
  if (!state.repo || state.busy) return;
  setBusy(true);
  try {
    const result = await gitResolveConflict(state.repo.root, path, strategy);
    if (!result || !result.success) {
      showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
      return;
    }
    showToast(t(strategy === 'ours' ? 'gitView.resolvedWithOurs' : 'gitView.resolvedWithTheirs'), 'success');
    await loadGitStatus({ silent: true });
  } finally {
    setBusy(false);
  }
}

async function handleContinueOperation() {
  if (!state.repo || state.busy) return;
  const label = operationLabel(state.repo.operation);
  setBusy(true);
  try {
    const result = await gitContinueOperation(state.repo.root);
    if (!result || !result.success) {
      showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
      await loadGitStatus({ silent: true });
      return;
    }
    state.historyLoaded = false;
    showToast(t('gitView.conflictContinueDone', { operation: label }), 'success');
    await loadGitStatus({ silent: true });
  } finally {
    setBusy(false);
  }
}

function confirmAbortOperation() {
  if (!state.repo || state.busy) return;
  const label = operationLabel(state.repo.operation);
  confirmModal({
    title: t('gitView.conflictAbortTitle'),
    message: t('gitView.conflictAbortConfirm', { operation: label }),
    confirmText: t('gitView.conflictAbort'),
    danger: true,
    onConfirm: async () => {
      if (!state.repo) return;
      setBusy(true);
      try {
        const result = await gitAbortOperation(state.repo.root);
        if (!result || !result.success) {
          showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
          return;
        }
        state.historyLoaded = false;
        showToast(t('gitView.conflictAbortDone', { operation: label }), 'success');
        await loadGitStatus({ silent: true });
      } finally {
        setBusy(false);
      }
    },
  });
}

function confirmForcePush() {
  closeMoreMenu();
  if (!state.repo || state.busy) return;
  confirmModal({
    title: t('gitView.forcePushTitle'),
    message: t('gitView.forcePushConfirm'),
    confirmText: t('gitView.forcePushAction'),
    danger: true,
    onConfirm: () => runRemoteAction('push', { forceWithLease: true }),
  });
}

async function showPushDialog() {
  closeMoreMenu();
  if (!state.repo || state.busy) return;
  const root = state.repo.root;
  const remotesResult = await gitRemotes(root);
  const remotes = remotesResult && remotesResult.success && Array.isArray(remotesResult.remotes)
    ? remotesResult.remotes
    : [];
  const defaultRemote = remotes.includes('origin') ? 'origin' : (remotes[0] || 'origin');
  const defaultBranch = state.repo.branch || '';
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay show';
  overlay.innerHTML = `
    <div class="modal-container git-push-dialog">
      <div class="modal-title">${escapeHtml(t('gitView.pushToTitle'))}</div>
      <label class="git-push-field">
        <span>${escapeHtml(t('gitView.pushRemoteLabel'))}</span>
        <input class="modal-input" id="gitPushRemote" type="text" value="${escapeHtml(defaultRemote)}" placeholder="${escapeHtml(t('gitView.pushRemotePlaceholder'))}">
      </label>
      <label class="git-push-field">
        <span>${escapeHtml(t('gitView.pushBranchLabel'))}</span>
        <input class="modal-input" id="gitPushBranch" type="text" value="" placeholder="${escapeHtml(defaultBranch || t('gitView.pushBranchPlaceholder'))}">
      </label>
      <label class="git-push-check">
        <input type="checkbox" id="gitPushSetUpstream" checked>
        <span>${escapeHtml(t('gitView.pushSetUpstream'))}</span>
      </label>
      <div class="modal-actions">
        <button class="modal-btn-cancel" type="button">${escapeHtml(t('gitView.cancel'))}</button>
        <button class="modal-btn-confirm" type="button">${escapeHtml(t('gitView.push'))}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  attachDialogClose(overlay, close);
  overlay.querySelector('.modal-btn-cancel').addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });
  const remoteInput = overlay.querySelector('#gitPushRemote');
  overlay.querySelector('.modal-btn-confirm').addEventListener('click', async () => {
    const remote = remoteInput.value.trim();
    if (!remote) {
      remoteInput.focus();
      return;
    }
    const branch = overlay.querySelector('#gitPushBranch').value.trim() || defaultBranch;
    const setUpstream = overlay.querySelector('#gitPushSetUpstream').checked;
    close();
    setBusy(true);
    try {
      const result = await gitRemote(root, 'push', { remote, branch, setUpstream });
      if (!result || !result.success) {
        showToast((result && result.error) || t('gitView.remoteFailed'), 'error');
        return;
      }
      showToast(t('gitView.pushToDone', { remote, branch }), 'success');
      await loadGitStatus({ silent: true });
    } finally {
      setBusy(false);
    }
  });
}

/**
 * 按输入框当前内容切换 × 清空按钮的显隐
 */
function toggleSearchClear(input) {
  if (!input) return;
  const btn = input.parentElement?.querySelector('[data-search-clear]');
  if (btn) btn.style.display = input.value ? '' : 'none';
}

/**
 * 给任意检索框挂一键清空（按钮需是同级的 [data-search-clear]）。
 * @param {HTMLInputElement} input
 * @param {() => void} onClear 清空后触发（重新过滤列表）
 * @returns {() => void} 手动同步按钮显隐（程序化改 value 时用）
 */
function bindSearchClearEl(input, onClear) {
  if (!input) return () => {};
  const btn = input.parentElement?.querySelector('[data-search-clear]');
  const sync = () => toggleSearchClear(input);
  input.addEventListener('input', sync);
  sync();
  if (btn) {
    // 阻止 mousedown 默认行为：避免输入框先 blur，导致仓库/分支菜单在点击生效前被关掉
    btn.addEventListener('mousedown', (event) => event.preventDefault());
    btn.addEventListener('click', (event) => {
      event.stopPropagation();
      if (!input.value) return;
      input.value = '';
      sync();
      input.focus();
      onClear();
    });
  }
  return sync;
}

/**
 * 检索框一键清空（按 id 查找）
 * @param {string} inputId
 * @param {() => void} onClear 清空后触发（重新过滤列表）
 * @returns {() => void} 手动同步按钮显隐（程序化改 value 时用，如 Esc 清空）
 */
function bindSearchClear(inputId, onClear) {
  return bindSearchClearEl($(inputId), onClear);
}

function closeContextMenu() {
  if (state.contextMenu) {
    state.contextMenu.remove();
    state.contextMenu = null;
  }
}

/** 右键菜单定位：贴光标，但不超出视口 */
function placeContextMenu(menu, event) {
  document.body.appendChild(menu);
  const margin = 8;
  const left = Math.max(margin, Math.min(event.clientX, window.innerWidth - menu.offsetWidth - margin));
  const top = Math.max(margin, Math.min(event.clientY, window.innerHeight - menu.offsetHeight - margin));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  state.contextMenu = menu;
}

/**
 * 单次提交操作的统一入口：详情页按钮与历史列表右键菜单都走这里
 */
function runCommitAction(action, hash) {
  if (!state.repo || !hash) return;
  if (action === 'revert') confirmRevertCommit(hash);
  else if (action === 'cherry-pick') confirmCherryPick(hash);
  else if (action === 'branch-at') createBranchAtCommit(hash);
  else if (action === 'checkout') confirmCheckoutCommit(hash);
  else if (action === 'reset') showResetDialog(hash, hash.slice(0, 7));
  else if (action === 'compare') showCompareDiff(hash, 'HEAD', hash.slice(0, 7), state.repo.branch || 'HEAD');
  else if (action === 'copy-hash') copyCommitHash(hash);
  else if (action === 'copy-selected-hashes') copySelectedCommitHashes();
  else if (action === 'open-web') openCommitInWeb(hash);
  else if (action === 'view-diff') {
    // 右键多层选中时看合并变更，否则只看这一条提交
    if (state.historySelection.length > 1 && state.historySelection.includes(hash)) openHistorySelectionDiff();
    else openCommit(hash);
  }
}

/**
 * 历史提交列表右键菜单：单选时与提交详情页操作按钮一致；
 * 多选时只保留支持多提交的项（查看合并变更 / 批量复制哈希），
 * 避免单条语义的操作被误认为会作用于整个选择集。
 */
function openCommitContextMenu(event, hash) {
  if (!state.repo || !hash) return;
  event.preventDefault();
  event.stopPropagation();
  // 右键未选中的提交：先把它变成当前选择，菜单文案与后续操作都基于新的选择集
  if (!state.historySelection.includes(hash)) {
    state.historySelection = [hash];
    state.historySelectionAnchor = hash;
    updateHistorySelectionView();
  }
  closeContextMenu();
  const selectionCount = state.historySelection.length;
  const multiSelected = selectionCount > 1;
  const viewDiffLabel = multiSelected
    ? t('gitView.viewSelectedChanges', { count: selectionCount })
    : t('gitView.viewChanges');
  const menu = document.createElement('div');
  menu.className = 'git-context-menu';
  const items = [{ action: 'view-diff', label: viewDiffLabel }];
  if (multiSelected) {
    // 多选时只保留支持多提交的项；其余操作按单条提交语义会让人误解，先隐藏
    items.push({ action: 'copy-selected-hashes', label: t('gitView.copySelectedHashes', { count: selectionCount }) });
  } else {
    items.push(...commitActionItems(hash));
  }
  menu.innerHTML = items
    .map(item => `<button class="git-context-item" type="button" data-commit-action="${item.action}">${escapeHtml(item.label)}</button>`)
    .join('');
  placeContextMenu(menu, event);
  menu.addEventListener('click', (clickEvent) => {
    const btn = clickEvent.target.closest('[data-commit-action]');
    if (!btn) return;
    const action = btn.dataset.commitAction;
    closeContextMenu();
    runCommitAction(action, hash);
  });
}

/**
 * 单文件变更操作：行内按钮与右键菜单共用同一份实现（按钮保留，菜单只是多一份入口）
 * @param {'stage'|'unstage'|'discard'} action
 */
function runChangeAction(action, path, group) {
  if (action === 'stage') {
    runStage([path]);
    return;
  }
  if (action === 'unstage') {
    runUnstage([path]);
    return;
  }
  if (action !== 'discard') return;
  const change = findChange(path, group);
  if (!change) return;
  const untracked = change.kind === 'untracked';
  confirmModal({
    title: t('gitView.discardTitle'),
    message: t(untracked ? 'gitView.discardUntrackedMessage' : 'gitView.discardMessage', { count: 1 }),
    confirmText: t('gitView.discardConfirm'),
    danger: true,
    onConfirm: () => runDiscard([path]),
  });
}

function openChangeContextMenu(event, item) {
  const change = findChange(item.dataset.path, item.dataset.group);
  if (!change || !state.repo) return;
  event.preventDefault();
  closeContextMenu();
  const filePath = change.path;
  const group = item.dataset.group;
  const base = filePath.split('/').pop() || '';
  const dot = base.lastIndexOf('.');
  const ext = dot > 0 ? base.slice(dot + 1) : '';
  // 行内右侧按钮对应的操作：已暂存 = 取消暂存；未暂存 = 暂存（+ 丢弃更改）
  const canDiscard = group === 'unstaged' && (change.kind === 'tracked' || change.kind === 'untracked');
  const stageItems = group === 'staged'
    ? `<button class="git-context-item" type="button" data-change-action="unstage">${escapeHtml(t('gitView.unstage'))}</button>`
    : `<button class="git-context-item" type="button" data-change-action="stage">${escapeHtml(t('gitView.stage'))}</button>`
      + (canDiscard ? `<button class="git-context-item" type="button" data-change-action="discard">${escapeHtml(t('gitView.discard'))}</button>` : '');
  const menu = document.createElement('div');
  menu.className = 'git-context-menu';
  menu.innerHTML = `
    ${stageItems}
    <div class="git-more-divider"></div>
    <button class="git-context-item" type="button" data-context="source">${escapeHtml(t('gitView.viewSource'))}</button>
    <button class="git-context-item" type="button" data-context="locate">${escapeHtml(t('gitView.locateInWorkdir'))}</button>
    <button class="git-context-item" type="button" data-context="history">${escapeHtml(t('gitView.fileHistory'))}</button>
    <button class="git-context-item" type="button" data-context="blame">${escapeHtml(t('gitView.blame'))}</button>
    <div class="git-more-divider"></div>
    <button class="git-context-item" type="button" data-context="ignore-file">${escapeHtml(t('gitView.ignoreFile'))}</button>
    ${ext ? `<button class="git-context-item" type="button" data-context="ignore-ext">${escapeHtml(t('gitView.ignoreExt', { ext }))}</button>` : ''}`;
  placeContextMenu(menu, event);
  menu.addEventListener('click', (clickEvent) => {
    const changeBtn = clickEvent.target.closest('[data-change-action]');
    if (changeBtn) {
      const action = changeBtn.dataset.changeAction;
      closeContextMenu();
      runChangeAction(action, filePath, group);
      return;
    }
    const btn = clickEvent.target.closest('[data-context]');
    if (!btn) return;
    const action = btn.dataset.context;
    closeContextMenu();
    if (action === 'source') openSourceFromList(change, group);
    else if (action === 'locate') locateInWorkdir(filePath);
    else if (action === 'history') showFileHistory(filePath);
    else if (action === 'blame') showBlame(filePath);
    else if (action === 'ignore-file') addIgnorePattern(filePath);
    else if (action === 'ignore-ext') addIgnorePattern(`*.${ext}`);
  });
}

async function addIgnorePattern(pattern) {
  if (!state.repo || state.busy) return;
  setBusy(true);
  try {
    const result = await gitAddIgnore(state.repo.root, pattern);
    if (!result || !result.success) {
      showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
      return;
    }
    showToast(
      t(result.added ? 'gitView.ignoreAdded' : 'gitView.ignoreExists', { pattern: result.pattern || pattern }),
      result.added ? 'success' : 'info',
    );
    await loadGitStatus({ silent: true });
  } finally {
    setBusy(false);
  }
}

/**
 * 给 Git 模态框注入右上角关闭按钮（×），与底部「取消」走同一个 close 逻辑。
 * 按钮挂在 modal-container 内，随弹窗一起销毁，不会残留监听。
 * @param {HTMLElement} overlay 模态遮罩
 * @param {() => void} close 关闭逻辑
 */
function attachDialogClose(overlay, close) {
  const container = overlay.querySelector('.modal-container');
  if (!container || container.querySelector('.modal-close-btn')) return;
  container.classList.add('has-close-btn');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'modal-close-btn';
  btn.title = t('gitView.closeDialog');
  btn.setAttribute('aria-label', t('gitView.closeDialog'));
  btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>';
  btn.addEventListener('click', (event) => {
    event.stopPropagation();
    close();
  });
  container.appendChild(btn);
}

/**
 * 给文件历史 / Blame 这类内容型弹窗接入全屏切换：在容器右上角注入切换按钮，
 * 点击时在 .modal-container 上切换 .fullscreen 类（具体铺满视口的样式由 CSS 声明）。
 * 同时支持 Esc 关闭。监听器挂在 overlay 自身，overlay 被移除时随之释放，避免泄漏。
 */
function setupDialogFullscreen(overlay, close) {
  const container = overlay.querySelector('.modal-container');
  if (!container) return;
  const expandSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>';
  const collapseSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3"/></svg>';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'git-dialog-fullscreen-btn';
  btn.title = t('gitView.fullscreen');
  btn.setAttribute('aria-label', t('gitView.fullscreen'));
  btn.innerHTML = expandSvg;
  const toggleFullscreen = () => {
    const isFull = container.classList.toggle('fullscreen');
    btn.innerHTML = isFull ? collapseSvg : expandSvg;
    const label = isFull ? t('gitView.exitFullscreen') : t('gitView.fullscreen');
    btn.title = label;
    btn.setAttribute('aria-label', label);
  };
  btn.addEventListener('click', (event) => {
    event.stopPropagation();
    toggleFullscreen();
  });
  container.appendChild(btn);

  // 双击标题栏切换全屏（与全屏按钮同一套行为）
  bindHeaderDblClick(container.querySelector('.modal-title'), toggleFullscreen);

  overlay.tabIndex = -1;
  overlay.style.outline = 'none';
  overlay.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && overlay.isConnected) close();
  });
  overlay.focus();
}

async function showFileHistory(filePath) {
  if (!state.repo || state.busy) return;
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay show';
  overlay.innerHTML = `
    <div class="modal-container git-file-history-dialog">
      <div class="modal-title">${escapeHtml(t('gitView.fileHistoryTitle'))}</div>
      <div class="git-file-history-path">${escapeHtml(displayPath(filePath))}</div>
      <div class="git-file-history-list"><div class="git-branch-empty">${escapeHtml(t('gitView.loading'))}</div></div>
      <div class="modal-actions">
        <button class="modal-btn-cancel" type="button">${escapeHtml(t('gitView.cancel'))}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  attachDialogClose(overlay, close);
  overlay.querySelector('.modal-btn-cancel').addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });
  setupDialogFullscreen(overlay, close);

  const list = overlay.querySelector('.git-file-history-list');
  const result = await gitFileHistory(state.repo.root, filePath);
  if (!result || !result.success) {
    list.innerHTML = `<div class="git-branch-empty">${escapeHtml((result && result.error) || t('gitView.fileHistoryFailed'))}</div>`;
    return;
  }
  const commits = Array.isArray(result.commits) ? result.commits : [];
  if (commits.length === 0) {
    list.innerHTML = `<div class="git-branch-empty">${escapeHtml(t('gitView.fileHistoryEmpty'))}</div>`;
    return;
  }
  list.innerHTML = commits.map(commit => `
    <button class="git-file-history-row" type="button" data-hash="${escapeHtml(commit.hash)}">
      <span class="git-file-history-subject">${escapeHtml(commit.subject || commit.shortHash)}</span>
      <span class="git-file-history-meta">
        <code>${escapeHtml(commit.shortHash)}</code>
        <span>${escapeHtml(commit.author)}</span>
        <span>${escapeHtml(formatCommitTime(commit.timestamp))}</span>
      </span>
    </button>`).join('');
  list.addEventListener('click', (event) => {
    const row = event.target.closest('[data-hash]');
    if (!row) return;
    close();
    openCommit(row.dataset.hash);
  });
}

async function showBlame(filePath) {
  if (!state.repo || state.busy) return;
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay show';
  overlay.innerHTML = `
    <div class="modal-container git-blame-dialog">
      <div class="modal-title">${escapeHtml(t('gitView.blameTitle'))}</div>
      <div class="git-file-history-path">${escapeHtml(displayPath(filePath))}</div>
      <div class="git-blame-list"><div class="git-branch-empty">${escapeHtml(t('gitView.loading'))}</div></div>
      <div class="modal-actions">
        <button class="modal-btn-cancel" type="button">${escapeHtml(t('gitView.cancel'))}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  attachDialogClose(overlay, close);
  overlay.querySelector('.modal-btn-cancel').addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });
  setupDialogFullscreen(overlay, close);

  const list = overlay.querySelector('.git-blame-list');
  const result = await gitBlame(state.repo.root, filePath);
  if (!result || !result.success) {
    list.innerHTML = `<div class="git-branch-empty">${escapeHtml((result && result.error) || t('gitView.blameFailed'))}</div>`;
    return;
  }
  const lines = Array.isArray(result.lines) ? result.lines : [];
  if (lines.length === 0) {
    list.innerHTML = `<div class="git-branch-empty">${escapeHtml(t('gitView.diffEmpty'))}</div>`;
    return;
  }
  let prevHash = '';
  const rows = lines.map((line) => {
    const short = String(line.hash || '').slice(0, 7);
    const blockStart = line.hash !== prevHash;
    prevHash = line.hash;
    const title = `${short} ${line.author || ''} ${formatCommitTime(line.timestamp)}`.trim();
    return `
      <div class="git-blame-row${blockStart ? ' block-start' : ''}" title="${escapeHtml(title)}">
        <span class="git-blame-line">${line.line}</span>
        <span class="git-blame-hash">${escapeHtml(short)}</span>
        <span class="git-blame-content">${escapeHtml(line.content) || '&nbsp;'}</span>
      </div>`;
  }).join('');
  const note = result.truncated
    ? `<div class="git-blame-note">${escapeHtml(t('gitView.blameTruncated', { count: lines.length }))}</div>`
    : '';
  list.innerHTML = rows + note;
}

async function runReset(hash, mode, refLabel) {
  if (!state.repo || state.busy) return;
  setBusy(true);
  try {
    const result = await gitReset(state.repo.root, mode, hash);
    if (!result || !result.success) {
      showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
      return;
    }
    state.historyLoaded = false;
    showToast(t('gitView.resetDone', { ref: refLabel || String(hash).slice(0, 7), mode }), 'success');
    await loadGitStatus({ silent: true });
    if (state.view === 'history') loadHistory({ force: true });
  } finally {
    setBusy(false);
  }
}

function showResetDialog(hash, refLabel) {
  if (!state.repo || state.busy) return;
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay show';
  overlay.innerHTML = `
    <div class="modal-container git-reset-dialog">
      <div class="modal-title">${escapeHtml(t('gitView.resetTitle', { ref: refLabel || hash.slice(0, 7) }))}</div>
      <div class="git-reset-modes">
        <button class="git-reset-mode" type="button" data-reset-mode="soft">
          <strong>Soft</strong>
          <span>${escapeHtml(t('gitView.resetSoft'))}</span>
        </button>
        <button class="git-reset-mode" type="button" data-reset-mode="mixed">
          <strong>Mixed</strong>
          <span>${escapeHtml(t('gitView.resetMixed'))}</span>
        </button>
        <button class="git-reset-mode danger" type="button" data-reset-mode="hard">
          <strong>Hard</strong>
          <span>${escapeHtml(t('gitView.resetHard'))}</span>
        </button>
      </div>
      <div class="modal-actions">
        <button class="modal-btn-cancel" type="button">${escapeHtml(t('gitView.cancel'))}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  attachDialogClose(overlay, close);
  overlay.querySelector('.modal-btn-cancel').addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) {
      close();
      return;
    }
    const btn = event.target.closest('[data-reset-mode]');
    if (!btn) return;
    const mode = btn.dataset.resetMode;
    close();
    if (mode === 'hard') {
      confirmModal({
        title: t('gitView.resetHard'),
        message: t('gitView.resetTitle', { ref: refLabel || hash.slice(0, 7) }),
        confirmText: t('gitView.resetHard'),
        danger: true,
        onConfirm: () => runReset(hash, mode, refLabel),
      });
      return;
    }
    runReset(hash, mode, refLabel);
  });
}

function confirmCheckoutCommit(hash) {
  if (!state.repo || state.busy) return;
  const refLabel = String(hash || '').slice(0, 7);
  confirmModal({
    title: t('gitView.checkoutCommitTitle'),
    message: t('gitView.checkoutCommitConfirm', { ref: refLabel }),
    confirmText: t('gitView.checkoutCommitAction'),
    danger: true,
    onConfirm: async () => {
      if (!state.repo) return;
      setBusy(true);
      try {
        const result = await gitCheckoutDetached(state.repo.root, hash);
        if (!result || !result.success) {
          showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
          return;
        }
        state.historyLoaded = false;
        state.historyBranchesRepo = '';
        showToast(t('gitView.checkoutCommitDone', { ref: refLabel }), 'success');
        await loadGitStatus({ silent: true });
      } finally {
        setBusy(false);
      }
    },
  });
}

async function createBranchAtCommit(hash) {
  if (!state.repo || state.busy) return;
  const refLabel = String(hash || '').slice(0, 7);
  const name = await showInputDialog(
    t('gitView.createBranchAtTitle', { ref: refLabel }),
    '',
    t('gitView.createBranchPlaceholder'),
  );
  if (!name) return;
  setBusy(true);
  try {
    const result = await gitCreateBranchAt(state.repo.root, name, hash);
    if (!result || !result.success) {
      showToast((result && result.error) || t('gitView.createBranchFailed'), 'error');
      return;
    }
    state.historyBranchesRepo = '';
    showToast(t('gitView.createBranchAtDone', { ref: refLabel, branch: result.branch || name }), 'success');
    await loadGitStatus({ silent: true });
  } finally {
    setBusy(false);
  }
}

async function showCompareDiff(base, head, baseLabel, headLabel) {
  if (!state.repo) return;
  const content = preparePreview({
    fileName: `${baseLabel || base} ↔ ${headLabel || head}`,
    subtitle: t('gitView.compareTitle'),
    path: state.repo.root,
  });
  if (!content) return;
  content.innerHTML = `<div class="workspace-panel-loading">${t('gitView.loadingDiff')}</div>`;
  const result = await gitCompare(state.repo.root, base, head);
  if (!result || !result.success) {
    content.innerHTML = `<div class="workspace-panel-error">${escapeHtml((result && result.error) || t('gitView.compareFailed'))}</div>`;
    return;
  }
  if (!result.diff) {
    content.innerHTML = `<div class="workspace-panel-empty">${escapeHtml(t('gitView.diffEmpty'))}</div>`;
    return;
  }
  content.innerHTML = renderDiffHtml(result.diff, { truncated: !!result.truncated });
}

/**
 * 分支管理里的「比较分支」用独立弹窗展示 diff。
 * 分支管理弹窗一直保持打开，比较结果必须叠在它之上；如果复用面板预览区，
 * 预览会被分支管理遮罩挡住，看起来像层级错乱。
 */
async function showCompareDiffDialog(base, head, baseLabel, headLabel, options = {}) {
  if (!state.repo) return;
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay show';
  overlay.innerHTML = `
    <div class="modal-container git-compare-dialog">
      <div class="modal-title">${escapeHtml(t('gitView.branchCompareTitle'))}</div>
      <div class="git-compare-sub">${escapeHtml(`${baseLabel || base} ${options.directional ? '→' : '↔'} ${headLabel || head}`)}</div>
      <div class="git-compare-body"><div class="workspace-panel-loading">${escapeHtml(t('gitView.loadingDiff'))}</div></div>
      <div class="modal-actions">
        <button class="modal-btn-cancel" type="button">${escapeHtml(t('gitView.closeDialog'))}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  attachDialogClose(overlay, close);
  overlay.querySelector('.modal-btn-cancel').addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });
  setupDialogFullscreen(overlay, close);

  const body = overlay.querySelector('.git-compare-body');
  const result = await gitCompare(state.repo.root, base, head);
  if (!overlay.isConnected) return;
  if (!result || !result.success) {
    body.innerHTML = `<div class="workspace-panel-error">${escapeHtml((result && result.error) || t('gitView.compareFailed'))}</div>`;
    return;
  }
  if (!result.diff) {
    body.innerHTML = `<div class="workspace-panel-empty">${escapeHtml(t('gitView.diffEmpty'))}</div>`;
    return;
  }
  body.innerHTML = renderDiffHtml(result.diff, { truncated: !!result.truncated });
}

async function copyCommitHash(hash) {
  if (!hash) {
    showToast(t('gitView.hashMissing'), 'error');
    return;
  }
  try {
    await navigator.clipboard.writeText(hash);
    showToast(t('gitView.hashCopied'), 'success');
  } catch {
    showToast(t('gitView.operationFailed', { message: 'clipboard' }), 'error');
  }
}

/**
 * 批量复制所选提交的哈希（按历史列表顺序，每行一个）
 */
async function copySelectedCommitHashes() {
  const hashes = state.history
    .filter(item => state.historySelection.includes(item.hash))
    .map(item => item.hash);
  if (hashes.length === 0) {
    showToast(t('gitView.hashMissing'), 'error');
    return;
  }
  try {
    await navigator.clipboard.writeText(hashes.join('\n'));
    showToast(t('gitView.hashesCopied', { count: hashes.length }), 'success');
  } catch {
    showToast(t('gitView.operationFailed', { message: 'clipboard' }), 'error');
  }
}

async function openCommitInWeb(hash) {
  if (!state.repo || !hash) return;
  const result = await gitWebUrl(state.repo.root);
  if (!result || !result.success || !result.url) {
    showToast(t('gitView.webUrlUnavailable'), 'error');
    return;
  }
  const base = String(result.url).replace(/\/+$/, '');
  let suffix = `/commit/${hash}`;
  if (result.kind === 'gitlab') suffix = `/-/commit/${hash}`;
  else if (result.kind === 'bitbucket') suffix = `/commits/${hash}`;
  const url = `${base}${suffix}`;
  try {
    if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.create) {
      chrome.tabs.create({ url });
    } else {
      window.open(url, '_blank', 'noopener');
    }
  } catch {
    showToast(t('gitView.operationFailed', { message: 'open url' }), 'error');
  }
}

function showSquashDialog() {
  closeMoreMenu();
  if (!state.repo || state.busy) return;
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay show';
  overlay.innerHTML = `
    <div class="modal-container git-squash-dialog">
      <div class="modal-title">${escapeHtml(t('gitView.squashTitle'))}</div>
      <label class="git-push-field">
        <span>${escapeHtml(t('gitView.squashCount'))}</span>
        <input class="modal-input" id="gitSquashCount" type="number" min="2" max="100" value="2">
      </label>
      <div class="git-squash-hint">${escapeHtml(t('gitView.squashCountHint'))}</div>
      <label class="git-push-field">
        <span>${escapeHtml(t('gitView.squashMessage'))}</span>
        <textarea class="modal-input git-squash-message" id="gitSquashMessage" rows="2"></textarea>
      </label>
      <div class="modal-actions">
        <button class="modal-btn-cancel" type="button">${escapeHtml(t('gitView.cancel'))}</button>
        <button class="modal-btn-confirm" type="button">${escapeHtml(t('gitView.commit'))}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  attachDialogClose(overlay, close);
  overlay.querySelector('.modal-btn-cancel').addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });
  overlay.querySelector('.modal-btn-confirm').addEventListener('click', async () => {
    const count = Number(overlay.querySelector('#gitSquashCount').value);
    const message = overlay.querySelector('#gitSquashMessage').value.trim();
    if (!Number.isInteger(count) || count < 2) {
      showToast(t('gitView.squashCountHint'), 'error');
      return;
    }
    if (!message) {
      showToast(t('gitView.commitMessageRequired'), 'error');
      overlay.querySelector('#gitSquashMessage').focus();
      return;
    }
    close();
    if (!state.repo) return;
    setBusy(true);
    try {
      const result = await gitSquash(state.repo.root, count, message);
      if (!result || !result.success) {
        showToast((result && result.error) || t('gitView.squashFailed', { message: '' }), 'error');
        return;
      }
      state.historyLoaded = false;
      showToast(t('gitView.squashDone', { count }), 'success');
      await loadGitStatus({ silent: true });
      if (state.view === 'history') loadHistory({ force: true });
    } finally {
      setBusy(false);
    }
  });
}

function showRemoteDialog() {
  closeMoreMenu();
  if (!state.repo || state.busy) return;
  const root = state.repo.root;
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay show';
  overlay.innerHTML = `
    <div class="modal-container git-remote-dialog">
      <div class="modal-title">${escapeHtml(t('gitView.remoteManageTitle'))}</div>
      <div class="git-remote-list"><div class="git-branch-empty">${escapeHtml(t('gitView.loading'))}</div></div>
      <div class="git-remote-add">
        <input class="modal-input" id="gitRemoteName" type="text" placeholder="${escapeHtml(t('gitView.remoteNamePlaceholder'))}">
        <input class="modal-input" id="gitRemoteUrl" type="text" placeholder="${escapeHtml(t('gitView.remoteUrlPlaceholder'))}">
      </div>
      <div class="modal-actions">
        <button class="modal-btn-cancel" type="button">${escapeHtml(t('gitView.cancel'))}</button>
        <button class="git-remote-add-btn" id="gitRemoteAddBtn" type="button">${escapeHtml(t('gitView.remoteAdd'))}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  attachDialogClose(overlay, close);
  overlay.querySelector('.modal-btn-cancel').addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });
  const list = overlay.querySelector('.git-remote-list');
  const nameInput = overlay.querySelector('#gitRemoteName');
  const urlInput = overlay.querySelector('#gitRemoteUrl');

  const refreshList = async () => {
    const result = await gitRemotes(root);
    const remotes = result && result.success && Array.isArray(result.remotes) ? result.remotes : [];
    const urls = result && result.success && result.urls ? result.urls : {};
    if (remotes.length === 0) {
      list.innerHTML = `<div class="git-branch-empty">${escapeHtml(t('gitView.remoteEmpty'))}</div>`;
      return;
    }
    list.innerHTML = remotes.map(name => {
      const url = urls[name] || '';
      return `
      <div class="git-remote-row">
        <div class="git-remote-info">
          <span class="git-remote-name">${escapeHtml(name)}</span>
          <span class="git-remote-url" title="${escapeHtml(url)}">${escapeHtml(url || '—')}</span>
        </div>
        <div class="git-remote-row-actions">
          <button class="git-remote-action" type="button" data-remote-action="rename" data-name="${escapeHtml(name)}">${escapeHtml(t('gitView.remoteRename'))}</button>
          <button class="git-remote-action" type="button" data-remote-action="edit-url" data-name="${escapeHtml(name)}" data-url="${escapeHtml(url)}">${escapeHtml(t('gitView.remoteEditUrl'))}</button>
          <button class="git-remote-action danger" type="button" data-remote-action="remove" data-name="${escapeHtml(name)}">${escapeHtml(t('gitView.remoteRemove'))}</button>
        </div>
      </div>`;
    }).join('');
  };

  const afterChange = async () => {
    state.historyBranchesRepo = '';
    await refreshList();
    await loadGitStatus({ silent: true });
  };

  list.addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-remote-action]');
    if (!btn) return;
    const name = btn.dataset.name;
    if (btn.dataset.remoteAction === 'rename') {
      const newName = await showInputDialog(t('gitView.remoteRename'), name, t('gitView.remoteNamePlaceholder'));
      if (!newName || newName === name) return;
      setBusy(true);
      try {
        const result = await gitRemoteRename(root, name, newName);
        if (!result || !result.success) {
          showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
          return;
        }
        showToast(t('gitView.remoteRenamed', { name: newName }), 'success');
        await afterChange();
      } finally {
        setBusy(false);
      }
      return;
    }
    if (btn.dataset.remoteAction === 'edit-url') {
      const currentUrl = btn.dataset.url || '';
      const newUrl = await showInputDialog(t('gitView.remoteEditUrl'), currentUrl, t('gitView.remoteUrlPlaceholder'));
      if (!newUrl || newUrl === currentUrl) return;
      setBusy(true);
      try {
        const result = await gitRemoteSetUrl(root, name, newUrl);
        if (!result || !result.success) {
          showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
          return;
        }
        showToast(t('gitView.remoteUrlUpdated', { name }), 'success');
        await afterChange();
      } finally {
        setBusy(false);
      }
      return;
    }
    confirmModal({
      title: t('gitView.remoteRemove'),
      message: t('gitView.remoteRemoveConfirm', { name }),
      confirmText: t('gitView.remoteRemove'),
      danger: true,
      onConfirm: async () => {
        setBusy(true);
        try {
          const result = await gitRemoteRemove(root, name);
          if (!result || !result.success) {
            showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
            return;
          }
          showToast(t('gitView.remoteRemoved', { name }), 'success');
          await afterChange();
        } finally {
          setBusy(false);
        }
      },
    });
  });

  overlay.querySelector('#gitRemoteAddBtn').addEventListener('click', async () => {
    const name = nameInput.value.trim();
    const url = urlInput.value.trim();
    if (!name || !url) {
      (name ? urlInput : nameInput).focus();
      return;
    }
    setBusy(true);
    try {
      const result = await gitRemoteAdd(root, name, url);
      if (!result || !result.success) {
        showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
        return;
      }
      nameInput.value = '';
      urlInput.value = '';
      showToast(t('gitView.remoteAdded', { name }), 'success');
      await afterChange();
    } finally {
      setBusy(false);
    }
  });

  refreshList();
}

/**
 * .gitignore 规则管理弹窗：查看现有规则、删除、追加新规则
 */
async function showIgnoreDialog() {
  closeMoreMenu();
  if (!state.repo || state.busy) return;
  const root = state.repo.root;
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay show';
  overlay.innerHTML = `
    <div class="modal-container git-ignore-dialog">
      <div class="modal-title">${escapeHtml(t('gitView.ignoreManageTitle'))}</div>
      <div class="git-ignore-toolbar">
        <button class="git-ignore-edit-btn" id="gitIgnoreEditBtn" type="button">${escapeHtml(t('gitView.ignoreEditRaw'))}</button>
      </div>
      <div class="git-ignore-list"><div class="git-branch-empty">${escapeHtml(t('gitView.loading'))}</div></div>
      <div class="git-ignore-add">
        <input class="modal-input" id="gitIgnoreInput" type="text" placeholder="${escapeHtml(t('gitView.ignoreAddPlaceholder'))}" autocomplete="off" spellcheck="false">
      </div>
      <div class="git-ignore-editor" id="gitIgnoreEditor" style="display:none;">
        <textarea class="git-ignore-textarea" id="gitIgnoreTextarea" spellcheck="false"></textarea>
        <div class="git-ignore-editor-actions">
          <button class="git-worktree-prune-btn" id="gitIgnoreCancelEdit" type="button">${escapeHtml(t('gitView.ignoreBack'))}</button>
          <button class="git-ignore-add-btn" id="gitIgnoreSaveBtn" type="button">${escapeHtml(t('gitView.ignoreSave'))}</button>
        </div>
      </div>
      <div class="modal-actions">
        <button class="modal-btn-cancel" type="button">${escapeHtml(t('gitView.cancel'))}</button>
        <button class="git-ignore-add-btn" id="gitIgnoreAddBtn" type="button">${escapeHtml(t('gitView.ignoreAdd'))}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  const close = () => overlay.remove();
  attachDialogClose(overlay, close);
  overlay.querySelector('.modal-btn-cancel').addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });

  const list = overlay.querySelector('.git-ignore-list');
  const input = overlay.querySelector('#gitIgnoreInput');
  const addBox = overlay.querySelector('.git-ignore-add');
  const addBtn = overlay.querySelector('#gitIgnoreAddBtn');
  const toolbar = overlay.querySelector('.git-ignore-toolbar');
  const editor = overlay.querySelector('#gitIgnoreEditor');
  const textarea = overlay.querySelector('#gitIgnoreTextarea');
  let rawContent = '';

  const refreshList = async () => {
    const result = await gitIgnoreList(root);
    if (!result || !result.success) {
      list.innerHTML = `<div class="git-branch-empty">${escapeHtml((result && result.error) || t('gitView.ignoreLoadFailed'))}</div>`;
      return;
    }
    rawContent = typeof result.content === 'string' ? result.content : '';
    const rules = Array.isArray(result.rules) ? result.rules : [];
    if (rules.length === 0) {
      list.innerHTML = `<div class="git-branch-empty">${escapeHtml(t('gitView.ignoreEmpty'))}</div>`;
      return;
    }
    list.innerHTML = rules.map(rule => `
      <div class="git-ignore-row">
        <code class="git-ignore-pattern">${escapeHtml(rule.text.trim())}</code>
        <button class="git-ignore-action danger" type="button" data-ignore-line="${rule.line}" data-ignore-text="${escapeHtml(rule.text.trim())}">${escapeHtml(t('gitView.ignoreRemove'))}</button>
      </div>`).join('');
  };

  const setEditing = (editing) => {
    editor.style.display = editing ? '' : 'none';
    list.style.display = editing ? 'none' : '';
    addBox.style.display = editing ? 'none' : '';
    toolbar.style.display = editing ? 'none' : '';
    addBtn.style.display = editing ? 'none' : '';
    if (editing) {
      textarea.value = rawContent;
      textarea.focus();
    }
  };

  overlay.querySelector('#gitIgnoreEditBtn').addEventListener('click', () => setEditing(true));
  overlay.querySelector('#gitIgnoreCancelEdit').addEventListener('click', () => setEditing(false));
  overlay.querySelector('#gitIgnoreSaveBtn').addEventListener('click', async () => {
    setBusy(true);
    try {
      const result = await gitIgnoreSave(root, textarea.value);
      if (!result || !result.success) {
        showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
        return;
      }
      showToast(t('gitView.ignoreSaved'), 'success');
      setEditing(false);
      await refreshList();
      await loadGitStatus({ silent: true });
    } finally {
      setBusy(false);
    }
  });

  list.addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-ignore-line]');
    if (!btn) return;
    const line = Number(btn.dataset.ignoreLine);
    const pattern = btn.dataset.ignoreText || '';
    if (!Number.isInteger(line)) return;
    setBusy(true);
    try {
      const result = await gitIgnoreRemove(root, line);
      if (!result || !result.success) {
        showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
        return;
      }
      showToast(t('gitView.ignoreRemoved', { pattern }), 'success');
      await refreshList();
      await loadGitStatus({ silent: true });
    } finally {
      setBusy(false);
    }
  });

  const addRule = async () => {
    const pattern = input.value.trim();
    if (!pattern) {
      input.focus();
      return;
    }
    setBusy(true);
    try {
      const result = await gitAddIgnore(root, pattern);
      if (!result || !result.success) {
        showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
        return;
      }
      if (result.added) {
        input.value = '';
        showToast(t('gitView.ignoreAddDone'), 'success');
      } else {
        showToast(t('gitView.ignoreExists'));
      }
      await refreshList();
      await loadGitStatus({ silent: true });
    } finally {
      setBusy(false);
    }
  };

  overlay.querySelector('#gitIgnoreAddBtn').addEventListener('click', addRule);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      addRule();
    }
  });

  refreshList();
}

/**
 * .git/info/exclude 编辑弹窗：只影响本机，不进入版本库
 */
async function showExcludeDialog() {
  closeMoreMenu();
  if (!state.repo || state.busy) return;
  const root = state.repo.root;
  const loaded = await gitExcludeGet(root);
  if (!loaded || !loaded.success) {
    showToast((loaded && loaded.error) || t('gitView.ignoreLoadFailed'), 'error');
    return;
  }
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay show';
  overlay.innerHTML = `
    <div class="modal-container git-ignore-dialog">
      <div class="modal-title">${escapeHtml(t('gitView.excludeTitle'))}</div>
      <div class="git-exclude-hint">${escapeHtml(t('gitView.excludeHint'))}</div>
      <textarea class="git-ignore-textarea" id="gitExcludeTextarea" spellcheck="false"></textarea>
      <div class="modal-actions">
        <button class="modal-btn-cancel" type="button">${escapeHtml(t('gitView.cancel'))}</button>
        <button class="git-ignore-add-btn" id="gitExcludeSaveBtn" type="button">${escapeHtml(t('gitView.ignoreSave'))}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const textarea = overlay.querySelector('#gitExcludeTextarea');
  textarea.value = typeof loaded.content === 'string' ? loaded.content : '';
  const close = () => overlay.remove();
  attachDialogClose(overlay, close);
  overlay.querySelector('.modal-btn-cancel').addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });
  overlay.querySelector('#gitExcludeSaveBtn').addEventListener('click', async () => {
    setBusy(true);
    try {
      const result = await gitExcludeSave(root, textarea.value);
      if (!result || !result.success) {
        showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
        return;
      }
      showToast(t('gitView.excludeSaved'), 'success');
      close();
      await loadGitStatus({ silent: true });
    } finally {
      setBusy(false);
    }
  });
}

/**
 * Worktree 管理弹窗：列表、新增、移除、清理失效记录
 */
async function showWorktreeDialog() {
  closeMoreMenu();
  if (!state.repo || state.busy) return;
  const root = state.repo.root;
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay show';
  overlay.innerHTML = `
    <div class="modal-container git-worktree-dialog">
      <div class="modal-title">${escapeHtml(t('gitView.worktreeManageTitle'))}</div>
      <div class="git-worktree-list"><div class="git-branch-empty">${escapeHtml(t('gitView.loading'))}</div></div>
      <div class="git-worktree-add">
        <input class="modal-input" id="gitWorktreePath" type="text" placeholder="${escapeHtml(t('gitView.worktreePathPlaceholder'))}" autocomplete="off" spellcheck="false">
        <input class="modal-input" id="gitWorktreeRef" type="text" placeholder="${escapeHtml(t('gitView.worktreeRefPlaceholder'))}" autocomplete="off" spellcheck="false">
        <input class="modal-input" id="gitWorktreeBranch" type="text" placeholder="${escapeHtml(t('gitView.worktreeBranchPlaceholder'))}" autocomplete="off" spellcheck="false">
      </div>
      <div class="modal-actions">
        <button class="modal-btn-cancel" type="button">${escapeHtml(t('gitView.cancel'))}</button>
        <button class="git-worktree-prune-btn" id="gitWorktreePruneBtn" type="button">${escapeHtml(t('gitView.worktreePrune'))}</button>
        <button class="git-ignore-add-btn" id="gitWorktreeAddBtn" type="button">${escapeHtml(t('gitView.worktreeAdd'))}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  const close = () => overlay.remove();
  attachDialogClose(overlay, close);
  overlay.querySelector('.modal-btn-cancel').addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });

  const list = overlay.querySelector('.git-worktree-list');
  const pathInput = overlay.querySelector('#gitWorktreePath');
  const refInput = overlay.querySelector('#gitWorktreeRef');
  const branchInput = overlay.querySelector('#gitWorktreeBranch');

  const refreshList = async () => {
    const result = await gitWorktrees(root);
    if (!result || !result.success) {
      list.innerHTML = `<div class="git-branch-empty">${escapeHtml((result && result.error) || t('gitView.worktreeLoadFailed'))}</div>`;
      return;
    }
    const items = Array.isArray(result.worktrees) ? result.worktrees : [];
    if (items.length === 0) {
      list.innerHTML = `<div class="git-branch-empty">${escapeHtml(t('gitView.worktreeEmpty'))}</div>`;
      return;
    }
    list.innerHTML = items.map(item => {
      const label = item.branch || (item.detached ? t('gitView.worktreeDetached') : item.head.slice(0, 7));
      const lockBadge = item.locked
        ? `<span class="git-worktree-main" title="${escapeHtml(item.lockReason || '')}">${escapeHtml(t('gitView.worktreeLockedBadge'))}</span>`
        : '';
      return `
        <div class="git-worktree-row" data-worktree-path="${escapeHtml(item.path)}">
          <div class="git-worktree-info">
            <div class="git-worktree-name">
              ${escapeHtml(item.name)}
              ${item.main ? `<span class="git-worktree-main">${escapeHtml(t('gitView.worktreeMainBadge'))}</span>` : ''}
              ${lockBadge}
            </div>
            <div class="git-worktree-meta">${escapeHtml(label)}</div>
            <div class="git-worktree-path">${escapeHtml(item.path)}</div>
          </div>
          ${item.main ? '' : `
            <div class="git-worktree-row-actions">
              <button class="git-ignore-action" type="button" data-worktree-lock="${escapeHtml(item.path)}" data-worktree-locked="${item.locked ? '1' : '0'}">${escapeHtml(item.locked ? t('gitView.worktreeUnlock') : t('gitView.worktreeLock'))}</button>
              <button class="git-ignore-action danger" type="button" data-worktree-remove="${escapeHtml(item.path)}" data-worktree-locked="${item.locked ? '1' : '0'}">${escapeHtml(t('gitView.worktreeRemove'))}</button>
            </div>`}
        </div>`;
    }).join('');
  };

  const runLock = async (target, locked) => {
    let reason = '';
    if (locked) {
      const value = await showInputDialog(
        t('gitView.worktreeLockTitle'),
        '',
        t('gitView.worktreeLockPlaceholder'),
      );
      if (value === null || value === undefined) return;
      reason = value;
    }
    setBusy(true);
    try {
      const result = await gitWorktreeSetLock(root, target, locked, reason);
      if (!result || !result.success) {
        showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
        return;
      }
      showToast(t(locked ? 'gitView.worktreeLocked' : 'gitView.worktreeUnlocked'), 'success');
      await refreshList();
    } finally {
      setBusy(false);
    }
  };

  const runRemove = async (target, force) => {
    setBusy(true);
    try {
      const result = await gitWorktreeRemove(root, target, force);
      if (!result || !result.success) {
        if (!force) {
          confirmModal({
            title: t('gitView.worktreeRemoveForceTitle'),
            message: t('gitView.worktreeRemoveForceConfirm', { path: target }),
            confirmText: t('gitView.worktreeRemoveForce'),
            danger: true,
            onConfirm: () => runRemove(target, true),
          });
          return;
        }
        showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
        return;
      }
      showToast(t('gitView.worktreeRemoved'), 'success');
      await refreshList();
    } finally {
      setBusy(false);
    }
  };

  list.addEventListener('click', (event) => {
    const lockBtn = event.target.closest('[data-worktree-lock]');
    if (lockBtn) {
      const target = lockBtn.dataset.worktreeLock;
      if (!target) return;
      const locked = lockBtn.dataset.worktreeLocked === '1';
      if (!locked) {
        runLock(target, true);
        return;
      }
      confirmModal({
        title: t('gitView.worktreeUnlock'),
        message: t('gitView.worktreeUnlockConfirm', { path: target }),
        confirmText: t('gitView.worktreeUnlock'),
        onConfirm: () => runLock(target, false),
      });
      return;
    }

    const btn = event.target.closest('[data-worktree-remove]');
    if (!btn) return;
    const target = btn.dataset.worktreeRemove;
    if (!target) return;
    if (btn.dataset.worktreeLocked === '1') {
      showToast(t('gitView.worktreeLockedRemoveHint'), 'error');
      return;
    }
    confirmModal({
      title: t('gitView.worktreeRemoveTitle'),
      message: t('gitView.worktreeRemoveConfirm', { path: target }),
      confirmText: t('gitView.worktreeRemove'),
      danger: true,
      onConfirm: () => runRemove(target, false),
    });
  });

  overlay.querySelector('#gitWorktreeAddBtn').addEventListener('click', async () => {
    const target = pathInput.value.trim();
    if (!target) {
      pathInput.focus();
      return;
    }
    setBusy(true);
    try {
      const result = await gitWorktreeAdd(root, target, {
        ref: refInput.value.trim(),
        branch: branchInput.value.trim(),
      });
      if (!result || !result.success) {
        showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
        return;
      }
      pathInput.value = '';
      refInput.value = '';
      branchInput.value = '';
      showToast(t('gitView.worktreeAdded'), 'success');
      await refreshList();
    } finally {
      setBusy(false);
    }
  });

  overlay.querySelector('#gitWorktreePruneBtn').addEventListener('click', async () => {
    setBusy(true);
    try {
      const result = await gitWorktreePrune(root);
      if (!result || !result.success) {
        showToast((result && result.error) || t('gitView.operationFailed', { message: '' }), 'error');
        return;
      }
      showToast(t('gitView.worktreePruned'), 'success');
      await refreshList();
    } finally {
      setBusy(false);
    }
  });

  refreshList();
}

/**
 * Reflog 恢复弹窗：查看操作记录（检索 + 分批渲染），支持查看提交、建分支、重置找回。
 * Agent 端最多返回最近 200 条，前端每页渲染 50 条。
 */
const REFLOG_PAGE_SIZE = 50;
const REFLOG_MAX_ENTRIES = 200;

async function showReflogDialog() {
  closeMoreMenu();
  if (!state.repo || state.busy) return;
  const root = state.repo.root;
  const result = await gitReflog(root, REFLOG_MAX_ENTRIES);
  if (!result || !result.success) {
    showToast((result && result.error) || t('gitView.reflogLoadFailed'), 'error');
    return;
  }
  const entries = Array.isArray(result.entries) ? result.entries : [];
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay show';
  overlay.innerHTML = `
    <div class="modal-container git-reflog-dialog">
      <div class="modal-title">${escapeHtml(t('gitView.reflogTitle'))}</div>
      <div class="git-reflog-search-wrap">
        <div class="git-search-field">
          <input class="git-reflog-search" type="text" autocomplete="off"
            placeholder="${escapeHtml(t('gitView.reflogSearchPlaceholder'))}"
            aria-label="${escapeHtml(t('gitView.reflogSearchPlaceholder'))}" />
          <button class="git-search-clear" type="button" data-search-clear title="${escapeHtml(t('gitView.clearSearchInput'))}" aria-label="${escapeHtml(t('gitView.clearSearchInput'))}" style="display:none;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
          </button>
        </div>
      </div>
      <div class="git-reflog-list" id="gitReflogList"></div>
      <div class="modal-actions">
        <button class="modal-btn-cancel" type="button">${escapeHtml(t('gitView.cancel'))}</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  const list = overlay.querySelector('#gitReflogList');
  const searchInput = overlay.querySelector('.git-reflog-search');
  const close = () => overlay.remove();
  attachDialogClose(overlay, close);

  let query = '';
  let shownCount = REFLOG_PAGE_SIZE;

  const filteredEntries = () => {
    if (!query) return entries;
    return entries.filter((entry) => {
      const haystack = [entry.subject, entry.selector, entry.shortHash, entry.hash]
        .filter(Boolean).join(' ').toLowerCase();
      return haystack.includes(query);
    });
  };

  const renderEntries = ({ preserveScroll = false } = {}) => {
    const prevScroll = preserveScroll ? list.scrollTop : 0;
    if (entries.length === 0) {
      list.innerHTML = `<div class="git-branch-empty">${escapeHtml(t('gitView.reflogEmpty'))}</div>`;
      return;
    }
    const visible = filteredEntries();
    if (visible.length === 0) {
      list.innerHTML = `<div class="git-branch-empty">${escapeHtml(t('gitView.reflogNoMatch'))}</div>`;
      return;
    }

    const page = visible.slice(0, shownCount);
    let html = page.map(entry => `
      <div class="git-reflog-row" data-reflog-hash="${escapeHtml(entry.hash)}">
        <div class="git-reflog-info">
          <div class="git-reflog-subject">${escapeHtml(entry.subject || entry.selector)}</div>
          <div class="git-reflog-meta">
            <code>${escapeHtml(entry.shortHash)}</code>
            <span>${escapeHtml(entry.selector)}</span>
          </div>
        </div>
        <div class="git-reflog-actions">
          <button class="git-ignore-action" type="button" data-reflog-action="view">${escapeHtml(t('gitView.reflogView'))}</button>
          <button class="git-ignore-action" type="button" data-reflog-action="branch">${escapeHtml(t('gitView.reflogBranchHere'))}</button>
          <button class="git-ignore-action danger" type="button" data-reflog-action="reset">${escapeHtml(t('gitView.reflogResetHere'))}</button>
        </div>
      </div>`).join('');

    const rest = visible.length - page.length;
    if (rest > 0) {
      html += `<button class="git-reflog-loadmore" type="button" data-reflog-loadmore>${escapeHtml(t('gitView.reflogLoadMore', { count: rest }))}</button>`;
    }
    if (entries.length >= REFLOG_MAX_ENTRIES) {
      html += `<div class="git-reflog-note">${escapeHtml(t('gitView.reflogTruncated', { count: entries.length }))}</div>`;
    }
    list.innerHTML = html;
    list.scrollTop = prevScroll;
  };

  const loadMore = () => {
    if (shownCount >= filteredEntries().length) return;
    shownCount += REFLOG_PAGE_SIZE;
    renderEntries({ preserveScroll: true });
  };

  searchInput.addEventListener('input', () => {
    query = searchInput.value.trim().toLowerCase();
    shownCount = REFLOG_PAGE_SIZE;
    renderEntries();
  });
  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && searchInput.value) {
      event.stopPropagation();
      searchInput.value = '';
      query = '';
      shownCount = REFLOG_PAGE_SIZE;
      syncSearchClear();
      renderEntries();
    }
  });
  const syncSearchClear = bindSearchClearEl(searchInput, () => {
    query = '';
    shownCount = REFLOG_PAGE_SIZE;
    renderEntries();
  });

  // 滚到接近底部时自动补一页
  list.addEventListener('scroll', () => {
    if (list.scrollTop + list.clientHeight >= list.scrollHeight - 24) loadMore();
  });

  overlay.querySelector('.modal-btn-cancel').addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) {
      close();
      return;
    }
    if (event.target.closest('[data-reflog-loadmore]')) {
      loadMore();
      return;
    }
    const btn = event.target.closest('[data-reflog-action]');
    if (!btn) return;
    const row = btn.closest('[data-reflog-hash]');
    const hash = row && row.dataset.reflogHash;
    if (!hash) return;
    const action = btn.dataset.reflogAction;
    const shortHash = hash.slice(0, 7);
    if (action === 'view') {
      close();
      openCommit(hash);
    } else if (action === 'branch') {
      close();
      createBranchAtCommit(hash);
    } else if (action === 'reset') {
      close();
      showResetDialog(hash, shortHash);
    }
  });

  renderEntries();
}

/**
 * 分支/HEAD 状态签名：只含会让输入区 chip 变旧的信息（仓库、分支、游离 HEAD、领先/落后、进行中操作）
 */
function buildHeadSignature(repo) {
  if (!repo) return 'none';
  return [
    repo.root,
    repo.branch || '',
    repo.head || '',
    repo.detached ? 1 : 0,
    repo.ahead || 0,
    repo.behind || 0,
    repo.operation || '',
  ].join('::');
}

function buildStatusSignature(repo, repos) {
  if (!repo) return `none:${repos.length}`;
  const changes = (repo.changes || [])
    .map((change) => {
      const staged = change.stats && change.stats.staged;
      const unstaged = change.stats && change.stats.unstaged;
      const stagedSig = staged ? `${staged.additions},${staged.deletions}` : '';
      const unstagedSig = unstaged ? `${unstaged.additions},${unstaged.deletions}` : '';
      return `${change.path}:${change.code}:${change.staged ? 1 : 0}:${change.unstaged ? 1 : 0}:${stagedSig}:${unstagedSig}`;
    })
    .join('|');
  return [
    repo.root,
    repo.branch || '',
    repo.ahead || 0,
    repo.behind || 0,
    repo.operation || '',
    changes,
  ].join('::');
}

function stopAutoRefresh() {
  if (state.autoRefreshTimer) {
    clearInterval(state.autoRefreshTimer);
    state.autoRefreshTimer = null;
  }
}

function startAutoRefresh() {
  stopAutoRefresh();
  state.autoRefreshTimer = setInterval(() => {
    if (!isGitMode() || document.hidden) return;
    if (state.busy || state.loading || state.view !== 'changes') return;
    if (state.moreOpen || state.reposOpen || state.branchesOpen) return;
    if (document.querySelector('.modal-overlay')) return;
    loadGitStatus({ silent: true, auto: true });
  }, 5000);
}

async function doCheckout(branch) {
  if (!state.repo || state.busy) return;
  closeBranchMenu();
  setBusy(true);
  try {
    const result = await gitCheckout(state.repo.root, branch);
    if (!result.success) {
      showToast(result.error || t('gitView.operationFailed', { message: '' }), 'error');
      return;
    }
    showToast(t('gitView.checkoutSuccess', { branch }), 'success');
    state.historyLoaded = false;
    state.history = [];
    await loadGitStatus({ silent: true });
    refreshBranchManageDialog();
  } finally {
    setBusy(false);
  }
}

function requestCheckout(branch) {
  if (!state.repo || !branch) return;
  if (!state.branchDetached && branch === state.branchCurrent) {
    closeBranchMenu();
    return;
  }
  const { staged, unstaged } = changeGroups();
  const dirty = state.changes.length > 0 || staged.length > 0 || unstaged.length > 0;
  closeBranchMenu();
  if (!dirty) {
    doCheckout(branch);
    return;
  }
  confirmModal({
    title: t('gitView.checkoutTitle'),
    message: t('gitView.checkoutDirtyMessage', { branch }),
    confirmText: t('gitView.checkoutConfirm'),
    onConfirm: () => doCheckout(branch),
  });
}

function viewMemoryKey(sessionId) {
  return sessionId ? GIT_VIEW_MEMORY_PREFIX + sessionId : '';
}

function persistViewPreference(view) {
  const key = viewMemoryKey(panelState.activeSessionId || '');
  if (!key) return;
  try {
    const pending = globalThis.chrome?.storage?.local?.set({ [key]: view });
    if (pending && typeof pending.catch === 'function') pending.catch(() => {});
  } catch {
    // 偏好写不进去只是没有记忆，不影响视图切换
  }
}

function switchView(view) {
  if (!GIT_VIEWS.has(view)) return;
  viewRestoreToken += 1;
  if (state.view === view) {
    persistViewPreference(view);
    return;
  }
  state.view = view;
  persistViewPreference(view);
  closeContextMenu();
  updateToolbar();
  if (!state.repo) {
    if (!state.gitAvailable) renderEmpty(t('gitView.gitMissing'), { install: true, recheck: true });
    else renderEmpty(t('gitView.noRepo'), { initRepo: true });
    return;
  }
  if (view === 'history') {
    ensureHistoryBranches();
    ensureHistoryAuthors();
    loadHistory();
  } else if (view === 'branches') {
    loadBranchTab({ force: true });
  } else {
    loadGitStatus();
  }
}

function handleListClick(event) {
  if (state.view === 'branches' && handleBranchTabClick(event)) return;
  if (event.target.closest('[data-history-selection-view]')) {
    event.stopPropagation();
    openHistorySelectionDiff();
    return;
  }
  if (event.target.closest('[data-history-selection-clear]')) {
    event.stopPropagation();
    state.historySelection = [];
    state.historySelectionAnchor = '';
    updateHistorySelectionView();
    return;
  }

  const commitItem = event.target.closest('.git-commit-item');
  if (commitItem && commitItem.dataset.hash) {
    handleCommitSelectionClick(event, commitItem.dataset.hash);
    return;
  }

  if (event.target.closest('[data-history-more]')) {
    event.stopPropagation();
    loadMoreHistory();
    return;
  }

  const viewBtn = event.target.closest('[data-changes-view]');
  if (viewBtn) {
    event.stopPropagation();
    const next = viewBtn.dataset.changesView;
    if (next && next !== state.changesView) {
      state.changesView = next;
      renderChangesView();
    }
    return;
  }

  const treeDir = event.target.closest('[data-tree-dir]');
  if (treeDir) {
    event.stopPropagation();
    const key = treeDir.dataset.treeDir;
    if (!key) return;
    if (state.collapsedDirs[key]) delete state.collapsedDirs[key];
    else state.collapsedDirs[key] = true;
    renderChangesView();
    return;
  }

  const actionBtn = event.target.closest('.git-change-action, .git-group-btn');
  if (actionBtn) {
    event.stopPropagation();
    const action = actionBtn.dataset.action;
    const item = actionBtn.closest('.git-change-item');
    const group = actionBtn.closest('.git-group');
    const groupName = group ? group.dataset.group : '';

    if (action === 'stage-all') {
      const { unstaged } = changeGroups();
      runStage(unstaged.map(change => change.path));
      return;
    }
    if (action === 'unstage-all') {
      const { staged } = changeGroups();
      runUnstage(staged.map(change => change.path));
      return;
    }
    if (!item) return;

    const path = item.dataset.path;
    if (action === 'stage' || action === 'unstage' || action === 'discard') {
      runChangeAction(action, path, groupName || item.dataset.group);
    } else if (action === 'ours' || action === 'theirs') {
      runResolveConflict(path, action);
    }
    return;
  }

  const item = event.target.closest('.git-change-item');
  if (!item) return;
  const change = findChange(item.dataset.path, item.dataset.group);
  if (change) openDiff(change, item.dataset.group);
}

function init() {
  if (state.initialized) return;
  state.initialized = true;
  loadCommitHistory();

  // 会话维度记忆：切会话后 Git 要回到该会话上次选中的仓库。
  // 多个会话共用同一工作目录时 workspace-panel 不会重新进入 Git 视图，
  // 所以这里必须自己监听（启动水合完成同理）。
  const onSessionChanged = async (event) => {
    const sessionId = event?.detail?.sessionId || panelState.activeSessionId || '';
    try {
      // 同工作目录且文件/Git 主视图不变时，workspace-panel 会提前返回；
      // 这里仍需恢复该会话的更改/历史/分支，再对齐仓库。
      await restoreViewPreference();
      if (sessionId !== (panelState.activeSessionId || '')) return;
      await syncRepoToSession(sessionId);
    } catch {
      // 对齐失败只影响会话偏好和仓库选择，不影响 Git 其它功能
    }
  };
  document.addEventListener('session-switched', onSessionChanged);
  document.addEventListener('session-hydrated', onSessionChanged);

  const content = $('workspacePanelContent');
  if (content) {
    content.addEventListener('click', handleListClick);
    // Shift+单击用于范围多选：拦掉 mousedown 默认行为，避免浏览器顺带把仓库文字选中
    content.addEventListener('mousedown', (event) => {
      if (event.shiftKey && event.target.closest('.git-commit-item, .git-branch-tab-row')) event.preventDefault();
    });
    content.addEventListener('input', (event) => {
      if (event.target.id !== 'gitBranchTabSearch') return;
      state.branchTabQuery = event.target.value;
      toggleSearchClear(event.target);
      renderBranchTabList();
    });
    content.addEventListener('keydown', (event) => {
      if (event.target.id !== 'gitBranchTabSearch' || event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (event.target.value) clearBranchTabSearch();
      else {
        state.branchTabSelection = [];
        state.branchTabSelectionAnchor = '';
        updateBranchTabSelection();
      }
    });
    // 双击提交才进入变更预览；单击留给多选
    content.addEventListener('dblclick', (event) => {
      const commitItem = event.target.closest('.git-commit-item');
      if (commitItem && commitItem.dataset.hash) openCommit(commitItem.dataset.hash);
    });
    content.addEventListener('contextmenu', (event) => {
      const branchRow = event.target.closest('.git-branch-tab-row');
      if (branchRow) {
        openBranchTabMenu(event, branchRow.dataset.branchTabKey);
        return;
      }
      // 历史提交：右键直接给出与提交详情相同的一组操作
      const commitItem = event.target.closest('.git-commit-item');
      if (commitItem) {
        openCommitContextMenu(event, commitItem.dataset.hash);
        return;
      }
      const item = event.target.closest('.git-change-item');
      if (!item) return;
      openChangeContextMenu(event, item);
    });
  }

  const refreshBtn = $('gitRefreshBtn');
  if (refreshBtn) {
    refreshBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      if (state.view === 'history') loadHistory({ force: true });
      else if (state.view === 'branches') loadBranchTab({ force: true });
      else loadGitStatus();
    });
  }

  const stageAllBtn = $('gitStageAllBtn');
  if (stageAllBtn) {
    stageAllBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      const { unstaged } = changeGroups();
      runStage(unstaged.map(change => change.path));
    });
  }

  [
    ['gitFetchBtn', 'fetch'],
    ['gitPullBtn', 'pull'],
    ['gitPushBtn', 'push'],
  ].forEach(([id, action]) => {
    const btn = $(id);
    if (!btn) return;
    btn.addEventListener('click', (event) => {
      event.stopPropagation();
      runRemoteAction(action);
    });
  });

  const moreBtn = $('gitMoreBtn');
  if (moreBtn) {
    moreBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      toggleMoreMenu();
    });
  }

  const moreMenu = $('gitMoreMenu');
  if (moreMenu) {
    // 鼠标移入分组项：自动展开对应二级菜单（互斥），省去先点一级再点二级；
    // 移入非分组项（普通菜单项、分隔线、空白）时收起已展开的二级菜单
    moreMenu.addEventListener('mouseover', (event) => {
      if (!moreMenu.contains(event.target)) return;
      const group = event.target.closest('.git-more-group');
      if (!group) {
        if (activeMoreFlyout) closeMoreFlyout();
        return;
      }
      clearFlyoutCloseTimer();
      openMoreFlyout(group.dataset.moreGroup);
    });
    // 鼠标离开一级菜单：延时收起，留出跨越间隙移入二级菜单的时间
    moreMenu.addEventListener('mouseleave', () => {
      clearFlyoutCloseTimer();
      flyoutCloseTimer = setTimeout(closeMoreFlyout, 120);
    });
    // 一级菜单滚动时收起二级菜单（触发项位置已变，避免错位）
    moreMenu.addEventListener('scroll', closeMoreFlyout);
    // 点击分组项也展开（触屏 / 无悬停场景兜底）
    moreMenu.addEventListener('click', (event) => {
      event.stopPropagation();
      const group = event.target.closest('.git-more-group');
      if (!group || !moreMenu.contains(group)) return;
      clearFlyoutCloseTimer();
      openMoreFlyout(group.dataset.moreGroup);
    });
  }

  // 二级菜单：移入保持展开，移出延时收起
  document.querySelectorAll('.git-more-children').forEach((children) => {
    children.addEventListener('mouseenter', clearFlyoutCloseTimer);
    children.addEventListener('mouseleave', () => {
      clearFlyoutCloseTimer();
      flyoutCloseTimer = setTimeout(closeMoreFlyout, 120);
    });
  });

  [
    ['gitMoreStashSave', handleStashSave],
    ['gitMoreStashList', showStashDialog],
    ['gitMoreTags', showTagDialog],
    ['gitMorePullRebase', () => {
      closeMoreMenu();
      runRemoteAction('pull', { strategy: 'rebase' });
    }],
    ['gitMorePullFf', () => {
      closeMoreMenu();
      runRemoteAction('pull', { strategy: 'ff-only' });
    }],
    ['gitMorePushForce', confirmForcePush],
    ['gitMorePushTo', showPushDialog],
    ['gitMoreSquash', showSquashDialog],
    ['gitMoreRemotes', showRemoteDialog],
    ['gitMoreWorktrees', showWorktreeDialog],
    ['gitMoreIgnore', showIgnoreDialog],
    ['gitMoreExclude', showExcludeDialog],
    ['gitMoreReflog', showReflogDialog],
    ['gitMoreUndoCommit', confirmUndoCommit],
    ['gitMoreDiscardAll', confirmDiscardAll],
    ['gitMoreCleanUntracked', confirmCleanUntracked],
  ].forEach(([id, handler]) => {
    const btn = $(id);
    if (!btn) return;
    btn.addEventListener('click', (event) => {
      event.stopPropagation();
      handler();
    });
  });

  const amendCheckbox = $('gitAmendCheckbox');
  if (amendCheckbox) {
    amendCheckbox.addEventListener('change', () => handleAmendToggle(amendCheckbox.checked));
  }

  window.addEventListener('focus', () => {
    if (!isGitMode() || state.busy || state.view !== 'changes') return;
    loadGitStatus({ silent: true, auto: true });
  });

  // 面板宽度变化时重新夹紧更多菜单，避免 fixed 定位停留在旧位置
  window.addEventListener('resize', () => {
    if (state.moreOpen) positionMoreMenu();
    if (activeMoreFlyout) {
      const group = document.querySelector(`.git-more-group[data-more-group="${activeMoreFlyout}"]`);
      const children = document.querySelector(`.git-more-children[data-more-children="${activeMoreFlyout}"]`);
      if (group && children) positionMoreFlyout(children, group);
    }
    if (state.reposOpen) clampRepoMenuWidth();
    layoutCommitActions($('workspacePreviewContent'));
    resizeCommitInput();
  });
  observeCommitActionsLayout();

  const repoBtn = $('gitRepoBtn');
  if (repoBtn) {
    repoBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      toggleRepoMenu();
    });
  }

  const repoMenu = $('gitRepoMenu');
  if (repoMenu) {
    repoMenu.addEventListener('click', (event) => {
      event.stopPropagation();
      const repoItem = event.target.closest('[data-repo]');
      if (repoItem) selectRepo(repoItem.dataset.repo);
    });
  }

  const changesTab = $('gitTabChanges');
  if (changesTab) {
    changesTab.addEventListener('click', (event) => {
      event.stopPropagation();
      switchView('changes');
    });
  }
  const historyTab = $('gitTabHistory');
  if (historyTab) {
    historyTab.addEventListener('click', (event) => {
      event.stopPropagation();
      switchView('history');
    });
  }
  const branchesTab = $('gitTabBranches');
  if (branchesTab) {
    branchesTab.addEventListener('click', (event) => {
      event.stopPropagation();
      switchView('branches');
    });
  }

  const branchBtn = $('gitBranchBtn');
  if (branchBtn) {
    branchBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      toggleBranchMenu();
    });
  }

  const branchMenu = $('gitBranchMenu');
  if (branchMenu) {
    branchMenu.addEventListener('click', (event) => {
      event.stopPropagation();
      const remoteItem = event.target.closest('[data-remote-ref]');
      if (remoteItem) {
        requestCheckoutRemote(remoteItem.dataset.remoteRef);
        return;
      }
      const branchItem = event.target.closest('.git-branch-item');
      if (branchItem) requestCheckout(branchItem.dataset.branch);
    });
  }

  const createBranchBtn = $('gitCreateBranchBtn');
  if (createBranchBtn) {
    createBranchBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      promptCreateBranch();
    });
  }

  const manageBranchesBtn = $('gitManageBranchesBtn');
  if (manageBranchesBtn) {
    manageBranchesBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      showBranchManageDialog();
    });
  }

  const historySearch = $('gitHistorySearch');
  if (historySearch) {
    const applySearch = () => {
      if (!state.repo || state.busy) return;
      state.historyQuery = historySearch.value;
      state.historyLoaded = false;
      state.historyLimit = HISTORY_LIMIT;
      state.historyHasMore = false;
      updateHistoryClearButton();
      if (state.view === 'history') loadHistory({ force: true });
    };
    const syncClear = bindSearchClear('gitHistorySearch', () => {
      if (state.historySearchTimer) {
        clearTimeout(state.historySearchTimer);
        state.historySearchTimer = null;
      }
      applySearch();
    });
    historySearch.addEventListener('input', () => {
      if (state.historySearchTimer) clearTimeout(state.historySearchTimer);
      state.historySearchTimer = setTimeout(() => {
        state.historySearchTimer = null;
        applySearch();
      }, 250);
    });
    historySearch.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        if (state.historySearchTimer) {
          clearTimeout(state.historySearchTimer);
          state.historySearchTimer = null;
        }
        applySearch();
      } else if (event.key === 'Escape') {
        historySearch.value = '';
        syncClear();
        applySearch();
      }
    });
  }

  const historyBranchSelect = $('gitHistoryBranch');
  if (historyBranchSelect) {
    historyBranchSelect.addEventListener('change', () => {
      state.historyBranch = historyBranchSelect.value;
      reloadHistory();
    });
  }

  const historyAuthorSelect = $('gitHistoryAuthor');
  if (historyAuthorSelect) {
    historyAuthorSelect.addEventListener('change', () => {
      state.historyAuthor = historyAuthorSelect.value;
      reloadHistory();
    });
  }

  const historySince = $('gitHistorySince');
  const historyUntil = $('gitHistoryUntil');
  const applyDateRange = () => {
    state.historySince = historySince ? historySince.value : '';
    state.historyUntil = historyUntil ? historyUntil.value : '';
    reloadHistory();
  };
  if (historySince) historySince.addEventListener('change', applyDateRange);
  if (historyUntil) historyUntil.addEventListener('change', applyDateRange);

  const historyClear = $('gitHistoryClear');
  if (historyClear) {
    historyClear.addEventListener('click', () => {
      clearHistorySearch();
      state.historyLoaded = false;
      if (state.view === 'history') loadHistory({ force: true });
    });
  }

  const historyFilterToggle = $('gitHistoryFilterToggle');
  if (historyFilterToggle) {
    historyFilterToggle.addEventListener('click', () => toggleHistoryFilters());
  }

  const previewContent = $('workspacePreviewContent');
  if (previewContent) {
    previewContent.addEventListener('click', (event) => {
      // 点到溢出区外时收起提交操作的溢出菜单
      const inActions = event.target.closest('[data-actions-row], [data-actions-overflow]');
      if (!inActions) closeCommitActionsOverflow(previewContent);

      const moreTrigger = event.target.closest('[data-actions-more]');
      if (moreTrigger) {
        event.stopPropagation();
        toggleCommitActionsOverflow(previewContent);
        return;
      }
      const btn = event.target.closest('[data-commit-action]');
      if (!btn || !state.repo) return;
      closeCommitActionsOverflow(previewContent);
      const hash = btn.dataset.hash;
      if (!hash) return;
      runCommitAction(btn.dataset.commitAction, hash);
    });
  }

  // diff 预览头部的上一个 / 下一个变更文件
  const prevDiffBtn = $('workspacePreviewPrevDiffBtn');
  if (prevDiffBtn) {
    prevDiffBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      navigateDiff(-1);
    });
  }
  const nextDiffBtn = $('workspacePreviewNextDiffBtn');
  if (nextDiffBtn) {
    nextDiffBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      navigateDiff(1);
    });
  }
  const sourceBtn = $('workspacePreviewSourceBtn');
  if (sourceBtn) {
    sourceBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      openSourceForCurrentDiff();
    });
  }
  const locateDiffBtn = $('workspacePreviewLocateBtn');
  if (locateDiffBtn) {
    locateDiffBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      const target = currentDiffTarget();
      if (target) locateInWorkdir(target.path);
    });
  }

  const conflictContinueBtn = $('gitConflictContinue');
  if (conflictContinueBtn) {
    conflictContinueBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      handleContinueOperation();
    });
  }

  const conflictAbortBtn = $('gitConflictAbort');
  if (conflictAbortBtn) {
    conflictAbortBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      confirmAbortOperation();
    });
  }

  const branchSearch = $('gitBranchSearch');
  if (branchSearch) {
    const clearBranchQuery = () => {
      state.branchQuery = '';
      renderBranchMenu();
    };
    const syncClear = bindSearchClear('gitBranchSearch', clearBranchQuery);
    branchSearch.addEventListener('input', () => {
      state.branchQuery = branchSearch.value;
      renderBranchMenu();
    });
    branchSearch.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      // Esc 优先清空检索内容，已经没有内容时才关闭菜单
      if (branchSearch.value) {
        branchSearch.value = '';
        syncClear();
        clearBranchQuery();
        return;
      }
      closeBranchMenu();
    });
  }

  const repoSearch = $('gitRepoSearch');
  if (repoSearch) {    const clearRepoQuery = () => {
      state.repoQuery = '';
      renderRepoMenu();
    };
    const syncClear = bindSearchClear('gitRepoSearch', clearRepoQuery);
    repoSearch.addEventListener('input', () => {
      state.repoQuery = repoSearch.value;
      renderRepoMenu();
    });
    repoSearch.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      if (repoSearch.value) {
        repoSearch.value = '';
        syncClear();
        clearRepoQuery();
        return;
      }
      closeRepoMenu();
    });
  }

  document.addEventListener('click', (event) => {
    if (state.branchesOpen) {
      const branchWrap = $('gitBranchWrap');
      if (branchWrap && !branchWrap.contains(event.target)) closeBranchMenu();
    }
    if (state.reposOpen) {
      const repoWrap = $('gitRepoWrap');
      if (repoWrap && !repoWrap.contains(event.target)) closeRepoMenu();
    }
    if (state.moreOpen) {
      const moreWrap = $('gitMoreWrap');
      if (moreWrap && !moreWrap.contains(event.target)) closeMoreMenu();
    }
    if (state.aiMenuOpen) {
      const aiActions = $('gitAiActions');
      if (aiActions && !aiActions.contains(event.target)) closeAiMenu();
    }
    if (state.contextMenu && !state.contextMenu.contains(event.target)) closeContextMenu();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (state.contextMenu) closeContextMenu();
      closeAiMenu();
      return;
    }
    // 变更 diff 预览：单键快捷键 [ / ] 切换上一个 / 下一个变更文件
    if ((event.key === '[' || event.key === ']')
      && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && !event.isComposing) {
      const overlay = $('workspacePreviewArea');
      const previewVisible = overlay && overlay.style.display !== 'none';
      const navBtn = $('workspacePreviewPrevDiffBtn');
      const navVisible = navBtn && navBtn.style.display !== 'none';
      if (!previewVisible || !navVisible || !diffNavState || diffNavState.list.length < 2) return;
      if (sourceViewerEl || document.querySelector('.modal-overlay.show')) return;
      const target = event.target;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA'
        || target.tagName === 'SELECT' || target.isContentEditable)) return;
      event.preventDefault();
      navigateDiff(event.key === '[' ? -1 : 1);
    }
  });

  const commitBtn = $('gitCommitBtn');
  if (commitBtn) commitBtn.addEventListener('click', () => runCommit());

  const aiGenBtn = $('gitAiGenerateBtn');
  if (aiGenBtn) {
    aiGenBtn.title = t('gitView.aiGenerateTitle');
    aiGenBtn.addEventListener('click', () => {
      closeAiMenu();
      runGenerateCommitMessage();
    });
  }

  const aiMenuBtn = $('gitAiMenuBtn');
  if (aiMenuBtn) {
    aiMenuBtn.title = t('gitView.aiMenuTitle');
    aiMenuBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      toggleAiMenu();
    });
  }

  const aiMenu = $('gitAiMenu');
  if (aiMenu) {
    aiMenu.addEventListener('click', (event) => {
      const item = event.target.closest('[data-ai-action]');
      if (!item) return;
      closeAiMenu();
      if (item.dataset.aiAction === 'generate') runGenerateCommitMessage();
      else if (item.dataset.aiAction === 'configure') showCommitPromptDialog();
    });
  }

  const messageInput = $('gitCommitMessage');
  if (messageInput) {
    messageInput.addEventListener('input', () => updateToolbar());
    messageInput.addEventListener('keydown', (event) => {
      if (event.isComposing) return;

      // 上下键翻看当前仓库的提交信息记忆，行为与聊天输入框一致：
      // 只在首行/末行或已在浏览时接管，多行草稿里正常移动光标。
      if ((event.key === 'ArrowUp' || event.key === 'ArrowDown')
        && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        const nav = resolveHistoryNav({
          key: event.key,
          value: messageInput.value,
          caret: messageInput.selectionStart,
          history: state.commitHistory,
          index: state.commitHistoryIndex,
        });
        if (nav.handled) {
          event.preventDefault();
          state.commitHistoryIndex = nav.index;
          messageInput.value = nav.value;
          messageInput.dispatchEvent(new Event('input'));
          messageInput.setSelectionRange(nav.value.length, nav.value.length);
        }
        return;
      }

      if (event.key === 'Escape' && state.commitHistoryIndex >= 0) {
        state.commitHistoryIndex = -1;
        return;
      }

      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        runCommit();
      }
    });
  }
}

// 切会话时只认最后一次同步结果：异步读存储期间又切走时，旧结果直接丢弃
let repoSyncToken = 0;
let viewRestoreToken = 0;

async function restoreViewPreference() {
  const token = ++viewRestoreToken;
  const sessionId = panelState.activeSessionId || '';
  const key = viewMemoryKey(sessionId);
  if (!key) return;
  const initialView = state.view;
  const result = await storageGetLocal([key]);
  // 读取期间用户已手动切换，或切到了别的会话：旧读取不能覆盖新选择
  if (token !== viewRestoreToken || state.view !== initialView || !isGitMode()
    || sessionId !== (panelState.activeSessionId || '')) return;
  const storedView = result && result[key];
  state.view = GIT_VIEWS.has(storedView) ? storedView : 'changes';
  updateToolbar();
}

/**
 * 把 Git 视图的仓库对齐到指定会话记住的仓库。
 * 记忆仓库已被删除时交给 Agent 回落第一个仓库，回包后 loadGitStatus 会把记忆修正过来。
 * @returns {Promise<boolean>} 是否已经发起状态刷新（调用方不需要再刷新）
 */
async function syncRepoToSession(sessionId) {
  const token = ++repoSyncToken;
  const remembered = await readRememberedRepo(sessionId);
  if (token !== repoSyncToken) return false;
  const next = remembered || '';
  const sameSession = state.rememberedRepoSession === sessionId;
  state.rememberedRepo = remembered;
  state.rememberedRepoSession = sessionId;
  if (sameSession && state.repoRoot === next) return false;
  state.repoRoot = next;
  // 仓库换了，仓库内的历史/分支/目录折叠状态全部作废
  state.historyLoaded = false;
  state.historyRequestId += 1;
  state.loadingHistory = false;
  state.history = [];
  state.historyGraph = false;
  state.collapsedDirs = {};
  state.historySelection = [];
  state.historySelectionAnchor = '';
  clearHistorySearch();
  closeBranchMenu();
  closeRepoMenu();
  if (!isGitMode()) return false;
  // 上一个会话的状态请求可能还在途：等它结束再按当前仓库拉一次，
  // 否则本次刷新会被 loading 直接吞掉，面板停在上一个会话的仓库上
  await waitForStatusIdle();
  if (token !== repoSyncToken) return false;
  // 在途回包可能覆盖过 repoRoot，这里重新落定到本会话的记忆值
  state.repoRoot = next;
  await loadGitStatus({ silent: true });
  return true;
}

/**
 * 进入 Git 视图
 */
export async function showGitView() {
  init();
  await restoreViewPreference();
  const content = $('workspacePanelContent');
  if (content) content.scrollTop = 0;
  startAutoRefresh();
  // 每次进入都按当前会话的记忆仓库加载（面板可能在上一个会话里关掉的）
  if (await syncRepoToSession(panelState.activeSessionId || '')) return;
  await loadGitStatus();
}

/**
 * 离开 Git 视图：收起 diff 预览，避免切回文件列表时残留覆盖层
 */
export function hideGitView() {
  stopAutoRefresh();
  clearHistorySearch();
  closeContextMenu();
  closeBranchMenu();
  closeRepoMenu();
  closeMoreMenu();
  closeAiMenu();
  closeSourceViewer();
  const overlay = $('workspacePreviewArea');
  if (overlay && overlay.dataset.gitDiff === 'true') {
    // Git diff 全屏时离开视图：先走一次全屏切换，复位面板 class、按钮图标和目录挂载点
    if (overlay.classList.contains('fullscreen')) {
      const fullscreenBtn = $('workspacePreviewFullscreenBtn');
      if (fullscreenBtn) fullscreenBtn.click();
    }
    overlay.style.display = 'none';
    delete overlay.dataset.gitDiff;
    delete overlay.dataset.previewPath;
    delete overlay.dataset.previewName;
    const content = $('workspacePreviewContent');
    if (content) content.innerHTML = '';
  }
}

/**
 * 工作目录/会话切换后复位缓存
 * 显示层由调用方负责重新进入视图（showGitView / openPanel），这里只清状态，
 * 避免同一次切换里连发两次状态请求。
 */
export function resetGitView() {
  stopAutoRefresh();
  viewRestoreToken += 1;
  state.repoRoot = '';
  state.repos = [];
  state.repo = null;
  state.changes = [];
  // 仓库记忆只清内存镜像，存储里的值留给 showGitView 按会话重新读取
  state.rememberedRepo = '';
  state.rememberedRepoSession = '';
  state.view = 'changes';
  state.history = [];
  state.historyLoaded = false;
  state.historyRequestId += 1;
  state.branchTabRequestId += 1;
  state.branchTabSelection = [];
  state.branchTabSelectionAnchor = '';
  state.branchTabQuery = '';
  state.branchTabLoading = false;
  state.loadingHistory = false;
  state.historyGraph = false;
  state.historyHasMore = false;
  state.historyLimit = HISTORY_LIMIT;
  state.collapsedDirs = {};
  state.historySelection = [];
  state.historySelectionAnchor = '';
  state.branches = [];
  state.branchesRemotes = [];
  state.lastStatusSignature = '';
  state.amend = false;
  clearHistorySearch();
  state.historyFiltersOpen = false;
  const historySearchWrap = $('gitHistorySearchWrap');
  if (historySearchWrap) historySearchWrap.style.display = 'none';
  const historyFilters = $('gitHistoryFilters');
  if (historyFilters) historyFilters.style.display = 'none';
  const historyFilterToggle = $('gitHistoryFilterToggle');
  if (historyFilterToggle) {
    historyFilterToggle.setAttribute('aria-expanded', 'false');
    const toggleLabel = historyFilterToggle.querySelector('.git-history-filter-toggle-label');
    if (toggleLabel) toggleLabel.textContent = t('gitView.historyExpandFiltersShort');
    historyFilterToggle.title = t('gitView.historyExpandFilters');
  }
  const conflictBanner = $('gitConflictBanner');
  if (conflictBanner) conflictBanner.style.display = 'none';
  closeBranchMenu();
  closeRepoMenu();
  closeMoreMenu();
  closeAiMenu();
  const amendCheckbox = $('gitAmendCheckbox');
  if (amendCheckbox) amendCheckbox.checked = false;
  setCommitHistoryRepo('');
  const messageInput = $('gitCommitMessage');
  if (messageInput) messageInput.value = '';
  resizeCommitInput();
}

/**
 * 外部刷新入口（代理重连、目录变更）
 */
export function refreshGitView() {
  if (!isGitMode()) return;
  if (state.view === 'history') loadHistory({ force: true });
  else loadGitStatus({ silent: true });
}
