#!/usr/bin/env python3
"""
[INPUT]: 桌面构建任务、SIP_CANDIDATE、Rust 缓存状态和 NSH 在 target 生成的依赖。
[OUTPUT]: 将恢复和保留的库数、字节数及用时写入 Actions 摘要。
[POS]: 为空缓存或全部重编报警。只在无标签演练中阻止写入无效缓存。
[PROTOCOL]: Update this header on change, then check AGENTS.md
"""
import json
import os
import sys
import time
from pathlib import Path


def libraries(profile):
    # Cargo 为交叉编译额外创建目标平台子目录。
    result = {}
    for path in Path("target").glob(f"**/{profile}/deps/*.rlib"):
        info = path.stat()
        if info.st_size:
            result[str(path)] = [info.st_size, info.st_mtime_ns]
    return result


def report(message):
    print(message, flush=True)
    with Path(os.environ["GITHUB_STEP_SUMMARY"]).open("a", encoding="utf-8") as output:
        print(message, file=output)


def main(phase, task):
    profile = {"check": "describe", "package": "runner"}[task]
    state = Path(os.environ["RUNNER_TEMP"]) / f"sip-cache-{profile}.json"
    current = libraries(profile)
    size = sum(pair[0] for pair in current.values())
    if phase == "before":
        hit = os.environ.get("CACHE_HIT") == "true"
        report(f"- {profile} 缓存精确命中 {hit}，恢复 {len(current)} 个库，共 {size:,} 字节。")
        state.write_text(json.dumps([time.monotonic(), current]), encoding="utf-8")
        if not hit or current:
            return
        problem = f"{profile} 缓存命中但没有可用的 Rust 库，请检查 target 路径和缓存键。"
    elif phase == "after":
        start, previous = json.loads(state.read_text(encoding="utf-8"))
        kept = sum(current.get(path) == info for path, info in previous.items())
        report(f"- {profile} 构建后有 {len(current)} 个库，共 {size:,} 字节。"
               f"其中 {kept} 个原有库大小和修改时间均未变。间隔 {time.monotonic()-start:.1f} 秒。")
        if current:
            if previous and not kept:
                print(f"::warning::{profile} 中恢复的库全部发生了变化，请检查工具链与缓存键。")
            return
        problem = f"{profile} 未找到编译库，请核对构建日志和 target 路径。"
    else:
        raise ValueError(phase)
    print(f"::warning::{problem}")
    if os.environ.get("GITHUB_EVENT_NAME") == "workflow_dispatch" and not os.getenv("SIP_CANDIDATE"):
        raise SystemExit(problem)


if __name__ == "__main__":
    main(*sys.argv[1:])
