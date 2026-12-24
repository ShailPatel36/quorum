import react from '@vitejs/plugin-react';
import { copyFileSync } from 'node:fs';
import { defineConfig } from 'vite';

// The public site: SEC records and TradingView widgets, with no server and no keys. It is built into ../demo.
const shared = { name: 'shared-files', closeBundle: () => ['favicon.svg', 'font-LICENSE.txt'].forEach(f => copyFileSync(`public/${f}`, `../demo/${f}`)) };
export default defineConfig({
  root: 'open',
  base: './',
  plugins: [react(), shared],
  server: { fs: { allow: ['..'] } },
  build: { outDir: '../../demo', emptyOutDir: true, assetsInlineLimit: 0, chunkSizeWarningLimit: 600 },
});
