import { beforeEach, describe, expect, it } from 'vitest'
import { FileEdits, type EditsIO } from '../edits'

/** A pretend file system, with notes that have unsaved edits. */
function setup(initial: Record<string, string>, dirty: string[] = []) {
  const disk = new Map(Object.entries(initial))
  const reloaded: string[][] = []
  const io: EditsIO = {
    read: async (p) => {
      if (!disk.has(p)) throw `${p}: not found`
      return disk.get(p)!
    },
    write: async (p, t) => void disk.set(p, t),
    remove: async (p) => void disk.delete(p),
    replaceLines: async (edits) => {
      for (const e of edits) {
        const lines = disk.get(e.path)!.split('\n')
        lines[e.line - 1] = lines[e.line - 1].replace(e.old, e.new)
        disk.set(e.path, lines.join('\n'))
      }
      return [...new Set(edits.map((e) => e.path))]
    },
    isDirty: (p) => dirty.includes(p),
    changed: async (paths) => void reloaded.push(paths),
  }
  return { disk, reloaded, io, edits: new FileEdits(io) }
}

describe('FileEdits', () => {
  let t: ReturnType<typeof setup>
  beforeEach(() => {
    t = setup({ 'a.md': 'tag #old', 'b.md': '#old here', 'c.md': 'nothing' }, ['b.md'])
  })

  it('rewrites files, skipping notes with unsaved edits and leaving unchanged ones', async () => {
    const r = await t.edits.rewrite('Rename Tag', ['a.md', 'b.md', 'c.md'], (s) => s.replace('#old', '#new'))
    expect(r.changes.map((c) => c.path)).toEqual(['a.md'])
    expect(r.skipped).toEqual(['b.md'])
    expect(t.disk.get('a.md')).toBe('tag #new')
    expect(t.disk.get('b.md')).toBe('#old here')
    expect(t.reloaded).toEqual([['a.md']])
  })

  it('undoes a rewrite as one step', async () => {
    await t.edits.rewrite('Rename Tag', ['a.md', 'c.md'], (s) => s + '!')
    expect(await t.edits.undo()).toBe('Rename Tag')
    expect(t.disk.get('a.md')).toBe('tag #old')
    expect(t.disk.get('c.md')).toBe('nothing')
    expect(await t.edits.undo()).toBeNull()
  })

  it('leaves files changed since alone when undoing, and says so', async () => {
    await t.edits.rewrite('Fix', ['a.md', 'c.md'], (s) => s + '!')
    t.disk.set('a.md', 'edited elsewhere')
    await expect(t.edits.undo()).rejects.toEqual({ label: 'Fix', error: '1 file changed since and was left alone.' })
    expect(t.disk.get('a.md')).toBe('edited elsewhere')
    expect(t.disk.get('c.md')).toBe('nothing')
  })

  it('can be undone as soon as it is written, while the panes are still catching up', async () => {
    await t.edits.rewrite('First', ['a.md'], (s) => s + '1')
    let release = () => {}
    t.io.changed = () => new Promise<void>((r) => (release = r))
    const second = t.edits.rewrite('Second', ['a.md'], (s) => s + '2')
    await new Promise((r) => setTimeout(r))
    t.io.changed = async () => {}
    expect(await t.edits.undo()).toBe('Second')
    expect(t.disk.get('a.md')).toBe('tag #old1')
    release()
    await second
  })

  it('redoes an undone step, and undoes it again', async () => {
    await t.edits.rewrite('Fix', ['a.md'], (s) => s + '!')
    await t.edits.undo()
    expect(t.edits.canRedo).toBe(true)
    expect(await t.edits.redo()).toBe('Fix')
    expect(t.disk.get('a.md')).toBe('tag #old!')
    expect(await t.edits.redo()).toBeNull()
    expect(await t.edits.undo()).toBe('Fix')
    expect(t.disk.get('a.md')).toBe('tag #old')
  })

  it('forgets what could be redone once something new is done', async () => {
    await t.edits.rewrite('First', ['a.md'], (s) => s + '1')
    await t.edits.undo()
    await t.edits.rewrite('Second', ['c.md'], (s) => s + '2')
    expect(t.edits.canRedo).toBe(false)
    expect(await t.edits.redo()).toBeNull()
  })

  it('leaves files changed since alone when redoing, and says so', async () => {
    await t.edits.rewrite('Fix', ['a.md'], (s) => s + '!')
    await t.edits.undo()
    t.disk.set('a.md', 'edited elsewhere')
    await expect(t.edits.redo()).rejects.toEqual({ label: 'Fix', error: '1 file changed since and was left alone.' })
    expect(t.disk.get('a.md')).toBe('edited elsewhere')
  })

  it('redoes steps of its own, and steps without a redo drop out', async () => {
    const log: string[] = []
    t.edits.record({ label: 'Plain', undo: async () => void log.push('undo plain') })
    t.edits.record({ label: 'Move', undo: async () => void log.push('undo move'), redo: async () => void log.push('redo move') })
    await t.edits.undo()
    await t.edits.undo()
    expect(await t.edits.redo()).toBe('Move')
    expect(await t.edits.redo()).toBeNull()
    expect(log).toEqual(['undo move', 'undo plain', 'redo move'])
  })

  it('creates files, and undoing removes them', async () => {
    await t.edits.apply('Update index.md Files', [{ path: 'index.md', before: null, after: '# Index' }])
    expect(t.disk.get('index.md')).toBe('# Index')
    await t.edits.undo()
    expect(t.disk.has('index.md')).toBe(false)
  })

  it('keeps what was written when writing fails partway', async () => {
    const s = setup({ 'a.md': 'a' })
    const write = s.io.write
    s.io.write = async (p, text) => (p === 'b.md' ? Promise.reject('disk full') : write(p, text))
    const r = await s.edits.apply('Update', [
      { path: 'a.md', before: 'a', after: 'A' },
      { path: 'b.md', before: null, after: 'B' },
    ])
    expect(r.error).toBe('disk full')
    expect(r.changes.map((c) => c.path)).toEqual(['a.md'])
    expect(await s.edits.undo()).toBe('Update')
    expect(s.disk.get('a.md')).toBe('a')
  })

  it('edits lines, skipping unsaved notes, and takes them back wherever the file moved', async () => {
    const s = setup({ 'n.md': 'see [[Old]]', 'u.md': 'and [[Old]]' }, ['u.md'])
    const r = await s.edits.editLines([
      { path: 'n.md', line: 1, old: '[[Old]]', new: '[[New]]' },
      { path: 'u.md', line: 1, old: '[[Old]]', new: '[[New]]' },
    ])
    expect(r.skipped).toBe(1)
    expect(s.disk.get('n.md')).toBe('see [[New]]')
    expect(s.disk.get('u.md')).toBe('and [[Old]]')
    // The note was moved since: its links go back where it is now.
    s.disk.set('sub/n.md', s.disk.get('n.md')!)
    s.disk.delete('n.md')
    await s.edits.undoLines(r.edits, (p) => (p === 'n.md' ? 'sub/n.md' : p))
    expect(s.disk.get('sub/n.md')).toBe('see [[Old]]')
  })
})
