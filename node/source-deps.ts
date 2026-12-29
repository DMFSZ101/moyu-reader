// CJS 共享依赖 chunk：由 esbuild 打成 dist/source-deps.js，所有 source-bundle / local-book-api 共用
// （Node 的 require 缓存保证只解析/实例化一次——替代上次失败的 ESM code splitting）
import * as cheerio from 'cheerio'
import iconv from 'iconv-lite'
import jschardet from 'jschardet'
import AdmZip from 'adm-zip'
import mobiModule from 'js-mobi/dist/Mobi'

export { cheerio, iconv, jschardet, AdmZip, mobiModule }
