import { openVolume } from '$/tty/volume.js';

async function lockWorkspace() {
  if (!navigator.locks) throw new Error('This browser needs Web Locks for safe persistent filesystem access.');
  let release;
  let acquired;
  const ready = new Promise((resolve, reject) => { acquired = { resolve, reject }; });
  const holding = navigator.locks.request('tty-vfs-workspace', { ifAvailable: true }, async lock => {
    if (!lock) throw new Error('Workspace is already open in another tty window. Stop it there first.');
    await new Promise(resolve => { release = resolve; acquired.resolve(); });
  });
  holding.catch(acquired.reject);
  await ready;
  return async () => { release(); await holding; };
}

export async function executeGame({ game, columns, rows, output, storage }) {
  if (!crossOriginIsolated || typeof SharedArrayBuffer === 'undefined') {
    throw new Error('WASIX needs cross-origin isolation. Serve /tty/ with the documented COOP/COEP headers.');
  }
  const persistent = game === 'Snake';
  const unlock = persistent ? await lockWorkspace() : undefined;
  let runtime, sandbox, volume, process, timer, flushing, exited = false;
  let writing = Promise.resolve();
  async function flush() {
    if (!volume) return;
    if (flushing) return flushing;
    flushing = volume.flush(sandbox.fs).then(changed => {
      storage(changed ? 'Workspace synced to IndexedDB' : 'Workspace synced · save with F');
    }).catch(error => {
      storage(`Storage error: ${error.message}. Keep this window open and retry.`);
      throw error;
    }).finally(() => { flushing = undefined; });
    return flushing;
  }
  async function cleanup() {
    clearInterval(timer);
    volume?.close();
    try { await sandbox?.close(); }
    finally { try { await runtime?.close(); } finally { await unlock?.(); } }
  }
  try {
    // Native modules preserve the SDK's dynamic worker/snippet import paths.
    const url = '/tty/vendor/wasmer/dist/index.js';
    const { Wasmer } = await import(/* @vite-ignore */ url);
    runtime = new Wasmer({ parallelism: 2, cache: 'memory' });
    const response = await fetch(`/tty/${game.toLowerCase()}.wasm`);
    if (!response.ok) throw new Error(`Loading ${game} failed: HTTP ${response.status}`);
    const pkg = await runtime.packages.load(new Uint8Array(await response.arrayBuffer()));
    const env = { HOME: '/workspace', TERM: 'xterm-256color' };
    if (persistent) env.SNAKE_SAVE = '/workspace/snake-save.json';
    sandbox = await runtime.sandboxes.create({
      packages: [pkg], network: { mode: 'disabled' }, env,
    });
    if (persistent) {
      volume = await openVolume();
      await volume.restore(sandbox.fs);
      storage('Workspace restored · save with F');
    }
    process = await sandbox.command(pkg).spawn({ terminal: { columns, rows } });
    const pump = async stream => {
      for await (const bytes of stream) await output(bytes);
    };
    const streams = Promise.all([pump(process.stdout), pump(process.stderr)]);
    // Attach a rejection handler immediately, even if process.wait has not settled.
    streams.catch(() => {});
    if (volume) timer = setInterval(() => { void flush().catch(() => {}); }, 500);
    const done = (async () => {
      try {
        const result = await process.wait();
        await streams;
        return result;
      } finally {
        exited = true;
        clearInterval(timer);
      }
    })();
    done.catch(() => {});
    return {
      done,
      flush,
      async close() {
        // A failed commit retains the sandbox and lock so the user can retry.
        await flush();
        await cleanup();
      },
      input(bytes) {
        writing = writing.then(() => process.stdin.write(bytes));
        return writing;
      },
      async stop() {
        if (exited) return;
        await process.stdin.write('q');
        let timeout;
        const stopped = await Promise.race([
          done.then(() => true),
          new Promise(resolve => { timeout = setTimeout(() => resolve(false), 1500); }),
        ]).finally(() => clearTimeout(timeout));
        if (!stopped) await process.kill();
        await done;
      },
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
