/**
 * An OKF bundle's folders and the index.md each should have (OKF §8): shared by
 * File › Concept › Update index.md Files… and the Problems list.
 */
import { basename, dirname, displayName, isUnder, join } from './paths'
import { indexMarkdown, isIndex, isLog, type NoteInfo } from './okf'

/** Folders under `bundle` (itself included) that hold notes. */
export function bundleFolders(files: string[], bundle: string): string[] {
  const dirs = new Set<string>()
  for (const f of files) {
    if (!isUnder(f, bundle) || f === bundle) continue
    for (let d = dirname(f); isUnder(d, bundle); d = dirname(d)) {
      dirs.add(d)
      if (d === bundle) break
    }
  }
  return [...dirs].sort()
}

/**
 * A folder's generated index.md listing: its concepts by type and its subfolders.
 * `allIndexed`: every folder is getting an index.md, so link subfolders' index.md.
 */
export function folderIndex(files: string[], info: (path: string) => NoteInfo | null, dir: string, allIndexed = false): string {
  const entries = files
    .filter((f) => dirname(f) === dir && !isIndex(f) && !isLog(f))
    .map((f) => {
      const i = info(f)
      return { href: basename(f), title: i?.title ?? displayName(f), description: i?.description, type: i?.type }
    })
  const subdirs = new Set(files.filter((f) => isUnder(f, dir) && dirname(f) !== dir).map((f) => f.slice(dir.length + 1).split('/')[0]))
  const folders = [...subdirs].map((name) => {
    const idx = files.find((f) => dirname(f) === join(dir, name) && isIndex(f))
    return { href: idx || allIndexed ? `${name}/index.md` : `${name}/`, title: name }
  })
  return indexMarkdown(entries, folders)
}
