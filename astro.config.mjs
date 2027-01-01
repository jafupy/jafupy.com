// @ts-check
import { defineConfig, envField } from 'astro/config';

import tailwindcss from '@tailwindcss/vite';
import svelte from '@astrojs/svelte';
import vercel from '@astrojs/vercel';
import ttyAssets from './src/tty/assets.mjs';

// https://astro.build/config
export default defineConfig({
  site: 'https://jafupy.com',
  output: 'server',
  adapter: vercel({
    isr: { exclude: ['/api/cms-webhook', '/api/search', '/api/cms-image/[id]/[name]'] },
    includeFiles: [
      './src/og/fonts/Brygada1918-SemiBold.ttf',
      './src/og/fonts/BricolageGrotesque-Medium.ttf',
    ],
  }),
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

  integrations: [svelte(), ttyAssets()]
});
