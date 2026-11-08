/**
 * The browser's storage, for conveniences only: sidebar width, folders left open, graph
 * options, recent palette commands. It can be empty or refuse (private windows, cleared
 * data), so reads fall back and writes may quietly not happen.
 *
 * Where things are kept:
 * - settings people choose, and anything app-wide or shown in Settings → Rust settings
 *   (`settings.svelte.ts`), shared by every window and kept safely;
 * - this window's conveniences → here (`app/prefs.ts` names the window's own);
 * - "not now" answers that last as long as the window → sessionStorage (`app/roots.svelte.ts`).
 */

const PREFIX = 'quire:'

export function readLocal<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(PREFIX + key)
    return v === null ? fallback : (JSON.parse(v) as T)
  } catch {
    return fallback
  }
}

export function writeLocal(key: string, value: unknown) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value))
  } catch {
    /* fine: a convenience */
  }
}

export function removeLocal(key: string) {
  try {
    localStorage.removeItem(PREFIX + key)
  } catch {
    /* nothing kept */
  }
}
