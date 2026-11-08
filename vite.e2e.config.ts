// The app for the end-to-end tests: the browser stand-in for the Tauri backend
// (src/dev/tauri-mock.ts), on its own port, without hot reload.
import base from './vite.config'

export default {
  ...base,
  server: { ...base.server, port: 5175, strictPort: true, hmr: false },
}
