# Edge cases

## Hostile HTML (must be neutralised)

<script>document.body.innerHTML = 'PWNED'</script>

<img src="x" onerror="document.body.style.background='red'">

<a href="javascript:alert(1)">javascript: link (should do nothing)</a>

[markdown javascript link](javascript:alert(1))

<iframe src="https://example.com"></iframe>

<style>body { display: none !important; }</style>

<form><input name="password" placeholder="forms are stripped"></form>

<div onclick="alert(1)" style="color: rebeccapurple">Inline style kept, handler removed</div>

## Duplicate headings

## Duplicate headings

Links to both: [first](#duplicate-headings) and [second](#duplicate-headings-1).

## Heading with `code`, **bold** & special chars: café / naïve ✓

[Link to that heading](#heading-with-code-bold--special-chars-café--naïve-)

## Internationalisation

日本語のテキストは正しく折り返されるべきです。これは長い文です。これは長い文です。

中文：渲染测试。한국어: 렌더링 테스트.

مرحبا بالعالم — right-to-left text in a paragraph.

Emoji: 🚀 🧪 👩🏽‍💻 🇬🇧 — and combining: é (e + ◌́).

## Long unbroken string

Supercalifragilisticexpialidocious_pneumonoultramicroscopicsilicovolcanoconiosis_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa

https://example.com/a/very/long/url/that/goes/on/and/on/and/on/forever/and/ever/without/any/spaces/at/all/index.html?query=string&more=params

## Empty and odd constructs

#

Empty heading above. Below, an empty list item and an empty blockquote:

-

>

***

Mixed list markers:
* star
+ plus
- dash

Line with trailing backslash at end of paragraph\

HTML entity: &copy; &amp; &lt;not a tag&gt; &#x1F600;

Not a callout (no marker on first line):

> Regular quote
> [!note] marker on second line

## Relative links

- [Sibling file](01-basics.md)
- [Parent-relative from folder](./notes/Embedded%20Note.md)
- [Missing file](does-not-exist.md)
- [Non-markdown file opens externally](code-only/script.py)
- [Mail link](mailto:test@example.com)
