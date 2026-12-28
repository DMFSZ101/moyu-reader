// 墨玉 · TTS 朗读
//
// 用 Web Speech API（window.speechSynthesis + SpeechSynthesisUtterance）朗读阅读器当前页。
// 音频由操作系统/浏览器的内置语音合成引擎生成；不调用任何第三方 TTS 接口，不上传文本。
// 状态机 / 语速夹取 / 文本切块都是纯逻辑：speechSynthesis 与 Utterance 由调用方注入，
// 单测不依赖真实浏览器（见 test/tts.test.ts）。
//
// 浏览器实践：一条 utterance 太长（Chrome 约 15 秒）会莫名停住，所以按句切成
// <= TTS_CHUNK_MAX 的块排队 speak()，最后一块 onend 才回到 idle。

export const TTS_RATE_MIN = 0.8
export const TTS_RATE_MAX = 2.0
export const TTS_RATE_DEFAULT = 1.0
export const TTS_LANG = 'zh-CN'
/** 单条 utterance 的字符上限（按句切块，长句再按标点 / 硬切）。 */
export const TTS_CHUNK_MAX = 160

export type TtsStatus = 'idle' | 'speaking' | 'paused'

/** 只声明 speechSynthesis 里我们用到的方法，测试可注入假实现。 */
export interface TtsSynthLike {
  speak(utterance: TtsUtteranceLike): void
  pause(): void
  resume(): void
  cancel(): void
}

export interface TtsUtteranceLike {
  text: string
  lang: string
  rate: number
  onend: (() => void) | null
  onerror: (() => void) | null
}

export type TtsUtteranceCtor = new (text: string) => TtsUtteranceLike

/** 语速：非法 / 空 → 默认 1.0；夹到 0.8–2.0（保留两位小数）。 */
export function clampTtsRate(value: unknown): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  if (!Number.isFinite(n)) return TTS_RATE_DEFAULT
  const clamped = Math.min(TTS_RATE_MAX, Math.max(TTS_RATE_MIN, n))
  return Math.round(clamped * 100) / 100
}

/** 朗读文本归一化：连续空白（含换行）压成一个空格，去首尾。 */
export function normalizeTtsText(text: string): string {
  return String(text ?? '').replace(/\s+/g, ' ').trim()
}

// 按句末标点切句（连同句末标点与紧跟的右引号/右括号）。
const TTS_SENTENCE_RE = /[^。！？!?…；;]+[。！？!?…；;]+[”’」』）)]?|[^。！？!?…；;]+$/g

/**
 * 把页面文本切成适合逐条 speak 的块：
 * - 尽量在句末标点处断开；
 * - 单句超过 maxLen 时先找逗号等软断点，找不到就硬切；
 * - 相邻短句合并到 maxLen 以内；所有块拼回去 = 归一化后的原文。
 */
export function splitTtsChunks(text: string, maxLen: number = TTS_CHUNK_MAX): string[] {
  const clean = normalizeTtsText(text)
  if (!clean) return []
  const limit = Math.max(1, Math.floor(maxLen) || TTS_CHUNK_MAX)
  const sentences = clean.match(TTS_SENTENCE_RE) ?? [clean]
  const chunks: string[] = []
  let buf = ''
  const flush = (): void => {
    if (buf) chunks.push(buf)
    buf = ''
  }

  for (const sentence of sentences) {
    let rest = sentence
    while (rest.length > limit) {
      flush()
      let cut = -1
      for (const mark of ['，', '、', ',', '：', ':']) cut = Math.max(cut, rest.lastIndexOf(mark, limit - 1))
      if (cut < Math.floor(limit / 2)) cut = limit - 1
      // 不要 trim：块边界上的空格要保留，所有块拼回去才严格等于归一化原文。
      chunks.push(rest.slice(0, cut + 1))
      rest = rest.slice(cut + 1)
    }
    if (buf.length + rest.length > limit) flush()
    buf += rest
  }
  flush()
  return chunks.filter((c) => c.length > 0)
}

export interface TtsControllerOptions {
  lang?: string
  onStatus?: (status: TtsStatus) => void
}

export interface TtsController {
  status(): TtsStatus
  speak(text: string, rate?: number): boolean
  pause(): void
  resume(): void
  stop(): void
  /** idle → speak；speaking → pause；paused → resume（阅读器按钮/菜单统一入口）。 */
  toggle(text: string, rate?: number): void
}

export function createTtsController(
  synth: TtsSynthLike,
  Utterance: TtsUtteranceCtor,
  options: TtsControllerOptions = {},
): TtsController {
  const lang = options.lang ?? TTS_LANG
  let status: TtsStatus = 'idle'
  let session = 0

  function emit(next: TtsStatus): void {
    if (status === next) return
    status = next
    options.onStatus?.(next)
  }

  /** 取消当前会话：不切状态，供 speak() 复用，避免 speaking→idle→speaking 的界面闪烁。 */
  function cancelSpeech(): void {
    session += 1
    try {
      synth.cancel()
    } catch {
      /* 浏览器可能抛错，忽略 */
    }
  }

  function stop(): void {
    cancelSpeech()
    emit('idle')
  }

  function speak(text: string, rate?: number): boolean {
    const chunks = splitTtsChunks(text)
    cancelSpeech()
    if (chunks.length === 0) {
      emit('idle')
      return false
    }
    const mySession = session
    const r = clampTtsRate(rate)
    emit('speaking')
    chunks.forEach((chunk, i) => {
      const u = new Utterance(chunk)
      u.text = chunk
      u.lang = lang
      u.rate = r
      u.onend = () => {
        if (mySession !== session) return
        if (i === chunks.length - 1) emit('idle')
      }
      u.onerror = () => {
        if (mySession !== session) return
        stop() // 出错就取消整个队列，别让排队中的 chunk 继续念
      }
      synth.speak(u)
    })
    return true
  }

  function pause(): void {
    if (status !== 'speaking') return
    try {
      synth.pause()
    } catch {
      /* ignore */
    }
    emit('paused')
  }

  function resume(): void {
    if (status !== 'paused') return
    try {
      synth.resume()
    } catch {
      /* ignore */
    }
    emit('speaking')
  }

  function toggle(text: string, rate?: number): void {
    if (status === 'speaking') pause()
    else if (status === 'paused') resume()
    else speak(text, rate)
  }

  return { status: () => status, speak, pause, resume, stop, toggle }
}

// ---------- 模块级单例：直接绑 window.speechSynthesis / window.SpeechSynthesisUtterance ----------

type TtsWindow = {
  speechSynthesis?: TtsSynthLike
  SpeechSynthesisUtterance?: TtsUtteranceCtor
}

let sharedController: TtsController | null = null
let statusListener: ((status: TtsStatus) => void) | null = null

function getSharedController(): TtsController | null {
  if (sharedController) return sharedController
  const w = (globalThis as { window?: TtsWindow }).window
  const synth = w?.speechSynthesis
  const ctor = w?.SpeechSynthesisUtterance
  if (!synth || typeof ctor !== 'function') return null
  sharedController = createTtsController(synth, ctor, { onStatus: (s) => statusListener?.(s) })
  return sharedController
}

/** 当前环境有没有 Web Speech API（没有时各 API 都是 no-op）。 */
export function isTtsSupported(): boolean {
  const w = (globalThis as { window?: TtsWindow }).window
  return !!(w?.speechSynthesis && typeof w.SpeechSynthesisUtterance === 'function')
}

export function setTtsStatusListener(cb: ((status: TtsStatus) => void) | null): void {
  statusListener = cb
}

export function getTtsStatus(): TtsStatus {
  return sharedController?.status() ?? 'idle'
}

/** 朗读一段文本（一般传阅读器当前页的全文）；rate 缺省 1.0，夹到 0.8–2.0。 */
export function speak(text: string, rate?: number): boolean {
  return getSharedController()?.speak(text, rate) ?? false
}

export function pause(): void {
  getSharedController()?.pause()
}

export function resume(): void {
  getSharedController()?.resume()
}

export function stop(): void {
  sharedController?.stop()
}

export function toggleSpeak(text: string, rate?: number): void {
  getSharedController()?.toggle(text, rate)
}
