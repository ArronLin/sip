# workflows/
> L2 | Parent: ../AGENTS.md

build-windows.yml: 并行检查源码和构建 Windows ZIP。分开缓存检查和打包依赖。两项通过后复验 SHA-256 与 ZIP 并上传。
build-linux.yml: 构建 GTK 包并启动验证。仅有正式标签时上传到 Release。

在 main 手动运行并留空 release_tag。两端只预热依赖和生成 CI 产物。
正式发布仅读缓存。check-build-cache.py 记录编译库数量和构建耗时。

[PROTOCOL]: Update this header on change, then check AGENTS.md
