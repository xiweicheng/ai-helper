// options/index.js - 选项页面入口

import { initTheme, getTheme, setTheme, subscribeTheme } from '../shared/theme.js';
import { initFontScale, getFontScale, setFontScale, subscribeFontScale, FONT_SCALE_MIN, FONT_SCALE_MAX, FONT_SCALE_STEP } from '../shared/font-scale.js';
import { currentModel, setCurrentModel, PRESET_MODELS, loadConfig, saveConfig, addCustomModelToDropdown, removeCustomModel, saveCustomModels, loadCustomModels, updateModelSelection, updateSelectedCtxBadge, applyModelContextWindow, commitModelContextWindow, filterModelDropdown, showStatus, showToast, syncQueueAutoCarryFields, syncGoalFields, persistGoalSwitch } from './config-manager.js';
import { openCtxPopover, closeCtxPopover, containsCtxPopoverEl } from './ctx-popover.js';
import { encodeSecret, decodeSecret } from '../shared/secret.js';
import { currentImageModel, setCurrentImageModel, addCustomImageModelToDropdown, removeImageModel, loadImageModels, updateImageModelSelection, commitImageModelContextWindow } from './config-manager.js';
import { addCustomApiBase, removeApiBase, saveApiBases, loadApiBases, updateApiBaseSelection } from './config-manager.js';
import { addCustomImageApiBase, removeImageApiBase, saveImageApiBases, loadImageApiBases, updateImageApiBaseSelection } from './config-manager.js';
import { getDefaultSystemPrompt } from './constants.js';
import { fetchModelList } from './model-fetcher.js';
import {
  loadToolbarTools,
  renderToolbarToolsList,
  saveToolbarConfig,
  moveTool,
  deleteTool,
  openToolEditModal,
  closeToolEditModal,
  saveToolEdit,
  loadBlockedDomainsUI,
  addBlockedDomain,
  removeBlockedDomain
} from './toolbar-config.js';
import { showExportDialog, triggerImport, handleImportFile, initConfigIOEvents } from './config-io.js';
import {
  loadNetworkAllowlistUI,
  addNetworkHost,
  removeNetworkHost,
  setNetworkAllowlistVisible
} from './network-access-config.js';
import { initWebSearchConfig, saveWebSearchConfig } from './web-search-config.js';
import { initProfileManager } from './profile-manager.js';
import { ensureProfilesMigrated } from '../shared/model-profiles.js';
import { SIDE_RAIL_STORAGE_KEY, normalizeSideRailEntries } from '../shared/side-rail-entries.js';
import { initSystemPromptWriter } from './system-prompt-writer.js';
import { initToolbox, refreshToolbox, refreshVoicePanel } from './toolbox-config.js';
import { initKnowledgePanel, refreshKnowledgePanel } from './knowledge-panel.js';
import { initMemoryPanel, refreshMemoryPanel, saveMemoryFromGlobalSave } from './memory-panel.js';
import { initSaveBarSticky } from './save-bar.js';
import { initInstallGuide } from './install-guide.js';
import { showCustomConfirm } from './toolbox-shared.js';
import logger from '../shared/logger.js';
import { initI18n, applyI18n, subscribe, setLanguage, getLanguage, SUPPORTED_LANGUAGES, t } from '../shared/i18n.js';
import { repaintLoopTimeout } from './loop-timeout-slider.js';

let currentTools = [];

// Tab 激活时的数据刷新注册表。
// 激活一共有四条路径（按钮点击、hash 直达、optionsInitialTab、SWITCH_TAB 消息），它们最终都汇到
// switchTab；刷新若只挂在按钮 click 上，F5 和从侧边栏跳进来这两条就会停在空数据。
const tabRefreshers = {};

// Tab 的「代理端保存」注册表。底部那颗全局「保存配置」在存完扩展自身设置后，
// 若当前 Tab 在此注册了代理保存入口，就顺带把该 Tab 的配置推到代理端；
// 连接态判断与离线跳过由各个 saver 自己负责（记忆 Tab 未连接时静默跳过）。
const tabAgentSavers = {};

function getActiveTabName() {
  return document.querySelector('.tab-panel.active')?.dataset.tab || null;
}

// 全局保存：先走原有的扩展设置保存，再触发当前 Tab 已注册的代理端保存。
// 两者解耦——即使 saveConfig 因扩展必填项校验失败提前返回，代理端那份仍按连接态独立处理。
async function onGlobalSave() {
  saveWebSearchConfig();
  saveConfig();
  const saver = tabAgentSavers[getActiveTabName()];
  if (saver) {
    try {
      await saver();
    } catch (err) {
      logger.warn('[Options] tab agent save failed:', err.message);
    }
  }
}

// Tab 切换函数
function switchTab(tabName) {
  document.querySelectorAll('.tab-nav-btn').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
  
  const btn = document.querySelector(`.tab-nav-btn[data-tab="${tabName}"]`);
  const panel = document.querySelector(`.tab-panel[data-tab="${tabName}"]`);
  if (btn) btn.classList.add('active');
  if (panel) panel.classList.add('active');
  
  // 更新 hash（不触发 hashchange）
  if (window.location.hash !== '#' + tabName) {
    history.replaceState(null, '', '#' + tabName);
  }

  // 已注册刷新入口的面板进入时重拉一次：三个面板的数据源都在 agent / storage，
  // 只挂在按钮 click 上会让 hash 直达与 F5 两条路径停在空数据
  tabRefreshers[tabName]?.();
}

// 根据 hash 激活对应 tab
function activateByHash() {
  const hash = window.location.hash.replace('#', '');
  const validTabs = ['basic', 'toolbar', 'react', 'chat', 'agent', 'toolbox', 'voice', 'knowledge', 'memory'];
  // 侧边栏「去授权」直达：语音输入已独立成 Tab，落点就是麦克风小节（#asr 旧链接继续有效）
  if (hash === 'asr') {
    switchTab('voice');
    focusMicBlock();
    return;
  }
  if (validTabs.includes(hash)) {
    switchTab(hash);
  }
}

/**
 * #asr 直达的落点：麦克风小节（总开关关着时它被收起，就退回到整个区块）
 * 面板切过来后 refreshAsrSection 是异步渲染的，所以状态未就绪时短暂重试几次
 * @param {number} [attempt]
 */
function focusMicBlock(attempt = 0) {
  const mic = document.getElementById('asrMicBlock');
  if (!mic || mic.getBoundingClientRect().height === 0) {
    if (attempt < 8) setTimeout(() => focusMicBlock(attempt + 1), 120);
    return;
  }
  mic.scrollIntoView({ behavior: 'smooth', block: 'center' });
  mic.classList.remove('section-flash');
  // 强制重排：连续两次 #asr 直达也要能重放动画
  void mic.offsetWidth;
  mic.classList.add('section-flash');
  setTimeout(() => mic.classList.remove('section-flash'), 2000);
}

// 页面加载时获取已保存的配置
document.addEventListener('DOMContentLoaded', async function() {
  // 字号缩放先落地（在主题显形前应用，避免刷新时先小字号渲染再跳大）
  await initFontScale();
  // 主题优先初始化：翻转 <html data-theme>，早于其余渲染（防闪烁镜像已在模块顶层预打）
  await initTheme();
  // 初始化国际化（读取语言偏好 + 跨环境同步监听）
  await initI18n();
  applyI18n();
  subscribe(() => {
    applyI18n();
    // 滑杆读数与 aria-valuetext 由 JS 拼接，applyI18n 只认静态 data-i18n 标签、刷不到 → 切语言后按当前档位重绘
    repaintLoopTimeout();
    // 语言切换时重新加载并渲染工具栏列表（内置工具名称随语言变化）
    loadToolbarTools().then((tools) => {
      currentTools = tools;
      renderToolbarToolsList(currentTools);
    });
  });

  // 初始化语言选择器（自定义下拉框，与其他下拉框风格一致）
  const langInput = document.getElementById('languageInput');
  const langDropdown = document.getElementById('languageDropdown');
  if (langInput && langDropdown) {
    const renderLanguageOptions = (selectedCode) => {
      langDropdown.innerHTML = '';
      SUPPORTED_LANGUAGES.forEach(({ code, label }) => {
        const option = document.createElement('div');
        option.className = 'model-option' + (code === selectedCode ? ' selected' : '');
        option.dataset.value = code;
        option.textContent = label;
        langDropdown.appendChild(option);
      });
      const current = SUPPORTED_LANGUAGES.find(x => x.code === selectedCode);
      langInput.value = current ? current.label : '';
    };
    renderLanguageOptions(getLanguage());
    // 侧边栏菜单切语言后，本页语言选择器同步回显
    subscribe((lang) => { renderLanguageOptions(lang); });

    langInput.addEventListener('click', (e) => {
      e.stopPropagation();
      langDropdown.classList.toggle('show');
    });

    langDropdown.addEventListener('click', (e) => {
      const option = e.target.closest('.model-option');
      if (!option) return;
      e.stopPropagation();
      const code = option.dataset.value;
      langDropdown.querySelectorAll('.model-option').forEach(o => o.classList.remove('selected'));
      option.classList.add('selected');
      langInput.value = option.textContent;
      langDropdown.classList.remove('show');
      setLanguage(code);
      applyI18n();
      showToast(t('settings.languageChanged'), 'success');
    });

    document.addEventListener('click', (e) => {
      if (!langDropdown.contains(e.target) && e.target !== langInput) {
        langDropdown.classList.remove('show');
      }
    });
  }

  // 外观主题三分段：回显当前偏好 + change 即时持久化（setTheme 写 storage 并本地翻转）
  // + 订阅跨页面同步（侧边栏改主题时本卡片跟随回显）
  const syncThemeSegmentUI = () => {
    const pref = getTheme();
    document.querySelectorAll('#themeSegment input[name="themePref"]').forEach((r) => { r.checked = (r.value === pref); });
  };
  syncThemeSegmentUI();
  document.querySelectorAll('#themeSegment input[name="themePref"]').forEach((radio) => {
    radio.addEventListener('change', () => { if (radio.checked) setTheme(radio.value); });
  });
  subscribeTheme(syncThemeSegmentUI);

  // 字体大小步进控件：减 / 百分比输入框 / 加（支持 80%~150%，可手动输入）
  const fontScaleInput = document.getElementById('fontScaleInput');
  const fontScaleMinusBtn = document.getElementById('fontScaleMinusBtn');
  const fontScalePlusBtn = document.getElementById('fontScalePlusBtn');
  const syncFontScaleUI = () => {
    const cur = getFontScale();
    if (fontScaleInput && document.activeElement !== fontScaleInput) fontScaleInput.value = String(cur);
    if (fontScaleMinusBtn) fontScaleMinusBtn.disabled = cur <= FONT_SCALE_MIN;
    if (fontScalePlusBtn) fontScalePlusBtn.disabled = cur >= FONT_SCALE_MAX;
  };
  const commitFontScaleInput = () => {
    if (!fontScaleInput) return;
    const digits = fontScaleInput.value.replace(/[^\d]/g, '');
    if (digits) setFontScale(Number(digits));
    fontScaleInput.value = String(getFontScale());
  };
  if (fontScaleMinusBtn) fontScaleMinusBtn.addEventListener('click', () => setFontScale(getFontScale() - FONT_SCALE_STEP));
  if (fontScalePlusBtn) fontScalePlusBtn.addEventListener('click', () => setFontScale(getFontScale() + FONT_SCALE_STEP));
  if (fontScaleInput) {
    fontScaleInput.addEventListener('change', commitFontScaleInput);
    fontScaleInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); fontScaleInput.blur(); }
    });
    fontScaleInput.addEventListener('focus', () => fontScaleInput.select());
  }
  syncFontScaleUI();
  subscribeFontScale(syncFontScaleUI);

  // 使用技巧轮播条开关：变化即时落盘，侧边栏通过 storage.onChanged 立即响应
  const usageTipsEl = document.getElementById('usageTipsEnabled');
  if (usageTipsEl) {
    usageTipsEl.addEventListener('change', () => {
      chrome.storage.local.set({ usageTipsEnabled: usageTipsEl.checked });
    });
  }

  // Tab 切换事件
  document.querySelectorAll('.tab-nav-btn').forEach(btn => {
    btn.addEventListener('click', function() {
      switchTab(this.dataset.tab);
    });
  });

  // 初始化可折叠说明块（所有 .info-box 和 .warning-box 默认折叠）
  document.querySelectorAll('.info-box, .warning-box').forEach(box => {
    const h3 = box.querySelector('h3');
    if (!h3 || box.classList.contains('collapsible')) return;

    // 添加 collapsible 结构和箭头
    box.classList.add('collapsible', 'collapsed');
    h3.classList.add('collapsible-header');
    const arrow = document.createElement('span');
    arrow.className = 'collapsible-arrow';
    arrow.textContent = '▶';
    h3.appendChild(arrow);

    // 将 h3 之后的内容包裹到 collapsible-body
    const body = document.createElement('div');
    body.className = 'collapsible-body';
    body.style.display = 'none';
    while (h3.nextSibling) {
      body.appendChild(h3.nextSibling);
    }
    box.appendChild(body);
  });
  
  // 统一为所有 collapsible 元素绑定点击事件
  document.querySelectorAll('.collapsible .collapsible-header').forEach(h3 => {
    const box = h3.closest('.collapsible');
    const body = box?.querySelector('.collapsible-body');
    const arrow = h3.querySelector('.collapsible-arrow');
    if (!box || !body) return;
    h3.addEventListener('click', () => {
      const isOpen = box.classList.contains('open');
      if (isOpen) {
        box.classList.remove('open');
        box.classList.add('collapsed');
        body.style.display = 'none';
        if (arrow) arrow.textContent = '▶';
      } else {
        box.classList.add('open');
        box.classList.remove('collapsed');
        body.style.display = '';
        if (arrow) arrow.textContent = '▼';
      }
    });
  });
  
  // 代理端安装指引（版本匹配 + 一键复制）
  initInstallGuide();

  // 记忆面板的数据源在 agent 侧，注册刷新入口必须在 activateByHash 之前：
  // F5 时 hash 会直接激活记忆 Tab，等到下面 initMemoryPanel() 才注册就漏了这一条路径
  tabRefreshers.memory = refreshMemoryPanel;
  tabAgentSavers.memory = saveMemoryFromGlobalSave;

  // 工具箱与知识库同理，必须挤在同一个窗口里注册。两者的 refresh 都是自包含的
  // （只读 storage / DOM，不依赖各自 init 里的临时状态），因此早于 initToolbox()
  // 被调用也不会出错；异步失败在此吞掉，避免 switchTab 里浮出未处理的 rejection
  tabRefreshers.toolbox = () => { refreshToolbox().catch(() => {}); };
  // 语音单独一个 Tab：与工具箱拆开后各拉各的，进「扩展」不再顺便把 ASR 状态拉一遍
  tabRefreshers.voice = () => { refreshVoicePanel().catch(() => {}); };
  tabRefreshers.knowledge = () => { refreshKnowledgePanel().catch(() => {}); };

  // 根据 hash 激活对应 tab
  activateByHash();
  window.addEventListener('hashchange', activateByHash);

  // 检查是否从侧边栏跳转过来，自动切换到代理 Tab
  chrome.storage.local.get(['optionsInitialTab'], (result) => {
    if (result.optionsInitialTab) {
      switchTab(result.optionsInitialTab);
      chrome.storage.local.remove('optionsInitialTab');
    }
  });

  // 监听侧边栏发来的切换 Tab 消息
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'SWITCH_TAB' && msg.tab) {
      switchTab(msg.tab);
    }
  });
  
  // 厂商配置：先确保迁移就绪（同步扁平键），再加载配置并初始化切换器
  await ensureProfilesMigrated();
  loadConfig();
  initProfileManager();
  initWebSearchConfig();
  
  // 加载工具栏配置
  currentTools = await loadToolbarTools();
  renderToolbarToolsList(currentTools);
  
  // 初始化工具栏总开关状态
  const enableSelToolbarCheckbox = document.getElementById('enableSelectionToolbar');
  const toolbarConfigEl = document.getElementById('toolbarConfig');
  const toolbarToggleLabelEl = document.getElementById('toolbarToggleLabel');
  if (toolbarConfigEl && enableSelToolbarCheckbox) {
    if (enableSelToolbarCheckbox.checked) {
      toolbarConfigEl.classList.remove('disabled');
    } else {
      toolbarConfigEl.classList.add('disabled');
    }
    if (toolbarToggleLabelEl) {
      toolbarToggleLabelEl.textContent = enableSelToolbarCheckbox.checked ? t('common.enabled') : t('common.disabled');
    }
  }
  
  // 保存按钮事件：存扩展设置 + 顺带触发当前 Tab 的代理端保存
  document.getElementById('saveBtn').addEventListener('click', onGlobalSave);

  // 保存按钮栏：内容超出一屏时吸附视口底部（保证保存按钮始终可见）
  initSaveBarSticky();
  
  // 模型选择器事件
  const modelInput = document.getElementById('modelInput');
  const modelDropdown = document.getElementById('modelDropdown');
  
  modelInput.addEventListener('click', function(e) {
    e.stopPropagation();
    if (!modelDropdown.classList.contains('show')) {
      // 打开时重置过滤状态、高亮当前选中项，并全选文本方便直接打字搜索
      filterModelDropdown(modelDropdown, '');
      updateModelSelection(currentModel);
      modelInput.select();
    }
    modelDropdown.classList.toggle('show');
  });

  // 输入时实时过滤下拉选项（输入框即搜索框）
  modelInput.addEventListener('input', function() {
    closeCtxPopover();
    modelDropdown.classList.add('show');
    filterModelDropdown(modelDropdown, this.value);
  });

  // 失焦时恢复显示当前选中模型，避免残留搜索词
  modelInput.addEventListener('blur', function() {
    modelInput.value = currentModel;
    updateModelSelection(currentModel);
  });
  
  modelDropdown.addEventListener('click', function(e) {
    if (e.target.classList.contains('delete-model-btn')) {
      e.stopPropagation();
      const option = e.target.closest('.model-option');
      const value = option.dataset.value;
      removeCustomModel(value);
      return;
    }
    // 上下文窗口滑杆入口：弹出浮层（不触发模型选中）
    const ctxBtn = e.target.closest('.ctx-set-btn');
    if (ctxBtn) {
      e.stopPropagation();
      const option = e.target.closest('.model-option');
      if (option) {
        openCtxPopover(ctxBtn, option, {
          onPreview: (tokens) => {
            applyModelContextWindow(option, tokens);
            updateSelectedCtxBadge('modelInput', 'modelSelectedCtxBadge', 'modelDropdown');
          },
          onCommit: (tokens) => commitModelContextWindow(option, tokens),
          onReset: () => commitModelContextWindow(option, 0),
        });
      }
      return;
    }
    const option = e.target.closest('.model-option');
    if (option) {
      e.stopPropagation();
      closeCtxPopover();
      const value = option.dataset.value;
      setCurrentModel(value);
      modelInput.value = value;
      updateModelSelection(value);
      modelDropdown.classList.remove('show');
    }
  });
  
  document.addEventListener('click', function(e) {
    if (!modelDropdown.contains(e.target) && e.target !== modelInput && !containsCtxPopoverEl(e.target)) {
      modelDropdown.classList.remove('show');
    }
  });

  // ==================== 添加自定义模型表单事件 ====================

  const addModelToggleBtn = document.getElementById('addModelToggleBtn');
  const addModelForm = document.getElementById('addModelForm');
  const addModelName = document.getElementById('addModelName');
  const addModelContextWindow = document.getElementById('addModelContextWindow');
  const confirmAddModelBtn = document.getElementById('confirmAddModelBtn');
  const cancelAddModelBtn = document.getElementById('cancelAddModelBtn');

  if (addModelToggleBtn && addModelForm) {
    addModelToggleBtn.addEventListener('click', function() {
      const isVisible = addModelForm.style.display !== 'none';
      addModelForm.style.display = isVisible ? 'none' : '';
      addModelToggleBtn.textContent = isVisible ? t('settings.addModel') : t('settings.collapse');
      if (!isVisible) {
        addModelName.value = '';
        addModelContextWindow.value = '';
        addModelName.focus();
      }
    });

    cancelAddModelBtn.addEventListener('click', function() {
      addModelForm.style.display = 'none';
      addModelToggleBtn.textContent = t('settings.addModel');
      addModelName.value = '';
      addModelContextWindow.value = '';
    });

    confirmAddModelBtn.addEventListener('click', function() {
      const name = addModelName.value.trim();
      const ctxWindow = parseInt(addModelContextWindow.value) || 0;
      if (!name) {
        showToast('❌ ' + t('settings.modelNameRequired'), 'error');
        return;
      }
      addCustomModelToDropdown(name, ctxWindow);
      modelInput.value = name;
      setCurrentModel(name);
      updateModelSelection(name);
      chrome.storage.local.set({ modelName: name });
      addModelForm.style.display = 'none';
      addModelToggleBtn.textContent = t('settings.addModel');
      addModelName.value = '';
      addModelContextWindow.value = '';
      showToast('✅ ' + t('settings.modelAdded'), 'success');
    });

    // 回车键确认添加
    addModelName.addEventListener('keydown', function(e) {
      if (e.key === 'Enter') {
        confirmAddModelBtn.click();
      }
    });
    addModelContextWindow.addEventListener('keydown', function(e) {
      if (e.key === 'Enter') {
        confirmAddModelBtn.click();
      }
    });
  }

  // ==================== 图片识别模型选择器事件 ====================

  const enableImageInputEl = document.getElementById('enableImageInput');
  const imageModelGroup = document.getElementById('imageModelGroup');
  const imageApiGroup = document.getElementById('imageApiGroup');
  const imageApiKeyGroup = document.getElementById('imageApiKeyGroup');
  if (enableImageInputEl && imageModelGroup) {
    enableImageInputEl.addEventListener('change', function() {
      imageModelGroup.style.display = this.checked ? '' : 'none';
      if (imageApiGroup) {
        imageApiGroup.style.display = this.checked ? '' : 'none';
      }
      if (imageApiKeyGroup) {
        imageApiKeyGroup.style.display = this.checked ? '' : 'none';
      }
      // 立即持久化开关状态
      chrome.storage.local.set({ enableImageInput: this.checked });
    });
  }

  const imageModelInput = document.getElementById('imageModelInput');
  const imageModelDropdown = document.getElementById('imageModelDropdown');

  if (imageModelInput && imageModelDropdown) {
    imageModelInput.addEventListener('click', function(e) {
      e.stopPropagation();
      if (!imageModelDropdown.classList.contains('show')) {
        // 打开时重置过滤状态、高亮当前选中项，并全选文本方便直接打字搜索
        filterModelDropdown(imageModelDropdown, '');
        updateImageModelSelection(currentImageModel);
        imageModelInput.select();
      }
      imageModelDropdown.classList.toggle('show');
    });

    // 输入时实时过滤下拉选项（输入框即搜索框）
    imageModelInput.addEventListener('input', function() {
      closeCtxPopover();
      imageModelDropdown.classList.add('show');
      filterModelDropdown(imageModelDropdown, this.value);
    });

    // 失焦时恢复显示当前选中模型，避免残留搜索词
    imageModelInput.addEventListener('blur', function() {
      imageModelInput.value = currentImageModel;
      updateImageModelSelection(currentImageModel);
    });

    imageModelDropdown.addEventListener('click', function(e) {
      if (e.target.classList.contains('delete-model-btn')) {
        e.stopPropagation();
        const option = e.target.closest('.model-option');
        const value = option.dataset.value;
        removeImageModel(value);
        return;
      }
      // 上下文窗口滑杆入口：弹出浮层（不触发模型选中）
      const ctxBtn = e.target.closest('.ctx-set-btn');
      if (ctxBtn) {
        e.stopPropagation();
        const option = e.target.closest('.model-option');
        if (option) {
          openCtxPopover(ctxBtn, option, {
            onPreview: (tokens) => {
              applyModelContextWindow(option, tokens);
              updateSelectedCtxBadge('imageModelInput', 'imageModelSelectedCtxBadge', 'imageModelDropdown');
            },
            onCommit: (tokens) => commitImageModelContextWindow(option, tokens),
            onReset: () => commitImageModelContextWindow(option, 0),
          });
        }
        return;
      }
      const option = e.target.closest('.model-option');
      if (option) {
        e.stopPropagation();
        closeCtxPopover();
        const value = option.dataset.value;
        setCurrentImageModel(value);
        imageModelInput.value = value;
        updateImageModelSelection(value);
        imageModelDropdown.classList.remove('show');
      }
    });

    document.addEventListener('click', function(e) {
      if (!imageModelDropdown.contains(e.target) && e.target !== imageModelInput && !containsCtxPopoverEl(e.target)) {
        imageModelDropdown.classList.remove('show');
      }
    });
  }

  // ==================== 图片模型添加表单事件 ====================

  const addImageModelToggleBtn = document.getElementById('addImageModelToggleBtn');
  const addImageModelForm = document.getElementById('addImageModelForm');
  const addImageModelName = document.getElementById('addImageModelName');
  const addImageModelContextWindow = document.getElementById('addImageModelContextWindow');
  const confirmAddImageModelBtn = document.getElementById('confirmAddImageModelBtn');
  const cancelAddImageModelBtn = document.getElementById('cancelAddImageModelBtn');

  if (addImageModelToggleBtn && addImageModelForm) {
    addImageModelToggleBtn.addEventListener('click', function() {
      const isVisible = addImageModelForm.style.display !== 'none';
      addImageModelForm.style.display = isVisible ? 'none' : '';
      addImageModelToggleBtn.textContent = isVisible ? t('settings.addModel') : t('settings.collapse');
      if (!isVisible) {
        addImageModelName.value = '';
        addImageModelContextWindow.value = '';
        addImageModelName.focus();
      }
    });

    cancelAddImageModelBtn.addEventListener('click', function() {
      addImageModelForm.style.display = 'none';
      addImageModelToggleBtn.textContent = t('settings.addModel');
      addImageModelName.value = '';
      addImageModelContextWindow.value = '';
    });

    confirmAddImageModelBtn.addEventListener('click', function() {
      const name = addImageModelName.value.trim();
      const ctxWindow = parseInt(addImageModelContextWindow.value) || 0;
      if (!name) {
        showToast('❌ ' + t('settings.modelNameRequired'), 'error');
        return;
      }
      addCustomImageModelToDropdown(name, ctxWindow);
      imageModelInput.value = name;
      setCurrentImageModel(name);
      updateImageModelSelection(name);
      chrome.storage.local.set({ imageModelName: name });
      addImageModelForm.style.display = 'none';
      addImageModelToggleBtn.textContent = t('settings.addModel');
      addImageModelName.value = '';
      addImageModelContextWindow.value = '';
      showToast('✅ ' + t('settings.imageModelAdded'), 'success');
    });

    // 回车键确认添加
    addImageModelName.addEventListener('keydown', function(e) {
      if (e.key === 'Enter') {
        confirmAddImageModelBtn.click();
      }
    });
    addImageModelContextWindow.addEventListener('keydown', function(e) {
      if (e.key === 'Enter') {
        confirmAddImageModelBtn.click();
      }
    });
  }

  // ==================== 从 API 获取模型列表 ====================

  /**
   * 拉取厂商模型并合并追加进指定下拉。
   * @param {object} cfg
   * @param {HTMLInputElement} cfg.apiBaseEl
   * @param {HTMLInputElement} cfg.apiKeyEl
   * @param {string} cfg.dropdownId 目标下拉容器 id
   * @param {(name:string, ctx:number)=>void} cfg.addFn 写入函数
   * @param {HTMLButtonElement|null} cfg.btn 触发按钮（用于 loading 态）
   * @param {boolean} cfg.silent 静默模式（自动拉取用，不弹 toast）
   */
  async function runFetchModels({ apiBaseEl, apiKeyEl, dropdownId, addFn, btn, silent }) {
    const apiBase = (apiBaseEl?.value || '').trim();
    const apiKey = (apiKeyEl?.value || '').trim();
    if (!apiBase || !apiKey) {
      if (!silent) showToast('⚠️ ' + t('settings.fetchModelsNeedConfig'), 'error');
      return;
    }
    const originalText = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = t('settings.fetchModelsLoading'); }
    try {
      const models = await fetchModelList({ apiBase, apiKey });
      let added = 0;
      const dropdown = document.getElementById(dropdownId);
      for (const name of models) {
        const exists = dropdown && dropdown.querySelector(`.model-option[data-value="${CSS.escape(name)}"]`);
        if (!exists) { addFn(name, 0); added++; }
      }
      if (!silent) {
        showToast(t('settings.fetchModelsSuccess', { total: models.length, added }), 'success');
      }
    } catch (err) {
      if (!silent) {
        if (err && (err.status === 401 || err.status === 403)) {
          showToast(t('settings.fetchModelsAuthFailed'), 'error');
        } else if (err && err.reason === 'parse') {
          showToast(t('settings.fetchModelsEmpty'), 'info');
        } else {
          showToast(t('settings.fetchModelsFailed'), 'error');
        }
      }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = originalText || t('settings.fetchModels'); }
    }
  }

  // 选定厂商后自动拉取一次（防抖 + 去重，静默失败）
  let lastAutoFetchKey = '';
  let autoFetchTimer = null;
  function maybeAutoFetchModels(apiBase, apiKey) {
    const base = (apiBase || '').trim();
    const key = (apiKey || '').trim();
    if (!base || !key) return;
    const dedupeKey = `${base}|${key}`;
    if (dedupeKey === lastAutoFetchKey) return;
    clearTimeout(autoFetchTimer);
    autoFetchTimer = setTimeout(() => {
      lastAutoFetchKey = dedupeKey;
      const btn = document.getElementById('fetchModelsBtn');
      // 手动请求进行中则跳过，避免与按钮 loading 态争抢
      if (btn && btn.disabled) return;
      runFetchModels({
        apiBaseEl: document.getElementById('apiBase'),
        apiKeyEl: document.getElementById('apiKey'),
        dropdownId: 'modelDropdown',
        addFn: addCustomModelToDropdown,
        btn: null,
        silent: true,
      });
    }, 500);
  }

  // 主模型区「从 API 获取」按钮
  const fetchModelsBtn = document.getElementById('fetchModelsBtn');
  if (fetchModelsBtn) {
    fetchModelsBtn.addEventListener('click', () => {
      runFetchModels({
        apiBaseEl: document.getElementById('apiBase'),
        apiKeyEl: document.getElementById('apiKey'),
        dropdownId: 'modelDropdown',
        addFn: addCustomModelToDropdown,
        btn: fetchModelsBtn,
        silent: false,
      });
    });
  }

  // 视觉模型区「从 API 获取」按钮
  const fetchImageModelsBtn = document.getElementById('fetchImageModelsBtn');
  if (fetchImageModelsBtn) {
    fetchImageModelsBtn.addEventListener('click', () => {
      runFetchModels({
        apiBaseEl: document.getElementById('imageApiBase'),
        apiKeyEl: document.getElementById('imageApiKey'),
        dropdownId: 'imageModelDropdown',
        addFn: addCustomImageModelToDropdown,
        btn: fetchImageModelsBtn,
        silent: false,
      });
    });
  }

  // ==================== API Base URL 选择器事件 ====================

  const apiBaseInput = document.getElementById('apiBase');
  const apiBaseDropdown = document.getElementById('apiBaseDropdown');

  if (apiBaseInput && apiBaseDropdown) {
    apiBaseInput.addEventListener('click', function(e) {
      e.stopPropagation();
      // 点击时重置过滤状态，显示全部选项
      apiBaseDropdown.querySelectorAll('.model-option').forEach(opt => { opt.style.display = ''; });
      apiBaseDropdown.classList.toggle('show');
      // 高亮当前值匹配的选项
      const currentVal = apiBaseInput.value.trim();
      updateApiBaseSelection(currentVal);
    });

    apiBaseDropdown.addEventListener('click', function(e) {
      if (e.target.classList.contains('delete-model-btn')) {
        e.stopPropagation();
        const option = e.target.closest('.model-option');
        const value = option.dataset.value;
        removeApiBase(value);
        return;
      }
      const option = e.target.closest('.model-option');
      if (option) {
        e.stopPropagation();
        const value = option.dataset.value;
        apiBaseInput.value = value;
        updateApiBaseSelection(value);
        apiBaseDropdown.classList.remove('show');
        // 自动保存
        chrome.storage.local.set({ apiBase: value });
        showToast('✅ ' + t('settings.apiBaseSwitched'), 'info');
        maybeAutoFetchModels(value, (document.getElementById('apiKey')?.value || '').trim());
      }
    });

    document.addEventListener('click', function(e) {
      if (!apiBaseDropdown.contains(e.target) && e.target !== apiBaseInput) {
        apiBaseDropdown.classList.remove('show');
      }
    });

    // 手动输入后失去焦点时自动保存并添加到下拉
    apiBaseInput.addEventListener('blur', function() {
      const val = this.value.trim();
      if (val) {
        chrome.storage.local.set({ apiBase: val });
        addCustomApiBase(val);
        updateApiBaseSelection(val);
      }
    });

    // 输入时实时过滤下拉选项
    apiBaseInput.addEventListener('input', function() {
      const searchText = this.value.trim().toLowerCase();
      apiBaseDropdown.classList.add('show');
      const options = apiBaseDropdown.querySelectorAll('.model-option');
      let hasMatch = false;
      options.forEach(opt => {
        const url = (opt.dataset.value || '').toLowerCase();
        const label = (opt.dataset.label || '').toLowerCase();
        if (!searchText || url.includes(searchText) || label.includes(searchText)) {
          opt.style.display = '';
          hasMatch = true;
        } else {
          opt.style.display = 'none';
        }
      });
      // 如果输入内容无匹配且非空，显示所有（方便手动输入新地址）
      if (!hasMatch && searchText) {
        options.forEach(opt => { opt.style.display = ''; });
      }
    });
  }

  // ==================== API Base 添加表单事件 ====================

  const addApiBaseToggleBtn = document.getElementById('addApiBaseToggleBtn');
  const addApiBaseForm = document.getElementById('addApiBaseForm');
  const addApiBaseUrl = document.getElementById('addApiBaseUrl');
  const addApiBaseLabel = document.getElementById('addApiBaseLabel');
  const confirmAddApiBaseBtn = document.getElementById('confirmAddApiBaseBtn');
  const cancelAddApiBaseBtn = document.getElementById('cancelAddApiBaseBtn');

  if (addApiBaseToggleBtn && addApiBaseForm) {
    addApiBaseToggleBtn.addEventListener('click', function() {
      const isVisible = addApiBaseForm.style.display !== 'none';
      addApiBaseForm.style.display = isVisible ? 'none' : '';
      addApiBaseToggleBtn.textContent = isVisible ? t('settings.addAddress') : t('settings.collapse');
      if (!isVisible) {
        addApiBaseUrl.value = '';
        addApiBaseLabel.value = '';
        addApiBaseUrl.focus();
      }
    });

    cancelAddApiBaseBtn.addEventListener('click', function() {
      addApiBaseForm.style.display = 'none';
      addApiBaseToggleBtn.textContent = t('settings.addAddress');
      addApiBaseUrl.value = '';
      addApiBaseLabel.value = '';
    });

    confirmAddApiBaseBtn.addEventListener('click', function() {
      const url = addApiBaseUrl.value.trim();
      const label = addApiBaseLabel.value.trim();
      if (!url) {
        showToast('❌ ' + t('settings.apiBaseRequired'), 'error');
        return;
      }
      // 简单校验 URL 格式
      try {
        new URL(url);
      } catch {
        showToast('❌ ' + t('settings.urlInvalid'), 'error');
        return;
      }
      addCustomApiBase(url, label);
      apiBaseInput.value = url;
      updateApiBaseSelection(url);
      chrome.storage.local.set({ apiBase: url });
      addApiBaseForm.style.display = 'none';
      addApiBaseToggleBtn.textContent = t('settings.addAddress');
      addApiBaseUrl.value = '';
      addApiBaseLabel.value = '';
      showToast('✅ ' + t('settings.apiBaseAdded'), 'success');
    });

    // 回车键确认添加
    addApiBaseUrl.addEventListener('keydown', function(e) {
      if (e.key === 'Enter') confirmAddApiBaseBtn.click();
    });
    addApiBaseLabel.addEventListener('keydown', function(e) {
      if (e.key === 'Enter') confirmAddApiBaseBtn.click();
    });
  }

  // ==================== 图片 API Base URL 选择器事件 ====================

  const imageApiBaseInput = document.getElementById('imageApiBase');
  const imageApiBaseDropdown = document.getElementById('imageApiBaseDropdown');

  if (imageApiBaseInput && imageApiBaseDropdown) {
    imageApiBaseInput.addEventListener('click', function(e) {
      e.stopPropagation();
      // 点击时重置过滤状态，显示全部选项
      imageApiBaseDropdown.querySelectorAll('.model-option').forEach(opt => { opt.style.display = ''; });
      imageApiBaseDropdown.classList.toggle('show');
      const currentVal = imageApiBaseInput.value.trim();
      updateImageApiBaseSelection(currentVal);
    });

    imageApiBaseDropdown.addEventListener('click', function(e) {
      if (e.target.classList.contains('delete-model-btn')) {
        e.stopPropagation();
        const option = e.target.closest('.model-option');
        const value = option.dataset.value;
        removeImageApiBase(value);
        return;
      }
      const option = e.target.closest('.model-option');
      if (option) {
        e.stopPropagation();
        const value = option.dataset.value;
        imageApiBaseInput.value = value;
        updateImageApiBaseSelection(value);
        imageApiBaseDropdown.classList.remove('show');
        chrome.storage.local.set({ imageApiBase: value });
        showToast('✅ ' + t('settings.imageApiBaseSwitched'), 'info');
      }
    });

    document.addEventListener('click', function(e) {
      if (!imageApiBaseDropdown.contains(e.target) && e.target !== imageApiBaseInput) {
        imageApiBaseDropdown.classList.remove('show');
      }
    });

    imageApiBaseInput.addEventListener('blur', function() {
      const val = this.value.trim();
      if (val) {
        chrome.storage.local.set({ imageApiBase: val });
        addCustomImageApiBase(val);
        updateImageApiBaseSelection(val);
      }
    });

    // 输入时实时过滤下拉选项
    imageApiBaseInput.addEventListener('input', function() {
      const searchText = this.value.trim().toLowerCase();
      imageApiBaseDropdown.classList.add('show');
      const options = imageApiBaseDropdown.querySelectorAll('.model-option');
      let hasMatch = false;
      options.forEach(opt => {
        const url = (opt.dataset.value || '').toLowerCase();
        const label = (opt.dataset.label || '').toLowerCase();
        if (!searchText || url.includes(searchText) || label.includes(searchText)) {
          opt.style.display = '';
          hasMatch = true;
        } else {
          opt.style.display = 'none';
        }
      });
      if (!hasMatch && searchText) {
        options.forEach(opt => { opt.style.display = ''; });
      }
    });
  }

  // ==================== 图片 API Base 添加表单事件 ====================

  const addImageApiBaseToggleBtn = document.getElementById('addImageApiBaseToggleBtn');
  const addImageApiBaseForm = document.getElementById('addImageApiBaseForm');
  const addImageApiBaseUrl = document.getElementById('addImageApiBaseUrl');
  const addImageApiBaseLabel = document.getElementById('addImageApiBaseLabel');
  const confirmAddImageApiBaseBtn = document.getElementById('confirmAddImageApiBaseBtn');
  const cancelAddImageApiBaseBtn = document.getElementById('cancelAddImageApiBaseBtn');

  if (addImageApiBaseToggleBtn && addImageApiBaseForm) {
    addImageApiBaseToggleBtn.addEventListener('click', function() {
      const isVisible = addImageApiBaseForm.style.display !== 'none';
      addImageApiBaseForm.style.display = isVisible ? 'none' : '';
      addImageApiBaseToggleBtn.textContent = isVisible ? t('settings.addAddress') : t('settings.collapse');
      if (!isVisible) {
        addImageApiBaseUrl.value = '';
        addImageApiBaseLabel.value = '';
        addImageApiBaseUrl.focus();
      }
    });

    cancelAddImageApiBaseBtn.addEventListener('click', function() {
      addImageApiBaseForm.style.display = 'none';
      addImageApiBaseToggleBtn.textContent = t('settings.addAddress');
      addImageApiBaseUrl.value = '';
      addImageApiBaseLabel.value = '';
    });

    confirmAddImageApiBaseBtn.addEventListener('click', function() {
      const url = addImageApiBaseUrl.value.trim();
      const label = addImageApiBaseLabel.value.trim();
      if (!url) {
        showToast('❌ ' + t('settings.apiBaseRequired'), 'error');
        return;
      }
      try {
        new URL(url);
      } catch {
        showToast('❌ ' + t('settings.urlInvalid'), 'error');
        return;
      }
      addCustomImageApiBase(url, label);
      imageApiBaseInput.value = url;
      updateImageApiBaseSelection(url);
      chrome.storage.local.set({ imageApiBase: url });
      addImageApiBaseForm.style.display = 'none';
      addImageApiBaseToggleBtn.textContent = t('settings.addAddress');
      addImageApiBaseUrl.value = '';
      addImageApiBaseLabel.value = '';
      showToast('✅ ' + t('settings.imageApiBaseAdded'), 'success');
    });

    addImageApiBaseUrl.addEventListener('keydown', function(e) {
      if (e.key === 'Enter') confirmAddImageApiBaseBtn.click();
    });
    addImageApiBaseLabel.addEventListener('keydown', function(e) {
      if (e.key === 'Enter') confirmAddImageApiBaseBtn.click();
    });
  }

  // 图片识别 API Key 自动保存
  const imageApiKeyEl = document.getElementById('imageApiKey');
  const toggleImageApiKeyBtn = document.getElementById('toggleImageApiKeyBtn');
  if (imageApiKeyEl) {
    imageApiKeyEl.addEventListener('blur', function() {
      chrome.storage.local.set({ imageApiKey: encodeSecret(this.value.trim()) });
    });
  }
  if (imageApiKeyEl && toggleImageApiKeyBtn) {
    const imgIconEyeOpen = toggleImageApiKeyBtn.querySelector('.icon-eye-open');
    const imgIconEyeClosed = toggleImageApiKeyBtn.querySelector('.icon-eye-closed');
    toggleImageApiKeyBtn.addEventListener('click', function() {
      if (imageApiKeyEl.type === 'password') {
        imageApiKeyEl.type = 'text';
        imgIconEyeOpen.style.display = 'none';
        imgIconEyeClosed.style.display = 'block';
      } else {
        imageApiKeyEl.type = 'password';
        imgIconEyeOpen.style.display = 'block';
        imgIconEyeClosed.style.display = 'none';
      }
    });
  }
  
  // 显示/隐藏 Token 切换
  const toggleToken = document.getElementById('toggleToken');
  const apiKeyInput = document.getElementById('apiKey');
  const iconEyeOpen = toggleToken.querySelector('.icon-eye-open');
  const iconEyeClosed = toggleToken.querySelector('.icon-eye-closed');
  
  toggleToken.addEventListener('click', function() {
    if (apiKeyInput.type === 'password') {
      apiKeyInput.type = 'text';
      iconEyeOpen.style.display = 'none';
      iconEyeClosed.style.display = 'block';
    } else {
      apiKeyInput.type = 'password';
      iconEyeOpen.style.display = 'block';
      iconEyeClosed.style.display = 'none';
    }
  });
  
  // 重置系统提示词按钮事件
  const resetSystemPromptBtn = document.getElementById('resetSystemPromptBtn');
  if (resetSystemPromptBtn) {
    resetSystemPromptBtn.addEventListener('click', function() {
      const promptEl = document.getElementById('systemPrompt');
      if (!promptEl) return;
      promptEl.value = getDefaultSystemPrompt();
      // 重置是瞬时操作：加动画 + Toast，让用户确认识别到内容已被替换
      resetSystemPromptBtn.classList.remove('is-resetting');
      promptEl.classList.remove('is-resetting');
      // 强制重排以便重复点击时动画能重新播放
      void resetSystemPromptBtn.offsetWidth;
      resetSystemPromptBtn.classList.add('is-resetting');
      promptEl.classList.add('is-resetting');
      setTimeout(() => {
        resetSystemPromptBtn.classList.remove('is-resetting');
        promptEl.classList.remove('is-resetting');
      }, 800);
      showToast(t('settings.systemPromptReset'), 'success');
    });
  }

  // AI 帮写系统提示词（未配置模型时入口置灰）
  initSystemPromptWriter();
  
  // ==================== 工具栏配置事件 ====================
  
  // 工具栏图标精简模式变更
  const iconOnlyCheckbox = document.getElementById('toolbarIconOnly');
  if (iconOnlyCheckbox) {
    iconOnlyCheckbox.addEventListener('change', function() {
      saveToolbarConfig();
    });
  }
  
  // 划词回答是否结合网页上下文变更（与工具栏下拉菜单共用同一存储键）
  const includeContextCheckbox = document.getElementById('toolbarIncludeContext');
  if (includeContextCheckbox) {
    includeContextCheckbox.addEventListener('change', function() {
      saveToolbarConfig();
    });
  }
  
  // 选中内容工具栏开关变更
  const enableSelectionToolbarCheckbox = document.getElementById('enableSelectionToolbar');
  const toolbarConfig = document.getElementById('toolbarConfig');
  const toolbarToggleLabel = document.getElementById('toolbarToggleLabel');
  
  function updateToolbarToggleState() {
    const enabled = enableSelectionToolbarCheckbox && enableSelectionToolbarCheckbox.checked;
    if (toolbarConfig) {
      if (enabled) {
        toolbarConfig.classList.remove('disabled');
      } else {
        toolbarConfig.classList.add('disabled');
      }
    }
    if (toolbarToggleLabel) {
      toolbarToggleLabel.textContent = enabled ? t('common.enabled') : t('common.disabled');
    }
  }
  
  if (enableSelectionToolbarCheckbox) {
    enableSelectionToolbarCheckbox.addEventListener('change', function() {
      updateToolbarToggleState();
      saveToolbarConfig();
    });
  }
  
  // 工具栏工具列表事件委托
  document.getElementById('toolbarToolsList').addEventListener('click', function(e) {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    
    const action = btn.dataset.action;
    const index = parseInt(btn.dataset.index);
    
    switch (action) {
      case 'moveUp':
        currentTools = moveTool(currentTools, index, -1);
        persistAndRender();
        break;
      case 'moveDown':
        currentTools = moveTool(currentTools, index, 1);
        persistAndRender();
        break;
      case 'edit':
        openToolEditModal(currentTools, index);
        break;
      case 'delete':
        currentTools = deleteTool(currentTools, index);
        persistAndRender();
        break;
    }
  });
  
  // 添加自定义工具按钮
  document.getElementById('addCustomToolBtn').addEventListener('click', function() {
    openToolEditModal(currentTools, -1);
  });
  
  // 域名屏蔽 - 添加
  document.getElementById('domainAddBtn').addEventListener('click', function() {
    const input = document.getElementById('domainAddInput');
    addBlockedDomain(input.value, (result) => {
      if (result.error) {
        showToast('❌ ' + result.error, 'error');
      } else {
        input.value = '';
      }
    });
  });
  
  // 域名屏蔽 - 回车添加
  document.getElementById('domainAddInput').addEventListener('keydown', function(e) {
    if (e.key === 'Enter') {
      addBlockedDomain(this.value, (result) => {
        if (result.error) {
          showToast('❌ ' + result.error, 'error');
        } else {
          this.value = '';
        }
      });
    }
  });
  
  // 域名屏蔽 - 移除（事件委托）
  document.getElementById('domainBlocklistList').addEventListener('click', function(e) {
    const removeBtn = e.target.closest('.domain-blocklist-item-remove');
    if (removeBtn) {
      removeBlockedDomain(removeBtn.dataset.domain);
    }
  });
  
  // 加载域名屏蔽列表
  loadBlockedDomainsUI();
  
  // 监听域名屏蔽列表变化
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes.blockedDomains) {
      loadBlockedDomainsUI();
    }
    // 划词工具栏下拉菜单中切换「结合网页上下文」时，同步配置页开关状态
    if (areaName === 'local' && changes.selectionToolbarIncludeContext) {
      const checkbox = document.getElementById('toolbarIncludeContext');
      if (checkbox) checkbox.checked = !!changes.selectionToolbarIncludeContext.newValue;
    }
  });
  
  // 编辑弹窗取消
  document.getElementById('toolEditCancel').addEventListener('click', function() {
    closeToolEditModal();
  });
  
  // 编辑弹窗右上角关闭按钮
  document.getElementById('toolEditClose').addEventListener('click', function() {
    closeToolEditModal();
  });
  
  // 编辑弹窗保存
  document.getElementById('toolEditSave').addEventListener('click', function() {
    const result = saveToolEdit(currentTools);
    if (result.error) {
      showToast('❌ ' + result.error, 'error');
      return;
    }
    currentTools = result.tools;
    persistAndRender();
  });
  
  // AI 自我反思（已合并进推理 Tab：总开关 + 二级开关，联动收起方式与「流式工具卡片默认展开」一致）
  const reflectionEnabled = document.getElementById('reflectionEnabled');
  const reflectionToggleLabel = document.getElementById('reflectionToggleLabel');
  const reflectionSubItems = document.querySelectorAll('.reflection-sub');
  const postReflectionEnabled = document.getElementById('postReflectionEnabled');
  const postReflectionLabel = document.getElementById('postReflectionLabel');
  const subtaskReflectionEnabled = document.getElementById('subtaskReflectionEnabled');
  const subtaskReflectionLabel = document.getElementById('subtaskReflectionLabel');

  // 总开关收起时隐藏两个二级开关（仅控制显隐与自身标签，不改二级开关的存储值）
  function updateReflectionSubVisibility() {
    const show = !!(reflectionEnabled && reflectionEnabled.checked);
    reflectionSubItems.forEach((el) => { el.style.display = show ? 'block' : 'none'; });
    if (reflectionToggleLabel) {
      reflectionToggleLabel.textContent = show ? t('common.enabled') : t('common.disabled');
    }
  }

  // 立即持久化反思配置（仅翻传入字段，保留其余字段，无需点保存）
  function persistReflectionField(applyTo) {
    chrome.storage.local.get(['reflectionConfig'], (result) => {
      const config = result.reflectionConfig || { postReflection: {}, subtaskReflection: {} };
      applyTo(config);
      chrome.storage.local.set({ reflectionConfig: config });
    });
  }

  if (reflectionEnabled) {
    reflectionEnabled.addEventListener('change', function() {
      updateReflectionSubVisibility();
      const enabled = this.checked;
      persistReflectionField((config) => { config.enabled = enabled; });
    });
    updateReflectionSubVisibility();
  }

  if (postReflectionEnabled) {
    postReflectionEnabled.addEventListener('change', function() {
      if (postReflectionLabel) postReflectionLabel.textContent = this.checked ? t('common.enabled') : t('common.disabled');
      const enabled = this.checked;
      persistReflectionField((config) => {
        if (!config.postReflection) config.postReflection = {};
        config.postReflection.enabled = enabled;
      });
    });
    if (postReflectionLabel) postReflectionLabel.textContent = postReflectionEnabled.checked ? t('common.enabled') : t('common.disabled');
  }

  if (subtaskReflectionEnabled) {
    subtaskReflectionEnabled.addEventListener('change', function() {
      if (subtaskReflectionLabel) subtaskReflectionLabel.textContent = this.checked ? t('common.enabled') : t('common.disabled');
      const enabled = this.checked;
      persistReflectionField((config) => {
        if (!config.subtaskReflection) config.subtaskReflection = {};
        config.subtaskReflection.enabled = enabled;
      });
    });
    if (subtaskReflectionLabel) subtaskReflectionLabel.textContent = subtaskReflectionEnabled.checked ? t('common.enabled') : t('common.disabled');
  }

  // ==================== 流式输出配置 ====================
  const streamEnabledEl = document.getElementById('streamEnabled');
  const streamEnabledLabel = document.getElementById('streamEnabledLabel');
  // 联动：streamExpandToolsWrap 仅在 streamEnabled 开启时显示
  function updateStreamExpandToolsVisibility() {
    const wrap = document.getElementById('streamExpandToolsWrap');
    if (wrap) {
      wrap.style.display = streamEnabledEl && streamEnabledEl.checked ? 'block' : 'none';
    }
  }
  if (streamEnabledEl && streamEnabledLabel) {
    streamEnabledEl.addEventListener('change', function() {
      if (streamEnabledLabel) {
        streamEnabledLabel.textContent = streamEnabledEl.checked ? t('common.enabled') : t('common.disabled');
      }
      chrome.storage.local.set({ streamEnabled: streamEnabledEl.checked });
      updateStreamExpandToolsVisibility();
    });
    if (streamEnabledLabel) {
      streamEnabledLabel.textContent = streamEnabledEl.checked ? t('common.enabled') : t('common.disabled');
    }
    updateStreamExpandToolsVisibility();
  }

  // 流式工具卡片默认展开开关
  const streamExpandToolsEl = document.getElementById('streamExpandTools');
  const streamExpandToolsLabel = document.getElementById('streamExpandToolsLabel');
  if (streamExpandToolsEl && streamExpandToolsLabel) {
    streamExpandToolsEl.addEventListener('change', function() {
      streamExpandToolsLabel.textContent = this.checked ? t('common.enabled') : t('common.disabled');
      chrome.storage.local.set({ streamExpandTools: this.checked });
    });
    streamExpandToolsLabel.textContent = streamExpandToolsEl.checked ? t('common.enabled') : t('common.disabled');
  }

  // 敏感操作确认开关状态标签
  const toolConfirmationEnabledEl = document.getElementById('toolConfirmationEnabled');
  const toolConfirmationEnabledLabel = document.getElementById('toolConfirmationEnabledLabel');
  if (toolConfirmationEnabledEl && toolConfirmationEnabledLabel) {
    toolConfirmationEnabledEl.addEventListener('change', function() {
      toolConfirmationEnabledLabel.textContent = this.checked ? t('common.enabled') : t('common.disabled');
      chrome.storage.local.set({ toolConfirmationEnabled: this.checked });
    });
    toolConfirmationEnabledLabel.textContent = toolConfirmationEnabledEl.checked ? t('common.enabled') : t('common.disabled');
  }

  // 完成度校验开关（一级）：切换即写入 completionVerificationConfig（保留其余字段，仅翻 enabled）；
  // 并联动收起/展开二级"完成度自动重跑"（显隐方式与 .reflection-sub 一致，不改二级开关的存储值）。
  const completionVerificationEnabledEl = document.getElementById('completionVerificationEnabled');
  const completionVerificationEnabledLabel = document.getElementById('completionVerificationEnabledLabel');
  const completionVerificationSubItems = document.querySelectorAll('.completion-verification-sub');
  function updateCompletionSubVisibility() {
    const show = !!(completionVerificationEnabledEl && completionVerificationEnabledEl.checked);
    completionVerificationSubItems.forEach((el) => { el.style.display = show ? 'block' : 'none'; });
  }
  if (completionVerificationEnabledEl && completionVerificationEnabledLabel) {
    completionVerificationEnabledEl.addEventListener('change', function() {
      const enabled = this.checked;
      updateCompletionSubVisibility();
      completionVerificationEnabledLabel.textContent = enabled ? t('common.enabled') : t('common.disabled');
      chrome.storage.local.get(['completionVerificationConfig'], (result) => {
        const cfg = Object.assign({}, result.completionVerificationConfig || {}, { enabled });
        chrome.storage.local.set({ completionVerificationConfig: cfg });
      });
    });
    completionVerificationEnabledLabel.textContent = completionVerificationEnabledEl.checked ? t('common.enabled') : t('common.disabled');
    updateCompletionSubVisibility();
  }

  // 完成度自动重跑子开关（Phase B）：切换即写入 completionVerificationConfig（保留其余字段，仅翻 rerunEnabled）。
  // 注：rerunEnabled 仅在上方 enabled=true 时被主循环消费（enabled=false 时整链短路），故无需与 enabled 联动置假。
  const completionVerificationRerunEnabledEl = document.getElementById('completionVerificationRerunEnabled');
  const completionVerificationRerunEnabledLabel = document.getElementById('completionVerificationRerunEnabledLabel');
  if (completionVerificationRerunEnabledEl && completionVerificationRerunEnabledLabel) {
    completionVerificationRerunEnabledEl.addEventListener('change', function() {
      const rerunEnabled = this.checked;
      completionVerificationRerunEnabledLabel.textContent = rerunEnabled ? t('common.enabled') : t('common.disabled');
      chrome.storage.local.get(['completionVerificationConfig'], (result) => {
        const cfg = Object.assign({}, result.completionVerificationConfig || {}, { rerunEnabled });
        chrome.storage.local.set({ completionVerificationConfig: cfg });
      });
    });
    completionVerificationRerunEnabledLabel.textContent = completionVerificationRerunEnabledEl.checked ? t('common.enabled') : t('common.disabled');
  }

  // 目标模式（Goal）：布尔开关切换即落盘。
  // 关闸必须当场生效——用户点完「关闭目标模式」不去按保存，下一条消息不应当还在目标模式里跑。
  // 预算与阈值已从设置页移除（固定取默认值），所以这里只剩行为开关。
  const goalSwitchFields = {
    goalEnabled: 'enabled',
    goalIntentDetection: 'intentDetection',
  };
  Object.keys(goalSwitchFields).forEach((id) => {
    const goalEl = document.getElementById(id);
    if (!goalEl) return;
    goalEl.addEventListener('change', () => persistGoalSwitch(goalSwitchFields[id], goalEl.checked));
    goalEl.addEventListener('change', syncGoalFields);
  });
  
  // 内网地址访问总闸：切换即写入 storage；关闸只改开关与白名单区块的显隐，绝不动 allowedNetworkHosts
  const networkAccessEnabledEl = document.getElementById('networkAccessEnabled');
  const networkAccessEnabledLabel = document.getElementById('networkAccessEnabledLabel');
  if (networkAccessEnabledEl && networkAccessEnabledLabel) {
    networkAccessEnabledEl.addEventListener('change', function() {
      networkAccessEnabledLabel.textContent = this.checked ? t('common.enabled') : t('common.disabled');
      setNetworkAllowlistVisible(this.checked); // 关闸时收起整块，省界面空间（条目不清）
      chrome.storage.local.set({ networkAccessEnabled: this.checked });
    });
    networkAccessEnabledLabel.textContent = networkAccessEnabledEl.checked ? t('common.enabled') : t('common.disabled');
    setNetworkAllowlistVisible(networkAccessEnabledEl.checked);
  }

  // 内网允许列表 - 添加
  const networkHostAddBtn = document.getElementById('networkHostAddBtn');
  const networkHostAddInput = document.getElementById('networkHostAddInput');
  if (networkHostAddBtn && networkHostAddInput) {
    networkHostAddBtn.addEventListener('click', function() {
      addNetworkHost(networkHostAddInput.value, (result) => {
        if (result.error) {
          showToast('❌ ' + result.error, 'error');
        } else {
          networkHostAddInput.value = '';
        }
      });
    });
    networkHostAddInput.addEventListener('keydown', function(e) {
      if (e.key === 'Enter') {
        addNetworkHost(this.value, (result) => {
          if (result.error) {
            showToast('❌ ' + result.error, 'error');
          } else {
            this.value = '';
          }
        });
      }
    });
  }

  // 内网允许列表 - 移除（事件委托）
  const networkAllowlistList = document.getElementById('networkAllowlistList');
  if (networkAllowlistList) {
    networkAllowlistList.addEventListener('click', function(e) {
      const removeBtn = e.target.closest('.domain-blocklist-item-remove');
      if (removeBtn) {
        removeNetworkHost(removeBtn.dataset.host);
      }
    });
  }

  loadNetworkAllowlistUI();

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes.allowedNetworkHosts) {
      loadNetworkAllowlistUI();
    }
    // 列表会跟随远端变更重渲，开关与区块显隐也得跟着同步，否则会出现
    // 「条目在刷新、开关与展开状态还是旧的」这种不一致
    if (changes.networkAccessEnabled && networkAccessEnabledEl && networkAccessEnabledLabel) {
      const enabled = changes.networkAccessEnabled.newValue === true;
      networkAccessEnabledEl.checked = enabled;
      networkAccessEnabledLabel.textContent = t(enabled ? 'common.enabled' : 'common.disabled');
      setNetworkAllowlistVisible(enabled);
    }
  });

  // 启用执行日志开关状态标签
  const enableExecutionLogEl = document.getElementById('enableExecutionLog');
  const enableExecutionLogLabel = document.getElementById('enableExecutionLogLabel');
  if (enableExecutionLogEl && enableExecutionLogLabel) {
    enableExecutionLogEl.addEventListener('change', function() {
      enableExecutionLogLabel.textContent = this.checked ? t('common.enabled') : t('common.disabled');
      chrome.storage.local.set({ enableExecutionLog: this.checked });
    });
    enableExecutionLogLabel.textContent = enableExecutionLogEl.checked ? t('common.enabled') : t('common.disabled');
  }

  // 执行证据与完成校验过渡开关（默认开，切换即写 storage 实时生效）
  const executionEvidenceEnabledEl = document.getElementById('executionEvidenceEnabled');
  const executionEvidenceEnabledLabel = document.getElementById('executionEvidenceEnabledLabel');
  if (executionEvidenceEnabledEl && executionEvidenceEnabledLabel) {
    executionEvidenceEnabledEl.addEventListener('change', function() {
      executionEvidenceEnabledLabel.textContent = this.checked ? t('common.enabled') : t('common.disabled');
      chrome.storage.local.set({ executionEvidenceEnabled: this.checked });
    });
    executionEvidenceEnabledLabel.textContent = executionEvidenceEnabledEl.checked ? t('common.enabled') : t('common.disabled');
  }

  // 完成反馈：提示音开关（切换即写入 storage，无需点保存按钮）
  const completionSoundEl = document.getElementById('completionSoundEnabled');
  if (completionSoundEl) {
    completionSoundEl.addEventListener('change', function() {
      chrome.storage.local.set({ completionSoundEnabled: this.checked });
    });
  }

  // 完成反馈：彩带动画开关（切换即写入 storage，无需点保存按钮）
  const completionConfettiEl = document.getElementById('completionConfettiEnabled');
  if (completionConfettiEl) {
    completionConfettiEl.addEventListener('change', function() {
      chrome.storage.local.set({ completionConfettiEnabled: this.checked });
    });
  }

  // 桌面通知：任务完成/失败通知开关（切换即写入 storage，无需点保存按钮）
  const completionNotificationEl = document.getElementById('completionNotificationEnabled');
  if (completionNotificationEl) {
    completionNotificationEl.addEventListener('change', function() {
      chrome.storage.local.set({ completionNotificationEnabled: this.checked });
    });
  }

  // 桌面通知：定时任务通知开关（切换即写入 storage，无需点保存按钮）
  const scheduledNotificationEl = document.getElementById('scheduledNotificationEnabled');
  if (scheduledNotificationEl) {
    scheduledNotificationEl.addEventListener('change', function() {
      chrome.storage.local.set({ scheduledNotificationEnabled: this.checked });
    });
  }

  // 桌面通知：外部任务通知开关（新任务到达 + 执行结束，切换即写入 storage）
  const externalTaskNotifyEl = document.getElementById('externalTaskNotifyEnabled');
  if (externalTaskNotifyEl) {
    externalTaskNotifyEl.addEventListener('change', function() {
      chrome.storage.local.set({ externalTaskNotifyEnabled: this.checked });
    });
  }

  // 桌面通知：交互提醒开关（切换即写入 storage，无需点保存按钮）
  const interactionNotificationEl = document.getElementById('interactionNotificationEnabled');
  if (interactionNotificationEl) {
    interactionNotificationEl.addEventListener('change', function() {
      chrome.storage.local.set({ interactionNotificationEnabled: this.checked });
    });
  }

  // 消息时间戳开关（切换即写入 storage，无需点保存按钮）
  const showMessageTimestampEl = document.getElementById('showMessageTimestamp');
  if (showMessageTimestampEl) {
    showMessageTimestampEl.addEventListener('change', function() {
      chrome.storage.local.set({ showMessageTimestamp: this.checked });
    });
  }

  // AI 推荐追问开关（切换即写入 storage，无需点保存按钮）
  const enableFollowupSuggestionsEl = document.getElementById('enableFollowupSuggestions');
  if (enableFollowupSuggestionsEl) {
    enableFollowupSuggestionsEl.addEventListener('change', function() {
      chrome.storage.local.set({ enableFollowupSuggestions: this.checked });
    });
    // 侧边栏关闭按钮会直接改写 storage，这里同步回填勾选态，
    // 避免页面内缓存的旧值在之后保存其它配置时被整包写回
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local' || !changes.enableFollowupSuggestions) return;
      enableFollowupSuggestionsEl.checked = changes.enableFollowupSuggestions.newValue !== false;
    });
  }

  // 侧栏入口显隐：切换即写入 storage，侧边栏通过 storage.onChanged 实时生效
  const sideRailEntryToggles = Array.from(document.querySelectorAll('.side-rail-entry-toggle'));
  if (sideRailEntryToggles.length) {
    chrome.storage.local.get([SIDE_RAIL_STORAGE_KEY], (result) => {
      const entries = normalizeSideRailEntries(result?.[SIDE_RAIL_STORAGE_KEY]);
      sideRailEntryToggles.forEach((el) => {
        el.checked = entries[el.dataset.entry] !== false;
      });
    });
    const persistSideRailEntries = () => {
      const next = {};
      sideRailEntryToggles.forEach((el) => {
        next[el.dataset.entry] = el.checked;
      });
      chrome.storage.local.set({ [SIDE_RAIL_STORAGE_KEY]: next });
    };
    sideRailEntryToggles.forEach((el) => {
      el.addEventListener('change', persistSideRailEntries);
    });
  }

  // 队列「自动顺带」：开关与间隔轮数都是切换即写 storage（同上，不用点保存）
  const queueAutoCarryEl = document.getElementById('queueAutoCarry');
  if (queueAutoCarryEl) {
    queueAutoCarryEl.addEventListener('change', function() {
      chrome.storage.local.set({ queueAutoCarry: this.checked });
      // 只控制显隐，不清值：关掉再开回来，上次填的轮数得还在
      syncQueueAutoCarryFields();
    });
  }
  const queueAutoCarryEveryNEl = document.getElementById('queueAutoCarryEveryNIterations');
  if (queueAutoCarryEveryNEl) {
    queueAutoCarryEveryNEl.addEventListener('change', function() {
      // 夹在 1..20：这不是格式校验，是防手滑打出 0 或 999 ——
      // 0 会变成「一条都不带」，999 会变成「几乎不带」，用户只会以为功能坏了
      const n = Math.min(20, Math.max(1, Math.round(Number(this.value) || 3)));
      this.value = String(n);
      chrome.storage.local.set({ queueAutoCarryEveryNIterations: n });
    });
  }

  // ==================== Agent 配置 ====================
  initAgentConfig();

  // ==================== 配置导入/导出 ====================
  document.getElementById('exportConfigBtn').addEventListener('click', showExportDialog);
  document.getElementById('importConfigBtn').addEventListener('click', triggerImport);
  document.getElementById('importConfigFile').addEventListener('change', function(e) {
    if (e.target.files && e.target.files.length > 0) {
      handleImportFile(e.target.files[0]);
    }
  });
  initConfigIOEvents();

  // 初始化工具箱 Tab（延迟加载，页面对 Agent 连接状态有依赖）
  // 刷新入口已在 activateByHash 之前注册进 tabRefreshers，这里不再绑点击监听，
  // 否则与 switchTab 双触发会并发拉两轮数据
  initToolbox();

  // 初始化知识库 Tab（门控引导 + 列表加载；刷新入口同上已进注册表）
  initKnowledgePanel();

  // 初始化记忆向量面板（配置与状态都来自 agent，需连接后才有内容）
  // 刷新入口已在 activateByHash 之前注册进 tabRefreshers，这里只绑事件
  initMemoryPanel();
});

// 持久化并重新渲染
function persistAndRender() {
  chrome.storage.local.set({ toolbarTools: currentTools }, () => {
    renderToolbarToolsList(currentTools);
    saveToolbarConfig();
  });
}

// ==================== Agent 配置函数 ====================

/**
 * 初始化 Agent 配置界面
 */
function initAgentConfig() {
  const agentUrlInput = document.getElementById('agentUrl');
  const pairCodeInput = document.getElementById('agentPairCode');
  const agentNameInput = document.getElementById('agentName');
  const connectBtn = document.getElementById('agentConnectBtn');
  const statusDot = document.getElementById('agentStatusDot');
  const statusText = document.getElementById('agentStatusText');
  const agentStatus = document.getElementById('agentStatus');
  const pairCodeGroup = document.getElementById('pairCodeGroup');
  const pairWindowBtn = document.getElementById('agentPairWindowBtn');
  const pairWindowStatus = document.getElementById('agentPairWindowStatus');
  const agentInfo = document.getElementById('agentInfo');
  const agentWorkdirEl = document.getElementById('agentWorkdir');
  const agentDetailToggle = document.getElementById('agentDetailToggle');
  const agentDetailPanel = document.getElementById('agentDetailPanel');
  const pairedAgentsSection = document.getElementById('pairedAgentsSection');
  const pairedAgentsList = document.getElementById('pairedAgentsList');
  const addAgentTitle = document.getElementById('addAgentTitle');

  if (!agentUrlInput || !connectBtn) return;

  let lastDetailData = null;

  // ========== 多代理列表渲染 ==========

  /** 把 #agentDetailArea 移回原位（已配对代理列表之后） */
  function restoreDetailArea() {
    const detailArea = document.getElementById('agentDetailArea');
    if (!detailArea) return;
    if (pairedAgentsSection.nextSibling !== detailArea) {
      pairedAgentsSection.parentNode.insertBefore(detailArea, pairedAgentsSection.nextSibling);
    }
  }

  /** 把 #agentDetailArea 移到活跃代理项内部，使其与当前连接的代理在同一区域 */
  function placeDetailAreaInActiveItem() {
    const detailArea = document.getElementById('agentDetailArea');
    if (!detailArea) return;
    const activeItem = pairedAgentsList.querySelector('.paired-agent-item.active');
    if (activeItem && activeItem !== detailArea.parentNode) {
      activeItem.appendChild(detailArea);
    } else if (!activeItem) {
      // 没有活跃代理时，保持在原位
      restoreDetailArea();
    }
  }

  /** ping 代理检查在线状态 */
  async function pingAgent(url) {
    try {
      const controller = new AbortController();
      const tid = setTimeout(() => controller.abort(), 2000);
      const resp = await fetch(`${url}/api/status`, { signal: controller.signal, cache: 'no-cache' });
      clearTimeout(tid);
      return resp.ok;
    } catch { return false; }
  }

  /** 渲染已配对代理列表 */
  async function renderPairedAgents() {
    // 先把详情区域移回原位，避免被 innerHTML 清空
    restoreDetailArea();

    const storage = await chrome.storage.local.get(['pairedAgents', 'activeAgentId']);
    const agents = storage.pairedAgents || [];
    const activeId = storage.activeAgentId;
    _lastActiveAgentOnline = null;

    if (agents.length === 0) {
      pairedAgentsSection.style.display = 'none';
      addAgentTitle.textContent = t('agentConfig.addAgentTitle');
      return;
    }

    pairedAgentsSection.style.display = '';
    addAgentTitle.textContent = t('agentConfig.addAnotherAgent');

    // 先渲染列表，状态统一显示"检测中"，停用的显示"已停用"，活跃的显示"已连接"
    pairedAgentsList.innerHTML = agents.map((a) => {
      const isActive = a.id === activeId;
      const isDisabled = !!a.disabled;
      let dotClass, statusLabel, statusClass;

      if (isDisabled) {
        dotClass = isActive ? 'active-disabled' : 'disabled';
        statusLabel = t('common.disabled');
        statusClass = 'disabled';
      } else if (isActive) {
        dotClass = 'active-checking';
        statusLabel = t('agentConfig.connected');
        statusClass = 'connected';
      } else {
        dotClass = 'checking';
        statusLabel = t('agentConfig.checking');
        statusClass = 'checking';
      }

      return `
        <div class="paired-agent-item${isActive ? ' active' : ''}${isDisabled ? ' disabled' : ''}" data-agent-id="${a.id}">
          <span class="paired-agent-dot ${dotClass}" title="${statusLabel}"></span>
          <span class="paired-agent-name" data-agent-id="${a.id}" data-original="${escHtml(a.name)}" title="${t('agentConfig.clickToEditName')}">${escHtml(a.name)}</span>
          <span class="paired-agent-url">${escHtml(a.url)}</span>
          <span class="paired-agent-status-text ${statusClass}">${statusLabel}</span>
          <div class="paired-agent-actions">
            ${isDisabled
              ? `<button class="paired-agent-btn enable-btn" data-action="enable" data-id="${a.id}">${t('agentConfig.enable')}</button>`
              : (isActive
                ? `<button class="paired-agent-btn disconnect-btn" data-action="deactivate" data-id="${a.id}">${t('agentConfig.disconnect')}</button>`
                : `<button class="paired-agent-btn switch-btn" data-action="switch" data-id="${a.id}">${t('agentConfig.connect')}</button>`
              )
            }
            ${isDisabled ? '' : `<button class="paired-agent-btn disable-btn" data-action="disable" data-id="${a.id}">${t('agentConfig.disable')}</button>`}
            <button class="paired-agent-btn delete-btn" data-action="delete" data-id="${a.id}">${t('common.delete')}</button>
          </div>
        </div>`;
    }).join('');

    bindPairedAgentEvents(agents);

    // 把详情区域移到活跃代理项内部，使其与当前连接的代理在同一区域
    placeDetailAreaInActiveItem();

    // 异步 ping 所有非停用代理，逐个回填状态
    agents.forEach((a) => {
      if (a.disabled) return; // 停用的代理跳过 ping
      pingAgent(a.url).then((online) => {
        _updateAgentItemStatus(a.id, online);
      });
    });
  }

  let _lastActiveAgentOnline = null;

  /** 更新单个代理列表项的状态 */
  function _updateAgentItemStatus(agentId, online) {
    const item = pairedAgentsList.querySelector(`[data-agent-id="${agentId}"]`);
    if (!item) return;

    const dotEl = item.querySelector('.paired-agent-dot');
    const statusEl = item.querySelector('.paired-agent-status-text');
    const isActive = item.classList.contains('active');

    const dotClass = isActive
      ? (online ? 'active-online' : 'active-offline')
      : (online ? 'online' : 'offline');
    const statusLabel = isActive
      ? (online ? t('agentConfig.connected') : t('agentConfig.notConnected'))
      : (online ? t('agentConfig.online') : t('agentConfig.offline'));

    if (dotEl) {
      dotEl.className = `paired-agent-dot ${dotClass}`;
      dotEl.title = `${isActive ? t('agentConfig.currentInUse') : ''}${statusLabel}`;
    }
    if (statusEl) {
      statusEl.className = `paired-agent-status-text ${online ? 'online' : 'offline'}`;
      statusEl.textContent = statusLabel;
    }

    if (isActive && _lastActiveAgentOnline !== null && _lastActiveAgentOnline !== online) {
      chrome.runtime.sendMessage({
        type: 'AGENT_STATUS_CHANGE',
        connected: online,
        status: online ? t('agentConfig.online') : t('agentConfig.offline'),
        agentId
      }).catch(() => {});
    }

    if (isActive) {
      _lastActiveAgentOnline = online;
    }
  }

  /** 绑定代理列表事件（名称编辑 + 切换 + 删除） */
  function bindPairedAgentEvents(agents) {
    // 名称点击编辑
    pairedAgentsList.querySelectorAll('.paired-agent-name').forEach(nameEl => {
      nameEl.addEventListener('click', () => {
        if (nameEl.querySelector('input')) return; // 已在编辑中
        const agentId = nameEl.dataset.agentId;
        const original = nameEl.dataset.original;
        const input = document.createElement('input');
        input.type = 'text';
        input.value = original;
        input.className = 'paired-agent-name-input';
        input.style.cssText = 'flex:1;font-size:calc(14px * var(--ui-font-scale, 1));font-weight:500;border:1px solid var(--brand-500);border-radius:4px;padding:2px 6px;outline:none;color:var(--text-primary);';
        nameEl.innerHTML = '';
        nameEl.appendChild(input);
        input.focus();
        input.select();

        const finishEdit = async () => {
          const newName = input.value.trim() || original;
          input.remove();
          nameEl.textContent = newName;
          nameEl.dataset.original = newName;

          const storage = await chrome.storage.local.get(['pairedAgents', 'activeAgentId']);
          const currentAgents = storage.pairedAgents || [];
          const idx = currentAgents.findIndex(a => a.id === agentId);
          if (idx !== -1) {
            currentAgents[idx].name = newName;
            await chrome.storage.local.set({ pairedAgents: currentAgents });
          }
        };

        input.addEventListener('blur', finishEdit);
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { input.blur(); }
          if (e.key === 'Escape') {
            input.value = original;
            input.blur();
          }
        });
      });
    });

    // 事件委托：切换 + 断开 + 停用/启用 + 删除
    pairedAgentsList.querySelectorAll('.paired-agent-btn').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const action = btn.dataset.action;
        const agentId = btn.dataset.id;
        if (action === 'switch') {
          await switchToAgent(agentId);
        } else if (action === 'deactivate') {
          await deactivateAgent(agentId);
        } else if (action === 'disable') {
          await disableAgent(agentId);
        } else if (action === 'enable') {
          await enableAgent(agentId);
        } else if (action === 'delete') {
          await deletePairedAgent(agentId);
        }
      });
    });
  }

  /** 切换到指定代理 */
  async function switchToAgent(agentId) {
    const agents = await chrome.storage.local.get('pairedAgents');
    const agent = (agents.pairedAgents || []).find(a => a.id === agentId);
    if (!agent) return;

    // 写入 storage 设为活跃
    await chrome.storage.local.set({ activeAgentId: agentId });
    agentUrlInput.value = agent.url;

    // 获取代理详情并展示
    await fetchAndShowAgentDetail(agent.url, decodeSecret(agent.token));

    // 通知 background + Side Panel
    chrome.runtime.sendMessage({
      type: 'AGENT_CONNECTION_CHANGED',
      connected: true,
      agentId
    }).catch(() => {});

    showToast(t('agentConfig.connectedTo', { name: agent.name }), 'success');

    // 重新渲染列表
    await renderPairedAgents();

    // 刷新工具箱面板（MCP/Skill 数据随代理切换联动）
    refreshToolbox().catch(() => {});
  }

  /** 删除已配对代理 */
  async function deletePairedAgent(agentId) {
    const storage = await chrome.storage.local.get(['pairedAgents', 'activeAgentId']);
    const agents = storage.pairedAgents || [];
    const agent = agents.find(a => a.id === agentId);
    if (!agent) return;

    // 自定义确认弹窗
    const confirmed = await showCustomConfirm(
      t('agentConfig.confirmDeleteAgent', { name: agent.name, url: agent.url }),
      t('agentConfig.deleteAgentTitle')
    );
    if (!confirmed) return;

    const newAgents = agents.filter(a => a.id !== agentId);
    let newActiveId = storage.activeAgentId;

    if (storage.activeAgentId === agentId) {
      newActiveId = newAgents.length > 0 ? newAgents[0].id : null;
    }

    await chrome.storage.local.set({
      pairedAgents: newAgents,
      activeAgentId: newActiveId
    });

    // 如果删的是活跃代理，切换到第一个
    if (newActiveId && newActiveId !== storage.activeAgentId) {
      const newActive = newAgents.find(a => a.id === newActiveId);
      chrome.runtime.sendMessage({
        type: 'AGENT_CONNECTION_CHANGED',
        connected: true,
        agentId: newActiveId
      }).catch(() => {});
    } else if (!newActiveId) {
      chrome.runtime.sendMessage({
        type: 'AGENT_CONNECTION_CHANGED',
        connected: false
      }).catch(() => {});
    }

    showToast(t('agentConfig.agentDeleted', { name: agent.name }), 'info');
    await renderPairedAgents();
    await refreshActiveAgentUI();
    // 切换了代理时同步刷新工具箱
    if (newActiveId !== storage.activeAgentId) {
      refreshToolbox().catch(() => {});
    }
  }

  /** 停用指定代理 */
  async function disableAgent(agentId) {
    const storage = await chrome.storage.local.get(['pairedAgents', 'activeAgentId']);
    const agents = storage.pairedAgents || [];
    const agent = agents.find(a => a.id === agentId);
    if (!agent) return;

    // 如果停用的是当前活跃代理，先切换到其他可用代理（或断开）
    if (storage.activeAgentId === agentId) {
      const next = agents.find(a => a.id !== agentId && !a.disabled);
      if (next) {
        await chrome.storage.local.set({ activeAgentId: next.id });
        chrome.runtime.sendMessage({
          type: 'AGENT_CONNECTION_CHANGED', connected: true, agentId: next.id
        }).catch(() => {});
      } else {
        // 没有其他可用代理，断开连接
        await chrome.storage.local.set({ activeAgentId: null });
        chrome.runtime.sendMessage({
          type: 'AGENT_CONNECTION_CHANGED', connected: false
        }).catch(() => {});
      }
    }

    const idx = agents.findIndex(a => a.id === agentId);
    agents[idx].disabled = true;
    await chrome.storage.local.set({ pairedAgents: agents });

    showToast(t('agentConfig.agentDisabledToast', { name: agent.name }), 'info');
    await renderPairedAgents();
    await refreshActiveAgentUI();
    // 切换了代理时同步刷新工具箱
    if (storage.activeAgentId === agentId) {
      refreshToolbox().catch(() => {});
    }
  }

  /** 启用指定代理 */
  async function enableAgent(agentId) {
    const storage = await chrome.storage.local.get(['pairedAgents', 'activeAgentId']);
    const agents = storage.pairedAgents || [];
    const idx = agents.findIndex(a => a.id === agentId);
    if (idx === -1) return;

    agents[idx].disabled = false;
    await chrome.storage.local.set({ pairedAgents: agents });

    showToast(t('agentConfig.agentEnabledToast', { name: agents[idx].name }), 'success');
    await renderPairedAgents();
  }

  /** 获取活跃代理详情并更新状态 UI */
  async function fetchAndShowAgentDetail(url, token) {
    updateStatusUI('checking', t('agentConfig.fetchingAgentInfo'));

    try {
      const statusResp = await fetch(`${url}/api/status`, { cache: 'no-cache' });
      if (!statusResp.ok) {
        updateStatusUI('disconnected', t('agentConfig.agentUnreachable'));
        return;
      }
      const statusData = await statusResp.json();

      // 获取详细信息
      try {
        const detailResp = await fetch(`${url}/api/status/detail`, {
          cache: 'no-cache',
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (detailResp.ok) {
          const detailData = await detailResp.json();
          const merged = mergeDetail(statusData, detailData);
          const labelParts = [`Agent v${merged.version}`];
          if (merged.platformName && merged.arch) labelParts.push(`${merged.platformName} ${merged.arch}`);
          if (merged.nodeVersion) labelParts.push(`Node ${merged.nodeVersion}`);
          updateStatusUI('connected', labelParts.join(' | '), merged);
        } else {
          updateStatusUI('disconnected', t('agentConfig.tokenExpired'));
        }
      } catch {
        updateStatusUI('disconnected', t('agentConfig.tokenExpired'));
      }
    } catch {
      updateStatusUI('disconnected', t('agentConfig.cannotConnectAgent'));
    }
  }

  /** 刷新活跃代理的 UI（状态 + 详情） */
  async function refreshActiveAgentUI() {
    const storage = await chrome.storage.local.get(['pairedAgents', 'activeAgentId']);
    const agents = storage.pairedAgents || [];
    const activeId = storage.activeAgentId;

    if (!activeId || agents.length === 0) {
      const hasAgents = agents.length > 0;
      updateStatusUI('disconnected', hasAgents ? t('agentConfig.notConnectedSelect') : t('agentConfig.notConnectedAdd'));
      return;
    }

    const active = agents.find(a => a.id === activeId);
    if (active) {
      agentUrlInput.value = active.url;
      await fetchAndShowAgentDetail(active.url, decodeSecret(active.token));
    }
  }

  // ========== 原有详情渲染辅助函数 ==========

  function formatBytes(bytes) {
    if (bytes == null || bytes === 0) return t('agentConfig.unlimited');
    const units = ['B', 'KB', 'MB', 'GB'];
    let i = 0;
    let val = bytes;
    while (val >= 1024 && i < units.length - 1) { val /= 1024; i++; }
    return (Math.round(val * 10) / 10) + ' ' + units[i];
  }

  function formatDuration(ms) {
    if (ms == null || ms === 0) return t('agentConfig.unlimited');
    if (ms < 1000) return ms + 'ms';
    if (ms < 60000) return (ms / 1000).toFixed(0) + 's';
    return (ms / 60000).toFixed(1) + ' min';
  }

  // 格式化 Agent 运行时长（秒 → 可读格式）
  function formatUptime(seconds) {
    if (seconds == null || seconds < 0) return '-';
    if (seconds < 60) return seconds + 's';
    if (seconds < 3600) return Math.floor(seconds / 60) + 'min ' + (seconds % 60) + 's';
    if (seconds < 86400) {
      const h = Math.floor(seconds / 3600);
      const m = Math.floor((seconds % 3600) / 60);
      return h + 'h ' + m + 'min';
    }
    const d = Math.floor(seconds / 86400);
    const h = Math.floor((seconds % 86400) / 3600);
    return d + 'd ' + h + 'h';
  }

  // 格式化 CPU 时间（微秒 → 可读格式）
  function formatCpuTime(us) {
    if (us == null || us < 0) return '-';
    if (us < 1000) return us + 'μs';
    if (us < 1000000) return (us / 1000).toFixed(1) + 'ms';
    return (us / 1000000).toFixed(2) + 's';
  }

  // 格式化运行时长（用于进程已运行时间，始终显示具体值，不出现"无限制"）
  function formatRunDuration(ms) {
    if (ms == null || ms < 0) return '-';
    if (ms < 1000) return ms + 'ms';
    if (ms < 60000) return (ms / 1000).toFixed(1) + 's';
    if (ms < 3600000) return (ms / 60000).toFixed(1) + 'min';
    return (ms / 3600000).toFixed(2) + 'h';
  }

  // 格式化运行中进程列表：空 → 空闲；非空 → 数量 + 每条命令摘要（截断 + pid + 时长）
  function formatRunningProcesses(procs) {
    if (!Array.isArray(procs) || procs.length === 0) return t('agentConfig.idle');
    return procs.map(p => {
      const cmd = (p.command || '').replace(/\s+/g, ' ').trim();
      const short = cmd.length > 48 ? cmd.slice(0, 48) + '…' : (cmd || t('agentConfig.unknownCommand'));
      const pid = p.pid ? `pid=${escHtml(String(p.pid))}` : '';
      const dur = formatRunDuration(p.duration);
      const parts = [`<code>${escHtml(short)}</code>`, pid, escHtml(dur)].filter(Boolean);
      return parts.join(' · ');
    }).join('<br>');
  }

  function renderAgentDetail(data) {
    lastDetailData = data;
    if (!agentDetailPanel) return;

    const rows = [];

    if (data.version) {
      rows.push(`<div class="detail-row"><span class="detail-label">${t('agentConfig.detailVersion')}</span><span class="detail-value">${escHtml(data.version)}</span></div>`);
    }
    if (data.platformName) {
      const archInfo = data.arch ? ` (${data.arch})` : '';
      rows.push(`<div class="detail-row"><span class="detail-label">${t('agentConfig.detailSystem')}</span><span class="detail-value">${escHtml(data.platformName)}${archInfo}</span></div>`);
    } else if (data.platform) {
      const archInfo = data.arch ? ` (${data.arch})` : '';
      rows.push(`<div class="detail-row"><span class="detail-label">${t('agentConfig.detailSystem')}</span><span class="detail-value">${escHtml(data.platform)}${archInfo}</span></div>`);
    }
    if (data.searchTools) {
      const mark = (ok) => (ok === true ? '✅' : ok === false ? '❌' : '…');
      const value = t('agentConfig.detailSearchToolsValue', {
        fd: mark(data.searchTools.fd),
        rg: mark(data.searchTools.rg)
      });
      rows.push(`<div class="detail-row"><span class="detail-label">${t('agentConfig.detailSearchTools')}</span><span class="detail-value">${value}</span></div>`);
    }
    if (data.hostname) {
      rows.push(`<div class="detail-row"><span class="detail-label">${t('agentConfig.detailHostname')}</span><span class="detail-value">${escHtml(data.hostname)}</span></div>`);
    }
    if (data.shell) {
      rows.push(`<div class="detail-row"><span class="detail-label">Shell</span><span class="detail-value">${escHtml(data.shell)}</span></div>`);
    }
    if (data.homeDir) {
      rows.push(`<div class="detail-row"><span class="detail-label">${t('agentConfig.detailHomeDir')}</span><span class="detail-value">${escHtml(data.homeDir)}</span></div>`);
    }
    if (data.nodeVersion) {
      rows.push(`<div class="detail-row"><span class="detail-label">Node.js</span><span class="detail-value">${escHtml(data.nodeVersion)}</span></div>`);
    }
    if (data.runningProcesses != null) {
      const count = Array.isArray(data.runningProcesses) ? data.runningProcesses.length : 0;
      const label = count > 0 ? t('agentConfig.detailRunningProcessesCount', { count }) : t('agentConfig.detailRunningProcesses');
      rows.push(`<div class="detail-row"><span class="detail-label">${label}</span><span class="detail-value">${formatRunningProcesses(data.runningProcesses)}</span></div>`);
    }
    if (data.resourceUsage) {
      const ru = data.resourceUsage;
      rows.push(`<div class="detail-row"><span class="detail-label">${t('agentConfig.detailMemoryUsage')}</span><span class="detail-value">${t('agentConfig.detailMemoryDetail', { used: ru.memoryUsedMB, total: ru.memoryTotalMB, rss: ru.memoryRssMB })}</span></div>`);
      rows.push(`<div class="detail-row"><span class="detail-label">${t('agentConfig.detailUptime')}</span><span class="detail-value">${formatUptime(ru.uptimeSeconds)}</span></div>`);
      rows.push(`<div class="detail-row"><span class="detail-label">${t('agentConfig.detailCpuUser')}</span><span class="detail-value">${formatCpuTime(ru.cpuUser)}</span></div>`);
      rows.push(`<div class="detail-row"><span class="detail-label">${t('agentConfig.detailCpuSystem')}</span><span class="detail-value">${formatCpuTime(ru.cpuSystem)}</span></div>`);
    }
    if (data.commandTimeout != null) {
      rows.push(`<div class="detail-row"><span class="detail-label">${t('agentConfig.detailCommandTimeout')}</span><span class="detail-value">${formatDuration(data.commandTimeout)}</span></div>`);
    }
    if (data.uploadMaxSize != null) {
      rows.push(`<div class="detail-row"><span class="detail-label">${t('agentConfig.detailUploadMaxSize')}</span><span class="detail-value">${formatBytes(data.uploadMaxSize)}</span></div>`);
    }
    if (data.fileMaxSize != null) {
      rows.push(`<div class="detail-row"><span class="detail-label">${t('agentConfig.detailFileMaxSize')}</span><span class="detail-value">${formatBytes(data.fileMaxSize)}</span></div>`);
    }
    if (data.allowedPaths && data.allowedPaths.length > 0) {
      const pathsHtml = data.allowedPaths.map(p => `<code>${escHtml(p)}</code>`).join('<br>');
      rows.push(`<div class="detail-row"><span class="detail-label">${t('agentConfig.detailAllowedPaths')}</span><span class="detail-value">${pathsHtml}</span></div>`);
    }
    if (data.pairCodeTTL != null) {
      rows.push(`<div class="detail-row"><span class="detail-label">${t('agentConfig.detailPairCodeTTL')}</span><span class="detail-value">${data.pairCodeTTL}s</span></div>`);
    }

    agentDetailPanel.innerHTML = rows.join('');
    agentDetailToggle.style.display = 'block';
  }

  function escHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  function updateStatusUI(status, message, detailData) {
    agentStatus.className = 'agent-status ' + status;
    statusText.textContent = message;

    // 配对表单始终可见，方便随时添加新代理
    pairCodeGroup.style.display = '';

    if (status === 'connected') {
      agentStatus.className = 'agent-status connected';

      if (detailData) {
        agentInfo.style.display = '';
        if (detailData.workdir) {
          agentWorkdirEl.innerHTML = t('agentConfig.detailWorkdir', { dir: detailData.workdir });
        }
        renderAgentDetail(detailData);
      }
    } else if (status === 'checking') {
      agentStatus.className = 'agent-status checking';
    } else {
      agentInfo.style.display = 'none';
      agentStatus.className = 'agent-status disconnected';
      if (agentDetailToggle) agentDetailToggle.style.display = 'none';
      if (agentDetailPanel) agentDetailPanel.innerHTML = '';
      lastDetailData = null;
    }
  }

  function mergeDetail(statusData, detailData) {
    return {
      version: detailData?.version || statusData?.version,
      platformName: detailData?.platformName || statusData?.platformName,
      platform: detailData?.platform || statusData?.platform,
      arch: detailData?.arch || statusData?.arch,
      hostname: detailData?.hostname || statusData?.hostname,
      shell: detailData?.shell || statusData?.shell,
      homeDir: detailData?.homeDir || statusData?.homeDir,
      nodeVersion: detailData?.nodeVersion || statusData?.nodeVersion,
      searchTools: detailData?.searchTools || statusData?.searchTools,
      runningProcesses: detailData?.runningProcesses ?? statusData?.runningProcesses,
      workdir: detailData?.workdir || statusData?.workdir || '',
      allowedPaths: detailData?.allowedPaths || statusData?.allowedPaths || [],
      commandTimeout: detailData?.commandTimeout || statusData?.commandTimeout,
      fileMaxSize: detailData?.fileMaxSize || statusData?.fileMaxSize,
      uploadMaxSize: detailData?.uploadMaxSize ?? statusData?.uploadMaxSize,
      pairCodeTTL: detailData?.pairCodeTTL || statusData?.pairCodeTTL,
      resourceUsage: detailData?.resourceUsage || null
    };
  }

  // ========== 配对窗口（给已配对的代理添加新设备） ==========

  let pairWindowTimer = null;
  let pairWindowExpiresAt = 0;

  /** 停止倒计时；clearCode 为真时同时清空输入框里的配对码 */
  function stopPairWindowCountdown(clearCode) {
    if (pairWindowTimer) {
      clearInterval(pairWindowTimer);
      pairWindowTimer = null;
    }
    pairWindowExpiresAt = 0;
    if (pairWindowStatus) {
      pairWindowStatus.textContent = t('agentConfig.pairWindowHint');
    }
    if (clearCode && pairCodeInput) pairCodeInput.value = '';
  }

  /** 启动倒计时（代理端过期后自动回收配对码，这里同步清空） */
  function startPairWindowCountdown(expiresAt) {
    // 重复点「生成配对码」时先清掉上一轮定时器，否则旧 interval 不会被回收，永久每秒空转
    if (pairWindowTimer) {
      clearInterval(pairWindowTimer);
      pairWindowTimer = null;
    }
    pairWindowExpiresAt = expiresAt;
    const tick = () => {
      const remain = Math.max(0, pairWindowExpiresAt - Date.now());
      if (remain <= 0) {
        stopPairWindowCountdown(true);
        return;
      }
      const total = Math.ceil(remain / 1000);
      const time = `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
      if (pairWindowStatus) pairWindowStatus.textContent = t('agentConfig.pairWindowRemaining', { time });
    };
    tick();
    pairWindowTimer = setInterval(tick, 1000);
  }

  /** 复用同地址已配对的 token：代理监听在非本机可达地址时，配对窗口接口要求配对 token */
  async function findPairedToken(url) {
    try {
      const storage = await chrome.storage.local.get('pairedAgents');
      const normalize = (value) => String(value || '').trim().replace(/\/+$/, '');
      const agent = (storage.pairedAgents || []).find((item) => normalize(item.url) === normalize(url));
      return agent?.token ? decodeSecret(agent.token) : null;
    } catch {
      return null;
    }
  }

  pairWindowBtn?.addEventListener('click', async () => {
    const url = agentUrlInput.value.trim() || 'http://127.0.0.1:18910';
    pairWindowBtn.disabled = true;
    try {
      const headers = { 'Content-Type': 'application/json' };
      // 本机来源代理端直接放行；通过局域网地址访问（remoteAddress 非本机回环）时需带已配对 token
      const token = await findPairedToken(url);
      if (token) headers.Authorization = `Bearer ${token}`;
      const response = await fetch(`${url}/api/pair/window`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ minutes: 5 })
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.error || `HTTP ${response.status}`);
      }
      pairCodeInput.value = data.code;
      startPairWindowCountdown(data.expiresAt);
      showToast(t('agentConfig.pairWindowReady'), 'success');
    } catch (err) {
      showToast(t('agentConfig.pairWindowFailed', { error: err.message }), 'error');
    } finally {
      pairWindowBtn.disabled = false;
    }
  });

  // ========== 连接 / 断开 ==========

  async function connectToAgent() {
    const url = agentUrlInput.value.trim() || 'http://127.0.0.1:18910';
    const code = pairCodeInput.value.trim();

    if (!code || code.length !== 6) {
      showToast(t('agentConfig.pairCodeRequired'), 'warning');
      return;
    }

    updateStatusUI('checking', t('agentConfig.pairing'));
    connectBtn.disabled = true;
    connectBtn.textContent = t('agentConfig.pairingBtn');

    try {
      const response = await fetch(`${url}/api/pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, extensionId: chrome.runtime.id })
      });
      const data = await response.json();

      if (data.success && data.token) {
        const customName = agentNameInput?.value.trim();
        let name = customName || null;
        if (!name) {
          try {
            const [statusResp, detailResp] = await Promise.all([
              fetch(`${url}/api/status`),
              fetch(`${url}/api/status/detail`, { headers: { 'Authorization': `Bearer ${data.token}` } })
            ]);
            
            const statusData = statusResp.ok ? await statusResp.json() : {};
            const detailData = detailResp.ok ? await detailResp.json() : {};
            
            const parts = [];
            if (detailData.platformName) parts.push(detailData.platformName);
            else if (statusData.platformName) parts.push(statusData.platformName);
            if (detailData.arch) parts.push(detailData.arch);
            else if (statusData.arch) parts.push(statusData.arch);
            name = parts.length > 0 ? parts.join(' ') : new URL(url).hostname;
          } catch { name = new URL(url).hostname; }
          if (!name) name = t('agentConfig.unnamedAgent');
        }

        // 生成 ID 并加入列表
        const id = `pa_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        const newAgent = { id, name, url, token: data.token, pairedAt: new Date().toISOString() };

        const storage = await chrome.storage.local.get('pairedAgents');
        const agents = storage.pairedAgents || [];
        agents.push({ ...newAgent, token: encodeSecret(newAgent.token) });
        await chrome.storage.local.set({ pairedAgents: agents, activeAgentId: id });

        pairCodeInput.value = '';
        stopPairWindowCountdown(false);
        if (agentNameInput) agentNameInput.value = '';
        showToast(t('agentConfig.pairSuccess', { name }), 'success');

        // 展示详情
        try {
          const [statusResp2, detailResp2] = await Promise.all([
            fetch(`${url}/api/status`),
            fetch(`${url}/api/status/detail`, { headers: { 'Authorization': `Bearer ${data.token}` } })
          ]);
          if (statusResp2.ok && detailResp2.ok) {
            const merged = mergeDetail(await statusResp2.json(), await detailResp2.json());
            const labelParts = [`Agent v${merged.version}`];
            if (merged.platformName && merged.arch) labelParts.push(`${merged.platformName} ${merged.arch}`);
            if (merged.nodeVersion) labelParts.push(`Node ${merged.nodeVersion}`);
            updateStatusUI('connected', labelParts.join(' | '), merged);
          }
        } catch { /* ignore */ }

        // 重新渲染列表
        await renderPairedAgents();

        chrome.runtime.sendMessage({
          type: 'AGENT_CONNECTION_CHANGED',
          connected: true,
          agentId: id
        }).catch(() => {});
      } else {
        updateStatusUI('disconnected', t('agentConfig.pairFailed', { error: data.error || t('agentConfig.unknownError') }));
        showToast(data.error || t('agentConfig.pairFailedShort'), 'error');
      }
    } catch (err) {
      updateStatusUI('disconnected', t('agentConfig.connectFailed'));
      showToast(t('agentConfig.cannotConnectAgentMsg', { error: err.message }), 'error');
    } finally {
      connectBtn.disabled = false;
      connectBtn.textContent = t('agentConfig.connect');
    }
  }

  /** 断开连接：仅取消激活，不删除配对信息 */
  async function deactivateAgent(agentId) {
    const storage = await chrome.storage.local.get(['pairedAgents', 'activeAgentId']);
    if (storage.activeAgentId !== agentId) return;

    await chrome.storage.local.set({ activeAgentId: null });

    updateStatusUI('disconnected', t('agentConfig.notConnectedSelect'));
    showToast(t('agentConfig.disconnectedToast'), 'info');

    await renderPairedAgents();

    chrome.runtime.sendMessage({
      type: 'AGENT_CONNECTION_CHANGED',
      connected: false
    }).catch(() => {});
  }

  // 详情面板折叠切换
  if (agentDetailToggle && agentDetailPanel) {
    agentDetailToggle.addEventListener('click', () => {
      const isOpen = getComputedStyle(agentDetailPanel).display !== 'none';
      agentDetailPanel.style.display = isOpen ? 'none' : 'block';
      agentDetailToggle.textContent = isOpen ? t('agentConfig.detailToggle') : t('agentConfig.detailToggleOpen');
      agentDetailToggle.classList.toggle('open', !isOpen);
    });
  }

  // 绑定事件
  connectBtn.addEventListener('click', connectToAgent);

  pairCodeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') connectToAgent();
  });

  // 启动时：渲染列表 + 展示活跃代理状态
  (async () => {
    await renderPairedAgents();
    await refreshActiveAgentUI();
  })();

  // 通知 background：配置页面已打开，触发全量心跳
  chrome.runtime.sendMessage({ type: 'OPTIONS_PAGE_OPEN' }).catch(() => {});

  // 监听 background 发送的代理状态变化消息，实时更新配置页面 UI
  chrome.runtime.onMessage.addListener(function(message, sender, sendResponse) {
    if (message.type === 'AGENT_STATUS_CHANGE') {
      (async () => {
        await renderPairedAgents();
        await refreshActiveAgentUI();
        // 同步刷新工具箱面板
        refreshToolbox().catch(() => {});
      })();
    }
  });

  // 页面关闭时通知 background 停止全量心跳
  window.addEventListener('beforeunload', () => {
    chrome.runtime.sendMessage({ type: 'OPTIONS_PAGE_CLOSED' }).catch(() => {});
  });
}