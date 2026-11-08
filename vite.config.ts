import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vite'
import { devFs } from './src/dev/devfs.ts'

export default defineConfig({
  plugins: [svelte(), devFs()],
  clearScreen: false,
  server: { port: 5173, strictPort: true, fs: { strict: false } },
  build: { target: 'safari16', chunkSizeWarningLimit: 4000 },
})
