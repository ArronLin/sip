#!/usr/bin/env python3
# [INPUT]: Hacker Books 站点的 data、covers 目录与 cwebp，或 --sample 及示例书目。
# [OUTPUT]: 为 sip-native 生成可按条读取的离线书目和缩略图。
# [POS]: 仅在更新数据时手动运行。日常构建直接嵌入快照。
# [PROTOCOL]: Update this header on change, then check AGENTS.md
import gzip
import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

SITE = Path(sys.argv[1])
OUT = Path(__file__).resolve().parents[1] / "ext/sip-native/assets/hackerbooks.bin"


def read(name):
    return json.loads((SITE / "data" / (name + ".json")).read_bytes())


def encoded(data):
    raw = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()
    return gzip.compress(raw, compresslevel=6, mtime=0)


def thumbnail(cover):
    file = SITE / "covers" / f"{cover}.webp"
    if not file.exists():
        return cover, None
    result = subprocess.check_output([
        "cwebp", "-quiet", "-resize", "84", "120", "-q", "65", str(file), "-o", "-"
    ])
    if result[8:12] != b"WEBP":
        raise ValueError(file)
    return cover, result


def detail(work):
    src = read("book/" + work)
    if src["id"] != work:
        raise ValueError(work)
    # 与发现页一致，优先中文，只展示前三条精选书评。
    out = {"id": work, "desc": src.get("dz") or src.get("desc")}
    out["why"] = {"why": (src.get("why") or {}).get("why", [])}
    out["comments"] = [
        {"id": c["id"], "by": c.get("by"), "sv": c.get("sv"), "x": c.get("zh") or c.get("x")}
        for c in (src.get("comments") or [])[:3]
    ]
    return encoded(out)


def pack(stream):
    index = {}

    def add(key, data):
        if key in index:
            raise ValueError(key)
        index[key] = (stream.tell(), len(data))
        stream.write(data)

    if SITE == Path("--sample"):
        books = json.loads(Path(__file__).with_name("sample-books.json").read_bytes())
        add("sample", encoded(True))
        for item in books:
            item["tp"] = ["sample"]
            add(item["id"], encoded({"id": item["id"], "desc": "示例书目，仅含图书信息。"}))
        for key in ("books", "books-top"):
            add(key, encoded(books))
        add("topics", encoded([{"slug": "sample", "name": "示例书目", "n": len(books)}]))
        add("paths", encoded({}))
        add("co-index", encoded({}))
    else:
        pack_catalog(add)
    table = encoded(index)
    stream.write(table)
    stream.write(len(table).to_bytes(4, "little"))
    print(stream.tell(), "bytes total")


def pack_catalog(add):
    books = read("books")
    if len(books) != read("meta")["n_books"]:
        raise ValueError("书目不完整")
    ids = sorted({b["c"] for b in books if (b.get("c") or 0) > 0})
    missing = set()
    with ThreadPoolExecutor(max_workers=6) as pool:
        for cover, webp in pool.map(thumbnail, ids):
            if webp:
                add(f"cover/{cover}", webp)
            else:
                missing.add(cover)
    print(len(ids) - len(missing), "covers", stream.tell(), "bytes, missing:", sorted(missing))
    if len(missing) > 2:
        raise ValueError("请检查封面镜像")
    for book in books:
        add(book["id"], detail(book["id"]))
    for name in ("books", "books-top"):
        items = books if name == "books" else read(name)
        for item in items:
            if item.get("c") in missing:
                item.pop("c")
        add(name, encoded(items))
    for name in ("topics", "co-index", "paths"):
        add(name, encoded(read(name)))

if __name__ == "__main__":
    temp = OUT.with_suffix(".tmp")
    with temp.open("wb") as stream:
        pack(stream)
    temp.replace(OUT)
