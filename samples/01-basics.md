# Basics

Setext Heading Level 1
======================

Setext Heading Level 2
----------------------

Paragraph with **bold**, *italic*, ***both***, ~~strikethrough~~, `inline code`, ==highlight==, and a [link](https://example.com "with title").
Autolinked URL: https://github.com/obsidianmd/pele and <mailto:someone@example.com>.
Hard line break with two spaces  
and with a backslash\
done. Escapes: \*not italic\*, \# not a heading, 1\. not a list.

## Lists

- Unordered item
  - Nested item with `code`
    - Third level
      - Fourth level
- Item with a paragraph

  Second paragraph inside the same item.

- Item with code:

  ```js
  console.log('nested fence')
  ```

1. Ordered
2. List
   1. Nested ordered
   2. Second
10. Jumps to ten

7. Starts at seven
8. Eight

### Task list

- [x] Write the renderer
- [ ] Test it thoroughly
  - [x] Nested done
  - [ ] Nested todo
- [ ] A task with **formatting** and a [link](#tables)

## Tables

| Left | Center | Right | Notes |
| :--- | :----: | ----: | ----- |
| a | b | 1.00 | plain |
| `code` | **bold** | 22.50 | with \| escaped pipe |
| [link](https://example.com) | ==mark== | 333.25 | $x^2$ inline math |
| long cell content that should wrap or scroll nicely in the table without breaking the layout entirely | | 4 | empty middle |

Wide table (should scroll horizontally, not overflow the page):

| c1 | c2 | c3 | c4 | c5 | c6 | c7 | c8 | c9 | c10 | c11 | c12 | c13 | c14 | c15 | c16 |
|----|----|----|----|----|----|----|----|----|-----|-----|-----|-----|-----|-----|-----|
| value-01 | value-02 | value-03 | value-04 | value-05 | value-06 | value-07 | value-08 | value-09 | value-10 | value-11 | value-12 | value-13 | value-14 | value-15 | value-16 |

## Blockquotes

> A blockquote with **formatting**.
>
> > Nested quote
> > > Triple nested
>
> - list in quote
> - second

## Images

Local PNG (relative path): ![Logo](assets/logo.png)

Local SVG with title: ![Shapes](./assets/shapes.svg "Three shapes")

Remote image:

![Remote placeholder](https://placehold.co/600x120/png?text=remote+image)

Missing image: ![this file does not exist](assets/missing.png)

## Footnotes

Here is a footnote reference[^1], another one[^long], and an inline one^[Inline footnotes work too.].

[^1]: The first footnote.
[^long]: A longer footnote with **formatting** and multiple sentences. It even has `code`.

## HTML

<details>
<summary>Click to expand raw HTML details</summary>

Hidden content with *markdown* inside.

</details>

Press <kbd>⌘</kbd> + <kbd>Shift</kbd> + <kbd>P</kbd>. H<sub>2</sub>O and E = mc<sup>2</sup>.

<p align="center">Centered paragraph via HTML attribute</p>

---

Definition-ish text and a horizontal rule above. The end.
