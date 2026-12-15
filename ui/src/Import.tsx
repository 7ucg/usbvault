import { useEffect, useMemo, useRef, useState } from 'react'
import Icon from './Icon'
import { dupKey, parseImport, type Imp } from './importers'
import { toAuthenticator, toBitwarden, toOtpLines } from './exporters'
import { api, type Item } from './lib'

interface Loaded { file: string; source: string; items: Imp[]; warnings: string[] }

const SOURCES = ['Bitwarden (JSON, CSV)', 'Google Passwort-Manager / Chrome / Edge (CSV)', 'Firefox (CSV)', 'LastPass (CSV)', '1Password (CSV)',
  'KeePass / KeePassXC (CSV, XML)', 'Proton Pass (CSV)', 'Dashlane (CSV)', 'Bitwarden Authenticator (JSON, CSV)', 'Aegis (JSON)', '2FAS (.2fas)', 'Raivo (JSON)', 'Google Authenticator (Migrations-Link)', 'otpauth-Listen', 'WireGuard (.conf)', 'OpenVPN (.ovpn)', 'Passkeys aus Bitwarden-JSON', 'andere CSV- und JSON-Listen']

export default function Import({ items, reload, say, openAudit }: { items: Item[]; reload: () => Promise<void>; say: (m: string) => void; openAudit: () => void }) {
  const [loaded, setLoaded] = useState<Loaded[]>([])
  const [skipDup, setSkipDup] = useState(true)
  const [useTags, setUseTags] = useState(true)
  const [mark, setMark] = useState(true)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ n: number; skipped: number } | null>(null)
  const [over, setOver] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  async function read(files: FileList | File[]) {
    const out: Loaded[] = []
    for (const f of Array.from(files)) {
      const p = parseImport(await f.text(), f.name)
      out.push({ file: f.name, ...p })
    }
    setLoaded(l => [...l, ...out]); setDone(null)
  }

  // Duplikate gegen den Tresor und innerhalb des Imports erkennen
  const plan = useMemo(() => {
    const key = (i: { kind: string; name: string; user: string; url: string; secret: string; extra?: Record<string, string> }) =>
      i.kind === 'password' ? dupKey(i) : [i.kind, i.name, i.extra?.credential_id ?? ''].map(s => s.trim().toLowerCase()).join('\u0000')
    const seen = new Set(items.map(key))
    return loaded.flatMap(l => l.items).map(it => {
      const k = key(it); const dup = seen.has(k); seen.add(k)
      return { it, dup }
    })
  }, [loaded, items])

  const todo = plan.filter(p => !(skipDup && p.dup)).map(p => p.it)
  const dups = plan.filter(p => p.dup).length
  const logins = todo.filter(i => i.kind !== 'text' && i.kind !== 'vpn').length
  const notes = todo.length - logins

  async function run() {
    setBusy(true)
    try {
      for (let i = 0; i < todo.length; i += 500) {
        const stamp = `import-${new Date().toISOString().slice(0, 10)}`
        const chunk = todo.slice(i, i + 500).map(t => ({ ...t, tags: [useTags ? t.tags : '', mark ? stamp : ''].filter(Boolean).join(', ') }))
        await api('POST', '/api/items', JSON.stringify(chunk))
      }
      await reload()
      setDone({ n: todo.length, skipped: plan.length - todo.length }); setLoaded([])
      say(`${todo.length} Einträge importiert`)
    } catch (e) { say('Import fehlgeschlagen: ' + (e as Error).message) }
    setBusy(false)
  }

  return (
    <div className="panel scroll">
      <h2>Import &amp; Export</h2>

      {done && (
        <section className="card">
          <h3 className="ok-t"><Icon n="check" s={16} /> {done.n} Einträge importiert{done.skipped ? `, ${done.skipped} übersprungen` : ''}</h3>
          <p className="mut small"><b>Wichtig:</b> Die Exportdatei enthält deine Passwörter im Klartext. Lösche sie jetzt endgültig (auch aus dem Papierkorb und aus Downloads) und leere den Download-Verlauf des Browsers.</p>
          <div><button className="btn primary" onClick={openAudit}><Icon n="shield" s={16} /> Sicherheitscheck öffnen</button></div>
        </section>
      )}

      <section className="card">
        <div className={`dropzone ${over ? 'over' : ''}`}
          onDragOver={e => { e.preventDefault(); e.stopPropagation(); setOver(true) }}
          onDragLeave={() => setOver(false)}
          onDrop={e => { e.preventDefault(); e.stopPropagation(); setOver(false); if (e.dataTransfer.files.length) read(e.dataTransfer.files) }}>
          <Icon n="download" s={30} />
          <b>Exportdatei hierher ziehen</b>
          <span className="mut small">oder</span>
          <button className="btn" onClick={() => input.current?.click()}>Datei wählen …</button>
          <input ref={input} type="file" hidden multiple accept=".csv,.json,.xml,.txt,.conf,.ovpn,text/csv,application/json,text/xml" onChange={e => { if (e.target.files) read(e.target.files); e.target.value = '' }} />
        </div>
        <p className="mut small">Die Datei wird nur hier im Browser gelesen und direkt verschlüsselt im Tresor gespeichert. Sie wird nirgendwohin gesendet.</p>
        <div className="chips">{SOURCES.map(s => <span key={s} className="chip">{s}</span>)}</div>
        <p className="mut small">Nicht lesbar: verschlüsselte Exporte (Bitwarden, Aegis, passwortgeschützte 2FAS-Backups), <code>.kdbx</code>, <code>.1pux</code>. Ein Google-Authenticator-QR-Code muss als Text-Link (<code>otpauth-migration://…</code>) vorliegen, Bilder werden nicht gelesen. Exportiere dort stattdessen als CSV oder JSON (unverschlüsselt) bzw. KeePass als XML.</p>
      </section>
      <BwConnect add={l => { setLoaded(x => [...x, l]); setDone(null) }} say={say} items={items} reload={reload} />

      {loaded.map((l, i) => (
        <section className="card" key={i}>
          <h3><Icon n="file" s={16} /> {l.file} <span className="badge">{l.source}</span></h3>
          <p className="small">{l.items.length} Einträge erkannt</p>
          {l.warnings.map((w, j) => <p key={j} className="warn-t small"><Icon n="warn" s={14} /> {w}</p>)}
        </section>
      ))}

      {plan.length > 0 && (
        <section className="card">
          <h3>Vorschau</h3>
          <div className="tablewrap">
            <table>
              <thead><tr><th>Name</th><th>Benutzer</th><th>Website</th><th>Tags</th><th /></tr></thead>
              <tbody>
                {plan.slice(0, 8).map(({ it, dup }, i) => (
                  <tr key={i} className={dup && skipDup ? 'dim' : ''}>
                    <td><Icon n={it.kind === 'text' ? 'note' : it.kind === 'vpn' ? 'globe' : it.kind === 'passkey' ? 'passkey' : it.kind === 'totp' ? 'clock' : 'key'} s={14} /> {it.name}</td>
                    <td>{it.user}</td><td className="mut">{it.url}</td><td className="mut">{it.tags}</td>
                    <td>{dup ? <span className="badge">Duplikat</span> : it.secret ? <span className="mut">••••••</span> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {plan.length > 8 && <p className="mut small">… und {plan.length - 8} weitere</p>}
          <label className="check"><input type="checkbox" checked={skipDup} onChange={e => setSkipDup(e.target.checked)} /> Duplikate überspringen ({dups} gefunden)</label>
          <label className="check"><input type="checkbox" checked={useTags} onChange={e => setUseTags(e.target.checked)} /> Ordner/Gruppen als Tags übernehmen</label>
          <label className="check"><input type="checkbox" checked={mark} onChange={e => setMark(e.target.checked)} /> Import markieren (Tag <code>import-Datum</code>), damit er sich rückgängig machen lässt</label>
          <div className="actions" style={{ marginTop: 6 }}>
            <button className="btn primary" disabled={busy || todo.length === 0} onClick={run}>
              {busy ? 'Importiere …' : `${todo.length} Einträge importieren`}{!busy && notes > 0 ? ` (${logins} Zugänge, ${notes} Notizen/VPN)` : ''}
            </button>
            <button className="btn" disabled={busy} onClick={() => setLoaded([])}>Verwerfen</button>
          </div>
        </section>
      )}
      <Undo items={items} reload={reload} say={say} />
      <Export items={items} say={say} />
    </div>
  )
}

/** Export für Bitwarden und andere Programme (alle Formate unverschlüsselt, daher mit Bestätigung). */
function Export({ items, say }: { items: Item[]; say: (m: string) => void }) {
  const [ok, setOk] = useState(false)
  const [busy, setBusy] = useState(false)
  const day = new Date().toISOString().slice(0, 10)
  function save(name: string, text: string, type: string) {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  }
  async function run(kind: 'bitwarden' | 'authenticator' | 'lines') {
    setBusy(true)
    try {
      if (kind === 'bitwarden') {
        const content: Record<string, string> = {}
        for (const i of items.filter(x => x.kind === 'text' || x.kind === 'vpn')) content[i.id] = await (await api('GET', `/api/blob/${i.id}`)).text()
        const { data, skipped } = toBitwarden(items, content)
        save(`usbvault-bitwarden-${day}.json`, JSON.stringify(data, null, 2), 'application/json')
        say(`${data.items.length} Einträge exportiert${skipped ? `, ${skipped} Dateien nicht enthalten` : ''}`)
      } else if (kind === 'authenticator') {
        const data = toAuthenticator(items)
        save(`usbvault-authenticator-${day}.json`, JSON.stringify(data, null, 2), 'application/json')
        say(`${data.items.length} Authenticator-Einträge exportiert`)
      } else {
        const text = toOtpLines(items)
        save(`usbvault-otpauth-${day}.txt`, text, 'text/plain')
        say(`${text.trim().split('\n').filter(Boolean).length} otpauth-Links exportiert`)
      }
    } catch (e) { say('Export fehlgeschlagen: ' + (e as Error).message) }
    setBusy(false); setOk(false)
  }
  const off = !ok || busy || items.length === 0
  return (
    <section className="card">
      <h3><Icon n="upload" s={16} /> Export</h3>
      <p className="mut small"><b>Bitwarden-JSON:</b> Logins, Authenticator, Passkeys, Notizen, VPN-Konfigurationen (Import in Bitwarden: Tresor → Werkzeuge → Tresor importieren → „Bitwarden (json)“). <b>Authenticator-JSON:</b> nur die 2FA-Einträge, für Bitwarden Authenticator (Einstellungen → Importieren). <b>otpauth-Liste:</b> ein Link pro Zeile für andere Apps. Dateien aus dem Tresor sind nicht enthalten. Eine direkte Synchronisation mit dem Bitwarden-Server gibt es nicht, der Tresor bleibt offline.</p>
      <div className="notice bad"><Icon n="warn" s={16} /><span><b>Alle Exportdateien sind NICHT verschlüsselt</b> und enthalten Passwörter bzw. 2FA-Secrets im Klartext. Speichere sie nur kurz, importiere sie und lösche sie danach endgültig.</span></div>
      <label className="check"><input type="checkbox" checked={ok} onChange={e => setOk(e.target.checked)} /> Ich verstehe das und möchte unverschlüsselte Dateien erzeugen.</label>
      <div className="row">
        <button className="btn danger" disabled={off} onClick={() => run('bitwarden')}>Bitwarden-JSON</button>
        <button className="btn danger" disabled={off} onClick={() => run('authenticator')}>Authenticator-JSON</button>
        <button className="btn danger" disabled={off} onClick={() => run('lines')}>otpauth-Liste (.txt)</button>
      </div>
    </section>
  )
}

interface BwState { status?: string; email?: string; server?: string }
interface BwCli { found: boolean; bundled: boolean; version: string | null; path: string; login?: string | null; email?: string | null; remembered?: boolean; sso?: string; sso_message?: string | null; pw?: string; pw_kind?: string | null; pw_message?: string | null }

/** Lokale Verbindung zum Bitwarden-CLI (`bw serve`): Einträge lesen und in die Importvorschau laden. Experimentell. */
function BwConnect({ add, say, items, reload }: { add: (l: Loaded) => void; say: (m: string) => void; items: Item[]; reload: () => Promise<void> }) {
  const [port, setPort] = useState('8087')
  const [cli, setCli] = useState<BwCli | null>(null)
  const [st, setSt] = useState<BwState | null>(null)
  const [pw, setPw] = useState('')
  const [cid, setCid] = useState(''); const [csec, setCsec] = useState(''); const [srv, setSrv] = useState('')
  const [how, setHow] = useState<'apikey' | 'password' | 'sso'>('apikey')
  const [otp, setOtp] = useState('')
  const [mail, setMail] = useState(''); const [lpw, setLpw] = useState(''); const [meth, setMeth] = useState(''); const [org, setOrg] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [selId, setSelId] = useState('')
  const saved = items.filter(x => x.kind === 'bitwarden')
  // Gespeicherten Zugang in das Formular laden (Master-Passwort und 2FA-Code werden nie gespeichert)
  const pick = (id: string) => {
    setSelId(id)
    const s = saved.find(x => x.id === id); if (!s) return
    const m = (s.extra?.method as 'apikey' | 'password' | 'sso') || 'apikey'
    setHow(m); setSrv(s.url); setMsg('')
    if (m === 'apikey') { setCid(s.user); setCsec(s.secret) }
    if (m === 'password') { setMail(s.user); setMeth(s.extra?.twofa ?? ''); setLpw('') }
    if (m === 'sso') setOrg(s.extra?.identifier ?? '')
  }
  useEffect(() => { if (saved.length === 1 && !selId && !cid && !mail && !org) pick(saved[0].id) }, [saved.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const call = async (op: string, extra: object = {}) => (await api('POST', `/api/bw/${op}`, JSON.stringify({ port: Number(port) || 8087, ...extra }))).json()
  const guard = async (f: () => Promise<void>) => { setBusy(true); setMsg(''); try { await f() } catch (e) { setMsg((e as Error).message) } setBusy(false) }
  useEffect(() => { call('cli').then(setCli).catch(() => setCli(null)) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Verbindung prüfen; läuft bw serve noch nicht, wird es automatisch gestartet (sofern angemeldet)
  const connectInner = async () => {
    try { setSt(await call('status')) }
    catch (e) {
      if (!/nicht erreichbar/.test((e as Error).message)) { setSt(null); throw e }
      await call('start'); setSt(await call('status'))
    }
  }
  const connect = () => guard(connectInner)
  const start = () => guard(async () => { await call('start'); setSt(await call('status')) })
  const hasCreds = how === 'apikey' ? !!(cid && csec) : how === 'password' ? !!mail : true
  const saveCreds = () => guard(async () => {
    const label = how === 'apikey' ? cid : how === 'password' ? mail : org || 'SSO'
    const body = { kind: 'bitwarden', name: `Bitwarden (${label})`, user: how === 'apikey' ? cid : how === 'password' ? mail : '', secret: how === 'apikey' ? csec : '', url: srv,
      extra: { method: how, twofa: how === 'password' ? meth : '', identifier: how === 'sso' ? org : '' } }
    const old = saved.find(x => x.id === selId)
    if (old) await api('PUT', `/api/item/${old.id}`, JSON.stringify({ ...old, ...body }))
    else setSelId((await (await api('POST', '/api/item', JSON.stringify(body))).json()).id)
    await reload(); say('Zugang im verschlüsselten Tresor gespeichert')
  })
  const afterLogin = async (r: { ok: boolean; message?: string }) => {
    setMsg(r.ok ? '' : r.message || 'Anmeldung fehlgeschlagen')
    if (r.ok) { say('Bei Bitwarden angemeldet'); setCli(await call('cli')); await connectInner() }
  }
  const login = () => guard(async () => { const r = await call('login', { client_id: cid, client_secret: csec, server: srv }); setCsec(''); await afterLogin(r) })
  // E-Mail + Passwort: ein bw-Prozess läuft im Hintergrund und fragt bei Bedarf nach einem Code (Zwei-Faktor oder neues Gerät)
  const loginPw = () => guard(async () => { await call('login_password', { email: mail, password: lpw, method: meth, server: srv }); setLpw(''); setOtp(''); setCli(await call('cli')) })
  const sendOtp = () => guard(async () => { await call('login_code', { code: otp }); setOtp(''); setCli(await call('cli')) })
  const loginSso = () => guard(async () => { await call('login_sso', { identifier: org, server: srv }); setCli(await call('cli')) })
  const cancelSso = () => guard(async () => { await call('login_cancel'); setOtp(''); setCli(await call('cli')) })
  // SSO läuft im Browser: Status abfragen, bis es fertig ist
  useEffect(() => {
    if (cli?.sso !== 'running' && cli?.pw !== 'running' && cli?.pw !== 'needs_code') return
    const t = setInterval(() => { call('cli').then(c => { setCli(c); if (c.sso === 'done') say('Per SSO bei Bitwarden angemeldet'); if (c.pw === 'done') say('Bei Bitwarden angemeldet'); if (c.pw === 'done' || c.sso === 'done') connect() }).catch(() => {}) }, 1200)
    return () => clearInterval(t)
  }, [cli?.sso, cli?.pw]) // eslint-disable-line react-hooks/exhaustive-deps
  const unlock = () => guard(async () => {
    const r = await call('unlock', { password: pw }); setPw('')
    if (!r.ok) setMsg(r.message || 'Entsperren fehlgeschlagen'); setSt(await call('status'))
  })
  const pull = () => guard(async () => {
    const d = await call('items')
    const p = parseImport(JSON.stringify({ encrypted: false, folders: d.folders, items: d.items }))
    add({ file: `Bitwarden (bw serve${st?.email ? ', ' + st.email : ''})`, ...p }); say(`${p.items.length} Einträge aus Bitwarden geladen. bw serve wurde wieder gesperrt.`)
    setSt(await call('status'))
  })
  return (
    <section className="card">
      <h3><Icon n="globe" s={16} /> Bitwarden verbinden <span className="badge">lokal · experimentell</span></h3>
      <p className="mut small">Liest deinen Bitwarden-Tresor über das <b>Bitwarden-CLI</b> (<code>bw serve</code>, nur auf diesem Rechner). Es wird nichts in Bitwarden verändert. Dein Master-Passwort geht nur an dein lokales <code>bw</code> und wird nicht gespeichert. Nach dem Laden wird <code>bw serve</code> wieder gesperrt.</p>
      {cli && !cli.found && (
        <div className="notice"><Icon n="warn" s={16} /><span><b>Das Bitwarden-CLI fehlt.</b> Lege die offizielle Datei <code>bw</code> (Windows: <code>bw.exe</code>) in den Ordner <code>usbvault/tools/</code> neben dem Programm auf dem Stick. Quelle: <code>github.com/bitwarden/clients/releases</code> (Release <code>cli-v…</code>, Datei <code>bw-oss-linux-….zip</code> bzw. <code>bw-oss-windows-….zip</code>) oder installiere es im System. Dann diese Seite neu laden.</span></div>
      )}
      {cli?.found && <p className="small ok-t"><Icon n="check" s={14} /> Bitwarden-CLI {cli.version} {cli.bundled ? '(vom Stick)' : '(im System)'}</p>}
      {cli?.found && <p className="small">{cli.login === 'unauthenticated' ? <><b className="warn-t" style={{ display: 'inline' }}>Noch nicht bei Bitwarden angemeldet.</b> Schritt 1: unten anmelden (API-Schlüssel, E-Mail + Passwort oder SSO). Schritt 2: <code>bw serve</code> starten, entsperren, laden.</> : cli.login ? <>Angemeldet{cli.email ? <> als <b>{cli.email}</b></> : null}. Weiter mit <code>bw serve</code> starten, entsperren, laden.</> : null}</p>}
      {cli?.found && (
        <div className="stack" style={{ gap: 6 }}>
          <label className="check"><input type="checkbox" checked={!!cli.remembered} disabled={busy} onChange={e => guard(async () => { await call('remember', { on: e.target.checked }); setCli(await call('cli')) })} />
            Anmeldung dauerhaft merken (verschlüsselt in deinem Tresor)</label>
          <p className="mut small" style={{ margin: 0 }}>{cli.remembered
            ? 'Beim nächsten Start bist du bei Bitwarden noch angemeldet und gibst nur dein Bitwarden-Master-Passwort zum Entsperren ein. Bei E-Mail-Anmeldung entfällt die Code-Mail. Der Zustand liegt nur verschlüsselt im Tresor, nicht im Klartext auf dem Stick.'
            : 'Ohne diese Option meldest du dich bei jedem Start neu an, bei E-Mail-Anmeldung samt neuem Code per Mail. Erst anmelden, dann wird die Anmeldung gesichert.'}</p>
          {(cli.remembered || (cli.login && cli.login !== 'unauthenticated')) && <div><button className="btn danger" disabled={busy} onClick={() => guard(async () => { await call('forget'); setSt(null); setCli(await call('cli')); say('Abgemeldet und vergessen') })}>Abmelden und vergessen</button></div>}
        </div>
      )}
      {cli?.found && (
        <details open={cli.login === 'unauthenticated' || undefined}>
          <summary className="small">Bei Bitwarden anmelden (ohne Terminal)</summary>
          <div className="stack" style={{ marginTop: 10 }}>
            {saved.length > 0 && (
              <label style={{ margin: 0 }}>Gespeicherter Zugang
                <select value={selId} onChange={e => pick(e.target.value)} style={{ width: '100%' }}>
                  <option value="">– neu eingeben –</option>
                  {saved.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select></label>
            )}
            <div className="tabs3" role="tablist" aria-label="Anmeldeart">
              {([['apikey', 'API-Schlüssel'], ['password', 'E-Mail + Passwort'], ['sso', 'SSO']] as const).map(([k, l]) => (
                <button key={k} role="tab" aria-selected={how === k} className={how === k ? 'on' : ''} onClick={() => { setHow(k); setMsg('') }}>{l}</button>
              ))}
            </div>
            <p className="mut small">Der Anmeldezustand liegt in einem geschützten Temp-Ordner dieses Rechners (nicht auf dem Stick) und wird beim Beenden gelöscht; nach einem Absturz räumt der nächste Start ihn weg. Wenn du „Anmeldung dauerhaft merken“ wählst, wird er zusätzlich verschlüsselt in deinem Tresor abgelegt. Bei einem EU-Konto: Server <code>https://vault.bitwarden.eu</code>.</p>
            {how === 'apikey' && <>
              <p className="mut small"><b>Empfohlen.</b> Den persönlichen API-Schlüssel findest du in der Bitwarden-Web-App unter <b>Einstellungen → Sicherheit → Schlüssel → „API-Schlüssel anzeigen“</b> (englisch: Settings → Security → Keys → View API key), dort wird dein Master-Passwort abgefragt. Du brauchst <code>client_id</code> (beginnt mit <code>user.</code>) und <code>client_secret</code>. Der Schlüssel ersetzt dein Master-Passwort nicht, das brauchst du danach zum Entsperren. Er funktioniert auch bei FIDO2 oder Duo als Zwei-Faktor.</p>
              <input placeholder="client_id (user.…)" value={cid} onChange={e => setCid(e.target.value)} autoComplete="off" spellCheck={false} />
              <input type="password" placeholder="client_secret" value={csec} onChange={e => setCsec(e.target.value)} autoComplete="off" />
            </>}
            {how === 'password' && <>
              <p className="mut small">Anmeldung mit E-Mail-Adresse und Master-Passwort. Das Passwort geht nur über eine Umgebungsvariable an dein lokales <code>bw</code>, nie in die Befehlszeile. Verlangt Bitwarden einen Code (Zwei-Faktor oder Bestätigung eines neuen Geräts), erscheint hier ein Eingabefeld. Es wird <b>nur eine E-Mail</b> verschickt. Klicke nicht erneut auf „Anmelden“, das würde einen neuen Code auslösen und den alten ungültig machen. FIDO2 und Duo kann das CLI nicht, nimm dafür den API-Schlüssel.</p>
              <input type="email" placeholder="E-Mail-Adresse" value={mail} onChange={e => setMail(e.target.value)} autoComplete="off" spellCheck={false} />
              <input type="password" placeholder="Master-Passwort" value={lpw} onChange={e => setLpw(e.target.value)} autoComplete="off" />
              <label style={{ margin: 0 }}>Zwei-Faktor-Art (nur falls dein Konto Zwei-Faktor nutzt)
                <select value={meth} onChange={e => setMeth(e.target.value)}>
                  <option value="">Keine / weiß ich nicht</option><option value="0">Authenticator-App</option><option value="1">E-Mail-Code</option><option value="3">YubiKey (OTP)</option>
                </select></label>
              {cli.pw === 'running' && <p className="small"><b>Melde bei Bitwarden an …</b> Das kann einige Sekunden dauern.</p>}
              {cli.pw === 'needs_code' && (
                <div className="notice ok" style={{ alignItems: 'stretch', flexDirection: 'column' }}>
                  <span><b>{cli.pw_kind === 'device' ? 'Bitwarden hat dir einen Code per E-Mail geschickt (Bestätigung eines neuen Geräts).' : 'Bitwarden verlangt deinen Zwei-Faktor-Code.'}</b> Trage ihn hier ein. Es wurde nur <b>eine</b> E-Mail verschickt, öffne die neueste.</span>
                  <div className="inline" style={{ marginTop: 8 }}>
                    <input autoFocus value={otp} onChange={e => setOtp(e.target.value.replace(/\s/g, ''))} onKeyDown={e => { if (e.key === 'Enter' && otp && !busy) sendOtp() }} inputMode="numeric" placeholder="Code" autoComplete="off" />
                    <button className="btn primary" disabled={busy || !otp} onClick={sendOtp}>Code senden</button>
                  </div>
                </div>
              )}
              {cli.pw === 'failed' && <div className="err" role="alert">Anmeldung fehlgeschlagen{cli.pw_message ? `: ${cli.pw_message}` : ''}</div>}
            </>}
            {how === 'sso' && <>
              <p className="mut small">Anmeldung über deine Firma (Single Sign-On). <code>bw</code> öffnet dafür den Browser. Gib die Organisationskennung an, falls bekannt. Danach brauchst du zum Entsperren trotzdem dein Master-Passwort. Nicht möglich bei Konten, die über vertrauenswürdige Geräte beigetreten sind.</p>
              <input placeholder="Organisationskennung (optional)" value={org} onChange={e => setOrg(e.target.value)} autoComplete="off" spellCheck={false} />
              {cli.sso === 'running' && <p className="small"><b>Warte auf die Anmeldung im Browser …</b> Schließe sie dort ab.</p>}
              {cli.sso === 'failed' && <div className="err" role="alert">SSO-Anmeldung nicht abgeschlossen{cli.sso_message ? `: ${cli.sso_message}` : ''}</div>}
            </>}
            <input placeholder="Server (optional, z. B. https://vault.bitwarden.eu)" value={srv} onChange={e => setSrv(e.target.value)} autoComplete="off" spellCheck={false} />
            <div className="row">
              {how === 'apikey' && <button className="btn primary" disabled={busy || !cid || !csec} onClick={login}>Anmelden</button>}
              {how === 'password' && (cli.pw === 'running' || cli.pw === 'needs_code'
                ? <button className="btn" disabled={busy} onClick={cancelSso}>Abbrechen</button>
                : <button className="btn primary" disabled={busy || !mail || !lpw} onClick={loginPw}>Anmelden</button>)}
              {how === 'sso' && (cli.sso === 'running'
                ? <button className="btn" disabled={busy} onClick={cancelSso}>Abbrechen</button>
                : <button className="btn primary" disabled={busy} onClick={loginSso}>Mit SSO anmelden</button>)}
              <button className="btn" disabled={busy || !hasCreds} onClick={saveCreds} title="Verschlüsselt in deinem Tresor speichern (ohne Master-Passwort und 2FA-Code)">{selId ? 'Zugang aktualisieren' : 'Zugang im Tresor speichern'}</button>
            </div>
          </div>
        </details>
      )}
      <div className="row">
        <label style={{ margin: 0, width: 110 }}>Port<input value={port} onChange={e => setPort(e.target.value.replace(/\D/g, ''))} inputMode="numeric" /></label>
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
          <button className="btn" disabled={busy || cli?.login === 'unauthenticated'} onClick={connect}>{busy ? 'Verbinde …' : 'Verbindung prüfen'}</button>
          <button className="btn" disabled={busy || cli?.found === false || cli?.login === 'unauthenticated'} onClick={start} title={cli?.login === 'unauthenticated' ? 'Erst mit dem API-Schlüssel anmelden' : undefined}>bw serve starten</button>
        </div>
      </div>
      {st && <p className="small">Status: <b>{{ unlocked: 'entsperrt', locked: 'gesperrt', unauthenticated: 'nicht angemeldet' }[st.status ?? ''] ?? st.status ?? 'unbekannt'}</b>{st.email ? ` · ${st.email}` : ''}{st.server ? ` · ${st.server}` : ''}</p>}
      {st?.status === 'locked' && (
        <div className="inline"><input type="password" placeholder="Bitwarden-Master-Passwort" value={pw} onChange={e => setPw(e.target.value)} autoComplete="off" />
          <button className="btn" disabled={busy || !pw} onClick={unlock}>Entsperren</button></div>
      )}
      {msg && <div className="err" role="alert">{msg}</div>}
      {st?.status === 'unlocked' && <div><button className="btn primary" disabled={busy} onClick={pull}>{busy ? 'Lade …' : 'Tresor aus Bitwarden laden'}</button></div>}
    </section>
  )
}

/** Frühere Importe (Tag import-…) in den Papierkorb zurückholen. */
function Undo({ items, reload, say }: { items: Item[]; reload: () => Promise<void>; say: (m: string, a?: { label: string; run: () => void }) => void }) {
  const [busy, setBusy] = useState(false)
  const groups = useMemo(() => {
    const m = new Map<string, Item[]>()
    items.forEach(i => i.tags.split(',').map(t => t.trim()).filter(t => t.startsWith('import-')).forEach(t => m.set(t, [...(m.get(t) ?? []), i])))
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 5)
  }, [items])
  if (!groups.length) return null
  async function undo(tag: string, list: Item[]) {
    if (!confirm(`${list.length} Einträge dieses Imports in den Papierkorb verschieben? Du kannst sie dort wiederherstellen.`)) return
    setBusy(true)
    try { for (const it of list) await api('DELETE', `/api/item/${it.id}`); await reload(); say(`${list.length} Einträge in den Papierkorb verschoben (${tag})`) }
    catch (e) { say('Fehlgeschlagen: ' + (e as Error).message) }
    setBusy(false)
  }
  return (
    <section className="card">
      <h3><Icon n="undo" s={16} /> Importe rückgängig machen</h3>
      <p className="mut small">Importierte Einträge tragen den Tag <code>import-Datum</code>. Hier holst du einen ganzen Import wieder aus dem Tresor (er landet im Papierkorb).</p>
      {groups.map(([tag, list]) => (
        <div key={tag} className="line" style={{ cursor: 'default' }}>
          <Icon n="tag" s={15} /> <span><b style={{ fontWeight: 600 }}>{tag}</b> <small className="mut">· {list.length} Einträge</small></span>
          <button className="btn danger" style={{ marginLeft: 'auto' }} disabled={busy} onClick={() => undo(tag, list)}>Rückgängig</button>
        </div>
      ))}
    </section>
  )
}
