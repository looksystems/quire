# Quire

A fast macOS Markdown viewer built with Tauri 2 + Svelte 5.

## Features

- **Rendering:** CommonMark + GFM (markdown-it), Shiki syntax highlighting (VS Code grammars, light/dark), KaTeX math, footnotes, task lists, front matter shown as properties.
- **Diagrams:** Mermaid code fences rendered by [pele](https://github.com/obsidianmd/pele) (Obsidian's renderer), themed to match light and dark mode, with zoom and readable syntax errors.
- **Obsidian syntax:** callouts (including foldable and nested ones, plus GitHub alerts), `[[wikilinks]]` with aliases and headings, `![[embeds]]` (notes, sections, images with sizes, media), `#tags`, `==highlights==`.
- **Navigation:** a folder sidebar that respects `.gitignore` and hides folders with no Markdown in them, a filter, an outline that tracks your scroll position, ⌘O quick open, ⌘F find, back/forward history.
- **Tabs and windows:** native macOS window tabs. ⌘T opens a new tab and ⌘N a new window; drag tabs out or use Window › Move Tab to New Window / Merge All Windows; ⌘-click a link or file to open it in a new tab.
- **Panes:** split any tab into side-by-side or stacked panes. Use ⌘D or the split-right button, ⌥⌘D or the split-down button, ⌥-click on a link or file, or "Open to the Right / Below" in a right-click menu. Each pane has its own document, history, scroll position and find bar. The sidebar, outline and menu commands follow the focused pane (⌥⌘[ / ⌥⌘] to switch). Drag the dividers to resize. ⌘W (or a pane's ×) closes the focused pane. On the last pane it closes the note instead: the pane goes blank with the folder still open, or the window returns to the start screen, depending on Settings › Closing the last pane. ⌘W on an empty window closes it.
- **Links:** click to open in the same pane, ⌘-click for a new tab, ⌥-click for a split. Right-click a link for Open, Open in New Tab, Open in New Window, Open to the Right, Open Below, Reveal in Finder and Copy Path. External links offer Open in Browser and Copy Link Address; other local files open in their default app. Heading anchors (`[[Note#Heading]]`) carry through to new tabs and windows. Web links are limited to http, https, mailto and tel.
- **Embeds:** a bare link on its own line becomes an embed, as in Discord or Slack. That covers images, video and audio files; YouTube, Vimeo, Loom, Spotify, SoundCloud and CodePen; and X, Instagram and TikTok posts. `![](https://youtube.com/…)` and `![](clip.mp4)` embed too, as in Obsidian. Nothing from a third party loads until you click play; posts then resize to fit, and videos take their real shape (portrait or landscape) from the provider's oEmbed data. YouTube and Vimeo refuse to play inside an app page, so they load through a small page served on `127.0.0.1`, which only wraps known player URLs. The link itself stays visible above every embed. Any other website link on its own line becomes a Discord/Slack-style preview card (title, description, image, site name). Cards load on click, or automatically with View › Load Link Previews Automatically (off by default, because fetching contacts each linked site). Pages are fetched by the app: http(s) only, no local or private addresses, first 1.5 MB, 8-second timeout, cached for the session. Links inside a sentence and titled links stay plain links. See `samples/07 Embeds.md`.
- **Editing:** View › Edit Markdown (⌥⌘U), or the `</>` button in a pane's toolbar (it shows an eye while editing, to switch back), turns that pane into a Markdown editor (CodeMirror, with syntax highlighting, fenced-code languages, list continuation, find & replace). Save with File › Save (⌘S); a dot next to the note's name, and in the window's close button, means unsaved changes. Switching back to the rendered view previews unsaved edits, and opening another note, closing the pane or window, or quitting asks Save / Don't Save / Cancel. Turn on Settings › Editing › Save changes automatically to save as you type instead. Any other pane showing the same note updates as you type, and only the changed blocks re-render, so split right (⌘D) for a live preview.
- **While editing:** typing `[[` suggests notes (`![[` also offers images; `[[Note#` lists that note's headings), and `#` followed by a letter suggests tags already used in the folder (⌃Space shows them all). ⌘B and ⌘I toggle bold and italic on the selection or the word at the cursor; ⌘K makes it a link (a selected URL becomes the target). Pasting an image (a screenshot, or a picture copied from another app) saves it next to the note as “Pasted image ….png” and inserts a link; dropping files from Finder onto the editor links them where you drop, copying files from outside the folder next to the note first. Drag a note from the sidebar into the middle of the editor to insert `[[Name]]` there (images get `![](…)`); near a pane's edge it still splits. When you save a note in which headings were renamed (`#` or underlined `===`/`---` headings), Quire offers to update `[[Note#Old heading]]` and `[x](Note.md#old-heading)` links in other notes, and `[[#Old heading]]` links in the note itself. It recognises a rename even when you added or removed headings nearby in the same save, and follows repeated headings: when the first of two “Intro” headings is renamed, links to `#intro-1` become `#intro`.
- **New, rename, move, delete:** File › New Note (⌥⌘N) or the new-note button above the file tree makes “Untitled.md” in the current note's folder, opens it for editing and lets you name it in the sidebar. Right-click a note or folder for New Note, New Folder, Rename…, Move To… and Move to Trash (or right-click empty space in the tree); File › Rename…, Move To… and Move to Trash act on the active note. Drag a note or folder onto a folder in the sidebar to move it there (hover a closed folder to open it; drop on empty space for the top level). Open panes follow moved notes; trashed notes close. Moving or renaming keeps links working: links to the note from other notes, and relative links inside it (or inside a moved folder) to notes and images outside. Wikilinks keep their heading and alias and stay names when the name is still unique; Markdown links stay relative. Whenever more than one file is affected — a folder, or links in other notes — Quire asks first, saying how many files and links; Move to Trash asks when the folder isn't empty (counting hidden files on disk, not just what the sidebar shows; Finder's .DS_Store aside), other notes link to it, or it has unsaved changes. Settings › Editing › Update links on rename: Ask (offers Update Links or Rename/Move Only), Always or Never; notes with unsaved changes are skipped. Edit › Undo (⌘Z) outside the editor and text fields undoes the last rename, move or Move to Trash — including the link updates it made — and the message after each has an Undo button.
- **Find in a note:** ⌘F or the magnifier in the pane toolbar.
- **Backlinks:** every note ends with a "Linked from" section listing the notes that link to it (wikilinks and Markdown links), with the linking line; click one to open that note at the link. The status bar shows the count.
- **Tags:** inline `#tags` (nested like `#area/work`) and front-matter `tags`. Click a tag in a note, or pick one from the tag list in the sidebar's Search tab (shown while the search box is empty), to list every note carrying it; typing `#tag` in the search box does the same.
- **Graph view:** View › Graph View (⌥⌘G) or the graph button in a pane's toolbar shows notes, the links between them, and (optionally) tags, as a force-directed graph. Show the whole folder or a local graph around the current note (1–3 links deep), hide unlinked notes, and filter by name (Enter opens the first match). Hover highlights a note's neighbours. Click selects a node (it stays highlighted and becomes the centre of the local graph; Esc clears); double-click opens it (⌘ new tab, ⌥ to the right, so the graph stays) or, for a tag, lists its notes; Space previews the hovered or selected note in Quick Look. Drag nodes, scroll or pinch to zoom, drag to pan, double-click empty space to fit. Works in a split next to a note.
- **Find in Files:** ⇧⌘F (or the sidebar's Search tab) searches every note in the folder, with match case, whole word and regex options. Results are grouped by file; clicking one opens the note and highlights that exact match (⌘-click for a new tab, ⌥-click for a split).
- **Link previews:** Settings › Link previews picks *Off* (the default), *On hover* (a small popover for notes and footnotes) or *Quick Look*. Quick Look works like Finder: point at a link (or Tab to it) and press Space for a large preview of the note, rendered in full. Enter opens it (⌘↩ new tab, ⌥↩ to the right), and Space or Esc closes. Images open in the image viewer, other files in macOS Quick Look, web links as a preview card. Right-click any link for Quick Look too. Hover a heading for a button that copies a Markdown link to it.
- **Quick Look in Finder:** Quire includes a Quick Look extension, so pressing Space on a `.md` file in Finder shows it rendered by Quire, with highlighting, math and diagrams. If another app (e.g. Obsidian) also provides a Markdown previewer, choose which one macOS uses in System Settings › General › Login Items & Extensions › Quick Look. The extension lives in `src-tauri/quicklook` (Swift, plus a standalone build of the renderer from `quicklook.html`), and is built by `pnpm build:quicklook` before bundling.
- **Image and diagram viewer:** click an image, or a diagram's Expand button, to open it full-window. Zoom with ⌘-scroll, pinch, +/− or double-click; drag to pan. Diagrams can be copied as SVG, PNG or source.
- **Status bar:** words, reading time, when the file was last edited, and how far you've read.
- **Code blocks:** Copy and Wrap buttons on every block; optional line numbers and wrap-by-default in Settings.
- **Tags:** the tag list (Find in Files with an empty search) shows every tag with its count. Right-click a tag, or use Rename… above a tag's results, to rename it in every note — inline `#tags`, nested ones (`#tag/child`) and front-matter `tags:` lists, but not code. Renaming onto an existing tag merges them; Quire asks first when more than one note changes, and ⌘Z undoes it.
- **Command palette:** ⇧⌘P lists every command with its shortcut, plus settings toggles.
- **Drag to split:** drag a file from the sidebar onto a pane: drop on an edge to open it beside or below, or in the middle to open it there.
- **Remembers where you were:** windows, native tab groups, panes, open notes and scroll positions come back after you quit and relaunch. Returning to a note in the same window resumes at the same place.
- **Settings** (⌘,): theme, reading font (sans, serif, mono), text size, line spacing, page width, code options, hover and website previews, status bar, and session restore. Changes apply to every window immediately.
- **Print and export:** File › Print… (⌘P) prints just the note, always in light colours, with code wrapped and collapsed sections opened. File › Export as PDF… writes a paginated PDF directly. File › Export as HTML… writes a single self-contained file (styles, fonts and local images inlined; diagrams as SVG). Edit › Copy Note as Rich Text (⌥⇧⌘C) pastes into Mail, Pages or Docs with formatting (math as TeX, diagrams as images), and Copy Note as Markdown copies the source.
- **Recent files and folders:** shared by all windows, shown on the welcome screen and under File › Open Recent. Remove single entries with the × on the welcome screen, or clear the whole list there or with File › Open Recent › Clear Menu.
- **Appearance:** System / Light / Dark from View › Appearance, the toolbar button, or ⇧⌘D to toggle. The choice is remembered and applies app-wide: title bars, native tabs, documents, code, diagrams.
- **Live reload:** the open document and the sidebar update when files change on disk.
- **Safety:** HTML is sanitised with DOMPurify, a strict Content-Security-Policy is applied, and `javascript:` links, scripts, iframes and `<style>` tags are stripped.
- **Default app:** the welcome screen offers (once) to make Quire the default app for Markdown files; it's also in Settings › Default app and the command palette.
- **Updates:** Quire › Check for Updates…, plus an automatic check once a day (Settings › Updates). Updates are signed archives on GitHub Releases (`looksystems/quire`); see *Releasing* below.
- **Finder integration:** opens `.md` files from Finder ("Open With"), from drag-and-drop, or from the command line. A single file opened this way starts with the sidebar hidden (its folder still loads, so links and search work); ⌘\ shows it.

## Development

```sh
pnpm install
pnpm tauri dev                               # run the app
pnpm tauri dev -- -- "$PWD/samples"          # …opening a folder
pnpm tauri build                             # release .app + .dmg
pnpm check                                   # type-check
```

`samples/` holds stress-test documents covering every feature and many edge cases.

`pnpm dev` on its own serves the UI in a normal browser with a mocked Tauri backend (`src/dev/tauri-mock.ts`, plus a dev-only file API in `vite.config.ts`). That's useful for UI work and automated browser testing: open `http://localhost:5173/?folder=/abs/path&file=/abs/path/file.md` and trigger menu commands with `__mock.menu('find')`.

## Layout

| Path | Purpose |
| --- | --- |
| `src-tauri/src/lib.rs` | Window/tab creation, Finder open events, app lifecycle |
| `src-tauri/src/menu.rs` | Native menu bar and native tab actions |
| `src-tauri/src/fs.rs` | Directory listing and file index (via the `ignore` crate) |
| `src-tauri/src/watch.rs` | Per-window file watching (via `notify`) |
| `src/lib/markdown/` | Render pipeline: markdown-it setup, callouts, wikilinks/tags, Shiki |
| `src/lib/components/` | Sidebar, tree, viewer (diagrams, embeds, find), quick open, welcome screen |
| `src/lib/workspace.svelte.ts` | Folder tree state and wikilink resolution |

## Releasing

1. Bump `version` in `src-tauri/tauri.conf.json`.
2. `scripts/release.sh` builds a signed, updater-ready release into `release/<version>/` (app archive + signature, `.dmg`, and `latest.json` for the updater). `scripts/release.sh --publish` also creates the GitHub release.
3. Updates are signed with the key at `~/.tauri/quire.key` (public key in `tauri.conf.json` › `plugins.updater`). Keep the private key safe and backed up: without it, existing installs can't verify future updates.
4. The app checks `https://github.com/looksystems/quire/releases/latest/download/latest.json`, so release assets must be publicly downloadable: make the repository (or a separate releases repository) public before relying on updates.
5. For distribution outside your own Macs, set a Developer ID in `bundle.macOS.signingIdentity` and the `APPLE_*` notarisation variables; builds are ad-hoc signed by default.

