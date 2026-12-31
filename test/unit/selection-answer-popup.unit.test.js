// @vitest-environment jsdom
// test/unit/selection-answer-popup.unit.test.js
// 划词浮层解答的纯函数契约测试：
//   1) extractSelectionContext：以选中片段所在消息为上下文；预算内取整条、超预算截断且保证选中片段落在窗口内；无消息祖先返回空。
//   2) buildPopupMessages：system + user 两条，user 含 [上下文]/[选中内容]/[用户问题] 三段契约，截断时标注。
//   3) 转入对话的全屏接线（源码守卫）：写入对话流前必须先退出全屏，否则新消息在覆盖层之下。
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  extractSelectionContext,
  buildPopupMessages,
  buildPopupFileContent,
  selectPopupHistoryForBudget,
  normalizePopupTokenUsage,
} from '../../src/side_panel/selection-answer-popup.js';

const modSrc = readFileSync(resolve(process.cwd(), 'src/side_panel/selection-answer-popup.js'), 'utf8');
const bgSrc = readFileSync(resolve(process.cwd(), 'src/background/index.js'), 'utf8');
const cssSrc = readFileSync(resolve(process.cwd(), 'src/side_panel/styles.css'), 'utf8');
const htmlSrc = readFileSync(resolve(process.cwd(), 'side_panel.html'), 'utf8');
const previewSrc = readFileSync(resolve(process.cwd(), 'src/side_panel/image-preview.js'), 'utf8');
const reactSrc = readFileSync(resolve(process.cwd(), 'src/background/react-loop.js'), 'utf8');
const copySrc = readFileSync(resolve(process.cwd(), 'src/side_panel/chat-copy.js'), 'utf8');
const panelIndexSrc = readFileSync(resolve(process.cwd(), 'src/side_panel/index.js'), 'utf8');

// 取函数体：按花括号配对截取（浮层函数已收进实例工厂，缩进不再从 0 列开始，
// 旧的「找到 \n}\n 就截止」会一路截到下一个顶层函数，导致断言误判）
function fnBody(src, name) {
  const start = src.indexOf(name);
  if (start < 0) return '';
  // 跳过形参列表（默认值里的 {} 不能被当成函数体起始），再定位函数体左花括号
  let paren = 0;
  let opened = false;
  let i = start;
  for (; i < src.length; i++) {
    const ch = src[i];
    if (ch === '(') { paren++; opened = true; }
    else if (ch === ')') { paren--; if (opened && paren === 0) { i++; break; } }
  }
  const open = src.indexOf('{', i);
  if (open < 0) return '';
  let depth = 0;
  let quote = '';
  for (let j = open; j < src.length; j++) {
    const ch = src[j];
    if (quote) {
      if (ch === '\\') { j++; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === '\'' || ch === '`') { quote = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(start, j + 1);
    }
  }
  return src.slice(start);
}

function makeRangeWithMessage(messageText, selectedText) {
  const msg = document.createElement('div');
  msg.className = 'message assistant';
  msg.textContent = messageText;
  document.body.appendChild(msg);

  const textNode = msg.firstChild;
  const selStart = messageText.indexOf(selectedText);
  const range = document.createRange();
  range.setStart(textNode, selStart);
  range.setEnd(textNode, selStart + selectedText.length);
  return range;
}

describe('extractSelectionContext', () => {
  it('null range → 空上下文、未截断', () => {
    expect(extractSelectionContext(null, 'x')).toEqual({ context: '', truncated: false });
  });

  it('选中节点无 .message 祖先 → 空上下文（降级只发选中片段）', () => {
    const orphan = document.createElement('span');
    orphan.textContent = '游离文本';
    document.body.appendChild(orphan);
    const range = document.createRange();
    range.selectNodeContents(orphan);
    const r = extractSelectionContext(range, '游离文本');
    expect(r.context).toBe('');
    expect(r.truncated).toBe(false);
  });

  it('短消息（预算内）→ 返回整条消息文本、未截断', () => {
    const message = '这是一段简短的回答，其中包含术语熵减。';
    const range = makeRangeWithMessage(message, '熵减');
    const r = extractSelectionContext(range, '熵减');
    expect(r.truncated).toBe(false);
    expect(r.context).toBe(message);
  });

  it('超长消息（超预算）→ 截断且选中片段仍在窗口内', () => {
    const filler = '人工智能机器学习深度学习神经网络'.repeat(400);
    const tail = '这里出现了罕见术语昆布兰斯。';
    const message = filler + tail;
    const range = makeRangeWithMessage(message, '昆布兰斯');
    const r = extractSelectionContext(range, '昆布兰斯');
    expect(r.truncated).toBe(true);
    // 截断后应显著短于原文，但仍包含选中片段
    expect(r.context.length).toBeLessThan(message.length);
    expect(r.context).toContain('昆布兰斯');
  });

  it('渲染后消息含大量空白（表格/多换行）→ 归一化不撑出整屏空白行', () => {
    // 模拟已渲染 Markdown 表格的 textContent：连续空行 + 行首大段缩进
    const message = '✅ 测试任务已执行完毕，结果如下：\n\n\n\n\n\n项目\n        结果\n\n\n\n\n\n开始时间2026';
    const range = makeRangeWithMessage(message, '结果');
    const r = extractSelectionContext(range, '结果');
    expect(r.truncated).toBe(false);
    // 不应残留 3+ 连续换行或 2+ 连续空格/制表符
    expect(r.context).not.toMatch(/\n{3,}/);
    expect(r.context).not.toMatch(/[ \t]{2,}/);
    // 正文内容仍完整保留
    expect(r.context).toContain('项目');
    expect(r.context).toContain('结果');
    expect(r.context).toContain('开始时间2026');
  });
});

describe('buildPopupMessages', () => {
  it('有上下文 → 三段齐全（上下文 + 选中内容 + 用户问题）', () => {
    const msgs = buildPopupMessages('选中片段', ' surrounding context text ', '解释一下', false);
    expect(msgs).toHaveLength(2);
    expect(msgs[0].role).toBe('system');
    expect(msgs[1].role).toBe('user');
    expect(msgs[1].content).toContain('[上下文]');
    expect(msgs[1].content).toContain('surrounding context text');
    expect(msgs[1].content).toContain('选中片段');
    expect(msgs[1].content).toContain('解释一下');
    expect(msgs[1].content.indexOf('[上下文]')).toBeLessThan(msgs[1].content.indexOf('选中片段'));
  });

  it('上下文截断 → 标注已截断', () => {
    const msgs = buildPopupMessages('sel', 'ctx', 'q', true);
    // 截断标记紧跟 [上下文 之后
    expect(msgs[1].content).toMatch(/\[上下文.*截断/);
  });

  it('无上下文 → 不含 [上下文] 段，只保留选中内容与问题', () => {
    const msgs = buildPopupMessages('sel', '', 'q', false);
    expect(msgs[1].content).not.toContain('[上下文]');
    expect(msgs[1].content).toContain('sel');
    expect(msgs[1].content).toContain('q');
  });
});

describe('剪裁浮层上下文：历史预算 + 历史剥离图片', () => {
  const makePair = (q, a) => [
    { role: 'user', content: q },
    { role: 'assistant', content: a },
  ];

  it('预算充足时保留全部历史轮次（完整问答对）', () => {
    const history = [...makePair('q1', 'a1'), ...makePair('q2', 'a2')];
    const kept = selectPopupHistoryForBudget(history, 100000);
    expect(kept).toHaveLength(4);
    expect(kept.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect(kept[0].content).toBe('q1');
  });

  it('预算不足时从最旧轮次开始丢弃，只保留最近完整轮次', () => {
    const history = [...makePair('q1', 'a1'), ...makePair('q2', 'a2'), ...makePair('q3', 'a3')];
    const oneTurnBudget = 12; // 单轮短问答约 10 token，两轮约 20 token，仅够保留一轮
    const kept = selectPopupHistoryForBudget(history, oneTurnBudget);
    expect(kept).toHaveLength(2);
    expect(kept[0].content).toBe('q3');
    expect(kept[1].content).toBe('a3');
  });

  it('预算 <= 0 或历史为空时返回空数组', () => {
    expect(selectPopupHistoryForBudget([], 100)).toEqual([]);
    expect(selectPopupHistoryForBudget(makePair('q', 'a'), 0)).toEqual([]);
  });

  it('历史轮次中的图片在进入模型前被剥离，仅保留文本', () => {
    const history = [
      {
        role: 'user',
        content: [
          { type: 'text', text: '看图回答\n\n已附带 1 张图片' },
          { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA', width: 1024, height: 1024 } },
        ],
      },
      { role: 'assistant', content: '看到了' },
    ];
    const kept = selectPopupHistoryForBudget(history, 100000);
    expect(kept).toHaveLength(2);
    expect(typeof kept[0].content).toBe('string');
    expect(kept[0].content).toContain('看图回答');
    expect(kept[0].content).not.toContain('image_url');
  });
});

describe('剪裁浮层上下文：当前轮文件总长度上限', () => {
  it('多文件总长度超上限时截断后续文件并标注省略', () => {
    const files = [
      { name: 'a.txt', text: 'a'.repeat(40000), status: 'done' },
      { name: 'b.txt', text: 'b'.repeat(40000), status: 'done' },
    ];
    const content = buildPopupFileContent(files);
    expect(content).toContain('a.txt');
    expect(content).toContain('b.txt');
    expect(content).toContain('其余文件内容因总长度限制已省略');
    // 总正文长度应接近 60000（加上标记/头信息），远小于原始 80000
    expect(content.length).toBeLessThan(65000);
  });

  it('单文件未超单文件上限且总长度未超上限时不截断', () => {
    const files = [{ name: 'a.txt', text: 'hello world', status: 'done' }];
    const content = buildPopupFileContent(files);
    expect(content).toContain('hello world');
    expect(content).not.toContain('其余文件内容因总长度限制已省略');
  });
});

describe('单轮 Token 消耗展示', () => {
  it('归一化 API 原始 usage（snake_case）', () => {
    expect(normalizePopupTokenUsage({ prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 }))
      .toEqual({ promptTokens: 120, completionTokens: 30, totalTokens: 150 });
  });

  it('兼容汇总对象（camelCase），缺 total 时用输入+输出兜底', () => {
    expect(normalizePopupTokenUsage({ promptTokens: 80, completionTokens: 20 }))
      .toEqual({ promptTokens: 80, completionTokens: 20, totalTokens: 100 });
  });

  it('无 usage 或全 0 时返回 null（不展示标签）', () => {
    expect(normalizePopupTokenUsage(null)).toBeNull();
    expect(normalizePopupTokenUsage({})).toBeNull();
    expect(normalizePopupTokenUsage({ prompt_tokens: 0, completion_tokens: 0 })).toBeNull();
  });

  it('浮层操作条产出 token 标签，DONE 时按 message.usage 渲染', () => {
    const actionsBody = fnBody(modSrc, 'function createTurnActions');
    expect(actionsBody).toContain('token-usage-tag sap-turn-token');
    expect(actionsBody).toContain('showTokenPopup(turnData.tokenUsage, tokenTag,');
    expect(actionsBody).toContain('providerProfileId: turnData.providerProfileId || \'\'');
    expect(actionsBody).toContain('model: turnData.modelName || \'\'');
    // Token 标签与文件产物按钮固定在工具条右侧：右侧操作区整体 margin-left:auto，文件产物按钮位于 Token 右侧
    const rightCssAt = cssSrc.indexOf('.selection-answer-popup .sap-turn-actions-right {');
    expect(rightCssAt).toBeGreaterThan(-1);
    expect(cssSrc.slice(rightCssAt, rightCssAt + 240)).toContain('margin-left: auto;');
    const artifactsBody = fnBody(modSrc, 'function ensureTurnArtifactsButton');
    expect(artifactsBody).toContain('rightGroup.appendChild(btn)');
    const doneIdx = modSrc.indexOf("message.type === 'SIDEPANEL_POPUP_STREAM_DONE'");
    expect(doneIdx).toBeGreaterThan(-1);
    expect(modSrc.slice(doneIdx, doneIdx + 900)).toContain('renderTurnTokenUsage(currentTurnData, message.usage)');
  });

  it('后台在浮层 DONE 中回传 usage（轻量/带工具/降级三条路径）', () => {
    const askStart = bgSrc.indexOf("message.type === 'SIDEPANEL_POPUP_ASK'");
    const askEnd = bgSrc.indexOf("message.type === 'SIDEPANEL_POPUP_TOOL_ASK'");
    const askBody = bgSrc.slice(askStart, askEnd);
    expect(askBody).toContain('usage: result.usage || null');
    const toolBody = bgSrc.slice(askEnd, askEnd + 5000);
    expect(toolBody).toContain('summarizeExecutionLogTokenUsage(result?.executionLog)');
    expect(toolBody).toContain('sendDone(content, result.usage || null, result.reasoningContent || null)');
    expect(toolBody).toContain('usage = null');
  });
});

describe('转入对话：全屏阅读下先退出全屏（接线守卫）', () => {
  const transferBody = fnBody(modSrc, 'function handleTransferToChat');

  it('模块静态引入全屏开关与退出（message-fullscreen 只依 logger/i18n，不成环）', () => {
    expect(modSrc).toContain("import { isFullscreenActive, closeMessageFullscreen } from './message-fullscreen.js';");
  });

  it('退出全屏在结果早退之后、写入对话流之前', () => {
    expect(transferBody).not.toBe('');
    expect(transferBody).toContain('if (isFullscreenActive()) {');
    expect(transferBody).toContain('if (!answerText || !questionText) return;');
    expect(transferBody.indexOf('if (!answerText || !questionText) return;')).toBeLessThan(transferBody.indexOf('if (isFullscreenActive())'));
    expect(transferBody.indexOf('if (isFullscreenActive())')).toBeLessThan(transferBody.indexOf("import('./chat-manager.js')"));
  });

  it('只在转入真正发生时才退全屏：复制/重新生成/关闭三条路径不引入退出', () => {
    for (const name of ['function handleCopy', 'function closePopup', 'function sendRequest']) {
      const body = fnBody(modSrc, name);
      expect(body, `${name} 不应退全屏`).not.toContain('closeMessageFullscreen');
    }
  });
});

describe('自定义问答：先输入再发送（接线守卫）', () => {
  it('导出自定义问答入口，且打开时不立即发起请求（只准备上下文）', () => {
    expect(modSrc).toContain('export function openSelectionCustomAskPopup');
    const body = fnBody(modSrc, 'function openCustomAsk');
    expect(body).toContain('extractSelectionContext');
    expect(body).not.toContain('chrome.runtime.sendMessage');
    expect(body).toContain('focusInput()');
  });

  it('Enter 发送 / Shift+Enter 换行，并对中文输入法组词回车兜底', () => {
    const body = fnBody(modSrc, 'function initAskInput');
    expect(body).toContain("e.key !== 'Enter' || e.shiftKey");
    expect(body).toContain('composing');
    expect(body).toContain('submitQuestion');
    expect(modSrc).toContain("input.addEventListener('compositionstart'");
    expect(modSrc).toContain("input.addEventListener('compositionend'");
  });

  it('预置提问与自定义提问共用同一条请求链路（buildPopupMessages 取 currentQuestion）', () => {
    const body = fnBody(modSrc, 'async function sendRequest');
    expect(body).toContain('buildPopupMessages(currentSelectedText, currentContextText, currentQuestion, currentTruncated)');
    expect(modSrc).not.toContain('currentPrompt');
  });

  it('自定义问答浮层顶部展示用户选中的原文，并与答案共用单一滚动区域', () => {
    expect(modSrc).toContain('class="sap-selection-text"');
    expect(fnBody(modSrc, 'function openCustomAsk')).toContain('selectionEl.textContent = selectedText');
    expect(modSrc).toContain("selLabel.textContent = t('sidePanel.popupSelectedLabel')");
    expect(cssSrc).toContain('.selection-answer-popup.sap-custom .sap-selection');
    // 选中内容块位于 .sap-body 内，不再单独滚动
    const bodyStart = modSrc.indexOf('<div class="sap-body">');
    const selStart = modSrc.indexOf('<div class="sap-selection">');
    const answerStart = modSrc.indexOf('<div class="sap-answer">');
    expect(bodyStart).toBeGreaterThan(-1);
    expect(selStart).toBeGreaterThan(bodyStart);
    expect(answerStart).toBeGreaterThan(selStart);
    expect(modSrc).toContain("el.querySelector('.sap-answer').innerHTML");
    expect(cssSrc).not.toMatch(/\.sap-selection-text\s*\{[^}]*overflow-y/);
  });

  it('自定义问答浮层保留多轮问答历史流：问题右对齐含附件、操作按钮附着在对应回答下、追问不清空旧轮', () => {
    const showBody = fnBody(modSrc, 'function showPopup');
    expect(showBody).toContain('appendPopupTurn(currentQuestion');
    expect(showBody).not.toContain("el.querySelector('.sap-answer').innerHTML = `<div class=\"sap-loading\"");
    expect(showBody).toContain('const hasPreviousTurns = !!(answer && answer.querySelector(\'.sap-turn\'));');
    expect(showBody).toContain('images: meta.images || []');
    expect(showBody).toContain('files: meta.files || []');
    // 预置指令首次回答也展示用户问题气泡（与自定义问答统一为一问一答形式）
    expect(showBody).toContain('showQuestion: true');
    expect(showBody).not.toContain('showQuestion: isCustomMode || hasPreviousTurns');
    const appendBody = fnBody(modSrc, 'function appendPopupTurn');
    expect(appendBody).toContain("turn.className = 'sap-turn'");
    expect(appendBody).toContain("q.className = 'sap-turn-question'");
    expect(appendBody).toContain("imagesWrap.className = 'sap-turn-images'");
    expect(appendBody).toContain("filesWrap.className = 'sap-turn-files'");
    expect(appendBody).toContain("ans.className = 'sap-turn-answer'");
    expect(appendBody).toContain('createTurnActions(turnData)');
    expect(appendBody).toContain('popupTurns.push(turnData)');
    expect(appendBody).toContain('currentTurnAnswerEl = ans');
    expect(appendBody).toContain('answer.appendChild(turn)');
    const updateBody = fnBody(modSrc, 'function updatePopupContent');
    expect(updateBody).toContain('const target = currentTurnAnswerEl || popupEl?.querySelector(\'.sap-answer\');');
    expect(updateBody).toContain('target.innerHTML = `<div class="sap-content markdown-body">${html}</div>`');
    expect(fnBody(modSrc, 'function resetPopupHistory')).toContain('clearPopupTurns()');
    // 每条回答下方按轮次创建复制/转入对话/重新生成按钮，不再有底部全局操作条
    expect(modSrc).not.toContain('class="sap-actions"');
    expect(modSrc).toContain("actions.className = 'sap-turn-actions'");
    expect(modSrc).toContain('sap-turn-action sap-turn-copy');
    expect(modSrc).toContain('sap-turn-action sap-turn-export');
    expect(modSrc).toContain('sap-turn-action sap-turn-transfer');
    expect(modSrc).toContain('sap-turn-action sap-turn-regen');
    expect(fnBody(modSrc, 'function createTurnActions')).toContain("actions.className = 'sap-turn-actions'");
    const showActionsBody = fnBody(modSrc, 'function showTurnActions');
    expect(showActionsBody).toContain("const regenBtn = turn.actionsEl.querySelector('.sap-turn-regen');");
    expect(showActionsBody).toContain('const hasToolSteps = (turn.toolStepCount || 0) > 0;');
    expect(showActionsBody).toContain("regenBtn.style.display = (isLatest && turn.completed && !hasToolSteps) ? '' : 'none';");
    // 重新生成只允许针对最新一轮：仅移除最后一轮，保留之前的问答流
    const regenBody = fnBody(modSrc, 'function handleRegenerateTurn');
    expect(regenBody).toContain('const index = popupTurns.indexOf(turnData);');
    expect(regenBody).toContain('if (index === -1 || index !== popupTurns.length - 1) return;');
    // 有工具执行记录的轮次隐藏并禁用重新生成，避免工具副作用重复触发
    expect(regenBody).toContain('if ((turnData.toolStepCount || 0) > 0) return;');
    expect(regenBody).toContain('turnData.el?.remove();');
    expect(regenBody).toContain('popupTurns.pop();');
    expect(regenBody).toContain('rebuildPopupHistory();');
    expect(regenBody).toContain('sendRequest({ regenerate: true });');
    expect(regenBody).not.toContain('popupTurns.slice(0, index)');
    const sendBody = fnBody(modSrc, 'function sendRequest');
    expect(sendBody).toContain('{ images: imagesSnapshot, files: filesSnapshot, refs: turnRefs }');
    expect(sendBody).toContain('sidePanel.popupAtAssistantChip');
    expect(sendBody).toContain('sidePanel.popupSkillChip');
    expect(sendBody).toContain('sidePanel.popupMcpChip');
    expect(appendBody).toContain('sap-turn-refs');
    expect(appendBody).toContain('sap-turn-ref');
    expect(sendBody).toContain('currentTurnData.userContent = userContent;');
    expect(modSrc).toContain('rebuildPopupHistory();');
    expect(modSrc).toContain('showTurnActions();');
    // 执行中提示带动态旋转图标（状态条固定在窗口上方，回答区只承载最终结果）
    expect(modSrc).toContain('class="sap-loading-spinner sap-status-spinner"');
    expect(appendBody).toContain("ans.classList.add('is-pending')");
    expect(cssSrc).toContain('.selection-answer-popup .sap-loading-spinner');
    expect(cssSrc).toContain('animation: sapSpin 0.8s linear infinite;');
    expect(cssSrc).toContain('@keyframes sapSpin');
    // 问题气泡右对齐 + 附件缩略图/文件 chips 样式
    const questionCss = cssSrc.slice(cssSrc.indexOf('.selection-answer-popup .sap-turn-question {'), cssSrc.indexOf('.selection-answer-popup .sap-turn-q-text {'));
    expect(questionCss).toContain('align-self: flex-end');
    expect(cssSrc).toContain('.selection-answer-popup .sap-turn-images');
    expect(cssSrc).toContain('.selection-answer-popup .sap-turn-file');
    expect(cssSrc).toContain('.selection-answer-popup .sap-turn-actions');
    expect(cssSrc).toContain('.selection-answer-popup .sap-turn:last-child');
  });

  it('拖拽浮层时始终保留可抓取区域：标题栏不会被整个拖出视口', () => {
    const dragBody = fnBody(modSrc, 'function initDrag');
    // 抓取区常量与上下界必须存在，否则窗口能被拖到点在视口外、再也抓不回来
    expect(dragBody).toContain('POPUP_DRAG_KEEP_X');
    expect(dragBody).toContain('POPUP_DRAG_KEEP_Y');
    expect(dragBody).toContain('const minLeft = keepX - popupWidth');
    expect(dragBody).toContain('const minTop = keepY - headerHeight');
    expect(dragBody).toContain('const maxTop = Math.max(minTop, vh - keepY)');
    // 落点必须经过 clamp 后才写入样式
    expect(dragBody).toContain('const left = Math.min(Math.max(origLeft + dx, minLeft), maxLeft)');
    expect(dragBody).toContain('const top = Math.min(Math.max(origTop + dy, minTop), maxTop)');
  });

  it('语音录音条锚定在输入框上方悬浮遮挡附件区；已发送历史图片预览不显示编辑按钮', () => {
    const moveBody = fnBody(modSrc, 'function moveVoiceBarToPopup');
    expect(moveBody).toContain("popupEl?.querySelector('.sap-input-box')");
    expect(moveBody).toContain('box.insertBefore(bar, box.firstChild)');
    expect(cssSrc).toContain('.selection-answer-popup .sap-input-box > .voice-recorder-bar');
    expect(cssSrc).toContain('.selection-answer-popup .sap-input-box {\n  position: relative;');
    const voiceCss = cssSrc.slice(
      cssSrc.indexOf('.selection-answer-popup .sap-input-box > .voice-recorder-bar'),
      cssSrc.indexOf('}', cssSrc.indexOf('.selection-answer-popup .sap-input-box > .voice-recorder-bar'))
    );
    expect(voiceCss).toContain('position: absolute');
    expect(voiceCss).toContain('bottom: calc(100% + 6px)');
    // 历史已发送图片只读：隐藏编辑按钮并按同一问题气泡分组预览
    expect(previewSrc).toContain("const isHistoryAttachment = sourceElement && sourceElement.closest('.sap-turn-images');");
    expect(previewSrc).toContain('editBtn.style.display = readOnly ? \'none\' : \'\';');
    expect(previewSrc).toContain("else if (sourceElement.closest('.sap-turn-images'))");
    expect(previewSrc).toContain("container.querySelectorAll('.sap-turn-image img')");
  });

  it('自定义问答浮层支持拖拽边缘/四角调整窗口大小，并与全屏、关闭复位兼容', () => {
    expect(modSrc).toContain('class="sap-resize-handle sap-resize-n"');
    expect(modSrc).toContain('class="sap-resize-handle sap-resize-e"');
    expect(modSrc).toContain('class="sap-resize-handle sap-resize-se"');
    expect(fnBody(modSrc, 'function ensurePopupEl')).toContain('initResize();');
    const resizeBody = fnBody(modSrc, 'function initResize');
    expect(resizeBody).toContain("popupEl.classList.add('sap-resized', 'resizing')");
    expect(modSrc).toContain('const POPUP_MIN_WIDTH = 260;');
    expect(modSrc).toContain('const POPUP_MIN_HEIGHT = 180;');
    expect(resizeBody).toContain('const minW = Math.min(POPUP_MIN_WIDTH');
    expect(resizeBody).toContain("dir.includes('e')");
    expect(resizeBody).toContain("dir.includes('w')");
    expect(resizeBody).toContain("dir.includes('s')");
    expect(resizeBody).toContain("dir.includes('n')");
    expect(resizeBody).toContain('if (isPanelFullscreen(popupEl)) return;');
    expect(resizeBody).toContain("document.addEventListener('mouseup', stopResize");
    const closeBody = fnBody(modSrc, 'function closePopup');
    expect(closeBody).toContain("popupEl.classList.remove('show', 'sap-resized', 'resizing', 'sap-minimized')");
    // 窗口是一次性实例：关闭即销毁并摘除 DOM（不再留隐藏节点复用）
    expect(closeBody).toContain('el.remove()');
    expect(closeBody).toContain('unregisterPopupInstance(api)');
    // 样式：缩放热区、内容区随高度撑开、全屏隐藏热区并用 inset 撑满（不保留内联高度）
    expect(cssSrc).toContain('.selection-answer-popup .sap-resize-handle');
    expect(cssSrc).toContain('.selection-answer-popup .sap-resize-se');
    expect(cssSrc).toContain('.selection-answer-popup.sap-resized .sap-body');
    expect(cssSrc).toContain('.selection-answer-popup.panel-fullscreen .sap-resize-handle');
    expect(cssSrc).toContain('.selection-answer-popup.panel-fullscreen {\n  inset: 8px !important;\n  width: auto !important;\n  height: auto !important;');
    expect(cssSrc).toContain('.selection-answer-popup.show {\n  display: flex;\n  flex-direction: column;\n}');
  });

  it('浮层可最小化为右上角状态胶囊：执行中/已完成跟随任务状态，点击即可恢复', () => {
    expect(modSrc).toContain('<button class="sap-min-btn" type="button"></button>');
    expect(modSrc).toContain('<span class="sap-mini-status" aria-hidden="true"></span>');
    const ensureBody = fnBody(modSrc, 'function ensurePopupEl');
    expect(ensureBody).toContain("popupEl.querySelector('.sap-min-btn').addEventListener('click'");
    expect(ensureBody).toContain('setMinimized(!minimized)');
    // 胶囊形态点击标题栏空白处即可展开
    expect(ensureBody).toContain('setMinimized(false)');
    const minBody = fnBody(modSrc, 'function setMinimized');
    expect(minBody).toContain("popupEl.classList.toggle('sap-minimized', minimized)");
    // 全屏 inset 会压掉胶囊定位：收起前先退出全屏
    expect(minBody).toContain('exitPanelFullscreen(popupEl)');
    // 状态图标：执行中转圈、完成后对勾；标题位展示「执行中 / 已完成」
    const statusBody = fnBody(modSrc, 'function renderMiniStatus');
    expect(statusBody).toContain("el.innerHTML = '<span class=\"sap-mini-spinner\"></span>'");
    const titleBody = fnBody(modSrc, 'function renderPopupTitle');
    expect(titleBody).toContain("t('sidePanel.popupStatusRunning')");
    expect(titleBody).toContain("t('sidePanel.popupStatusDone')");
    // 胶囊固定右上角，内容区/输入区/状态条全部隐藏
    expect(cssSrc).toContain('.selection-answer-popup.sap-minimized {');
    expect(cssSrc).toContain('  top: 8px !important;\n  right: 8px !important;');
    expect(cssSrc).toContain('.selection-answer-popup.sap-minimized .sap-body,');
    // 胶囊可拖到任意位置：拖动后脱离贴边定位，且拖动结束的那次 click 不误触展开
    expect(cssSrc).toContain('.selection-answer-popup.sap-minimized:not(.sap-mini-detached)');
    const dragBody = fnBody(modSrc, 'function initDrag');
    expect(dragBody).toContain("popupEl.classList.add('sap-mini-detached')");
    expect(dragBody).toContain('suppressMiniClickUntil = Date.now() + 300');
  });

  it('视口缩小后浮层自动夹回可视区；执行中关闭的确认框层级高于浮层', () => {
    const ensureBody = fnBody(modSrc, 'function ensurePopupEl');
    expect(ensureBody).toContain("window.addEventListener('resize', () => {");
    expect(ensureBody).toContain('if (minimized) clampMiniToViewport();');
    expect(ensureBody).toContain('else clampPopupToViewport();');
    const clampBody = fnBody(modSrc, 'function clampPopupToViewport');
    expect(clampBody).toContain("popupEl.classList.contains('sap-resized')");
    expect(clampBody).toContain('Math.min(Math.max(gap, rect.left)');
    // 拖动过的胶囊在视口缩小时同样要夹回可视区
    expect(fnBody(modSrc, 'function clampMiniToViewport'))
      .toContain("popupEl.classList.contains('sap-mini-detached')");
    // 确认框此前被浮层（z-index 10009）盖住：打开时压到最前浮层之上
    expect(panelIndexSrc).toContain("document.querySelectorAll('.selection-answer-popup.show')");
    expect(panelIndexSrc).toContain('overlay.style.zIndex = topPopupZ ? String(topPopupZ + 1)');
  });

  it('工具执行阶段只向浮层推送“当前步骤”轻量文案（思考中 / 正在调用工具），不展示完整执行过程', () => {
    // react-loop：仅通过可选 onStep 回调通知步骤，不影响主会话执行日志
    expect(reactSrc).toContain('function notifyStep(step)');
    expect(reactSrc).toContain("notifyStep({ kind: 'thinking' });");
    expect(reactSrc).toContain("notifyStep({ kind: 'tool', toolName, toolArgs });");
    expect(reactSrc).toContain("if (isSubtask || typeof options?.onStep !== 'function') return;");
    // 后台浮层工具请求：透传步骤与工具参数并广播 SIDEPANEL_POPUP_STREAM_STEP
    expect(bgSrc).toContain('onStep: (step) => {');
    expect(bgSrc).toContain("type: 'SIDEPANEL_POPUP_STREAM_STEP'");
    expect(bgSrc).toContain('kind: step.kind');
    expect(bgSrc).toContain('toolArgs: step.toolArgs || null');
    // 浮层：收到步骤后只更新窗口上方固定状态条，不影响最终答案
    expect(modSrc).toContain("message.type === 'SIDEPANEL_POPUP_STREAM_STEP'");
    const stepBody = fnBody(modSrc, 'function updatePopupStep');
    expect(stepBody).toContain("message.kind === 'tool' && message.toolName");
    expect(stepBody).toContain("message.kind === 'thinking'");
    expect(stepBody).toContain('formatPopupToolParams(message.toolName, message.toolArgs)');
    expect(stepBody).not.toContain('popupExecutingLabel');
    expect(stepBody).toContain("setPopupStatusText(t('sidePanel.popupStepTool', { name: message.toolName }), params.summary, params.title)");
    expect(stepBody).toContain("setPopupStatusText(t('sidePanel.popupStepThinking'))");
    const paramsBody = fnBody(modSrc, 'function formatPopupToolParams');
    // 工具参数摘要与主会话工具卡片同口径：命令 / 文件路径 / URL / 查询词
    expect(paramsBody).toContain("pick('command', 'cmd')");
    expect(paramsBody).toContain("pick('file_path', 'filePath', 'path', 'filename', 'fileName', 'url')");
    expect(paramsBody).toContain("pick('query', 'keyword', 'text')");
    expect(modSrc).toContain("popupStepThinking: '思考中...'");
    expect(modSrc).toContain("popupStepTool: '正在调用 {name}'");
    // 初始加载文案兜底：步骤事件到达前仍显示“执行中.../思考中...”，不会只有光秃秃的图标
    expect(modSrc).toContain("withTools ? t('sidePanel.popupExecuting') : null");
    expect(modSrc).toContain("loadingText || t('sidePanel.popupLoading')");
    // 状态条固定在输入框上方（内容区之下、输入区之上），不随内容区滚动
    expect(modSrc).toContain('class="sap-status"');
    const statusIdx = modSrc.indexOf('class="sap-status"');
    expect(statusIdx).toBeGreaterThan(modSrc.indexOf('class="sap-body"'));
    expect(statusIdx).toBeLessThan(modSrc.indexOf('class="sap-input-area"'));
    expect(modSrc).toContain("popupEl.querySelector('.sap-status-stop')");
    expect(cssSrc).toContain('.selection-answer-popup .sap-status {\n  display: flex;');
    expect(cssSrc).toContain('border-top: 1px solid rgba(var(--overlay-rgb), 0.1);');
    expect(cssSrc).toContain('.selection-answer-popup .sap-status[hidden] {\n  display: none;');
    const showBody = fnBody(modSrc, 'function showPopup');
    expect(showBody).toContain('showPopupStatus(loadingText || t(\'sidePanel.popupLoading\'))');
  });

  it('自定义问答复制复用主会话助手消息复制：默认 Markdown，Ctrl/Cmd 点击复制富文本', () => {
    expect(modSrc).toContain("import { copyAssistantMessage } from './chat-copy.js';");
    const copyBody = fnBody(modSrc, 'function handleCopy');
    expect(copyBody).toContain('tempDiv.dataset.rawMarkdown = text;');
    expect(copyBody).toContain("turnData?.answerEl?.querySelector('.markdown-body')");
    expect(copyBody).toContain("finalAnswer.className = 'final-answer';");
    expect(copyBody).toContain('copyAssistantMessage(tempDiv, btn, event);');
    // 操作按钮点击需把事件对象透传给 handleCopy，才能识别 Ctrl/Cmd
    expect(modSrc).toContain('def.onClick(e);');
    expect(modSrc).toContain('onClick: (e) => handleCopy(turnData, e)');
  });

  it('$ 工作目录文件选择器不内置搜索框，直接复用输入框 $ 后的关键词过滤', () => {
    expect(modSrc).not.toContain('sap-file-search-input');
    expect(modSrc).not.toContain('popupFileSearchPlaceholder');
    expect(cssSrc).not.toContain('.selection-answer-popup .sap-file-search');
    const body = fnBody(modSrc, 'function updatePopupFileSelector');
    expect(body).toContain("trigger.key === 'dollar'");
    expect(body).toContain('refreshPopupFileSelector(trigger.filterText || \'\');');
  });

  it('自定义问答输入框支持输入历史记忆（↑/↓ 回填并与主输入框共享历史）', () => {
    const body = fnBody(modSrc, 'function initAskInput');
    expect(modSrc).toContain("import { addToInputHistory } from './input-history.js'");
    expect(modSrc).toContain("import { resolveHistoryNav } from './input-history-nav.js'");
    expect(body).toContain('resolveHistoryNav({');
    expect(body).toContain('history: state.inputHistory');
    expect(fnBody(modSrc, 'function submitQuestion')).toContain('addToInputHistory(question)');
  });

  it('自定义问答输入框支持 ESC 清空，且不连带关闭浮层', () => {
    const body = fnBody(modSrc, 'function initAskInput');
    expect(body).toContain("if (e.key === 'Escape')");
    expect(body).toContain('e.stopPropagation()');
    expect(body).toContain("input.value = ''");
  });

  it('自定义问答输入框支持 / 选择指令、技能与 MCP（$ 另用于工作目录文件）', () => {
    const body = fnBody(modSrc, 'function initAskInput');
    expect(modSrc).toContain("from './input-trigger.js'");
    expect(modSrc).toContain('resolveActiveTrigger, replaceActiveTrigger, stripActiveTrigger');
    expect(modSrc).toContain('class="sap-prompt-selector"');
    expect(modSrc).toContain('class="sap-slash-tabs prompt-dropdown-tabs"');
    expect(body).toContain('updatePopupPromptSelector()');
    expect(fnBody(modSrc, 'function renderPopupPromptSelector')).toContain('getPopupPrompts()');
    // 与主会话同口径：项目指令 + 全局指令一起列出
    expect(fnBody(modSrc, 'function getPopupPrompts')).toContain('state.projectCommands');
    expect(fnBody(modSrc, 'function getPopupPrompts')).toContain('state.customPrompts');
    expect(fnBody(modSrc, 'function renderPopupPromptSelector')).toContain('skillEntries');
    expect(fnBody(modSrc, 'function renderPopupPromptSelector')).toContain('mcpEntries');
    expect(fnBody(modSrc, 'function renderPopupPromptSelector')).toContain('popupPromptEntryHtml');
    expect(fnBody(modSrc, 'function loadPopupPromptData')).toContain('getVisibleSkills');
    expect(fnBody(modSrc, 'function loadPopupPromptData')).toContain('getMcpServices');
    expect(fnBody(modSrc, 'function loadPopupPromptData')).toContain('showSkills');
    expect(fnBody(modSrc, 'function loadPopupPromptData')).toContain('showMcp');
    expect(fnBody(modSrc, 'function applyPopupPrompt')).toContain("replaceActiveTrigger(value, caret, 'slash', prompt.content)");
    expect(fnBody(modSrc, 'function updatePopupPromptSelector')).toContain("if (trigger && trigger.key === 'slash')");
    expect(cssSrc).toContain('.selection-answer-popup .sap-prompt-selector.show');
    // 选择器是悬浮弹层（绝对定位），不能占文档流把输入框往下撑
    const promptCss = cssSrc.slice(
      cssSrc.indexOf('.selection-answer-popup .sap-prompt-selector,'),
      cssSrc.indexOf('.selection-answer-popup .sap-prompt-selector.show')
    );
    expect(promptCss).toContain('position: absolute');
    expect(promptCss).toContain('bottom: calc(100% + 6px)');
  });

  it('主会话与自定义问答的技能 Tab、聚合搜索都区分全局技能与项目技能', () => {
    const promptMgrSrc = readFileSync(resolve(process.cwd(), 'src/side_panel/prompt-manager.js'), 'utf8');
    const skillSelSrc = readFileSync(resolve(process.cwd(), 'src/side_panel/skill-selector.js'), 'utf8');
    expect(skillSelSrc).toContain("globalSkillScope: '全局技能'");
    expect(skillSelSrc).toContain("projectSkillScope: '项目技能'");
    expect(skillSelSrc).toContain("globalSkillScope: 'Global skill'");
    expect(skillSelSrc).toContain("projectSkillScope: 'Project skill'");
    expect(fnBody(skillSelSrc, 'function renderSkillList')).toContain('getSkillScopeLabel(skill)');
    expect(fnBody(promptMgrSrc, 'function renderMergedList')).toContain('getSkillScopeLabel(s)');
    expect(fnBody(modSrc, 'function popupPromptEntryHtml')).toContain('getSkillScopeLabel(skill)');
  });

  it('自定义问答输入框：支持粘贴截图、上传/拖拽本地文件与 $ 引用工作目录文件', () => {
    expect(modSrc).toContain('class="sap-attachments"');
    expect(modSrc).toContain('class="sap-attach-btn"');
    expect(modSrc).toContain('class="sap-file-selector"');
    expect(modSrc).toContain('class="sap-file-input"');
    const attachBody = fnBody(modSrc, 'function initPopupAttachments');
    expect(attachBody).toContain("input?.addEventListener('paste'");
    expect(attachBody).toContain("application/x-workspace-file");
    expect(attachBody).toContain('addPopupLocalFiles(files)');
    expect(attachBody).toContain('addPopupImage(file)');
    expect(modSrc).toContain('updatePopupFileSelector()');
    expect(fnBody(modSrc, 'function updatePopupFileSelector')).toContain("trigger.key === 'dollar'");
    expect(fnBody(modSrc, 'function applyPopupFile')).toContain("stripActiveTrigger(input.value, input.selectionStart ?? input.value.length, 'dollar')");
    expect(fnBody(modSrc, 'function addPopupWorkspaceFiles')).toContain('downloadFileStream(fullPath)');
    expect(fnBody(modSrc, 'function addPopupWorkspaceFiles')).toContain('processPopupWorkspaceFile(fullPath, entry)');
    expect(modSrc).toContain('buildPopupFileContent(filesSnapshot)');
    expect(modSrc).toContain("type: 'image_url'");
    expect(modSrc).toContain('const hasImages = imagesSnapshot.length > 0;');
    expect(modSrc).toContain("t('sidePanel.popupAttachedImagesHint'");
    expect(modSrc).toContain('payload.imageApiBase = state.imageApiBase');
    // 编辑浮层附件图片：预览层需高于浮层，并把编辑结果回写到浮层自己的附件数组
    const previewTagStart = htmlSrc.indexOf('id="imagePreviewOverlay"');
    const previewTag = htmlSrc.slice(previewTagStart, htmlSrc.indexOf('>', previewTagStart));
    const previewZ = Number(previewTag.match(/z-index:\s*(\d+)/)[1]);
    expect(previewZ).toBeGreaterThan(10009);
    expect(modSrc).toContain('onEdited: (updated) => {');
    expect(modSrc).toContain('popupImages[index] = updated;');
    // 后台轻量浮层问答透传图片模型与独立配置
    const askIdx = bgSrc.indexOf("message.type === 'SIDEPANEL_POPUP_ASK'");
    const askBody = bgSrc.slice(askIdx, askIdx + 2600);
    expect(askBody).toContain('imageApiBase');
    expect(askBody).toContain('imageApiKey');
    expect(askBody).toContain('const popupModel = model || config.modelName;');
  });

  it('自定义问答输入框：发送按钮图标化融入输入盒，并接入语音输入与全屏切换', () => {
    expect(modSrc).toContain('class="sap-input-box"');
    expect(modSrc).toContain('class="sap-voice-btn"');
    expect(modSrc).not.toContain("sendBtn.textContent = t('sidePanel.popupSend')");
    expect(modSrc).toContain("sendBtn.setAttribute('aria-label', t('sidePanel.popupSend'))");
    expect(modSrc).toContain('bindFullscreenButton(');
    expect(modSrc).toContain('initPopupVoice()');
    expect(modSrc).toContain('moveVoiceBarToPopup()');
    expect(modSrc).toContain('setVoiceTarget({');
    expect(cssSrc).toContain('.selection-answer-popup.panel-fullscreen.show');
    expect(cssSrc).toContain('.selection-answer-popup .sap-input-box');
  });

  it('预置指令浮层打开即显示追问输入区，执行中不塌陷底部圆角', () => {
    const openBody = fnBody(modSrc, 'function openPrompt');
    expect(openBody).toContain("popupEl.classList.add('show-input')");
    expect(cssSrc).toContain('.selection-answer-popup:not(.show-input) .sap-status');
    expect(cssSrc).toContain('border-bottom-left-radius: 12px;');
    expect(cssSrc).toContain('border-bottom-right-radius: 12px;');
  });
});

describe('自定义问答：允许使用工具（接线守卫）', () => {
  it('浮层含工具开关且默认关闭，仅在自定义输入区展开时展示', () => {
    expect(modSrc).toContain('class="sap-tools-checkbox"');
    expect(modSrc).toContain('class="sap-switch-track"');
    expect(modSrc).toContain('class="sap-input-toolbar"');
    expect(modSrc).toContain('class="sap-input-toolbar-left"');
    expect(modSrc).not.toContain('class="sap-tools-row"');
    expect(modSrc).toContain('let useTools = popupUseToolsPref;');
    expect(modSrc).toContain('toolsCheckbox.checked = useTools');
    expect(cssSrc).toContain('.selection-answer-popup .sap-input-toolbar');
    expect(cssSrc).toContain('.selection-answer-popup .sap-tools-checkbox:checked + .sap-switch-track');
  });

  it('开关打开时走带工具请求，预置菜单的追问同样生效', () => {
    const body = fnBody(modSrc, 'async function sendRequest');
    expect(body).toContain('forceNoTools ? false : useTools');
    expect(body).not.toContain('isCustomMode && useTools');
    expect(body).toContain("type: withTools ? 'SIDEPANEL_POPUP_TOOL_ASK' : 'SIDEPANEL_POPUP_ASK'");
    expect(body).toContain('payload.agentToolIds');
    expect(body).toContain('payload.tabId');
    expect(body).toContain('const apiParams = await getApiParams(');
    expect(body).toContain("t('sidePanel.popupExecuting')");
  });

  it('工具开关偏好持久化：勾选状态写入存储并在下次打开时恢复', () => {
    expect(modSrc).toContain("const STORAGE_POPUP_USE_TOOLS = 'selectionPopupUseTools'");
    expect(fnBody(modSrc, 'function initToolsToggle')).toContain('saveUseToolsPref(useTools)');
    expect(fnBody(modSrc, 'export function initSelectionAnswerPopup')).toContain('loadUseToolsPref()');
    expect(fnBody(modSrc, 'function openCustomAsk')).not.toContain('useTools = false');
    expect(fnBody(modSrc, 'function closePopup')).not.toContain('useTools = false');
    expect(fnBody(modSrc, 'export function openSelectionAnswerPopup')).not.toContain('useTools = false');
  });

  it('预置提示词首轮请求强制不带工具，重新生成沿用上一轮模式', () => {
    expect(fnBody(modSrc, 'function doRequest')).toContain('sendRequest({ forceNoTools: true })');
    const sendBody = fnBody(modSrc, 'function sendRequest');
    expect(sendBody).toContain('forceNoTools ? false : useTools');
    expect(sendBody).toContain('regenerate ? lastRequestWithTools');
  });

  it('工具模式不渲染 ReAct 流式过程，只消费浮层专用消息', () => {
    expect(modSrc).toContain("if (!message.type.startsWith('SIDEPANEL_POPUP_')) return;");
  });

  it('后台注册工具版请求、补发浮层终态，空工具降级普通问答', () => {
    const start = bgSrc.indexOf("message.type === 'SIDEPANEL_POPUP_TOOL_ASK'");
    expect(start).toBeGreaterThan(-1);
    const body = bgSrc.slice(start, start + 3600);
    expect(body).toContain('getTools(agentToolIds, agentId, agentSkillIds, forcedMcpServerIds || null, agentMcpExcludedServerIds)');
    expect(body).toContain('reactLoop(');
    expect(body).toContain("type: 'SIDEPANEL_POPUP_STREAM_DONE'");
    expect(body).toContain('tools.length === 0');
    expect(body).toContain("typePrefix: 'SIDEPANEL_POPUP_'");
    expect(body).toContain('isCancelled(sessionId)');
  });

  it('澄清/风险确认弹窗层级高于划词浮层，确认弹窗不再被内联 z-index 压低', () => {
    const pickZ = (selector) => {
      const start = cssSrc.indexOf(selector);
      expect(start).toBeGreaterThan(-1);
      return Number(cssSrc.slice(start, start + 600).match(/z-index:\s*(\d+)/)[1]);
    };
    const popupZ = pickZ('.selection-answer-popup {');
    const clarifyZ = pickZ('.clarify-overlay {');
    expect(clarifyZ).toBeGreaterThan(popupZ);
    expect(htmlSrc).not.toContain('id="confirmOverlay" style="display: none; z-index');
  });

  it('浮层不随点击外部自动关闭，仅由叉号或 Esc 主动关闭', () => {
    expect(modSrc).not.toContain('handleOutsidePointerDown');
    expect(modSrc).not.toContain("addEventListener('mousedown', handleOutsidePointerDown)");
    expect(modSrc).toContain("popupEl.querySelector('.sap-close').addEventListener('click'");
  });

  it('与澄清/确认弹窗交互时 Esc 不关闭浮层，避免连带取消后台任务', () => {
    const esc = fnBody(modSrc, 'function handleEscapeKey');
    expect(esc).toContain('isModalOverlayOpen()');
  });
});

describe('自定义问答：多轮上下文记忆（接线守卫）', () => {
  it('发送时把本浮层历史插到 system 与当前问题之间（按模型上下文预算裁剪）', () => {
    const body = fnBody(modSrc, 'async function sendRequest');
    expect(body).toContain('selectPopupHistoryForBudget(popupHistory, historyBudget)');
    expect(body).toContain('messages.splice(1, 0, ...historyMessages)');
    expect(body).toContain('getContextWindow(effectiveModel, 0, state.customModelMap)');
    expect(body).toContain('pendingUserContent = userContent');
  });

  it('DONE 时记录当前轮答案并重建历史，失败轮次不写入', () => {
    const doneIdx = modSrc.indexOf("message.type === 'SIDEPANEL_POPUP_STREAM_DONE'");
    expect(doneIdx).toBeGreaterThan(-1);
    const tail = modSrc.slice(doneIdx, doneIdx + 1200);
    expect(tail).toContain('currentTurnData.answer = currentResult;');
    expect(tail).toContain('currentTurnData.reasoningContent = message.reasoningContent || null;');
    expect(tail).toContain('rebuildPopupHistory();');
    expect(tail).toContain('showTurnActions();');
    const rebuildBody = fnBody(modSrc, 'function rebuildPopupHistory');
    expect(rebuildBody).toContain("pairs.push({ role: 'user', content: turn.userContent })");
    expect(rebuildBody).toContain("pairs.push({ role: 'assistant', content: turn.answer, reasoningContent: turn.reasoningContent || undefined })");
    expect(rebuildBody).toContain('POPUP_HISTORY_LIMIT');
    const errorIdx = modSrc.indexOf("message.type === 'SIDEPANEL_POPUP_STREAM_ERROR'");
    expect(modSrc.slice(errorIdx, errorIdx + 500)).toContain("pendingUserContent = ''");
  });

  it('重新生成只替换最新一轮并重建历史，打开/关闭浮层清空历史', () => {
    const regenBody = fnBody(modSrc, 'function handleRegenerateTurn');
    expect(regenBody).toContain('popupTurns.pop()');
    expect(regenBody).toContain('rebuildPopupHistory()');
    expect(modSrc).toContain('sendRequest({ regenerate: true })');
    expect(fnBody(modSrc, 'function closePopup')).toContain('resetPopupHistory()');
    expect(fnBody(modSrc, 'function openCustomAsk')).toContain('resetPopupHistory()');
    // 每次打开都是新窗口：预置提问入口同样从干净状态开始
    expect(fnBody(modSrc, 'function openPrompt')).toContain('resetPopupHistory()');
  });

  it('任务执行中关闭浮层先确认，确认后中断任务并关闭', () => {
    const closeBody = fnBody(modSrc, 'function closePopup');
    expect(closeBody).toContain('if (isStreaming && !options?.skipConfirm)');
    expect(closeBody).toContain('window.showCustomConfirm');
    expect(closeBody).toContain("t('sidePanel.popupCloseRunningTitle')");
    expect(closeBody).toContain("t('sidePanel.popupCloseRunningMessage')");
    expect(closeBody).toContain('closePopup({ ...options, skipConfirm: true })');
    expect(closeBody).toContain("type: 'CANCEL_REACT'");
    expect(modSrc).toContain("popupCloseRunningTitle: '任务执行中'");
    expect(modSrc).toContain("popupCloseRunningTitle: 'Task in progress'");
  });

  it('面板关闭时取消仍在跑的浮层任务，避免后台幽灵执行工具', () => {
    const init = fnBody(modSrc, 'function initSelectionAnswerPopup');
    expect(init).toContain("addEventListener('pagehide'");
    // 多窗口：逐个实例取消在途任务
    expect(init).toContain('cancelOnPageHide');
    const cancelBody = fnBody(modSrc, 'function cancelOnPageHide');
    expect(cancelBody).toContain('isEphemeralSessionId(currentSessionId)');
    expect(cancelBody).toContain("type: 'CANCEL_REACT'");
  });

  it('浮层执行中支持中断：状态条最右侧中断按钮 + 发送按钮切换为终止按钮', () => {
    const appendBody = fnBody(modSrc, 'function appendPopupTurn');
    expect(appendBody).toContain('isActive: true');
    // 中断按钮固定在窗口上方的状态条里，不随内容区滚动消失
    expect(modSrc).toContain('class="sap-status-stop sap-loading-stop"');
    const ensureBody = fnBody(modSrc, 'function ensurePopupEl');
    expect(ensureBody).toContain("popupEl.querySelector('.sap-status-stop')?.addEventListener('click', stopPopupTask)");
    const sendStateBody = fnBody(modSrc, 'function updateSendState');
    expect(sendStateBody).toContain("classList.toggle('is-stop', isStreaming)");
    expect(sendStateBody).toContain("t('sidePanel.popupStopTask')");
    expect(sendStateBody).toContain("t('sidePanel.popupSend')");
    expect(sendStateBody).toContain("t('sidePanel.popupSendHint')");
    expect(sendStateBody).not.toContain('sendBtn.disabled = isStreaming');
    const clickIdx = modSrc.indexOf("sendBtn.addEventListener('click'");
    expect(clickIdx).toBeGreaterThan(-1);
    const clickMatch = modSrc.slice(clickIdx, clickIdx + 260);
    expect(clickMatch).toContain('if (isStreaming)');
    expect(clickMatch).toContain('stopPopupTask()');
    const stopBody = fnBody(modSrc, 'function stopPopupTask');
    expect(stopBody).toContain("type: 'CANCEL_REACT'");
    expect(stopBody).toContain('isStreaming = false');
    expect(stopBody).toContain('currentSessionId = null');
    expect(stopBody).toContain("t('sidePanel.popupStopped')");
    expect(stopBody).toContain('updateSendState()');
    expect(modSrc).toContain("popupStopTask: '停止生成'");
    expect(modSrc).toContain("popupStopped: '已中断'");
    expect(modSrc).toContain("popupStopTask: 'Stop generating'");
    expect(cssSrc).toContain('.selection-answer-popup .sap-loading-stop');
    expect(cssSrc).toContain('.selection-answer-popup .sap-send.is-stop');
    expect(cssSrc).toContain('.selection-answer-popup .sap-stopped');
  });

  it('长回答完成后回顶到最新回答顶部，用户主动上滚时不抢视口', () => {
    const doneIdx = modSrc.indexOf("message.type === 'SIDEPANEL_POPUP_STREAM_DONE'");
    expect(doneIdx).toBeGreaterThan(-1);
    const tail = modSrc.slice(doneIdx, doneIdx + 1800);
    expect(tail).toContain('scrollPopupAnswerToTop()');
    const scrollBody = fnBody(modSrc, 'function scrollPopupAnswerToTop');
    expect(scrollBody).toContain('popupUserScrolledUp');
    expect(scrollBody).toContain('answerEl.offsetHeight <= body.clientHeight * 0.6');
    expect(scrollBody).toContain("behavior: 'smooth'");
    expect(fnBody(modSrc, 'function initPopupScrollTracking')).toContain('popupUserScrolledUp = true');
    expect(fnBody(modSrc, 'function sendRequest')).toContain('popupUserScrolledUp = false');
  });

  it('浮层请求在真正进入后台执行前被中断时，后台直接退出不继续跑（含 AbortController 尚未登记的窗口）', () => {
    const askStart = bgSrc.indexOf("message.type === 'SIDEPANEL_POPUP_ASK'");
    const askEnd = bgSrc.indexOf("message.type === 'SIDEPANEL_POPUP_TOOL_ASK'");
    const askBody = bgSrc.slice(askStart, askEnd);
    expect(askBody).toContain('if (isCancelled(sessionId)) return;');
    expect(askBody).toContain('releaseEphemeralSessionState(sessionId)');
    const toolBody = bgSrc.slice(askEnd, askEnd + 5000);
    expect(toolBody).toContain('if (isCancelled(sessionId)) return;');
    expect(reactSrc).toContain('isEphemeralSessionId(sessionId) && isCancelled(sessionId)');
    expect(reactSrc).toContain("abortErr.name = 'AbortError';");
  });
});

describe('自定义问答：多窗口与执行状态（接线守卫）', () => {
  it('每个窗口一个独立实例：打开即新建、关闭即销毁，前台顺序决定层级', () => {
    expect(modSrc).toContain('const popupInstances = new Set();');
    expect(modSrc).toContain('const popupFrontOrder = [];');
    expect(modSrc).toContain('const POPUP_BASE_Z_INDEX = 10009;');
    expect(fnBody(modSrc, 'function bringPopupToFront')).toContain('item.style.zIndex = String(POPUP_BASE_Z_INDEX + i)');
    const openBody = fnBody(modSrc, 'export function openSelectionCustomAskPopup');
    expect(openBody).toContain('const instance = createPopupInstance();');
    expect(openBody).toContain('popupInstances.add(instance);');
    expect(openBody).toContain('instance.openCustom(');
    // 点击窗口任意位置置顶；Esc 只关最前面的窗口
    expect(fnBody(modSrc, 'function ensurePopupEl')).toContain("popupEl.addEventListener('pointerdown', () => bringPopupToFront(popupEl)");
    expect(fnBody(modSrc, 'function handleEscapeKey')).toContain('[...popupFrontOrder].reverse()');
    // 流式消息按 sessionId 路由到对应窗口，多窗口并发互不串流
    expect(fnBody(modSrc, 'function ensureStreamListener')).toContain('inst.handleStreamMessage?.(message)');
    expect(fnBody(modSrc, 'function handleStreamMessage')).toContain('if (message.sessionId !== currentSessionId) return false;');
    // 新窗口按前台顺序级联错开，避免完全覆盖已有窗口
    expect(fnBody(modSrc, 'function positionPopup')).toContain('popupFrontOrder.length - 1');
  });

  it('自定义问答复用主会话系统提示词（含工作目录 / 执行环境 / 工具规则）', () => {
    const body = fnBody(modSrc, 'async function sendRequest');
    expect(body).toContain('getCurrentAgentPrompt(sourceAgentId)');
    expect(body).toContain('getSystemPrompt(promptAgent, {');
    expect(body).toContain('sessionId: sourceSessionId');
    expect(body).toContain('useTools: withTools');
    expect(body).toContain("${mainSystemPrompt}\\n\\n${t('sidePanel.popupSystemPrompt')}");
    // 提示词的工具段落按解析后的 useTools 判定：调用方传了就以调用方为准（浮层独立开关），
    // 未传才回退面板 state.useTools（主会话等既有调用方不传该参数）
    const promptSrc = readFileSync(resolve(process.cwd(), 'src/side_panel/utils.js'), 'utf8');
    const promptBody = fnBody(promptSrc, 'export async function getSystemPrompt');
    expect(promptBody).toContain('const useTools = options.useTools !== undefined');
    // 只允许出现在「未传参数时的兜底」上；各工具段落不得再各自直接读面板开关
    expect(promptBody).not.toContain('state.useTools &&');
  });

  it('来源会话在打开时锁定：中途切走会话不得改变目录 / 助手 / 模型', () => {
    // 打开即快照（自定义问答可能很久之后才输入发送）
    expect(fnBody(modSrc, 'function openPrompt')).toContain('captureSourceContext();');
    // 注意带左括号：'function openCustom' 会先命中 openCustomAsk
    expect(fnBody(modSrc, 'function openCustom(')).toContain('captureSourceContext();');
    const captureBody = fnBody(modSrc, 'function captureSourceContext');
    expect(captureBody).toContain('sourceSessionId = state.activeSessionId');
    expect(captureBody).toContain('sourceAgentId = state.activeAgentId');
    expect(captureBody).toContain('sourceModel = state.currentModel');
    expect(captureBody).toContain('sourceTemperature = ');
    expect(captureBody).toContain('sourceTopP = ');
    // 发送时一律用快照，不得再读实时活跃会话
    const body = fnBody(modSrc, 'async function sendRequest');
    expect(body).toContain('parentSessionId: sourceSessionId');
    expect(body).toContain('payload.agentId = sourceAgentId');
    expect(body).toContain('payload.agentToolIds = sourceAgentToolIds');
    expect(body).not.toContain('state.activeSessionId');
    expect(body).not.toContain('state.activeAgentId');
    expect(body).not.toContain('state.currentModel');
    expect(body).toContain('getApiParams(');
    expect(body).toContain('temperature: sourceTemperature, topP: sourceTopP');
  });

  it('浮层 Markdown 复制/表格/Mermaid 与主会话同源（此前委托未绑定导致按钮失效）', () => {
    const body = fnBody(modSrc, 'function enhancePopupMarkdown');
    expect(body).toContain('addCodeCopyButtons();');
    expect(body).toContain('addTableToolbarEvents();');
    // 流式期间每个 chunk 都重建 innerHTML，Mermaid 只在输出结束后渲染
    expect(body).toContain('if (!isStreaming)');
    expect(body).toContain('renderPopupMermaid(root)');
    const mermaidBody = fnBody(modSrc, 'async function renderPopupMermaid');
    // 必须先加载库：主会话是按需加载的，浮层直接调 renderSingleMermaid 会因 mermaid 未定义而失败
    expect(mermaidBody).toContain('await loadMermaid()');
    expect(mermaidBody).toContain('renderSingleMermaid(container)');
    expect(mermaidBody).toContain('addMermaidControls(container)');
    expect(modSrc).toContain("import { loadMermaid } from './libs-loader.js';");
    expect(fnBody(modSrc, 'function updatePopupContent')).toContain('enhancePopupMarkdown(target)');
  });

  it('推荐追问对齐主会话：带入输入框按钮 + 关闭叉 + 共享同一配置开关', () => {
    expect(modSrc).toContain("import { generateFollowups } from './followup-generator.js';");
    const body = fnBody(modSrc, 'async function renderPopupFollowups');
    expect(body).toContain('generateFollowups({');
    expect(body).toContain('enableFollowupSuggestions === false');
    expect(body).toContain('mountPopupFollowups(turnData, items.slice(0, 3))');
    const mountBody = fnBody(modSrc, 'function mountPopupFollowups');
    expect(mountBody).toContain("wrap.className = 'followup-suggestions sap-followups'");
    // 复用主会话的样式类与文案 key，保证两处交互/提示一致
    expect(mountBody).toContain("t('followupSuggestions.title')");
    expect(mountBody).toContain("closeBtn.className = 'followup-close-btn'");
    expect(mountBody).toContain("importBtn.className = 'followup-import-btn'");
    expect(mountBody).toContain('insertFollowupToPopupInput(text)');
    expect(mountBody).toContain('submitQuestion()');
    // 回归：追问块是回答结束后异步挂载的，挂载时不能再把内容区滚到底，
    // 否则会把「完成后把最新回答顶部滚入视野」的结果顶掉，用户又被弹到最下面
    expect(mountBody).not.toContain('body.scrollTop = body.scrollHeight');
    expect(modSrc).toContain('requestAnimationFrame(() => scrollPopupAnswerToTop());');
    // 关闭：确认后写入与主会话同一个配置开关 enableFollowupSuggestions
    const dismissBody = fnBody(modSrc, 'async function dismissPopupFollowups');
    expect(dismissBody).toContain("t('followupSuggestions.closeConfirmTitle')");
    expect(dismissBody).toContain("t('followupSuggestions.closeConfirmMessage')");
    expect(dismissBody).toContain('state.chatConfig.enableFollowupSuggestions = false');
    expect(dismissBody).toContain('chrome.storage.local.set({ enableFollowupSuggestions: false })');
    expect(dismissBody).toContain('clearPopupFollowups()');
    // 带入输入框：空框填入、有草稿换行追加，不覆盖原草稿
    const insertBody = fnBody(modSrc, 'function insertFollowupToPopupInput');
    expect(insertBody).toContain("current.endsWith('\\n') ? '' : '\\n'");
    expect(insertBody).toContain('autoResizeInput()');
    // 换一批：右上角刷新图标重新生成三条追问（与主会话同一交互），已展示的追问作为排除项
    const refreshBody = fnBody(modSrc, 'async function refreshPopupFollowups');
    expect(refreshBody).toContain('generateFollowups({');
    expect(refreshBody).toContain('.sap-followups .followup-text');
    expect(refreshBody).toContain('mountPopupFollowups(turnData, items.slice(0, 3))');
    expect(mountBody).toContain("refreshBtn.className = 'followup-refresh-btn'");
    expect(mountBody).toContain("t('followupSuggestions.refreshTitle')");
    expect(mountBody).toContain('refreshPopupFollowups(turnData, refreshBtn)');
    expect(modSrc).toContain('renderPopupFollowups(currentTurnData);');
    expect(cssSrc).toContain('.selection-answer-popup .sap-followups');
  });
});

describe('操作条：图标化 + 导出（Word/PDF/图片/Markdown）+ 复制反馈', () => {
  it('操作条只渲染图标，文案放 title/aria-label（不再做文案/图标自适应切换）', () => {
    const body = fnBody(modSrc, 'function createTurnActions');
    expect(body).not.toContain('sap-turn-action-label');
    expect(body).toContain('class="sap-turn-action-icon"');
    expect(body).toContain('btn.title = t(def.labelKey);');
    expect(body).toContain('btn.setAttribute(\'aria-label\', t(def.labelKey));');
    // 图标尺寸对齐主会话消息页脚（14px）
    expect(cssSrc).toContain('.selection-answer-popup .sap-turn-action-icon svg {\n  width: 14px;');
    // 旧的「放不下就隐藏文案」逻辑整体移除
    expect(modSrc).not.toContain('function fitTurnActions');
    expect(modSrc).not.toContain('sap-actions-icons-only');
  });

  it('导出复用主会话四种格式：构造临时消息节点，不改动浮层 DOM', () => {
    const body = fnBody(modSrc, 'async function exportTurnAnswer');
    expect(body).toContain('messageDiv.dataset.rawMarkdown = text');
    expect(body).toContain("finalAnswer.className = 'final-answer'");
    expect(body).toContain('markdownBody.cloneNode(true)');
    expect(body).toContain("await import('./chat-export.js')");
    expect(body).toContain('mod.exportAssistantMessageToDocx(messageDiv, btn, null)');
    expect(body).toContain('mod.exportAssistantMessageToPdf(messageDiv, btn, null)');
    expect(body).toContain('mod.exportAssistantMessageToImage(messageDiv, btn, null)');
    expect(body).toContain('mod.exportAssistantMessageToMarkdown(messageDiv, btn, null)');
    // 触发按钮挂在 turnData 上，复用主会话的 loading/success 状态
    expect(fnBody(modSrc, 'function createTurnActions')).toContain('turnData.exportBtn = btn');
  });

  it('导出菜单：挂窗口绝对定位、点击外部/滚动收起、新一轮与关窗时清理', () => {
    const body = fnBody(modSrc, 'function toggleTurnExportMenu');
    expect(body).toContain("menu.className = 'sap-export-menu'");
    expect(body).toContain('popupEl.appendChild(menu)');
    expect(body).toContain("document.addEventListener('pointerdown'");
    expect(body).toContain("popupEl.querySelector('.sap-body')?.addEventListener('scroll', closeTurnExportMenu");
    expect(cssSrc).toContain('.selection-answer-popup .sap-export-menu {\n  position: absolute;');
    expect(fnBody(modSrc, 'function showPopup')).toContain('closeTurnExportMenu();');
    expect(fnBody(modSrc, 'function closePopup')).toContain('closeTurnExportMenu();');
  });

  it('复制反馈：Toast + 勾选图标弹跳后恢复，不再把按钮换成文字', () => {
    const body = fnBody(copySrc, 'function showCopySuccess');
    expect(body).toContain("copyBtn.classList.contains('sap-turn-copy')");
    expect(body).toContain('iconEl.innerHTML = originalIcon');
    expect(body).toContain("copyBtn.classList.add('copied')");
    expect(body).toContain('showToast(isRichText ? t(\'chatCopy.copiedRich\') : t(\'chatCopy.copiedMarkdown\'))');
    expect(body).not.toContain('copyBtn.textContent');
    expect(cssSrc).toContain('@keyframes sapCopyPop');
    expect(cssSrc).toContain('.selection-answer-popup .sap-turn-copy.copied .sap-turn-action-icon');
  });

  it('语音播报：复用主会话朗读按钮（纯图标），与主会话/其他窗口全局互斥', () => {
    expect(modSrc).toContain("import { createSpeakButton, stopSpeechWithin } from './message-speech.js';");
    const body = fnBody(modSrc, 'function ensureTurnSpeakButton');
    // 播报脚本取自渲染后的正文，必须在该轮完成后创建；已存在则复用，避免重复按钮
    expect(body).toContain("querySelector('.sap-turn-speech')");
    expect(body).toContain('{ iconOnly: true }');
    expect(body).toContain('turnData.completed');
    // 图标状态（喇叭/播报/继续）与主会话共用同一套 .speech-btn 规则
    expect(cssSrc).toContain('.selection-answer-popup .sap-turn-action.speech-btn .speech-icon {');
    expect(cssSrc).toContain('.selection-answer-popup .sap-turn-action.speech-btn.speaking {');
    // 完成/中断/恢复历史三条路径都补挂按钮；关窗、清空、重新生成时停掉本窗口朗读
    expect(fnBody(modSrc, 'function handleStreamMessage')).toContain('ensureTurnSpeakButton(currentTurnData);');
    expect(fnBody(modSrc, 'function restoreTurn')).toContain('ensureTurnSpeakButton(turnData);');
    expect(fnBody(modSrc, 'function stopPopupTask')).toContain('ensureTurnSpeakButton(turnData);');
    expect(fnBody(modSrc, 'function closePopup')).toContain('stopSpeechWithin(popupEl);');
    expect(fnBody(modSrc, 'function clearPopupTurns')).toContain('stopSpeechWithin(popupEl);');
    expect(fnBody(modSrc, 'function handleRegenerateTurn')).toContain('stopSpeechWithin(turnData.el);');
  });
});

describe('自定义问答留存、滚到底部与跳转主会话', () => {
  const sessionUiSrc = readFileSync(resolve(process.cwd(), 'src/side_panel/session-manager-ui.js'), 'utf8');
  const sessionStoreSrc = readFileSync(resolve(process.cwd(), 'src/storage/session-store.js'), 'utf8');

  it('浮层提供与主会话一致的一键滚到底部按钮：离开底部才浮出', () => {
    expect(modSrc).toContain('class="sap-scroll-bottom-btn"');
    const updateBody = fnBody(modSrc, 'function updatePopupScrollButton');
    expect(updateBody).toContain("btn.classList.toggle('visible', !atBottom)");
    expect(fnBody(modSrc, 'function scrollPopupToBottomReliably')).toContain("body.scrollTo({ top: body.scrollHeight, behavior: 'smooth' })");
    expect(modSrc).toContain("body.addEventListener('scroll'");
    expect(cssSrc).toContain('.selection-answer-popup .sap-scroll-bottom-btn.visible');
    expect(cssSrc).toContain('position: sticky;');
  });

  it('滚到底部按钮可拖拽吸附左/中/右三档并持久化（与主会话一致）', () => {
    expect(modSrc).toContain("const POPUP_SCROLL_POS_KEY = 'popupScrollBtnPosition'");
    const initBody = fnBody(modSrc, 'function initPopupScrollBottomButton');
    expect(initBody).toContain('function snapToNearest()');
    expect(initBody).toContain('const edge = btn.offsetWidth / 2 + 6;');
    expect(initBody).toContain('const positions = { left: edge, center: cw / 2, right: Math.max(edge, cw - edge) };');
    expect(initBody).toContain("btn.classList.add(`pos-${best}`)");
    expect(initBody).toContain('setUiPref(POPUP_SCROLL_POS_KEY, best)');
    expect(initBody).toContain('function switchToInlineLeft()');
    // 内联 left 用「中心 - 半径」落位，右侧拖到底也不会溢出出横向滚动条
    expect(initBody).toContain('btn.style.left = `${currentLeft - btnRect.width / 2}px`;');
    expect(initBody).toContain('btn.style.left = `${newLeft - halfW}px`;');
    expect(cssSrc).toContain('overflow-x: hidden;');
    expect(initBody).toContain("justDragged");
    expect(cssSrc).toContain('.selection-answer-popup .sap-scroll-bottom-btn.pos-left');
    expect(cssSrc).toContain('.selection-answer-popup .sap-scroll-bottom-btn.pos-center');
    expect(cssSrc).toContain('.selection-answer-popup .sap-scroll-bottom-btn.pos-right');
    expect(cssSrc).toContain('cursor: grabbing;');
  });

  it('按钮右上角状态点跟随任务执行状态：上滚有新内容时点亮，流式中脉冲', () => {
    expect(modSrc).toContain('class="sap-scroll-bottom-badge"');
    const updateBody = fnBody(modSrc, 'function updatePopupScrollButton');
    expect(updateBody).toContain('const showBadge = !atBottom && (isStreaming || popupHasPendingContent);');
    expect(updateBody).toContain("badge.classList.toggle('active', showBadge)");
    expect(updateBody).toContain("badge.classList.toggle('pulsing', showBadge && isStreaming)");
    expect(fnBody(modSrc, 'function updatePopupContent')).toContain('if (!nearBottom) popupHasPendingContent = true;');
    // 执行开始要立刻刷新，避免流式中无状态、结束后才补上脉冲
    expect(fnBody(modSrc, 'async function sendRequest')).toContain('schedulePopupScrollButtonUpdate();');
    expect(fnBody(modSrc, 'function updatePopupContent')).toContain('schedulePopupScrollButtonUpdate();');
    expect(cssSrc).toContain('.selection-answer-popup .sap-scroll-bottom-badge.active');
    expect(cssSrc).toContain('.selection-answer-popup .sap-scroll-bottom-badge.pulsing');
    expect(cssSrc).toContain('@keyframes badgePulse');
    // 左右贴边尺度与主会话对齐（6px + 内容区 12px 内边距 ≈ 主会话 20px）
    // 贴底尺度参考主会话：抵消内容区下内边距，按钮距底部边框约 8px
    expect(cssSrc).toContain('bottom: -2px;');
    expect(cssSrc).toContain('.selection-answer-popup .sap-scroll-bottom-btn.pos-left { left: 6px;');
    expect(cssSrc).toContain('.selection-answer-popup .sap-scroll-bottom-btn.pos-right { left: auto; right: 6px;');
  });

  it('跳转主会话按钮：当前已在主会话时隐藏，切走后才显示', () => {
    const body = fnBody(modSrc, 'function updateSessionJumpButton');
    expect(body).toContain('state.activeSessionId !== sourceSessionId');
    expect(body).toContain("btn.style.display = canJump ? '' : 'none'");
    expect(modSrc).toContain("document.addEventListener('session-switched', updateSessionJumpButton");
    expect(fnBody(modSrc, 'async function jumpToSourceSession')).toContain("await import('./session-manager-ui.js')");
    expect(modSrc).toContain('class="sap-jump-btn"');
    expect(cssSrc).toContain('.selection-answer-popup .sap-jump-btn');
  });

  it('每轮完成即留存，只保存已完成轮次且不重复存原图/文件正文', () => {
    const doneBody = fnBody(modSrc, 'function handleStreamMessage');
    expect(doneBody).toContain('recordDirty = true;');
    expect(doneBody).toContain('persistCustomQaRecord();');
    const serializeBody = fnBody(modSrc, 'function serializeTurnForRecord');
    expect(serializeBody).toContain('if (!turn?.completed || !turn.answer) return null;');
    expect(serializeBody).toContain('compressedUrl: img?.compressedUrl || img?.dataUrl');
    expect(serializeBody).not.toContain('originalUrl');
    const buildBody = fnBody(modSrc, 'function buildCustomQaRecord');
    expect(buildBody).toContain('parentSessionId: sourceSessionId');
    expect(buildBody).toContain('turns,');
    expect(fnBody(modSrc, 'function closePopup')).toContain('persistCustomQaRecord();');
    expect(modSrc).toContain('saveCustomQaSession(record)');
  });

  it('从收纳箱恢复记录：还原全部轮次与来源会话快照后继续问答', () => {
    expect(modSrc).toContain('export async function openPersistedCustomAskPopup');
    const openBody = fnBody(modSrc, 'function openRecord');
    expect(openBody).toContain('applySourceSnapshot(record.source || {})');
    expect(openBody).toContain('turns.forEach((turn) => restoreTurn(turn));');
    expect(openBody).toContain('rebuildPopupHistory()');
    const restoreBody = fnBody(modSrc, 'function restoreTurn');
    expect(restoreBody).toContain('appendPopupTurn(turn.question');
    expect(restoreBody).toContain('turnData.completed = !!turn.answer;');
  });

  it('主会话彻底删除时才级联清理自定义问答记录（回收站软删除保留）', () => {
    // 两处物理删除路径都必须级联：彻底删除 + 回收站过期清理
    const deleteBody = fnBody(sessionStoreSrc, 'async function deleteStoreSession');
    expect(deleteBody).toContain('deleteCustomQaSessionsByParent(sessionId)');
    const purgeBody = fnBody(sessionStoreSrc, 'async function purgeExpiredTrash');
    expect(purgeBody).toContain('deleteCustomQaSessionsByParent(session.id)');
    // 软删除（trashSession）不动自定义问答
    const trashBody = fnBody(sessionStoreSrc, 'async function trashSession');
    expect(trashBody).not.toContain('deleteCustomQaSessionsByParent');
  });

  it('收纳箱新增「自定义问答」Tab，列表点击可恢复到浮层', () => {
    expect(htmlSrc).toContain('id="sessionStorageTabCustomQa"');
    expect(htmlSrc).toContain('id="sessionCustomQaList"');
    expect(sessionUiSrc).toContain("tab === 'customqa'");
    expect(sessionUiSrc).toContain('function renderCustomQaList');
    expect(sessionUiSrc).toContain('openPersistedCustomAskPopup(record.id)');
    expect(sessionUiSrc).toContain('deleteCustomQaSession(record.id)');
    expect(sessionUiSrc).toContain('session.customQaHint');
  });

  it('关闭浮层提示「已移入收纳箱」：有完整问答即提示（含预置指令首轮），转入对话不重复提示', () => {
    const closeBody = fnBody(modSrc, 'function closePopup');
    // 浮层会话（自定义问答、预置指令首轮、分叉窗口）+ 存在完整问答轮次时提示
    expect(closeBody).toContain('const showArchiveHint = !destroy && !options?.skipArchiveHint && hasPersistableTurns();');
    expect(closeBody).toContain("showToast(t('sidePanel.popupSavedToArchive'), 'info')");
    expect(fnBody(modSrc, 'function hasPersistableTurns')).toContain('turn.completed && turn.answer');
    // 转入对话自身已有 Toast，关闭时不再叠加留存提示
    expect(fnBody(modSrc, 'function handleTransferToChat')).toContain('closePopup({ skipArchiveHint: true })');
    expect(modSrc).toContain("popupSavedToArchive: '自定义问答已留存到「收纳箱 → 自定义问答」'");
  });

  it('按住 Ctrl/Cmd 点击关闭直接销毁：不落库并删除已留存记录，关闭按钮 title 带提示', () => {
    const ensureBody = fnBody(modSrc, 'function ensurePopupEl');
    expect(ensureBody).toContain('e.ctrlKey || e.metaKey ? { destroy: true } : undefined');
    const closeBody = fnBody(modSrc, 'function closePopup');
    expect(closeBody).toContain('const destroy = options?.destroy === true;');
    expect(closeBody).toContain('deletePersistedRecord(recordId)');
    const deleteBody = fnBody(modSrc, 'function deletePersistedRecord');
    expect(deleteBody).toContain('deleteCustomQaSession(id)');
    expect(deleteBody).toContain('pendingPersistPromises');
    expect(closeBody).toContain('const showDestroyHint = destroy && hasPersistableTurns();');
    expect(closeBody).toContain("t('sidePanel.popupDestroyed')");
    // 关闭按钮 title 提示快捷键销毁
    expect(modSrc).toContain("popupEl.querySelector('.sap-close').title = t('sidePanel.popupClose');");
    expect(modSrc).toContain("popupClose: '关闭（Ctrl/Cmd+点击直接销毁，不留存）'");
    expect(modSrc).toContain("popupClose: 'Close (Ctrl/Cmd+click to destroy without saving)'");
  });

  it('预置指令与分叉会话均参与留存：首轮回答完成或中断保留内容后即落库', () => {
    // 不再设置“未追问不归档”的门槛
    expect(modSrc).not.toContain('archiveEligible');
    const promptBody = fnBody(modSrc, 'function openPrompt');
    expect(promptBody).toContain('recordDirty = false;');
    const persistBody = fnBody(modSrc, 'function persistCustomQaRecord');
    expect(persistBody).toContain('if (!force && !recordDirty) return;');
    // 中断保留部分回答同样计为可归档轮次并落库
    const stopBody = fnBody(modSrc, 'function stopPopupTask');
    expect(stopBody).toContain('recordDirty = true;');
    expect(stopBody).toContain('persistCustomQaRecord();');
    expect(fnBody(modSrc, 'function openCustomAsk')).toContain('recordDirty = false;');
    expect(fnBody(modSrc, 'function openRecord')).toContain('recordId = record.id;');
  });
});

describe('自定义问答：操作数量展示与窗口持久化', () => {
  it('执行中在状态条展示操作数量，并按轮累计（只记数量不记明细）', () => {
    expect(modSrc).toContain('class="sap-status-count"');
    const stepBody = fnBody(modSrc, 'function updatePopupStep');
    expect(stepBody).toContain('currentTurnData.toolStepCount = (currentTurnData.toolStepCount || 0) + 1;');
    expect(stepBody).toContain('renderTurnSteps(currentTurnData)');
    expect(stepBody).toContain('renderPopupStatusStepCount()');
    // 历史摘要：每轮回答下方常驻「执行了 N 个操作」
    expect(fnBody(modSrc, 'function appendPopupTurn')).toContain('stepsEl.className = \'sap-turn-steps\'');
    const renderBody = fnBody(modSrc, 'function renderTurnSteps');
    expect(renderBody).toContain("t('sidePanel.popupTurnSteps'");
    expect(renderBody).toContain('if (count <= 0)');
    expect(cssSrc).toContain('.selection-answer-popup .sap-turn-steps {');
    expect(cssSrc).toContain('.selection-answer-popup .sap-status-count {');
    // 留存：只写 count，明细/工具参数不入库
    const serializeBody = fnBody(modSrc, 'function serializeTurnForRecord');
    expect(serializeBody).toContain('toolStepCount: turn.toolStepCount || 0');
    expect(serializeBody).not.toContain('toolArgs');
    const restoreBody = fnBody(modSrc, 'function restoreTurn');
    expect(restoreBody).toContain('turnData.toolStepCount = turn.toolStepCount || 0;');
    expect(restoreBody).toContain('renderTurnSteps(turnData)');
    expect(modSrc).toContain("popupTurnSteps: '执行了 {count} 个操作'");
  });

  it('已打开窗口落盘：按 recordId 记录收起状态、位置与尺寸，刷新后恢复', () => {
    expect(modSrc).toContain("const STORAGE_POPUP_WINDOWS = 'selectionPopupOpenWindows'");
    expect(fnBody(modSrc, 'function collectOpenPopupStates')).toContain('inst.getWindowState?.()');
    const persistBody = fnBody(modSrc, 'function persistOpenPopupStatesNow');
    expect(persistBody).toContain('chrome.storage.local.set({ [STORAGE_POPUP_WINDOWS]: collectOpenPopupStates() })');
    const restoreBody = fnBody(modSrc, 'async function restoreOpenPopupWindows');
    expect(restoreBody).toContain('getCustomQaSession(id)');
    expect(restoreBody).toContain('instance.openRecord(record, { focus: false })');
    expect(restoreBody).toContain('instance.restoreWindowState?.(state)');
    // 初始化时恢复；pagehide / 关窗时落盘
    expect(fnBody(modSrc, 'export function initSelectionAnswerPopup')).toContain('ensurePopupWindowsRestored()');
    expect(modSrc).toContain('persistOpenPopupStatesNow();');
    expect(fnBody(modSrc, 'function closePopup')).toContain('schedulePersistOpenPopupStates();');
    const snapshotBody = fnBody(modSrc, 'function getWindowState');
    expect(snapshotBody).toContain('recordId,');
    expect(snapshotBody).toContain('minimized,');
    expect(snapshotBody).toContain('detached,');
    // 收起态额外持久化展开锚点，刷新后展开仍回到原窗口位置
    expect(snapshotBody).toContain('windowLeft: minimized && preMinimizePos');
    expect(snapshotBody).toContain('miniDragged: minimized && miniDragged');
    const applyBody = fnBody(modSrc, 'function restoreWindowState');
    expect(applyBody).toContain('setMinimized(true)');
    expect(applyBody).toContain('preMinimizePos = { left: windowLeft, top: windowTop };');
    expect(applyBody).toContain('miniDragged = !!state.miniDragged;');
    expect(applyBody).toContain('clampPopupToViewport()');
  });

  it('最小化统一按窗口右上角原地收起（不再区分是否首次）', () => {
    const minBody = fnBody(modSrc, 'function setMinimized');
    // 收起前先量窗口矩形，胶囊右/顶边与窗口右上角对齐
    expect(minBody).toContain('const prevRect = target && !minimized ? popupEl.getBoundingClientRect() : null;');
    expect(minBody).toContain("popupEl.classList.add('sap-mini-detached')");
    expect(minBody).toContain('const anchorRight = prevRect ? prevRect.right');
    expect(minBody).toContain('popupEl.style.left = `${Math.round(anchorRight - capsuleWidth)}px`');
    expect(minBody).toContain('popupEl.getBoundingClientRect().width');
    // 展开反方向还原：回到收起前的窗口位置
    expect(minBody).toContain('if (prevRect) preMinimizePos = { left: prevRect.left, top: prevRect.top };');
    expect(minBody).toContain('popupEl.style.left = `${Math.round(preMinimizePos.left)}px`');
    expect(minBody).toContain('popupEl.style.top = `${Math.round(preMinimizePos.top)}px`');
    // 胶囊被拖动过：保持胶囊右上角不动，向左展开
    expect(minBody).toContain('if (preMinimizePos && !miniDragged) {');
    expect(minBody).toContain('const miniRect = !target && minimized ? popupEl.getBoundingClientRect() : null;');
    expect(minBody).toContain('} else if (miniRect) {');
    expect(minBody).toContain('popupEl.style.top = `${Math.round(miniRect.top)}px`');
    expect(minBody).toContain('const expandedWidth = popupEl.getBoundingClientRect().width || 0;');
    expect(minBody).toContain('popupEl.style.left = `${Math.round(miniRect.right - expandedWidth)}px`');
    expect(minBody).toContain('miniDragged = false;');
    expect(fnBody(modSrc, 'function initDrag')).toContain('miniDragged = true;');
    // 不再按「是否拖拽过」分支：首次也原地收起
    expect(minBody).not.toContain('windowMoved');
    expect(modSrc).not.toContain('windowMoved');
    // 贴视口右上角的 CSS 规则保留为兜底（无显式坐标时使用）
    expect(cssSrc).toContain('.selection-answer-popup.sap-minimized:not(.sap-mini-detached)');
    expect(cssSrc).toContain('  top: 8px !important;\n  right: 8px !important;');
  });

  it('双行指令/技能内容被省略时，悬停用 title 展示完整文本', () => {
    const promptMgrSrc = readFileSync(resolve(process.cwd(), 'src/side_panel/prompt-manager.js'), 'utf8');
    const skillSelSrc = readFileSync(resolve(process.cwd(), 'src/side_panel/skill-selector.js'), 'utf8');
    // 主会话：指令首行编码 + 次行内容、技能名称 + 描述都有 title
    expect(promptMgrSrc).toContain('class="prompt-item-content" title="${escapeAttr(p.content || \'\')}"');
    expect(promptMgrSrc).toContain('class="prompt-item-content" title="${escapeAttr(s.description)}"');
    expect(promptMgrSrc).toContain('class="prompt-item-code" title="${escapeAttr(s.name || \'\')}"');
    expect(skillSelSrc).toContain('class="skill-list-item-name" title="${escapeAttr(skill.name)}"');
    expect(skillSelSrc).toContain('class="skill-list-item-desc" title="${escapeAttr(desc)}"');
    // 自定义问答浮层：同口径
    expect(modSrc).toContain('class="prompt-item-content" title="${escapeAttr(prompt.content || \'\')}"');
    expect(modSrc).toContain('class="prompt-item-content" title="${escapeAttr(skill.description)}"');
    expect(modSrc).toContain('class="prompt-item-code" title="${escapeAttr(skill.name || \'\')}"');
  });

  it('自定义问答的 / 弹窗：点击选择器以外区域即收起，不必删掉触发符', () => {
    const body = fnBody(modSrc, 'function initAskInput');
    expect(body).toContain("popupEl?.querySelector('.sap-prompt-selector')");
    expect(body).toContain('if (selector.contains(e.target)) return;');
    expect(body).toContain('hidePopupPromptSelector();');
    expect(body).toContain('{ signal: instanceAbort?.signal }');
  });
});

describe('自定义问答：用户消息操作、浮层内划词与逐级浮层', () => {
  it('已发送用户问题气泡支持复制/编辑/删除；编辑回填输入框且不删原轮次，删除整轮后重建历史', () => {
    expect(modSrc).toContain('createQuestionActions(turnData)');
    const createBody = fnBody(modSrc, 'function createQuestionActions');
    expect(createBody).toContain('sap-turn-q-copy');
    expect(createBody).toContain('sap-turn-q-edit');
    expect(createBody).toContain('sap-turn-q-del');
    expect(createBody).toContain('copyTurnQuestion');
    expect(createBody).toContain('handleEditQuestion');
    expect(createBody).toContain('handleDeleteTurn');
    const editBody = fnBody(modSrc, 'function handleEditQuestion');
    expect(editBody).toContain("input.value = turnData.question || ''");
    expect(editBody).toContain('popupImages = (turnData.images || [])');
    expect(editBody).toContain('renderPopupAttachments()');
    expect(editBody).not.toContain('popupTurns.pop');
    const delBody = fnBody(modSrc, 'function handleDeleteTurn');
    expect(delBody).toContain('window.showCustomConfirm');
    expect(delBody).toContain('popupTurns.splice(index, 1)');
    expect(delBody).toContain('rebuildPopupHistory()');
    expect(delBody).toContain('persistCustomQaRecord()');
    expect(cssSrc).toContain('.selection-answer-popup .sap-turn-q-actions');
  });

  it('浮层内划词复用主会话菜单：指令/自定义问答逐级开新浮窗，添加到对话追加到当前浮层上下文', () => {
    const showBody = fnBody(modSrc, 'function openSelectionContextMenu');
    expect(showBody).toContain('p.enabledInMenu === true');
    expect(showBody).toContain('openNestedPromptFromSelection');
    expect(showBody).toContain('openNestedCustomAskFromSelection');
    expect(showBody).toContain("t('sidePanel.addToConversationMenuItem')");
    // 右侧对话图标语义统一为「在当前会话中执行」：主会话在主会话执行，浮层在浮层自身会话执行
    expect(showBody).toContain('menu-item-chat-btn');
    expect(showBody).toContain("t('sidePanel.sendToChatTooltip')");
    expect(showBody).toContain('executePromptInCurrentPopup');
    const execBody = fnBody(modSrc, 'function executePromptInCurrentPopup');
    expect(execBody).toContain("currentQuestion = prompt.content || ''");
    expect(execBody).toContain('pendingPromptSelection = {');
    // 选中内容不放进输入区 chips，而是作为本轮引用内容随问题展示在历史气泡里
    expect(execBody).not.toContain('addPopupSelectionEntry');
    expect(execBody).toContain('sendRequest()');
    expect(fnBody(modSrc, 'function appendPopupTurn')).toContain('sap-turn-q-quote');
    expect(fnBody(modSrc, 'function sendRequest')).toContain('quotedSelection: turnQuoteSelection');
    expect(cssSrc).toContain('.selection-answer-popup .sap-turn-q-quote');
    const nested = fnBody(modSrc, 'function openNestedPromptFromSelection');
    expect(nested).toContain('getSourceSnapshot()');
    expect(nested).toContain('openSelectionAnswerPopup(prompt, selectedText, x, y, rangeSnapshot, { source })');
    const nestedCustom = fnBody(modSrc, 'function openNestedCustomAskFromSelection');
    expect(nestedCustom).toContain('openSelectionCustomAskPopup(selectedText, x, y, rangeSnapshot, { source })');
    // 子浮窗继承来源快照（会话/助手/模型），不继承父级问答历史
    expect(fnBody(modSrc, 'function openPrompt')).toContain('applySourceSnapshot(options.source)');
    expect(fnBody(modSrc, 'function openCustom(')).toContain('applySourceSnapshot(options.source)');
    const initBody = fnBody(modSrc, 'function initPopupSelectionMenu');
    expect(initBody).toContain('if (state.enableSelectionQuery)');
    expect(initBody).toContain('addPopupSelectionEntry');
    expect(fnBody(modSrc, 'function addSelectedTextToPopupContext')).toContain('addPopupSelectionEntry');
    expect(fnBody(modSrc, 'function syncPopupSelectionContext'))
      .toContain("currentSelectedText = textParts.join('\\n\\n---\\n\\n')");
    expect(cssSrc).toContain('.selection-answer-popup .sap-selection-chips');
    // 追加的选中上下文只作用于本轮：发送后清除输入框上方 chips，且重新生成/转入对话仍能取到该轮快照
    const sendBody = fnBody(modSrc, 'function sendRequest');
    expect(sendBody).toContain('currentTurnData.selectedTextSnapshot = currentSelectedText;');
    expect(sendBody).toContain('clearPopupSelectionExtras();');
    expect(sendBody).toContain('syncPopupSelectionContext();');
    expect(fnBody(modSrc, 'function handleRegenerateTurn')).toContain('turnData.selectedTextSnapshot');
    // Esc 先收起划词菜单，再关闭浮窗
    expect(fnBody(modSrc, 'function handleEscapeKey')).toContain('inst?.handleEscape?.()');
  });

  it('浮层内选中内容可提取所在轮次原文作为上下文', () => {
    const answer = document.createElement('div');
    answer.className = 'sap-turn-answer';
    answer.textContent = '浮层回答中包含关键术语耗散结构。';
    document.body.appendChild(answer);
    const textNode = answer.firstChild;
    const start = answer.textContent.indexOf('耗散结构');
    const range = document.createRange();
    range.setStart(textNode, start);
    range.setEnd(textNode, start + 4);
    const r = extractSelectionContext(range, '耗散结构');
    expect(r.context).toBe(answer.textContent);
    expect(r.truncated).toBe(false);
  });
});

describe('自定义问答：支持 fork 会话（独立浮层窗口）', () => {
  it('每轮回答操作条支持分叉：复制到此条消息为止并作为新的自定义问答窗口打开', () => {
    const createBody = fnBody(modSrc, 'function createTurnActions');
    expect(createBody).toContain('sap-turn-action sap-turn-fork');
    expect(createBody).toContain('sidePanel.popupFork');
    expect(createBody).toContain('handleForkTurn(turnData)');
    const forkBody = fnBody(modSrc, 'async function handleForkTurn');
    expect(forkBody).toContain('popupTurns.slice(0, index + 1)');
    expect(forkBody).toContain('map(serializeTurnForRecord)');
    expect(forkBody).toContain('popupForkSuffix');
    expect(forkBody).toContain('forkMetadata');
    expect(forkBody).toContain('saveCustomQaSession(forkedRecord)');
    expect(forkBody).toContain('openForkedRecordPopup(forkedRecord');
    // 所有浮层会话均参与留存，分叉窗口始终立即写入归档区
    expect(forkBody).not.toContain('sourceArchivable');
    expect(forkBody).toContain('openForkedRecordPopup(forkedRecord, anchorRect)');
    const openForkedBody = fnBody(modSrc, 'function openForkedRecordPopup');
    expect(openForkedBody).toContain('createPopupInstance()');
    expect(openForkedBody).toContain('instance.openRecord(record, { anchorRect })');
    // 分叉窗口沿用带「- 分叉」的记录标题与分叉元信息；继续发消息后标题跟随新问题且不再追加后缀
    const buildBody = fnBody(modSrc, 'function buildCustomQaRecord');
    expect(buildBody).toContain('const latestQuestion = (turns[turns.length - 1].question');
    expect(buildBody).toContain("latestQuestion === String(forkMetadata.upToQuestion || '').trim()");
    expect(buildBody).toContain('${baseTitle} - ${t(\'sidePanel.popupForkSuffix\')}');
    expect(buildBody).toContain('forkMetadata ? { forkMetadata }');
    const openRecordBody = fnBody(modSrc, 'function openRecord');
    expect(openRecordBody).toContain('recordTitle = record.title ||');
    expect(openRecordBody).toContain('isInitialFork && recordTitle ? recordTitle : buildPopupTitleForQuestion(restoredQuestion)');
    expect(openRecordBody).toContain('recordId = record.id;');
    expect(openRecordBody).toContain('schedulePersistOpenPopupStates();');
    expect(openRecordBody).not.toContain('isDraft');
    // 预置指令、自定义问答与分叉窗口继续追问时标题统一跟随最新问题，不再追加「- 分叉」后缀
    const helperBody = fnBody(modSrc, 'function buildPopupTitleForQuestion');
    expect(helperBody).toContain("return String(question || '').trim() || t('sidePanel.popupCustomTitle');");
    expect(helperBody).not.toContain('popupForkSuffix');
    expect(fnBody(modSrc, 'function submitQuestion')).toContain('setPopupTitle(buildPopupTitleForQuestion(question));');
    const sendBody2 = fnBody(modSrc, 'async function sendRequest');
    expect(sendBody2).toContain('buildPopupTitleForQuestion(currentQuestion)');
    // 重新生成保留当前标题（初始分叉仍保留「- 分叉」）
    expect(sendBody2).toContain('popupTitleText || buildPopupTitleForQuestion(currentQuestion)');
  });
});

describe('自定义问答：页面截图（整页 / 区域）', () => {
  it('输入区提供截图按钮与整页/区域菜单，截图结果附加到浮层图片附件', () => {
    expect(modSrc).toContain('class="sap-screenshot-btn"');
    expect(modSrc).toContain('sidePanel.popupScreenshot');
    expect(modSrc).toContain('sidePanel.popupScreenshotFull');
    expect(modSrc).toContain('sidePanel.popupScreenshotRegion');
    const initBody = fnBody(modSrc, 'function initPopupScreenshot');
    expect(initBody).toContain('openShotMenu(btn)');
    expect(fnBody(modSrc, 'function openShotMenu')).toContain('btn.dataset.shotKind = item.kind');
    const runBody = fnBody(modSrc, 'async function runPopupCapture');
    expect(runBody).toContain("import('./image-helpers.js')");
    expect(runBody).toContain('captureFullPageScreenshotBlob()');
    expect(runBody).toContain('captureRegionScreenshotBlob()');
    expect(runBody).toContain('addPopupImage(blob)');
    // 执行中禁用、图片识别关闭时隐藏（与主会话一致）
    expect(fnBody(modSrc, 'function updateSendState')).toContain('screenshotBtn.disabled = isStreaming');
    expect(fnBody(modSrc, 'function updateSendState')).toContain("screenshotBtn.style.display = state.enableImageInput ? '' : 'none'");
    expect(cssSrc).toContain('.selection-answer-popup .sap-screenshot-btn');
    expect(cssSrc).toContain('.selection-answer-popup .sap-shot-menu');
  });
});

describe('自定义问答：左侧问题列表定位（参考主会话）', () => {
  it('左侧提供问题把手与问题列表，悬停展开/可钉住，点击条目定位到对应轮次', () => {
    expect(modSrc).toContain('class="sap-nav"');
    expect(modSrc).toContain('class="sap-nav-handle"');
    expect(modSrc).toContain('class="sap-nav-panel"');
    expect(modSrc).toContain('class="sap-nav-list"');
    const renderBody = fnBody(modSrc, 'function renderPopupQuestionNav');
    expect(renderBody).toContain('buildNavDensityBuckets(total, POPUP_NAV_RAIL_HEIGHT)');
    expect(renderBody).toContain('data-turn-index="${index}"');
    expect(renderBody).toContain('sidePanel.popupNavTitle');
    expect(fnBody(modSrc, 'function initPopupQuestionNav')).toContain('setPopupNavPinned(!popupNavPinned)');
    expect(fnBody(modSrc, 'function scrollPopupToTurn')).toContain("behavior: 'smooth'");
    expect(fnBody(modSrc, 'function updatePopupNavActive')).toContain('popupNavBuckets.findIndex');
    expect(fnBody(modSrc, 'function showTurnActions')).toContain('renderPopupQuestionNav();');
    expect(fnBody(modSrc, 'function updatePopupScrollButton')).toContain('updatePopupNavActive();');
    expect(fnBody(modSrc, 'function clearPopupTurns')).toContain('renderPopupQuestionNav();');
    expect(cssSrc).toContain('.selection-answer-popup .sap-nav-handle');
    expect(cssSrc).toContain('.selection-answer-popup .sap-nav-panel');
    expect(cssSrc).toContain('.selection-answer-popup .sap-nav-item.current');
    expect(cssSrc).toContain('.selection-answer-popup.sap-minimized .sap-nav');
  });

  it('问题列表条目悬停显示操作按钮：复制/带入输入框/分叉/删除，fork 基于该轮 AI 回答分叉', () => {
    const renderBody = fnBody(modSrc, 'function renderPopupQuestionNav');
    expect(renderBody).toContain('buildPopupNavActionsHtml(turn)');
    expect(renderBody).toContain('sap-nav-item-actions');
    const actionsBody = fnBody(modSrc, 'function buildPopupNavActionsHtml');
    expect(actionsBody).toContain("key: 'copy'");
    expect(actionsBody).not.toContain("key: 'edit'");
    expect(actionsBody).toContain("key: 'insert'");
    expect(actionsBody).toContain("key: 'fork'");
    expect(actionsBody).toContain("key: 'del'");
    expect(actionsBody).toContain('turn?.completed && turn.answer');
    expect(actionsBody).toContain('sidePanel.popupNavInsert');
    expect(actionsBody).toContain('sidePanel.popupNavFork');
    const handleBody = fnBody(modSrc, 'function handlePopupNavAction');
    expect(handleBody).toContain('copyTurnQuestion(turnData, btn)');
    expect(handleBody).toContain('handleEditQuestion(turnData)');
    expect(handleBody).toContain('handleForkTurn(turnData)');
    expect(handleBody).toContain('handleDeleteTurn(turnData)');
    // 分叉包含当前轮问答（含 AI 回答），而非只复制用户问题
    const forkBody = fnBody(modSrc, 'async function handleForkTurn');
    expect(forkBody).toContain('popupTurns.slice(0, index + 1)');
    expect(fnBody(modSrc, 'function serializeTurnForRecord')).toContain('if (!turn?.completed || !turn.answer) return null;');
    const initBody = fnBody(modSrc, 'function initPopupQuestionNav');
    expect(initBody).toContain("e.target.closest?.('.sap-nav-action')");
    expect(initBody).toContain("handlePopupNavAction(actionBtn.dataset.navAction, popupTurns[index], actionBtn)");
    expect(initBody).toContain("e.key !== 'Enter' && e.key !== ' '");
    expect(cssSrc).toContain('.selection-answer-popup .sap-nav-item-actions');
    expect(cssSrc).toContain('.selection-answer-popup .sap-nav-item:hover .sap-nav-item-actions');
    expect(cssSrc).toContain('.selection-answer-popup .sap-nav-item:focus-visible .sap-nav-item-actions');
    expect(cssSrc).toContain('.selection-answer-popup .sap-nav-item:has(.sap-nav-action:focus-visible) .sap-nav-item-actions');
    expect(cssSrc).toContain('.selection-answer-popup .sap-nav-action-del:hover');
    expect(modSrc).toContain("popupNavInsert: '带入输入框'");
    expect(modSrc).toContain("popupNavFork: '基于该问答分叉会话（含此轮 AI 回答）'");
  });
});
