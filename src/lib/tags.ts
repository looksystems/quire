/**
 * Renaming a tag inside a note's text: inline `#tag` (and nested `#tag/child`) and
 * front-matter `tags:` lists, but not inside code or link destinations.
 */

const TAG_CHARS = '[\\p{L}\\p{N}_\\-/]'

/** A valid tag name (no "#"): letters, digits, `_ - /`, and not only digits. */
export function validTag(name: string): boolean {
  return new RegExp(`^${TAG_CHARS}+$`, 'u').test(name) && !/^[\d/]+$/.test(name) && !name.startsWith('/') && !name.endsWith('/')
}

const lower = (s: string) => s.toLowerCase()

/** `old` or a tag nested under it, renamed; null otherwise. Tags match case-insensitively. */
function renamed(tag: string, from: string, to: string): string | null {
  const t = lower(tag)
  const f = lower(from)
  if (t === f) return to
  if (t.startsWith(f + '/')) return to + tag.slice(from.length)
  return null
}

const FENCE = /^ {0,3}(```|~~~)/

export function renameTagInText(text: string, from: string, to: string): { text: string; count: number } {
  let count = 0
  const lines = text.split('\n')
  let i = 0

  // Front matter: `tags: [a, b]`, `tags: a, b`, or a `- a` list under `tags:`.
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((l, n) => n > 0 && /^(---|\.\.\.)\s*$/.test(l))
    if (end > 0) {
      let inList = false
      for (let n = 1; n < end; n++) {
        const line = lines[n]
        const key = /^(tags?)\s*:(.*)$/i.exec(line)
        if (key) {
          inList = !key[2].trim()
          lines[n] = line.replace(
            /^([^:]*:)(.*)$/,
            (_, k: string, rest: string) =>
              k +
              rest.replace(/(^|[[,\s])(["']?)#?([^,[\]"'\s]+)\2/gu, (m, pre: string, q: string, tag: string) => {
                const next = renamed(tag, from, to)
                if (next === null) return m
                count++
                return `${pre}${q}${next}${q}`
              }),
          )
        } else if (inList && /^\s*-\s/.test(line)) {
          lines[n] = line.replace(/^(\s*-\s*)(["']?)#?([^"'\s]+)\2(\s*)$/, (m, pre: string, q: string, tag: string, post: string) => {
            const next = renamed(tag, from, to)
            if (next === null) return m
            count++
            return `${pre}${q}${next}${q}${post}`
          })
        } else if (/^\S/.test(line)) inList = false
      }
      i = end + 1
    }
  }

  const inline = new RegExp(`(^|[\\s(,])#(${TAG_CHARS}+)`, 'gu')
  let fence: string | null = null
  for (; i < lines.length; i++) {
    const line = lines[i]
    const f = FENCE.exec(line)
    if (f) {
      if (!fence) fence = f[1]
      else if (f[1] === fence) fence = null
      continue
    }
    if (fence || /^( {4}|\t)/.test(line)) continue
    // Skip inline code and link destinations (`[x](#anchor)` isn't a tag).
    lines[i] = line
      .split(/(`+[^`]*`+|\]\([^)]*\))/)
      .map((part, k) =>
        k % 2
          ? part
          : part.replace(inline, (m, pre: string, tag: string) => {
              const clean = tag.replace(/\/+$/, '')
              const next = renamed(clean, from, to)
              if (next === null) return m
              count++
              return `${pre}#${next}${tag.slice(clean.length)}`
            }),
      )
      .join('')
  }
  return { text: lines.join('\n'), count }
}
