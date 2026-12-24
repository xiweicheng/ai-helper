// input-completion.js - 输入框内联补全（记忆匹配）
//
// 数据源只有本地两份「记忆」：输入历史（state.inputHistory，最新在后）与提示词库
// （state.customPrompts[].content）。不做语义检索、不发网络请求：每次按键都是纯字符串
// 前缀匹配，避免为一个灰字建议把输入变成异步等待。
//
// 交互约定：
// - 仅当光标停在文本末尾、当前行（最后一个换行之后）≥2 个字符、且不是 / @ $ 触发符时匹配；
// - 命中后把剩余部分以灰字叠在 textarea 下方同版式的镜像层里，输入内容不被改动；
// - Tab 才真正写入（确认完整填入）。Esc 不参与：它仍然是「清空输入框」，
//   灰字建议随输入一起消失（曾把 Esc 改成「先收建议」造成要按两次才清空）。
//
// 为什么用镜像层而不是直接改 textarea：textarea 无法把一部分文字染成灰色，
// 只能在其下层铺一层同字体/同内边距的文本图层 —— 已输入部分透明、补全后缀灰色。

export const MIN_INPUT_CHARS = 2;
// 历史里常是整段消息：过长的后缀既读不完也塞不进输入区，直接不参与补全
export const MAX_SUFFIX_CHARS = 300;

/**
 * 汇总可补全的候选文本，按「最近的输入历史 → 提示词库」排序并去重。
 * @param {{history?: string[], prompts?: Array<{content?: string}>}} param0
 * @returns {string[]}
 */
export function collectCompletionCandidates({ history = [], prompts = [] } = {}) {
  const out = [];
  const seen = new Set();
  const push = (text) => {
    const s = String(text ?? '').trim();
    if (!s || seen.has(s)) return;
    seen.add(s);
    out.push(s);
  };
  // 输入历史最新的在数组末尾：倒序取，最近说过的那句优先被补全
  for (let i = history.length - 1; i >= 0; i--) push(history[i]);
  for (const prompt of prompts || []) push(prompt?.content);
  return out;
}

/**
 * 在当前输入里找出一条可内联补全的候选。
 * @param {{value?: string, caret?: number, candidates?: string[], minChars?: number}} param0
 * @returns {{value: string, suffix: string} | null} suffix 为需要追加到输入末尾的灰字部分
 */
export function findInlineCompletion({ value = '', caret, candidates = [], minChars = MIN_INPUT_CHARS } = {}) {
  const text = String(value ?? '');
  const pos = Number.isInteger(caret) && caret >= 0 && caret <= text.length ? caret : text.length;
  // 只在光标位于末尾时补全：中途补全需要改写已输入内容之外的文本，语义不清晰
  if (!text || pos !== text.length) return null;

  const line = text.slice(text.lastIndexOf('\n') + 1);
  const needle = line.trim().toLowerCase();
  if (needle.length < minChars) return null;
  // / @ $ 正在筛选候选，让位给对应的选择器，避免两套候选同时出现
  if (needle.startsWith('/') || needle.startsWith('@') || needle.startsWith('$')) return null;

  // 行尾空格已经敲进输入框了：候选中同位置的空白不再重复追加，否则 Tab 后会多出一个空格
  const trailingSpaces = line.length - line.trimEnd().length;

  for (const raw of candidates || []) {
    const candidate = String(raw ?? '').trim();
    if (!candidate) continue;
    const lower = candidate.toLowerCase();
    if (!lower.startsWith(needle) || lower.length === needle.length) continue;
    let suffix = candidate.slice(needle.length);
    let skipped = 0;
    while (skipped < trailingSpaces && skipped < suffix.length && /\s/.test(suffix[skipped])) skipped++;
    suffix = suffix.slice(skipped);
    if (!suffix || suffix.length > MAX_SUFFIX_CHARS) continue;
    return { value: candidate, suffix };
  }
  return null;
}

// 与 textarea 对齐时需要复制的排版属性：字号/行高/内边距/边框任何一项不同，
// 灰字就会和已输入文字错位；渲染时现取计算样式，主题与语言切换后依然对齐
const GHOST_STYLE_PROPS = [
  'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant', 'lineHeight',
  'letterSpacing', 'textIndent', 'textTransform', 'tabSize',
  'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
  'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'boxSizing',
];

/**
 * 给输入框挂上内联补全能力。
 * @param {{
 *   input: HTMLTextAreaElement,
 *   getCandidates?: () => string[],
 *   isBlocked?: () => boolean,
 * }} options
 * @returns {{accept: () => boolean, hide: () => void, refresh: () => void, destroy: () => void}}
 */
export function initInputCompletion({ input, getCandidates, isBlocked } = {}) {
  if (!input || typeof document === 'undefined') {
    return { accept: () => false, hide: () => {}, refresh: () => {}, destroy: () => {} };
  }

  const ghost = document.createElement('div');
  ghost.className = 'input-ghost';
  ghost.setAttribute('aria-hidden', 'true');
  ghost.style.display = 'none';
  const typedEl = document.createElement('span');
  typedEl.className = 'input-ghost-typed';
  const suffixEl = document.createElement('span');
  suffixEl.className = 'input-ghost-suffix';
  ghost.append(typedEl, suffixEl);
  (input.parentElement || input.parentNode).insertBefore(ghost, input);

  let frame = 0;

  function syncGeometry() {
    const cs = getComputedStyle(input);
    for (const prop of GHOST_STYLE_PROPS) ghost.style[prop] = cs[prop];
    ghost.style.left = `${input.offsetLeft}px`;
    ghost.style.top = `${input.offsetTop}px`;
    ghost.style.width = `${input.clientWidth}px`;
    ghost.style.height = `${input.clientHeight}px`;
    ghost.scrollTop = input.scrollTop;
  }

  function hide() {
    if (frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
    if (ghost.style.display === 'none') return;
    ghost.style.display = 'none';
    typedEl.textContent = '';
    suffixEl.textContent = '';
  }

  function compute() {
    if (document.activeElement !== input) return null;
    if (typeof isBlocked === 'function' && isBlocked()) return null;
    const value = input.value || '';
    if (!value) return null;
    return findInlineCompletion({
      value,
      caret: input.selectionStart,
      candidates: typeof getCandidates === 'function' ? getCandidates() : [],
    });
  }

  function render() {
    frame = 0;
    const hit = compute();
    if (!hit) {
      hide();
      return;
    }
    syncGeometry();
    typedEl.textContent = input.value;
    suffixEl.textContent = hit.suffix;
    ghost.style.display = 'block';
  }

  function refresh() {
    if (frame) cancelAnimationFrame(frame);
    // 高度自适应（adjustInputHeight）在 input 事件里改 textarea 高度，
    // 下一帧再画才能拿到改完之后的高度
    frame = requestAnimationFrame(render);
  }

  /** Tab：确认完整填入。无建议时返回 false，交还给浏览器原生的焦点切换 */
  function accept() {
    const hit = compute();
    if (!hit) return false;
    hide();
    const next = `${input.value}${hit.suffix}`;
    input.value = next;
    input.setSelectionRange(next.length, next.length);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  function onKeyUp(e) {
    if (e.isComposing) return;
    refresh();
  }

  function onScroll() {
    if (ghost.style.display === 'none') return;
    ghost.scrollTop = input.scrollTop;
  }

  input.addEventListener('input', refresh);
  input.addEventListener('keyup', onKeyUp);
  input.addEventListener('click', refresh);
  input.addEventListener('select', refresh);
  input.addEventListener('scroll', onScroll);
  // 输入框高度是 0.25s 过渡出来的：过渡结束再对齐一次，灰字层不会停在中间高度
  input.addEventListener('transitionend', refresh);
  input.addEventListener('blur', hide);
  input.addEventListener('compositionstart', hide);
  input.addEventListener('compositionend', refresh);
  window.addEventListener('resize', refresh);

  return {
    accept,
    hide,
    refresh,
    destroy() {
      hide();
      input.removeEventListener('input', refresh);
      input.removeEventListener('keyup', onKeyUp);
      input.removeEventListener('click', refresh);
      input.removeEventListener('select', refresh);
      input.removeEventListener('scroll', onScroll);
      input.removeEventListener('transitionend', refresh);
      input.removeEventListener('blur', hide);
      input.removeEventListener('compositionstart', hide);
      input.removeEventListener('compositionend', refresh);
      window.removeEventListener('resize', refresh);
      ghost.remove();
    },
  };
}
