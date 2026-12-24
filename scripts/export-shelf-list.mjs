#!/usr/bin/env node
// 墨玉阅读 · 导出「我的书架」列表
//
// 用法（在 moyu-reader-v2 目录）：
//   node scripts/export-shelf-list.mjs                     # 自动找库 → ../moyu-reader-exports/shelf-list-YYYY-MM-DD.json
//   node scripts/export-shelf-list.mjs --out D:\shelf.json   # 指定输出文件
//   node scripts/export-shelf-list.mjs --out-dir D:\my-books # 指定输出文件夹（默认 ../moyu-reader-exports）
//   node scripts/export-shelf-list.mjs --format all         # .csv + .json + .md 全写（默认 json）
//   node scripts/export-shelf-list.mjs --namespace dev_xxx  # 指定命名空间（默认自动选书最多的）
//   node scripts/export-shelf-list.mjs --db <数据库目录>      # 指定 database 目录
//   node scripts/export-shelf-list.mjs --sort name|kind|progress|updated|recent
//   node scripts/export-shelf-list.mjs --no-copy            # 直接读原库（要退出 uTools；默认复制副本再读）
//
// 只读：不会改 uTools 数据库。默认先把库复制到临时目录（uTools 开着时原库有 LOCK）。
// 依赖：复用 scripts/migrate-to-dev.mjs 的 pouchdb 加载（moyu-reader-re/tools/dbtest/node_modules）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { openDb, copyDbDir } from './migrate-to-dev.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')

/** 默认导出到插件目录外的同级文件夹（不要放进 moyu-reader-v2） */
export const EXPORT_DIR_NAME = 'moyu-reader-exports'
export const DEFAULT_EXPORT_DIR = path.resolve(ROOT, '..', EXPORT_DIR_NAME)
export function defaultOutFile(date = new Date()) {
  return path.join(DEFAULT_EXPORT_DIR, `shelf-list-${localDate(date)}.json`)
}

/* -------------------------------- args -------------------------------- */

export function parseArgs(argv) {
  const a = { out: '', outDir: '', format: 'json', namespace: '', db: '', sort: 'progress', copy: true }
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    if (k === '--help' || k === '-h') { a.help = true; continue }
    if (k === '--out') { a.out = argv[++i] || ''; continue }
    if (k === '--out-dir') { a.outDir = argv[++i] || ''; continue }
    if (k === '--format') { a.format = String(argv[++i] || 'json').toLowerCase(); continue }
    if (k === '--namespace') { a.namespace = argv[++i] || ''; continue }
    if (k === '--db') { a.db = argv[++i] || ''; continue }
    if (k === '--sort') { a.sort = String(argv[++i] || 'progress').toLowerCase(); continue }
    if (k === '--no-copy') { a.copy = false; continue }
    if (k === '--list-namespaces') { a.listNamespaces = true; continue }
  }
  return a
}

export const HELP = `墨玉阅读 · 导出我的书架列表

用法:
  node scripts/export-shelf-list.mjs [选项]

选项:
  --out <file>        输出文件（默认 ../moyu-reader-exports/shelf-list-<日期>.json）
  --out-dir <dir>     输出文件夹（默认 ../moyu-reader-exports，插件目录外）
  --format json|csv|md|all   输出格式（默认 json；all = 三种都写）
  --sort progress|name|kind|updated|recent  排序（默认 progress 进度高→低）
  --namespace <p>     指定命名空间（默认自动选 reader/book 最多的，如 dev_xxx）
  --db <dir>          指定 uTools database 目录（默认 %APPDATA%\\uTools\\database 下自动找）
  --no-copy           直接读原库（需先退出 uTools）
  --list-namespaces   只列出发现的命名空间及书数
  --help, -h          显示帮助
`

/* ----------------------------- pure helpers ----------------------------- */

const pad = (n) => String(n).padStart(2, '0')
export function fmtTime(ms) {
  const n = Number(ms) || 0
  if (!n) return ''
  const d = new Date(n)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function localDate(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function csvCell(v) {
  const s = String(v ?? '')
  return /[",\r\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s
}

const LOCAL_TYPES = new Set(['txt', 'epub', 'mobi'])
export function isLocalType(type) { return LOCAL_TYPES.has(String(type || '').toLowerCase()) }

/** 书架 doc（Pouch doc.value）→ 导出行（纯函数，可测） */
export function toShelfRow(b, index = 0) {
  const local = isLocalType(b.type)
  const progress = Number(b.progress) || 0
  const total = local ? Number(b.textLength) || 0 : Number(b.chapterCount) || 0
  const percent = total > 0 && progress > 0 ? Math.max(0, Math.min(100, Math.round((progress / total) * 100))) : 0
  const progressText = total > 0 ? (local ? `${progress} / ${total} 字` : `${progress} / ${total} 章`) : ''
  return {
    序号: index + 1,
    书名: String(b.name ?? ''),
    作者: String(b.author ?? ''),
    分类: String(b.kind ?? ''),
    类型: String(b.type ?? ''),
    进度: percent,
    进度详情: progressText,
    有更新: Number(b.onlineSync?.newChapters) || 0,
    来源: String(b.source?.source_name ?? (local ? '本地文件' : '')),
    链接: String(local ? (b.localPath || '') : (b.path || '')),
    最近阅读: fmtTime(b.lastReadAt),
    更新时间: fmtTime(b.updateTime),
    ID: String(b.id ?? ''),
  }
}

export function sortShelfRows(rows, sort = 'progress') {
  const out = rows.slice()
  if (sort === 'name') out.sort((a, b) => a.书名.localeCompare(b.书名, 'zh-CN'))
  else if (sort === 'kind') out.sort((a, b) => a.分类.localeCompare(b.分类, 'zh-CN') || b.进度 - a.进度)
  else if (sort === 'updated') out.sort((a, b) => String(b.更新时间).localeCompare(String(a.更新时间)))
  else if (sort === 'recent') out.sort((a, b) => String(b.最近阅读).localeCompare(String(a.最近阅读)))
  else out.sort((a, b) => b.进度 - a.进度 || a.书名.localeCompare(b.书名, 'zh-CN'))
  return out.map((r, i) => ({ ...r, 序号: i + 1 }))
}

/** 导出列（CSV 表头） */
export const SHELF_COLUMNS = ['序号', '书名', '作者', '分类', '类型', '进度', '进度详情', '有更新', '来源', '链接', '最近阅读', '更新时间', 'ID']

export function toCsv(rows) {
  const lines = [SHELF_COLUMNS.join(',')]
  for (const r of rows) lines.push(SHELF_COLUMNS.map((c) => csvCell(r[c])).join(','))
  return '\uFEFF' + lines.join('\r\n') + '\r\n'
}

export function toJson(rows) {
  return JSON.stringify({ generatedAt: new Date().toISOString(), count: rows.length, books: rows }, null, 2) + '\n'
}

export function toMarkdown(rows) {
  const top = ['| 序号 | 书名 | 分类 | 类型 | 进度 | 详情 | 有更新 | 来源 |\n|---:|---|---|---|---:|---|---:|---|']
  for (const r of rows) top.push(`| ${r.序号} | ${r.书名} | ${r.分类 || '—'} | ${r.类型} | ${r.进度}% | ${r.进度详情} | ${r.有更新 || ''} | ${r.来源} |`)
  return `# 墨玉阅读 · 我的书架\n\n共 ${rows.length} 本 · 导出于 ${localDate()}\n\n` + top.join('\n') + '\n'
}

/* ----------------------------- DB discovery ----------------------------- */

/** %APPDATA%\uTools\database 下的候选目录 */
 export function databaseCandidates() {
  const appdata = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
  const root = path.join(appdata, 'uTools', 'database')
  if (!fs.existsSync(root)) return []
  return fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(root, e.name))
}

/** 从 allDocs 行里按 namespace 统计 reader/book 数 */
export function namespaceCounts(rows) {
  const m = new Map()
  for (const r of rows) {
    const mm = /^(.+)\/reader\/book\/[^/]+$/.exec(r.id || '')
    if (mm) m.set(mm[1], (m.get(mm[1]) || 0) + 1)
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([ns, n]) => ({ namespace: ns, count: n }))
}

/** 打开一个候选 database 目录（默认先复制副本，避免 uTools 的 LOCK） */
async function readDbDir(dir, copy) {
  if (!copy) {
    const db = openDb(dir)
    try { return (await db.allDocs({ include_docs: true })).rows }
    finally { await db.close() }
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moyu-shelf-export-'))
  try {
    copyDbDir(dir, tmp, { force: true })
    const db = openDb(tmp)
    try { return (await db.allDocs({ include_docs: true })).rows }
    finally { await db.close() }
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }) } catch {}
  }
}

/* --------------------------------- main --------------------------------- */

async function main(argv) {
  const a = parseArgs(argv)
  if (a.help) { console.log(HELP); return 0 }

  const candidates = a.db ? [a.db] : databaseCandidates()
  if (!candidates.length) throw new Error('找不到 uTools 数据库目录（%APPDATA%\\uTools\\database）')

  // 找命名空间：只挑一个候选库（--db 指定）或逐库扫描
  let chosen = null
  for (const dir of candidates) {
    let rows
    try { rows = await readDbDir(dir, a.copy) } catch (e) { if (a.db) throw e; continue }
    const counts = namespaceCounts(rows)
    if (a.listNamespaces) { console.log(dir, counts.map((c) => `${c.namespace} ${c.count}`).join(' | ')); continue }
    if (!counts.length) continue
    const ns = a.namespace ? (counts.find((c) => c.namespace === a.namespace)?.namespace || '') : counts[0].namespace
    if (!ns) continue
    const blocks = rows.filter((r) => String(r.id).startsWith(ns + '/reader/book/')).map((r) => r.doc?.value || r.value || r.doc).filter(Boolean)
    chosen = { dir, ns, blocks, counts }
    if (!a.namespace) break
  }
  if (a.listNamespaces) return 0
  if (!chosen) throw new Error('没有找到带 reader/book 的命名空间；可用 --list-namespaces 查看')

  const rows = sortShelfRows(chosen.blocks.map((b, i) => toShelfRow(b, i)), a.sort)
  const outDir = a.outDir || DEFAULT_EXPORT_DIR
  const base = a.out || path.join(outDir, `shelf-list-${localDate()}.json`)
  const ext = path.extname(base).toLowerCase()
  const stem = ext ? base.slice(0, -ext.length) : base
  const outs = []
  const writeOut = (p, data) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data, 'utf8'); outs.push(p) }
  if (a.format === 'json' || (a.format === 'all')) { writeOut(ext === '.json' ? base : stem + '.json', toJson(rows)) }
  if (a.format === 'md' || (a.format === 'all')) { writeOut(ext === '.md' ? base : stem + '.md', toMarkdown(rows)) }
  if (a.format === 'csv' || a.format === 'all') { writeOut(ext === '.csv' ? base : stem + '.csv', toCsv(rows)) }

  console.log(`墨玉阅读 · 我的书架：${rows.length} 本（命名空间 ${chosen.ns}）`)
  const ty = {}; for (const r of rows) ty[r.类型] = (ty[r.类型] || 0) + 1
  console.log('类型：' + Object.entries(ty).map(([k, v]) => `${k} ${v}`).join(' / '))
  for (const p of outs) console.log('已导出 → ' + p)
  return 0
}

const isMain = Boolean(process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url)
if (isMain) {
  main(process.argv.slice(2)).then((c) => { process.exitCode = c }, (e) => { console.error(e?.stack || e); process.exitCode = 1 })
}
