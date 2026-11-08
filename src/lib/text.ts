/** Small helpers for wording messages. */

/** "1 note", "3 notes" (`many` for irregular plurals). */
export const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`

/** "12 files, including 3 hidden" / "2 hidden files": what's in a folder on disk. */
export const folderContents = ({ files, hidden }: { files: number; hidden: number }) =>
  hidden === files ? plural(files, 'hidden file') : hidden ? `${plural(files, 'file')}, including ${hidden} hidden` : plural(files, 'file')
