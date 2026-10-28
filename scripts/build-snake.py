#!/usr/bin/env python3
"""Build the original Rust Snake for WASIX and publish its real wasm artifact."""
import argparse
import hashlib
import os
import shutil
import subprocess
import sys
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--test", action="store_true", help="also run native unit tests")
    parser.add_argument("--toolchain", help="use an already installed, pinned rustup WASIX toolchain")
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    source = root / "programs/snake"
    target = source / "target"
    env = {**os.environ, "CARGO_TARGET_DIR": str(target)}

    def run(command):
        subprocess.run(command, cwd=source, env=env, check=True, timeout=300)

    toolchain = [f"+{args.toolchain}"] if args.toolchain else []
    run(["cargo", "wasix", *toolchain, "build", "--release", "--locked", "--bin", "snake"])
    artifact = target / "wasm32-wasmer-wasi/release/snake.wasm"
    data = artifact.read_bytes()
    if data[:8] != b"\0asm\x01\0\0\0":
        raise RuntimeError(f"Not a WebAssembly module: {artifact}")
    if args.test:
        run(["cargo", "test", "--locked", "--bin", "snake"])

    destination = root / "public/tty/snake.wasm"
    if not destination.parent.is_dir():
        raise RuntimeError(f"Missing output directory: {destination.parent}")
    shutil.copyfile(artifact, destination)
    print(f"Published {destination.relative_to(root)} ({len(data):,} bytes)")
    print(f"SHA-256: {hashlib.sha256(data).hexdigest()}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, subprocess.SubprocessError) as error:
        sys.exit(f"Snake build failed: {error}")
