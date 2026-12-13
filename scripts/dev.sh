#!/usr/bin/env bash
# [INPUT]: 本机 NSH、Rust 工具链和已准备的资源。
# [OUTPUT]: 把命令参数传给 nsh run。
# [POS]: 开发运行入口。打包发布使用 release.sh。
# [PROTOCOL]: Update this header on change, then check AGENTS.md
set -euo pipefail
export PATH="$HOME/.local/bin:$PATH"
export RUSTUP_TOOLCHAIN="${RUSTUP_TOOLCHAIN:-1.99.1}"
cd "$(dirname "$0")/.."
exec nsh run "$@"
