// 在线书源引擎的聚合出口（独立 bundle：dist/source-api.js）。
// 由 node/preload.ts 通过 require('./source-api.js') 加载——preload 只保留文件读写 / 窗口 / TTS 的最小封装，
// 书源解析、HTTP 抓取、DOM 规则匹配、Legado JS 沙箱等业务逻辑都在这个独立模块里（便于审核阅读）。
export { searchOnline } from './source/search'
export { fetchOnlineInfo, clearMenuCache } from './source/index'
export { fetchOnlineChapter } from './source/content'
export { fetchOnlineMenus } from './source/menus'
export { httpGet, httpGetBuffer } from './source/http'
export { loadLegadoSources } from './source/legadojs'
export {
  legadoGetBookshelf,
  legadoGetBookshelfResult,
  legadoGetChapterList,
  legadoGetBookContent,
  legadoSaveBookProgress,
  legadoDeleteBook,
} from './legado'
