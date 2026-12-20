// turn-override.js - 单轮临时指定（临时助手 / 临时模型）
//
// 语义：只对「下一次发送的那一轮问答」生效，发送后自动清除；
// 不写入会话状态、不写入助手配置、不写入全局 storage。
// 数据挂在 state.turnOverrides = {
//   agent: { id, name, icon } | null,
//   model: { name, profileId, providerName } | null,   // 模型可来自任意已配置厂商
// }，随输入区上下文快照进入发送管线（chat-manager / queue-runner）。
import state from './state.js';
import { escapeHtml, escapeAttr, adjustInputHeight } from './utils.js';
import { t, registerTranslations } from '../shared/i18n.js';

registerTranslations('zh', {
  turnOverride: {
    ariaLabel: '本轮临时指定',
    agentLabel: '临时助手',
    modelLabel: '临时模型',
    agentChip: '{icon} {label}：{name}',
    modelChip: '{label}：{model}',
    agentChipTitle: '本轮临时助手（仅下一次发送生效）',
    modelChipTitle: '本轮临时模型（仅下一次发送生效）',
    removeAgent: '取消临时助手',
    removeModel: '取消临时模型',
    modelTagTemp: '{base} → {temp}（临时）',
    modelTagTempTip: '本轮将使用临时模型 {temp} 发送（仅下一次发送生效）',
    agentMissing: '临时助手「{name}」不存在或已被删除，已改用当前会话助手',
    providerMissing: '临时模型所属厂商「{name}」不存在或已被删除，已改用当前会话模型',
    tagAgent: '临时助手：{name}',
    tagModel: '临时模型：{model}',
    tagTitle: '仅该轮问答生效',
  },
});

registerTranslations('en', {
  turnOverride: {
    ariaLabel: 'Temporary overrides for this turn',
    agentLabel: 'Temp assistant',
    modelLabel: 'Temp model',
    agentChip: '{icon} {label}: {name}',
    modelChip: '{label}: {model}',
    agentChipTitle: 'Temporary assistant for this turn (applies to the next send only)',
    modelChipTitle: 'Temporary model for this turn (applies to the next send only)',
    removeAgent: 'Remove temporary assistant',
    removeModel: 'Remove temporary model',
    modelTagTemp: '{base} → {temp} (temp)',
    modelTagTempTip: 'This turn will use temporary model {temp} (applies to the next send only)',
    agentMissing: 'Temporary assistant "{name}" no longer exists. Falling back to the session assistant.',
    providerMissing: 'Provider "{name}" of the temporary model no longer exists. Falling back to the session model.',
    tagAgent: 'Temp assistant: {name}',
    tagModel: 'Temp model: {model}',
    tagTitle: 'Applies to this turn only',
  },
});

/**
 * 规范化临时模型：兼容旧格式（纯模型名字符串）与带厂商信息的新格式
 * @param {string|{name?: string, profileId?: string, providerName?: string}|null|undefined} raw
 * @returns {{name: string, profileId: string, providerName: string}|null}
 */
export function normalizeModelOverride(raw) {
  if (typeof raw === 'string' && raw) {
    return { name: raw, profileId: '', providerName: '' };
  }
  if (raw && typeof raw === 'object' && raw.name) {
    return {
      name: String(raw.name),
      profileId: raw.profileId ? String(raw.profileId) : '',
      providerName: raw.providerName ? String(raw.providerName) : '',
    };
  }
  return null;
}

/** 规范化：缺省 / 异常值统一返回空结构，避免调用方到处判空 */
export function normalizeTurnOverrides(raw) {
  const agent = raw && raw.agent && raw.agent.id
    ? { id: raw.agent.id, name: raw.agent.name || raw.agent.id, icon: raw.agent.icon || '🤖' }
    : null;
  const model = raw ? normalizeModelOverride(raw.model) : null;
  if (!agent && !model) return null;
  return { agent, model };
}

/** 临时模型的展示文案：有厂商信息时带厂商名，方便识别 */
export function getModelOverrideLabel(raw) {
  const model = normalizeModelOverride(raw);
  if (!model) return '';
  return model.providerName ? `${model.providerName} · ${model.name}` : model.name;
}

function sameModelOverride(a, b) {
  if (!a || !b) return false;
  return a.name === b.name && (a.profileId || '') === (b.profileId || '');
}

/** 当前输入区挂载的临时指定（快照用，返回副本） */
export function snapshotTurnOverrides() {
  const normalized = normalizeTurnOverrides(state.turnOverrides);
  if (!normalized) return null;
  return {
    agent: normalized.agent ? { ...normalized.agent } : null,
    model: normalized.model ? { ...normalized.model } : null,
  };
}

export function hasTurnOverrides() {
  return !!normalizeTurnOverrides(state.turnOverrides);
}

/** 通知 UI 层（模型名指示、输入框高度等）刷新 */
function emitChanged() {
  renderTurnOverrideIndicator();
  try {
    document.dispatchEvent(new CustomEvent('turn-override-changed'));
  } catch { /* 非 UI 环境忽略 */ }
  try {
    adjustInputHeight();
  } catch { /* 输入框不存在时忽略 */ }
}

export function setTurnOverrideAgent(agent) {
  if (!agent || !agent.id) return;
  const current = normalizeTurnOverrides(state.turnOverrides) || { agent: null, model: null };
  state.turnOverrides = {
    agent: { id: agent.id, name: agent.name || agent.id, icon: agent.icon || '🤖' },
    model: current.model,
  };
  emitChanged();
}

export function setTurnOverrideModel(model) {
  const normalized = normalizeModelOverride(model);
  if (!normalized) return;
  const current = normalizeTurnOverrides(state.turnOverrides) || { agent: null, model: null };
  state.turnOverrides = {
    agent: current.agent,
    model: normalized,
  };
  emitChanged();
}

export function clearTurnOverrideAgent() {
  const current = normalizeTurnOverrides(state.turnOverrides);
  if (!current) return;
  state.turnOverrides = current.model ? { agent: null, model: current.model } : null;
  emitChanged();
}

export function clearTurnOverrideModel() {
  const current = normalizeTurnOverrides(state.turnOverrides);
  if (!current) return;
  state.turnOverrides = current.agent ? { agent: current.agent, model: null } : null;
  emitChanged();
}

/**
 * 发送后消费：只清掉与本次发送快照一致的字段。
 * 发送期间用户可能已经为下一轮重新选了临时助手/模型，那些「新值」不能被旧快照误清。
 * @param {{agent?: {id: string}|null, model?: {name: string, profileId?: string}|null}|null} snapshot
 */
export function consumeTurnOverrides(snapshot) {
  const snap = normalizeTurnOverrides(snapshot);
  if (!snap) return;
  const current = normalizeTurnOverrides(state.turnOverrides);
  if (!current) return;
  let agent = current.agent;
  let model = current.model;
  if (snap.agent && agent && agent.id === snap.agent.id) agent = null;
  if (snap.model && sameModelOverride(model, snap.model)) model = null;
  const next = normalizeTurnOverrides({ agent, model });
  state.turnOverrides = next;
  emitChanged();
}

/** 清空全部临时指定（发送消费后 / 切换会话时调用） */
export function clearTurnOverrides({ silent = false } = {}) {
  state.turnOverrides = null;
  if (silent) {
    // 仅后台派发等不应触碰当前输入区 DOM 的场景使用
    try {
      document.dispatchEvent(new CustomEvent('turn-override-changed'));
    } catch { /* ignore */ }
    return;
  }
  emitChanged();
}

/** 渲染输入区上方的临时指定 chips */
export function renderTurnOverrideIndicator() {
  const indicator = document.getElementById('turnOverrideIndicator');
  if (!indicator) return;
  const normalized = normalizeTurnOverrides(state.turnOverrides);
  if (!normalized) {
    indicator.style.display = 'none';
    indicator.innerHTML = '';
    return;
  }
  const chips = [];
  if (normalized.agent) {
    const agentChipText = t('turnOverride.agentChip', {
      icon: normalized.agent.icon || '🤖',
      label: t('turnOverride.agentLabel'),
      name: normalized.agent.name,
    });
    chips.push(`
      <span class="ref-chip turn-override-chip turn-override-agent" title="${escapeAttr(t('turnOverride.agentChipTitle'))}">
        <span class="ref-chip-name">${escapeHtml(agentChipText)}</span>
        <button type="button" class="ref-chip-close" data-override-remove="agent" title="${escapeAttr(t('turnOverride.removeAgent'))}">✕</button>
      </span>`);
  }
  if (normalized.model) {
    const modelChipText = t('turnOverride.modelChip', {
      label: t('turnOverride.modelLabel'),
      model: getModelOverrideLabel(normalized.model),
    });
    chips.push(`
      <span class="ref-chip turn-override-chip turn-override-model" title="${escapeAttr(t('turnOverride.modelChipTitle'))}">
        <span class="ref-chip-name"><span class="chip-model-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="7" width="10" height="10" rx="2"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/></svg></span>${escapeHtml(modelChipText)}</span>
        <button type="button" class="ref-chip-close" data-override-remove="model" title="${escapeAttr(t('turnOverride.removeModel'))}">✕</button>
      </span>`);
  }
  indicator.innerHTML = chips.join('');
  indicator.querySelectorAll('[data-override-remove]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (btn.dataset.overrideRemove === 'agent') clearTurnOverrideAgent();
      else clearTurnOverrideModel();
    });
  });
  indicator.style.display = 'flex';
}

/** 生成用户消息气泡上的标注（仅临时指定生效的那一轮才有值） */
export function buildTurnOverrideTagsHtml(usedAgent, usedModel, usedProvider = '') {
  const parts = [];
  if (usedAgent && usedAgent.name) {
    parts.push(`<span class="message-turn-override-tag is-agent" title="${escapeAttr(t('turnOverride.tagTitle'))}">👤 ${escapeHtml(t('turnOverride.tagAgent', { name: usedAgent.name }))}</span>`);
  }
  if (usedModel) {
    const modelLabel = usedProvider ? `${usedProvider} · ${usedModel}` : usedModel;
    parts.push(`<span class="message-turn-override-tag is-model" title="${escapeAttr(t('turnOverride.tagTitle'))}"><span class="message-turn-override-tag-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="7" width="10" height="10" rx="2"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/></svg></span>${escapeHtml(t('turnOverride.tagModel', { model: modelLabel }))}</span>`);
  }
  return parts.join('');
}

/** 把临时指定标注挂到用户消息气泡上（无临时标注时不做任何事） */
export function appendTurnOverrideTags(messageEl, usedAgent, usedModel, usedProvider = '') {
  if (!messageEl) return;
  const tagsHtml = buildTurnOverrideTagsHtml(usedAgent, usedModel, usedProvider);
  if (!tagsHtml) return;
  const tagsEl = document.createElement('div');
  tagsEl.className = 'message-turn-override-tags';
  tagsEl.innerHTML = tagsHtml;
  messageEl.appendChild(tagsEl);
}

/** 初始化：切换会话时清空临时指定（单轮状态不跨会话） */
export function initTurnOverride() {
  renderTurnOverrideIndicator();
  document.addEventListener('session-switched', () => {
    if (state.turnOverrides) clearTurnOverrides();
  });
}
