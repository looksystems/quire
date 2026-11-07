import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig, type Plugin } from 'vite'
import fs from 'node:fs'
import path from 'node:path'

const MD = /\.(md|markdown|mdown|mkdn?|mdx|mdwn)$/i

/**
 * Dev-only: a tiny filesystem API so the UI can be exercised in a normal
 * browser (see src/dev/tauri-mock.ts). Never part of the production build.
 */
function devFs(): Plugin {
  const walk = (dir: string, out: string[]) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p, out)
      else out.push(p)
    }
    return out
  }
  const ops: Record<string, (a: any) => unknown> = {
    list_dir: ({ path: dir }) =>
      fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((e) => !e.name.startsWith('.') && (e.isDirectory() || MD.test(e.name)))
        .map((e) => ({ name: e.name, path: path.join(dir, e.name), is_dir: e.isDirectory() }))
        .sort((a, b) => Number(b.is_dir) - Number(a.is_dir) || a.name.localeCompare(b.name, undefined, { numeric: true })),
    list_files: ({ root }) => ({ files: walk(root, []), truncated: false }),
    read_text: ({ path: p }) => fs.readFileSync(p, 'utf8'),
    resolve_path: ({ path: p }) => fs.realpathSync(p),
    path_kind: ({ path: p }) => (!fs.existsSync(p) ? 'missing' : fs.statSync(p).isDirectory() ? 'dir' : 'file'),
    // Mirrors src-tauri/src/search.rs closely enough to exercise the UI.
    search_files: ({ files, query, opts }) => {
      if (!query.trim()) return { files: [], total: 0, truncated: false, searched: 0 }
      let src = opts.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      if (opts.wholeWord) src = `\\b(?:${src})\\b`
      const re = new RegExp(src, opts.caseSensitive ? 'g' : 'gi')
      const out: unknown[] = []
      let total = 0
      for (const f of files as string[]) {
        const matches: unknown[] = []
        let fileTotal = 0
        fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
          const ranges = [...line.matchAll(re)].filter((m) => m[0]).map((m) => [m.index!, m.index! + m[0].length])
          if (!ranges.length) return
          fileTotal += ranges.length
          total += ranges.length
          matches.push({ line: i + 1, text: line, ranges })
        })
        if (matches.length) out.push({ path: f, matches, total: fileTotal })
      }
      return { files: out, total, truncated: false, searched: files.length }
    },
  }
  return {
    name: 'quire-dev-fs',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__devfs', (req, res) => {
        let body = ''
        req.on('data', (c) => (body += c))
        req.on('end', () => {
          try {
            const { cmd, args } = JSON.parse(body)
            const result = ops[cmd](args)
            res.setHeader('content-type', 'application/json')
            res.end(JSON.stringify({ ok: true, result }))
          } catch (e) {
            res.end(JSON.stringify({ ok: false, error: String(e) }))
          }
        })
      })
    },
  }
}

export default defineConfig({
  plugins: [svelte(), devFs()],
  clearScreen: false,
  server: { port: 5173, strictPort: true, fs: { strict: false } },
  build: { target: 'safari16', chunkSizeWarningLimit: 4000 },
})
