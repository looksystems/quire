import { bundledLanguages, bundledLanguagesAlias, createHighlighter, type Highlighter } from 'shiki'

export const LIGHT_THEME = 'github-light'
export const DARK_THEME = 'github-dark'

let highlighter: Highlighter | null = null
let pending: Promise<Highlighter> | null = null
const failed = new Set<string>()

function getHighlighter(): Promise<Highlighter> {
  pending ??= createHighlighter({ themes: [LIGHT_THEME, DARK_THEME], langs: [] }).then((h) => (highlighter = h))
  return pending
}

function canonicalLang(lang: string): string | null {
  const id = lang.toLowerCase()
  if (id in bundledLanguages) return id
  if (id in bundledLanguagesAlias) return id
  return null
}

const FENCE_RE = /^[ \t]{0,3}(?:`{3,}|~{3,})[ \t]*([^\s`{]+)/gm

/** Load grammars for every fenced language in the document before rendering. */
export async function prepareLanguages(markdown: string): Promise<void> {
  const h = await getHighlighter()
  const wanted = new Set<string>()
  for (const m of markdown.matchAll(FENCE_RE)) {
    const id = canonicalLang(m[1].replace(/^\{|\}$/g, ''))
    if (id && !failed.has(id)) wanted.add(id)
  }
  const loaded = new Set(h.getLoadedLanguages())
  await Promise.all(
    [...wanted]
      .filter((l) => !loaded.has(l))
      .map((l) =>
        h.loadLanguage(l as keyof typeof bundledLanguages).catch(() => {
          failed.add(l)
        }),
      ),
  )
}

/** Make sure one grammar is loaded (e.g. 'markdown' for source view). */
export async function ensureLanguage(id: string): Promise<boolean> {
  const h = await getHighlighter()
  if (h.getLoadedLanguages().includes(id)) return true
  try {
    await h.loadLanguage(id as keyof typeof bundledLanguages)
    return true
  } catch {
    return false
  }
}

/** Synchronous highlight for markdown-it. Returns null when the grammar isn't loaded. */
export function highlight(code: string, lang: string): string | null {
  if (!highlighter || !lang) return null
  const id = lang.toLowerCase()
  if (!highlighter.getLoadedLanguages().includes(id)) return null
  try {
    return highlighter.codeToHtml(code, {
      lang: id,
      themes: { light: LIGHT_THEME, dark: DARK_THEME },
      defaultColor: false,
    })
  } catch {
    return null
  }
}
