// project/templates.js - 项目级资产（.ai-helper）模板
// 初始化和「新建资产」都从这里取模板，保证界面上生成的格式与文档一致。

export const PROJECT_DIR_NAME = '.ai-helper';
export const PROJECT_FILE_NAME = 'project.json';
export const INSTRUCTIONS_FILE_NAME = 'INSTRUCTIONS.md';
export const RULES_DIR_NAME = 'rules';
export const COMMANDS_DIR_NAME = 'commands';
export const SKILLS_DIR_NAME = 'skills';
// 项目级提交信息生成规则：单文件、单语言，存在即整份生效（不按界面语言区分）
export const COMMIT_PROMPT_FILE_NAME = 'commit-message.md';

export const DEFAULT_BUDGET = {
  instructionsMaxChars: 6000,
  rulesMaxChars: 6000,
};

/**
 * 生成 project.json 初始内容
 * @param {string} name - 项目名称（默认取工作目录末级名称）
 * @returns {Object}
 */
export function buildProjectMeta(name) {
  return {
    schema: 1,
    name: name || '',
    createdBy: 'ai-helper',
    budget: { ...DEFAULT_BUDGET },
    disabled: [],
  };
}

/**
 * 项目提示词模板
 * @param {'zh'|'en'} lang
 */
export function instructionsTemplate(lang = 'zh') {
  if (lang === 'en') {
    return `# Project Prompt

<!--
Written here becomes the project-level prompt injected into every conversation.
Keep it short and actionable. Examples:
- Use pnpm as the package manager
- Follow Conventional Commits for commit messages
- Never modify generated files under dist/
-->

- Use pnpm as the package manager
`;
  }
  return `# 项目提示词

<!--
这里的内容会作为「项目提示词」注入到每次对话的系统提示词中。
建议只写简短、可执行的约定。示例：
- 包管理器统一使用 pnpm
- 提交信息遵循 Conventional Commits
- 不要修改 dist/ 下的构建产物
-->

- 包管理器统一使用 pnpm
`;
}

/**
 * 规则模板
 * @param {'zh'|'en'} lang
 * @param {{ slug?: string }} [opts]
 */
export function ruleTemplate(lang = 'zh', opts = {}) {
  const slug = opts.slug || 'example';
  if (lang === 'en') {
    return `---
name: ${slug}
description: Example rule - describe what this rule constrains
priority: 100
alwaysApply: true
globs: []
---

- Every new API endpoint must come with unit tests
- Prefer small, focused changes over broad refactors
`;
  }
  return `---
name: ${slug}
description: 示例规则 - 说明这条规则约束什么
priority: 100
alwaysApply: true
globs: []
---

- 新增接口必须补充单元测试
- 优先小步修改，避免大范围重构
`;
}

/**
 * 项目指令模板
 * @param {'zh'|'en'} lang
 * @param {{ slug?: string }} [opts]
 */
export function commandTemplate(lang = 'zh', opts = {}) {
  const slug = opts.slug || 'example';
  if (lang === 'en') {
    return `---
name: ${slug}
description: Example project instruction - describe what it does
argument-hint: "[target]"
---

Review the changes of \`$ARGUMENTS\` against the rules under \`.ai-helper/rules/\`, then output a problem list and fixes.
`;
  }
  return `---
name: ${slug}
description: 示例项目指令 - 说明这条指令做什么
argument-hint: "[目标]"
---

请按 \`.ai-helper/rules/\` 中的规范审查 \`$ARGUMENTS\` 的改动，输出问题清单与修复建议。
`;
}

/**
 * 项目技能模板（SKILL.md）
 * @param {'zh'|'en'} lang
 * @param {{ slug?: string }} [opts]
 */
export function skillTemplate(lang = 'zh', opts = {}) {
  const slug = opts.slug || 'example';
  if (lang === 'en') {
    return `---
name: ${slug}
description: Example project skill - describe when the AI should load it
version: 1.0
---

# ${slug}

Describe how to complete the task. Project skills share the same format as global skills:

- Instructions live in SKILL.md
- Put scripts/templates/assets/references in sibling directories (scripts/, templates/, assets/, references/)
- The AI loads this file on demand through the agent_skill tool
`;
  }
  return `---
name: ${slug}
description: 示例项目技能 - 说明什么场景下应该加载它
version: 1.0
---

# ${slug}

在这里写清楚这个技能怎么执行。项目级技能与全局技能格式完全一致：

- 执行说明写在 SKILL.md 正文
- 需要的脚本 / 模板放在同目录的 scripts、templates、assets、references 下
- AI 通过 agent_skill 工具按需加载本文件
`;
}
