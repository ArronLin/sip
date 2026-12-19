"""
[INPUT]: GitHub CLI、已登录的 Sip 仓库及只读 API 路径。
[OUTPUT]: 仓库地址、只读命令的有限重试、JSON 查询和前置条件校验。
[POS]: 桌面构建与官网同步共用。构建、提交、上传不能进入重试循环。
[PROTOCOL]: Update this header on change, then check AGENTS.md
"""
import json
import re
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPO = "joeseesun/sip"
DESKTOP_ARCHIVES = {"win": "windows-x86_64.zip", "linux": "linux-x86_64.tar.gz"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_github(request):
    # 只重试幂等读取。提交、推送和构建失败时保留原始错误。
    for delay in (1, 2, 4, None):
        try:
            return request()
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
            message = (exc.stderr or b"").decode(errors="replace").strip()
            transient = isinstance(exc, subprocess.TimeoutExpired) or re.search(
                r"\bEOF\b|timed out|timeout|connection (?:reset|refused)|temporary failure|SSL_ERROR_SYSCALL|"
                r"HTTP (?:408|429|50[0234])\b", message, re.I)
            if delay is None or not transient:
                if message:
                    print(message, file=sys.stderr)
                raise
            print(f"读取 GitHub 失败，{delay} 秒后重试。", file=sys.stderr, flush=True)
            time.sleep(delay)


def github(path):
    command = ("gh", "api", "repos/" + REPO + "/" + path)
    return json.loads(read_github(lambda: subprocess.check_output(
        command, cwd=ROOT, stderr=subprocess.PIPE, timeout=30)))
