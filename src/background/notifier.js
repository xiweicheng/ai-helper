// notifier.js - 桌面通知中心：聊天任务完成/失败、定时任务结果、确认/澄清交互提醒
//
// 多实例防重复（关键设计）：插件在 tab 级模式下可同时存在多个侧边栏实例，通知创建权
// 统一收敛在 background SW（全局唯一实例）——侧边栏实例只通过 TASK_FEEDBACK_NOTIFY
// 上报，不直接创建通知，也不消费上报消息；确认/澄清提醒由 SW 在弹窗送达后直接创建
// 一次，与面板实例数量无关。同会话通知 id 固定，重复创建会被 Chrome 覆盖而非叠加。
import logger from '../shared/logger.js';
import { t, registerTranslations } from '../shared/i18n.js';
import { getSession } from '../storage/db.js';

registerTranslations('zh', {
  notify: {
    feedbackSuccessTitle: '任务已完成',
    feedbackFailTitle: '任务失败',
    feedbackSuccessMsg: '「{name}」已完成，点击查看结果',
    feedbackFailMsg: '「{name}」执行失败：{error}',
    unknownError: '未知错误',
    defaultName: 'AI 助手',
    confirmTitle: '需要你的确认',
    confirmMsg: '敏感操作「{tool}」等待你确认，请打开侧边栏处理',
    clarifyTitle: 'AI 需要你的澄清',
    clarifyMsg: 'AI 在等待你的回答：{question}',
    panelLostTitle: '面板已关闭',
    panelLostMsg: '任务仍在后台执行中；若被系统中断，可在面板点「继续执行」恢复',
    autoResumeExhaustedTitle: '任务自动续跑失败',
    autoResumeExhaustedMsg: '已自动续跑 {count} 次仍失败，请打开侧边栏手动处理',
  },
});
registerTranslations('en', {
  notify: {
    feedbackSuccessTitle: 'Task completed',
    feedbackFailTitle: 'Task failed',
    feedbackSuccessMsg: '"{name}" completed. Click to view the result',
    feedbackFailMsg: '"{name}" failed: {error}',
    unknownError: 'Unknown error',
    defaultName: 'AI Assistant',
    confirmTitle: 'Confirmation needed',
    confirmMsg: 'Sensitive action "{tool}" is waiting for your confirmation. Open the side panel to proceed',
    clarifyTitle: 'AI needs your clarification',
    clarifyMsg: 'AI is waiting for your answer: {question}',
    panelLostTitle: 'Side panel closed',
    panelLostMsg: 'Task is still running in the background. If interrupted, click Resume in the panel to continue',
    autoResumeExhaustedTitle: 'Task auto-resume failed',
    autoResumeExhaustedMsg: 'Task still failed after {count} auto-resume attempts. Please open the side panel to handle it',
  },
});

// 通知 id 前缀：onClicked 只处理本模块创建的通知（show_notification 工具等其余通知不受影响）
const ID_PREFIX = 'aih|';
// 通知横幅显示空间有限，错误/详情文本做截断
const FEEDBACK_ERROR_MAX = 160;
const INTERACTION_DETAIL_MAX = 120;
// 任务完成/失败通知里的显示名（用户问题 / 定时任务名）截断：横幅单行放不下长问题
const FEEDBACK_NAME_MAX = 80;

// 依赖注入（index.js 调用 initNotifier 接线；避免 notifier → index 循环导入）
// isPanelVisible 允许返回 Promise<boolean>：冷启动时判定方需 await 内存镜像补水完成
// 后再判，避免首次安装时镜像还没就绪就被同步读到 null 而保守误判“不可见”。
let _isPanelVisible = null; // (sessionId, snapshot) => boolean | Promise<boolean>：发起实例的面板当前是否对用户可见
let _revealPanel = null; // () => void：打开/聚焦侧边栏

/**
 * 接线通知中心（由 background/index.js 在镜像就绪后调用）
 * @param {{isPanelVisible?: (sessionId: string) => boolean, revealPanel?: () => void}} deps
 */
export function initNotifier({ isPanelVisible, revealPanel } = {}) {
  if (typeof isPanelVisible === 'function') _isPanelVisible = isPanelVisible;
  if (typeof revealPanel === 'function') _revealPanel = revealPanel;
  // onClicked 只在此处注册：模块顶层注册会让缺少 onClicked 的单测 mock 在导入时崩溃
  try {
    chrome.notifications?.onClicked?.addListener?.((notificationId) => {
      if (typeof notificationId !== 'string' || !notificationId.startsWith(ID_PREFIX)) return;
      _clear(notificationId);
      try {
        _revealPanel?.();
      } catch (err) {
        logger.debug('[Notifier] reveal panel failed:', err?.message);
      }
    });
  } catch (err) {
    logger.debug('[Notifier] register onClicked failed:', err?.message);
  }
}

/**
 * 读取开关配置（callback 式，undefined 视为 true）；API 不可用时按开启兜底
 * @param {string} key
 * @returns {Promise<boolean>}
 */
function _readEnabled(key) {
  return new Promise((resolve) => {
    try {
      chrome.storage?.local?.get?.(key, (result) => {
        resolve(result?.[key] !== false);
      });
    } catch (err) {
      resolve(true);
    }
  });
}

/**
 * 创建通知：先 clear 同 id 再 create。
 * 关键：旧通知仍挂在通知中心时，同 id create 在 macOS/Windows 上只会静默替换
 * 内容、不重弹横幅（“第一次弹、之后再也不弹”的根因）——先 clear 移除旧通知，
 * 再 create 才会作为全新通知重新弹出。clear 回调是异步的，create 必须放在回调
 * 里保证顺序；回调内消费 lastError（通知不存在时避免 Unchecked runtime.lastError
 * 噪音）。chrome.notifications 访问全走可选链，create 返回非 Promise（测试 mock）
 * 时不崩。
 */
function _create(id, options) {
  let done = false;
  const doCreate = () => {
    if (done) return;
    done = true;
    try {
      const p = chrome.notifications?.create?.(id, options);
      p?.catch?.(() => {});
    } catch (err) {
      logger.debug('[Notifier] create notification failed:', err?.message);
    }
  };
  try {
    const clearFn = chrome.notifications?.clear;
    if (typeof clearFn !== 'function') {
      // clear 不可用（异常环境）：直接创建，保证不漏
      doCreate();
      return;
    }
    clearFn.call(chrome.notifications, id, () => {
      if (chrome.runtime?.lastError) {
        logger.debug('[Notifier] clear before create, no existing notification:', chrome.runtime.lastError.message);
      }
      doCreate();
    });
  } catch (err) {
    logger.debug('[Notifier] clear before create failed:', err?.message);
    doCreate();
  }
}

/** 清除通知（通知不存在时为无操作） */
function _clear(id) {
  try {
    const p = chrome.notifications?.clear?.(id);
    p?.catch?.(() => {});
  } catch (err) {
    logger.debug('[Notifier] clear notification failed:', err?.message);
  }
}

/** 文本压缩：折叠空白 + 按需截断（通知横幅显示空间有限） */
function _truncate(text, max) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

function _iconUrl() {
  try {
    return chrome.runtime?.getURL?.('icons/icon128.png') || 'icons/icon128.png';
  } catch {
    return 'icons/icon128.png';
  }
}

/**
 * 任务完成/失败桌面通知（聊天任务与定时任务共用）
 * @param {Object} opts
 * @param {boolean} opts.success 成功 / 失败
 * @param {string|null} [opts.sessionId] 会话 id（可见性判定、显示名、通知 id）
 * @param {string} [opts.name] 显示名（优先于会话 title）
 * @param {string} [opts.error] 失败原因（失败时展示，截断）
 * @param {'chat'|'scheduled'|'external'} [opts.source] chat：看不到发起实例面板时才弹；external：有面板实例应答「正在展示该会话」且判定可见时不弹；scheduled：不做可见性抑制。各自独立开关
 * @param {Object|null} [opts.panelSnapshot] 发起面板随消息携带的可见性快照（优先于 keepalive 身份，判定不依赖身份存活）
 */
export async function notifyTaskFeedback({ success, sessionId = null, name = '', error = '', source = 'chat', panelSnapshot = null } = {}) {
  try {
    const enabledKey = source === 'scheduled'
      ? 'scheduledNotificationEnabled'
      : source === 'external'
        ? 'externalTaskNotifyEnabled'
        : 'completionNotificationEnabled';
    if (!(await _readEnabled(enabledKey))) return;
    // 聊天任务：只在“看不到发起实例的面板”时弹（按发起实例身份判定，多实例互不误判）；
    // 外部任务：由后台执行、没有发起实例端口，快照来自「正在展示该会话」的面板实例应答
    //          （没人应答则快照为空，按不可见处理 → 照常弹）；
    // 定时任务：后台执行无面板实例、无音效等其他提醒渠道 → 不做可见性抑制
    // await 结果：判定方可能因冷启动补水而异步，不 await 会把返回的 Promise 当真值恒抑制
    if ((source === 'chat' || source === 'external') && sessionId && _isPanelVisible && await _isPanelVisible(sessionId, panelSnapshot)) return;

    // 显示名优先用调用方传入的 name（聊天=本次用户问题，定时任务=任务名），
    // 而非会话标题：一个会话可能问多个问题，标题通常只反映首个问题，
    // 通知须对应到“刚完成的这一个问题”。name 缺失时才回退会话标题。
    let displayName = _truncate(name, FEEDBACK_NAME_MAX);
    if (!displayName && sessionId) {
      try {
        const session = await getSession(sessionId);
        displayName = _truncate(session?.title, FEEDBACK_NAME_MAX);
      } catch { /* 读取失败走默认名 */ }
    }
    displayName = displayName || t('notify.defaultName');

    const ok = !!success;
    _create(ID_PREFIX + 'feedback|' + (ok ? 'ok' : 'fail') + '|' + (sessionId || 'global'), {
      type: 'basic',
      iconUrl: _iconUrl(),
      title: ok ? t('notify.feedbackSuccessTitle') : t('notify.feedbackFailTitle'),
      message: ok
        ? t('notify.feedbackSuccessMsg', { name: displayName })
        : t('notify.feedbackFailMsg', { name: displayName, error: _truncate(error || t('notify.unknownError'), FEEDBACK_ERROR_MAX) }),
      // 已有自定义完成音效（completionSoundEnabled 开关），通知本身静音避免双重声音
      silent: true,
      // 成功由系统自动收起；失败停留至手动关闭（失败更需要被注意到）
      requireInteraction: !ok,
    });
  } catch (err) {
    logger.debug('[Notifier] notify task feedback failed:', err?.message || err);
  }
}

/**
 * 确认/澄清交互提醒（推理循环等待用户操作时）
 * @param {Object} opts
 * @param {'confirm'|'clarify'} [opts.kind]
 * @param {string|null} [opts.sessionId]
 * @param {string} [opts.detail] 确认=工具名；澄清=问题文本（截断）
 */
export async function notifyInteractionRequired({ kind = 'confirm', sessionId = null, detail = '' } = {}) {
  try {
    if (!(await _readEnabled('interactionNotificationEnabled'))) return;
    // 看得到发起实例的面板时不打扰（用户能直接操作弹窗），智能抑制（同上 await 异步判定）
    if (sessionId && _isPanelVisible && await _isPanelVisible(sessionId)) return;

    const isConfirm = kind !== 'clarify';
    _create(ID_PREFIX + 'interaction|' + (isConfirm ? 'confirm' : 'clarify') + '|' + (sessionId || 'global'), {
      type: 'basic',
      iconUrl: _iconUrl(),
      title: isConfirm ? t('notify.confirmTitle') : t('notify.clarifyTitle'),
      message: isConfirm
        ? t('notify.confirmMsg', { tool: _truncate(detail, INTERACTION_DETAIL_MAX) })
        : t('notify.clarifyMsg', { question: _truncate(detail, INTERACTION_DETAIL_MAX) }),
      // 交互提醒保留系统默认提示音（比任务结果更需要即时提醒）；
      // 停留至手动关闭，用户响应/超时/面板关闭时由调用方 clear 清除
      requireInteraction: true,
    });
  } catch (err) {
    logger.debug('[Notifier] notify interaction required failed:', err?.message || err);
  }
}

/**
 * 清除指定会话的交互提醒（用户响应 / 超时 / 面板关闭时调用）
 * 会话无对应通知时为无操作
 * @param {string|null} sessionId
 */
export function clearInteractionNotification(sessionId) {
  const key = sessionId || 'global';
  _clear(ID_PREFIX + 'interaction|confirm|' + key);
  _clear(ID_PREFIX + 'interaction|clarify|' + key);
}

/**
 * 面板断开后是否该弹「任务仍在后台执行」通知（延迟复核后的纯判定）。
 *
 * 为什么不能只看 activeReactLoops：面板点「停止」时在同一 tick 内就 disconnect 了
 * keepalive 端口，而 reactLoop 的 finally（activeReactLoops.delete）要等取消信号
 * 逐层冒泡才执行；CANCEL_REACT 消息与端口断开又是两条不保证顺序的通道。
 * 因此 index.js 延迟一个窗口后复核三项事实，任一不成立即静默：
 *   active          任务确实还在跑（挡掉刚完成 / 已收尾）
 *   cancelled       未被用户取消（挡掉手动作废——本次误报的根因）
 *   panelReconnected 面板未重连（挡掉关了又马上打开，用户已看得到）
 * @param {Object} [state]
 * @param {boolean} [state.active] 会话仍在 activeReactLoops 中
 * @param {boolean} [state.cancelled] 会话已被用户取消（含子任务派生 id）
 * @param {boolean} [state.panelReconnected] 复核时已重新注册 keepalive port
 * @returns {boolean} 是否应弹通知；缺参按保守的 false 处理
 */
export function shouldNotifyPanelDetached({
  active = false,
  cancelled = false,
  panelReconnected = false,
} = {}) {
  return Boolean(active) && !cancelled && !panelReconnected;
}

/**
 * 面板关闭但任务仍在执行中的桌面通知（问题②提醒半边）
 * 由 index.js 在 keepalive port 断开并通过 shouldNotifyPanelDetached 复核后调用：
 * 心跳/自动续跑已尽力保住任务，本通知的职责是"知情"——告诉用户任务仍在跑，
 * 若真被系统中断可通过面板「继续执行」恢复。不做可见性抑制（面板此刻已关闭）。
 * @param {Object} opts
 * @param {string|null} [opts.sessionId] 会话 id（通知 id 去重键）
 */
export async function notifyPanelDetached({ sessionId = null } = {}) {
  try {
    const key = sessionId || 'global';
    _create(ID_PREFIX + 'panel-lost|' + key, {
      type: 'basic',
      iconUrl: _iconUrl(),
      title: t('notify.panelLostTitle'),
      message: t('notify.panelLostMsg'),
      priority: 1,
    });
  } catch (err) {
    logger.debug('[Notifier] notify panel detached failed:', err?.message || err);
  }
}

/**
 * 自动续跑次数耗尽通知（方案 B 安全阀）：
 * 由闹钟处理在"刚耗尽"的当拍调用一次（decideAutoResume.justExhausted），后续拍静默防风暴
 * @param {Object} opts
 * @param {string|null} [opts.sessionId] 会话 id
 * @param {number} [opts.count] 已尝试次数（展示用）
 */
export async function notifyAutoResumeExhausted({ sessionId = null, count = 3 } = {}) {
  try {
    const key = sessionId || 'global';
    _create(ID_PREFIX + 'auto-resume-exhausted|' + key, {
      type: 'basic',
      iconUrl: _iconUrl(),
      title: t('notify.autoResumeExhaustedTitle'),
      message: t('notify.autoResumeExhaustedMsg', { count }),
      // 需人工介入：保留在通知中心直到手动关闭
      requireInteraction: true,
    });
  } catch (err) {
    logger.debug('[Notifier] notify auto-resume exhausted failed:', err?.message || err);
  }
}
