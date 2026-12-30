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

// node 侧第三方依赖不打进 bundle：发行包 dist/node_modules 里提交完整 node_modules（uTools 审核要求），
// 运行时由 Node 的 require 解析（CJS 普通 require，uTools preload 环境安全；同一模块实例由 require 缓存共享）。
const NODE_PACKAGES = ['cheerio', 'iconv-lite', 'jschardet', 'adm-zip', 'js-mobi']
const externalNodePackages = {
  name: 'external-node-packages',
  setup(build) {
    build.onResolve({ filter: /^[^./]/ }, (args) => {
      if (args.path.startsWith('node:') || args.path === 'electron') return null
      const name = args.path.startsWith('@') ? args.path.split('/').slice(0, 2).join('/') : args.path.split('/')[0]
      if (NODE_PACKAGES.includes(name)) return { path: args.path, external: true }
      return null
    })
  },
}

const node = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node18',
  external: ['electron'],
  keepNames: true,
  logLevel: 'info',
  plugins: [externalNodePackages],
}
// preload 只保留文件读写 / 窗口 / TTS 的最小封装；在线书源引擎是独立 bundle（dist/source-api.js）
await esbuild.build({ ...node, external: ['electron', './source-api.js'], plugins: [], entryPoints: [p('node/preload.ts')], outfile: p('dist/preload.js') })
await esbuild.build({ ...node, entryPoints: [p('node/local-book-api.ts')], outfile: p('dist/local-book-api.js') })
const externalSourceBundles = {
  name: 'external-source-bundles',
  setup(build) {
    build.onResolve({ filter: /^\.\/(source-bundle-(search|reader|http|legado)(\.js)?|local-book-api(\.js)?)$/ }, (args) => ({ path: args.path, external: true }))
  },
}
await esbuild.build({ ...node, plugins: [externalSourceBundles], entryPoints: [p('node/source-api.ts')], outfile: p('dist/source-api.js') })
await esbuild.build({ ...node, entryPoints: [p('node/source-bundle-search.ts')], outfile: p('dist/source-bundle-search.js') })
await esbuild.build({ ...node, entryPoints: [p('node/source-bundle-reader.ts')], outfile: p('dist/source-bundle-reader.js') })
await esbuild.build({ ...node, entryPoints: [p('node/source-bundle-http.ts')], outfile: p('dist/source-bundle-http.js') })
await esbuild.build({ ...node, entryPoints: [p('node/source-bundle-legado.ts')], outfile: p('dist/source-bundle-legado.js') })
await esbuild.build({ ...node, entryPoints: [p('node/reader-preload.ts')], outfile: p('dist/reader-preload.js') })
await esbuild.build({ ...node, entryPoints: [p('node/local-book-worker.ts')], outfile: p('dist/local-book-worker.js') })
for (const f of ['plugin.json', 'index.html', 'reader.html']) if (existsSync(p(f))) cpSync(p(f), p('dist', f))
if (existsSync(p('public'))) cpSync(p('public'), dist, { recursive: true })

// 依赖整包提交：dist/node_modules = 运行时依赖闭包（cheerio/iconv-lite/jschardet/adm-zip/js-mobi 及其全部传递依赖）。
// uTools 审核要求「用了 node_modules 就整包提交」：这里按 package.json 的 dependencies 递归求闭包后完整复制。
const RUNTIME_ROOTS = ['cheerio', 'iconv-lite', 'jschardet', 'adm-zip', 'js-mobi']
function runtimeDependencyClosure(roots) {
  const seen = new Set()
  const walk = (name) => {
    if (seen.has(name)) return
    seen.add(name)
    const pkgPath = p('node_modules', name, 'package.json')
    if (!existsSync(pkgPath)) return
    let pkg = {}
    try {
      pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
    } catch {
      return
    }
    for (const k of Object.keys(pkg.dependencies || {})) walk(k)
    for (const k of Object.keys(pkg.optionalDependencies || {})) walk(k)
  }
  roots.forEach(walk)
  return [...seen].sort()
}
const RUNTIME_DEPS = runtimeDependencyClosure(RUNTIME_ROOTS)
if (existsSync(p('node_modules'))) {
  mkdirSync(p('dist', 'node_modules'), { recursive: true })
  for (const m of RUNTIME_DEPS) {
    const src = p('node_modules', m)
    if (existsSync(src)) {
      cpSync(src, p('dist', 'node_modules', m), {
        recursive: true,
        // 发行包卫生：不带 source map / 类型声明
        filter: (f) => !f.endsWith('.map') && !/\.d\.[cm]?ts$/.test(f),
      })
    }
  }
}

// uTools 的 preload.js 以 CommonJS 方式加载。项目根 package.json 是 "type": "module"，
// 若 dist 里没有自己的 package.json，Node 会沿目录向上找到它 → preload.js 被当 ESM → 加载失败
// （window.api 就是 undefined，导入与阅读器 init 全挂）。所以 dist 里必须放一个独立的 CJS 声明。
writeFileSync(p('dist', 'package.json'), JSON.stringify({ type: 'commonjs' }) + '\n')
const distPkg = JSON.parse(readFileSync(p('dist', 'package.json'), 'utf8'))
if (distPkg.type !== 'commonjs') throw new Error('dist/package.json 必须声明 type: "commonjs"（uTools preload 需要 CJS）')
console.log('build done')
