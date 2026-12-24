// project-skill-scope 源码守卫：项目级技能 / 面板加载必须按会话（和目录）作用域
//
// 背景（真实问题）：项目技能由「会话 → 工作目录」解析，
//   1) 技能提示词请求漏传 sessionId 会退回默认目录 / 全局同名技能
//   2) 技能缓存只按会话隔离，同会话换目录后 60 秒内仍命中旧项目内容
//   3) 面板加载不校验会话与序号，旧会话慢响应会覆盖当前面板数据
// 这些约束靠行为测试要 mock 整条代理链路，沿用项目现有做法做源码结构断言。
import { describe, test, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function read(relPath) {
  return readFileSync(join(ROOT, relPath), 'utf-8')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//') && !line.trim().startsWith('*') && !line.trim().startsWith('/*'))
    .join('\n');
}

const client = read('src/background/local-agent-client.js');
const backgroundIndex = read('src/background/index.js');
const scheduler = read('src/background/scheduler.js');
const dispatcher = read('src/background/agent-dispatcher.js');
const utils = read('src/side_panel/utils.js');
const toolExecutor = read('src/background/tool-executor.js');
const projectPanel = read('src/side_panel/project-panel.js');

describe('技能提示词的会话作用域', () => {
  test('filtered helper 接收 sessionId 并传给单技能请求', () => {
    expect(client).toContain('async function getAgentSkillPromptsFiltered(skillNames, sessionId = null)');
    expect(client).toContain('getAgentSkillPrompt(name, sessionId)');
  });

  test('过滤只剔除 Workflow，不能把项目技能按全局白名单过滤掉', () => {
    expect(client).toContain('workflowNames.has(name)');
    expect(client).not.toContain('agentSkillNames.has(name)');
  });

  test('后台消息入口透传 sessionId', () => {
    expect(backgroundIndex).toContain('getAgentSkillPromptsFiltered(skillNames, message.sessionId || null)');
  });

  test('定时任务按宿主会话取技能提示词', () => {
    expect(scheduler).toContain('getAgentSkillPromptsFiltered(skillIds, sessionId)');
  });

  test('子代理继承主会话作用域', () => {
    expect(dispatcher).toContain('getAgentSkillPromptsFiltered(agent.skillIds, sessionId)');
    expect(dispatcher).toContain('buildSubAgentPrompt(agent, task, parentWorkdir, sessionId)');
  });

  test('面板构建系统提示词时把目标会话发给后台', () => {
    expect(utils).toContain('if (sessionId) message.sessionId = sessionId;');
    expect(utils).toContain('fetchAgentSkillPrompts(agent?.toolIds, agent?.skillIds, targetSessionId)');
  });
});

describe('技能加载缓存的目录维度', () => {
  test('缓存键包含有效工作目录，同会话换目录不会命中旧技能', () => {
    expect(toolExecutor).toContain("await getEffectiveWorkdir(sessionId)");
    expect(toolExecutor).toContain('${sessionId || \'\'}:${cacheWorkdir}:${name}');
  });
});

describe('项目面板加载的时序防护', () => {
  test('慢响应返回时校验会话与加载序号', () => {
    expect(projectPanel).toContain('let panelLoadSeq = 0;');
    expect(projectPanel).toContain('const seq = ++panelLoadSeq;');
    expect(projectPanel).toContain('if (seq !== panelLoadSeq || panelSessionId !== sessionId) return;');
  });

  test('关闭面板会作废在途加载', () => {
    expect(projectPanel).toContain('panelLoadSeq += 1;');
  });
});
