// @vitest-environment jsdom
// message-speech.unit.test.js - AI 回复语音朗读
//
// 覆盖：已渲染 Markdown DOM 的口播抽取（代码/表格/图表/图片以提示语占位、
// 链接只读文字、去裸 URL、连续同类省略去重）、值得朗读门控、长文本分片、
// 按钮显隐，以及基于假 speechSynthesis 的播放/暂停/继续/切换打断状态机。
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  buildSpeechScript,
  extractSpeechFromMessage,
  isWorthSpeaking,
  splitSpeechChunks,
  createSpeakButton,
  resetSpeakButton,
  toggleSpeech,
  stopSpeech,
  stopSpeechWithin,
  isSpeechSupported,
} from '../../src/side_panel/message-speech.js';

class FakeUtterance {
  constructor(text) {
    this.text = text;
    this.lang = '';
    this.voice = null;
    this.onend = null;
    this.onerror = null;
  }
}

function installFakeSpeech() {
  const spoken = [];
  const synth = {
    spoken,
    cancelCount: 0,
    pauseCount: 0,
    resumeCount: 0,
    speak(utter) { spoken.push(utter); },
    cancel() { this.cancelCount += 1; },
    pause() { this.pauseCount += 1; },
    resume() { this.resumeCount += 1; },
    getVoices() { return [{ lang: 'zh-CN', name: 'Fake zh' }, { lang: 'en-US', name: 'Fake en' }]; },
  };
  globalThis.speechSynthesis = synth;
  globalThis.SpeechSynthesisUtterance = FakeUtterance;
  return synth;
}

const LONG_PROSE = '这是一段用于朗读测试的中文正文，内容足够长，能够通过阈值判断，并且包含完整的句子。';

function makeMessage(html = `<div class="markdown-body"><p>${LONG_PROSE}</p></div>`) {
  const msg = document.createElement('div');
  msg.className = 'message assistant';
  msg.innerHTML = html;
  document.body.appendChild(msg);
  return msg;
}

const origSynth = globalThis.speechSynthesis;
const origUtter = globalThis.SpeechSynthesisUtterance;

beforeEach(() => {
  document.body.innerHTML = '';
  stopSpeech();
  delete globalThis.speechSynthesis;
  delete globalThis.SpeechSynthesisUtterance;
});

afterEach(() => {
  stopSpeech();
  if (origSynth) globalThis.speechSynthesis = origSynth;
  else delete globalThis.speechSynthesis;
  if (origUtter) globalThis.SpeechSynthesisUtterance = origUtter;
  else delete globalThis.SpeechSynthesisUtterance;
});

describe('buildSpeechScript 播报文本抽取', () => {
  function renderFixture() {
    const root = document.createElement('div');
    root.className = 'markdown-body';
    root.innerHTML = `
      <h2>方案说明</h2>
      <p>这是第一段<strong>重点</strong>内容，参见<a href="https://example.com/doc">参考链接</a>，裸地址 https://raw.example.com/a 不应被念出。</p>
      <div class="code-block-container"><button class="code-copy-btn"></button><pre><code>const secret = 1;</code></pre></div>
      <div class="code-block-container"><pre><code>const another = 2;</code></pre></div>
      <div class="table-container-wrapper"><table><tr><td>表格单元格内容</td></tr></table></div>
      <div class="mermaid">graph TD; A-->B;</div>
      <p>结尾段落，<img alt="示意图" src="x.png">请看屏幕。</p>
      <ul><li>条目一</li><li>条目二</li></ul>
    `;
    return root;
  }

  it('只保留正文与链接文字，代码/表格/图表/图片替换为提示语', () => {
    const info = buildSpeechScript(renderFixture());
    expect(info.script).toContain('方案说明');
    expect(info.script).toContain('这是第一段重点内容');
    expect(info.script).toContain('参考链接');
    expect(info.script).toContain('条目一');
    expect(info.script).toContain('条目二');
    // 不可播内容不进入脚本
    expect(info.script).not.toContain('secret');
    expect(info.script).not.toContain('表格单元格内容');
    expect(info.script).not.toContain('graph TD');
    expect(info.script).not.toContain('example.com');
    expect(info.script).not.toContain('raw.example.com');
    // 明确告知省略，而不是静默跳过
    expect(info.script).toContain('（此处省略一段代码）');
    expect(info.script).toContain('（此处省略一个表格）');
    expect(info.script).toContain('（此处省略一个图表）');
    expect(info.script).toContain('（此处有一张图片）');
    expect(info.omissionCount).toBeGreaterThan(0);
    expect(info.proseChars).toBeGreaterThan(0);
    expect(info.omittedChars).toBeGreaterThan(0);
    expect(info.lang).toBe('zh');
  });

  it('连续同类省略块只提示一次', () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <p>${LONG_PROSE}</p>
      <div class="code-block-container"><pre><code>a</code></pre></div>
      <div class="code-block-container"><pre><code>b</code></pre></div>
      <p>代码之后的说明文字也足够长，确保脚本完整可读。</p>
    `;
    const info = buildSpeechScript(root);
    const hits = info.script.match(/（此处省略一段代码）/g) || [];
    expect(hits.length).toBe(1);
  });

  it('英文正文使用英文省略提示', () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <p>This is a sufficiently long English explanation for the speech test, with enough prose to be worth reading aloud.</p>
      <div class="code-block-container"><pre><code>console.log(1);</code></pre></div>
    `;
    const info = buildSpeechScript(root);
    expect(info.lang).toBe('en');
    expect(info.script).toContain('(code block omitted)');
    expect(info.script).not.toContain('console.log');
  });

  it('优先取最终回答，不把思考过程混进播报', () => {
    const msg = makeMessage(`
      <div class="process-history"><div class="markdown-body"><p>思考过程内容不应朗读</p></div></div>
      <div class="final-answer"><div class="markdown-body"><p>${LONG_PROSE}</p></div></div>
    `);
    const info = extractSpeechFromMessage(msg);
    expect(info.script).toContain('这是一段用于朗读测试');
    expect(info.script).not.toContain('思考过程内容');
  });
});

describe('isWorthSpeaking 按钮门控', () => {
  it('正文过短或只有纯代码不显示', () => {
    const short = document.createElement('div');
    short.innerHTML = '<p>太短了</p>';
    expect(isWorthSpeaking(buildSpeechScript(short))).toBe(false);

    const codeOnly = document.createElement('div');
    codeOnly.innerHTML = `
      <p>代码如下：</p>
      <div class="code-block-container"><pre><code>${'const x = 1;\n'.repeat(300)}</code></pre></div>
    `;
    expect(isWorthSpeaking(buildSpeechScript(codeOnly))).toBe(false);
  });

  it('有可读正文时显示，含代码块也不因占比被隐藏（省略处有提示语）', () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <p>${LONG_PROSE}</p>
      <div class="code-block-container"><pre><code>${'const x = 1;\n'.repeat(300)}</code></pre></div>
    `;
    expect(isWorthSpeaking(buildSpeechScript(root))).toBe(true);
  });
});

describe('splitSpeechChunks 长文本分片', () => {
  it('按行/句合并成不超过上限的分片，且不丢内容', () => {
    const script = '第一句。第二句！\n第三句；第四句';
    const chunks = splitSpeechChunks(script, 120);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(chunks.join('')).toBe('第一句。第二句！第三句；第四句');
  });

  it('超长句按上限切分，每片不超限', () => {
    const longLine = '甲乙丙丁戊己庚辛壬癸'.repeat(30);
    const chunks = splitSpeechChunks(longLine, 50);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every(c => c.length <= 50)).toBe(true);
    expect(chunks.join('')).toBe(longLine);
  });

  it('英文按 ! ? ; 分句时保留句间空格', () => {
    const script = 'Really? Yes! Wait; done.';
    const chunks = splitSpeechChunks(script, 120);
    expect(chunks.join('')).toBe(script);
  });

  it('空脚本返回空数组', () => {
    expect(splitSpeechChunks('')).toEqual([]);
  });
});

describe('createSpeakButton 朗读按钮', () => {
  it('不支持 Web Speech 时不创建按钮', () => {
    expect(isSpeechSupported()).toBe(false);
    const msg = makeMessage();
    expect(createSpeakButton(msg)).toBeNull();
  });

  it('值得朗读时创建纯图标+可访问标签按钮', () => {
    installFakeSpeech();
    const msg = makeMessage();
    const btn = createSpeakButton(msg);
    expect(btn).not.toBeNull();
    expect(btn.className).toBe('speech-btn');
    expect(btn.querySelectorAll('svg').length).toBe(3);
    expect(btn.querySelector('span').textContent).toBe('朗读');
    expect(btn.title).toBe('语音朗读回答');
    expect(btn.getAttribute('aria-label')).toBe('语音朗读回答');
    expect(btn.getAttribute('aria-pressed')).toBe('false');
  });

  it('短回答 / 纯代码回答不创建按钮', () => {
    installFakeSpeech();
    expect(createSpeakButton(makeMessage('<div class="markdown-body"><p>短</p></div>'))).toBeNull();
    const codeMsg = makeMessage(`
      <div class="markdown-body">
        <p>代码如下：</p>
        <div class="code-block-container"><pre><code>${'x'.repeat(3000)}</code></pre></div>
      </div>
    `);
    expect(createSpeakButton(codeMsg)).toBeNull();
  });

  it('iconOnly：只渲染图标，文案仅留在 title / aria-label（自定义问答操作条）', () => {
    installFakeSpeech();
    const msg = makeMessage();
    const btn = createSpeakButton(msg, 'sap-turn-action sap-turn-speech', { iconOnly: true });
    expect(btn).not.toBeNull();
    expect(btn.className).toBe('speech-btn sap-turn-action sap-turn-speech');
    expect(btn.querySelector('span')).toBeNull();
    expect(btn.querySelectorAll('svg').length).toBe(3);
    expect(btn.title).toBe('语音朗读回答');
    expect(btn.getAttribute('aria-label')).toBe('语音朗读回答');
  });

  it('resetSpeakButton 复用已有按钮：重绑点击并重置为可播放', () => {
    const synth = installFakeSpeech();
    const msg = makeMessage();
    const btn = document.createElement('button');
    btn.className = 'speech-btn speaking paused';
    btn.innerHTML = '<span>朗读</span>';
    msg.appendChild(btn);

    expect(resetSpeakButton(btn, msg)).toBe(btn);
    expect(btn.classList.contains('speaking')).toBe(false);
    expect(btn.classList.contains('paused')).toBe(false);
    expect(btn.title).toBe('语音朗读回答');

    btn.click();
    expect(synth.spoken.length).toBe(1);
    expect(btn.classList.contains('speaking')).toBe(true);
  });
});

describe('toggleSpeech 播放状态机', () => {
  it('点击开始朗读并逐片播放，结束后恢复空闲', () => {
    const synth = installFakeSpeech();
    const msg = makeMessage();
    const btn = createSpeakButton(msg);

    btn.click();
    expect(synth.spoken.length).toBe(1);
    expect(synth.spoken[0].lang).toBe('zh-CN');
    expect(synth.spoken[0].voice?.lang).toBe('zh-CN');
    expect(btn.classList.contains('speaking')).toBe(true);
    expect(btn.title).toBe('暂停朗读');
    expect(btn.getAttribute('aria-pressed')).toBe('true');

    // 触发第一条结束：脚本只有一行短句，应回到空闲
    synth.spoken[0].onend();
    expect(btn.classList.contains('speaking')).toBe(false);
    expect(btn.title).toBe('语音朗读回答');
    expect(btn.getAttribute('aria-pressed')).toBe('false');
  });

  it('播放中暂停，再从暂停处继续（不被 cancel 触发的旧回调结束）', () => {
    const synth = installFakeSpeech();
    const msg = makeMessage();
    const btn = createSpeakButton(msg);

    btn.click();
    expect(btn.classList.contains('speaking')).toBe(true);
    expect(btn.title).toBe('暂停朗读');
    const first = synth.spoken[0];

    // 模拟已读到第 5 个字符时暂停
    first.onboundary({ charIndex: 5 });
    btn.click();
    expect(synth.cancelCount).toBe(1);
    expect(btn.classList.contains('paused')).toBe(true);
    expect(btn.title).toBe('继续朗读');
    expect(btn.getAttribute('aria-pressed')).toBe('true');

    // cancel 触发的旧分片 onend 不应推进/重置会话
    first.onend();
    expect(btn.classList.contains('paused')).toBe(true);

    // 继续：从暂停位置继续播剩余文本
    btn.click();
    expect(synth.spoken.length).toBe(2);
    expect(synth.spoken[1].text).toBe(first.text.slice(5));
    expect(btn.classList.contains('paused')).toBe(false);
    expect(btn.title).toBe('暂停朗读');

    // 播完最后一片回到空闲
    synth.spoken[1].onend();
    expect(btn.classList.contains('speaking')).toBe(false);
    expect(btn.title).toBe('语音朗读回答');
    expect(btn.getAttribute('aria-pressed')).toBe('false');
  });

  it('同一消息的底部与全屏朗读按钮状态/图标同步', () => {
    const synth = installFakeSpeech();
    const msg = makeMessage();
    const footerBtn = createSpeakButton(msg);
    msg.appendChild(footerBtn);
    const header = document.createElement('div');
    header.className = 'message-fullscreen-header';
    document.body.appendChild(header);

    footerBtn.click();
    const headerBtn = createSpeakButton(msg, 'message-fullscreen-icon-btn');
    header.appendChild(headerBtn);
    // 播放中打开全屏，新头栏按钮直接显示播放态
    expect(headerBtn.classList.contains('speaking')).toBe(true);
    expect(headerBtn.title).toBe('暂停朗读');

    synth.spoken[0].onboundary({ charIndex: 3 });
    headerBtn.click();
    expect(footerBtn.classList.contains('paused')).toBe(true);
    expect(headerBtn.classList.contains('paused')).toBe(true);
    expect(footerBtn.title).toBe('继续朗读');
    expect(headerBtn.title).toBe('继续朗读');

    headerBtn.click();
    expect(footerBtn.classList.contains('paused')).toBe(false);
    expect(headerBtn.classList.contains('paused')).toBe(false);
    expect(footerBtn.classList.contains('speaking')).toBe(true);
    expect(headerBtn.classList.contains('speaking')).toBe(true);
    expect(synth.spoken[synth.spoken.length - 1].text).toBe(synth.spoken[0].text.slice(3));
  });

  it('播报另一条消息会打断当前朗读并重置旧按钮', () => {
    const synth = installFakeSpeech();
    const msgA = makeMessage();
    const msgB = makeMessage();
    const btnA = createSpeakButton(msgA);
    const btnB = createSpeakButton(msgB);

    btnA.click();
    expect(btnA.classList.contains('speaking')).toBe(true);
    btnB.click();

    expect(synth.cancelCount).toBe(1);
    expect(btnA.classList.contains('speaking')).toBe(false);
    expect(btnA.title).toBe('语音朗读回答');
    expect(btnB.classList.contains('speaking')).toBe(true);
  });

  it('主会话与自定义问答窗口共用一条播放通道：按钮在正文节点之外也能互相打断', () => {
    const synth = installFakeSpeech();

    // 主会话消息：按钮在消息页脚（消息节点内）
    const mainMsg = makeMessage();
    const mainBtn = createSpeakButton(mainMsg);
    mainMsg.appendChild(mainBtn);

    // 自定义问答窗口：按钮在操作条里（与正文节点互为兄弟，不在正文子树内）
    const popupRoot = document.createElement('div');
    popupRoot.className = 'selection-answer-popup';
    const answerEl = document.createElement('div');
    answerEl.className = 'sap-turn-answer';
    answerEl.innerHTML = `<div class="sap-content markdown-body"><p>${LONG_PROSE}</p></div>`;
    const actionsEl = document.createElement('div');
    actionsEl.className = 'sap-turn-actions';
    popupRoot.append(answerEl, actionsEl);
    document.body.appendChild(popupRoot);
    const popupBtn = createSpeakButton(answerEl, 'sap-turn-action sap-turn-speech', { iconOnly: true });
    actionsEl.appendChild(popupBtn);

    mainBtn.click();
    expect(mainBtn.classList.contains('speaking')).toBe(true);

    // 播放浮层里的回答：主会话那条自动停掉
    popupBtn.click();
    expect(synth.cancelCount).toBe(1);
    expect(mainBtn.classList.contains('speaking')).toBe(false);
    expect(mainBtn.title).toBe('语音朗读回答');
    expect(popupBtn.classList.contains('speaking')).toBe(true);

    // 反向：再点主会话，浮层那条也自动停掉
    mainBtn.click();
    expect(popupBtn.classList.contains('speaking')).toBe(false);
    expect(popupBtn.title).toBe('语音朗读回答');
    expect(mainBtn.classList.contains('speaking')).toBe(true);
  });

  it('stopSpeechWithin 只停止属于指定区域的朗读', () => {
    const synth = installFakeSpeech();
    const mainMsg = makeMessage();
    const mainBtn = createSpeakButton(mainMsg);
    mainMsg.appendChild(mainBtn);
    const popupRoot = document.createElement('div');
    popupRoot.className = 'selection-answer-popup';
    const answerEl = document.createElement('div');
    answerEl.innerHTML = `<div class="markdown-body"><p>${LONG_PROSE}</p></div>`;
    popupRoot.appendChild(answerEl);
    document.body.appendChild(popupRoot);
    const popupBtn = createSpeakButton(answerEl, '', { iconOnly: true });

    // 主会话在播：停止浮层范围的朗读不应打断它（切主会话时浮层照常播）
    mainBtn.click();
    expect(mainBtn.classList.contains('speaking')).toBe(true);
    stopSpeechWithin(popupRoot);
    expect(mainBtn.classList.contains('speaking')).toBe(true);
    expect(synth.cancelCount).toBe(0);

    // 浮层在播：浮层关闭时按自身范围停止
    popupBtn.click();
    expect(popupBtn.classList.contains('speaking')).toBe(true);
    stopSpeechWithin(popupRoot);
    expect(popupBtn.classList.contains('speaking')).toBe(false);
    expect(synth.cancelCount).toBe(2);
  });

  it('外部 interrupted/canceled 错误会收尾，避免按钮残留播放态', () => {
    const synth = installFakeSpeech();
    const msg = makeMessage();
    const btn = createSpeakButton(msg);

    btn.click();
    expect(btn.classList.contains('speaking')).toBe(true);
    synth.spoken[0].onerror({ error: 'interrupted' });
    expect(btn.classList.contains('speaking')).toBe(false);
    expect(btn.title).toBe('语音朗读回答');
  });

  it('会话缓存恢复路径重绑已有朗读按钮、切换会话时停止朗读（源码守卫）', () => {
    const chatManagerSrc = readFileSync(path.resolve(process.cwd(), 'src/side_panel/chat-manager.js'), 'utf8');
    const rebindStart = chatManagerSrc.indexOf('export function rebindAllMessages');
    const rebindSrc = chatManagerSrc.slice(rebindStart);
    // DOM 缓存恢复不会带事件监听，优先复用已有按钮并重置状态，避免重复抽取脚本
    expect(rebindSrc).toContain('ensureRestoredSpeakButton(messageEl, footer)');
    expect(chatManagerSrc).toContain('resetSpeakButton(btn, messageEl)');

    const indexSrc = readFileSync(path.resolve(process.cwd(), 'src/side_panel/index.js'), 'utf8');
    const switchStart = indexSrc.indexOf('const { sessionId, previousSessionId, previousMessageHistory } = e.detail || {};');
    // 只停主会话容器里的朗读：自定义问答窗口的播报不应被切会话打断
    expect(indexSrc.slice(switchStart, switchStart + 800)).toContain('stopSpeechWithin(chatContainerEl);');
  });

  it('消息被移除后不再继续下一片，并恢复按钮状态', () => {
    const synth = installFakeSpeech();
    const msg = makeMessage(`
      <div class="markdown-body">
        <p>${LONG_PROSE}</p>
        <p>第二段正文足够长，用于验证脚本被切成多个分片，并在消息移除后停止继续播报。</p>
      </div>
    `);
    const btn = createSpeakButton(msg);
    btn.click();
    expect(synth.spoken.length).toBe(1);

    msg.remove();
    synth.spoken[0].onend();
    expect(synth.spoken.length).toBe(1);
    expect(btn.classList.contains('speaking')).toBe(false);
  });
});
