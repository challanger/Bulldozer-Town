import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the built game can be hosted from any folder.
  base: './',
  build: {
    chunkSizeWarningLimit: 2000,
  },
});
