// 书源网络访问守卫（审核整改）：拒绝 localhost / 127.0.0.1 / 内网 IP / file: 等非公网地址，
// 防止书源把插件当内网探测或下载代理。
import { isIP } from 'node:net'

export function isPrivateHost(hostnameRaw: string): boolean {
  const h = String(hostnameRaw || '').toLowerCase().replace(/^\[|\]$/g, '')
  if (!h) return true
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true
  if (h === '0.0.0.0') return true
  const fam = isIP(h)
  if (fam === 4) {
    const p = h.split('.').map(Number)
    if (p[0] === 10 || p[0] === 127 || p[0] === 0) return true
    if (p[0] === 169 && p[1] === 254) return true
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true
    if (p[0] === 192 && p[1] === 168) return true
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true
    return false
  }
  if (fam === 6) {
    if (h === '::1' || h === '::') return true
    if (h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe8') || h.startsWith('fe9') || h.startsWith('fea') || h.startsWith('feb')) return true
    if (h.includes('::ffff:')) return true
    return false
  }
  return false
}

/** 只允许 http/https 的公网地址；返回规范化 URL，违规抛 Error。 */
export function assertPublicHttpUrl(input: string): URL {
  let u: URL
  try {
    u = new URL(String(input ?? ''))
  } catch {
    throw new Error('无效的 URL: ' + input)
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('不允许的协议: ' + u.protocol)
  if (isPrivateHost(u.hostname)) throw new Error('不允许访问本机/内网地址: ' + u.hostname)
  return u
}
