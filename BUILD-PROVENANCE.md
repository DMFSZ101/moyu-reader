# 打包产物来源说明（BUILD PROVENANCE）

本目录 JS 产物由 [墨玉阅读源码](https://github.com/DMFSZ101/moyu-reader) 的 `node scripts/build.mjs`（esbuild，未 minify、未混淆、keepNames）生成。
均与仓库源码一一对应，可用 `npm ci && node scripts/build.mjs` 复现。

| 产物 | 源码 |
|---|---|
| `preload.js` | `node/preload.ts`（最小封装） |
| `source-api.js` | `node/source-api.ts`（小调度壳，按需 `require`） |
| `source-deps.js` | `node/source-deps.ts`（CJS 共享依赖：cheerio / iconv-lite / jschardet / adm-zip / js-mobi） |
| `source-bundle-search.js` | `node/source-bundle-search.ts` → `node/source/search.ts` |
| `source-bundle-reader.js` | `node/source-bundle-reader.ts` → `node/source/index.ts` / `content.ts` / `menus.ts` |
| `source-bundle-http.js` | `node/source-bundle-http.ts` → `node/source/http.ts` |
| `source-bundle-legado.js` | `node/source-bundle-legado.ts` → `node/source/legadojs.ts` / `node/legado.ts` |
| `local-book-api.js` | `node/local-book-api.ts` → `node/local-book/index.ts` |
| `app.js` / `app.css` | `src/main/main.ts` 及 `src/main/**/*.vue` |
| `reader.js` / `reader.css` | `src/reader/main.ts` 及 `src/reader/**` |
| `reader-preload.js` | `node/reader-preload.ts` |

说明：`preload.js` 只保留文件读写/窗口/TTS 最小封装，不含书源解析/HTTP 逻辑；书源表达式在
`node/source/exprSandbox.ts` 的 `vm.createContext`（codeGeneration 关闭 + 300ms timeout）里执行；
网络访问经 `node/source/netGuard.ts` 限制为公网 http(s)。
