import { describe, it, expect, beforeEach, vi } from 'vitest'
import { listBooks, saveBook, getBook, removeBook, getReaderConfig, saveReaderConfig, getTags, saveTags } from '../src/main/storage'
import { DEFAULT_READER_CONFIG } from '../src/shared/types'

const store = new Map<string, any>()

;(globalThis as any).window = {
  utools: {
    dbStorage: {
      getItem: (k: string) => store.get(k),
      setItem: (k: string, v: any) => {
        store.set(k, v)
      },
      removeItem: (k: string) => {
        store.delete(k)
      },
    },
    db: {
      allDocs: (prefix: string) =>
        [...store.entries()].filter(([k]) => k.startsWith(prefix)).map(([, v]) => ({ value: v })),
      remove: (k: string) => store.delete(k),
    },
  },
}

describe('storage', () => {
  beforeEach(() => store.clear())

  it('save/list/get book', () => {
    const b: any = { id: '1', type: 'txt', name: 'A', path: 'reader/1/content0', progress: 0, updateTime: 1 }
    saveBook(b)
    expect(listBooks().length).toBe(1)
    expect(getBook('1')?.name).toBe('A')
  })

  it('getBook returns null for a missing id', () => {
    expect(getBook('missing')).toBeNull()
  })

  it('listBooks only reads the reader/book/ prefix (ignores reader/book-tags)', () => {
    saveTags(['全部', '武侠'])
    expect(listBooks()).toEqual([])
    saveBook({ id: '1', type: 'txt', name: 'A', path: 'reader/1/content0', progress: 0 } as any)
    expect(listBooks().map(b => b.id)).toEqual(['1'])
  })

  it('removeBook removes all content chunks of a multi-chunk book', () => {
    store.set('reader/2/content0', 'chunk 0')
    store.set('reader/2/content1', 'chunk 1')
    saveBook({ id: '2', type: 'txt', name: 'B', path: 'reader/2/content0,reader/2/content1', progress: 0 } as any)

    expect(store.has('reader/2/content0')).toBe(true)
    expect(store.has('reader/2/content1')).toBe(true)

    removeBook('2')

    expect(store.has('reader/2/content0')).toBe(false)
    expect(store.has('reader/2/content1')).toBe(false)
    expect(store.has('reader/book/2')).toBe(false)
    expect(listBooks().length).toBe(0)
  })

  it('removeBook removes the cover', () => {
    store.set('reader/3/cover', [1, 2, 3])
    saveBook({ id: '3', type: 'txt', name: 'C', path: 'reader/3/content0', cover: 'reader/3/cover', progress: 0 } as any)

    expect(store.has('reader/3/cover')).toBe(true)

    removeBook('3')

    expect(store.has('reader/3/cover')).toBe(false)
  })

  it('removeBook removes cache, menu-cache and book-source-list', () => {
    store.set('reader/3/cache', 'cache')
    store.set('reader/3/menu-cache', 'menu-cache')
    store.set('reader/3/book-source-list', [{ source_name: 's' }])
    saveBook({ id: '3', type: 'txt', name: 'C', path: 'reader/3/content0', progress: 0 } as any)

    expect(store.has('reader/3/cache')).toBe(true)
    expect(store.has('reader/3/menu-cache')).toBe(true)
    expect(store.has('reader/3/book-source-list')).toBe(true)

    removeBook('3')

    expect(store.has('reader/3/cache')).toBe(false)
    expect(store.has('reader/3/menu-cache')).toBe(false)
    expect(store.has('reader/3/book-source-list')).toBe(false)
  })

  it('removeBook does not delete path entries for 在线/阅读 books (path is a URL)', () => {
    for (const [id, type] of [['4', '在线'], ['5', '阅读']] as const) {
      const url = `https://example.com/book/${id}`
      store.set(url, 'cached url doc')
      store.set(`reader/${id}/cache`, 'cache')
      store.set(`reader/${id}/menu-cache`, 'menu-cache')
      store.set(`reader/${id}/book-source-list`, [])
      saveBook({ id, type, name: 'online', path: url, progress: 0 } as any)

      removeBook(id)

      expect(store.has(url)).toBe(true)
      expect(store.has(`reader/${id}/cache`)).toBe(false)
      expect(store.has(`reader/${id}/menu-cache`)).toBe(false)
      expect(store.has(`reader/${id}/book-source-list`)).toBe(false)
      expect(store.has(`reader/book/${id}`)).toBe(false)
    }
  })

  it('removeBook on a missing id is a no-op', () => {
    store.set('reader/book/9', { id: '9', type: 'txt', name: 'other', path: 'reader/9/content0', progress: 0 })
    expect(() => removeBook('missing')).not.toThrow()
    expect(store.has('reader/book/9')).toBe(true)
  })

  it('removeBook logs when db.remove reports ok === false', () => {
    const db = (globalThis as any).window.utools.db
    const original = db.remove
    db.remove = () => ({ ok: false })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      saveBook({ id: '6', type: 'txt', name: 'D', path: 'reader/6/content0', cover: 'reader/6/cover', progress: 0 } as any)
      removeBook('6')
      expect(spy).toHaveBeenCalled()
    } finally {
      db.remove = original
      spy.mockRestore()
    }
  })

  it('reader config merges a partial stored config over defaults', () => {
    store.set('reader/config', { fontSize: 16 })
    const c = getReaderConfig()
    expect(c.fontSize).toBe(16)
    expect(c.fontFamily).toBe(DEFAULT_READER_CONFIG.fontFamily)
    expect(c.fontFamily).toBe('default')
  })

  it('reader config falls back to defaults when missing', () => {
    expect(store.has('reader/config')).toBe(false)
    expect(getReaderConfig()).toEqual(DEFAULT_READER_CONFIG)
  })

  it('reader config falls back to defaults when stored value is not an object', () => {
    store.set('reader/config', 'garbage')
    expect(getReaderConfig()).toEqual(DEFAULT_READER_CONFIG)
    expect(getReaderConfig().fontSize).toBe(13)
  })

  it('saveReaderConfig round trips', () => {
    saveReaderConfig({ ...DEFAULT_READER_CONFIG, fontSize: 20 })
    expect(getReaderConfig().fontSize).toBe(20)
  })

  it('tags default and round trip', () => {
    expect(getTags()).toEqual(['全部'])
    saveTags(['全部', '武侠'])
    expect(getTags()).toEqual(['全部', '武侠'])
  })

  it('saveBook deep-clones a Proxy-nested book so dbStorage.setItem can structuredClone (online reader blank bug)', () => {
    // 在线书的 source 是嵌套对象：books = ref(listBooks()) 深响应式下它是 Vue reactive Proxy。
    // 浅展开 {...book} 仍带 Proxy；utools.dbStorage.setItem 走 ipcSendSync structured clone → 抛
    // "An object could not be cloned."。这里用 structuredClone 模拟 setItem 的克隆检查。
    const book: any = {
      id: 'p1',
      type: '在线',
      name: 'Proxy 书',
      path: 'https://x/book',
      progress: 0,
      source: new Proxy({ source_name: '源', source_url: 'https://x' }, {}),
    }
    expect(() => structuredClone(book)).toThrow()
    const ds = (globalThis as any).window.utools.dbStorage
    const original = ds.setItem
    ds.setItem = (k: string, v: any) => {
      structuredClone(v)
      store.set(k, v)
    }
    try {
      expect(() => saveBook(book)).not.toThrow()
    } finally {
      ds.setItem = original
    }
    expect(store.get('reader/book/p1').source).toEqual({ source_name: '源', source_url: 'https://x' })
    expect(store.get('reader/book/p1')).not.toBe(book)
  })

  it('saveReaderConfig / saveTags also plain-clone Proxy inputs before setItem', () => {
    const ds = (globalThis as any).window.utools.dbStorage
    const original = ds.setItem
    ds.setItem = (k: string, v: any) => {
      structuredClone(v)
      store.set(k, v)
    }
    try {
      expect(() => saveReaderConfig(new Proxy({ ...DEFAULT_READER_CONFIG, fontSize: 20 }, {}))).not.toThrow()
      expect(() => saveTags(new Proxy(['全部', '武侠'], {}))).not.toThrow()
    } finally {
      ds.setItem = original
    }
    expect(getReaderConfig().fontSize).toBe(20)
    expect(getTags()).toEqual(['全部', '武侠'])
  })
})
