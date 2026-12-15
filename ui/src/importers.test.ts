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
  assert.equal(p.items[1].content, 'geheim')
  assert.equal(p.items[2].kind, 'card'); assert.deepEqual([p.items[2].extra!.holder, p.items[2].extra!.number, p.items[2].extra!.exp_month, p.items[2].extra!.exp_year, p.items[2].extra!.code], ['Baron', '4111', '12', '2030', '123'])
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
import { toAuthenticator, toBitwarden, toOtpLines } from './exporters.ts'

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

// ---------- Authenticator-Apps ----------
import { totpCode } from './totp.ts'

test('Bitwarden Authenticator (JSON und CSV): Benutzername + otpauth, kein Passwort → Authenticator', () => {
  const uri = 'otpauth://totp/Amazon:alice@bitwarden.com?secret=IIO5SCP3766LMSAB5HJCQPNDCCNAZ532&issuer=Amazon&algorithm=SHA1&digits=6&period=30'
  const j = parseImport(JSON.stringify({ encrypted: false, items: [{ favorite: false, id: 'x', login: { totp: uri, username: 'alice@bitwarden.com' }, name: 'Amazon', type: 1 }] }))
  assert.deepEqual([j.items[0].kind, j.items[0].name, j.items[0].user, j.items[0].totp], ['totp', 'Amazon', 'alice@bitwarden.com', uri])
  const c = parseImport(`folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n,,login,Amazon,,,0,,alice@bitwarden.com,,${uri}`)
  assert.deepEqual([c.items[0].kind, c.items[0].totp === uri], ['totp', true])
})

test('Aegis: Parameter, Steam, Gruppen; verschlüsselt wird abgelehnt', async () => {
  const j = { version: 1, header: { slots: null, params: null }, db: { version: 2, groups: [{ uuid: 'g1', name: 'Arbeit' }], entries: [
    { type: 'totp', name: 'alice', issuer: 'GitHub', note: 'n', favorite: true, groups: ['g1'], info: { secret: 'JBSWY3DPEHPK3PXP', algo: 'SHA256', digits: 8, period: 30 } },
    { type: 'steam', name: 'gamer', issuer: 'Steam', info: { secret: 'JBSWY3DPEHPK3PXP', algo: 'SHA1', digits: 5, period: 30 } },
    { type: 'hotp', name: 'x', issuer: 'Y', info: { secret: 'AAAA', counter: 1 } }] } }
  const p = parseImport(JSON.stringify(j))
  assert.equal(p.source, 'Aegis (JSON)'); assert.equal(p.items.length, 2); assert.equal(p.warnings.length, 1)
  assert.deepEqual([p.items[0].name, p.items[0].user, p.items[0].fav, p.items[0].tags, p.items[0].note], ['GitHub', 'alice', true, 'Arbeit', 'n'])
  assert.match(p.items[0].totp, /algorithm=SHA256&digits=8/); assert.match(p.items[1].totp, /^steam:\/\//)
  const enc = parseImport(JSON.stringify({ version: 1, header: { slots: [{ type: 1 }], params: {} }, db: 'base64…' }))
  assert.equal(enc.items.length, 0); assert.match(enc.warnings[0], /unverschlüsselt/)
  // Kette: importierte Parameter ergeben den RFC-6238-Wert (SHA256, 8 Stellen, t=59)
  const rfc = parseImport(JSON.stringify({ db: { entries: [{ type: 'totp', name: 'a', issuer: 'T', info: { secret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA====', algo: 'SHA256', digits: 8, period: 30 } }] } }))
  assert.equal((await totpCode(rfc.items[0].totp, 59_000))!.code, '46119246')
})

test('2FAS: Services, Gruppen; passwortgeschützt wird abgelehnt', () => {
  const j = { schemaVersion: 4, groups: [{ id: 'g', name: 'Privat' }], services: [
    { name: 'Discord', secret: 'JBSWY3DPEHPK3PXP', groupId: 'g', otp: { issuer: 'Discord', account: 'me', digits: 6, period: 30, algorithm: 'SHA1', tokenType: 'TOTP' } }] }
  const p = parseImport(JSON.stringify(j))
  assert.deepEqual([p.source, p.items[0].name, p.items[0].user, p.items[0].tags], ['2FAS (.2fas)', 'Discord', 'me', 'Privat'])
  const enc = parseImport(JSON.stringify({ schemaVersion: 4, servicesEncrypted: 'abc:def:ghi', services: null }))
  assert.equal(enc.items.length, 0); assert.match(enc.warnings[0], /Passwort/)
})

test('Raivo-JSON', () => {
  const p = parseImport(JSON.stringify([{ secret: 'JBSWY3DPEHPK3PXP', issuer: 'Dropbox', account: 'me@x.de', algorithm: 'SHA1', digits: '6', timer: '30', kind: 'TOTP', pinned: 'true' }, { secret: 'AAAA', issuer: 'H', account: 'h', kind: 'HOTP' }]))
  assert.deepEqual([p.source, p.items.length, p.items[0].name, p.items[0].fav, p.warnings.length], ['Raivo (JSON)', 1, 'Dropbox', true, 1])
})

test('otpauth-Liste und Google-Authenticator-Migration', () => {
  const lines = 'otpauth://totp/Example:alice@google.com?secret=JBSWY3DPEHPK3PXP&issuer=Example\nsteam://JBSWY3DPEHPK3PXP\notpauth://hotp/X?secret=AAAA&counter=1\n'
  const p = parseImport(lines)
  assert.deepEqual([p.source, p.items.length, p.warnings.length], ['otpauth-Liste', 2, 1])
  assert.deepEqual([p.items[0].name, p.items[0].user], ['Example', 'alice@google.com'])
  const m = parseImport('otpauth-migration://offline?data=CjEKCkhlbGxvId6tvu8SGEV4YW1wbGU6YWxpY2VAZ29vZ2xlLmNvbRoHRXhhbXBsZTAC')
  assert.equal(m.items.length, 1)
  assert.deepEqual([m.items[0].name, m.items[0].user], ['Example', 'alice@google.com'])
  assert.match(m.items[0].totp, /secret=JBSWY3DPEHPK3PXP/)
})

test('Authenticator-Export: nackte Secrets werden otpauth-Links, Rundlauf bleibt gleich', async () => {
  const mk = (o: Partial<import('./lib').Item>) => ({ id: 'i', kind: 'totp', name: '', user: '', secret: '', url: '', note: '', tags: '', totp: '', fav: false, extra: {}, size: 0, stored: 0, ts: 0, ...o }) as import('./lib').Item
  const items = [
    mk({ name: 'GitHub', user: 'alice', totp: 'JBSWY3DPEHPK3PXP' }),
    mk({ name: 'Amazon', totp: 'otpauth://totp/Amazon:a?secret=JBSWY3DPEHPK3PXP&issuer=Amazon&algorithm=SHA256&digits=8&period=60' }),
    mk({ name: 'Ohne 2FA' }), mk({ name: 'Kaputt', totp: '!!!' }),
  ]
  const a = toAuthenticator(items)
  assert.equal(a.items.length, 2); assert.equal(a.encrypted, false)
  assert.match(a.items[0].login.totp, /^otpauth:\/\/totp\/GitHub:alice\?secret=JBSWY3DPEHPK3PXP&issuer=GitHub&algorithm=SHA1&digits=6&period=30$/)
  const back = parseImport(JSON.stringify(a)).items
  assert.deepEqual(back.map(i => [i.kind, i.name]), [['totp', 'GitHub'], ['totp', 'Amazon']])
  // Parameter überstehen den Weg: gleicher Code vor und nach Export/Import
  for (let k = 0; k < 2; k++) assert.equal((await totpCode(back[k].totp, 1_700_000_000_000))!.code, (await totpCode(items[k].totp.startsWith('otp') ? items[k].totp : a.items[k].login.totp, 1_700_000_000_000))!.code)
  assert.equal(toOtpLines(items).trim().split('\n').length, 2)
  assert.equal(parseImport(toOtpLines(items)).items.length, 2, 'Liste lässt sich wieder importieren')
})

test('Bitwarden-Zugänge (API-Schlüssel) werden nie exportiert', () => {
  const mk = (o: Partial<import('./lib').Item>) => ({ id: 'i', kind: 'password', name: '', user: '', secret: '', url: '', note: '', tags: '', totp: '', fav: false, extra: {}, size: 0, stored: 0, ts: 0, ...o }) as import('./lib').Item
  const items = [mk({ kind: 'password', name: 'Jira', user: 'u', secret: 'p' }), mk({ kind: 'bitwarden', name: 'Bitwarden (user.abc)', user: 'user.abc', secret: 'GEHEIMES-CLIENT-SECRET', extra: { method: 'apikey' } })]
  const { data, skipped } = toBitwarden(items, {})
  assert.equal(data.items.length, 1); assert.equal(skipped, 1)
  const all = JSON.stringify(data) + JSON.stringify(toAuthenticator(items)) + toOtpLines(items)
  assert.ok(!all.includes('GEHEIMES-CLIENT-SECRET') && !all.includes('user.abc'), 'kein Hinweis auf den Zugang in irgendeinem Export')
})

test('Karte und WLAN: Export → Import bewahrt die Karte', () => {
  const mk = (o: Partial<import('./lib').Item>) => ({ id: Math.random().toString(36).slice(2), kind: 'password', name: '', user: '', secret: '', url: '', note: '', tags: '', totp: '', fav: false, extra: {}, size: 0, stored: 0, ts: 0, ...o }) as import('./lib').Item
  const items = [
    mk({ kind: 'card', name: 'Visa', extra: { holder: 'Baron', brand: 'Visa', number: '4111111111111111', exp_month: '12', exp_year: '2030', code: '123' } }),
    mk({ kind: 'wifi', name: 'Zuhause', user: 'FritzBox', secret: 'wlan-pw' }),
  ]
  const { data, skipped } = toBitwarden(items, {})
  assert.equal(skipped, 0); assert.equal(data.items.length, 2)
  const back = parseImport(JSON.stringify(data)).items
  assert.equal(back[0].kind, 'card'); assert.deepEqual(back[0].extra, items[0].extra)
  assert.deepEqual([back[1].kind, back[1].user, back[1].secret], ['password', 'FritzBox', 'wlan-pw'], 'WLAN kommt als Login zurück')
})

test('Apple Passwörter, RoboForm (Pwd), Keeper (deutsche Spalten)', () => {
  const ap = parseImport('Title,URL,Username,Password,Notes,OTPAuth\nGitHub,https://github.com,baron,pw1,hi,otpauth://totp/GitHub:baron?secret=JBSWY3DPEHPK3PXP')
  assert.equal(ap.source, 'Apple Passwörter (CSV)'); assert.equal(ap.items[0].secret, 'pw1'); assert.match(ap.items[0].totp, /^otpauth/)
  const rf = parseImport('Name,Url,MatchUrl,Login,Pwd,Note,Folder\nGH,https://github.com,,u,p,n,F')
  assert.equal(rf.items[0].secret, 'p'); assert.equal(rf.items[0].user, 'u')
  const kp = parseImport('Ordner,Titel,Login,Passwort,Website,Notizen\nF,GH,u,p,https://github.com,n')
  assert.equal(kp.items[0].name, 'GH'); assert.equal(kp.items[0].secret, 'p')
})

test('CSV schreiben: Rundlauf mit Anführungszeichen, Komma, Zeilenumbruch und Semikolon', async () => {
  const { readCsv, writeCsv } = await import('./csv.ts')
  const src = 'Name;Notiz;Zahl\r\n"Müller; Anna";"sagt ""Hallo""\nund tschüss";3\r\nB;;4\r\n'
  const c = readCsv(src)
  assert.equal(c.delim, ';'); assert.equal(c.eol, '\r\n')
  assert.deepEqual(c.rows[1], ['Müller; Anna', 'sagt "Hallo"\nund tschüss', '3'])
  assert.equal(writeCsv(c), src, 'unverändert zurückgeschrieben')
  c.rows[2][1] = 'a,b'
  assert.deepEqual(readCsv(writeCsv(c)).rows[2], ['B', 'a,b', '4'], 'nach Änderung wieder lesbar')
  assert.equal(readCsv('﻿a,b\n1,2').bom, true)
})
