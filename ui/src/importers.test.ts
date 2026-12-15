// Ausführen: node --test src/importers.test.ts
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dupKey, parseCsv, parseImport } from './importers.ts'

test('CSV: Anführungszeichen, Komma und Zeilenumbruch in Feldern', () => {
  const rows = parseCsv('a,b\r\n"x, y","z ""q""\nzeile2"\r\n')
  assert.deepEqual(rows, [['a', 'b'], ['x, y', 'z "q"\nzeile2']])
  assert.equal(parseCsv('a;b\n1;2')[1][1], '2', 'Semikolon-Trenner')
})

test('Chrome / Google', () => {
  const p = parseImport('﻿name,url,username,password,note\nGitHub,https://github.com,baron,s3cret,"mein, Konto"\n,https://www.example.org/login,me,pw2,')
  assert.equal(p.source, 'Chrome / Google / Edge (CSV)')
  assert.equal(p.items.length, 2)
  assert.deepEqual([p.items[0].name, p.items[0].user, p.items[0].secret, p.items[0].url, p.items[0].note], ['GitHub', 'baron', 's3cret', 'https://github.com', 'mein, Konto'])
  assert.equal(p.items[1].name, 'example.org', 'Name aus Host')
})

test('Bitwarden CSV inkl. Notiz, Favorit, Ordner, TOTP', () => {
  const p = parseImport('folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\nArbeit,1,login,Jira,,,0,https://jira.x,u,p,JBSWY3DPEHPK3PXP\n,0,note,WLAN,"Passwort: abc",,0,,,,')
  assert.equal(p.source, 'Bitwarden (CSV)')
  assert.equal(p.items[0].fav, true); assert.equal(p.items[0].tags, 'Arbeit'); assert.equal(p.items[0].totp, 'JBSWY3DPEHPK3PXP')
  assert.equal(p.items[1].kind, 'text'); assert.equal(p.items[1].content, 'Passwort: abc')
})

test('Bitwarden JSON: Login, Notiz, Karte, mehrere URLs, Ordner', () => {
  const j = { encrypted: false, folders: [{ id: 'f1', name: 'Privat' }], items: [
    { type: 1, name: 'Amazon', folderId: 'f1', favorite: true, notes: 'n', fields: [{ name: 'PIN', value: '1234' }], login: { username: 'a@b.c', password: 'pw', totp: 'AAAA', uris: [{ uri: 'https://amazon.de' }, { uri: 'https://amazon.com' }] } },
    { type: 2, name: 'Notiz', notes: 'geheim' },
    { type: 3, name: 'Visa', card: { cardholderName: 'Baron', number: '4111', expMonth: '12', expYear: '2030', code: '123' } },
    { type: 99, name: 'x' },
  ] }
  const p = parseImport(JSON.stringify(j))
  assert.equal(p.source, 'Bitwarden (JSON)'); assert.equal(p.items.length, 3); assert.equal(p.warnings.length, 1)
  assert.deepEqual([p.items[0].tags, p.items[0].fav, p.items[0].url], ['Privat', true, 'https://amazon.de'])
  assert.match(p.items[0].note, /URL: https:\/\/amazon\.com/); assert.match(p.items[0].note, /PIN: 1234/)
  assert.equal(p.items[1].content, 'geheim'); assert.match(p.items[2].content!, /Nummer: 4111/)
})

test('Bitwarden verschlüsselter Export wird erkannt und abgelehnt', () => {
  const p = parseImport(JSON.stringify({ encrypted: true, items: [], folders: [] }))
  assert.equal(p.items.length, 0); assert.match(p.warnings[0], /unverschlüsselt/)
})

test('LastPass Secure Note, Firefox, 1Password, KeePassXC, Proton', () => {
  const lp = parseImport('url,username,password,totp,extra,name,grouping,fav\nhttp://sn,,,,"Inhalt",Tresorcode,Privat,0\nhttps://a.b,u,p,,,A,Privat,1')
  assert.equal(lp.source, 'LastPass (CSV)'); assert.equal(lp.items[0].kind, 'text'); assert.equal(lp.items[0].content, 'Inhalt'); assert.equal(lp.items[1].fav, true)
  const ff = parseImport('url,username,password,httpRealm,formActionOrigin,guid,timeCreated\nhttps://f.org,u,p,,,{g},1')
  assert.equal(ff.source, 'Firefox (CSV)'); assert.equal(ff.items[0].name, 'f.org')
  const op = parseImport('Title,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes\nBank,https://b.de,u,p,otpauth://totp/x?secret=AAAA,true,false,fin;wichtig,n')
  assert.equal(op.source, '1Password (CSV)'); assert.equal(op.items[0].tags, 'fin, wichtig'); assert.match(op.items[0].totp, /otpauth/)
  const kp = parseImport('Group,Title,Username,Password,URL,Notes,TOTP\nRoot/Web,Foo,u,p,https://foo,nn,')
  assert.equal(kp.source, 'KeePassXC (CSV)'); assert.equal(kp.items[0].tags, 'Root/Web')
  const pr = parseImport('type,name,url,email,username,password,note,totp,createTime,modifyTime,vault\nlogin,P,https://p,me@x.y,,pw,,,1,2,V')
  assert.equal(pr.source, 'Proton Pass (CSV)'); assert.equal(pr.items[0].user, 'me@x.y', 'E-Mail als Fallback für leeren Benutzernamen')
})

test('KeePass XML: Gruppen, Entities, History wird ignoriert', () => {
  const xml = `<KeePassFile><Root><Group><Name>Database</Name>
    <Group><Name>Web</Name>
      <Entry><String><Key>Title</Key><Value>Foo &amp; Bar</Value></String><String><Key>UserName</Key><Value>u</Value></String>
        <String><Key>Password</Key><Value ProtectInMemory="True">p&lt;1&gt;</Value></String><String><Key>URL</Key><Value>https://foo</Value></String>
        <String><Key>Extra</Key><Value>x</Value></String>
        <History><Entry><String><Key>Title</Key><Value>ALT</Value></String></Entry></History></Entry>
    </Group>
    <Entry><String><Key>Title</Key><Value>Top</Value></String><String><Key>Password</Key><Value/></String></Entry>
  </Group></Root></KeePassFile>`
  const p = parseImport(xml)
  assert.equal(p.source, 'KeePass (XML)'); assert.equal(p.items.length, 2)
  assert.deepEqual([p.items[0].name, p.items[0].secret, p.items[0].tags, p.items[0].note], ['Foo & Bar', 'p<1>', 'Web', 'Extra: x'])
  assert.equal(p.items[1].tags, '', 'Top-Level-Gruppe ergibt keinen Tag')
})

test('Generisches JSON und Fehlerfälle', () => {
  const p = parseImport(JSON.stringify([{ title: 'T', website: 'https://t.de', login: 'me', pass: 'pw' }]))
  assert.equal(p.source, 'JSON (allgemein)'); assert.deepEqual([p.items[0].name, p.items[0].user, p.items[0].secret], ['T', 'me', 'pw'])
  assert.equal(parseImport('').items.length, 0); assert.equal(parseImport('{kaputt').items.length, 0); assert.equal(parseImport('a,b').items.length, 0)
})

test('Duplikat-Schlüssel ignoriert Groß/Kleinschreibung und Leerraum', () => {
  assert.equal(dupKey({ name: ' GitHub ', user: 'A', url: 'HTTPS://X', secret: 'p' }), dupKey({ name: 'github', user: 'a', url: 'https://x', secret: 'p' }))
  assert.notEqual(dupKey({ name: 'a', user: '', url: '', secret: 'p1' }), dupKey({ name: 'a', user: '', url: '', secret: 'p2' }))
})

// ---------- Passkeys, VPN, Authenticator, Export ----------
import { toBitwarden } from './exporters.ts'

test('Bitwarden: Passkey wird eigener Eintrag, Login ohne Passwort/TOTP entfällt', () => {
  const j = { encrypted: false, folders: [], items: [
    { type: 1, name: 'GitHub', login: { username: 'baron', uris: [{ uri: 'https://github.com' }], fido2Credentials: [{ credentialId: 'cred1', keyType: 'public-key', keyAlgorithm: 'ECDSA', keyCurve: 'P-256', keyValue: 'MIGHAgEA', rpId: 'github.com', rpName: 'GitHub', userHandle: 'uh', userName: 'baron', counter: '3', discoverable: 'true', creationDate: '2025-01-01' }] } },
    { type: 1, name: 'Mit beidem', login: { username: 'u', password: 'p', fido2Credentials: [{ rpId: 'x.org', credentialId: 'c2', keyValue: 'K' }] } },
  ] }
  const p = parseImport(JSON.stringify(j))
  assert.deepEqual(p.items.map(i => i.kind), ['passkey', 'password', 'passkey'])
  const k = p.items[0]
  assert.deepEqual([k.name, k.user, k.url, k.extra!.rp_id, k.extra!.credential_id, k.extra!.private_key, k.extra!.counter], ['GitHub', 'baron', 'https://github.com', 'github.com', 'cred1', 'MIGHAgEA', '3'])
})

test('Authenticator: Login nur mit TOTP wird Typ totp (JSON und CSV)', () => {
  const bw = parseImport(JSON.stringify({ encrypted: false, folders: [], items: [{ type: 1, name: 'Nur2FA', login: { totp: 'JBSWY3DPEHPK3PXP' } }] }))
  assert.deepEqual([bw.items[0].kind, bw.items[0].totp], ['totp', 'JBSWY3DPEHPK3PXP'])
  const csv = parseImport('name,url,username,password,totp\nA,,,,AAAABBBB\nB,https://b,u,p,')
  assert.deepEqual(csv.items.map(i => i.kind), ['totp', 'password'])
})

test('VPN: WireGuard und OpenVPN werden erkannt', () => {
  const wg = parseImport('[Interface]\nPrivateKey = abc=\nAddress = 10.0.0.2/32\n\n[Peer]\nPublicKey = def=\nEndpoint = vpn.example.com:51820\nAllowedIPs = 0.0.0.0/0\n', 'home.conf')
  assert.equal(wg.source, 'WireGuard (.conf)')
  assert.deepEqual([wg.items[0].kind, wg.items[0].name, wg.items[0].url, wg.items[0].extra!.protocol], ['vpn', 'home', 'vpn.example.com:51820', 'wireguard'])
  assert.match(wg.items[0].content!, /PrivateKey/)
  const ov = parseImport('client\ndev tun\nproto udp\nremote vpn.firma.de 1194\n<ca>\n-----BEGIN CERTIFICATE-----\n</ca>\n', 'arbeit.ovpn')
  assert.deepEqual([ov.items[0].kind, ov.items[0].name, ov.items[0].url, ov.items[0].extra!.protocol], ['vpn', 'arbeit', 'vpn.firma.de:1194', 'openvpn'])
  assert.equal(parseImport('Zeile 1\nZeile 2').items.length, 0, 'normaler Text ist kein VPN')
})

test('Export → Import (Bitwarden-Format) bewahrt alle Typen', () => {
  const mkItem = (o: Partial<import('./lib').Item>) => ({ id: Math.random().toString(36).slice(2), kind: 'password', name: '', user: '', secret: '', url: '', note: '', tags: '', totp: '', fav: false, extra: {}, size: 0, stored: 0, ts: 0, ...o }) as import('./lib').Item
  const items = [
    mkItem({ kind: 'password', name: 'Jira', user: 'baron', secret: 'p"w,1', url: 'https://jira.x', tags: 'Arbeit, privat', fav: true, totp: 'AAAA' }),
    mkItem({ kind: 'totp', name: 'Nur2FA', totp: 'JBSWY3DPEHPK3PXP' }),
    mkItem({ kind: 'passkey', name: 'GitHub', user: 'baron', url: 'https://github.com', extra: { rp_id: 'github.com', credential_id: 'c1', private_key: 'KEY', counter: '2' } }),
    mkItem({ id: 'v1', kind: 'vpn', name: 'home', extra: { protocol: 'wireguard' } }),
    mkItem({ id: 't1', kind: 'text', name: 'WLAN', tags: 'Haus' }),
    mkItem({ kind: 'file', name: 'x.zip' }),
  ]
  const { data, skipped } = toBitwarden(items, { v1: '[Interface]\nPrivateKey = k=\n[Peer]\nEndpoint = h:1\n', t1: 'Passwort: abc' })
  assert.equal(skipped, 1); assert.equal(data.folders.length, 2)
  const back = parseImport(JSON.stringify(data)).items
  assert.deepEqual(back.map(i => i.kind), ['password', 'totp', 'passkey', 'vpn', 'text'])
  assert.deepEqual([back[0].name, back[0].user, back[0].secret, back[0].tags, back[0].fav, back[0].totp], ['Jira', 'baron', 'p"w,1', 'Arbeit', true, 'AAAA'])
  assert.deepEqual([back[2].extra!.credential_id, back[2].extra!.private_key, back[2].extra!.counter], ['c1', 'KEY', '2'])
  assert.deepEqual([back[3].name, back[3].extra!.protocol], ['home', 'wireguard']); assert.equal(back[4].content, 'Passwort: abc')
})
