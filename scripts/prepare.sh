#!/usr/bin/env bash
# [INPUT]: Git、Python 3、相邻的 SubCast 源码或公开仓库。
# [OUTPUT]: 核对 SubCast 版本。缺少书目时生成示例快照。
# [POS]: 首次构建前运行。保留已有仓库和完整书目。
# [PROTOCOL]: Update this header on change, then check AGENTS.md
set -euo pipefail
cd "$(dirname "$0")/.."
rev=04af3af12764cc13dba8cc901d5ee5a9df2b1f41
if [[ ! -e ../subcast ]]; then
  git clone --no-checkout https://github.com/joeseesun/subcast.git ../subcast
  git -C ../subcast checkout --detach "$rev"
fi
if [[ ! -f ../subcast/crates/subcast-core/Cargo.toml || ! -f ../subcast/public/dict/en.json ||
      ! -f ../subcast/src/assets/logo.png || "$(git -C ../subcast rev-parse HEAD)" != "$rev" ]]; then
  echo "需要相邻目录 ../subcast 的完整版本 $rev。请在空父目录中克隆 Sip 再运行此脚本。已有文件保持原样。" >&2
  exit 1
fi
if [[ ! -e ext/sip-native/assets/hackerbooks.bin ]]; then
  python3 scripts/pack-hackerbooks.py --sample
fi
