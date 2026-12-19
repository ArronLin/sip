#!/usr/bin/env python3
"""
[INPUT]: Sip 公开 Release、本地签名产物、sip-website 和 SIP_WAIT_FOR_DESKTOP。
[OUTPUT]: 按已上传的桌面安装包发布官网版本数据与分享图，再更新 README 的版本区。
[POS]: release.sh 的最后一步。只重试 GitHub 读取。全平台发布可等齐 CI 文件再切换官网。
[PROTOCOL]: Update this header on change, then check AGENTS.md
"""
import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT.parent / "sip-website"
OUT = ROOT / ".nsh/release-out"
REPO = "joeseesun/sip"
BASE = "https://github.com/" + REPO + "/releases"
WEB = "https://sip.qiaomu.ai"
META = "src/release.json"
DESKTOP_ARCHIVES = {"win": "windows-x86_64.zip", "linux": "linux-x86_64.tar.gz"}


def run(*args, cwd=ROOT):
    return subprocess.check_output(args, cwd=cwd).decode().strip()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def github(path):
    # 只重试幂等查询。提交、推送和构建失败时保留原始错误。
    command = ("gh", "api", "repos/" + REPO + "/" + path)
    for delay in (1, 2, 4, None):
        try:
            return json.loads(subprocess.check_output(
                command, cwd=ROOT, stderr=subprocess.PIPE, timeout=30))
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
            message = (exc.stderr or b"").decode(errors="replace").strip()
            transient = isinstance(exc, subprocess.TimeoutExpired) or re.search(
                r"\bEOF\b|timed out|timeout|connection (?:reset|refused)|temporary failure|"
                r"HTTP (?:408|429|50[0234])\b", message, re.I)
            if delay is None or not transient:
                if message:
                    print(message, file=sys.stderr)
                raise
            print(f"读取 GitHub 失败，{delay} 秒后重试。", file=sys.stderr, flush=True)
            time.sleep(delay)


def assets(release):
    require(not release["draft"] and not release["prerelease"], "只同步公开正式版")
    return {a["name"]: a for a in release["assets"] if a["state"] == "uploaded"}


def current_release(tag, wait_for_desktop=False):
    # GitHub 发布后才触发两端构建。等待期间保留官网上一版可下载的链接。
    deadline = time.monotonic() + 75 * 60
    expected = {f"Sip-{tag.removeprefix('v')}-{name}{ext}"
                for name in DESKTOP_ARCHIVES.values() for ext in ("", ".sha256")}
    previous = None
    while True:
        current = github("releases/latest")
        require(current["tag_name"] == tag, "仅允许同步当前正式版")
        if not wait_for_desktop or "-ota." in tag:
            return current
        missing = sorted(expected - assets(current).keys())
        if not missing:
            return current
        if missing != previous:
            print("保留官网现有下载，等待 CI 上传", ", ".join(missing), flush=True)
            previous = missing
        require(time.monotonic() < deadline, "等待超时，请检查构建后重试官网同步")
        time.sleep(30)


def digest(asset):
    sha = asset["digest"]
    require(asset["size"] > 0 and re.fullmatch(r"sha256:[a-f0-9]{64}", sha or ""),
            "产物缺少 SHA-256")
    return sha[7:]


def metadata(current, full, verify_local=True):
    tag = current["tag_name"]
    match = re.fullmatch(r"v(\d+\.\d+\.\d+)(?:-ota\.(\d+))?", tag)
    require(match, "版本标签格式错误")
    version, ota = match.groups()
    require(full["tag_name"] == "v" + version, "缺少对应完整版本")
    latest, files = assets(current), assets(full)
    def build(items):
        numbers = [m[1] for name in items if (m := re.fullmatch(r"ai\.qiaomu\.sip-(\d+)\.nshpkg", name))]
        require(len(numbers) == 1, "构建号不唯一")
        return int(numbers[0])
    number = build(latest)
    require(not ota or int(ota) == number > build(files), "OTA 构建号不匹配")
    for name in ("latest.json", "latest.json.sig", f"ai.qiaomu.sip-{number}.nshpkg"):
        digest(latest[name])
    result = dict(version=version, tag=tag, build=number, installerBuild=build(files),
                  date=current["published_at"][:10])
    for arch, prefix in (("arm64","dmg"), ("x86_64","intel")):
        item = files[f"Sip-{version}-macos-{arch}.dmg"]
        sha = digest(item)
        require(sha == digest(files[f"Sip-macos-{arch}.dmg"]), "安装包别名校验失败")
        result[prefix + "Size"] = f"{item['size']/1e6:.1f} MB"
        result["intelSha" if prefix == "intel" else "dmgSha256"] = sha
    result["tarSha256"] = digest(files[f"Sip-{version}-macos-aarch64.tar.gz"])
    for key, suffix in DESKTOP_ARCHIVES.items():
        name = f"Sip-{version}-{suffix}"
        if name in files:
            item = files[name]
            result[key+"Sha"] = digest(item)
            result[key+"Size"] = f"{item['size']/1e6:.1f} MB"
    if verify_local:
        for name, asset in latest.items():
            require(Path(name).name == name, "产物名称异常")
            # 远端 CI 生成的安装包不在本地签名目录中。
            if name.startswith((f"Sip-{version}-windows-", f"Sip-{version}-linux-")) and not (OUT/name).exists():
                digest(asset)
                continue
            require(hashlib.sha256((OUT/name).read_bytes()).hexdigest() == digest(asset),
                    "本地产物与发布文件不同 " + name)
    return result


def readme(text, data):
    tag, version = data["tag"], data["version"]
    url = BASE + "/tag/" + tag
    def replace(pattern, value, count=1):
        nonlocal text
        text, n = re.subn(pattern, lambda _: value, text)
        require(n == count, "README 标记数量异常 " + pattern)
    replace(r'<!-- sip:version -->.*?<!-- /sip:version -->',
            f'<!-- sip:version --><a href="{url}">{tag}</a><!-- /sip:version -->')
    replace(r'(?s)<!-- sip:notes -->.*?<!-- /sip:notes -->',
            f'<!-- sip:notes -->\n\n[更新记录 · Release notes · {tag}]({url}) · '
            f'[安装包校验 · SHA-256]({BASE}/tag/v{version})\n\n<!-- /sip:notes -->')
    for arch in ["arm64","x86_64"]:
        name = f"/Sip-macos-{arch}.dmg"
        replace(re.escape(BASE) + r"/download/v[0-9.]+" + re.escape(name),
                BASE + "/download/v" + version + name, 3)
    return text


def prepare(path, name, scope):
    def git(*args):
        return run("git", *args, cwd=path)
    require(git("branch","--show-current") == "main", f"{path} 未处于 main")
    remote = git("remote","get-url","--push","origin").removesuffix(".git")
    require(remote in ("https://github.com/"+name, "git@github.com:"+name), "仓库地址不符")
    git("fetch","origin","main")
    require(not git("status","--porcelain","--",scope), f"{scope} 有本地修改")
    if git("rev-parse","HEAD") != git("rev-parse","origin/main"):
        require(scope == "." and git("rev-list","--count","origin/main..HEAD") == "0",
                f"请先同步 {path} 的 main")
        git("merge","--ff-only","origin/main")


def publish(path, files, tag):
    if not run("git","status","--porcelain","--",*files,cwd=path):
        return
    require(github("releases/latest")["tag_name"] == tag, "已有更新版本，停止旧版同步")
    run("git","add","--",*files,cwd=path)
    run("git","commit","--only","-m",f"docs: sync Sip {tag}","--",*files,cwd=path)
    run("git","push","origin","main",cwd=path)


def live(data):
    def get(path):
        return run("curl","-fsSL","--max-time","15",WEB+path)
    def matches(prefix):
        page = get(prefix + "download/")
        return (BASE+"/tag/"+data["tag"]+'"' in get(prefix)
                and data["dmgSha256"] in page and data["intelSha"] in page
                and all(data[k] in page for k in ("winSha","linuxSha") if k in data))

    for _ in range(36):
        try:
            if all(matches(p) for p in ["/","/en/"]):
                if BASE+"/tag/"+data["tag"] in get("/llms.txt"):
                    return
        except subprocess.CalledProcessError:
            pass
        time.sleep(5)
    raise RuntimeError("官网尚未同步，请检查 sip-website 的部署任务")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("tag")
    parser.add_argument("--check",action="store_true")
    args = parser.parse_args()
    wait = os.environ.get("SIP_WAIT_FOR_DESKTOP") == "1" and not args.check
    current = current_release(args.tag, wait)
    full = github("releases/tags/"+args.tag.split("-")[0]) if "-ota." in args.tag else current
    data = metadata(current, full)
    if not args.check:
        prepare(ROOT, REPO, "README.md")
        prepare(SITE, "joeseesun/sip-website", ".")
    meta = SITE/META
    old = json.loads(meta.read_text())
    require(data["build"] >= old["build"], "禁止构建号回退")
    doc = ROOT/"README.md"
    before = doc.read_text()
    after = readme(before, data)
    if args.check:
        require(old == data and before == after, "官网或 README 待同步")
    elif old != data:
        og = SITE/"public/og.png"
        original, image = meta.read_bytes(), og.read_bytes()
        try:
            run("npm","ci","--no-audit","--no-fund",cwd=SITE)
            meta.write_text(json.dumps(data,indent=2)+"\n")
            for step in ("og","build","check:analytics"):
                run("npm","run",step,cwd=SITE)
            for page in ("download/index.html","en/download/index.html","llms.txt"):
                body = (SITE/"dist"/page).read_text()
                require(all(data[k] in body for k in ("dmgSha256","intelSha","tag")), page)
        except BaseException:
            meta.write_bytes(original)
            og.write_bytes(image)
            raise
        publish(SITE,[META,"public/og.png"],args.tag)
    live(data)
    if before != after:
        require(doc.read_text() == before, "README 已被其他任务修改")
        doc.write_text(after)
        publish(ROOT,["README.md"],args.tag)
    require(github("readme")["sha"] == run("git","hash-object","README.md"),
            "远程 README 未更新")
    print("官网与 README 已核验",args.tag)


if __name__ == "__main__":
    main()
