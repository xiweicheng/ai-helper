// completion-claim 单元测试：识别「声称已完成/已修改」的收尾文本
import { describe, test, expect } from 'vitest';
import { looksLikeCompletionClaim } from '../../src/shared/completion-claim.js';

describe('looksLikeCompletionClaim - 正例（应识别为完成声明）', () => {
  const positives = [
    '已完成全部步骤，以下是修改内容：',
    '第 1 步已完成，第 2 步已修改 src/a.js，第 3 步已修复，全部完成了。',
    '已修改 src/a.js、src/b.js，并修复了相关测试。',
    '任务已经完成。',
    '已在 src/a.js 中修改了判定逻辑。',
    '修改的文件：src/a.js',
    '方案已落地，功能已实现。',
    '所有内容处理完毕。',
    '已全部处理完毕。',
    "I've implemented the changes and fixed the bug.",
    'All steps are completed.',
    'I modified the file and updated the code.',
    'The task is done.',
    'Everything is done now.',
  ];
  for (const text of positives) {
    test(text, () => {
      expect(looksLikeCompletionClaim(text)).toBe(true);
    });
  }
});

describe('looksLikeCompletionClaim - 反例（不应误触发）', () => {
  const negatives = [
    '',
    '你希望我按哪个方案执行？',
    '## 实施方案\n第一步：修改 src/a.js\n第二步：修复 src/b.js',
    '分析完成，结论如下：这段逻辑存在风险。',
    '这段代码的评审意见如下：建议把 a.js 重构一下。',
    '修改文件的方法如下：先打开编辑器……',
    '我可以帮你修复这个问题，需要我现在开始吗？',
    '```js\n// 已修改 src/a.js\nconsole.log("done")\n```',
    'Here is the plan: modify src/a.js, then fix the bug.',
    'Analysis complete. The code looks fine.',
  ];
  for (const text of negatives) {
    test(text || '(空字符串)', () => {
      expect(looksLikeCompletionClaim(text)).toBe(false);
    });
  }
});
