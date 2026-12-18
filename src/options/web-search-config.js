// WebSearch 设置区：总开关 + 自定义下拉（供应商/请求方式）+ 按供应商动态显隐字段
import { t } from '../shared/i18n.js';
import { encodeSecret, decodeSecret } from '../shared/secret.js';
import { normalizeWebSearchConfig, getWebSearchProvider, WEB_SEARCH_PROVIDERS } from '../shared/web-search-config.js';

const STORAGE_KEY = 'webSearchConfig';
const METHOD_OPTIONS = [
  { value: 'GET', label: 'GET' },
  { value: 'POST', label: 'POST' },
];

let bound = false;
let loaded = false;
let lastSavedJson = '';
let selectedProvider = '';
let selectedMethod = 'GET';
// 按供应商保存的明文 Key 映射（仅内存；落盘时逐个 encodeSecret）
let providerKeys = {};
const dropdownPairs = [];

function $(id) {
  return document.getElementById(id);
}

function getProviderOptions() {
  return WEB_SEARCH_PROVIDERS.map(p => ({ value: p.id, label: t(p.labelKey) }));
}

function renderDropdown(dropdown, input, options, selectedValue) {
  if (!dropdown || !input) return;
  dropdown.innerHTML = '';
  options.forEach(({ value, label }) => {
    const option = document.createElement('div');
    option.className = 'model-option' + (value === selectedValue ? ' selected' : '');
    option.dataset.value = value;
    option.textContent = label;
    dropdown.appendChild(option);
  });
  const current = options.find(o => o.value === selectedValue);
  // 未选择时不把占位项塞进选项列表，只让输入框展示 placeholder
  input.value = current ? current.label : '';
  input.setAttribute('aria-expanded', 'false');
}

function renderProviderUI() {
  const input = $('webSearchProviderInput');
  if (input) input.placeholder = t('webSearch.providerNone');
  renderDropdown($('webSearchProviderDropdown'), input, getProviderOptions(), selectedProvider);
}

function renderMethodUI() {
  renderDropdown($('webSearchMethodDropdown'), $('webSearchMethodInput'), METHOD_OPTIONS, selectedMethod);
}

function closeDropdowns(exceptDropdown = null) {
  dropdownPairs.forEach(({ input, dropdown }) => {
    if (dropdown && dropdown !== exceptDropdown) {
      dropdown.classList.remove('show');
      if (input) input.setAttribute('aria-expanded', 'false');
    }
  });
}

function bindDropdown(input, dropdown, onSelect) {
  if (!input || !dropdown) return;
  dropdownPairs.push({ input, dropdown });
  input.addEventListener('click', (e) => {
    e.stopPropagation();
    const willShow = !dropdown.classList.contains('show');
    closeDropdowns(dropdown);
    dropdown.classList.toggle('show', willShow);
    input.setAttribute('aria-expanded', willShow ? 'true' : 'false');
  });
  dropdown.addEventListener('click', (e) => {
    const option = e.target.closest('.model-option');
    if (!option) return;
    e.stopPropagation();
    dropdown.classList.remove('show');
    input.setAttribute('aria-expanded', 'false');
    onSelect(option.dataset.value || '');
  });
}

function syncVisibility() {
  const enabledEl = $('webSearchEnabled');
  const enabled = !!(enabledEl && enabledEl.checked);
  const body = $('webSearchSettingsBody');
  if (body) body.style.display = enabled ? '' : 'none';

  const provider = selectedProvider;
  const def = getWebSearchProvider(provider);

  const endpointGroup = $('webSearchEndpointGroup');
  const endpointInput = $('webSearchEndpoint');
  const endpointHint = $('webSearchEndpointHint');
  const keyGroup = $('webSearchKeyGroup');
  const requiredHint = $('webSearchKeyRequiredHint');
  const optionalHint = $('webSearchKeyOptionalHint');
  const customGroup = $('webSearchCustomGroup');

  const showEndpoint = !!(enabled && def && def.needsEndpoint);
  const showKey = !!(enabled && def && (def.needsKey || provider === 'custom'));
  const showCustom = !!(enabled && provider === 'custom');

  if (endpointGroup) endpointGroup.style.display = showEndpoint ? '' : 'none';
  if (keyGroup) keyGroup.style.display = showKey ? '' : 'none';
  if (customGroup) customGroup.style.display = showCustom ? '' : 'none';

  if (showEndpoint && endpointInput && endpointHint) {
    const isSearx = provider === 'searxng';
    const placeholderKey = isSearx ? 'webSearch.endpointPlaceholderSearxng' : 'webSearch.endpointPlaceholderCustom';
    endpointInput.dataset.i18nPlaceholder = placeholderKey;
    endpointInput.placeholder = t(placeholderKey);
    const hintKey = isSearx ? 'webSearch.endpointHintSearxng' : 'webSearch.endpointHintCustom';
    endpointHint.dataset.i18n = hintKey;
    endpointHint.textContent = t(hintKey);
  }

  if (showKey && requiredHint && optionalHint) {
    const required = !!(def && def.needsKey);
    requiredHint.style.display = required ? '' : 'none';
    optionalHint.style.display = required ? 'none' : '';
  }
}

function decodeProviderKeys(rawMap) {
  const out = {};
  if (!rawMap || typeof rawMap !== 'object') return out;
  for (const [id, value] of Object.entries(rawMap)) {
    if (typeof value !== 'string' || !value) continue;
    const decoded = decodeSecret(value);
    if (decoded) out[id] = decoded;
  }
  return out;
}

function applyConfigToUI(raw) {
  const cfg = normalizeWebSearchConfig(raw);
  const enabledEl = $('webSearchEnabled');
  if (!enabledEl) return;
  enabledEl.checked = cfg.enabled;
  selectedProvider = cfg.provider;
  selectedMethod = cfg.method;

  const activeKey = decodeSecret(cfg.apiKey) || '';
  providerKeys = decodeProviderKeys(cfg.providerKeys);
  // 旧配置兼容：把当前生效的 apiKey 回填到对应供应商名下
  if (cfg.provider && activeKey) providerKeys[cfg.provider] = activeKey;

  const endpointEl = $('webSearchEndpoint');
  if (endpointEl) endpointEl.value = cfg.endpoint;
  const keyEl = $('webSearchApiKey');
  if (keyEl) keyEl.value = cfg.provider ? (providerKeys[cfg.provider] || activeKey) : activeKey;
  const qpEl = $('webSearchQueryParam');
  if (qpEl) qpEl.value = cfg.queryParam;
  const cpEl = $('webSearchCountParam');
  if (cpEl) cpEl.value = cfg.countParam;
  const rpEl = $('webSearchResultPath');
  if (rpEl) rpEl.value = cfg.resultPath;
  const ahEl = $('webSearchAuthHeader');
  if (ahEl) ahEl.value = cfg.authHeader;
  const apEl = $('webSearchAuthPrefix');
  if (apEl) apEl.value = cfg.authPrefix;

  renderProviderUI();
  renderMethodUI();
  syncVisibility();
}

function collectFromUI() {
  const enabledEl = $('webSearchEnabled');
  const authPrefixEl = $('webSearchAuthPrefix');
  const currentKey = ($('webSearchApiKey')?.value || '').trim();
  const nextProviderKeys = { ...providerKeys };
  if (selectedProvider) {
    if (currentKey) nextProviderKeys[selectedProvider] = currentKey;
    else delete nextProviderKeys[selectedProvider];
  }
  const encodedProviderKeys = {};
  for (const [id, key] of Object.entries(nextProviderKeys)) {
    if (key) encodedProviderKeys[id] = encodeSecret(key);
  }
  return normalizeWebSearchConfig({
    enabled: !!(enabledEl && enabledEl.checked),
    provider: selectedProvider,
    apiKey: currentKey,
    providerKeys: encodedProviderKeys,
    endpoint: ($('webSearchEndpoint')?.value || '').trim(),
    method: selectedMethod,
    queryParam: ($('webSearchQueryParam')?.value || '').trim(),
    countParam: ($('webSearchCountParam')?.value || '').trim(),
    resultPath: ($('webSearchResultPath')?.value || '').trim(),
    authHeader: ($('webSearchAuthHeader')?.value || '').trim(),
    // 未渲染 authPrefix 字段时按默认 Bearer，留空表示裸 Key
    authPrefix: authPrefixEl ? authPrefixEl.value.trim() : 'Bearer',
  });
}

export function saveWebSearchConfig() {
  if (!loaded || !$('webSearchEnabled')) return;
  const cfg = collectFromUI();
  const stored = { ...cfg, apiKey: encodeSecret(cfg.apiKey) };
  lastSavedJson = JSON.stringify(stored);
  chrome.storage.local.set({ [STORAGE_KEY]: stored });
}

export function initWebSearchConfig() {
  const enabledEl = $('webSearchEnabled');
  if (!enabledEl) return;

  renderProviderUI();
  renderMethodUI();
  syncVisibility();

  chrome.storage.local.get([STORAGE_KEY], (result) => {
    applyConfigToUI(result[STORAGE_KEY]);
    loaded = true;
  });

  if (bound) return;
  bound = true;

  enabledEl.addEventListener('change', () => {
    syncVisibility();
    saveWebSearchConfig();
  });

  const providerInput = $('webSearchProviderInput');
  const providerDropdown = $('webSearchProviderDropdown');
  bindDropdown(providerInput, providerDropdown, (value) => {
    if (selectedProvider === value) return;
    const prevProvider = selectedProvider;
    const keyEl = $('webSearchApiKey');
    // 先把上一家当前输入的 Key 记到它自己名下（包括用户主动清空的情况）
    if (prevProvider && keyEl) {
      const prevKey = keyEl.value.trim();
      if (prevKey) providerKeys[prevProvider] = prevKey;
      else delete providerKeys[prevProvider];
    }
    selectedProvider = value;
    // 切回已用过的供应商时恢复之前保存的 Key，不再要求重新输入
    if (keyEl) keyEl.value = selectedProvider ? (providerKeys[selectedProvider] || '') : '';
    renderProviderUI();
    syncVisibility();
    saveWebSearchConfig();
  });

  bindDropdown($('webSearchMethodInput'), $('webSearchMethodDropdown'), (value) => {
    selectedMethod = value === 'POST' ? 'POST' : 'GET';
    renderMethodUI();
    syncVisibility();
    saveWebSearchConfig();
  });

  document.addEventListener('click', () => closeDropdowns());

  ['webSearchEndpoint', 'webSearchQueryParam', 'webSearchCountParam', 'webSearchResultPath',
   'webSearchAuthHeader', 'webSearchAuthPrefix'].forEach((id) => {
    const el = $(id);
    if (el) el.addEventListener('blur', () => saveWebSearchConfig());
  });

  const keyEl = $('webSearchApiKey');
  const toggleBtn = $('toggleWebSearchApiKeyBtn');
  if (keyEl) keyEl.addEventListener('blur', () => saveWebSearchConfig());
  if (keyEl && toggleBtn) {
    const eyeOpen = toggleBtn.querySelector('.icon-eye-open');
    const eyeClosed = toggleBtn.querySelector('.icon-eye-closed');
    toggleBtn.addEventListener('click', () => {
      const show = keyEl.type === 'password';
      keyEl.type = show ? 'text' : 'password';
      if (eyeOpen) eyeOpen.style.display = show ? 'none' : 'block';
      if (eyeClosed) eyeClosed.style.display = show ? 'block' : 'none';
    });
  }

  // 导入配置 / 其他页面写入 / 切换语言时刷新表单与自定义下拉
  if (chrome.storage?.onChanged?.addListener) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      if (changes.language) {
        renderProviderUI();
        renderMethodUI();
        syncVisibility();
      }
      if (!changes[STORAGE_KEY]) return;
      const next = changes[STORAGE_KEY].newValue;
      if (JSON.stringify(next) === lastSavedJson) return;
      applyConfigToUI(next);
    });
  }
}
