// Standalone renderer for the Finder Quick Look extension (see src-tauri/quicklook).
import './shim'
import 'katex/dist/katex.min.css'
import '../app.css'
import '../content.css'
import { mountAsync } from 'pele/lazy'
import { renderMarkdown } from '../lib/markdown/render'

const doc = document.getElementById('doc')!

async function render(text: string, path: string) {
  doc.innerHTML = await renderMarkdown(text, { docPath: path, root: null, resolve: () => null })
  // Links can't be followed from a Quick Look preview.
  for (const a of doc.querySelectorAll('a')) a.removeAttribute('href')
  for (const block of doc.querySelectorAll<HTMLElement>('.diagram[data-kind="mermaid"]')) {
    const source = block.querySelector('.diagram-source')?.textContent ?? ''
    const canvas = document.createElement('div')
    canvas.className = 'diagram-canvas'
    block.replaceChildren(canvas)
    try {
      await mountAsync(canvas, source, { zoom: 'auto' })
    } catch (err) {
      const pre = document.createElement('pre')
      pre.className = 'diagram-error'
      pre.textContent = String((err as Error)?.message ?? err)
      canvas.replaceChildren(pre)
    }
  }
  // Placeholders that need the app (website cards, players, note embeds) are dropped.
  doc.querySelectorAll('.embed-site, .embed-frame, .embed-note').forEach((el) => el.remove())
}

// Called by the Swift side once the page has loaded.
;(window as unknown as { quireRender: (t: string, p: string) => Promise<string> }).quireRender = async (text, path) => {
  try {
    await render(text, path)
    return 'ok'
  } catch (e) {
    doc.textContent = text
    return `error: ${e}`
  }
}
document.addEventListener('click', (e) => e.preventDefault(), true)
