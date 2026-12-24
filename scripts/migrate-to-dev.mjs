// 墨玉 · dev 挂载数据迁移 CLI（<原版数据前缀>/* → dev_<projectId>/*）
//
// uTools 开发者工具「导入源码工程 → 接入开发」后的插件数据在 dev_<projectId>/ 命名空间
// （不是正式插件的 moyuread/）。本脚本把原版阅读器的 <原版数据前缀>/* 文档（309 条
// live 文档，含 63 个附件）原样复制到 dev_<projectId>/*：源文档只读；目标已存在的文档
// 直接跳过（幂等，不覆盖）。
//
// 在 moyu-reader-v2 目录下用法：
//   node scripts/migrate-to-dev.mjs --list-projects                       # 看 projectId
//   node scripts/migrate-to-dev.mjs --project <projectId>                 # 只读计划（dry-run）
//   node scripts/migrate-to-dev.mjs --project <projectId> --copy --apply  # 复制临时副本，在副本上迁移并校验
//   node scripts/migrate-to-dev.mjs --project <projectId> --apply --yes   # 写真实数据库（先完全退出 uTools）
//   node scripts/migrate-to-dev.mjs --project <projectId> --verify        # 只校验
//
// 选项：
//   --project <id>     uTools 开发者工具的项目 id（必填；--list-projects 可查）
//   --db <dir>         数据库目录（默认 %APPDATA%\uTools\database\<uTools数据目录>）
//   --copy             先复制 --db 到临时目录（跳过 LOCK），在副本上操作（不动真库）
//   --copy-to <dir>    指定副本目录（默认 %TEMP%\moyu-v2-dev-db-copy-<时间>）
//   --force            --copy-to 已存在时覆盖
//   --apply            执行迁移（跳过已存在 → 幂等）
//   --verify           校验迁移结果（--apply 会自动校验）
//   --yes              写真实数据库时必须显式确认
//   --list-projects    列出 developer 记录里的 projectId
//   --json             只输出 JSON
//   --help, -h         显示本帮助
//
// PouchDB 不在 moyu-reader-v2 的依赖里：按 MOYUREAD_POUCHDB_DIR → 本工程 node_modules →
// moyu-reader-re/tools/dbtest/node_modules（分析阶段装好的 pouchdb@9）的顺序动态加载。

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const PROJECT_ROOT = path.resolve(HERE, '..')
const HARNESS_ROOT = path.resolve(PROJECT_ROOT, '..')
const DBTEST_DIR = path.join(HARNESS_ROOT, 'moyu-reader-re', 'tools', 'dbtest')

export const SOURCE_PREFIX = '<原版数据前缀>/'
export const DB_DIR_NAME = '<uTools数据目录>'
export const DEV_PREFIX = 'dev_'

/** %APPDATA%\uTools\database\<uTools数据目录> */
export function defaultDbDir() {
  const appdata = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
  return path.join(appdata, 'uTools', 'database', DB_DIR_NAME)
}

export function samePath(a, b) {
  const n = (p) => path.resolve(String(p)).replace(/[\\/]+$/, '').toLowerCase()
  return n(a) === n(b)
}

export function timestamp() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return (
    d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds())
  )
}

/**
 * projectId 规范化：允许用户把 doc 前缀里的 `dev_xxx` 直接贴进来（会去掉 dev_ / 尾部斜杠）。
 * uTools 的 projectId 是字母数字（可含 _ -）。
 */
export function normalizeProjectId(raw) {
  let s = String(raw == null ? '' : raw).trim()
  if (s.startsWith(DEV_PREFIX)) s = s.slice(DEV_PREFIX.length)
  s = s.replace(/\/+$/, '')
  if (!/^[A-Za-z0-9_-]+$/.test(s)) {
    throw new Error('projectId 不合法: ' + JSON.stringify(raw) + '（只允许字母、数字、_、-）')
  }
  return s
}

export function toDevId(projectId, sourceId) {
  const p = normalizeProjectId(projectId)
  if (!sourceId.startsWith(SOURCE_PREFIX)) throw new Error('不是源数据 id: ' + sourceId)
  return DEV_PREFIX + p + '/' + sourceId.slice(SOURCE_PREFIX.length)
}

export function isLiveRow(row) {
  return !(row && row.value && row.value.deleted)
}

// ---------------------------------------------------------------------------
// PouchDB 加载（动态 require 已装好的 pouchdb@9；不写进 package.json）
// ---------------------------------------------------------------------------

let _pouch = null

export function loadPouch() {
  if (_pouch) return _pouch
  const candidates = []
  if (process.env.MOYUREAD_POUCHDB_DIR) {
    candidates.push({ label: 'MOYUREAD_POUCHDB_DIR', dir: process.env.MOYUREAD_POUCHDB_DIR })
  }
  candidates.push({ label: 'moyu-reader-v2/node_modules', dir: path.join(PROJECT_ROOT, 'node_modules') })
  candidates.push({ label: 'moyu-reader-re/tools/dbtest/node_modules', dir: path.join(DBTEST_DIR, 'node_modules') })

  const errors = []
  for (const c of candidates) {
    try {
      const req = createRequire(path.join(c.dir, 'noop.cjs'))
      const PouchDB = req('pouchdb')
      const adapter = req('pouchdb-adapter-leveldb')
      PouchDB.plugin(adapter)
      _pouch = { PouchDB, from: c.label }
      return _pouch
    } catch (e) {
      errors.push(c.label + ': ' + (e && e.message ? e.message : String(e)))
    }
  }
  throw new Error(
    '无法加载 pouchdb / pouchdb-adapter-leveldb。\n' +
      '  可设 MOYUREAD_POUCHDB_DIR，或 npm i -D pouchdb@9 pouchdb-adapter-leveldb@9\n' +
      '  试过的位置:\n  ' + errors.join('\n  '),
  )
}

export function openDb(dbDir) {
  const { PouchDB } = loadPouch()
  return new PouchDB(dbDir, { adapter: 'leveldb' })
}

// ---------------------------------------------------------------------------
// 复制数据库目录（排除 LOCK）——uTools 运行时只能在副本上读
// ---------------------------------------------------------------------------

/** 两个路径相同，或其中一个是另一个的祖先/子目录（不区分大小写，适配 Windows）。 */
export function pathsOverlap(a, b) {
  const norm = (p) => path.resolve(String(p)).replace(/[\\/]+$/, '').toLowerCase()
  const na = norm(a)
  const nb = norm(b)
  return na === nb || nb.startsWith(na + path.sep) || na.startsWith(nb + path.sep)
}

export function copyDbDir(src, dst, opts = {}) {
  const exclude = new Set(opts.exclude || ['LOCK'])
  if (!fs.existsSync(src) || !fs.statSync(src).isDirectory()) throw new Error('数据库目录不存在: ' + src)
  if (pathsOverlap(src, dst)) throw new Error('副本目录不能与源数据库目录相同或是它的父/子目录: ' + dst)
  if (fs.existsSync(dst)) {
    if (!opts.force) throw new Error('副本目录已存在: ' + dst + '（用 --force 覆盖）')
    fs.rmSync(dst, { recursive: true, force: true })
  }
  let files = 0
  let bytes = 0
  const skipped = []
  const walk = (s, d) => {
    fs.mkdirSync(d, { recursive: true })
    for (const e of fs.readdirSync(s, { withFileTypes: true })) {
      if (exclude.has(e.name)) {
        skipped.push(e.name)
        continue
      }
      const ss = path.join(s, e.name)
      const dd = path.join(d, e.name)
      if (e.isDirectory()) walk(ss, dd)
      else if (e.isFile()) {
        fs.copyFileSync(ss, dd)
        files++
        bytes += fs.statSync(ss).size
      }
    }
  }
  walk(src, dst)
  return { src: path.resolve(src), dst: path.resolve(dst), files, bytes, skipped }
}

export function listUtoolsProcesses() {
  if (process.platform !== 'win32') return []
  try {
    const out = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', 'Get-Process -Name uTools -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id'],
      { encoding: 'utf8', timeout: 20000, windowsHide: true },
    )
    return [...new Set(out.split(/\s+/).map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0))]
  } catch {
    try {
      const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq uTools.exe', '/FO', 'CSV', '/NH'], {
        encoding: 'utf8',
        timeout: 20000,
        windowsHide: true,
      })
      const ids = []
      for (const line of out.split(/\r?\n/)) {
        const m = line.match(/^"uTools\.exe","(\d+)"/i)
        if (m) ids.push(Number(m[1]))
      }
      return ids
    } catch {
      return []
    }
  }
}

// ---------------------------------------------------------------------------
// 统计
// ---------------------------------------------------------------------------

function attachmentStats(rows) {
  let docs = 0
  let count = 0
  for (const r of rows) {
    const a = r.doc && r.doc._attachments
    if (a) {
      docs++
      count += Object.keys(a).length
    }
  }
  return { docs, count }
}

function sampleBookOf(rows) {
  for (const r of rows) {
    const v = r.doc && r.doc.value
    if (r.id.startsWith(SOURCE_PREFIX + 'reader/book/') && v && typeof v === 'object' && v.name) {
      return { id: r.id, name: v.name, type: v.type, progress: v.progress }
    }
  }
  return null
}

export async function planMigration(db, projectId) {
  const p = normalizeProjectId(projectId)
  const targetPrefix = DEV_PREFIX + p + '/'
  const srcRes = await db.allDocs({ startkey: SOURCE_PREFIX, endkey: SOURCE_PREFIX + '\uffff', include_docs: true })
  const tgtRes = await db.allDocs({ startkey: targetPrefix, endkey: targetPrefix + '\uffff' })
  const srcLive = srcRes.rows.filter(isLiveRow)
  const tgtIds = new Set(tgtRes.rows.map((r) => r.id))

  let exists = 0
  for (const r of srcLive) if (tgtIds.has(toDevId(p, r.id))) exists++
  const att = attachmentStats(srcLive)
  const books = srcLive.filter((r) => r.id.startsWith(SOURCE_PREFIX + 'reader/book/')).length

  return {
    projectId: p,
    targetPrefix,
    source: { prefix: SOURCE_PREFIX, docs: srcRes.rows.length, live: srcLive.length, deleted: srcRes.rows.length - srcLive.length, books },
    target: { prefix: targetPrefix, docs: tgtRes.rows.length },
    pending: { toWrite: srcLive.length - exists, exists, skippedDeleted: srcRes.rows.length - srcLive.length },
    attachments: att,
    sampleBook: sampleBookOf(srcLive),
  }
}

// ---------------------------------------------------------------------------
// 写入（只写不存在的目标文档 → 幂等）
// ---------------------------------------------------------------------------

export async function applyMigration(db, projectId, opts = {}) {
  const p = normalizeProjectId(projectId)
  const targetPrefix = DEV_PREFIX + p + '/'
  const batchSize = opts.batchSize || 20
  const t0 = Date.now()
  const srcRes = await db.allDocs({ startkey: SOURCE_PREFIX, endkey: SOURCE_PREFIX + '\uffff' })
  const srcLive = srcRes.rows.filter(isLiveRow).map((r) => r.id)
  const tgtRes = await db.allDocs({ startkey: targetPrefix, endkey: targetPrefix + '\uffff' })
  const tgtIds = new Set(tgtRes.rows.map((r) => r.id))
  const existing = srcLive.filter((id) => tgtIds.has(toDevId(p, id))).length
  const todo = srcLive.filter((id) => !tgtIds.has(toDevId(p, id)))

  const failed = []
  let added = 0
  let skippedExisting = existing
  let conflictSkipped = 0
  for (let i = 0; i < todo.length; i += batchSize) {
    const ids = todo.slice(i, i + batchSize)
    const batch = []
    for (const id of ids) {
      const doc = await db.get(id, { attachments: true })
      const out = { ...doc, _id: toDevId(p, id) }
      delete out._rev
      batch.push(out)
    }
    const res = await db.bulkDocs(batch)
    for (let j = 0; j < res.length; j++) {
      const r = res[j]
      if (!r.error) added++
      else if (r.name === 'conflict' || /conflict/i.test(String(r.message || ''))) {
        // 目标已存在（别人刚好写进去了）→ 按「跳过已存在」处理
        skippedExisting++
        conflictSkipped++
      } else failed.push({ id: batch[j]._id, error: r.message || r.name || 'unknown' })
    }
  }

  return {
    sourceLive: srcLive.length,
    toWrite: todo.length,
    added,
    skippedExisting,
    conflictSkipped,
    failed: failed.slice(0, 50),
    failedCount: failed.length,
    elapsedMs: Date.now() - t0,
    ok: failed.length === 0,
  }
}

// ---------------------------------------------------------------------------
// 校验：count / 在 309 / attachments 63
// ---------------------------------------------------------------------------

/** 递归按 key 排序的 canonical JSON。JSON.stringify 的数组 replacer 是 allowlist
 *  （每一层都会套用），会把嵌套对象里的 key 全部过滤掉，不能用来比文档结构。 */
export function canonicalJson(value) {
  if (Array.isArray(value)) return '[' + value.map((v) => canonicalJson(v === undefined ? null : v)).join(',') + ']'
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort()
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}'
  }
  return JSON.stringify(value) === undefined ? 'null' : JSON.stringify(value)
}

export function docShape(doc) {
  const c = { ...doc }
  delete c._id
  delete c._rev
  delete c._attachments
  return canonicalJson(c)
}

function attSig(doc) {
  const a = (doc && doc._attachments) || {}
  return Object.keys(a)
    .sort()
    .map((k) => k + '|' + (a[k].content_type || '') + '|' + (a[k].length || 0) + '|' + (a[k].digest || ''))
    .join(';')
}

export async function verifyMigration(db, projectId) {
  const p = normalizeProjectId(projectId)
  const targetPrefix = DEV_PREFIX + p + '/'
  const srcRes = await db.allDocs({ startkey: SOURCE_PREFIX, endkey: SOURCE_PREFIX + '\uffff', include_docs: true })
  const tgtRes = await db.allDocs({ startkey: targetPrefix, endkey: targetPrefix + '\uffff', include_docs: true })
  const srcLive = srcRes.rows.filter(isLiveRow)
  const tgtById = new Map(tgtRes.rows.map((r) => [r.id, r.doc]))

  const missing = []
  const mismatched = []
  let matched = 0
  const want = new Set()
  for (const r of srcLive) {
    const tid = toDevId(p, r.id)
    want.add(tid)
    const d = tgtById.get(tid)
    if (!d) {
      missing.push(tid)
      continue
    }
    if (docShape(r.doc) !== docShape(d) || attSig(r.doc) !== attSig(d)) mismatched.push(tid)
    else matched++
  }
  // 目标里不属于本次源数据的文档（可能 dev 命名空间里本来就有别的东西）
  const extraTargetDocs = tgtRes.rows.filter((r) => !want.has(r.id)).length
  const targetAtt = attachmentStats(tgtRes.rows)
  const sourceAtt = attachmentStats(srcLive)
  let attMatched = 0
  for (const r of srcLive) {
    const d = tgtById.get(toDevId(p, r.id))
    if (d && attSig(r.doc) === attSig(d) && attSig(r.doc)) attMatched += Object.keys(r.doc._attachments || {}).length
  }

  return {
    ok:
      srcLive.length > 0 &&
      missing.length === 0 &&
      mismatched.length === 0 &&
      matched === srcLive.length &&
      targetAtt.count === sourceAtt.count,
    projectId: p,
    targetPrefix,
    sourceLive: srcLive.length,
    targetDocs: tgtRes.rows.length,
    matched,
    missingCount: missing.length,
    mismatchedCount: mismatched.length,
    extraTargetDocs,
    attachments: { docs: targetAtt.docs, count: targetAtt.count, matched: attMatched, sourceCount: sourceAtt.count },
    missing: missing.slice(0, 20),
    mismatched: mismatched.slice(0, 20),
  }
}

// ---------------------------------------------------------------------------
// --list-projects：developer/<hash>/<projectId> → plugin.json 路径
// ---------------------------------------------------------------------------

export async function listProjects(db) {
  const res = await db.allDocs({ startkey: 'developer/', endkey: 'developer/\uffff', include_docs: true })
  const projects = []
  for (const r of res.rows) {
    const projectId = r.id.split('/').pop() || ''
    const pluginJson = r.doc && typeof r.doc.value === 'string' ? r.doc.value : ''
    const dev = await db.allDocs({ startkey: DEV_PREFIX + projectId + '/', endkey: DEV_PREFIX + projectId + '/\uffff' })
    projects.push({
      projectId,
      pluginJson,
      devDocs: dev.rows.length,
      isThisProject: /moyu-reader-v2/i.test(pluginJson),
    })
  }
  projects.sort((a, b) => Number(b.isThisProject) - Number(a.isThisProject))
  return { projects }
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const HELP = `墨玉 · dev 挂载数据迁移（<原版数据前缀>/* → dev_<projectId>/*）

用法:
  node scripts/migrate-to-dev.mjs --list-projects                       # 看 developer 记录里的 projectId
  node scripts/migrate-to-dev.mjs --project <projectId>                 # 只读计划（dry-run）
  node scripts/migrate-to-dev.mjs --project <projectId> --copy --apply  # 复制临时副本，在副本上迁移并校验
  node scripts/migrate-to-dev.mjs --project <projectId> --apply --yes   # 写真实数据库（先完全退出 uTools）
  node scripts/migrate-to-dev.mjs --project <projectId> --verify        # 只校验

选项:
  --project <id>     uTools 开发者工具的项目 id（必填）
  --db <dir>         数据库目录（默认 %APPDATA%\\uTools\\database\\<uTools数据目录>）
  --copy             先复制到临时目录（跳过 LOCK），在副本上操作
  --copy-to <dir>    指定副本目录（默认 %TEMP%\\moyu-v2-dev-db-copy-<时间>）
  --force            --copy-to 已存在时覆盖
  --apply            执行迁移（跳过已存在 → 幂等）
  --verify           校验迁移结果（--apply 会自动校验）
  --yes              写真实数据库时必须显式确认
  --list-projects    列出 developer 记录里的 projectId
  --json             只输出 JSON
  --help, -h         显示本帮助
`

export function parseArgs(argv) {
  const o = {
    project: null,
    db: null,
    copy: false,
    copyTo: null,
    force: false,
    apply: false,
    verify: false,
    yes: false,
    listProjects: false,
    json: false,
    help: false,
  }
  const checkVal = (a, v) => {
    if (v === undefined) throw new Error('缺少参数值: ' + a)
    if (v.startsWith('-')) throw new Error('参数值不能以 - 开头: ' + a + ' ' + v)
    return v
  }
  const val = (i, a) => checkVal(a, argv[++i])
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--project') o.project = val(i++, a)
    else if (a.startsWith('--project=')) o.project = checkVal('--project', a.slice('--project='.length))
    else if (a === '--db') o.db = val(i++, a)
    else if (a.startsWith('--db=')) o.db = checkVal('--db', a.slice('--db='.length))
    else if (a === '--copy-to') o.copyTo = val(i++, a)
    else if (a.startsWith('--copy-to=')) o.copyTo = checkVal('--copy-to', a.slice('--copy-to='.length))
    else if (a === '--copy') o.copy = true
    else if (a === '--force') o.force = true
    else if (a === '--apply') o.apply = true
    else if (a === '--verify') o.verify = true
    else if (a === '--yes') o.yes = true
    else if (a === '--list-projects') o.listProjects = true
    else if (a === '--json') o.json = true
    else if (a === '--help' || a === '-h') o.help = true
    else throw new Error('未知参数: ' + a)
  }
  return o
}

function printHuman(result) {
  if (result.projects) {
    console.log('=== developer 记录 ===')
    for (const p of result.projects) {
      console.log(`  ${p.projectId}  ${p.pluginJson}  dev_ docs: ${p.devDocs}${p.isThisProject ? '  ← 本工程' : ''}`)
    }
  }
  if (result.plan) {
    const p = result.plan
    console.log('=== 迁移计划 ===')
    console.log(`projectId ${p.projectId} → 目标前缀 ${p.targetPrefix}`)
    console.log(`源 ${p.source.prefix}* 共 ${p.source.docs} 条：live ${p.source.live}，已删(跳过) ${p.source.deleted}，书架书 ${p.source.books} 本`)
    console.log(`目标 ${p.target.prefix}* 现有 ${p.target.docs} 条；待写 ${p.pending.toWrite}，已存在(跳过) ${p.pending.exists}`)
    console.log(`附件: ${p.attachments.docs} 份文档 / ${p.attachments.count} 个附件`)
    if (p.sampleBook) console.log('样例书: ' + JSON.stringify(p.sampleBook))
  }
  if (result.apply) {
    const a = result.apply
    console.log('=== 迁移结果 ===')
    console.log(`源 live ${a.sourceLive}；待写 ${a.toWrite}；新增 ${a.added}；已存在跳过 ${a.skippedExisting}；失败 ${a.failedCount}；用时 ${a.elapsedMs}ms`)
    if (a.failedCount) console.log(JSON.stringify(a.failed).slice(0, 500))
  }
  if (result.verify) {
    const v = result.verify
    console.log('=== 校验 ===')
    console.log(
      `${v.ok ? 'OK' : 'FAIL'}: 源 live ${v.sourceLive} → 目标 ${v.targetDocs}；matched ${v.matched}；缺失 ${v.missingCount}；不一致 ${v.mismatchedCount}；目标多出 ${v.extraTargetDocs}；附件 ${v.attachments.docs} 文档 / ${v.attachments.count} 个`,
    )
    if (v.mismatchedCount) console.log(JSON.stringify(v.mismatched).slice(0, 800))
    if (v.missingCount) console.log(JSON.stringify(v.missing).slice(0, 800))
  }
}

export async function main(argv) {
  let o
  try {
    o = parseArgs(argv)
  } catch (e) {
    console.error('参数错误: ' + e.message)
    console.error(HELP)
    return 1
  }
  if (o.help) {
    console.log(HELP)
    return 0
  }
  if (!o.listProjects && !o.project) {
    console.error('缺少 --project <projectId>（可先用 --list-projects 查）')
    console.error(HELP)
    return 1
  }
  let projectId = null
  if (o.project) {
    try {
      projectId = normalizeProjectId(o.project)
    } catch (e) {
      console.error(e.message)
      return 1
    }
  }

  const sourceDir = path.resolve(o.db || defaultDbDir())
  if (!fs.existsSync(sourceDir)) {
    console.error('找不到数据库目录: ' + sourceDir)
    return 1
  }
  const isDefault = samePath(sourceDir, defaultDbDir())

  let workingDir = sourceDir
  let copyInfo = null
  if (o.copy) {
    const dst = path.resolve(
      o.copyTo || path.join(os.tmpdir(), `moyu-v2-dev-db-copy-${timestamp()}-${Math.random().toString(36).slice(2, 6)}`),
    )
    try {
      copyInfo = copyDbDir(sourceDir, dst, { force: o.force })
    } catch (e) {
      console.error('复制数据库目录失败: ' + ((e && e.message) || e))
      return 1
    }
    workingDir = dst
    console.error(
      `[copy] ${sourceDir} -> ${dst} (${copyInfo.files} 文件, ${copyInfo.bytes} 字节, 跳过: ${copyInfo.skipped.join(',') || '无'})`,
    )
  } else if (isDefault) {
    const procs = listUtoolsProcesses()
    if (procs.length) {
      console.error(`uTools 正在运行（${procs.length} 个进程）: 数据库被 LevelDB 的 LOCK 占着，开不了。`)
      console.error('  用 --copy 在临时副本上跑（不改真库）:   node scripts/migrate-to-dev.mjs --project <id> --copy --apply')
      console.error('  或完全退出 uTools 后，再 --apply --yes 写真实数据库。')
      return 2
    }
  }
  if (o.apply && !o.copy && isDefault && !o.yes) {
    console.error('将要写入真实 uTools 数据库: ' + sourceDir)
    console.error('请先完全退出 uTools，并加上 --yes 确认执行。')
    return 1
  }

  const db = openDb(workingDir)
  const result = { mode: o.listProjects ? 'list-projects' : o.apply ? 'apply' : o.verify ? 'verify' : 'plan', sourceDir, workingDir, copied: copyInfo }
  if (projectId) result.projectId = projectId
  let code = 0
  try {
    if (o.listProjects) {
      result.projects = (await listProjects(db)).projects
    } else if (o.apply) {
      result.apply = await applyMigration(db, projectId)
      result.verify = await verifyMigration(db, projectId)
    } else if (o.verify) {
      result.verify = await verifyMigration(db, projectId)
    } else {
      result.plan = await planMigration(db, projectId)
    }
  } finally {
    try {
      await db.close()
    } catch {
      /* ignore */
    }
  }

  if (o.json) console.log(JSON.stringify(result, null, 2))
  else printHuman(result)

  if (result.apply && !result.apply.ok) code = 3
  if (result.verify && !result.verify.ok) code = 4
  return code
}

const isMain = Boolean(process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url)

if (isMain) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code
    },
    (e) => {
      console.error(e && e.stack ? e.stack : e)
      process.exitCode = 1
    },
  )
}
