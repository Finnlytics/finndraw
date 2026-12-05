import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Relative asset paths, so the built site works from any folder on a static host.
  base: './',
  // The app (React, the shadcn primitives and the schema validator) is about 680 kB before gzip;
  // the 3D view and three.js load separately.
  build: { chunkSizeWarningLimit: 800 },
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    include: ['src/**/*.test.ts', 'mcp/src/**/*.test.ts'],
    environment: 'node',
  },
});
