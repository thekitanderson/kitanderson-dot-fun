import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  // unblend references its workers via new URL('./workers/*.js', import.meta.url);
  // pre-bundling would mangle those URLs.
  optimizeDeps: { exclude: ['unblend'] },
  worker: { format: 'es' },
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        split: resolve(__dirname, 'split-test.html'),
      },
    },
  },
});
