# Finding your way

## The sidebar

⌘\ shows or hides it. Its tabs:

- **Files** (⇧⌘E): the folder's notes. Folders with no Markdown in them, and anything `.gitignore` excludes, are left out (View › Show Hidden Files, ⇧⌘., shows hidden ones). Type in **Filter** to narrow it down. Notes appear by their front-matter `title` when they have one (Settings › Reading › Show notes by their title).
- **Search** (⇧⌘F): Find in Files, below.
- **Outline** (⇧⌘L): the note's headings. Click one to jump there; the current one is highlighted as you scroll.

Along the bottom, the **status bar** shows how many notes there are, a ⚠ count when there are [problems](<07 Problems.md>), and buttons for Settings and light/dark.

## Quick Open

⌘O, then a few letters of a note's name or title, and Enter. ⌘↩ opens it in a new tab, ⌥↩ beside the current note.

## Find in Files

⇧⌘F searches every note in the folder. Turn on **Aa** (match case), **ab** (whole word) or **.\*** (regular expression) beside the box. Results are grouped by note; click one to open the note with that match highlighted (⌘-click for a new tab, ⌥-click beside the current note).

While the search box is empty, the panel lists what you can filter by:

- **Tags**, with how many notes carry each. Click one to see those notes; right-click to rename it everywhere ([Files, links and tags](<05 Files, links and tags.md>)).
- In OKF bundles, **Types**, **Status** and **Trust** too ([Open Knowledge Format](<06 Open Knowledge Format.md>)).

### Combining filters

Click a chip to show just that. To combine:

| Click | Does |
| --- | --- |
| ⌘-click | adds it: notes must match this **and** the rest |
| ⇧-click | offers it as an alternative: this **or** the other |
| ⌥-click | excludes it |
| modifier-click again | takes it out |

![Find in Files filtering type:Metric -status:deprecated: the Metric chip outlined, Deprecated struck through, and two matching notes](images/search-filters.png)

Applied chips are outlined, excluded ones struck through. The same works on a `#tag` in a note and on the pills of a concept's card.

You can also type filters in the box: terms side by side must all match, `OR` (or `|`) joins alternatives, `-` excludes — `#finance -#draft`, `type:Metric OR type:Playbook #finance`.

## Tabs, panes and history

- **Panes:** ⌘D splits right, ⌥⌘D splits down, or use the buttons in a pane's toolbar. ⌥-click a link or a note in the sidebar to open it beside the current note, or drag a note from the sidebar onto a pane's edge. Each pane has its own note, history, scroll position and find bar; drag the dividers to resize. ⌥⌘[ and ⌥⌘] move between panes.
- **Closing:** ⌘W (or a pane's ×) closes the focused pane. On the last pane it closes the note — the folder stays open, or the window returns to the start screen (Settings › Windows › Closing the last pane). ⇧⌘W closes the window.
- **History:** ⌘[ and ⌘] go back and forward, per pane.
- **Tabs:** ⇧⌘[ and ⇧⌘] switch tabs; ⇧⌘\ shows them all.

## The graph

View › Graph View (⌥⌘G), or the graph button in a pane's toolbar, draws notes and the links between them — and optionally tags.

- Show the **whole folder**, or a **local graph** around the current note, 1 to 3 links deep.
- Hide unlinked notes, and filter by name (Enter opens the first match).
- Hover a note to highlight its neighbours; click to select it; double-click to open it (⌘ for a new tab, ⌥ beside the graph). Space previews it in Quick Look.
- Drag notes around, scroll or pinch to zoom, drag the background to pan, double-click the background to fit.
- In OKF bundles, concepts are coloured by type (click a type in the legend to hide it), deprecated and stale ones are faded, and index and log files can be hidden.

## The Command Palette

⇧⌘P lists every command with its shortcut, plus settings you can flip from the keyboard. Type to narrow it down.

---

Next: [Writing and editing](<04 Writing and editing.md>)
