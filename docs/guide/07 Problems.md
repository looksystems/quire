# Problems

View › Show Problems (⇧⌘M) — or the ⚠ count in the sidebar's status bar — lists what's wrong in the open folder, grouped by kind.

![The Problems list beside a note: broken links with Link to and Create fixes, links to missing headings, and computation problems](images/problems.png)
 Click a problem to open the note (a broken link is highlighted); click its fix button to fix it. The list checks again whenever files change, and only appears in the status bar when there's something to see.

## What it finds

**Everywhere:**

| Problem | Fix |
| --- | --- |
| **A link that leads nowhere** — a note, image or file that doesn't exist | **Link to “…”** when exactly one note has that name or title; **Create “….md”** for a note that isn't written yet |
| **A link with the wrong path** — a Markdown link Quire only follows because it finds the note by name; GitHub and other apps won't | **Link to “…”**, fixing the path |
| **A link to a heading that isn't there** — `[x](note.md#setup)`, `[[Note#Setup]]`, or within a note `[[#Setup]]` and `[x](#setup)`, when there's no such heading | **Link to #…** when one heading is clearly the one meant |
| **A note nothing links to** (only with Settings › Editing › List notes nothing links to in Problems; index, log and README files are left out) | — |

**In OKF bundles:**

| Problem | Fix |
| --- | --- |
| **No type** | **Set Type to “…”** when the folder's other concepts agree on one |
| **Stale** — `stale_after` has passed | **Mark Verified**: adds your verification and moves `stale_after` on by the same interval as before (90 days if there's nothing to go by) |
| **A source never cited** — a `sources` entry no `[^id]` refers to | — (opens the line) |
| **A citation without a source** — `[^id]` with neither a source nor a footnote | — |
| **An index.md that doesn't list everything** in its folder | **Update index.md…**, after showing the changes |
| **A computation that doesn't add up** — no runtime or no query; a parameter used but not declared, or declared but unused; an executor, attester or computation file that doesn't exist | — |
| **A folder without an index.md** (only with Settings › Editing › List bundle folders without an index.md in Problems) | **Create index.md…** |

The index groups also have **Update All…**, which updates every index file in the bundle after one preview.

## Notes on fixes

- Every fix can be undone with ⌘Z.
- A note with unsaved changes isn't changed — save it first.
- Notes open with unsaved edits are checked as they are on screen, a moment after you stop typing.
- **Search for `has:problems`** to list every note with something to fix (and `no:problems` for the rest), combined with any other filter — `type:Metric has:problems`.
- Stale concepts are fixed one at a time on purpose: marking something verified says you've checked it.

---

Next: [Sharing and exporting](<08 Sharing and exporting.md>)
