# scripts/
> L2 | Parent: ../AGENTS.md

prepare.sh: 核验相邻 SubCast 的提交和资产。缺少书目时才生成示例。
sample-books.json: 仅提供六条书目与统计值。不含书评与封面。
dev.sh: 使用指定 Rust 工具链运行本地应用。
release.sh: 生成 Developer ID 签名并经 Apple notarization 公证装订的应用、DMG 安装包（含 Sip-macos-arm64.dmg）、zstd 差分更新、latest.json(.sig) 并附 SHA-256 发布到 GitHub Releases。仅发布时执行。
pack-hackerbooks.py: 将站点数据转换为内置快照。更新时运行 python3 scripts/pack-hackerbooks.py ../hackerbook/site。需 cwebp。保留榜单、简介、推荐理由和前三条书评。封面按两倍显示尺寸编码。

公开构建使用 --sample。完整快照留在本机。完整快照来源为 Hacker Books 站点 2026-11-02 数据。包括 15,362 本书与 13,591 张封面。更新后校验源数据总数，并更新 hackerbooks.rs 的快照测试。

[PROTOCOL]: Update this header on change, then check AGENTS.md
