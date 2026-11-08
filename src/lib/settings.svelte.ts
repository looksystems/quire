import { listen } from '@tauri-apps/api/event'
import { getSettings, setSetting } from './api'

export type DocFont = 'sans' | 'serif' | 'mono'
export type LinkPreviewMode = 'hover' | 'quicklook' | 'off'

export interface Settings {
  font: DocFont
  /** Body text size in px at 100% zoom. */
  fontSize: number
  lineHeight: number
  /** Max text column width in px when "readable width" is on. */
  width: number
  codeWrap: boolean
  codeLineNumbers: boolean
  /** Previewing a link: popover on hover, a Quick Look panel on Space, or nothing. */
  linkPreview: LinkPreviewMode
  statusBar: boolean
  restoreSession: boolean
  /** Closing the only pane: leave it blank (folder stays) or go back to the start screen. */
  closeLastPane: 'blank' | 'welcome'
  /** Check GitHub Releases for a new version once a day. */
  autoUpdate: boolean
  /** Write edits to disk as you type, instead of on ⌘S. */
  autoSave: boolean
  /** After renaming a note, fix links to it in other notes. */
  updateLinks: 'ask' | 'always' | 'never'
  /** Show notes by their front-matter `title` instead of their file name. */
  noteTitles: boolean
  /** Who you are in OKF `generated` / `verified` (written as `human:<id>`); empty: your account name. */
  okfActor: string
  /** Inserting links (completion, dragging a note in): wikilinks, Markdown links, or Markdown in OKF bundles. */
  linkStyle: 'auto' | 'wikilink' | 'markdown'
}

export const DEFAULTS: Settings = {
  font: 'sans',
  fontSize: 16,
  lineHeight: 1.65,
  width: 780,
  codeWrap: false,
  codeLineNumbers: false,
  linkPreview: 'off',
  statusBar: true,
  restoreSession: true,
  closeLastPane: 'blank',
  autoUpdate: true,
  autoSave: false,
  updateLinks: 'ask',
  noteTitles: true,
  okfActor: '',
  linkStyle: 'auto',
}

export const FONT_STACKS: Record<DocFont, string> = {
  sans: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Helvetica Neue', system-ui, sans-serif",
  serif: "'New York', 'Iowan Old Style', 'Charter', Georgia, 'Times New Roman', serif",
  mono: "'SF Mono', ui-monospace, Menlo, Monaco, monospace",
}

function sanitize(raw: Record<string, unknown>): Settings {
  const s = { ...DEFAULTS }
  for (const key of Object.keys(DEFAULTS) as (keyof Settings)[]) {
    const v = raw[key]
    if (typeof v === typeof DEFAULTS[key]) (s as Record<string, unknown>)[key] = v
  }
  if (!(s.font in FONT_STACKS)) s.font = DEFAULTS.font
  if (s.closeLastPane !== 'blank' && s.closeLastPane !== 'welcome') s.closeLastPane = DEFAULTS.closeLastPane
  if (!['hover', 'quicklook', 'off'].includes(s.linkPreview)) s.linkPreview = DEFAULTS.linkPreview
  if (!['ask', 'always', 'never'].includes(s.updateLinks)) s.updateLinks = DEFAULTS.updateLinks
  if (!['auto', 'wikilink', 'markdown'].includes(s.linkStyle)) s.linkStyle = DEFAULTS.linkStyle
  s.okfActor = s.okfActor.trim().replace(/^human:/, '')
  // Earlier versions had an on/off "hoverPreviews" switch.
  if (raw.linkPreview === undefined && raw.hoverPreviews === false) s.linkPreview = 'off'
  s.fontSize = Math.min(28, Math.max(11, s.fontSize))
  s.lineHeight = Math.min(2.2, Math.max(1.2, s.lineHeight))
  s.width = Math.min(1400, Math.max(480, s.width))
  return s
}

/** Reflect settings on <html> so the document CSS can follow them. */
export function applySettings(s: Settings) {
  const root = document.documentElement
  root.style.setProperty('--doc-font', FONT_STACKS[s.font])
  root.style.setProperty('--doc-size', `${s.fontSize}px`)
  root.style.setProperty('--doc-line', String(s.lineHeight))
  root.style.setProperty('--doc-width', `${s.width}px`)
  root.classList.toggle('code-wrap', s.codeWrap)
  root.classList.toggle('code-lines', s.codeLineNumbers)
}

class SettingsStore {
  current = $state<Settings>({ ...DEFAULTS })
  #ready: Promise<void> | null = null

  /** Load once and keep in sync with every other window. */
  init(): Promise<void> {
    this.#ready ??= (async () => {
      this.current = sanitize(await getSettings())
      applySettings(this.current)
      await listen<Record<string, unknown>>('settings-changed', (e) => {
        this.current = sanitize(e.payload)
        applySettings(this.current)
      })
    })()
    return this.#ready
  }

  async set<K extends keyof Settings>(key: K, value: Settings[K]) {
    this.current = { ...this.current, [key]: value }
    applySettings(this.current)
    await setSetting(key, value)
  }

  async reset(keys: (keyof Settings)[]) {
    for (const k of keys) await this.set(k, DEFAULTS[k])
  }
}

export const settings = new SettingsStore()
