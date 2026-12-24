// uTools 入口事件（onPluginEnter）→ 功能分发：文件导入 / 阅读器老板键。
import { importLocalPaths } from './importer'
import { setAutoUpdatePaused } from './autoUpdate'
import {
  changeChapter,
  changePage,
  closeReader,
  toggleAutoPage,
  toggleMoveMode,
  toggleReaderVisible,
} from './readerController'

let installed = false

/**
 * 文档：type='text' 时 payload 是「触发的功能指令名称」（即 plugin.json 的 cmds 文本）。
 * 用 payload 文本判断是上一页/下一页等指令；不再读未文档化的 action.cmd / action.value。
 */
function payloadText(action: Record<string, unknown>): string {
  return typeof action.payload === 'string' ? action.payload.toLowerCase() : ''
}

/** 文档：type='files' 时 payload 是 MatchFile[]（{isFile,isDirectory,name,path}）。也兼容 string[] 输入。 */
function filePathsOf(payload: unknown[]): string[] {
  const out: string[] = []
  for (const p of payload) {
    if (typeof p === 'string') {
      if (p) out.push(p)
      continue
    }
    if (!p || typeof p !== 'object') continue
    const f = p as Record<string, unknown>
    if (f.isDirectory === true) continue
    if (typeof f.path === 'string' && f.path) out.push(f.path)
  }
  return out
}

export function handlePluginEnter(action: unknown): void {
  if (!action || typeof action !== 'object') return
  setAutoUpdatePaused(false)
  const a = action as Record<string, unknown>
  const code = String(a.code ?? '')
  const type = String(a.type ?? '')
  const payload = a.payload

  // 文件关联（.txt/.epub/.mobi） → 导入本地书
  if (type === 'files' && Array.isArray(payload)) {
    const paths = filePathsOf(payload)
    if (paths.length) void importLocalPaths(paths)
    return
  }

  switch (code) {
    case 'secret-reader':
      // 打开主窗口（uTools 自己会做），无需额外动作
      return
    // my-* 是 moyu-reader-next 的原版 features code；旧 close-reader 等 code 继续兼容
    case 'my-close':
    case 'close-reader':
      closeReader()
      return
    case 'my-toggle':
    case 'toggle-reader':
      toggleReaderVisible()
      return
    case 'my-auto':
    case 'toggle-auto':
      toggleAutoPage()
      return
    case 'my-move':
    case 'toggle-move':
      toggleMoveMode()
      return
    case 'my-page':
    case 'change-page': {
      const text = payloadText(a)
      changePage(text.includes('prev') || text.includes('上一页') ? 'prev' : 'next')
      return
    }
    case 'my-chapter':
    case 'change-chapter': {
      const text = payloadText(a)
      changeChapter(text.includes('prev') || text.includes('上一章') ? 'prev' : 'next')
      return
    }
    default:
      return
  }
}

/** 注册 uTools 插件进入/退出事件（只注册一次）。 */
export function installPluginEvents(): void {
  if (installed) return
  try {
    const u = (window as any).utools
    if (!u || typeof u.onPluginEnter !== 'function') return
    u.onPluginEnter((action: unknown) => handlePluginEnter(action))
    u.onPluginOut?.(() => {
      /* 插件转后台：保持阅读器窗口存活（与原版行为一致）；在线目录检查周期翻倍 */
      setAutoUpdatePaused(true)
    })
    installed = true
  } catch (e) {
    console.error('installPluginEvents error', e)
  }
}

/** 测试用：清空「已注册」标记。 */
export function resetPluginEventsForTests(): void {
  installed = false
}
