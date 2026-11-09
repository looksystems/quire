# How Quire is built

Quire is a [Tauri 2](https://tauri.app) app: a Svelte 5 interface in the system web view (WKWebView), and a Rust side for windows, menus, the file system and other apps. This page is a map for working on it: where things live, the seams between them, and how to add to them.

## The shape of it

```
Rust (src-tauri/src)                     Svelte (src)
───────────────────                      ────────────
menu bar ──── command id ──────────────▶ QuireWindow.command()       src/lib/app/window.svelte.ts
windows, Finder, `open` ─ open-path ───▶ QuireWindow (one per window)
file watcher ─ fs:file-changed ────────▶   ├─ workspace   folder, files, notes, search
                                           ├─ panes       layout; each Pane ─ PaneDocument
#[tauri::command]s ◀── call() ───────────  ├─ files, tags, okf, problems, share, roots, opener
                  (src/lib/ipc.ts)         ├─ edits       every change to your files, ⌘Z
                                           └─ session, ui, toasts
```

App.svelte creates a `QuireWindow` and draws it. Everything a window does lives in `src/lib/app/`, one class per job, reaching the others through the window (`this.w.panes`…). Components get the window from context (`useWindow()`) or as props.

## The seams

Each is declared once and checked by the type system or a test, so changing one side and forgetting the other fails loudly.

| Seam | Declared in | Kept honest by |
| --- | --- | --- |
| App ↔ Rust commands | `src/lib/ipc.ts`: every command, its argument names and types, its result | `call()` is typed; `ipc.test.ts` compares names and parameters with the Rust `#[tauri::command]`s; the browser stand-in must handle every one |
| Rust errors | `src-tauri/src/error.rs`: one `Error`, crossing as its (people-worded) message | a test pins the wire format |
| Menu bar ↔ commands | `src/lib/commands.ts`: label, group, shortcut, who runs it | `Handlers` must cover every window command; `commands.test.ts` checks ids and shortcuts against `menu.rs` |
| Changing files | `src/lib/edits.ts` (`FileEdits`) | unit tests on a pretend file system |
| Where things are kept | `src/lib/local.ts` explains it: settings in Rust, the window's conveniences in the browser, "not now" in the session | — |

## Deep modules

Small interfaces over a lot of behaviour, and most of them pure, so they're tested without the app:

- **Markdown:** `src/lib/markdown/` (render pipeline, callouts, wikilinks, embeds, highlighting).
- **Links:** `links.ts` (where a clicked link leads), `linking.ts` (writing one), `relink.ts` (keeping links working after a move), `headings.ts`.
- **Notes:** `notes.svelte.ts` (links, backlinks, tags, front matter, filters), `query.ts` (search syntax), `okf.ts`, `frontmatter.ts`, `bundle.ts`.
- **Checks and output:** `problems.ts`, `computation.ts`, `context.ts`, `export.ts`, `diff.ts`.
- **A pane's note:** `pane-document.svelte.ts` — loading, editing, saving, Auto-save, changes from elsewhere, leaving with unsaved edits.
- **Rust:** one module per concern (`windows`, `fs`, `fileops`, `watch`, `notes`, `search`, `menu`, `session`, `unsaved`, `settings`, `preview`, `print`, `updates`, `external`); `lib.rs` only wires them up.

## Adding things

- **A Rust command:** write the `#[tauri::command]` (returning `crate::error::Result`), register it in `lib.rs`, declare it in `src/lib/ipc.ts`, add a friendly function in `api.ts`, and a handler in `src/dev/tauri-mock.ts` (or `devfs.ts` for file system work). The type checker and `ipc.test.ts` tell you what's missing.
- **A menu command:** add it to `menu.rs` and to `COMMANDS` in `src/lib/commands.ts`; give it a handler in `QuireWindow` (or mark it `native`). It's in the command palette automatically.
- **Something that changes notes:** go through `w.edits` (`rewrite`, `apply`, `editLines`, `record`): unsaved notes are respected, open panes update and ⌘Z works.
- **A window feature:** a class in `src/lib/app/`, created by `QuireWindow`.

## Testing

`pnpm verify` runs all of these but the last, in order, as CI does.

| | Runs | Covers |
| --- | --- | --- |
| `pnpm format:check` | Prettier | formatting (`pnpm format` fixes it) |
| `pnpm lint` | ESLint, with typescript-eslint and eslint-plugin-svelte | likely mistakes; the few deliberate exceptions say why where they're made |
| `pnpm check` | svelte-check, `tsc` for the dev server and the end-to-end steps | types, unused code |
| `pnpm test` | vitest (`src/lib/__tests__`) | the pure modules and the contracts (`pnpm coverage` for a report) |
| `pnpm rust` | `cargo fmt --check`, clippy (warnings fail), `cargo test` | roots, notes, errors, file operations |
| `pnpm test:e2e` | Gherkin scenarios (`e2e/features`) in Chromium and WebKit, against the real interface and a stand-in for Rust that works on real temporary files | behaviour, as people use it |
| `pnpm build:test` | builds "Quire Dev" (its own app id) | checking by hand in the real app without touching your own Quire |

Formatting: Prettier (`.prettierrc.json`) and `cargo fmt` (`src-tauri/rustfmt.toml`), both set to long lines as the code is written. A pre-commit hook (`lefthook.yml`, installed by `pnpm install`) checks formatting and lint on staged files; `git commit --no-verify` skips it once. Rust coverage: `cargo install cargo-llvm-cov`, then `pnpm coverage:rust`.

CI (`.github/workflows/ci.yml`) runs the interface checks and both browsers on Linux, and the Rust checks on macOS.
