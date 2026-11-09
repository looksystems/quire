# Writing and editing

## The editor

View › Edit Markdown (⌥⌘U), or the `</>` button in a pane's toolbar, turns the pane into a Markdown editor; the button becomes an eye to switch back. The editor has syntax highlighting, highlighted code blocks, list continuation, and find and replace (⌘F).

**Edit on one side, read on the other:** split right (⌘D) with the same note in both panes. The reading side updates as you type, and the two scroll together, line for line, whichever one you scroll.

File › Open in Default Editor (⌘E) opens the note in your default app for Markdown files — handy when that's another editor.

## Saving

- File › Save (⌘S). A dot beside the note's name — and in the window's close button — means there are unsaved changes.
- Switching back to reading shows your unsaved edits.
- Opening another note, closing the pane or window, or quitting with unsaved changes asks **Save**, **Don't Save** or **Cancel**.
- Settings › Editing › **Save changes automatically** saves as you type instead.

## Formatting

| Keys | Does |
| --- | --- |
| ⌘B | bold the selection, or the word at the cursor |
| ⌘I | italic |
| ⌘K | make it a link (a selected URL becomes the link's target) |
| ⌘Z / ⇧⌘Z | undo / redo your typing |

## Completion

- **Links:** type `[[` for a list of notes. `![[` also offers images, and `[[Note#` lists that note's headings. In OKF bundles, which use Markdown links, picking a note inserts `[Title](/path.md)` (Settings › Editing › Insert links as: Automatic, Wikilinks or Markdown).
- **Tags:** `#` and a letter suggests tags already used in the folder; ⌃Space shows them all.
- **Front matter:** in an OKF concept's YAML, completion offers the OKF keys, types used in the bundle, `status` values, dates (now, in 3, 6 or 12 months), your `human:` name and tags.

## Pasting and dropping

- **Paste an image** (a screenshot, or a picture copied from another app): it's saved next to the note as `Pasted image ….png` and a link is inserted.
- **Drop files from Finder** onto the editor: they're linked where you drop them. Files from outside the folder are copied next to the note first.
- **Drag a note from the sidebar** into the middle of the editor to insert a link to it (images get `![](…)`). Near the pane's edge, the same drag splits the pane instead.

## Renaming headings

Links can point at headings — `[[Note#Setup]]`, `[x](note.md#setup)`. When you save a note in which you renamed a heading, Quire offers to update those links in other notes, and `[[#Setup]]` links within the note itself. It notices renames even when you added or removed headings in the same save, and keeps track of repeated headings (when the first of two "Intro" headings is renamed, links to `#intro-1` become `#intro`).

**Stable heading ids:** end a heading with `{#my-id}` — `## Install {#setup}` — and `#setup` links keep working whatever the heading says. The braces aren't shown, and `[[Note#Install]]` still finds it by its text.

---

Next: [Files, links and tags](<05 Files, links and tags.md>)
