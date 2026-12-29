# 打包产物来源说明（BUILD PROVENANCE）

本目录的 JS 产物由 [墨玉阅读源码仓库](https://github.com/DMFSZ101/moyu-reader) 的 `node scripts/build.mjs`（esbuild，未 minify、未混淆、keepNames）生成。
所有产物均与仓库源码一一对应，可按下表逐段对照，或用 `npm ci && node scripts/build.mjs` 重新生成验证。

| 产物 | 源码 |
|---|---|
| `preload.js` | `node/preload.ts` |
| `source-api.js` | `node/source-api.ts`（小调度壳，按需 `import()` 下列 .mjs） |
| `source-bundle-search.mjs` | `node/source-bundle-search.ts` → `node/source/search.ts` |
| `source-bundle-reader.mjs` | `node/source-bundle-reader.ts` → `node/source/index.ts` / `content.ts` / `menus.ts` |
| `source-bundle-http.mjs` | `node/source-bundle-http.ts` → `node/source/http.ts` |
| `source-bundle-legado.mjs` | `node/source-bundle-legado.ts` → `node/source/legadojs.ts` / `node/legado.ts` |
| `local-book-api.mjs` | `node/local-book-api.ts` → `node/local-book/index.ts` |
| `chunks/chunk-*.mjs` | esbuild ESM code splitting 的共享 chunk（cheerio / parse5 / iconv-lite / jschardet 等） |
| `app.js` / `app.css` | `src/main/main.ts` 及 `src/main/**/*.vue` |
| `reader.js` / `reader.css` | `src/reader/main.ts` 及 `src/reader/**` |
| `reader-preload.js` | `node/reader-preload.ts` |

说明：`preload.js` 只保留文件读写/窗口/TTS 的最小封装，不包含书源解析、DOM 规则匹配或 HTTP 逻辑；
后者在 `source-bundle-*.mjs`，首次用到某类能力才 `import()`。所有书源表达式在 `node/source/exprSandbox.ts` 的
`vm.createContext`（codeGeneration 关闭 + 300ms timeout）里执行；网络访问经 `node/source/netGuard.ts` 限制为公网 http(s)。
