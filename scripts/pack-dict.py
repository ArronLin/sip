#!/usr/bin/env python3
# [INPUT]: ext/sip-native/assets/dict/en.json
# [OUTPUT]: ext/sip-native/assets/dict/en.sqlite.gz (WITHOUT ROWID B-Tree 词典索引)
# [POS]: 仅在词典源更新时手动运行；将 4MB JSON 编译为内存零加载、毫秒级查询的只读 SQLite 索引。
# [PROTOCOL]: Update this header on change, then check AGENTS.md
import gzip
import json
import sqlite3
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "ext/sip-native/assets/dict/en.json"
OUT = ROOT / "ext/sip-native/assets/dict/en.sqlite.gz"


def build() -> None:
    data = json.loads(SRC.read_bytes())
    words = data.get("words", {})
    forms = data.get("forms", {})

    with tempfile.TemporaryDirectory() as tmp:
        db_path = Path(tmp) / "en.sqlite"
        conn = sqlite3.connect(db_path)
        conn.execute("PRAGMA page_size = 4096")
        conn.execute("PRAGMA journal_mode = OFF")
        conn.execute("PRAGMA synchronous = OFF")
        conn.execute(
            "CREATE TABLE words (w TEXT PRIMARY KEY, ipa TEXT NOT NULL, m TEXT NOT NULL, t INTEGER NOT NULL, r INTEGER NOT NULL) WITHOUT ROWID"
        )
        conn.execute(
            "CREATE TABLE forms (f TEXT PRIMARY KEY, w TEXT NOT NULL) WITHOUT ROWID"
        )
        conn.executemany(
            "INSERT OR REPLACE INTO words (w, ipa, m, t, r) VALUES (?, ?, ?, ?, ?)",
            ((k, v[0], v[1], int(v[2]), int(v[3])) for k, v in words.items()),
        )
        conn.executemany(
            "INSERT OR REPLACE INTO forms (f, w) VALUES (?, ?)",
            ((k, v) for k, v in forms.items() if v in words),
        )
        conn.commit()
        conn.execute("VACUUM")
        conn.close()

        raw = db_path.read_bytes()
        gz = gzip.compress(raw, compresslevel=9, mtime=0)
        tmp_out = OUT.with_suffix(".gz.tmp")
        tmp_out.write_bytes(gz)
        tmp_out.replace(OUT)
        print(f"Packed {len(words)} words, {len(forms)} forms: raw={len(raw)} bytes, gz={len(gz)} bytes")


if __name__ == "__main__":
    build()
