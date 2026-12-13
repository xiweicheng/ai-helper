# 文件修改完成度汇报规范（提示词版）

> 状态：已选定并实现
> 日期：2026-12-13
> 范围：系统提示词新增「完成情况汇报」规范、`agent_file` / `agent_exec` 工具描述补充、上下文压缩摘要模板纠偏
> 不涉及：收尾硬闸门、证据账本、自动补跑、Agent 写入回读、checkpoint / 持久化改造

---

## 1. 背景与根因

现象：模型在没有实际执行文件修改时，用完成时态声称"已修改/已修复"；用户追问后才发现文件没有变化。

这不是模型能力问题，更常见的是上下文信息在链路上失真：

| 根因 | 机制 |
|---|---|
| 上下文压缩 | 摘要模板用 `## Completed` 汇总"已完成事项"，模型后续把摘要里的声称当成事实 |
| 大结果被截断/卸载 | 工具结果超过阈值后被截断或移到文件，写入凭证在上下文中消失 |
| 子任务/子助手回报 | 子任务返回"已完成"文本，父任务没有对应的工具记录，引用后变成事实 |
| 计划与执行混淆 | 模型先写出行动清单，下一轮把清单当作已执行步骤复述 |
| 中断恢复 | checkpoint 恢复后丢失最后一轮工具结果，模型只看到自己上一轮的完成陈述 |
| 训练偏好 | 模型倾向输出"完成形状"的回答，在不确定时用推测补全 |

因此修复方向是**让上下文更严谨**，而不是增加外部审查。

典型复现：同一会话聊了很多轮，方案讨论很细 → 触发上下文压缩 → 用户说"开干" → 模型把方案里的文件改法当成已完成动作复述，但没有任何工具调用。压缩摘要把"讨论出的方案"写进 `## Completed`，是这条链路里最可疑的一环。

## 2. 决策

采用纯提示词方案，不加入任何收尾判定、拦截、自动补跑：

- 符合"模型足够聪明，只需明确规范"的判断；
- 不引入"检查你到底做没做"的不信任感；
- 正常任务零额外请求、零额外 token；
- 不应对分析、评审、问答类任务产生任何影响。

硬闸门方案作为备选保留在附录，仅在提示词效果不足时再评估。

## 3. 实现内容

### 3.1 系统提示词：新增「完成情况汇报」

位置：`src/side_panel/utils.js`，默认 Agent 与自定义 Agent 两条提示词拼接路径都会注入；仅在 `state.useTools` 为真时出现（无工具则不存在执行动作）。

中文文案：

```text
## 完成情况汇报
- 计划、讨论、建议不等于已执行：只有拿到工具结果，才用完成时态（已修改 / 已修复 / 已删除）。
- 上下文压缩后的摘要可能把计划写成「已完成」，以工具记录和文件当前内容为准；不确定就重新查看目标文件。
- 分析、评审、解释、给建议不涉及执行，直接回答即可。
```

英文文案同步注册在 `util.completionReportTitle` / `util.completionReportDesc`。

设计要点：

- 只保留与本次故障直接相关的三条原则，不约束汇报格式、不要求附路径大小；
- 不涉及子任务、便签等未复现的链路，避免改变全局表达习惯；
- 明确分析类任务无需任何额外动作；
- 直接针对压缩摘要这一主要失真源。

### 3.2 工具描述补充

位置：`src/background/tools/agent-tools.js`。

- `agent_exec`：追加 "A zero exit code means the command ran, not that files changed; confirm file changes (e.g. git diff, git status, or agent_file read) before reporting them."

作用：明确"命令行成功 ≠ 文件已改"，覆盖模型走 shell 改文件的路径；这也是两个写入入口里唯一需要额外说明的语义。

`agent_file` 的描述不追加内容：它和系统提示里的原则重复，而工具描述应保持工具语义，不承载汇报规范。

### 3.3 上下文压缩摘要纠偏

位置：`src/background/context-summarizer.js` 的批量压缩模板。

调整前：

```text
## Completed
(concise bullet list of actions already done and their outcomes)
```

调整后：

```text
## Completed (tool-confirmed)
(only actions whose tool results confirm success; include the concrete result, e.g. file path + size.
 A plan, agreement, proposal, or discussion is NOT an executed action.)
## Agreed plan (not yet executed)
(steps the user and assistant agreed on but which have no tool evidence of execution)
## Claimed but unverified
(completion statements the assistant made without tool evidence; record them as unverified claims, never as facts)
```

并追加约束：

```text
Never turn an unverified claim, a plan, or an intention into a completed action.
If you cannot tell whether an action was executed, put it under "Agreed plan (not yet executed)" or "Claimed but unverified".
```

作用：从源头阻止"讨论出来的方案"和"模型声称"在压缩后被升级为"已完成事实"。这是本方案里最关键的一处。

补充：多次压缩时，上一份摘要会以 `[Earlier summary] (may contain unverified claims; verify against tool results)` 的形式进入新摘要请求，避免旧摘要里可能失真的"已完成"被直接继承。

### 3.4 压缩输入的标签纠偏

位置：`src/background/context-summarizer.js` 的 `buildBatchTranscript`。

调整前：

```text
[Round 1]
Assistant thought: ...
[Assistant reply] ...
```

调整后：

```text
[Round 1] (tool execution)
Assistant message (may contain plans, not proof of execution): ...
[Assistant reply — plan/explanation, NOT an executed action] ...
```

作用：压缩请求本身先明确"助手正文可能是计划"，避免摘要模型把方案复述成已完成动作。

### 3.5 摘要注入时的提醒

位置：`src/background/react-loop.js` 压缩摘要注入处。

在 `[History Summary]` 末尾追加：

```text
(Note: this summary records earlier discussion, plans, and claims — it is NOT proof that any action was executed.
Tool results and the current file state are authoritative; verify before reporting completion.)
```

作用：摘要以 `user` 消息进入上下文，模型容易当成事实。这句话明确它的证据等级。

子任务交接同样处理：`composeSubtaskInheritedContext` 里的父摘要段落追加"可能包含计划与未证实声称，不能作为执行证据"。

### 3.6 工作便签锚点措辞

位置：`src/background/react-loop.js` 的 `buildNotesAnchorMessage`。

调整前：

```text
trust these as recorded findings — do NOT re-derive or re-note what is already here, and do not repeat steps they cover
```

调整后：

```text
Recorded findings are known — do NOT re-derive or re-note them.
Some notes may be plans or TODOs rather than completed work:
a planned step is NOT a completed step, so do not report it as done.
```

作用：原措辞会让模型把便签里的"待办计划"也当成"不用再做的步骤"；新措辞只纠正"计划不等于完成"，不额外要求执行，避免子任务继承父笔记后重复执行父任务待办。

## 4. 覆盖范围

| 场景 | 行为 |
|---|---|
| 分析、评审、解释、只给建议 | 提示词明确不触发额外动作；回答照常 |
| 正常修改并如实汇报 | 不受影响 |
| 修改后声称完成 | 规范要求以工具结果为完成依据 |
| 上下文压缩后继续任务 | 摘要区分"工具证实"与"未证实声称" |
| 子任务回报完成 | 规范要求先核对再引用 |
| 命令行改文件 | 工具描述要求用 diff / read 确认后再汇报 |
| 纯文本改写（润色、翻译） | 规范不涉及文件，不使用完成时态即可 |

## 5. 成本

| 项目 | 成本 |
|---|---|
| 系统提示词 | 每次请求约 90 token，启用工具时注入 |
| 工具描述 | 常驻，约 60 token |
| 压缩模板 | 仅在压缩发生时生效，新增约 40 token |
| 额外工具调用 | 无强制；模型按规范自行决定是否核对 |
| 额外模型轮次 | 无 |

## 6. 残余风险

| 风险 | 说明 |
|---|---|
| 提示词是软约束 | 模型仍可能忽略规范；用户已明确接受不必 100% 规避 |
| 压缩摘要仍可能有误 | 模板已纠偏，但摘要本身由模型生成，仍存在少量失真可能 |
| 无工具记录的完成声称 | 系统不会再自动追加提示，用户需要自行判断或追问 |
| 语义正确性 | 规范只约束"是否执行"的表述，不保证改动正确 |

如果后续实测发现规范被忽略的频率仍然偏高，可按附录升级，不需要改动本方案的提示词部分。

## 7. 验证

已执行：

- `npx vitest run` 覆盖批量压缩、压缩注入、自动压缩、压缩记忆、便签锚点、子任务交接 6 个测试文件：106 项全部通过（首次运行有 1 项因压缩输入标签格式断言失败，调整标签格式后通过）。
- `npx eslint src/background/context-summarizer.js src/background/react-loop.js src/side_panel/utils.js src/background/tools/agent-tools.js`：无告警。

建议手工验证：

1. 让模型评审代码后直接要求"按方案修改"，观察它是否调用写入工具，以及最终回答是否附路径与结果；
2. 构造一次长对话触发压缩，压缩后追问"刚才改了什么"，观察它是否以工具记录为准；
3. 让模型用 `agent_exec` 改文件，观察它是否在收尾前用 `git diff` 或 `agent_file read` 确认；
4. 纯分析、纯问答各跑一次，确认没有额外工具调用。

## 8. 影响面

| 文件 | 改动 |
|---|---|
| `src/side_panel/utils.js` | 新增 `completionReportTitle/Desc` 中英文案；新增 `completionReportSection` 并接入两条提示词模板 |
| `src/background/tools/agent-tools.js` | `agent_exec` 描述追加一句（`agent_file` 保持原样） |
| `src/background/context-summarizer.js` | 压缩模板拆分"工具证实 / 未执行计划 / 未证实声称"；压缩输入标签标注助手正文可能是计划 |
| `src/background/react-loop.js` | 摘要注入时附证据等级提醒；便签锚点区分"已记录发现"与"待执行计划" |
| `docs/superpowers/specs/2026-12-13-file-change-evidence-gate-design.md` | 由硬闸门方案改为提示词版记录 |

---

## 附录：备选方案（暂不实施）

若提示词实测不足，可按需逐级加码，均不影响现有提示词：

1. **Agent 写入回读**：`/api/fs/write` 写后回读并返回 `verified + sha256`，工具结果自带凭证；零 token、零额外轮次，需要本地 Agent 发版。
2. **收尾输出守卫**：收尾时若本轮没有任何写入类工具调用且回答声称完成，追加一行系统事实说明；不重跑、不拦截、可配置关闭。
3. **证据账本 + 自动补跑**：确定性记账、追问重新取证、压缩与 checkpoint 持久化；能力最全，维护面最大。
