<script lang="ts">
  import { onMount } from 'svelte'
  import { readText } from '../api'
  import { bindParameters, checkReceipt, runtimeName, usedParameters, type Check, type ComputationSpec } from '../computation'

  /** Under an Attested Computation's card: its parameters, how it's run and checked, and a receipt check. */
  interface Props {
    spec: ComputationSpec
    /** The `computation:` file, resolved (else the body's fence is the computation). */
    file: string
  }
  let { spec, file }: Props = $props()

  let fileCode = $state<string | null>(null)
  let fileError = $state<string | null>(null)
  onMount(() => {
    if (file)
      readText(file).then(
        (t) => (fileCode = t),
        (e) => (fileError = String(e)),
      )
  })
  const code = $derived(spec.computationPath ? (fileCode ?? undefined) : spec.code)

  const values = $state<Record<string, string>>({})
  // Dates and times as text: WebKit's date fields are awkward to type into, and SQL wants ISO 8601 anyway.
  const NUMBER = /^(int|integer|int64|bigint|smallint|number|numeric|float|float64|double|decimal)$/
  const FORMAT: Record<string, { hint: string; re: RegExp }> = {
    date: { hint: 'YYYY-MM-DD', re: /^\d{4}-\d{2}-\d{2}$/ },
    datetime: { hint: 'YYYY-MM-DD HH:MM:SS', re: /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/ },
    timestamp: { hint: 'YYYY-MM-DDTHH:MM:SSZ', re: /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/ },
  }
  const inputType = (type: string) => (NUMBER.test(type.toLowerCase()) ? 'number' : 'text')
  const hint = (p: { type: string; required: boolean }) => FORMAT[p.type.toLowerCase()]?.hint ?? (p.required ? 'required' : 'optional')
  /** A value that isn't in its type's format (empty is fine here; required is checked separately). */
  const malformed = (p: { name: string; type: string }) => {
    const v = values[p.name]?.trim()
    const f = FORMAT[p.type.toLowerCase()]
    return !!v && !!f && !f.re.test(v)
  }
  const missing = $derived(spec.parameters.filter((p) => (p.required && !values[p.name]?.trim()) || malformed(p)))
  let copied = $state(false)

  async function copySql() {
    if (code === undefined || missing.length) return
    await navigator.clipboard.writeText(bindParameters(code, spec.parameters, values, spec.runtime))
    copied = true
    setTimeout(() => (copied = false), 1500)
  }

  let checking = $state(false)
  let receipt = $state('')
  let claimed = $state('')
  let verdict = $state<{ ok: boolean; checks: Check[] } | null>(null)
  const check = () => (verdict = checkReceipt(spec, code, receipt, claimed, $state.snapshot(values)))

  const undeclared = $derived(code ? usedParameters(code).filter((u) => !spec.parameters.some((p) => p.name === u)) : [])
  const name = (path: string) => decodeURIComponent(path.replace(/\/+$/, '').split('/').pop() ?? path)
</script>

<div class="comp">
  <div class="comp-head">
    <span class="comp-kind">Attested computation</span>
    {#if spec.runtime}<span class="comp-runtime">{runtimeName(spec.runtime)}</span>{:else}<span class="comp-warn">No runtime</span>{/if}
  </div>

  {#if spec.parameters.length}
    <div class="comp-params" role="group" aria-label="Parameters">
      {#each spec.parameters as p (p.name)}
        <label class="comp-param">
          <code>@{p.name}</code>
          <span class="comp-type">{p.type}{p.required ? '' : ', optional'}</span>
          <input
            type={inputType(p.type)}
            bind:value={values[p.name]}
            placeholder={hint(p)}
            class:bad={malformed(p)}
            title={malformed(p) ? `Write it as ${FORMAT[p.type.toLowerCase()]?.hint}` : ''}
            spellcheck="false"
            autocomplete="off"
          />
        </label>
      {/each}
    </div>
  {/if}
  {#if undeclared.length}<p class="comp-warn">Uses {undeclared.join(', ')}, not declared in parameters.</p>{/if}

  <div class="comp-actions">
    <button
      class="btn"
      disabled={code === undefined || missing.length > 0}
      title={missing.length
        ? `Fill in ${missing.map((p) => p.name).join(', ')} first (as ${missing.map((p) => hint(p)).join(', ')})`
        : 'The computation with these values, to run yourself'}
      onclick={copySql}
    >
      {copied ? 'Copied' : spec.parameters.length ? 'Copy with Values' : 'Copy Computation'}
    </button>
    {#if spec.computationPath}
      <span class="comp-note"
        >From <a href={spec.computationPath}>{name(spec.computationPath)}</a>{#if fileError}<span class="comp-warn"> (can’t be read)</span>{/if}</span
      >
    {:else if code === undefined}
      <span class="comp-warn">No code block under “# Computation”</span>
    {/if}
  </div>

  <dl class="comp-facts">
    <dt>Run with</dt>
    <dd>
      {#if spec.executor.resource}<a href={spec.executor.resource}>{name(spec.executor.resource)}</a>{:else}<span class="comp-warn">no executor</span>{/if}
      {#if spec.executor.receipt.length}<span class="comp-note">
          · returns {#each spec.executor.receipt as f, i (f)}{i ? ', ' : ''}<code>{f}</code>{/each}</span
        >{/if}
    </dd>
    <dt>Checked by</dt>
    <dd>
      {#if spec.attester.resource}<a href={spec.attester.resource}>{name(spec.attester.resource)}</a>{:else}<span class="comp-warn">no attester</span>{/if}
    </dd>
  </dl>

  <details class="comp-check" bind:open={checking}>
    <summary>Check a receipt</summary>
    <p class="comp-note">
      Paste what a run returned (JSON). Quire checks it has every field, that the SQL that ran is this computation, and — given the value you were shown — that
      it’s the receipt’s result. Fill in the parameters above to check the values it ran with too.
    </p>
    <textarea bind:value={receipt} rows="5" spellcheck="false" placeholder={'{ "job_id": "…", "executed_sql": "SELECT …", "result": [ … ] }'}></textarea>
    <div class="comp-check-row">
      <input bind:value={claimed} placeholder="Value you were shown (optional)" spellcheck="false" autocomplete="off" />
      <button class="btn" disabled={!receipt.trim()} onclick={check}>Check</button>
    </div>
    {#if verdict}
      <ul class="comp-verdict" class:ok={verdict.ok} aria-live="polite">
        <li class="comp-verdict-head">{verdict.ok ? 'The receipt checks out' : 'Don’t trust this result'}</li>
        {#each verdict.checks as c, i (i)}
          <li class:ok={c.ok}>
            <span class="mark">{c.ok ? '✓' : '✕'}</span>{c.label}{#if c.detail}<span class="comp-note"> — {c.detail}</span>{/if}
          </li>
        {/each}
      </ul>
    {/if}
  </details>
</div>

<style>
  .comp {
    margin: -8px 0 20px;
    padding: 12px 16px 12px;
    border: 1px solid var(--border);
    border-radius: 10px;
    font-size: 13.5px;
  }
  .comp-head {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 10px;
  }
  .comp-kind {
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--fg-faint);
  }
  .comp-runtime {
    padding: 1px 8px;
    border-radius: 999px;
    background: var(--hover);
    font-size: 12px;
    font-weight: 600;
  }
  .comp-params {
    display: grid;
    gap: 6px;
    margin-bottom: 10px;
  }
  .comp-param {
    display: grid;
    grid-template-columns: minmax(80px, max-content) minmax(90px, max-content) minmax(0, 260px);
    align-items: center;
    gap: 10px;
  }
  .comp-type {
    color: var(--fg-faint);
    font-size: 12.5px;
  }
  input,
  textarea {
    padding: 4px 8px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    color: var(--fg);
    font: inherit;
    font-size: 13px;
  }
  textarea {
    display: block;
    width: 100%;
    box-sizing: border-box;
    font-family: var(--font-mono);
    font-size: 12px;
    resize: vertical;
  }
  input.bad {
    border-color: #cf222e;
  }
  input:focus,
  textarea:focus {
    outline: 2px solid color-mix(in srgb, var(--accent) 45%, transparent);
    border-color: var(--accent);
  }
  .comp-actions {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 10px;
  }
  .comp-facts {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 4px 12px;
    margin: 0 0 8px;
  }
  .comp-facts dt {
    color: var(--fg-faint);
  }
  .comp-facts dd {
    margin: 0;
  }
  .comp-note {
    color: var(--fg-faint);
    font-size: 12.5px;
  }
  .comp-warn {
    color: #b7791f;
    font-size: 12.5px;
  }
  p.comp-warn,
  p.comp-note {
    margin: 0 0 8px;
  }
  .comp-check summary {
    cursor: pointer;
    color: var(--fg-muted);
    font-size: 13px;
  }
  .comp-check[open] summary {
    margin-bottom: 6px;
  }
  .comp-check-row {
    display: flex;
    gap: 8px;
    margin-top: 6px;
  }
  .comp-check-row input {
    flex: 1;
  }
  .comp-verdict {
    list-style: none;
    margin: 10px 0 0;
    padding: 8px 12px;
    border-radius: 8px;
    background: color-mix(in srgb, #cf222e 10%, transparent);
  }
  .comp-verdict.ok {
    background: color-mix(in srgb, #1a7f37 10%, transparent);
  }
  .comp-verdict li {
    margin: 2px 0;
  }
  .comp-verdict-head {
    font-weight: 600;
  }
  .mark {
    display: inline-block;
    width: 1.2em;
    color: #cf222e;
  }
  li.ok .mark {
    color: #1a7f37;
  }
</style>
