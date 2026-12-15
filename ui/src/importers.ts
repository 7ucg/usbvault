// Import aus anderen Passwortmanagern. Reine Funktionen ohne Abhängigkeiten (läuft im Browser und in Node-Tests).
// Unterstützt: Bitwarden (JSON/CSV), Chrome/Google/Edge (CSV), Firefox, LastPass, 1Password (CSV), KeePass/KeePassXC (CSV/XML),
// Proton Pass, Dashlane sowie beliebige CSV-/JSON-Listen mit gängigen Spaltennamen.

import { b32encode, makeOtpauth, parseOtp } from './totp.ts'

export interface Imp {
  kind: 'password' | 'text' | 'passkey' | 'vpn' | 'totp' | 'card'
  name: string; user: string; secret: string; url: string; note: string; tags: string; totp: string; fav: boolean
  content?: string // Inhalt bei Notizen und VPN-Konfigurationen (Text-Blob)
  extra?: Record<string, string> // typabhängige Zusatzfelder (Passkey, VPN)
}
export interface Parsed { source: string; items: Imp[]; warnings: string[] }

const truthy = (s: string | undefined) => /^(1|true|yes|ja)$/i.test((s ?? '').trim())

export function host(url: string) {
  try { return new URL(url.includes('://') ? url : 'https://' + url).hostname.replace(/^www\./, '') } catch { return '' }
}

function mk(p: Partial<Imp>): Imp {
  const it: Imp = { kind: 'password', name: '', user: '', secret: '', url: '', note: '', tags: '', totp: '', fav: false, ...p }
  it.name = it.name.trim() || host(it.url) || it.user || 'Ohne Name'
  it.tags = it.tags.split(/[,;]/).map(t => t.trim()).filter(Boolean).join(', ')
  return it
}

// ---------- CSV ----------
/** Trennzeichen einer CSV-Datei (Komma, Semikolon oder Tab) nach der Kopfzeile. */
export function csvDelimiter(src: string) {
  const first = src.replace(/^﻿/, '').split(/\r?\n/, 1)[0]
  return [',', ';', '\t'].map(d => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0]
}

export function parseCsv(src: string): string[][] {
  const t = src.replace(/^﻿/, '')
  const delim = csvDelimiter(t)
  const rows: string[][] = []
  let row: string[] = [], cur = '', q = false
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (q) { if (c === '"') { if (t[i + 1] === '"') { cur += '"'; i++ } else q = false } else cur += c }
    else if (c === '"') q = true
    else if (c === delim) { row.push(cur); cur = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(cur); cur = ''; rows.push(row); row = [] }
    else cur += c
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row) }
  return rows.filter(r => r.some(x => x.trim() !== ''))
}

const SYN = {
  name: ['name', 'title', 'titel', 'bezeichnung', 'account', 'account name', 'item', 'label', 'entry', 'site', 'service'],
  url: ['url', 'uri', 'login_uri', 'website', 'web site', 'login url', 'address', 'origin'],
  user: ['username', 'login_username', 'login name', 'user name', 'user', 'login', 'email', 'e-mail'],
  pass: ['password', 'login_password', 'pass', 'passwort', 'pwd', 'kennwort'],
  note: ['note', 'notes', 'extra', 'comments', 'comment', 'notizen', 'notiz'],
  totp: ['totp', 'login_totp', 'otpauth', 'otp', 'otpsecret', 'otp secret', '2fa'],
  folder: ['folder', 'group', 'grouping', 'tags', 'vault', 'category'],
  fav: ['favorite', 'favourite', 'fav'],
  type: ['type'],
}

function sourceOf(h: string[]) {
  const has = (...k: string[]) => k.every(x => h.includes(x))
  if (has('login_uri', 'login_password')) return 'Bitwarden (CSV)'
  if (has('grouping', 'extra')) return 'LastPass (CSV)'
  if (has('httprealm')) return 'Firefox (CSV)'
  if (has('createtime', 'vault')) return 'Proton Pass (CSV)'
  if (has('title', 'url', 'username', 'password') && h.includes('archived')) return '1Password (CSV)'
  if (has('title', 'url', 'username', 'password', 'otpauth')) return 'Apple Passwörter (CSV)'
  if (has('group', 'title', 'username', 'password')) return 'KeePassXC (CSV)'
  if (has('account', 'login name', 'web site')) return 'KeePass (CSV)'
  if (has('username2') || has('otpsecret')) return 'Dashlane (CSV)'
  if (has('name', 'url', 'username', 'password')) return 'Chrome / Google / Edge (CSV)'
  return 'CSV (allgemein)'
}

export function fromRows(rows: string[][], source?: string): Parsed {
  const head = rows[0].map(h => h.trim().toLowerCase())
  const col = (names: string[]) => { for (const n of names) { const i = head.indexOf(n); if (i >= 0) return i } return -1 }
  const c = Object.fromEntries(Object.entries(SYN).map(([k, v]) => [k, col(v)])) as Record<keyof typeof SYN, number>
  const mail = col(['email', 'e-mail'])
  const warnings: string[] = []
  if ([c.name, c.url, c.user, c.pass, c.note, c.totp, mail].every(i => i < 0))
    return { source: source ?? 'unbekanntes Format', items: [], warnings: ['Keine bekannten Spalten erkannt. Spalten: ' + head.join(', ')] }
  if (c.pass < 0 && c.note < 0) warnings.push('Keine Passwort-Spalte erkannt. Spalten: ' + head.join(', '))
  const items: Imp[] = []
  for (const r of rows.slice(1)) {
    const g = (i: number) => (i >= 0 ? (r[i] ?? '').trim() : '')
    const url = g(c.url), note = g(c.note), type = g(c.type).toLowerCase()
    const base = { name: g(c.name), url, tags: g(c.folder), fav: truthy(g(c.fav)), totp: g(c.totp) }
    const user = g(c.user) || g(mail)
    // Notizen: ausdrücklicher Typ, LastPass-Secure-Note oder Zeile nur mit Notiztext
    const isNote = (type && type !== 'login' && type !== 'password') || url === 'http://sn' || (!g(c.pass) && !user && !url && note)
    if (!isNote && !g(c.pass) && base.totp) items.push(mk({ ...base, kind: 'totp', note }))
    else if (isNote) items.push(mk({ ...base, kind: 'text', url: url === 'http://sn' ? '' : url, content: note }))
    else items.push(mk({ ...base, user, secret: g(c.pass), note }))
  }
  return { source: source ?? sourceOf(head), items, warnings }
}

// ---------- Bitwarden JSON ----------
/* eslint-disable @typescript-eslint/no-explicit-any */
function fromBitwarden(j: any): Parsed {
  if (j.encrypted) return { source: 'Bitwarden (JSON, verschlüsselt)', items: [], warnings: ['Verschlüsselter Bitwarden-Export wird nicht unterstützt. Exportiere in Bitwarden als „.json (unverschlüsselt)“ oder „.csv“.'] }
  const folders = new Map<string, string>((j.folders ?? []).map((f: any) => [f.id, f.name]))
  const items: Imp[] = []
  let skipped = 0
  for (const it of j.items ?? []) {
    const tags = folders.get(it.folderId) ?? ''
    const extra = (it.fields ?? []).map((f: any) => `${f.name}: ${f.value}`)
    const common = { name: it.name ?? '', tags, fav: !!it.favorite }
    if (it.type === 1) {
      const l = it.login ?? {}
      const uris: string[] = (l.uris ?? []).map((u: any) => u.uri).filter(Boolean)
      const note = [it.notes, ...uris.slice(1).map(u => 'URL: ' + u), ...extra].filter(Boolean).join('\n')
      const passkeys: any[] = l.fido2Credentials ?? []
      const hasLogin = passkeys.length ? !!(l.password || l.totp) : true
      // Login-Eintrag; war er nur ein Passkey-Träger ohne eigene Zugangsdaten, entfällt er
      if (hasLogin || !passkeys.length) {
        const totpOnly = !l.password && l.totp
        items.push(mk({ ...common, kind: totpOnly ? 'totp' : 'password', user: l.username ?? '', secret: l.password ?? '', totp: l.totp ?? '', url: uris[0] ?? '', note }))
      }
      for (const k of passkeys) {
        items.push(mk({ ...common, kind: 'passkey', name: k.rpName || k.rpId || it.name || '', user: k.userName || k.userDisplayName || '', url: k.rpId ? `https://${k.rpId}` : '', note: it.notes ?? '',
          extra: Object.fromEntries(Object.entries({ rp_id: k.rpId, rp_name: k.rpName, credential_id: k.credentialId, user_handle: k.userHandle, user_display_name: k.userDisplayName, private_key: k.keyValue,
            key_type: k.keyType, key_algorithm: k.keyAlgorithm, key_curve: k.keyCurve, counter: k.counter, discoverable: k.discoverable, created: k.creationDate }).filter(([, v]) => v != null && v !== '').map(([a, b]) => [a, String(b)])) }))
      }
    } else if (it.type === 2) {
      const vpn = fromVpn(it.notes ?? '', undefined)
      if (vpn) items.push({ ...vpn.items[0], name: common.name || vpn.items[0].name, tags, fav: common.fav })
      else items.push(mk({ ...common, kind: 'text', content: [it.notes, ...extra].filter(Boolean).join('\n') }))
    } else if (it.type === 3) {
      const c = it.card ?? {}
      const x: Record<string, string> = {}
      for (const [k, v] of Object.entries({ holder: c.cardholderName, brand: c.brand, number: c.number, exp_month: c.expMonth, exp_year: c.expYear, code: c.code })) if (v) x[k] = String(v)
      items.push(mk({ ...common, kind: 'card', note: [it.notes, ...extra].filter(Boolean).join('\n'), extra: x }))
    } else if (it.type === 4) {
      const lines = Object.entries(it.identity ?? {}).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`)
      items.push(mk({ ...common, kind: 'text', content: [...lines, it.notes, ...extra].filter(Boolean).join('\n') }))
    } else skipped++
  }
  return { source: 'Bitwarden (JSON)', items, warnings: skipped ? [`${skipped} Einträge unbekannten Typs übersprungen.`] : [] }
}

function fromJsonList(list: any[]): Parsed {
  const objs = list.filter(x => x && typeof x === 'object' && !Array.isArray(x))
  if (!objs.length) return { source: 'JSON', items: [], warnings: ['Keine Einträge im JSON erkannt.'] }
  const keys = [...new Set(objs.flatMap(o => Object.keys(o)))]
  const rows = [keys, ...objs.map(o => keys.map(k => (o[k] == null ? '' : typeof o[k] === 'object' ? JSON.stringify(o[k]) : String(o[k]))))]
  return fromRows(rows, 'JSON (allgemein)')
}

// ---------- KeePass XML ----------
const unxml = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) =>
  e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
    : ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[e.toLowerCase()])

function fromKeePassXml(xml: string): Parsed {
  const t = xml.replace(/<History>[\s\S]*?<\/History>/g, '')
  const stack: (string | null)[] = []
  const items: Imp[] = []
  for (const m of t.matchAll(/<Group>|<\/Group>|<Name>([^<]*)<\/Name>|<Entry>([\s\S]*?)<\/Entry>/g)) {
    if (m[0] === '<Group>') stack.push(null)
    else if (m[0] === '</Group>') stack.pop()
    else if (m[1] !== undefined) { if (stack.length && stack[stack.length - 1] === null) stack[stack.length - 1] = unxml(m[1]) }
    else {
      const f: Record<string, string> = {}
      for (const s of m[2].matchAll(/<String>\s*<Key>([^<]*)<\/Key>\s*<Value[^>]*?(?:\/>|>([\s\S]*?)<\/Value>)\s*<\/String>/g)) f[unxml(s[1])] = unxml(s[2] ?? '')
      const known = ['Title', 'UserName', 'Password', 'URL', 'Notes', 'otp', 'TimeOtp-Secret-Base32', 'TOTP Seed']
      const extra = Object.entries(f).filter(([k, v]) => v && !known.includes(k)).map(([k, v]) => `${k}: ${v}`)
      const group = stack.length > 1 ? stack[stack.length - 1] : null
      items.push(mk({ name: f.Title ?? '', user: f.UserName ?? '', secret: f.Password ?? '', url: f.URL ?? '',
        totp: f.otp || f['TimeOtp-Secret-Base32'] || f['TOTP Seed'] || '', note: [f.Notes, ...extra].filter(Boolean).join('\n'), tags: group ?? '' }))
    }
  }
  return { source: 'KeePass (XML)', items, warnings: items.length ? [] : ['Keine Einträge im XML gefunden.'] }
}

// ---------- Authenticator-Apps ----------
type Entry = { issuer?: string; account?: string; secret: string; alg?: string; digits?: number; period?: number; steam?: boolean; note?: string; fav?: boolean; tags?: string }
function totpItem(e: Entry): Imp {
  const issuer = (e.issuer ?? '').trim(), account = (e.account ?? '').trim()
  const uri = e.steam ? 'steam://' + e.secret.replace(/\s/g, '').toUpperCase() : makeOtpauth({ issuer, account, secret: e.secret, alg: e.alg, digits: e.digits, period: e.period })
  return mk({ kind: 'totp', name: issuer || account, user: issuer ? account : '', totp: uri, note: e.note ?? '', fav: !!e.fav, tags: e.tags ?? '' })
}
const algOf = (a?: string) => (a ?? 'SHA1').toUpperCase().replace('-', '')

function fromAegis(j: any): Parsed {
  if (j.header?.slots) return { source: 'Aegis (verschlüsselt)', items: [], warnings: ['Verschlüsselter Aegis-Export wird nicht unterstützt. Exportiere in Aegis unverschlüsselt (JSON).'] }
  const groups = new Map<string, string>((j.db?.groups ?? []).map((g: any) => [g.uuid, g.name]))
  let skipped = 0
  const items: Imp[] = []
  for (const e of j.db?.entries ?? []) {
    const type = String(e.type ?? '').toLowerCase()
    if (type !== 'totp' && type !== 'steam') { skipped++; continue }
    items.push(totpItem({ issuer: e.issuer, account: e.name, secret: e.info?.secret ?? '', alg: algOf(e.info?.algo), digits: e.info?.digits, period: e.info?.period, steam: type === 'steam',
      note: e.note, fav: e.favorite, tags: (e.groups ?? []).map((g: string) => groups.get(g)).filter(Boolean).join(', ') }))
  }
  return { source: 'Aegis (JSON)', items, warnings: skipped ? [`${skipped} Einträge (z. B. HOTP) übersprungen.`] : [] }
}

function from2fas(j: any): Parsed {
  if (j.servicesEncrypted && !Array.isArray(j.services)) return { source: '2FAS (verschlüsselt)', items: [], warnings: ['Passwortgeschützte 2FAS-Backups werden nicht unterstützt. Exportiere ein Backup ohne Passwort.'] }
  const groups = new Map<string, string>((j.groups ?? []).map((g: any) => [g.id, g.name]))
  const items = (j.services ?? []).map((s: any) => totpItem({ issuer: s.otp?.issuer || s.name, account: s.otp?.account || s.otp?.label, secret: s.secret ?? '', alg: algOf(s.otp?.algorithm), digits: s.otp?.digits, period: s.otp?.period,
    steam: String(s.otp?.tokenType ?? '').toUpperCase() === 'STEAM', note: s.notes, tags: groups.get(s.groupId) ?? '' }))
  return { source: '2FAS (.2fas)', items, warnings: [] }
}

function fromRaivo(list: any[]): Parsed {
  const items = list.filter(e => String(e.kind ?? 'TOTP').toUpperCase() === 'TOTP').map(e => totpItem({ issuer: e.issuer, account: e.account, secret: e.secret ?? '', alg: algOf(e.algorithm), digits: Number(e.digits) || 6, period: Number(e.timer) || 30, fav: String(e.pinned) === 'true' }))
  return { source: 'Raivo (JSON)', items, warnings: list.length - items.length ? [`${list.length - items.length} HOTP-Einträge übersprungen.`] : [] }
}

// Google Authenticator "Konten übertragen": otpauth-migration://offline?data=<Base64 eines Protobuf>
function readVarint(b: Uint8Array, i: number): [number, number] {
  let v = 0, s = 0
  for (;;) { const x = b[i++]; v += (x & 0x7f) * 2 ** s; if (x < 0x80) break; s += 7 }
  return [v, i]
}
function readFields(b: Uint8Array): { f: number; v: number | Uint8Array }[] {
  const out: { f: number; v: number | Uint8Array }[] = []
  for (let i = 0; i < b.length;) {
    const [tag, j] = readVarint(b, i); i = j
    const f = tag >> 3, w = tag & 7
    if (w === 0) { const [v, k] = readVarint(b, i); i = k; out.push({ f, v }) }
    else if (w === 2) { const [n, k] = readVarint(b, i); out.push({ f, v: b.slice(k, k + n) }); i = k + n }
    else throw new Error('Protobuf-Wiretyp ' + w + ' nicht unterstützt')
  }
  return out
}
function fromMigration(uri: string): Entry[] | null {
  const data = /[?&]data=([^&\s]+)/.exec(uri)?.[1]
  if (!data) return null
  const b64 = decodeURIComponent(data).replace(/-/g, '+').replace(/_/g, '/')
  const bin = atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, '='))
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0))
  const td = new TextDecoder()
  const out: Entry[] = []
  for (const top of readFields(bytes)) {
    if (top.f !== 1 || !(top.v instanceof Uint8Array)) continue
    const o: Record<number, number | Uint8Array> = {}
    for (const x of readFields(top.v)) o[x.f] = x.v
    if ((o[6] ?? 2) !== 2 || !(o[1] instanceof Uint8Array)) continue // nur TOTP
    const name = o[2] instanceof Uint8Array ? td.decode(o[2]) : '', issuer = o[3] instanceof Uint8Array ? td.decode(o[3]) : ''
    out.push({ issuer: issuer || (name.includes(':') ? name.split(':')[0] : ''), account: name.includes(':') ? name.slice(name.indexOf(':') + 1) : name,
      secret: b32encode(o[1]), alg: ['SHA1', 'SHA1', 'SHA256', 'SHA512'][Number(o[4] ?? 1)] ?? 'SHA1', digits: o[5] === 2 ? 8 : 6, period: 30 })
  }
  return out
}

/** Liste mit otpauth://-, otpauth-migration://- oder steam://-Links (eine pro Zeile). */
function fromOtpLines(text: string): Parsed {
  const items: Imp[] = []
  const warnings: string[] = []
  for (const line of text.split(/\r?\n/).map(l => l.trim()).filter(Boolean)) {
    if (/^otpauth-migration:/i.test(line)) {
      try { (fromMigration(line) ?? []).forEach(e => items.push(totpItem(e))) } catch (e) { warnings.push('Migrations-Link nicht lesbar: ' + (e as Error).message) }
    } else {
      const p = parseOtp(line)
      if (!p) { warnings.push('Zeile übersprungen: ' + line.slice(0, 40) + '…'); continue }
      items.push(mk({ kind: 'totp', name: p.issuer || p.account, user: p.issuer ? p.account : '', totp: line }))
    }
  }
  return { source: 'otpauth-Liste', items, warnings }
}

// ---------- VPN-Konfigurationen (WireGuard .conf, OpenVPN .ovpn) ----------
function fromVpn(text: string, filename: string | undefined): Parsed | null {
  const wg = /^\s*\[Interface\]/im.test(text) && /PrivateKey\s*=/i.test(text)
  const ovpn = /\.ovpn$/i.test(filename ?? '') || (/^\s*(client|dev\s+(tun|tap))\b/im.test(text) && /^\s*remote\s+\S+/im.test(text))
  if (!wg && !ovpn) return null
  const server = wg ? /Endpoint\s*=\s*([^\s#]+)/i.exec(text)?.[1] ?? '' : (() => { const m = /^\s*remote\s+(\S+)(?:\s+(\d+))?/im.exec(text); return m ? m[1] + (m[2] ? ':' + m[2] : '') : '' })()
  const name = (filename ?? '').replace(/\.[^.]+$/, '') || (wg ? 'WireGuard' : 'OpenVPN')
  return { source: wg ? 'WireGuard (.conf)' : 'OpenVPN (.ovpn)', items: [mk({ kind: 'vpn', name, url: server, content: text, extra: { protocol: wg ? 'wireguard' : 'openvpn' } })], warnings: [] }
}

// ---------- Einstieg ----------
export function parseImport(text: string, filename?: string): Parsed {
  const t = text.replace(/^﻿/, '').trim()
  if (!t) return { source: '—', items: [], warnings: ['Datei ist leer.'] }
  try {
    const vpn = fromVpn(t, filename)
    if (vpn) return vpn
    if (/^\s*(otpauth(-migration)?|steam):\/\//i.test(t) && !/^[{[<]/.test(t)) return fromOtpLines(t)
    if (t.startsWith('<')) return fromKeePassXml(t)
    if (t.startsWith('{') || t.startsWith('[')) {
      const j = JSON.parse(t)
      if (Array.isArray(j)) return j.length && j.every(x => x && typeof x === 'object' && 'secret' in x && ('issuer' in x || 'account' in x)) ? fromRaivo(j) : fromJsonList(j)
      if (j.db?.entries || j.header?.slots) return fromAegis(j)
      if (Array.isArray(j.services) || j.servicesEncrypted) return from2fas(j)
      if (Array.isArray(j.items) && (j.folders !== undefined || j.encrypted !== undefined)) return fromBitwarden(j)
      for (const k of ['items', 'logins', 'entries', 'passwords', 'credentials']) if (Array.isArray(j[k])) return fromJsonList(j[k])
      return { source: 'JSON', items: [], warnings: ['JSON-Struktur nicht erkannt.'] }
    }
    const rows = parseCsv(t)
    if (rows.length < 2) return { source: 'CSV', items: [], warnings: ['Keine Datenzeilen gefunden.'] }
    return fromRows(rows)
  } catch (e) {
    return { source: '—', items: [], warnings: ['Datei konnte nicht gelesen werden: ' + (e as Error).message] }
  }
}

/** Schlüssel zum Erkennen von Duplikaten (Name+Benutzer+URL+Passwort). */
export const dupKey = (i: { name: string; user: string; url: string; secret: string }) =>
  [i.name, i.user, i.url, i.secret].map(s => s.trim().toLowerCase()).join('\u0000')
