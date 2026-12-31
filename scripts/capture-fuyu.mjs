#!/usr/bin/env node
/**
 * 墨玉阅读 1.5.0「浮玉 2.0 智能版」UI 视觉验证截图脚本（扩展自 1.4.0 浮玉脚本）
 *
 * 用 headless Edge + CDP 打开 dist/index.html，在页面脚本执行前注入
 * window.utools / window.api 的模拟实现和 ui-shot-fixture.json 的演示数据，
 * 通过真实 DOM 点击 / 输入走每个界面与状态，截图落盘到 docs/fuyu-1.5.0-shots/（保留 1.4.0 旧目录不动），
 * 并在每张截图前做硬断言（preload/runtime 诊断条、横向溢出、console.error / 异常、rail 可见）。
 *
 * 另外还包含：
 *  - M2 行为断言：列表视图 / 排序 / 分类 / 多选 在「统计 → 书架」往返后保持
 *  - 三处书源入口（rail / 在线搜书 / 每日推荐；另附更多菜单）最终进入书源视图
 *  - 设置面板 5 个 tab 在 1280×900 与 800×600 下的面板横向溢出几何断言
 *  - 1.5.0 新场景：主题三态跟随系统、AI 模型/思考/工具设置、后台每日更新授权、书卡弹窗、导入菜单、
 *    书单导出操作条、搜索框推送「有更新」筛选（书卡与调度均为页面 mock，不代表真实 Sharp/uTools 运行时）
 *  - 第二遍以 --enable-gpu --use-gl=angle --use-angle=swiftshader 启动 Edge 截 99-glass-gpu-check.png，
 *    与 --disable-gpu 的 01-shelf-light.png 做像素差异对比 + 打印 computed backdropFilter
 *
 * 用法（在仓库根目录）：
 *   node scripts/capture-fuyu.mjs
 *
 * 依赖：Node 24（内置 WebSocket / fetch）+ 本机 Edge。不需要 npm install。
 * 说明：截图里是 scripts/ui-shot-fixture.json 的演示数据，不是真实账号数据。
 * 不修改 src/**、test/** 与旧 scripts/capture-ui-screens.mjs。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import zlib from 'node:zlib'
import { spawn } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const FIXTURE_PATH = path.join(HERE, 'ui-shot-fixture.json')
const MAIN_HTML = path.join(ROOT, 'dist', 'index.html')
const OUT_DIR = path.join(ROOT, 'docs', 'fuyu-1.5.0-shots')
const VIEWPORT = { width: 1280, height: 900 }
const NARROW = { width: 800, height: 600 }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function findEdge() {
  const candidates = [
    process.env.EDGE_PATH,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ].filter(Boolean)
  for (const p of candidates) if (fs.existsSync(p)) return p
  throw new Error('找不到 Edge（可用 EDGE_PATH 环境变量指定 msedge.exe 的路径）')
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
  })
}

/* ------------------------------------------------------------------ *
 * 结果收集
 * ------------------------------------------------------------------ */
const results = {
  checks: [],
  notes: [],
  skipped: [],
  fatals: [],
  files: [],
  failed: false,
  glass: null,
  stats: null,
  sources: null,
  retention: null,
  dailyRecommend: null,
  settingsGeometry: [],
}

function record(kind, scene, name, ok, detail) {
  const label = { scene: '断言', file: '文件', behavior: '行为', geometry: '几何' }[kind] || kind
  results.checks.push({ kind, scene, name, ok: !!ok, detail: String(detail ?? '') })
  console.log(`  [${label}] ${ok ? 'PASS' : 'FAIL'} ${scene} :: ${name} — ${detail}`)
  if (!ok) results.failed = true
}

function note(scene, name, detail) {
  results.notes.push({ scene, name, detail: String(detail ?? '') })
  console.log(`  [记录] ${scene} :: ${name} — ${detail}`)
}

function skipCheck(scene, name, detail) {
  results.skipped.push({ scene, name, detail: String(detail ?? '') })
  console.log(`  [未触发] ${scene} :: ${name} — ${detail}`)
}

/* ------------------------------------------------------------------ *
 * 极简 CDP 客户端（Node 24 的全局 WebSocket）——复用旧脚本结构，追加错误事件收集
 * ------------------------------------------------------------------ */
class CDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl
    this.nextId = 1
    this.pending = new Map()
    this.waiters = new Map()
    this.open = false
    this.errors = [] // Runtime.exceptionThrown + Runtime.consoleAPICalled(type=error/assert)
    this.logErrors = [] // Log.entryAdded(level=error)，仅记录，不参与硬断言
  }
  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl)
      this.ws = ws
      ws.addEventListener('open', () => {
        this.open = true
        resolve()
      })
      ws.addEventListener('error', () => reject(new Error('CDP WebSocket 连接失败')))
      ws.addEventListener('close', () => {
        this.open = false
      })
      ws.addEventListener('message', (ev) => {
        let msg
        try {
          msg = JSON.parse(String(ev.data))
        } catch {
          return
        }
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id)
          this.pending.delete(msg.id)
          if (msg.error) rej(new Error(`CDP ${msg.error.message || JSON.stringify(msg.error)}`))
          else res(msg.result)
          return
        }
        if (!msg.method) return
        const list = this.waiters.get(msg.method)
        if (list && list.length) {
          this.waiters.delete(msg.method)
          for (const w of list) w.resolve(msg.params)
        }
        if (msg.method === 'Runtime.exceptionThrown') {
          const d = msg.params?.exceptionDetails
          const text = d?.exception?.description || d?.text || JSON.stringify(d)
          this.errors.push({ kind: 'Runtime.exceptionThrown', text: String(text) })
          console.error('[page exception]', text)
        } else if (msg.method === 'Runtime.consoleAPICalled') {
          const type = msg.params?.type
          if (type === 'error' || type === 'assert') {
            const args = msg.params?.args || []
            const text = args
              .map((a) => (a.value !== undefined ? String(a.value) : a.description || a.type || ''))
              .join(' ')
            this.errors.push({ kind: 'console.' + type, text })
            console.error('[page console.' + type + ']', text)
          }
        } else if (msg.method === 'Log.entryAdded') {
          const e = msg.params?.entry
          if (e && e.level === 'error') {
            const text = `${e.source || ''}: ${e.text || ''}${e.url ? ' @ ' + e.url : ''}`
            this.logErrors.push({ kind: 'Log.entryAdded', text })
            console.error('[page log]', text)
          }
        }
      })
    })
  }
  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  waitEvent(method, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`等待事件超时: ${method}`)), timeoutMs)
      const w = {
        resolve: (v) => {
          clearTimeout(timer)
          resolve(v)
        },
      }
      if (!this.waiters.has(method)) this.waiters.set(method, [])
      this.waiters.get(method).push(w)
    })
  }
  close() {
    try {
      this.ws?.close()
    } catch {}
  }
}

/* ------------------------------------------------------------------ *
 * 页面内工具：window.__shot（每次导航后由 seed 脚本重新建立）——旧脚本原样复制
 * ------------------------------------------------------------------ */
const SHOT_HELPERS = `
  window.__shot = {
    click(sel) {
      var el = document.querySelector(sel);
      if (!el) return 'MISSING ' + sel;
      el.click();
      return 'OK';
    },
    clickAria(label) {
      var el = document.querySelector('[aria-label="' + label.replace(/"/g, '\\\\"') + '"]');
      if (!el) return 'MISSING aria ' + label;
      el.click();
      return 'OK';
    },
    clickText(text) {
      var els = Array.prototype.slice.call(document.querySelectorAll('button, [role="menuitem"], [role="tab"], .hot'));
      var norm = function (e) { return (e.textContent || '').replace(/\\s+/g, ' ').trim(); };
      var el = els.find(function (e) { return norm(e) === text; }) || els.find(function (e) { return norm(e).indexOf(text) >= 0; });
      if (!el) return 'MISSING text ' + text;
      el.click();
      return 'OK';
    },
    clickDialogText(text) {
      var d = document.querySelector('.dialog');
      if (!d) return 'NO DIALOG';
      var els = Array.prototype.slice.call(d.querySelectorAll('button, [role="menuitem"], [role="tab"]'));
      var norm = function (e) { return (e.textContent || '').replace(/\\s+/g, ' ').trim(); };
      var el = els.find(function (e) { return norm(e) === text; }) || els.find(function (e) { return norm(e).indexOf(text) >= 0; });
      if (!el) return 'MISSING dialog text ' + text;
      el.click();
      return 'OK';
    },
    setVal(sel, value) {
      var el = document.querySelector(sel);
      if (!el) return 'MISSING ' + sel;
      var proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      var desc = Object.getOwnPropertyDescriptor(proto, 'value');
      desc.set.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return 'OK';
    },
    focusCard(name) {
      var cards = Array.prototype.slice.call(document.querySelectorAll('.book-card'));
      var c = cards.find(function (e) { return (e.textContent || '').indexOf(name) >= 0; });
      if (!c) return 'NO CARD ' + name;
      c.scrollIntoView({ block: 'center' });
      return 'OK';
    },
    openCardMenu(name) {
      var cards = Array.prototype.slice.call(document.querySelectorAll('.book-card'));
      var c = cards.find(function (e) { return (e.textContent || '').indexOf(name) >= 0; });
      if (!c) return 'NO CARD ' + name;
      c.scrollIntoView({ block: 'center' });
      var btn = c.querySelector('button[aria-label="更多操作"]');
      if (!btn) return 'NO MENU BTN ' + name;
      btn.click();
      return 'OK';
    },
  };
`

/* ------------------------------------------------------------------ *
 * 主窗口 seed：模拟 uTools / preload + 演示数据（从旧 capture-ui-screens.mjs 原样复制；
 * 只在本脚本内使用，不改旧脚本）
 * ------------------------------------------------------------------ */
function buildMainSeed(fx) {
  const data = JSON.stringify({
    books: fx.books,
    menuCaches: fx.menuCaches,
    sources: fx.sources,
    readerConfig: fx.readerConfig,
    bookTags: fx.bookTags,
    mask: fx.mask,
    shelfColumns: fx.shelfColumns,
    legado: fx.legado,
    sampleText: fx.sampleText,
  })
  return `(() => {
  if (location.pathname.indexOf('reader.html') >= 0) return; // 阅读器页不在本次范围
  const DATA = ${data};
  const params = new URLSearchParams(location.search);
  const EMPTY = params.get('seed') === 'empty';
  const now = Date.now();
  const store = Object.create(null);
  const attachments = Object.create(null);
  const localFiles = Object.create(null);
  let systemDark = false;
  const mqListeners = [];
  let schedules = [];
  window.__mockSchedules = schedules;
  window.__mockLocalFiles = localFiles;
  // 演示用本地缓存（不是真实用户数据）；menu-cache 仍在 store 里作为旧键回退种子
  localFiles['batch|demo:0'] = JSON.stringify({ index: 0, title: '演示章节', content: '演示缓存正文' });
  localFiles['batch|demo:1'] = JSON.stringify({ index: 1, title: '演示章节 2', content: '演示缓存正文 2' });
  localFiles['ai|main'] = JSON.stringify({ demo: { text: '演示 AI 结果', at: 1 } });

  function pad(n) { return String(n).padStart(2, '0'); }
  function dateKey(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  function buildStats() {
    const days = {};
    const bookIds = ['1723521272073', '1775118636423', '1744961488728', '1797830582250'];
    for (let i = 0; i < 30; i++) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      const mins = i === 0 ? 47 : (i % 7 === 3 ? 0 : 20 + ((i * 13) % 45));
      const ms = mins * 60000;
      const day = { ms: ms, chars: Math.round(ms / 60 * 3.2), books: {} };
      if (mins > 0) {
        day.books[bookIds[0]] = Math.round(ms * 0.42);
        day.books[bookIds[1]] = Math.round(ms * 0.26);
        day.books[bookIds[2]] = Math.round(ms * 0.16);
        day.books[bookIds[3]] = Math.round(ms * 0.16);
      }
      days[dateKey(d)] = day;
    }
    return {
      days: days,
      streak: 3,
      bookNames: {
        '1723521272073': '雪中悍刀行',
        '1775118636423': '剑来',
        '1744961488728': '仙人消失之后',
        '1797830582250': 'accept-sample',
      },
    };
  }

  if (!EMPTY) {
    for (const b of DATA.books) {
      const book = JSON.parse(JSON.stringify(b));
      if (book.type === '在线') {
        // fixture 里带的 onlineSync（newChapters / followed）要保留：关注更新徽标 / 筛选 / 提示 / 关注菜单都靠它
        const seedSync = book.onlineSync || {};
        book.onlineSync = Object.assign({ lastCheckAt: now, justUpdatedAt: 0 }, seedSync);
        if (Number(book.onlineSync.newChapters) > 0 && !book.onlineSync.justUpdatedAt) {
          book.onlineSync.justUpdatedAt = now - 30 * 60 * 1000;
        }
      }
      store['reader/book/' + book.id] = book;
    }
    for (const id of Object.keys(DATA.menuCaches)) store['reader/' + id + '/menu-cache'] = DATA.menuCaches[id];
    store['reader/source'] = DATA.sources;
    store['reader/config'] = DATA.readerConfig;
    store['reader/book-tags'] = DATA.bookTags;
    store['ui/mask'] = DATA.mask;
    store['ui/shelf-columns'] = DATA.shelfColumns;
    store['settings/legado'] = DATA.legado;
    store['ui/reading-stats'] = buildStats();
    // 旧场景使用手动浅色（保持 1.4.0 截图行为）；三态默认 system 的验证由新场景显式切换
    store['ui/theme'] = 'light';
    // 附件文档（仅用于备份概览的条数 / 大小展示，不读内容）
    store['reader/1797830582250/content0'] = undefined;
    attachments['reader/1797830582250/content0'] = { '0': { content_type: 'text/plain', length: 775 } };
    store['reader/1797566698884/content0'] = undefined;
    attachments['reader/1797566698884/content0'] = { '0': { content_type: 'text/plain', length: 807954 } };
  }

  function docOf(k) {
    const d = { _id: k, _rev: '1-mock', value: store[k] };
    if (attachments[k]) d._attachments = attachments[k];
    return d;
  }

  window.utools = {
    isWindows: function () { return true; },
    isDarkColors: function () { return systemDark; },
    getAppVersion: function () { return '5.4.3'; },
    getCursorScreenPoint: function () { return { x: 100, y: 100 }; },
    showNotification: function () {},
    allAiModels: async function () {
      return [
        { id: 'moyu-fast', label: '松玉·快速', icon: '', cost: 1 },
        { id: 'moyu-vision', label: '松玉·视觉', icon: '', cost: 3, vision: true },
      ];
    },
    requestSchedule: async function (s) {
      schedules = schedules.filter(function (x) { return x.code !== s.code; });
      schedules.push({ code: s.code, label: s.label, trigger: s.trigger, successCount: 0, failureCount: 0 });
      window.__mockSchedules = schedules;
    },
    getSchedules: function () { return schedules.slice(); },
    removeSchedule: function (code) {
      var before = schedules.length;
      schedules = schedules.filter(function (x) { return x.code !== code; });
      window.__mockSchedules = schedules;
      if (schedules.length === before) throw new Error('not found');
    },
    onPluginEnter: function (cb) { window.__pluginEnter = cb; },
    onPluginOut: function (cb) { window.__pluginOut = cb; },
    showOpenDialog: function () { return []; },
    showSaveDialog: function () { return null; },
    createBrowserWindow: function () { return null; },
    // utools.ai mock（AI roadmap Step 2 每日推荐 / Step 4 新章速览）：按 system prompt 识别请求，返回预置结果。
    // 不联网，也不是真实模型输出。
    ai: async function (options) {
      const messages = (options && options.messages) || [];
      const system = String((messages[0] && messages[0].content) || '');
      await new Promise(function (r) { setTimeout(r, 600); });
      if (system.indexOf('每日推荐选书助手') >= 0) {
        return { content: JSON.stringify({ picks: [
          { name: '剑起青云', score: 96, reason: '武侠口味首选：剑意江湖，开篇即高能' },
          { name: '九霄剑帝', score: 93, reason: '玄幻爽文，节奏快、升级爽，很对你的口味' },
          { name: '江湖问剑录', score: 89, reason: '群像武侠，口碑稳，适合接《雪中悍刀行》' },
        ] }) };
      }
      if (system.indexOf('新章速览助手') >= 0) {
        return { content: ['· 雪夜北凉王府，老黄温酒，约定开春再往北走一程。', '· 老黄说出真名黄阵图，徐凤年第一次认真打量这个老仆。', '· 两人在听潮亭外闲话江湖，少年觉得前路不再寒冷。'].join(String.fromCharCode(10)) };
      }
      return { content: '' };
    },
    db: {
      allDocs: function (prefix) {
        prefix = prefix || '';
        return Object.keys(store).filter(function (k) { return k.indexOf(prefix) === 0; }).map(docOf);
      },
      getAttachment: function () { return null; },
      getAttachmentType: function () { return null; },
      put: function (doc) { return { ok: true, id: doc && doc._id, rev: '1-mock' }; },
      postAttachment: function () { return { ok: true }; },
      remove: function (id) { return { ok: true, id: id }; },
    },
    dbStorage: {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
      setItem: function (k, v) { store[k] = v; },
      removeItem: function (k) { delete store[k]; },
    },
  };

  // 跟随系统主题 mock：prefers-color-scheme 监听与切换（仅截图用）
  window.matchMedia = function (query) {
    var isDarkQuery = String(query || '').indexOf('prefers-color-scheme: dark') >= 0;
    var mq = {
      matches: isDarkQuery ? systemDark : false,
      media: String(query || ''),
      addEventListener: function (type, cb) {
        if (type === 'change' && typeof cb === 'function') mqListeners.push(cb);
      },
      removeEventListener: function (type, cb) {
        var i = mqListeners.indexOf(cb);
        if (i >= 0) mqListeners.splice(i, 1);
      },
    };
    return mq;
  };
  window.__setSystemDark = function (dark) {
    systemDark = !!dark;
    mqListeners.slice().forEach(function (cb) { try { cb({ matches: systemDark }); } catch (e) {} });
  };

  function srcByName(name) {
    for (const s of DATA.sources) if (s.source_name === name) return s;
    return null;
  }
  const mockSearch = {
    '斗破苍穹': [
      { source: '错层小说网', name: '斗破苍穹', author: '天蚕土豆', newest: '第1648章 大结局', remark: '这里是属于斗气的世界，没有花俏艳丽的魔法，有的，仅仅是繁衍到巅峰的斗气！', url: 'https://www.cuoceng.org/book/1042/', sourceSnapshot: srcByName('错层小说网') },
      { source: '新书海阁', name: '斗破苍穹', author: '天蚕土豆', newest: '第1648章 大结局', remark: '三十年河东，三十年河西，莫欺少年穷！', url: 'https://www.xinshuhaige.com/read/1750/', sourceSnapshot: srcByName('新书海阁') },
      { source: '爱看书', name: '斗破苍穹', author: '天蚕土豆', newest: '第1648章 大结局', remark: '萧炎，加玛帝国乌坦城萧家三少爷，斗之力三段。', url: 'https://www.aikanshu.net/book/198.html', sourceSnapshot: srcByName('爱看书') },
      { source: '五六中文网', name: '斗破苍穹', author: '天蚕土豆', newest: '第1648章 大结局', remark: '斗破苍穹全文阅读，无弹窗广告。', url: 'https://www.56zw.com/0_999/', sourceSnapshot: srcByName('五六中文网') },
      { source: '番茄小说(pc版)', name: '斗破苍穹', author: '天蚕土豆', newest: '第1648章 大结局', remark: '起点白金作家天蚕土豆成名作。', url: 'https://www.qq.com/book/123', sourceSnapshot: srcByName('番茄小说(pc版)') },
      { source: '笔趣阁(优选)', name: '斗破苍穹', author: '天蚕土豆', newest: '第1648章 大结局', remark: '斗气大陆，强者为尊。', url: 'https://www.biquge.com/0_1042/', sourceSnapshot: srcByName('笔趣阁(优选)') },
    ],
    '雪中悍刀行': [
      { source: '五六中文网', name: '雪中悍刀行', author: '烽火戏诸侯', newest: '第1005章 大结局', remark: '江湖是一张珠帘。大人物小人物，是珠子，大故事小故事，是串线。情义二字，则是那根线。', url: 'https://www.56zw.com/0_225/', sourceSnapshot: srcByName('五六中文网') },
      { source: '新书海阁', name: '雪中悍刀行', author: '烽火戏诸侯', newest: '第1005章 大结局', remark: '江湖是一张珠帘。', url: 'https://www.xinshuhaige.com/read/8888/', sourceSnapshot: srcByName('新书海阁') },
      { source: '笔趣阁(优选)', name: '雪中悍刀行', author: '烽火戏诸侯', newest: '第1005章 大结局', remark: '雪中悍刀行全文免费阅读。', url: 'https://www.biquge.com/0_225/', sourceSnapshot: srcByName('笔趣阁(优选)') },
      { source: '爱看书', name: '雪中悍刀行', author: '烽火戏诸侯', newest: '第1005章 大结局', remark: '北凉世子徐凤年的江湖之行。', url: 'https://www.aikanshu.net/book/225.html', sourceSnapshot: srcByName('爱看书') },
    ],
  };

  // 每日推荐（AI roadmap Step 2）的候选池：书架口味关键词「武侠」「玄幻」的 mock 搜索结果
  function mockDaily(name, author, remark, newest, sourceNames, slug) {
    return sourceNames.map(function (sn, i) {
      return { source: sn, name: name, author: author, newest: newest, remark: remark, url: 'https://example.com/mock/' + slug + '/' + i, sourceSnapshot: srcByName(sn) };
    });
  }
  mockSearch['武侠'] = [].concat(
    mockDaily('剑起青云', '青衫客', '青衫少年一剑出山，江湖恩怨自此缠身。', '第310章 剑出青云', ['错层小说网', '新书海阁', '爱看书', '笔趣阁(优选)'], 'jianqi'),
    mockDaily('江湖问剑录', '南风未起', '一本旧剑谱，引得十三派高手齐聚江南。', '第188章 问剑江南', ['错层小说网', '新书海阁'], 'wenjianlu'),
    mockDaily('听雪楼笔记', '雪满楼', '雪夜听书，江湖旧事从一册笔记里翻出。', '第96章 雪夜', ['爱看书'], 'tingxuelou'),
    mockDaily('刀锋上的江湖', '关山客', '刀客快意恩仇，走过边关的每一寸风沙。', '第240章 边关', ['新书海阁'], 'daofeng'),
    mockDaily('一剑霜寒', '白孤城', '一剑霜寒十四州，少年剑客的成名之战。', '第120章 成名', ['笔趣阁(优选)'], 'yijianshuanghan'),
  );
  mockSearch['玄幻'] = [].concat(
    mockDaily('九霄剑帝', '天樽', '废柴少年觉醒剑魂，一剑破九霄。', '第1024章 九霄之上', ['错层小说网', '新书海阁', '爱看书', '笔趣阁(优选)', '五六中文网'], 'jiuxiao'),
    mockDaily('万界独尊', '墨池', '诸天万界，唯我独尊的升级之路。', '第600章 万界之战', ['错层小说网', '新书海阁', '爱看书'], 'wanjie'),
    mockDaily('太初神纹', '青冥子', '天生神纹者，可掌太初之力。', '第388章 神纹初现', ['新书海阁', '爱看书'], 'taichu'),
    mockDaily('苍穹问道', '一苇', '问天求道，凡人亦敢与苍穹争锋。', '第210章 问道', ['爱看书'], 'cangqiong'),
    mockDaily('星渊之主', '夜无痕', '深空星渊里，少年捡到一枚会呼吸的星核。', '第168章 星核', ['笔趣阁(优选)'], 'xingyuan'),
  );

  const api = {
    parseLocalBook: async function () { return { ok: false, error: 'mock' }; },
    getFileMd5: async function () { return null; },
    fileExists: function () { return false; },
    readBookText: async function (book) {
      if (book && String(book.id) === '1797830582250') return DATA.sampleText;
      return '';
    },
    writeFile: function () { return true; },
    writeTempLog: function () { return true; },
    searchOnline: async function (keyword) {
      await new Promise(function (r) { setTimeout(r, 120); });
      var list = JSON.parse(JSON.stringify(mockSearch[String(keyword || '').trim()] || []));
      var ms = [34, 58, 120, 210, 340, 520];
      for (var i = 0; i < list.length; i++) if (list[i].latencyMs == null) list[i].latencyMs = ms[i % ms.length];
      return list;
    },
    fetchOnlineInfo: async function () { return null; },
    fetchOnlineChapter: async function (book, index) {
      // 新章速览（Step 4）素材：雪中悍刀行最后 3 章（1002–1004）的预置正文
      if (book && String(book.id) === '1723521272073') {
        var briefChapters = {
          1002: { title: '番外第八章', content: '北凉王府的雪落了一夜。徐凤年披衣站在檐下，看老黄慢吞吞地温酒。老黄说，等开春了，咱们再往北走一程。徐凤年笑他一把年纪还惦记着江湖，转身却把这话记在了心里。' },
          1003: { title: '番外第九章', content: '次日清晨，老黄牵来那匹瘦马，马背上挂着一只旧酒葫芦。徐凤年问他叫什么名字，老头沉默良久，才说出三个字：黄阵图。少年怔住，第一次认真打量这个陪了自己一路的老仆。' },
          1004: { title: '番外第十章', content: '两人在听潮亭外坐了半日，说起北凉的旧事与江湖的传闻。老黄说，江湖不在刀剑里，在人心里。徐凤年把这句话在心里念了一遍，忽然觉得前路没那么冷了。' },
        };
        return briefChapters[Number(index)] || null;
      }
      return null;
    },
    fetchOnlineMenus: async function () { return null; },
    getImageData: async function () { return null; },
    getImageUrl: async function () { return null; },
    httpGet: async function () { return '<html></html>'; },
    clearMenuCache: function () {},
    loadLegadoSources: async function () { return []; },
    legadoGetBookshelf: async function () { return null; },
    legadoGetBookshelfResult: async function () {
      return {
        ok: true,
        books: [
          { name: '夜航船', author: '张岱', url: 'legado://book/1', progress: 120, chapterProgress: 2, chapterCount: 120, updateTime: 1797800000000 },
          { name: '山海经', author: '佚名', url: 'legado://book/2', progress: 33, chapterProgress: 1, chapterCount: 88, updateTime: 1797800000000 },
        ],
      };
    },
    legadoGetChapterList: async function () { return null; },
    legadoGetContent: async function () { return null; },
    legadoSaveProgress: async function () { return true; },
    legadoDeleteBook: async function () { return false; },
    sendReaderMessage: function () {},
    onReaderMessage: function (cb) { window.__onReaderMessage = cb; },
    removeReaderSystemMenu: async function () {},
    splitTextToChunks: function (text) { return [String(text || '')]; },
    // 1.5.0：本地缓存目录 mock（替代同步库缓存；旧键仍作回退种子）
    cacheGet: function (ns, key) {
      var k = String(ns) + '|' + String(key);
      return Object.prototype.hasOwnProperty.call(localFiles, k) ? localFiles[k] : null;
    },
    cacheSet: function (ns, key, raw) {
      localFiles[String(ns) + '|' + String(key)] = String(raw);
      return true;
    },
    cacheRemove: function (ns, key) {
      delete localFiles[String(ns) + '|' + String(key)];
      return true;
    },
    cacheStats: function () {
      var files = 0, bytes = 0, namespaces = {};
      Object.keys(localFiles).forEach(function (k) {
        var ns = k.split('|')[0];
        var size = String(localFiles[k]).length;
        files++; bytes += size;
        if (!namespaces[ns]) namespaces[ns] = { files: 0, bytes: 0 };
        namespaces[ns].files++; namespaces[ns].bytes += size;
      });
      return { supported: true, files: files, bytes: bytes, namespaces: namespaces };
    },
    cacheClear: function (ns) {
      var keys = Object.keys(localFiles).filter(function (k) { return ns === undefined || k.indexOf(String(ns) + '|') === 0; });
      for (var i = 0; i < keys.length; i++) delete localFiles[keys[i]];
      return { supported: true, removed: keys.length, bytes: 0 };
    },
    getBookFileIcons: function () { return { txt: '', epub: '', mobi: '', folder: '' }; },
    pickCurrentFolderBooks: async function () {
      return { ok: false, canceled: false, error: '演示环境不支持读取当前文件夹，请用「选择本地文件」', files: [] };
    },
    saveTextFile: async function (text, opts) {
      var name = String((opts && opts.defaultName) || '导出.txt');
      window.__lastExport = { exists: true, name: name, path: '<demo>/' + name, kind: String((opts && opts.kind) || 'txt') };
      return { ok: true, canceled: false, path: window.__lastExport.path, error: '' };
    },
    getLastExportInfo: function () {
      return window.__lastExport ? JSON.parse(JSON.stringify(window.__lastExport)) : null;
    },
    revealLastExport: function () { window.__lastExportAction = 'reveal'; return { ok: true }; },
    copyLastExport: function () { window.__lastExportAction = 'copy'; return { ok: true }; },
    startDragLastExport: function () { window.__lastExportAction = 'drag'; return { ok: true }; },
    trashLastExport: async function () { window.__lastExportAction = 'trash'; window.__lastExport = null; return { ok: true }; },
    // 书卡：截图脚本只用 Canvas 画一张演示图（不是 Sharp 产物，真实书卡需在 uTools 运行时生成）
    renderShareCard: async function (input) {
      var c = document.createElement('canvas');
      c.width = 540; c.height = 720;
      var g = c.getContext('2d');
      if (g) {
        g.fillStyle = input && input.theme === 'dark' ? '#0d1f1b' : '#f7f2e7';
        g.fillRect(0, 0, 540, 720);
        g.fillStyle = input && input.theme === 'dark' ? '#8fe0c7' : '#0f7b68';
        g.fillRect(48, 52, 40, 40);
        g.font = 'bold 34px "Songti SC", "SimSun", serif';
        g.fillStyle = input && input.theme === 'dark' ? '#f1eadb' : '#1c2a25';
        g.fillText('墨玉阅读 · 书卡', 104, 82);
        g.font = 'bold 36px "Songti SC", "SimSun", serif';
        var cardTitle = String((input && input.title) || '书名');
        g.fillText(Array.from(cardTitle).length > 14 ? Array.from(cardTitle).slice(0, 13).join('') + '…' : cardTitle, 48, 210);
        g.font = '22px "Microsoft YaHei", sans-serif';
        g.fillStyle = '#52665e';
        g.fillText('〔' + String((input && input.author) || '佚名') + '〕', 48, 252);
        g.font = '25px "Songti SC", "SimSun", serif';
        g.fillStyle = input && input.theme === 'dark' ? '#f1eadb' : '#1c2a25';
        var cardQuote = Array.from(String((input && input.quote) || ''));
        var cardLines = [];
        for (var qi = 0; qi < cardQuote.length && cardLines.length < 3; qi += 15) cardLines.push(cardQuote.slice(qi, qi + 15).join(''));
        if (!cardLines.length) cardLines.push('');
        cardLines[0] = '“' + cardLines[0];
        cardLines[cardLines.length - 1] = cardLines[cardLines.length - 1] + '”';
        for (var li = 0; li < cardLines.length; li++) g.fillText(cardLines[li], 48, 360 + li * 42);
        g.fillStyle = input && input.theme === 'dark' ? '#8fe0c7' : '#0f7b68';
        g.fillRect(48, 610, 444 * Math.max(0, Math.min(100, Number(input && input.progress) || 0)) / 100, 6);
      }
      return { ok: true, dataUrl: c.toDataURL('image/png'), width: 1080, height: 1440 };
    },
    copyLastShareCard: function () { window.__lastShareCardAction = 'copy'; return { ok: true }; },
    saveLastShareCard: async function () { window.__lastShareCardAction = 'save'; return { ok: true, canceled: false, path: '<demo>/墨玉书卡.png', error: '' }; },
  };

  window.api = new Proxy(api, {
    get: function (t, p) {
      if (p in t) return t[p];
      if (typeof p === 'string') return async function () { return null; };
      return undefined;
    },
  });

  ${SHOT_HELPERS}
})();
`
}

/* ------------------------------------------------------------------ *
 * PNG 工具：尺寸读取 / 解码 / 像素对比（用于 glass GPU 对照与截图尺寸校验）
 * ------------------------------------------------------------------ */
function pngSize(buf) {
  if (!buf || buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47) return null
  const width = buf.readUInt32BE(16)
  const height = buf.readUInt32BE(20)
  if (!width || !height || width > 20000 || height > 20000) return null
  return { width, height }
}

function decodePng(buf) {
  if (!buf || buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47) throw new Error('不是 PNG')
  let pos = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  const idat = []
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos)
    const type = buf.toString('ascii', pos + 4, pos + 8)
    const data = buf.subarray(pos + 8, pos + 8 + len)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]
      colorType = data[9]
      if (data[12] !== 0) throw new Error('不支持 interlaced PNG')
    } else if (type === 'IDAT') {
      idat.push(data)
    } else if (type === 'IEND') {
      break
    }
    pos += 12 + len
  }
  if (bitDepth !== 8) throw new Error('不支持的 PNG bitDepth: ' + bitDepth)
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : colorType === 4 ? 2 : 0
  if (!channels) throw new Error('不支持的 PNG colorType: ' + colorType)
  const raw = zlib.inflateSync(Buffer.concat(idat))
  const stride = width * channels
  const out = Buffer.alloc(stride * height)
  let rp = 0
  for (let y = 0; y < height; y++) {
    const filter = raw[rp++]
    const row = raw.subarray(rp, rp + stride)
    rp += stride
    const prev = y > 0 ? out.subarray((y - 1) * stride, y * stride) : null
    const cur = out.subarray(y * stride, (y + 1) * stride)
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? cur[x - channels] : 0
      const b = prev ? prev[x] : 0
      const c = prev && x >= channels ? prev[x - channels] : 0
      let v = row[x]
      if (filter === 1) v += a
      else if (filter === 2) v += b
      else if (filter === 3) v += (a + b) >> 1
      else if (filter === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      cur[x] = v & 0xff
    }
  }
  return { width, height, channels, data: out }
}

function comparePngBuffers(bufA, bufB, rect) {
  const A = decodePng(bufA)
  const B = decodePng(bufB)
  if (A.width !== B.width || A.height !== B.height) {
    return { sameSize: false, a: `${A.width}x${A.height}`, b: `${B.width}x${B.height}` }
  }
  const ch = Math.min(A.channels, B.channels)
  let x0 = 0
  let y0 = 0
  let x1 = A.width
  let y1 = A.height
  if (rect) {
    x0 = Math.max(0, Math.min(A.width, Math.floor(rect.x)))
    y0 = Math.max(0, Math.min(A.height, Math.floor(rect.y)))
    x1 = Math.max(x0, Math.min(A.width, Math.ceil(rect.x + rect.w)))
    y1 = Math.max(y0, Math.min(A.height, Math.ceil(rect.y + rect.h)))
  }
  let sum = 0
  let maxDiff = 0
  let diffPixels = 0
  let strongPixels = 0
  let n = 0
  const total = Math.max(0, (x1 - x0) * (y1 - y0))
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const ia = (y * A.width + x) * A.channels
      const ib = (y * B.width + x) * B.channels
      let pxDiff = 0
      for (let c = 0; c < ch; c++) {
        const d = Math.abs(A.data[ia + c] - B.data[ib + c])
        sum += d
        n++
        if (d > pxDiff) pxDiff = d
        if (d > maxDiff) maxDiff = d
      }
      if (pxDiff > 2) diffPixels++
      if (pxDiff > 16) strongPixels++
    }
  }
  return {
    sameSize: true,
    width: A.width,
    height: A.height,
    region: rect ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null,
    meanAbsDiff: n ? +(sum / n).toFixed(3) : 0,
    maxDiff,
    pctDiffGt2: total ? +((diffPixels / total) * 100).toFixed(3) : 0,
    pctDiffGt16: total ? +((strongPixels / total) * 100).toFixed(3) : 0,
    totalPixels: total,
  }
}

/* ------------------------------------------------------------------ *
 * 页面 wrapper：导航 → 等渲染 → 断言 → 截图
 * ------------------------------------------------------------------ */
function makePage(cdp, shared) {
  let tagCounter = shared.tagCounter || 0
  const page = {
    async evaluate(expression) {
      const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (r.exceptionDetails) {
        const d = r.exceptionDetails
        throw new Error(`page eval error: ${d.exception?.description || d.text || JSON.stringify(d)}`)
      }
      return r.result?.value
    },
    async waitFor(expression, timeoutMs = 8000, label = '') {
      const t0 = Date.now()
      let lastErr = null
      while (Date.now() - t0 < timeoutMs) {
        try {
          const v = await page.evaluate(expression)
          if (v) return v
        } catch (e) {
          lastErr = e
        }
        await sleep(60)
      }
      throw new Error(`waitFor 超时 ${label || expression}${lastErr ? ' :: ' + lastErr.message : ''}`)
    },
    async navigate(url) {
      const loaded = cdp.waitEvent('Page.loadEventFired', 20000)
      await cdp.send('Page.navigate', { url })
      await loaded
      await sleep(80)
    },
    async setViewport(width, height) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
      await sleep(60)
    },
    async loadMain(seed = 'default', tag = '') {
      const fileUrl = pathToFileURL(MAIN_HTML).href
      const q = `?shot=${++tagCounter}${tag ? '&tag=' + encodeURIComponent(tag) : ''}${seed === 'empty' ? '&seed=empty' : ''}`
      shared.tagCounter = tagCounter
      await page.navigate(fileUrl + q)
      await page.waitFor(
        "!!window.__shot && (!!document.querySelector('.shelf') || !!document.querySelector('.empty-state[aria-label=\"书架还是空的\"]'))",
        10000,
        'main mounted',
      )
      await page.evaluate('(document.fonts && document.fonts.ready) ? document.fonts.ready.then(function(){ return true }) : true')
      await sleep(220)
    },
  }
  return page
}

/* ------------------------------------------------------------------ *
 * 各场景
 * ------------------------------------------------------------------ */
async function runScenarios(page, cdp) {
  const shared = { tagCounter: 0, errorCursor: 0 }

  const ev = (js) => page.evaluate(js)

  async function clickSel(sel) {
    const r = await ev(
      `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return 'MISSING ' + ${JSON.stringify(sel)}; el.click(); return 'OK'; })()`,
    )
    if (r !== 'OK') throw new Error('点击失败: ' + r)
  }

  async function clickIn(scopeSel, text, exact = false) {
    const r = await ev(`(() => {
      const root = document.querySelector(${JSON.stringify(scopeSel)});
      if (!root) return 'NO ROOT ' + ${JSON.stringify(scopeSel)};
      const els = Array.prototype.slice.call(root.querySelectorAll('button, [role="menuitem"], [role="tab"], [role="menuitemradio"], a'));
      const norm = function (e) { return (e.textContent || '').replace(/\\s+/g, ' ').trim(); };
      const target = ${JSON.stringify(text)};
      const el = els.find(function (e) { return norm(e) === target; }) || (${exact ? 'null' : 'els.find(function (e) { return norm(e).indexOf(target) >= 0; })'});
      if (!el) return 'MISSING ' + target + ' @ ' + ${JSON.stringify(scopeSel)} + ' :: ' + els.map(norm).join(' | ');
      el.click();
      return 'OK';
    })()`)
    if (r !== 'OK') throw new Error('点击文本失败: ' + r)
    return r
  }

  async function setVal(sel, value) {
    const r = await ev(
      `window.__shot.setVal(${JSON.stringify(sel)}, ${JSON.stringify(value)})`,
    )
    if (r !== 'OK') throw new Error('setVal 失败: ' + r)
  }

  async function scrollIntoView(sel) {
    await ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' }); return !!el; })()`)
  }

  /* ---------- 每张截图前的硬断言 ---------- */
  async function assertBase(sceneName) {
    const s = await ev(`(() => {
      const de = document.documentElement;
      const content = document.querySelector('.content');
      const rail = document.querySelector('.rail');
      let railInfo = null;
      if (rail) {
        const b = rail.getBoundingClientRect();
        const cs = getComputedStyle(rail);
        railInfo = {
          x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height),
          visible: b.width > 0 && b.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden' && b.right > 0 && b.bottom > 0 && b.x < window.innerWidth && b.y < window.innerHeight,
          backdropFilter: cs.backdropFilter || cs.webkitBackdropFilter || '',
        };
      }
      let dlgLabel = '';
      Array.prototype.slice.call(document.querySelectorAll('.dialog[role="dialog"]')).forEach(function (d) {
        const r = d.getBoundingClientRect();
        const cs = getComputedStyle(d);
        if (r.width > 10 && r.height > 10 && cs.display !== 'none' && cs.visibility !== 'hidden') dlgLabel = d.getAttribute('aria-label') || 'dialog';
      });
      return {
        innerWidth: window.innerWidth, innerHeight: window.innerHeight,
        preloadDiag: !!document.querySelector('#preload-diag'),
        preloadDiagText: (document.querySelector('#preload-diag') || {}).textContent || '',
        runtimeDiag: !!document.querySelector('#runtime-diag'),
        runtimeDiagText: (document.querySelector('#runtime-diag') || {}).textContent || '',
        docScrollWidth: de.scrollWidth,
        contentExists: !!content,
        contentScrollWidth: content ? content.scrollWidth : null,
        contentClientWidth: content ? content.clientWidth : null,
        theme: de.dataset.theme || '',
        bodyBg: getComputedStyle(document.body).backgroundColor,
        rail: railInfo,
        dialogOpen: dlgLabel,
      };
    })()`)
    const newErrors = cdp.errors.slice(shared.errorCursor)
    shared.errorCursor = cdp.errors.length
    const checks = [
      ['无 #preload-diag', !s.preloadDiag, s.preloadDiag ? '出现 preload 自检横幅: ' + s.preloadDiagText : '无'],
      ['无 #runtime-diag', !s.runtimeDiag, s.runtimeDiag ? '出现运行时异常横幅: ' + s.runtimeDiagText : '无'],
      [
        'documentElement 横向不溢出',
        s.docScrollWidth <= s.innerWidth,
        `scrollWidth=${s.docScrollWidth} <= innerWidth=${s.innerWidth} (${s.innerWidth}x${s.innerHeight})`,
      ],
      [
        '.content 横向不溢出',
        s.contentExists && s.contentScrollWidth <= s.contentClientWidth + 1,
        s.contentExists ? `scrollWidth=${s.contentScrollWidth} <= clientWidth=${s.contentClientWidth}` : '.content 不存在',
      ],
      [
        '无 Runtime.exceptionThrown / console.error',
        newErrors.length === 0,
        newErrors.length ? newErrors.map((e) => `[${e.kind}] ${e.text}`).join(' ; ') : '0 条',
      ],
      [
        'rail 可见',
        !!(s.rail && s.rail.visible),
        s.rail ? `rect=${s.rail.x},${s.rail.y} ${s.rail.w}x${s.rail.h} backdropFilter=${s.rail.backdropFilter || '(none)'}` : 'rail 不存在',
      ],
    ]
    for (const [name, ok, detail] of checks) record('scene', sceneName, name, ok, detail)
    return s
  }

  async function capture(name) {
    const base = await assertBase(name)
    const r = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true })
    const buf = Buffer.from(r.data, 'base64')
    const file = path.join(OUT_DIR, name + '.png')
    fs.writeFileSync(file, buf)
    const dims = pngSize(buf)
    record('file', name, '截图文件 > 8KB', buf.length > 8192, `${buf.length} bytes (${(buf.length / 1024).toFixed(1)} KB) → ${file}`)
    record(
      'file',
      name,
      '截图尺寸 == 视口尺寸',
      !!dims && dims.width === base.innerWidth && dims.height === base.innerHeight,
      dims ? `PNG ${dims.width}x${dims.height} vs viewport ${base.innerWidth}x${base.innerHeight}` : 'PNG 头解析失败',
    )
    results.files.push({
      name: name + '.png',
      path: file,
      bytes: buf.length,
      theme: base.theme,
      viewport: `${base.innerWidth}x${base.innerHeight}`,
      dialog: base.dialogOpen || '',
      railRect: base.rail ? { x: base.rail.x, y: base.rail.y, w: base.rail.w, h: base.rail.h } : null,
    })
    console.log(`  [输出] ${file} (${(buf.length / 1024).toFixed(1)} KB)`)
    return { base, buf, file }
  }

  async function toggleThemeTo(theme, scene) {
    const cur = await ev(`document.documentElement.dataset.theme || ''`)
    if (cur !== theme) {
      await clickSel('.rail-theme')
      await page.waitFor(`document.documentElement.dataset.theme === ${JSON.stringify(theme)}`, 3000, 'theme=' + theme)
      await sleep(1000) // .amb opacity transition .8s 收尾
    }
    const st = await ev(`(() => {
      const btn = document.querySelector('.rail-theme');
      return {
        theme: document.documentElement.dataset.theme || '',
        pressed: btn ? btn.getAttribute('aria-pressed') : null,
        aria: btn ? btn.getAttribute('aria-label') : null,
        bodyBg: getComputedStyle(document.body).backgroundColor,
        railBg: (function(){ const r = document.querySelector('.rail'); return r ? getComputedStyle(r).backgroundColor : ''; })(),
      };
    })()`)
    record(
      'behavior',
      scene,
      `rail 主题按钮切到 ${theme}（dataset.theme / aria-pressed 同步）`,
      st.theme === theme && st.pressed === String(theme === 'dark'),
      `theme=${st.theme} aria-pressed=${st.pressed} aria-label=${st.aria} bodyBg=${st.bodyBg} railBg=${st.railBg}`,
    )
    return st
  }

  /* ================================================================== *
   * A. 书架 1280×900 浅/深（深色走 rail 主题按钮）
   * ================================================================== */
  console.log('\n=== A. 书架 1280×900 浅/深 ===')
  await page.setViewport(VIEWPORT.width, VIEWPORT.height)
  await page.loadMain()
  const shelfInfo = await ev(`(() => {
    const cards = document.querySelectorAll('.grid .book-card');
    const ls = document.querySelector('.list-scroll');
    return {
      theme: document.documentElement.dataset.theme || '',
      cards: cards.length,
      counts: (document.querySelector('.books-head .count') || {}).textContent ? document.querySelector('.books-head .count').textContent.replace(/\\s+/g, ' ').trim() : '',
      title: (document.querySelector('.topbar .tb-title h1') || {}).textContent || '',
      sub: (document.querySelector('.topbar .tb-sub') || {}).textContent || '',
      hero: !!document.querySelector('.hero'),
      heroTitle: (document.querySelector('.hero h2') || {}).textContent || '',
      updateCards: document.querySelectorAll('.updates-row .up-card').length,
      updateHead: (document.querySelector('.updates-row .updates-head') || {}).textContent ? document.querySelector('.updates-row .updates-head').textContent.replace(/\\s+/g, ' ').trim() : '',
      updateNotice: !!document.querySelector('.update-notice'),
      toolPanel: (function(){ const el = document.querySelector('.tool-panel'); return el ? { sw: el.scrollWidth, cw: el.clientWidth, h: Math.round(el.getBoundingClientRect().height) } : null; })(),
    };
  })()`)
  record('scene', 'shelf-light', '初始为浅色主题', shelfInfo.theme === 'light', `dataset.theme=${shelfInfo.theme}`)
  record('geometry', 'shelf-light', '书架卡片已渲染（>0）', shelfInfo.cards > 0, `cards=${shelfInfo.cards} count="${shelfInfo.counts}"`)
  record('geometry', 'shelf-light', 'hero「继续阅读」已渲染', shelfInfo.hero, `heroTitle=${shelfInfo.heroTitle}`)
  record(
    'geometry',
    'shelf-light',
    '有更新横排（4 张 up-card）且与 update-notice 去重',
    shelfInfo.updateCards === 4 && !shelfInfo.updateNotice,
    `upCards=${shelfInfo.updateCards} updateNoticeVisible=${shelfInfo.updateNotice} head="${shelfInfo.updateHead}"`,
  )
  note('shelf-light', '顶部标题/副标题', `title="${shelfInfo.title}" sub="${shelfInfo.sub}"`)
  const shot01 = await capture('01-shelf-light')

  const darkSt = await toggleThemeTo('dark', 'shelf-dark')
  await capture('02-shelf-dark')
  note('shelf-dark', '深色底色对比', `light bodyBg=${shot01.base.bodyBg} → dark bodyBg=${darkSt.bodyBg} railBg=${darkSt.railBg}`)
  await toggleThemeTo('light', 'theme-toggle-back')
  await sleep(150)
  const backLight = await ev(`document.documentElement.dataset.theme || ''`)
  record('behavior', 'theme-toggle-back', '再点一次主题按钮可切回浅色', backLight === 'light', `dataset.theme=${backLight}`)

  /* ================================================================== *
   * B. 统计视图 浅/深
   * ================================================================== */
  console.log('\n=== B. 统计视图 1280×900 浅/深 ===')
  await page.loadMain()
  await clickSel('[data-view="stats"]')
  await page.waitFor(
    `document.querySelector('.content').classList.contains('content--stats') && (() => { const d = document.querySelector('.view-embed .dialog[aria-label="阅读统计"]'); if (!d) return false; const b = d.getBoundingClientRect(); return b.width > 10 && b.height > 10; })()`,
    5000,
    'stats view visible',
  )
  await sleep(750) // rail pill 过渡 .55s
  record('behavior', 'stats-view', 'rail「统计」按钮 → 统计视图', true, 'content--stats + 嵌入 dialog 可见')

  async function checkStatsGeometry(scene) {
    const g = await ev(`(() => {
      const root = document.querySelector('.view-embed');
      const dialog = root ? root.querySelector('.dialog[role="dialog"][aria-label="阅读统计"]') : null;
      const vis = function (el) {
        if (!el) return false;
        const b = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return b.width > 1 && b.height > 1 && cs.display !== 'none' && cs.visibility !== 'hidden' && b.right > 0 && b.bottom > 0 && b.left < window.innerWidth && b.top < window.innerHeight;
      };
      const bars = Array.prototype.slice.call(document.querySelectorAll('.view-embed .chart .bars .barcol'));
      const visibleBars = bars.filter(vis);
      const filledBars = Array.prototype.slice.call(document.querySelectorAll('.view-embed .chart .bars .barcol .bar')).filter(function (el) { return parseFloat(getComputedStyle(el).height) > 0; });
      const rankItems = Array.prototype.slice.call(document.querySelectorAll('.view-embed .rank-list .rank-item'));
      const visibleRanks = rankItems.filter(vis);
      const statcards = document.querySelectorAll('.view-embed .statcards .statcard');
      const d = dialog ? dialog.getBoundingClientRect() : null;
      const chart = document.querySelector('.view-embed .chart');
      const cp = document.querySelector('.view-embed .panel-card');
      return {
        dialogVisible: vis(dialog),
        dialogRect: d ? { x: Math.round(d.x), y: Math.round(d.y), w: Math.round(d.width), h: Math.round(d.height), bottom: Math.round(d.bottom) } : null,
        barCount: bars.length, visibleBarCount: visibleBars.length, filledBarCount: filledBars.length,
        rankCount: rankItems.length, visibleRankCount: visibleRanks.length, statCards: statcards.length,
        chartH: chart ? Math.round(chart.getBoundingClientRect().height) : 0,
        chartPanelVisible: vis(cp),
        emptyState: document.querySelectorAll('.view-embed .empty-state').length,
        dialogScroll: dialog ? { sw: dialog.scrollWidth, cw: dialog.clientWidth } : null,
      };
    })()`)
    record('geometry', scene, '统计视图可见（嵌入 dialog 可见）', g.dialogVisible && g.emptyState === 0, `rect=${JSON.stringify(g.dialogRect)} emptyState=${g.emptyState}`)
    record('geometry', scene, '统计柱状图柱数 > 0 且全部可见', g.barCount > 0 && g.visibleBarCount === g.barCount, `bars=${g.barCount} visible=${g.visibleBarCount} filled=${g.filledBarCount} chartH=${g.chartH}`)
    record('geometry', scene, '统计柱状图有非零柱（有可画数据）', g.filledBarCount > 0, `filled=${g.filledBarCount}/${g.barCount}`)
    record('geometry', scene, '统计排行列表可见', g.rankCount > 0 && g.visibleRankCount > 0, `rankItems=${g.rankCount} visible=${g.visibleRankCount} statcards=${g.statCards} chartPanel=${g.chartPanelVisible}`)
    record('geometry', scene, '统计嵌入 panel 不横向溢出', !g.dialogScroll || g.dialogScroll.sw <= g.dialogScroll.cw + 1, JSON.stringify(g.dialogScroll))
    if (!results.stats) results.stats = {}
    results.stats[scene] = g
    return g
  }

  await checkStatsGeometry('stats-light')
  await capture('03-stats-light')
  await toggleThemeTo('dark', 'stats-dark')
  await checkStatsGeometry('stats-dark')
  await capture('04-stats-dark')
  await toggleThemeTo('light', 'stats-theme-back')

  /* ================================================================== *
   * C. 书源视图 浅/深 + 添加书源面板
   * ================================================================== */
  console.log('\n=== C. 书源视图 1280×900 浅/深 + 添加书源面板 ===')
  await page.loadMain()
  await clickSel('[data-view="sources"]')
  await page.waitFor(
    `document.querySelector('.content').classList.contains('content--sources') && (() => { const d = document.querySelector('.view-embed .dialog[aria-label="书源管理"]'); if (!d) return false; const b = d.getBoundingClientRect(); return b.width > 10 && b.height > 10 && d.querySelectorAll('.source-table tbody tr').length > 1; })()`,
    5000,
    'sources view visible with rows',
  )
  await sleep(750)
  record('behavior', 'sources-view', 'rail「书源」按钮 → 书源视图', true, 'content--sources + 嵌入书源 dialog 可见')
  record('behavior', 'entry-1-rail-sources', '书源入口①：rail「书源」按钮 → 书源视图', true, '点 [data-view="sources"] 后 content--sources 且表格有行')

  async function checkSourcesGeometry(scene) {
    const g = await ev(`(() => {
      // 注意：.view-embed 有两个（统计在前、书源在后），必须按 aria-label 精确定位书源嵌入对话框
      const dialog = document.querySelector('.view-embed .dialog[role="dialog"][aria-label="书源管理"]');
      const vis = function (el) {
        if (!el) return false;
        const b = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return b.width > 10 && b.height > 10 && cs.display !== 'none' && cs.visibility !== 'hidden' && b.right > 0 && b.bottom > 0 && b.left < window.innerWidth && b.top < window.innerHeight;
      };
      const rows = Array.prototype.slice.call(document.querySelectorAll('.view-embed .source-table tbody tr'));
      const dataRows = rows.filter(function (r) { return !r.querySelector('td.empty'); });
      const table = document.querySelector('.view-embed .source-table');
      const tb = table ? table.getBoundingClientRect() : null;
      const d = dialog ? dialog.getBoundingClientRect() : null;
      return {
        dialogVisible: vis(dialog),
        dialogRect: d ? { x: Math.round(d.x), y: Math.round(d.y), w: Math.round(d.width), h: Math.round(d.height) } : null,
        rowCount: dataRows.length, totalRows: rows.length,
        tableVisible: !!(tb && tb.width > 10 && tb.height > 10),
        dialogScroll: dialog ? { sw: dialog.scrollWidth, cw: dialog.clientWidth } : null,
        tableScroll: table ? { sw: table.scrollWidth, cw: table.clientWidth } : null,
        count: (document.querySelector('.view-embed .toolbar .count') || {}).textContent ? document.querySelector('.view-embed .toolbar .count').textContent.trim() : '',
        contentScroll: (function () { const c = document.querySelector('.content'); return c ? { sw: c.scrollWidth, cw: c.clientWidth, sh: c.scrollHeight, ch: c.clientHeight } : null; })(),
      };
    })()`)
    record('geometry', scene, '书源视图可见（嵌入 dialog 可见）', g.dialogVisible, `rect=${JSON.stringify(g.dialogRect)}`)
    record('geometry', scene, '书源视图表格行数 > 0 且表格可见', g.rowCount > 0 && g.tableVisible, `dataRows=${g.rowCount} totalRows=${g.totalRows} tableVisible=${g.tableVisible} count="${g.count}"`)
    record('geometry', scene, '书源嵌入 panel / table 不横向溢出', (!g.dialogScroll || g.dialogScroll.sw <= g.dialogScroll.cw + 1) && (!g.tableScroll || g.tableScroll.sw <= g.tableScroll.cw + 1), `dialogScroll=${JSON.stringify(g.dialogScroll)} tableScroll=${JSON.stringify(g.tableScroll)} contentScroll=${JSON.stringify(g.contentScroll)}`)
    if (!results.sources) results.sources = {}
    results.sources[scene] = g
    return g
  }

  await checkSourcesGeometry('sources-light')
  await capture('05-sources-light')
  await toggleThemeTo('dark', 'sources-dark')
  await checkSourcesGeometry('sources-dark')
  await capture('06-sources-dark')
  await toggleThemeTo('light', 'sources-theme-back')

  // 添加书源面板
  await clickIn('.view-embed .dialog[aria-label="书源管理"] .toolbar', '添加书源', true)
  await page.waitFor(`!!document.querySelector('#sm-add-text') && (() => { const el = document.querySelector('#sm-add-text'); const b = el.getBoundingClientRect(); return b.width > 10 && b.height > 10; })()`, 3000, 'add panel')
  await sleep(250)
  record('behavior', 'sources-add-panel', '书源「添加书源」面板可打开', true, '#sm-add-text 可见')
  await capture('21-sources-add-panel')

  /* ================================================================== *
   * D. 设置面板 5 个 tab（1280×900 浅色）
   * ================================================================== */
  console.log('\n=== D. 阅读设置 5 tab（1280×900） ===')
  const SETTINGS_TABS = [
    { key: 'appearance', label: '外观', shot: '07-settings-appearance' },
    { key: 'paging', label: '翻页', shot: '08-settings-paging' },
    { key: 'window', label: '窗口与隐藏', shot: '09-settings-window' },
    { key: 'other', label: '其他', shot: '10-settings-other' },
    { key: 'ai', label: 'AI 功能', shot: '11-settings-ai' },
  ]

  async function checkSettingsGeometry(scene, expectLabel, viewportLabel) {
    const g = await ev(`(() => {
      const dialog = document.querySelector('.mask .dialog[role="dialog"][aria-label="阅读设置"]');
      if (!dialog) return { missing: true };
      const activeTab = dialog.querySelector('.tabs .tab.on');
      const panel = dialog.querySelector('.panel[role="tabpanel"]');
      const body = dialog.querySelector('.body');
      const tabs = dialog.querySelector('.tabs');
      const foot = dialog.querySelector('.foot');
      const b = dialog.getBoundingClientRect();
      const br = body ? body.getBoundingClientRect() : null;
      const bad = [];
      if (panel && br) {
        const all = Array.prototype.slice.call(panel.querySelectorAll('*'));
        for (const el of all) {
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden') continue;
          const r = el.getBoundingClientRect();
          if (r.width < 1 || r.height < 1) continue;
          if (el.closest('.sr-only') || el.classList.contains('sr-only')) continue;
          if (el.closest('.tabs')) continue;
          if (r.right > Math.min(b.right, br.right) + 1 || r.left < Math.max(b.left, br.left) - 1) {
            bad.push({ tag: el.tagName.toLowerCase(), cls: String(el.className || '').slice(0, 50), text: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 24), left: Math.round(r.left), right: Math.round(r.right) });
            if (bad.length >= 8) break;
          }
        }
      }
      return {
        missing: false,
        dialogVisible: b.width > 10 && b.height > 10 && b.right <= window.innerWidth + 1 && b.left >= -1 && b.top >= -1 && b.bottom <= window.innerHeight + 1,
        rect: { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), right: Math.round(b.right), bottom: Math.round(b.bottom) },
        dialogScroll: { sw: dialog.scrollWidth, cw: dialog.clientWidth },
        bodyScroll: body ? { sw: body.scrollWidth, cw: body.clientWidth, sh: body.scrollHeight, ch: body.clientHeight } : null,
        panelScroll: panel ? { sw: panel.scrollWidth, cw: panel.clientWidth } : null,
        tabsScroll: tabs ? { sw: tabs.scrollWidth, cw: tabs.clientWidth } : null,
        footScroll: foot ? { sw: foot.scrollWidth, cw: foot.clientWidth } : null,
        activeTab: activeTab ? (activeTab.textContent || '').trim() : '',
        panelAria: panel ? panel.getAttribute('aria-label') : '',
        panelCount: dialog.querySelectorAll('.panel[role="tabpanel"]').length,
        panelBad: bad,
        viewport: { w: window.innerWidth, h: window.innerHeight },
        // 诊断（非断言）：.seg 是否换行 / 字段 label 是否折行（截图肉眼可见的排版瑕疵，记录供报告）
        segInfo: (function () {
          const seg = panel ? panel.querySelector('.seg') : null;
          if (!seg) return null;
          const items = Array.prototype.slice.call(seg.children).map(function (c) {
            const r = c.getBoundingClientRect();
            return { text: (c.textContent || '').trim().slice(0, 12), top: Math.round(r.top), left: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height) };
          });
          return { h: Math.round(seg.getBoundingClientRect().height), items: items };
        })(),
        labelWraps: (function () {
          const out = [];
          if (!panel) return out;
          Array.prototype.slice.call(panel.querySelectorAll('.field > label')).forEach(function (l) {
            const cs = getComputedStyle(l);
            const lh = parseFloat(cs.lineHeight) || 20;
            const r = l.getBoundingClientRect();
            const lines = Math.round(r.height / lh);
            if (lines >= 2) out.push({ text: (l.textContent || '').replace(/\\s+/g, ' ').trim(), h: Math.round(r.height), lineHeight: Math.round(lh), lines: lines });
          });
          return out;
        })(),
      };
    })()`)
    if (g.missing) {
      record('geometry', scene, '设置面板存在', false, '未找到 .dialog[aria-label="阅读设置"]')
      return g
    }
    record('geometry', scene, `[${viewportLabel}] 设置面板可见且在视口内`, g.dialogVisible, `rect=${JSON.stringify(g.rect)} vp=${g.viewport.w}x${g.viewport.h}`)
    record('geometry', scene, '当前 tab 正确激活', g.activeTab === expectLabel && g.panelAria === expectLabel && g.panelCount === 1, `activeTab="${g.activeTab}" panelAria="${g.panelAria}" panelCount=${g.panelCount}`)
    record('geometry', scene, `[${viewportLabel}] 设置面板 panel.scrollWidth <= panel.clientWidth + 1`, g.dialogScroll.sw <= g.dialogScroll.cw + 1, `dialog scrollWidth=${g.dialogScroll.sw} clientWidth=${g.dialogScroll.cw}`)
    record('geometry', scene, `[${viewportLabel}] 当前 tab 内容 .panel.scrollWidth <= .clientWidth + 1`, !!g.panelScroll && g.panelScroll.sw <= g.panelScroll.cw + 1, `panel scrollWidth=${g.panelScroll ? g.panelScroll.sw : 'n/a'} clientWidth=${g.panelScroll ? g.panelScroll.cw : 'n/a'}`)
    record('geometry', scene, '设置 .body 横向不溢出', !g.bodyScroll || g.bodyScroll.sw <= g.bodyScroll.cw + 1, `body scrollWidth=${g.bodyScroll ? g.bodyScroll.sw : 'n/a'} clientWidth=${g.bodyScroll ? g.bodyScroll.cw : 'n/a'} scrollHeight=${g.bodyScroll ? g.bodyScroll.sh : 'n/a'} clientHeight=${g.bodyScroll ? g.bodyScroll.ch : 'n/a'}`)
    record('geometry', scene, '当前 tab 内无可见元素横向越出面板/视口', g.panelBad.length === 0, g.panelBad.length ? JSON.stringify(g.panelBad) : '0 个越界元素')
    note(scene, '.tabs / .foot 内部尺寸', `tabs scrollWidth=${g.tabsScroll ? g.tabsScroll.sw : 'n/a'} clientWidth=${g.tabsScroll ? g.tabsScroll.cw : 'n/a'}；foot scrollWidth=${g.footScroll ? g.footScroll.sw : 'n/a'} clientWidth=${g.footScroll ? g.footScroll.cw : 'n/a'}`)
    if (g.segInfo && g.segInfo.items.length > 1) {
      const tops = Array.from(new Set(g.segInfo.items.map((it) => it.top)))
      if (tops.length > 1) {
        note(scene, '排版观察：.seg（分页方式）发生换行', `seg 高 ${g.segInfo.h}px，子项分布在 ${tops.length} 行：${JSON.stringify(g.segInfo.items)}`)
      }
    }
    if (g.labelWraps && g.labelWraps.length) {
      note(scene, '排版观察：字段 label 折行', `${g.labelWraps.length} 个 label 折成多行：${JSON.stringify(g.labelWraps.slice(0, 8))}`)
    }
    results.settingsGeometry.push({ scene, viewport: viewportLabel, ...g })
    return g
  }

  await page.loadMain()
  await clickSel('button[aria-label="阅读设置"]')
  await page.waitFor(
    `(() => { const d = document.querySelector('.mask .dialog[role="dialog"][aria-label="阅读设置"]'); if (!d) return false; const b = d.getBoundingClientRect(); return b.width > 10 && b.height > 10; })()`,
    4000,
    'settings dialog visible',
  )
  await sleep(350)
  for (let i = 0; i < SETTINGS_TABS.length; i++) {
    const t = SETTINGS_TABS[i]
    if (i > 0) {
      await clickIn('.mask .dialog[aria-label="阅读设置"] .tabs', t.label, true)
      await page.waitFor(
        `(() => { const p = document.querySelector('.mask .dialog[aria-label="阅读设置"] .panel[role="tabpanel"]'); return !!p && p.getAttribute('aria-label') === ${JSON.stringify(t.label)}; })()`,
        3000,
        'settings tab ' + t.key,
      )
      await sleep(260)
    }
    await checkSettingsGeometry(t.shot, t.label, '1280×900')
    await capture(t.shot)
  }
  // 关闭设置（×）
  await clickSel('.mask .dialog[aria-label="阅读设置"] button[aria-label="关闭阅读设置"]')
  await page.waitFor(`!document.querySelector('.mask .dialog[aria-label="阅读设置"]')`, 3000, 'settings closed')

  /* ================================================================== *
   * E. 800×600：设置 5 tab 几何断言（截 外观 + AI）+ 书架窄窗
   * ================================================================== */
  console.log('\n=== E. 800×600：设置面板 + 书架窄窗 ===')
  await page.setViewport(NARROW.width, NARROW.height)
  await page.loadMain()
  const narrowVp = await ev(`({ w: window.innerWidth, h: window.innerHeight })`)
  record('geometry', 'narrow-800', '视口已切到 800×600', narrowVp.w === 800 && narrowVp.h === 600, `innerWidth=${narrowVp.w} innerHeight=${narrowVp.h}`)

  await clickSel('button[aria-label="阅读设置"]')
  await page.waitFor(
    `(() => { const d = document.querySelector('.mask .dialog[role="dialog"][aria-label="阅读设置"]'); if (!d) return false; const b = d.getBoundingClientRect(); return b.width > 10 && b.height > 10; })()`,
    4000,
    'settings dialog visible 800',
  )
  await sleep(350)
  for (let i = 0; i < SETTINGS_TABS.length; i++) {
    const t = SETTINGS_TABS[i]
    if (i > 0) {
      await clickIn('.mask .dialog[aria-label="阅读设置"] .tabs', t.label, true)
      await page.waitFor(
        `(() => { const p = document.querySelector('.mask .dialog[aria-label="阅读设置"] .panel[role="tabpanel"]'); return !!p && p.getAttribute('aria-label') === ${JSON.stringify(t.label)}; })()`,
        3000,
        'settings tab 800 ' + t.key,
      )
      await sleep(260)
    }
    const shotName = t.key === 'appearance' ? '12-settings-800-appearance' : t.key === 'ai' ? '13-settings-800-ai' : ''
    if (shotName) {
      await checkSettingsGeometry(shotName, t.label, '800×600')
      await capture(shotName)
    } else {
      // 800×600 下其余 3 个 tab 只做几何断言（不额外出图）
      await checkSettingsGeometry('settings-800-' + t.key + '-geometry', t.label, '800×600')
    }
  }
  await clickSel('.mask .dialog[aria-label="阅读设置"] button[aria-label="关闭阅读设置"]')
  await page.waitFor(`!document.querySelector('.mask .dialog[aria-label="阅读设置"]')`, 3000, 'settings closed 800')
  await sleep(300)

  // 800×600 书架（窄窗）
  {
    const n = await ev(`(() => {
      const q = function (s) { return document.querySelector(s); };
      const info = function (s) { const el = q(s); if (!el) return null; const b = el.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), right: Math.round(b.right), sw: el.scrollWidth, cw: el.clientWidth }; };
      const over = [];
      ['.topbar', '.tool-panel', '.toolbar-line', '.books-head', '.head-tools', '.shelf', '.list-scroll', '.grid'].forEach(function (sel) {
        const el = q(sel); if (!el) return;
        if (el.scrollWidth > el.clientWidth + 1) over.push(sel + ' scrollWidth=' + el.scrollWidth + ' clientWidth=' + el.clientWidth);
      });
      return {
        innerWidth: window.innerWidth, innerHeight: window.innerHeight,
        over: over,
        topbar: info('.topbar'), toolPanel: info('.tool-panel'), toolbar: info('.toolbar-line'),
        booksHead: info('.books-head'), headTools: info('.head-tools'), grid: info('.grid'),
        firstCard: info('.book-card'), rail: info('.rail'),
        railLabelDisplay: q('.rail-label') ? getComputedStyle(q('.rail-label')).display : null,
        railWidth: q('.rail') ? Math.round(q('.rail').getBoundingClientRect().width) : 0,
        cards: document.querySelectorAll('.grid .book-card').length,
        cols: q('.grid') ? getComputedStyle(q('.grid')).gridTemplateColumns.split(' ').length : 0,
        gap: q('.toolbar-line') ? getComputedStyle(q('.toolbar-line')).rowGap : '',
        wrap: q('.toolbar-line') ? getComputedStyle(q('.toolbar-line')).flexWrap : '',
        toolbarH: q('.toolbar-line') ? Math.round(q('.toolbar-line').getBoundingClientRect().height) : 0,
      };
    })()`)
    record('geometry', 'shelf-800-light', '800×600 视口生效', n.innerWidth === 800 && n.innerHeight === 600, `${n.innerWidth}x${n.innerHeight}`)
    record('geometry', 'shelf-800-light', '800×600 顶层容器横向不溢出（topbar/tool-panel/toolbar-line/books-head/head-tools/shelf/list-scroll/grid）', n.over.length === 0, n.over.length ? n.over.join(' ; ') : '全部 scrollWidth <= clientWidth + 1')
    record('geometry', 'shelf-800-light', '800×600 rail 可见且在视口内（可收成图标宽度）', !!n.rail && n.rail.w > 0 && n.rail.w <= 80 && n.rail.x >= 0 && n.rail.right <= 800, `rail=${JSON.stringify(n.rail)} railLabelDisplay=${n.railLabelDisplay}`)
    record('geometry', 'shelf-800-light', '800×600 卡片网格正常渲染', n.cards > 0 && n.cols > 0, `cards=${n.cards} gridCols=${n.cols} firstCard=${JSON.stringify(n.firstCard)}`)
    record('geometry', 'shelf-800-light', '800×600 topbar / tool-panel 在视口内', !!n.topbar && !!n.toolPanel && n.topbar.right <= 800 && n.toolPanel.right <= 800, `topbar=${JSON.stringify(n.topbar)} toolPanel=${JSON.stringify(n.toolPanel)}`)
    note('shelf-800-light', '窄窗工具行/书架头布局', `toolbarLine=${JSON.stringify(n.toolbar)} booksHead=${JSON.stringify(n.booksHead)} headTools=${JSON.stringify(n.headTools)} wrap=${n.wrap} rowGap=${n.gap}`)
    await capture('14-shelf-800-light')

    // 诊断（非断言）：800×600 窄窗下搜索空态是否仍落在首屏可见区域（hero/更新行未随查询隐藏，可能把空态挤出首屏）
    await ev(`(() => { const i = document.querySelector('input[aria-label="搜索书架"]'); if (!i) return false; i.focus(); const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value'); d.set.call(i, '不存在的书'); i.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
    await page.waitFor(`!!document.querySelector('.no-match .empty-state')`, 4000, 'narrow search empty')
    await sleep(250)
    const narrowEmpty = await ev(`(() => {
      const h = document.querySelector('.no-match h3');
      const b = h ? h.getBoundingClientRect() : null;
      const ls = document.querySelector('.list-scroll');
      const hero = document.querySelector('.hero');
      const up = document.querySelector('.updates-row');
      return {
        h3Top: b ? Math.round(b.top) : null, h3Bottom: b ? Math.round(b.bottom) : null, viewportH: window.innerHeight,
        heroVisible: !!hero && hero.getBoundingClientRect().height > 10,
        updatesVisible: !!up && up.getBoundingClientRect().height > 10,
        listScrollTop: ls ? Math.round(ls.scrollTop) : 0,
        scrollable: ls ? ls.scrollHeight > ls.clientHeight : false,
      };
    })()`)
    note(
      '800×600 搜索空态诊断',
      '空态标题「没有找到匹配的书」是否在首屏可见',
      JSON.stringify(narrowEmpty) + ' → ' + (narrowEmpty.h3Bottom !== null && narrowEmpty.h3Bottom <= narrowEmpty.viewportH ? '首屏可见' : '首屏不可见（需滚动；hero/更新行未随查询隐藏）'),
    )
  }

  /* ================================================================== *
   * F–G. 搜索过滤态 / 搜索空态（1280×900）
   * ================================================================== */
  console.log('\n=== F. 搜索过滤态 / 搜索空态 ===')
  await page.setViewport(VIEWPORT.width, VIEWPORT.height)
  await page.loadMain()
  await ev(`(() => { const i = document.querySelector('input[aria-label="搜索书架"]'); if (i) i.focus(); return !!i; })()`)
  await setVal('input[aria-label="搜索书架"]', '雪')
  await page.waitFor(`document.querySelectorAll('.grid .book-card').length === 1`, 4000, 'search filter 1 card')
  await sleep(250)
  const sf = await ev(`(() => {
    const cards = Array.prototype.slice.call(document.querySelectorAll('.grid .book-card'));
    return {
      cards: cards.length,
      names: cards.map(function (c) { return (c.querySelector('.book-title') || {}).textContent || ''; }),
      countText: (document.querySelector('.books-head .count') || {}).textContent ? document.querySelector('.books-head .count').textContent.replace(/\\s+/g, ' ').trim() : '',
      clearBtn: !!document.querySelector('.tb-search-clear'),
      noMatch: !!document.querySelector('.no-match'),
      inputValue: (document.querySelector('input[aria-label="搜索书架"]') || {}).value || '',
      focused: document.activeElement === document.querySelector('input[aria-label="搜索书架"]'),
      heroVisible: !!document.querySelector('.hero'),
      updatesVisible: !!document.querySelector('.updates-row'),
      kbdVisible: (function () { const k = document.querySelector('.tb-kbd'); if (!k) return false; const cs = getComputedStyle(k); return cs.display !== 'none' && cs.visibility !== 'hidden'; })(),
    };
  })()`)
  record('behavior', 'search-filter', '输入「雪」过滤到 1 本（雪中悍刀行）', sf.cards === 1 && sf.names.join(',') === '雪中悍刀行', `cards=${sf.cards} names=${sf.names.join(',')} count="${sf.countText}"`)
  record('behavior', 'search-filter', '搜索框清空按钮出现 & 输入框保持聚焦', sf.clearBtn && sf.focused, `clearBtn=${sf.clearBtn} focused=${sf.focused} value="${sf.inputValue}"`)
  record('geometry', 'search-filter', '过滤态无空态误显示', !sf.noMatch, `noMatch=${sf.noMatch}`)
  note('search-filter', '过滤态下 hero / 更新行 / Ctrl K 提示是否随查询变化', `hero 仍显示=${sf.heroVisible}；updates-row 仍显示=${sf.updatesVisible}；有输入时 Ctrl K 提示仍显示=${sf.kbdVisible}`)
  await capture('15-search-filter')

  await page.loadMain()
  await ev(`(() => { const i = document.querySelector('input[aria-label="搜索书架"]'); if (i) i.focus(); return !!i; })()`)
  await setVal('input[aria-label="搜索书架"]', '不存在的书')
  await page.waitFor(
    `(() => { const h = document.querySelector('.no-match .empty-state h3'); return !!h && h.textContent.indexOf('没有找到匹配的书') >= 0; })()`,
    4000,
    'search empty state',
  )
  await sleep(250)
  const se = await ev(`(() => {
    const nm = document.querySelector('.no-match');
    const btns = nm ? Array.prototype.slice.call(nm.querySelectorAll('.empty-actions button')).map(function (b) { return (b.textContent || '').trim(); }) : [];
    return {
      gridCards: document.querySelectorAll('.grid .book-card').length,
      noMatch: !!nm,
      title: nm && nm.querySelector('h3') ? nm.querySelector('h3').textContent.trim() : '',
      desc: nm && nm.querySelector('p') ? nm.querySelector('p').textContent.trim() : '',
      actionBtns: btns,
      countText: (document.querySelector('.books-head .count') || {}).textContent ? document.querySelector('.books-head .count').textContent.replace(/\\s+/g, ' ').trim() : '',
      hero: !!document.querySelector('.hero'),
      updatesRow: !!document.querySelector('.updates-row'),
    };
  })()`)
  record('behavior', 'search-empty', '输入不存在词 → 无匹配空态（.no-match + 文案）', se.noMatch && se.title === '没有找到匹配的书' && se.gridCards === 0, `title="${se.title}" desc="${se.desc}" gridCards=${se.gridCards} count="${se.countText}"`)
  record('behavior', 'search-empty', '空态提供「清空搜索」「去在线搜书找找」两个动作', se.actionBtns.length === 2, `actions=${JSON.stringify(se.actionBtns)}`)
  await capture('16-search-empty')

  /* ================================================================== *
   * H. 有更新筛选态（点「查看全部」）
   * ================================================================== */
  console.log('\n=== H. 有更新筛选态 ===')
  await page.loadMain()
  const upBefore = await ev(`({ upCards: document.querySelectorAll('.updates-row .up-card').length, gridCards: document.querySelectorAll('.grid .book-card').length, upAll: !!document.querySelector('.up-all') })`)
  await clickSel('.up-all')
  await page.waitFor(
    `(() => { const b = document.querySelector('.upd-filter'); return !!b && b.getAttribute('aria-pressed') === 'true' && document.querySelectorAll('.grid .book-card').length === 4; })()`,
    4000,
    'updates filter 4 cards',
  )
  await sleep(300)
  const uf = await ev(`(() => {
    const cards = Array.prototype.slice.call(document.querySelectorAll('.grid .book-card'));
    return {
      gridCards: cards.length,
      names: cards.map(function (c) { return (c.querySelector('.book-title') || {}).textContent || ''; }),
      updPressed: (document.querySelector('.upd-filter') || {}).getAttribute ? document.querySelector('.upd-filter').getAttribute('aria-pressed') : null,
      updActiveClass: !!document.querySelector('.upd-filter.is-active'),
      headUpdPressed: document.querySelector('.head-upd') ? document.querySelector('.head-upd').getAttribute('aria-pressed') : null,
      countText: (document.querySelector('.books-head .count') || {}).textContent ? document.querySelector('.books-head .count').textContent.replace(/\\s+/g, ' ').trim() : '',
      upRowCards: document.querySelectorAll('.updates-row .up-card').length,
      upRowBadges: Array.prototype.slice.call(document.querySelectorAll('.updates-row .up-card')).map(function (c) { return (c.querySelector('.up-go') || {}).textContent || ''; }),
      updateNotice: !!document.querySelector('.update-notice'),
    };
  })()`)
  record('behavior', 'updates-filter', '点更新行「查看全部」→ 只看有更新 4 本', uf.gridCards === 4 && upBefore.gridCards > 4 && uf.updPressed === 'true' && uf.updActiveClass, `beforeGrid=${upBefore.gridCards} afterGrid=${uf.gridCards} names=${uf.names.join(',')} count="${uf.countText}"`)
  record('behavior', 'updates-filter', '更新行 4 张 up-card 仍显示且无重复 update-notice', uf.upRowCards === 4 && !uf.updateNotice, `upRowCards=${uf.upRowCards} updateNotice=${uf.updateNotice} goLabels=${JSON.stringify(uf.upRowBadges)}`)
  await capture('17-updates-filter')

  /* ================================================================== *
   * I. 多选态
   * ================================================================== */
  console.log('\n=== I. 多选态 ===')
  await page.loadMain()
  await clickSel('[aria-label="多选模式"]')
  await page.waitFor(`!!document.querySelector('.selbar')`, 4000, 'selbar')
  await ev(`(() => { const es = document.querySelectorAll('.grid .book-card input[type="checkbox"]'); for (let i = 0; i < 3 && i < es.length; i++) es[i].click(); return es.length; })()`)
  await page.waitFor(`(document.querySelector('.sel-count b') || {}).textContent === '3'`, 4000, '3 selected')
  await sleep(300)
  const ms = await ev(`(() => {
    const selbar = document.querySelector('.selbar');
    const btns = selbar ? Array.prototype.slice.call(selbar.querySelectorAll('button')).map(function (b) { return { text: (b.textContent || '').trim(), disabled: !!b.disabled }; }) : [];
    return {
      selbar: !!selbar,
      selCount: (document.querySelector('.sel-count b') || {}).textContent || '',
      selectedCards: document.querySelectorAll('.grid .book-card.is-selected').length,
      checkboxes: document.querySelectorAll('.grid .book-card input[type="checkbox"]').length,
      modePressed: (document.querySelector('[aria-label="多选模式"]') || {}).getAttribute ? document.querySelector('[aria-label="多选模式"]').getAttribute('aria-pressed') : null,
      btns: btns,
      selbarRect: selbar ? { x: Math.round(selbar.getBoundingClientRect().x), w: Math.round(selbar.getBoundingClientRect().width), sw: selbar.scrollWidth, cw: selbar.clientWidth } : null,
    };
  })()`)
  record('behavior', 'multiselect', '多选模式：勾选 3 本 → 已选 3 本，批量操作按钮启用', ms.selbar && ms.selCount === '3' && ms.selectedCards === 3 && ms.checkboxes > 0 && ms.modePressed === 'true', `selCount=${ms.selCount} selectedCards=${ms.selectedCards} checkboxes=${ms.checkboxes} modePressed=${ms.modePressed}`)
  record('behavior', 'multiselect', '批量操作条含全选/清空/批量分类/批量删除/批量导出 TXT', ms.btns.length === 5 && ms.btns.map((b) => b.text).join('|').indexOf('批量分类') >= 0 && ms.btns.every((b) => !b.disabled), JSON.stringify(ms.btns))
  record('geometry', 'multiselect', '多选条 .selbar 不横向溢出', !!ms.selbarRect && ms.selbarRect.sw <= ms.selbarRect.cw + 1, JSON.stringify(ms.selbarRect))
  await capture('18-multiselect')

  /* ================================================================== *
   * J. 更多菜单
   * ================================================================== */
  console.log('\n=== J. 更多菜单 ===')
  await page.loadMain()
  await clickSel('[aria-label="更多设置"]')
  await page.waitFor(`!!document.querySelector('.more-menu')`, 4000, 'more menu')
  await sleep(250)
  const mm = await ev(`(() => {
    const m = document.querySelector('.more-menu');
    const b = m ? m.getBoundingClientRect() : null;
    const items = m ? Array.prototype.slice.call(m.querySelectorAll('.menu-item')).map(function (e) { return (e.textContent || '').replace(/\\s+/g, ' ').trim(); }) : [];
    const range = m ? m.querySelector('input[type="range"]') : null;
    const scope = m ? m.querySelector('.cols-range') : null;
    return {
      menu: !!m, rect: b ? { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), right: Math.round(b.right), bottom: Math.round(b.bottom) } : null,
      inViewport: !!b && b.x >= 0 && b.y >= 0 && b.right <= window.innerWidth + 1 && b.bottom <= window.innerHeight + 1,
      items: items,
      range: range ? { min: range.min, max: range.max, step: range.step, value: range.value, cls: range.className } : null,
      scope: scope ? { sw: scope.scrollWidth, cw: scope.clientWidth } : null,
      scroll: m ? { sh: m.scrollHeight, ch: m.clientHeight, sw: m.scrollWidth, cw: m.clientWidth } : null,
    };
  })()`)
  record('behavior', 'more-menu', '更多菜单打开且在视口内', mm.menu && mm.inViewport, `rect=${JSON.stringify(mm.rect)}`)
  record('behavior', 'more-menu', '更多菜单保留全部条目（11 项：忽略文件名单/书源管理/Legado/统计/设置/跨书搜索/摸鱼/备份/导出书单/清理缓存/帮助）', mm.items.length === 11 && ['书源管理', '阅读统计', '阅读设置', '跨书全文搜索', '数据备份与恢复', '导出书单', '清理缓存', '帮助与反馈', '忽略文件名单'].every((t) => mm.items.some((x) => x.indexOf(t) >= 0)), `count=${mm.items.length} items=${JSON.stringify(mm.items)}`)
  record('behavior', 'more-menu', '每行本数滑块 4–8（menu-setting/cols-range）', !!mm.range && mm.range.min === '4' && mm.range.max === '8' && mm.range.step === '1', JSON.stringify(mm.range))
  record('geometry', 'more-menu', '更多菜单内部不横向溢出', !!mm.scroll && mm.scroll.sw <= mm.scroll.cw + 1, `scroll=${JSON.stringify(mm.scroll)}`)
  await capture('19-more-menu')

  /* ================================================================== *
   * K. 空书架（?seed=empty）
   * ================================================================== */
  console.log('\n=== K. 空书架（seed=empty） ===')
  await page.loadMain('empty')
  await page.waitFor(`!!document.querySelector('.empty-state[aria-label="书架还是空的"]')`, 4000, 'empty shelf')
  await sleep(300)
  const es = await ev(`(() => {
    const el = document.querySelector('.empty-state[aria-label="书架还是空的"]');
    const b = el ? el.getBoundingClientRect() : null;
    const btns = el ? Array.prototype.slice.call(el.querySelectorAll('.empty-actions button')).map(function (x) { return (x.textContent || '').replace(/\\s+/g, ' ').trim(); }).filter(function (t) { return !!t; }) : [];
    return {
      exists: !!el, visible: !!b && b.width > 10 && b.height > 10,
      rect: b ? { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) } : null,
      h2: el ? (el.querySelector('h2') || {}).textContent || '' : '',
      p: el ? (el.querySelector('p') || {}).textContent || '' : '',
      actions: btns,
      hero: !!document.querySelector('.hero'), grid: !!document.querySelector('.grid'),
      title: (document.querySelector('.topbar .tb-title h1') || {}).textContent || '',
      sub: (document.querySelector('.topbar .tb-sub') || {}).textContent || '',
      importTop: !!document.querySelector('.topbar .import-btn'),
    };
  })()`)
  record('behavior', 'empty-shelf', '空书架显示空态（书架还是空的 + 两个动作）', es.exists && es.visible && es.h2 === '书架还是空的' && es.actions.length === 2, `h2="${es.h2}" p="${es.p}" actions=${JSON.stringify(es.actions)} rect=${JSON.stringify(es.rect)}`)
  record('geometry', 'empty-shelf', '空书架不渲染 hero/grid，topbar 仍有导入按钮', !es.hero && !es.grid && es.importTop, `hero=${es.hero} grid=${es.grid} importTop=${es.importTop} title="${es.title}" sub="${es.sub}"`)
  await capture('20-empty-shelf')

  /* ================================================================== *
   * L. 在线搜书弹窗 + 书源入口②（在线搜书 → 书源管理）
   * ================================================================== */
  console.log('\n=== L. 在线搜书弹窗 + 书源入口② ===')
  await page.loadMain()
  await clickSel('[aria-label="在线搜书"]')
  await page.waitFor(
    `(() => { const d = document.querySelector('[role="dialog"][aria-label="在线搜书"]'); if (!d) return false; const b = d.getBoundingClientRect(); return b.width > 10 && b.height > 10; })()`,
    4000,
    'online search dialog',
  )
  await sleep(350)
  await capture('22-online-search')

  const osEntry = await ev(`(() => {
    const d = document.querySelector('[role="dialog"][aria-label="在线搜书"]');
    const footBtns = d ? Array.prototype.slice.call(d.querySelectorAll('.foot button')).map(function (b) { return (b.textContent || '').trim(); }) : [];
    const mgr = d ? Array.prototype.slice.call(d.querySelectorAll('button')).find(function (b) { return (b.textContent || '').trim() === '书源管理'; }) : null;
    return { footBtns: footBtns, hasMgr: !!mgr };
  })()`)
  if (osEntry.hasMgr) {
    await clickIn('[role="dialog"][aria-label="在线搜书"] .foot', '书源管理', true)
    await page.waitFor(
      `!document.querySelector('[role="dialog"][aria-label="在线搜书"]') && document.querySelector('.content').classList.contains('content--sources') && (() => { const d = document.querySelector('.view-embed .dialog[aria-label="书源管理"]'); if (!d) return false; const b = d.getBoundingClientRect(); return b.width > 10 && b.height > 10; })()`,
      5000,
      'entry2 sources view',
    )
    const rowCount = await ev(`Array.prototype.slice.call(document.querySelectorAll('.view-embed .source-table tbody tr')).filter(function (r) { return !r.querySelector('td.empty'); }).length`)
    record('behavior', 'entry-2-online-search', '书源入口②：在线搜书弹窗「书源管理」→ 关闭弹窗 + 进入书源视图', true, `footButtons=${JSON.stringify(osEntry.footBtns)} → content--sources，表格数据行=${rowCount}`)
  } else {
    skipCheck('entry-2-online-search', '书源入口②：在线搜书弹窗「书源管理」', `未找到入口按钮，footButtons=${JSON.stringify(osEntry.footBtns)}`)
  }

  /* ================================================================== *
   * M. 每日推荐弹窗 + 书源入口③
   * ================================================================== */
  console.log('\n=== M. 每日推荐弹窗 + 书源入口③ ===')
  await page.loadMain()
  await clickSel('.head-daily')
  await page.waitFor(`!!document.querySelector('[role="dialog"][aria-label="每日推荐"]')`, 4000, 'daily dialog')
  await page.waitFor(
    `(() => { const d = document.querySelector('[role="dialog"][aria-label="每日推荐"]'); return !!d && !d.querySelector('.loading-line') && !d.querySelector('.body.loading'); })()`,
    25000,
    'daily recommend loaded',
  )
  await sleep(350)
  const dr = await ev(`(() => {
    const d = document.querySelector('[role="dialog"][aria-label="每日推荐"]');
    if (!d) return { missing: true };
    const txt = function (e) { return (e.textContent || '').replace(/\\s+/g, ' ').trim(); };
    const btns = Array.prototype.slice.call(d.querySelectorAll('button, a'));
    return {
      missing: false,
      recCards: d.querySelectorAll('.rec-card').length,
      recNames: Array.prototype.slice.call(d.querySelectorAll('.rc-name')).map(txt),
      errText: d.querySelector('.err') ? txt(d.querySelector('.err')) : '',
      emptyState: !!d.querySelector('.empty-state'),
      modeTip: d.querySelector('.mode-tip') ? txt(d.querySelector('.mode-tip')) : '',
      meta: d.querySelector('.meta') ? txt(d.querySelector('.meta')) : '',
      scoreChips: Array.prototype.slice.call(d.querySelectorAll('.score')).map(txt),
      footButtons: Array.prototype.slice.call(d.querySelectorAll('.foot button')).map(txt),
      entryLinks: btns.filter(function (b) { return /书源管理/.test(txt(b)); }).map(function (b) { return { text: txt(b), cls: String(b.className || '') }; }),
      srcButtons: Array.prototype.slice.call(d.querySelectorAll('.rc-meta .src-chip')).map(txt).slice(0, 5),
    };
  })()`)
  results.dailyRecommend = dr
  await capture('23-daily-recommend')

  const hasFooterSourcesBtn = Array.isArray(dr.footButtons) && dr.footButtons.indexOf('书源管理') >= 0
  if (hasFooterSourcesBtn && dr.entryLinks && dr.entryLinks.length > 0) {
    // 成功态（R2 复审修复）：每日推荐 footer「书源管理」按钮 → 真实点击并硬断言进入书源视图（不再 skip）
    await ev(`(() => { const d = document.querySelector('[role="dialog"][aria-label="每日推荐"]'); if (!d) return false; const txt = function (e) { return (e.textContent || '').replace(/\\s+/g, ' ').trim(); }; const b = Array.prototype.slice.call(d.querySelectorAll('.foot button')).find(function (x) { return txt(x) === '书源管理'; }); if (b) b.click(); return !!b; })()`)
    await page.waitFor(
      `!document.querySelector('[role="dialog"][aria-label="每日推荐"]') && document.querySelector('.content').classList.contains('content--sources') && (() => { const d = document.querySelector('.view-embed .dialog[aria-label="书源管理"]'); if (!d) return false; const b = d.getBoundingClientRect(); return b.width > 10 && b.height > 10; })()`,
      5000,
      'entry3 sources view',
    )
    const e3Rows = await ev(`Array.prototype.slice.call(document.querySelectorAll('.view-embed .dialog[aria-label="书源管理"] .source-table tbody tr')).filter(function (r) { return !r.querySelector('td.empty'); }).length`)
    const e3Title = await ev(`(document.querySelector('.topbar .tb-title h1') || {}).textContent || ''`)
    record('behavior', 'entry-3-daily-recommend', '书源入口③（成功态）：每日推荐 footer「书源管理」→ 关闭弹窗 + 进入书源视图', true, `recCards=${dr.recCards} footButtons=${JSON.stringify(dr.footButtons)} entry=${JSON.stringify(dr.entryLinks)} → title="${e3Title}" 表格数据行=${e3Rows}`)
  } else {
    record(
      'behavior',
      'entry-3-daily-recommend',
      '书源入口③（成功态）：每日推荐 footer 应有「书源管理」按钮',
      false,
      `成功态 footer 未见「书源管理」按钮：footButtons=${JSON.stringify(dr.footButtons)} entryLinks=${JSON.stringify(dr.entryLinks)} recCards=${dr.recCards} recNames=${JSON.stringify(dr.recNames)} errText="${dr.errText}"`,
    )
    console.log('  [诊断] 每日推荐成功态 footer 缺少「书源管理」按钮；接下来用 UI 走「清空书源 → 每日推荐错误态」诊断错误态入口……')

    // UI 合法路径触发错误态：书源视图清空全部书源（走二次确认）→ 回书架点每日推荐 → 错误态出现「去书源管理」
    await page.loadMain()
    await clickSel('[data-view="sources"]')
    await page.waitFor(
      `document.querySelector('.content').classList.contains('content--sources') && (() => { const d = document.querySelector('.view-embed .dialog[aria-label="书源管理"]'); return !!d && d.querySelectorAll('.source-table tbody tr').length > 1; })()`,
      5000,
      'sources view for clear',
    )
    await sleep(700)
    await clickIn('.view-embed .dialog[aria-label="书源管理"] .toolbar', '清空书源', true)
    await page.waitFor(`!!document.querySelector('.clear-confirm')`, 3000, 'clear confirm')
    await sleep(200)
    const cc = await ev(`(() => { const c = document.querySelector('.clear-confirm'); return { text: c ? (c.querySelector('.cc-text') || {}).textContent || '' : '', btns: c ? Array.prototype.slice.call(c.querySelectorAll('button')).map(function (b) { return (b.textContent || '').trim(); }) : [] }; })()`)
    record('behavior', 'sources-clear-confirm', '书源「清空书源」二次确认出现（确认清空 / 取消）', cc.btns.includes('确认清空') && cc.btns.includes('取消'), `text="${cc.text.trim()}" btns=${JSON.stringify(cc.btns)}`)
    await clickIn('.clear-confirm', '确认清空', true)
    await page.waitFor(
      `!!document.querySelector('.view-embed .dialog[aria-label="书源管理"] .source-table td.empty') && (document.querySelector('.view-embed .dialog[aria-label="书源管理"] .toolbar .count') || {}).textContent.indexOf('0') >= 0`,
      4000,
      'sources cleared',
    )
    await sleep(250)
    const cleared = await ev(`(() => { const d = document.querySelector('.view-embed .dialog[aria-label="书源管理"]'); return { count: (d.querySelector('.toolbar .count') || {}).textContent || '', emptyText: (d.querySelector('.source-table td.empty') || {}).textContent || '' }; })()`)
    record('behavior', 'sources-clear-confirm', '确认清空后书源表为空（0 个书源 + 空态文案）', cleared.count.indexOf('0') >= 0 && cleared.emptyText.indexOf('还没有书源') >= 0, `count="${cleared.count.trim()}" emptyText="${cleared.emptyText.trim()}"`)

    await clickSel('[data-view="shelf"]')
    await page.waitFor(`document.querySelector('.content').classList.contains('content--shelf') && !!document.querySelector('.head-daily')`, 4000, 'back to shelf')
    await sleep(700)
    await clickSel('.head-daily')
    await page.waitFor(`!!document.querySelector('[role="dialog"][aria-label="每日推荐"]')`, 4000, 'daily dialog error state')
    await page.waitFor(
      `(() => { const d = document.querySelector('[role="dialog"][aria-label="每日推荐"]'); if (!d || d.querySelector('.body.loading') || d.querySelector('.loading-line')) return false; const e = d.querySelector('.err'); return !!e && /书源管理/.test(e.textContent || ''); })()`,
      15000,
      'daily error state with sources link',
    )
    await sleep(250)
    const dre = await ev(`(() => { const d = document.querySelector('[role="dialog"][aria-label="每日推荐"]'); const e = d.querySelector('.err'); return { errText: e ? e.textContent.replace(/\\s+/g, ' ').trim() : '', links: Array.prototype.slice.call(d.querySelectorAll('.err a, .err button')).map(function (b) { return (b.textContent || '').trim(); }), footButtons: Array.prototype.slice.call(d.querySelectorAll('.foot button')).map(function (b) { return (b.textContent || '').trim(); }) }; })()`)
    if (dre.links.some((t) => /书源管理/.test(t))) {
      await ev(`(() => { const d = document.querySelector('[role="dialog"][aria-label="每日推荐"]'); const b = Array.prototype.slice.call(d.querySelectorAll('.err button, .err a')).find(function (x) { return /书源管理/.test((x.textContent || '')); }); if (b) b.click(); return !!b; })()`)
      await page.waitFor(
        `!document.querySelector('[role="dialog"][aria-label="每日推荐"]') && document.querySelector('.content').classList.contains('content--sources') && (() => { const d = document.querySelector('.view-embed .dialog[aria-label="书源管理"]'); if (!d) return false; const b = d.getBoundingClientRect(); return b.width > 10 && b.height > 10; })()`,
        5000,
        'entry3 error path sources view',
      )
      const sub = await ev(`(document.querySelector('.topbar .tb-sub') || {}).textContent || ''`)
      const title = await ev(`(document.querySelector('.topbar .tb-title h1') || {}).textContent || ''`)
      record('behavior', 'entry-3-daily-recommend (错误态)', '书源入口③（错误态）：每日推荐「去书源管理」→ 关闭弹窗 + 进入书源视图', true, `err="${dre.errText}" links=${JSON.stringify(dre.links)} → title="${title}" sub="${sub}"`)
      note('entry-3', '每日推荐错误态诊断', '错误态（清空书源后）：.err 下出现「去书源管理」，点击可进入书源视图。')
    } else {
      skipCheck('entry-3-daily-recommend (错误态)', '书源入口③（错误态）：每日推荐「去书源管理」', `错误态也未找到入口：errText="${dre.errText}" links=${JSON.stringify(dre.links)} footButtons=${JSON.stringify(dre.footButtons)}`)
    }
  }

  /* ================================================================== *
   * N. 附：更多菜单里的「书源管理」入口（plan: 更多菜单/rail）
   * ================================================================== */
  console.log('\n=== N. 更多菜单「书源管理」入口 ===')
  await page.loadMain()
  await clickSel('[aria-label="更多设置"]')
  await page.waitFor(`!!document.querySelector('.more-menu')`, 4000, 'more menu for sources')
  await clickIn('.more-menu', '书源管理')
  await page.waitFor(
    `!document.querySelector('.more-menu') && document.querySelector('.content').classList.contains('content--sources') && (() => { const d = document.querySelector('.view-embed .dialog[aria-label="书源管理"]'); if (!d) return false; const b = d.getBoundingClientRect(); return b.width > 10 && b.height > 10; })()`,
    5000,
    'entry more sources view',
  )
  const mmRows = await ev(`Array.prototype.slice.call(document.querySelectorAll('.view-embed .source-table tbody tr')).filter(function (r) { return !r.querySelector('td.empty'); }).length`)
  record('behavior', 'entry-4-more-menu', '书源入口（附）：更多菜单「书源管理」→ 书源视图', true, `content--sources 可见，表格数据行=${mmRows}`)

  /* ================================================================== *
   * O. M2 行为断言：书架状态保留（列表视图/排序/分类/多选）
   * ================================================================== */
  console.log('\n=== O. M2 行为断言：书架状态保留 ===')
  const ret = {}
  await page.loadMain()

  async function shelfSnapshot() {
    return ev(`(() => {
      const grid = document.querySelector('.grid');
      const pressed = document.querySelector('.view-switch button[aria-pressed="true"]');
      const sortBtn = document.querySelector('[aria-label="排序方式"]');
      const catBtn = document.querySelector('button[title="按分类筛选"]');
      const selbar = document.querySelector('.selbar');
      const cards = Array.prototype.slice.call(document.querySelectorAll('.grid .book-card'));
      const ls = document.querySelector('.list-scroll');
      return {
        gridExists: !!grid,
        isList: !!(grid && grid.classList.contains('is-list')),
        viewPressedAria: pressed ? pressed.getAttribute('aria-label') : null,
        sortTitle: sortBtn ? sortBtn.getAttribute('title') : null,
        catLabel: catBtn ? (catBtn.textContent || '').replace(/\\s+/g, ' ').trim() : null,
        selbarExists: !!selbar,
        selCount: (document.querySelector('.sel-count b') || {}).textContent || null,
        cardCount: cards.length,
        selectedCards: document.querySelectorAll('.grid .book-card.is-selected').length,
        firstCardName: cards[0] ? ((cards[0].querySelector('.book-title') || {}).textContent || '') : null,
        countText: (document.querySelector('.books-head .count') || {}).textContent ? document.querySelector('.books-head .count').textContent.replace(/\\s+/g, ' ').trim() : null,
        listScrollTop: ls ? Math.round(ls.scrollTop) : null,
        inDomGrid: !!document.querySelector('.view-shelf .grid'),
      };
    })()`)
  }

  async function goStatsAndBack(label) {
    await clickSel('[data-view="stats"]')
    await page.waitFor(
      `document.querySelector('.content').classList.contains('content--stats') && (() => { const d = document.querySelector('.view-embed .dialog[aria-label="阅读统计"]'); if (!d) return false; const b = d.getBoundingClientRect(); return b.width > 10 && b.height > 20; })()`,
      4000,
      'stats view visible ' + label,
    )
    await sleep(720)
    const mid = await ev(`(() => {
      const shelf = document.querySelector('.view-shelf');
      const sb = shelf ? shelf.getBoundingClientRect() : null;
      const card = document.querySelector('.view-shelf .grid .book-card');
      return {
        inDomGrid: !!document.querySelector('.view-shelf .grid'),
        isListInDom: !!document.querySelector('.view-shelf .grid.is-list'),
        shelfVisible: !!sb && sb.width > 10 && sb.height > 10,
        cardW: card ? Math.round(card.getBoundingClientRect().width) : 0,
        statsVisible: (function () { const d = document.querySelector('.view-embed .dialog[aria-label="阅读统计"]'); if (!d) return false; const b = d.getBoundingClientRect(); return b.width > 10 && b.height > 20; })(),
      };
    })()`)
    await clickSel('[data-view="shelf"]')
    await page.waitFor(
      `document.querySelector('.content').classList.contains('content--shelf') && (() => { const s = document.querySelector('.view-shelf'); if (!s) return false; const b = s.getBoundingClientRect(); return b.width > 10 && b.height > 20; })()`,
      4000,
      'shelf view visible again ' + label,
    )
    await sleep(720)
    return mid
  }

  // O1：列表视图 + 滚动位置
  await clickSel('.view-switch [aria-label="列表视图"]')
  await page.waitFor(`!!document.querySelector('.grid.is-list')`, 4000, 'list view')
  await sleep(300)
  const preList = await shelfSnapshot()
  record('behavior', 'm2-list', '切到列表视图生效（.grid.is-list + 视图按钮列表态）', preList.isList && preList.viewPressedAria === '列表视图', `isList=${preList.isList} pressedAria=${preList.viewPressedAria} cards=${preList.cardCount}`)

  const scrollBefore = await ev(`(() => { const el = document.querySelector('.list-scroll'); if (!el) return null; el.scrollTop = 240; return Math.round(el.scrollTop); })()`)
  await sleep(120)
  const scrollAfterSet = await ev(`Math.round(document.querySelector('.list-scroll').scrollTop)`)
  const midList = await goStatsAndBack('list')
  const postList = await shelfSnapshot()
  record('behavior', 'm2-list', '切统计时书架仅隐藏未卸载（.grid 仍在 DOM，.view-shelf 不可见）', midList.inDomGrid && midList.statsVisible && !midList.shelfVisible, `inDomGrid=${midList.inDomGrid} isListInDom=${midList.isListInDom} shelfVisible=${midList.shelfVisible} statsVisible=${midList.statsVisible}`)
  record('behavior', 'm2-list', '列表视图 → 统计 → 回书架：.grid.is-list 仍存在，视图切换按钮仍为列表态', postList.isList && postList.viewPressedAria === '列表视图', `isList=${postList.isList} pressedAria=${postList.viewPressedAria}`)
  if (scrollAfterSet > 0) {
    const scrollOk = postList.listScrollTop === scrollAfterSet
    if (scrollOk) record('behavior', 'm2-list', '附加：列表视图滚动位置在往返后保持', true, `scrollTop ${scrollAfterSet} → ${postList.listScrollTop}`)
    else note('m2-list', '附加：列表视图滚动位置在往返后未保持', `scrollTop ${scrollAfterSet} → ${postList.listScrollTop}（v-show display:none 可能导致滚动位置复位）`)
  } else {
    note('m2-list', '附加：滚动位置检查', '列表视图内容不足以产生滚动（scrollTop=0）')
  }
  ret.list = { preList, midList, postList, scrollAfterSet }

  // O2：排序 + 分类 + 多选 往返
  await clickSel('[aria-label="排序方式"]')
  await page.waitFor(`!!document.querySelector('.sort-menu')`, 3000, 'sort menu')
  await clickIn('.sort-menu', '阅读历史')
  await page.waitFor(`!document.querySelector('.sort-menu')`, 3000, 'sort menu closed')
  await sleep(200)
  await clickSel('button[title="按分类筛选"]')
  await page.waitFor(`!!document.querySelector('.cat-menu')`, 3000, 'cat menu')
  await clickIn('.cat-menu', '武侠')
  await page.waitFor(`!document.querySelector('.cat-menu')`, 3000, 'cat menu closed')
  await sleep(250)
  await clickSel('[aria-label="多选模式"]')
  await page.waitFor(`!!document.querySelector('.selbar')`, 3000, 'selbar m2')
  await ev(`(() => { const es = document.querySelectorAll('.grid .book-card input[type="checkbox"]'); for (let i = 0; i < 2 && i < es.length; i++) es[i].click(); return es.length; })()`)
  await page.waitFor(`(document.querySelector('.sel-count b') || {}).textContent === '2'`, 3000, '2 selected m2')
  await sleep(250)
  const preState = await shelfSnapshot()
  record('behavior', 'm2-state', '设置排序/分类/多选生效（排序=阅读历史、分类=武侠、已选 2 本）', preState.sortTitle === '排序方式：阅读历史' && !!preState.catLabel && preState.catLabel.indexOf('武侠') >= 0 && preState.selbarExists && preState.selCount === '2' && preState.cardCount === 3, JSON.stringify({ sortTitle: preState.sortTitle, catLabel: preState.catLabel, selCount: preState.selCount, cards: preState.cardCount, first: preState.firstCardName, selected: preState.selectedCards, countText: preState.countText }))

  const midState = await goStatsAndBack('state')
  const postState = await shelfSnapshot()
  record('behavior', 'm2-state', '切统计时书架仍挂载（.grid 在 DOM，书架不可见，统计可见）', midState.inDomGrid && midState.statsVisible && !midState.shelfVisible, JSON.stringify(midState))
  record('behavior', 'm2-state', '排序保持：排序按钮 title 仍为「排序方式：阅读历史」', postState.sortTitle === preState.sortTitle && postState.sortTitle === '排序方式：阅读历史', `before="${preState.sortTitle}" after="${postState.sortTitle}"`)
  record('behavior', 'm2-state', '分类保持：分类按钮仍显示「武侠」且卡片仍为 3 本', postState.catLabel === preState.catLabel && (postState.catLabel || '').indexOf('武侠') >= 0 && postState.cardCount === preState.cardCount, `before="${preState.catLabel}" after="${postState.catLabel}" cards ${preState.cardCount}→${postState.cardCount}`)
  record('behavior', 'm2-state', '多选保持：.selbar 仍存在、已选仍为 2 本、2 张卡片为选中态', postState.selbarExists && postState.selCount === '2' && postState.selectedCards === 2, `selbar ${preState.selbarExists}→${postState.selbarExists} selCount ${preState.selCount}→${postState.selCount} selectedCards ${preState.selectedCards}→${postState.selectedCards}`)
  record('behavior', 'm2-state', '列表视图与排序结果保持（.grid.is-list 仍在、首卡与计数不变）', postState.isList && postState.viewPressedAria === '列表视图' && postState.firstCardName === preState.firstCardName && postState.countText === preState.countText, `isList=${postState.isList} pressedAria=${postState.viewPressedAria} first="${preState.firstCardName}"→"${postState.firstCardName}" count="${postState.countText}"`)
  ret.state = { preState, midState, postState }
  results.retention = ret

  /* ================================================================== *
   * N. 1.5.0「浮玉 2.0 智能版」新增场景（新截图目录，不影响 1.4.0 旧图）
   * ================================================================== */
  console.log('\n=== N. 1.5.0：主题三态 / 模型设置 / 调度 / 书卡 / 导入菜单 / 导出操作 ===')
  await page.setViewport(VIEWPORT.width, VIEWPORT.height)
  await page.loadMain()
  // N1 主题三态：手动 light → 三态循环到 system → 跟随系统变深；再切到手动 light 后不受系统影响
  await clickSel('.rail-theme')
  await page.waitFor(`document.documentElement.dataset.theme === 'dark'`, 3000, 'theme light→dark')
  await clickSel('.rail-theme')
  await page.waitFor(`document.documentElement.dataset.theme === 'light'`, 3000, 'theme dark→system(light)')
  await sleep(180)
  const systemLabel = await ev(`document.querySelector('.rail-theme').getAttribute('aria-label') || ''`)
  record('behavior', 'theme-15', '三态循环到「跟随系统」时标签说明系统模式', systemLabel.indexOf('跟随系统') >= 0, systemLabel)
  await ev(`window.__setSystemDark(true)`)
  await page.waitFor(`document.documentElement.dataset.theme === 'dark'`, 3000, 'system theme dark')
  await sleep(280)
  const sysDark = await ev(`(() => { const b = document.querySelector('.rail-theme'); return { theme: document.documentElement.dataset.theme, label: b.getAttribute('aria-label') || '', pressed: b.getAttribute('aria-pressed') }; })()`)
  record('behavior', 'theme-15', 'follow system（system 模式）随 prefers-color-scheme 变深，aria-pressed 同步', sysDark.theme === 'dark' && sysDark.pressed === 'true' && sysDark.label.indexOf('跟随系统') >= 0, JSON.stringify(sysDark))
  await capture('30-theme-system-dark')
  await clickSel('.rail-theme')
  await page.waitFor(`document.documentElement.dataset.theme === 'light'`, 3000, 'manual light override')
  await ev(`window.__setSystemDark(false); window.__setSystemDark(true)`)
  await sleep(220)
  const manualLight = await ev(`(() => { const b = document.querySelector('.rail-theme'); return { theme: document.documentElement.dataset.theme, label: b.getAttribute('aria-label') || '' }; })()`)
  record('behavior', 'theme-15', '手动 light 覆盖后系统变深也不跟随', manualLight.theme === 'light' && manualLight.label.indexOf('跟随系统') < 0, JSON.stringify(manualLight))

  // N2 设置：AI 模型列表 / 其他页的后台更新、本地缓存、隐私；启用并保存每日任务
  await page.loadMain()
  await clickSel('button[aria-label="阅读设置"]')
  await page.waitFor(
    `(() => { const d = document.querySelector('.mask .dialog[role="dialog"][aria-label="阅读设置"]'); if (!d) return false; const b = d.getBoundingClientRect(); return b.width > 10 && b.height > 10; })()`,
    4000,
    'settings dialog 15',
  )
  await clickIn('.mask .dialog[aria-label="阅读设置"] .tabs', 'AI 功能', true)
  await page.waitFor(`(() => { const p = document.querySelector('.mask .dialog[aria-label="阅读设置"] .panel[role="tabpanel"]'); return !!p && p.getAttribute('aria-label') === 'AI 功能'; })()`, 3000, 'ai tab 15')
  await sleep(450)
  const ai15 = await ev(`(() => {
    const p = document.querySelector('.mask .dialog[aria-label="阅读设置"] .panel[role="tabpanel"]');
    const sel = p ? p.querySelector('#rs-aiModel') : null;
    return {
      optionTexts: sel ? Array.prototype.map.call(sel.options, function (o) { return o.textContent || ''; }) : [],
      thinking: !!(p && p.querySelector('#rs-aiThinking')),
      tools: !!(p && p.querySelector('#rs-aiTools')),
      scrollOk: p ? p.scrollWidth <= p.clientWidth + 1 : false,
    };
  })()`)
  record('behavior', 'ai-15', 'AI 功能页显示模型下拉（含 cost/vision）、思考模式与只读工具开关，且无横向溢出', ai15.thinking && ai15.tools && ai15.optionTexts.some((t) => t.indexOf('松玉·快速') >= 0 && t.indexOf('消耗 1') >= 0) && ai15.optionTexts.some((t) => t.indexOf('视觉') >= 0) && ai15.scrollOk, JSON.stringify(ai15))
  await capture('31-settings-ai-models')
  await clickIn('.mask .dialog[aria-label="阅读设置"] .tabs', '其他', true)
  await page.waitFor(`(() => { const p = document.querySelector('.mask .dialog[aria-label="阅读设置"] .panel[role="tabpanel"]'); return !!p && p.getAttribute('aria-label') === '其他'; })()`, 3000, 'other tab 15')
  await sleep(350)
  const other15 = await ev(`(() => {
    const p = document.querySelector('.mask .dialog[aria-label="阅读设置"] .panel[role="tabpanel"]');
    const cache = p ? p.querySelector('#rs-cacheStats') : null;
    return {
      updateEnabled: !!(p && p.querySelector('#rs-updateEnabled')),
      cacheText: cache ? (cache.textContent || '').replace(/\\s+/g, ' ').trim() : '',
      privacy: p ? (p.textContent || '').indexOf('内容保护') >= 0 : false,
      scrollOk: p ? p.scrollWidth <= p.clientWidth + 1 : false,
    };
  })()`)
  record('behavior', 'settings-15', '其他页显示后台更新/本地缓存（有占用）/隐私说明，无横向溢出', other15.updateEnabled && /\d+ 个缓存文件/.test(other15.cacheText) && !/：0 个缓存文件/.test(other15.cacheText) && other15.privacy && other15.scrollOk, JSON.stringify(other15))
  await capture('32-settings-other-smart')
  await ev(`document.querySelector('#rs-updateEnabled').click()`)
  await sleep(120)
  await clickSel('.mask .dialog[aria-label="阅读设置"] .foot .btn.primary')
  await page.waitFor(`!document.querySelector('.mask .dialog[aria-label="阅读设置"]')`, 5000, 'settings saved/closed with schedule')
  await sleep(250)
  const sched15 = await ev(`(() => {
    const list = window.__mockSchedules || [];
    const stored = window.utools.dbStorage.getItem('ui/update-schedule');
    return { count: list.length, code: list[0] && list[0].code, cron: list[0] && list[0].trigger && list[0].trigger.cron, stored: stored };
  })()`)
  record('behavior', 'schedule-15', '用户在设置保存时同意：创建每日 Cron 任务并持久化 enabled=true', sched15.count === 1 && sched15.code === 'moyu-daily-update-check' && sched15.cron === '0 9 * * *' && !!sched15.stored && sched15.stored.enabled === true, JSON.stringify(sched15))
  await clickSel('button[aria-label="阅读设置"]')
  await page.waitFor(`!!document.querySelector('.mask .dialog[aria-label="阅读设置"]')`, 4000, 'settings reopen 15')
  await clickIn('.mask .dialog[aria-label="阅读设置"] .tabs', '其他', true)
  await page.waitFor(`(() => { const p = document.querySelector('.mask .dialog[aria-label="阅读设置"] .panel[role="tabpanel"]'); return !!p && p.getAttribute('aria-label') === '其他'; })()`, 3000, 'other tab reopen 15')
  await sleep(350)
  const status15 = await ev(`(() => { const p = document.querySelector('.mask .dialog[aria-label="阅读设置"] .panel[role="tabpanel"]'); return p ? (p.textContent || '').replace(/\\s+/g, ' ') : ''; })()`)
  record('behavior', 'schedule-15', '重新打开设置：显示任务已创建与时间 09:00', status15.indexOf('已创建') >= 0 && status15.indexOf('09:00') >= 0, `“已创建”=${status15.indexOf('已创建') >= 0}`)
  await capture('33-settings-other-schedule-enabled')
  await clickSel('.mask .dialog[aria-label="阅读设置"] button[aria-label="关闭阅读设置"]')
  await page.waitFor(`!document.querySelector('.mask .dialog[aria-label="阅读设置"]')`, 3000, 'settings closed 15')

  // N3 书卡弹窗（mock 预览，非真实 Sharp 产物）
  await page.loadMain()
  await clickSel('.hero-card-btn')
  await page.waitFor(`!!document.querySelector('.mask .dialog[aria-label="书卡"]')`, 4000, 'share dialog visible')
  await page.waitFor(`!!document.querySelector('.mask .dialog[aria-label="书卡"] .preview-img')`, 5000, 'share preview generated')
  await sleep(300)
  const share15 = await ev(`(() => {
    const d = document.querySelector('.mask .dialog[aria-label="书卡"]');
    const b = d.getBoundingClientRect();
    const body = d.querySelector('.body');
    const img = d.querySelector('.preview-img');
    const buttons = Array.prototype.map.call(d.querySelectorAll('.actions .btn'), function (x) { return (x.textContent || '').replace(/\\s+/g, ' ').trim(); });
    return {
      rectOk: b.width > 10 && b.height > 10 && b.right <= window.innerWidth + 1 && b.left >= -1 && b.bottom <= window.innerHeight + 1,
      dialogScrollOk: d.scrollWidth <= d.clientWidth + 1,
      bodyScrollOk: body ? body.scrollWidth <= body.clientWidth + 1 : false,
      imgOk: !!img && img.naturalWidth === 540 && img.naturalHeight === 720,
      buttons: buttons,
    };
  })()`)
  record('behavior', 'share-15', '书卡弹窗可见、无横向溢出、Canvas 演示预览已生成（非 Sharp）且提供重新生成/保存/复制', share15.rectOk && share15.dialogScrollOk && share15.bodyScrollOk && share15.imgOk && share15.buttons.some((x) => x.indexOf('保存 PNG') >= 0) && share15.buttons.some((x) => x.indexOf('复制图片') >= 0), JSON.stringify(share15))
  await capture('34-share-card')
  await clickIn('.mask .dialog[aria-label="书卡"] .actions', '复制图片', true)
  await clickIn('.mask .dialog[aria-label="书卡"] .actions', '保存 PNG', true)
  await sleep(200)
  const shareActs = await ev(`({ copy: window.__lastShareCardAction || '' })`)
  record('behavior', 'share-15', '复制/保存书卡按钮调用 preload 固定方法（mock）', shareActs.copy === 'save', `最后动作=${shareActs.copy}`)
  await clickSel('.mask .dialog[aria-label="书卡"] button[aria-label="关闭书卡"]')
  await page.waitFor(`!document.querySelector('.mask .dialog[aria-label="书卡"]')`, 3000, 'share dialog closed')

  // N4 导入菜单
  await page.loadMain()
  await clickSel('.import-menu-btn')
  await page.waitFor(`!!document.querySelector('.import-menu')`, 3000, 'import menu open')
  await sleep(220)
  const imp15 = await ev(`(() => { const m = document.querySelector('.import-menu'); const b = m ? m.getBoundingClientRect() : null; return { text: m ? (m.textContent || '').replace(/\\s+/g, ' ').trim() : '', inside: !!b && b.right <= window.innerWidth + 1 && b.left >= -1 && b.bottom <= window.innerHeight + 1 }; })()`)
  record('behavior', 'import-15', 'topbar 下拉提供「选择本地文件 / 导入当前文件夹」且菜单在视口内', imp15.text.indexOf('导入当前文件夹') >= 0 && imp15.text.indexOf('选择本地文件') >= 0 && imp15.inside, JSON.stringify(imp15))
  await capture('35-import-menu')
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`)
  await page.waitFor(`!document.querySelector('.import-menu')`, 3000, 'import menu closed')

  // N5 导出操作条：书单导出成功后出现定位/复制/拖拽/回收站
  await page.loadMain()
  await clickSel('button[aria-label="更多设置"]')
  await page.waitFor(`!!document.querySelector('.more-menu')`, 3000, 'more menu 15')
  await clickIn('.more-menu', '导出书单', true)
  await page.waitFor(`!!document.querySelector('.shelf-export-actions')`, 4000, 'export actions visible')
  await sleep(280)
  const exp15 = await ev(`(() => {
    const el = document.querySelector('.shelf-export-actions');
    const b = el ? el.getBoundingClientRect() : null;
    return {
      text: el ? (el.textContent || '').replace(/\\s+/g, ' ').trim() : '',
      buttons: el ? Array.prototype.map.call(el.querySelectorAll('.ea-btn'), function (x) { return (x.textContent || '').trim(); }) : [],
      inside: !!b && b.right <= window.innerWidth + 1 && b.left >= -1,
      name: el && el.querySelector('.ea-name') ? el.querySelector('.ea-name').textContent : '',
    };
  })()`)
  record('behavior', 'export-15', '导出书单后出现操作条：在文件夹显示/复制文件/拖到外部应用/移入回收站，且不横向溢出', exp15.inside && exp15.name.indexOf('墨玉书单.txt') >= 0 && ['在文件夹中显示', '复制文件', '拖到外部应用', '移入回收站'].every((t) => exp15.buttons.indexOf(t) >= 0 || exp15.text.indexOf(t) >= 0), JSON.stringify(exp15))
  await capture('36-export-actions')
  await clickIn('.shelf-export-actions', '在文件夹中显示', true)
  await sleep(120)
  const expAction = await ev(`window.__lastExportAction || ''`)
  record('behavior', 'export-15', '点击「在文件夹中显示」只调用 preload 的零参数 revealLastExport（mock 记录）', expAction === 'reveal', `action=${expAction}`)

  // N6 搜索框推送选择「有更新」→ 进入更新筛选
  await page.loadMain()
  const beforePush = await ev(`({ cards: document.querySelectorAll('.grid .book-card').length })`)
  await ev(`window.__moyuQuickAction = { kind: 'updates', at: Date.now() }; window.dispatchEvent(new CustomEvent('moyu:plugin-enter', { detail: { code: 'secret-reader', type: 'text', payload: '阅读' } }))`)
  await page.waitFor(`!!document.querySelector('.upd-filter.is-active')`, 4000, 'quick updates filter active')
  await sleep(300)
  const push15 = await ev(`(() => ({ cards: document.querySelectorAll('.grid .book-card').length, active: !!document.querySelector('.upd-filter.is-active'), pending: window.__moyuQuickAction || null }))()`)
  record('behavior', 'quick-15', '搜索框推送「有更新」选择进入后消费一次并打开更新筛选', push15.active && push15.pending === null && push15.cards <= beforePush.cards, JSON.stringify({ beforePush, push15 }))
  await capture('37-quick-updates-filter')

  // 结束时再收一次尾（防止异步 console.error 落在最后一次断言之后）
  await sleep(250)
  const trailing = cdp.errors.slice(shared.errorCursor)
  shared.errorCursor = cdp.errors.length
  record('scene', 'final', '全部场景结束后无新增 Runtime.exceptionThrown / console.error', trailing.length === 0, trailing.length ? trailing.map((e) => `[${e.kind}] ${e.text}`).join(' ; ') : '0 条')
}

/* ------------------------------------------------------------------ *
 * 浏览器启动 / 关闭
 * ------------------------------------------------------------------ */
async function openBrowser(extraFlags) {
  const edgePath = findEdge()
  const port = await freePort()
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moyu-fuyu-shots-'))
  const args = [
    '--headless=new',
    ...extraFlags,
    '--hide-scrollbars',
    '--mute-audio',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-component-extensions-with-background-pages',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
    'about:blank',
  ]
  console.log(`Edge: ${edgePath}`)
  console.log(`Flags: ${args.filter((a) => a.startsWith('--')).join(' ')}`)
  console.log(`CDP port: ${port}, profile: ${profileDir}`)
  const edge = spawn(edgePath, args, { stdio: 'ignore', windowsHide: true })

  let target = null
  for (let i = 0; i < 120 && !target; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`)
      const list = await res.json()
      target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
    } catch {}
    if (!target) await sleep(200)
  }
  if (!target) {
    try {
      edge.kill()
    } catch {}
    throw new Error('Edge CDP 没有可用 page target')
  }
  const cdp = new CDP(target.webSocketDebuggerUrl)
  await cdp.connect()
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Log.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: VIEWPORT.width,
    height: VIEWPORT.height,
    deviceScaleFactor: 1,
    mobile: false,
  })
  return { edge, cdp, port, profileDir, edgePath, args }
}

async function closeBrowser(b) {
  if (!b) return
  try {
    b.cdp?.close()
  } catch {}
  try {
    b.edge?.kill()
  } catch {}
  await new Promise((resolve) => {
    let done = false
    if (!b.edge) return resolve()
    b.edge.once('exit', () => {
      done = true
      resolve()
    })
    setTimeout(() => {
      if (!done) resolve()
    }, 3000)
  })
  // Edge 主进程退出后子进程/文件句柄可能还会短暂占用 profile 目录：多等一会儿再清
  await sleep(500)
  for (let i = 0; i < 12; i++) {
    try {
      fs.rmSync(b.profileDir, { recursive: true, force: true })
      break
    } catch {
      await sleep(500)
    }
  }
}

/* ------------------------------------------------------------------ *
 * backdrop-filter / GPU 对照（99-glass-gpu-check.png）
 * ------------------------------------------------------------------ */
async function runGpuCheck(fixture) {
  const glass = {
    status: 'pending',
    disableGpu: null,
    gpu: null,
    diff: null,
    diffRail: null,
    file: null,
  }
  results.glass = glass

  const disableBuf = fs.readFileSync(path.join(OUT_DIR, '01-shelf-light.png'))
  const scene01 = results.files.find((f) => f.name === '01-shelf-light.png')
  glass.disableGpu = {
    file: '01-shelf-light.png',
    bytes: disableBuf.length,
    railRect: scene01 ? scene01.railRect : null,
    backdropFilter: null,
  }

  let b = null
  try {
    b = await openBrowser(['--enable-gpu', '--use-gl=angle', '--use-angle=swiftshader'])
    // 注入必须在任何页面脚本之前：Page.addScriptToEvaluateOnNewDocument（uTools/api mock + fixture）
    await b.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: buildMainSeed(fixture) })
    const page = makePage(b.cdp, { tagCounter: 0 })
    await page.setViewport(VIEWPORT.width, VIEWPORT.height)
    await page.loadMain()
    await sleep(700)
    const info = await page.evaluate(`(() => {
      const rail = document.querySelector('.rail');
      const topbar = document.querySelector('.topbar');
      const tp = document.querySelector('.tool-panel');
      const csr = rail ? getComputedStyle(rail) : null;
      const cst = topbar ? getComputedStyle(topbar) : null;
      const csp = tp ? getComputedStyle(tp) : null;
      let webgl = false;
      try { const c = document.createElement('canvas'); webgl = !!(c.getContext('webgl') || c.getContext('experimental-webgl')); } catch (e) {}
      let renderer = '';
      try {
        const c = document.createElement('canvas');
        const gl = c.getContext('webgl');
        if (gl) {
          const ext = gl.getExtension('WEBGL_debug_renderer_info');
          renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') : '';
        }
      } catch (e) {}
      const rb = rail ? rail.getBoundingClientRect() : null;
      return {
        supportsBackdrop: (typeof CSS !== 'undefined' && CSS.supports) ? (CSS.supports('backdrop-filter', 'blur(1px)') || CSS.supports('-webkit-backdrop-filter', 'blur(1px)')) : null,
        railBackdrop: csr ? (csr.backdropFilter || csr.webkitBackdropFilter || '') : '',
        railBg: csr ? csr.backgroundColor : '',
        topbarBackdrop: cst ? (cst.backdropFilter || cst.webkitBackdropFilter || '') : '',
        toolPanelBackdrop: csp ? (csp.backdropFilter || csp.webkitBackdropFilter || '') : '',
        webgl: webgl,
        renderer: renderer,
        devicePixelRatio: window.devicePixelRatio,
        innerWidth: window.innerWidth, innerHeight: window.innerHeight,
        railRect: rb ? { x: Math.round(rb.x), y: Math.round(rb.y), w: Math.round(rb.width), h: Math.round(rb.height) } : null,
        theme: document.documentElement.dataset.theme || '',
        preloadDiag: !!document.querySelector('#preload-diag'),
        runtimeDiag: !!document.querySelector('#runtime-diag'),
        errors: 0,
      };
    })()`)
    const r = await b.cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true })
    const buf = Buffer.from(r.data, 'base64')
    const gpuFile = path.join(OUT_DIR, '99-glass-gpu-check.png')
    fs.writeFileSync(gpuFile, buf)
    const dims = pngSize(buf)
    glass.gpu = { ...info, file: gpuFile, bytes: buf.length, dims, errors: b.cdp.errors.slice() }
    glass.file = { name: '99-glass-gpu-check.png', path: gpuFile, bytes: buf.length }
    results.files.push({
      name: '99-glass-gpu-check.png',
      path: gpuFile,
      bytes: buf.length,
      theme: info.theme,
      viewport: `${info.innerWidth}x${info.innerHeight}`,
      dialog: '',
      railRect: info.railRect,
    })
    console.log(`\n=== P. glass / backdrop-filter GPU 对照 ===`)
    console.log(`  [输出] ${gpuFile} (${(buf.length / 1024).toFixed(1)} KB)`)
    console.log(`  [glass] --disable-gpu：backdropFilter（来自 01-shelf-light 的 rail 计算样式见场景断言）。`)
    console.log(`  [glass] --enable-gpu --use-gl=angle --use-angle=swiftshader：rail.backdropFilter="${info.railBackdrop}" rail.bg="${info.railBg}" topbar.backdropFilter="${info.topbarBackdrop}" toolPanel.backdropFilter="${info.toolPanelBackdrop}"`)
    console.log(`  [glass] CSS.supports(backdrop-filter)=${info.supportsBackdrop} webgl=${info.webgl} renderer="${info.renderer}" dpr=${info.devicePixelRatio}`)
    if (b.cdp.errors.length) console.log('  [glass] GPU 轮 page errors: ' + JSON.stringify(b.cdp.errors))
    if (b.cdp.logErrors.length) console.log('  [glass] GPU 轮 log errors: ' + JSON.stringify(b.cdp.logErrors))

    // 与 --disable-gpu 的 01-shelf-light.png 对比
    try {
      glass.diff = comparePngBuffers(disableBuf, buf)
      console.log(`  [glass] 全图对比 01-shelf-light.png(--disable-gpu) vs 99-glass-gpu-check.png：${JSON.stringify(glass.diff)}`)
    } catch (e) {
      glass.diff = { error: String(e?.message || e) }
      console.log('  [glass] 全图对比失败: ' + glass.diff.error)
    }
    if (glass.disableGpu.railRect) {
      try {
        glass.diffRail = comparePngBuffers(disableBuf, buf, glass.disableGpu.railRect)
        console.log(`  [glass] rail 区域对比：${JSON.stringify(glass.diffRail)}`)
      } catch (e) {
        glass.diffRail = { error: String(e?.message || e) }
      }
    }
    glass.status = 'captured'
    record('file', '99-glass-gpu-check', 'GPU 轮截图文件 > 8KB', buf.length > 8192, `${buf.length} bytes → ${gpuFile}`)
    record('file', '99-glass-gpu-check', 'GPU 轮截图尺寸 == 视口尺寸', !!dims && dims.width === info.innerWidth && dims.height === info.innerHeight, dims ? `PNG ${dims.width}x${dims.height}` : 'PNG 头解析失败')
    record('behavior', '99-glass-gpu-check', 'GPU 轮计算样式仍有 backdrop-filter（blur）且无诊断条/报错', !!info.railBackdrop && info.railBackdrop.indexOf('blur') >= 0 && !info.preloadDiag && !info.runtimeDiag && b.cdp.errors.length === 0, `rail="${info.railBackdrop}" topbar="${info.topbarBackdrop}" toolPanel="${info.toolPanelBackdrop}" preloadDiag=${info.preloadDiag} runtimeDiag=${info.runtimeDiag} errors=${b.cdp.errors.length}`)
    if (glass.diff && glass.diff.sameSize) {
      const similar = glass.diff.pctDiffGt16 < 1.5 && glass.diff.meanAbsDiff < 2
      if (similar) {
        record('behavior', '99-glass-gpu-check', 'GPU 轮与 --disable-gpu 轮画面一致（无大面积渲染缺失）', true, `meanAbsDiff=${glass.diff.meanAbsDiff} maxDiff=${glass.diff.maxDiff} pct>16=${glass.diff.pctDiffGt16}% pct>2=${glass.diff.pctDiffGt2}%`)
      } else {
        note('99-glass-gpu-check', 'GPU 轮与 --disable-gpu 轮存在明显像素差异（需肉眼对照 01 与 99）', `meanAbsDiff=${glass.diff.meanAbsDiff} maxDiff=${glass.diff.maxDiff} pct>16=${glass.diff.pctDiffGt16}% pct>2=${glass.diff.pctDiffGt2}%`)
      }
    }
  } catch (e) {
    glass.status = 'unsupported'
    glass.error = String(e?.stack || e?.message || e)
    skipCheck('99-glass-gpu-check', 'GPU(SwiftShader) 轮启动/截图', `headless Edge 在 --enable-gpu --use-gl=angle --use-angle=swiftshader 下未能完成：${e?.message || e}（如实记录，未伪造通过；--disable-gpu 轮 glass 仍由 01-shelf-light 见证）`)
  } finally {
    await closeBrowser(b)
  }
}

/* ------------------------------------------------------------------ *
 * main
 * ------------------------------------------------------------------ */
async function main() {
  if (!fs.existsSync(path.join(ROOT, 'dist', 'app.js'))) throw new Error('dist 未构建：先运行 node scripts/build.mjs')
  fs.mkdirSync(OUT_DIR, { recursive: true })
  for (const f of fs.readdirSync(OUT_DIR)) if (f.endsWith('.png')) fs.unlinkSync(path.join(OUT_DIR, f))

  const fixture = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8'))
  if (!fixture.sampleText) throw new Error('scripts/ui-shot-fixture.json 缺少 sampleText')
  console.log(`Fixture: books=${fixture.books.length}, sources=${fixture.sources.length}`)
  console.log(`dist: ${MAIN_HTML}`)
  console.log(`输出目录: ${OUT_DIR}\n`)

  let b = null
  try {
    b = await openBrowser(['--disable-gpu'])
    // 注入必须在任何页面脚本之前：Page.addScriptToEvaluateOnNewDocument（uTools/api mock + fixture）
    await b.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: buildMainSeed(fixture) })
    const page = makePage(b.cdp, { tagCounter: 0 })
    await runScenarios(page, b.cdp)
    if (b.cdp.logErrors.length) {
      note('browser-log', 'Log.entryAdded(level=error) 共 ' + b.cdp.logErrors.length + ' 条（仅记录，不参与硬断言）', JSON.stringify(b.cdp.logErrors.slice(0, 10)))
    } else {
      note('browser-log', 'Log.entryAdded(level=error) 0 条', '无网络/资源加载错误日志')
    }
  } catch (e) {
    results.fatals.push(String((e && e.stack) || e))
    results.failed = true
    console.error('\n[FATAL] 场景执行中断：', e)
  } finally {
    await closeBrowser(b)
  }

  // GPU / glass 对照另起一遍 Edge（--enable-gpu --use-angle=swiftshader）
  if (fs.existsSync(path.join(OUT_DIR, '01-shelf-light.png'))) {
    try {
      await runGpuCheck(fixture)
    } catch (e) {
      results.fatals.push('gpu-check: ' + String((e && e.stack) || e))
      results.failed = true
      console.error('[FATAL] GPU 对照失败：', e)
    }
  }

  /* ---------------- 汇总 ---------------- */
  const kinds = ['scene', 'file', 'behavior', 'geometry']
  const counts = {}
  for (const k of kinds) {
    const list = results.checks.filter((c) => c.kind === k)
    counts[k] = { total: list.length, pass: list.filter((c) => c.ok).length, fail: list.filter((c) => !c.ok).length }
  }
  const fails = results.checks.filter((c) => !c.ok)
  console.log('\n================ 汇总 ================')
  console.log(`截图: ${results.files.length} 张，写入 ${OUT_DIR}`)
  for (const f of results.files.slice().sort((a, b) => a.name.localeCompare(b.name))) {
    console.log(`  - ${f.name}  ${f.viewport}  theme=${f.theme}  ${(f.bytes / 1024).toFixed(1)} KB`)
  }
  console.log(
    `断言: 场景 ${counts.scene.pass}/${counts.scene.total}，文件 ${counts.file.pass}/${counts.file.total}，行为 ${counts.behavior.pass}/${counts.behavior.total}，几何 ${counts.geometry.pass}/${counts.geometry.total}`,
  )
  if (results.skipped.length) {
    console.log(`未触发/跳过: ${results.skipped.length} 项`)
    for (const s of results.skipped) console.log(`  - ${s.scene} :: ${s.name} — ${s.detail}`)
  }
  if (results.notes.length) {
    console.log(`记录（非断言）: ${results.notes.length} 项`)
    for (const n of results.notes) console.log(`  - ${n.scene} :: ${n.name} — ${n.detail}`)
  }
  if (results.fatals.length) {
    console.log(`致命错误: ${results.fatals.length} 项`)
    for (const f of results.fatals) console.log('  - ' + f)
  }
  console.log(`失败断言: ${fails.length} 项`)
  for (const f of fails) console.log(`  - [${f.kind}] ${f.scene} :: ${f.name} — ${f.detail}`)

  // 供报告使用的机器可读结果（写入脚本同目录的临时文件？不写仓库；只打印 JS 摘要）
  console.log('\n===RESULT_JSON_BEGIN===')
  console.log(
    JSON.stringify({
      files: results.files,
      counts,
      failed: results.failed,
      fails,
      notes: results.notes,
      skipped: results.skipped,
      fatals: results.fatals,
      glass: results.glass,
      stats: results.stats,
      sources: results.sources,
      retention: results.retention,
      dailyRecommend: results.dailyRecommend,
      settingsGeometry: results.settingsGeometry,
    }),
  )
  console.log('===RESULT_JSON_END===')

  console.log(`\n结束：${results.failed ? '存在失败项，exitCode=1' : '全部通过，exitCode=0'}`)
  process.exitCode = results.failed ? 1 : 0
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
