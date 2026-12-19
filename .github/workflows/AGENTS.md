# workflows/
> L2 | Parent: ../AGENTS.md

build-windows.yml: 并行检查源码和构建 Windows ZIP。两项通过后复验 SHA-256 与 ZIP 并上传。
build-linux.yml: 从正式标签构建 GTK 包。启动验证后上传。

[PROTOCOL]: Update this header on change, then check AGENTS.md
