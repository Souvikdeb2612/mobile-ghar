"""Windows CI: exercise the real EXE against an ephemeral, signed release."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import updater
from build_info import PUBLIC_KEY, SOURCE, VERSION

dist = Path("dist")
manifest = (dist / "release.json").read_bytes()
binary = (dist / "MobileGharSync.exe").read_bytes()
temporary_key = bytes.fromhex((dist / "test.pub").read_text())
assert temporary_key != PUBLIC_KEY
with TemporaryDirectory() as state, patch.dict(os.environ, LOCALAPPDATA=state):
    root = Path(state) / "MobileGharSync"
    root.mkdir()
    updates = updater.Updates(root, VERSION - 1, "0" * 64, temporary_key)
    # Nothing is contacted and there are no real connection keys in the test profile.
    with patch.object(updater, "fetch", side_effect=[manifest, binary]):
        assert updates.check(["synthetic"]), "new package failed its signed upgrade test"
    exe = updates.installed(updates.current)
    assert exe is not None
    assert updater.command(exe, "--self-test", str(VERSION), SOURCE) == 0
    assert updater.command(exe, "--self-test", str(VERSION - 1), SOURCE) != 0
    updates.supervise(lambda: (_ for _ in ()).throw(AssertionError("failed worker startup")))
    assert updates.installed(updates.current) == exe
    exe.write_bytes(b"damaged")
    fallback = []
    updates.supervise(lambda: fallback.append(True))
    assert fallback == [True] and not updates.current.exists()
print("Verified signed upgrade, worker launch and rollback on Windows.")
