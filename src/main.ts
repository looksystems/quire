import { mount } from 'svelte'
import 'katex/dist/katex.min.css'
import './app.css'
import './content.css'
import App from './App.svelte'
import Settings from './lib/components/Settings.svelte'
import { applyAppearance } from './lib/api'
import { settings } from './lib/settings.svelte'

if (import.meta.env.DEV && !('__TAURI_INTERNALS__' in window)) {
  await import('./dev/tauri-mock')
}

applyAppearance(window.__QUIRE_INIT__?.appearance ?? 'system')
// Typography etc. before first paint, so documents don't reflow on load.
await settings.init()

const target = document.getElementById('app')!
const app = window.__QUIRE_VIEW__ === 'settings' ? mount(Settings, { target }) : mount(App, { target })

export default app
