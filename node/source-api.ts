// 在线书源引擎 · 小调度壳（dist/source-api.js，几 KB）
// 书源解析 / HTTP(含编码转换) / Legado JS 各自是独立按需加载的子 bundle：
//   source-bundle-search.mjs  searchOnline
//   source-bundle-reader.mjs  fetchOnlineInfo / fetchOnlineChapter / fetchOnlineMenus
//   source-bundle-http.mjs    httpGet / httpGetBuffer
//   source-bundle-legado.mjs  loadLegadoSources / legado* 同步客户端
// 只有第一次调用某一类能力时才 require 对应 bundle —— preload 启动不再解析 2MB。

const loaded: Record<string, any> = {}

async function loadMod(kind: 'search' | 'reader' | 'http' | 'legado' | 'localBook'): Promise<any> {
  if (loaded[kind]) return loaded[kind]
  if (typeof process !== 'undefined' && process.env && process.env.VITEST) {
    // vitest 只认 TS 入口：走动态 import（Vite 解析）
    switch (kind) {
      case 'search':
        loaded[kind] = await import('./source-bundle-search')
        break
      case 'reader':
        loaded[kind] = await import('./source-bundle-reader')
        break
      case 'http':
        loaded[kind] = await import('./source-bundle-http')
        break
      case 'legado':
        loaded[kind] = await import('./source-bundle-legado')
        break
      case 'localBook':
        loaded[kind] = await import('./local-book-api')
        break
    }
    return loaded[kind]
  }
  switch (kind) {
    case 'search':
      // @ts-ignore -- 构建产物是 .mjs（esbuild code splitting），tsconfig 只解析 .ts
      loaded[kind] = await import('./source-bundle-search.mjs')
      break
    case 'reader':
      // @ts-ignore -- 构建产物是 .mjs（esbuild code splitting），tsconfig 只解析 .ts
      loaded[kind] = await import('./source-bundle-reader.mjs')
      break
    case 'http':
      // @ts-ignore -- 构建产物是 .mjs（esbuild code splitting），tsconfig 只解析 .ts
      loaded[kind] = await import('./source-bundle-http.mjs')
      break
    case 'legado':
      // @ts-ignore -- 构建产物是 .mjs（esbuild code splitting），tsconfig 只解析 .ts
      loaded[kind] = await import('./source-bundle-legado.mjs')
      break
    case 'localBook':
      // @ts-ignore -- 构建产物是 .mjs（esbuild code splitting），tsconfig 只解析 .ts
      loaded[kind] = await import('./local-book-api.mjs')
      break
  }
  return loaded[kind]
}

export async function searchOnline(...args: any[]): Promise<any> {
  return (await loadMod('search')).searchOnline(...args)
}
export async function fetchOnlineInfo(...args: any[]): Promise<any> {
  return (await loadMod('reader')).fetchOnlineInfo(...args)
}
export async function fetchOnlineChapter(...args: any[]): Promise<any> {
  return (await loadMod('reader')).fetchOnlineChapter(...args)
}
export async function fetchOnlineMenus(...args: any[]): Promise<any> {
  return (await loadMod('reader')).fetchOnlineMenus(...args)
}
export async function httpGet(...args: any[]): Promise<any> {
  return (await loadMod('http')).httpGet(...args)
}
export async function httpGetBuffer(...args: any[]): Promise<any> {
  return (await loadMod('http')).httpGetBuffer(...args)
}
export async function loadLegadoSources(...args: any[]): Promise<any> {
  return (await loadMod('legado')).loadLegadoSources(...args)
}
export async function legadoGetBookshelf(...args: any[]): Promise<any> {
  return (await loadMod('legado')).legadoGetBookshelf(...args)
}
export async function legadoGetBookshelfResult(...args: any[]): Promise<any> {
  return (await loadMod('legado')).legadoGetBookshelfResult(...args)
}
export async function legadoGetChapterList(...args: any[]): Promise<any> {
  return (await loadMod('legado')).legadoGetChapterList(...args)
}
export async function legadoGetBookContent(...args: any[]): Promise<any> {
  return (await loadMod('legado')).legadoGetBookContent(...args)
}
export async function legadoSaveBookProgress(...args: any[]): Promise<any> {
  return (await loadMod('legado')).legadoSaveBookProgress(...args)
}
export async function legadoDeleteBook(...args: any[]): Promise<any> {
  return (await loadMod('legado')).legadoDeleteBook(...args)
}
/** 清空 node 侧内存目录缓存（memo 放在 globalThis 共享，避免调度壳 import 整包） */
export function clearMenuCache(): void {
  try {
    ;(globalThis as any).__moyuMenuMemo?.clear()
  } catch {
    /* ignore */
  }
}

export async function parseLocalBook(...args: any[]): Promise<any> {
  return (await loadMod('localBook')).parseLocalBook(...args)
}
