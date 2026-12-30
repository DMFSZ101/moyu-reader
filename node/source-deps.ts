// 依赖门面：只做 re-export，不再把 cheerio / iconv-lite / jschardet / adm-zip / js-mobi 打进 bundle。
// 发行包 dist/node_modules 里提交完整依赖（uTools 审核要求：用了 node_modules 就整包提交），
// 运行时由 Node 的 require 缓存共享同一份模块实例 —— 既不重复打包，也不需要 ESM code splitting。
import * as cheerio from 'cheerio'
import iconv from 'iconv-lite'
import jschardet from 'jschardet'
import AdmZip from 'adm-zip'
import mobiModule from 'js-mobi/dist/Mobi'

export { cheerio, iconv, jschardet, AdmZip, mobiModule }
