import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Relative asset paths, so the built site works from any folder on a static host.
  base: './',
  // three.js and the 3D view load on their own when the 3D view first shows. The rest is split so
  // the libraries, which rarely change, stay cached across deploys, and load in parallel.
  build: {
    // three.js is about 650 kB on its own; it only loads with the 3D view.
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'three', test: /node_modules[\\/]three[\\/]/ },
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: 'ui', test: /node_modules[\\/](@radix-ui|@floating-ui|lucide-react|class-variance-authority|clsx|tailwind-merge|react-remove-scroll|react-style-singleton|use-callback-ref|use-sidecar|aria-hidden|get-nonce|tslib)/ },
            { name: 'validation', test: /node_modules[\\/](ajv|fast-deep-equal|fast-uri|json-schema-traverse|require-from-string)[\\/]|[\\/]schema[\\/].*\.json$/ },
          ],
        },
      },
    },
  },
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    include: ['src/**/*.test.ts', 'mcp/src/**/*.test.ts'],
    environment: 'node',
  },
});
