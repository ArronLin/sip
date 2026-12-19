"""
[INPUT]: 独立目录、模拟的 GitHub 任务、微型 ZIP 和 tar.gz 安装包。
[OUTPUT]: 验证版本、提交来源、跨进程续跑和双端上传前的文件检查。
[POS]: 与 test-sync-release.py 分别覆盖公开之前和之后的发布流程。
[PROTOCOL]: Update this header on change, then check AGENTS.md
"""
import hashlib
import io
import json
import os
import subprocess
import tarfile
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import Mock, patch

import desktop_release as desktop

SOURCE = "a" * 40
CANDIDATE = "1.2.4+13"
BASE = dict(id="ai.qiaomu.sip", version="1.2.3", build=12)


def run_info(platform="win", **changes):
    fields = dict(id=51, head_sha=SOURCE, head_branch="main", event="workflow_dispatch",
                  head_repository=dict(full_name=desktop.REPO), status="completed", conclusion="success",
                  path=".github/workflows/" + desktop.WORKFLOWS[platform], html_url="https://example.test/51")
    return {**fields, **changes}


def archive(folder, platform, version="1.2.4"):
    folder.mkdir(exist_ok=True)
    name = "Sip-1.2.4-" + desktop.DESKTOP_ARCHIVES[platform]
    meta = json.dumps(dict(id="ai.qiaomu.sip", version=version)).encode()
    if platform == "win":
        with zipfile.ZipFile(folder/name, "w") as output:
            output.writestr("Sip/nsh/app.json", meta)
            output.writestr("Sip/Sip.exe", b"program")
    else:
        with tarfile.open(folder/name, "w:gz") as output:
            for file, data in [("Sip/nsh/app.json", meta), ("Sip/Sip", b"program")]:
                member = tarfile.TarInfo(file)
                member.mode = 0o755
                member.size = len(data)
                output.addfile(member, io.BytesIO(data))
    sha = hashlib.sha256((folder/name).read_bytes()).hexdigest()
    (folder/(name+".sha256")).write_text(f"{sha}  {name}\n")


class CandidateTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.root = Path(directory.name)
        self.addCleanup(directory.cleanup)
        root = patch.object(desktop, "ROOT", self.root)
        root.start()
        self.addCleanup(root.stop)
        (self.root/".nsh").mkdir()
        self.config = self.root/"nsh.json"
        self.config.write_text(desktop.versioned(BASE, "1.2.4", 13))

    def test_stage_matches_mac_and_rejects_other_versions(self):
        with patch.object(desktop, "git", return_value=json.dumps(BASE)), patch.dict(os.environ, RELEASE_TAG=""):
            desktop.stage(CANDIDATE)
            self.assertEqual(self.config.read_text(), desktop.versioned(BASE, "1.2.4", 13))
            self.assertEqual(json.loads(desktop.target("1.2.3+12")), BASE)
            for bad in ("1.2.4+12", "1.2.3+13", "1.2.4", "1.2.4+13/other"):
                with self.subTest(bad=bad), self.assertRaises(ValueError):
                    desktop.stage(bad)
        with patch.dict(os.environ, RELEASE_TAG="v1.2.3"), self.assertRaises(ValueError):
            desktop.stage(CANDIDATE)

    def test_source_changed_before_dispatch(self):
        for head, dirty, remote in (("other", "", SOURCE), (SOURCE, " M App.tsx", SOURCE),
                                    (SOURCE, "", "other")):
            with patch.object(desktop, "git", side_effect=[head, json.dumps(BASE), dirty]), \
                    patch.object(desktop, "github", return_value={"object": {"sha": remote}}), \
                    patch.object(desktop, "start") as start, self.assertRaises(ValueError):
                desktop.run("start", SOURCE, CANDIDATE)
            start.assert_not_called()

    def test_prepare_rejects_local_configuration_before_writing(self):
        self.config.write_text(json.dumps(dict(BASE, id="local.test")))
        with patch.object(desktop, "git", side_effect=[SOURCE, json.dumps(BASE), " M nsh.json"]), \
                self.assertRaises(ValueError):
            desktop.run("prepare", SOURCE, CANDIDATE)
        self.assertEqual(json.loads(self.config.read_text())["id"], "local.test")

    def test_run_must_come_from_expected_workflow_and_commit(self):
        for change in (dict(id=52), dict(event="release"), dict(head_branch="feature"),
                       dict(head_sha="old"), dict(path=".github/workflows/other.yml"),
                       dict(head_repository={"full_name": "fork/sip"})):
            with self.subTest(change=change), patch.object(desktop, "github", return_value=run_info(**change)), \
                    self.assertRaises(ValueError):
                desktop.check_run("win", SOURCE, "51")

    def test_dispatch_without_tag_and_resume(self):
        api = Mock(side_effect=[run_info(status="in_progress", conclusion=None), run_info(),
                                dict(artifacts=[dict(name="Sip-win-1.2.4+13", expired=False)])])
        with patch.object(desktop, "github", api), patch("subprocess.check_output",
                return_value="https://github.com/joeseesun/sip/actions/runs/51\n") as dispatch:
            for _ in range(3):
                desktop.start("win", SOURCE, CANDIDATE)
        dispatch.assert_called_once()
        self.assertIn("release_tag=", dispatch.call_args.args[0])
        self.assertIn("candidate=" + CANDIDATE, dispatch.call_args.args[0])

    def test_failed_or_expired_run_is_not_reused(self):
        record = desktop.receipt(SOURCE, CANDIDATE, "win")
        record.parent.mkdir(parents=True)
        for replies in ([run_info(conclusion="failure")], [run_info(), dict(artifacts=[])]):
            record.write_text("51")
            with patch.object(desktop, "github", side_effect=replies), patch("subprocess.check_output",
                    return_value="https://github.com/joeseesun/sip/actions/runs/52") as dispatch:
                desktop.start("win", SOURCE, CANDIDATE)
                dispatch.assert_called_once()
                self.assertEqual(record.read_text().strip(), "52")

    def test_failure_stops_before_downloading_even_if_other_runner_is_busy(self):
        for platform in desktop.WORKFLOWS:
            path = desktop.receipt(SOURCE, CANDIDATE, platform)
            path.parent.mkdir(exist_ok=True, parents=True)
            path.write_text("51")
        rows = [run_info(status="in_progress", conclusion=None), run_info("linux", conclusion="failure")]
        with patch.object(desktop, "preflight"), patch.object(desktop, "github", side_effect=rows), \
                patch("time.sleep") as sleep, patch.object(desktop, "collect") as collect, \
                self.assertRaises(ValueError):
            desktop.run("collect", SOURCE, CANDIDATE)
        sleep.assert_not_called()
        collect.assert_not_called()

    def test_archive_checksum_contents_and_unexpected_file(self):
        for platform in desktop.WORKFLOWS:
            folder = self.root/platform
            archive(folder, platform, "1.2.3")
            with self.assertRaises(ValueError):
                desktop.verify(folder, platform, "1.2.4")
            archive(folder, platform)
            _, checksum = desktop.verify(folder, platform, "1.2.4")
            checksum.write_text("bad")
            with self.assertRaises(ValueError):
                desktop.verify(folder, platform, "1.2.4")
            archive(folder, platform)
            (folder/"latest.json").touch()
            with self.assertRaises(ValueError):
                desktop.verify(folder, platform, "1.2.4")

    def test_interrupted_download_retries_in_clean_directory(self):
        attempts = []

        def download(command, **kwargs):
            folder = Path(command[-1])
            self.assertIn("Sip-win-" + CANDIDATE, command)
            self.assertEqual(list(folder.iterdir()), [])
            attempts.append(folder)
            if len(attempts) == 1:
                (folder/"partial").touch()
                raise subprocess.CalledProcessError(1, command, stderr=b"unexpected EOF")
            archive(folder, "win")

        with patch("subprocess.run", side_effect=download), patch("time.sleep") as sleep:
            desktop.collect("win", "51", CANDIDATE, self.root)
        sleep.assert_called_once_with(1)
        self.assertEqual(len(set(attempts)), 2)

    def test_both_packages_or_neither(self):
        def receive(key, run_id, candidate, dest):
            archive(dest/key, key)
            if broken and key == "linux":
                raise ValueError("Linux failed")
            return desktop.verify(dest/key, key, "1.2.4")
        output = self.root/".nsh/release-out"
        with patch.object(desktop, "wait_for_builds", return_value={"win":"51", "linux":"52"}), \
                patch.object(desktop, "preflight"), patch.object(desktop, "collect", side_effect=receive):
            broken = True
            with self.assertRaises(ValueError):
                desktop.run("collect", SOURCE, CANDIDATE)
            self.assertFalse(output.exists())
            broken = False
            desktop.run("collect", SOURCE, CANDIDATE)
            self.assertEqual(len(list(output.iterdir())), 4)


if __name__ == "__main__":
    unittest.main()
