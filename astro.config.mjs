// @ts-check
import { defineConfig } from 'astro/config';

import tailwindcss from '@tailwindcss/vite';
import react from '@astrojs/react';
import ttyAssets from './src/tty/assets.mjs';

// https://astro.build/config
export default defineConfig({
  vite: {
    plugins: [tailwindcss()],
        optimizeDeps: { exclude: ['ghostty-web'] }
  },

  integrations: [react(), ttyAssets()]
});
