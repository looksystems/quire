/**
 * The Problems list: what's wrong in the open folder, and an obvious fix where
 * there is one. Broken links are checked everywhere; the rest only in OKF bundles
 * (missing `type`, stale concepts, sources that are never cited, index.md files
 * that are missing or out of date).
 */
import type { Mention } from './api'
import { bundleFolders, folderIndex } from './bundle'
import { isIndex, isLog, isStale, lastVerified, mergeIndex, shortDate, type NoteInfo } from './okf'
import { basename, dirname, extname, isUnder, join, stem } from './paths'
import type { BrokenLink } from './notes.svelte'
import { computationIssues, computationSpec, isComputation } from './computation'
import { slugify } from './markdown/slug'

export type ProblemKind =
  | 'computation'
  | 'broken-link'
  | 'broken-heading'
  | 'orphan'
  | 'missing-type'
  | 'stale'
  | 'uncited-source'
  | 'unknown-citation'
  | 'index-missing'
  | 'index-outdated'

/** What a fix does (carried out by the app, with undo). */
export type Fix =
  /** Point the link at an existing note instead. */
  | { kind: 'retarget'; mention: Mention; to: string }
  /** Point the link at another heading of the same note. */
  | { kind: 'reanchor'; mention: Mention; from: string; to: string }
  /** Create the note the link points to. */
  | { kind: 'create'; path: string }
  | { kind: 'set-type'; type: string }
  /** Add a verification by you, and move `stale_after` on by the interval it had. */
  | { kind: 'verify'; staleAfter: string }
  /** Write this index.md (shown first). */
  | { kind: 'index'; before: string | null; after: string }

export interface Problem {
  kind: ProblemKind
  path: string
  /** 1-based, where the problem is (for opening the note there). */
  line?: number
  /** The link markup, for broken links (to highlight it). */
  mention?: Mention
  message: string
  fix?: Fix & { label: string; detail?: string }
}

export const KIND_LABEL: Record<ProblemKind, string> = {
  computation: 'Computations',
  'broken-link': 'Broken links',
  'broken-heading': 'Links to missing headings',
  orphan: 'Not linked from anywhere',
  'missing-type': 'Missing type',
  stale: 'Stale',
  'uncited-source': 'Sources never cited',
  'unknown-citation': 'Citations without a source',
  'index-missing': 'Folders without an index.md',
  'index-outdated': 'Out-of-date index.md',
}

export interface ProblemContext {
  root: string
  /** Every Markdown file in the open folder. */
  notes: string[]
  info: (path: string) => NoteInfo | null
  /** The front matter's lines (from line 2), to point at a key. */
  frontLines: (path: string) => string[] | null
  isOkf: (path: string) => boolean
  bundleRoot: (path: string) => string | null
  broken: BrokenLink[]
  read: (path: string) => Promise<string>
  /** Whether a file exists in the open folder (any kind: scripts, images…). */
  exists?: (path: string) => boolean
  /** List folders without an index.md (Settings › Editing). */
  missingIndex?: boolean
  /** Links that lead somewhere (for links to headings, and notes nothing links to). */
  links?: { from: string; to: string; mention: Mention }[]
  /** Links to a note's own headings (`[[#Heading]]`, `[x](#id)`). */
  selfLinks?: { from: string; mention: Mention }[]
  /** A note's headings: their text and the id the page gives them. */
  headings?: (text: string) => { text: string; anchor: string }[]
  /** List notes nothing links to (Settings › Editing). */
  orphans?: boolean
  now?: number
}

const DAY = 86_400_000
/** Without a stale_after interval to go by, re-verified concepts go stale again after this. */
export const DEFAULT_FRESH_DAYS = 90

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/\.(md|markdown)$/i, '')
    .replace(/[\s_-]+/g, '')

/** A note the broken link probably meant: one with the same (or nearly the same) name or title. */
function likelyTarget(ctx: ProblemContext, b: BrokenLink): string | null {
  const want = norm(basename(b.mention.value.replace(/\/+$/, '')))
  if (!want) return null
  const hits = ctx.notes.filter((p) => p !== b.from && (norm(stem(p)) === want || norm(ctx.info(p)?.title ?? '') === want))
  return hits.length === 1 ? hits[0] : null
}

/** Where a link to a missing note would create it. */
function createPath(ctx: ProblemContext, b: BrokenLink): string | null {
  const v = b.mention.value.trim()
  if (!v || v.endsWith('/')) return null
  const ext = extname(v)
  if (ext && !/^(md|markdown)$/i.test(ext)) return null // an image or attachment: nothing to create
  const file = ext ? v : v + '.md'
  if (file.startsWith('/')) return join(ctx.bundleRoot(b.from) ?? ctx.root, file)
  const at = join(dirname(b.from), file)
  return isUnder(at, ctx.root) ? at : null
}

function brokenLinks(ctx: ProblemContext): Problem[] {
  return ctx.broken.map((b) => {
    const markup = b.mention.text.slice(b.mention.start, b.mention.end)
    const image = markup.startsWith('!')
    const label = /^!?\[\[/.test(markup) ? '' : (/^!?\[([^\]]*)\]/.exec(markup)?.[1] ?? '').trim()
    const what = image ? `Image ${b.mention.value}` : label && label !== b.mention.value ? `“${label}” → ${b.mention.value}` : b.mention.value
    // A Markdown link with the wrong path, though Quire finds the note by its name (other tools won't).
    const message = b.found ? `${what}: wrong path` : `${what}: not found`
    const p: Problem = { kind: 'broken-link', path: b.from, line: b.mention.line, mention: b.mention, message }
    const to = b.found ?? likelyTarget(ctx, b)
    const create = to ? null : createPath(ctx, b)
    const shown = (path: string) => (isUnder(path, ctx.root) ? path.slice(ctx.root.length + 1) : path)
    if (to) p.fix = { kind: 'retarget', mention: b.mention, to, label: `Link to “${shown(to)}”`, detail: to }
    else if (create) p.fix = { kind: 'create', path: create, label: `Create “${shown(create)}”`, detail: create }
    return p
  })
}

/** The front-matter line (1-based in the file) of a top-level key, if it's there. */
function keyLine(ctx: ProblemContext, path: string, re: RegExp): number | undefined {
  const lines = ctx.frontLines(path)
  const i = lines?.findIndex((l) => re.test(l)) ?? -1
  return i >= 0 ? i + 2 : undefined
}

const concept = (p: string) => !isIndex(p) && !isLog(p)

function missingTypes(ctx: ProblemContext, okf: string[]): Problem[] {
  const out: Problem[] = []
  for (const path of okf) {
    if (!concept(path) || ctx.info(path)?.type) continue
    // The type most of its neighbours have, if they agree on one.
    const counts = new Map<string, number>()
    for (const p of okf) {
      const t = p !== path && dirname(p) === dirname(path) && concept(p) ? ctx.info(p)?.type : undefined
      if (t) counts.set(t, (counts.get(t) ?? 0) + 1)
    }
    const [best, second] = [...counts].sort((a, b) => b[1] - a[1])
    const p: Problem = { kind: 'missing-type', path, line: keyLine(ctx, path, /^type\s*:/) ?? 1, message: 'No type' }
    if (best && (!second || best[1] > second[1]))
      p.fix = { kind: 'set-type', type: best[0], label: `Set Type to “${best[0]}”`, detail: `Like the other notes in “${basename(dirname(path))}”` }
    out.push(p)
  }
  return out
}

/** stale_after moved on from now by the interval it had since the last verification (or creation). */
export function nextStaleAfter(info: NoteInfo, now: number): string {
  const was = Date.parse(info.staleAfter ?? '')
  const since = Date.parse(lastVerified(info)?.at ?? info.generated?.at ?? '')
  const interval = !Number.isNaN(was) && !Number.isNaN(since) && was > since ? was - since : DEFAULT_FRESH_DAYS * DAY
  const next = new Date(now + interval)
  // Written the way it was: a date, or a date and time.
  return /^\d{4}-\d{2}-\d{2}$/.test(info.staleAfter ?? '') ? next.toISOString().slice(0, 10) : next.toISOString().replace(/\.\d{3}Z$/, 'Z')
}

function staleNotes(ctx: ProblemContext, okf: string[], now: number): Problem[] {
  const out: Problem[] = []
  for (const path of okf) {
    const info = ctx.info(path)
    if (!info || !concept(path) || !isStale(info, now)) continue
    const next = nextStaleAfter(info, now)
    out.push({
      kind: 'stale',
      path,
      line: keyLine(ctx, path, /^stale_after\s*:/),
      message: `Stale since ${shortDate(info.staleAfter!)}`,
      fix: { kind: 'verify', staleAfter: next, label: 'Mark Verified', detail: `Adds your verification and sets stale_after to ${shortDate(next)}` },
    })
  }
  return out
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Sources whose id no `[^id]` cites, and `[^id]` citations with neither a source nor a footnote. */
async function citations(ctx: ProblemContext, okf: string[]): Promise<Problem[]> {
  const out: Problem[] = []
  for (const path of okf) {
    const info = ctx.info(path)
    const ids = (info?.sources ?? []).map((s) => s.id).filter((id): id is string => !!id)
    const text = await ctx.read(path).catch(() => null)
    if (text === null) continue
    const lines = text.split('\n')
    let body = 0
    if (lines[0]?.trim() === '---') body = lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(l)) + 1
    const bodyText = lines
      .slice(body)
      .join('\n')
      .replace(/^(```|~~~)[\s\S]*?^\1/gm, '')
    for (const id of ids) {
      if (new RegExp(`\\[\\^${escapeRe(id)}\\](?!:)`).test(bodyText)) continue
      out.push({
        kind: 'uncited-source',
        path,
        line: keyLine(ctx, path, new RegExp(`\\bid\\s*:\\s*["']?${escapeRe(id)}["']?\\s*(,|}|$)`)),
        message: `Source “${id}” is never cited`,
      })
    }
    const defined = new Set([...bodyText.matchAll(/^\[\^([^\]\s]+)\]:/gm)].map((m) => m[1]))
    const seen = new Set<string>()
    for (let i = body; i < lines.length; i++) {
      for (const m of lines[i].matchAll(/\[\^([^\]\s]+)\](?!:)/g)) {
        const id = m[1]
        if (ids.includes(id) || defined.has(id) || seen.has(id)) continue
        seen.add(id)
        out.push({ kind: 'unknown-citation', path, line: i + 1, message: `[^${id}] cites no source or footnote` })
      }
    }
  }
  return out
}

/** What's in `dir` (concepts, subfolders) that its index.md doesn't link to, by name. */
function unlisted(ctx: ProblemContext, dir: string, text: string): string[] {
  const linked = new Set<string>()
  const add = (href: string) => {
    let h = href.trim().replace(/^<|>$/g, '').split('#')[0]
    try {
      h = decodeURIComponent(h)
    } catch {
      /* as written */
    }
    if (!h || /^[a-z][a-z0-9+.-]*:/i.test(h)) return
    const abs = h.startsWith('/') ? join(ctx.bundleRoot(join(dir, 'index.md')) ?? ctx.root, h) : join(dir, h)
    linked.add(
      abs
        .replace(/\/(index\.md)?$/i, '')
        .replace(/\.md$/i, '')
        .toLowerCase(),
    )
  }
  for (const m of text.matchAll(/\]\(\s*(<[^>]*>|[^)\s]+)/g)) add(m[1])
  for (const m of text.matchAll(/\[\[([^\]|#]+)/g)) add(m[1])
  const missing: string[] = []
  const subdirs = new Set<string>()
  for (const f of ctx.notes) {
    if (!isUnder(f, dir) || f === dir) continue
    const rest = f.slice(dir.length + 1)
    if (rest.includes('/')) subdirs.add(rest.split('/')[0])
    else if (concept(f) && !linked.has(f.replace(/\.md$/i, '').toLowerCase())) missing.push(ctx.info(f)?.title ?? stem(f))
  }
  // A folder counts as listed when anything in it is linked (its index.md, or a note).
  for (const d of subdirs) {
    const at = join(dir, d).toLowerCase()
    if (![...linked].some((l) => l === at || l.startsWith(at + '/'))) missing.push(`${d}/`)
  }
  return missing
}

async function indexFiles(ctx: ProblemContext, okf: string[]): Promise<Problem[]> {
  const out: Problem[] = []
  const bundles = [...new Set(okf.map((p) => ctx.bundleRoot(p)).filter((b): b is string => !!b))]
  const has = new Set(ctx.notes)
  for (const bundle of bundles) {
    for (const dir of bundleFolders(ctx.notes, bundle)) {
      const path = join(dir, 'index.md')
      const name = dir === bundle ? basename(bundle) : dir.slice(bundle.length + 1)
      if (!has.has(path)) {
        if (!ctx.missingIndex) continue
        const after = mergeIndex(null, folderIndex(ctx.notes, ctx.info, dir))
        out.push({ kind: 'index-missing', path, message: `“${name}” has no index.md`, fix: { kind: 'index', before: null, after, label: 'Create index.md…' } })
        continue
      }
      const before = await ctx.read(path).catch(() => null)
      if (before === null) continue
      const missing = unlisted(ctx, dir, before)
      if (!missing.length) continue
      const after = mergeIndex(before, folderIndex(ctx.notes, ctx.info, dir))
      const names = missing.slice(0, 2).join(', ') + (missing.length > 2 ? ` and ${missing.length - 2} more` : '')
      out.push({
        kind: 'index-outdated',
        path,
        message: `index.md in “${name}” doesn’t list ${names}`,
        fix: { kind: 'index', before, after, label: 'Update index.md…' },
      })
    }
  }
  return out
}

/** Attested Computations (OKF §10): a runtime, the computation, parameters that match it, and resources that exist. */
async function computations(ctx: ProblemContext, okf: string[]): Promise<Problem[]> {
  const out: Problem[] = []
  for (const path of okf) {
    const info = ctx.info(path)
    if (!info || !isComputation(info)) continue
    const text = await ctx.read(path).catch(() => null)
    if (text === null) continue
    const body = text.replace(/^---\n[\s\S]*?\n(---|\.\.\.)[ \t]*(\n|$)/, '')
    const spec = computationSpec(info.data, body)
    // With a `computation:` file, its parameters can't be checked against it here.
    for (const message of computationIssues(spec, spec.computationPath ? undefined : spec.code).filter(
      (m) => !(spec.computationPath && m.startsWith('No computation')),
    ))
      out.push({ kind: 'computation', path, line: keyLine(ctx, path, /^(runtime|parameters|executor|attester)\s*:/), message })
    const where = (p: string) => (p.startsWith('/') ? join(ctx.bundleRoot(path) ?? ctx.root, p) : join(dirname(path), p))
    for (const [label, key, p] of [
      ['Executor', 'executor', spec.executor.resource],
      ['Attester', 'attester', spec.attester.resource],
      ['Computation file', 'computation', spec.computationPath],
    ] as const) {
      if (!p || /^[a-z][a-z0-9+.-]*:/i.test(p) || !ctx.exists) continue
      const file = where(decodeURIComponent(p))
      if (!ctx.exists(file)) out.push({ kind: 'computation', path, line: keyLine(ctx, path, new RegExp(`^${key}\\s*:`)), message: `${label} ${p} not found` })
    }
  }
  return out
}

/** The `#fragment` of a link's markup (`[[Note#Heading|x]]`, `[x](note.md#id)`), if it has one. */
export function linkFragment(markup: string): string | null {
  const wiki = /^!?\[\[[^\]|#]*#([^\]|]+)/.exec(markup)
  if (wiki) return wiki[1].trim()
  const md = /\]\(\s*<?([^)\s>]*)/.exec(markup)
  const dest = md?.[1] ?? ''
  const hash = dest.indexOf('#')
  if (hash < 0 || hash === dest.length - 1) return null
  try {
    return decodeURIComponent(dest.slice(hash + 1))
  } catch {
    return dest.slice(hash + 1)
  }
}

const loose = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** Whether `fragment` names one of the headings: by its text, its id, or the id its text would get. */
export function headingMatches(fragment: string, h: { text: string; anchor: string }): boolean {
  const f = fragment.trim()
  return h.text.trim().toLowerCase() === f.toLowerCase() || h.anchor === f || h.anchor === slugify(f) || h.anchor.toLowerCase() === f.toLowerCase()
}

/** Links to a heading the note doesn't have, with the one heading meant when it's clear. */
async function headingLinks(ctx: ProblemContext, read: (p: string) => Promise<string | null>): Promise<Problem[]> {
  if ((!ctx.links && !ctx.selfLinks) || !ctx.headings) return []
  const out: Problem[] = []
  const cache = new Map<string, { text: string; anchor: string }[] | null>()
  const all = [...(ctx.links ?? []), ...(ctx.selfLinks ?? []).map((l) => ({ ...l, to: l.from }))]
  for (const { from, to, mention } of all) {
    if (!/\.(md|markdown)$/i.test(to)) continue
    const markup = mention.text.slice(mention.start, mention.end)
    const fragment = markup ? linkFragment(markup) : null
    if (!fragment) continue
    if (!cache.has(to)) {
      const text = await read(to)
      cache.set(to, text === null ? null : ctx.headings(text))
    }
    const heads = cache.get(to)
    if (!heads || heads.some((h) => headingMatches(fragment, h))) continue
    const wiki = markup.replace(/^!/, '').startsWith('[[')
    const near = heads.filter((h) => {
      const a = loose(fragment)
      const b = loose(h.text)
      return !!a && !!b && (b.includes(a) || a.includes(b))
    })
    const where = to === from ? 'this note' : `“${basename(to).replace(/\.(md|markdown)$/i, '')}”`
    const p: Problem = { kind: 'broken-heading', path: from, line: mention.line, mention, message: `#${fragment} isn’t a heading in ${where}` }
    if (near.length === 1) {
      const next = wiki ? near[0].text : near[0].anchor
      p.fix = { kind: 'reanchor', mention, from: fragment, to: next, label: `Link to #${next}`, detail: `The heading “${near[0].text}”` }
    }
    out.push(p)
  }
  return out
}

/** Notes no other note links to (an index, log or README is where you start, so they're left out). */
function orphanNotes(ctx: ProblemContext): Problem[] {
  if (!ctx.orphans || !ctx.links) return []
  const linked = new Set(ctx.links.filter((l) => l.from !== l.to).map((l) => l.to))
  return ctx.notes
    .filter((p) => !linked.has(p) && !isIndex(p) && !isLog(p) && !/^readme\.(md|markdown)$/i.test(basename(p)))
    .map((path) => ({ kind: 'orphan' as const, path, message: 'No note links here' }))
}

export async function findProblems(ctx: ProblemContext): Promise<Problem[]> {
  const now = ctx.now ?? Date.now()
  // Each file is read once per check, whichever checks want it.
  const texts = new Map<string, Promise<string | null>>()
  const readFile = ctx.read
  const read = (p: string) => {
    if (!texts.has(p))
      texts.set(
        p,
        readFile(p).catch(() => null),
      )
    return texts.get(p)!
  }
  ctx = {
    ...ctx,
    read: async (p) => {
      const t = await read(p)
      if (t === null) throw new Error(`can’t read ${p}`)
      return t
    },
  }
  const okf = ctx.notes.filter((p) => ctx.isOkf(p))
  return [
    ...brokenLinks(ctx),
    ...(await headingLinks(ctx, read)),
    ...(await computations(ctx, okf)),
    ...missingTypes(ctx, okf),
    ...staleNotes(ctx, okf, now),
    ...(await citations(ctx, okf)),
    ...(await indexFiles(ctx, okf)),
    ...orphanNotes(ctx),
  ]
}
