/** Backlinks, as listed under a note: grouped by the note they're in, one line each. */
import type { Mention } from './ipc'
import type { Backlink } from './notes.svelte'

/** One entry per linking note (sorted by `title`), each line listed once, in order. */
export function groupBacklinks(backlinks: Backlink[], title: (path: string) => string): [string, Mention[]][] {
  const groups = new Map<string, Mention[]>()
  for (const b of backlinks) {
    const list = groups.get(b.from) ?? []
    if (!list.some((m) => m.line === b.mention.line)) list.push(b.mention)
    groups.set(b.from, list)
  }
  for (const list of groups.values()) list.sort((a, b) => a.line - b.line)
  return [...groups.entries()].sort((a, b) => title(a[0]).localeCompare(title(b[0])))
}

/** A line split around its link, so the link can be highlighted. */
export function segments(m: Mention): { text: string; hit: boolean }[] {
  if (m.end <= m.start) return [{ text: m.text, hit: false }]
  return [
    { text: m.text.slice(0, m.start), hit: false },
    { text: m.text.slice(m.start, m.end), hit: true },
    { text: m.text.slice(m.end), hit: false },
  ].filter((x) => x.text)
}
