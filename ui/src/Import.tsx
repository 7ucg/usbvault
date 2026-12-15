import { useMemo, useRef, useState } from 'react'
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
        const chunk = todo.slice(i, i + 500).map(t => ({ ...t, tags: useTags ? t.tags : '' }))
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
      <BwConnect add={l => { setLoaded(x => [...x, l]); setDone(null) }} say={say} />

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
          <div className="actions" style={{ marginTop: 6 }}>
            <button className="btn primary" disabled={busy || todo.length === 0} onClick={run}>
              {busy ? 'Importiere …' : `${todo.length} Einträge importieren`}{!busy && notes > 0 ? ` (${logins} Zugänge, ${notes} Notizen/VPN)` : ''}
            </button>
            <button className="btn" disabled={busy} onClick={() => setLoaded([])}>Verwerfen</button>
          </div>
        </section>
      )}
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

/** Lokale Verbindung zum Bitwarden-CLI (`bw serve`): Einträge lesen und in die Importvorschau laden. Experimentell. */
function BwConnect({ add, say }: { add: (l: Loaded) => void; say: (m: string) => void }) {
  const [port, setPort] = useState('8087')
  const [st, setSt] = useState<BwState | null>(null)
  const [pw, setPw] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const call = async (op: string, extra: object = {}) => (await api('POST', `/api/bw/${op}`, JSON.stringify({ port: Number(port), ...extra }))).json()
  const guard = async (f: () => Promise<void>) => { setBusy(true); setMsg(''); try { await f() } catch (e) { setMsg((e as Error).message) } setBusy(false) }
  const check = () => guard(async () => { try { setSt(await call('status')) } catch (e) { setSt(null); throw e } })
  const start = () => guard(async () => { await call('start'); setSt(await call('status')) })
  const unlock = () => guard(async () => {
    const r = await call('unlock', { password: pw }); setPw('')
    if (!r.ok) setMsg(r.message || 'Entsperren fehlgeschlagen'); setSt(await call('status'))
  })
  const pull = () => guard(async () => {
    const d = await call('items')
    const p = parseImport(JSON.stringify({ encrypted: false, folders: d.folders, items: d.items }))
    add({ file: `Bitwarden (bw serve${st?.email ? ', ' + st.email : ''})`, ...p }); say(`${p.items.length} Einträge aus Bitwarden geladen`)
  })
  return (
    <section className="card">
      <h3><Icon n="globe" s={16} /> Bitwarden verbinden <span className="badge">lokal · experimentell</span></h3>
      <p className="mut small">Liest deinen Bitwarden-Tresor über das <b>Bitwarden-CLI</b> (<code>bw serve</code>, nur auf diesem Rechner, Standard-Port 8087). Es wird nichts in Bitwarden verändert. Einmalig nötig: Bitwarden-CLI installieren (bitwarden.com/help/cli) und <code>bw login</code> ausführen. Danach kann der Knopf unten <code>bw serve</code> starten. Dein Bitwarden-Master-Passwort geht nur an dein lokales <code>bw</code> und wird nicht gespeichert.</p>
      <div className="row">
        <label style={{ margin: 0, width: 110 }}>Port<input value={port} onChange={e => setPort(e.target.value.replace(/\D/g, ''))} inputMode="numeric" /></label>
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
          <button className="btn" disabled={busy} onClick={check}>Verbindung prüfen</button>
          <button className="btn" disabled={busy} onClick={start}>bw serve starten</button>
        </div>
      </div>
      {st && <p className="small">Status: <b>{{ unlocked: 'entsperrt', locked: 'gesperrt', unauthenticated: 'nicht angemeldet (bw login)' }[st.status ?? ''] ?? st.status ?? 'unbekannt'}</b>{st.email ? ` · ${st.email}` : ''}{st.server ? ` · ${st.server}` : ''}</p>}
      {st?.status === 'locked' && (
        <div className="inline"><input type="password" placeholder="Bitwarden-Master-Passwort" value={pw} onChange={e => setPw(e.target.value)} autoComplete="off" />
          <button className="btn" disabled={busy || !pw} onClick={unlock}>Entsperren</button></div>
      )}
      {msg && <div className="err" role="alert">{msg}</div>}
      {st?.status === 'unlocked' && <div><button className="btn primary" disabled={busy} onClick={pull}>{busy ? 'Lade …' : 'Tresor aus Bitwarden laden'}</button></div>}
    </section>
  )
}
