// Runtime integration test only; all gameplay and rendering execute in Rust/WASIX.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

const { Wasmer } = await import("../target/sdk/node_modules/@wasmer/sdk/dist/node.js");
const wasmer = new Wasmer({ cache: false, parallelism: 2 });
let sandbox;
try {
  const bytes = new Uint8Array(await readFile(new URL("../target/wasm32-wasmer-wasi/release/snake.wasm", import.meta.url)));
  const pkg = await wasmer.packages.load(bytes);
  sandbox = await wasmer.sandboxes.create({
    packages: [pkg], env: { SNAKE_SAVE: "/workspace/save.json" }, network: { mode: "disabled" },
  });
  const process = await sandbox.command(pkg).spawn({
    terminal: { columns: 80, rows: 24 }, timeoutMs: 20000,
  });
  let text = "";
  let errors = "";
  const stdout = (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of process.stdout) text += decoder.decode(chunk, { stream: true });
    text += decoder.decode();
  })();
  const stderr = (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of process.stderr) errors += decoder.decode(chunk, { stream: true });
    errors += decoder.decode();
  })();
  for (let i = 0; i < 100 && !text.includes("SNAKE"); i++) await sleep(100);
  assert.ok(text.includes("SNAKE"), `No menu: ${text}\n${errors}`);
  const key = async (bytes, delay = 150) => {
    await process.stdin.write(bytes);
    await sleep(delay);
  };
  const save = async () => {
    await key("f", 250);
    return JSON.parse(await sandbox.fs.readText("/workspace/save.json"));
  };
  await key("\r", 200);
  await key(" ");
  const classic = await save();
  assert.equal(classic.width, 80);
  assert.equal(classic.height, 48);
  assert.equal(classic.direction, "Right");
  assert.match(text, /[▀▄█]/u);
  await key("\x1b");
  await key("l");
  assert.deepEqual(await save(), classic);
  // Split an arrow sequence across writes, without turning Escape into Back.
  await key(" \x1b", 5);
  await key("[A", 180);
  await key(" ");
  const moved = await save();
  assert.equal(moved.direction, "Up");
  assert.notDeepEqual(moved.snake[0], classic.snake[0]);
  if (globalThis.process.argv.includes("--check-resize")) {
    process.resizeTerminal(40, 12);
    await sleep(1000);
    const resized = await save();
    assert.equal(resized.width, 40, "SDK resizeTerminal did not update the guest TTY dimensions");
    assert.equal(resized.height, 24);
  }
  await key("\x1b");
  await key("i", 200);
  await key(" ");
  assert.ok("seed" in await save());
  await process.stdin.write("q");
  const output = await process.wait();
  await Promise.all([stdout, stderr]);
  assert.equal(output.exitCode, 0, errors);
  assert.ok(text.includes("\x1b[?1049l"));
  console.log("@wasmer/sdk 0.19.1 passed: ANSI game, fragmented arrows, pause, save/load, infinite, clean exit");
} finally {
  await sandbox?.close();
  await wasmer.close();
}
