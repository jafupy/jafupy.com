// @ts-check
import { defineConfig, envField } from 'astro/config';

import tailwindcss from '@tailwindcss/vite';
import react from '@astrojs/react';
import vercel from '@astrojs/vercel';
import ttyAssets from './src/tty/assets.mjs';

// https://astro.build/config
export default defineConfig({
  site: 'https://jafupy.com',
  output: 'server',
  adapter: vercel({ isr: { exclude: ['/api/cms-webhook'] } }),
  env: {
    schema: {
      CMS_URL: envField.string({ context: 'server', access: 'secret', optional: true }),
      CMS_WEBHOOK_SECRET: envField.string({ context: 'server', access: 'secret', optional: true }),
    },
  },
  vite: {
    plugins: [tailwindcss()],
        optimizeDeps: { exclude: ['ghostty-web'] }
  },

  integrations: [react(), ttyAssets()]
});
