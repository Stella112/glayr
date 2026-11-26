import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  // 5191, not Vite's default 5173: another local project already serves localhost:5173.
  server: { host: '127.0.0.1', port: 5191, strictPort: true },
  build: {
    target: 'esnext',
    rollupOptions: {
      input: { main: resolve(import.meta.dirname, 'index.html') },
    },
  },
});
