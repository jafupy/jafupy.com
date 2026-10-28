import { defineConfig } from '@playwright/test';

const development = process.env.TTY_DEV === '1';
const baseURL = development ? 'http://localhost:4321' : 'http://127.0.0.1:4322';

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.mjs',
  timeout: 90000,
  workers: 1,
  use: { baseURL, viewport: { width: 1000, height: 800 } },
  webServer: {
    command: development
          ? 'bun run dev --port 4321'
          : 'bun run preview --host 127.0.0.1 --port 4322',
    url: `${baseURL}/tty/snake/`,
    reuseExistingServer: development,
    timeout: 30000,
  },
});
