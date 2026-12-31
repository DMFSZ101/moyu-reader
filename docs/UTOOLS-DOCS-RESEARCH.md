# uTools 官方文档调研（2026-12-31）· 为墨玉阅读后续新功能做准备

> 来源：https://www.u-tools.cn/docs/ （抓取时间 2026-12-31，共 30 页：快速开始 3 / 开发指南 7 / API 参考 17 / AI 辅助 1 / FAQ 2）
> 对应 uTools 8.1+ 文档；墨玉阅读当前版本 1.4.0（浮玉 UI 改版）。

## 1. 运行环境与基础事实

| 项 | 官方文档 |
|---|---|
| 运行环境 | Electron 34.5.8 / Chromium 132 / Node.js 20.19.1（由 uTools Runtime 决定，与本机 Node 无关） |
| 主界面 | 运行在 uTools 管理的 Electron `BrowserView`；可分离为独立窗口（`onPluginDetach`） |
| 自定义窗口 | `utools.createBrowserWindow(url, options, callback)`，支持透明/置顶/无边框/内容保护/打印 PDF 等；**不支持 BrowserWindow/webContents 实例事件监听** |
| preload | CommonJS，可用 Node 原生模块 / 第三方模块 / Electron 渲染进程 API / uTools API |
| 类型定义 | 官方 npm 包 `utools-api-types`（可加入 tsconfig `compilerOptions.types`） |
| 文档自相矛盾点 | FAQ 页仍写「Chromium 91 / Node 14」，已过时；以《插件应用架构》页的 Electron 34.5.8 / Chromium 132 / Node 20.19.1 为准 |

## 2. API 能力清单（按类别）与墨玉阅读现状差距

### 2.1 当前已用
`utools.ai`（每日推荐 / 新章速览 / 阅读器 AI）、`createBrowserWindow`（阅读器悬浮窗）、`utools.db`（附件）、`utools.dbStorage`、`isWindows`、`onPluginEnter`、`sendToParent`、`showNotification`、`getCursorScreenPoint`；preload 注册 `onPluginEnter` 做文件路径白名单。

### 2.2 尚未使用、但值得关注的能力

| 能力 | API | 对墨玉阅读的价值 |
|---|---|---|
| **AI 能力增强** | `utools.ai({model, messages, tools, reasoning_effort})`、`allAiModels()`、AiPromise `.abort()`、流式回调；`utools.registerTool(name, handler)` | 模型选择/思考模式开关（省时省 AI 能量）；可中止的长请求；Function Calling 查书架/查进度；vision 模型看封面/截图 |
| **MCP / AI Agent 工具** | `plugin.json.tools` + `registerTool`；uTools 设置 → AI 设置 → MCP 服务；Claude Code / Codex / WorkBuddy 可调用 | 让外部 AI Agent 查询墨玉书架、在读进度、章节正文、全书搜索、读书笔记（只读优先） |
| **定时任务** | `requestSchedule({code,label,trigger})`（一次性时间戳或 5 位 Cron）、`onScheduleTrigger`、`getSchedules`、`removeSchedule` | 真正的后台定时更新检查/每日推荐生成/阅读目标提醒，替代「打开 5 秒后首次检查」；点击通知 `showNotification(body, clickFeatureCode)` 直达 |
| **本地加密** | `localEncrypt(data)` / `localDecrypt(data)`（设备绑定，仅原机可解；官方建议加密「可重新获取的敏感信息」，不直接加密业务数据） | 加密保存 Legado 同步 `accessToken`、自定义 API Key、书源敏感 cookie；注意设备绑定不可迁移 |
| **数据存储分层** | `getPluginLocalDataPath()`（本地数据目录，长期、不同步）、`getPluginTempPath()`（临时）、同步库（用户数据） | 官方明确：**缓存 / 搜索索引 / 日志 / 操作记录 / 下载文件 / 二进制不进同步数据库**，应放本地数据目录 |
| **搜索框动态推送** | `feature.mainPush: true` + `onMainPush(callback, onSelect)` | 搜索框直接出「继续阅读《书名》第 N 章 / 有 N 本更新」等结果，点击直达阅读器 |
| **动态功能** | `setFeature(feature, {runtime})` / `getFeatures` / `removeFeature` | 运行时注册「继续读《…》」「今日推荐」等指令；最近在读变化时更新 |
| **系统集成** | `readCurrentBrowserUrl()`（Chrome/Edge/Firefox/Safari）、`readCurrentFolderPath()`、`getFileIcon/getFileIconAsync`、`shellShowItemInFolder`、`shellTrashItem`、`shellOpenExternal`、`getUser`、`getPath` | 从当前浏览器页/文件夹一键添加书源或批量导入；文件列表用系统图标；导出后定位/回收站；获取用户头像昵称（需登录） |
| **窗口与交互** | `pluginSetting.height/width/autoDetach/single`、`onPluginDetach`、`setSubInput/removeSubInput/setSubInputValue`、`setExpandHeight`、`setContentProtection(true)`、`printToPDF`、`capturePage`、`findInPage` | 主窗口默认高度 544 → 1.4.0 浮玉布局需评估 height/autoDetach；`setContentProtection` 防截屏录屏（摸鱼隐私）；`setSubInput` 可用 uTools 顶栏做搜索（但与自绘 topbar 冲突） |
| **画面与图像** | `captureDisplay()`（无交互截图 NativeImage）、`screenCapture()`、`utools.sharp`（内置 Sharp v0.35.6） | 截图做视觉 AI（封面/漫画/OCR 预留）；Sharp 生成封面缩略图、书卡/金句分享图、统一 webp/jpeg |
| **音视频** | `utools.runFFmpeg(args, onProgress)`（内置 FFmpeg v8.1.2，仅 ffmpeg，首次调用引导下载） | 若有声书/朗读音频导出、压缩封面/音频、转码可考虑；不能做 TTS 合成本身 |
| **系统 / 输入 / 剪贴板** | `shellBeep`、`copyText/copyFile/copyImage/getCopiedFiles`、`hideMainWindowPasteText/PasteFile/PasteImage`、`hideMainWindowTypeString`、`startDrag`、`simulateKeyboardTap/simulateMouse*` | 导出后一键粘贴到外部/拖拽文件；把摘录复制到剪贴板；模拟按键用于老板键外部粘贴（谨慎） |
| **uBrowser** | 链式自动化浏览器（goto/click/input/evaluate/download/…），可显示或隐藏窗口 | 书源调试/登录态获取的潜力，但涉及自动化抓取/绕过风控的审核风险，谨慎 |
| **支付** | `isPurchasedUser` / `openPurchase`（需申请支付权限；官方推荐「基础免费+高级付费」/永久授权） | 未来 Pro 功能（高级统计/云备份/AI 额度/主题包）可接入 |
| **事件补充** | `onPluginReady`（可 await 初始化后再进入）、`onPluginOut(isKill)`（区分进程结束/后台）、`onDbPull`（多端同步拉取后刷新）、`onMainPush`、`onScheduleTrigger` | 启动预热与本地数据就绪、同步后刷新 UI、后台行为改写（`isKill` 语义注意） |

## 3. 对墨玉阅读的架构提醒（来自文档的硬性/最佳实践）

1. **存储分层**：官方《数据存储》明确同步数据库不适合「日志、缓存、搜索索引、临时数据、二进制文件、操作记录、下载文件」。
   - 现状：批量缓存 `reader/<id>/batch-cache/<index>`、AI 缓存（`ui/ai-update-cache` 等）写入 `dbStorage`/同步库，书籍正文/封面用 `postAttachment`（单附件 ≤ 10MB，只能创建不能更新）。
   - 建议 1.5.0 把批缓存、索引、AI 缓存挪到 `utools.getPluginLocalDataPath()`（按书籍 id 分目录，可清理/重建），同步库保留书架、进度、书源、配置等用户数据；迁移时兼容旧数据并清理旧 key。
2. **附件限制**：`postAttachment` 只能创建不能更新、单附件最大 10MB。本地书分块 9.5MB 目前合规但接近上限；若书越来越大，可考虑正文存本地数据目录（但会成为「不同步」——需权衡跨设备同步）。
3. **pluginSetting**：我们只配置了 `single: true`。文档默认主窗高度 544、分离窗宽 800；1.4.0 浮玉主界面含 rail + topbar + hero + 更新行，建议评估 `height`（如 620–660）与 `autoDetach`（是否默认独立窗口），并实测 800×600/1280×900。
4. **AI 默认思考模式**：文档提示默认模型常开思考模式会增延迟；对摘要/分类等任务显式 `reasoning_effort: 'none'` 更快；需要新能力时考虑流式 + `abort()` 并展示取消。
5. **定时任务**：`requestSchedule()` 只是请求，用户拒绝不创建；需用 `getSchedules()` 确认；触发时若插件未运行会启动插件，回调应轻量幂等、有超时；不要用同步库定时写（之前审核已定）。
6. **MCP/tools 合规**：`plugin.json.tools` 仅声明，必须 `registerTool` 同名注册；工具参数用 JSON Schema、返回可序列化对象；写操作（加书/删书）需明确二次确认，默认只读；不得把用户章节正文/书架外传（MCP 本地调用）。
7. **本地加密不是备份方案**：加密结果与设备绑定、换机解不开；只用来保护可重新获取的密钥类数据。
8. **开发调试**：开发者工具右上角可开 DevTools（Ctrl+Shift+I）；无热更新时开启「退出到后台立即结束运行」；发布前清理 `.map/.git/.github/.vscode` 等（与审核 selfcheck 一致）。

## 4. 新功能候选（建议路线图）

### 1.5.0 · 基础增强（低风险、贴合官方最佳实践）
- **存储分层迁移**：批缓存/AI 缓存/索引 → `getPluginLocalDataPath()`；旧数据兼容迁移；设置里「清理缓存」同时清本地目录。
- **pluginSetting 适配**：评估并设置 `height`（匹配浮玉布局）、`width`、`autoDetach`；补 `utools-api-types` 类型检查。
- **跟随系统深浅色**：`utools.isDarkColors()` / `prefers-color-scheme` + 现有 ui/theme 手动覆盖优先级（用户手动选过则固定）。
- **后台定时更新**：`requestSchedule` 每日/每 2 小时检查关注书更新（经用户同意），命中后 `showNotification(text, 'secret-reader')`，点击进更新行；`onDbPull` 同步后刷新书架。
- **导出增强**：`shellShowItemInFolder` 导出定位、`shellTrashItem` 清理旧导出；`copyFile`/`startDrag` 导出文件拖拽分享。

### 1.5.x · AI 与内容增强
- **AI 面板升级**：`allAiModels()` 模型选择 + 思考模式开关（`reasoning_effort`）+ 流式 + `abort()` 取消；书内「问这一章」多轮对话（基于当前章上下文）。
- **Function Calling**：注册工具 `get_bookshelf`、`get_reading_progress`、`get_chapter_text`、`search_in_books`，让 uTools AI 能「查我的书架/我在读哪本」；写操作二次确认。
- **书卡/金句分享图**：`utools.sharp` 生成 3:4 竖版书卡（松玉封面风格）或金句卡，复制图片/保存；不依赖外部服务。
- **导入增强**：`readCurrentFolderPath()` 批量导入当前文件管理器目录；`readCurrentBrowserUrl()` 从浏览器当前页添加书源/存书签。

### 1.6.0 · 生态与效率
- **MCP 工具（只读优先）**：`plugin.json.tools` 暴露 `moyu_get_bookshelf` / `moyu_get_reading_progress` / `moyu_search_books` / `moyu_get_chapter_text`；Claude Code / Codex / WorkBuddy 通过 uTools MCP 调用，输出帮助用户「让 AI 帮我总结在读一章/查书架」。
- **搜索框直达**：`feature.mainPush` + `onMainPush`：在 uTools 搜索直接显示「继续阅读《书名》· 第 N 章 · 进度%」与「有更新 N 本」，点击直接打开；动态功能 `setFeature` 注册「继续读<当前书>」指令。
- **隐私/摸鱼**：`setContentProtection(true)`（Windows/macOS）防止截屏录屏；与老板键/摸鱼模式联动；本地加密保存 Legado accessToken / 自定义 AI Key。
- **可选商业化**：`utools.isPurchasedUser/openPurchase`（先申请支付权限）做 Pro 主题包/高级统计/云备份/AI 额度；基础阅读继续免费。

### 需谨慎 / 暂不建议
- `uBrowser` 自动化抓取（书源可视化调试）——可能触及第三方平台自动访问与审核红线。
- `simulateKeyboardTap / simulateMouse*`——用于外部应用自动粘贴/模拟操作，需明确用户手势与合规说明。
- `setSubInput` 替代自绘搜索框——会破坏 1.4.0 浮玉 topbar 设计（除非把搜索交互整体改成 uTools 原生样式）。

## 5. 文档页面索引（已核对）
- 快速开始：overview / create-plugin / run-debug
- 开发指南：plugin-architecture / plugin-json / preload / storage / custom-window / mcp / code-hints
- API：events / window / system / screen / input / copy / db / encrypt / features / schedule / redirect / simulate / ai / ubrowser / sharp / ffmpeg / payment
- 其他：ai/plugin-dev-skill、faq/、faq/payment
