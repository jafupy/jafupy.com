import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { openVolume } from '../src/tty/volume.js';

const encode = (text) => new TextEncoder().encode(text);
const decode = (bytes) => new TextDecoder().decode(bytes);
beforeEach(() => { globalThis.indexedDB = new IDBFactory(); });

class FakeFS {
  entries = new Map([['/workspace', null]]);
  check(path) {
    assert.match(path, /^\/workspace(?:\/[^/]+)*$/);
    assert.ok(!path.split('/').some((part) => ['.', '..'].includes(part)));
  }
  async mkdir(path, options) {
    this.check(path);
    assert.deepEqual(options, { recursive: true });
    const parts = path.split('/').slice(1);
    for (let i = 1; i <= parts.length; i++) {
      const parent = `/${parts.slice(0, i).join('/')}`;
      if (this.entries.has(parent) && this.entries.get(parent) !== null) throw new Error('Not a directory');
      this.entries.set(parent, null);
    }
  }
  async writeFile(path, bytes) {
    this.check(path);
    assert.equal(this.entries.get(path.slice(0, path.lastIndexOf('/'))), null);
    this.entries.set(path, bytes.slice());
  }
  async readFile(path) {
    this.check(path);
    const bytes = this.entries.get(path);
    if (!(bytes instanceof Uint8Array)) throw new Error(`ENOENT: ${path}`);
    return bytes.slice();
  }
  async readDir(path) {
    this.check(path);
    if (this.entries.get(path) !== null) throw new Error(`ENOENT: ${path}`);
    return [...this.entries].filter(([child]) => child.startsWith(`${path}/`) &&
      !child.slice(path.length + 1).includes('/')).map(([child, bytes]) => ({
      name: child.slice(path.length + 1), kind: bytes === null ? 'directory' : 'file', size: bytes?.length ?? 0,
    })).reverse();
  }
  async remove(path) {
    this.check(path);
    for (const child of this.entries.keys()) {
      if (child === path || child.startsWith(`${path}/`)) this.entries.delete(child);
    }
  }
  async rename(from, to) {
    this.check(from);
    this.check(to);
    const moved = [...this.entries].filter(([path]) => path === from || path.startsWith(`${from}/`));
    await this.remove(from);
    for (const [path, bytes] of moved) this.entries.set(to + path.slice(from.length), bytes);
  }
}

async function seed(value, version = 1) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('tty-vfs', version);
    request.onupgradeneeded = () => request.result.createObjectStore('volumes');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise((resolve, reject) => {
    const tx = db.transaction('volumes', 'readwrite');
    tx.objectStore('volumes').put(value, 'workspace');
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
  db.close();
}

async function reload() {
  const volume = await openVolume();
  const fs = new FakeFS();
  await volume.restore(fs);
  volume.close();
  return fs;
}

function interceptPut(t, callback) {
  const original = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...args) {
    return callback.call(this, original, args);
  };
  t.after(() => { IDBObjectStore.prototype.put = original; });
}

test('restores an empty workspace; unchanged flush performs no write', async (t) => {
  const volume = await openVolume();
  t.after(volume.close);
  const fs = new FakeFS();
  fs.entries.clear();
  await volume.restore(fs);
  assert.deepEqual([...fs.entries], [['/workspace', null]]);
  interceptPut(t, () => assert.fail('No-op must not write'));
  assert.equal(await volume.flush(fs), false);
});

test('reload preserves binary files, nested and empty directories, edits, deletes and rename', async (t) => {
  const volume = await openVolume();
  t.after(volume.close);
  const fs = new FakeFS();
  await fs.mkdir('/workspace/tree/empty', { recursive: true });
  await fs.writeFile('/workspace/tree/binary', new Uint8Array([0, 255, 128]));
  await fs.writeFile('/workspace/deleted', encode('delete me'));
  await fs.writeFile('/workspace/edited', encode('old'));
  assert.equal(await volume.flush(fs), true);
  assert.deepEqual((await reload()).entries, fs.entries);
  await fs.rename('/workspace/tree', '/workspace/renamed');
  await fs.remove('/workspace/deleted');
  await fs.writeFile('/workspace/edited', encode('new'));
  assert.equal(await volume.flush(fs), true);
  assert.deepEqual((await reload()).entries, fs.entries);
  assert.equal(await volume.flush(fs), false);
  await fs.remove('/workspace/renamed');
  await fs.remove('/workspace/edited');
  assert.equal(await volume.flush(fs), true);
  assert.deepEqual((await reload()).entries, fs.entries);
});

test('atomic Snake save excludes only transient files, including nested ones', async (t) => {
  const volume = await openVolume();
  t.after(volume.close);
  const fs = new FakeFS();
  await fs.writeFile('/workspace/save', encode('old'));
  await volume.flush(fs);
  await fs.writeFile('/workspace/.snake-save.tmp', encode('partial'));
  assert.equal(await volume.flush(fs), false);
  assert.equal(decode(await (await reload()).readFile('/workspace/save')), 'old');
  await fs.writeFile('/workspace/.snake-save.tmp', encode('complete'));
  await fs.rename('/workspace/.snake-save.tmp', '/workspace/save');
  await fs.mkdir('/workspace/.snake-directory.tmp', { recursive: true });
  await fs.writeFile('/workspace/.snake-directory.tmp/.snake-child.tmp', encode('partial'));
  for (const name of ['.other.tmp', '.snake-save.tmp.bak', '.snake-save', 'ordinary']) {
    await fs.writeFile(`/workspace/${name}`, encode(name));
  }
  assert.equal(await volume.flush(fs), true);
  const restored = await reload();
  assert.equal(decode(await restored.readFile('/workspace/save')), 'complete');
  assert.equal(restored.entries.get('/workspace/.snake-directory.tmp'), null);
  assert.ok(!restored.entries.has('/workspace/.snake-directory.tmp/.snake-child.tmp'));
  assert.equal(restored.entries.size, 7);
});

test('request success followed by transaction abort rejects and preserves durable baseline', async (t) => {
  const volume = await openVolume();
  t.after(volume.close);
  const fs = new FakeFS();
  await fs.writeFile('/workspace/save', encode('old'));
  await volume.flush(fs);
  await fs.writeFile('/workspace/save', encode('new'));
  let abort = true;
  interceptPut(t, function (original, args) {
    const request = original.apply(this, args);
    if (abort) request.addEventListener('success', () => this.transaction.abort());
    return request;
  });
  await assert.rejects(volume.flush(fs), /abort/i);
  assert.equal(decode(await (await reload()).readFile('/workspace/save')), 'old');
  abort = false;
  assert.equal(await volume.flush(fs), true);
  assert.equal(decode(await (await reload()).readFile('/workspace/save')), 'new');
});

test('invalid persistent schemas and paths reject without filesystem hydration', async () => {
  const file = (path) => ({ path, kind: 'file', bytes: encode('bad') });
  for (const value of [undefined, null, { version: 2, entries: [] }, { version: 1 },
    ...['/outside', '/workspace/../escape', '/workspace//bad', '/workspace/a\\b', '/workspace/a\0b',
      '/workspace/', '/workspace2/file', '/workspace/missing/child'].map((path) => ({ version: 1, entries: [file(path)] })),
    { version: 1, entries: [file('/workspace/a'), file('/workspace/a')] },
    { version: 1, entries: [{ path: '/workspace/a', kind: 'symlink' }] },
    { version: 1, entries: [{ path: '/workspace/a', kind: 'file', bytes: [1] }] },
    { version: 1, entries: [file('/workspace/a'), file('/workspace/a/child')] },
  ]) {
    await seed(value);
    await assert.rejects(openVolume(), /Invalid persisted/);
  }
});

test('a disappearing file retries a complete capture instead of committing a partial tree', async (t) => {
  const volume = await openVolume();
  t.after(volume.close);
  const fs = new FakeFS();
  await fs.writeFile('/workspace/save', encode('old'));
  await volume.flush(fs);
  const original = fs.readFile.bind(fs);
  let reads = 0;
  fs.readFile = async (path) => {
    if (++reads === 1) throw new Error('ENOENT: guest is renaming');
    return original(path);
  };
  await fs.writeFile('/workspace/save', encode('new'));
  assert.equal(await volume.flush(fs), true);
  assert.equal(reads, 3);
  assert.equal(decode(await (await reload()).readFile('/workspace/save')), 'new');
});

test('concurrent mutation requires two consecutive equal full captures', async (t) => {
  const volume = await openVolume();
  t.after(volume.close);
  const fs = new FakeFS();
  await fs.writeFile('/workspace/save', encode('first'));
  const original = fs.readFile.bind(fs);
  let reads = 0;
  fs.readFile = async (path) => {
    const bytes = await original(path);
    if (++reads === 1) await fs.writeFile(path, encode('final'));
    return bytes;
  };
  assert.equal(await volume.flush(fs), true);
  assert.equal(reads, 3);
  assert.equal(decode(await (await reload()).readFile('/workspace/save')), 'final');
});

test('persistent missing entries and continuously changing files reject without replacing durable data', async (t) => {
  const volume = await openVolume();
  t.after(volume.close);
  const fs = new FakeFS();
  await fs.writeFile('/workspace/save', encode('durable'));
  await volume.flush(fs);
  const original = fs.readFile.bind(fs);
  let reads = 0;
  fs.readFile = async () => { reads++; throw new Error('ENOENT'); };
  await assert.rejects(volume.flush(fs), /did not stabilize/);
  assert.equal(reads, 6);
  fs.readFile = async (path) => {
    const bytes = await original(path);
    await fs.writeFile(path, encode(String(++reads)));
    return bytes;
  };
  await assert.rejects(volume.flush(fs), /did not stabilize/);
  assert.equal(decode(await (await reload()).readFile('/workspace/save')), 'durable');
});

test('unsafe filesystem entries reject without reading outside workspace', async (t) => {
  const volume = await openVolume();
  t.after(volume.close);
  const fs = new FakeFS();
  fs.readDir = async () => [{ name: '../escape', kind: 'file', size: 0 }];
  fs.readFile = () => assert.fail('Unsafe path must not be read');
  await assert.rejects(volume.flush(fs), /did not stabilize/);
});

test('close rejects subsequent restore and flush', async () => {
  const volume = await openVolume();
  volume.close();
  volume.close();
  await assert.rejects(volume.restore(new FakeFS()), /closed/);
  await assert.rejects(volume.flush(new FakeFS()), /closed/);
});

test('versionchange closes the connection and allows upgrade', async () => {
  const volume = await openVolume();
  await new Promise((resolve, reject) => {
    const request = indexedDB.open('tty-vfs', 2);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => { request.result.close(); resolve(); };
  });
  await assert.rejects(volume.flush(new FakeFS()), /closed/);
});

test('blocked opens reject and close any connection that opens later', async (t) => {
  const original = indexedDB.open.bind(indexedDB);
  let completed;
  indexedDB.open = (...args) => {
    const request = original(...args);
    // Inject the browser's blocked notification, then let the real open finish.
    completed = new Promise((resolve) => request.addEventListener('success', resolve));
    queueMicrotask(() => request.onblocked());
    return request;
  };
  t.after(() => { indexedDB.open = original; });
  await assert.rejects(openVolume(), /blocked/);
  await completed;
  indexedDB.open = original;
  await new Promise((resolve, reject) => {
    const request = indexedDB.open('tty-vfs', 2);
    request.onblocked = () => reject(new Error('Late connection was not closed'));
    request.onerror = () => reject(request.error);
    request.onsuccess = () => { request.result.close(); resolve(); };
  });
});

test('an existing database with a missing store rejects', async () => {
  await new Promise((resolve) => {
    const request = indexedDB.open('tty-vfs');
    request.onsuccess = () => { request.result.close(); resolve(); };
  });
  await assert.rejects(openVolume(), { name: 'NotFoundError' });
});

test('opening a newer database rejects rather than replacing it', async () => {
  await seed({ version: 1, entries: [] }, 2);
  await assert.rejects(openVolume(), { name: 'VersionError' });
});
