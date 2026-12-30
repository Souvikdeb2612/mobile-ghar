"""Per-user Windows installer and background runner. No admin rights required."""
import ctypes
import hashlib
import json
import os
import re
import subprocess
import sys
import threading
import time
from datetime import datetime
from pathlib import Path

from tally import Problem, check_company, dashboard, sync, stock_only
from updater import PUBLIC_KEY, RELOAD, SOURCE, VERSION, Updates, write

ROOT = Path(os.getenv("LOCALAPPDATA", ".")) / "MobileGharSync"
EXE = ROOT / "MobileGharSync.exe"
RUN = r"Software\Microsoft\Windows\CurrentVersion\Run"
APP = "Mobile Ghar Sync"


class Blob(ctypes.Structure):
    _fields_ = [("size", ctypes.c_uint32), ("data", ctypes.c_void_p)]


def protect(data, decrypt=False):
    """Windows DPAPI, current Windows account. No roaming keys or plaintext files."""
    buf = ctypes.create_string_buffer(data)
    source = Blob(len(data), ctypes.addressof(buf))
    target = Blob()
    api = ctypes.windll.crypt32.CryptUnprotectData if decrypt else ctypes.windll.crypt32.CryptProtectData
    if not api(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(target)):
        raise Problem("Windows could not access the key. Connect again under the billing account.")
    try:
        return ctypes.string_at(target.data, target.size)
    finally:
        ctypes.windll.kernel32.LocalFree(ctypes.c_void_p(target.data))


def store(path, data):
    tmp = path.with_suffix(path.suffix + ".new")
    tmp.write_bytes(data)
    tmp.replace(path)


def status(path, message):
    stamp = datetime.now().strftime("%d %b %H:%M")
    store(path.with_suffix(".status"), f"{stamp}  {message}".encode())


def poll(path):
    progress = path.with_suffix(".json")
    key = None
    try:
        key = protect(path.read_bytes(), True).decode()
        state = json.loads(progress.read_text()) if progress.exists() else {}
        message = sync(key, state, lambda s: store(progress, json.dumps(s).encode()))
    except Problem as exc:
        message = str(exc)
    except Exception:
        message = "Could not finish sync. Check Tally, dashboard and Windows permissions. Retrying."
    status(path, message)
    return key


def run_sync():
    updates = Updates(ROOT)
    wake = ROOT / "sync-now"
    while list(ROOT.glob("*.key")):
        wake.unlink(missing_ok=True)
        keys = []
        for path in ROOT.glob("*.key"):
            try:
                key = poll(path)
                if key:
                    keys.append(key)
            except OSError:
                pass  # a removed key or temporarily locked status file
        if keys and updates.check(keys):
            return RELOAD
        keys.clear()
        for _ in range(150):
            if wake.exists():
                break
            time.sleep(2)
    return 0


def background(worker=False):
    import msvcrt
    with (ROOT / ("poll.lock" if worker else "runner.lock")).open("a+b") as lock:
        lock.seek(0)
        try:
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError:
            return  # another instance is polling
        if worker:
            return run_sync()
        Updates(ROOT).supervise(lambda: background(worker=True))


def install_binary():
    if not getattr(sys, "frozen", False):
        raise Problem("Run the packaged Windows application.")
    if "--settings" in sys.argv:
        return  # The installed launcher opened this verified UI.
    running = Path(sys.executable)
    if EXE.exists() and running.samefile(EXE):
        return
    data = running.read_bytes()
    if not EXE.exists() or EXE.read_bytes() != data:
        try:
            write(EXE, data)
        except PermissionError as exc:
            raise Problem("Close MobileGharSync.exe in Task Manager, then try Install update again.") from exc


def install(key):
    import winreg
    if not re.fullmatch(r"[0-9a-f]{64}", key):
        raise Problem("Paste the full key from Imports → Tally sync.")
    company = dashboard(key)["company"]
    check_company(company)
    stem = hashlib.sha256(company.casefold().encode()).hexdigest()
    path = ROOT / (stem + ".key")
    install_binary()
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, RUN) as reg:
        winreg.SetValueEx(reg, APP, 0, winreg.REG_SZ, f'"{EXE}" --background')
    store(path.with_suffix(".name"), company.encode())
    store(path, protect(key.encode()))
    status(path, "Starting sync…")
    launch()


def launch():
    (ROOT / "sync-now").touch()
    # A one-file PyInstaller child must own its own extraction directory.
    subprocess.Popen([str(EXE), "--background"], env={**os.environ, "PYINSTALLER_RESET_ENVIRONMENT": "1"})


def remove():
    import winreg
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, RUN) as reg:
        try:
            winreg.DeleteValue(reg, APP)
        except FileNotFoundError:
            pass
    for pattern in ("*.key", "*.name", "*.status", "*.json"):
        for file in ROOT.glob(pattern):
            file.unlink(missing_ok=True)
    (ROOT / "sync-now").touch()


def sync_paired_stock(directory):
    results = []
    for path in sorted(directory.glob("*.key")):
        name = "Paired company"
        try:
            if path.with_suffix(".name").exists():
                name = path.with_suffix(".name").read_text(encoding="utf-8")
            key = protect(path.read_bytes(), True).decode()
            count = stock_only(key)
            results.append(f"{name}: synced {count} stock items.")
        except Problem as exc:
            results.append(f"{name}: {exc}")
        except Exception:
            results.append(f"{name}: check the Windows account and connector permissions.")
    return "\n".join(results) or "No saved companies under this Windows login."


def window():
    import queue
    import tkinter as tk
    from tkinter import messagebox, ttk
    root = tk.Tk()
    root.title(APP)
    root.resizable(False, False)
    frame = ttk.Frame(root, padding=22)
    frame.pack(fill="both", expand=True)
    ttk.Label(frame, text=APP, font=("Segoe UI", 17, "bold")).pack(anchor="w")
    stock_result = queue.Queue()
    stock_note = tk.StringVar()
    def run_stock():
        if stock_button.instate(["disabled"]):
            return
        stock_button.configure(state="disabled")
        stock_note.set("Reading closing stock from TallyPrime…")
        threading.Thread(target=lambda: stock_result.put(sync_paired_stock(ROOT)), daemon=True).start()

    stock_button = ttk.Button(frame, text="Sync stock now", command=run_stock)
    stock_button.pack(anchor="w", pady=6)
    ttk.Label(frame, textvariable=stock_note, wraplength=490).pack(anchor="w")
    ttk.Label(frame, text=f"Windows stock connector · Build {VERSION}").pack(anchor="w")
    if Path(sys.executable).name.lower().startswith("mobilegharstock"):
        root.after(250, run_stock)

    ttk.Label(frame, text="Open the shop company in TallyPrime on this PC. Keep port 9000 local.\n"
              "Paste a key from Imports → Tally sync for each company.").pack(anchor="w", pady=10)
    key = ttk.Entry(frame, show="*", width=66)
    key.pack(fill="x")
    buttons = ttk.Frame(frame)
    buttons.pack(fill="x", pady=12)
    result = queue.Queue()
    note = tk.StringVar()
    summary = tk.StringVar()
    update_note = tk.StringVar()
    ttk.Label(frame, textvariable=note, wraplength=490).pack(anchor="w")
    ttk.Label(frame, textvariable=summary, wraplength=490).pack(anchor="w", pady=8)
    ttk.Label(frame, textvariable=update_note, wraplength=490).pack(anchor="w", pady=4)
    ttk.Label(frame, text="Connect enables sync now and at Windows sign-in, every 5 minutes.\n"
              "You can close this window. Leave Tally and the company open.").pack(anchor="w")

    def work(token):
        try:
            install(token)
            result.put("Connected. Refresh the dashboard to see invoices.")
        except Problem as exc:
            result.put(str(exc))
        except Exception:
            result.put("Could not install. Check Windows account permissions and network.")

    def connect():
        connect_btn.configure(state="disabled")
        note.set("Connecting…")
        token = key.get().strip()
        key.delete(0, "end")
        threading.Thread(target=work, args=(token,), daemon=True).start()

    def stop():
        if messagebox.askyesno(APP, "Remove all keys and stop automatic sync on this PC? Also disconnect in the dashboard to revoke keys."):
            remove()
            note.set("Local sync disabled. Disconnect in the dashboard to revoke keys.")

    def upgrade():
        try:
            install_binary()
            launch()
            upgrade_btn.configure(state="disabled")
            note.set("Installed. Saved connections and sync progress kept.")
        except Problem as exc:
            note.set(str(exc))
        except OSError:
            note.set("Could not install. Close the old connector and check Windows permissions.")

    def refresh():
        if not stock_result.empty():
            stock_note.set(stock_result.get())
            stock_button.configure(state="normal")
        if not result.empty():
            note.set(result.get())
            connect_btn.configure(state="normal")
        lines = []
        try:
            for path in ROOT.glob("*.key"):
                name = path.with_suffix(".name").read_text(encoding="utf-8")
                state = path.with_suffix(".status").read_text(encoding="utf-8")
                lines.append(name + "\n" + state)
        except OSError:
            pass
        summary.set("\n\n".join(lines))
        try:
            update_note.set(Updates(ROOT).status.read_text(encoding="utf-8"))
        except OSError:
            update_note.set("Checks for signed updates automatically after sync.")
        sync_btn.configure(state="normal" if lines else "disabled")
        root.after(1500, refresh)

    connect_btn = ttk.Button(buttons, text="Connect", command=connect)
    connect_btn.pack(side="left")
    sync_btn = ttk.Button(buttons, text="Sync bills", command=launch)
    sync_btn.pack(side="left", padx=8)
    if ("--settings" not in sys.argv and getattr(sys, "frozen", False) and list(ROOT.glob("*.key"))
            and EXE.exists() and not Path(sys.executable).samefile(EXE)):
        upgrade_btn = ttk.Button(buttons, text="Install update", command=upgrade)
        upgrade_btn.pack(side="left", padx=8)
        note.set("Already connected. Close the old connector in Task Manager, then click Install update. No key needed.")
    ttk.Button(buttons, text="Remove all connections", command=stop).pack(side="right")
    refresh()
    root.mainloop()


if __name__ == "__main__":
    ROOT.mkdir(parents=True, exist_ok=True)
    if "--background" in sys.argv:
        background()
    elif "--worker" in sys.argv:
        sys.exit(background(worker=True))
    elif "--self-test" in sys.argv:
        try:
            import tkinter
            from nacl.signing import VerifyKey
            if not VERSION or not SOURCE or (len(sys.argv) > 2 and sys.argv[2:] != [str(VERSION), SOURCE]):
                sys.exit(1)
            VerifyKey(PUBLIC_KEY)
            test = os.urandom(64)
            assert protect(protect(test), True) == test
            tkinter.Tcl()
        except Exception:
            # No interactive error dialog in the unattended updater or the Windows runner.
            if os.getenv("GITHUB_ACTIONS") == "true" and os.getenv("RUNNER_TEMP"):
                import traceback
                (Path(os.environ["RUNNER_TEMP"]) / "connector-self-test.txt").write_text(traceback.format_exc())
            sys.exit(1)
    else:
        updates = Updates(ROOT)
        selected = None
        if "--settings" not in sys.argv and EXE.exists() and Path(sys.executable).samefile(EXE):
            selected = updates.installed(updates.current)
        if selected:
            try:
                subprocess.Popen([str(selected), "--settings"], env={**os.environ, "PYINSTALLER_RESET_ENVIRONMENT": "1"})
            except OSError:
                window()
        else:
            window()
