import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The Python server in ../quorum serves the built files from ../web.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: { outDir: '../web', emptyOutDir: true, assetsInlineLimit: 0 },
  server: { proxy: { '/api': 'http://localhost:8000' } },
});
