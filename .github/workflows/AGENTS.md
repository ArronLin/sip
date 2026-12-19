# workflows/
> L2 | Parent: ../AGENTS.md

build-windows.yml: 并行检查源码和构建 Windows ZIP。分开缓存检查和打包依赖。两项通过后复验 SHA-256 与 ZIP 并上传。
build-linux.yml: 构建 GTK 包并启动验证。仅有正式标签时上传到 Release。

两端只为 runner 分配 16 个代码生成单元。编译优化等级、符号剥离和测试不变。
留空 release_tag 时，两端仅生成 CI 产物。main 上的任务可保存缓存。
candidate 指定统一版本与构建号。候选任务不进入写入 Release 的作业。
release.sh 已捆绑两端安装包时，发布事件跳过重复构建。
check-build-cache.py 记录编译库数量和构建耗时。

[PROTOCOL]: Update this header on change, then check AGENTS.md
