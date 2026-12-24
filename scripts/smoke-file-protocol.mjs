import { readFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dist = resolve(root, 'dist')

// uTools preload.js 需要 dist 里有独立的 CommonJS 声明（项目根 package.json 是 type: module）。
if (JSON.parse(readFileSync(resolve(dist, 'package.json'), 'utf8')).type !== 'commonjs') {
  throw new Error('dist/package.json 必须声明 type: "commonjs"（否则 preload.js 会被当 ESM 加载失败）')
}
const edgeCandidates = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
]
const edge = edgeCandidates.find(p => existsSync(p))
if (!edge) throw new Error('找不到 Edge 可执行文件，试过: ' + edgeCandidates.join(', '))

const pages = [
  { file: 'index.html', rootId: 'root' },
  { file: 'reader.html', rootId: 'reader-root' },
]
for (const { file, rootId } of pages) {
  const html = readFileSync(resolve(dist, file), 'utf8')
  if (/type\s*=\s*["']module["']|crossorigin/.test(html)) throw new Error(file + ' 不能有 module/crossorigin！')
  const out = execFileSync(edge, ['--headless=new', '--disable-gpu', '--dump-dom', pathToFileURL(resolve(dist, file)).href], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  if (!new RegExp(`<div id="${rootId}"[^>]*>\\s*<div[^>]*>墨玉`).test(out)) throw new Error(file + ' file:// 页面没有渲染出内容（可能又是 module CORS）')
}
console.log('smoke ok')
