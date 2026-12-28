// 收尾声明守卫接线守卫（源码文本断言，防重构静默拆线）。
// 锁事：① 引入共享完成声明识别器；② 每次运行最多触发一次（有界）；
// ③ 仅在顶层任务、有可用工具、本 run 零工具调用、非 Goal 模式时触发；
// ④ 触发后把模型的原有声明入历史 + 注入纠正指令后 continue（不直接收尾）；
// ⑤ 位于宽限轮收尾之后、正常收尾/Goal 裁决之前。
import { describe, test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const LOOP = readFileSync(join(process.cwd(), 'src/background/react-loop.js'), 'utf8');

describe('react-loop 收尾声明守卫接线', () => {
  test('① 引入 shared/completion-claim.js 的 looksLikeCompletionClaim', () => {
    expect(LOOP).toMatch(
      /import\s*\{\s*looksLikeCompletionClaim\s*\}\s*from\s*'\.\.\/shared\/completion-claim\.js'/,
    );
  });

  test('② 触发次数上限常量为 1，且有每次运行的计数变量', () => {
    expect(LOOP).toMatch(/const MAX_COMPLETION_CLAIM_GUARDS = 1;/);
    expect(LOOP).toMatch(/let completionClaimGuards = 0;/);
  });

  test('③ 工具调用声明计数按每轮 assistantMessage.tool_calls 累加', () => {
    expect(LOOP).toMatch(/let toolCallsDeclared = 0;/);
    expect(LOOP).toMatch(/toolCallsDeclared \+= assistantMessage\.tool_calls\.length;/);
  });

  test('④ 守卫条件：顶层任务、有工具、零工具调用、未超次、非 Goal、命中完成声明', () => {
    expect(LOOP).toMatch(
      /!taskContext && tools\.length > 0\s*&& toolCallsDeclared === 0\s*&& completionClaimGuards < MAX_COMPLETION_CLAIM_GUARDS\s*&& !\(goalEnabled && goalIsRunning\(goalState\)\)\s*&& looksLikeCompletionClaim\(content\)/,
    );
  });

  test('⑤ 触发后：原声明入历史 + 注入纠正指令 + 存 checkpoint + continue（不直接返回）', () => {
    expect(LOOP).toMatch(
      /completionClaimGuards\+\+;[\s\S]{0,400}?currentMessages\.push\(buildHistoryAssistantMessage\(model, content, reasoningContent\)\);[\s\S]{0,200}?currentMessages\.push\(\{ role: 'user', content: t\('reactLoop\.completionClaimGuard'\) \}\);[\s\S]{0,120}?await saveCheckpointNow\('completion_claim_guard'\);[\s\S]{0,40}?continue;/,
    );
  });

  test('⑥ 位置：宽限轮收尾之后、正常收尾（final_answer checkpoint）之前', () => {
    const graceIdx = LOOP.indexOf('if (inGrace) {\n        logger.warn(\'[Background] grace round produced final report');
    const guardIdx = LOOP.indexOf('completionClaimGuards++');
    const finalIdx = LOOP.indexOf("await saveCheckpointNow('final_answer')");
    expect(graceIdx).toBeGreaterThan(-1);
    expect(guardIdx).toBeGreaterThan(graceIdx);
    expect(finalIdx).toBeGreaterThan(guardIdx);
  });

  test('⑦ 中英文案 key 均已注册', () => {
    expect(LOOP.match(/completionClaimGuard:/g)?.length || 0).toBeGreaterThanOrEqual(2);
  });

  test('⑧ 过渡开关默认开启（executionEvidenceEnabled !== false）并门控守卫', () => {
    expect(LOOP).toMatch(/const executionEvidenceEnabled = reactConfig\.executionEvidenceEnabled !== false;/);
    expect(LOOP).toMatch(/executionEvidenceEnabled\s*(?:\/\/[^\n]*\n\s*)*&& iteration < maxIterations/);
  });
});
