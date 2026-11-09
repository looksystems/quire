# Getting started

## Opening notes and folders

Quire works with Markdown files (`.md`, `.markdown` and the other usual extensions) and folders of them.

- **A folder:** File › Open Folder… (⌥⌘O). The sidebar lists its notes, and links, search and backlinks cover all of them.
- **A single note:** File › Open File… (⇧⌘O), double-click it in Finder (once Quire is your Markdown app), or use Open With › Quire. Quire still loads the note's folder in the background, so its links and search work; the sidebar starts hidden — ⌘\ shows it.
- **Drag and drop:** drop a file or folder on the start screen, on a window, or on Quire in the Dock (which opens it in an empty window if there is one, else as a tab). Several at once open in tabs.
- **From the Terminal:** `open -a Quire notes/` or `open -a Quire README.md`.
- **Recent:** File › Open Recent, or the list on the start screen. Every window shares it; remove an entry with its ×, or clear the list.

When you open a folder, Quire shows its `README.md` or `index.md` if it has one.

## The start screen

A new window shows the start screen: **Open File…**, **Open Folder…**, a **Settings** button, your recent files and folders, and a one-time offer to make Quire your default app for Markdown (also in Settings › Default app).

## Opening something inside a bigger folder

Often the note you open is part of something larger: an OKF bundle, an Obsidian vault or a git repository. When Quire notices, it opens what you asked for straight away and shows a small banner in the corner, for example:

> **metrics** is inside the OKF bundle **kb**.  
> **Open “kb”** · **Always** · **Never** · ×

![A note from a bundle's metrics folder, with the banner in the corner offering to open the whole bundle](images/bundle-banner.png)

- **Open “kb”** switches the window to the larger folder, keeping your note open.
- **Always** opens the larger folder from now on, without asking.
- **Never** stops offering.
- **×** (not now) keeps the folder you opened, and doesn't ask again in this window.

When it finds several (a bundle inside a repository, say), the banner offers each, nearest first. Quire recognises:

| Kind | How it's found |
| --- | --- |
| OKF bundle | the nearest folder whose `index.md` declares `okf_version`, or the top of a run of folders that each have an `index.md` |
| Obsidian vault | a folder containing `.obsidian/` |
| Git repository | a folder containing `.git` |

Your answer is remembered for that folder, and once you've opened a bundle or repository, anything inside it opens it directly. Settings › Windows › Open the whole bundle or repository chooses Offer, Always or Never, and lists the remembered folders so you can forget them one by one or all at once.

**Inside an OKF bundle, the bundle works even if you keep the smaller folder.** The sidebar, Quick Open, Find in Files, filters, the graph and Problems stay on the folder you opened, but links (including `/`-links from the bundle's top), backlinks, Add Log Entry and index files work across the whole bundle.

## Tabs, windows and getting back to where you were

- ⌘T opens a new tab, ⌘N a new window. Tabs are native macOS tabs: drag them out, or use Window › Move Tab to New Window and Merge All Windows.
- Quire reopens your windows, tabs, panes, notes and scroll positions when you relaunch (Settings › Windows › Reopen windows, tabs and panes on launch).
- Coming back to a note in the same window picks up where you left off.

## Light and dark

View › Appearance chooses System, Light or Dark; ⇧⌘D toggles. The sun/moon button in the sidebar's status bar cycles through them too. Everything follows: title bars, tabs, notes, code and diagrams.

## Updates

Quire checks for updates once a day (Settings › Updates), or on demand with Quire › Check for Updates…. If it can't, it says why — no connection, or no published releases to look at.

## Help

Help › Quire User Guide opens this guide in Quire.

---

Next: [Reading](<02 Reading.md>)
