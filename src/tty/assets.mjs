import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';

const scriptRoot = new URL('../../', import.meta.url);
const workerMarker = 'const BUILD_VERSION = null;';
const browserFiles = [
  'index.js', 'browser-worker.js', 'node-compat.js', 'host-filesystem.js',
  'node-network-rpc.js', 'capi-worker-bridge.js', 'wisp-network.js',
  'service-worker.js', 'service-worker-host.js',
];

async function filesIn(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(entries.map(entry => entry.isDirectory()
    ? filesIn(join(directory, entry.name)) : [join(directory, entry.name)]));
  return files.flat().sort();
}

export async function prepareVendor(root, destination) {
  const sdk = fileURLToPath(new URL('node_modules/@wasmer/sdk/', root));
  await rm(destination, { recursive: true, force: true });
  await mkdir(join(destination, 'wasmer/dist'), { recursive: true });
  for (const name of browserFiles) {
    await cp(join(sdk, 'dist', name), join(destination, 'wasmer/dist', name));
  }
  await cp(join(sdk, 'pkg'), join(destination, 'wasmer/pkg'), {
    recursive: true,
    filter: path => !path.endsWith('.d.ts') && !path.endsWith('.map'),
  });
  await cp(join(sdk, 'LICENSE'), join(destination, 'wasmer/LICENSE'));

  // Import maps don't apply inside module workers. Keep every import local.
  const pkg = join(destination, 'wasmer/pkg');
  for (const path of await filesIn(pkg)) {
    if (!path.endsWith('.js')) continue;
    const source = await readFile(path, 'utf8');
    if (/from\s*['"]acorn['"]/.test(source)) {
      await stat(join(dirname(path), 'acorn.mjs'));
      await writeFile(path, source.replace(/(from\s*['"])acorn(['"])/g, '$1./acorn.mjs$2'));
    }
  }
  const wisp = fileURLToPath(new URL('node_modules/@mercuryworkshop/wisp-js/', root));
  await cp(join(wisp, 'dist/wisp-client.mjs'), join(destination, 'wasmer/dist/wisp-client.mjs'));
  await cp(join(wisp, 'LICENSE'), join(destination, 'wasmer/dist/wisp-LICENSE'));
  const network = join(destination, 'wasmer/dist/wisp-network.js');
  await writeFile(network, (await readFile(network, 'utf8'))
    .replaceAll('@mercuryworkshop/wisp-js/client', './wisp-client.mjs'));
  await cp(fileURLToPath(new URL('node_modules/ghostty-web/dist/ghostty-vt.wasm', root)),
    join(destination, 'ghostty-vt.wasm'));
  await cp(fileURLToPath(new URL('node_modules/ghostty-web/LICENSE', root)),
    join(destination, 'ghostty-LICENSE'));
}

const mimeTypes = {
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm',
};

function isolationHeaders(response) {
  response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
}

export function ttyHeadersPlugin(vendorDirectory) {
  function configure(server, directory) {
    server.middlewares.use((request, response, next) => {
      const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
      if (pathname !== '/tty' && !pathname.startsWith('/tty/')) return next();
      isolationHeaders(response);
      if (directory && pathname === '/tty/sw.js') {
        void readFile(new URL('./sw.js', import.meta.url)).then(bytes => {
          response.setHeader('Content-Type', 'text/javascript');
          response.setHeader('Cache-Control', 'no-cache');
          response.end(request.method === 'HEAD' ? undefined : bytes);
        }).catch(next);
        return;
      }
      if (!directory || !pathname.startsWith('/tty/vendor/')) return next();
      if (request.method !== 'GET' && request.method !== 'HEAD') return next();
      void (async () => {
        const path = resolve(directory, decodeURIComponent(pathname.slice('/tty/vendor/'.length)));
        if (!path.startsWith(resolve(directory) + sep)) {
          response.statusCode = 403;
          return response.end();
        }
        const bytes = await readFile(path);
        const extension = path.slice(path.lastIndexOf('.'));
        response.setHeader('Content-Type', mimeTypes[extension] ?? 'text/plain');
        response.setHeader('Cache-Control', 'no-cache');
        response.setHeader('Content-Length', bytes.length);
        response.end(request.method === 'HEAD' ? undefined : bytes);
      })().catch(error => {
        response.statusCode = error.code === 'ENOENT' ? 404 : 500;
        response.end('TTY vendor asset unavailable');
      });
    });
  }
  return {
    name: 'tty-scoped-headers',
    configureServer: server => configure(server, vendorDirectory),
    // Preview serves the built vendor tree, never the dev staging directory.
    configurePreviewServer: server => configure(server),
  };
}

export async function writePrecache(directory) {
  const tty = join(directory, 'tty');
  // A missing app shell must fail the build, not claim offline readiness.
  await stat(join(tty, 'snake/index.html')).catch(cause => {
    throw new Error('TTY precache requires a built /tty/snake/index.html.', { cause });
  });
  const workerPath = join(tty, 'sw.js');
  const worker = await readFile(workerPath, 'utf8');
  if (!worker.includes(workerMarker)) throw new Error('TTY service worker build marker is missing');
  const resources = [];
  for (const path of await filesIn(directory)) {
    const name = relative(directory, path).split(sep).join('/');
    if (name === 'tty/sw.js' || name === 'tty/precache.json') continue;
    // Include public non-HTML assets too (e.g. root favicons used by a shared layout).
    if (!name.startsWith('tty/') && !name.startsWith('_astro/') &&
        (name.endsWith('.html') || name.startsWith('_') || name.startsWith('.'))) continue;
    const url = name.endsWith('/index.html') ? `/${name.slice(0, -10)}` : `/${name}`;
    resources.push({ url, bytes: await readFile(path) });
  }
  resources.sort((a, b) => a.url.localeCompare(b.url, 'en'));
  const hash = createHash('sha256').update(worker);
  for (const { url, bytes } of resources) {
    hash.update(JSON.stringify([url, bytes.length])).update(bytes);
  }
  const version = hash.digest('hex');
  const manifest = { version, urls: resources.map(resource => resource.url) };
  await writeFile(join(tty, 'precache.json'), JSON.stringify(manifest, null, 2) + '\n');
  await writeFile(workerPath, worker.replace(workerMarker, `const BUILD_VERSION = ${JSON.stringify(version)};`));
  return manifest;
}

export default function ttyAssets() {
  let vendorDirectory;
  return {
    name: 'tty-assets',
    hooks: {
      'astro:config:setup': async ({ config, updateConfig }) => {
        if (config.base !== '/') throw new Error('TTY hosting requires Astro base: "/"');
        vendorDirectory = fileURLToPath(new URL('.astro/tty-vendor/', config.root));
        await prepareVendor(config.root, vendorDirectory);
        updateConfig({ vite: {
          plugins: [ttyHeadersPlugin(vendorDirectory)],
          optimizeDeps: { exclude: ['@wasmer/sdk', '@wasmer/sdk/browser'] },
          // Astro 7 strips user Vite plugins from preview. A bypass-only rule
          // installs pass-through middleware there; no request is ever proxied.
          preview: { proxy: { '^/tty(?:[/?]|$)': {
            bypass(request, response) {
              if (response) isolationHeaders(response);
              return request.url;
            },
          } } },
        } });
      },
      'astro:build:done': async ({ dir, logger }) => {
        const directory = fileURLToPath(dir);
        await cp(vendorDirectory, join(directory, 'tty/vendor'), { recursive: true });
        await cp(new URL('./sw.js', import.meta.url), join(directory, 'tty/sw.js'));
        const manifest = await writePrecache(directory);
        logger.info(`TTY offline build ${manifest.version.slice(0, 12)}: ${manifest.urls.length} resources`);
      },
    },
  };
}

// A tiny deterministic PNG encoder keeps icon generation dependency-free.
function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  let crc = 0xffffffff;
  for (const byte of body) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  const chunk = Buffer.alloc(data.length + 12);
  chunk.writeUInt32BE(data.length);
  body.copy(chunk, 4);
  chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, chunk.length - 4);
  return chunk;
}

async function createIcons() {
  for (const size of [192, 512]) {
    const pixels = Buffer.alloc((size * 3 + 1) * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size * 512;
        const v = y / size * 512;
        const chevron = u >= 128 && u <= 248 && Math.abs(v - (176 + (u - 128) * 0.65)) < 15 ||
          u >= 128 && u <= 248 && Math.abs(v - (332 - (u - 128) * 0.65)) < 15;
        const cursor = u >= 280 && u <= 384 && v >= 320 && v <= 348;
        const offset = y * (size * 3 + 1) + 1 + x * 3;
        pixels.set(chevron || cursor ? [163, 230, 53] : [16, 24, 32], offset);
      }
    }
    const header = Buffer.alloc(13);
    header.writeUInt32BE(size, 0);
    header.writeUInt32BE(size, 4);
    header[8] = 8;
    header[9] = 2;
    await writeFile(new URL(`public/tty/icon-${size}.png`, scriptRoot), Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', header),
      pngChunk('IDAT', deflateSync(pixels)), pngChunk('IEND', Buffer.alloc(0)),
    ]));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv[2] !== 'icons') throw new Error('Usage: node src/tty/assets.mjs icons');
  await createIcons();
}
