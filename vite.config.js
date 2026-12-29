import { defineConfig } from 'vite';
import { resolve } from 'node:path';

const bridgePath = resolve(__dirname, 'src/tauriBridge.js');

export default defineConfig({
  clearScreen: false,
  resolve: {
    alias: {
      '@tauri-apps/api/core': bridgePath,
      '@tauri-apps/api/event': bridgePath,
      '@tauri-apps/api/window': bridgePath,
    },
  },
  server: {
    host: '127.0.0.1',
    port: 1420,
    strictPort: true,
  },
  build: {
    target: ['es2021', 'chrome120'],
    rollupOptions: {
      input: {
        pet: resolve(__dirname, 'index.html'),
        dashboard: resolve(__dirname, 'dashboard.html'),
      },
    },
  },
});
