# Quire

A fast macOS Markdown viewer and editor, with first-class support for [Open Knowledge Format](https://github.com/GoogleCloudPlatform/open-knowledge-format) (OKF) bundles. Built with Tauri 2 + Svelte 5.

**New to Quire?** Read the [user guide](docs/guide/README.md) — or open `docs/guide` in Quire.

## Features

- **Reading:** CommonMark and GFM, highlighted code, KaTeX math, Mermaid diagrams (C4 included), Obsidian callouts and embeds, video and web embeds, an image and diagram viewer, light and dark. → [Reading](<docs/guide/02 Reading.md>)
- **Finding your way:** a sidebar that hides what isn't Markdown, Quick Open, Find in Files with filters (`type:Metric is:stale #finance`), backlinks, tags, the outline and a graph. → [Finding your way](<docs/guide/03 Finding your way.md>)
- **Writing:** an editor with link, tag and front-matter completion, pasted images, Auto-save, and links kept working when notes, folders or headings are renamed. → [Writing and editing](<docs/guide/04 Writing and editing.md>), [Files, links and tags](<docs/guide/05 Files, links and tags.md>)
- **Open Knowledge Format:** concept cards, trust and freshness, filters, writing concepts, the log and index files, and Attested Computations with receipt checking. → [Open Knowledge Format](<docs/guide/06 Open Knowledge Format.md>)
- **Problems:** broken links, missing headings, stale concepts, uncited sources, out-of-date indexes, with fixes. → [Problems](<docs/guide/07 Problems.md>)
- **Sharing:** print, PDF, self-contained HTML, rich text, and notes copied as context for an AI chat. → [Sharing and exporting](<docs/guide/08 Sharing and exporting.md>)
- **A Mac app:** native tabs and menus, split panes, windows that come back on relaunch, Finder and Quick Look integration, opening the bundle, vault or repository around a note, signed updates. → [Getting started](<docs/guide/01 Getting started.md>)
- **Safe by default:** HTML is sanitised (DOMPurify) under a strict Content-Security-Policy, and Quire never runs code from your notes.

## Development

```sh
pnpm install                                 # also installs the pre-commit hook
pnpm tauri dev                               # run the app
pnpm tauri dev -- -- "$PWD/samples"          # …opening a folder
pnpm verify                                  # everything below, as CI runs it (~2 min)
pnpm format                                  # Prettier (TypeScript, Svelte, CSS)
pnpm lint                                    # ESLint
pnpm check                                   # types and unused code
pnpm test                                    # unit tests (vitest); pnpm coverage for a report
pnpm rust                                    # cargo fmt, clippy, cargo test
pnpm test:e2e                                # end-to-end scenarios, Chromium and WebKit
pnpm build:test                              # "Quire Dev", for trying things in the real app
pnpm tauri build                             # release .app + .dmg
```

Before each commit a hook ([lefthook](lefthook.yml)) checks formatting and lint on the staged files; CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs `pnpm verify`'s checks on every push.

**[How Quire is built](docs/architecture.md)** maps the code: the window and its parts, the seams between the interface and Rust (and what keeps them honest), the deep modules, and how to add a command, a menu item or a change to files.

- `pnpm dev` serves the interface in a normal browser, with a stand-in for the Rust side (`src/dev/tauri-mock.ts`, files through `src/dev/devfs.ts`): open `http://localhost:5173/?folder=/abs/path&file=/abs/path/file.md`; `window.__mock` simulates menu commands and native events.
- End-to-end scenarios are in `e2e/features/` (see `e2e/README.md`); `samples/` holds documents that exercise every feature, and `samples/okf/` a small OKF bundle.
- The Quick Look extension lives in `src-tauri/quicklook` (Swift, plus a standalone build of the renderer from `quicklook.html`), built by `pnpm build:quicklook` before bundling.

## Releasing

1. Bump `version` in `src-tauri/tauri.conf.json`.
2. `scripts/release.sh` builds a signed, updater-ready release into `release/<version>/` (app archive + signature, `.dmg`, and `latest.json` for the updater). `scripts/release.sh --publish` also creates the GitHub release.
3. Updates are signed with the key at `~/.tauri/quire.key` (public key in `tauri.conf.json` › `plugins.updater`). Keep the private key safe and backed up: without it, existing installs can't verify future updates.
4. The app checks `https://github.com/looksystems/quire/releases/latest/download/latest.json`, so release assets must be publicly downloadable: make the repository (or a separate releases repository) public before relying on updates.
5. For distribution outside your own Macs, set a Developer ID in `bundle.macOS.signingIdentity` and the `APPLE_*` notarisation variables; builds are ad-hoc signed by default.

