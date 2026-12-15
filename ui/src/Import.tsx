import { useMemo, useRef, useState } from 'react'
import Icon from './Icon'
import { dupKey, parseImport, type Imp } from './importers'
import { api, type Item } from './lib'

interface Loaded { file: string; source: string; items: Imp[]; warnings: string[] }

const SOURCES = ['Bitwarden (JSON, CSV)', 'Google Passwort-Manager / Chrome / Edge (CSV)', 'Firefox (CSV)', 'LastPass (CSV)', '1Password (CSV)',
  'KeePass / KeePassXC (CSV, XML)', 'Proton Pass (CSV)', 'Dashlane (CSV)', 'andere CSV- und JSON-Listen']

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
      const p = parseImport(await f.text())
      out.push({ file: f.name, ...p })
    }
    setLoaded(l => [...l, ...out]); setDone(null)
  }

  // Duplikate gegen den Tresor und innerhalb des Imports erkennen
  const plan = useMemo(() => {
    const seenPw = new Set(items.filter(i => i.kind === 'password').map(dupKey))
    const seenTx = new Set(items.filter(i => i.kind === 'text').map(i => i.name.trim().toLowerCase()))
    return loaded.flatMap(l => l.items).map(it => {
      const k = it.kind === 'text' ? it.name.trim().toLowerCase() : dupKey(it)
      const seen = it.kind === 'text' ? seenTx : seenPw
      const dup = seen.has(k); seen.add(k)
      return { it, dup }
    })
  }, [loaded, items])

  const todo = plan.filter(p => !(skipDup && p.dup)).map(p => p.it)
  const dups = plan.filter(p => p.dup).length
  const logins = todo.filter(i => i.kind === 'password').length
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
      <h2>Importieren</h2>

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
          <input ref={input} type="file" hidden multiple accept=".csv,.json,.xml,.txt,text/csv,application/json,text/xml" onChange={e => { if (e.target.files) read(e.target.files); e.target.value = '' }} />
        </div>
        <p className="mut small">Die Datei wird nur hier im Browser gelesen und direkt verschlüsselt im Tresor gespeichert. Sie wird nirgendwohin gesendet.</p>
        <div className="chips">{SOURCES.map(s => <span key={s} className="chip">{s}</span>)}</div>
        <p className="mut small">Nicht lesbar: verschlüsselte Exporte (z. B. Bitwarden „verschlüsselt“), <code>.kdbx</code>, <code>.1pux</code>. Exportiere dort stattdessen als CSV oder JSON (unverschlüsselt) bzw. KeePass als XML.</p>
      </section>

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
                    <td>{it.kind === 'text' ? <Icon n="note" s={14} /> : <Icon n="key" s={14} />} {it.name}</td>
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
              {busy ? 'Importiere …' : `${todo.length} Einträge importieren`}{!busy && notes > 0 ? ` (${logins} Logins, ${notes} Notizen)` : ''}
            </button>
            <button className="btn" disabled={busy} onClick={() => setLoaded([])}>Verwerfen</button>
          </div>
        </section>
      )}
    </div>
  )
}
