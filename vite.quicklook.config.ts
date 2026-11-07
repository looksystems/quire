import { defineConfig } from 'vite'
import { resolve } from 'node:path'

/** Builds the standalone renderer used by the Finder Quick Look extension. */
export default defineConfig({
  base: './',
  publicDir: false,
  build: {
    outDir: 'src-tauri/quicklook/build/web',
    emptyOutDir: true,
    target: 'safari16',
    chunkSizeWarningLimit: 4000,
    rollupOptions: { input: resolve(import.meta.dirname, 'quicklook.html') },
  },
})
