// @ts-check
import { defineConfig, envField } from 'astro/config';

import tailwindcss from '@tailwindcss/vite';
import react from '@astrojs/react';
import svelte from '@astrojs/svelte';
import vercel from '@astrojs/vercel';
import ttyAssets from './src/tty/assets.mjs';

// https://astro.build/config
export default defineConfig({
  site: 'https://jafupy.com',
  output: 'server',
  adapter: vercel({ isr: { exclude: ['/api/cms-webhook', '/api/search'] } }),
  env: {
    schema: {
      CMS_URL: envField.string({ context: 'server', access: 'secret', optional: true }),
      CMS_WEBHOOK_SECRET: envField.string({ context: 'server', access: 'secret', optional: true }),
    },
  },
  vite: {
    plugins: [tailwindcss()],
    optimizeDeps: { exclude: ['ghostty-web'] },
    resolve: { noExternal: ['bits-ui', 'runed', 'svelte-toolbelt'] },
  },

  integrations: [react(), svelte(), ttyAssets()]
});
