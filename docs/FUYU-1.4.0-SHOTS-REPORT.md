# 墨玉阅读 1.4.0「浮玉」截图 / 视觉验证报告（最终版 · 复审修复后）

> **状态：最终版（复审修复后复测）**。lead 完成复审修复并重建 dist（`dist/app.js`、`dist/app.css` 13:31:52；R1 书卡更新徽标浅底深字、R2 每日推荐成功态新增「书源管理」footer 按钮、R7 设置抽屉去 `aria-modal`、R5 浅色小字对比度），并修复 F2–F6 的前置改动。本轮只调整 `scripts/capture-fuyu.mjs` 的 entry-3 场景逻辑（成功态 footer「书源管理」收紧为硬断言；其余未动），随后重跑 `node scripts/capture-fuyu.mjs`：**exit 0，0 失败、0 跳过**；`docs/fuyu-1.4.0-shots/` 24 张 PNG 已再次刷新（13:35:18–13:36:15）。**F1–F6 全部已修复/关闭；R1/R2/R5/R7 复核通过；F7–F9 为观察项（非缺陷）。**
>
> 本轮未改 `src/**`、`test/**`、`package.json`、旧截图脚本、fixture；未 git commit。数据来源：本轮 `node scripts/capture-fuyu.mjs` 的实际运行结果（stdout 汇总 + 末尾 `RESULT_JSON`）+ 刷新后截图的肉眼抽查（01/02/07/08/12/14/16/23 等）。

- 日期：2026-12-31（初版 → 修复后复测 → 复审修复后最终版）
- 脚本：`scripts/capture-fuyu.mjs`（新增；本轮仅改 entry-3 场景逻辑；旧 `scripts/capture-ui-screens.mjs` 未改）
- 命令：`node scripts/capture-fuyu.mjs`（在仓库根目录执行）
- 结果：**退出码 0**；`docs/fuyu-1.4.0-shots/` 共 **24 张 PNG**（23 张场景 + 1 张 `99-glass-gpu-check.png`），合计 **7.27 MB**（最小 162.6 KB，最大 433.4 KB，全部 > 8 KB，每张像素尺寸 == 视口尺寸）
- 脚本 stdout 末尾会打印 `===RESULT_JSON_BEGIN=== … ===RESULT_JSON_END===` 的机器可读结果块

---

## 1. 环境与方法

| 项 | 值 |
|---|---|
| 浏览器 | 本机 Edge `C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`，`--headless=new` |
| 主轮 flags | `--headless=new --disable-gpu --hide-scrollbars --mute-audio --no-first-run --no-default-browser-check --disable-extensions --disable-component-extensions-with-background-pages --remote-debugging-port=<free> --user-data-dir=<temp> --window-size=1280,900` |
| GPU 对照轮 flags | `--headless=new --enable-gpu --use-gl=angle --use-angle=swiftshader`（其余同上，另起一个 Edge 实例） |
| 页面 | `file:///<repo>/dist/index.html?shot=N[&seed=empty]` |
| mock 注入 | `Page.addScriptToEvaluateOnNewDocument(buildMainSeed(fixture))`，从旧脚本原样复制 `buildMainSeed` / `SHOT_HELPERS` / `CDP` / `makePage`（只在新脚本内使用） |
| fixture | `scripts/ui-shot-fixture.json`：75 本书 / 78 个书源；`runJunkCleanupOnce` 在启动时清掉 `_tmp_signatures` 后书架为 **74 本**；有更新 4 本（雪中悍刀行 +3、重燃青葱时代 +2、灾变卡皇 +12、仙人消失之后 +1）；`lastReadAt>0` 3 本 → hero 选中 `accept-sample`（67%） |
| 视口 | 1280×900（多数场景）与 800×600（设置面板 + 书架窄窗）；用 `Emulation.setDeviceMetricsOverride` 切换并校验 PNG 像素尺寸 |
| 错误收集 | CDP `Runtime.exceptionThrown` + `Runtime.consoleAPICalled(type=error/assert)` 作为硬断言；另监听 `Log.entryAdded(level=error)`（仅记录，最终 0 条） |
| 深/浅色 | 通过页面 UI 的 rail 主题按钮（`.rail-theme`）真实点击切换，校验 `documentElement.dataset.theme`、`aria-pressed`、`body` 计算背景色；每次重载页面回到 light（mock store 每次导航重建） |
| 依赖 | Node 24 内置 `WebSocket` / `fetch` / `zlib`，无 npm 依赖；PNG 解码/像素对比在脚本内实现 |

> 旧 `buildMainSeed` 的 `window.api` 是 Proxy：未知方法回退为 `async () => null`（`pickLocalBooks` 等新接口不会抛）；本次场景未触发导入对话框，seed 原样沿用未补齐，运行 0 报错。

---

## 2. 断言结果总览（最终一轮 · 复审修复后）

| 类别 | 通过/总数 | 失败 | 说明 |
|---|---:|---:|---|
| 场景硬断言（每张截图前） | **140 / 140** | 0 | 23 张场景图 × 6 项 + 2 项场景级（初始浅色、收尾无新增报错）；`99-glass-gpu-check` 的 3 项计入「文件/行为」 |
| 文件断言 | **48 / 48** | 0 | 每张图：文件 > 8 KB、PNG 尺寸 == 视口尺寸（23×2 + GPU 轮 2） |
| 行为断言 | **38 / 38** | 0 | 含**入口③成功态 footer「书源管理」→ 书源视图 PASS**；主题切换、统计/书源视图、入口①②④、搜索/更新/多选/更多菜单/空态、M2 状态保留、GPU glass 轮等 |
| 几何断言 | **89 / 89** | 0 | 设置面板 5 tab × 2 视口、统计/书源嵌入视图、800×600 书架、菜单/多选条不溢出等 |
| **合计** | **315 / 315** | **0** | 140 + 48 + 38 + 89 |
| 未触发 / 跳过 | **0** | — | 上一版仅有的「入口③成功态未触发」已随 R2 修复走通并转为硬断言 PASS（见 §4） |
| 致命错误 | 0 | — | — |
| 失败项 | **0** | — | — |

> 说明：上一版行为断言为 40 项（其中 3 项是「清空书源 → 错误态『去书源管理』」的回退诊断断言）；R2 修复后成功态 footer 直接有「书源管理」，脚本走成功态硬断言（1 项），不再进入错误态回退分支，因此行为断言总数由 40 变为 38，全部 PASS。

### 2.1 每张截图前 6 项硬断言（23 张场景图全部 PASS）

| # | 断言 | 结果 / 实测 |
|---|---|---|
| 1 | `!document.querySelector('#preload-diag')` | 全部无（`#preload-diag` 不出现） |
| 2 | `!document.querySelector('#runtime-diag')` | 全部无（`#runtime-diag` 不出现） |
| 3 | `documentElement.scrollWidth <= window.innerWidth` | 1280 场景 `1280 <= 1280`；800 场景 `800 <= 800` |
| 4 | `.content.scrollWidth <= .content.clientWidth + 1` | 1280：`1158 / 1158`；800：`714 / 714` |
| 5 | 无 `Runtime.exceptionThrown` / `console.error`（CDP 收集，按场景增量核对 + 结束收尾 1 次） | 全程 **0 条**（`Log.entryAdded(level=error)` 亦 0 条） |
| 6 | `.rail` 可见（rect > 0 且在视口内） | 1280：rect `16,16 78×868`；800：rect `10,10 58×580`；computed `backdrop-filter = blur(28px) saturate(1.8)` |

### 2.2 主题切换（真实走 rail 按钮）

| 检查 | light | dark |
|---|---|---|
| `documentElement.dataset.theme` | `light` | `dark` |
| `.rail-theme[aria-pressed]` | `false` | `true` |
| `aria-label` | 深浅外观：当前浅色，切换到深色 | 深浅外观：当前深色，切换到浅色 |
| `body` 计算背景色 | `rgb(245, 243, 237)` | `rgb(15, 14, 12)` |
| `.rail` 计算背景色 | `rgba(252, 251, 248, 0.6)` | `rgba(34, 32, 28, 0.58)` |

- 深 → 浅再点一次可恢复（`dataset.theme=light`、`aria-pressed=false`），书架/统计/书源三处均验证。
- 深色截图 `02` / `04` / `06` 实际切到 dark 后拍摄；浅色 `01` / `03` / `05` 为 light。

---

## 3. 行为断言明细（38/38 PASS）

### 3.1 书架首屏（01-shelf-light）

- 标题 `书架`、副标题 `74 本在架 · 4 本有更新`；`显示 74 / 74 本`；卡片 74 张。
- hero：`继续阅读 · accept-sample · 已读 67%`（`bookLastReadAt` 选最近阅读的 accept-sample）。
- 更新行 4 张 `.up-card`（含 `+3/+2/+12/+1 章`、`看新章`），且 `.update-notice` 不出现（视觉去重生效）。
- 顶栏「导入」按钮新渐变（F6 已修复）；卡片更新徽标浅底深字（R1 复审修复，见 §7.4）。
- 卡片左上角「更新 +N 章」徽标在浅色（01）与深色（02）下均为浅底 `#FBEFE4` + 深字 `#8A4A1E`；`02-shelf-dark` 中在浅色/深绿封面上均清晰可读。

### 3.2 搜索过滤 / 空态（15 / 16，已修复并复测）

| 项 | 实测（最终一轮） |
|---|---|
| 输入「雪」（聚焦输入框） | `.grid .book-card` = 1（`雪中悍刀行`）；计数 `显示 1 / 74 本`；`.tb-search-clear` 出现；输入框保持聚焦；无 `.no-match`；**hero 仍显示=false、updates-row 仍显示=false；有输入时 Ctrl K 提示仍显示=false**（脚本实测：`hero 仍显示=false；updates-row 仍显示=false；有输入时 Ctrl K 提示仍显示=false`） |
| 输入「不存在的书」 | `.no-match` 出现；标题 `没有找到匹配的书`；说明含查询词；卡片 0；计数 `显示 0 / 74 本`；两个动作：`清空搜索`、`去在线搜书找找`；**hero/更新行隐藏**，空态紧接书架头、首屏居中可见；无 Ctrl K 提示 |
| 800×600 窄窗空态（脚本诊断） | **`{"h3Top":336,"h3Bottom":364,"viewportH":600,"heroVisible":false,"updatesVisible":false,"listScrollTop":0,"scrollable":false} → 首屏可见`**（修复前为 top=669/bottom=697 不可见；F2 已关闭） |
| 截图 | `15-search-filter.png`（246.8 KB）、`16-search-empty.png`（244.9 KB）均已刷新；肉眼确认 15 只剩书架头 + 1 张结果卡，16 只剩书架头 + 居中空态，无错位/截断 |

### 3.3 有更新筛选（17）

- 点更新行 `.up-all`（查看全部）→ `.upd-filter[aria-pressed=true]` 且 `.is-active`；卡片 4 张（雪中悍刀行/重燃青葱时代/灾变卡皇/仙人消失之后）；计数 `显示 4 / 74 本`。
- 更新行仍 4 张 `.up-card`，`goLabels=["看新章","看新章","看新章","看新章"]`；`.update-notice` 不出现。

### 3.4 多选态（18）

- 点 `[aria-label="多选模式"]` → `.selbar` 出现；勾选前 3 本 → `.sel-count b = 3`、3 张 `.is-selected`、74 个 checkbox；模式按钮 `aria-pressed=true`。
- 批量按钮 5 个且均可用：`全选当前`、`清空`、`批量分类`、`批量删除`、`批量导出 TXT`；`.selbar` `scrollWidth 1116 / clientWidth 1116`。

### 3.5 更多菜单（19）

- `.more-menu` rect `(1010,150,224×521)`，完整落在 1280×900 视口内；内部无横向溢出（222/222）。
- 11 个 `.menu-item`：忽略文件名单、书源管理（78 源）、Legado 同步、阅读统计、阅读设置、跨书全文搜索、摸鱼增强、数据备份与恢复、导出书单、清理缓存、帮助与反馈。
- 每行本数滑块 `.cols-range`：`min=4 max=8 step=1 value=5`（位于 `.menu-setting` 内）。

### 3.6 空书架（20，`?seed=empty`）

- `.empty-state[aria-label="书架还是空的"]`：`h2=书架还是空的`，`p=点击「导入书籍」或「在线搜书」添加第一本书。`，动作 `[导入书籍, 在线搜书]`；rect `(106,86,1158×798)`。
- 无 `.hero` / `.grid`；topbar `书架` / `0 本在架 · 0 本有更新`；topbar 导入按钮存在。

### 3.7 M2 书架状态保留（列表视图 / 排序 / 分类 / 多选）

| 步骤 / 断言 | 结果（最终一轮仍 PASS） |
|---|---|
| 点 `.view-switch [aria-label="列表视图"]` | PASS：`.grid.is-list` 存在，视图按钮 `aria-label=列表视图` 为 `aria-pressed=true` |
| 列表视图 `.list-scroll.scrollTop=240` → 点 rail 统计 | PASS：`.content--stats`，嵌入统计 dialog 可见；期间 `.view-shelf` 不可见（rect 0）但 `.view-shelf .grid.is-list` **仍在 DOM**（v-show 未卸载） |
| 点 rail 书架返回 | PASS：`.grid.is-list` 仍在；视图按钮仍为列表态；滚动位置 `scrollTop 240 → 240` |
| 排序选「阅读历史」+ 分类选「武侠」+ 多选 2 本 | 设置生效：`排序方式：阅读历史`、分类按钮 `武侠`、`.sel-count b=2`、3 张卡片（首卡 `雪中悍刀行`）、`显示 3 / 74 本` |
| 再次 rail 统计 → rail 书架 | PASS：全部保持 —— 排序 title 仍 `排序方式：阅读历史`；分类仍 `武侠`（卡片 3 张）；`.selbar` 仍在、已选仍 2 本、2 张 `.is-selected`；`.grid.is-list` 仍在、视图按钮仍列表态；首卡与计数逐字段一致（before/after 快照相同） |

### 3.8 书源视图内交互

- **添加书源面板（21）**：点书源工具栏「添加书源」→ `#sm-add-text` 可见（书源地址/JSON textarea、导入/取消按钮）。
- **清空书源二次确认**：上一版已验（`.clear-confirm` 文案 `确定清空全部 78 个书源吗？此操作不可撤销。`，按钮 `[确认清空, 取消]`；确认后 `共 0 个书源` + 表体空态）。本轮因 entry-3 成功态已走通，未再进入错误态回退分支（清空逻辑本轮未改）。

### 3.9 每日推荐弹窗（23，R2 修复后）

- 默认 fixture：加载完成处于**成功态** —— 3 张 `.rec-card`：`剑起青云`（匹配 96）、`九霄剑帝`（匹配 93）、`江湖问剑录`（匹配 89）；meta `今日已生成 · 关键词： 武侠 玄幻`；`.mode-tip` 空（AI 模式），`.err` 空。
- **footer 按钮 = `["书源管理", "换一批", "关闭"]`**；`entryLinks=[{"text":"书源管理","cls":"btn"}]`。截图 `23-daily-recommend.png`（294.8 KB）已刷新，footer 三个按钮单行、布局正常。

---

## 4. 书源入口核对（三处全部走通 + 更多菜单附加）

| 入口 | 操作路径 | 结果 |
|---|---|---|
| ① rail「书源」 | `[data-view="sources"]` | **PASS**：`content--sources`，嵌入 `role=dialog[aria-label="书源管理"]` 可见，表格数据行 78 |
| ② 在线搜书「书源管理」 | 点 `[aria-label="在线搜书"]` → 弹窗 footer 按钮 `书源管理` | **PASS**：在线搜书弹窗关闭 → 书源视图（78 行）；footer 按钮实测 `["书源管理","关闭"]` |
| ③ 每日推荐「书源管理」（**成功态**，R2 修复后） | 点 `.head-daily`（每日推荐）→ 等加载完（3 张推荐卡）→ 点弹窗 footer「书源管理」按钮 | **PASS**（脚本硬断言）：`recCards=3 footButtons=["书源管理","换一批","关闭"] entry=[{"text":"书源管理","cls":"btn"}] → title="书源" 表格数据行=78`；每日推荐弹窗关闭、`content--sources`、书源管理嵌入 dialog 可见 |
| 附：更多菜单「书源管理」 | 更多设置 → 点菜单项 `书源管理` | **PASS**：菜单关闭 → 书源视图，表格数据行 78 |

- **脚本本轮调整（仅 entry-3 场景逻辑）**：把每日推荐**成功态** footer「书源管理」从「有则点、无则 skip + 错误态回退」收紧为**硬断言**——先校验 `footButtons` 含 `书源管理` 且弹窗内存在匹配入口，再点 `.foot button`（精确文本「书源管理」），断言每日推荐弹窗关闭 + `content--sources` + 书源管理 dialog 可见，并记录 topbar 标题与表格数据行。**若成功态 footer 缺失该按钮，会 `record(..., false, ...)` 记 FAIL（不再 skip）**，随后才走错误态诊断回退。其余场景/CLI 逻辑本轮未动。
- 上一版曾登记为「已知偏差 / 不修（仅错误态有入口）」；复审 R2 已在成功态 footer 新增「书源管理」（`@click="emit('open-sources')"`，带 `i-db` 图标），App 的 `@open-sources="dailyRecommendOpen = false; view = 'sources'"` 绑定保持不变。**F1 已修复并复测关闭**；错误态 `.err` 的「去书源管理」仍保留，本轮未再触发（`skipped=0`）。

---

## 5. 视觉几何断言（89/89 PASS）

### 5.1 阅读设置面板 5 tab × 2 视口（R7 去 aria-modal 后复核）

| 场景 | 视口 | 面板 rect (x,y,w,h / right,bottom) | `.dialog` sw/cw | 当前 panel sw/cw | `.tabs` sw/cw | `.foot` sw/cw | `.body` sh/ch | tab 内可见元素越界 |
|---|---|---|---|---|---:|---:|---:|---:|---:|
| 外观（07，F3 修复后） | 1280×900 | 850,10 420×880 / 1270,890 | 418/418 | 370/370 | 376/376 | 418/418 | 752 / 653 | 0 |
| 翻页（08，F4 修复后） | 1280×900 | 同左 | 418/418 | 370/370 | 376/376 | 418/418 | 770 / 653 | 0 |
| 窗口与隐藏（09） | 1280×900 | 同左 | 418/418 | 370/370 | 376/376 | 418/418 | 653 / 653 | 0 |
| 其他（10） | 1280×900 | 同左 | 418/418 | 370/370 | 376/376 | 418/418 | 653 / 653 | 0 |
| AI 功能（11） | 1280×900 | 同左 | 418/418 | 370/370 | 376/376 | 418/418 | 653 / 653 | 0 |
| 外观（12，截图，F3 修复后） | 800×600 | 370,10 420×580 / 790,590 | 418/418 | 370/370 | 376/376 | 418/418 | 752 / 353 | 0 |
| 翻页（仅断言） | 800×600 | 同 800 左 | 418/418 | 370/370 | 376/376 | 418/418 | 770 / 353 | 0 |
| 窗口与隐藏（仅断言） | 800×600 | 同 800 左 | 418/418 | 370/370 | 376/376 | 418/418 | 533 / 353 | 0 |
| 其他（仅断言） | 800×600 | 同 800 左 | 418/418 | 370/370 | 376/376 | 418/418 | 353 / 353 | 0 |
| AI 功能（13，截图） | 800×600 | 同 800 左 | 418/418 | 370/370 | 376/376 | 418/418 | 353 / 353 | 0 |

- 5 个 tab 在 1280×900 与 800×600 下均满足 `panel.scrollWidth <= panel.clientWidth + 1`（370/370）、`.dialog`（418/418）、`.body`（418/418）无横向溢出、tab 内可见元素横向越出面板/视口数量为 0；右侧抽屉完全落在视口内（1280 时 right=1270；800 时 right=790）。
- 每个 tab 的 `role=tabpanel` 仅 1 个可见，激活 tab 的 `.tab.on` 文案与 panel `aria-label` 一致；5 个 tab 依次为 `外观 / 翻页 / 窗口与隐藏 / 其他 / AI 功能`。
- 纵向滚动：外观/翻页内容较长，在 800×600 下需在 `.body` 内纵向滚动（1280×900 下外观 752>653、翻页 770>653 也可滚动）；窗口与隐藏/其他/AI 在 1280 无需滚动，窗口与隐藏在 800 下可滚动（533>353）。`padding-bottom: 68px` + `scroll-padding-bottom` 保证滚到底最后控件不被 footer 压住。属预期，见 F8。
- **F3 修复（复测）**：`.seg` 不再换行 —— `07-settings-appearance.png`（1280）与 `12-settings-800-appearance.png`（800）中「分页方式」行 `自适应 / 固定字数 / 200 字 / 页` 在同一行；`.seg` 高 34px（修复前 59px）。
- **F4 修复（复测）**：`.shortcut-grid .field { grid-template-columns: 100px minmax(0,1fr) }`；`08-settings-paging.png` 中 `上一页（副 2）`、`下一页（副 2）` 与全部快捷键标签均为单行（脚本 `labelWraps=[]`）。
- **R7 复核（设置抽屉去 `aria-modal`）**：源码 `<section class="dialog" role="dialog" aria-label="阅读设置">` 已无 `aria-modal`；抽屉仍以 `role=dialog` + `aria-label="阅读设置"` 被脚本定位，5 tab × 两视口几何判定全部通过；视觉无变化，`.mask` 透明 + `pointer-events:none`（左侧 rail / 背景书架不被遮挡）仍生效。
- 说明：`tabs` 内部 `overflow-x:auto` 是计划允许的，实测 376/376 未触发横向滚动。

### 5.2 统计视图（03 / 04）

- 嵌入 dialog：`1120×529` @ (125,90)，bottom=619；`sw/cw = 1118/1118`（浅/深一致）。
- 4 张 `.statcard`；柱状图 `.barcol` 7 根全部可见（6 根非零 —— 周一 0 分钟无柱，属 fixture 数据）；`.rank-list .rank-item` 3 项全部可见；`chartPanelVisible=true`；无 `.empty-state`（有数据状态）。

### 5.3 书源视图（05 / 06）

- 嵌入 dialog：`1120×3981` @ (125,90)（整表随 `.content` 纵向滚动，`content scrollHeight 4011 / clientHeight 798`）；`dialog sw/cw = 1118/1118`；`table sw/cw = 1070/1070`（浅/深一致）。
- 表格数据行 **78**，`共 78 个书源`；表可见；无横向溢出。

### 5.4 800×600 书架（14）

- `window.innerWidth=800`，`innerHeight=600`。
- 顶层容器 `scrollWidth <= clientWidth + 1` 全部通过：`.topbar`、`.tool-panel`、`.toolbar-line`、`.books-head`、`.head-tools`、`.shelf`、`.list-scroll`、`.grid`。
- `.rail` rect `10,10 58×580`；`.rail-label` `display:none`（≤860px 图标模式）；品牌块正常。
- `.topbar` rect `76,10 714×54`（right 790）；`.tool-panel` `92,86 682×48`（right 774）；`.toolbar-line` `102,94 662×32`，`flex-wrap: wrap`、`row-gap: 5px`；`.books-head` `92,485 682×32`；`.head-tools` `672,485 98×32`。
- `.grid` 5 列，首卡 `119×219` @ (96,535)；卡片共 74。
- `.today`（今日 47′）在 `max-width:1240px` 下按 CSS 隐藏（设计如此）；1280 下显示。
- **搜索空态窄窗复测**：`Bookshelf.vue` 在 `hasQuery` 时不再渲染 `.hero` / `.updates-row`；本轮诊断实测 `h3Top=336 / h3Bottom=364 / viewportH=600 / heroVisible=false / updatesVisible=false / scrollable=false → 首屏可见`（修复前 top=669/bottom=697 不可见，F2 已关闭）。

---

## 6. backdrop-filter / glass GPU 对照（最终一轮数据）

| 项 | `--disable-gpu`（主轮，01-shelf-light.png） | `--enable-gpu --use-gl=angle --use-angle=swiftshader`（99-glass-gpu-check.png） |
|---|---|---|
| 文件 | `01-shelf-light.png` 418.6 KB, 1280×900 | `99-glass-gpu-check.png` 382.3 KB, 1280×900 |
| `.rail` computed `backdrop-filter` | `blur(28px) saturate(1.8)` | `blur(28px) saturate(1.8)` |
| `.rail` computed `background-color` | `rgba(252, 251, 248, 0.6)` | `rgba(252, 251, 248, 0.6)` |
| `.topbar` computed `backdrop-filter` | `blur(28px) saturate(1.8)` | `blur(28px) saturate(1.8)` |
| `.tool-panel` computed `backdrop-filter` | `blur(24px) saturate(1.8)` | `blur(24px) saturate(1.8)` |
| `CSS.supports('backdrop-filter','blur(1px)')` | true（rail 计算值含 blur 即证） | true |
| WebGL / renderer | — | `webgl=true`；`ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)` |
| 诊断条 / page errors | 无 / 0 | 无 / 0 |

**像素差异（脚本内 PNG 解码，逐像素 RGB 绝对差 0–255；本轮刷新后的 01 / 99）：**

| 区域 | meanAbsDiff | maxDiff | 像素差 >2 占比 | 像素差 >16 占比 |
|---|---:|---:|---:|---:|
| 全图 1280×900 | 0.564 | 100 | 4.136 % | 0.418 % |
| rail 区域 (16,16 78×868) | 0.240 | 83 | 1.428 % | 0.455 % |

- 判断：两轮计算样式相同、WebGL 走 SwiftShader 软件 GPU；像素差集中在文字/抗锯齿边缘量级（mean 0.56/255，>16 的强差异像素仅 0.42%），肉眼对照 `01` 与 `99` 无任何色块缺失、玻璃半透明与背景模糊两轮都在。**未发现 GPU 轮有明显渲染缺失**。
- 局限：这是 headless + SwiftShader 软件渲染，不等于真实硬件 GPU / uTools Electron 的合成效果；`@supports not(backdrop-filter)` 的实色兜底在本机（supports=true）未触发，未在「不支持 backdrop-filter」的浏览器里实测。真实 uTools 窗口观感仍按计划第 6 节「待实机复核」。

---

## 7. 问题清单（最终状态：F1–F6 已修复/关闭；复审修复 R1/R2/R5/R7 复核）

> 最终一轮硬断言全绿（315/315，0 FAIL、0 跳过）。初版 F1–F6 均已修复并复测关闭；复审 R1（书卡更新徽标）、R2（每日推荐成功态书源管理）、R7（设置抽屉去 aria-modal）、R5（浅色小字对比度）均已复核通过；F7–F9 为观察项（非缺陷）。

### 7.1 问题 / 修复最终状态表

| ID | 最终状态 | 原严重度 / 类型 | 问题 / 证据 | 相关文件（owner） | 修复与复测结论 |
|---|---|---|---|---|---|
| **F1** | **已修复 / 关闭（复测通过）** | 中（原）/ 入口可达性 | 【初版】每日推荐弹窗**成功态**无「书源管理」入口（footer 仅 `换一批`/`关闭`）；上一版曾按 lead 确认登记为「已知偏差 / 不修」 | `DailyRecommendDialog.vue`（本轮 R2 复审修复） | **R2 修复**：成功态 footer 新增「书源管理」按钮（`v-if="!loading && (items.length \|\| !error)"`，`@click="emit('open-sources')"`，带 `i-db` 图标）；App `@open-sources="dailyRecommendOpen = false; view = 'sources'"` 绑定不变。**本轮复测**：`23-daily-recommend.png` footer 为 `["书源管理","换一批","关闭"]`；脚本成功态分支真实点击该按钮 → 弹窗关闭 → 书源视图（`title="书源"`，表格 78 行）**PASS**；成功态入口已收紧为硬断言（缺失即 FAIL，不再 skip）；错误态 `.err` 的「去书源管理」保留未动 |
| **F2** | **已修复 / 关闭（复测通过）** | 中 / 书架 UX·搜索态 | 搜索过滤/空态时 hero「继续阅读」与「有更新」横排仍显示；800×600 空态标题 `top=669/bottom=697 > 600` 首屏不可见 | `Bookshelf.vue`（W2） | 修复：`.hero` / `.updates-row` / `.update-notice` 条件加 `!hasQuery`。复测：15 仅书架头 + 1 张结果卡，`hero 仍显示=false`、`updates-row 仍显示=false`；16 空态居中可见、`hero 仍显示=false`；800×600 空态 `h3Top=336/h3Bottom=364` 首屏可见；截图 15/16 已刷新 |
| **F3** | **已修复 / 关闭（复测通过）** | 低 / 设置·外观排版 | 「分页方式」`.seg` 换行导致 `字 / 页` 掉到下一行 | `ReaderSettingsDialog.vue`（W3） | 修复：`.seg .input.num { width: 64px }`、`.seg .unit { flex: none; white-space: nowrap }`。复测：07（1280）与 12（800）中「分页方式」为单行 `自适应 / 固定字数 / 200 字 / 页`；`.seg` 高 34px；硬断言通过。脚本「排版观察」旁注仍会因 top 差几 px 误报，见 §7.2 |
| **F4** | **已修复 / 关闭（复测通过）** | 低 / 设置·翻页排版 | `上一页（副 2）`/`下一页（副 2）` 在 84px 标签列折成两行 | `ReaderSettingsDialog.vue`（W3） | 修复：`.shortcut-grid .field { grid-template-columns: 100px minmax(0, 1fr) }`。复测：`08-settings-paging.png` 中所有快捷键标签单行；本轮 `labelWraps=[]`（翻页 tab 无折行 note） |
| **F5** | **已修复 / 关闭（复测通过）** | 低（可选）/ 顶栏 | 搜索框有输入时清除 × 与 `Ctrl K` 提示同时显示 | `App.vue`（W1） | 修复：`.tb-kbd` 改为 `v-if="!shelfQuery"`。复测：15 有输入「雪」时 `Ctrl K 仍显示=false`，仅保留清空 ×；本轮脚本诊断 `hero 仍显示=false；updates-row 仍显示=false；有输入时 Ctrl K 提示仍显示=false` |
| **F6** | **已修复 / 关闭（复测通过）** | 低（可选）/ 对比度 | 顶栏「导入」白字压旧渐变顶 `#1b9079` ≈ 3.95:1 | `ImportButton.vue`（W1） | 修复：渐变改为 `linear-gradient(180deg, #0d6e5e, #0a5a4d)`（浅/深同）；白字对比度顶 6.16:1、底 8.13:1；刷新截图 01/02/14 可见新渐变按钮 |
| **R1** | **复审修复复核通过** | — / 书卡更新徽标 | 深色主题下书卡 `.update-badge` 原用暗色 `--accent-soft`/`--accent-600`（近透明底 + 浅橙字），叠在浅色/绿色封面上仅 ~1.5–3.2:1 | `BookCard.vue`（复审修复） | 复核：`02-shelf-dark.png` 中 4 张卡的「更新 +N 章」徽标为**与主题无关的浅底深字**：bg `#FBEFE4`、border `#E6C3A4`、color `#8A4A1E`（源码注释实测 6.03:1）；在浅色封面、深绿封面、深色主题下均清晰可读；`01-shelf-light.png` 同步正常；无新视觉异常 |
| **R2** | **复审修复复核通过** | — / 每日推荐 footer | 成功态 footer 原仅 `换一批`/`关闭`（即 F1） | `DailyRecommendDialog.vue` | 见 F1：footer 新增「书源管理」按钮，三条按钮（`书源管理`/`换一批`/`关闭`）单行不溢出，`23-daily-recommend.png` 布局正常；entry-3 成功态点击后进入书源视图 78 行 PASS |
| **R7** | **复审修复复核通过** | — / 无障碍语义 | 阅读设置抽屉原带 `aria-modal="true"`（实际为不阻断背景的右侧抽屉，“模态”语义不准确） | `ReaderSettingsDialog.vue` | 复核：源码为 `<section class="dialog" role="dialog" aria-label="阅读设置">`（无 `aria-modal`）；5 tab × 1280×900 / 800×600 几何断言仍全过，抽屉定位/宽度/滚动/视觉无变化；脚本以 `role=dialog` + `aria-label` 定位，不受影响 |
| **R5** | **复审修复复核通过** | — / 浅色对比度 | 浅色主题部分小字（说明/提示/单位/计数）对比度偏低 | 相关组件样式（复审修复；`tokens.css` 既有 `--text-*` 值未改） | 复核：刷新截图 `07/08/12/16` 等浅色小字（`.tb-sub`、空态说明、设置提示/单位、预览副标题、计数）清晰可读；无截断/错位/换行变化；硬断言全过 |
| F7 | 观察·非缺陷（未变） | — / 窄窗书架 | 800×600 更新行 `.up-row` 第 3 张卡被右边缘裁切 —— 横向滚动区（`overflow-x:auto; scrollbar-width:none`）；页面/容器无横向溢出（`.content 714/714`）。截图 `14-shelf-800-light.png` | `Bookshelf.vue`（W2，可选） | 保留观察：可加右缘渐隐提示；非缺陷、可不改 |
| F8 | 观察·非缺陷（未变） | — / 窄窗设置 | 800×600 下设置外观/翻页 `.body` 内容高度超过 353px 视口，需在 `.body` 内纵向滚动（sh 752/770 vs ch 353）；无横向溢出。截图 `12-settings-800-appearance.png` | `ReaderSettingsDialog.vue`（W3） | 保留观察：滚动容器正常表现；无需改 |
| F9 | 观察·非缺陷（未变） | — / hero 小封面 | hero 小封面内英文样例书名 `accept-sample` 按字符断成 `accep / t- / sample`（01/12/14 可见）；仅 fixture 样例书，中文书名正常 | `Bookshelf.vue`（W2，可选） | 保留观察：可加 `word-break: keep-all` 或缩字号；优先级最低，可不改 |

### 7.2 「排版观察」旁注的判定口径、本轮实测与误报说明

- 脚本里的 `[记录] … 排版观察：…` 是**启发式诊断旁注（note）**，**不参与 exitCode、不计入通过/失败**；最终判定以刷新截图 + 硬几何断言（`panel/dialog/body scrollWidth <= clientWidth + 1`、tab 内越界元素数 = 0）为准。
- 判定口径（见 `scripts/capture-fuyu.mjs` 的 `checkSettingsGeometry`，本轮未改该判定逻辑）：
  - `.seg` 换行：收集 `.seg` 子项的 `getBoundingClientRect().top`（四舍五入取整）放入集合，集合大小 > 1 即 note「`.seg` 发生换行」。
  - label 折行：对 `.field > label` 计算 `Math.round(rect.height / computedLineHeight)`，≥ 2 即 note「字段 label 折行」。
- **本轮实测（证明该口径会误报）**：最新运行日志中 07（1280）与 12（800）仍打印「排版观察：`.seg`（分页方式）发生换行」，但数据是：`seg 高 34px`，子项 `自适应 top=474 h=32`、`固定字数 top=474 h=32`、数字输入框 `top=473 h=34`、`字 / 页 top=481 h=18`。四个子项 `top` 极差 8px 仅来自控件高度/基线对齐（32 / 34 / 18px 高的控件按 `align-items:center` 垂直居中），`.seg` 总高 34px **等于单行控件高度**；刷新截图 07 / 12 肉眼确认「分页方式」整行（含 `字 / 页`）在同一行 → **判为启发式误报，不是 F3 回归**。
- 其余旁注：`09-settings-window`（及 800 窗口 tab）仍 note「字段 label 折行」—— 数据为 `窗口宽度 需重开` / `窗口高度 需重开`，`h=43 / lineHeight=21 / lines=2`，来自 label 内嵌的行内徽章 `<em class="reopen-tag">需重开</em>`（设计上的「主标签 + 徽章」两行样式），不是 F4 那种把 `（副 2）` 拆开的断词折行；翻页 tab 已无 label 折行 note（F4 关闭）。
- 口径改进建议（本轮未改脚本，仅记录）：`.seg` 可改用「`.seg` 高度 <= 子项最大高度 + 4px」或按各子项垂直中心线容差（如 ±6px）判定；label 折行可排除含 `.reopen-tag` 等行内徽章的 label，或直接忽略 label note、只看视觉与硬断言。当前若日志出现上述两条旁注，按本节口径视为误报，不阻塞发布。

### 7.3 已核对且未发现问题的项（最终一轮）

- 全程无 `#preload-diag` / `#runtime-diag`、无 `console.error` / `Runtime.exceptionThrown` / `Log.entryAdded(level=error)`。
- 所有场景 `documentElement` 与 `.content` 无横向溢出；800×600 顶层容器（topbar / tool-panel / books-head / shelf / list-scroll / grid）全部无横向溢出；rail 在所有场景可见（800 时收成 58px 图标模式）。
- 深色主题：文字层次、卡片、`API`/`脚本待确认` 标签、按钮、统计「今天」柱与排行 #1 徽标（`var(--text-on-brand)` 深字）、书卡更新徽标（R1 浅底深字）均可读；未发现串色/不可读；浅/深截图成对一致。
- 浅色主题（R5 后）：顶栏副标题、空态说明、设置提示/单位/预览副标题、计数等小字清晰可读，无布局位移。
- 统计：4 统计卡 + 7 天柱状图（6 非零）+ 3 条排行全部可见；嵌入 dialog 无溢出。
- 书源：78 行表格渲染正常，长列表随 `.content` 滚动；添加面板正常。
- M2：列表视图 / 排序 / 分类 / 多选 / 列表滚动位置（scrollTop 240）在「统计 → 书架」往返后全部保留；切到统计时书架未卸载（`.grid.is-list` 在 DOM）。
- 更多菜单 11 项齐全（含每行本数滑块 4–8、书源管理 78 源）；多选批量 5 个动作可用；有更新筛选 4 本与更新行去重生效；空书架文案与动作正常。
- 顶栏搜索过滤/空态（hero/更新行已隐藏、Ctrl K 已隐藏、清空 × 正常、1 张结果 / 0 张空态及两个动作）、在线搜书弹窗、每日推荐弹窗成功态（footer 含书源管理，布局正常）、书源添加面板渲染正常。
- 设置面板：5 tab × 两视口无横向溢出、无越界元素、无 tab 丢失；F3/F4 修复后外观「分页方式」与翻页快捷键标签均单行；R7 去 `aria-modal` 后定位/几何/视觉无变化。
- 书源三入口全部走通：rail / 在线搜书 / 每日推荐成功态 footer「书源管理」（+更多菜单附加）；entry-3 成功后落到书源视图 78 行、标题「书源」。
- 对比度：导入按钮白字新渐变 6.16:1 / 8.13:1；书卡更新徽标 `#8A4A1E` on `#FBEFE4` = 6.03:1（源码注释）；深色关键 token 达标（`--text-3 #9a9484` on `#1e1c18` 5.62:1、`--text-4 #8f8a7c` 4.94:1、`--danger-600 #ff8a80` 7.45:1、`.rank-no.top` 用 `var(--text-on-brand)` 6.36:1、浅色 `.btn.primary` 白字 on `#0F7B68` 5.18:1）。
- glass：有/无 `--disable-gpu` 两轮计算样式一致、像素差异仅抗锯齿级（>16 差异 0.418%），无玻璃缺失。
- `@supports not (backdrop-filter…)` 实色兜底存在（theme.css），但本机 supports=true 未触发，未做「禁用 backdrop-filter」环境的实测（建议真机/低配环境复核）。

---

## 8. 截图索引（`docs/fuyu-1.4.0-shots/`，24 张均为最终刷新，7.27 MB）

| 文件 | 视口 | 主题 | 大小 | 内容 / 覆盖（最终版说明） |
|---|---|---:|---:|---|
| [01-shelf-light.png](fuyu-1.4.0-shots/01-shelf-light.png) | 1280×900 | light | 418.6 KB | 书架浅色：rail + topbar（搜索/新渐变「导入」按钮）+ 工具栏 + hero（accept-sample 67%）+ 更新行 4 卡 + 书架头 + 网格首屏 5 列；书卡更新徽标浅底深字（R1） |
| [02-shelf-dark.png](fuyu-1.4.0-shots/02-shelf-dark.png) | 1280×900 | dark | 404.6 KB | 书架深色（同 01；rail 主题按钮切换）；**R1 复核：4 张卡的「更新 +N 章」徽标为浅底 `#FBEFE4` 深字 `#8A4A1E`，在浅色/深绿封面上均清晰可读** |
| [03-stats-light.png](fuyu-1.4.0-shots/03-stats-light.png) | 1280×900 | light | 196.1 KB | 统计视图浅色：rail「统计」激活；嵌入「阅读统计」卡（4 统计卡、7 天柱状图、3 排行） |
| [04-stats-dark.png](fuyu-1.4.0-shots/04-stats-dark.png) | 1280×900 | dark | 179.9 KB | 统计视图深色（「今天」柱与排行 #1 徽标暗色适配） |
| [05-sources-light.png](fuyu-1.4.0-shots/05-sources-light.png) | 1280×900 | light | 187.1 KB | 书源视图浅色：rail「书源」激活；嵌入「书源管理」（工具栏/搜索/安全说明/未测提示/78 行表格首屏） |
| [06-sources-dark.png](fuyu-1.4.0-shots/06-sources-dark.png) | 1280×900 | dark | 190.6 KB | 书源视图深色（同 05） |
| [07-settings-appearance.png](fuyu-1.4.0-shots/07-settings-appearance.png) | 1280×900 | light | 433.4 KB | 设置抽屉 · 外观 tab；「分页方式」单行（F3 已修复：自适应 / 固定字数 / 200 字 / 页）；R7 去 aria-modal 无视觉变化 |
| [08-settings-paging.png](fuyu-1.4.0-shots/08-settings-paging.png) | 1280×900 | light | 395.5 KB | 设置 · 翻页 tab；快捷键标签单行（F4 已修复：上一页（副 2）/ 下一页（副 2））；鼠标与滚轮 |
| [09-settings-window.png](fuyu-1.4.0-shots/09-settings-window.png) | 1280×900 | light | 394.8 KB | 设置 · 窗口与隐藏 tab（窗口宽高 + 需重开徽章 / 移入延迟 / 小图标 / 窗口行为 / 显示 / 高级） |
| [10-settings-other.png](fuyu-1.4.0-shots/10-settings-other.png) | 1280×900 | light | 396.6 KB | 设置 · 其他 tab（TTS 朗读语速） |
| [11-settings-ai.png](fuyu-1.4.0-shots/11-settings-ai.png) | 1280×900 | light | 404.3 KB | 设置 · AI 功能 tab（启用 AI / 隐私 / 发送书名） |
| [12-settings-800-appearance.png](fuyu-1.4.0-shots/12-settings-800-appearance.png) | 800×600 | light | 237.1 KB | 800×600 设置 · 外观 tab（抽屉 420×580 右对齐；「分页方式」单行（F3）；`.body` 纵向滚动；footer 两行） |
| [13-settings-800-ai.png](fuyu-1.4.0-shots/13-settings-800-ai.png) | 800×600 | light | 245.9 KB | 800×600 设置 · AI 功能 tab |
| [14-shelf-800-light.png](fuyu-1.4.0-shots/14-shelf-800-light.png) | 800×600 | light | 274.2 KB | 800×600 书架浅色（rail 58px 图标模式、搜索/新渐变导入、工具行、hero、更新行横向滚动裁切见 F7、网格） |
| [15-search-filter.png](fuyu-1.4.0-shots/15-search-filter.png) | 1280×900 | light | 246.8 KB | 搜索过滤态：输入「雪」聚焦 + 清空 ×；hero/更新行隐藏（F2）、Ctrl K 提示隐藏（F5）；仅 1 张「雪中悍刀行」，计数 显示 1 / 74 本 |
| [16-search-empty.png](fuyu-1.4.0-shots/16-search-empty.png) | 1280×900 | light | 244.9 KB | 搜索空态：输入「不存在的书」；hero/更新行隐藏（F2；`hero 仍显示=false`）、无 Ctrl K；书架头下居中显示「没有找到匹配的书」+ 清空搜索 / 去在线搜书找找；浅色小字清晰（R5） |
| [17-updates-filter.png](fuyu-1.4.0-shots/17-updates-filter.png) | 1280×900 | light | 393.1 KB | 有更新筛选态：点「查看全部」后工具栏「有更新 (4)」与书架头「4 本有更新」激活；网格 4 张卡；更新行仍 4 张 |
| [18-multiselect.png](fuyu-1.4.0-shots/18-multiselect.png) | 1280×900 | light | 394.4 KB | 多选态：`.selbar`（已选 3 本 / 全选当前 / 清空 / 批量分类 / 批量删除 / 批量导出 TXT）；前三张卡选中勾 |
| [19-more-menu.png](fuyu-1.4.0-shots/19-more-menu.png) | 1280×900 | light | 389.0 KB | 更多菜单：每行本数滑块 4–8 与 11 个菜单项（含「书源管理 78 源」） |
| [20-empty-shelf.png](fuyu-1.4.0-shots/20-empty-shelf.png) | 1280×900 | light | 254.6 KB | 空书架（`?seed=empty`）：rail + topbar（0 本在架·0 本有更新）+ 居中空态「书架还是空的」+ 导入书籍 / 在线搜书 |
| [21-sources-add-panel.png](fuyu-1.4.0-shots/21-sources-add-panel.png) | 1280×900 | light | 162.6 KB | 书源视图「添加书源」面板展开（地址/JSON textarea、导入/取消、免责声明） |
| [22-online-search.png](fuyu-1.4.0-shots/22-online-search.png) | 1280×900 | light | 327.9 KB | 在线搜书弹窗（输入框聚焦、搜索、筛选书源、热门搜索；footer「书源管理」「关闭」+ 78 书源提示；遮罩压暗背景） |
| [23-daily-recommend.png](fuyu-1.4.0-shots/23-daily-recommend.png) | 1280×900 | light | 294.8 KB | 每日推荐弹窗成功态：AI 3 张推荐卡 + 匹配分 + 加入书架；**footer = 书源管理（i-db 图标）/ 换一批 / 关闭（R2 修复）**，点击「书源管理」→ 书源视图 78 行（entry-3 PASS） |
| [99-glass-gpu-check.png](fuyu-1.4.0-shots/99-glass-gpu-check.png) | 1280×900 | light | 382.3 KB | 第二遍 Edge 以 `--enable-gpu --use-gl=angle --use-angle=swiftshader` 打开的书架首屏，用于与 01（`--disable-gpu`）比对 backdrop-filter / glass（见 §6） |

---

## 9. 复现、边界与说明

### 9.1 复现

```powershell
cd <repo>
node scripts/capture-fuyu.mjs
# 期望：退出码 0；docs/fuyu-1.4.0-shots/ 下 24 张 PNG；stdout 末尾打印汇总与 RESULT_JSON
```

- 脚本运行前会清理 `docs/fuyu-1.4.0-shots/` 下的旧 PNG，然后重新生成全部 24 张。
- 脚本会启动两个临时 Edge 实例（主轮 `--disable-gpu`、GPU 对照轮），使用 `os.tmpdir()` 下独立 profile 目录，结束即关闭并清理 profile。
- 所有页面操作均为真实 DOM 点击/输入（`element.click()`、原生 value setter + input/change 事件），主题切换/视图切换/菜单/弹窗/入口点击全部走页面 UI；没有直接改 Vue 内部状态，也没有用脚本伪造断言结果。
- 报错/失败会让脚本 `exitCode=1` 并打印 `[FATAL]` / 失败断言清单；最终一轮为 0 失败、`skipped=[]`。

### 9.2 覆盖边界 / 限制与免过期说明（如实写明）

1. **环境**：headless Edge + `file://` + fixture mock（`window.utools` / `window.api` / `dbStorage` 内存实现）；不是真实 uTools / Electron 窗口，实机观感与交互（滚动条、字体、真实 GPU 合成、文件对话框）仍需按计划第 6 节「待实机复核」。
2. **fixture 数据**：截图内容来自 `scripts/ui-shot-fixture.json` 演示数据，不含真实账号数据；`accept-sample`、`_tmp_signatures` 等是 fixture 自带样例（后者被启动清理，所以书架 74 而非 75）；书源 78 个来自 fixture；每日推荐的 3 本书/AI 理由来自 mock（`utools.ai` 预置返回）。
3. **GPU 轮**：`--use-angle=swiftshader` 是 SwiftShader 软件 Vulkan 渲染，验证的是「有 GPU 合成路径且支持 backdrop-filter 时页面不崩、样式仍在、与 disable-gpu 像素级接近」，不等价于硬件 GPU；`@supports not(backdrop-filter)` 实色兜底在本机未触发。
4. **书源入口③**：R2 修复后已**全部走通**——成功态点 footer「书源管理」→ 书源视图 78 行（硬断言 PASS）；脚本成功态已不再 skip，`skipped=[]`。错误态 `.err` 的「去书源管理」保留未动，本轮未再进入错误态回退分支（清空书源逻辑本轮未改，上一版已验证）。
5. **未覆盖**：`src/reader/**` 阅读器（本次不改，脚本不打开 reader.html）；1024×768（本轮清单未要求，仅 1280×900 与 800×600）；真实导入文件对话框 / 真实在线搜书网络结果 / 真实 AI（mock 返回）；`@supports` 兜底的真实触发。
6. **写作用域**：新增 `scripts/capture-fuyu.mjs`、`docs/fuyu-1.4.0-shots/*.png`（24 张）与 `docs/FUYU-1.4.0-SHOTS-REPORT.md`；本轮仅改 `scripts/capture-fuyu.mjs` 的 entry-3 场景逻辑（成功态 footer「书源管理」硬断言、缺失时 record FAIL 替代 skip，并更新错误态诊断 note），其余脚本逻辑/CLI 未动；未改 `src/**`、`test/**`、`package.json`、旧截图脚本、fixture；未 git commit。
7. **免过期说明（防旧结论误导）**：
   - 旧版报告里的「F1 已知偏差 / 不修（成功态无书源管理入口）」**已过期**：复审 R2 已在成功态 footer 新增「书源管理」，F1 现为**已修复/关闭**，entry-3 为真实 PASS。
   - 旧版「行为断言 40/40」「未触发 1 项」**已过期**：现为 **38/38**、**未触发 0**（原因见 §2 说明）；其余计数仍为场景 140/140、文件 48/48、几何 89/89，合计 315/315。
   - 旧版「排版观察：`.seg` 换行」若在日志中仍出现，属启发式误报（`.seg` 高 34px 单行，见 §7.2），不代表 F3 回归；F3/F4 以刷新后 07/08/12 截图与硬几何断言为准。
   - 本报告中的所有截图大小、断言计数、glass 像素对比数据均取自**本轮最终运行**（dist 13:31:52 之后、13:35–13:36 生成）；后续若再改 src/rebuild，请重新运行脚本并刷新本报告，勿沿用本表大小。
   - 源码/构建时间戳：`dist/app.js`/`dist/app.css` 13:31:52（复审修复构建）；本轮截图 13:35:18–13:36:15；`scripts/capture-fuyu.mjs` 13:35:01（仅 entry-3 逻辑调整）；`src/main` 最近改动：`BookCard.vue`/`Bookshelf.vue` 13:26:38、`ReaderSettingsDialog.vue` 13:28:04、`DailyRecommendDialog.vue` 13:30:31。

---

## 10. 给 lead 的结论摘要（最终版）

- **运行结果**：lead 复审修复并重建 dist 后，本轮调整 entry-3 场景逻辑（仅此一处）并重跑 `node scripts/capture-fuyu.mjs`：**exit 0**；24 张 PNG 全部刷新（7.27 MB，最小 162.6 KB / 最大 433.4 KB，全部 > 8 KB、尺寸正确）；场景 140/140、文件 48/48、行为 38/38、几何 89/89，合计 **315/315 PASS**；失败 0、致命 0、未触发/跳过 **0**。
- **entry-3（每日推荐成功态「书源管理」）**：**PASS**。`footButtons=["书源管理","换一批","关闭"]`，`entryLinks=[{"text":"书源管理","cls":"btn"}]`；真实点击 footer「书源管理」→ 每日推荐弹窗关闭 → `content--sources` + 书源管理嵌入 dialog 可见，`title="书源"`，表格数据行 **78**。脚本已把成功态 footer「书源管理」收紧为硬断言（缺失即 FAIL，不再 skip）；错误态分支保留为诊断回退。**F1 已修复/关闭**。
- **复审修复复核**：R1 书卡更新徽标在 `02-shelf-dark.png` 为浅底 `#FBEFE4` 深字 `#8A4A1E`（6.03:1），深色下 4 张卡均清晰可读，无新异常；R2 见上；R7 设置抽屉已无 `aria-modal`，5 tab × 两视口几何/视觉无变化；R5 浅色小字（07/08/12/16 等）清晰可读，无截断/错位。
- **其余已修复/关闭**：F2 搜索时 hero/更新行隐藏 → 15/16 `hero=false`、`updates=false`、`Ctrl K=false`，800×600 空态 `h3Top=336/h3Bottom=364 ≤ 600` 首屏可见；F3 外观「分页方式」单行（07/12，`.seg` 高 34px）；F4 翻页快捷键标签单行（08，`labelWraps=[]`）；F5 有输入时 Ctrl K 隐藏；F6 导入按钮新渐变白字 6.16:1 / 8.13:1。
- **观察项（非缺陷，未变）**：F7 800×600 更新行横向滚动裁切；F8 800×600 设置外观/翻页 `.body` 纵向滚动（sh 752/770 vs ch 353）；F9 hero 小封面英文样例名断行。均非阻断、可不改。
- **截图异常情况**：抽查刷新后的 01/02/07/08/12/14/16/23，未发现新的错位、溢出、对比度或玻璃缺失问题；全部硬断言与 glass 对照通过（全图 `meanAbsDiff=0.564`、>16 差异 `0.418%`，rail 区域 `meanAbsDiff=0.240`）。`@supports` 兜底与真实硬件 GPU / uTools 实机观感仍待实机复核。
