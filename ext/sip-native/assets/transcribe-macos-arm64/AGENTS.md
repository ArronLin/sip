# transcribe-macos-arm64/
> L2 | Parent: ../../AGENTS.md

libtranscribe.dylib: transcribe.cpp 0.6.0 解码接口。仅转写子进程加载。
libggml.dylib: 调度推理后端。
libggml-base.dylib: 提供张量运算基础接口。
libggml-cpu.dylib: 在 CPU 上推理。
libggml-metal.dylib: 在 Apple 芯片的 GPU 上推理。
NOTICES.txt: 保存运行库许可声明。模型权重通过设置页单独下载。

[PROTOCOL]: Update this header on change, then check AGENTS.md
