/** The message at the bottom of the window ("Renamed “Guide”", with Undo when it can be). */
export class Toasts {
  current = $state<{ msg: string; undo: boolean } | null>(null)
  #timer = 0

  /** Show a message; `undo` adds an Undo button for the change just made. */
  notify = (msg: string, undo = false) => {
    this.current = { msg, undo }
    clearTimeout(this.#timer)
    this.#timer = window.setTimeout(() => (this.current = null), undo ? 6000 : 2600)
  }

  clear() {
    this.current = null
  }
}
