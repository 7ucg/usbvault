// Export im Format von Bitwarden ("JSON (unverschlüsselt)"): kann in Bitwarden und viele andere Programme wieder importiert werden.
// ACHTUNG: Die Datei enthält alles im Klartext. Reine Funktion; das Herunterladen übernimmt die Oberfläche.
import type { Item } from './lib'
import { makeOtpauth, parseOtp } from './totp.ts'

const uuid = () => crypto.randomUUID()

export function toBitwarden(items: Item[], content: Record<string, string>) {
  const folderOf = (i: Item) => i.tags.split(',').map(t => t.trim()).filter(Boolean)[0] ?? ''
  const folders = [...new Set(items.map(folderOf).filter(Boolean))].map(name => ({ id: uuid(), name }))
  const folderId = (i: Item) => folders.find(f => f.name === folderOf(i))?.id ?? null
  let skipped = 0
  const out: object[] = []
  for (const i of items) {
    const base = { id: uuid(), organizationId: null, folderId: folderId(i), reprompt: 0, name: i.name, favorite: i.fav, collectionIds: null }
    const uris = (u: string) => (u ? [{ match: null, uri: u }] : [])
    const login = (o: object) => ({ username: i.user || null, password: null, totp: null, uris: uris(i.url), ...o })
    if (i.kind === 'password' || i.kind === 'app') out.push({ ...base, type: 1, notes: i.note || null, login: login({ password: i.secret || null, totp: i.totp || null }) })
    else if (i.kind === 'totp') out.push({ ...base, type: 1, notes: i.note || null, login: login({ totp: i.totp || null }) })
    else if (i.kind === 'passkey') {
      const x = i.extra ?? {}
      out.push({ ...base, type: 1, notes: i.note || null, login: login({ fido2Credentials: [{
        credentialId: x.credential_id ?? '', keyType: x.key_type ?? 'public-key', keyAlgorithm: x.key_algorithm ?? 'ECDSA', keyCurve: x.key_curve ?? 'P-256',
        keyValue: x.private_key ?? '', rpId: x.rp_id ?? '', rpName: x.rp_name ?? i.name, userHandle: x.user_handle ?? '', userName: i.user || null,
        userDisplayName: x.user_display_name ?? null, counter: x.counter ?? '0', discoverable: x.discoverable ?? 'true', creationDate: x.created ?? null }] }) })
    } else if (i.kind === 'card') {
      const x = i.extra ?? {}
      out.push({ ...base, type: 3, notes: i.note || null, card: { cardholderName: x.holder ?? null, brand: x.brand ?? null, number: x.number ?? null, expMonth: x.exp_month ?? null, expYear: x.exp_year ?? null, code: x.code ?? null } })
    } else if (i.kind === 'wifi') {
      out.push({ ...base, type: 1, notes: i.note || null, login: login({ username: i.user || null, password: i.secret || null, uris: [] }) })
    } else if (i.kind === 'text' || i.kind === 'vpn') out.push({ ...base, type: 2, notes: content[i.id] ?? '', secureNote: { type: 0 } })
    else skipped++ // Dateien kennt das Bitwarden-JSON nicht; Bitwarden-Zugänge (API-Schlüssel) werden nie exportiert
  }
  return { data: { encrypted: false, folders, items: out }, skipped }
}

/** otpauth-/steam-Link eines Eintrags; ein nacktes Base32-Secret wird zum vollständigen otpauth-Link. null = kein 2FA. */
export function otpUri(i: Item): string | null {
  const t = i.totp.trim()
  if (!t || !parseOtp(t)) return null
  return /^(otpauth|steam):\/\//i.test(t) ? t : makeOtpauth({ issuer: i.name, account: i.user, secret: t })
}

/** Bitwarden-Authenticator-JSON: nur Einträge mit 2FA-Secret, als otpauth-Links. */
export function toAuthenticator(items: Item[]) {
  const out = items.flatMap(i => { const uri = otpUri(i); return uri ? [{ favorite: i.fav, id: crypto.randomUUID(), login: { totp: uri, username: i.user || null }, name: i.name, type: 1 }] : [] })
  return { encrypted: false, items: out }
}

/** Reine Liste aller otpauth-/steam-Links, eine pro Zeile (für andere Authenticator-Apps). */
export const toOtpLines = (items: Item[]) => items.map(otpUri).filter(Boolean).join('\n') + '\n'
