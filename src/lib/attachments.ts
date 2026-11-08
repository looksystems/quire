/** Files pasted or dropped into a note: what they're called, and their bytes for the Rust side. */

/** "20261108-142530": a timestamp for names. */
export function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/** Screenshots and copied images arrive as "image.png": generic, so they get a findable name. */
export function isGenericName(name: string): boolean {
  return !name || /^image\.\w+$/i.test(name)
}

/** The name to save a pasted file as ("Pasted image 20261108-142530.png" for a screenshot). */
export function attachmentName(file: { name: string; type: string }, now = new Date()): string {
  if (!isGenericName(file.name)) return file.name
  const ext = file.name.includes('.') ? file.name.split('.').pop()! : (file.type.split('/')[1] ?? 'png').replace('jpeg', 'jpg')
  return `Pasted image ${stamp(now)}.${ext}`
}

export function base64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}
