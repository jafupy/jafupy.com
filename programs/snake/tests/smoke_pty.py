#!/usr/bin/env python3
"""Exercise the native executable through a Unix pseudoterminal (stdlib only)."""
import fcntl
import json
import os
from pathlib import Path
import pty
import re
import select
import signal
import struct
import subprocess
import tempfile
import termios
import time


def main():
    root = Path(__file__).resolve().parents[1]
    binary = root / "target/release/snake"
    with tempfile.TemporaryDirectory(prefix="snake-pty-") as tmp:
        save_path = Path(tmp) / "save.json"
        master, slave = pty.openpty()
        fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 24, 80, 0, 0))
        before = termios.tcgetattr(slave)
        env = {**os.environ, "TERM": "xterm-256color", "SNAKE_SAVE": str(save_path)}
        process = subprocess.Popen([str(binary)], stdin=slave, stdout=slave, stderr=slave, env=env)
        output = bytearray()

        def visible_text():
            # Cell updates may split a visible sentence across cursor/SGR
            # sequences. Check the resulting screen, not raw byte substrings.
            screen = [[" "] * 80 for _ in range(60)]
            x = y = 0
            parts = re.split(r"(\x1b\[[?0-9;]*[A-Za-z])", output.decode("utf-8", errors="replace"))
            for part in parts:
                if part.startswith("\x1b["):
                    args, command = part[2:-1], part[-1]
                    if command in ("H", "f"):
                        values = [int(v or "1") for v in args.split(";")]
                        y = (values[0] if values else 1) - 1
                        x = (values[1] if len(values) > 1 else 1) - 1
                    elif command == "J" and args == "2":
                        screen = [[" "] * 80 for _ in range(60)]
                    elif command == "K" and 0 <= y < 60:
                        for col in range(max(0, x), 80): screen[y][col] = " "
                    continue
                for c in part:
                    if c == "\r": x = 0
                    elif c == "\n": y += 1
                    elif c >= " ":
                        if 0 <= y < 60 and 0 <= x < 80: screen[y][x] = c
                        x += 1
            return "\n".join("".join(row) for row in screen)

        def drain(seconds=0.1):
            deadline = time.monotonic() + seconds
            while time.monotonic() < deadline:
                if select.select([master], [], [], max(0, deadline - time.monotonic()))[0]:
                    output.extend(os.read(master, 65536))

        def key(value, delay=0.1):
            os.write(master, value)
            drain(delay)

        def resize(cols, rows):
            fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
            process.send_signal(signal.SIGWINCH)
            drain()

        try:
            drain(0.25)
            assert b"SNAKE" in output, output[-1000:]
            key(b"\r", 0.15)
            key(b" ")  # pause
            key(b"\x13")  # Ctrl+S
            saved = json.loads(save_path.read_text())
            assert saved["direction"] == "Right", saved
            assert saved["width"] == 80 and saved["height"] == 48, saved
            key(b"\x1b", 0.15)  # Escape must return to an operable menu
            key(b"l")
            key(b"f")
            assert json.loads(save_path.read_text()) == saved
            resize(32, 10)
            assert "TERMINAL TOO SMALL" not in visible_text()
            key(b"f")
            smaller = json.loads(save_path.read_text())
            assert (smaller["width"], smaller["height"]) == (32, 20), smaller
            assert smaller["score"] == saved["score"]
            key(b" ", 0.16)  # play continues on the resized board
            key(b" ")
            key(b"f")
            moved = json.loads(save_path.read_text())
            assert moved["snake"][0]["x"] > smaller["snake"][0]["x"], moved
            assert moved["snake"][0]["y"] == smaller["snake"][0]["y"], moved
            resize(80, 24)
            key(b"f")
            moved = json.loads(save_path.read_text())
            assert (moved["width"], moved["height"]) == (80, 48), moved
            # Corrupt loads must report an error and preserve the live board.
            save_path.write_text("{}")
            key(b"l")
            key(b"f")
            assert json.loads(save_path.read_text()) == moved
            # Several keys sent in one burst must retain turn order, although
            # the game applies only one turn per 75 ms simulation tick.
            save_path.write_text(json.dumps({
                "version": 1, "width": 16, "height": 16,
                "snake": [{"x": 8, "y": 8}], "direction": "Right",
                "food": {"x": 0, "y": 0}, "score": 0,
            }))
            key(b"l")
            key(b"f")
            paused_state = json.loads(save_path.read_text())
            phases = {visible_text().splitlines()[4][8]}
            # No input during this interval: the pause timer must wake rendering.
            for _ in range(5):
                drain(0.16)
                phases.add(visible_text().splitlines()[4][8])
            assert {" ", "▀"}.issubset(phases), phases
            assert "Score: 0" in visible_text()
            key(b"f")
            assert json.loads(save_path.read_text()) == paused_state, "Paused snake moved while blinking"
            key(b" wa", 0.18)  # resume, up, left; captured before tick one
            key(b" ")
            key(b"f")
            burst = json.loads(save_path.read_text())
            assert burst["direction"] == "Left", burst
            assert burst["snake"][0]["y"] == 7, burst
            assert burst["snake"][0]["x"] < 8, burst
            assert b"\x1b[32m" in output and b"\x1b[31m" in output
            assert b"\x1b[38;" not in output and b"\x1b[48;" not in output
            key(b"\x1b", 0.15)
            key(b"i", 0.18)
            key(b" ")
            key(b"f")
            infinite = json.loads(save_path.read_text())
            assert infinite["mode"] == "infinite" and infinite["version"] == 2, infinite
            assert infinite["snake"][0]["x"] > 0, infinite
            assert visible_text().splitlines()[12][40] == "▀", "Infinite head is not centred"
            resize(32, 10)
            key(b"f")
            assert json.loads(save_path.read_text()) == infinite, "Resize modified the infinite world"
            key(b" ", 0.18)
            key(b" ")
            assert visible_text().splitlines()[5][16] == "▀", "Moving head left the camera centre"
            key(b"f")
            travelling = json.loads(save_path.read_text())
            assert travelling["snake"][0]["x"] > infinite["snake"][0]["x"], travelling
            assert travelling["seed"] == infinite["seed"]
            key(b"\x1b", 0.15)
            key(b"l")
            key(b"f")
            assert json.loads(save_path.read_text()) == travelling, "Infinite save did not round-trip"
            key(b"q")
            assert process.wait(timeout=3) == 0, output[-2000:]
            assert termios.tcgetattr(slave) == before, "Terminal attributes not restored"
            assert b"\x1b[?7l" in output, "Autowrap must be disabled for the bottom-right cell"
            assert b"\x1b[?7h" in output, "Autowrap not restored"
            assert b"\x1b[?25h" in output, "Cursor not restored"
            assert b"\x1b[?1049l" in output, "Alternate screen not restored"
            print("PTY smoke passed: classic + infinite, centred camera, world save/load, resize, pause blink, burst input, palette, cleanup")
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()
            os.close(master)
            os.close(slave)


if __name__ == "__main__":
    main()
