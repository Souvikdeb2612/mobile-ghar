import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from nacl.signing import SigningKey

import updater
import windows


class UpdateTests(unittest.TestCase):
    def setUp(self):
        state = TemporaryDirectory()
        self.addCleanup(state.cleanup)
        self.root = Path(state.name)
        self.private = SigningKey.generate()
        self.public = bytes(self.private.verify_key)
        self.app = updater.Updates(self.root, 10, "a" * 64, self.public)
        self.binary = b"synthetic connector"
        self.key = "test-key"

    def manifest(self, version=11, source="b" * 64, binary=None):
        data = self.binary if binary is None else binary
        digest = hashlib.sha256(data).hexdigest()
        fields = dict(version=version, source=source, size=len(data), sha256=digest)
        message = f"MobileGharSync/v1\n{version}\n{source}\n{len(data)}\n{digest}\n".encode()
        return json.dumps(dict(fields, signature=self.private.sign(message).signature.hex())).encode()

    def stage(self, app, raw, data, result=0):
        with patch.object(updater, "fetch", side_effect=[raw, data]), patch.object(updater, "command", return_value=result):
            return app.check([self.key])

    def test_verified_update_switches_after_sync_and_preserves_keys_and_cursors(self):
        for file in ("shop.key", "shop.json", "shop.name", "shop.status"):
            (self.root / file).write_bytes(b"unchanged")
        raw = self.manifest()
        with patch.object(updater, "fetch", side_effect=[raw, self.binary]) as download, \
                patch.object(updater, "command", return_value=0) as run:
            self.assertTrue(self.app.check([self.key]))
            exe = self.app.installed(self.app.current)
            self.assertEqual(exe.read_bytes(), self.binary)
            run.assert_called_once_with(exe, "--self-test", "11", "b" * 64)
            self.assertEqual(download.call_count, 2)
            self.app.supervise(lambda: self.fail("unexpected fallback"))
            run.assert_called_with(exe, "--worker")
        for file in ("shop.key", "shop.json", "shop.name", "shop.status"):
            self.assertEqual((self.root / file).read_bytes(), b"unchanged")

    def test_manipulation_wrong_keys_and_invalid_sizes_fail_closed(self):
        original = json.loads(self.manifest())
        for field, value in (("version", 999), ("source", "c" * 64), ("sha256", "1" * 64), ("size", 3),
                             ("version", True), ("signature", "0" * 128), ("size", updater.MAX_BYTES + 1),
                             ("url", "https://example.invalid")):
            with self.subTest(field=field), self.assertRaises(Exception):
                updater.parse(json.dumps({**original, field: value}).encode(), self.public)
        with self.assertRaises(Exception):
            updater.parse(self.manifest(), bytes(SigningKey.generate().verify_key))
        for blob in (b"not JSON", b"x" * 2049, b"[]"):
            with self.assertRaises(ValueError):
                updater.parse(blob, self.public)

    def test_corrupt_transfer_never_executes_and_failed_preflight_keeps_old_version(self):
        raw = self.manifest()
        with patch.object(updater, "fetch", side_effect=[raw, b"x" * len(self.binary)]), patch.object(updater, "command") as run:
            self.assertFalse(self.app.check([self.key]))
            run.assert_not_called()
        self.assertFalse(self.app.current.exists())
        self.app.next_check = 0
        self.assertFalse(self.stage(self.app, raw, self.binary, result=1))
        self.assertFalse(self.app.current.exists())

    def test_older_equal_and_web_only_releases_skip_download_and_rate_limit_checks(self):
        for release in (self.manifest(9), self.manifest(10), self.manifest(12, "a" * 64)):
            self.app.next_check = 0
            with patch.object(updater, "fetch", return_value=release) as download:
                self.assertFalse(self.app.check([self.key]))
                self.assertFalse(self.app.check([self.key]))
                download.assert_called_once_with(self.key, "manifest", 2048)

    def test_offline_check_is_nonfatal_and_revoked_key_does_not_block_another(self):
        with patch.object(updater, "fetch", side_effect=updater.Problem("offline")):
            self.assertFalse(self.app.check([self.key]))
            self.assertNotIn(self.key, self.app.status.read_text())
        self.app.next_check = 0
        with patch.object(updater, "fetch", side_effect=[updater.Problem("revoked"), self.manifest(), self.binary]) as download, \
                patch.object(updater, "command", return_value=0):
            self.assertTrue(self.app.check(["revoked", self.key]))
            download.assert_called_with(self.key, "binary", len(self.binary))

    def test_failed_worker_rolls_back_and_does_not_loop_on_bad_release(self):
        self.assertTrue(self.stage(self.app, self.manifest(), self.binary))
        first = self.app.installed(self.app.current)
        second = updater.Updates(self.root, 11, "b" * 64, self.public)
        next_release = self.manifest(12, "c" * 64, b"bad")
        self.assertTrue(self.stage(second, next_release, b"bad"))
        with patch.object(updater, "command", side_effect=[1, 0]) as run:
            self.app.supervise(lambda: self.fail("previous release should run"))
            self.assertEqual(run.call_count, 2)
            run.assert_called_with(first, "--worker")
        self.assertEqual(self.app.installed(self.app.current), first)
        second.next_check = 0
        with patch.object(updater, "fetch", return_value=next_release) as download:
            self.assertFalse(second.check([self.key]))
            self.assertEqual(download.call_count, 1)

    def test_damaged_installed_executable_uses_builtin_without_execution(self):
        self.assertTrue(self.stage(self.app, self.manifest(), self.binary))
        self.app.installed(self.app.current).write_bytes(b"x" * len(self.binary))
        calls = []
        with patch.object(updater, "command") as run:
            self.app.supervise(lambda: calls.append(True))
            run.assert_not_called()
        self.assertEqual(calls, [True])

    def test_fresh_launcher_uses_builtin_until_new_worker_is_ready(self):
        def cycle():
            self.assertTrue(self.stage(self.app, self.manifest(), self.binary))
            return updater.RELOAD
        with patch.object(updater, "command", return_value=0) as worker:
            self.app.supervise(cycle)
            worker.assert_called_once_with(self.app.installed(self.app.current), "--worker")

    def test_manual_upgrade_preserves_existing_connection(self):
        old = self.root / "old.exe"
        old.write_bytes(b"old")
        new = self.root / "new.exe"
        new.write_bytes(self.binary)
        key = self.root / "shop.key"
        key.write_bytes(b"protected")
        with patch.object(windows, "EXE", old), patch.object(windows.sys, "executable", str(new)), \
                patch.object(windows.sys, "frozen", True, create=True):
            windows.install_binary()
        self.assertEqual(old.read_bytes(), self.binary)
        self.assertEqual(key.read_bytes(), b"protected")

    def test_poll_finishes_before_switch_and_no_keys_do_not_check(self):
        with patch.object(windows, "ROOT", self.root), patch.object(windows, "poll", return_value=self.key) as poll, \
                patch.object(updater.Updates, "check", return_value=True) as check:
            self.assertEqual(windows.run_sync(), 0)
            check.assert_not_called()
            path = self.root / "shop.key"
            path.touch()
            self.assertEqual(windows.run_sync(), updater.RELOAD)
            poll.assert_called_once_with(path)
            check.assert_called_once_with([self.key])
