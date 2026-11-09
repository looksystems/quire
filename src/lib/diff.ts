/** Line diffs, for showing a change before it is made. */

export type DiffLine = { kind: ' ' | '+' | '-'; text: string }

/** Line diff (LCS), with unchanged runs trimmed to a little context. */
export function diffLines(a: string, b: string, context = 2): (DiffLine | { kind: '…'; text: string })[] {
  const x = a.split('\n')
  const y = b.split('\n')
  const n = x.length
  const m = y.length
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) {
      out.push({ kind: ' ', text: x[i] })
      i++
      j++
    } else if (j < m && (i >= n || dp[i][j + 1] >= dp[i + 1][j])) out.push({ kind: '+', text: y[j++] })
    else out.push({ kind: '-', text: x[i++] })
  }
  const keep = out.map((l, k) => l.kind !== ' ' || out.slice(Math.max(0, k - context), k + context + 1).some((o) => o.kind !== ' '))
  const shown: (DiffLine | { kind: '…'; text: string })[] = []
  out.forEach((l, k) => {
    if (keep[k]) shown.push(l)
    else if (shown.at(-1)?.kind !== '…') shown.push({ kind: '…', text: '' })
  })
  return shown
}
