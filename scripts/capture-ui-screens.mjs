#!/usr/bin/env node
/**
 * 墨玉 · 全界面后台批量截图
 *
 * 用 headless Edge + CDP 打开 dist/index.html 与 dist/reader.html，
 * 在页面脚本执行前注入 window.utools / window.api 的模拟实现和 ui-shot-fixture.json 的演示数据，
 * 通过 DOM 点击 / 输入还原每个界面、弹窗，然后用 Page.captureScreenshot 落盘 PNG。
 *
 * 用法（在仓库根目录）：
 *   node scripts/capture-ui-screens.mjs
 *   node scripts/capture-ui-screens.mjs --out docs/ui-screenshots-2026-12-21 --port 9333
 *
 * 产物：docs/ui-screenshots-2026-12-21/*.png（编号 → 界面名见该目录 README.md）
 * 依赖：Node 24（内置 WebSocket / fetch）+ 本机 Edge，不需要 npm install，也不需要打开 uTools。
 * 说明：截图里的数据是 scripts/ui-shot-fixture.json 的演示数据（从本地 dev uTools 库精简而来），不是真实账号数据。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { spawn } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const FIXTURE_PATH = path.join(HERE, 'ui-shot-fixture.json')
const MAIN_HTML = path.join(ROOT, 'dist', 'index.html')
const READER_HTML = path.join(ROOT, 'dist', 'reader.html')
const VIEWPORT = { width: 1280, height: 900 }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const argValue = (name, fallback) => {
  const i = process.argv.indexOf(name)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}
const OUT_DIR = path.resolve(process.cwd(), argValue('--out', path.join(ROOT, 'docs', 'ui-screenshots-2026-12-21')))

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
 * 极简 CDP 客户端（Node 24 的全局 WebSocket）
 * ------------------------------------------------------------------ */
class CDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl
    this.nextId = 1
    this.pending = new Map()
    this.waiters = new Map()
    this.open = false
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
        if (msg.method) {
          const list = this.waiters.get(msg.method)
          if (list && list.length) {
            this.waiters.delete(msg.method)
            for (const w of list) w.resolve(msg.params)
          }
          if (msg.method === 'Runtime.exceptionThrown') {
            const d = msg.params?.exceptionDetails
            console.error('[page exception]', d?.exception?.description || d?.text || JSON.stringify(d))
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
 * 页面内工具：window.__shot（每次导航后由 seed 脚本重新建立）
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
 * 主窗口 seed：模拟 uTools / preload + 演示数据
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
  if (location.pathname.indexOf('reader.html') >= 0) return; // 阅读器页由 reader seed 负责
  const DATA = ${data};
  const params = new URLSearchParams(location.search);
  const EMPTY = params.get('seed') === 'empty';
  const now = Date.now();
  const store = Object.create(null);
  const attachments = Object.create(null);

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
    getAppVersion: function () { return '5.4.3'; },
    getCursorScreenPoint: function () { return { x: 100, y: 100 }; },
    showNotification: function () {},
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
 * 阅读器 seed：window.bookServices（receiveMsg 捕获回调）
 * ------------------------------------------------------------------ */
function buildReaderSeed() {
  return `(() => {
  if (location.pathname.indexOf('reader.html') < 0) return; // 只用于阅读器页
  window.__readerHandlers = [];
  window.bookServices = {
    sendMsg: function (msg) { (window.__readerSent = window.__readerSent || []).push(msg); },
    receiveMsg: function (cb) { window.__readerHandlers.push(cb); window.__readerCb = cb; },
  };
  window.utools = {
    isWindows: function () { return true; },
    db: { getAttachment: function () { return null; } },
    dbStorage: { getItem: function () { return null; }, setItem: function () {}, removeItem: function () {} },
  };
  ${SHOT_HELPERS}
})();
`
}

/* ------------------------------------------------------------------ *
 * 一个负责「导航 → 等渲染 → 断言 → 截图」的小页面 wrapper
 * ------------------------------------------------------------------ */
function makePage(cdp) {
  let tagCounter = 0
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
    async loadMain(seed = 'default', tag = '') {
      const fileUrl = pathToFileURL(MAIN_HTML).href
      const q = `?shot=${++tagCounter}${tag ? '&tag=' + encodeURIComponent(tag) : ''}${seed === 'empty' ? '&seed=empty' : ''}`
      await page.navigate(fileUrl + q)
      await page.waitFor("document.querySelector('#root') && document.querySelector('#root').children.length > 0", 8000, 'main root')
      const diag = await page.evaluate("(document.querySelector('#preload-diag') || {}).textContent || ''")
      if (diag) throw new Error('preload 自检横幅出现: ' + diag)
      await sleep(120)
    },
    async loadReader() {
      const fileUrl = pathToFileURL(READER_HTML).href
      await page.navigate(fileUrl + `?shot=${++tagCounter}`)
      await page.waitFor("document.querySelector('#reader-root') && document.querySelector('#reader-root').children.length > 0", 8000, 'reader root')
      await page.waitFor("typeof window.__readerCb === 'function'", 3000, 'reader receiveMsg registered')
      await sleep(80)
    },
    async screenshot(name) {
      const r = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true })
      const buf = Buffer.from(r.data, 'base64')
      if (buf.length < 8000) throw new Error(`截图疑似空白（${buf.length} bytes）: ${name}`)
      fs.writeFileSync(path.join(OUT_DIR, name + '.png'), buf)
      console.log(`  ✓ ${name}.png  (${(buf.length / 1024).toFixed(0)} KB)`)
    },
  }
  return page
}

/* ------------------------------------------------------------------ *
 * 场景脚本
 * ------------------------------------------------------------------ */
async function runScenarios(page, cdp) {
  const ev = (js) => page.evaluate(js)

  // ---------- 主窗口 ----------
  await page.loadMain()
  await page.screenshot('01-main-grid')

  await page.loadMain()
  await ev("window.__shot.click('[aria-label=\"列表视图\"]')")
  await page.waitFor("!!document.querySelector('.grid.is-list')", 4000, 'list view')
  await page.screenshot('02-main-list-view')

  await page.loadMain()
  await ev("document.querySelector('button[title=\"按分类筛选\"]').click()")
  await page.waitFor("!!document.querySelector('.cat-menu')", 4000, 'cat menu')
  await page.screenshot('03-main-category-menu')

  await page.loadMain()
  await ev("window.__shot.click('[aria-label=\"排序方式\"]')")
  await page.waitFor("!!document.querySelector('.sort-menu')", 4000, 'sort menu')
  await page.screenshot('04-main-sort-menu')

  await page.loadMain()
  await ev("window.__shot.click('[aria-label=\"更多设置\"]')")
  await page.waitFor("!!document.querySelector('.more-menu')", 4000, 'more menu')
  await page.screenshot('05-main-more-menu')

  await page.loadMain()
  await ev("window.__shot.setVal('input[aria-label=\"搜索书架\"]', '剑')")
  await page.waitFor("document.querySelectorAll('.book-card').length === 3", 4000, 'search filter 3 cards')
  await page.screenshot('06-main-search-filter')

  await page.loadMain()
  await ev("window.__shot.setVal('input[aria-label=\"搜索书架\"]', '不存在的书')")
  await page.waitFor("!!document.querySelector('.no-match')", 4000, 'search empty')
  await page.screenshot('07-main-search-empty')

  await page.loadMain()
  await ev("window.__shot.click('[aria-label=\"多选模式\"]')")
  await page.waitFor("!!document.querySelector('.selbar')", 4000, 'selbar')
  await ev("(function(){ var es=document.querySelectorAll('.book-card input[type=checkbox]'); for (var i=0;i<3&&i<es.length;i++) es[i].click(); return es.length })()")
  await page.waitFor("(document.querySelector('.sel-count b')||{}).textContent === '3'", 4000, '3 selected')
  await page.screenshot('08-main-multiselect')

  await ev("window.__shot.clickText('批量分类')")
  await page.waitFor("!!document.querySelector('.mini-dialog[aria-label=\"批量分类\"]')", 4000, 'batch category dialog')
  await page.screenshot('09-main-batch-category-dialog')

  await page.loadMain()
  await ev("window.__shot.openCardMenu('雪中悍刀行')")
  await page.waitFor("!!document.querySelector('.card-menu')", 4000, 'card menu online')
  await page.screenshot('10-main-book-menu-online')

  await page.loadMain()
  await ev("window.__shot.openCardMenu('accept-sample')")
  await page.waitFor("!!document.querySelector('.card-menu')", 4000, 'card menu local')
  await sleep(150)
  await page.screenshot('11-main-book-menu-local')

  await page.loadMain()
  await ev("window.__shot.click('[aria-label=\"更多设置\"]')")
  await page.waitFor("!!document.querySelector('.more-menu')", 4000, 'more menu for help')
  await ev("window.__shot.clickText('帮助与反馈')")
  await page.waitFor("!!document.querySelector('.help-dialog')", 4000, 'help dialog')
  await page.screenshot('12-main-help-dialog')

  await page.loadMain('empty')
  await page.waitFor("!!document.querySelector('#root')", 2000, 'empty root')
  await sleep(200)
  await page.screenshot('13-main-empty-shelf')

  // ---------- 在线搜书 ----------
  await page.loadMain()
  await ev("window.__shot.click('[aria-label=\"在线搜书\"]')")
  await page.waitFor("!!document.querySelector('[role=dialog][aria-label=\"在线搜书\"]')", 4000, 'online search dialog')
  await page.screenshot('20-online-search')

  await ev("window.__shot.setVal('input[aria-label=\"搜索在线书源\"]', '斗破苍穹')")
  await ev("document.querySelector('.search-btn').click()")
  await page.waitFor("!!document.querySelector('.resultlist .result')", 5000, 'online search results')
  await sleep(100)
  await page.screenshot('21-online-search-results')

  await ev("window.__shot.clickDialogText('筛选书源')")
  await page.waitFor("!!document.querySelector('.filter-pop')", 3000, 'source filter pop')
  await page.screenshot('22-online-search-source-filter')

  // ---------- 书源管理 ----------
  await page.loadMain()
  await ev("window.__shot.click('[aria-label=\"更多设置\"]')")
  await page.waitFor("!!document.querySelector('.more-menu')", 4000)
  await ev("window.__shot.clickText('书源管理')")
  await page.waitFor("!!document.querySelector('[role=dialog][aria-label=\"书源管理\"]')", 4000, 'source manager')
  await sleep(120)
  await page.screenshot('23-source-manager')

  await ev("window.__shot.clickDialogText('添加书源')")
  await page.waitFor("!!document.querySelector('#sm-add-text')", 3000, 'source add textarea')
  await page.screenshot('24-source-manager-add')

  // ---------- 阅读设置（4 个 tab） ----------
  await page.loadMain()
  await ev("window.__shot.click('[aria-label=\"更多设置\"]')")
  await page.waitFor("!!document.querySelector('.more-menu')", 4000)
  await ev("window.__shot.clickText('阅读设置')")
  await page.waitFor("!!document.querySelector('[role=dialog][aria-label=\"阅读设置\"]')", 4000, 'reader settings')
  await page.screenshot('25-reader-settings-appearance')

  await ev("window.__shot.clickDialogText('翻页')")
  await sleep(200)
  await page.screenshot('26-reader-settings-paging')

  await ev("window.__shot.clickDialogText('窗口与隐藏')")
  await sleep(200)
  await page.screenshot('27-reader-settings-window')

  await ev("window.__shot.clickDialogText('其他')")
  await sleep(200)
  await page.screenshot('28-reader-settings-other')

  // ---------- 阅读统计 ----------
  await page.loadMain()
  await ev("window.__shot.click('[aria-label=\"更多设置\"]')")
  await page.waitFor("!!document.querySelector('.more-menu')", 4000)
  await ev("window.__shot.clickText('阅读统计')")
  await page.waitFor("!!document.querySelector('[role=dialog][aria-label=\"阅读统计\"]')", 4000, 'stats dialog')
  await sleep(200)
  await page.screenshot('29-stats-7d')

  await ev("window.__shot.clickDialogText('近 30 天')")
  await sleep(200)
  await page.screenshot('30-stats-30d')

  // ---------- 数据备份 / Legado / 跨书搜索 / 摸鱼 ----------
  await page.loadMain()
  await ev("window.__shot.click('[aria-label=\"更多设置\"]')")
  await page.waitFor("!!document.querySelector('.more-menu')", 4000)
  await ev("window.__shot.clickText('数据备份与恢复')")
  await page.waitFor("!!document.querySelector('[role=dialog][aria-label=\"数据备份 / 导出\"]')", 4000, 'backup dialog')
  await sleep(200)
  await page.screenshot('31-backup')

  await page.loadMain()
  await ev("window.__shot.click('[aria-label=\"更多设置\"]')")
  await page.waitFor("!!document.querySelector('.more-menu')", 4000)
  await ev("window.__shot.clickText('Legado 同步')")
  await page.waitFor("!!document.querySelector('[role=dialog][aria-label=\"Legado 同步\"]')", 4000, 'legado dialog')
  await sleep(200)
  await page.screenshot('32-legado')

  await page.loadMain()
  await ev("window.__shot.click('[aria-label=\"更多设置\"]')")
  await page.waitFor("!!document.querySelector('.more-menu')", 4000)
  await ev("window.__shot.clickText('跨书全文搜索')")
  await page.waitFor("!!document.querySelector('[role=dialog][aria-label=\"跨书全文搜索\"]')", 4000, 'global search')
  await sleep(200)
  await page.screenshot('33-global-search')

  await ev("window.__shot.setVal('input[aria-label=\"跨书全文搜索关键词\"]', '林舟')")
  await ev("(function(){var d=document.querySelector('[role=dialog][aria-label=\"跨书全文搜索\"]');var b=Array.prototype.slice.call(d.querySelectorAll('button')).find(function(x){return (x.textContent||'').trim()==='搜索'});b.click();return 'ok'})()")
  await page.waitFor("!!document.querySelector('.hits .hit')", 5000, 'global search hits')
  await sleep(200)
  await page.screenshot('34-global-search-results')

  await page.loadMain()
  await ev("window.__shot.click('[aria-label=\"更多设置\"]')")
  await page.waitFor("!!document.querySelector('.more-menu')", 4000)
  await ev("window.__shot.clickText('摸鱼增强')")
  await page.waitFor("!!document.querySelector('[role=dialog][aria-label=\"摸鱼增强\"]')", 4000, 'mask dialog')
  await sleep(200)
  await page.screenshot('35-mask')

  // ---------- 章节列表 / 内容搜索 ----------
  await page.loadMain()
  await ev("window.__shot.openCardMenu('accept-sample')")
  await page.waitFor("!!document.querySelector('.card-menu')", 4000)
  await ev("window.__shot.clickText('章节列表')")
  await page.waitFor("!!document.querySelector('.dialog[aria-label^=\"章节列表\"]')", 4000, 'chapter dialog')
  await page.waitFor("document.querySelectorAll('.ch-item').length > 0", 4000, 'chapter items')
  await sleep(150)
  await page.screenshot('36-chapter-list')

  await ev("window.__shot.setVal('input[aria-label=\"搜索关键词\"]', '林舟')")
  await ev("window.__shot.clickDialogText('搜索')")
  await page.waitFor("!!document.querySelector('.hit-list .hit')", 4000, 'content search hits')
  await sleep(150)
  await page.screenshot('37-chapter-content-search')

  // ---------- 换源 ----------
  await page.loadMain()
  await ev("window.__shot.openCardMenu('雪中悍刀行')")
  await page.waitFor("!!document.querySelector('.card-menu')", 4000)
  await ev("window.__shot.clickText('换源')")
  await page.waitFor("!!document.querySelector('.dialog[aria-label^=\"换源\"]')", 4000, 'source switch dialog')
  await page.waitFor("document.querySelectorAll('.candidate').length > 0", 5000, 'source switch candidates')
  await sleep(150)
  await page.screenshot('38-source-switch')

  // 换源候选当前书源高亮已在 38 中；下面补一张「书源管理」搜索结果场景不需要 —— 结束主窗口部分

  // ---------- 补充状态：Legado 获取书架成功 / 备份恢复确认 / 统计空状态 / 在线搜书无结果 ----------
  await page.loadMain()
  await ev("window.__shot.click('[aria-label=\"更多设置\"]')")
  await page.waitFor("!!document.querySelector('.more-menu')", 4000)
  await ev("window.__shot.clickText('Legado 同步')")
  await page.waitFor("!!document.querySelector('[role=dialog][aria-label=\"Legado 同步\"]')", 4000)
  await ev("window.__shot.setVal('#legado-url', 'http://127.0.0.1:8080/')")
  await ev("window.__shot.clickDialogText('保存并获取书架')")
  await page.waitFor("document.querySelectorAll('.book-row').length > 0", 4000, 'legado bookshelf')
  await sleep(150)
  await page.screenshot('39-legado-bookshelf')

  await page.loadMain()
  await ev("window.__shot.click('[aria-label=\"更多设置\"]')")
  await page.waitFor("!!document.querySelector('.more-menu')", 4000)
  await ev("window.__shot.clickText('数据备份与恢复')")
  await page.waitFor("!!document.querySelector('[role=dialog][aria-label=\"数据备份 / 导出\"]')", 4000)
  await ev(`(function(){
    var bk = { app: 'moyu-reader-v2', version: 1, exportedAt: new Date().toISOString(), meta: { docCount: 1, attachmentCount: 0 },
      docs: [{ _id: 'reader/book/demo-backup', value: { id: 'demo-backup', type: '在线', name: '备份里的书', path: 'https://example.com/demo-backup', progress: 0, chapterCount: 10 } }] };
    var f = new File([JSON.stringify(bk)], 'moyu-reader-backup-demo.json', { type: 'application/json' });
    var input = document.querySelector('input[type=file]');
    var dt = new DataTransfer(); dt.items.add(f); input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return 'ok';
  })()`)
  await page.waitFor("!!document.querySelector('[role=alertdialog][aria-label=\"确认从备份恢复\"]')", 4000, 'backup confirm')
  await sleep(150)
  await page.screenshot('40-backup-restore-confirm')

  await page.loadMain()
  await ev("window.utools.dbStorage.setItem('ui/reading-stats', { days: {}, streak: 0, bookNames: {} })")
  await ev("window.__shot.click('[aria-label=\"更多设置\"]')")
  await page.waitFor("!!document.querySelector('.more-menu')", 4000)
  await ev("window.__shot.clickText('阅读统计')")
  await page.waitFor("!!document.querySelector('[role=dialog][aria-label=\"阅读统计\"]')", 4000)
  await page.waitFor("!!document.querySelector('.empty-state')", 3000, 'stats empty state')
  await sleep(150)
  await page.screenshot('41-stats-empty')

  await page.loadMain()
  await ev("window.__shot.click('[aria-label=\"在线搜书\"]')")
  await page.waitFor("!!document.querySelector('[role=dialog][aria-label=\"在线搜书\"]')", 4000)
  await ev("window.__shot.setVal('input[aria-label=\"搜索在线书源\"]', '不存在的书')")
  await ev("document.querySelector('.search-btn').click()")
  await page.waitFor("document.body.innerText.indexOf('这个关键词没有结果') >= 0", 5000, 'online search empty')
  await sleep(150)
  await page.screenshot('42-online-search-empty')

  // ---------- 新增（2026-12-21 评审 P0/P1 修复后）：忽略文件名单设置 / 1005 章章节列表 ----------
  await page.loadMain()
  await ev("window.__shot.click('[aria-label=\"更多设置\"]')")
  await page.waitFor("!!document.querySelector('.more-menu')", 4000, 'more menu for ignore')
  await ev("window.__shot.clickText('忽略文件名单')")
  await page.waitFor("!!document.querySelector('[role=dialog][aria-label=\"忽略文件名单\"]')", 4000, 'ignore dialog')
  await sleep(150)
  await page.screenshot('43-ignore-files-dialog')

  // ---------- AI roadmap Step 1–4（2026-12-22 新增） ----------
  // Step 1: 关注更新 —— 书卡徽标 / 启动行内提示 / 「有更新」筛选 / 书卡菜单。
  await page.loadMain()
  await page.waitFor("!!document.querySelector('.update-notice')", 4000, 'update notice')
  await page.waitFor("document.querySelectorAll('.update-badge').length === 4", 4000, 'update badges')
  await page.screenshot('14-main-update-notice')

  await page.loadMain()
  await ev("document.querySelector('.upd-filter').click()")
  await page.waitFor("document.querySelectorAll('.book-card').length === 4", 4000, 'update filter cards')
  await page.screenshot('15-main-update-filter')

  await page.loadMain()
  await ev("window.__shot.openCardMenu('雪中悍刀行')")
  await page.waitFor("!!document.querySelector('.card-menu')", 4000, 'card menu update')
  await page.screenshot('16-main-book-menu-update')

  await page.loadMain()
  await ev("window.__shot.openCardMenu('剑来')")
  await page.waitFor("!!document.querySelector('.card-menu')", 4000, 'card menu follow')
  await sleep(150)
  await page.screenshot('17-main-book-menu-follow')

  await page.loadMain()
  await ev("window.__shot.click('[aria-label=\"列表视图\"]')")
  await page.waitFor("!!document.querySelector('.grid.is-list')", 4000, 'update list view')
  await page.screenshot('18-main-update-list-view')

  // Step 2: 每日推荐（utools.ai mock 返回预置 ranking JSON → 3 张带匹配分/理由/来源 chip 的卡）。
  await page.loadMain()
  await ev("document.querySelector('.head-daily').click()")
  await page.waitFor("!!document.querySelector('[role=dialog][aria-label=\"每日推荐\"]')", 4000, 'daily dialog')
  await page.screenshot('44-daily-recommend-loading')
  await page.waitFor("document.querySelectorAll('.rec-card').length === 3", 9000, 'daily recommend 3 cards')
  await sleep(150)
  await page.screenshot('45-daily-recommend')

  // Step 3: 阅读设置第 5 个 tab「AI 功能」。
  await page.loadMain()
  await ev("window.__shot.click('[aria-label=\"更多设置\"]')")
  await page.waitFor("!!document.querySelector('.more-menu')", 4000, 'more menu for ai settings')
  await ev("window.__shot.clickText('阅读设置')")
  await page.waitFor("!!document.querySelector('[role=dialog][aria-label=\"阅读设置\"]')", 4000, 'reader settings ai')
  await ev("window.__shot.clickDialogText('AI 功能')")
  await sleep(200)
  await page.screenshot('46-reader-settings-ai')

  // Step 4: 新章速览（点有更新书卡的「更新 +3 章」徽标 → 加载态 → 3 条要点）。
  await page.loadMain()
  await ev("window.__shot.clickAria('新章速览：《雪中悍刀行》')")
  await page.waitFor("!!document.querySelector('[role=dialog][aria-label=\"新章速览\"]')", 4000, 'new chapter brief dialog')
  await page.screenshot('47-new-chapter-brief-loading')
  await page.waitFor("document.querySelectorAll('.brief-list li').length === 3", 9000, 'new chapter brief bullets')
  await sleep(150)
  await page.screenshot('48-new-chapter-brief')

  // 同一更新再打开 → 命中 ui/ai-update-cache，显示「已生成过」提示（不再调用 AI）。
  await ev("window.__shot.clickDialogText('关闭')")
  await sleep(100)
  await ev("window.__shot.clickText('新章速览')")
  await page.waitFor("!!document.querySelector('.cached-tip')", 4000, 'new chapter brief cached')
  await sleep(100)
  await page.screenshot('49-new-chapter-brief-cached')

  // ---------- 阅读器 ----------
  const readerCfg = {
    id: 1, name: '默认配置', bgColor: 'rgb(247, 244, 236)', fontColor: 'rgb(38, 36, 32)', opacity: 1,
    fontSize: 18, fontFamily: 'default', pageType: 1, numOfPage: 200, winWidth: 800, winHeight: 340,
    x: 100, y: 100, autoPage: 0, prev: 'ArrowLeft', prev1: '', prev2: '', next: 'ArrowRight', next1: '', next2: '',
    prevChapter: 'PageUp', nextChapter: 'PageDown', isMove: false, intoDelay: 0, mouseType: 1, spacing: 0, spacingY: 1.6,
    wheelType: 1, wheelDelay: 600, keepFormat: false, hideType: 0, smallIcon: 'logo1.png', showPercent: true,
    showReadAlert: true, cachePath: '', jfChange: 0, holdKeepPage: false, simpleCover: false, listMode: false,
    customDrag: false, searchRecommend: true, chapterRegex: '', ttsRate: 1,
  }
  const sampleText = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8')).sampleText
  const sampleChapter2 = sampleText.slice(sampleText.indexOf('第二章'))

  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 340, deviceScaleFactor: 1, mobile: false })
  await page.loadReader()
  await ev(`window.__readerCb(${JSON.stringify({ kind: 'init', config: readerCfg, bookType: 'txt' })})`)
  await ev(`window.__readerCb(${JSON.stringify({ kind: 'content', text: sampleText, percent: 33, dir: 'next', chapterTitle: '第一章 初入墨玉', chapterIndex: 0, chapterCount: 3 })})`)
  await sleep(300)
  await page.screenshot('50-reader-local')

  // 右键菜单（TTS 朗读入口）：mouseType=1 时右键被用作翻页，改成 mouseType=0 后再右键
  await ev(`window.__readerCb(${JSON.stringify({ kind: 'init', config: { ...readerCfg, mouseType: 0 }, bookType: 'txt' })})`)
  await sleep(100)
  await ev("document.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 150 }))")
  await sleep(200)
  await page.screenshot('51-reader-tts-menu')

  await ev("document.body.click()")
  // 阅读器提示条（翻页 / 自动翻页提示）
  await ev(`window.__readerCb(${JSON.stringify({ kind: 'tip', text: '自动翻页已恢复', ms: 60000 })})`)
  await sleep(400)
  await page.screenshot('52-reader-tip')

  // 在线阅读器
  await page.loadReader()
  await ev(`window.__readerCb(${JSON.stringify({ kind: 'init', config: { ...readerCfg, bgColor: 'rgb(250, 248, 242)' }, bookType: '在线' })})`)
  await ev(`window.__readerCb(${JSON.stringify({ kind: 'content', text: sampleChapter2, percent: 47, dir: 'next', chapterTitle: '第二章 书页里的风声', chapterIndex: 1, chapterCount: 3 })})`)
  await sleep(300)
  await page.screenshot('53-reader-online')

  // ---------- 阅读器 AI（Step 3）：右键菜单 AI 入口 / 划词「AI 解释」按钮 / 结果面板 ----------
  await page.loadReader()
  await ev(`window.__readerCb(${JSON.stringify({ kind: 'init', config: { ...readerCfg, mouseType: 0 }, bookType: 'txt' })})`)
  await ev(`window.__readerCb(${JSON.stringify({ kind: 'content', text: sampleText, percent: 33, dir: 'next', chapterTitle: '第一章 初入墨玉', chapterIndex: 0, chapterCount: 3 })})`)
  await sleep(200)
  await ev("document.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 150 }))")
  await sleep(200)
  await page.screenshot('54-reader-ai-menu')

  // 选中正文「旧书箱」→ mouseup 浮出「AI 解释」小按钮
  await ev("document.body.click()")
  const selInfo = await ev(`(function(){
    var el = document.querySelector('#bookContent');
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    var n;
    while ((n = walker.nextNode())) {
      var i = (n.nodeValue || '').indexOf('旧书箱');
      if (i >= 0) {
        var r = document.createRange();
        r.setStart(n, i); r.setEnd(n, i + 3);
        var s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
        var b = r.getBoundingClientRect();
        return 'OK ' + Math.round(b.left) + ',' + Math.round(b.top) + ',' + Math.round(b.width) + ',' + Math.round(b.height);
      }
    }
    return 'MISSING';
  })()`)
  console.log('  selection:', selInfo)
  await ev("document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }))")
  await page.waitFor("!document.querySelector('#aiExplainBtn').hidden", 2000, 'ai explain button')
  await sleep(100)
  await page.screenshot('55-reader-ai-explain-button')

  // 点「AI 解释」→ 发 aiRequest、面板进入「正在思考…」→ 回 aiResult（模拟主窗口 AI 回包）
  await ev("document.querySelector('#aiExplainBtn').click()")
  await sleep(120)
  const explainReq = await ev("(window.__readerSent || []).filter(function(m){return m.kind === 'aiRequest'}).pop() || null")
  console.log('  aiRequest:', explainReq && explainReq.action)
  const explainText = '「旧书箱」指林舟随身带的旧木箱，装着他的全部家当和几本旧书，暗示他出身清贫、独自闯荡。'
  await ev("window.__readerCb(" + JSON.stringify({ kind: 'aiResult', id: explainReq.id, ok: true, text: explainText }) + ")")
  await sleep(120)
  await page.screenshot('56-reader-ai-explain-panel')

  // 「本章速览」结果面板：关面板 → 右键 → 点菜单项 → 回 aiResult
  await ev("document.querySelector('#aiPanelClose').click()")
  await ev("document.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 150 }))")
  await sleep(120)
  await ev("document.querySelector('#aiChapterMenuItem').click()")
  await sleep(120)
  const summaryReq = await ev("(window.__readerSent || []).filter(function(m){return m.kind === 'aiRequest'}).pop() || null")
  console.log('  aiRequest:', summaryReq && summaryReq.action)
  const summaryText = '· 林舟背着旧书箱走进墨玉城，在街口茶摊吃了碗素面。\n· 他凭介绍信进了墨玉书院，书阁里旧卷翻动如低语。\n· 夜里抄书时，他发现页脚小字写着自己的名字。'
  await ev("window.__readerCb(" + JSON.stringify({ kind: 'aiResult', id: summaryReq.id, ok: true, text: summaryText }) + ")")
  await sleep(120)
  await page.screenshot('57-reader-ai-chapter-summary')

  // 「前情提要」结果面板
  await ev("document.querySelector('#aiPanelClose').click()")
  await ev("document.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 150 }))")
  await sleep(120)
  await ev("document.querySelector('#aiRecapMenuItem').click()")
  await sleep(120)
  const recapReq = await ev("(window.__readerSent || []).filter(function(m){return m.kind === 'aiRequest'}).pop() || null")
  console.log('  aiRequest:', recapReq && recapReq.action)
  const recapText = '此前林舟初入墨玉城，凭介绍信进入墨玉书院书阁，夜里抄书时发现页脚写着自己的名字。'
  await ev("window.__readerCb(" + JSON.stringify({ kind: 'aiResult', id: recapReq.id, ok: true, text: recapText }) + ")")
  await sleep(120)
  await page.screenshot('58-reader-ai-recap')

  // 恢复主窗口视口（如果以后还要追加主窗口场景）
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: 1, mobile: false })
}

/* ------------------------------------------------------------------ *
 * main
 * ------------------------------------------------------------------ */
async function main() {
  if (!fs.existsSync(path.join(ROOT, 'dist', 'app.js'))) throw new Error('dist 未构建：先运行 node scripts/build.mjs')
  fs.mkdirSync(OUT_DIR, { recursive: true })
  for (const f of fs.readdirSync(OUT_DIR)) if (f.endsWith('.png')) fs.unlinkSync(path.join(OUT_DIR, f))

  const fixture = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8'))
  if (!fixture.sampleText) throw new Error('scripts/ui-shot-fixture.json 缺少 sampleText（请用构建脚本重新导出）')

  const edgePath = findEdge()
  const port = Number(argValue('--port', '0')) || (await freePort())
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moyu-ui-shots-'))
  console.log(`Edge: ${edgePath}`)
  console.log(`CDP port: ${port}, profile: ${profileDir}`)

  const edge = spawn(
    edgePath,
    [
      '--headless=new',
      '--disable-gpu',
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
    ],
    { stdio: 'ignore', windowsHide: true },
  )

  let cdp
  try {
    let target = null
    for (let i = 0; i < 100 && !target; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/list`)
        const list = await res.json()
        target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      } catch {}
      if (!target) await sleep(200)
    }
    if (!target) throw new Error('Edge CDP 没有可用 page target')

    cdp = new CDP(target.webSocketDebuggerUrl)
    await cdp.connect()
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: VIEWPORT.width,
      height: VIEWPORT.height,
      deviceScaleFactor: 1,
      mobile: false,
    })

    // 注入必须在任何页面脚本之前：Page.addScriptToEvaluateOnNewDocument
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: buildMainSeed(fixture) })
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: buildReaderSeed() })

    const page = makePage(cdp)
    await runScenarios(page, cdp)

    const files = fs.readdirSync(OUT_DIR).filter((f) => f.endsWith('.png')).sort()
    console.log(`\n完成：${files.length} 张 PNG → ${OUT_DIR}`)
  } finally {
    try {
      cdp?.close()
    } catch {}
    try {
      edge.kill()
    } catch {}
    await new Promise((resolve) => {
      let done = false
      edge.once('exit', () => {
        done = true
        resolve()
      })
      setTimeout(() => {
        if (!done) resolve()
      }, 3000)
    })
    for (let i = 0; i < 5; i++) {
      try {
        fs.rmSync(profileDir, { recursive: true, force: true })
        break
      } catch {
        await sleep(400)
      }
    }
  }
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
