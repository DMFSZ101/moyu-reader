# 墨玉阅读 · moyu-reader

> 工位上的隐秘书房。

一款安静、低调、好用的 **uTools 小说阅读器**。把书架、在线搜书、透明悬浮阅读器、阅读统计、AI 辅助和「摸鱼」伪装，收进一个轻量的桌面插件里。

![墨玉阅读 1.4.0 主界面（浅色）](docs/fuyu-1.4.0-shots/01-shelf-light.png)

> **1.4.0「浮玉」UI 改版**：主界面采用 Liquid Glass 风格——左侧玻璃导航栏（书架 / 统计 / 书源 / 深浅外观 / 设置）+ 顶部玻璃工具栏（搜索、导入）+ 书架 hero「继续阅读」与「有更新」横向卡片行。
>
> **1.5.0「浮玉 2.0 智能版」**：
> - **跟随系统深浅色**：默认跟随 uTools / 系统外观（`prefers-color-scheme`），rail 可按「系统 → 浅色 → 深色」循环手动覆盖；
> - **后台每日更新检查**（需在阅读设置里授权，基于 uTools 定时任务）：到点检查关注中的在线书，有更新才发一条系统通知，点击进「有更新」书架；无变化不写同步库；
> - **AI 升级**：设置里可选模型（`utools.allAiModels`，展示 AI 能量消耗 / 视觉能力）、思考模式开关、允许 AI 调用只读工具；保留流式输出与取消；工具调用默认关闭；
> - **MCP 只读工具**：声明并注册 `moyu_get_bookshelf` / `moyu_get_reading_progress` / `moyu_search_books` / `moyu_get_chapter_text`，可在 uTools MCP 服务开启后供 Claude Code / Codex / WorkBuddy 等本机 Agent 只读调用；
> - **搜索框直达**：uTools 搜索框输入「继续阅读 / 墨玉速读」会直接给出「继续阅读《最近在读》」「有更新 N 本」结果，选择即可继续或看更新；
> - **系统辅助**：导入菜单支持「选择本地文件 / 导入当前文件夹」；书源页可「读取当前浏览器页」填地址；跨书搜索支持「摘录到前台」；导出后可定位文件夹 / 复制文件 / 拖拽 / 移入回收站；
> - **Sharp 书卡**：把当前书生成 1080×1440 竖版书卡（书名 / 作者 / 进度 / 金句 / 配色），可保存或复制图片（用 uTools 内置 Sharp，无外部服务）；
> - **隐私与存储**：缓存 / 索引 / AI 缓存改存插件本地数据目录（仅本机、不参与同步与备份）；Legado 同步令牌使用 uTools 本地加密存储（设备绑定，换机需重输）；摸鱼模式下阅读器窗口开启防截屏录屏（Windows / macOS）。

## 功能

### 📚 书架
- **本地导入**：TXT / EPUB / MOBI 拖入即可，自动分章
- **在线搜书**：导入你自行准备 / 有权使用的书源 JSON 后，聚合搜索多来源、一键加入书架（本插件不内置任何书源；书源由用户自行导入并承担内容来源责任，可能涉及第三方版权内容）
- **书源管理**：搜索、测速、添加、删除书源；**换源**：多候选书源一键切换
- 分类筛选、排序（最近阅读 / 字数 / 阅读进度 / 书名）、搜索过滤、多选批量操作（分类 / 删除 / 导出 TXT）
- **关注更新**：自动检查章节变化，书卡显示「更新 +N 章」，书架顶部有「有更新」横向卡片行（看新章 / 查看全部）与筛选
- **每日推荐**（需 uTools AI）：按书架口味推荐 3 本新书
- **阅读统计**、**数据备份与恢复**、**跨书全文搜索**、**批量缓存 / 导出 TXT**
- **Legado（阅读）同步**、Legado JS 书源支持

### 📖 阅读器
- **透明悬浮窗**：字号、字体、背景色、文字颜色、行距、字距、透明度均可调
- 滚轮 / 键盘翻页、自动翻页、自定义快捷键、快速隐藏、小图标模式
- 章节列表与章节内容搜索
- **TTS 朗读**：浏览器内置 Web Speech API（`window.speechSynthesis`）调用**系统自带语音合成引擎**发声（不调用任何第三方 TTS 接口、不上传文本）；语速可调
- **AI 助手**（需 uTools AI）：划词解释、本章速览、前情提要、新章速览

### 🐟 摸鱼增强
- 一键伪装窗口标题、品牌名与图标

### 界面

| 书架（深色） | 统计（窗口内视图） |
|---|---|
| ![书架深色](docs/fuyu-1.4.0-shots/02-shelf-dark.png) | ![统计](docs/fuyu-1.4.0-shots/03-stats-light.png) |

| 书源（窗口内视图） | 阅读设置（右侧玻璃面板） |
|---|---|
| ![书源](docs/fuyu-1.4.0-shots/05-sources-light.png) | ![阅读设置](docs/fuyu-1.4.0-shots/07-settings-appearance.png) |

| 每日推荐 | 在线搜书 |
|---|---|
| ![每日推荐](docs/fuyu-1.4.0-shots/23-daily-recommend.png) | ![在线搜书](docs/fuyu-1.4.0-shots/22-online-search.png) |

| 阅读器（独立悬浮窗） | AI 划词解释 |
|---|---|
| ![阅读器](docs/release-screens-1.0.0/02-阅读器.png) | ![AI 划词解释](docs/release-screens-1.0.0/05-AI划词解释.png) |

| AI 模型与思考模式（1.5） | 书卡分享图（1.5） |
|---|---|
| ![AI 设置](docs/fuyu-1.5.0-shots/31-settings-ai-models.png) | ![书卡](docs/fuyu-1.5.0-shots/34-share-card.png) |

1.5.0 完整截图（32 张：含浅/深色、系统深色、定时更新授权、AI 模型、书卡、导出后操作等）见 [`docs/fuyu-1.5.0-shots/`](docs/fuyu-1.5.0-shots/)；1.4.0 截图（24 张）见 [`docs/fuyu-1.4.0-shots/`](docs/fuyu-1.4.0-shots/)；设计与复审文档见 [`docs/FUYU-1.4.0-PLAN.md`](docs/FUYU-1.4.0-PLAN.md)、[`docs/FUYU-1.4.0-REVIEW.md`](docs/FUYU-1.4.0-REVIEW.md)、[`docs/PLAN-1.5.0.md`](docs/PLAN-1.5.0.md)、[`docs/PLAN-1.5.0-REVIEW.md`](docs/PLAN-1.5.0-REVIEW.md)、[`docs/1.5.0-IMPLEMENTATION-REPORT.md`](docs/1.5.0-IMPLEMENTATION-REPORT.md)；旧版 1.0.x 主界面截图存档在 [`docs/ui-screenshots-2026-12-21/`](docs/ui-screenshots-2026-12-21/)。

## 安装

### uTools 插件市场
在 uTools 插件市场搜索「**墨玉阅读**」并安装。

### 从源码构建
需要 Node.js 20+：

```bash
npm install
npm run build        # 生成 dist/
```

uTools → 开发者工具 → **导入源码工程** → 选择 `dist/plugin.json` → 接入开发 → 打开。

## 使用

- uTools 呼出词：`阅读`、`墨玉`、`read`、`moyuread`
- 点书卡打开悬浮阅读器；外观、翻页、窗口行为、TTS 与 AI 在「阅读设置」中调整
- 数据保存在本机 uTools 数据库；AI 功能只在点击入口时才把选中文本 / 当前章节发给 uTools AI

## 二次开发

### 环境与命令

```bash
npm install
npm test             # vitest 单元测试（test/）
npx tsc --noEmit     # 类型检查
npm run build        # esbuild → dist/
npm run smoke        # Edge headless file:// 渲染冒烟
```

技术栈：Vue 3 + TypeScript + esbuild。`src/main/main.ts` 打为 `dist/app.js`（主窗口），
`src/reader/main.ts` 打为 `dist/reader.js`（阅读器），`node/preload.ts`、`node/reader-preload.ts`
打为 CJS 的 `dist/preload.js` / `dist/reader-preload.js`。

### 目录结构

```
src/main/              主窗口（Vue 3）
  App.vue              根组件：所有弹窗的开关 + 打开书籍的入口
  components/          Bookshelf / BookCard / Header / dialogs/*
  readerController.ts  阅读器窗口的开关、消息协议、翻页/换章
  readerOnline.ts      在线书数据（目录/正文/进度）
  readerAi.ts          阅读器 AI：划词解释 / 本章速览 / 前情提要
  dailyRecommend.ts    每日推荐（在线新书 3 本）
  storage.ts           书库存储（utools.dbStorage）
  readerSettings.ts    阅读设置（默认值 / 归一化）
  bookUpdates.ts ...   更新检查、统计、备份、搜索等
src/reader/            阅读器悬浮窗（ReaderApp.vue + reader.css + 分页/快捷键）
src/shared/            共享类型、消息协议（protocol.ts）、在线书源类型
node/                  preload（window.api）与在线书源引擎（node/source/）
scripts/               build / smoke / 截图 / 导出书架 等
test/                  vitest 单测
docs/                  界面截图
```

### 架构数据流

- **两个窗口**：主窗口 `index.html → src/main/main.ts → App.vue`；阅读器 `reader.html → src/reader/main.ts → ReaderApp.vue`。
- **`window.api`**：`node/preload.ts` 通过 contextBridge 注入；文件读写、在线抓取、搜索、附件等都走它。
- **主窗口 ↔ 阅读器**：主窗口 `window.api.sendReaderMessage(win, msg)` → 阅读器 `window.bookServices.receiveMsg(cb)`；
  阅读器 `window.bookServices.sendMsg(msg)` → 主窗口 `window.api.onReaderMessage`。
- **消息**（`src/shared/protocol.ts`）：`init / content / visible / autoPage / tip / loading / move / percent / pageShown / turn / jump / bounds / minimize / drag / aiRequest / aiStream / aiResult / aiCancel` 等；类型都在 `shared/protocol.ts`。
- **约定**：IPC 发送前用 `wire()` 做 JSON 往返（structured clone 安全）；写 `dbStorage` 前用 `plain()` 去 Vue 响应式 Proxy。
  阅读器页面是 `file://`，构建必须是经典 IIFE（不能 ESM），`dist/package.json` 必须是 `{"type":"commonjs"}` 供 preload 用（`scripts/build.mjs` 负责）。

### 常见扩展点

| 想做什么 | 改哪里 |
|---|---|
| **加/改书源** | 界面「书源管理 → 添加书源」粘贴自己的书源 JSON；规则引擎在 `node/source/`（`search / menus / content / rules`） |
| **加一个阅读设置项** | `src/shared/types.ts` 的 `ReaderConfig` / `DEFAULT_READER_CONFIG` → `src/main/readerSettings.ts` → `ReaderSettingsDialog.vue` → `src/reader/ReaderApp.vue` 的 `applyConfig()` |
| **加一个主窗口弹窗** | 仿 `components/dialogs/DailyRecommendDialog.vue`：新建 `YourDialog.vue` → `App.vue` 加 `xxxOpen` ref + `<YourDialog v-if=...>` → `Bookshelf.vue` 发 emit |
| **加一个阅读器 AI 行动** | `src/shared/protocol.ts` 的 `ReaderAiAction` → `src/main/readerAi.ts` 写 prompt/解析 → `ReaderApp.vue` 加菜单入口；缓存 `ui/ai-cache`，key `action:hash` |
| **加一个 uTools 入口命令** | `plugin.json` 的 `features[].cmds` → `src/main/pluginEvents.ts` 的 `handlePluginEnter` |
| **改书架排序/筛选** | `src/main/shelf.ts` / `shelfColumns.ts` / `BookCard.vue` / `Bookshelf.vue` |
| **加自动化脚本** | 参考 `scripts/capture-ui-screens.mjs`（headless 全界面截图）、`scripts/export-shelf-list.mjs`（导出书架）、`scripts/smoke-file-protocol.mjs` |

### 数据存放

- 书：`reader/book/<id>`（`utools.db` 文档）；书正文附件 `reader/<id>/content0`；缓存 `reader/<id>/*-cache`
- 设置：`utools.dbStorage` 的 `ui/*`（阅读设置 `reader/config`、书源、统计、备份……）
- 调试：开发时可在 DevTools 看 `window.api`；`#preload-diag` / `#runtime-diag` 会显示启动诊断横幅

### 测试与质量

- `test/` 下 60+ 文件、900+ 条 vitest 测试；改逻辑请同时补单测（纯逻辑放可测模块）。
- 提交前跑：`npm test` → `npx tsc --noEmit` → `npm run build` → `npm run smoke`。
- 改 UI 后可跑 `node scripts/capture-ui-screens.mjs` 重出 `docs/ui-screenshots-2026-12-21/` 对比。

## 许可

[MIT](LICENSE) © 2026 DMFSZ101

## 致谢

灵感来自「摸鱼阅读」的阅读体验。墨玉阅读是全新的独立实现，与其作者无关。

