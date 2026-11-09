<script lang="ts">
  import { onMount } from 'svelte'
  import { listen } from '@tauri-apps/api/event'
  import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
  import {
    appVersion,
    applyAppearance,
    checkForUpdates,
    defaultAppStatus,
    getAppearance,
    getLinkPreviewsAuto,
    makeDefaultApp,
    setAppearance,
    setLinkPreviewsAuto,
    userName,
    type Appearance,
    type DefaultAppStatus,
  } from '../api'
  import { DEFAULTS, FONT_STACKS, PAGE_WIDTHS, settings, type DocFont, type LinkPreviewMode, type PageWidth } from '../settings.svelte'

  const s = $derived(settings.current)
  let appearance = $state<Appearance>(window.__QUIRE_INIT__?.appearance ?? 'system')
  let linkPreviews = $state(false)
  let defaultApp = $state<DefaultAppStatus | null>(null)
  let version = $state('')
  let account = $state('')
  let defaultError = $state<string | null>(null)

  // Answers to "Open the whole bundle or repository?", per folder.
  const choices = $derived(Object.entries(s.rootChoices).sort((a, b) => a[0].localeCompare(b[0])))
  function forget(path: string | null) {
    void settings.set('rootChoices', path === null ? {} : Object.fromEntries(choices.filter(([k]) => k !== path)))
  }
  /** A folder's name (the whole path is its tooltip). */
  const short = (p: string) => p.split('/').filter(Boolean).at(-1) ?? p

  async function makeDefault() {
    defaultError = null
    try {
      await makeDefaultApp()
    } catch (e) {
      defaultError = String(e)
    }
    defaultApp = await defaultAppStatus()
  }

  onMount(() => {
    void settings.init()
    void getAppearance().then((a) => (appearance = a))
    void getLinkPreviewsAuto().then((v) => (linkPreviews = v))
    void defaultAppStatus().then((d) => (defaultApp = d))
    void appVersion().then((v) => (version = v))
    void userName().then((v) => (account = v))
    const win = getCurrentWebviewWindow()
    const un = [
      listen<Appearance>('appearance-changed', (e) => {
        appearance = e.payload
        applyAppearance(e.payload)
      }),
      listen<boolean>('link-previews-changed', (e) => (linkPreviews = e.payload)),
      // ⌘W and friends arrive as menu commands like in document windows.
      win.listen<string>('menu', (e) => {
        if (e.payload === 'close' || e.payload === 'close_window') void win.close()
      }),
    ]
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && void win.close()
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('keydown', esc)
      un.forEach((p) => p.then((f) => f()))
    }
  })

  const fonts: { id: DocFont; label: string }[] = [
    { id: 'sans', label: 'Sans' },
    { id: 'serif', label: 'Serif' },
    { id: 'mono', label: 'Mono' },
  ]
  const appearances: { id: Appearance; label: string }[] = [
    { id: 'system', label: 'System' },
    { id: 'light', label: 'Light' },
    { id: 'dark', label: 'Dark' },
  ]
  const typographyKeys = ['font', 'fontSize', 'lineHeight', 'pageWidth', 'width'] as const
  const typographyChanged = $derived(typographyKeys.some((k) => s[k] !== DEFAULTS[k]))
</script>

<div class="settings">
  <section>
    <h2>Appearance</h2>
    <div class="row">
      <span class="label">Theme</span>
      <div class="segmented" role="radiogroup" aria-label="Theme">
        {#each appearances as a (a.id)}
          <button role="radio" aria-checked={appearance === a.id} class:on={appearance === a.id} onclick={() => setAppearance(a.id)}>{a.label}</button>
        {/each}
      </div>
    </div>
  </section>

  <section>
    <div class="section-head">
      <h2>Reading</h2>
      {#if typographyChanged}
        <button class="link-btn" onclick={() => settings.reset([...typographyKeys])}>Reset</button>
      {/if}
    </div>
    <div class="row">
      <span class="label">Font</span>
      <div class="segmented" role="radiogroup" aria-label="Font">
        {#each fonts as f (f.id)}
          <button
            role="radio"
            aria-checked={s.font === f.id}
            class:on={s.font === f.id}
            style:font-family={FONT_STACKS[f.id]}
            onclick={() => settings.set('font', f.id)}>{f.label}</button
          >
        {/each}
      </div>
    </div>
    <label class="row">
      <span class="label">Text size</span>
      <input type="range" min="12" max="24" step="1" value={s.fontSize} oninput={(e) => settings.set('fontSize', +e.currentTarget.value)} />
      <span class="value">{s.fontSize}px</span>
    </label>
    <label class="row">
      <span class="label">Line spacing</span>
      <input type="range" min="1.3" max="2" step="0.05" value={s.lineHeight} oninput={(e) => settings.set('lineHeight', +e.currentTarget.value)} />
      <span class="value">{s.lineHeight.toFixed(2)}</span>
    </label>
    <div class="row">
      <span class="label">Page width</span>
      <div class="segmented" role="radiogroup" aria-label="Page width">
        {#each [['narrow', 'Narrow'], ['medium', 'Medium'], ['wide', 'Wide'], ['full', 'Full'], ['custom', 'Custom']] as [id, text] (id)}
          <button
            role="radio"
            aria-checked={s.pageWidth === id}
            class:on={s.pageWidth === id}
            title={id in PAGE_WIDTHS ? `${PAGE_WIDTHS[id as 'narrow']}px` : id === 'full' ? 'As wide as the pane' : ''}
            onclick={() => settings.set('pageWidth', id as PageWidth)}>{text}</button
          >
        {/each}
      </div>
    </div>
    {#if s.pageWidth === 'custom'}
      <label class="row">
        <span class="label"></span>
        <input type="range" min="480" max="1600" step="20" value={s.width} oninput={(e) => settings.set('width', +e.currentTarget.value)} />
        <span class="value">{s.width}px</span>
      </label>
    {/if}
    <div class="sample" style:font-family={FONT_STACKS[s.font]} style:font-size="{s.fontSize}px" style:line-height={s.lineHeight}>
      <strong>The quick brown fox</strong> jumps over the lazy dog. A quire is a gathering of folded sheets, stitched together along the fold to make a section of
      a book.
    </div>
    <p class="hint">
      How wide the text gets in notes and the editor: {s.pageWidth === 'full'
        ? 'as wide as the pane'
        : `up to ${s.pageWidth === 'custom' ? s.width : PAGE_WIDTHS[s.pageWidth]}px (scaled with zoom)`}. Also View ▸ Page Width; ⌥⌘W toggles Full.
    </p>
    <label class="check"
      ><input type="checkbox" checked={s.noteTitles} onchange={(e) => settings.set('noteTitles', e.currentTarget.checked)} /> Show notes by their title</label
    >
    <p class="hint">
      Uses the <code>title</code> in a note's front matter (OKF, Jekyll, Hugo…) in the sidebar, tabs, Quick Open and the graph, instead of its file name.
    </p>
  </section>

  <section>
    <h2>Code</h2>
    <label class="check"
      ><input type="checkbox" checked={s.codeWrap} onchange={(e) => settings.set('codeWrap', e.currentTarget.checked)} /> Wrap long lines</label
    >
    <label class="check"
      ><input type="checkbox" checked={s.codeLineNumbers} onchange={(e) => settings.set('codeLineNumbers', e.currentTarget.checked)} /> Show line numbers</label
    >
    <p class="hint">Each code block also has its own Wrap button.</p>
  </section>

  <section>
    <h2>Editing</h2>
    <label class="check"
      ><input type="checkbox" checked={s.autoSave} onchange={(e) => settings.set('autoSave', e.currentTarget.checked)} /> Save changes automatically</label
    >
    <p class="hint">When off, save with File ▸ Save (⌘S); Quire asks before closing a note with unsaved changes.</p>
    <div class="row">
      <span class="label wide">Update links on rename</span>
      <div class="segmented" role="radiogroup" aria-label="Update links on rename">
        {#each [['ask', 'Ask'], ['always', 'Always'], ['never', 'Never']] as [id, text] (id)}
          <button
            role="radio"
            aria-checked={s.updateLinks === id}
            class:on={s.updateLinks === id}
            onclick={() => settings.set('updateLinks', id as 'ask' | 'always' | 'never')}>{text}</button
          >
        {/each}
      </div>
    </div>
    <div class="row">
      <span class="label wide">Insert links as</span>
      <div class="segmented" role="radiogroup" aria-label="Insert links as">
        {#each [['auto', 'Automatic'], ['wikilink', '[[Wikilinks]]'], ['markdown', '[Markdown](…)']] as [id, text] (id)}
          <button
            role="radio"
            aria-checked={s.linkStyle === id}
            class:on={s.linkStyle === id}
            onclick={() => settings.set('linkStyle', id as 'auto' | 'wikilink' | 'markdown')}>{text}</button
          >
        {/each}
      </div>
    </div>
    <p class="hint">
      For link completion after <code>[[</code> and notes dragged into the editor. Automatic uses Markdown links from the bundle's top (<code
        >[Title](/path.md)</code
      >) in Open Knowledge Format bundles, which have no wikilinks, and wikilinks elsewhere.
    </p>
    <label class="row">
      <span class="label wide">Your OKF name</span>
      <input
        class="text-input"
        type="text"
        placeholder={account || 'your-name'}
        value={s.okfActor}
        spellcheck="false"
        autocomplete="off"
        onchange={(e) => settings.set('okfActor', e.currentTarget.value)}
      />
    </label>
    <p class="hint">Recorded as <code>human:{s.okfActor || account || 'your-name'}</code> when you create a concept or mark one verified.</p>
    <label class="check"
      ><input type="checkbox" checked={s.problemsMissingIndex} onchange={(e) => settings.set('problemsMissingIndex', e.currentTarget.checked)} /> List bundle folders
      without an index.md in Problems</label
    >
    <p class="hint">OKF bundles can have an index.md in any folder; turn this on if yours should have one in every folder.</p>
    <label class="check"
      ><input type="checkbox" checked={s.problemsOrphans} onchange={(e) => settings.set('problemsOrphans', e.currentTarget.checked)} /> List notes nothing links to
      in Problems</label
    >
    <p class="hint">
      When you rename or move a note or folder, links to it in other notes (and relative links inside it) can be changed to match. Quire always asks before
      changing more than one file.
    </p>
  </section>

  <section>
    <h2>Links</h2>
    <div class="row">
      <span class="label wide">Link previews</span>
      <div class="segmented" role="radiogroup" aria-label="Link previews">
        {#each [['hover', 'On hover'], ['quicklook', 'Quick Look'], ['off', 'Off']] as [id, text] (id)}
          <button
            role="radio"
            aria-checked={s.linkPreview === id}
            class:on={s.linkPreview === id}
            onclick={() => settings.set('linkPreview', id as LinkPreviewMode)}>{text}</button
          >
        {/each}
      </div>
    </div>
    <p class="hint">
      On hover shows a small preview of notes and footnotes. Quick Look opens a large preview when you press Space over a link (or on a link selected with Tab),
      like Finder. Space works in both modes; right-click a link for Quick Look too.
    </p>
    <label class="check">
      <input type="checkbox" checked={linkPreviews} onchange={(e) => setLinkPreviewsAuto(e.currentTarget.checked)} />
      Load website previews automatically
    </label>
    <p class="hint">Website previews fetch each linked page when a note opens. When off, click “Show preview”.</p>
  </section>

  <section>
    <h2>Default app</h2>
    {#if defaultApp?.isDefault}
      <p class="status ok">✓ Quire opens Markdown files when you double-click them in Finder.</p>
    {:else}
      <div class="row">
        <span class="status">Markdown files currently open in <strong>{defaultApp?.current ?? 'another app'}</strong>.</span>
        <span class="grow"></span>
        <button class="btn" onclick={makeDefault}>Make Quire the Default</button>
      </div>
      {#if defaultError}<p class="hint error">{defaultError}</p>{/if}
    {/if}
  </section>

  <section>
    <h2>Updates</h2>
    <div class="row">
      <label class="check"
        ><input type="checkbox" checked={s.autoUpdate} onchange={(e) => settings.set('autoUpdate', e.currentTarget.checked)} /> Check for updates automatically</label
      >
      <span class="grow"></span>
      <button class="btn" onclick={() => checkForUpdates()}>Check Now</button>
    </div>
    <p class="hint">Quire {version}. Updates are signed and come from the project’s GitHub releases.</p>
  </section>

  <section>
    <h2>Windows</h2>
    <label class="check"
      ><input type="checkbox" checked={s.statusBar} onchange={(e) => settings.set('statusBar', e.currentTarget.checked)} /> Show status bar (words, reading time,
      progress)</label
    >
    <label class="check"
      ><input type="checkbox" checked={s.restoreSession} onchange={(e) => settings.set('restoreSession', e.currentTarget.checked)} /> Reopen windows, tabs and panes
      on launch</label
    >
    <div class="row">
      <span class="label wide">Open the whole bundle or repository</span>
      <div class="segmented" role="radiogroup" aria-label="Open the whole bundle or repository">
        {#each [['ask', 'Offer'], ['always', 'Always'], ['never', 'Never']] as [id, text] (id)}
          <button
            role="radio"
            aria-checked={s.openEnclosing === id}
            class:on={s.openEnclosing === id}
            onclick={() => settings.set('openEnclosing', id as 'ask' | 'always' | 'never')}>{text}</button
          >
        {/each}
      </div>
    </div>
    <p class="hint">
      When a note or folder you open is inside an OKF bundle, an Obsidian vault or a git repository, Quire can open that instead, so the sidebar, links and
      search cover all of it. Inside an OKF bundle, links, the bundle’s log and its index.md files work across it either way.
    </p>
    {#if choices.length}
      <div class="choices" aria-label="Remembered folders">
        <div class="choices-head"><span>Remembered folders</span><button class="link" onclick={() => forget(null)}>Forget All</button></div>
        {#each choices as [from, to] (from)}
          <div class="choice">
            <span class="choice-text" title={from === to ? from : `${from} → ${to}`}>
              {#if from === to}<strong>{short(from)}</strong> opens as it is{:else}<strong>{short(from)}</strong> opens <strong>{short(to)}</strong>{/if}
            </span>
            <button class="link" onclick={() => forget(from)}>Forget</button>
          </div>
        {/each}
      </div>
    {/if}
    <div class="row">
      <span class="label wide">Closing the last pane</span>
      <div class="segmented" role="radiogroup" aria-label="Closing the last pane">
        <button
          role="radio"
          aria-checked={s.closeLastPane === 'blank'}
          class:on={s.closeLastPane === 'blank'}
          onclick={() => settings.set('closeLastPane', 'blank')}>Keep folder open</button
        >
        <button
          role="radio"
          aria-checked={s.closeLastPane === 'welcome'}
          class:on={s.closeLastPane === 'welcome'}
          onclick={() => settings.set('closeLastPane', 'welcome')}>Show start screen</button
        >
      </div>
    </div>
    <p class="hint">
      Keep folder open leaves an empty pane with the sidebar; Show start screen returns the window to the welcome screen, like a new window. ⌘W on an empty
      window closes it.
    </p>
  </section>
</div>

<style>
  :global(body:has(.settings)) {
    background: var(--sidebar-bg);
  }
  .settings {
    height: 100vh;
    overflow-y: auto;
    padding: 22px 28px 28px;
    box-sizing: border-box;
  }
  section {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 12px 16px 14px;
    margin-bottom: 14px;
  }
  h2 {
    margin: 0 0 10px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--fg-faint);
  }
  .section-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 32px;
  }
  .label {
    width: 96px;
    flex: none;
    color: var(--fg-muted);
  }
  .row input[type='range'] {
    flex: 1;
    accent-color: var(--accent);
  }
  .value {
    width: 48px;
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: var(--fg-muted);
  }
  .check {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 28px;
  }
  .check input {
    accent-color: var(--accent);
    margin: 0;
  }
  .sample {
    margin: 10px 0 4px;
    padding: 12px 14px;
    border-radius: 8px;
    background: var(--sidebar-bg);
    color: var(--fg);
  }
  .hint {
    margin: 6px 0 0;
    font-size: 12px;
    color: var(--fg-faint);
  }
  .segmented {
    min-width: 240px;
  }
  .status {
    margin: 4px 0;
  }
  .status.ok {
    color: var(--fg-muted);
  }
  .grow {
    flex: 1;
  }
  .choices {
    margin-top: 10px;
    border: 1px solid var(--border);
    border-radius: 8px;
    font-size: 12.5px;
  }
  .choices-head,
  .choice {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 5px 10px;
  }
  .choices-head {
    border-bottom: 1px solid var(--border);
    color: var(--fg-muted);
    font-weight: 600;
  }
  .choices-head span,
  .choice-text {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .choice-text {
    color: var(--fg-muted);
  }
  .choice-text strong {
    color: var(--fg);
    font-weight: 500;
  }
  .link {
    border: 0;
    background: none;
    padding: 0;
    color: var(--accent);
    font: inherit;
    cursor: pointer;
  }
  .hint.error {
    color: #cf222e;
  }
  .label.wide {
    width: 150px;
  }
  .text-input {
    flex: 1;
    max-width: 260px;
    padding: 4px 8px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    color: var(--fg);
    font: inherit;
  }
</style>
