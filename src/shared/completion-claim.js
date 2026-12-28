// shared/completion-claim.js - 识别「声称已完成/已修改」的收尾文本（纯文本启发式，可单测）
//
// 用途：react-loop 的收尾声明守卫——本轮一次工具都没调用，却用完成时态声称已修改/已完成时，
// 注入一次纠正指令，让模型实际调用工具或明确说明只是文字回复。
// 只做「完成时态」识别，不判断语义正确性；分析/评审/解释类完成表述（已完成分析等）不计入。
const ZH_PATTERNS = [
  // 具体动作完成时态：已修改 / 已修复 / 已实现 / 已更新 / 已删除 / 已处理 …
  /(?:已经?|均已?|全部|都已?)(?:修改|修复|实现|更新|删除|创建|新增|添加|重构|优化|调整|落地|写入|保存|改好|应用|变更|替换|移除|改为|改成|引入|补上|加上|处理|解决|升级|迁移|部署|接入|集成|改造|修正|补充|改完)/,
  // 「已完成/已完成…」后指向执行对象（步骤/任务/方案/修改…），不把「已完成分析」算进来
  /(?:已完成|已执行|已做完|做完了|改完了|搞定了)[^。\n]{0,10}(?:步骤|任务|方案|修改|改动|实现|修复|优化|重构|升级|迁移|部署|需求|全部|所有|剩余|以上|上述)/,
  // 任务/步骤/方案整体完成
  /(?:任务|步骤|工作|改动|方案|需求|实现|修复|修改|所有|全部|以上|上述|剩余)[^。\n]{0,10}(?:已全部完成|全部完成|都完成了|已完成|已经完成|均已?完成|搞定|做完了|完毕)/,
  // 「第 N 步已完成/完成」
  /第\s*[一二三四五六七八九十百\d]+\s*步[^。\n]{0,30}(?:已完成|已做完|已执行|完成|搞定|✅|✓)/,
  // 「修改了 xxx 文件/代码/配置…」
  /(?:修改|修复|实现|更新|删除|创建|新增|添加|重构|优化|调整|写入|保存|改好|替换|移除)了[^。\n]{0,6}(?:文件|代码|配置|模块|组件|接口|样式|逻辑|脚本|用例|测试|功能|问题|bug|BUG|字段|方法|函数|类|依赖|路由|页面|布局)/,
  // 「已在 xxx 中修改了…」
  /(?:已经?)?在[^。\n]{0,40}(?:文件)?中(?:修改|修复|实现|更新|删除|创建|新增|添加)了/,
  // 「修改的文件：」清单
  /(?:修改的文件|已修改文件|改动的文件|变更文件|修改文件列表)\s*[：:]/,
  // 已执行 / 已生效 / 已写完
  /(?:已经?|均已?|全部|都已?)(?:执行|实施|生效|搞定|做完|改完|写完)/,
];

const EN_PATTERNS = [
  // I've completed / I implemented / all done / have been modified …
  /\b(?:I(?:'ve|\s+have)?|we(?:'ve|\s+have)?|already|all|has been|have been)\s+(?:already\s+)?(?:completed|finished|implemented|modified|fixed|updated|deleted|created|added|removed|refactored|changed|applied|done|resolved)\b(?!\s+(?:the\s+)?(?:analysis|review|investigation|evaluation|explanation|reading|research))/i,
  // modified the file / fixed the bug-free code / updated the configuration …
  /\b(?:modified|fixed|implemented|updated|deleted|created|added|removed|refactored|changed)\s+(?:the\s+)?(?:files?|code|config(?:uration)?|modules?|components?|classes?|functions?|methods?|styles?|logic|scripts?|tests?|docs?|documentation|source|css|html|js|ts)\b/i,
  // steps are completed / changes have been applied / the task is done
  /\b(?:all\s+)?(?:steps?|tasks?|changes?|modifications?|implementation|fix(?:es)?|features?|updates?)\s+(?:are\s+|have\s+been\s+|were\s+|is\s+|has\s+been\s+)?(?:completed|done|finished|implemented|applied|updated|fixed)\b/i,
  // now completed / all done / everything is done
  /\b(?:now|all)\s+(?:completed|done|finished|implemented|fixed|applied)\b/i,
  /\b(?:everything|all\s+of\s+it)\s+(?:is\s+|has\s+been\s+|are\s+)?(?:now\s+)?(?:done|completed|finished|implemented|fixed|applied)\b/i,
];

/**
 * 文本是否在用完成时态声称「已修改/已完成」
 * @param {string} text
 * @returns {boolean}
 */
export function looksLikeCompletionClaim(text) {
  if (typeof text !== 'string' || !text.trim()) return false;
  // 去掉代码块，避免示例/补丁代码里的字面量误触发
  const plain = text.replace(/```[\s\S]*?```/g, ' ');
  return ZH_PATTERNS.some((re) => re.test(plain)) || EN_PATTERNS.some((re) => re.test(plain));
}
