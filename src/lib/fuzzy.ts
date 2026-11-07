/** Subsequence match score (higher is better), -1 if `q` isn't a subsequence of `s`. Both lower-case. */
export function fuzzyScore(q: string, s: string): number {
  let qi = 0
  let total = 0
  let last = -2
  for (let i = 0; i < s.length && qi < q.length; i++) {
    if (s[i] === q[qi]) {
      total += i === last + 1 ? 6 : 1
      if (i === 0 || '/ -_.:'.includes(s[i - 1])) total += 4
      last = i
      qi++
    }
  }
  if (qi < q.length) return -1
  return total - s.length * 0.02
}
