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

function fnBody(src, name) {
  const start = src.indexOf(name);
  return src.slice(start, src.indexOf('\n}\n', start));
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
    const actionsBody = modSrc.slice(modSrc.indexOf('function createTurnActions'), modSrc.indexOf('\n}\n', modSrc.indexOf('function createTurnActions')));
    expect(actionsBody).toContain('token-usage-tag sap-turn-token');
    expect(actionsBody).toContain('showTokenPopup(turnData.tokenUsage, tokenTag,');
    expect(actionsBody).toContain('providerProfileId: turnData.providerProfileId || \'\'');
    expect(actionsBody).toContain('model: turnData.modelName || \'\'');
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
    expect(toolBody).toContain('sendDone(content, result.usage || null)');
    expect(toolBody).toContain('usage = null');
  });
});

describe('转入对话：全屏阅读下先退出全屏（接线守卫）', () => {
  const fnStart = modSrc.indexOf('function handleTransferToChat');
  const fnBody = modSrc.slice(fnStart, modSrc.indexOf('\n}\n', fnStart));

  it('模块静态引入全屏开关与退出（message-fullscreen 只依 logger/i18n，不成环）', () => {
    expect(modSrc).toContain("import { isFullscreenActive, closeMessageFullscreen } from './message-fullscreen.js';");
  });

  it('退出全屏在结果早退之后、写入对话流之前', () => {
    expect(fnStart).toBeGreaterThan(-1);
    expect(fnBody).toContain('if (isFullscreenActive()) {');
    expect(fnBody).toContain('if (!answerText || !questionText) return;');
    expect(fnBody.indexOf('if (!answerText || !questionText) return;')).toBeLessThan(fnBody.indexOf('if (isFullscreenActive())'));
    expect(fnBody.indexOf('if (isFullscreenActive())')).toBeLessThan(fnBody.indexOf("import('./chat-manager.js')"));
  });

  it('只在转入真正发生时才退全屏：复制/重新生成/关闭三条路径不引入退出', () => {
    for (const name of ['function handleCopy', 'function closePopup', 'function sendRequest']) {
      const start = modSrc.indexOf(name);
      const body = modSrc.slice(start, modSrc.indexOf('\n}\n', start));
      expect(body, `${name} 不应退全屏`).not.toContain('closeMessageFullscreen');
    }
  });
});

describe('自定义问答：先输入再发送（接线守卫）', () => {
  it('导出自定义问答入口，且打开时不立即发起请求（只准备上下文）', () => {
    expect(modSrc).toContain('export function openSelectionCustomAskPopup');
    const start = modSrc.indexOf('function openCustomAsk');
    const body = modSrc.slice(start, modSrc.indexOf('\n}\n', start));
    expect(body).toContain('extractSelectionContext');
    expect(body).not.toContain('chrome.runtime.sendMessage');
    expect(body).toContain('focusInput()');
  });

  it('Enter 发送 / Shift+Enter 换行，并对中文输入法组词回车兜底', () => {
    const start = modSrc.indexOf('function initAskInput');
    const body = modSrc.slice(start, modSrc.indexOf('\n}\n', start));
    expect(body).toContain("e.key !== 'Enter' || e.shiftKey");
    expect(body).toContain('composing');
    expect(body).toContain('submitQuestion');
    expect(modSrc).toContain("input.addEventListener('compositionstart'");
    expect(modSrc).toContain("input.addEventListener('compositionend'");
  });

  it('预置提问与自定义提问共用同一条请求链路（buildPopupMessages 取 currentQuestion）', () => {
    const start = modSrc.indexOf('function sendRequest');
    const body = modSrc.slice(start, modSrc.indexOf('\n}\n', start));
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
    expect(modSrc).toContain('sap-turn-action sap-turn-transfer');
    expect(modSrc).toContain('sap-turn-action sap-turn-regen');
    expect(fnBody(modSrc, 'function createTurnActions')).toContain("actions.className = 'sap-turn-actions'");
    const showActionsBody = fnBody(modSrc, 'function showTurnActions');
    expect(showActionsBody).toContain("const regenBtn = turn.actionsEl.querySelector('.sap-turn-regen');");
    expect(showActionsBody).toContain("regenBtn.style.display = (isLatest && turn.completed) ? '' : 'none';");
    // 重新生成只允许针对最新一轮：仅移除最后一轮，保留之前的问答流
    const regenBody = fnBody(modSrc, 'function handleRegenerateTurn');
    expect(regenBody).toContain('const index = popupTurns.indexOf(turnData);');
    expect(regenBody).toContain('if (index === -1 || index !== popupTurns.length - 1) return;');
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
    // 加载/执行中提示带动态旋转图标
    expect(appendBody).toContain('class="sap-loading-spinner"');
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
    expect(resizeBody).toContain("document.addEventListener('mouseup', stopResize)");
    const closeBody = fnBody(modSrc, 'function closePopup');
    expect(closeBody).toContain("popupEl.classList.remove('show', 'sap-resized', 'resizing')");
    expect(closeBody).toContain("popupEl.style.width = ''");
    expect(closeBody).toContain("popupEl.style.height = ''");
    // 样式：缩放热区、内容区随高度撑开、全屏隐藏热区并用 inset 撑满（不保留内联高度）
    expect(cssSrc).toContain('.selection-answer-popup .sap-resize-handle');
    expect(cssSrc).toContain('.selection-answer-popup .sap-resize-se');
    expect(cssSrc).toContain('.selection-answer-popup.sap-resized .sap-body');
    expect(cssSrc).toContain('.selection-answer-popup.panel-fullscreen .sap-resize-handle');
    expect(cssSrc).toContain('.selection-answer-popup.panel-fullscreen {\n  inset: 8px !important;\n  width: auto !important;\n  height: auto !important;');
    expect(cssSrc).toContain('.selection-answer-popup.show {\n  display: flex;\n  flex-direction: column;\n}');
  });

  it('工具执行阶段只向浮层推送“当前步骤”轻量文案（思考中 / 正在调用工具），不展示完整执行过程', () => {
    // react-loop：仅通过可选 onStep 回调通知步骤，不影响主会话执行日志
    expect(reactSrc).toContain('function notifyStep(step)');
    expect(reactSrc).toContain("notifyStep({ kind: 'thinking' });");
    expect(reactSrc).toContain("notifyStep({ kind: 'tool', toolName });");
    expect(reactSrc).toContain("if (isSubtask || typeof options?.onStep !== 'function') return;");
    // 后台浮层工具请求：透传步骤并广播 SIDEPANEL_POPUP_STREAM_STEP
    expect(bgSrc).toContain('onStep: (step) => {');
    expect(bgSrc).toContain("type: 'SIDEPANEL_POPUP_STREAM_STEP'");
    expect(bgSrc).toContain('kind: step.kind');
    // 浮层：收到步骤后仅更新当前加载行文案，不影响最终答案
    expect(modSrc).toContain("message.type === 'SIDEPANEL_POPUP_STREAM_STEP'");
    const stepBody = fnBody(modSrc, 'function updatePopupStep');
    expect(stepBody).toContain("message.kind === 'tool' && message.toolName");
    expect(stepBody).toContain("message.kind === 'thinking'");
    expect(stepBody).toContain("loading.querySelector('.sap-loading-text')");
    expect(stepBody).not.toContain('popupExecutingLabel');
    expect(stepBody).toContain("text = t('sidePanel.popupStepTool', { name: message.toolName });");
    expect(stepBody).toContain("text = t('sidePanel.popupStepThinking');");
    expect(modSrc).toContain("popupStepThinking: '思考中...'");
    expect(modSrc).toContain("popupStepTool: '正在调用 {name}'");
    // 初始加载文案兜底：步骤事件到达前仍显示“执行中.../思考中...”，不会只有光秃秃的图标
    expect(modSrc).toContain("withTools ? t('sidePanel.popupExecuting') : null");
    expect(modSrc).toContain("loadingText || t('sidePanel.popupLoading')");
    expect(cssSrc).toContain('.selection-answer-popup .sap-loading-text');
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

  it('$ 工作目录文件选择器内置搜索框：支持直接输入关键词搜索并将焦点交给搜索框', () => {
    expect(modSrc).toContain('class="sap-file-search-input"');
    expect(modSrc).toContain("popupFileSearchPlaceholder: '搜索工作目录文件...'");
    expect(modSrc).toContain("popupFileSearchPlaceholder: 'Search workspace files...'");
    expect(modSrc).toContain("fileSearchInput.addEventListener('input', () => {");
    expect(modSrc).toContain('refreshPopupFileSelector(fileSearchInput.value);');
    expect(modSrc).toContain("fileSearchInput.addEventListener('keydown', (e) => {");
    expect(modSrc).toContain("if (e.key === 'Enter' && !e.isComposing && popupFileIndex >= 0) {");
    expect(modSrc).toContain('searchInput.focus();');
    expect(modSrc).toContain("if (searchInput) searchInput.value = '';");
    expect(modSrc).toContain('fileSearchInput.placeholder = t(\'sidePanel.popupFileSearchPlaceholder\');');
    expect(cssSrc).toContain('.selection-answer-popup .sap-file-search {');
    expect(cssSrc).toContain('.selection-answer-popup .sap-file-search-input');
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
    expect(fnBody(modSrc, 'function renderPopupPromptSelector')).toContain('state.customPrompts');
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

  it('预置提问的浮层在答案出来后露出追问输入框', () => {
    const doneIdx = modSrc.indexOf("message.type === 'SIDEPANEL_POPUP_STREAM_DONE'");
    expect(doneIdx).toBeGreaterThan(-1);
    const tail = modSrc.slice(doneIdx, doneIdx + 1200);
    expect(tail).toContain("if (!isCustomMode) popupEl.classList.add('show-input')");
  });
});

describe('自定义问答：允许使用工具（接线守卫）', () => {
  it('浮层含工具开关且默认关闭，仅在自定义输入区展开时展示', () => {
    expect(modSrc).toContain('class="sap-tools-checkbox"');
    expect(modSrc).toContain('class="sap-switch-track"');
    expect(modSrc).toContain('class="sap-input-toolbar"');
    expect(modSrc).toContain('class="sap-input-toolbar-left"');
    expect(modSrc).not.toContain('class="sap-tools-row"');
    expect(modSrc).toContain('let useTools = false;');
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
    expect(body).toContain('getApiParams()');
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
    expect(modSrc).toContain("popupEl.querySelector('.sap-close').addEventListener('click', closePopup)");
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
    expect(tail).toContain('rebuildPopupHistory();');
    expect(tail).toContain('showTurnActions();');
    const rebuildBody = fnBody(modSrc, 'function rebuildPopupHistory');
    expect(rebuildBody).toContain("pairs.push({ role: 'user', content: turn.userContent })");
    expect(rebuildBody).toContain("pairs.push({ role: 'assistant', content: turn.answer })");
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
    expect(fnBody(modSrc, 'function openSelectionAnswerPopup')).toContain('resetPopupHistory()');
  });

  it('任务执行中关闭浮层先确认，确认后中断任务并关闭', () => {
    const closeBody = fnBody(modSrc, 'function closePopup');
    expect(closeBody).toContain('if (isStreaming && !options?.skipConfirm)');
    expect(closeBody).toContain('window.showCustomConfirm');
    expect(closeBody).toContain("t('sidePanel.popupCloseRunningTitle')");
    expect(closeBody).toContain("t('sidePanel.popupCloseRunningMessage')");
    expect(closeBody).toContain('closePopup({ skipConfirm: true })');
    expect(closeBody).toContain("type: 'CANCEL_REACT'");
    expect(modSrc).toContain("popupCloseRunningTitle: '任务执行中'");
    expect(modSrc).toContain("popupCloseRunningTitle: 'Task in progress'");
  });

  it('面板关闭时取消仍在跑的浮层任务，避免后台幽灵执行工具', () => {
    const init = fnBody(modSrc, 'function initSelectionAnswerPopup');
    expect(init).toContain("addEventListener('pagehide'");
    expect(init).toContain('isEphemeralSessionId(currentSessionId)');
    expect(init).toContain("type: 'CANCEL_REACT'");
  });

  it('浮层执行中支持中断：思考条最右侧中断按钮 + 发送按钮切换为终止按钮', () => {
    const appendBody = fnBody(modSrc, 'function appendPopupTurn');
    expect(appendBody).toContain('class="sap-loading-stop"');
    expect(appendBody).toContain("querySelector('.sap-loading-stop')");
    expect(appendBody).toContain('stopPopupTask');
    expect(appendBody).toContain('isActive: true');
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
