// 主窗口 <-> 阅读器窗口 的 IPC 消息协议（通道名沿用 ping/pong 语义，但消息形状重写）
// 走法：主窗口 preload 的 sendReaderMessage(win, msg) → win.webContents.send('ping', msg)
//       阅读器 preload receiveMsg(cb) ← ipcRenderer.on('ping', (_e, msg) => cb(msg))
//       阅读器 preload sendMsg(msg) → utools.sendToParent('pong', msg)
//       主窗口 preload onReaderMessage(cb) ← ipcRenderer.on('pong', (_e, msg) => cb(msg))

export interface ReaderInitMsg {
  kind: 'init'
  config: import('./types').ReaderConfig
  bookType: string
}

export interface ReaderContentMsg {
  kind: 'content'
  text: string
  /** 0-100 的百分比，直接显示在右下角 */
  percent: number
  /** 'next' | 'prev' | 'jump' | 'init' —— 让阅读器知道该从开头还是结尾开始排版 */
  dir: 'next' | 'prev' | 'jump' | 'init'
  /** 当前章节标题（顶部「标题 · 1/3」章节行）；没有章节信息时缺省 */
  chapterTitle?: string
  /** 当前章节序号（0 起）—— 顶部显示为 chapterIndex + 1 */
  chapterIndex?: number
  /** 章节总数（顶部显示「（1 / 4）」） */
  chapterCount?: number
}

export interface ReaderHideMsg {
  kind: 'visible'
  visible: boolean
}

export interface ReaderAutoPageMsg {
  kind: 'autoPage'
  on: boolean
}

export interface ReaderTipMsg {
  kind: 'tip'
  text: string
  ms?: number
}

export interface ReaderLoadingMsg {
  kind: 'loading'
  show: boolean
  text?: string
}

export interface ReaderMoveMsg {
  kind: 'move'
  isMove: boolean
}

/** pageShown 之后补发的准确百分比（prev 的 content.percent 按切片起点算，页首要到 pageShown 才知道）。 */
export interface ReaderPercentMsg {
  kind: 'percent'
  percent: number
}

/** 阅读器 AI 动作：划词解释 / 本章速览 / 前情提要 */
export type ReaderAiAction = 'explain' | 'chapterSummary' | 'recap'

/** 阅读器 → 主窗口：请求一次 AI（主窗口的 utools.ai 来跑）。 */
export interface ReaderAiRequestMsg {
  kind: 'aiRequest'
  /** 请求 id：回包（aiStream / aiResult）按 id 对应；也用于 aiCancel */
  id: string
  action: ReaderAiAction
  /** 选中的文字（action = explain） */
  selection?: string
  /** 选中处前后文片段（action = explain，来自当前页 textContent） */
  context?: string
  /** 当前章节标题（菜单展示 / prompt 用） */
  chapterTitle?: string
}

/** 阅读器 → 主窗口：取消进行中的 AI 请求（Esc / 关闭面板 / 发了新请求）。 */
export interface ReaderAiCancelMsg {
  kind: 'aiCancel'
  id: string
}

/** 主窗口 → 阅读器：AI 流式文本（text 是到当前为止的全文，可直接渲染）。 */
export interface ReaderAiStreamMsg {
  kind: 'aiStream'
  id: string
  text: string
}

/** 主窗口 → 阅读器：AI 最终结果（成功 text；失败 error 代码 + message 文案）。 */
export interface ReaderAiResultMsg {
  kind: 'aiResult'
  id: string
  ok: boolean
  text?: string
  /** disabled | unsupported | empty | no-session | bad-action | error | ... */
  error?: string
  message?: string
  cached?: boolean
}

export type MainToReaderMsg =
  | ReaderInitMsg
  | ReaderContentMsg
  | ReaderHideMsg
  | ReaderAutoPageMsg
  | ReaderTipMsg
  | ReaderLoadingMsg
  | ReaderMoveMsg
  | ReaderPercentMsg
  | ReaderAiStreamMsg
  | ReaderAiResultMsg

export interface ReaderPageShownMsg {
  kind: 'pageShown'
  /** 本页实际消费的原文字符数 */
  count: number
  /** 与收到的 content.dir 对应 */
  dir: string
}

export interface ReaderTurnMsg {
  kind: 'turn'
  dir: 'next' | 'prev' | 'nextChapter' | 'prevChapter'
  /** 用户按键时的原始按钮（仅供调试） */
  by?: 'keyboard' | 'mouse' | 'wheel' | 'auto'
}

export interface ReaderJumpMsg {
  kind: 'jump'
  percent: number
}

export interface ReaderBoundsMsg {
  kind: 'bounds'
  x?: number
  y?: number
  width?: number
  height?: number
  onlyPosition?: boolean
}

export interface ReaderMinimizeMsg {
  kind: 'minimize' | 'recovery'
}

export interface ReaderDragMsg {
  kind: 'drag'
  phase: 'start' | 'end' | 'move'
  x?: number
  y?: number
  isMinimize?: boolean
}

export type ReaderToMainMsg =
  | ReaderPageShownMsg
  | ReaderTurnMsg
  | ReaderJumpMsg
  | ReaderBoundsMsg
  | ReaderMinimizeMsg
  | ReaderDragMsg
  | ReaderAiRequestMsg
  | ReaderAiCancelMsg
