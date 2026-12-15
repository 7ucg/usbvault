// Import aus anderen Passwortmanagern. Reine Funktionen ohne Abhängigkeiten (läuft im Browser und in Node-Tests).
// Unterstützt: Bitwarden (JSON/CSV), Chrome/Google/Edge (CSV), Firefox, LastPass, 1Password (CSV), KeePass/KeePassXC (CSV/XML),
// Proton Pass, Dashlane sowie beliebige CSV-/JSON-Listen mit gängigen Spaltennamen.

export interface Imp {
  kind: 'password' | 'text' | 'passkey' | 'vpn' | 'totp'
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
export function parseCsv(src: string): string[][] {
  const t = src.replace(/^﻿/, '')
  const first = t.split(/\r?\n/, 1)[0]
  const delim = [',', ';', '\t'].map(d => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0]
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
  name: ['name', 'title', 'account', 'account name', 'item', 'label', 'entry', 'site', 'service'],
  url: ['url', 'uri', 'login_uri', 'website', 'web site', 'login url', 'address', 'origin'],
  user: ['username', 'login_username', 'login name', 'user name', 'user', 'login', 'email', 'e-mail'],
  pass: ['password', 'login_password', 'pass', 'passwort'],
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
  if (has('title', 'url', 'username', 'password') && (h.includes('otpauth') || h.includes('archived'))) return '1Password (CSV)'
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
    if (!isNote && !g(c.pass) && !user && base.totp) items.push(mk({ ...base, kind: 'totp', note }))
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
        const totpOnly = !l.password && !l.username && l.totp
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
      const lines = [['Karteninhaber', c.cardholderName], ['Marke', c.brand], ['Nummer', c.number], ['Ablauf', c.expMonth && `${c.expMonth}/${c.expYear}`], ['Sicherheitscode', c.code]]
        .filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`)
      items.push(mk({ ...common, kind: 'text', content: [...lines, it.notes, ...extra].filter(Boolean).join('\n') }))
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
    if (t.startsWith('<')) return fromKeePassXml(t)
    if (t.startsWith('{') || t.startsWith('[')) {
      const j = JSON.parse(t)
      if (Array.isArray(j)) return fromJsonList(j)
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
