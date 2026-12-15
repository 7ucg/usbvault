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
