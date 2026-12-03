#!/usr/bin/env python3
"""Real Pi CLI + PTY integration test for the Pixel inline card; no LLM/API call.

Run from the package root: python3 test/tui-smoke.py
Requires a POSIX PTY, Node on PATH, installed deps and `pnpm setup:pixel`.
"""
import errno
import fcntl
import json
import os
from pathlib import Path
import pty
import re
import select
import shutil
import signal
import struct
import subprocess
import sys
import tempfile
import termios
import time

ROOT = Path(__file__).resolve().parent.parent
master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 100, 720, 900))
# Capability detection is deterministic; this is a byte-level integration test,
# not a claim that this PTY implements a terminal graphics protocol.
# Do not inherit provider/model credentials or Pi session configuration. The
# explicit offline fixture provider below performs no network requests.
env = {key: os.environ[key] for key in ("PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS") if key in os.environ}
env.update(PI_OFFLINE="1", TERM="xterm-kitty", PI_TRUE_COLOR="1", PI_IMAGE_PROTOCOL="kitty")

output = bytearray()
all_output = bytearray()
with tempfile.TemporaryDirectory(prefix="pi-wc-tui-") as config:
    Path(config, "settings.json").write_text(json.dumps({"quietStartup": True, "checkUpdates": False}))
    cli = ROOT / "node_modules/@earendil-works/pi-coding-agent/dist/cli.js"
    process = subprocess.Popen([
        shutil.which("node"), str(cli), "--agent-dir", config,
        "--no-session", "--no-extensions", "--no-mcp", "--no-skills",
        "--no-prompt-templates", "--no-context-files", "--offline",
        "--approve", "--tui-mode", "fullscreen", "--provider", "offline-fixture", "--model", "no-network",
        "--extension", str(ROOT / "index.ts"),
        "--extension", str(ROOT / "test/tui-context.ts"),
    ], stdin=slave, stdout=slave, stderr=slave, cwd=ROOT, env=env, start_new_session=True)
    os.close(slave)

    def drain(seconds):
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            readable, _, _ = select.select([master], [], [], min(.1, max(0, deadline-time.monotonic())))
            if not readable:
                continue
            try:
                data = os.read(master, 65536)
            except OSError as error:
                if error.errno == errno.EIO:
                    return
                raise
            if not data:
                return
            output.extend(data)
            all_output.extend(data)
            # Answer terminal status/device queries so startup does not wait on
            # capability probes. Pixel-cell reports match the PTY geometry.
            if b"\x1b[6n" in data:
                os.write(master, b"\x1b[1;1R")
            if b"\x1b[c" in data:
                os.write(master, b"\x1b[?1;2c")
            if b"\x1b[16t" in data:
                os.write(master, b"\x1b[6;18;9t")

    def until(needle, timeout=20):
        deadline = time.monotonic()+timeout
        while needle not in output:
            if process.poll() is not None:
                raise AssertionError("Pi exited before expected output")
            if time.monotonic() > deadline:
                raise AssertionError("Timed out waiting for " + repr(needle))
            drain(.1)

    def snapshot(columns, rows):
        path = ROOT / "artifacts" / "inline-layout.ansi"
        path.parent.mkdir(exist_ok=True)
        path.write_bytes(all_output)
        result = subprocess.run([shutil.which("node"), str(ROOT / "test/terminal-layout.mjs"), str(path), str(columns), str(rows)], capture_output=True, text=True, check=True)
        return json.loads(result.stdout)

    try:
        until(b"\x1b]0;")
        drain(.5)
        os.write(master, b"/inline-card-context\r")
        until(b"THINKING_ABOVE_CARD")
        drain(.2)
        os.write(master, b"/web-component examples/counter.html\r")
        until("\U0010EEEE".encode())
        until(b"f=32")
        drain(.2)
        layout = snapshot(100, 40)
        preceding = next(row for row, line in enumerate(layout["lines"]) if "THINKING_ABOVE_CARD" in line)
        assert layout["imageRows"] and min(layout["imageRows"]) > preceding, "browser must be below response/thinking"
        assert len(layout["imageRows"]) <= 22, "inline browser must not fill the screen"
        # Opening a card never steals the keyboard: Ctrl+Alt+W focuses it.
        os.write(master, b"\x1b\x17")
        drain(.2)
        os.write(master, b"\r\r")
        drain(.2)
        # Force Pi full redraw and a browser viewport resize, without reload.
        fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack("HHHH", 36, 92, 648, 828))
        os.kill(process.pid, signal.SIGWINCH)
        drain(1)
        os.write(master, b"\x11")
        until(b"[Reopen]")
        drain(.2)
        layout = snapshot(92, 36)
        assert not layout["imageRows"], "collapsed card must leave no image over text"
        row = next(row for row, line in enumerate(layout["lines"]) if "Counter" in line and "[Reopen]" in line)
        column = layout["lines"][row].index("Counter") + 1
        output.clear()
        os.write(master, f"\x1b[<0;{column+1};{row+1}M\x1b[<0;{column+1};{row+1}m".encode())
        until("\U0010EEEE".encode())
        drain(.2)
        os.write(master, b"\r\t\r")
        until(b'"count":3')
        output.clear()

        os.write(master, b"/web-component examples/selection.html\r")
        until(b"Selection")
        until(b"\x1b_Ga=T")
        until("\U0010EEEE".encode())
        assert b"f=32" in output
        drain(.5)
        # Focus the rendered card, choose the second option and submit it.
        os.write(master, b"\x1b\x17")
        drain(.2)
        os.write(master, b"\x1b[B\t\r")
        until(b'"choice":"design"')

        # Open another component and close it, proving cleanup/reopening work
        # through the actual harness.
        output.clear()
        os.write(master, b"/web-component examples/2048.html\r")
        until("\u25be 2048".encode())
        until("\U0010EEEE".encode())
        drain(2)
        os.write(master, b"\x1b\x17")  # explicitly focus; opening a card never steals focus
        drain(.2)
        os.write(master, b"\x11")
        until(b"[Reopen]")

        # Exercise the A2UI tool row and action through the real Pi TUI, using
        # the no-network fixture provider rather than a real model.
        output.clear()
        os.write(master, b"MAKE_A2UI_FIXTURE\r")
        until(b"A2UI Live")
        until("\U0010EEEE".encode())
        drain(.5)
        os.write(master, b"\x1b\x17")
        drain(.2)
        os.write(master, b"\t\r")
        until(b"smoke_confirm")
        drain(.5)
        os.write(master, b"\x1b")  # give keyboard focus back to Pi
        drain(.2)
        output.clear()
        os.write(master, b"/a2ui-close smoke\r")
        until(b"Dismissed A2UI surface smoke")
        drain(.3)
        output.clear()
        os.write(master, b"MAKE_A2UI_JIT_FIXTURE\r")
        until(b"A2UI JIT")
        until("\U0010EEEE".encode())
        drain(.5)
        os.write(master, b"\x1b\x17")
        drain(.2)
        os.write(master, b"\t\r")
        until(b"jit_confirm")
        until(b'"score":6')

        assert all_output.count(b"\x1b[?1049h") == 1, "guest must not enter alternate screen"
        assert all_output.count(b"\x1b[?1049l") == 0, "guest must not leave Pi alternate screen"
        print("PASS: real Pi TUI + Pixel: selection → result → reopen 2048 → Ctrl+Q → A2UI + JIT actions",
              "+ inline-layout/resize/click-reopen/state")
    except BaseException:
        (ROOT / "artifacts").mkdir(exist_ok=True)
        (ROOT / "artifacts" / "tui-pixel.log").write_bytes(output)
        text = output.decode("utf-8", errors="replace")
        print(re.sub(r"\x1b\[[0-?]*[ -/]*[@-~]", "", text)[-3000:], file=sys.stderr)
        raise
    finally:
        process.terminate()
        try:
            process.wait(timeout=8)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait()
        os.close(master)
