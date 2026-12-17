import { defineConfig } from 'vite';

export default defineConfig({
  // Relative paths so the same build works on the web and inside the Android app.
  base: './',
  build: {
    chunkSizeWarningLimit: 1500,
  },
});
