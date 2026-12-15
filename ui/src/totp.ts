// TOTP nach RFC 6238 mit allen otpauth-Parametern (algorithm SHA1/256/512, digits, period) und Steam Guard.
// Reine Funktionen auf Web Crypto, laufen im Browser und in Node-Tests.

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export function b32decode(s: string) {
  const bits = [...s.toUpperCase().replace(/[^A-Z2-7]/g, '')].map(c => B32.indexOf(c).toString(2).padStart(5, '0')).join('')
  const out: number[] = []
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2))
  return new Uint8Array(out)
}
export function b32encode(bytes: Uint8Array) {
  let bits = ''
  for (const b of bytes) bits += b.toString(2).padStart(8, '0')
  let out = ''
  for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]
  return out
}

export type Alg = 'SHA-1' | 'SHA-256' | 'SHA-512'
export interface Otp { secret: Uint8Array; alg: Alg; digits: number; period: number; steam: boolean; issuer: string; account: string }

const ALG: Record<string, Alg> = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA512: 'SHA-512' }

/** Liest ein Base32-Secret, einen otpauth://totp-Link oder steam://SECRET. null = nicht lesbar (z. B. hotp). */
export function parseOtp(input: string): Otp | null {
  const t = input.trim()
  if (!t) return null
  const base = { alg: 'SHA-1' as Alg, digits: 6, period: 30, steam: false, issuer: '', account: '' }
  if (/^steam:\/\//i.test(t)) {
    const secret = b32decode(t.slice(8))
    return secret.length ? { ...base, secret, digits: 5, steam: true, issuer: 'Steam' } : null
  }
  if (/^otpauth:\/\//i.test(t)) {
    let u: URL
    try { u = new URL(t) } catch { return null }
    if (u.hostname.toLowerCase() !== 'totp') return null
    const q = u.searchParams
    const secret = b32decode(q.get('secret') ?? '')
    if (!secret.length) return null
    const label = decodeURIComponent(u.pathname.replace(/^\//, ''))
    const [labelIssuer, labelAccount] = label.includes(':') ? [label.slice(0, label.indexOf(':')), label.slice(label.indexOf(':') + 1)] : ['', label]
    const issuer = q.get('issuer') ?? labelIssuer
    if (issuer.toLowerCase() === 'steam' && !q.get('digits')) return { ...base, secret, digits: 5, steam: true, issuer, account: labelAccount.trim() }
    const digits = Number(q.get('digits') ?? 6), period = Number(q.get('period') ?? 30)
    return { secret, alg: ALG[(q.get('algorithm') ?? 'SHA1').toUpperCase()] ?? 'SHA-1', digits: digits >= 6 && digits <= 8 ? digits : 6, period: period > 0 ? period : 30, steam: false, issuer, account: labelAccount.trim() }
  }
  const secret = b32decode(t)
  return secret.length ? { ...base, secret } : null
}

const STEAM = '23456789BCDFGHJKMNPQRTVWXY'

export async function totpCode(input: string, nowMs = Date.now()): Promise<{ code: string; period: number } | null> {
  const p = parseOtp(input)
  if (!p) return null
  const buf = new ArrayBuffer(8)
  new DataView(buf).setBigUint64(0, BigInt(Math.floor(nowMs / 1000 / p.period)))
  const k = await crypto.subtle.importKey('raw', p.secret as BufferSource, { name: 'HMAC', hash: p.alg }, false, ['sign'])
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', k, buf))
  const o = h[h.length - 1] & 15
  let n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]
  if (p.steam) {
    let code = ''
    for (let i = 0; i < 5; i++) { code += STEAM[n % 26]; n = Math.floor(n / 26) }
    return { code, period: p.period }
  }
  return { code: String(n % 10 ** p.digits).padStart(p.digits, '0'), period: p.period }
}

/** Baut einen otpauth://totp-Link (Label "Aussteller:Konto"). */
export function makeOtpauth(o: { issuer: string; account: string; secret: string; alg?: string; digits?: number; period?: number }) {
  const label = (o.issuer ? encodeURIComponent(o.issuer) + ':' : '') + encodeURIComponent(o.account)
  const q = new URLSearchParams({ secret: o.secret.replace(/\s/g, '').toUpperCase() })
  if (o.issuer) q.set('issuer', o.issuer)
  q.set('algorithm', (o.alg ?? 'SHA1').replace('-', '').toUpperCase())
  q.set('digits', String(o.digits ?? 6)); q.set('period', String(o.period ?? 30))
  return `otpauth://totp/${label}?${q}`
}
