/** Step definitions: the sentences the .feature files are written in. */
import fs from 'node:fs'
import { Given, When, Then, expect } from './world'
import type { LinkPreviewMode, Settings } from '../../src/lib/settings.svelte'

/** A search-panel chip by its label ("Metric", "#finance"); its count follows the label. */
const chip = (world: { page: import('@playwright/test').Page }, label: string) =>
  world.page.locator('.tag-chip', { hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\d+$`) }).first()

const MODIFIER: Record<string, Record<string, boolean>> = {
  '⌘': { metaKey: true },
  '⇧': { shiftKey: true },
  '⌥': { altKey: true },
}

// ---------- vault and notes ----------

Given('the {string} vault', async ({ world }, name: string) => {
  world.useVault(name)
})

Given('I open {string}', async ({ world }, rel: string) => {
  await world.open(rel)
})

Given('I open {string} from Finder', async ({ world }, rel: string) => {
  await world.open(rel, { fromFinder: true })
})

Given('the vault is a git repository', async ({ world }) => {
  world.mkdir('.git')
})

Given('the folder around the vault is a git repository', async ({ world }) => {
  world.mkdir('../.git')
})

Then('Quire offers {string}', async ({ world }, text: string) => {
  await expect(world.page.locator('.root-offer')).toContainText(text)
})

Then('nothing is offered', async ({ world }) => {
  await world.settle()
  await expect(world.page.locator('.root-offer')).toHaveCount(0)
})

When('I click {string} in the offer', async ({ world }, label: string) => {
  await world.page.locator('.root-offer').getByRole('button', { name: label, exact: true }).click()
  await world.settle(600)
})

Then('the open folder is {string}', async ({ world }, rel: string) => {
  const want = world.abs(rel)
  await expect.poll(() => world.app((w) => w.workspace.opened)).toBe(want)
})

When('I choose {string}', async ({ world }, label: string) => {
  await world.menu(label)
})

Then('I see the note {string}', async ({ world }, title: string) => {
  await expect(world.page.locator('.crumbs .last')).toHaveText(title)
})

Then('the page shows {string}', async ({ world }, text: string) => {
  await expect(world.page.locator('.doc-area:not(.hidden) .markdown-body')).toContainText(text)
})

Then('the message says {string}', async ({ world }, text: string) => {
  await expect(world.page.locator('.toast')).toContainText(text)
})

// ---------- files on disk ----------

Then('{string} contains {string}', async ({ world }, rel: string, text: string) => {
  await expect.poll(() => (world.exists(rel) ? world.read(rel) : '')).toContain(text)
})

Then('{string} does not contain {string}', async ({ world }, rel: string, text: string) => {
  await world.settle()
  expect(world.read(rel)).not.toContain(text)
})

Then('{string} contains:', async ({ world }, rel: string, text: string) => {
  await expect.poll(() => (world.exists(rel) ? world.read(rel) : '')).toContain(text.trim())
})

Then('{string} exists', async ({ world }, rel: string) => {
  await expect.poll(() => world.exists(rel)).toBe(true)
})

Then('{string} does not exist', async ({ world }, rel: string) => {
  await expect.poll(() => world.exists(rel)).toBe(false)
})

// ---------- questions (native dialogs, answered by the stand-in) ----------

Given('I will answer {string}', async ({ world }, answer: string) => {
  if (world.page.url() === 'about:blank') world.answers.push(answer)
  else await world.mock((m, a) => m.answers.push(a), answer)
})

Then('I was asked {string}', async ({ world }, title: string) => {
  await expect.poll(() => world.mock((m) => m.asked.at(-1)?.title ?? '')).toContain(title)
})

Then('the question said {string}', async ({ world }, text: string) => {
  await expect.poll(() => world.mock((m) => m.asked.at(-1)?.message ?? '')).toContain(text)
})

Then('I was not asked anything', async ({ world }) => {
  expect(await world.mock((m) => m.asked.length)).toBe(0)
})

// ---------- the editor ----------

When('I edit the note', async ({ world }) => {
  if (!(await world.page.locator('.doc-area:not(.hidden) .source-editor').count())) await world.menu('Edit Markdown')
  await expect(world.page.locator('.cm-content')).toBeVisible()
})

When('I go to the end of the note', async ({ world }) => {
  await world.editor((view) => {
    view.focus()
    view.dispatch({ selection: { anchor: view.state.doc.length } })
  })
})

When('I go to a new line at the end of the note', async ({ world }) => {
  await world.editor((view) => {
    view.focus()
    const end = view.state.doc.length
    view.dispatch({ changes: { from: end, insert: '\n' }, selection: { anchor: end + 1 } })
  })
})

When('I select {string} in the editor', async ({ world }, text: string) => {
  await world.editor((view, text) => {
    const at = view.state.doc.toString().indexOf(text)
    if (at < 0) throw new Error(`"${text}" isn't in the note`)
    view.focus()
    view.dispatch({ selection: { anchor: at, head: at + text.length } })
  }, text)
})

When('I replace {string} with {string} in the editor', async ({ world }, from: string, to: string) => {
  await world.editor(
    (view, [from, to]) => {
      const at = view.state.doc.toString().indexOf(from)
      if (at < 0) throw new Error(`"${from}" isn't in the note`)
      view.dispatch({ changes: { from: at, to: at + from.length, insert: to } })
    },
    [from, to],
  )
})

When('I type {string}', async ({ world }, text: string) => {
  await world.page.keyboard.type(text)
  await world.settle(250)
})

// "Mod" as the editor writes it (CodeMirror): ⌘ on a Mac, Ctrl elsewhere (CI runs on Linux).
When('I press {string}', async ({ world }, keys: string) => {
  await world.page.keyboard.press(keys.replace(/\bMod\b/, 'ControlOrMeta'))
  await world.settle(250)
})

Then('the current line is {string}', async ({ world }, text: string) => {
  await expect.poll(() => world.editor((view) => view.state.doc.lineAt(view.state.selection.main.head).text)).toBe(text)
})

Then('the note in the editor contains {string}', async ({ world }, text: string) => {
  await expect.poll(() => world.editor((view) => view.state.doc.toString())).toContain(text)
})

Then('the suggestions include {string}', async ({ world }, text: string) => {
  await expect(world.page.locator('.cm-tooltip-autocomplete li', { hasText: text }).first()).toBeVisible()
})

When('I pick the suggestion {string}', async ({ world }, text: string) => {
  await world.page.locator('.cm-tooltip-autocomplete li', { hasText: text }).first().click()
  await world.settle(250)
})

Then('the note shows as unsaved', async ({ world }) => {
  await expect(world.page.locator('.save-state.dirty')).toBeVisible()
})

Then('the note shows as saved', async ({ world }) => {
  await expect(world.page.locator('.save-state.dirty')).toHaveCount(0)
})

// ---------- files and folders ----------

When('I click {string} in the sidebar', async ({ world }, rel: string) => {
  await world.menu('Show Files')
  await world.page.locator(`.sidebar .tree-row[data-path="${world.abs(rel)}"]`).click()
  await world.settle(600)
})

When('I rename {string} to {string}', async ({ world }, rel: string, name: string) => {
  await world.app((w, [entry, name]) => w.files.rename(entry, name), [world.entry(rel), name] as const)
})

When('I move {string} into {string}', async ({ world }, rel: string, dir: string) => {
  await world.app((w, [entry, dir]) => w.files.move(entry, dir), [world.entry(rel), world.abs(dir)] as const)
})

When('I drag {string} onto the folder {string}', async ({ world }, rel: string, dir: string) => {
  const { page } = world
  await world.menu('Show Files')
  const from = page.locator(`.sidebar .tree-row[data-path="${world.abs(rel)}"]`)
  const to = page.locator(`.sidebar .tree-row[data-path="${world.abs(dir)}"]`)
  const a = (await from.boundingBox())!
  const b = (await to.boundingBox())!
  await page.mouse.move(a.x + 30, a.y + a.height / 2)
  await page.mouse.down()
  for (let i = 1; i <= 8; i++) await page.mouse.move(a.x + 30 + ((b.x - a.x) * i) / 8, a.y + a.height / 2 + ((b.y - a.y) * i) / 8)
  await expect(to).toHaveClass(/drop-target/)
  await page.mouse.up()
  await world.settle(600)
})

When('I move {string} to the Trash', async ({ world }, rel: string) => {
  await world.app((w, entry) => w.files.trash(entry), world.entry(rel))
})

When(/^I (undo|redo) the last change to my files$/, async ({ world }, dir: string) => {
  await world.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await world.menu(dir === 'undo' ? 'Undo' : 'Redo')
  await world.settle(400)
})

When('I rename the tag {string} to {string}', async ({ world }, from: string, to: string) => {
  await world.app((w, [from, to]) => w.tags.rename(from, to), [from, to] as const)
})

// ---------- search ----------

When('I search for {string}', async ({ world }, query: string) => {
  await world.menu('Find in Files')
  await world.page.locator('.search-box input').fill(query)
  await world.settle(500)
})

When('I open the search panel', async ({ world }) => {
  await world.menu('Find in Files')
})

When(/^I (⌘|⇧|⌥)?-?click the "([^"]+)" chip$/, async ({ world }, mod: string | undefined, label: string) => {
  await chip(world, label).dispatchEvent('click', mod ? MODIFIER[mod] : {})
  await world.settle(350)
})

Then('the search query is {string}', async ({ world }, query: string) => {
  await expect(world.page.locator('.search-box input')).toHaveValue(query)
})

Then(/^the search finds (\d+) notes?$/, async ({ world }, n: string) => {
  await expect(world.page.locator('.search-status')).toContainText(new RegExp(`^${n} note`))
})

Then('the results are {string}', async ({ world }, names: string) => {
  const want = names
    .split(',')
    .map((s) => s.trim())
    .sort()
  await expect.poll(async () => (await world.page.locator('.search-results .name').allTextContents()).map((s) => s.trim()).sort()).toEqual(want)
})

Then(/^the "([^"]+)" chip is (applied|excluded)$/, async ({ world }, label: string, state: string) => {
  await expect(chip(world, label)).toHaveClass(state === 'applied' ? /\bon\b/ : /\bneg\b/)
})

// ---------- OKF ----------

Then('the card shows {string}', async ({ world }, text: string) => {
  await expect(world.page.locator('.doc-area:not(.hidden) .okf-card')).toContainText(text)
})

Then('there is no card', async ({ world }) => {
  await expect(world.page.locator('.doc-area:not(.hidden) .okf-card')).toHaveCount(0)
})

When(/^I (⌘|⇧|⌥)?-?click the "([^"]+)" pill on the card$/, async ({ world }, mod: string | undefined, text: string) => {
  const pill = world.page.locator('.doc-area:not(.hidden) .okf-card [data-query]', { hasText: text }).first()
  await pill.dispatchEvent('click', mod ? MODIFIER[mod] : {})
  await world.settle(400)
})

When('I create a concept:', async ({ world }, table: { rowsHash(): Record<string, string> }) => {
  const fields = table.rowsHash()
  await world.menu('New Concept…')
  const form = world.page.locator('.nc')
  const inputs = form.locator('input')
  await inputs.nth(0).fill(fields.type ?? '')
  await inputs.nth(1).fill(fields.title ?? '')
  await inputs.nth(2).fill(fields.description ?? '')
  await inputs.nth(3).fill(fields.tags ?? '')
  await form.locator('button[type=submit]').click()
  await world.settle(800)
})

Then('the preview lists {string}', async ({ world }, label: string) => {
  await expect(world.page.locator('.cp .cp-file', { hasText: label }).first()).toBeVisible()
})

When('I apply the changes', async ({ world }) => {
  await world.page.locator('.cp .cp-actions .btn.primary').click()
  await world.settle(800)
})

// ---------- layout ----------

Then('the text column is {int}px wide', async ({ world }, px: number) => {
  // The column's max width is the setting plus 48px padding each side.
  await expect.poll(async () => Math.round((await world.page.locator('.doc-area:not(.hidden) .markdown-body').boundingBox())!.width)).toBe(px + 96)
})

Then('the text column fills the pane', async ({ world }) => {
  const pane = (await world.page.locator('.pane').first().boundingBox())!.width
  await expect.poll(async () => Math.round((await world.page.locator('.doc-area:not(.hidden) .markdown-body').boundingBox())!.width)).toBe(Math.round(pane))
})

// ---------- problems ----------

const problem = (world: { page: import('@playwright/test').Page }, text: string) => world.page.locator('.problem', { hasText: text }).first()

When('I open the problems list', async ({ world }) => {
  await world.menu('Show Problems')
  await expect(world.page.locator('.problems')).toBeVisible()
  await world.settle(600)
})

Then('the problems list shows {string}', async ({ world }, text: string) => {
  await expect(problem(world, text)).toBeVisible()
})

Then("the problems list doesn't show {string}", async ({ world }, text: string) => {
  await expect(world.page.locator('.problem', { hasText: text })).toHaveCount(0)
})

Then(/^the problems list counts (\d+)$/, async ({ world }, n: string) => {
  await expect(world.page.locator('.problems-count')).toHaveText(String(n))
})

Then(/^the status bar shows (\d+) problems?$/, async ({ world }, n: string) => {
  await expect(world.page.locator('.sidebar-problems')).toHaveText(String(n))
})

Then('the problems list says there are none', async ({ world }) => {
  await expect(world.page.locator('.problems-empty')).toBeVisible()
})

Then('the fix for {string} is {string}', async ({ world }, text: string, label: string) => {
  await expect(problem(world, text).locator('.problem-fix')).toHaveText(label)
})

Then('{string} has no fix', async ({ world }, text: string) => {
  await expect(problem(world, text).locator('.problem-fix')).toHaveCount(0)
})

When('I fix {string}', async ({ world }, text: string) => {
  await problem(world, text).locator('.problem-fix').click()
  await world.settle(800)
})

When('I click the problem {string}', async ({ world }, text: string) => {
  await problem(world, text).click()
  await world.settle(600)
})

Given('the setting {string} is on', async ({ world }, key: string) => {
  await world.setting(key as keyof Settings, true as never)
})

// ---------- windows and Settings ----------

Given('I start a new window', async ({ world }) => {
  // What a window keeps for itself (session storage) goes with it.
  await world.page.evaluate(() => sessionStorage.clear())
})

When('I open Settings', async ({ world }) => {
  await world.page.goto('/?view=settings')
  await expect(world.page.locator('h2', { hasText: 'Windows' })).toBeVisible()
})

Then('Settings remembers {string}', async ({ world }, text: string) => {
  await expect(world.page.locator('.choice', { hasText: text })).toBeVisible()
})

Then('Settings remembers no folders', async ({ world }) => {
  await expect(world.page.locator('.choices')).toHaveCount(0)
})

When('I forget {string} in Settings', async ({ world }, text: string) => {
  await world.page.locator('.choice', { hasText: text }).getByRole('button', { name: 'Forget' }).click()
})

When('I forget all folders in Settings', async ({ world }) => {
  await world.page.getByRole('button', { name: 'Forget All' }).click()
})

Then(/^the sidebar counts (\d+) notes?$/, async ({ world }, n: string) => {
  await expect(world.page.locator('.sidebar-count')).toHaveText(new RegExp(`^${n} note`))
})

Given('the vault is an Obsidian vault', async ({ world }) => {
  world.mkdir('.obsidian')
})

// ---------- copy as context ----------

Then('the clipboard contains {string}', async ({ world }, text: string) => {
  await expect.poll(() => world.clipboard()).toContain(text)
})

Then("the clipboard doesn't contain {string}", async ({ world }, text: string) => {
  expect(await world.clipboard()).not.toContain(text)
})

Then(/^the clipboard holds (\d+) documents?$/, async ({ world }, n: string) => {
  await expect.poll(async () => ((await world.clipboard()).match(/<document index=/g) ?? []).length).toBe(Number(n))
})

When('I copy the folder {string} as context', async ({ world }, rel: string) => {
  await world.app((w, folder) => w.share.copyContext({ folder }), world.abs(rel))
})

When('I choose {string} from the Copy button', async ({ world }, text: string) => {
  await world.page.locator('.pane.active .toolbar [aria-label="Copy note"]').click()
  await world.chooseFromMenu(text)
})

Then('the first document is {string}', async ({ world }, source: string) => {
  await expect.poll(async () => /<document index="1">\n<source>([^<]*)<\/source>/.exec(await world.clipboard())?.[1]).toBe(source)
})

// ---------- attested computations ----------

const panel = (world: { page: import('@playwright/test').Page }) => world.page.locator('.doc-area:not(.hidden) .comp')

Then('the computation panel shows {string}', async ({ world }, text: string) => {
  await expect(panel(world)).toContainText(text)
})

When('I set the parameter {string} to {string}', async ({ world }, name: string, value: string) => {
  await panel(world)
    .locator('.comp-param', { hasText: '@' + name })
    .locator('input')
    .fill(value)
})

Then("I can't copy the computation yet", async ({ world }) => {
  await expect(panel(world).locator('.comp-actions .btn')).toBeDisabled()
})

When('I copy the computation', async ({ world }) => {
  await panel(world).locator('.comp-actions .btn').click()
  await world.settle(200)
})

When('I check the receipt:', async ({ world }, receipt: string) => {
  await panel(world).locator('.comp-check summary').click()
  await panel(world).locator('.comp-check textarea').fill(receipt)
  await panel(world).locator('.comp-check-row .btn').click()
})

When('I check the receipt with the value {string}:', async ({ world }, value: string, receipt: string) => {
  await panel(world).locator('.comp-check summary').click()
  await panel(world).locator('.comp-check textarea').fill(receipt)
  await panel(world).locator('.comp-check-row input').fill(value)
  await panel(world).locator('.comp-check-row .btn').click()
})

Then('the verdict is {string}', async ({ world }, text: string) => {
  await expect(panel(world).locator('.comp-verdict-head')).toHaveText(text)
})

Then('the verdict says {string}', async ({ world }, text: string) => {
  await expect(panel(world).locator('.comp-verdict')).toContainText(text)
})

When('I click {string} in the computation panel', async ({ world }, text: string) => {
  await panel(world).getByRole('link', { name: text }).click()
  await world.settle(600)
})

Then("the properties don't show {string}", async ({ world }, text: string) => {
  await expect(world.page.locator('.doc-area:not(.hidden) .markdown-body')).not.toContainText(new RegExp(`^${text}$`, 'm'))
  const props = world.page.locator('.doc-area:not(.hidden) .properties')
  if (await props.count()) await expect(props).not.toContainText(text)
})

// ---------- links in the page ----------

Then('the link {string} works', async ({ world }, text: string) => {
  const link = world.page.locator('.doc-area:not(.hidden) .markdown-body a', { hasText: text }).first()
  await expect(link).toBeVisible()
  await expect(link).not.toHaveClass(/unresolved/)
})

Then('the link {string} leads nowhere', async ({ world }, text: string) => {
  await expect(world.page.locator('.doc-area:not(.hidden) .markdown-body a.unresolved', { hasText: text }).first()).toBeVisible()
})

Given('the vault has {string} with:', async ({ world }, rel: string, text: string) => {
  world.mkdir(rel.split('/').slice(0, -1).join('/') || '.')
  fs.writeFileSync(world.abs(rel), text + '\n')
})

// ---------- quick open ----------

const quickOpen = async (world: { page: import('@playwright/test').Page; menu(l: string): Promise<void> }) => {
  if (!(await world.page.locator('.palette[aria-label="Quick open"]').count())) await world.menu('Quick Open…')
  await expect(world.page.locator('.palette[aria-label="Quick open"]')).toBeVisible()
  return world.page.locator('.palette[aria-label="Quick open"] .palette-item .name')
}

Then('Quick Open lists {string}', async ({ world }, name: string) => {
  const names = await quickOpen(world)
  await expect(names.filter({ hasText: new RegExp(`^${name}$`) })).toHaveCount(1)
})

Then("Quick Open doesn't list {string}", async ({ world }, name: string) => {
  const names = await quickOpen(world)
  await expect(names.filter({ hasText: new RegExp(`^${name}$`) })).toHaveCount(0)
})

Given('copying as context checks first above {int} tokens', async ({ world }, n: number) => {
  await world.page.evaluate((n) => (window.__contextWarnTokens = n), n)
})

// ---------- previews from the sidebar ----------

Given('link previews are {string}', async ({ world }, mode: string) => {
  await world.setting('linkPreview', mode as LinkPreviewMode)
})

When('I hover {string} in the sidebar', async ({ world }, rel: string) => {
  await world.menu('Show Files')
  await world.page.locator(`.sidebar .tree-row[data-path="${world.abs(rel)}"]`).hover()
  await world.settle(800)
})

When('I move the pointer away', async ({ world }) => {
  await world.page.locator('.doc-area:not(.hidden) .markdown-body').hover()
  await world.settle(600)
})

Then('a preview shows {string}', async ({ world }, text: string) => {
  await expect(world.page.locator('.sidebar-preview')).toContainText(text)
})

Then('no preview shows', async ({ world }) => {
  await expect(world.page.locator('.hover-preview')).toHaveCount(0)
})

Then('Quick Look shows {string}', async ({ world }, title: string) => {
  await expect(world.page.locator('.quicklook .ql-title')).toHaveText(title)
})

Then("Quick Look isn't open", async ({ world }) => {
  await expect(world.page.locator('.quicklook')).toHaveCount(0)
})

// ---------- panes ----------

Then(/^there (?:is|are) (\d+) panes?$/, async ({ world }, n: string) => {
  await expect(world.page.locator('.pane')).toHaveCount(Number(n))
})

Then('pane {int} shows {string}', async ({ world }, n: number, title: string) => {
  await expect(
    world.page
      .locator('.pane')
      .nth(n - 1)
      .locator('.crumbs .last'),
  ).toHaveText(title)
})

// ---------- scrolling together ----------

Given('a long note {string} with {int} sections', async ({ world }, rel: string, n: number) => {
  const para = 'A paragraph long enough to wrap onto a second line in a narrow pane, so lines and pixels differ. '.repeat(3)
  const sections = Array.from(
    { length: n },
    (_, i) => `## Section ${i + 1}\n\n${para}\n\n${i % 5 === 0 ? '| a | b |\n| - | - |\n| 1 | 2 |\n| 3 | 4 |\n\n' : ''}`,
  )
  fs.writeFileSync(world.abs(rel), `---\ntitle: Long\n---\n# Long\n\n${sections.join('')}`)
})

const editorPane = (world: { page: import('@playwright/test').Page }) => world.page.locator('.pane:has(.doc-area:not(.hidden) .source-editor)')
const previewPane = (world: { page: import('@playwright/test').Page }) => world.page.locator('.pane:has(.doc-area:not(.hidden) .viewer)')

/** A heading by its text exactly ("Section 2" isn't "Section 20"). */
const headingIn = (pane: import('@playwright/test').Locator, text: string) =>
  pane.locator('h1, h2, h3, h4, h5, h6').filter({ hasText: new RegExp(`^\\s*${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`) })

/** How far `locator` is from the top of its scrolling view, in pixels. */
const fromTop = (locator: import('@playwright/test').Locator, scroller: string) =>
  locator.evaluate((el, sel) => el.getBoundingClientRect().top - el.closest(sel)!.getBoundingClientRect().top, scroller)

When('I scroll the editor to {string}', async ({ world }, text: string) => {
  // With the pointer over it, as when you scroll it yourself.
  await editorPane(world).locator('.cm-scroller').hover()
  await world.editor((view, text) => {
    const at = view.state.doc.toString().indexOf(text)
    const s = view.scrollDOM
    s.scrollTop = view.lineBlockAt(at).top + (view.documentTop - s.getBoundingClientRect().top + s.scrollTop)
  }, text)
  await world.settle(300)
})

When('I scroll the preview to {string}', async ({ world }, text: string) => {
  const pane = previewPane(world)
  await pane.locator('.viewer').hover()
  await headingIn(pane, text).evaluate((h) => {
    const v = h.closest('.viewer')!
    v.scrollTop += h.getBoundingClientRect().top - v.getBoundingClientRect().top
  })
  await world.settle(300)
})

Then('the preview shows {string} at the top', async ({ world }, text: string) => {
  const heading = headingIn(previewPane(world), text)
  await expect.poll(() => fromTop(heading, '.viewer').then(Math.abs)).toBeLessThan(30)
})

Then('the editor shows {string} at the top', async ({ world }, text: string) => {
  const line = editorPane(world)
    .locator('.cm-line')
    .filter({ hasText: new RegExp(`^${text}$`) })
  await expect.poll(() => fromTop(line, '.cm-scroller').then(Math.abs)).toBeLessThan(30)
})

When('I relaunch Quire', async ({ world }) => {
  // The session is saved a moment after each change; the restore param reads it back.
  await world.settle(1200)
  await world.page.goto('/?restore=1')
  await expect(world.page.locator('.doc-area:not(.hidden) .markdown-body').first()).toBeVisible()
  await world.settle()
})

// ---------- changes from other apps ----------

When('another app changes {string} to {string}', async ({ world }, rel: string, text: string) => {
  fs.writeFileSync(world.abs(rel), text.replaceAll('\\n', '\n'))
  await world.page.evaluate((p) => window.__mock!.fileChanged(p), world.abs(rel))
  await world.settle(600)
})

Then('the page warns {string}', async ({ world }, text: string) => {
  await expect(world.page.locator('.error-banner')).toContainText(text)
})
