# Files, links and tags

Quire can create, rename, move and delete notes and folders — and it keeps the links between your notes working as you do.

## New notes and folders

- File › New Note (⌥⌘N), or the new-note button above the file list, makes "Untitled.md" in the current note's folder, opens it for editing and lets you type its name in the sidebar.
- Right-click a folder (or empty space in the file list) for **New Note** and **New Folder**.

## Rename, move and trash

Right-click a note or folder for **Rename…**, **Move To…** and **Move to Trash**; the File menu has the same for the note you're reading.

- **Rename:** type the new name in the sidebar. Leaving off `.md` is fine; Quire adds it.
- **Move:** drag a note or folder onto a folder in the sidebar (hover over a closed folder to open it; drop on empty space for the top level), or use Move To… to pick a folder.
- **Trash:** Move to Trash puts it in the macOS Trash, so you can get it back from there too.

Open notes follow when they're moved or renamed; trashed notes close.

### Links keep working

When a note or folder is renamed or moved, Quire updates:

- **links to it** from other notes, and
- **relative links inside it** (or inside a moved folder) to notes and images outside it.

Wikilinks keep their heading and alias, and stay as plain names while the name is still unique. Markdown links stay relative.

**It asks first** whenever more than one file would change, saying how many files and links. For a move or rename that affects links, you choose **Rename and Update Links** or **Rename Only**. Settings › Editing › Update links on rename can make that Always or Never. Notes with unsaved changes are left alone (and Quire tells you).

Move to Trash asks first when the folder isn't empty (counting hidden files, not just what the sidebar shows), when other notes link to it, or when it has unsaved changes.

## Undo and redo

**Edit › Undo (⌘Z)** — when you're not typing in the editor or a text field — undoes the last change to your files: a rename, move or Move to Trash (including the links it updated), a tag rename, a fix from the Problems list, Mark Verified, a log entry or an index update. The message that appears after each has an **Undo** button too. **Edit › Redo (⇧⌘Z)** does it again, until you make another change. Neither touches a file that has changed since (in another app, say); the message says so.

## Tags

Tags are inline `#tags` (nested ones like `#area/work` too) and front-matter `tags:`.

- **Click** a tag in a note, or a chip in the Search tab's tag list, to list every note carrying it. Typing `#tag` in the search box does the same.
- **Rename a tag everywhere:** right-click it in the tag list, or use **Rename…** above a tag's results. Quire changes inline tags, nested tags (`#tag/child`) and front-matter lists — never code, URLs or link targets. Renaming onto an existing tag merges the two. It asks first when more than one note changes, and ⌘Z undoes it.

## Show Overview

Right-click a folder › **Show Overview** opens its `index.md`, or, when it has none, a generated overview listing what's in it.

---

Next: [Open Knowledge Format](<06 Open Knowledge Format.md>)
