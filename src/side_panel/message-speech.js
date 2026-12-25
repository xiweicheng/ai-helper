// side_panel/message-speech.js - AI 回复语音朗读（浏览器原生 Web Speech API）
//
// 播报文本从已渲染的 .markdown-body 读取，而非再用正则啃 Markdown 源码：
// - 代码块 / 表格 / 图表 / 图片不静默跳过，而是插入一句口播提示，避免用户
//   听到的内容与屏幕看到的内容对不上却不知道差异来源；
// - 正文过短、或被代码/表格完全淹没的回答不显示朗读按钮；
// - 长文本按句切片后逐段 speak，规避 Chrome 单次朗读过长被截断的问题；
// - 同一时刻只播一条；再点当前按钮暂停，暂停后再点从暂停位置继续。

import { t, registerTranslations } from '../shared/i18n.js';

registerTranslations('zh', {
  speech: {
    label: '朗读',
    title: '语音朗读回答',
    pauseTitle: '暂停朗读',
    resumeTitle: '继续朗读',
  },
});

registerTranslations('en', {
  speech: {
    label: 'Read aloud',
    title: 'Read answer aloud',
    pauseTitle: 'Pause reading',
    resumeTitle: 'Resume reading',
  },
});

/** 有效正文（去空白字符）低于该长度不显示朗读按钮（纯代码/只有“代码如下”一类短句不显示） */
export const MIN_PROSE_CHARS = 10;
const MAX_CHUNK_LEN = 120;

const OMISSION_LABELS = {
  zh: {
    code: '（此处省略一段代码）',
    table: '（此处省略一个表格）',
    chart: '（此处省略一个图表）',
    image: '（此处有一张图片）',
  },
  en: {
    code: '(code block omitted)',
    table: '(table omitted)',
    chart: '(diagram omitted)',
    image: '(image omitted)',
  },
};

const BLOCK_TAGS = new Set([
  'P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'LI', 'UL', 'OL', 'BLOCKQUOTE', 'SECTION', 'ARTICLE',
  'HR', 'DL', 'DT', 'DD', 'FIGURE', 'FIGCAPTION', 'DETAILS', 'SUMMARY',
]);
const SKIP_TAGS = new Set([
  'SCRIPT', 'STYLE', 'BUTTON', 'SVG', 'NOSCRIPT', 'TEMPLATE',
  'INPUT', 'TEXTAREA', 'SELECT', 'HR',
]);

const EMPTY_SPEECH = Object.freeze({ script: '', proseChars: 0, omittedChars: 0, omissionCount: 0, lang: 'zh' });

function isUrlLike(text) {
  return /^(?:https?:\/\/|www\.)\S+$/i.test(text);
}

function normalizeSpeechText(raw) {
  return String(raw || '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    // 裸 URL 念出来没有意义，直接去掉（Markdown 链接只保留可见文字，已在上游处理）
    .replace(/https?:\/\/[^\s，。；、）)】\]]+/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 按 DOM 顺序收集文本与省略占位，跳过不可播内容
 * @returns {Array<{type:'text',text:string}|{type:'break'}|{type:'omission',kind:string,rawLen:number}>}
 */
function walkSpeech(node, tokens) {
  const children = node.childNodes || [];
  for (const child of children) {
    if (child.nodeType === 3) {
      tokens.push({ type: 'text', text: child.nodeValue || '' });
      continue;
    }
    if (child.nodeType !== 1) continue;
    if (child.hasAttribute && child.hasAttribute('hidden')) continue;
    const tag = (child.tagName || '').toUpperCase();
    const cls = child.classList;
    if (cls?.contains('code-block-container') || tag === 'PRE') {
      tokens.push({ type: 'omission', kind: 'code', rawLen: (child.textContent || '').length });
      continue;
    }
    if (cls?.contains('table-container-wrapper') || tag === 'TABLE') {
      tokens.push({ type: 'omission', kind: 'table', rawLen: (child.textContent || '').length });
      continue;
    }
    if (cls?.contains('mermaid')) {
      tokens.push({ type: 'omission', kind: 'chart', rawLen: (child.textContent || '').length });
      continue;
    }
    if (tag === 'IMG') {
      tokens.push({ type: 'omission', kind: 'image', rawLen: 0 });
      continue;
    }
    if (SKIP_TAGS.has(tag)) continue;
    // 链接只播可见文字；可见文字本身就是 URL 时跳过
    if (tag === 'A') {
      const label = (child.textContent || '').trim();
      tokens.push({ type: 'text', text: isUrlLike(label) ? '' : label });
      continue;
    }
    if (tag === 'BR') {
      tokens.push({ type: 'break' });
      continue;
    }
    const isBlock = BLOCK_TAGS.has(tag);
    if (isBlock) tokens.push({ type: 'break' });
    walkSpeech(child, tokens);
    if (isBlock) tokens.push({ type: 'break' });
  }
}

/**
 * 把已渲染的 Markdown 正文节点转换为播报脚本
 * @param {HTMLElement} rootEl - .markdown-body 节点
 */
export function buildSpeechScript(rootEl) {
  if (!rootEl) return { ...EMPTY_SPEECH };
  const tokens = [];
  walkSpeech(rootEl, tokens);

  // 同一块级元素内按行聚合；块边界 flush，避免列表项/段落粘成一句
  const entries = [];
  let line = '';
  let omittedChars = 0;
  const flushLine = () => {
    const norm = normalizeSpeechText(line);
    line = '';
    if (norm) entries.push({ type: 'text', text: norm });
  };
  for (const tk of tokens) {
    if (tk.type === 'text') {
      line += tk.text;
    } else if (tk.type === 'break') {
      flushLine();
    } else if (tk.type === 'omission') {
      flushLine();
      omittedChars += tk.rawLen || 0;
      entries.push({ type: 'omission', kind: tk.kind });
    }
  }
  flushLine();

  const proseText = entries.filter(e => e.type === 'text').map(e => e.text).join(' ');
  const proseChars = proseText.replace(/\s+/g, '').length;
  const lang = /[\u3400-\u9fff]/.test(proseText) ? 'zh' : 'en';
  const labels = OMISSION_LABELS[lang];

  const lines = [];
  let omissionCount = 0;
  for (const entry of entries) {
    if (entry.type === 'text') {
      lines.push(entry.text);
    } else {
      const cue = labels[entry.kind];
      if (!cue) continue;
      omissionCount += 1;
      // 连续同类块只提示一次，避免「省略代码、省略代码」连着念
      if (lines[lines.length - 1] !== cue) lines.push(cue);
    }
  }

  return {
    script: lines.join('\n'),
    proseChars,
    omittedChars,
    omissionCount,
    lang,
  };
}

/** 有可读正文才值得朗读；代码/表格已在脚本里以提示语说明省略，不再按占比设门槛 */
export function isWorthSpeaking(info) {
  if (!info || !info.script) return false;
  return info.proseChars >= MIN_PROSE_CHARS;
}

/**
 * 从消息节点提取播报脚本：优先最终回答，其次流式正文，最后整条消息
 */
export function extractSpeechFromMessage(messageEl) {
  if (!messageEl) return { ...EMPTY_SPEECH };
  const root = messageEl.querySelector('.final-answer .markdown-body')
    || messageEl.querySelector('.message-content .markdown-body')
    || messageEl.querySelector('.markdown-body');
  return buildSpeechScript(root);
}

/**
 * 按行、句切片，单条不超过 maxLen，规避长文本被浏览器截断
 */
export function splitSpeechChunks(script, maxLen = MAX_CHUNK_LEN) {
  const chunks = [];
  const lines = String(script || '').split('\n').map(l => l.trim()).filter(Boolean);
  for (const line of lines) {
    const pieces = line.match(/[^。！？!?；;]+[。！？!?；;]*/g) || [line];
    let buf = '';
    const push = () => {
      if (buf.trim()) chunks.push(buf.trim());
      buf = '';
    };
    for (const raw of pieces) {
      const hadLeadingSpace = /^\s/.test(raw);
      const piece = raw.trim();
      if (!piece) continue;
      if (piece.length > maxLen) {
        push();
        let rest = piece;
        while (rest.length > maxLen) {
          let cut = rest.lastIndexOf(' ', maxLen);
          if (cut < maxLen * 0.5) cut = maxLen;
          const seg = rest.slice(0, cut).trim();
          if (seg) chunks.push(seg);
          rest = rest.slice(cut);
        }
        buf = rest.trim();
        continue;
      }
      if (buf && buf.length + piece.length + (hadLeadingSpace ? 1 : 0) > maxLen) push();
      if (buf && hadLeadingSpace) buf += ' ';
      buf += piece;
    }
    push();
  }
  return chunks.filter(Boolean);
}

export function isSpeechSupported() {
  return typeof globalThis !== 'undefined'
    && !!globalThis.speechSynthesis
    && typeof globalThis.SpeechSynthesisUtterance !== 'undefined';
}

function pickVoice(synth, lang) {
  let voices = [];
  try {
    voices = typeof synth.getVoices === 'function' ? synth.getVoices() || [] : [];
  } catch {
    voices = [];
  }
  const prefix = String(lang || '').slice(0, 2).toLowerCase();
  return voices.find(v => v.lang === lang)
    || voices.find(v => String(v.lang || '').toLowerCase().startsWith(prefix))
    || null;
}

let activeSession = null;

function applyButtonState(btn, state) {
  if (!btn) return;
  const active = state === 'playing' || state === 'paused';
  btn.classList.toggle('speaking', active);
  btn.classList.toggle('paused', state === 'paused');
  const label = state === 'playing'
    ? t('speech.pauseTitle')
    : state === 'paused'
      ? t('speech.resumeTitle')
      : t('speech.title');
  btn.title = label;
  btn.setAttribute('aria-label', label);
  btn.setAttribute('aria-pressed', active ? 'true' : 'false');
}

function currentStateFor(messageEl) {
  return activeSession && activeSession.messageEl === messageEl ? activeSession.state : 'idle';
}

/** 同步同一消息的所有朗读按钮（底部工具条 + 全屏头栏）状态与图标 */
function syncSessionButtons(session, state) {
  if (!session) return;
  const buttons = new Set();
  if (session.btn) buttons.add(session.btn);
  const host = session.messageEl;
  if (host && typeof host.querySelectorAll === 'function') {
    host.querySelectorAll('.speech-btn').forEach(b => buttons.add(b));
  }
  if (typeof document !== 'undefined') {
    document.querySelectorAll('.speech-btn').forEach(b => {
      if (b._speechMessageEl === host) buttons.add(b);
    });
  }
  buttons.forEach(b => applyButtonState(b, state));
}

function finishSession(session) {
  if (activeSession === session) activeSession = null;
  syncSessionButtons(session, 'idle');
}

/** 当前是否正在朗读指定消息 */
export function isSpeakingMessage(messageEl) {
  return !!activeSession && activeSession.messageEl === messageEl;
}

/** 停止当前朗读（切换消息、消息被移除时） */
export function stopSpeech() {
  if (!activeSession) return;
  const prev = activeSession;
  activeSession = null;
  try {
    globalThis.speechSynthesis?.cancel?.();
  } catch { /* 忽略 */ }
  syncSessionButtons(prev, 'idle');
}

/**
 * 仅当当前朗读属于 rootEl 子树时才停止。
 * 主会话切会话只清自己的消息；自定义问答窗口各自独立，互不干扰。
 * @param {HTMLElement|null} rootEl
 */
export function stopSpeechWithin(rootEl) {
  if (!activeSession || !rootEl) return;
  if (typeof rootEl.contains === 'function' && rootEl.contains(activeSession.messageEl)) {
    stopSpeech();
  }
}

function speakCurrent(session) {
  if (activeSession !== session) return;
  if (session.state !== 'playing') return;
  if (!session.messageEl.isConnected) {
    activeSession = null;
    try { globalThis.speechSynthesis?.cancel?.(); } catch { /* 忽略 */ }
    syncSessionButtons(session, 'idle');
    return;
  }
  if (session.index >= session.chunks.length) {
    finishSession(session);
    return;
  }
  const chunk = session.chunks[session.index];
  const text = chunk.slice(session.offset);
  if (!text.trim()) {
    session.index += 1;
    session.offset = 0;
    speakCurrent(session);
    return;
  }
  const baseOffset = session.offset;
  // 以边界事件记录当前分片已读到的位置，暂停后从这里继续
  session.boundaryOffset = baseOffset;
  const UtterCtor = globalThis.SpeechSynthesisUtterance;
  const utter = new UtterCtor(text);
  utter.lang = session.lang;
  const voice = pickVoice(globalThis.speechSynthesis, session.lang);
  if (voice) utter.voice = voice;
  utter.onboundary = (evt) => {
    if (activeSession !== session || session.utter !== utter) return;
    if (typeof evt?.charIndex === 'number' && evt.charIndex >= 0) {
      session.boundaryOffset = Math.min(chunk.length, baseOffset + evt.charIndex);
    }
  };
  utter.onend = () => {
    if (activeSession !== session || session.utter !== utter) return;
    session.index += 1;
    session.offset = 0;
    session.boundaryOffset = 0;
    session.utter = null;
    speakCurrent(session);
  };
  utter.onerror = () => {
    if (activeSession !== session || session.utter !== utter) return;
    // 内部取消（停止/暂停/消息移除）都会先清空 activeSession 或 session.utter，
    // 能命中这里说明是外部中断，直接结束会话避免按钮停留在播放/暂停态
    finishSession(session);
  };
  session.utter = utter;
  try {
    globalThis.speechSynthesis.speak(utter);
  } catch {
    finishSession(session);
  }
}

/**
 * 暂停朗读：不依赖 speechSynthesis.pause()（Chrome 各平台行为不一致且可能触发 onend），
 * 改为记录当前分片已读位置后 cancel，恢复时从该位置继续。
 */
function pauseSpeech(session) {
  if (!session || session.state !== 'playing') return;
  const chunk = session.chunks[session.index] || '';
  const boundary = typeof session.boundaryOffset === 'number' ? session.boundaryOffset : session.offset;
  session.offset = Math.min(chunk.length, Math.max(session.offset, boundary));
  session.state = 'paused';
  // 先置空 utter，cancel 触发的 onend/onerror 不会推进分片
  session.utter = null;
  try { globalThis.speechSynthesis?.cancel?.(); } catch { /* 忽略 */ }
  syncSessionButtons(session, 'paused');
}

/** 从暂停位置继续朗读 */
function resumeSpeech(session) {
  if (!session || session.state !== 'paused') return;
  session.state = 'playing';
  syncSessionButtons(session, 'playing');
  speakCurrent(session);
}

/** 从消息节点重新提取脚本并开始朗读 */
export function startSpeech(messageEl, btn) {
  if (!isSpeechSupported()) return false;
  const info = extractSpeechFromMessage(messageEl);
  const chunks = splitSpeechChunks(info.script);
  if (!chunks.length) return false;
  stopSpeech();
  const session = {
    messageEl,
    btn,
    chunks,
    index: 0,
    offset: 0,
    boundaryOffset: 0,
    state: 'playing',
    lang: info.lang === 'en' ? 'en-US' : 'zh-CN',
    utter: null,
  };
  activeSession = session;
  syncSessionButtons(session, 'playing');
  speakCurrent(session);
  return true;
}

/** 点击朗读按钮：空闲则开始，播放中暂停，暂停中从暂停处继续 */
export function toggleSpeech(messageEl, btn) {
  if (!isSpeechSupported()) return;
  if (activeSession && activeSession.messageEl === messageEl) {
    // 以最近一次点击的按钮作为主按钮（退出全屏后头栏按钮会被移除）
    if (btn) activeSession.btn = btn;
    if (activeSession.state === 'playing') pauseSpeech(activeSession);
    else resumeSpeech(activeSession);
    return;
  }
  startSpeech(messageEl, btn);
}

const SPEECH_ICONS = [
  // 空闲：喇叭
  '<svg class="speech-icon speech-icon-idle" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">',
  '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/>',
  '<path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>',
  '<path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
  '</svg>',
  // 播放中：播报（向两侧扩散的声波）
  '<svg class="speech-icon speech-icon-broadcast" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">',
  '<circle cx="12" cy="12" r="2" fill="currentColor" stroke="none"/>',
  '<path d="M7.5 7.5a6.36 6.36 0 0 0 0 9"/>',
  '<path d="M4.5 4.5a10.6 10.6 0 0 0 0 15"/>',
  '<path d="M16.5 7.5a6.36 6.36 0 0 1 0 9"/>',
  '<path d="M19.5 4.5a10.6 10.6 0 0 1 0 15"/>',
  '</svg>',
  // 暂停中：继续朗读
  '<svg class="speech-icon speech-icon-resume" viewBox="0 0 24 24" fill="currentColor">',
  '<polygon points="6 4 20 12 6 20 6 4"/>',
  '</svg>',
].join('');

/** 为朗读按钮绑定消息与点击事件，并按当前会话状态刷新显示（可重复调用） */
function bindSpeakButton(btn, messageEl) {
  btn._speechMessageEl = messageEl;
  if (btn._speechClickHandler) {
    btn.removeEventListener('click', btn._speechClickHandler);
  }
  const handler = (e) => {
    e.stopPropagation();
    toggleSpeech(messageEl, btn);
  };
  btn._speechClickHandler = handler;
  btn.addEventListener('click', handler);
  applyButtonState(btn, currentStateFor(messageEl));
}

/**
 * 复用从缓存/历史 HTML 恢复的朗读按钮：不重新抽取播报脚本，只重绑事件并同步状态。
 * 浏览器不支持时返回 null（调用方应移除旧按钮）。
 */
export function resetSpeakButton(btn, messageEl) {
  if (!btn || !messageEl || !isSpeechSupported()) return null;
  bindSpeakButton(btn, messageEl);
  return btn;
}

/**
 * 创建朗读按钮；浏览器不支持或回答不值得朗读时返回 null
 * @param {HTMLElement} messageEl
 * @param {string} [extraClass] - 追加样式类（如全屏头栏按钮样式）
 * @param {{iconOnly?: boolean}} [options] - iconOnly：只渲染图标（自定义问答浮层的操作条）
 * @returns {HTMLButtonElement|null}
 */
export function createSpeakButton(messageEl, extraClass = '', options = {}) {
  if (!isSpeechSupported()) return null;
  if (!isWorthSpeaking(extractSpeechFromMessage(messageEl))) return null;
  const btn = document.createElement('button');
  btn.className = extraClass ? `speech-btn ${extraClass}` : 'speech-btn';
  btn.type = 'button';
  btn.innerHTML = options.iconOnly ? SPEECH_ICONS : `${SPEECH_ICONS}<span>${t('speech.label')}</span>`;
  // 若该消息正在朗读/暂停，新建的按钮（如全屏头栏）直接反映当前状态
  bindSpeakButton(btn, messageEl);
  return btn;
}
