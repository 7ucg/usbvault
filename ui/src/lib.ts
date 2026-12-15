export type Kind = 'password' | 'text' | 'file'
export interface Item {
  id: string; kind: Kind; name: string; user: string; secret: string; url: string
  note: string; tags: string; totp: string; fav: boolean; size: number; stored: number; ts: number
}
export interface Info { cipher: string; kdf: string | null; items: number; orig: number; stored: number }

export async function api(method: string, url: string, body?: BodyInit) {
  const r = await fetch(url, { method, body, headers: { 'X-Usbvault': '1' } })
  if (r.status === 401) { location.reload(); throw new Error('gesperrt') }
  if (!r.ok) throw new Error(await r.text())
  return r
}
export const getJson = async <T,>(url: string): Promise<T> => (await api('GET', url)).json()

export const fmtSize = (n: number) =>
  n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`
export const ext = (n: string) => n.split('.').pop()?.toLowerCase() ?? ''
export const tagsOf = (s: string) => s.split(',').map(t => t.trim()).filter(Boolean)

// Browser-Speicher nur für Komfort-Einstellungen (nie für Geheimnisse); kann fehlen/werfen → try/catch
export const store = {
  get<T>(k: string, d: T): T { try { const v = localStorage.getItem('uv.' + k); return v === null ? d : JSON.parse(v) } catch { return d } },
  set(k: string, v: unknown) { try { localStorage.setItem('uv.' + k, JSON.stringify(v)) } catch { /* ignorieren */ } },
}

export function genPassword(len = 22, symbols = true) {
  const set = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789' + (symbols ? '!@#$%^&*-_=+?' : '')
  const max = 256 - (256 % set.length) // Rejection-Sampling, kein Modulo-Bias
  let out = ''
  while (out.length < len) {
    for (const b of crypto.getRandomValues(new Uint8Array(len * 2))) if (b < max && out.length < len) out += set[b % set.length]
  }
  return out
}

export function strength(p: string) {
  if (!p) return { score: 0, label: '—', color: 'var(--line)' }
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z\d]/].filter(r => r.test(p)).length
  const uniq = new Set(p).size
  const bits = Math.min(p.length, uniq * 2) * Math.log2(Math.max(2, classes * 14))
  const score = Math.min(1, bits / 90)
  return score < 0.4 ? { score, label: 'schwach', color: 'var(--bad)' }
    : score < 0.7 ? { score, label: 'mittel', color: 'var(--warn)' }
    : { score, label: 'stark', color: 'var(--ok)' }
}

// ---- TOTP (RFC 6238, HMAC-SHA1, 6 Stellen, 30 s) mit WebCrypto ----
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
function b32decode(s: string) {
  const bits = [...s.toUpperCase().replace(/[^A-Z2-7]/g, '')].map(c => B32.indexOf(c).toString(2).padStart(5, '0')).join('')
  const out: number[] = []
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2))
  return new Uint8Array(out)
}
export async function totpCode(input: string): Promise<string | null> {
  const m = /secret=([^&]+)/i.exec(input) // auch otpauth://-Links
  const key = b32decode(m ? m[1] : input)
  if (!key.length) return null
  const buf = new ArrayBuffer(8)
  new DataView(buf).setBigUint64(0, BigInt(Math.floor(Date.now() / 30000)))
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'])
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', k, buf))
  const o = h[19] & 15
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]
  return String(n % 1_000_000).padStart(6, '0')
}

export async function quitApp() { await fetch('/api/quit', { method: 'POST', headers: { 'X-Usbvault': '1' } }).catch(() => {}) }
