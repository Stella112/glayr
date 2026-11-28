import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The built app is served by the Glayr server (same origin as /api), so no CORS and no API URL to configure.
export default defineConfig({
  plugins: [react()],
  server: { port: 5192, proxy: { '/api': 'http://127.0.0.1:8787' } },
  build: { outDir: 'dist', emptyOutDir: true },
});
