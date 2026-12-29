import esbuild from 'esbuild'
import { cpSync, mkdirSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { vueSfc } from './vue-sfc.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dist = resolve(root, 'dist')
const p = (...xs) => resolve(root, ...xs)

rmSync(dist, { recursive: true, force: true })
mkdirSync(dist, { recursive: true })
const web = { bundle: true, platform: 'browser', format: 'iife', target: 'es2020', plugins: [vueSfc()], minify: false, logLevel: 'info' }
// main.ts 里 import './theme.css' / './reader.css'，esbuild 会顺带产出 dist/app.css、dist/reader.css（CSS 的唯一来源）。
await esbuild.build({ ...web, entryPoints: [p('src/main/main.ts')], outfile: p('dist/app.js') })
await esbuild.build({ ...web, entryPoints: [p('src/reader/main.ts')], outfile: p('dist/reader.js') })
const node = { bundle: true, platform: 'node', format: 'cjs', target: 'node18', external: ['electron'], keepNames: true, logLevel: 'info' }
// preload 只保留文件读写 / 窗口 / TTS 的最小封装；在线书源引擎是独立 bundle（dist/source-api.js）
await esbuild.build({ ...node, external: ['electron', './source-api.js'], entryPoints: [p('node/preload.ts')], outfile: p('dist/preload.js') })
// 4 个 source-bundle 一起 build + ESM code splitting：cheerio / iconv-lite / jschardet 等只进共享 chunk 一次
await esbuild.build({
  ...node, format: 'esm', splitting: true, outdir: p('dist'),
  banner: { js: "import { createRequire as __moyuCR } from 'node:module'; import { fileURLToPath as __moyuF } from 'node:url'; import { dirname as __moyuD } from 'node:path'; const require = __moyuCR(import.meta.url); const __filename = __moyuF(import.meta.url); const __dirname = __moyuD(__filename);" },
  entryPoints: [p('node/source-bundle-search.ts'), p('node/source-bundle-reader.ts'), p('node/source-bundle-http.ts'), p('node/source-bundle-legado.ts'), p('node/local-book-api.ts')],
  outExtension: { '.js': '.mjs' }, chunkNames: 'chunks/[name]-[hash]',
})
await esbuild.build({ ...node, external: ['*'], entryPoints: [p('node/source-api.ts')], outfile: p('dist/source-api.js') })
await esbuild.build({ ...node, entryPoints: [p('node/reader-preload.ts')], outfile: p('dist/reader-preload.js') })
for (const f of ['plugin.json', 'index.html', 'reader.html', 'BUILD-PROVENANCE.md']) if (existsSync(p(f))) cpSync(p(f), p('dist', f))
if (existsSync(p('public'))) cpSync(p('public'), dist, { recursive: true })

// uTools 的 preload.js 以 CommonJS 方式加载。项目根 package.json 是 "type": "module"，
// 若 dist 里没有自己的 package.json，Node 会沿目录向上找到它 → preload.js 被当 ESM → 加载失败
// （window.api 就是 undefined，导入与阅读器 init 全挂）。所以 dist 里必须放一个独立的 CJS 声明。
writeFileSync(p('dist', 'package.json'), JSON.stringify({ type: 'commonjs' }) + '\n')
const distPkg = JSON.parse(readFileSync(p('dist', 'package.json'), 'utf8'))
if (distPkg.type !== 'commonjs') throw new Error('dist/package.json 必须声明 type: "commonjs"（uTools preload 需要 CJS）')
console.log('build done')



