/**
 * Dev-only: the file system commands of the contract (src/lib/ipc.ts), served to the
 * browser stand-in (src/dev/tauri-mock.ts) at /__devfs, on real files. Rough ports of
 * the Rust commands, close enough to exercise the interface. Never in a production build.
 */
import type { Plugin } from 'vite'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import type { ArgsOf, CommandName, FileMatches, LineMatch, Mention, ResultOf } from '../lib/ipc.ts'

type Ops = { [K in CommandName]?: (args: ArgsOf<K>) => ResultOf<K> }

const MD = /\.(md|markdown|mdown|mkdn?|mdx|mdwn)$/i

function uniqueIn(dir: string, name: string): string {
  const ext = path.extname(name)
  const base = path.basename(name, ext)
  let p = ''
  for (let n = 1; !p || fs.existsSync(p); n++) p = path.join(dir, n === 1 ? name : `${base} ${n}${ext}`)
  return p
}

export function devFs(): Plugin {
  const walk = (dir: string, out: string[]) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p, out)
      else out.push(p)
    }
    return out
  }
  const ops: Ops = {
    list_dir: ({ path: dir }) =>
      fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((e) => !e.name.startsWith('.') && (e.isDirectory() || MD.test(e.name)))
        .map((e) => ({ name: e.name, path: path.join(dir, e.name), is_dir: e.isDirectory() }))
        .sort((a, b) => Number(b.is_dir) - Number(a.is_dir) || a.name.localeCompare(b.name, undefined, { numeric: true })),
    list_files: ({ root }) => ({ files: walk(root, []), truncated: false }),
    read_text: ({ path: p }) => fs.readFileSync(p, 'utf8'),
    write_text_file: ({ path: p, contents }) => (fs.writeFileSync(p, contents), null),
    // Rough ports of src-tauri/src/fileops.rs.
    create_note: ({ dir, name }) => {
      let p = name ? path.join(dir, /\.md$/i.test(name) ? name : name + '.md') : ''
      for (let n = 1; !p || fs.existsSync(p); n++) p = path.join(dir, n === 1 ? 'Untitled.md' : `Untitled ${n}.md`)
      fs.writeFileSync(p, '', { flag: 'wx' })
      return p
    },
    create_folder: ({ dir }) => {
      let p = ''
      for (let n = 1; !p || fs.existsSync(p); n++) p = path.join(dir, n === 1 ? 'New Folder' : `New Folder ${n}`)
      fs.mkdirSync(p)
      return p
    },
    rename_path: ({ path: p, name, dryRun }) => {
      if (!name.trim() || /[/:]/.test(name)) throw 'Invalid name'
      const ext = path.extname(p)
      const same = path.extname(name).toLowerCase() === ext.toLowerCase() || (MD.test(p) && MD.test(name))
      const to = path.join(path.dirname(p), fs.statSync(p).isFile() && ext && !same ? name.trim() + ext : name.trim())
      if (to !== p && fs.existsSync(to) && to.toLowerCase() !== p.toLowerCase()) throw `“${path.basename(to)}” already exists.`
      if (dryRun) return to
      fs.renameSync(p, to)
      return to
    },
    // A pretend Trash in the temp folder, so undo can put things back.
    trash_path: ({ path: p }) => {
      const dir = path.join(os.tmpdir(), 'quire-dev-trash')
      fs.mkdirSync(dir, { recursive: true })
      const to = uniqueIn(dir, path.basename(p))
      fs.renameSync(p, to)
      return to
    },
    put_back: ({ from, to }) => {
      if (!fs.existsSync(from)) throw 'It’s no longer in the Trash.'
      if (fs.existsSync(to)) throw `“${path.basename(to)}” already exists.`
      fs.renameSync(from, to)
      return null
    },
    save_attachment: ({ dir, name, data }) => {
      const p = uniqueIn(dir, name)
      fs.writeFileSync(p, Buffer.from(data, 'base64'))
      return p
    },
    import_attachment: ({ src, dir }) => {
      const p = uniqueIn(dir, path.basename(src))
      fs.copyFileSync(src, p)
      return p
    },
    folder_stats: ({ path: p }) => {
      const out = { files: 0, hidden: 0 }
      const walk = (d: string, h: boolean) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          if (e.name === '.DS_Store') continue
          const hid = h || e.name.startsWith('.')
          if (e.isDirectory()) walk(path.join(d, e.name), hid)
          else {
            out.files++
            if (hid) out.hidden++
          }
        }
      }
      walk(p, false)
      return out
    },
    move_path: ({ path: p, dir }) => {
      const to = path.join(dir, path.basename(p))
      if ((dir + '/').startsWith(p + '/')) throw 'A folder can’t be moved into itself.'
      if (to !== p && fs.existsSync(to)) throw `“${path.basename(p)}” already exists.`
      fs.renameSync(p, to)
      return to
    },
    replace_in_lines: ({ edits }) => {
      const changed = new Set<string>()
      for (const e of edits) {
        const lines = fs.readFileSync(e.path, 'utf8').split('\n')
        const l = lines[e.line - 1]
        if (l?.includes(e.old)) {
          lines[e.line - 1] = l.split(e.old).join(e.new)
          fs.writeFileSync(e.path, lines.join('\n'))
          changed.add(e.path)
        }
      }
      return [...changed]
    },
    resolve_path: ({ path: p }) => fs.realpathSync(p),
    // Port of fs::project_roots_of (src-tauri/src/fs.rs).
    project_roots: ({ path: p }) => {
      const start = fs.statSync(p).isDirectory() ? p : path.dirname(p)
      const home = process.env.HOME ?? ''
      const up = function* (d: string) {
        for (; path.dirname(d) !== d && !(home + '/').startsWith(d + '/'); d = path.dirname(d)) yield d
      }
      let git: string | null = null
      for (const d of up(start))
        if (fs.existsSync(path.join(d, '.git'))) {
          git = d
          break
        }
      let okf: string | null = null
      let top: string | null = null
      let run = true
      for (const d of up(start)) {
        if (git && !(d + '/').startsWith(git + '/')) break
        const index = path.join(d, 'index.md')
        const has = fs.existsSync(index) && fs.statSync(index).isFile()
        if (has && /^---\r?\n(?:(?!---|\.\.\.)[^\n]*\n)*?okf_version\s*:/.test(fs.readFileSync(index, 'utf8'))) {
          okf = d
          break
        }
        if (run && has) top = d
        else run = false
      }
      let vault: string | null = null
      for (const d of up(start))
        if (fs.existsSync(path.join(d, '.obsidian')) && fs.statSync(path.join(d, '.obsidian')).isDirectory()) {
          vault = d
          break
        }
      return { okf: okf ?? (top !== start ? top : null), git, vault }
    },
    files_modified: ({ paths }) => (paths as string[]).map((p) => (fs.existsSync(p) ? Math.round(fs.statSync(p).mtimeMs) : null)),
    path_kind: ({ path: p }) => (!fs.existsSync(p) ? 'missing' : fs.statSync(p).isDirectory() ? 'dir' : 'file'),
    // Rough port of src-tauri/src/notes.rs (links + tags), for exercising the UI in a browser.
    scan_notes: ({ files }) =>
      (files as string[]).map((p) => {
        const links: Mention[] = []
        const anchors: Mention[] = []
        const tags: Mention[] = []
        let fence = false
        const lines = fs.readFileSync(p, 'utf8').split('\n')
        let start = 0
        let front: string | undefined
        if (lines[0]?.trim() === '---') {
          const end = lines.findIndex((l, i) => i > 0 && (l.trim() === '---' || l.trim() === '...'))
          if (end > 0) {
            let list = false
            for (let i = 1; i < end; i++) {
              const m = /^tags?:\s*\[?([^\]]*)\]?/.exec(lines[i])
              const item = list ? /^\s*-\s+["']?#?([^"']+)["']?\s*$/.exec(lines[i]) : null
              if (m) {
                list = !m[1].trim()
                for (const t of m[1]
                  .split(',')
                  .map((x) => x.trim().replace(/^#/, ''))
                  .filter(Boolean))
                  tags.push({ value: t, line: i + 1, text: lines[i], start: 0, end: 0 })
              } else if (item) tags.push({ value: item[1].trim(), line: i + 1, text: lines[i], start: 0, end: 0 })
              else if (lines[i].trim()) list = false
            }
            start = end + 1
            front = lines.slice(1, end).join('\n')
          }
        }
        lines.forEach((line, i) => {
          if (i < start) return
          if (/^ {0,3}(```|~~~)/.test(line)) return void (fence = !fence)
          if (fence) return
          const masked = line.replace(/`+[^`]*`+/g, (c) => ' '.repeat(c.length))
          for (const m of masked.matchAll(/!?\[\[([^\]|#\n]*)(?:#[^\]|\n]*)?(?:\|[^\]\n]*)?\]\]/g))
            if (m[1].trim()) links.push({ value: m[1].trim(), line: i + 1, text: line, start: m.index!, end: m.index! + m[0].length })
          for (const m of masked.matchAll(/!?\[\[#([^\]|\n]+)(?:\|[^\]\n]*)?\]\]/g))
            anchors.push({ value: m[1].trim(), line: i + 1, text: line, start: m.index!, end: m.index! + m[0].length })
          for (const m of masked.matchAll(/!?\[[^\]\n]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
            const t = m[1]
            if (t.startsWith('#')) {
              if (t.length > 1) anchors.push({ value: decodeURIComponent(t.slice(1)), line: i + 1, text: line, start: m.index!, end: m.index! + m[0].length })
              continue
            }
            if (t.includes('://') || /^mailto:/i.test(t)) continue
            const file = decodeURIComponent(t.split('#')[0])
            if (file) links.push({ value: file, line: i + 1, text: line, start: m.index!, end: m.index! + m[0].length })
          }
          const noDest = masked.replace(/\]\([^)\n]*\)/g, (c) => ']' + ' '.repeat(c.length - 1))
          for (const m of noDest.matchAll(/(?:^|[\s(,])#([\p{L}\p{N}_\-/]+)/gu)) {
            const name = m[1].replace(/\/+$/, '')
            if (!/^[\d/]+$/.test(name)) {
              const at = m.index! + m[0].indexOf('#')
              tags.push({ value: name, line: i + 1, text: line, start: at, end: at + name.length + 1 })
            }
          }
        })
        return { path: p, links, tags, anchors, front }
      }),
    // Mirrors src-tauri/src/search.rs closely enough to exercise the UI.
    search_files: ({ files, query, opts }) => {
      if (!query.trim()) return { files: [], total: 0, truncated: false, searched: 0 }
      let src = opts.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      if (opts.wholeWord) src = `\\b(?:${src})\\b`
      const re = new RegExp(src, opts.caseSensitive ? 'g' : 'gi')
      const out: FileMatches[] = []
      let total = 0
      for (const f of files as string[]) {
        const matches: LineMatch[] = []
        let fileTotal = 0
        fs.readFileSync(f, 'utf8')
          .split('\n')
          .forEach((line, i) => {
            const ranges = [...line.matchAll(re)].filter((m) => m[0]).map((m): [number, number] => [m.index!, m.index! + m[0].length])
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
            const op = (ops as Record<string, ((args: unknown) => unknown) | undefined>)[cmd]
            if (!op) throw `no dev server handler for "${cmd}"`
            const result = op(args)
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
