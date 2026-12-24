import { describe, expect, it } from 'vitest'
import path from 'node:path'
import {
  parseArgs,
  toShelfRow,
  sortShelfRows,
  toCsv,
  SHELF_COLUMNS,
  csvCell,
  namespaceCounts,
  isLocalType,
  defaultOutFile,
  DEFAULT_EXPORT_DIR,
} from '../scripts/export-shelf-list.mjs'

const online = { id: 'b1', name: '雪中悍刀行', kind: '武侠', type: '在线', progress: 507, chapterCount: 1005, source: { source_name: '五六中文网' }, path: 'https://x/1', onlineSync: { newChapters: 3 }, updateTime: '1700000000000' }
const local = { id: 'b2', name: 'accept-sample', type: 'txt', progress: 180, textLength: 265, localPath: 'C:\\x\\a.txt', lastReadAt: 1797915891679 }

describe('export-shelf-list script helpers', () => {
  it('parseArgs: defaults + flags', () => {
    expect(parseArgs([])).toMatchObject({ format: 'json', outDir: '', sort: 'progress', copy: true })
    expect(parseArgs(['--out', 'x.csv', '--format', 'all', '--sort', 'name', '--no-copy'])).toMatchObject({ out: 'x.csv', format: 'all', sort: 'name', copy: false })
    expect(parseArgs(['--out-dir', 'D:\\my-books']).outDir).toBe('D:\\my-books')
  })

  it('default output: json in a separate folder outside the plugin dir', () => {
    const f = defaultOutFile(new Date(2026, 11, 24))
    expect(path.basename(f)).toBe('shelf-list-2026-12-24.json')
    expect(path.dirname(f)).toBe(DEFAULT_EXPORT_DIR)
    expect(path.basename(DEFAULT_EXPORT_DIR)).toBe('moyu-reader-exports')
    expect(DEFAULT_EXPORT_DIR.includes('moyu-reader-v2')).toBe(false)
  })

  it('toShelfRow: online percent/detail/source/link/update', () => {
    const r = toShelfRow(online, 0)
    expect(r.书名).toBe('雪中悍刀行')
    expect(r.进度).toBe(50)
    expect(r.进度详情).toBe('507 / 1005 章')
    expect(r.有更新).toBe(3)
    expect(r.来源).toBe('五六中文网')
    expect(r.链接).toBe('https://x/1')
    expect(Object.keys(r)).toEqual(SHELF_COLUMNS)
  })

  it('toShelfRow: local uses textLength and localPath; isLocalType', () => {
    const r = toShelfRow(local, 4)
    expect(isLocalType('txt')).toBe(true)
    expect(r.进度).toBe(68)
    expect(r.进度详情).toBe('180 / 265 字')
    expect(r.来源).toBe('本地文件')
    expect(r.链接).toBe('C:\\x\\a.txt')
    expect(r.序号).toBe(5)
  })

  it('sortShelfRows progress desc / name', () => {
    const rows = [toShelfRow(online, 0), toShelfRow(local, 1)]
    expect(sortShelfRows(rows, 'progress')[0].书名).toBe('accept-sample')
    expect(sortShelfRows(rows, 'name').map((r) => r.书名)).toEqual(
      rows.map((r) => r.书名).sort((a, b) => a.localeCompare(b, 'zh-CN')),
    )
  })

  it('csv escaping + BOM + column header', () => {
    expect(csvCell('a,"b"')).toBe('"a,""b"""')
    const csv = toCsv([toShelfRow(online, 0)])
    expect(csv.startsWith('\uFEFF序号,书名,')).toBe(true)
    expect(csv).toContain('雪中悍刀行')
  })

  it('namespaceCounts counts reader/book per namespace, most first', () => {
    const c = namespaceCounts([
      { id: 'dev_a/reader/book/1' }, { id: 'dev_a/reader/book/2' }, { id: 'moyuread/reader/book/3' }, { id: 'dev_a/reader/config' },
    ])
    expect(c[0]).toEqual({ namespace: 'dev_a', count: 2 })
    expect(c[1]).toEqual({ namespace: 'moyuread', count: 1 })
  })
})
