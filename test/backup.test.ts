import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BACKUP_APP,
  BACKUP_VERSION,
  backupFileName,
  buildBackup,
  collectBackup,
  exportBackup,
  fromBase64,
  getBackupOverview,
  importBackup,
  toBase64,
  validateBackup,
} from '../src/main/backup'
import { LEGADO_SYNC_URLS_KEY } from '../src/main/legadoSync'

let docs: Map<string, any>
let attachments: Map<string, any>
let saveTextFile: ReturnType<typeof vi.fn>

function installUtools(): void {
  const dbStorage = {
    getItem: (k: string) => docs.get(k)?.value,
    setItem: (k: string, v: any) => {
      const cur = docs.get(k) || { _id: k }
      docs.set(k, { ...cur, value: v })
    },
    removeItem: (k: string) => docs.delete(k),
  }
  const db = {
    allDocs: (prefix: string) => [...docs.values()].filter((d) => String(d._id ?? '').startsWith(prefix)),
    get: (id: string) => docs.get(id) ?? null,
    remove: (id: string) => {
      const existed = docs.has(id) || attachments.has(id)
      docs.delete(id)
      attachments.delete(id)
      return existed ? { ok: true } : { ok: false, error: true, name: 'not_found' }
    },
    getAttachment: vi.fn((id: string) => attachments.get(id) ?? null),
    getAttachmentType: vi.fn((id: string) => {
      const a = attachments.get(id) as any
      return a && typeof a === 'object' && typeof a.type === 'string' ? a.type : null
    }),
    postAttachment: (id: string, data: any, type: string) => {
      // uTools 附件只能创建不能更新：已有附件时再次 postAttachment 会失败
      if (attachments.has(id)) return { ok: false, error: true, message: '附件只能创建不能更新' }
      attachments.set(id, { data, type })
      return { ok: true }
    },
    put: (doc: any) => {
      docs.set(doc._id, doc)
      return { ok: true }
    },
  }
  ;(globalThis as any).window = {
    utools: { dbStorage, db },
    api: { saveTextFile },
  }
}

beforeEach(() => {
  docs = new Map()
  attachments = new Map()
  saveTextFile = vi.fn(async (_text: string, _opts?: any) => ({
    ok: true,
    canceled: false,
    path: 'D:/picked.json',
    error: '',
  }))
  installUtools()
})

describe('backup: buildBackup', () => {
  it('collects docs, strips _rev and counts attachments', () => {
    const b = buildBackup(
      [
        { _id: 'reader/book/1', _rev: '1-a', value: { id: '1', name: 'A' }, extra: 'keep' },
        {
          _id: 'reader/1/content0',
          _attachments: { content0: { content_type: 'text/plain', data: 'aGVsbG8=' } },
        },
        { value: 'no-id' },
        null,
      ],
      new Date('2026-12-18T03:00:00.000Z'),
    )
    expect(b.app).toBe(BACKUP_APP)
    expect(b.version).toBe(BACKUP_VERSION)
    expect(b.exportedAt).toBe('2026-12-18T03:00:00.000Z')
    expect(b.docs.map((d) => d._id)).toEqual(['reader/book/1', 'reader/1/content0'])
    expect((b.docs[0] as any)._rev).toBeUndefined()
    expect((b.docs[0] as any).extra).toBe('keep')
    expect(b.docs[1]._attachments?.content0.data).toBe('aGVsbG8=')
    expect(b.meta).toEqual({ docCount: 2, attachmentCount: 1 })
  })

  it('dedupes by _id and drops invalid attachment entries', () => {
    const b = buildBackup([
      { _id: 'a', value: 1 },
      { _id: 'a', value: 2 },
      { _id: 'b', _attachments: { x: { content_type: 'text/plain' } } },
    ])
    expect(b.docs).toEqual([{ _id: 'a', value: 1 }, { _id: 'b' }])
    expect(b.meta.attachmentCount).toBe(0)
  })
})

describe('backup: base64 helpers', () => {
  it('round trips utf8 text and byte arrays', () => {
    const text = '你好, backing up'
    expect(fromBase64(toBase64(text))).toBeInstanceOf(Uint8Array)
    expect(Buffer.from(fromBase64(toBase64(text))).toString('utf8')).toBe(text)
    expect(Buffer.from(fromBase64(toBase64(new Uint8Array([1, 2, 3, 255])))).toString('base64'))
      .toBe('AQID/w==')
  })

  it('handles empty and garbage inputs', () => {
    expect(toBase64(null)).toBe('')
    expect(Array.from(fromBase64(''))).toEqual([])
  })
})

describe('backup: validateBackup', () => {
  const good = { app: BACKUP_APP, version: 1, exportedAt: '', docs: [{ _id: 'reader/book/1', value: 1 }] }

  it('accepts an object and a JSON string', () => {
    expect(validateBackup(good).ok).toBe(true)
    expect(validateBackup(JSON.stringify(good)).ok).toBe(true)
  })

  it('rejects non-JSON / non-object / wrong app / missing docs', () => {
    expect(validateBackup('{nope').ok).toBe(false)
    expect(validateBackup(null).ok).toBe(false)
    expect(validateBackup({ ...good, app: 'other' }).ok).toBe(false)
    expect(validateBackup({ app: BACKUP_APP }).ok).toBe(false)
  })

  it('rejects a doc without _id and versions newer than supported', () => {
    expect(validateBackup({ ...good, docs: [{ value: 1 }] }).ok).toBe(false)
    expect(validateBackup({ ...good, version: BACKUP_VERSION + 1 }).ok).toBe(false)
  })

  it('rejects doc ids outside BACKUP_PREFIXES (except the Legado sync-urls key)', () => {
    expect(validateBackup({ ...good, docs: [{ _id: 'other/unrelated', value: 1 }] }).ok).toBe(false)
    expect(validateBackup({ ...good, docs: [{ _id: 'reader/book/1', value: 1 }] }).ok).toBe(true)
    expect(validateBackup({ ...good, docs: [{ _id: 'ui/mask', value: 1 }] }).ok).toBe(true)
    expect(validateBackup({ ...good, docs: [{ _id: 'settings/legado', value: 1 }] }).ok).toBe(true)
    expect(validateBackup({ ...good, docs: [{ _id: LEGADO_SYNC_URLS_KEY, value: ['u1'] }] }).ok).toBe(true)
  })

  it('returns normalized docs and drops duplicate ids', () => {
    const r = validateBackup({ ...good, docs: [good.docs[0], good.docs[0], { _id: 'reader/book/2', value: 'v' }] })
    expect(r.ok).toBe(true)
    expect(r.backup!.docs.map((d) => d._id)).toEqual(['reader/book/1', 'reader/book/2'])
    expect(r.backup!.meta).toEqual({ docCount: 2, attachmentCount: 0 })
  })
})

describe('backup: backupFileName', () => {
  it('builds a local-time file name', () => {
    expect(backupFileName(new Date(2026, 11, 18, 3, 4, 5))).toBe('moyu-reader-backup-20261218-030405.json')
    expect(backupFileName(new Date(2027, 0, 2, 23, 59, 59))).toBe('moyu-reader-backup-20270102-235959.json')
  })
})

describe('backup: collectBackup / overview', () => {
  it('collects reader/ + ui/ + settings/ docs and inlines attachments as base64', () => {
    docs.set('reader/book/1', { _id: 'reader/book/1', value: { id: '1', name: 'A' } })
    docs.set('reader/1/content0', { _id: 'reader/1/content0', _attachments: { content0: { content_type: 'text/plain', length: 5 } } })
    docs.set('ui/reading-stats', { _id: 'ui/reading-stats', value: { days: {} } })
    docs.set('settings/legado', { _id: 'settings/legado', value: { url: 'http://x' } })
    docs.set('other/unrelated', { _id: 'other/unrelated', value: 1 })
    attachments.set('reader/1/content0', new Uint8Array(Buffer.from('hello')))
    docs.set(LEGADO_SYNC_URLS_KEY, { _id: LEGADO_SYNC_URLS_KEY, value: ['u1'] })

    const b = collectBackup(new Date('2026-12-18T00:00:00.000Z'))
    const ids = b.docs.map((d) => d._id).sort()
    expect(ids).toContain('reader/book/1')
    expect(ids).toContain('ui/reading-stats')
    expect(ids).toContain('settings/legado')
    expect(ids).toContain(LEGADO_SYNC_URLS_KEY)
    expect(ids).not.toContain('other/unrelated')
    const content = b.docs.find((d) => d._id === 'reader/1/content0')!
    expect(content._attachments?.content0.data).toBe(toBase64(new Uint8Array(Buffer.from('hello'))))
    expect(content._attachments?.content0.content_type).toBe('text/plain')
  })

  it('calls the documented getAttachment(id) with one argument and getAttachmentType for content_type', () => {
    docs.set('reader/1/content0', { _id: 'reader/1/content0', _attachments: { content0: { content_type: 'text/plain', length: 5 } } })
    attachments.set('reader/1/content0', { data: new Uint8Array(Buffer.from('hello')), type: 'text/markdown' })
    const b = collectBackup()
    const db = (globalThis as any).window.utools.db
    expect(db.getAttachment).toHaveBeenCalledWith('reader/1/content0')
    expect(db.getAttachment.mock.calls.every((c: any[]) => c.length === 1)).toBe(true)
    expect(db.getAttachmentType).toHaveBeenCalledWith('reader/1/content0')
    const content = b.docs.find((d) => d._id === 'reader/1/content0')!
    expect(content._attachments?.content0.content_type).toBe('text/markdown')
    expect(content._attachments?.content0.data).toBe(toBase64(new Uint8Array(Buffer.from('hello'))))
  })

  it('keeps an attachment doc (sans attachments) when getAttachment returns null', () => {
    docs.set('reader/1/content0', { _id: 'reader/1/content0', _attachments: { content0: { content_type: 'text/plain', length: 5 } } })
    const b = collectBackup()
    expect(b.docs.map((d) => d._id)).toContain('reader/1/content0')
    expect(b.docs.find((d) => d._id === 'reader/1/content0')!._attachments).toBeUndefined()
  })

  it('getBackupOverview counts docs / books / attachments without reading their body', () => {
    docs.set('reader/book/1', { _id: 'reader/book/1', value: { id: '1' } })
    docs.set('reader/book/2', { _id: 'reader/book/2', value: { id: '2' } })
    docs.set('reader/1/content0', { _id: 'reader/1/content0', _attachments: { content0: { length: 1000 } } })
    const o = getBackupOverview()
    expect(o.bookCount).toBe(2)
    expect(o.docCount).toBe(3)
    expect(o.attachmentCount).toBe(1)
    expect(o.estimatedBytes).toBeGreaterThanOrEqual(1000)
  })

  it('getBackupOverview includes the extra Legado sync-urls key that collectBackup adds', () => {
    docs.set('reader/book/1', { _id: 'reader/book/1', value: { id: '1' } })
    docs.set(LEGADO_SYNC_URLS_KEY, { _id: LEGADO_SYNC_URLS_KEY, value: ['u1'] })
    expect(getBackupOverview().docCount).toBe(2)
  })
})

describe('backup: exportBackup', () => {
  it('writes the JSON backup via window.api.saveTextFile (preload owns the save dialog)', async () => {
    docs.set('reader/book/1', { _id: 'reader/book/1', value: { id: '1', name: 'A' } })
    saveTextFile.mockResolvedValue({ ok: true, canceled: false, path: 'D:/bk.json', error: '' })
    const res = await exportBackup({ now: new Date(2026, 11, 18, 3, 0, 0) })
    expect(res.ok).toBe(true)
    expect(res.path).toBe('D:/bk.json')
    expect(res.docCount).toBe(1)
    expect(saveTextFile).toHaveBeenCalledTimes(1)
    const text = saveTextFile.mock.calls[0][0] as string
    expect(validateBackup(text).ok).toBe(true)
    expect(JSON.parse(text).app).toBe(BACKUP_APP)
    const opts = saveTextFile.mock.calls[0][1] as any
    expect(opts.kind).toBe('json')
    expect(opts.defaultName).toContain('moyu-reader-backup-')
  })

  it('treats canceled saveTextFile as canceled', async () => {
    saveTextFile.mockResolvedValue({ ok: false, canceled: true, path: '', error: '' })
    const res = await exportBackup()
    expect(res.canceled).toBe(true)
    expect(res.ok).toBe(false)
    saveTextFile.mockResolvedValue({ ok: true, canceled: false, path: 'D:/picked.json', error: '' })
    const res2 = await exportBackup()
    expect(res2.ok).toBe(true)
    expect(saveTextFile).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ kind: 'json' }))
  })

  it('reports saveTextFile failure', async () => {
    saveTextFile.mockResolvedValue({ ok: false, canceled: false, path: '', error: '写入文件失败：EACCES' })
    const res = await exportBackup()
    expect(res.ok).toBe(false)
    expect(res.error).toContain('写入')
  })
})

describe('backup: importBackup', () => {
  it('restores value docs and attachments', () => {
    const backup = JSON.stringify({
      app: BACKUP_APP,
      version: 1,
      exportedAt: '',
      docs: [
        { _id: 'reader/book/1', value: { id: '1', name: 'A' } },
        { _id: 'reader/1/content0', _attachments: { content0: { content_type: 'text/plain', data: toBase64('hello') } } },
      ],
    })
    const res = importBackup(backup)
    expect(res.ok).toBe(true)
    expect(res.imported).toBe(2)
    expect(res.attachments).toBe(1)
    expect(docs.get('reader/book/1').value).toEqual({ id: '1', name: 'A' })
    expect(attachments.get('reader/1/content0').data).toBeInstanceOf(Uint8Array)
    expect(Buffer.from(attachments.get('reader/1/content0').data).toString('utf8')).toBe('hello')
  })

  it('recreates an existing attachment doc (attachments are create-only) instead of silently failing', () => {
    docs.set('reader/1/content0', { _id: 'reader/1/content0', _attachments: { content0: { content_type: 'text/plain' } } })
    attachments.set('reader/1/content0', { data: new Uint8Array(Buffer.from('旧正文')), type: 'text/plain' })
    const backup = JSON.stringify({
      app: BACKUP_APP,
      version: 1,
      exportedAt: '',
      docs: [{ _id: 'reader/1/content0', _attachments: { content0: { content_type: 'text/plain', data: toBase64('新正文') } } }],
    })
    const res = importBackup(backup)
    expect(res.ok).toBe(true)
    expect(res.attachments).toBe(1)
    expect(Buffer.from(attachments.get('reader/1/content0').data).toString('utf8')).toBe('新正文')
  })

  it('reports per-doc error details when postAttachment fails', () => {
    const db = (globalThis as any).window.utools.db
    db.postAttachment = () => ({ ok: false, error: true, message: 'boom' })
    const backup = JSON.stringify({
      app: BACKUP_APP,
      version: 1,
      exportedAt: '',
      docs: [{ _id: 'reader/1/content0', _attachments: { content0: { content_type: 'text/plain', data: toBase64('hello') } } }],
    })
    const res = importBackup(backup)
    expect(res.ok).toBe(false)
    expect(res.imported).toBe(0)
    expect(res.attachments).toBe(0)
    expect(res.errors.some((e) => e.includes('reader/1/content0') && e.includes('boom'))).toBe(true)
  })

  it('treats a null / undefined db.put DbResult as a failure', () => {
    const db = (globalThis as any).window.utools.db
    const backup = JSON.stringify({
      app: BACKUP_APP,
      version: 1,
      exportedAt: '',
      docs: [{ _id: 'reader/book/1' }],
    })
    db.put = () => null
    let res = importBackup(backup)
    expect(res.ok).toBe(false)
    expect(res.imported).toBe(0)
    expect(res.errors.some((e) => e.includes('reader/book/1'))).toBe(true)

    db.put = () => undefined
    res = importBackup(backup)
    expect(res.ok).toBe(false)
    expect(res.imported).toBe(0)
  })

  it('treats a null db.remove DbResult as a failure for attachment docs', () => {
    docs.set('reader/1/content0', { _id: 'reader/1/content0', _attachments: { content0: { content_type: 'text/plain' } } })
    const db = (globalThis as any).window.utools.db
    db.remove = () => null
    const backup = JSON.stringify({
      app: BACKUP_APP,
      version: 1,
      exportedAt: '',
      docs: [{ _id: 'reader/1/content0', _attachments: { content0: { content_type: 'text/plain', data: toBase64('hello') } } }],
    })
    const res = importBackup(backup)
    expect(res.ok).toBe(false)
    expect(res.errors.some((e) => e.includes('reader/1/content0'))).toBe(true)
  })

  it('rejects an invalid backup without writing anything', () => {
    const res = importBackup('not json')
    expect(res.ok).toBe(false)
    expect(res.imported).toBe(0)
    expect(docs.size).toBe(0)
  })

  it('round trips collectBackup → text → importBackup', () => {
    docs.set('reader/book/1', { _id: 'reader/book/1', value: { id: '1', name: 'A' } })
    docs.set('reader/1/content0', { _id: 'reader/1/content0', _attachments: { content0: { content_type: 'text/plain' } } })
    attachments.set('reader/1/content0', new Uint8Array(Buffer.from('全书正文')))
    const text = JSON.stringify(collectBackup())
    docs.clear()
    attachments.clear()
    const res = importBackup(text)
    expect(res.ok).toBe(true)
    expect(docs.get('reader/book/1').value).toEqual({ id: '1', name: 'A' })
    expect(Buffer.from(attachments.get('reader/1/content0').data).toString('utf8')).toBe('全书正文')
  })
})
