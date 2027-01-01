import { test, expect } from '@playwright/test';

async function savedGame(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('tty-vfs', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const snapshot = await new Promise((resolve, reject) => {
        const request = db.transaction('volumes').objectStore('volumes').get('workspace');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const file = snapshot?.entries.find(entry => entry.path === '/workspace/snake-save.json');
      return file ? JSON.parse(new TextDecoder().decode(file.bytes)) : null;
    } finally { db.close(); }
  });
}

async function waitForSnake(page) {
  await expect(page.locator('#terminal')).toHaveAttribute('data-state', 'running', { timeout: 30000 });
  await page.waitForTimeout(500);
}

async function quit(page) {
  await page.bringToFront();
  await page.locator('#terminal').click();
  await page.keyboard.press('q');
  await expect(page.locator('#terminal')).toHaveAttribute('data-state', 'exited', { timeout: 15000 });
}

test('the old terminal URL redirects and the PWA starts at Snake', async ({ page, request }) => {
  await page.goto('/tty/');
  await expect(page).toHaveURL(/\/tty\/snake\/$/);
  await waitForSnake(page);
  const manifest = await (await request.get('/tty/manifest.webmanifest')).json();
  expect(manifest.start_url).toBe('/tty/snake/');
  expect(manifest.scope).toBe('/tty/');
  await quit(page);
});

test('fullscreen Ghostty uses the bundled Nerd Font and launches Snake automatically', async ({ page }) => {
  const font = page.waitForResponse(response => response.url().endsWith('/tty/fonts/JetBrainsMonoNerdFontMono-Regular.woff2'));
  await page.goto('/tty/snake/');
  await waitForSnake(page);
  expect((await font).ok()).toBe(true);
  const box = await page.locator('#terminal').boundingBox();
  expect(box).toEqual({ x: 0, y: 0, ...page.viewportSize() });
  await expect(page.locator('header, footer')).toHaveCount(0);
  await expect(page.locator('#touch-controls')).toBeHidden();
  expect(await page.evaluate(() => document.fonts.check('14px "JetBrainsMono Nerd Font Mono"'))).toBe(true);
  expect(await page.locator('canvas').evaluate(canvas => canvas.getContext('2d').font)).toContain('JetBrainsMono Nerd Font Mono');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await page.screenshot({ path: 'test-results/fullscreen.png' });
  await quit(page);
  await page.keyboard.press('Enter');
  await waitForSnake(page);
  await quit(page);
});

test('Rust Snake saves to IndexedDB, reloads offline, and keeps the rest of the site outside the PWA', async ({ page, context }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const response = await page.goto('/tty/snake/');
  expect(response.headers()['cross-origin-opener-policy']).toBe('same-origin');
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  await waitForSnake(page);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(180);
  await page.keyboard.press('Space');
  await page.keyboard.press('f');
  await expect.poll(() => savedGame(page), { timeout: 10000 }).not.toBeNull();
  const original = await savedGame(page);
  expect(original.version).toBe(1);
  await quit(page);
  await expect(page.locator('html')).toHaveAttribute('data-offline', 'ready', { timeout: 20000 });
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await waitForSnake(page);
  await quit(page);
  await context.setOffline(true);
  await page.reload();
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  await waitForSnake(page);
  await page.keyboard.press('l');
  await page.waitForTimeout(200);
  await page.keyboard.press('Space');
  await page.waitForTimeout(100);
  await page.keyboard.press('Space');
  await page.keyboard.press('f');
  await expect.poll(() => savedGame(page)).not.toEqual(original);
  expect((await savedGame(page)).width).toBe(original.width);
  await quit(page);
  await context.setOffline(false);
  const root = await page.goto('/');
  expect(root.headers()['cross-origin-opener-policy']).toBeUndefined();
  expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
  expect(errors).toEqual([]);
});

test('a failed persistent commit retains the workspace for keyboard retry', async ({ page }) => {
  await page.addInitScript(() => {
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (stores, mode, ...options) {
      if (this.name === 'tty-vfs' && mode === 'readwrite' && window.failWorkspaceWrites) {
        throw new DOMException('Injected quota failure', 'QuotaExceededError');
      }
      return transaction.call(this, stores, mode, ...options);
    };
  });
  await page.goto('/tty/snake/');
  await waitForSnake(page);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await page.evaluate(() => { window.failWorkspaceWrites = true; });
  await page.keyboard.press('f');
  await expect(page.locator('#terminal')).toHaveAttribute('data-storage', /Storage error/);
  await page.keyboard.press('q');
  await expect(page.locator('#terminal')).toHaveAttribute('data-state', 'sync-error');
  expect(await savedGame(page)).toBeNull();
  await page.evaluate(() => { window.failWorkspaceWrites = false; });
  await page.keyboard.press('Enter');
  await expect(page.locator('#terminal')).toHaveAttribute('data-state', 'exited');
  expect(await savedGame(page)).not.toBeNull();
});

test('only one terminal can write the persistent workspace', async ({ page, context }) => {
  await page.goto('/tty/snake/');
  await waitForSnake(page);
  const second = await context.newPage();
  await second.goto('/tty/snake/');
  await expect(second.locator('#terminal')).toHaveAttribute('data-state', 'error');
  await expect(second.locator('#terminal-status')).toContainText('already open');
  await quit(page);
  await second.bringToFront();
  await second.locator('#terminal').click();
  await second.keyboard.press('Enter');
  await waitForSnake(second);
  await quit(second);
});
