// 墨玉 · 在线书源：API 源规则引擎（key$$ / index$$ / <js> / filterContent）
// 语义来源：moyu-reader-re/analysis/report-online.md §1.4 与 preload.js:2846-2907（getResultByRule）、
// preload.js:2823-2844（getUrlDealJs）、preload.js:2142-2157（filterContent）。
// 纯函数、无网络。
import { runSandboxExpression } from './exprSandbox'

/**
 * 根据规则从结果集中取对象/数组（原版 getResultByRule 的等价实现）。
 *
 * 规则由 `.` 连接的多段组成，每段可以是：
 * - `key$$name`：取对象属性 name（原版写法；`key$$data.key$$list` 逐层下钻）
 * - `index$$N`：取数组下标 N
 * - `index$$*`：把后面一段规则对数组每个元素分别求值并 flatten（`index$$*` 单独作规则时原样返回 obj）
 * - 普通段 `name`：dotted path 扩展（原版只认 key$$ 写法；这里两种都支持）
 *
 * 找不到时返回 null（原版返回 ""，「找不到返 null」）。
 */
export function getResultByRule(obj: any, rule: any): any {
  if (obj === null || obj === undefined || !rule) return null
  const ruleStr = String(rule)
  if (ruleStr === 'index$$*') return obj
  const arr = ruleStr.split('.')
  if (!arr || arr.length <= 0) return null

  try {
    let result: any = obj
    for (let i = 0; i < arr.length; i++) {
      const one = arr[i]
      if (!one) continue
      const brr = one.split('$$')
      if (brr.length === 2) {
        const op = brr[0]
        const arg = brr[1]
        if (op === 'key') {
          if (result === null || result === undefined) return null
          result = result[arg]
        } else if (op === 'index') {
          if (arg === '*' && i === arr.length - 1) return result
          if (arg === '*' && i < arr.length - 1) {
            if (result === null || result === undefined || typeof result.length !== 'number') return null
            const list: any[] = []
            const newRule = arr.slice(i + 1).join('.')
            for (let j = 0; j < result.length; j++) {
              const xyz = getResultByRule(result[j], newRule)
              if (Array.isArray(xyz)) list.push(...xyz)
              else list.push(xyz)
            }
            return list
          }
          const index = parseInt(arg, 10)
          if (result === null || result === undefined) return null
          result = result[index]
        }
        if (result === null || result === undefined) return null
      } else {
        // dotted path 扩展：普通段按属性名直接下钻
        if (result === null || result === undefined) return null
        result = result[one]
        if (result === null || result === undefined) return null
      }
    }
    return result
  } catch {
    return null
  }
}

/**
 * 处理 url 里配置的 `<js>…<js>` 表达式（原版 getUrlDealJs：用 eval 求值，书源须可信）。
 * 正则同原版：/<js>.+<js>/g（结束标记也是 <js>）。表达式抛错时按原版行为把该段替换成空串。
 */
export function getUrlDealJs(url: string): string {
  if (!url) return ''
  const reg = /<js>.+<js>/g
  const matches = url.match(reg)
  if (matches && matches.length > 0) {
    matches.forEach((o) => {
      const expression = o.replaceAll('<js>', '')
      if (expression) {
        let result: any = ''
        try {
          result = runSandboxExpression(expression, { url })
        } catch {
          // 原版 console.error 后 result 仍为 ''
        }
        url = url.replace(o, String(result ?? ''))
      }
    })
    return url
  }
  return url
}

/**
 * 条目级净化：filter 是 base64(`regex%&&%replacement`) 的数组（原版 filterContent）。
 * 非法正则跳过该条，不抛错。
 */
export function filterContent(content: unknown, filter: unknown): string {
  let text = content === null || content === undefined ? '' : typeof content === 'string' ? content : String(content)
  if (Array.isArray(filter) && filter.length > 0) {
    for (let i = 0; i < filter.length; i++) {
      const ft = Buffer.from(String(filter[i]), 'base64').toString()
      const arr = ft.split('%&&%')
      try {
        text = text.replaceAll(new RegExp(arr[0], 'g'), arr[1] || '')
      } catch {
        // 正则非法就跳过这一条
      }
    }
  }
  return text
}
