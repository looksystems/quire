/**
 * Scrolling an editor and a preview of the same note together, by source line.
 *
 * Each side describes itself as marks: a source line and where it starts (in pixels,
 * down its scrolling content). Between marks, lines are spread evenly, so the two stay
 * matched past images, diagrams and long paragraphs, which a percentage wouldn't.
 */

export interface Mark {
  /** 1-based line in the note. */
  line: number
  /** Where it starts, in the scrolling content. */
  top: number
}

/** The top of the note, and its end: both sides line up there whatever the marks say. */
export const TOP = 0
export const END = Number.POSITIVE_INFINITY

/** Marks in reading order, keeping only ones that go forward in both line and position. */
export function ordered(marks: Mark[]): Mark[] {
  const out: Mark[] = []
  for (const m of [...marks].sort((a, b) => a.line - b.line || a.top - b.top)) {
    const last = out[out.length - 1]
    if (!last || (m.line > last.line && m.top >= last.top)) out.push(m)
  }
  return out
}

/** The (fractional) line at `y`. */
export function lineAt(marks: Mark[], y: number): number {
  if (!marks.length) return 1
  let i = 0
  while (i + 1 < marks.length && marks[i + 1].top <= y) i++
  const a = marks[i]
  const b = marks[i + 1]
  if (!b || y <= a.top) return a.line
  return a.line + ((y - a.top) / Math.max(1, b.top - a.top)) * (b.line - a.line)
}

/** Where (fractional) `line` is. */
export function offsetOf(marks: Mark[], line: number): number {
  if (!marks.length) return 0
  let i = 0
  while (i + 1 < marks.length && marks[i + 1].line <= line) i++
  const a = marks[i]
  const b = marks[i + 1]
  if (!b || line <= a.line) return a.top
  return a.top + ((line - a.line) / (b.line - a.line)) * (b.top - a.top)
}
