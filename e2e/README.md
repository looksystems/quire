# End-to-end tests

Behaviour-driven scenarios (Gherkin) for Quire, run with
[Playwright](https://playwright.dev) and [playwright-bdd](https://vitalets.github.io/playwright-bdd/).

```sh
pnpm test:e2e                      # generate specs from the features and run them all
pnpm exec playwright test --project=chromium   # one engine only (faster while iterating)
pnpm exec playwright test -g "tag" # just the scenarios whose name matches
pnpm exec playwright show-trace test-results/<failed test>/trace.zip   # step through a failure
```

## How they run

Each scenario copies a test vault (`e2e/fixtures/basic`, or `samples/okf` as `okf`) into a
fresh temporary folder and opens the app against it, in Chromium and in WebKit (the
engine behind the app's WKWebView, so engine differences show up here rather than in the
real app). WebKit's clipboard can't be granted to tests, so scenarios tagged `@clipboard`
run in Chromium only. The app is the real
interface served by Vite (`vite.e2e.config.ts`, port 5175, started automatically) with the
browser stand-in for the Tauri backend (`src/dev/tauri-mock.ts`), which reads and writes
those real files, so scenarios check the files on disk.

Native dialogs are answered by the stand-in: `Given I will answer "Save"` queues answers,
and `Then I was asked "…"` checks the last question. Menu items are sent the way the
native menu sends them (see `MENU` in `e2e/steps/world.ts` for the names).

Not covered here, because they only exist in the native app: the menu bar itself, drags
from Finder, the real Trash, and window close/quit prompts. Check those by hand in a build.

## Writing scenarios

Features live in `e2e/features/*.feature`; the sentences they can use are defined in
`e2e/steps/steps.ts`. Some of the vocabulary:

- `Given the "basic" vault` · `Given I open "Guide.md"` · `When I choose "Save"`
- `When I edit the note` · `When I type "…"` · `When I press "Meta+b"` · `When I pick the suggestion "Deep"`
- `When I rename "Guide.md" to "Handbook"` · `When I drag "Other.md" onto the folder "sub"` · `When I undo the last change to my files`
- `When I ⇧-click the "Playbook" chip` · `Then the results are "A, B"` · `Then the search query is "…"`
- `Then "Index.md" contains "…"` · `Then I was asked "…"` · `Then the card shows "…"`
