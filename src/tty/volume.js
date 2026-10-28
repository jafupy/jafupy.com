const ROOT = '/workspace';
const TEMP = /^\.snake-.*\.tmp$/;
const empty = () => ({ version: 1, entries: [] });
const order = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
const component = (name) => typeof name === 'string' && name !== '' &&
  name !== '.' && name !== '..' && !/[\x00/\\]/.test(name);

function validate(snapshot) {
  const invalid = () => { throw new Error('Invalid persisted workspace schema or path'); };
  if (!snapshot || snapshot.version !== 1 || !Array.isArray(snapshot.entries)) invalid();
  const paths = new Map([[ROOT, 'directory']]);
  for (const entry of snapshot.entries) {
    if (!entry || typeof entry.path !== 'string' || !entry.path.startsWith(`${ROOT}/`) ||
        !entry.path.slice(ROOT.length + 1).split('/').every(component) || paths.has(entry.path) ||
        !['file', 'directory'].includes(entry.kind) ||
        (entry.kind === 'file' ? !(entry.bytes instanceof Uint8Array) : entry.bytes !== undefined)) invalid();
    paths.set(entry.path, entry.kind);
  }
  for (const { path } of snapshot.entries) {
    if (paths.get(path.slice(0, path.lastIndexOf('/'))) !== 'directory') invalid();
  }
  snapshot.entries.sort(order);
  return snapshot;
}

function equal(a, b) {
  return a.entries.length === b.entries.length && a.entries.every((entry, i) => {
    const other = b.entries[i];
    return entry.path === other.path && entry.kind === other.kind &&
      (entry.kind === 'directory' || (entry.bytes.length === other.bytes.length &&
        entry.bytes.every((byte, j) => byte === other.bytes[j])));
  });
}

async function capture(fs) {
  const snapshot = empty();
  async function walk(path) {
    const names = new Set();
    for (const entry of await fs.readDir(path)) {
      if (!component(entry.name) || names.has(entry.name)) throw new Error('Invalid workspace entry');
      names.add(entry.name);
      const child = `${path}/${entry.name}`;
      if (entry.kind === 'directory') {
        snapshot.entries.push({ path: child, kind: 'directory' });
        await walk(child);
      } else if (entry.kind === 'file') {
        if (TEMP.test(entry.name)) continue;
        const bytes = await fs.readFile(child);
        if (!(bytes instanceof Uint8Array) || bytes.length !== entry.size) {
          throw new Error(`Workspace file changed during capture: ${child}`);
        }
        snapshot.entries.push({ path: child, kind: 'file', bytes: bytes.slice() });
      } else {
        throw new Error(`Unsupported workspace entry: ${child}`);
      }
    }
  }
  await walk(ROOT);
  snapshot.entries.sort(order);
  return snapshot;
}

async function stableSnapshot(fs) {
  let previous;
  let cause;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const current = await capture(fs);
      if (previous && equal(previous, current)) return current;
      previous = current;
    } catch (error) {
      previous = undefined;
      cause = error;
    }
  }
  throw new Error('Workspace did not stabilize; nothing was committed', { cause });
}

/**
 * IndexedDB write-back for @wasmer/sdk 0.19.1 SandboxFileSystem, NOT sync_all durability.
 * Await restore(fs) on a fresh sandbox before guest spawn. Serialize flush(fs) calls
 * (e.g. every 500ms) and hold the single-writer Web Lock in the caller. flush resolves
 * true only after transaction completion, false for unchanged data; failures reject.
 * Guest changes since the last completed flush can be lost. close() does not flush.
 */
export async function openVolume() {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('tty-vfs', 1);
    let failed = false;
    request.onupgradeneeded = () => request.result.createObjectStore('volumes');
    request.onblocked = () => {
      failed = true;
      reject(new Error('Opening tty-vfs was blocked; close other workspace connections'));
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      if (failed) request.result.close();
      else resolve(request.result);
    };
  });
  let closed = false;
  function close() {
    closed = true;
    db.close();
  }
  db.onversionchange = close;
  db.onclose = () => { closed = true; };

  function transact(mode, operation) {
    return new Promise((resolve, reject) => {
      if (closed) throw new Error('Workspace volume is closed');
      const transaction = db.transaction('volumes', mode);
      let result;
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(transaction.error ?? new Error('Workspace transaction aborted'));
      try {
        const store = transaction.objectStore('volumes');
        if (store.keyPath !== null || store.autoIncrement) throw new Error('Invalid volumes store schema');
        const request = operation(store);
        request.onsuccess = () => { result = request.result; };
      } catch (error) {
        transaction.abort();
        reject(error);
      }
    });
  }

  let durable;
  try {
    const cursor = await transact('readonly', (store) => store.openCursor('workspace'));
    durable = cursor ? validate(cursor.value) : empty();
  } catch (error) {
    close();
    throw error;
  }
  return {
    async restore(fs) {
      if (closed) throw new Error('Workspace volume is closed');
      await fs.mkdir(ROOT, { recursive: true });
      for (const entry of durable.entries) {
        if (entry.kind === 'directory') await fs.mkdir(entry.path, { recursive: true });
        else await fs.writeFile(entry.path, entry.bytes.slice());
      }
    },
    async flush(fs) {
      if (closed) throw new Error('Workspace volume is closed');
      const snapshot = await stableSnapshot(fs);
      if (closed) throw new Error('Workspace volume is closed');
      if (equal(snapshot, durable)) return false;
      await transact('readwrite', (store) => store.put(snapshot, 'workspace'));
      durable = snapshot;
      return true;
    },
    close,
  };
}
