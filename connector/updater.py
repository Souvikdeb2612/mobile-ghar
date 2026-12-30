"""Signed, side-by-side Windows updates. Only the installed launcher owns runner.lock."""
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import subprocess
import time

from tally import HOST, PATH, Problem, request

try:
    from build_info import PUBLIC_KEY, SOURCE, VERSION
except ModuleNotFoundError:  # No release identity in a source checkout.
    PUBLIC_KEY, SOURCE, VERSION = b"", "", 0

MAX_BYTES = 64 * 1024 * 1024
RELOAD = 42
INTERVAL = 3600


def parse(raw, public_key):
    from nacl.signing import VerifyKey

    if len(raw) > 2048:
        raise ValueError("Oversized manifest")
    release = json.loads(raw)
    if not isinstance(release, dict) or set(release) != {"version", "source", "size", "sha256", "signature"}:
        raise ValueError("Unexpected manifest")
    version, size = release["version"], release["size"]
    if type(version) is not int or not 0 < version < 2**53 or type(size) is not int or not 0 < size <= MAX_BYTES:
        raise ValueError("Invalid release numbers")
    for key, length in (("source", 64), ("sha256", 64), ("signature", 128)):
        field = release[key]
        if not isinstance(field, str) or len(field) != length or not re.fullmatch("[0-9a-f]+", field):
            raise ValueError("Invalid signature or hash")
    message = f"MobileGharSync/v1\n{version}\n{release['source']}\n{size}\n{release['sha256']}\n".encode("ascii")
    VerifyKey(public_key).verify(message, bytes.fromhex(release["signature"]))
    return release


def fetch(key, part, limit):
    # Fixed HTTPS origin. Never follow a redirect or take a URL from release data.
    return request(http.client.HTTPSConnection(HOST, timeout=30), "GET", PATH + "?connector=" + part,
                   None, {"Authorization": "Bearer " + key}, limit)


def write(path, data):
    tmp = path.with_suffix(path.suffix + ".tmp")
    try:
        tmp.write_bytes(data)
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def command(exe, *args):
    return subprocess.run([str(exe), *args], env={**os.environ, "PYINSTALLER_RESET_ENVIRONMENT": "1"},
                          timeout=60 if "--self-test" in args else None).returncode


def matches(data, release):
    return len(data) == release["size"] and hashlib.sha256(data).hexdigest() == release["sha256"]


class Updates:
    def __init__(self, root, version=VERSION, source=SOURCE, public_key=PUBLIC_KEY):
        self.folder = Path(root) / "updates"
        self.current = self.folder / "current.release"
        self.previous = self.folder / "previous.release"
        self.rejected = self.folder / "rejected.release"
        self.status = self.folder / "update.status"
        self.version, self.source, self.public_key = version, source, public_key
        self.next_check = 0

    def note(self, text):
        try:
            write(self.status, text.encode("utf-8"))
        except OSError:
            pass

    def binary(self, release):
        return self.folder / (release["sha256"] + ".exe")

    def installed(self, path):
        try:
            release = parse(path.read_bytes(), self.public_key)
            exe = self.binary(release)
            if release["version"] > self.version and exe.stat().st_size == release["size"] and matches(exe.read_bytes(), release):
                return exe
        except Exception:
            pass
        return None

    def check(self, keys):
        if not self.version or time.monotonic() < self.next_check:
            return False
        self.next_check = time.monotonic() + INTERVAL
        try:
            self.folder.mkdir(exist_ok=True)
            for key in keys:
                try:
                    raw = fetch(key, "manifest", 2048)
                    break
                except Problem:
                    continue  # A disconnected company must not prevent another from updating.
            else:
                raise ValueError("No usable connection")
            release = parse(raw, self.public_key)
            rejected = self.local_version(self.rejected)
            floor = max(self.version, rejected)
            if release["version"] <= floor or release["source"] == self.source:
                if rejected < self.version:
                    self.note("Automatic updates on. Build " + str(self.version))
                return False
            data = fetch(key, "binary", release["size"])
            if not matches(data, release):
                raise ValueError("Release changed during download")
            exe = self.binary(release)
            write(exe, data)
            if not matches(exe.read_bytes(), release) or command(exe, "--self-test", str(release["version"]), release["source"]):
                raise ValueError("New connector failed self-test")
            if self.local_version(self.current) == self.version:
                write(self.previous, self.current.read_bytes())
            else:
                self.previous.unlink(missing_ok=True)
            write(self.current, raw)  # atomic activation only after full verification
            self.note("Starting verified build " + str(release["version"]))
            return True
        except Exception:
            self.note("Update check failed. Sync continues. Will retry automatically.")
            return False

    def local_version(self, path):
        try:
            return parse(path.read_bytes(), self.public_key)["version"]
        except Exception:
            return 0

    def rollback(self):
        # Block a failing release on this PC until a newer signed build appears.
        self.note("Update failed to start. Using the previous version.")
        if self.local_version(self.current) > self.local_version(self.rejected):
            write(self.rejected, self.current.read_bytes())
        if self.installed(self.previous):
            os.replace(self.previous, self.current)
        else:
            self.current.unlink(missing_ok=True)

    def cleanup(self):
        try:
            keep = {self.installed(path) for path in (self.current, self.previous)}
            for exe in self.folder.glob("*.exe"):
                if exe not in keep and re.fullmatch("[0-9a-f]{64}", exe.stem):
                    exe.unlink(missing_ok=True)
        except OSError:
            pass  # A window may still have an older build open.

    def supervise(self, builtin):
        """Keep the original launcher in place so no running EXE is ever overwritten."""
        while True:
            exe = self.installed(self.current)
            if not exe:
                version = self.local_version(self.current)
                if self.current.exists() and (not version or version > self.version):
                    try:
                        self.rollback()
                        continue
                    except OSError:
                        pass
                if builtin() == RELOAD:
                    continue
                return
            try:
                self.cleanup()
                result = command(exe, "--worker")
            except OSError:
                result = 1
            if result == 0:
                return
            if result != RELOAD or self.installed(self.current) == exe:
                try:
                    self.rollback()
                except OSError:
                    builtin()
                    return
