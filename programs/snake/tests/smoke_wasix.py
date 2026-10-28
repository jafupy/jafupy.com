#!/usr/bin/env python3
"""Exercise the compiled Rust WASIX game through Wasmer and a real Unix PTY."""
import argparse
import fcntl
import json
import os
import pty
import select
import signal
import struct
import subprocess
import tempfile
import termios
import time
from pathlib import Path


def main():
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--wasmer", default="wasmer")
    parser.add_argument("--wasm", type=Path, default=root / "target/wasm32-wasmer-wasi/release/snake.wasm")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="snake-wasix-") as tmp:
        save = Path(tmp) / "save.json"
        master, slave = pty.openpty()
        fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 24, 80, 0, 0))
        command = [args.wasmer, "run", "--quiet", str(args.wasm),
                   "--volume", f"{tmp}:/data", "--env", "SNAKE_SAVE=/data/save.json"]
        process = subprocess.Popen(command, stdin=slave, stdout=slave, stderr=slave,
                                   env={**os.environ, "TERM": "xterm-256color"})
        output = bytearray()

        def drain(seconds):
            end = time.monotonic() + seconds
            while time.monotonic() < end:
                if select.select([master], [], [], max(0, end - time.monotonic()))[0]:
                    output.extend(os.read(master, 65536))

        def key(value, delay=0.15):
            os.write(master, value)
            drain(delay)
            assert process.poll() is None, output[-2000:]

        def snapshot():
            key(b"f")
            return json.loads(save.read_text())

        try:
            deadline = time.monotonic() + 30
            while b"SNAKE" not in output and time.monotonic() < deadline:
                drain(0.1)
                assert process.poll() is None, output[-2000:]
            assert b"SNAKE" in output, output[-2000:]
            assert b"\x1b[?1049h" in output and b"\x1b[?25l" in output
            key(b"\r", 0.18)
            key(b" ")
            classic = snapshot()
            assert (classic["width"], classic["height"]) == (80, 48), classic
            assert classic["direction"] == "Right", classic
            assert any(c.encode() in output for c in "▀▄█"), "Missing half-block rendering"
            # The original save, load, pause and turn buffer run inside WASIX.
            key(b"\x1b")
            key(b"l")
            assert snapshot() == classic
            key(b"\x13")
            assert json.loads(save.read_text()) == classic
            key(b" \x1b[A", 0.18)
            key(b" ")
            turned = snapshot()
            assert turned["direction"] == "Up", turned
            assert turned["snake"][0] != classic["snake"][0], turned
            # Resize is discovered through tty_get, not Unix signal-hook.
            fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 12, 40, 0, 0))
            process.send_signal(signal.SIGWINCH)
            drain(0.2)
            resized = snapshot()
            assert (resized["width"], resized["height"]) == (40, 24), resized
            key(b"\x1b")
            key(b"i", 0.2)
            key(b" ")
            infinite = snapshot()
            assert "seed" in infinite, infinite
            key(b"\x1b")
            key(b"l")
            assert snapshot() == infinite
            os.write(master, b"q")
            deadline = time.monotonic() + 5
            while process.poll() is None and time.monotonic() < deadline:
                drain(0.1)
            assert process.wait(timeout=1) == 0, output[-2000:]
            assert b"\x1b[?25h" in output and b"\x1b[?1049l" in output
            print("WASIX PTY passed: ANSI menu/game, movement/arrows, pause, save/load, resize, infinite, clean exit")
        finally:
            if process.poll() is None:
                process.kill()
                process.wait(timeout=3)
            os.close(master)
            os.close(slave)


if __name__ == "__main__":
    main()
