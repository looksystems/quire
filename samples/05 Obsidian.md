---
aliases: [Obsidian syntax, OFM]
tags:
  - obsidian
  - syntax/callouts
rating: 4.5
published: true
author: "[[Embedded Note]]"
---

# Obsidian syntax

Tags inline: #obsidian #nested/tag #2026-review but not #123 or an issue like foo#bar.

## Callouts

> [!note]
> A plain note callout with **formatting** and a [[02 Code|wikilink]].

> [!tip] Custom title here
> Tips are teal.

> [!warning]- Collapsed by default (click me)
> Hidden until expanded. Contains a list:
> - one
> - two

> [!example]+ Expanded foldable
> Starts open, can be collapsed.

> [!danger] Nested callouts
> Outer content.
> > [!info] Inner callout
> > Inner content with `code`.

> [!question] Title only

> [!quote] Quote
> “Simplicity is prerequisite for reliability.” — Dijkstra

> [!success]
> Done!

> [!bug]
> Something broke.

> [!abstract] Summary
> TL;DR.

> [!failure]
> It failed.

> [!todo]
> - [ ] a task inside a callout

> [!custom-type] Unknown type falls back to note styling
> Still renders.

GitHub alert syntax:

> [!NOTE]
> Useful information that users should know.

> [!IMPORTANT]
> Key information users need to know.

> [!CAUTION]
> Advises about risks.

## Wikilinks

- Plain: [[01-basics]]
- With alias: [[03 Math|the maths page]]
- To a heading: [[01-basics#Tables]]
- Same-note heading: [[#Embeds]]
- Nested folder by name: [[Nested]]
- Path-qualified: [[notes/Embedded Note]]
- Unresolved: [[This note does not exist]]
- In a table:

| Link | Note |
| --- | --- |
| [[02 Code\|Code page]] | escaped pipe alias |

## Embeds

Embedded note:

![[Embedded Note]]

Embedded section only:

![[Embedded Note#Section B]]

Embedded image with width:

![[logo.png|96]]

Embedded SVG:

![[shapes.svg]]

Recursive embed (Nested embeds this file's sibling, depth-limited):

![[Nested]]

## Highlights

This is ==highlighted text== and this is ==**bold highlighted**==.
