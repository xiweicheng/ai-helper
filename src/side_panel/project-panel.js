// side_panel/project-panel.js - 项目级资产（.ai-helper）侧栏面板
//
// 入口全部跟随会话：项目 = 当前会话 → 工作目录 → <workdir>/.ai-helper。
// 面板打开时冻结所属会话；会话切换时若没有未保存修改则自动跟随，
// 有修改则停留在原项目并给出横幅提示，避免把内容写进另一个项目。
import state from './state.js';
import { showToast, escapeHtml, escapeAttr } from './utils.js';
import { t, registerTranslations } from '../shared/i18n.js';
import {
  loadProjectContext,
  isProjectAssetsUnsupported,
  resetProjectSupportFlag,
} from './project-context.js';
import logger from '../shared/logger.js';

registerTranslations('zh', {
  projectPanel: {
    tag: '项目配置',
    title: '项目配置',
    close: '关闭',
    refresh: '刷新',
    init: '生成模板',
    copyPath: '复制路径',
    pathCopied: '路径已复制',
    loading: '加载中…',
    unsupported: '当前代理版本不支持项目配置，请升级代理服务',
    noSession: '当前会话还没有可用的工作目录',
    loadFailed: '加载项目配置失败：{error}',
    notInitTitle: '当前项目还没有项目级配置',
    notInitDesc: '初始化后会在工作目录下生成 <code>.ai-helper/</code>，包含提示词、规则、指令与技能；也可以自己创建该目录。',
    initDone: '已生成项目模板',
    initFailed: '生成模板失败：{error}',
    sectionInstructions: '提示词',
    sectionRules: '规则',
    sectionCommands: '指令',
    sectionSkills: '技能',
    addRule: '新建规则',
    addCommand: '新建指令',
    addSkill: '新建技能',
    addInstruction: '创建提示词',
    emptyInstructions: '暂无提示词',
    emptyRules: '暂无规则',
    emptyCommands: '暂无指令',
    emptySkills: '暂无技能',
    alwaysApply: '常驻',
    scoped: '按文件',
    disabledBadge: '已停用',
    resources: '{count} 个资源',
    resourcesLabel: '资源文件（在同目录中直接编辑）',
    edit: '编辑',
    delete: '删除',
    enable: '启用',
    disable: '停用',
    warnings: '{count} 个文件解析异常：{files}',
    editorNew: '新建{type}',
    editorEdit: '编辑{type}',
    slugLabel: '名称（用作文件名）',
    slugHint: '仅允许字母、数字、下划线、短横线与点',
    slugRequired: '请填写名称',
    slugInvalid: '名称不合法（仅允许字母、数字、下划线、短横线与点，且不能以点开头）',
    slugExists: '已存在同名资产，请换一个名称',
    contentLabel: '内容（Markdown，含 frontmatter）',
    contentRequired: '内容不能为空',
    formatHint: '格式说明',
    save: '保存',
    cancel: '取消',
    saved: '已保存',
    saveFailed: '保存失败：{error}',
    deleteTitle: '删除',
    deleteConfirm: '确定删除「{name}」吗？该操作会直接删除项目中的文件。',
    deleteSkillConfirm: '确定删除技能「{name}」吗？该技能目录下的 SKILL.md、scripts、templates、assets、references 会连同目录一起删除。',
    deleted: '已删除',
    deleteFailed: '删除失败：{error}',
    toggleFailed: '切换失败：{error}',
    discardTitle: '放弃未保存的修改',
    discardDesc: '当前编辑内容尚未保存，继续操作会丢失这些修改。',
    discard: '放弃修改',
    sessionChanged: '会话已切换到其他项目，点击载入新会话的项目',
    copyGlobalSkill: '从全局技能复制',
    copyTitle: '选择要复制的全局技能',
    copyEmpty: '没有可复制的全局技能',
    copyDone: '已复制到项目',
    copyFailed: '复制失败：{error}',
    duplicate: '复制',
    editorCopy: '复制{type}',
    importSkill: '导入技能',
    importTitle: '导入技能（Zip 包）',
    importDesc: '选择本地 Zip 包导入为项目技能；包内需包含 SKILL.md，可一并包含 scripts、templates、assets、references 资源。',
    importDropHint: '点击选择，或把 Zip 包拖到这里',
    importChosen: '已选择：{name}',
    importNotZip: '仅支持 .zip 压缩包',
    importTooLarge: 'Zip 包超过 50MB 上限',
    importSelectFile: '请选择要导入的 Zip 包',
    importDone: '已导入技能：{name}',
    importFailed: '导入失败：{error}',
    formatRule: 'frontmatter 支持：name（显示名）、description（描述）、priority（注入顺序，越大越前）、alwaysApply（是否常驻全文注入）、globs（按文件生效的匹配范围）。',
    formatCommand: 'frontmatter 支持：name、description、argument-hint。正文可用 $ARGUMENTS / $1..$9 作为占位符，插入输入框后由你替换。',
    formatSkill: 'frontmatter 支持：name、description、version。正文写执行说明；同目录下可放 scripts、templates、assets、references 资源。',
    formatInstructions: '纯 Markdown，会作为项目提示词全文注入系统提示词。',
    statusEnabled: '已启用',
    statusDisabled: '已停用',
  },
});

registerTranslations('en', {
  projectPanel: {
    tag: 'Project config',
    title: 'Project config',
    close: 'Close',
    refresh: 'Refresh',
    init: 'Generate templates',
    copyPath: 'Copy path',
    pathCopied: 'Path copied',
    loading: 'Loading…',
    unsupported: 'This agent version does not support project config. Please upgrade the agent.',
    noSession: 'No working directory for the current session',
    loadFailed: 'Failed to load project config: {error}',
    notInitTitle: 'This project has no project-level configuration yet',
    notInitDesc: 'Initialization creates <code>.ai-helper/</code> under the working directory with a prompt, rules, instructions and skills. You can also create the folder manually.',
    initDone: 'Project templates generated',
    initFailed: 'Failed to generate templates: {error}',
    sectionInstructions: 'Prompt',
    sectionRules: 'Rules',
    sectionCommands: 'Instructions',
    sectionSkills: 'Skills',
    addRule: 'New rule',
    addCommand: 'New instruction',
    addSkill: 'New skill',
    addInstruction: 'Create prompt',
    emptyInstructions: 'No prompt',
    emptyRules: 'No rules yet',
    emptyCommands: 'No instructions',
    emptySkills: 'No skills yet',
    alwaysApply: 'Always',
    scoped: 'Scoped',
    disabledBadge: 'Disabled',
    resources: '{count} resources',
    resourcesLabel: 'Resource files (edit them in the same folder)',
    edit: 'Edit',
    delete: 'Delete',
    enable: 'Enable',
    disable: 'Disable',
    warnings: '{count} file(s) failed to parse: {files}',
    editorNew: 'New {type}',
    editorEdit: 'Edit {type}',
    slugLabel: 'Name (used as file name)',
    slugHint: 'Letters, digits, underscore, hyphen and dot only',
    slugRequired: 'Please enter a name',
    slugInvalid: 'Invalid name (letters, digits, underscore, hyphen and dot only; must not start with a dot)',
    slugExists: 'An asset with this name already exists, please choose another',
    contentLabel: 'Content (Markdown with frontmatter)',
    contentRequired: 'Content cannot be empty',
    formatHint: 'Format',
    save: 'Save',
    cancel: 'Cancel',
    saved: 'Saved',
    saveFailed: 'Save failed: {error}',
    deleteTitle: 'Delete',
    deleteConfirm: 'Delete "{name}"? This removes the file from the project.',
    deleteSkillConfirm: 'Delete skill "{name}"? Its whole directory will be removed, including SKILL.md, scripts, templates, assets and references.',
    deleted: 'Deleted',
    deleteFailed: 'Delete failed: {error}',
    toggleFailed: 'Toggle failed: {error}',
    discardTitle: 'Discard unsaved changes',
    discardDesc: 'The current editor has unsaved changes. Continuing will lose them.',
    discard: 'Discard',
    sessionChanged: 'The session switched to another project. Click to load the new session project.',
    copyGlobalSkill: 'Copy from global skills',
    copyTitle: 'Select a global skill to copy',
    copyEmpty: 'No global skills available to copy',
    copyDone: 'Copied into the project',
    copyFailed: 'Copy failed: {error}',
    duplicate: 'Duplicate',
    editorCopy: 'Duplicate {type}',
    importSkill: 'Import skill',
    importTitle: 'Import skill (Zip)',
    importDesc: 'Pick a local Zip package to import as a project skill. It must contain SKILL.md and may include scripts, templates, assets and references.',
    importDropHint: 'Click to choose, or drop a Zip package here',
    importChosen: 'Selected: {name}',
    importNotZip: 'Only .zip packages are supported',
    importTooLarge: 'Zip package exceeds the 50MB limit',
    importSelectFile: 'Please choose a Zip package to import',
    importDone: 'Skill imported: {name}',
    importFailed: 'Import failed: {error}',
    formatRule: 'frontmatter fields: name, description, priority (higher first), alwaysApply (inject the full text), globs (file scope).',
    formatCommand: 'frontmatter fields: name, description, argument-hint. Use $ARGUMENTS / $1..$9 in the body as placeholders.',
    formatSkill: 'frontmatter fields: name, description, version. Put instructions in the body and resources under scripts/, templates/, assets/, references/.',
    formatInstructions: 'Plain Markdown injected as the project prompt.',
    statusEnabled: 'Enabled',
    statusDisabled: 'Disabled',
  },
});

const ICONS = {
  plus: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14"/><path d="M5 12h14"/></svg>',
  edit: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>',
  trash: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>',
  copy: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/></svg>',
  skill: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L3 14h7l-1 8 10-12h-7l1-8z"/></svg>',
  importIcon: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><polyline points="7 10 12 15 17 10"/><path d="M4 19h16"/></svg>',
  file: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>',
};

const KIND_LABELS = {
  instructions: 'projectPanel.sectionInstructions',
  rule: 'projectPanel.sectionRules',
  command: 'projectPanel.sectionCommands',
  skill: 'projectPanel.sectionSkills',
};

const FORMAT_HINTS = {
  instructions: 'projectPanel.formatInstructions',
  rule: 'projectPanel.formatRule',
  command: 'projectPanel.formatCommand',
  skill: 'projectPanel.formatSkill',
};

// 新建资产的名称占位提示：按类型给出不同示例，避免三种类型都显示 my-rule 被误当成默认值
const SLUG_PLACEHOLDERS = {
  rule: 'my-rule',
  command: 'my-command',
  skill: 'my-skill',
};

// 面板状态：打开时冻结所属会话
let panelOpen = false;
let panelSessionId = null;
let panelData = null;
let panelDirty = false;
let pendingSwitchSessionId = null;
// 加载序号：慢响应返回时若已切换会话/重新加载，丢弃旧结果，避免面板数据与操作目标错配
let panelLoadSeq = 0;
let drawerEl = null;
let editorEl = null;

function basenameOf(p) {
  if (!p) return '';
  const normalized = String(p).replace(/\\/g, '/').replace(/\/+$/, '');
  return normalized.split('/').pop() || '';
}

function formatPath(p) {
  const homeDir = state.agentPlatform?.homeDir || '';
  if (p && homeDir && p.startsWith(homeDir)) return `~${p.slice(homeDir.length)}`;
  return p || '';
}

/**
 * 面板头部展示用路径：过长时保留尾部（`.ai-helper` 这级才是关键信息），左侧加省略号。
 * 不能用 CSS direction:rtl 的省略号技巧——它会把 LTR 路径按段倒序重排，显示成乱序。
 */
function formatPathForDisplay(p, max = 52) {
  const text = formatPath(p);
  return text.length > max ? `…${text.slice(-(max - 1))}` : text;
}

function countsText(data) {
  const counts = data?.counts || {};
  return [
    `${t('projectPanel.sectionInstructions')} ${counts.instructions || 0}`,
    `${t('projectPanel.sectionRules')} ${counts.rules || 0}`,
    `${t('projectPanel.sectionCommands')} ${counts.commands || 0}`,
    `${t('projectPanel.sectionSkills')} ${counts.skills || 0}`,
  ].join(' · ');
}

function totalAssets(data) {
  const counts = data?.counts || {};
  return (counts.instructions || 0) + (counts.rules || 0)
    + (counts.commands || 0) + (counts.skills || 0);
}

/**
 * 通用确认弹窗（自定义，不使用原生 confirm）
 * @returns {Promise<boolean>}
 */
function confirmDialog({ title, message, confirmText, cancelText, danger = false }) {
  return new Promise((resolve) => {
    const mask = document.createElement('div');
    mask.className = 'project-modal-mask';
    mask.innerHTML = `
      <div class="project-modal project-confirm-modal" role="dialog" aria-modal="true">
        <div class="project-modal-header">
          <span class="project-modal-title">${escapeHtml(title)}</span>
          <button class="project-modal-close" data-confirm="cancel" aria-label="${escapeAttr(t('projectPanel.cancel'))}">×</button>
        </div>
        <div class="project-modal-body">
          <p class="project-confirm-text">${escapeHtml(message)}</p>
        </div>
        <div class="project-modal-footer">
          <button class="project-btn" data-confirm="cancel">${escapeHtml(cancelText || t('projectPanel.cancel'))}</button>
          <button class="project-btn ${danger ? 'project-btn-danger' : 'project-btn-primary'}" data-confirm="ok">${escapeHtml(confirmText || t('projectPanel.save'))}</button>
        </div>
      </div>
    `;
    document.body.appendChild(mask);

    const cleanup = (value) => {
      mask.remove();
      document.removeEventListener('keydown', onKeydown, true);
      resolve(value);
    };
    const onKeydown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        cleanup(false);
      } else if (event.key === 'Enter') {
        event.preventDefault();
        cleanup(true);
      }
    };
    mask.addEventListener('click', (event) => {
      const action = event.target.closest('[data-confirm]')?.dataset.confirm;
      if (!action) return;
      cleanup(action === 'ok');
    });
    document.addEventListener('keydown', onKeydown, true);
    requestAnimationFrame(() => mask.querySelector('[data-confirm="ok"]')?.focus());
  });
}

function ensureDrawer() {
  if (drawerEl) return drawerEl;

  drawerEl = document.createElement('div');
  drawerEl.className = 'project-drawer';
  drawerEl.id = 'projectDrawer';
  drawerEl.innerHTML = `
    <div class="project-drawer-mask"></div>
    <section class="project-drawer-panel" role="dialog" aria-modal="true" aria-label="${escapeAttr(t('projectPanel.title'))}">
      <header class="project-drawer-header">
        <div class="project-drawer-heading">
          <span class="project-drawer-title">${escapeHtml(t('projectPanel.title'))}</span>
          <span class="project-drawer-name" id="projectDrawerName"></span>
        </div>
        <div class="project-drawer-head-actions">
          <!-- 不用裸「×」：它与浏览器侧边栏右上角的关闭叉位置相近、外观相同，容易误点关掉整个插件；
               这里用圆形衬底 + 粗一点的叉做区分 -->
          <button class="project-icon-btn project-drawer-close" id="projectDrawerClose" title="${escapeAttr(t('projectPanel.close'))}" aria-label="${escapeAttr(t('projectPanel.close'))}">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>
          </button>
        </div>
      </header>
      <div class="project-drawer-path" id="projectDrawerPath"></div>
      <div class="project-drawer-banner" id="projectDrawerSessionBanner" hidden></div>
      <div class="project-drawer-banner project-drawer-banner-warn" id="projectDrawerWarnBanner" hidden></div>
      <div class="project-drawer-toolbar" id="projectDrawerToolbar"></div>
      <div class="project-drawer-body" id="projectDrawerBody"></div>
    </section>
  `;
  document.body.appendChild(drawerEl);
  // 初始为隐藏态：inert 阻止内部按钮被 Tab 聚焦，aria-hidden 做语义隐藏
  drawerEl.setAttribute('aria-hidden', 'true');
  drawerEl.setAttribute('inert', '');

  drawerEl.querySelector('#projectDrawerClose').addEventListener('click', () => closeProjectPanel());
  drawerEl.querySelector('#projectDrawerSessionBanner').addEventListener('click', async () => {
    if (pendingSwitchSessionId == null) return;
    const ok = await confirmDialog({
      title: t('projectPanel.discardTitle'),
      message: t('projectPanel.discardDesc'),
      confirmText: t('projectPanel.discard'),
      danger: true,
    });
    if (!ok) return;
    panelSessionId = pendingSwitchSessionId;
    pendingSwitchSessionId = null;
    panelDirty = false;
    hideSessionBanner();
    await loadAndRender();
  });

  drawerEl.querySelector('#projectDrawerBody').addEventListener('click', onBodyClick);
  drawerEl.querySelector('#projectDrawerToolbar').addEventListener('click', onToolbarClick);
  return drawerEl;
}

function showDrawer() {
  ensureDrawer();
  drawerEl.classList.add('show');
  drawerEl.removeAttribute('inert');
  drawerEl.setAttribute('aria-hidden', 'false');
  panelOpen = true;
  // 焦点移入抽屉，便于键盘操作与 Esc 关闭
  requestAnimationFrame(() => {
    drawerEl?.querySelector('#projectDrawerClose')?.focus();
  });
}

function hideDrawer() {
  if (!drawerEl) return;
  // 先把焦点移出抽屉：aria-hidden 不能落在仍持有焦点的子树上，否则 Chrome 会阻止并告警
  if (drawerEl.contains(document.activeElement)) {
    const tag = document.getElementById('projectTag');
    if (tag && tag.offsetParent !== null) tag.focus();
    else document.getElementById('userInput')?.focus();
  }
  drawerEl.classList.remove('show');
  drawerEl.setAttribute('aria-hidden', 'true');
  drawerEl.setAttribute('inert', '');
  panelOpen = false;
}

function hideSessionBanner() {
  const banner = document.getElementById('projectDrawerSessionBanner');
  if (banner) banner.hidden = true;
  pendingSwitchSessionId = null;
}

function showSessionBanner(sessionId) {
  pendingSwitchSessionId = sessionId;
  const banner = document.getElementById('projectDrawerSessionBanner');
  if (!banner) return;
  banner.hidden = false;
  banner.textContent = t('projectPanel.sessionChanged');
}

/**
 * 打开项目面板
 * @param {{ sessionId?: string|null }} [options]
 */
export async function openProjectPanel(options = {}) {
  const sessionId = options.sessionId !== undefined ? options.sessionId : state.activeSessionId;
  if (!sessionId) {
    showToast(t('projectPanel.noSession'), 'warning');
    return;
  }
  if (isProjectAssetsUnsupported()) {
    showToast(t('projectPanel.unsupported'), 'warning');
    return;
  }

  ensureDrawer();
  panelSessionId = sessionId;
  panelDirty = false;
  hideSessionBanner();
  showDrawer();
  await loadAndRender();
}

/**
 * 关闭项目面板
 * @param {boolean} [force] - true 时不询问未保存修改
 */
export async function closeProjectPanel(force = false) {
  if (panelDirty && !force) {
    const ok = await confirmDialog({
      title: t('projectPanel.discardTitle'),
      message: t('projectPanel.discardDesc'),
      confirmText: t('projectPanel.discard'),
      danger: true,
    });
    if (!ok) return;
  }
  panelDirty = false;
  panelData = null;
  // 关闭后作废在途加载，避免慢响应把旧项目数据写回已关闭的面板
  panelLoadSeq += 1;
  pendingSwitchSessionId = null;
  hideDrawer();
  refreshProjectTag();
}

async function loadAndRender() {
  const body = document.getElementById('projectDrawerBody');
  const sessionId = panelSessionId;
  if (!sessionId) return;
  const seq = ++panelLoadSeq;
  if (body) body.innerHTML = `<div class="project-loading">${escapeHtml(t('projectPanel.loading'))}</div>`;

  // apply=false：面板可能冻结在其他会话，不能把它的项目数据写进共享状态
  const data = await loadProjectContext({ sessionId, apply: false });
  // 期间已切换会话或发起了更新的加载：旧响应既不能写 panelData，也不能渲染到当前面板
  if (seq !== panelLoadSeq || panelSessionId !== sessionId) return;
  panelData = data;

  if (!data) {
    renderErrorState(isProjectAssetsUnsupported()
      ? t('projectPanel.unsupported')
      : t('projectPanel.loadFailed', { error: '' }));
    refreshProjectTag();
    return;
  }

  renderDrawer(data);
  refreshProjectTag();
}

function renderErrorState(message) {
  const body = document.getElementById('projectDrawerBody');
  if (!body) return;
  body.innerHTML = `
    <div class="project-empty">
      <div class="project-empty-title">${escapeHtml(message)}</div>
    </div>
  `;
}

function renderDrawer(data) {
  const nameEl = document.getElementById('projectDrawerName');
  if (nameEl) {
    const displayName = data?.meta?.name || basenameOf(data?.root) || '';
    nameEl.textContent = displayName;
    nameEl.title = displayName;
  }

  const pathEl = document.getElementById('projectDrawerPath');
  if (pathEl) {
    pathEl.textContent = formatPathForDisplay(data.dir);
    // 悬停提示保留完整绝对路径，方便用户核对 / 复制
    pathEl.title = data.dir || '';
  }

  renderWarnings(data);

  const toolbar = document.getElementById('projectDrawerToolbar');
  if (toolbar) {
    const exists = !!data.exists;
    toolbar.innerHTML = `
      ${!exists ? `<button class="project-btn project-btn-primary" data-act="init">${ICONS.plus}${escapeHtml(t('projectPanel.init'))}</button>` : ''}
      <button class="project-btn" data-act="refresh">${ICONS.refresh}${escapeHtml(t('projectPanel.refresh'))}</button>
      <button class="project-btn" data-act="copy-path">${ICONS.copy}${escapeHtml(t('projectPanel.copyPath'))}</button>
      <span class="project-toolbar-stats">${escapeHtml(countsText(data))}</span>
    `;
  }

  const body = document.getElementById('projectDrawerBody');
  if (!body) return;

  if (!data.exists) {
    body.innerHTML = `
      <div class="project-empty">
        <div class="project-empty-title">${escapeHtml(t('projectPanel.notInitTitle'))}</div>
        <div class="project-empty-desc">${t('projectPanel.notInitDesc')}</div>
      </div>
    `;
    return;
  }

  body.innerHTML = [
    renderInstructionsSection(data),
    renderListSection('rule', data.rules, 'projectPanel.addRule'),
    renderListSection('command', data.commands, 'projectPanel.addCommand'),
    renderSkillSection(data.skills),
  ].join('');
}

function renderWarnings(data) {
  const banner = document.getElementById('projectDrawerWarnBanner');
  if (!banner) return;
  const warnings = data?.warnings || [];
  if (!warnings.length) {
    banner.hidden = true;
    return;
  }
  banner.hidden = false;
  banner.textContent = t('projectPanel.warnings', {
    count: warnings.length,
    files: warnings.slice(0, 3).join(', '),
  });
}

function renderSectionHead(titleKey, count, addKind, addLabelKey) {
  const addBtn = addKind
    ? `<button class="project-add-btn" data-add="${addKind}">${ICONS.plus}<span>${escapeHtml(t(addLabelKey))}</span></button>`
    : '';
  return `
    <div class="project-section-head">
      <span class="project-section-title">${escapeHtml(t(titleKey))}<span class="project-section-count">${count}</span></span>
      ${addBtn}
    </div>
  `;
}

function renderInstructionsSection(data) {
  const instructions = data.instructions;
  const head = renderSectionHead('projectPanel.sectionInstructions', instructions ? 1 : 0, instructions ? null : 'instructions', 'projectPanel.addInstruction');
  if (!instructions) {
    return `
      <section class="project-section" data-kind="instructions">
        ${head}
        <div class="project-section-empty">${escapeHtml(t('projectPanel.emptyInstructions'))}</div>
      </section>
    `;
  }
  const preview = (instructions.body || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  return `
    <section class="project-section" data-kind="instructions">
      ${head}
      <div class="project-asset-item" data-id="${escapeAttr(instructions.id)}">
        <div class="project-asset-main">
          <div class="project-asset-title-row">
            <span class="project-asset-name" title="${escapeAttr(instructions.relPath)}">${escapeHtml(instructions.relPath)}</span>
          </div>
          <div class="project-asset-desc">${escapeHtml(preview || '—')}</div>
        </div>
        <div class="project-asset-actions">
          <button class="project-icon-btn" data-action="edit" data-id="${escapeAttr(instructions.id)}" title="${escapeAttr(t('projectPanel.edit'))}" aria-label="${escapeAttr(t('projectPanel.edit'))}">${ICONS.edit}</button>
        </div>
      </div>
    </section>
  `;
}

function renderListSection(kind, items, addLabelKey) {
  const titleKey = KIND_LABELS[kind];
  const head = renderSectionHead(titleKey, items.length, kind, addLabelKey);
  const emptyKey = kind === 'rule' ? 'projectPanel.emptyRules' : 'projectPanel.emptyCommands';

  const list = items.length === 0
    ? `<div class="project-section-empty">${escapeHtml(t(emptyKey))}</div>`
    : items.map(item => renderAssetItem(item, kind)).join('');

  return `
    <section class="project-section" data-kind="${kind}">
      ${head}
      ${list}
    </section>
  `;
}

function renderSkillSection(items) {
  const head = renderSectionHead('projectPanel.sectionSkills', items.length, 'skill', 'projectPanel.addSkill');
  const list = items.length === 0
    ? `<div class="project-section-empty">${escapeHtml(t('projectPanel.emptySkills'))}</div>`
    : items.map(item => renderAssetItem(item, 'skill')).join('');

  return `
    <section class="project-section" data-kind="skill">
      ${head}
      ${list}
      <div class="project-section-footer">
        <button class="project-add-btn" data-act="import-skill">${ICONS.importIcon}<span>${escapeHtml(t('projectPanel.importSkill'))}</span></button>
        <button class="project-add-btn" data-act="copy-global-skill">${ICONS.skill}<span>${escapeHtml(t('projectPanel.copyGlobalSkill'))}</span></button>
      </div>
    </section>
  `;
}

function renderAssetItem(item, kind) {
  const enabled = item.enabled !== false;
  const badges = [];
  if (kind === 'rule') {
    badges.push(`<span class="project-badge">${escapeHtml(item.alwaysApply ? t('projectPanel.alwaysApply') : t('projectPanel.scoped'))}</span>`);
  }
  if (kind === 'skill') {
    const resourceCount = item.resources?.length || 0;
    if (resourceCount > 0) {
      badges.push(`<span class="project-badge">${escapeHtml(t('projectPanel.resources', { count: resourceCount }))}</span>`);
    }
  }
  if (!enabled) {
    badges.push(`<span class="project-badge project-badge-off">${escapeHtml(t('projectPanel.disabledBadge'))}</span>`);
  }

  const desc = item.description || (kind === 'command' ? item.argumentHint : '') || '';
  return `
    <div class="project-asset-item ${enabled ? '' : 'is-disabled'}" data-id="${escapeAttr(item.id)}">
      <div class="project-asset-main">
        <div class="project-asset-title-row">
          <span class="project-asset-name" title="${escapeAttr(item.name)}">${escapeHtml(item.name)}</span>
          ${badges.join('')}
        </div>
        <div class="project-asset-desc" title="${escapeAttr(desc)}">${escapeHtml(desc || item.relPath)}</div>
      </div>
      <div class="project-asset-actions">
        <button class="project-switch" data-action="toggle" data-id="${escapeAttr(item.id)}" role="switch" aria-checked="${enabled ? 'true' : 'false'}" title="${escapeAttr(enabled ? t('projectPanel.disable') : t('projectPanel.enable'))}"><span class="project-switch-knob"></span></button>
        <button class="project-icon-btn" data-action="duplicate" data-id="${escapeAttr(item.id)}" title="${escapeAttr(t('projectPanel.duplicate'))}" aria-label="${escapeAttr(t('projectPanel.duplicate'))}">${ICONS.copy}</button>
        <button class="project-icon-btn" data-action="edit" data-id="${escapeAttr(item.id)}" title="${escapeAttr(t('projectPanel.edit'))}" aria-label="${escapeAttr(t('projectPanel.edit'))}">${ICONS.edit}</button>
        <button class="project-icon-btn project-icon-danger" data-action="delete" data-id="${escapeAttr(item.id)}" title="${escapeAttr(t('projectPanel.delete'))}" aria-label="${escapeAttr(t('projectPanel.delete'))}">${ICONS.trash}</button>
      </div>
    </div>
  `;
}

function findAssetById(id) {
  if (!panelData || !id) return null;
  if (panelData.instructions?.id === id) return panelData.instructions;
  return [...(panelData.rules || []), ...(panelData.commands || []), ...(panelData.skills || [])]
    .find(item => item.id === id) || null;
}

async function onToolbarClick(event) {
  const action = event.target.closest('[data-act]')?.dataset.act;
  if (!action) return;

  if (action === 'init') {
    await runInit();
  } else if (action === 'refresh') {
    await refreshFromDisk();
  } else if (action === 'copy-path') {
    await copyPath(panelData?.dir);
  }
}

async function onBodyClick(event) {
  const addKind = event.target.closest('[data-add]')?.dataset.add;
  if (addKind) {
    await openEditor({ kind: addKind });
    return;
  }

  const actionEl = event.target.closest('[data-action]');
  if (!actionEl) {
    if (event.target.closest('[data-act="copy-global-skill"]')) {
      await showCopyGlobalSkillModal();
    } else if (event.target.closest('[data-act="import-skill"]')) {
      await showImportSkillModal();
    }
    return;
  }

  const action = actionEl.dataset.action;
  const id = actionEl.dataset.id;
  const asset = findAssetById(id);
  if (!asset) return;

  if (action === 'edit') {
    await openEditor({ kind: asset.kind, asset });
  } else if (action === 'duplicate') {
    // 复制：把原内容带进「新建」编辑器，改完名字再保存，避免覆盖原资产
    await openEditor({ kind: asset.kind, copyFrom: asset });
  } else if (action === 'delete') {
    const ok = await confirmDialog({
      title: t('projectPanel.deleteTitle'),
      // 技能是目录资产：明确告诉用户脚本/资源会一并删除，避免误以为只删 SKILL.md
      message: asset.kind === 'skill'
        ? t('projectPanel.deleteSkillConfirm', { name: asset.name })
        : t('projectPanel.deleteConfirm', { name: asset.name }),
      confirmText: t('projectPanel.delete'),
      danger: true,
    });
    if (!ok) return;
    const result = await sendMessage({ type: 'PROJECT_ASSET_DELETE', id, sessionId: panelSessionId });
    if (result?.success) {
      showToast(t('projectPanel.deleted'), 'success');
      await refreshFromDisk();
    } else {
      showToast(t('projectPanel.deleteFailed', { error: result?.error || '' }), 'error');
    }
  } else if (action === 'toggle') {
    const enabled = asset.enabled === false;
    const result = await sendMessage({
      type: 'PROJECT_ASSET_TOGGLE',
      id,
      enabled,
      sessionId: panelSessionId,
    });
    if (result?.success) {
      await refreshFromDisk();
    } else {
      showToast(t('projectPanel.toggleFailed', { error: result?.error || '' }), 'error');
    }
  }
}

async function runInit() {
  const result = await sendMessage({ type: 'PROJECT_INIT', sessionId: panelSessionId });
  if (result?.success) {
    showToast(t('projectPanel.initDone'), 'success');
    await refreshFromDisk();
  } else {
    showToast(t('projectPanel.initFailed', { error: result?.error || '' }), 'error');
  }
}

async function refreshFromDisk() {
  await loadAndRender();
  // 面板改的是当前会话的项目：同步刷新共享状态，让 / 菜单与技能列表立即生效
  if (panelSessionId && panelSessionId === state.activeSessionId) {
    await loadProjectContext({ sessionId: panelSessionId });
  }
}

async function copyPath(path) {
  if (!path) return;
  try {
    await navigator.clipboard.writeText(path);
    showToast(t('projectPanel.pathCopied'), 'success');
  } catch (err) {
    logger.debug('[ProjectPanel] copy failed:', err?.message);
  }
}

function sendMessage(message) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          resolve({ success: false, error: chrome.runtime.lastError.message });
          return;
        }
        resolve(response || { success: false });
      });
    } catch (err) {
      resolve({ success: false, error: err.message });
    }
  });
}

/**
 * 复制资产时同步改掉 frontmatter 里的 name，避免复制件与原资产显示同名
 * @param {string} markdown
 * @param {string} newName
 */
function renameFrontmatterName(markdown, newName) {
  if (!newName) return markdown;
  const match = markdown.match(/^---\r?\n[\s\S]*?\r?\n---/);
  if (!match) return markdown;
  const block = match[0];
  if (!/^name:/m.test(block)) return markdown;
  const renamed = block.replace(/^name:.*$/m, `name: ${newName}`);
  return renamed + markdown.slice(block.length);
}

/**
 * 编辑器：新建 / 编辑 / 复制资产
 * @param {{ kind: string, asset?: Object, copyFrom?: Object }} options
 *   copyFrom：以已有资产内容为模板新建一份，slug 可改、保存为独立文件
 */
async function openEditor({ kind, asset = null, copyFrom = null }) {
  if (editorEl) editorEl.remove();

  const isCopy = !!copyFrom;
  const isEdit = !!asset && !isCopy;
  const source = copyFrom || asset;
  const kindLabel = t(KIND_LABELS[kind] || 'projectPanel.sectionRules');
  const typeLabel = kindLabel.replace(/s$/, '');

  let pristine = !isEdit;
  let submitting = false;
  // 内容是否被用户改动过：关闭时只对有改动的编辑做放弃确认
  let contentTouched = false;

  // 复制的默认名称：加 -copy 后缀，用户可改
  const copySlug = isCopy
    ? `${source?.slug || ''}-copy`
    : (source?.slug || '');

  const mask = document.createElement('div');
  mask.className = 'project-modal-mask project-editor-mask';
  mask.innerHTML = `
    <div class="project-modal project-editor-modal" role="dialog" aria-modal="true">
      <div class="project-modal-header">
        <span class="project-modal-title">${escapeHtml(isEdit
          ? t('projectPanel.editorEdit', { type: typeLabel })
          : (isCopy
              ? t('projectPanel.editorCopy', { type: typeLabel })
              : t('projectPanel.editorNew', { type: typeLabel })))}</span>
        <button class="project-modal-close" data-close="1" aria-label="${escapeAttr(t('projectPanel.close'))}">×</button>
      </div>
      <div class="project-modal-body">
        ${kind !== 'instructions' ? `
        <label class="project-field">
          <span class="project-field-label">${escapeHtml(t('projectPanel.slugLabel'))}</span>
          <input class="project-input" id="projectEditorSlug" type="text" placeholder="${escapeAttr(SLUG_PLACEHOLDERS[kind] || 'my-rule')}" value="${escapeAttr(copySlug)}" ${isEdit ? 'readonly' : ''}>
          <span class="project-field-hint">${escapeHtml(t('projectPanel.slugHint'))}</span>
        </label>` : ''}
        <label class="project-field project-field-grow">
          <span class="project-field-label">${escapeHtml(t('projectPanel.contentLabel'))}</span>
          <textarea class="project-textarea" id="projectEditorContent" spellcheck="false"></textarea>
        </label>
        <div class="project-editor-meta">
          <span class="project-editor-path" id="projectEditorPath"></span>
          <button class="project-link-btn" data-format="1">${escapeHtml(t('projectPanel.formatHint'))}</button>
        </div>
        ${kind === 'skill' && isEdit && asset.resources?.length > 0 ? `
        <div class="project-resource-block">
          <div class="project-field-label">${escapeHtml(t('projectPanel.resourcesLabel'))}</div>
          <div class="project-resource-list">
            ${asset.resources.map(item => `<span class="project-resource-item" title="${escapeAttr(item.name)}">${escapeHtml(item.name)}</span>`).join('')}
          </div>
        </div>` : ''}
        <div class="project-format-hint" id="projectFormatHint" hidden>${escapeHtml(t(FORMAT_HINTS[kind] || ''))}</div>
        <div class="project-editor-error" id="projectEditorError" hidden></div>
      </div>
      <div class="project-modal-footer">
        <button class="project-btn" data-close="1">${escapeHtml(t('projectPanel.cancel'))}</button>
        <button class="project-btn project-btn-primary" id="projectEditorSave">${escapeHtml(t('projectPanel.save'))}</button>
      </div>
    </div>
  `;
  document.body.appendChild(mask);
  editorEl = mask;

  const slugInput = mask.querySelector('#projectEditorSlug');
  const contentEl = mask.querySelector('#projectEditorContent');
  const pathEl = mask.querySelector('#projectEditorPath');
  const errorEl = mask.querySelector('#projectEditorError');
  const saveBtn = mask.querySelector('#projectEditorSave');

  const updatePath = () => {
    const slug = slugInput?.value.trim() || (isEdit ? asset?.slug : '');
    if (!slug) {
      pathEl.textContent = '';
      return;
    }
    const rel = kind === 'instructions'
      ? 'INSTRUCTIONS.md'
      : (kind === 'skill' ? `skills/${slug}/SKILL.md` : `${kind}s/${slug}.md`);
    pathEl.textContent = `.ai-helper/${rel}`;
  };

  const showError = (message) => {
    errorEl.hidden = !message;
    errorEl.textContent = message || '';
  };

  // 初始内容：编辑/复制取原文；新建取模板（模板中的 name 随 slug 变化，未手动改动时自动刷新）
  if (isEdit || isCopy) {
    contentEl.value = isCopy
      // 复制件的显示名加 -copy 后缀，保留原来的中文/说明性名称
      ? renameFrontmatterName(source.content || '', `${source?.name || copySlug}-copy`)
      : (source.content || '');
    // 复制的内容是既有的，改 slug 不能再按模板覆盖
    if (isCopy) pristine = false;
    updatePath();
  } else {
    const slugForTemplate = slugInput?.value.trim() || 'example';
    const template = await sendMessage({
      type: 'GET_PROJECT_TEMPLATE',
      kind,
      slug: slugForTemplate,
      sessionId: panelSessionId,
    });
    contentEl.value = template?.markdown || '';
    updatePath();
  }

  contentEl.addEventListener('input', () => {
    pristine = false;
    contentTouched = true;
    panelDirty = true;
    showError('');
  });

  let slugTimer = null;
  slugInput?.addEventListener('input', () => {
    updatePath();
    if (isEdit) return;
    clearTimeout(slugTimer);
    slugTimer = setTimeout(async () => {
      if (!pristine) return;
      const slug = slugInput.value.trim() || 'example';
      const template = await sendMessage({
        type: 'GET_PROJECT_TEMPLATE',
        kind,
        slug,
        sessionId: panelSessionId,
      });
      if (template?.markdown && pristine) contentEl.value = template.markdown;
    }, 300);
  });

  mask.querySelector('[data-format]')?.addEventListener('click', () => {
    const hint = mask.querySelector('#projectFormatHint');
    hint.hidden = !hint.hidden;
  });

  const closesWithDirtyCheck = async () => {
    if (!contentTouched) {
      closeEditor();
      return;
    }
    const ok = await confirmDialog({
      title: t('projectPanel.discardTitle'),
      message: t('projectPanel.discardDesc'),
      confirmText: t('projectPanel.discard'),
      danger: true,
    });
    if (ok) closeEditor();
  };

  for (const el of mask.querySelectorAll('[data-close]')) {
    el.addEventListener('click', () => {
      if (isEdit) {
        const changed = contentTouched || contentEl.value !== (asset.content || '');
        if (!changed) { closeEditor(); return; }
        confirmDialog({
          title: t('projectPanel.discardTitle'),
          message: t('projectPanel.discardDesc'),
          confirmText: t('projectPanel.discard'),
          danger: true,
        }).then((ok) => { if (ok) closeEditor(); });
      } else {
        closesWithDirtyCheck();
      }
    });
  }

  saveBtn.addEventListener('click', async () => {
    if (submitting) return;
    const slug = slugInput?.value.trim() || '';
    const markdown = contentEl.value;
    if (kind !== 'instructions' && !slug) {
      showError(t('projectPanel.slugRequired'));
      return;
    }
    // 新建/复制都要先拦住同名：代理端保存是直接覆盖写入，重名会静默吃掉已有资产
    if (kind !== 'instructions' && !isEdit) {
      const exists = [...(panelData?.rules || []), ...(panelData?.commands || []), ...(panelData?.skills || [])]
        .some(item => item.kind === kind && item.slug === slug);
      if (exists) {
        showError(t('projectPanel.slugExists'));
        return;
      }
    }
    if (!markdown.trim()) {
      showError(t('projectPanel.contentRequired'));
      return;
    }

    submitting = true;
    saveBtn.disabled = true;
    // 技能复制走整目录复制：把 scripts/templates/assets/references 一起带走，再覆盖 SKILL.md
    const result = (isCopy && kind === 'skill')
      ? await sendMessage({
          type: 'PROJECT_ASSET_DUPLICATE',
          sessionId: panelSessionId,
          payload: {
            kind,
            fromSlug: source?.slug,
            toSlug: slug,
            markdown,
          },
        })
      : await sendMessage({
          type: 'PROJECT_ASSET_SAVE',
          sessionId: panelSessionId,
          payload: {
            kind,
            id: isEdit ? asset.id : undefined,
            slug: kind === 'instructions' ? undefined : slug,
            markdown,
          },
        });
    submitting = false;
    saveBtn.disabled = false;

    if (result?.success) {
      panelDirty = false;
      closeEditor();
      showToast(t('projectPanel.saved'), 'success');
      await refreshFromDisk();
    } else {
      showError(result?.error || t('projectPanel.saveFailed', { error: '' }));
    }
  });

  requestAnimationFrame(() => {
    if (!isEdit && slugInput) slugInput.focus();
    else contentEl.focus();
  });
}

function closeEditor() {
  if (editorEl) {
    editorEl.remove();
    editorEl = null;
  }
  panelDirty = false;
}

/**
 * 从全局技能复制到项目
 */
async function showCopyGlobalSkillModal() {
  const response = await sendMessage({ type: 'GET_SKILL_LIST' });
  const skills = (response?.skills || []).filter(skill => skill.type === 'agent' && !skill.source?.includes('project'));

  const mask = document.createElement('div');
  mask.className = 'project-modal-mask';
  mask.innerHTML = `
    <div class="project-modal project-pick-modal" role="dialog" aria-modal="true">
      <div class="project-modal-header">
        <span class="project-modal-title">${escapeHtml(t('projectPanel.copyTitle'))}</span>
        <button class="project-modal-close" data-close="1" aria-label="${escapeAttr(t('projectPanel.close'))}">×</button>
      </div>
      <div class="project-modal-body project-pick-list">
        ${skills.length === 0
          ? `<div class="project-section-empty">${escapeHtml(t('projectPanel.copyEmpty'))}</div>`
          : skills.map(skill => `
            <button class="project-pick-item" data-name="${escapeAttr(skill.name)}">
              <span class="project-pick-name">${escapeHtml(skill.name)}</span>
              <span class="project-pick-desc">${escapeHtml(skill.description || '')}</span>
            </button>`).join('')}
      </div>
    </div>
  `;
  document.body.appendChild(mask);

  const close = () => mask.remove();
  mask.querySelector('[data-close]')?.addEventListener('click', close);
  mask.addEventListener('click', async (event) => {
    if (event.target === mask) return;
    const item = event.target.closest('.project-pick-item');
    if (!item) return;
    const name = item.dataset.name;
    item.disabled = true;
    const result = await sendMessage({ type: 'PROJECT_SKILL_COPY', name, sessionId: panelSessionId });
    if (result?.success) {
      close();
      showToast(t('projectPanel.copyDone'), 'success');
      await refreshFromDisk();
    } else {
      item.disabled = false;
      showToast(t('projectPanel.copyFailed', { error: result?.error || '' }), 'error');
    }
  });
}

/**
 * 从本地 Zip 包导入项目技能
 */
async function showImportSkillModal() {
  const mask = document.createElement('div');
  mask.className = 'project-modal-mask';
  mask.innerHTML = `
    <div class="project-modal project-import-modal" role="dialog" aria-modal="true">
      <div class="project-modal-header">
        <span class="project-modal-title">${escapeHtml(t('projectPanel.importTitle'))}</span>
        <button class="project-modal-close" data-close="1" aria-label="${escapeAttr(t('projectPanel.close'))}">×</button>
      </div>
      <div class="project-modal-body">
        <p class="project-import-desc">${escapeHtml(t('projectPanel.importDesc'))}</p>
        <div class="project-drop-zone" id="projectSkillDrop" role="button" tabindex="0">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><polyline points="7 10 12 15 17 10"/><path d="M4 19h16"/></svg>
          <span class="project-drop-hint">${escapeHtml(t('projectPanel.importDropHint'))}</span>
          <span class="project-drop-file" id="projectSkillFileName" hidden></span>
          <input id="projectSkillZip" type="file" accept=".zip,application/zip" hidden>
        </div>
        <div class="project-editor-error" id="projectImportError" hidden></div>
      </div>
      <div class="project-modal-footer">
        <button class="project-btn" data-close="1">${escapeHtml(t('projectPanel.cancel'))}</button>
        <button class="project-btn project-btn-primary" id="projectImportConfirm">${escapeHtml(t('projectPanel.importSkill'))}</button>
      </div>
    </div>
  `;
  document.body.appendChild(mask);

  const fileInput = mask.querySelector('#projectSkillZip');
  const dropZone = mask.querySelector('#projectSkillDrop');
  const fileNameEl = mask.querySelector('#projectSkillFileName');
  const errorEl = mask.querySelector('#projectImportError');
  const confirmBtn = mask.querySelector('#projectImportConfirm');
  const MAX_ZIP_SIZE = 50 * 1024 * 1024;
  // 拖进来的文件优先；用输入框重新选择时以输入框为准
  let droppedFile = null;

  const onKeydown = (event) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    close();
  };
  const close = () => {
    document.removeEventListener('keydown', onKeydown, true);
    mask.remove();
  };
  const showError = (message) => {
    errorEl.hidden = !message;
    errorEl.textContent = message || '';
  };
  const getPickedFile = () => droppedFile || fileInput?.files?.[0] || null;
  const showPickedFile = (file) => {
    fileNameEl.hidden = !file;
    fileNameEl.textContent = file ? t('projectPanel.importChosen', { name: file.name }) : '';
  };
  /**
   * 校验文件并回显：只收 zip，且限制 50MB（base64 传输体积会再涨约 1/3）
   * @returns {boolean} 是否可用
   */
  const acceptFile = (file) => {
    if (!file) {
      showError(t('projectPanel.importSelectFile'));
      return false;
    }
    if (!/\.zip$/i.test(file.name || '')) {
      showError(t('projectPanel.importNotZip'));
      return false;
    }
    if (file.size > MAX_ZIP_SIZE) {
      showError(t('projectPanel.importTooLarge'));
      return false;
    }
    showError('');
    showPickedFile(file);
    return true;
  };

  mask.querySelectorAll('[data-close]').forEach(el => el.addEventListener('click', close));
  document.addEventListener('keydown', onKeydown, true);

  dropZone.addEventListener('click', () => fileInput.click());
  dropZone.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      fileInput.click();
    }
  });
  fileInput.addEventListener('change', () => {
    droppedFile = null;
    acceptFile(fileInput.files?.[0]);
  });
  dropZone.addEventListener('dragover', (event) => {
    event.preventDefault();
    dropZone.classList.add('drag-over');
  });
  dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
  dropZone.addEventListener('drop', (event) => {
    event.preventDefault();
    dropZone.classList.remove('drag-over');
    const file = event.dataTransfer?.files?.[0];
    if (!acceptFile(file)) return;
    droppedFile = file;
    try {
      // 同步到 input，便于统一读取并支持后续重选
      fileInput.files = event.dataTransfer.files;
    } catch {
      // 某些环境不允许直接赋值 FileList，读取时走 droppedFile 兜底
    }
  });

  confirmBtn.addEventListener('click', async () => {
    const file = getPickedFile();
    if (!acceptFile(file)) return;
    confirmBtn.disabled = true;
    showError('');
    try {
      const zipData = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
        reader.onerror = () => reject(new Error(t('projectPanel.importFailed', { error: '' })));
        reader.readAsDataURL(file);
      });
      const result = await sendMessage({
        type: 'PROJECT_SKILL_IMPORT',
        zipData,
        sessionId: panelSessionId,
      });
      if (result?.success) {
        close();
        showToast(t('projectPanel.importDone', { name: result.skill?.name || file.name }), 'success');
        await refreshFromDisk();
      } else {
        showError(t('projectPanel.importFailed', { error: result?.error || '' }));
      }
    } catch (err) {
      showError(t('projectPanel.importFailed', { error: err?.message || '' }));
    } finally {
      confirmBtn.disabled = false;
    }
  });
}

/**
 * 更新输入区信息带上的「项目」chip
 */
export async function refreshProjectTag() {
  const el = document.getElementById('projectTag');
  if (!el) return;

  if (state.agentPlatform?.connected !== true || isProjectAssetsUnsupported()) {
    el.style.display = 'none';
    return;
  }

  // chip 永远反映「当前活跃会话」的项目；面板可能因未保存编辑冻结在旧会话
  const chipSessionId = state.activeSessionId;
  const data = await loadProjectContext({ sessionId: chipSessionId });
  // 期间已切换会话：本次结果不再代表当前 chip，交给后续事件刷新
  if (state.activeSessionId !== chipSessionId) return;

  // 仍拿不到目录：隐藏入口（没有工作目录就没有项目概念）
  if (!data || !data.dir) {
    el.style.display = 'none';
    return;
  }

  el.style.display = '';
  const total = totalAssets(data);
  const labelEl = el.querySelector('.project-tag-name');
  // chip 只做入口标识，不再显示资产数量（数字放这里参考意义不大，反而显得杂乱）
  if (labelEl) labelEl.textContent = t('projectPanel.tag');
  // 有资产时整枚 chip 转为品牌色（不再额外显示圆点，圆点在输入区视觉突兀）
  el.dataset.active = total > 0 ? 'true' : 'false';
  el.title = `${formatPath(data.dir)}\n${countsText(data)}`;
  el.setAttribute('aria-label', `${t('projectPanel.title')}: ${countsText(data)}`);
}

/**
 * 会话切换 / 工作目录变化时，面板与 chip 的跟随逻辑
 */
function handleSessionChanged() {
  // 会话切换或会话内切工作目录：按新会话重新拉取，chip 与共享状态跟随
  loadProjectContext({ sessionId: state.activeSessionId })
    .then(() => refreshProjectTag())
    .catch(() => {});
  if (!panelOpen) return;

  const activeId = state.activeSessionId || null;
  if (!activeId) return;
  if (activeId === panelSessionId) {
    if (!panelDirty) loadAndRender();
    return;
  }

  if (!panelDirty) {
    panelSessionId = activeId;
    hideSessionBanner();
    loadAndRender();
  } else {
    showSessionBanner(activeId);
  }
}

/**
 * 初始化：绑定入口与事件
 */
export function initProjectPanel() {
  const tag = document.getElementById('projectTag');
  const tagName = tag?.querySelector('.project-tag-name');
  if (tagName) tagName.textContent = t('projectPanel.tag');
  tag?.addEventListener('click', (event) => {
    event.stopPropagation();
    openProjectPanel();
  });

  // "+" 菜单入口
  const addMenuBtn = document.getElementById('addMenuProjectBtn');
  const addMenuLabel = addMenuBtn?.querySelector('.add-item-label');
  if (addMenuLabel) addMenuLabel.textContent = t('projectPanel.title');
  addMenuBtn?.addEventListener('click', (event) => {
    event.stopPropagation();
    openProjectPanel();
  });

  document.addEventListener('session-switched', handleSessionChanged);
  document.addEventListener('session-workdir-changed', handleSessionChanged);
  document.addEventListener('agent-model-changed', () => {
    // 代理重连/升级后重新探测项目资产能力
    resetProjectSupportFlag();
    refreshProjectTag();
    if (panelOpen && !panelDirty) loadAndRender();
  });

  // Esc：先关编辑弹窗；再关抽屉（未保存时走确认）
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    // 确认弹窗 / 技能选择 / 导入弹窗自己处理 Esc，避免在这里再触发一次编辑器关闭流程
    if (document.querySelector('.project-confirm-modal, .project-pick-modal, .project-import-modal')) return;
    if (editorEl) {
      event.stopPropagation();
      editorEl.querySelector('[data-close]')?.click();
      return;
    }
    if (panelOpen) {
      event.stopPropagation();
      closeProjectPanel();
    }
  }, true);

  // 刷新 chip（等代理状态就绪）
  refreshProjectTag();
  setTimeout(() => {
    refreshProjectTag();
  }, 1200);
}
