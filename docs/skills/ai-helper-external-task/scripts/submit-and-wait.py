#!/usr/bin/env python3
# submit-and-wait.py - 向 AI Helper 代理端提交外部任务并等待结果（仅用标准库）
#
# 用途：把一段工作交给用户的 AI Helper 插件端异步执行，命令行一步拿到结果。
# 依赖：Python 3.8+（不需要 curl / jq）
# 鉴权：环境变量 AIH_API_KEY（或 AIH_KEY），值为插件端创建的 aih_live_<kid>_<secret>
# 地址：环境变量 AIH_BASE_URL，默认 http://127.0.0.1:18910
# 退出码：0 成功 / 1 失败、被拒绝、过期或请求出错 / 2 等待超时
import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request

TERMINAL = {"succeeded", "failed", "canceled", "expired"}


def api_base():
    return (os.environ.get("AIH_BASE_URL") or "http://127.0.0.1:18910").rstrip("/")


def api_key():
    return (os.environ.get("AIH_API_KEY") or os.environ.get("AIH_KEY") or "").strip()


def request(method, path, payload=None, timeout=30):
    """调用开放 API，返回 (http_status, data)。网络异常抛 RuntimeError。"""
    url = api_base() + path
    data = None if payload is None else json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Authorization", f"Bearer {api_key()}")
    if data is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read().decode("utf-8") or "{}"
            return resp.status, json.loads(body)
    except urllib.error.HTTPError as err:
        body = err.read().decode("utf-8") or "{}"
        try:
            return err.code, json.loads(body)
        except json.JSONDecodeError:
            return err.code, {"error": body}
    except urllib.error.URLError as err:
        raise RuntimeError(f"无法连接 {api_base()}：{err.reason}") from err


def main():
    parser = argparse.ArgumentParser(
        description="提交外部任务到 AI Helper 代理端并等待终态",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="示例：\n"
               "  echo '把这份记录整理成要点' | ./submit-and-wait.py --title 整理记录\n"
               "  ./submit-and-wait.py --title 周报 --text '...' --timeout 1800\n",
    )
    parser.add_argument("--title", help="任务标题（缺省取正文前 40 字）")
    parser.add_argument("--text", help="任务正文；省略时从标准输入读取")
    parser.add_argument("--text-file", help="从文件读取任务正文（与 --text 二选一）")
    parser.add_argument("--callback-url", help="完成后回调地址（可选）")
    parser.add_argument("--expires-days", type=int, help="待处理有效期（天），默认由代理端策略决定")
    parser.add_argument("--idempotency-key", help="幂等键：24h 内重复提交返回同一任务")
    parser.add_argument("--timeout", type=int, default=600, help="等待超时秒数，默认 600")
    parser.add_argument("--interval", type=float, default=5, help="轮询间隔秒数，默认 5")
    parser.add_argument("--json", action="store_true", help="输出任务 JSON（含结果全文）")
    parser.add_argument("--submit-only", action="store_true", help="只提交并打印 task_id，不等待")
    args = parser.parse_args()

    if not api_key():
        sys.exit("缺少 API Key：请设置环境变量 AIH_API_KEY（插件端创建的 aih_live_... 密钥）")

    text = args.text or ""
    if args.text_file:
        with open(args.text_file, "r", encoding="utf-8") as fh:
            text = fh.read()
    if not text and not sys.stdin.isatty():
        text = sys.stdin.read()
    text = text.strip()
    if not text:
        sys.exit("缺少任务正文：用 --text / --text-file 传入，或通过标准输入管道输入")

    payload = {"text": text}
    if args.title:
        payload["title"] = args.title
    if args.callback_url:
        payload["callback_url"] = args.callback_url
    if args.expires_days:
        payload["expires_in_days"] = args.expires_days
    if args.idempotency_key:
        payload["idempotency_key"] = args.idempotency_key

    try:
        status, created = request("POST", "/open/v1/tasks", payload)
    except RuntimeError as err:
        sys.exit(str(err))
    if status != 202:
        sys.exit(f"提交失败（HTTP {status}）：{created.get('error') or created.get('code') or created}")

    task_id = created.get("task_id")
    print(f"已提交: {task_id}" + ("（幂等命中，复用已有任务）" if created.get("deduped") else ""), file=sys.stderr)
    if args.submit_only:
        print(task_id)
        return 0

    started = time.time()
    last_state = None
    while True:
        try:
            status, task = request("GET", f"/open/v1/tasks/{task_id}")
        except RuntimeError as err:
            sys.exit(str(err))
        if status != 200:
            sys.exit(f"查询失败（HTTP {status}）：{task.get('error') or task.get('code') or task}")

        state = task.get("state")
        if state != last_state:
            print(f"状态: {state}", file=sys.stderr)
            last_state = state

        if state in TERMINAL:
            if args.json:
                print(json.dumps(task, ensure_ascii=False, indent=2))
            else:
                result = task.get("result") or {}
                content = (result.get("content") or "").strip()
                reason = result.get("error") or task.get("rejected_reason") or ""
                if content:
                    print(content)
                if state != "succeeded":
                    print(f"任务未成功：{state} {reason}".rstrip(), file=sys.stderr)
            return 0 if state == "succeeded" else 1

        if time.time() - started > args.timeout:
            print(f"等待超时（{args.timeout}s），任务 {task_id} 仍为 {state}", file=sys.stderr)
            return 2
        time.sleep(max(1.0, args.interval))


if __name__ == "__main__":
    sys.exit(main())
