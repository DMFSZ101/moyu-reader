// 书卡 / 金句分享图：纯 SVG 构造（无 DOM / Node 依赖；preload 用 utools.sharp 转 PNG）。
// 所有用户文本先做 XML 转义并限制长度；不引用外部字体/图片/链接，不发起网络请求。
export const SHARE_CARD_WIDTH = 1080
export const SHARE_CARD_HEIGHT = 1440

export const DEFAULT_QUOTE = '读书，是在别人的故事里，照见自己。'

export interface ShareCardModel {
  title: string
  author: string
  progress: number
  quote: string
  theme: 'light' | 'dark'
}

export function escapeXml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function clampInt(n: unknown, min: number, max: number, fallback: number): number {
  const v = Number(n)
  if (!Number.isFinite(v)) return fallback
  return Math.min(max, Math.max(min, Math.round(v)))
}

export function normalizeShareCardInput(raw: unknown): ShareCardModel {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('书卡参数格式不正确')
  const o = raw as Record<string, unknown>
  const title = String(o.title ?? '').trim()
  if (!title) throw new Error('请填写书名')
  if (Array.from(title).length > 60) throw new Error('书名最多 60 个字符')
  const authorRaw = String(o.author ?? '').trim()
  if (Array.from(authorRaw).length > 40) throw new Error('作者最多 40 个字符')
  const quoteRaw = String(o.quote ?? '').trim()
  if (Array.from(quoteRaw).length > 160) throw new Error('金句最多 160 个字符')
  const theme = o.theme === 'dark' ? 'dark' : 'light'
  return {
    title,
    author: authorRaw,
    progress: clampInt(o.progress, 0, 100, 0),
    quote: quoteRaw || DEFAULT_QUOTE,
    theme,
  }
}

function unitWidth(ch: string): number {
  const cp = ch.codePointAt(0) || 0
  if (cp >= 0x1100 && (cp <= 0x115f || (cp >= 0x2e80 && cp <= 0xa4cf) || (cp >= 0xac00 && cp <= 0xd7a3) || (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe4f) || (cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6) || (cp >= 0x1f300 && cp <= 0x1faff))) return 2
  return 1
}

/**
 * 按视觉宽度（全角=2、半角=1）折行，最多 maxLines 行；超出部分最后一行以「…」收尾。
 * 保留显式换行；不会把代理对（emoji）拆开。
 */
export function wrapText(raw: string, maxUnits: number, maxLines: number): string[] {
  const text = String(raw ?? '').replace(/\r\n?/g, '\n')
  const cap = Math.max(1, Math.floor(maxUnits))
  const limit = Math.max(1, Math.floor(maxLines))
  const lines: string[] = []
  const paras = text.split('\n')

  for (let pi = 0; pi < paras.length; pi++) {
    if (lines.length >= limit) break
    const chars = Array.from(paras[pi])
    if (!chars.length) {
      lines.push('')
      continue
    }
    let line = ''
    let units = 0
    let i = 0
    while (i < chars.length) {
      const ch = chars[i]
      const w = unitWidth(ch)
      if (line && units + w > cap) {
        // 需要换行但已到最大行数：当前行加省略号收尾
        if (lines.length + 1 >= limit) {
          const shortened = Array.from(line)
          let u = units
          // 末行保留至少一个字符，再加省略号（全角/emoji 也尽量不空行）
          while (shortened.length > 1 && u + 1 > cap) {
            const c = shortened.pop() as string
            u -= unitWidth(c)
          }
          lines.push(shortened.join('') + '…')
          return lines.slice(0, limit)
        }
        lines.push(line)
        line = ''
        units = 0
        if (ch === ' ') {
          i++
          continue
        }
      }
      if (!line && ch === ' ') {
        i++
        continue
      }
      line += ch
      units += w
      i++
    }
    if (line) lines.push(line)
    if (lines.length >= limit && pi < paras.length - 1) break
  }
  if (!lines.length) lines.push('')
  return lines.slice(0, limit)
}

function textEl(lines: string[], x: number, y: number, lineHeight: number, attrs: string): string {
  return lines
    .map((line, i) => `<text x="${x}" y="${y + i * lineHeight}" ${attrs}>${escapeXml(line)}</text>`)
    .join('')
}

/** 生成 1080×1440 竖版书卡 SVG（输入先归一化/转义；输出不含脚本/外链）。 */
export function buildShareCardSvg(raw: unknown): string {
  const m = normalizeShareCardInput(raw)
  const dark = m.theme === 'dark'
  const bg1 = dark ? '#0d1f1b' : '#f7f2e7'
  const bg2 = dark ? '#123a31' : '#e9f2ec'
  const ink = dark ? '#f1eadb' : '#1c2a25'
  const sub = dark ? '#a9c7bd' : '#52665e'
  const accent = dark ? '#8fe0c7' : '#0f7b68'
  const accentSoft = dark ? 'rgba(143,224,199,0.16)' : 'rgba(15,123,104,0.12)'
  const line = dark ? 'rgba(241,234,219,0.16)' : 'rgba(28,42,37,0.14)'
  const serif = "'Songti SC','STSong','Noto Serif CJK SC','Source Han Serif SC','SimSun',serif"
  const sans = "'PingFang SC','Microsoft YaHei','Noto Sans CJK SC',sans-serif"

  const titleLines = wrapText(m.title, 26, 2)
  const quoteLines = wrapText(`“${m.quote}”`, 38, 5)
  const authorLine = m.author ? `〔${m.author}〕` : '〔佚名〕'

  const barX = 96
  const barY = 1206
  const barW = 888
  const barH = 8
  const fillW = Math.max(0, Math.min(barW, Math.round((barW * m.progress) / 100)))

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SHARE_CARD_WIDTH}" height="${SHARE_CARD_HEIGHT}" viewBox="0 0 ${SHARE_CARD_WIDTH} ${SHARE_CARD_HEIGHT}">`,
    '<defs>',
    `<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${bg1}"/><stop offset="0.58" stop-color="${bg2}"/><stop offset="1" stop-color="${bg1}"/></linearGradient>`,
    `<linearGradient id="jade" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${accent}"/><stop offset="1" stop-color="${dark ? '#3e9f88' : '#0b5f52'}"/></linearGradient>`,
    '</defs>',
    `<rect width="${SHARE_CARD_WIDTH}" height="${SHARE_CARD_HEIGHT}" fill="url(#bg)"/>`,
    `<circle cx="980" cy="120" r="300" fill="${accentSoft}"/>`,
    `<circle cx="80" cy="1350" r="260" fill="${accentSoft}"/>`,
    `<rect x="56" y="56" width="968" height="1328" rx="44" fill="none" stroke="${line}" stroke-width="2"/>`,
    // 品牌 / 印章
    `<rect x="96" y="104" width="76" height="76" rx="22" fill="url(#jade)"/>`,
    `<text x="134" y="158" text-anchor="middle" font-family="${serif}" font-size="42" font-weight="700" fill="${dark ? '#0d1f1b' : '#ffffff'}">墨</text>`,
    `<text x="194" y="138" font-family="${serif}" font-size="34" font-weight="700" fill="${ink}">墨玉阅读</text>`,
    `<text x="194" y="176" font-family="${sans}" font-size="21" letter-spacing="4" fill="${sub}">MOYU READER · 浮玉</text>`,
    `<line x1="96" y1="236" x2="984" y2="236" stroke="${line}" stroke-width="2"/>`,
    // 书名
    `<text x="96" y="322" font-family="${sans}" font-size="24" letter-spacing="6" fill="${accent}">在 读 书 卡</text>`,
    textEl(titleLines, 96, 432, 98, `font-family="${serif}" font-size="78" font-weight="700" fill="${ink}"`),
    textEl([authorLine], 98, 432 + (titleLines.length - 1) * 98 + 68, 48, `font-family="${sans}" font-size="31" fill="${sub}"`),
    // 引用分隔
    `<line x1="96" y1="698" x2="260" y2="698" stroke="${accent}" stroke-width="5" stroke-linecap="round"/>`,
    // 金句
    textEl(quoteLines, 96, 802, 68, `font-family="${serif}" font-size="45" fill="${ink}"`),
    // 底部进度
    `<line x1="96" y1="1118" x2="984" y2="1118" stroke="${line}" stroke-width="2"/>`,
    `<text x="96" y="1172" font-family="${sans}" font-size="25" letter-spacing="2" fill="${sub}">阅读进度</text>`,
    `<text x="984" y="1172" text-anchor="end" font-family="${sans}" font-size="31" font-weight="700" fill="${accent}">${m.progress}%</text>`,
    `<rect x="${barX}" y="${barY}" width="${barW}" height="${barH}" rx="4" fill="${line}"/>`,
    `<rect x="${barX}" y="${barY}" width="${fillW}" height="${barH}" rx="4" fill="url(#jade)"/>`,
    `<text x="96" y="1306" font-family="${sans}" font-size="23" fill="${sub}">读一本好书，在字里行间歇一会儿。</text>`,
    `<text x="984" y="1306" text-anchor="end" font-family="${sans}" font-size="21" letter-spacing="3" fill="${sub}">墨玉阅读 · 浮玉</text>`,
    '</svg>',
  ].join('')
}
