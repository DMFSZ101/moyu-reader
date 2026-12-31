import { beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { buildMainPushItems, continueBookMeta, isFreshQuickAction, parseQuickAction, pickContinueBook } from '../src/shared/main-push'
import type { Book } from '../src/shared/types'
import { consumeQuickAction } from '../src/main/quickActions'

function book(patch: Partial<Book> = {}): Book {
  return { id: 'b1', type: 'txt', name: '书', path: 'reader/b1/content0', progress: 0, ...patch }
}

const manifest = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8')) as any
const app = readFileSync(new URL('../src/main/App.vue', import.meta.url), 'utf8')
const preload = readFileSync(new URL('../node/preload.ts', import.meta.url), 'utf8')

describe('mainPush: buildMainPushItems', () => {
  it('empty shelf → single open/import item', () => {
    const items = buildMainPushItems([])
    expect(items).toHaveLength(1)
    expect(items[0].text).toContain('打开墨玉阅读')
    expect(items[0].icon).toBe('logo.png')
  })

  it('continues the most recently read book and includes chapter/progress', () => {
    const a = book({ id: 'a', name: '甲', lastReadAt: 100 })
    const b = book({ id: 'b', type: '在线', name: '乙', progress: 4, chapterCount: 100, lastReadAt: 999 })
    expect(pickContinueBook([a, b])?.id).toBe('b')
    expect(continueBookMeta(b)).toBe('第 5 章 · 已读 4%')
    const items = buildMainPushItems([a, b])
    expect(items[0].text).toBe('继续阅读《乙》 · 第 5 章 · 已读 4%')
    expect(items.some((x) => x.text.includes('有更新'))).toBe(false)
  })

  it('falls back to the first book when no lastReadAt and shows local percent', () => {
    const a = book({ id: 'a', name: '甲', progress: 50, textLength: 200 })
    const items = buildMainPushItems([a])
    expect(items[0].text).toBe('继续阅读《甲》 · 已读 25%')
  })

  it('adds update row only for followed books with newChapters > 0', () => {
    const b = book({ id: 'b', type: '在线', name: '乙', progress: 0, chapterCount: 10, onlineSync: { newChapters: 3 } })
    const c = book({ id: 'c', type: '在线', name: '丙', progress: 0, chapterCount: 10, onlineSync: { newChapters: 2, followed: false } })
    const items = buildMainPushItems([b, c])
    expect(items).toHaveLength(2)
    expect(items[1].text).toBe('有更新 1 本 · 查看更新书架')
  })
})

describe('mainPush: parseQuickAction / freshness / consume', () => {
  it('parses continue with book names containing punctuation', () => {
    expect(parseQuickAction('继续阅读《诡秘之主：第一部（上）》 · 已读 12%')).toEqual({
      kind: 'continue',
      bookName: '诡秘之主：第一部（上）',
    })
    expect(parseQuickAction('有更新 2 本 · 查看更新书架')).toEqual({ kind: 'updates' })
    expect(parseQuickAction('打开墨玉阅读 · 导入第一本书')).toEqual({ kind: 'open' })
    expect(parseQuickAction('随便什么')).toBeNull()
    expect(parseQuickAction('')).toBeNull()
  })

  it('freshness window is 30 seconds and future timestamps are rejected', () => {
    expect(isFreshQuickAction({ kind: 'updates', at: 1000 }, 1000)).toBe(true)
    expect(isFreshQuickAction({ kind: 'updates', at: 1000 }, 31_000)).toBe(true)
    expect(isFreshQuickAction({ kind: 'updates', at: 1000 }, 31_001)).toBe(false)
    expect(isFreshQuickAction({ kind: 'updates', at: 2000 }, 1000)).toBe(false)
    expect(isFreshQuickAction({ kind: 'nope', at: 1000 }, 1000)).toBe(false)
  })

  it('consumeQuickAction returns action once, clears it, and ignores expired entries', () => {
    const w: any = { __moyuQuickAction: { kind: 'updates', at: 1000 } }
    expect(consumeQuickAction(w, 1000)).toEqual({ kind: 'updates' })
    expect(w.__moyuQuickAction).toBeNull()
    expect(consumeQuickAction(w, 1000)).toBeNull()
    w.__moyuQuickAction = { kind: 'continue', bookName: '甲', at: 1000 }
    expect(consumeQuickAction(w, 999_999)).toBeNull()
    expect(w.__moyuQuickAction).toBeNull()
  })
})

describe('mainPush: manifest / App / preload wiring', () => {
  it('plugin.json adds an independent mainPush feature with ≤5 cmds and keeps secret-reader at 5', () => {
    const quick = manifest.features.find((f: any) => f.code === 'moyu-quick')
    expect(quick).toMatchObject({ mainPush: true })
    expect(quick.cmds).toEqual(['墨玉速读', '继续阅读'])
    expect(quick.cmds.length).toBeLessThanOrEqual(5)
    const main = manifest.features.find((f: any) => f.code === 'secret-reader')
    expect(main.cmds).toHaveLength(5)
    for (const f of manifest.features) expect(f.cmds.length).toBeLessThanOrEqual(5)
  })

  it('preload registers onMainPush and builds/selects quick actions; App consumes and shows updates', () => {
    expect(preload).toContain('onMainPush')
    expect(preload).toContain('buildMainPushItems')
    expect(preload).toContain('__moyuQuickAction')
    expect(app).toContain('consumeQuickAction')
    expect(app).toContain('showUpdates')
    expect(app).toMatch(/@share-card=/)
  })
})
