// 本地书解析入口：按扩展名 dispatch（txt / epub / mobi）。
import * as fs from 'node:fs'
import * as path from 'node:path'
import type { LocalParseResult } from '../../src/shared/types'
import { parseTxtBuffer } from './txt'
import { parseEpub } from './epub'
import { parseMobi } from './mobi'

export * from './txt'
export * from './epub'
export * from './mobi'

export async function parseTxtFile(filePath: string): Promise<LocalParseResult> {
  try {
    const buffer = await fs.promises.readFile(filePath)
    if (!buffer || buffer.length === 0) return { ok: false, error: '文件为空' }
    const { text } = parseTxtBuffer(buffer)
    if (!text) return { ok: false, error: 'txt 解码失败' }
    return { ok: true, format: 'txt', text }
  } catch (e: any) {
    return { ok: false, error: 'txt 解析失败: ' + (e?.message || e) }
  }
}

export async function parseLocalBook(filePath: string): Promise<LocalParseResult> {
  if (!filePath) return { ok: false, error: '路径为空' }
  let exists = false
  try {
    exists = fs.existsSync(filePath)
  } catch {}
  if (!exists) return { ok: false, error: '文件不存在: ' + filePath }

  const ext = path.extname(filePath).toLowerCase()
  if (ext === '.txt') return parseTxtFile(filePath)
  if (ext === '.epub') return parseEpub(filePath)
  if (ext === '.mobi') return parseMobi(filePath)
  return { ok: false, error: '不支持的文件格式: ' + (ext || '(无扩展名)') }
}
