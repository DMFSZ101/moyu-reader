import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'

const readerApp = readFileSync(new URL('../src/reader/ReaderApp.vue', import.meta.url), 'utf8')
const appVue = readFileSync(new URL('../src/main/App.vue', import.meta.url), 'utf8')

function fnBody(src: string, name: string): string {
  const start = src.indexOf(`function ${name}(`)
  if (start < 0) return ''
  const end = src.indexOf('\n}', start)
  return src.slice(start, end)
}

describe('IPC message JSON-clone guards', () => {
  it('ReaderApp send() JSON round-trips the message before bookServices.sendMsg', () => {
    const body = fnBody(readerApp, 'send')
    expect(body).toContain('JSON.parse(JSON.stringify(msg))')
    expect(body).toContain('window.bookServices?.sendMsg(')
  })

  it('App.vue unhandledrejection banner includes the reason stack (first 3 lines)', () => {
    const body = fnBody(appVue, 'onUnhandledRejection')
    expect(body).toContain('stackBrief(reason)')
    const helper = fnBody(appVue, 'stackBrief')
    expect(helper).toContain('.stack')
    expect(helper).toContain('slice(0, 3)')
  })
})
