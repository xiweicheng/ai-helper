// side_panel/todo-panel.js - 侧边栏待办面板
//
// 入口挂在右侧功能轨道的 todo 槽位（第 5 个），点开为右缘浮层。
// 交互约定：
// - 待办 / 已完成是两个 Tab，一次只渲染一组（折叠分组会把已完成顶到屏幕外，用户根本看不到）；
// - 行内常驻只有「状态圈 + 标题」，编辑/复制/更多在悬停或键盘聚焦时才浮现；
// - 状态切换必须能在「⋯」菜单里看到文字动作，不能只藏在状态圈的点击上；
// - 左侧竖条只代优先级，「处理中」用圈内实心点 + 底色表示（一个位置只说一件事）；
// - 拖拽只在待办 Tab 内生效，插入位置用虚线段提示；
// - 面板底部锁定在输入区上沿，绝不遮住问答输入框。

import { t, registerTranslations, subscribe, applyI18n, initI18n } from '../shared/i18n.js';
import { getSideRailSlot } from './side-rail.js';
import { enablePanelFloat } from './panel-float.js';
import { bindHeaderDblClick } from './panel-fullscreen.js';
import {
  escapeHtml,
  escapeAttr,
  showToast,
  adjustInputHeight,
} from './utils.js';
import { recordTokenUsage } from '../background/token-recorder.js';
import {
  addTodo,
  addTodos,
  updateTodo,
  removeTodo,
  removeTodos,
  restoreTodos,
  cycleTodoStatus,
  setTodoStatus,
  restoreTodo,
  setTodoPriority,
  setTodoLink,
  setNewTodoAtTop,
  reorderActiveTodos,
  moveTodosToTop,
  clearCompletedTodos,
  importTodos,
  getTodoGroups,
  loadTodos,
  subscribeTodos,
} from './todo-manager.js';
import { downloadTodoExport, pickTodoImportFile, readTodoImportFile } from './todo-io.js';
import { openExportOptions, openImportOptions } from './todo-io-dialogs.js';
import { openSplitPreview } from './todo-split-dialog.js';
import { openTodoStats } from './todo-stats-panel.js';
import {
  TODO_STATUS,
  TODO_PRIORITY,
  TODO_SORT,
  nextStatus,
  nextPriority,
  applyTodoView,
  parseTodoSplitResult,
  buildItemDigest,
  selectTodosForExport,
  formatRelativeTime,
  formatDueAt,
  formatDoneStamp,
  isOverdue,
  isLinkOpenable,
  linkLabel,
  restoreTarget,
} from './todo-model.js';
import { callChatCompletion } from '../shared/chat-client.js';
import { readModelConfig, extractModelContent } from './commit-message-generator.js';
import logger from '../shared/logger.js';

registerTranslations('zh', {
  todo: {
    toggleTitle: '待办清单',
    title: '待办清单',
    aiHint: '除了在这里手动操作，也可以直接和 AI 对话：添加待办、维护和管理待办，以及管理定时任务。',
    fillInput: '填入输入框',
    fillInputTitle: '把待办清单填入问答输入框',
    placeholder: '添加待办，回车保存',
    addTitle: '添加',
    empty: '暂无待办',
    emptyHint: '在上方输入后回车即可添加',
    emptyDone: '还没有已完成的待办',
    emptyDoneHint: '把某条标记完成后，它会出现在这里',
    tabActive: '待办',
    tabDone: '已完成',
    progressLabel: '完成 {done} / {total}',
    progressDoing: ' · 处理中 {doing}',
    startDoing: '开始处理',
    markDone: '标记完成',
    backToPending: '退回待办',
    restoreTo: '恢复到{status}',
    undoBar: '已标记完成「{title}」',
    undoAction: '撤销',
    restoredToast: '已恢复到{status}',
    priority: '优先级',
    priorityHigh: '高',
    priorityMedium: '中',
    priorityLow: '低',
    priorityNone: '无',
    priorityTitle: '优先级：{level}',
    addLink: '添加链接',
    editLink: '编辑链接',
    linkPlaceholder: '粘贴链接，回车关联',
    linkSavedToast: '已关联链接',
    linkRemovedToast: '已移除链接',
    linkInvalid: '链接格式不对，仅支持 http/https',
    openLinkTitle: '打开 {host}',
    statusTip: '当前：{status} · 点击切到{next}',
    noteToggle: '备注',
    notePlaceholder: '补充备注（可选）',
    noteSave: '保存',
    noteCancel: '取消',
    editTitleAction: '编辑标题',
    addNote: '添加备注',
    editNote: '编辑备注',
    setDue: '设置截止',
    clearDue: '清除截止',
    delete: '删除',
    deleteConfirmTitle: '删除待办',
    deleteConfirmMsg: '确定删除「{title}」吗？',
    more: '更多操作',
    headerMore: '更多',
    copyItem: '复制本条',
    copyNote: '复制备注',
    pinTop: '置顶',
    pinnedToast: '已置顶',
    searchPlaceholder: '搜索标题或备注',
    sortLabel: '排序方式',
    sortOptionManual: '手动排序',
    sortOptionPriority: '按优先级',
    sortOptionDue: '按截止时间',
    filterOverdue: '逾期',
    filterHigh: '高优先级',
    filterDoing: '处理中',
    emptyFiltered: '没有匹配的待办',
    emptyFilteredHint: '换个关键词或清掉筛选试试',
    batchCount: '已选 {n} 条',
    batchDone: '完成',
    batchCancel: '取消',
    batchDoneToast: '已标记 {n} 条完成',
    batchDeleteConfirmTitle: '删除待办',
    batchDeleteConfirmMsg: '确定删除选中的 {n} 条待办吗？',
    batchDeletedToast: '已删除 {n} 条',
    undoClearBar: '已清除 {n} 条已完成',
    restoredClearToast: '已恢复 {n} 条待办',
    dueQuickLabel: '截止',
    dueToday: '今天',
    dueTomorrow: '明天',
    dueNextWeek: '下周一',
    dueClear: '清除',
    dueCustom: '自定义…',
    aiSplit: 'AI 拆分待办',
    viewTools: '搜索与筛选',
    aiSplitEmpty: '先在输入框写一句目标',
    aiSplitDone: '已生成 {n} 条待办',
    aiSplitEmptyResult: '模型没有返回可用的待办',
    aiSplitFailed: 'AI 拆分失败，请重试',
    addToTop: '新增待办放在顶部',
    addToTopToast: '新待办将添加到列表顶部',
    addToBottomToast: '新待办将添加到列表底部',
    editItem: '编辑',
    clearCompleted: '清除已完成',
    clearCompletedConfirmTitle: '清除已完成',
    clearCompletedConfirmMsg: '确定删除全部 {n} 条已完成待办吗？',
    statusPending: '待处理',
    statusDoing: '处理中',
    statusDone: '已完成',
    filledToast: '已填入输入框',
    copiedToast: '已复制到剪贴板',
    emptyDigestToast: '暂无可复制的待办',
    copyFailed: '复制失败',
    noInputToast: '未找到输入框',
    saveFailed: '保存失败，请重试',
    deletedToast: '已删除',
    clearedToast: '已清除已完成',
    exportJson: 'JSON（可再导入）',
    exportMd: 'Markdown（可读文本）',
    exportEntry: '导出…',
    importEntry: '导入…',
    exportEmptyToast: '当前范围内没有待办',
    exportedToast: '已导出 {name}',
    exportFailedToast: '导出失败，请重试',
    importJsonError: '不是有效的待办文件：JSON 解析失败',
    importFormatError: '文件结构不对，需要待办导出文件',
    importEmptyToast: '文件里没有可导入的待办，现有数据已保留',
    importNothingNewToast: '没有新增待办（{skipped} 条已存在或无效）',
    importedToast: '已导入 {added} 条（跳过 {skipped} 条）',
    importFailedToast: '导入失败，请重试',
    statsEntry: '待办统计',
    fullscreen: '全屏',
    exitFullscreen: '退出全屏',
  },
});

registerTranslations('en', {
  todo: {
    toggleTitle: 'Todo list',
    title: 'Todo list',
    aiHint: 'Besides doing it here, you can just ask the AI in chat: add, maintain and manage todos, and manage scheduled tasks.',
    fillInput: 'To input',
    fillInputTitle: 'Insert todo list into the chat input',
    placeholder: 'Add a todo, press Enter',
    addTitle: 'Add',
    empty: 'No todos',
    emptyHint: 'Type above and press Enter to add',
    emptyDone: 'Nothing completed yet',
    emptyDoneHint: 'Mark a todo as done and it lands here',
    tabActive: 'To do',
    tabDone: 'Done',
    progressLabel: '{done} / {total} done',
    progressDoing: ' · {doing} in progress',
    startDoing: 'Start',
    markDone: 'Mark done',
    backToPending: 'Back to to-do',
    restoreTo: 'Restore to {status}',
    undoBar: 'Marked done “{title}”',
    undoAction: 'Undo',
    restoredToast: 'Restored to {status}',
    priority: 'Priority',
    priorityHigh: 'High',
    priorityMedium: 'Medium',
    priorityLow: 'Low',
    priorityNone: 'None',
    priorityTitle: 'Priority: {level}',
    addLink: 'Add link',
    editLink: 'Edit link',
    linkPlaceholder: 'Paste a link, press Enter',
    linkSavedToast: 'Link attached',
    linkRemovedToast: 'Link removed',
    linkInvalid: 'Invalid link, only http/https',
    openLinkTitle: 'Open {host}',
    statusTip: 'Now: {status} · click for {next}',
    noteToggle: 'Note',
    notePlaceholder: 'Add a note (optional)',
    noteSave: 'Save',
    noteCancel: 'Cancel',
    editTitleAction: 'Edit title',
    addNote: 'Add note',
    editNote: 'Edit note',
    setDue: 'Set due date',
    clearDue: 'Clear due date',
    delete: 'Delete',
    deleteConfirmTitle: 'Delete todo',
    deleteConfirmMsg: 'Delete "{title}"?',
    more: 'More actions',
    headerMore: 'More',
    copyItem: 'Copy this',
    copyNote: 'Copy note',
    pinTop: 'Move to top',
    pinnedToast: 'Moved to top',
    searchPlaceholder: 'Search title or note',
    sortLabel: 'Sort by',
    sortOptionManual: 'Manual',
    sortOptionPriority: 'Priority',
    sortOptionDue: 'Due date',
    filterOverdue: 'Overdue',
    filterHigh: 'High priority',
    filterDoing: 'In progress',
    emptyFiltered: 'No matching todos',
    emptyFilteredHint: 'Try another keyword or clear the filters',
    batchCount: '{n} selected',
    batchDone: 'Done',
    batchCancel: 'Cancel',
    batchDoneToast: 'Marked {n} as done',
    batchDeleteConfirmTitle: 'Delete todos',
    batchDeleteConfirmMsg: 'Delete {n} selected todos?',
    batchDeletedToast: 'Deleted {n} todos',
    undoClearBar: 'Cleared {n} completed todos',
    restoredClearToast: 'Restored {n} todos',
    dueQuickLabel: 'Due',
    dueToday: 'Today',
    dueTomorrow: 'Tomorrow',
    dueNextWeek: 'Next Monday',
    dueClear: 'Clear',
    dueCustom: 'Custom…',
    aiSplit: 'AI split todos',
    viewTools: 'Search & filters',
    aiSplitEmpty: 'Type a goal in the input first',
    aiSplitDone: 'Created {n} todos',
    aiSplitEmptyResult: 'The model returned no usable todos',
    aiSplitFailed: 'AI split failed, try again',
    addToTop: 'Add new todos to top',
    addToTopToast: 'New todos will be added to the top',
    addToBottomToast: 'New todos will be added to the bottom',
    editItem: 'Edit',
    clearCompleted: 'Clear completed',
    clearCompletedConfirmTitle: 'Clear completed',
    clearCompletedConfirmMsg: 'Delete all {n} completed todos?',
    statusPending: 'Pending',
    statusDoing: 'In progress',
    statusDone: 'Done',
    filledToast: 'Inserted into input',
    copiedToast: 'Copied to clipboard',
    emptyDigestToast: 'Nothing to copy',
    copyFailed: 'Copy failed',
    noInputToast: 'Input box not found',
    saveFailed: 'Failed to save, try again',
    deletedToast: 'Deleted',
    clearedToast: 'Completed todos cleared',
    exportJson: 'JSON (re-importable)',
    exportMd: 'Markdown (readable)',
    exportEntry: 'Export…',
    importEntry: 'Import…',
    exportEmptyToast: 'Nothing to export in this range',
    exportedToast: 'Exported {name}',
    exportFailedToast: 'Export failed, try again',
    importJsonError: 'Not a valid todo file: JSON parse failed',
    importFormatError: 'Unexpected file structure, need a todo export file',
    importEmptyToast: 'No importable todos in the file, existing data kept',
    importNothingNewToast: 'Nothing new to import ({skipped} existing or invalid)',
    importedToast: 'Imported {added} todos ({skipped} skipped)',
    importFailedToast: 'Import failed, try again',
    statsEntry: 'Statistics',
    fullscreen: 'Fullscreen',
    exitFullscreen: 'Exit fullscreen',
  },
});

// 面板底部与输入区之间留的间隙 / 顶部保留给会话区的高度 / 收缩后的最小可用高度
const INPUT_AREA_SELECTOR = '.input-container';
const RAIL_BOTTOM_RESERVE = 160;
const BOTTOM_GAP = 8;
const TOP_RESERVE = 108;
const MIN_PANEL_HEIGHT = 220;
// 撤销条停留时长：够看清并移过去点一下，又不会一直占位
const UNDO_DURATION_MS = 6000;
// 检索/过滤区域的开合状态记忆（跨面板开关与浏览器重启）
const VIEW_TOOLS_KEY = 'todoViewToolsOpen';
// 新增待办的插入位置：false = 末尾（默认），true = 顶部
const ADD_TOP_KEY = 'todoAddToTop';

const ICONS = {
  listCheck: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>',
  info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 7.6v.01"/></svg>',
  more: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg>',
  expand: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M16 3h3a2 2 0 0 1 2 2v3"/><path d="M8 21H5a2 2 0 0 1-2-2v-3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg>',
  collapse: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8h3a2 2 0 0 0 2-2V3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M21 16h-3a2 2 0 0 0-2 2v3"/></svg>',
  fill: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="M8 11l4 4 4-4"/><path d="M4 19h16"/></svg>',
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
  note: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M8 2v4M16 2v4M3 10h18"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/></svg>',
  chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M9 6l6 6-6 6"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>',
  alert: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v6"/><path d="M12 16.5v.01"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M10 8.5l6 3.5-6 3.5z"/></svg>',
  undo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10h11a5 5 0 0 1 0 10H8"/><path d="M7 6l-4 4 4 4"/></svg>',
  circle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/></svg>',
  link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1"/><path d="M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1"/></svg>',
  upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17V5"/><path d="M8 9l4-4 4 4"/><path d="M4 20h16"/></svg>',
  download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v12"/><path d="M8 13l4 4 4-4"/><path d="M4 20h16"/></svg>',
  chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 20V11"/><path d="M10 20V4"/><path d="M16 20v-6"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3h14"/><path d="m18 13-6-6-6 6"/><path d="M12 7v14"/></svg>',
  spark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M18 15l.9 2.1L21 18l-2.1.9L18 21l-.9-2.1L15 18l2.1-.9z"/></svg>',
  filter: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16l-6 7v6l-4 2v-8z"/></svg>',
};

let containerEl = null;
let panelEl = null;
let bodyEl = null;
let countEl = null;
let progressEl = null;
let addInputEl = null;
let toggleEl = null;
let badgeEl = null;
let menuEl = null;
let tabActiveEl = null;
let tabDoneEl = null;
let fullscreenBtnEl = null;
let searchInputEl = null;
let sortSelectEl = null;
let filterChipsEl = null;
let aiBtnEl = null;
let viewToolsEl = null;
let viewToggleBtnEl = null;

// 当前 Tab：'active' | 'done'（不持久化，面板每次打开都回到待办）
let activeTab = 'active';
let titleEditId = null;
let noteEditId = null;
let dueEditId = null;
let linkEditId = null;
let expandedNoteIds = new Set();
let dragState = null;
let initialized = false;
// 刚被标记完成的那一条：{ id, title }，靠它渲染面板内撤销条
let undoable = null;
let undoTimer = null;
// 视图：关键词 / 过滤条件 / 排序，只在内存中保存
let searchQuery = '';
let activeFilters = new Set();
let sortMode = TODO_SORT.MANUAL;
// 检索/过滤区域默认收起，只在用户点右上角漏斗时展开
let viewToolsOpen = false;
// 新增待办是否插到列表顶部（默认追加到末尾）
let addToTop = false;
// 多选批量操作
let selectedIds = new Set();
let lastSelectedId = null;
let aiSplitPending = false;
// 快捷键的作用对象：最后一次聚焦过的条目（焦点跑了也能继续对同一行操作）
let activeId = null;
// 面板开着时才监听输入区尺寸变化
let fitObserver = null;
// 本次打开期间锁定过的高度：只增不减，切 Tab / 删条目都不回缩
let heightFloor = 0;
// 新增条目的高亮计时器：连续添加时只保留最后一次
let revealTimer = null;
// 本轮刚打开行内编辑器：重渲染后必须把焦点送进去，不能退化成「只聚焦到行」
let pendingEditorFocus = false;
// 面板是否处于全屏（铺满侧边面板视口）
let isFullscreen = false;

// 行内编辑的未提交内容只活在 DOM 里，而每一次落库成功都会 emitChange → render()
// 重建整段列表。不在重建前把这些脏值抓下来，用户正在敲的备注/标题就会在下一次
// 重渲染时静默回退成库里的旧值（例如敲备注中途顺手点另一条的状态圈）。
const drafts = new Map();
const EDITOR_CLASSES = ['todo-edit-input', 'todo-note-input', 'todo-due-input', 'todo-link-input'];
const DRAFT_KEY = {
  'todo-edit-input': 'title',
  'todo-note-input': 'note',
  'todo-due-input': 'due',
  'todo-link-input': 'link',
};

// ==================== 初始化 ====================

/** 创建入口按钮与面板 DOM，并挂入右侧轨道 todo 槽位 */
export function initTodoPanel() {
  if (initialized) return;
  initialized = true;

  containerEl = document.createElement('div');
  containerEl.className = 'todo-panel-container';
  containerEl.id = 'todoPanelContainer';
  // 骨架文案一律挂 data-i18n*，由 applyI18n 统一填充：写成 t(...) 插值只会在建 DOM 那一刻
  // 定稿，之后切语言（甚至关掉面板重开）都不会变，只能重启插件才生效
  containerEl.innerHTML = `
    <button class="todo-panel-toggle" id="todoPanelToggle" data-i18n-title="todo.toggleTitle" data-i18n-aria-label="todo.toggleTitle">
      <span class="todo-badge" id="todoBadge" style="display:none;"></span>
      ${ICONS.listCheck}
    </button>
    <div class="todo-panel" id="todoPanel">
      <div class="todo-panel-header">
        <span class="todo-panel-icon">${ICONS.listCheck}</span>
        <span class="todo-panel-title" data-i18n="todo.title"></span>
        <span class="todo-panel-hint" data-i18n-aria-label="todo.aiHint">
          ${ICONS.info}
          <span class="todo-panel-hint-tip" data-i18n="todo.aiHint"></span>
        </span>
        <div class="todo-panel-actions">
          <button class="todo-icon-btn todo-view-toggle" data-action="toggle-view-tools" data-i18n-title="todo.viewTools" data-i18n-aria-label="todo.viewTools">${ICONS.filter}</button>
          <button class="todo-icon-btn todo-fullscreen-btn" data-action="toggle-fullscreen">${ICONS.expand}</button>
          <button class="todo-icon-btn" data-action="header-more" data-i18n-title="todo.headerMore" data-i18n-aria-label="todo.headerMore">${ICONS.more}</button>
          <button class="todo-icon-btn" data-action="close" data-i18n-title="common.close" data-i18n-aria-label="common.close">${ICONS.close}</button>
        </div>
      </div>
      <div class="todo-progress-row">
        <span class="todo-panel-count" id="todoPanelCount"></span>
        <div class="todo-progress"><i id="todoProgressBar" style="width:0%"></i></div>
      </div>
      <div class="todo-add">
        <input type="text" class="todo-add-input" id="todoAddInput" data-i18n-placeholder="todo.placeholder" autocomplete="off" />
        <button class="todo-ai-btn" data-action="ai-split" data-i18n-title="todo.aiSplit" data-i18n-aria-label="todo.aiSplit">${ICONS.spark}</button>
        <button class="todo-add-btn" data-action="add" data-i18n-title="todo.addTitle" data-i18n-aria-label="todo.addTitle">+</button>
      </div>
      <div class="todo-tabs" role="tablist">
        <button class="todo-tab active" id="todoTabActive" role="tab" data-action="switch-tab" data-tab="active">
          <span data-i18n="todo.tabActive"></span><span class="todo-tab-count" id="todoTabActiveCount">0</span>
        </button>
        <button class="todo-tab" id="todoTabDone" role="tab" data-action="switch-tab" data-tab="done">
          <span data-i18n="todo.tabDone"></span><span class="todo-tab-count" id="todoTabDoneCount">0</span>
        </button>
      </div>
      <div class="todo-view-tools" id="todoViewTools">
        <div class="todo-filter-row">
          <input type="text" class="todo-search-input" id="todoSearchInput" data-i18n-placeholder="todo.searchPlaceholder" autocomplete="off" />
          <select class="todo-sort-select" id="todoSortSelect" data-i18n-aria-label="todo.sortLabel" data-i18n-title="todo.sortLabel">
            <option value="manual" data-i18n="todo.sortOptionManual"></option>
            <option value="priority" data-i18n="todo.sortOptionPriority"></option>
            <option value="due" data-i18n="todo.sortOptionDue"></option>
          </select>
        </div>
        <div class="todo-filter-chips" id="todoFilterChips">
          <button class="todo-filter-chip" data-action="toggle-filter" data-filter="overdue" data-i18n="todo.filterOverdue"></button>
          <button class="todo-filter-chip" data-action="toggle-filter" data-filter="high" data-i18n="todo.filterHigh"></button>
          <button class="todo-filter-chip" data-action="toggle-filter" data-filter="doing" data-i18n="todo.filterDoing"></button>
        </div>
      </div>
      <div class="todo-body" id="todoBody"></div>
    </div>
  `;
  getSideRailSlot('todo').appendChild(containerEl);
  // 建完 DOM 立刻填一次：骨架里不再写死文案，不填就是空标签
  applyI18n(containerEl);

  toggleEl = containerEl.querySelector('#todoPanelToggle');
  panelEl = containerEl.querySelector('#todoPanel');
  bodyEl = containerEl.querySelector('#todoBody');
  countEl = containerEl.querySelector('#todoPanelCount');
  progressEl = containerEl.querySelector('#todoProgressBar');
  addInputEl = containerEl.querySelector('#todoAddInput');
  badgeEl = containerEl.querySelector('#todoBadge');
  tabActiveEl = containerEl.querySelector('#todoTabActive');
  tabDoneEl = containerEl.querySelector('#todoTabDone');
  fullscreenBtnEl = containerEl.querySelector('.todo-fullscreen-btn');
  searchInputEl = containerEl.querySelector('#todoSearchInput');
  sortSelectEl = containerEl.querySelector('#todoSortSelect');
  filterChipsEl = containerEl.querySelector('#todoFilterChips');
  aiBtnEl = containerEl.querySelector('.todo-ai-btn');
  viewToolsEl = containerEl.querySelector('#todoViewTools');
  viewToggleBtnEl = containerEl.querySelector('.todo-view-toggle');
  syncFullscreenButton();

  // 支持标题栏拖拽移动 + 右下角拖拽缩放（拖拽后不再受「贴输入区上沿」几何约束）
  enablePanelFloat(panelEl, {
    header: containerEl.querySelector('.todo-panel-header'),
    minWidth: 280,
    minHeight: 220,
  });

  countEl.textContent = t('todo.progressLabel', { done: 0, total: 0 });

  toggleEl.addEventListener('click', togglePanel);
  // 双击标题栏切换全屏（与全屏按钮同一套行为）
  bindHeaderDblClick(containerEl.querySelector('.todo-panel-header'), () => {
    setFullscreen(!isFullscreen);
  });
  containerEl.addEventListener('click', handleClick);
  containerEl.addEventListener('change', handleChange);
  containerEl.addEventListener('keydown', handleKeydown);
  containerEl.addEventListener('input', (e) => {
    if (e.target !== searchInputEl) return;
    searchQuery = e.target.value;
    selectedIds.clear();
    render();
  });
  bodyEl.addEventListener('dragstart', handleDragStart);
  bodyEl.addEventListener('dragover', handleDragOver);
  bodyEl.addEventListener('drop', handleDrop);
  bodyEl.addEventListener('dragend', cleanupDrag);
  bodyEl.addEventListener('focusout', handleFocusOut);
  // 双击标题 / 备注正文直接进编辑，省去先找到行尾「编辑」按钮
  bodyEl.addEventListener('dblclick', handleDoubleClick);
  // 快捷键的作用对象 = 当前聚焦 / 最后聚焦的那一行
  bodyEl.addEventListener('focusin', (e) => {
    const item = e.target.closest?.('.todo-item');
    if (item?.dataset.id) activeId = item.dataset.id;
  });
  // 「取消」在 pointerdown 就生效：change 与 focusout 都比 click 早，等到 click 时
  // 链接 / 备注已经存进库了，取消就成了死按钮。先结束编辑态，两条自动保存通道自然被拦住
  containerEl.addEventListener('pointerdown', (e) => {
    const linkBtn = e.target?.closest?.('[data-action="link-cancel"]');
    if (linkBtn) {
      e.preventDefault();
      cancelLinkEdit(linkBtn.dataset.id || linkEditId);
      return;
    }
    const noteBtn = e.target?.closest?.('[data-action="note-cancel"]');
    if (noteBtn) {
      e.preventDefault();
      noteEditId = null;
      clearDraft(noteBtn.dataset.id);
      render();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && menuEl) closeMenu();
  });
  // Alt+字母 快捷键：与侧边栏其它快捷键同一套（Alt+N/Q/E/V/F/S；Alt+W 为会话切换）
  document.addEventListener('keydown', handleTodoShortcut);
  document.addEventListener('click', (e) => {
    if (!menuEl) return;
    if (menuEl.contains(e.target)) return;
    closeMenu();
  }, true);

  subscribeTodos(() => render());
  // AI 工具（后台）直接写 IndexedDB，绕过了本面板的内存缓存：收到广播后回读一次
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'TODO_CHANGED') loadTodos().catch(() => {});
  });
  // 语言切换：骨架上的 data-i18n 由 applyI18n 改，列表/进度/状态提示是 JS 拼的 → 自己重渲一次
  subscribe(() => {
    applyI18n(containerEl);
    render();
  });
  // 面板是同步初始化、initI18n 是异步的：语言晚到时骨架可能已用默认语言定稿。
  // 这里等语言就绪再对齐一次（applyI18n 与 render 都幂等）
  initI18n().then(() => {
    applyI18n(containerEl);
    render();
  });
  render();
  loadViewToolsPreference();
  loadAddPositionPreference();
}

// ==================== 开关 ====================

function isOpen() {
  return !!panelEl && panelEl.classList.contains('expanded');
}

function togglePanel() {
  if (isOpen()) closePanel();
  else openPanel();
}

function openPanel() {
  activeTab = 'active';
  undoable = null;
  // 每次打开回到干净视图：上一次的搜索/筛选/多选不该影响这次
  searchQuery = '';
  activeFilters.clear();
  sortMode = TODO_SORT.MANUAL;
  selectedIds.clear();
  lastSelectedId = null;
  if (searchInputEl) searchInputEl.value = '';
  heightFloor = 0;
  if (!panelEl.classList.contains('panel-detached')) panelEl.style.removeProperty('height');
  render();
  panelEl.classList.add('expanded');
  toggleEl.classList.add('active');
  watchInputArea();
  fitPanelToInputArea();
  setTimeout(() => {
    if (isOpen()) addInputEl.focus();
  }, 60);
}

function closePanel() {
  // 关面板即退出全屏：下次打开回到常规浮层形态
  isFullscreen = false;
  panelEl.classList.remove('fullscreen');
  syncFullscreenButton();
  panelEl.classList.remove('expanded');
  toggleEl.classList.remove('active');
  stopWatchingInputArea();
  panelEl.style.removeProperty('--fit-y');
  panelEl.style.removeProperty('--todo-max-h');
  if (!panelEl.classList.contains('panel-detached')) panelEl.style.removeProperty('height');
  heightFloor = 0;
  closeMenu();
  cancelInlineEdit();
  clearUndo();
}

/**
 * 全屏 / 退出全屏：全屏时铺满侧边面板视口，不再受「输入区上沿」高度限制；
 * 退出后恢复监听输入区并重新贴合。
 */
function setFullscreen(on) {
  if (!panelEl || isFullscreen === on) return;
  isFullscreen = on;
  panelEl.classList.toggle('fullscreen', on);
  syncFullscreenButton();
  closeMenu();
  if (on) {
    stopWatchingInputArea();
    panelEl.style.removeProperty('--fit-y');
    panelEl.style.removeProperty('--todo-max-h');
    if (!panelEl.classList.contains('panel-detached')) panelEl.style.removeProperty('height');
    heightFloor = 0;
  } else {
    watchInputArea();
    fitPanelToInputArea();
  }
}

/** 按钮文案与图标随全屏状态切换；语言切换时由 render() 再对齐一次 */
function syncFullscreenButton() {
  if (!fullscreenBtnEl) return;
  const label = t(isFullscreen ? 'todo.exitFullscreen' : 'todo.fullscreen');
  fullscreenBtnEl.innerHTML = isFullscreen ? ICONS.collapse : ICONS.expand;
  fullscreenBtnEl.title = label;
  fullscreenBtnEl.setAttribute('aria-label', label);
  fullscreenBtnEl.setAttribute('aria-pressed', String(isFullscreen));
}

// ==================== 渲染 ====================

/** 重渲染前采集正在编辑的未提交值 */
function captureDrafts() {
  EDITOR_CLASSES.forEach(cls => {
    bodyEl.querySelectorAll(`.${cls}`).forEach(el => {
      const id = el.dataset.id;
      if (!id) return;
      const draft = drafts.get(id) || {};
      draft[DRAFT_KEY[cls]] = el.value;
      drafts.set(id, draft);
    });
  });
}

/** 丢弃已不在清单里的草稿（删除/清除已完成/整表重载后不留脏数据） */
function pruneDrafts(aliveTodos) {
  if (drafts.size === 0) return;
  const alive = new Set(aliveTodos.map(item => item.id));
  for (const id of [...drafts.keys()]) {
    if (!alive.has(id)) drafts.delete(id);
  }
}

function clearDraft(id) {
  if (id) drafts.delete(id);
  else drafts.clear();
}

/** 取未提交值；空字符串是合法输入，不能当成「没有草稿」 */
function draftFor(id, key) {
  const draft = drafts.get(id);
  return draft && draft[key] !== undefined ? draft[key] : null;
}

/** 记下当前获焦的编辑器：重渲染后据此把焦点与光标送回原处 */
function getFocusMarker() {
  const el = document.activeElement;
  if (!el || !bodyEl.contains(el)) return null;
  const cls = EDITOR_CLASSES.find(c => el.classList.contains(c));
  if (!cls || !el.dataset.id) return null;
  return { cls, id: el.dataset.id, caret: safeCaret(el) };
}

/** date 等非文本输入读 selectionStart 会抛 InvalidStateError，统一兜住 */
function safeCaret(el) {
  try {
    return el.selectionStart;
  } catch (e) {
    return null;
  }
}

function editorEl(marker) {
  return bodyEl.querySelector(`.${marker.cls}[data-id="${escapeAttr(marker.id)}"]`);
}

function restoreFocus(marker) {
  const el = editorEl(marker);
  if (!el) return;
  el.focus();
  if (marker.caret === null) return;
  try {
    el.selectionStart = el.selectionEnd = marker.caret;
  } catch (e) { /* 不支持光标定位的输入类型 */ }
}

/** 本轮刚被打开、且重渲染后仍不持有焦点的编辑器 → 主动聚焦 */
function focusFreshEditor() {
  if (titleEditId) { focusTitleInput(); return; }
  if (noteEditId) {
    const el = editorEl({ cls: 'todo-note-input', id: noteEditId });
    if (!el) return;
    el.focus();
    el.selectionStart = el.selectionEnd = el.value.length;
    return;
  }
  if (dueEditId) {
    const el = editorEl({ cls: 'todo-due-input', id: dueEditId });
    if (el) el.focus();
    return;
  }
  if (linkEditId) {
    const el = editorEl({ cls: 'todo-link-input', id: linkEditId });
    if (!el) return;
    el.focus();
    el.selectionStart = el.selectionEnd = el.value.length;
  }
}

function render() {
  if (!bodyEl) return;
  captureDrafts();
  const focusMarker = getFocusMarker();
  // 键盘操作（快捷键 / ↑↓）会触发重渲染：焦点得送回同一行，否则掉到 body 上就再也按不动
  const focusedRowId = document.activeElement?.closest?.('.todo-item')?.dataset.id || null;
  const { active, done, stats } = getTodoGroups();

  countEl.textContent = t('todo.progressLabel', { done: stats.done, total: stats.total })
    // 处理中有几条是打开面板第一个想知道的：有才接在后面，0 不占字
    + (stats.doing > 0 ? t('todo.progressDoing', { doing: stats.doing }) : '');
  progressEl.style.width = stats.total ? `${Math.round((stats.done / stats.total) * 100)}%` : '0%';
  updateBadge(active.length);
  updateTabs(active.length, done.length);
  syncFullscreenButton();
  updateViewControls();
  syncViewTools();

  const rawList = activeTab === 'done' ? done : active;
  const viewOptions = activeTab === 'done'
    ? { query: searchQuery, filters: [], sort: TODO_SORT.MANUAL }
    : { query: searchQuery, filters: activeFilters, sort: sortMode };
  const list = applyTodoView(rawList, viewOptions);
  const filteredOut = rawList.length > 0 && list.length === 0;
  // 视图被筛选或重排后，拖拽下标与整表对不上：只在「手动 + 无筛选」时允许拖拽
  const dragEnabled = activeTab === 'active'
    && sortMode === TODO_SORT.MANUAL
    && !searchQuery.trim()
    && activeFilters.size === 0;
  const activeFirstId = active[0]?.id || null;

  // 视图变化后，已选条目可能已经不存在
  const existingIds = new Set([...active, ...done].map(todo => todo.id));
  for (const id of selectedIds) {
    if (!existingIds.has(id)) selectedIds.delete(id);
  }
  const parts = [];
  pruneDrafts([...active, ...done]);

  if (undoable) {
    parts.push(undoable.kind === 'clear'
      ? `<div class="todo-undo">
        <span class="todo-undo-text">${escapeHtml(t('todo.undoClearBar', { n: undoable.count }))}</span>
        <button class="todo-mini-btn" data-action="undo-clear">${escapeHtml(t('todo.undoAction'))}</button>
      </div>`
      : `<div class="todo-undo">
        <span class="todo-undo-text">${escapeHtml(t('todo.undoBar', { title: undoable.title }))}</span>
        <button class="todo-mini-btn" data-action="undo-complete" data-id="${escapeAttr(undoable.id)}">${escapeHtml(t('todo.undoAction'))}</button>
      </div>`);
  }

  if (selectedIds.size > 0) {
    parts.push(`<div class="todo-batch-bar">
        <span class="todo-batch-count">${escapeHtml(t('todo.batchCount', { n: selectedIds.size }))}</span>
        <div class="todo-batch-actions">
          ${activeTab === 'active' ? `<button class="todo-mini-btn" data-action="batch-done">${escapeHtml(t('todo.batchDone'))}</button>` : ''}
          ${activeTab === 'active' ? `<button class="todo-mini-btn" data-action="batch-pin">${escapeHtml(t('todo.pinTop'))}</button>` : ''}
          <button class="todo-mini-btn ghost" data-action="batch-delete">${escapeHtml(t('todo.delete'))}</button>
          <button class="todo-mini-btn ghost" data-action="batch-clear">${escapeHtml(t('todo.batchCancel'))}</button>
        </div>
      </div>`);
  }

  if (activeTab === 'done' && done.length > 0) {
    parts.push(`<button class="todo-clear-done" data-action="clear-completed-btn">
        ${ICONS.trash}<span>${escapeHtml(t('todo.clearCompleted'))} (${done.length})</span>
      </button>`);
  }

  if (list.length === 0) {
    const isDoneTab = activeTab === 'done';
    parts.push(`<div class="todo-empty">
        <div class="todo-empty-title">${escapeHtml(filteredOut ? t('todo.emptyFiltered') : t(isDoneTab ? 'todo.emptyDone' : 'todo.empty'))}</div>
        <div class="todo-empty-hint">${escapeHtml(filteredOut ? t('todo.emptyFilteredHint') : t(isDoneTab ? 'todo.emptyDoneHint' : 'todo.emptyHint'))}</div>
      </div>`);
  } else {
    parts.push(`<div class="todo-list" data-group="${activeTab}">${list.map(todo => renderItem(todo, activeTab, {
      pinVisible: activeTab === 'active' && sortMode === TODO_SORT.MANUAL && todo.id !== activeFirstId,
      draggable: dragEnabled,
      selected: selectedIds.has(todo.id),
    })).join('')}</div>`);
  }

  if (aiBtnEl) {
    aiBtnEl.disabled = aiSplitPending;
    aiBtnEl.classList.toggle('loading', aiSplitPending);
  }

  bodyEl.innerHTML = parts.join('');
  // 焦点优先级：原编辑器原处还原 > 刚打开的新编辑器 > 原来那一行 > 无焦点可还原时兜底聚焦
  // 「刚打开的新编辑器」必须排在行聚焦之前：双击 / 点编辑按钮时焦点先落在行上，
  // 若先还原行焦点，输入框永远拿不到焦点，点外面也就不会有 focusout 来结束编辑
  const freshEditor = pendingEditorFocus;
  pendingEditorFocus = false;
  if (focusMarker) {
    restoreFocus(focusMarker);
  } else if (freshEditor) {
    focusFreshEditor();
  } else if (focusedRowId) {
    restoreRowFocus(focusedRowId);
  } else {
    focusFreshEditor();
  }
  fitPanelToInputArea();
}

/** Tab 条在 bodyEl 之外，只改计数与选中态，不重建 DOM（否则会抢走列表里的焦点） */
function updateTabs(activeCount, doneCount) {
  if (!tabActiveEl || !tabDoneEl) return;
  const isDone = activeTab === 'done';
  tabActiveEl.classList.toggle('active', !isDone);
  tabDoneEl.classList.toggle('active', isDone);
  tabActiveEl.setAttribute('aria-selected', String(!isDone));
  tabDoneEl.setAttribute('aria-selected', String(isDone));
  tabActiveEl.querySelector('.todo-tab-count').textContent = String(activeCount);
  tabDoneEl.querySelector('.todo-tab-count').textContent = String(doneCount);
}

// ==================== 面板几何（不遮住输入区） ====================

/** 输入区顶边：量不到（页面未就绪/结构变更）时回退到轨道给输入区留的 160px */
function measureInputTop() {
  const el = document.querySelector(INPUT_AREA_SELECTOR);
  const rect = el?.getBoundingClientRect();
  if (rect && rect.height > 0 && Number.isFinite(rect.top)) return rect.top;
  return window.innerHeight - RAIL_BOTTOM_RESERVE;
}

/**
 * 把面板装进「顶部保留区 ~ 输入区上沿」之间：
 * 先按可用高度限高（面板底部锚定，长不上去只会往上顶），再对仍然越界的做位移。
 * 共享的 clampPanelToViewport 只按视口底夹，正好会把面板放到输入框上，所以这里不用它。
 */
function fitPanelToInputArea() {
  // 全屏由 CSS 铺满视口，任何按输入区算出来的高度都会把面板拽回去
  if (!panelEl || !isOpen() || isFullscreen) return;
  // 用户已拖拽/缩放的自由窗口不再按输入区上沿自动改高度和位移
  if (panelEl.classList.contains('panel-detached')) return;
  panelEl.style.removeProperty('--fit-y');
  requestAnimationFrame(() => {
    if (!panelEl || !isOpen()) return;
    const limit = measureInputTop() - BOTTOM_GAP;
    const rect = panelEl.getBoundingClientRect();
    if (!rect.height) return;
    // 可用高度按「输入区上沿」算。用面板当前底边（它本来就悬在输入区上方）当基准
    // 等于自己限制自己：实测白白少掉 100px+，明明有空间却只露三四条
    const available = Math.max(MIN_PANEL_HEIGHT, Math.floor(limit - TOP_RESERVE));
    panelEl.style.setProperty('--todo-max-h', `${available}px`);
    // 高度只增不减：先放开写回的高度量一次内容自然高，再与历史值取大。
    // 不这么做的后果就是切到条目更少的已完成 Tab 时面板缩一截、整块上下跳。
    if (heightFloor) panelEl.style.height = 'auto';
    heightFloor = Math.min(available, Math.max(heightFloor, panelEl.offsetHeight));
    panelEl.style.height = `${heightFloor}px`;
    // 底边贴到输入区上沿：悬空时向下补齐（正值），越界时向上让开（负值）
    const dy = Math.floor(limit - rect.bottom);
    if (dy) panelEl.style.setProperty('--fit-y', `${dy}px`);
  });
}

/** 面板开着时才监听：窗口尺寸 + 输入区高度变化（多行输入、语音条、排队条都会顶高） */
function watchInputArea() {
  stopWatchingInputArea();
  window.addEventListener('resize', fitPanelToInputArea);
  const area = document.querySelector(INPUT_AREA_SELECTOR);
  if (area && typeof ResizeObserver !== 'undefined') {
    fitObserver = new ResizeObserver(() => fitPanelToInputArea());
    fitObserver.observe(area);
  }
}

function stopWatchingInputArea() {
  window.removeEventListener('resize', fitPanelToInputArea);
  fitObserver?.disconnect();
  fitObserver = null;
}

// ==================== 标记完成的撤销 ====================

function markUndoable(todo) {
  undoable = { kind: 'complete', id: todo.id, title: todo.title };
  clearTimeout(undoTimer);
  undoTimer = setTimeout(() => {
    undoable = null;
    render();
  }, UNDO_DURATION_MS);
}

/** 清除已完成后的撤销窗口：保留整条对象，撤销时原样写回 */
function markClearUndoable(items) {
  undoable = { kind: 'clear', count: items.length, items };
  clearTimeout(undoTimer);
  undoTimer = setTimeout(() => {
    undoable = null;
    render();
  }, UNDO_DURATION_MS);
  render();
}

function undoClearCompleted() {
  if (!undoable || undoable.kind !== 'clear') return;
  const items = undoable.items;
  clearUndo();
  persist(restoreTodos(items), t('todo.restoredClearToast', { n: items.length }));
  render();
}

// ==================== 搜索 / 筛选 / 多选 / AI ====================

/** 同步搜索框、排序下拉与过滤胶囊的视觉状态（骨架在 body 之外，不随 render 重建） */
function updateViewControls() {
  if (sortSelectEl) {
    sortSelectEl.value = sortMode;
    sortSelectEl.classList.toggle('active', sortMode !== TODO_SORT.MANUAL);
  }
  if (filterChipsEl) {
    filterChipsEl.style.display = activeTab === 'done' ? 'none' : '';
    filterChipsEl.querySelectorAll('[data-filter]').forEach((btn) => {
      btn.classList.toggle('active', activeFilters.has(btn.dataset.filter));
    });
  }
}

/** 检索/过滤区域的开合状态（在 body 之外，和排序按钮一起由 render 同步） */
function syncViewTools() {
  if (viewToolsEl) viewToolsEl.classList.toggle('open', viewToolsOpen);
  if (viewToggleBtnEl) {
    viewToggleBtnEl.classList.toggle('active', viewToolsOpen);
    viewToggleBtnEl.setAttribute('aria-expanded', String(viewToolsOpen));
  }
}

/** 读取检索区域开合偏好：异步到达后只同步开合，不重排列表 */
function loadViewToolsPreference() {
  try {
    chrome.storage?.local?.get?.([VIEW_TOOLS_KEY], (result) => {
      if (chrome.runtime?.lastError) return;
      const saved = result && result[VIEW_TOOLS_KEY];
      if (typeof saved !== 'boolean' || saved === viewToolsOpen) return;
      viewToolsOpen = saved;
      syncViewTools();
    });
  } catch {
    // 存储不可用（单测/降级环境）时保持默认收起
  }
}

function saveViewToolsPreference() {
  try {
    const p = chrome.storage?.local?.set?.({ [VIEW_TOOLS_KEY]: viewToolsOpen });
    p?.catch?.(() => {});
  } catch {
    // 偏好保存失败不影响本次开合
  }
}

/** 读取「新增待办放顶部」偏好；默认 false（追加到末尾） */
function loadAddPositionPreference() {
  try {
    chrome.storage?.local?.get?.([ADD_TOP_KEY], (result) => {
      if (chrome.runtime?.lastError) return;
      addToTop = !!result?.[ADD_TOP_KEY];
      setNewTodoAtTop(addToTop);
    });
  } catch {
    // 存储不可用（单测/降级环境）时保持默认追加到末尾
  }
}

function toggleAddPosition() {
  addToTop = !addToTop;
  setNewTodoAtTop(addToTop);
  try {
    const p = chrome.storage?.local?.set?.({ [ADD_TOP_KEY]: addToTop });
    p?.catch?.(() => {});
  } catch {
    // 偏好保存失败不影响本次切换
  }
  showToast(t(addToTop ? 'todo.addToTopToast' : 'todo.addToBottomToast'), 'success');
}

function toggleViewTools() {
  viewToolsOpen = !viewToolsOpen;
  saveViewToolsPreference();
  if (!viewToolsOpen) {
    // 收起时清掉条件：否则列表被看不见的筛选挡着，用户会以为条目丢了
    searchQuery = '';
    activeFilters.clear();
    sortMode = TODO_SORT.MANUAL;
    selectedIds.clear();
    lastSelectedId = null;
    if (searchInputEl) searchInputEl.value = '';
  }
  render();
}

function toggleFilter(name) {
  if (!name) return;
  if (activeFilters.has(name)) activeFilters.delete(name);
  else activeFilters.add(name);
  selectedIds.clear();
  lastSelectedId = null;
  render();
}

/** Ctrl/⌘ 点选切换，Shift 点选加一段（以当前渲染顺序为准） */
function selectRow(id, { toggle = false, range = false } = {}) {
  if (!id) return;
  if (range && lastSelectedId && lastSelectedId !== id) {
    const ids = rowItems().map(el => el.dataset.id);
    const from = ids.indexOf(lastSelectedId);
    const to = ids.indexOf(id);
    if (from !== -1 && to !== -1) {
      for (let i = Math.min(from, to); i <= Math.max(from, to); i += 1) {
        selectedIds.add(ids[i]);
      }
      lastSelectedId = id;
      render();
      return;
    }
  }
  if (toggle && selectedIds.has(id)) selectedIds.delete(id);
  else selectedIds.add(id);
  lastSelectedId = id;
  render();
}

async function batchMarkDone() {
  const ids = [...selectedIds].filter(id => findTodo(id)?.status !== TODO_STATUS.DONE);
  selectedIds.clear();
  lastSelectedId = null;
  if (ids.length === 0) {
    render();
    return;
  }
  const results = await Promise.all(ids.map(id => setTodoStatus(id, TODO_STATUS.DONE)));
  if (results.some(ok => !ok)) showToast(t('todo.saveFailed'), 'error');
  else showToast(t('todo.batchDoneToast', { n: ids.length }), 'success');
}

async function batchDelete() {
  const ids = [...selectedIds];
  if (ids.length === 0) return;
  const ok = await confirmAction(
    t('todo.batchDeleteConfirmMsg', { n: ids.length }),
    t('todo.batchDeleteConfirmTitle'),
  );
  if (!ok) return;
  selectedIds.clear();
  lastSelectedId = null;
  persist(removeTodos(ids), t('todo.batchDeletedToast', { n: ids.length }));
}

function batchPin() {
  const ids = [...selectedIds];
  if (ids.length === 0) return;
  selectedIds.clear();
  lastSelectedId = null;
  persist(moveTodosToTop(ids), t('todo.pinnedToast'));
}

/** 快捷截止：今天 / 明天 / 下周一（本地零点） */
function presetDueAt(preset, now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (preset === 'today') return start.getTime();
  if (preset === 'tomorrow') return start.getTime() + 24 * 60 * 60 * 1000;
  if (preset === 'next-week') {
    const delta = ((8 - start.getDay()) % 7) || 7;
    return start.getTime() + delta * 24 * 60 * 60 * 1000;
  }
  return null;
}

function applyDuePreset(id, preset) {
  const dueAt = preset === 'clear' ? null : presetDueAt(preset);
  if (preset !== 'clear' && !Number.isFinite(dueAt)) return;
  persist(updateTodo(id, { dueAt }));
}

const AI_SPLIT_SYSTEM_PROMPT = '你是待办拆解助手。把用户给出的目标拆成 3~6 条可独立执行的具体待办。要求：每行一条，不要编号、不要项目符号、不要解释，不要输出代码块；使用与用户输入相同的语言；每条不超过 40 个字。';

/** AI 拆分：把输入框里的一句话拆成多条待办，逐条落库 */
async function aiSplitTodos() {
  if (aiSplitPending) return;
  const raw = (addInputEl?.value || '').trim();
  if (!raw) {
    showToast(t('todo.aiSplitEmpty'), 'info');
    addInputEl?.focus();
    return;
  }

  aiSplitPending = true;
  render();
  try {
    const { apiBase, apiKey, model } = await readModelConfig();
    if (!apiBase || !model) {
      showToast(t('commitMsg.noModelConfig'), 'error');
      return;
    }
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const result = await callChatCompletion(`${apiBase}/chat/completions`, {
      headers,
      body: {
        model,
        max_tokens: 512,
        temperature: 0.3,
        messages: [
          { role: 'system', content: AI_SPLIT_SYSTEM_PROMPT },
          { role: 'user', content: raw },
        ],
      },
      useStream: false,
    });
    Promise.resolve(recordTokenUsage({
      sessionId: 'aux_global',
      model,
      usage: result?.data?.usage,
      callType: 'todo_split',
      category: 'aux',
    })).catch(() => {});
    if (!result.ok) throw new Error(result.errorText || `HTTP ${result.status}`);
    const titles = parseTodoSplitResult(extractModelContent(result.data));
    if (titles.length === 0) {
      showToast(t('todo.aiSplitEmptyResult'), 'error');
      return;
    }
    // 先让用户确认：可改写、删除、补充，点「全部加入」才落库
    const confirmed = await openSplitPreview(titles);
    if (!confirmed || confirmed.length === 0) return;

    // 回到待办 Tab 并清掉视图条件：新条目落在底部，被筛选挡住会以为没生成
    activeTab = 'active';
    searchQuery = '';
    activeFilters.clear();
    if (searchInputEl) searchInputEl.value = '';
    // 整批插入：开启「放顶部」时也保持弹窗里的先后顺序
    const added = await addTodos(confirmed);
    if (added.length === 0) return;
    if (addInputEl) addInputEl.value = '';
    showToast(t('todo.aiSplitDone', { n: added.length }), 'success');
  } catch (e) {
    logger.warn('[Todo] ai split failed:', e);
    showToast(t('todo.aiSplitFailed'), 'error');
  } finally {
    aiSplitPending = false;
    render();
    addInputEl?.focus();
  }
}

function clearUndo() {
  clearTimeout(undoTimer);
  undoTimer = null;
  undoable = null;
}

function updateBadge(count) {
  if (!badgeEl) return;
  if (count > 0) {
    badgeEl.textContent = count > 99 ? '99+' : String(count);
    badgeEl.style.display = '';
  } else {
    badgeEl.style.display = 'none';
  }
}

function statusLabel(status) {
  if (status === TODO_STATUS.DONE) return t('todo.statusDone');
  if (status === TODO_STATUS.DOING) return t('todo.statusDoing');
  return t('todo.statusPending');
}

function priorityLabel(priority) {
  if (priority === TODO_PRIORITY.HIGH) return t('todo.priorityHigh');
  if (priority === TODO_PRIORITY.MEDIUM) return t('todo.priorityMedium');
  if (priority === TODO_PRIORITY.LOW) return t('todo.priorityLow');
  return t('todo.priorityNone');
}

function renderStatusButton(todo) {
  // 圈子的 tooltip 说清「现在是什么 · 点下去会变成什么」，否则循环切换只能靠试
  const label = t('todo.statusTip', {
    status: statusLabel(todo.status),
    next: statusLabel(nextStatus(todo.status)),
  });
  const inner = todo.status === TODO_STATUS.DONE
    ? ICONS.check
    : (todo.status === TODO_STATUS.DOING ? '<i></i>' : '');
  return `<button class="todo-status" data-action="cycle" data-id="${escapeAttr(todo.id)}"
      title="${escapeAttr(label)}" aria-label="${escapeAttr(label)}">${inner}</button>`;
}

/** 链接胶囊：标题不加下划线（与行内编辑抢手势），可点区单独给一枚带图标的胶囊 */
function renderLinkChip(todo) {
  const host = linkLabel(todo);
  if (!host) return '';
  const label = t('todo.openLinkTitle', { host });
  // href 不写进 DOM：点击才开新标签，避免扩展页面里出现可悬停预览的任意链接
  return `<button class="todo-link-chip" data-action="open-link" data-id="${escapeAttr(todo.id)}"
    title="${escapeAttr(label)}" aria-label="${escapeAttr(label)}">${ICONS.link}<span>${escapeHtml(host)}</span></button>`;
}

function renderMeta(todo) {
  const chip = renderLinkChip(todo);
  if (todo.status === TODO_STATUS.DONE) {
    return `<div class="todo-meta">${chip}<span>${escapeHtml(formatDoneStamp(todo))}</span></div>`;
  }
  const bits = [];
  if (chip) bits.push(chip);
  if (Number.isFinite(todo.dueAt)) {
    const overdue = isOverdue(todo);
    const text = overdue
      ? t('todoTime.overdueStamp', { date: formatDueAt(todo.dueAt) })
      : formatDueAt(todo.dueAt);
    bits.push(`<span class="todo-due${overdue ? ' overdue' : ''}">${ICONS.alert}${escapeHtml(text)}</span>`);
  }
  const created = formatRelativeTime(todo.createdAt);
  if (created) bits.push(`<span>${escapeHtml(created)}</span>`);
  if (bits.length === 0) return '';
  return `<div class="todo-meta">${bits.join('<span class="todo-sep">·</span>')}</div>`;
}

function renderNote(todo) {
  const expanded = expandedNoteIds.has(todo.id);
  const editing = noteEditId === todo.id;
  const hasNote = !!(todo.note && todo.note.trim());

  if (editing) {
    const draft = draftFor(todo.id, 'note');
    return `<div class="todo-note-editor">
        <textarea class="todo-note-input" data-id="${escapeAttr(todo.id)}" rows="2"
          placeholder="${escapeAttr(t('todo.notePlaceholder'))}">${escapeHtml(draft !== null ? draft : (todo.note || ''))}</textarea>
        <div class="todo-note-editor-actions">
          <button class="todo-mini-btn" data-action="note-save" data-id="${escapeAttr(todo.id)}">${escapeHtml(t('todo.noteSave'))}</button>
          <button class="todo-mini-btn ghost" data-action="note-cancel" data-id="${escapeAttr(todo.id)}">${escapeHtml(t('todo.noteCancel'))}</button>
        </div>
      </div>`;
  }

  if (!hasNote) return '';
  return `<button class="todo-note-toggle${expanded ? ' open' : ''}" data-action="toggle-note" data-id="${escapeAttr(todo.id)}">
      ${ICONS.chevron}<span>${escapeHtml(t('todo.noteToggle'))}</span>
    </button>
    ${expanded ? `<div class="todo-note-wrap">
      <div class="todo-note">${escapeHtml(todo.note)}</div>
      <button class="todo-note-copy" data-action="copy-note" data-id="${escapeAttr(todo.id)}"
        title="${escapeAttr(t('todo.copyNote'))}" aria-label="${escapeAttr(t('todo.copyNote'))}">${ICONS.copy}</button>
    </div>` : ''}`;
}

function renderItem(todo, group, { pinVisible = false, draggable = false, selected = false } = {}) {
  const isDone = todo.status === TODO_STATUS.DONE;
  const editingTitle = titleEditId === todo.id;
  const classes = ['todo-item'];
  if (todo.status === TODO_STATUS.DOING) classes.push('doing');
  if (isDone) classes.push('done');
  // 左侧竖条只代表优先级；未设置时不出条（CSS 里 background: transparent）
  if (todo.priority) classes.push(`prio-${todo.priority}`);
  if (dueEditId === todo.id) classes.push('editing-due');
  if (selected) classes.push('selected');

  const draftTitle = draftFor(todo.id, 'title');
  const titleHtml = editingTitle
    ? `<input type="text" class="todo-edit-input" data-id="${escapeAttr(todo.id)}" value="${escapeAttr(draftTitle !== null ? draftTitle : todo.title)}" />`
    : `<div class="todo-name" title="${escapeAttr(todo.title)}">${escapeHtml(todo.title)}</div>`;

  const draftDue = draftFor(todo.id, 'due');
  const dueHtml = dueEditId === todo.id
    ? `<div class="todo-due-editor">
        <input type="date" class="todo-due-input" data-id="${escapeAttr(todo.id)}" value="${escapeAttr(draftDue !== null ? draftDue : toDateInputValue(todo.dueAt))}" />
        <button class="todo-mini-btn ghost" data-action="due-clear" data-id="${escapeAttr(todo.id)}">${escapeHtml(t('todo.clearDue'))}</button>
      </div>`
    : '';

  const draftLink = draftFor(todo.id, 'link');
  const linkHtml = linkEditId === todo.id
    ? `<div class="todo-link-editor">
        <input type="text" class="todo-link-input" data-id="${escapeAttr(todo.id)}" autocomplete="off"
          placeholder="${escapeAttr(t('todo.linkPlaceholder'))}" value="${escapeAttr(draftLink !== null ? draftLink : (todo.link || ''))}" />
        <button class="todo-mini-btn ghost" data-action="link-cancel" data-id="${escapeAttr(todo.id)}">${escapeHtml(t('todo.noteCancel'))}</button>
      </div>`
    : '';

  const draggableAttr = draggable ? ' draggable="true"' : '';
  // 编辑态整排操作收起来：它是绝对定位的行尾浮层（还带渐变底），
  // 标题输入框是 width:100%，右端会被按钮压掉一截
  const editing = titleEditId === todo.id || noteEditId === todo.id
    || dueEditId === todo.id || linkEditId === todo.id;
  const restoreAction = isDone
    ? `<button class="todo-act" data-action="restore" data-id="${escapeAttr(todo.id)}" title="${escapeAttr(t('todo.restoreTo', { status: statusLabel(restoreTarget(todo)) }))}" aria-label="${escapeAttr(t('todo.restoreTo', { status: statusLabel(restoreTarget(todo)) }))}">${ICONS.undo}</button>`
    : '';
  // 置顶只对待办 Tab 有意义：已完成组按完成时间排，没有「头部」可插；
  // 已经是第一条时按钮无处可去，干脆不渲染
  const pinAction = pinVisible
    ? `<button class="todo-act" data-action="pin-item" data-id="${escapeAttr(todo.id)}" title="${escapeAttr(t('todo.pinTop'))}" aria-label="${escapeAttr(t('todo.pinTop'))}">${ICONS.pin}</button>`
    : '';
  const actions = `
    <div class="todo-item-actions">
      ${restoreAction}
      ${pinAction}
      <button class="todo-act" data-action="edit-title" data-id="${escapeAttr(todo.id)}" title="${escapeAttr(t('todo.editItem'))}" aria-label="${escapeAttr(t('todo.editItem'))}">${ICONS.edit}</button>
      <button class="todo-act" data-action="copy-item" data-id="${escapeAttr(todo.id)}" title="${escapeAttr(t('todo.copyItem'))}" aria-label="${escapeAttr(t('todo.copyItem'))}">${ICONS.copy}</button>
      <button class="todo-act" data-action="fill-item" data-id="${escapeAttr(todo.id)}" title="${escapeAttr(t('todo.fillInput'))}" aria-label="${escapeAttr(t('todo.fillInput'))}">${ICONS.fill}</button>
      <button class="todo-act" data-action="row-more" data-id="${escapeAttr(todo.id)}" title="${escapeAttr(t('todo.more'))}" aria-label="${escapeAttr(t('todo.more'))}">${ICONS.more}</button>
    </div>`;

  return `<div class="${classes.join(' ')}" data-id="${escapeAttr(todo.id)}" data-group="${group}"${draggableAttr} tabindex="0" data-priority="${escapeAttr(todo.priority || '')}">
      ${renderStatusButton(todo)}
      <div class="todo-main">
        ${titleHtml}
        ${renderNote(todo)}
        ${dueHtml}
        ${linkHtml}
        ${renderMeta(todo)}
      </div>
      ${editing ? '' : actions}
    </div>`;
}

function focusTitleInput() {
  const input = bodyEl.querySelector(`.todo-edit-input[data-id="${titleEditId}"]`);
  if (!input) return;
  input.focus();
  input.selectionStart = input.selectionEnd = input.value.length;
}

function toDateInputValue(ts) {
  if (!Number.isFinite(ts)) return '';
  const d = new Date(ts);
  if (isNaN(d.getTime())) return '';
  const pad = (n) => (n < 10 ? '0' + n : String(n));
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// ==================== 事件 ====================

/**
 * 落库结果的唯一出口：成功按需提示，失败必须说明。
 * 状态圈、截止日、删除、清除、重排、优先级、链接都不能失败时一声不响 ——
 * 乐观值已经被编排层回滚广播回来，界面上「东西又出现了」但没有任何原因。
 * @param {Promise<boolean|{ok: boolean, reason?: string}>} promise manager 写操作的结果
 * @param {string} [successMessage] 成功时的提示（不传则不提示）
 */
function persist(promise, successMessage) {
  Promise.resolve(promise).then((result) => {
    const ok = result === true || (result && result.ok === true);
    if (ok) {
      if (successMessage) showToast(successMessage, 'success');
      return;
    }
    // 链接格式不对与库里写不进去是两回事，得分开说
    const key = result && result.reason === 'invalid' ? 'todo.linkInvalid' : 'todo.saveFailed';
    showToast(t(key), 'error');
  });
}

/** 打开关联链接：只走 http/https，模型层再校一次（库里的旧值可能被手改坏） */
function openTodoLink(todo) {
  const url = todo && todo.link;
  if (!url || !isLinkOpenable(url)) {
    showToast(t('todo.linkInvalid'), 'error');
    return;
  }
  try {
    chrome.tabs.create({ url });
  } catch (e) {
    logger.warn('[Todo] open link failed:', e);
    showToast(t('todo.copyFailed'), 'error');
  }
}

function handleClick(e) {
  // Ctrl/⌘ 切换选中，Shift 选一段：批量操作前不用先进入某个模式
  const row = e.target.closest?.('.todo-item');
  if (row && (e.ctrlKey || e.metaKey || e.shiftKey)
    && !e.target.closest?.('button, input, textarea, a, [data-action]')) {
    e.preventDefault();
    selectRow(row.dataset.id, { toggle: e.ctrlKey || e.metaKey, range: e.shiftKey });
    return;
  }

  const actionEl = e.target.closest('[data-action]');
  if (!actionEl) return;
  const action = actionEl.dataset.action;
  const id = actionEl.dataset.id;

  switch (action) {
    case 'close':
      e.stopPropagation();
      closePanel();
      return;
    case 'fill-item':
      e.stopPropagation();
      fillInputItem(id);
      return;
    case 'copy-item':
      e.stopPropagation();
      copyItem(id);
      return;
    case 'copy-note':
      e.stopPropagation();
      copyNote(id);
      return;
    case 'pin-item':
      e.stopPropagation();
      pinToTop(id);
      return;
    case 'header-more':
      e.stopPropagation();
      openHeaderMenu(actionEl);
      return;
    case 'toggle-fullscreen':
      e.stopPropagation();
      setFullscreen(!isFullscreen);
      return;
    case 'add':
      e.stopPropagation();
      submitQuickAdd();
      return;
    case 'switch-tab':
      switchTab(actionEl.dataset.tab);
      return;
    case 'undo-complete':
      e.stopPropagation();
      undoComplete(id);
      return;
    case 'undo-clear':
      e.stopPropagation();
      undoClearCompleted();
      return;
    case 'toggle-view-tools':
      e.stopPropagation();
      toggleViewTools();
      return;
    case 'toggle-filter':
      e.stopPropagation();
      toggleFilter(actionEl.dataset.filter);
      return;
    case 'batch-done':
      e.stopPropagation();
      batchMarkDone();
      return;
    case 'batch-pin':
      e.stopPropagation();
      batchPin();
      return;
    case 'batch-delete':
      e.stopPropagation();
      batchDelete();
      return;
    case 'batch-clear':
      e.stopPropagation();
      selectedIds.clear();
      lastSelectedId = null;
      render();
      return;
    case 'ai-split':
      e.stopPropagation();
      aiSplitTodos();
      return;
    case 'restore':
      e.stopPropagation();
      restoreOne(id);
      return;
    case 'open-link':
      e.stopPropagation();
      openTodoLink(findTodo(id));
      return;
    case 'clear-completed-btn':
      e.stopPropagation();
      clearCompleted();
      return;
    case 'cycle':
      e.stopPropagation();
      persist(cycleTodoStatus(id));
      return;
    case 'toggle-note':
      e.stopPropagation();
      if (expandedNoteIds.has(id)) expandedNoteIds.delete(id);
      else expandedNoteIds.add(id);
      render();
      return;
    case 'edit-title':
      e.stopPropagation();
      startTitleEdit(id);
      return;
    case 'row-more':
      e.stopPropagation();
      openRowMenu(actionEl, id);
      return;
    case 'note-save':
      e.stopPropagation();
      saveNote(id);
      return;
    case 'note-cancel':
      e.stopPropagation();
      noteEditId = null;
      clearDraft(id);
      render();
      return;
    case 'due-clear':
      e.stopPropagation();
      dueEditId = null;
      clearDraft(id);
      persist(updateTodo(id, { dueAt: null }));
      return;
    case 'link-cancel':
      e.stopPropagation();
      cancelLinkEdit(id);
      return;
    default:
      return;
  }
}

function findTodo(id) {
  const { active, done } = getTodoGroups();
  return [...active, ...done].find(item => item.id === id) || null;
}

function switchTab(tab) {
  const next = tab === 'done' ? 'done' : 'active';
  if (next === activeTab) return;
  activeTab = next;
  cancelInlineEdit();
  selectedIds.clear();
  lastSelectedId = null;
  render();
}

/** 标记完成：条目离开当前 Tab，同时开启 6s 撤销窗口 */
function markDone(id) {
  const todo = findTodo(id);
  if (!todo) return;
  markUndoable(todo);
  persist(setTodoStatus(id, TODO_STATUS.DONE));
}

function restoreOne(id) {
  const todo = findTodo(id);
  if (!todo) return;
  const target = restoreTarget(todo);
  clearUndo();
  persist(restoreTodo(id), t('todo.restoredToast', { status: statusLabel(target) }));
}

function undoComplete(id) {
  restoreOne(id);
}

async function clearCompleted() {
  const { done } = getTodoGroups();
  if (done.length === 0) return;
  const ok = await confirmAction(
    t('todo.clearCompletedConfirmMsg', { n: done.length }),
    t('todo.clearCompletedConfirmTitle'),
  );
  if (!ok) return;
  const items = done.map(todo => ({ ...todo }));
  markClearUndoable(items);
  persist(clearCompletedTodos(), t('todo.clearedToast'));
}

function handleKeydown(e) {
  // 搜索框：Esc 清空关键词；其余按键交给输入框自己
  if (e.target === searchInputEl) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      searchQuery = '';
      e.target.value = '';
      render();
    }
    return;
  }

  // 行导航：焦点在条目上时 ↑/↓ 换行；焦点在输入框/编辑器里则让给光标移动
  if ((e.key === 'ArrowUp' || e.key === 'ArrowDown')
    && !e.target.closest?.('input, textarea, [contenteditable="true"]')) {
    if (e.target.closest?.('.todo-item')) {
      e.preventDefault();
      moveRowFocus(e.key === 'ArrowDown' ? 1 : -1);
      return;
    }
  }

  // 快速添加：回车新增并保持焦点，Esc 清空
  if (e.target === addInputEl) {
    if (e.key === 'Enter') {
      e.preventDefault();
      submitQuickAdd();
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      addInputEl.value = '';
      if (isOpen()) closePanel();
    }
    return;
  }

  // 标题行内编辑：回车保存，Esc 取消
  if (e.target.classList?.contains('todo-edit-input')) {
    const id = e.target.dataset.id;
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      const value = e.target.value.trim();
      titleEditId = null;
      if (!value) {
        clearDraft(id);
        render();
        return;
      }
      clearDraft(id);
      persist(updateTodo(id, { title: value }));
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      titleEditId = null;
      clearDraft(e.target.dataset.id);
      render();
    }
    return;
  }

  // 备注编辑：Ctrl/⌘+Enter 保存，Esc 取消
  if (e.target.classList?.contains('todo-note-input')) {
    if ((e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
      e.preventDefault();
      e.stopPropagation();
      saveNote(e.target.dataset.id);
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      noteEditId = null;
      clearDraft(e.target.dataset.id);
      render();
    }
    return;
  }

  // 链接编辑：回车关联，Esc 取消（空值回车 = 移除链接，与输入框内清空同语义）
  if (e.target.classList?.contains('todo-link-input')) {
    const id = e.target.dataset.id;
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      saveLink(id, e.target.value);
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      cancelLinkEdit(id);
    }
  }
}

// ==================== 快捷键（Alt + 字母） ====================
//
// 与侧边栏其它快捷键同一套约定（Alt+N/Q/E/V/F/S；Alt+W 为会话切换）：裸字母会被正在打字的问答
// 输入框吃掉，修饰键才能全局可用。行动作作用于「当前选中行」。

const TODO_SHORTCUTS = {
  KeyT: () => togglePanel(),
  KeyA: () => focusAddInput(),
  KeyB: (id) => startNoteEdit(id),
  KeyL: (id) => startLinkEdit(id),
  KeyD: (id) => toggleDone(id),
  KeyP: (id) => cyclePriority(id),
};

/** 面板动作（开关/聚焦添加）不需要选中行；其余四个需要 */
const PANEL_WIDE_SHORTCUTS = new Set(['KeyT', 'KeyA']);

function handleTodoShortcut(e) {
  if (!e.altKey || e.shiftKey || e.ctrlKey || e.metaKey) return;
  const run = TODO_SHORTCUTS[e.code];
  if (!run) return;

  if (PANEL_WIDE_SHORTCUTS.has(e.code)) {
    e.preventDefault();
    run();
    return;
  }

  const id = resolveTargetId();
  // 没有作用对象就不抢键：macOS 上 Alt+字母本来会打出特殊符号，不该被我们吞掉
  if (!id) return;
  e.preventDefault();
  run(id);
}

function rowItems() {
  return bodyEl ? Array.from(bodyEl.querySelectorAll('.todo-item')) : [];
}

/** 当前快捷键作用对象：焦点所在行 → 最后聚焦过的行 → 当前列表第一条 */
function resolveTargetId() {
  // 面板关着时 bodyEl 里还留着上次的行，不能让快捷键去操作看不见的条目
  if (!isOpen()) return null;
  const focused = document.activeElement?.closest?.('.todo-item');
  if (focused?.dataset.id && bodyEl.contains(focused)) return focused.dataset.id;
  const items = rowItems();
  if (activeId && items.some(el => el.dataset.id === activeId)) return activeId;
  return items[0]?.dataset.id || null;
}

/** ↑/↓ 在条目间移动焦点（列表边界夹住，不循环） */
function moveRowFocus(delta) {
  const items = rowItems();
  if (items.length === 0) return;
  const index = items.indexOf(document.activeElement?.closest?.('.todo-item'));
  const next = index === -1
    ? (delta > 0 ? items[0] : items[items.length - 1])
    : items[Math.max(0, Math.min(items.length - 1, index + delta))];
  if (next) next.focus();
}

/** 重渲染后把焦点送回原来那一行 */
function restoreRowFocus(id) {
  const el = rowItems().find(item => item.dataset.id === id);
  if (el) el.focus();
}

/** Alt+A：面板没开就先打开（openPanel 会自己把焦点送到添加框） */
function focusAddInput() {
  if (isOpen()) {
    addInputEl.focus();
    return;
  }
  openPanel();
}

function startNoteEdit(id) {
  noteEditId = id;
  expandedNoteIds.add(id);
  pendingEditorFocus = true;
  render();
}

function startTitleEdit(id) {
  cancelInlineEdit();
  titleEditId = id;
  pendingEditorFocus = true;
  render();
}

/** 双击标题或备注正文 → 直接进对应的行内编辑态 */
function handleDoubleClick(e) {
  const nameEl = e.target.closest?.('.todo-name');
  if (nameEl) {
    const id = nameEl.closest('.todo-item')?.dataset.id;
    if (!id) return;
    e.preventDefault();
    startTitleEdit(id);
    return;
  }
  const noteEl = e.target.closest?.('.todo-note');
  if (noteEl) {
    const id = noteEl.closest('.todo-item')?.dataset.id;
    if (!id) return;
    e.preventDefault();
    startNoteEdit(id);
  }
}

function startLinkEdit(id) {
  linkEditId = id;
  pendingEditorFocus = true;
  render();
}

/** Alt+D：已完成 → 智能恢复；其余 → 标记完成（带撤销窗口） */
function toggleDone(id) {
  const todo = findTodo(id);
  if (!todo) return;
  if (todo.status === TODO_STATUS.DONE) restoreOne(id);
  else markDone(id);
}

/** Alt+P：高 → 中 → 低 → 未设置 → 高 */
function cyclePriority(id) {
  const todo = findTodo(id);
  if (!todo) return;
  persist(setTodoPriority(id, nextPriority(todo.priority)));
}

function handleChange(e) {
  // 排序下拉：直接选中目标模式，不再循环切换
  if (e.target === sortSelectEl) {
    const value = e.target.value;
    sortMode = Object.values(TODO_SORT).includes(value) ? value : TODO_SORT.MANUAL;
    selectedIds.clear();
    lastSelectedId = null;
    render();
    return;
  }

  if (e.target.classList?.contains('todo-link-input')) {
    const id = e.target.dataset.id;
    // 回车保存完 linkEditId 已置空，而重渲染把还带着脏值的输入框从 DOM 拆下来时，
    // 浏览器会再补发一次 change —— 不守住这一道就会写两次、弹两条一样的 toast
    if (!linkEditId || linkEditId !== id) return;
    saveLink(id, e.target.value);
    return;
  }
  if (!e.target.classList?.contains('todo-due-input')) return;
  const id = e.target.dataset.id;
  const value = e.target.value;
  dueEditId = null;
  clearDraft(id);
  if (!value) {
    persist(updateTodo(id, { dueAt: null }));
    return;
  }
  const d = new Date(value + 'T00:00:00');
  persist(updateTodo(id, { dueAt: isNaN(d.getTime()) ? null : d.getTime() }));
}

/** 标题 / 备注 / 链接输入框失焦即保存，避免用户点别处后编辑内容丢失 */
function handleFocusOut(e) {
  if (e.target?.classList?.contains('todo-link-input')) {
    const id = e.target.dataset.id;
    if (!linkEditId || linkEditId !== id) return;
    saveLink(id, e.target.value);
    return;
  }
  if (e.target?.classList?.contains('todo-note-input')) {
    const id = e.target.dataset.id;
    // 点「取消」时已先结束编辑态（pointerdown 先于 blur），这里不能再写库
    if (!noteEditId || noteEditId !== id) return;
    saveNote(id);
    return;
  }
  if (!e.target?.classList?.contains('todo-edit-input')) return;
  const id = e.target.dataset.id;
  if (!titleEditId || titleEditId !== id) return;
  const value = e.target.value.trim();
  titleEditId = null;
  if (!value) {
    clearDraft(id);
    render();
    return;
  }
  clearDraft(id);
  updateTodo(id, { title: value }).then(ok => {
    if (!ok) showToast(t('todo.saveFailed'), 'error');
    else render();
  });
}

async function submitQuickAdd() {
  const title = addInputEl.value.trim();
  if (!title) return;
  addInputEl.value = '';
  // 新条目只会落在待办，在已完成 Tab 里添加要先转回去，否则「加了但看不见」
  if (activeTab === 'done') activeTab = 'active';
  const created = await addTodo(title);
  if (!created) {
    showToast(t('todo.saveFailed'), 'error');
  } else {
    // 追加在列表末尾：列表一长就落在可视区外，必须滚过去并短暂高亮
    requestAnimationFrame(() => revealNewItem(created.id));
  }
  addInputEl.focus();
}

/** 把新增条目滚进可视区（只滚列表容器，不牵动整页）并高亮一次 */
function revealNewItem(id) {
  const row = rowItems().find(el => el.dataset.id === id);
  if (!row) return;
  const bodyRect = bodyEl.getBoundingClientRect();
  const rowRect = row.getBoundingClientRect();
  if (rowRect.bottom > bodyRect.bottom - 4) {
    bodyEl.scrollTop += rowRect.bottom - bodyRect.bottom + 4;
  } else if (rowRect.top < bodyRect.top + 4) {
    bodyEl.scrollTop -= bodyRect.top - rowRect.top + 4;
  }
  row.classList.add('just-added');
  clearTimeout(revealTimer);
  revealTimer = setTimeout(() => row.classList.remove('just-added'), 1600);
}

function saveNote(id) {
  // 失焦保存已经结束时不再重复写库（例如 blur 后紧跟的保存按钮 click）
  if (noteEditId !== id) return;
  const input = bodyEl.querySelector(`.todo-note-input[data-id="${escapeAttr(id)}"]`);
  const note = input ? input.value : '';
  noteEditId = null;
  // 备注编辑结束即收起：列表只留「备注」折叠条，不占正文空间
  expandedNoteIds.delete(id);
  clearDraft(id);
  persist(updateTodo(id, { note }));
}

/**
 * 保存链接。校验在编排层：非法链接不会先上屏再回滚，也不会丢输入焦点以外的状态。
 * @param {string} id
 * @param {string} raw
 */
function saveLink(id, raw) {
  const hadLink = !!findTodo(id)?.link;
  linkEditId = null;
  clearDraft(id);
  const value = String(raw || '').trim();
  persist(setTodoLink(id, value), t(value ? 'todo.linkSavedToast' : (hadLink ? 'todo.linkRemovedToast' : 'todo.linkSavedToast')));
}

/** 取消链接编辑：只关编辑器，一个字节都不写库 */
function cancelLinkEdit(id) {
  linkEditId = null;
  clearDraft(id);
  render();
}

function cancelInlineEdit() {
  const had = titleEditId || noteEditId || dueEditId || linkEditId;
  titleEditId = null;
  noteEditId = null;
  dueEditId = null;
  linkEditId = null;
  pendingEditorFocus = false;
  clearDraft();
  if (had) render();
}

/** 破坏性操作的二次确认：优先用全局自定义弹窗；弹窗不可用时不做破坏性动作 */
async function confirmAction(message, title) {
  if (typeof window !== 'undefined' && typeof window.showCustomConfirm === 'function') {
    return Boolean(await window.showCustomConfirm(message, title));
  }
  return false;
}

// ==================== 更多菜单 ====================

function ensureMenu() {
  if (menuEl) return menuEl;
  menuEl = document.createElement('div');
  menuEl.className = 'todo-menu';
  document.body.appendChild(menuEl);
  menuEl.addEventListener('click', (e) => {
    const presetEl = e.target.closest('[data-due-preset]');
    if (presetEl) {
      const sid = presetEl.dataset.menuId;
      const preset = presetEl.dataset.duePreset;
      closeMenu();
      applyDuePreset(sid, preset);
      return;
    }
    const swatch = e.target.closest('[data-priority-value]');
    if (swatch) {
      const sid = swatch.dataset.menuId;
      const value = swatch.dataset.priorityValue || null;
      closeMenu();
      persist(setTodoPriority(sid, value));
      return;
    }
    const item = e.target.closest('[data-menu-action]');
    if (!item) return;
    const { menuAction, menuId } = item.dataset;
    closeMenu();
    handleMenuAction(menuAction, menuId);
  });
  return menuEl;
}

function closeMenu() {
  if (!menuEl) return;
  menuEl.remove();
  menuEl = null;
}

/** 快捷键角标：只有真有快捷键的项才输出，避免每个菜单项都挂一个空位 */
function kbdHtml(shortcut) {
  return shortcut ? `<kbd class="todo-menu-kbd">${escapeHtml(shortcut)}</kbd>` : '';
}

function menuRowHtml(item, id) {
  if (item.dueQuick) {
    const presets = [
      ['today', t('todo.dueToday')],
      ['tomorrow', t('todo.dueTomorrow')],
      ['next-week', t('todo.dueNextWeek')],
      ['clear', t('todo.dueClear')],
    ];
    return `<div class="todo-menu-row todo-due-quick">
      <span class="todo-menu-row-label">${escapeHtml(item.label)}</span>
      ${presets.map(([preset, label]) => `
        <button type="button" class="todo-due-preset" data-due-preset="${preset}"
          data-menu-id="${escapeAttr(id)}">${escapeHtml(label)}</button>`).join('')}
    </div>`;
  }
  if (item.swatches) {
    const levels = [
      ['', t('todo.priorityNone')],
      [TODO_PRIORITY.LOW, t('todo.priorityLow')],
      [TODO_PRIORITY.MEDIUM, t('todo.priorityMedium')],
      [TODO_PRIORITY.HIGH, t('todo.priorityHigh')],
    ];
    return `<div class="todo-menu-row">
      <span class="todo-menu-row-label">${escapeHtml(item.label)}</span>
      ${levels.map(([value, label]) => `
        <button type="button" class="todo-swatch${value ? ` ${value}` : ''}${item.current === value ? ' active' : ''}"
          data-priority-value="${escapeAttr(value)}" data-menu-id="${escapeAttr(id)}"
          title="${escapeAttr(t('todo.priorityTitle', { level: label }))}"
          aria-label="${escapeAttr(label)}"></button>`).join('')}
      ${kbdHtml(item.shortcut)}
    </div>`;
  }
  const divider = item.divider ? '<div class="todo-menu-sep"></div>' : '';
  return `${divider}<button type="button" data-menu-action="${escapeAttr(item.action)}" data-menu-id="${escapeAttr(id || '')}"
    class="todo-menu-item${item.danger ? ' danger' : ''}">
    ${item.icon || ''}<span>${escapeHtml(item.label)}</span>${kbdHtml(item.shortcut)}
  </button>`;
}

function openMenuAt(anchorEl, items, id) {
  const menu = ensureMenu();
  // divider 的语义是「这一项上方还有内容」，菜单顶部什么都没有：
  // 首项带着 divider 就会在菜单顶上多出一条没来由的横线
  const rows = items.map((item, index) => (index === 0 && item.divider ? { ...item, divider: false } : item));
  menu.innerHTML = rows.map(item => menuRowHtml(item, id)).join('');

  const rect = anchorEl.getBoundingClientRect();
  // 宽度不再用常量：菜单改成 max-content 自适应文案，定位必须拿实测值，
  // 否则长文案（如「复制并附提问模板」）会把菜单顶到视口外
  const width = menu.offsetWidth || 168;
  const height = menu.offsetHeight || 132;
  let left = Math.min(rect.right - width, window.innerWidth - width - 8);
  left = Math.max(8, left);
  let top = rect.bottom + 4;
  if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 4);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
}

/** 菜单顶部的状态动作：按当前状态给，让「标记完成 / 恢复」在文字菜单里看得见 */
function statusMenuItems(todo) {
  if (todo.status === TODO_STATUS.DONE) {
    const target = restoreTarget(todo);
    const items = [
      { action: 'restore', label: t('todo.restoreTo', { status: statusLabel(target) }), icon: ICONS.undo, shortcut: 'Alt+D', divider: true },
    ];
    // 智能恢复已经会回到待办时不再给重复项
    if (target !== TODO_STATUS.PENDING) {
      items.push({ action: 'set-pending', label: t('todo.backToPending'), icon: ICONS.circle });
    }
    return items;
  }
  if (todo.status === TODO_STATUS.DOING) {
    return [
      { action: 'set-done', label: t('todo.markDone'), icon: ICONS.check, shortcut: 'Alt+D', divider: true },
      { action: 'set-pending', label: t('todo.backToPending'), icon: ICONS.circle },
    ];
  }
  return [
    { action: 'set-doing', label: t('todo.startDoing'), icon: ICONS.play, divider: true },
    { action: 'set-done', label: t('todo.markDone'), icon: ICONS.check, shortcut: 'Alt+D' },
  ];
}

function openRowMenu(anchorEl, id) {
  const todo = findTodo(id);
  if (!todo) return;
  openMenuAt(anchorEl, [
    ...statusMenuItems(todo),
    { swatches: true, label: t('todo.priority'), current: todo.priority || '', shortcut: 'Alt+P', divider: true },
    { action: 'edit-title', label: t('todo.editTitleAction'), icon: ICONS.edit, divider: true },
    { action: 'edit-note', label: todo.note ? t('todo.editNote') : t('todo.addNote'), icon: ICONS.note, shortcut: 'Alt+B' },
    { dueQuick: true, label: t('todo.dueQuickLabel') },
    { action: 'set-due', label: t('todo.dueCustom'), icon: ICONS.calendar },
    { action: 'edit-link', label: todo.link ? t('todo.editLink') : t('todo.addLink'), icon: ICONS.link, shortcut: 'Alt+L' },
    { action: 'delete', label: t('todo.delete'), icon: ICONS.trash, danger: true, divider: true },
  ], id);
}

function openHeaderMenu(anchorEl) {
  const items = headerMenuItems();
  // 没有菜单项就干脆不弹，不给用户一个空盒子
  if (items.length === 0) return;
  openMenuAt(anchorEl, items, '');
}

/** 头部「更多」菜单：统计 / 导出… / 导入…。导出与导入的选项都在各自弹窗里一次选完 */
function headerMenuItems() {
  return [
    {
      action: 'toggle-add-top',
      label: t('todo.addToTop'),
      icon: addToTop ? ICONS.check : ICONS.circle,
      divider: true,
    },
    { action: 'stats', label: t('todo.statsEntry'), icon: ICONS.chart, divider: true },
    { action: 'export-options', label: t('todo.exportEntry'), icon: ICONS.download, divider: true },
    { action: 'import-options', label: t('todo.importEntry'), icon: ICONS.upload },
  ];
}

/** 导出：先弹选项弹窗（范围 + 格式），确认后再落文件 */
async function openExportDialog() {
  const { active, done } = getTodoGroups();
  const picked = await openExportOptions({
    counts: { all: active.length + done.length, active: active.length, done: done.length },
  });
  if (!picked) return;
  exportTodoScope(picked.scope, picked.format);
}

/** 导出：范围为空就不生成空文件，直接告诉用户「这块没东西」 */
function exportTodoScope(scope, format) {
  const { active, done } = getTodoGroups();
  const all = [...active, ...done];
  if (selectTodosForExport(all, scope).length === 0) {
    showToast(t('todo.exportEmptyToast'), 'info');
    return;
  }
  try {
    const name = downloadTodoExport(all, { scope, format });
    showToast(t('todo.exportedToast', { name }), 'success');
  } catch (e) {
    logger.error('[Todo] export failed:', e);
    showToast(t('todo.exportFailedToast'), 'error');
  }
}

/**
 * 导入：选文件 → 解析 → 选「合并 / 替换」→ 交给编排层落库
 * 替换的二次确认就在选项弹窗里（选中即亮出警告），不再额外弹确认框
 */
async function importTodoFile() {
  const file = await pickTodoImportFile();
  if (!file) return;

  const parsed = await readTodoImportFile(file);
  if (!parsed.ok) {
    showToast(t(parsed.reason === 'json' ? 'todo.importJsonError' : 'todo.importFormatError'), 'error');
    return;
  }

  const { active, done } = getTodoGroups();
  const mode = await openImportOptions({
    count: parsed.todos.length,
    existing: active.length + done.length,
  });
  if (!mode) return;

  // 先回待办 Tab：停在「已完成」页，导进来的条目看不见，用户会以为没成功
  activeTab = 'active';
  render();
  const result = await importTodos(parsed.todos, mode);
  if (!result.ok) {
    showToast(t(result.reason === 'empty' ? 'todo.importEmptyToast' : 'todo.importFailedToast'), 'error');
    return;
  }
  if (result.added === 0) {
    showToast(t('todo.importNothingNewToast', { skipped: result.skipped }), 'info');
    return;
  }
  showToast(t('todo.importedToast', { added: result.added, skipped: result.skipped }), 'success');
}

async function handleMenuAction(action, id) {
  const todo = findTodo(id);

  switch (action) {
    case 'set-doing':
      persist(setTodoStatus(id, TODO_STATUS.DOING));
      return;
    case 'set-pending':
      persist(setTodoStatus(id, TODO_STATUS.PENDING));
      return;
    case 'set-done':
      markDone(id);
      return;
    case 'restore':
      restoreOne(id);
      return;
    case 'edit-title':
      startTitleEdit(id);
      return;
    case 'edit-note':
      startNoteEdit(id);
      return;
    case 'set-due':
      dueEditId = id;
      pendingEditorFocus = true;
      render();
      return;
    case 'edit-link':
      startLinkEdit(id);
      return;
    case 'stats':
      openTodoStats();
      return;
    case 'toggle-add-top':
      toggleAddPosition();
      return;
    case 'export-options':
      openExportDialog();
      return;
    case 'import-options':
      importTodoFile();
      return;
    case 'delete': {
      const ok = await confirmAction(
        t('todo.deleteConfirmMsg', { title: todo?.title || '' }),
        t('todo.deleteConfirmTitle'),
      );
      if (ok) {
        persist(removeTodo(id), t('todo.deletedToast'));
      }
      return;
    }
    default:
  }
}

// ==================== 单条进出输入框 ====================

/** 取一条待办的组合文本（面板里找不到这条时返回空串） */
function itemDigest(id, options = {}) {
  const { active, done } = getTodoGroups();
  const todo = [...active, ...done].find(item => item.id === id);
  return todo ? buildItemDigest(todo, options) : '';
}

/**
 * 把一条待办填进问答输入框：标题 + 状态 + 优先级 + 截止 + 备注 + 链接
 * 不再是整份清单：积压越积越多，一整个清单塞进输入框反而没处下手
 */
function fillInputItem(id) {
  const digest = itemDigest(id);
  if (!digest) {
    showToast(t('todo.emptyDigestToast'), 'info');
    return;
  }

  const input = document.getElementById('userInput');
  if (!input) {
    showToast(t('todo.noInputToast'), 'error');
    return;
  }

  const base = input.value.replace(/\s+$/, '');
  input.value = base ? `${base}\n\n${digest}` : digest;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.focus();
  input.selectionStart = input.selectionEnd = input.value.length;
  adjustInputHeight();

  closePanel();
  showToast(t('todo.filledToast'), 'success');
}

/** 复制一条的组合文本（与填入 / 拖拽同一份口径，但不带 Markdown 勾选框前缀） */
function copyItem(id) {
  const digest = itemDigest(id, { plain: true });
  if (!digest) {
    showToast(t('todo.emptyDigestToast'), 'info');
    return;
  }
  copyText(digest, t('todo.copiedToast'));
}

/** 复制备注正文（不带标题等其它信息） */
function copyNote(id) {
  const todo = findTodo(id);
  const note = todo && todo.note ? todo.note.trim() : '';
  if (!note) {
    showToast(t('todo.emptyDigestToast'), 'info');
    return;
  }
  copyText(note, t('todo.copiedToast'));
}

/** 置顶：把该条移到待办列表第一位，免去长距离拖拽 */
function pinToTop(id) {
  const { active } = getTodoGroups();
  const index = active.findIndex(item => item.id === id);
  if (index <= 0) return;
  persist(reorderActiveTodos(index, 0), t('todo.pinnedToast'));
}

function copyText(text, successMessage) {
  try {
    navigator.clipboard.writeText(text).then(() => {
      showToast(successMessage, 'success');
    }).catch((e) => {
      logger.warn('[Todo] copy failed:', e);
      showToast(t('todo.copyFailed'), 'error');
    });
  } catch (e) {
    logger.warn('[Todo] clipboard unavailable:', e);
    showToast(t('todo.copyFailed'), 'error');
  }
}

// ==================== 拖拽排序 ====================

function handleDragStart(e) {
  const item = e.target.closest?.('.todo-item[draggable="true"]');
  if (!item) return;
  const list = item.closest('.todo-list[data-group="active"]');
  if (!list) return;
  const items = Array.from(list.querySelectorAll('.todo-item'));
  dragState = { id: item.dataset.id, from: items.indexOf(item), list };
  item.classList.add('dragging');
  // 拖出面板（例如拖到问答输入框）= 粘上这条的组合文本，能直接拿去追问 AI。
  // 内部重排读的是 dragState、不依赖 dataTransfer，换成文本不影响排序
  const { active, done } = getTodoGroups();
  const todo = [...active, ...done].find(t => t.id === item.dataset.id);
  try {
    e.dataTransfer.effectAllowed = 'copyMove';
    e.dataTransfer.setData('text/plain', buildItemDigest(todo) || item.dataset.id);
  } catch (err) { /* 忽略 */ }
}

function handleDragOver(e) {
  if (!dragState) return;
  e.preventDefault();
  const list = dragState.list;
  if (!list || !list.isConnected) return;

  const items = Array.from(list.querySelectorAll('.todo-item')).filter(el => !el.classList.contains('dragging'));
  let target = items.length;
  for (let i = 0; i < items.length; i++) {
    const rect = items[i].getBoundingClientRect();
    if (e.clientY < rect.top + rect.height / 2) {
      target = i;
      break;
    }
  }

  const placeholder = ensureDragPlaceholder();
  if (target >= items.length) list.appendChild(placeholder);
  else items[target].before(placeholder);
}

function ensureDragPlaceholder() {
  let el = bodyEl.querySelector('.todo-insert');
  if (el) return el;
  el = document.createElement('div');
  el.className = 'todo-insert';
  return el;
}

function handleDrop(e) {
  if (!dragState) return;
  e.preventDefault();
  const list = dragState.list;
  const placeholder = bodyEl.querySelector('.todo-insert');
  let to = dragState.from;
  if (placeholder && list) {
    const items = Array.from(list.querySelectorAll('.todo-item')).filter(el => !el.classList.contains('dragging'));
    const index = items.findIndex(el => placeholder.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    to = index === -1 ? items.length : index;
  }
  const from = dragState.from;
  cleanupDrag();
  if (from !== to) persist(reorderActiveTodos(from, to));
}

function cleanupDrag() {
  dragState = null;
  bodyEl?.querySelectorAll('.todo-item.dragging').forEach(el => el.classList.remove('dragging'));
  bodyEl?.querySelector('.todo-insert')?.remove();
}
