# ext/subcast-core/
> L2 | Parent: ../../AGENTS.md

Member list
Cargo.toml: Independent core crate (`subcast-core` 0.3.3) vendored from SubCast commit `0622138` so Sip compiles standalone without external sibling repositories.
assets/logo.png: Bundled PNG watermark used by `src/render.rs` when rendering media cards.
src/llm.rs: 只限制官方三款 Index 翻译模型的输出。重试遵守同一上限，截断时返回错误。
src/: Full Rust core modules (`agents`, `ctx`, `db`, `ai`, `asr`, `cloud`, `edge_tts`, `local_tts`, `llm`, `media`, `net`, `ops`, `picks`, `render`, `settings`, `shadow`, `subs`, `sync`, `videoclip`, `vocab`, `youtube`, `yt_tools`) backing Sip's podcast/YouTube playback (with QuickJS-ng & Rust BgUtil PO-Token fallback), local CLI Agent ACP/RPC warm pool & ready-default provider fallback, transcripts, cloud/local shadowing scoring, AI workflows, ASR/TTS, dynamic system proxy refresh, and offline dictionary.

[PROTOCOL]: Update this header on change, then check AGENTS.md
