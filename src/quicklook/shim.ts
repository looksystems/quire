/**
 * The Quick Look extension has no Tauri backend. The render pipeline only needs
 * `convertFileSrc` (for local images), which we point at the extension's own
 * URL scheme; the Swift side serves files from there.
 */
const w = window as unknown as Record<string, unknown>
w.__TAURI_INTERNALS__ = {
  convertFileSrc: (path: string) => `quire-ql://localhost/__file__${encodeURI(path)}`,
  invoke: () => Promise.reject(new Error('not available in Quick Look')),
  transformCallback: () => 0,
}
export {}
