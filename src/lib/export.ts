/**
 * Print / PDF / HTML export / rich-text copy of the rendered note.
 * Everything starts from a cleaned copy of the live article, so diagrams,
 * math and highlighting come out exactly as shown (minus the UI chrome).
 */

/** UI that belongs to the viewer, not the document. */
const CHROME = [
  '.heading-link',
  '.code-tools',
  '.copy-btn',
  '.embed-frame',
  '.embed-site',
  '.site-load',
  '.diagram-source',
  '[class*="pele-zoom"]',
].join(', ')

export function cleanClone(article: HTMLElement): HTMLElement {
  const c = article.cloneNode(true) as HTMLElement
  c.querySelectorAll(CHROME).forEach((el) => el.remove())
  // Collapsed sections print open.
  c.querySelectorAll('details').forEach((d) => d.setAttribute('open', ''))
  return c
}

/** A self-contained copy of an SVG: sized from its viewBox, computed colours baked in. */
export function standaloneSvg(src: SVGSVGElement): SVGSVGElement {
  const svg = src.cloneNode(true) as SVGSVGElement
  const box = src.viewBox?.baseVal
  const rect = src.getBoundingClientRect()
  svg.setAttribute('width', String(box?.width || rect.width || 800))
  svg.setAttribute('height', String(box?.height || rect.height || 600))
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  svg.style.maxWidth = 'none'
  svg.style.transform = ''
  const from = [src, ...src.querySelectorAll('*')]
  const to = [svg, ...svg.querySelectorAll('*')]
  from.forEach((el, i) => {
    const cs = getComputedStyle(el)
    const t = to[i] as SVGElement
    for (const p of ['fill', 'stroke', 'color', 'font-family', 'font-size', 'font-weight', 'stroke-width', 'stroke-dasharray', 'opacity']) {
      const v = cs.getPropertyValue(p)
      if (v) t.style.setProperty(p, v)
    }
  })
  return svg
}

/** The diagram's own drawing (pele also puts small icons in the canvas; take the biggest SVG). */
function mainSvg(block: Element): SVGSVGElement | null {
  let best: SVGSVGElement | null = null
  let area = 0
  for (const svg of block.querySelectorAll<SVGSVGElement>('.diagram-canvas svg')) {
    const r = svg.getBoundingClientRect()
    if (r.width * r.height > area) {
      area = r.width * r.height
      best = svg
    }
  }
  return best
}

// ---------- print / PDF ----------

/** Put a printable copy of the note in #print-root (the only thing visible under @media print). */
export function preparePrint(article: HTMLElement, title: string) {
  let root = document.getElementById('print-root')
  if (!root) {
    root = document.createElement('div')
    root.id = 'print-root'
    document.body.appendChild(root)
  }
  root.className = 'markdown-body print-doc'
  root.replaceChildren(...cleanClone(article).childNodes)
  root.dataset.title = title
}

// ---------- HTML export ----------

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })
}

async function inline(url: string): Promise<string | null> {
  try {
    const res = await fetch(url)
    if (!res.ok) return null
    return await blobToDataUrl(await res.blob())
  } catch {
    return null
  }
}

const isLocalAsset = (src: string) => /^(asset:|https?:\/\/asset\.localhost|\/@fs|blob:)/i.test(src) || src.startsWith(location.origin)

/** Local images become data: URLs so the exported file stands alone; web images stay links. */
async function inlineImages(root: HTMLElement) {
  await Promise.all(
    [...root.querySelectorAll<HTMLImageElement | HTMLSourceElement>('img[src], video[src], audio[src], source[src]')].map(async (el) => {
      const src = el.getAttribute('src')!
      if (!isLocalAsset(src) || el.tagName !== 'IMG') return
      const data = await inline(src)
      if (data) el.setAttribute('src', data)
    }),
  )
  root.querySelectorAll('[data-fs-path], [data-fallback]').forEach((el) => {
    el.removeAttribute('data-fs-path')
    el.removeAttribute('data-fallback')
  })
}

/** All page CSS, with fonts inlined (KaTeX fonts only when the note has math). */
async function collectCss(needMath: boolean): Promise<string> {
  const parts: string[] = []
  for (const sheet of document.styleSheets) {
    let rules: CSSRuleList
    try {
      rules = sheet.cssRules
    } catch {
      continue
    }
    const base = sheet.href ?? location.href
    for (const rule of rules) {
      let text = rule.cssText
      if (rule instanceof CSSFontFaceRule) {
        if (!needMath && /KaTeX/i.test(rule.style.getPropertyValue('font-family'))) continue
        const urls = [...text.matchAll(/url\(["']?([^"')]+)["']?\)/g)].map((m) => m[1])
        for (const u of urls) {
          if (u.startsWith('data:')) continue
          const data = await inline(new URL(u, base).href)
          text = data ? text.split(u).join(data) : text
        }
      }
      parts.push(text)
    }
  }
  return parts.join('\n')
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

export async function exportHtml(article: HTMLElement, title: string): Promise<string> {
  const clone = cleanClone(article)
  await inlineImages(clone)
  const css = await collectCss(!!clone.querySelector('.katex'))
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="generator" content="Quire">
<title>${esc(title)}</title>
<style>
${css}
html, body { height: auto; overflow: visible; }
body { margin: 0; background: var(--bg); }
</style>
</head>
<body>
<article class="markdown-body readable">
${clone.innerHTML}
</article>
</body>
</html>
`
}

// ---------- rich text (paste into Mail, Pages, Docs…) ----------

export async function richTextBlobs(article: HTMLElement): Promise<{ html: string; text: string }> {
  const clone = cleanClone(article)
  // Math: the TeX source reads better than KaTeX markup without its CSS.
  clone.querySelectorAll('.katex-display, .katex').forEach((k) => {
    if (!clone.contains(k)) return // inside a display block already replaced
    const tex = k.querySelector('annotation[encoding="application/x-tex"], annotation')?.textContent ?? k.textContent ?? ''
    const display = k.classList.contains('katex-display')
    const el = document.createElement(display ? 'p' : 'code')
    el.textContent = display ? `$$${tex}$$` : `$${tex}$`
    k.replaceWith(el)
  })
  // Diagrams: an image of the drawing.
  const live = [...article.querySelectorAll('.diagram')]
  clone.querySelectorAll('.diagram').forEach((d, i) => {
    const svg = live[i] && mainSvg(live[i])
    if (!svg) return
    const markup = new XMLSerializer().serializeToString(standaloneSvg(svg))
    const img = document.createElement('img')
    img.src = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(markup)))}`
    img.alt = 'Diagram'
    d.replaceWith(img)
  })
  await inlineImages(clone)
  return { html: clone.innerHTML, text: article.innerText }
}
