export const REPO = 'https://github.com/7ucg/usbvault'
export type Kind = 'password' | 'text' | 'file' | 'passkey' | 'vpn' | 'totp' | 'app' | 'bitwarden' | 'card' | 'wifi'
export interface Item {
  id: string; kind: Kind; name: string; user: string; secret: string; url: string
  note: string; tags: string; totp: string; fav: boolean; extra: Record<string, string>; size: number; stored: number; ts: number
  mtime: number; deleted: number; history: { ts: number; secret: string }[]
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

/** Zufallszeichen aus `set` (Rejection-Sampling, kein Modulo-Bias). */
export function genFrom(set: string, len: number) {
  const chars = [...set]
  const max = 256 - (256 % chars.length)
  let out = ''
  while (out.length < len) {
    for (const b of crypto.getRandomValues(new Uint8Array(len * 2))) if (b < max && out.length < len) out += chars[b % chars.length]
  }
  return out
}
export const genPassword = (len = 22, symbols = true) => genFrom('abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789' + (symbols ? '!@#$%^&*-_=+?' : ''), len)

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

export { totpCode, parseOtp } from './totp'

export async function quitApp() { await fetch('/api/quit', { method: 'POST', headers: { 'X-Usbvault': '1' } }).catch(() => {}) }

// ---- Eintragstypen: Beschriftung, Icon, ob der Inhalt als Text-Blob liegt ----
export const KINDS: { kind: Kind; label: string; plural: string; icon: string; blob?: boolean }[] = [
  { kind: 'password', label: 'Login', plural: 'Logins', icon: 'key' },
  { kind: 'totp', label: 'Authenticator', plural: 'Authenticator', icon: 'clock' },
  { kind: 'passkey', label: 'Passkey', plural: 'Passkeys', icon: 'passkey' },
  { kind: 'vpn', label: 'VPN', plural: 'VPN', icon: 'globe', blob: true },
  { kind: 'card', label: 'Karte', plural: 'Karten', icon: 'card' },
  { kind: 'wifi', label: 'WLAN', plural: 'WLAN', icon: 'wifi' },
  { kind: 'app', label: 'Anwendung', plural: 'Anwendungen', icon: 'box' },
  { kind: 'bitwarden', label: 'Bitwarden-Zugang', plural: 'Bitwarden-Zugänge', icon: 'link' },
  { kind: 'text', label: 'Notiz', plural: 'Notizen', icon: 'note', blob: true },
  { kind: 'file', label: 'Datei', plural: 'Dateien', icon: 'file' },
]
export const kindMeta = (k: Kind) => KINDS.find(x => x.kind === k)!

// ---- Gerät/Betriebssystem, auf dem der Browser läuft (passt Wortwahl und Bedienung an) ----
export type Os = 'windows' | 'linux' | 'macos' | 'android' | 'ios' | 'other'
export interface Device { os: Os; mobile: boolean; label: string; mod: string; files: string }
export function detectDevice(): Device {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string; mobile?: boolean } }
  const ua = nav.userAgent
  const plat = nav.userAgentData?.platform ?? nav.platform ?? ''
  let os: Os = 'other'
  if (/android/i.test(ua)) os = 'android'
  else if (/iPhone|iPad|iPod/i.test(ua) || (/Mac/i.test(plat) && nav.maxTouchPoints > 1)) os = 'ios' // iPadOS tarnt sich als Mac
  else if (/Win/i.test(plat) || /Windows/i.test(ua)) os = 'windows'
  else if (/Mac/i.test(plat) || /Macintosh/i.test(ua)) os = 'macos'
  else if (/Linux|X11|CrOS/i.test(plat + ua)) os = 'linux'
  const label = { windows: 'Windows', linux: 'Linux', macos: 'macOS', android: 'Android', ios: 'iOS / iPadOS', other: 'unbekannt' }[os]
  const mobile = os === 'android' || os === 'ios'
  return { os, mobile, label, mod: os === 'macos' || os === 'ios' ? '⌘' : 'Strg', files: { windows: 'Explorer', macos: 'Finder', linux: 'Dateimanager', android: 'Dateien-App', ios: 'Dateien-App', other: 'Dateimanager' }[os] }
}

// ---- Datum/Zeit ----
const rtf = new Intl.RelativeTimeFormat('de', { numeric: 'auto' })
export function relTime(sec: number) {
  if (!sec) return '—'
  const d = sec - Date.now() / 1000
  const a = Math.abs(d)
  const [v, u]: [number, Intl.RelativeTimeFormatUnit] = a < 60 ? [d, 'second'] : a < 3600 ? [d / 60, 'minute'] : a < 86400 ? [d / 3600, 'hour'] : a < 2592000 ? [d / 86400, 'day'] : a < 31536000 ? [d / 2592000, 'month'] : [d / 31536000, 'year']
  return rtf.format(Math.round(v), u)
}
export const fmtDate = (sec: number) => (sec ? new Date(sec * 1000).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }) : '—')
export const changed = (i: Item) => i.mtime || i.ts

// ---- Gesundheit eines Eintrags (Hinweise in Liste und Übersicht) ----
export interface Health { weak: boolean; reused: boolean; old: boolean }
const hasPw = (i: Item) => (i.kind === 'password' || i.kind === 'app' || i.kind === 'wifi') && !!i.secret
export function healthMap(items: Item[]): Map<string, Health> {
  const active = items.filter(i => !i.deleted && hasPw(i))
  const count = new Map<string, number>()
  active.forEach(i => count.set(i.secret, (count.get(i.secret) ?? 0) + 1))
  const now = Date.now() / 1000
  return new Map(active.map(i => [i.id, {
    weak: strength(i.secret).score < 0.4,
    reused: (count.get(i.secret) ?? 0) > 1,
    old: i.kind === 'password' && now - changed(i) > 365 * 86400,
  }]))
}

// ---- Karten ----
export const cardBrand = (n: string) => { const d = n.replace(/\D/g, ''); return /^4/.test(d) ? 'Visa' : /^(5[1-5]|2[2-7])/.test(d) ? 'Mastercard' : /^3[47]/.test(d) ? 'American Express' : /^6(011|5)/.test(d) ? 'Discover' : '' }
export function luhn(n: string) {
  const d = n.replace(/\D/g, '')
  if (d.length < 12) return false
  let sum = 0, alt = false
  for (let i = d.length - 1; i >= 0; i--) { let x = +d[i]; if (alt) { x *= 2; if (x > 9) x -= 9 } sum += x; alt = !alt }
  return sum % 10 === 0
}
export const groupCard = (n: string) => n.replace(/\D/g, '').replace(/(.{4})/g, '$1 ').trim()
