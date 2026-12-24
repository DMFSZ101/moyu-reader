import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it, expect } from 'vitest'
import {
  SOURCE_PREFIX,
  applyMigration,
  copyDbDir,
  docShape,
  isLiveRow,
  normalizeProjectId,
  parseArgs,
  planMigration,
  toDevId,
  verifyMigration,
} from '../scripts/migrate-to-dev.mjs'

describe('normalizeProjectId', () => {
  it('trims, strips dev_ prefix and trailing slash', () => {
    expect(normalizeProjectId('  abc123  ')).toBe('abc123')
    expect(normalizeProjectId('dev_abc123')).toBe('abc123')
    expect(normalizeProjectId('dev_abc123/')).toBe('abc123')
  })

  it('rejects empty / path-like ids', () => {
    expect(() => normalizeProjectId('')).toThrow()
    expect(() => normalizeProjectId('a/b')).toThrow()
    expect(() => normalizeProjectId('a b')).toThrow()
  })
})

describe('toDevId', () => {
  it('maps the source prefix to dev_<projectId>/', () => {
    expect(toDevId('p1', SOURCE_PREFIX + 'reader/book/123')).toBe('dev_p1/reader/book/123')
    expect(toDevId('p1', SOURCE_PREFIX + 'reader/config')).toBe('dev_p1/reader/config')
  })

  it('rejects ids outside the source prefix', () => {
    expect(() => toDevId('p1', 'moyuread/reader/config')).toThrow()
  })
})

describe('isLiveRow', () => {
  it('treats a deleted row as not live', () => {
    expect(isLiveRow({ id: 'x', value: { rev: '1' } })).toBe(true)
    expect(isLiveRow({ id: 'x', value: { rev: '1', deleted: true } })).toBe(false)
  })
})

describe('parseArgs', () => {
  it('parses --project / --copy / --apply / --copy-to in both forms', () => {
    const o = parseArgs(['--project', 'p1', '--copy', '--apply', '--copy-to', 'C:/tmp/x'])
    expect(o.project).toBe('p1')
    expect(o.copy).toBe(true)
    expect(o.apply).toBe(true)
    expect(o.copyTo).toBe('C:/tmp/x')
    expect(parseArgs(['--project=p2', '--db=C:/db']).project).toBe('p2')
    expect(parseArgs(['--list-projects']).listProjects).toBe(true)
  })

  it('throws on unknown flags', () => {
    expect(() => parseArgs(['--nope'])).toThrow()
  })

  it('rejects a flag-like value (does not swallow the next flag)', () => {
    expect(() => parseArgs(['--project', '--copy'])).toThrow()
    expect(() => parseArgs(['--project=--copy'])).toThrow()
  })
})

describe('planMigration', () => {
  it('counts source live docs / attachments and pending vs existing target', async () => {
    const src = [
      { id: SOURCE_PREFIX + 'reader/config', value: { rev: '1' }, doc: { _id: SOURCE_PREFIX + 'reader/config', value: { a: 1 } } },
      {
        id: SOURCE_PREFIX + 'reader/book/1',
        value: { rev: '1' },
        doc: { _id: SOURCE_PREFIX + 'reader/book/1', value: { name: '书' }, _attachments: { 0: { content_type: 'image/png', length: 10 } } },
      },
      { id: SOURCE_PREFIX + 'reader/book/2', value: { rev: '1', deleted: true }, doc: { _id: SOURCE_PREFIX + 'reader/book/2' } },
    ]
    const tgt = [{ id: 'dev_p1/reader/config', value: { rev: '1' } }]
    const all = [...src, ...tgt]
    const db = {
      async allDocs(q) {
        const rows = all.filter((r) => r.id >= q.startkey && r.id <= q.endkey)
        return { rows: rows.map((r) => ({ id: r.id, value: r.value, doc: q.include_docs ? r.doc : undefined })) }
      },
    }
    const p = await planMigration(db, 'p1')
    expect(p.source.docs).toBe(3)
    expect(p.source.live).toBe(2)
    expect(p.source.deleted).toBe(1)
    expect(p.source.books).toBe(1)
    expect(p.target.docs).toBe(1)
    expect(p.pending).toEqual({ toWrite: 1, exists: 1, skippedDeleted: 1 })
    expect(p.attachments).toEqual({ docs: 1, count: 1 })
  })
})

function makeMemoryDb(initial = []) {
  const store = new Map(initial.map((d) => [d._id, JSON.parse(JSON.stringify(d))]))
  const inRange = (id, q) => id >= q.startkey && id <= q.endkey
  const toRow = (doc, includeDocs) => {
    const value = { rev: doc._rev || '1' }
    if (doc._deleted) value.deleted = true
    const row = { id: doc._id, key: doc._id, value }
    if (includeDocs) row.doc = JSON.parse(JSON.stringify(doc))
    return row
  }
  return {
    store,
    async allDocs(q = {}) {
      const rows = [...store.values()]
        .filter((d) => inRange(d._id, q))
        .sort((a, b) => (a._id < b._id ? -1 : a._id > b._id ? 1 : 0))
        .map((d) => toRow(d, q.include_docs))
      return { total_rows: store.size, rows }
    },
    async get(id) {
      const d = store.get(id)
      if (!d) throw new Error('missing doc: ' + id)
      return JSON.parse(JSON.stringify(d))
    },
    async bulkDocs(batch) {
      const out = []
      for (const doc of batch) {
        if (store.has(doc._id)) {
          out.push({ id: doc._id, error: true, name: 'conflict', message: 'Document update conflict' })
        } else {
          const copy = JSON.parse(JSON.stringify(doc))
          copy._rev = '1-test'
          store.set(copy._id, copy)
          out.push({ ok: true, id: copy._id, rev: copy._rev })
        }
      }
      return out
    },
  }
}

function sampleSourceDocs() {
  return [
    {
      _id: SOURCE_PREFIX + 'reader/config',
      _rev: '1-a',
      value: { theme: 'light', nested: { a: 1, b: { c: 2 } }, list: [1, 2, 3] },
    },
    {
      _id: SOURCE_PREFIX + 'reader/book/1',
      _rev: '1-b',
      value: { name: '书', nested: { deep: true } },
      _attachments: { 0: { content_type: 'image/png', length: 10, digest: 'md5-x' } },
    },
    { _id: SOURCE_PREFIX + 'reader/book/2', _rev: '1-c', _deleted: true },
  ]
}

describe('docShape', () => {
  it('is key-order insensitive but sees nested value changes', () => {
    const a = { _id: 'x', _rev: '1', value: { nested: { a: 1, b: 2 } } }
    const b = { _id: 'y', _rev: '2', value: { nested: { b: 2, a: 1 } } }
    const c = { _id: 'x', _rev: '1', value: { nested: { a: 1, b: 3 } } }
    expect(docShape(a)).toBe(docShape(b))
    expect(docShape(a)).not.toBe(docShape(c))
  })
})

describe('applyMigration / verifyMigration (in-memory allDocs/bulkDocs fake)', () => {
  it('applies live source docs then verifies them', async () => {
    const db = makeMemoryDb(sampleSourceDocs())
    const applied = await applyMigration(db, 'p1')
    expect(applied.sourceLive).toBe(2)
    expect(applied.toWrite).toBe(2)
    expect(applied.added).toBe(2)
    expect(applied.skippedExisting).toBe(0)
    expect(applied.failedCount).toBe(0)
    expect(applied.ok).toBe(true)

    const verified = await verifyMigration(db, 'p1')
    expect(verified.ok).toBe(true)
    expect(verified.matched).toBe(2)
    expect(verified.missingCount).toBe(0)
    expect(verified.mismatchedCount).toBe(0)
    expect(verified.attachments.count).toBe(1)
    expect(verified.attachments.matched).toBe(1)
  })

  it('detects a mutated nested value (negative docShape test)', async () => {
    const db = makeMemoryDb(sampleSourceDocs())
    await applyMigration(db, 'p1')
    const target = db.store.get('dev_p1/reader/config')
    target.value.nested.a = 999
    const verified = await verifyMigration(db, 'p1')
    expect(verified.ok).toBe(false)
    expect(verified.mismatchedCount).toBe(1)
    expect(verified.mismatched).toContain('dev_p1/reader/config')
  })

  it('re-running apply skips existing docs (idempotent)', async () => {
    const db = makeMemoryDb(sampleSourceDocs())
    await applyMigration(db, 'p1')
    const again = await applyMigration(db, 'p1')
    expect(again.toWrite).toBe(0)
    expect(again.added).toBe(0)
    expect(again.skippedExisting).toBe(2)
    expect(again.ok).toBe(true)
  })

  it('verify is not ok when sourceLive is 0', async () => {
    const db = makeMemoryDb([])
    const verified = await verifyMigration(db, 'p1')
    expect(verified.sourceLive).toBe(0)
    expect(verified.ok).toBe(false)
  })

  it('counts bulkDocs conflicts as skipped existing', async () => {
    const db = makeMemoryDb(sampleSourceDocs())
    db.bulkDocs = async (batch) =>
      batch.map((d) => ({ id: d._id, error: true, name: 'conflict', message: 'Document update conflict' }))
    const applied = await applyMigration(db, 'p1')
    expect(applied.added).toBe(0)
    expect(applied.conflictSkipped).toBe(2)
    expect(applied.skippedExisting).toBe(2)
    expect(applied.failedCount).toBe(0)
    expect(applied.ok).toBe(true)
  })
})

describe('copyDbDir path guard', () => {
  it('rejects dst equal to or around src (never deletes the source)', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'moyu-reader-v2-copydb-'))
    const src = path.join(base, 'db')
    fs.mkdirSync(src)
    fs.writeFileSync(path.join(src, 'data.ldb'), 'x')
    try {
      expect(() => copyDbDir(src, src, { force: true })).toThrow()
      expect(() => copyDbDir(src, path.join(src, 'nested'), { force: true })).toThrow()
      expect(() => copyDbDir(src, base, { force: true })).toThrow()
      expect(fs.existsSync(path.join(src, 'data.ldb'))).toBe(true)
    } finally {
      fs.rmSync(base, { recursive: true, force: true })
    }
  })

  it('still copies into a sibling directory and excludes LOCK', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'moyu-reader-v2-copydb-'))
    const src = path.join(base, 'db')
    const dst = path.join(base, 'copy')
    fs.mkdirSync(src)
    fs.writeFileSync(path.join(src, 'data.ldb'), 'abc')
    fs.writeFileSync(path.join(src, 'LOCK'), '')
    try {
      const r = copyDbDir(src, dst)
      expect(r.files).toBe(1)
      expect(r.skipped).toContain('LOCK')
      expect(fs.existsSync(path.join(dst, 'data.ldb'))).toBe(true)
    } finally {
      fs.rmSync(base, { recursive: true, force: true })
    }
  })
})
