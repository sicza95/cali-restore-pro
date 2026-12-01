import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, searchForWorkspaceRoot } from 'vite';
import solid from 'vite-plugin-solid';
import { offlineShell } from './src/app/offline-shell';

export default defineConfig({
  optimizeDeps: {
    include: [
      'polygon-clipping',
      '@hpke/core',
      'solid-js/store',
      'libheif-js/libheif-wasm/libheif-bundle.mjs',
    ],
  },
  server: {
    fs: {
      allow: [
        searchForWorkspaceRoot(fileURLToPath(new URL('.', import.meta.url))),
        // Worktrees may share node_modules through a junction. Allow just the font assets.
        ...['@fontsource-variable/dm-sans/files', '@fortawesome/fontawesome-free/webfonts'].map(
          (path) => realpathSync(new URL(`./node_modules/${path}`, import.meta.url)),
        ),
      ],
    },
  },
  worker: { format: 'es' },
  plugins: [solid(), offlineShell()],
  // Synthetic Storybook photographs never ship in the product bundle.
  publicDir: false,
});
