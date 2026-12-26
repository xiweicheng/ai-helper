---
name: ai-helper-external-task
description: "向用户的 AI Helper 代理端提交外部任务并取回结果（Open API 或 CLI）。适用场景：需要把一段工作（资料整理、总结、翻译、网页/文件处理、脚本编排等）交给用户的 AI Helper 浏览器插件端异步执行；或需要查询、等待、撤销已提交的任务。Submit and poll async tasks via AI Helper Open API / CLI."
version: 1.0
---

# AI Helper 外部任务（Open API / CLI）

把任务异步投递给用户的 AI Helper **代理端**，由用户在其**浏览器插件端**手动确认后执行；结果写回代理端任务文件，可轮询获取或通过回调接收。

## When to Use This Skill

- 需要用户本机环境（浏览器、登录态、本地文件、工作目录）参与才能完成的工作；
- 工作耗时较长，不适合在一次请求内同步返回（本接口 202 立即返回，不阻塞等待）；
- 需要把「待办式任务」交给用户，由用户决定何时执行、是否拒绝；
- 需要查询历史任务状态或结果、撤销尚未执行的任务。

不适用：需要实时流式回答、需要指定模型/厂商/工具的调用（本接口不支持）。

## 前提

1. **代理端可达**：默认 `http://127.0.0.1:18910`（端口以代理端配置为准）。
   - 进程内（同机脚本）：`http://127.0.0.1:18910`
   - Docker 容器访问宿主机：`http://host.docker.internal:18910`
     （Linux 需 `docker run --add-host=host.docker.internal:host-gateway`）
   - **注意**：代理端默认只监听 `127.0.0.1`，容器无法直连。需以 `ai-helper-agent start -b --host 0.0.0.0` 启动，
     或改用宿主机 IP；对外暴露时请自行评估网络与防火墙风险。
2. **API Key**：形如 `aih_live_<keyId>_<secret>`，由用户在插件端「外部任务 → 密钥」创建。
   Key 绑定了用户的插件身份，任务只会出现在该身份的收件箱里。明文只在创建时显示一次。
3. **能力开关**：代理端 `openapi.enabled` 必须为真，否则返回 `503 openapi_disabled`。

## Core Capabilities

| 能力 | 方法 | 路径 |
|---|---|---|
| 探测能力与策略 | GET | `/open/v1/capabilities` |
| 提交任务 | POST | `/open/v1/tasks` |
| 查询任务详情（权威状态） | GET | `/open/v1/tasks/{task_id}` |
| 列出本 Key 的任务 | GET | `/open/v1/tasks?state=&since=&limit=` |
| 撤销任务（仅 pending） | POST | `/open/v1/tasks/{task_id}/cancel` |

鉴权头：`Authorization: Bearer <API Key>`
接口不返回 CORS 头，**只能服务端/命令行调用**，不要在浏览器前端直接请求。

## Usage

### Step-by-Step

1. `GET /open/v1/capabilities` 确认可用（顺便读取 TTL、并发上限、回调重试节奏）；
2. `POST /open/v1/tasks` 提交，拿到 `task_id`（HTTP 202）；
3. 轮询 `GET /open/v1/tasks/{task_id}`，直到状态进入终态；
4. 成功则读 `result.content`；失败/取消则读 `result.error` 或 `rejected_reason`。

任务状态机：

```
pending ──begin(用户手动触发)──▶ running ──▶ succeeded
   │                                            └─▶ failed
   ├─▶ canceled   （用户拒绝 / 提交方撤销）
   └─▶ expired    （超过待处理 TTL，默认 7 天）
```

**任务不会自动执行**：必须由用户在插件端收件箱手动点「执行」。因此轮询要有足够长的超时（建议 ≥ 10 分钟），
并能在超时后继续等待（用户可能几小时后才处理）。

### 提交任务

```bash
export AIH_BASE_URL=http://127.0.0.1:18910
export AIH_KEY=aih_live_xxxxxxxx_yyyyyyyy

curl -s -X POST "$AIH_BASE_URL/open/v1/tasks" \
  -H "Authorization: Bearer $AIH_KEY" \
  -H 'Content-Type: application/json' \
  -d '{
        "title": "整理本周产品周报",
        "text": "把本周的需求评审结论、上线内容与遗留风险整理成周报，按进展/风险/下周计划输出，500 字内。",
        "metadata": {"source": "my-agent", "priority": "normal"},
        "idempotency_key": "weekly-report-2026-W52",
        "expires_in_days": 3
      }'
```

返回：

```json
{ "task_id": "task_abc123", "state": "pending", "submitted_at": 1798254936727,
  "expires_at": 1798859736727, "deduped": false }
```

字段说明：

| 字段 | 必填 | 说明 |
|---|---|---|
| `text` | 是 | 任务正文（≤ 20000 字符），即用户看到的「问题」 |
| `title` | 否 | 标题（≤ 120 字符），缺省取正文前 40 字 |
| `metadata` | 否 | 任意 JSON 对象，原样回显，便于外部系统对账 |
| `callback_url` | 否 | 完成后回调地址，见「回调」 |
| `expires_in_days` | 否 | 待处理有效期，受代理端全局上限约束（默认 7 天） |
| `idempotency_key` | 否 | 幂等键（24 小时内重复提交返回同一任务，`deduped=true`） |

### 轮询结果

```bash
while :; do
  body=$(curl -s "$AIH_BASE_URL/open/v1/tasks/$TASK_ID" -H "Authorization: Bearer $AIH_KEY")
  state=$(printf '%s' "$body" | python3 -c 'import json,sys;print(json.load(sys.stdin)["state"])')
  case "$state" in
    pending|running) sleep 5 ;;
    succeeded) printf '%s' "$body" | python3 -c 'import json,sys;print(json.load(sys.stdin)["result"]["content"])'; break ;;
    *) printf '%s' "$body" >&2; exit 1 ;;
  esac
done
```

### 自带脚本：`scripts/submit-and-wait.py`

本技能目录下附带一个零依赖脚本（仅 Python 3.8+ 标准库，不需要 curl / jq），一步完成「提交 → 轮询 → 输出结果」：

```bash
export AIH_BASE_URL=http://127.0.0.1:18910     # 容器内改为 http://host.docker.internal:18910
export AIH_API_KEY=aih_live_xxxxxxxx_yyyyyyyy

# 正文来自标准输入
printf '把这份访谈记录整理成三条行动项。' | ./scripts/submit-and-wait.py --title "整理访谈"

# 正文来自参数 / 文件；自定义超时与轮询间隔
./scripts/submit-and-wait.py --title "周报" --text "..." --timeout 1800 --interval 5
./scripts/submit-and-wait.py --title "长文整理" --text-file prompt.md --json

# 只提交，不等待（拿 task_id 交给别的流程）
./scripts/submit-and-wait.py --title "..." --text "..." --submit-only
```

- 成功时把 `result.content` 打到 stdout，其余进度信息走 stderr；
- 退出码：`0` 成功、`1` 失败/被拒绝/过期/请求出错、`2` 等待超时；
- 可用参数：`--title --text --text-file --callback-url --expires-days --idempotency-key --timeout --interval --json --submit-only`。

### 命令行（同一台机器上更省事）

```bash
ai-helper-agent task submit --title "整理本周产品周报" --text "..." --wait --timeout 600
ai-helper-agent task list --state pending,running --limit 20
ai-helper-agent task get <task_id> --json
ai-helper-agent task wait <task_id> --timeout 600
ai-helper-agent task cancel <task_id>
```

Key 来源：`--key` ＞ 环境变量 `AIH_API_KEY` ＞ `~/.ai-helper-agent/cli-key`。
`task wait` / `submit --wait` 退出码：`0` 成功、`1` 失败/取消/过期、`2` 超时。

### 回调（可选）

提交时给了 `callback_url`，任务进入终态后代理端会 POST 原始 JSON（任务 `submitterView`）并带上这些头：

```
X-AIH-Event: task.finished | task.expired | task.canceled
X-AIH-Task-Id: <task_id>
X-AIH-Delivery: <第几次投递，从 1 开始>
X-AIH-Timestamp: <毫秒时间戳>
X-AIH-Signature: sha256=<HMAC-SHA256(api_secret, "<timestamp>.<body>")>
```

- `api_secret` 是 API Key 中 `aih_live_<keyId>_` 之后的那段；
- 签名输入是 `"<X-AIH-Timestamp>." + 原始 body 字节`，**不要先反序列化再拼回**；
- 失败重试节奏：10s / 30s / 2m / 10m / 30m；
- 用 `X-AIH-Task-Id` 去重（至少一次投递语义，同一次投递可能重复到达）。

**查询接口始终是权威**：回调是尽力投递，判定结果请以 `GET /open/v1/tasks/{id}` 为准。

## 约束与错误码

- 第三方系统 / 命令行不能指定模型、厂商、是否使用工具、工作目录——由用户在插件端执行时决定；
- 单 Key 待处理任务上限 50，超出返回 `429 too_many_pending`；
- 待处理超过 TTL 自动转 `expired`；终态任务默认保留 7 天后清理；
- 任务可能被用户**拒绝**（`canceled` + `rejected_reason`），调用方必须处理该终态。

| HTTP | code | 含义 |
|---|---|---|
| 401 | `missing_api_key` / `invalid_api_key` | 未带 Key / Key 无效或已吊销 |
| 400 | `text_required` / `invalid_metadata` / `invalid_callback_url` | 参数不合法 |
| 404 | `task_not_found` | 任务不存在或不属于本 Key |
| 409 | `not_pending` | 仅 pending 可撤销 |
| 429 | `too_many_pending` | 待处理任务超限 |
| 503 | `openapi_disabled` | 代理端开放 API 未启用 |

## Examples

- **长文档整理**：`text` 传全文与输出要求 → 用户执行 → 结果取 `result.content`；
- **批量下发**：逐条提交（每条一个 `idempotency_key`），全部 pending 后再统一等待，尊重 50 条上限；
- **脚本编排**：`ai-helper-agent task submit --wait` 作为流水线一环，用退出码判断成败；
- **外部系统集成**：提交时带 `metadata.order_id` 与 `callback_url`，回调里用二者对账，并以查询接口兜底。

## Source

从 AI Helper 外部任务功能沉淀，创建日期：2026-12-26。
