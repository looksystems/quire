# Reading

## What renders

Quire renders CommonMark and GitHub-flavoured Markdown, and the extras people actually use:

- **Code** with syntax highlighting (the same grammars as VS Code), each block with **Copy** and **Wrap** buttons. Line numbers and wrapping by default are in Settings › Code.
- **Math** with KaTeX: `$inline$` and `$$display$$`.
- **Diagrams:** ` ```mermaid ` fences become diagrams — flowcharts, sequence, class, state, ER, Gantt, C4 architecture and more — that follow light and dark mode, with readable errors when the syntax is wrong. `samples/04 Diagrams.md` and `samples/08 C4.md` show them.
- **Footnotes, task lists, tables, `==highlights==`.**
- **Obsidian syntax:** `[[wikilinks]]` (with `|aliases` and `#headings`), `![[embeds]]` of notes, sections and images (with sizes), callouts (`> [!note]`, foldable and nested, plus GitHub's `> [!WARNING]` alerts) and `#tags`.
- **Front matter** as a Properties box: nested values as small cards, dates readable, links as links.

HTML in notes is cleaned before it's shown: scripts, frames, styles and `javascript:` links are removed.

## Links

- **Click** a link to open it in the same pane, **⌘-click** for a new tab, **⌥-click** to open it beside the current note.
- **Right-click** a link for Open, Open in New Tab / New Window, Open to the Right / Below, Quick Look, Reveal in Finder and Copy Path. Web links offer Open in Browser and Copy Link Address.
- Links to other kinds of files open them in their default app; web links open in your browser (http, https, mailto and tel only).
- Links to headings (`[[Note#Heading]]`, `note.md#heading`) scroll there, in this tab or a new one.
- Hover a heading for a button that copies a link to it.

## Previews

Settings › Links › Link previews:

- **Off** (the default).
- **On hover:** pointing at a link to a note or footnote shows a small preview.
- **Quick Look:** point at a link (or Tab to it) and press **Space** for a large preview, like Finder. Enter opens it (⌘↩ in a new tab, ⌥↩ to the right); Space or Esc closes. Images open in the image viewer, other files in macOS Quick Look, web pages as a preview card.

The same goes for notes in the sidebar: files, Find in Files results and Problems preview on hover, or open in Quick Look with Space.

Right-click any link for Quick Look, whatever the setting.

## Embeds and link cards

A bare link on a line of its own becomes something you can see, as in Slack or Discord:

- **Images, video and audio files** play in place.
- **YouTube, Vimeo, Loom, Spotify, SoundCloud and CodePen** links become players; **X, Instagram and TikTok** links become posts. Nothing from those sites loads until you click play.
- **Any other web page** becomes a preview card (title, description, image). Cards load when you click them, or automatically with View › Load Link Previews Automatically — off by default, because it contacts every linked site.

Links inside a sentence stay ordinary links.

## Images and diagrams

Click an image, or a diagram's **Expand** button, to view it full-window. Zoom with ⌘-scroll, pinch, + and −, or a double-click; drag to pan. Diagrams can be copied as SVG, PNG or their source.

## Backlinks

Every note ends with **Linked from**: the notes that link to it, each with the line that links. Click one to open that note at the link. The status bar shows how many there are.

## The status bar

Under each note: word count, reading time, how many notes link here, when the file was last changed, and how far you've read. Turn it off in Settings › Windows.

## Page width and text

- View › Page Width: **Narrow** (640px), **Medium** (780px), **Wide** (1040px), **Full** (as wide as the pane) or Custom (Settings › Reading). ⌥⌘W toggles Full and back.
- ⌘= and ⌘− zoom; ⌘0 returns to actual size.
- Settings › Reading has the font (sans, serif or mono), text size and line spacing.

## Find in a note

⌘F, or the magnifier in the pane's toolbar. ⌘G and ⇧⌘G go to the next and previous match.

## Live reload

When a note changes on disk — another app saves it, a `git pull` — Quire shows the new version. View › Reload (⌘R) reloads by hand.

## Quick Look in Finder

Quire adds a Quick Look previewer: select a `.md` file in Finder and press Space to see it rendered, with highlighting, math and diagrams. If another app also provides one, choose in System Settings › General › Login Items & Extensions › Quick Look.

---

Next: [Finding your way](<03 Finding your way.md>)
