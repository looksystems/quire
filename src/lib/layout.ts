/**
 * Split-pane layout as an immutable binary tree.
 * `row` = children side by side (split right), `column` = stacked (split down).
 */

export type Dir = 'row' | 'column'

export type LayoutNode =
  | { type: 'pane'; id: string }
  | { type: 'split'; id: string; dir: Dir; ratio: number; a: LayoutNode; b: LayoutNode }

/** Fractions of the container (0..1). */
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface Divider {
  id: string
  dir: Dir
  /** Rect of the split being divided. */
  rect: Rect
  ratio: number
}

let counter = 0
export const newId = (prefix: string) => `${prefix}-${++counter}`

export function single(id: string): LayoutNode {
  return { type: 'pane', id }
}

/** Replace pane `target` with a split containing it and a new pane `id` (after it, or before with `before`). */
export function splitPane(node: LayoutNode, target: string, dir: Dir, id: string, before = false): LayoutNode {
  if (node.type === 'pane') {
    if (node.id !== target) return node
    const fresh: LayoutNode = { type: 'pane', id }
    return { type: 'split', id: newId('split'), dir, ratio: 0.5, a: before ? fresh : node, b: before ? node : fresh }
  }
  return { ...node, a: splitPane(node.a, target, dir, id, before), b: splitPane(node.b, target, dir, id, before) }
}

/** Copy of a layout with fresh ids (restoring a saved session); `map` gets old → new pane ids. */
export function remapIds(node: LayoutNode, map: Map<string, string>): LayoutNode {
  if (node.type === 'pane') {
    const id = newId('pane')
    map.set(node.id, id)
    return { type: 'pane', id }
  }
  const ratio = Number.isFinite(node.ratio) ? Math.min(0.88, Math.max(0.12, node.ratio)) : 0.5
  return { type: 'split', id: newId('split'), dir: node.dir === 'column' ? 'column' : 'row', ratio, a: remapIds(node.a, map), b: remapIds(node.b, map) }
}

/** Shallow structural check on untrusted (saved) data. */
export function isLayout(v: unknown): v is LayoutNode {
  const n = v as LayoutNode
  if (!n || typeof n !== 'object') return false
  if (n.type === 'pane') return typeof n.id === 'string'
  return n.type === 'split' && isLayout(n.a) && isLayout(n.b)
}

/** Remove a pane; its sibling takes the parent split's place. */
export function removePane(node: LayoutNode, target: string): LayoutNode | null {
  if (node.type === 'pane') return node.id === target ? null : node
  const a = removePane(node.a, target)
  const b = removePane(node.b, target)
  if (!a) return b
  if (!b) return a
  return { ...node, a, b }
}

export function setRatio(node: LayoutNode, splitId: string, ratio: number): LayoutNode {
  if (node.type === 'pane') return node
  if (node.id === splitId) return { ...node, ratio }
  return { ...node, a: setRatio(node.a, splitId, ratio), b: setRatio(node.b, splitId, ratio) }
}

export function computeLayout(node: LayoutNode): { panes: Map<string, Rect>; dividers: Divider[] } {
  const panes = new Map<string, Rect>()
  const dividers: Divider[] = []
  const walk = (n: LayoutNode, r: Rect) => {
    if (n.type === 'pane') {
      panes.set(n.id, r)
      return
    }
    dividers.push({ id: n.id, dir: n.dir, rect: r, ratio: n.ratio })
    if (n.dir === 'row') {
      walk(n.a, { ...r, w: r.w * n.ratio })
      walk(n.b, { ...r, x: r.x + r.w * n.ratio, w: r.w * (1 - n.ratio) })
    } else {
      walk(n.a, { ...r, h: r.h * n.ratio })
      walk(n.b, { ...r, y: r.y + r.h * n.ratio, h: r.h * (1 - n.ratio) })
    }
  }
  walk(node, { x: 0, y: 0, w: 1, h: 1 })
  return { panes, dividers }
}

/** Panes in reading order (left-to-right, top-to-bottom through the tree). */
export function paneOrder(node: LayoutNode): string[] {
  return node.type === 'pane' ? [node.id] : [...paneOrder(node.a), ...paneOrder(node.b)]
}
