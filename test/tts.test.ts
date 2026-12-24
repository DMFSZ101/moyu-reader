import { describe, it, expect, vi } from 'vitest'
import {
  TTS_CHUNK_MAX,
  TTS_LANG,
  TTS_RATE_DEFAULT,
  TTS_RATE_MAX,
  TTS_RATE_MIN,
  clampTtsRate,
  createTtsController,
  normalizeTtsText,
  splitTtsChunks,
  type TtsSynthLike,
  type TtsUtteranceLike,
} from '../src/main/tts'

class FakeUtterance implements TtsUtteranceLike {
  text: string
  lang = ''
  rate = 1
  onend: (() => void) | null = null
  onerror: (() => void) | null = null
  constructor(text: string) {
    this.text = text
  }
}

function makeSynth(): { synth: TtsSynthLike; calls: string[]; spoken: FakeUtterance[] } {
  const calls: string[] = []
  const spoken: FakeUtterance[] = []
  const synth: TtsSynthLike = {
    speak(u) {
      calls.push('speak')
      spoken.push(u as FakeUtterance)
    },
    pause: () => void calls.push('pause'),
    resume: () => void calls.push('resume'),
    cancel: () => void calls.push('cancel'),
  }
  return { synth, calls, spoken }
}

describe('tts: clampTtsRate', () => {
  it('defaults to 1.0 for missing / non-numeric values', () => {
    expect(clampTtsRate(undefined)).toBe(TTS_RATE_DEFAULT)
    expect(clampTtsRate(null)).toBe(TTS_RATE_DEFAULT)
    expect(clampTtsRate('')).toBe(TTS_RATE_DEFAULT)
    expect(clampTtsRate('abc')).toBe(TTS_RATE_DEFAULT)
    expect(clampTtsRate(NaN)).toBe(TTS_RATE_DEFAULT)
  })

  it('clamps to the 0.8–2.0 range and accepts numeric strings', () => {
    expect(clampTtsRate(0.5)).toBe(TTS_RATE_MIN)
    expect(clampTtsRate(5)).toBe(TTS_RATE_MAX)
    expect(clampTtsRate('1.25')).toBe(1.25)
    expect(clampTtsRate(1.234)).toBe(1.23)
    expect(TTS_RATE_MIN).toBe(0.8)
    expect(TTS_RATE_MAX).toBe(2.0)
  })
})

describe('tts: text helpers', () => {
  it('normalizeTtsText collapses whitespace', () => {
    expect(normalizeTtsText('  a\n\n b\tc  ')).toBe('a b c')
    expect(normalizeTtsText('')).toBe('')
  })

  it('splitTtsChunks returns [] for blank text', () => {
    expect(splitTtsChunks('')).toEqual([])
    expect(splitTtsChunks('   \n ')).toEqual([])
  })

  it('splits on sentence punctuation and merges up to maxLen', () => {
    expect(splitTtsChunks('第一句。第二句！第三句？', 4)).toEqual(['第一句。', '第二句！', '第三句？'])
    const merged = splitTtsChunks('第一句。第二句！', 100)
    expect(merged).toHaveLength(1)
    expect(merged[0]).toBe('第一句。第二句！')
  })

  it('hard-splits a sentence longer than maxLen and keeps every chunk in budget', () => {
    const text = '甲'.repeat(30) + '，' + '乙'.repeat(30) + '。'
    const chunks = splitTtsChunks(text, 20)
    expect(chunks.length).toBeGreaterThan(1)
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(20)
    expect(chunks.join('')).toBe(text)
  })

  it('respects the default TTS_CHUNK_MAX and round-trips the text', () => {
    const text = '这是一句比较长的话，用来测试切块。'.repeat(30)
    const chunks = splitTtsChunks(text)
    expect(chunks.length).toBeGreaterThan(1)
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(TTS_CHUNK_MAX)
    expect(chunks.join('')).toBe(normalizeTtsText(text))
  })

  it('keeps whitespace at chunk boundaries so chunks join back to the normalized text', () => {
    const text = 'a b c d e'
    const chunks = splitTtsChunks(text, 3)
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.join('')).toBe(text)
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(3)
    expect(splitTtsChunks('第一句。 第二句！ 第三句？', 5).join('')).toBe('第一句。 第二句！ 第三句？')
  })
})

describe('tts: createTtsController', () => {
  it('speaks the text with lang + rate and goes back to idle on end', () => {
    const { synth, calls, spoken } = makeSynth()
    const statuses: string[] = []
    const c = createTtsController(synth, FakeUtterance, { onStatus: (s) => statuses.push(s) })

    expect(c.speak('第一句。第二句。', 1.5)).toBe(true)
    expect(c.status()).toBe('speaking')
    expect(spoken).toHaveLength(1)
    expect(spoken[0].text).toBe('第一句。第二句。')
    expect(spoken[0].lang).toBe(TTS_LANG)
    expect(spoken[0].rate).toBe(1.5)

    spoken[0].onend?.()
    expect(c.status()).toBe('idle')
    expect(statuses).toEqual(['speaking', 'idle'])
    expect(calls).toContain('speak')
  })

  it('queues multiple chunks and only flips idle after the last utterance ends', () => {
    const { synth, spoken } = makeSynth()
    const c = createTtsController(synth, FakeUtterance)
    const text = '甲'.repeat(100) + '。' + '乙'.repeat(100) + '。'

    expect(c.speak(text)).toBe(true)
    expect(spoken.length).toBe(2)
    spoken[0].onend?.()
    expect(c.status()).toBe('speaking')
    spoken[1].onend?.()
    expect(c.status()).toBe('idle')
  })

  it('empty text is a no-op that returns false', () => {
    const { synth, calls } = makeSynth()
    const c = createTtsController(synth, FakeUtterance)
    expect(c.speak('   ')).toBe(false)
    expect(c.status()).toBe('idle')
    expect(calls.filter((x) => x === 'speak')).toHaveLength(0)
  })

  it('pause / resume drive speechSynthesis and are status-guarded', () => {
    const { synth, calls } = makeSynth()
    const c = createTtsController(synth, FakeUtterance)
    c.speak('你好。')
    c.pause()
    expect(c.status()).toBe('paused')
    expect(calls.filter((x) => x === 'pause')).toHaveLength(1)
    c.pause()
    expect(calls.filter((x) => x === 'pause')).toHaveLength(1)
    c.resume()
    expect(c.status()).toBe('speaking')
    expect(calls.filter((x) => x === 'resume')).toHaveLength(1)
  })

  it('stop cancels and ignores late onend from the old session', () => {
    const { synth, calls, spoken } = makeSynth()
    const c = createTtsController(synth, FakeUtterance)
    c.speak('第一句。')
    const first = spoken[0]
    c.stop()
    expect(c.status()).toBe('idle')
    expect(calls).toContain('cancel')
    first.onend?.()
    expect(c.status()).toBe('idle')
  })

  it('speaking again supersedes the previous session', () => {
    const { synth, spoken } = makeSynth()
    const c = createTtsController(synth, FakeUtterance)
    c.speak('第一句。')
    const first = spoken[0]
    c.speak('第二句。')
    first.onend?.()
    expect(c.status()).toBe('speaking')
    spoken[1].onend?.()
    expect(c.status()).toBe('idle')
  })

  it('speak() while speaking does not emit a transient idle', () => {
    const { synth } = makeSynth()
    const statuses: string[] = []
    const c = createTtsController(synth, FakeUtterance, { onStatus: (s) => statuses.push(s) })
    c.speak('第一句。')
    c.speak('第二句。')
    expect(statuses).toEqual(['speaking'])
    expect(c.status()).toBe('speaking')
  })

  it('onerror cancels the whole queue and returns to idle', () => {
    const { synth, calls, spoken } = makeSynth()
    const c = createTtsController(synth, FakeUtterance)
    const text = '甲'.repeat(100) + '。' + '乙'.repeat(100) + '。'
    c.speak(text)
    expect(spoken.length).toBe(2)
    spoken[0].onerror?.()
    expect(c.status()).toBe('idle')
    expect(calls).toContain('cancel')
  })

  it('toggle: idle→speak, speaking→pause, paused→resume', () => {
    const { synth } = makeSynth()
    const c = createTtsController(synth, FakeUtterance)
    c.toggle('你好。', 1.2)
    expect(c.status()).toBe('speaking')
    c.toggle('你好。', 1.2)
    expect(c.status()).toBe('paused')
    c.toggle('你好。', 1.2)
    expect(c.status()).toBe('speaking')
  })

  it('clamps the rate passed to utterances', () => {
    const { synth, spoken } = makeSynth()
    const c = createTtsController(synth, FakeUtterance)
    c.speak('你好。', 99)
    expect(spoken[0].rate).toBe(TTS_RATE_MAX)
  })
})

describe('tts: window.speechSynthesis bridge', () => {
  it('speak / pause / resume / stop use window.speechSynthesis', async () => {
    vi.resetModules()
    const calls: string[] = []
    const spoken: any[] = []
    class FakeSpeechSynthesisUtterance {
      text: string
      lang = ''
      rate = 1
      onend: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(text: string) {
        this.text = text
      }
    }
    ;(globalThis as any).window = {
      speechSynthesis: {
        speak: (u: any) => {
          calls.push('speak')
          spoken.push(u)
        },
        pause: () => void calls.push('pause'),
        resume: () => void calls.push('resume'),
        cancel: () => void calls.push('cancel'),
      },
      SpeechSynthesisUtterance: FakeSpeechSynthesisUtterance,
    }
    try {
      const tts = await import('../src/main/tts')
      expect(tts.isTtsSupported()).toBe(true)
      expect(tts.getTtsStatus()).toBe('idle')
      expect(tts.speak('你好。', 1.2)).toBe(true)
      expect(tts.getTtsStatus()).toBe('speaking')
      expect(spoken).toHaveLength(1)
      expect(spoken[0].rate).toBe(1.2)
      tts.pause()
      expect(tts.getTtsStatus()).toBe('paused')
      tts.resume()
      expect(tts.getTtsStatus()).toBe('speaking')
      tts.stop()
      expect(tts.getTtsStatus()).toBe('idle')
      expect(calls).toContain('pause')
      expect(calls).toContain('resume')
      expect(calls).toContain('cancel')
    } finally {
      delete (globalThis as any).window
    }
  })
})
