# Open Knowledge Format

[Open Knowledge Format](https://github.com/GoogleCloudPlatform/open-knowledge-format) (OKF) describes a folder of Markdown **concepts** — metrics, tables, playbooks, anything — each with YAML front matter saying what it is, who wrote and checked it, and when it goes stale. People and AI agents can both read it. Quire reads OKF bundles properly and helps you keep them in good shape.

There's a small sample bundle in `samples/okf/` to try things on.

## Bundles

A bundle is a folder of concepts. Its top is the nearest folder whose `index.md` declares `okf_version` — or, when nothing declares it, the top of the run of folders that each have an `index.md`. Links starting with `/` lead from there, so a bundle works even inside a bigger folder. Opening a note inside a bundle offers to open the whole bundle ([Getting started](<01 Getting started.md>)).

## Concepts

A note with a `type` is a concept, and opens with a **card**:

- its **type**, **status** (draft, stable — the default — or deprecated) and **trust**;
- its **title**, **description** and `resource` (for example the table it describes);
- who wrote and verified it, and when;
- a banner for drafts, deprecated and stale concepts.

![The card for a metric: its type and trust, title, description, resource, who verified and wrote it, how long it stays fresh, and its sources](images/concept-card.png)

The rest of the front matter is in a collapsed **Properties** box below it. Every pill on the card is a search — click **Metric** to see every metric, or **Stale** to see what's out of date (⌘-, ⇧- and ⌥-click combine them, as in [search](<03 Finding your way.md>)).

### Trust and freshness

| Trust | When |
| --- | --- |
| Unverified | nobody has verified it |
| Machine-confirmed | verified only by processes or agents |
| Human-reviewed | verified by a person (`human:…`) |

A concept is **stale** once `stale_after` has passed, and **fresh** while it hasn't.

### Sources and citations

A footnote whose label is one of the concept's `sources[].id` — `[^pricing-policy]` — shows that source when you hover or open it.

### index.md and log.md

`index.md` files read as a list of titles with descriptions; `log.md` reads as a timeline with dates like "3 days ago".

## Filters

Find in Files lists **Types**, **Status** (Stable, Draft, Deprecated, No status, Stale, Fresh) and **Trust** beside the tags. In the search box:

| Filter | Finds |
| --- | --- |
| `type:Metric`, `type:"BigQuery Table"` | concepts of that type |
| `status:draft`, `status:none` | by status (`none`: concepts that don't say, which count as stable) |
| `trust:human-reviewed`, `trust:unverified` | by trust |
| `is:stale`, `is:fresh`, `is:concept` | stale, fresh, or any concept |
| `is:verified`, `is:unverified` | verified at all, or not |
| `by:maya` | written or verified by maya, or with a source by her |
| `has:resource`, `no:description` | concepts with, or without, a field |

Combine them like any search: `type:Metric -status:deprecated`, `is:stale OR trust:unverified`.

## Writing concepts

File › Concept:

- **New Concept…** asks for the type, title, description and tags, then creates `title-in-lowercase.md` as a draft, written by you, ready to edit.
- **Mark Verified** records that you've checked the concept: `{ by: human:you, at: now }` in `verified`.
- **Mark Stable / Draft / Deprecated** sets its status.
- **Add Log Entry** adds a bullet under today's date in the bundle's `log.md`, linking the note, with the cursor ready for you to type.
- **Update index.md Files…** gives every folder in the bundle an `index.md` listing its concepts by type, with descriptions — keeping front matter, introductions and descriptions you wrote. You see every change, file by file, before anything is written.

These change only the lines involved, so keys Quire doesn't know about and your formatting survive, and ⌘Z undoes them. Your name is Settings › Editing › Your OKF name (it defaults to your Mac account name).

## Attested Computations

An **Attested Computation** is a concept holding a sanctioned way to compute a value — a SQL query, say — with typed parameters, how to run it (the `executor`, and the `receipt` fields a run must return) and code that checks a run (the `attester`). An AI agent asked for a number should run the sanctioned query rather than write its own, and the receipt proves it did.

Quire shows a panel under a computation's card:

![The panel for a BigQuery computation: the month parameter filled in, the executor and attester, and a receipt that checks out](images/computation.png)


- **Runtime** (BigQuery, dbt, …) and a box for each **parameter** (dates as `YYYY-MM-DD`). **Copy with Values** copies the query with your values filled in (`@month` becomes `DATE '2026-03-01'`), ready to paste into a console. Parameters can be written `@name` (BigQuery), `:name` (most SQL drivers) or `{{ name }}` / `{{ var('name') }}` (dbt and other templates).
- **Run with** and **Checked by**: links to the executor and attester, and the fields a run returns.
- **Check a receipt:** paste the JSON receipt a run returned, and optionally the value you were shown. Quire checks the receipt has every field, that the SQL that ran is this computation (ignoring comments, spacing and keyword case) and that the value matches the receipt's result — then says **The receipt checks out** or **Don't trust this result**, with the reasons. With the parameters filled in above, it also accepts SQL that ran with those values written in, and compares any `parameters` the receipt reports with yours.

Values are written the way the runtime's database expects: `DATE '2026-03-01'` for BigQuery, Postgres, Snowflake, DuckDB, MySQL and the like, a plain `'2026-03-01'` for SQLite, SQL Server and template runtimes such as dbt; `1`/`0` for booleans where there's no `TRUE`.

Quire never runs the query itself.

## Keeping a bundle healthy

The [Problems](<07 Problems.md>) list (⇧⌘M) finds concepts without a type, stale concepts, sources never cited, citations without a source, index files that don't list everything, and computations that don't add up — with a fix where there's an obvious one.

## For AI chats

Edit › Copy Bundle as Context copies the whole bundle as one document to paste into an AI chat ([Sharing and exporting](<08 Sharing and exporting.md>)).

---

Next: [Problems](<07 Problems.md>)
