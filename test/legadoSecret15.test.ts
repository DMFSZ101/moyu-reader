import { beforeEach, describe, expect, it } from 'vitest'
import {
  LEGADO_CONFIG_KEY,
  clearLegadoAccessToken,
  getLegadoConfig,
  getLegadoConfigDetailed,
  legadoEncryptionSupported,
  migrateLegadoSecret,
  saveLegadoConfig,
} from '../src/main/legadoSync'

const store = new Map<string, any>()
const MAGIC = 'ENC:'
const XOR = 0x5a
let utools: any

function encrypt(s: string): Uint8Array {
  const bytes = Buffer.from(s, 'utf8').map((b) => b ^ XOR)
  return Uint8Array.from(Buffer.from(MAGIC + Buffer.from(bytes).toString('base64'), 'utf8'))
}
function decrypt(data: Uint8Array): Uint8Array {
  const raw = Buffer.from(data).toString('utf8')
  if (!raw.startsWith(MAGIC)) throw new Error('cannot decrypt on this device')
  const bytes = Buffer.from(raw.slice(MAGIC.length), 'base64')
  return Uint8Array.from(bytes.map((b) => b ^ XOR))
}

function installCrypto(on = true): void {
  utools = {
    dbStorage: {
      getItem: (k: string) => store.get(k),
      setItem: (k: string, v: any) => void store.set(k, JSON.parse(JSON.stringify(v))),
      removeItem: (k: string) => void store.delete(k),
    },
    ...(on
      ? {
          localEncrypt: (s: string) => encrypt(String(s)),
          localDecrypt: (d: Uint8Array) => decrypt(d),
        }
      : {}),
  }
  ;(globalThis as any).window = { utools }
}

beforeEach(() => {
  store.clear()
  installCrypto(true)
})

describe('legado secret: localEncrypt storage', () => {
  it('saves accessToken encrypted (no plaintext in settings/legado) and reads it back decrypted', () => {
    expect(legadoEncryptionSupported()).toBe(true)
    const saved = saveLegadoConfig({ type: 2, url: 'http://h:1', accessToken: 'secret-token', open: true })
    expect(saved.accessToken).toBe('secret-token')
    expect(saved.url).toBe('http://h:1/')
    const raw = store.get(LEGADO_CONFIG_KEY)
    expect(raw.accessToken).toBeUndefined()
    expect(typeof raw.accessTokenEnc).toBe('string')
    expect(JSON.stringify(raw)).not.toContain('secret-token')
    expect(raw).toMatchObject({ open: true, type: 2, url: 'http://h:1/' })

    expect(getLegadoConfig()).toMatchObject({ accessToken: 'secret-token', url: 'http://h:1/' })
    const detailed = getLegadoConfigDetailed()
    expect(detailed).toMatchObject({ encrypted: true, decryptFailed: false, encryptionSupported: true })
  })

  it('migrates legacy plaintext only after encrypt+verify; idempotent and leaves no plaintext', () => {
    store.set(LEGADO_CONFIG_KEY, { open: true, showIcon: true, type: 2, accessToken: 'legacy-tok', url: 'http://h/' })
    const r = migrateLegadoSecret()
    expect(r.status).toBe('migrated')
    const raw = store.get(LEGADO_CONFIG_KEY)
    expect(raw.accessToken).toBeUndefined()
    expect(JSON.stringify(raw)).not.toContain('legacy-tok')
    expect(getLegadoConfig().accessToken).toBe('legacy-tok')
    expect(migrateLegadoSecret().status).toBe('none')
    expect(getLegadoConfig().accessToken).toBe('legacy-tok')
  })

  it('keeps legacy plaintext when migration encryption/verification fails', () => {
    store.set(LEGADO_CONFIG_KEY, { open: true, type: 2, accessToken: 'legacy-tok', url: 'http://h/' })
    utools.localEncrypt = () => encrypt('something-else')
    expect(migrateLegadoSecret().status).toBe('failed')
    expect(store.get(LEGADO_CONFIG_KEY)).toMatchObject({ accessToken: 'legacy-tok', url: 'http://h/' })
    expect(store.get(LEGADO_CONFIG_KEY).accessTokenEnc).toBeUndefined()
  })

  it('unsupported crypto keeps old plaintext read/write behavior and reports unsupported', () => {
    installCrypto(false)
    expect(legadoEncryptionSupported()).toBe(false)
    store.set(LEGADO_CONFIG_KEY, { open: true, type: 2, accessToken: 'plain', url: 'http://h/' })
    expect(migrateLegadoSecret().status).toBe('unsupported')
    expect(getLegadoConfig().accessToken).toBe('plain')
    expect(getLegadoConfigDetailed()).toMatchObject({ encrypted: false, decryptFailed: false, encryptionSupported: false })
    const saved = saveLegadoConfig({ accessToken: 'new-plain', url: 'http://h2' })
    expect(saved.accessToken).toBe('new-plain')
    expect(store.get(LEGADO_CONFIG_KEY)).toMatchObject({ accessToken: 'new-plain', url: 'http://h2/' })
  })

  it('decrypt failure on another device reports empty token, preserves ciphertext when saving other fields', () => {
    const bad = Buffer.from('not-encrypted-by-this-device', 'utf8').toString('base64')
    store.set(LEGADO_CONFIG_KEY, { open: true, type: 2, accessTokenEnc: bad, url: 'http://h/' })
    const detailed = getLegadoConfigDetailed()
    expect(detailed).toMatchObject({ encrypted: true, decryptFailed: true, encryptionSupported: true })
    expect(detailed.config.accessToken).toBe('')
    const saved = saveLegadoConfig({ url: 'http://new-host/' })
    expect(saved.accessToken).toBe('')
    const raw = store.get(LEGADO_CONFIG_KEY)
    expect(raw.accessTokenEnc).toBe(bad)
    expect(raw.accessToken).toBeUndefined()
    expect(raw.url).toBe('http://new-host/')
    // 输入新令牌才替换密文
    saveLegadoConfig({ accessToken: 'new-token' })
    expect(getLegadoConfig().accessToken).toBe('new-token')
    expect(store.get(LEGADO_CONFIG_KEY).accessTokenEnc).not.toBe(bad)
  })

  it('encryption failure throws and writes nothing (no silent plaintext downgrade)', () => {
    store.set(LEGADO_CONFIG_KEY, { open: true, type: 2, accessTokenEnc: encrypt('old').toString(), url: 'http://h/' })
    const before = JSON.stringify(store.get(LEGADO_CONFIG_KEY))
    utools.localEncrypt = () => {
      throw new Error('no key')
    }
    expect(() => saveLegadoConfig({ accessToken: 'new-tok' })).toThrow(/本地加密/)
    expect(JSON.stringify(store.get(LEGADO_CONFIG_KEY))).toBe(before)
    expect(JSON.stringify(store.get(LEGADO_CONFIG_KEY))).not.toContain('new-tok')
  })

  it('clearLegadoAccessToken removes encrypted token and retains URL/options', () => {
    saveLegadoConfig({ type: 2, url: 'http://h/', accessToken: 'tok', open: true, showIcon: false })
    const out = clearLegadoAccessToken()
    expect(out.accessToken).toBe('')
    const raw = store.get(LEGADO_CONFIG_KEY)
    expect(raw.accessTokenEnc).toBeUndefined()
    expect(raw.accessToken).toBeUndefined()
    expect(raw).toMatchObject({ open: true, showIcon: false, type: 2, url: 'http://h/' })
    expect(getLegadoConfig().accessToken).toBe('')
  })

  it('saveLegadoConfig clearToken option clears token explicitly', () => {
    saveLegadoConfig({ type: 2, url: 'http://h/', accessToken: 'tok' })
    const out = saveLegadoConfig({ url: 'http://h2/' }, { clearToken: true })
    expect(out.accessToken).toBe('')
    expect(store.get(LEGADO_CONFIG_KEY).accessTokenEnc).toBeUndefined()
  })
})
