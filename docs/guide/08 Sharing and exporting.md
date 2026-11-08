# Sharing and exporting

## Print and PDF

- **File › Print… (⌘P)** prints just the note — always in light colours, with code wrapped and collapsed sections opened.
- **File › Export as PDF…** writes a paginated PDF directly.

## HTML

**File › Export as HTML…** writes a single self-contained file: styles, fonts and local images are inlined, and diagrams become SVG, so it opens anywhere.

## Copying

- **Edit › Copy Note as Rich Text (⌥⇧⌘C)** pastes into Mail, Pages, Docs and the like with its formatting (math as TeX, diagrams as images).
- **Edit › Copy Note as Markdown** copies the note's source.
- **The Copy button** in a note's toolbar offers these, Copy Path and the two context copies below, for that pane's note.

## Copying notes as context for an AI chat

To ask an AI assistant about your notes, give it the notes. Quire copies them as one document, ready to paste:

- **Edit › Copy Note and Linked Notes as Context:** the note you're reading, plus every note it links to.
- **Edit › Copy Note and Related Notes as Context:** the same, plus every note that links to it.
- **Edit › Copy Bundle as Context:** every note in the OKF bundle (or the open folder), its `index.md` first.
- **Right-click a note or folder** in the sidebar for the same, for that note or folder.

What's copied looks like this:

```
Here are 2 notes from the OKF bundle “kb”: “Churn Rate” and the note it links to. …

<documents>
<document index="1">
<source>metrics/churn-rate.md</source>
<document_content>
…the note, front matter and all…
</document_content>
</document>
…
</documents>
```

Each note carries its path, from the bundle's top, so the assistant can follow `/`-links between them. The message afterwards gives a rough size in tokens, and mentions any note copied as last saved because it has unsaved changes. Anything over about 100,000 tokens — more than many chats take at once — asks before copying.

---

Next: [Settings](<09 Settings.md>)
