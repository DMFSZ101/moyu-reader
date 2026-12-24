import type { PreloadApi } from './shared/types'

declare global {
  interface Window {
    /** preload.js 暴露的 Node 能力 */
    api: PreloadApi
    /** 阅读器窗口 preload 暴露的桥接 API */
    bookServices?: ReaderBridge
    /** uTools 注入的全局 API */
    utools: any
  }
}

export interface ReaderBridge {
  receiveMsg(cb: (msg: any) => void): void
  sendMsg(msg: any): void
  chineseChange?(toSimple: boolean, text: string): string
}

export {}
