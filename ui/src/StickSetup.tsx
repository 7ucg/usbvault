import { useCallback, useEffect, useState } from 'react'
import Icon from './Icon'
import { api, fmtSize, getJson } from './lib'

interface Part { path: string; label: string; mounts: string[] }
interface Stick { path: string; size: number; model: string; parts: Part[]; contents: string[]; is_self: boolean }
interface List { linux: boolean; sticks: Stick[]; error?: string }

/** Assistent: USB-Stick auswählen, bestätigen, formatieren (exFAT) und das Programm installieren. */
export default function StickSetup({ onClose }: { onClose?: () => void }) {
  const [list, setList] = useState<List | null>(null)
  const [sel, setSel] = useState<Stick | null>(null)
  const [saved, setSaved] = useState(false)
  const [word, setWord] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [done, setDone] = useState<string[] | null>(null)

  const refresh = useCallback(() => { setErr(''); getJson<List>('/api/setup/sticks').then(setList) }, [])
  useEffect(refresh, [refresh])

  async function run() {
    if (!sel) return
    setBusy(true); setErr('')
    try {
      const r = await (await api('POST', '/api/setup/format', JSON.stringify({ dev: sel.path, confirm: word }))).json()
      setDone(r.log)
    } catch (e) { setErr((e as Error).message) }
    setBusy(false)
  }

  if (done) return (
    <div className="stack">
      <h3 className="ok-t"><Icon n="check" s={18} /> Stick ist eingerichtet</h3>
      <p>Auf dem Stick liegt jetzt der Ordner <code>usbvault</code> mit dem Programm. Öffne den Stick im Dateimanager und starte dort <code>usbvault-linux.com</code> (Linux) bzw. <code>usbvault.exe</code> (Windows). Beim ersten Start legst du dein Master-Passwort fest.</p>
      <p className="mut small">Schließe dieses Programm jetzt (Beenden) und starte es vom Stick.</p>
      <details><summary className="mut small">Protokoll</summary><pre>{done.join('\n')}</pre></details>
      {onClose && <div><button className="btn" onClick={onClose}>Fertig</button></div>}
    </div>
  )

  if (list && !list.linux) return (
    <div className="stack">
      <h3><Icon n="upload" s={18} /> Stick einrichten</h3>
      <p>Die automatische Einrichtung gibt es bisher nur unter Linux. Manuell geht es so:</p>
      <ol className="small"><li>Stick im Explorer rechtsklicken → <b>Formatieren</b> → Dateisystem <b>exFAT</b>.</li><li>Auf dem Stick einen Ordner <code>usbvault</code> anlegen.</li><li><code>usbvault.exe</code> hineinkopieren und von dort starten.</li></ol>
      {onClose && <div><button className="btn" onClick={onClose}>Zurück</button></div>}
    </div>
  )

  if (sel) {
    const ok = saved && word === 'FORMATIEREN' && !busy
    return (
      <div className="stack">
        <h3 className="bad"><Icon n="warn" s={18} /> {sel.model || 'USB-Stick'} ({fmtSize(sel.size)}) formatieren</h3>
        <p><b>Alle Daten auf diesem Stick werden endgültig gelöscht.</b> Das lässt sich nicht rückgängig machen.</p>
        {sel.contents.length > 0 && <div><span className="mut small">Das geht verloren:</span><div className="chips">{sel.contents.map(c => <span key={c} className="chip bad-chip">{c}</span>)}</div></div>}
        <label className="check"><input type="checkbox" checked={saved} onChange={e => setSaved(e.target.checked)} /> Ich habe gesichert, was ich behalten möchte.</label>
        <label>Zur Bestätigung <b>FORMATIEREN</b> eintippen<input value={word} onChange={e => setWord(e.target.value)} autoComplete="off" spellCheck={false} /></label>
        <p className="mut small">Danach erscheint das Passwort-Fenster deines Systems (Administrator-Freigabe). Der Stick wird mit exFAT formatiert, das läuft unter Windows, Linux und macOS.</p>
        <div className="err" role="alert">{err}</div>
        <div className="row">
          <button className="btn danger" disabled={!ok} onClick={run}>{busy ? 'Richte ein … (Passwort-Fenster beachten)' : 'Formatieren und einrichten'}</button>
          <button className="btn" disabled={busy} onClick={() => { setSel(null); setSaved(false); setWord(''); setErr('') }}>Zurück</button>
        </div>
      </div>
    )
  }

  return (
    <div className="stack">
      <h3><Icon n="upload" s={18} /> USB-Stick einrichten</h3>
      <p className="mut small">Formatiert einen Stick (exFAT) und installiert das Programm darauf. Es werden nur USB-Sticks angeboten, keine Systemlaufwerke.</p>
      {!list && <p className="mut">Suche Sticks …</p>}
      {list?.error && <p className="err">{list.error}</p>}
      {list && list.sticks.length === 0 && !list.error && <p className="mut">Kein USB-Stick gefunden. Stecke einen ein und aktualisiere.</p>}
      {list?.sticks.map(s => (
        <button key={s.path} className="stickcard" disabled={s.is_self} onClick={() => setSel(s)}>
          <Icon n="upload" s={22} />
          <span className="grow">
            <b>{s.model || s.path}</b> <span className="mut">· {fmtSize(s.size)} · {s.path}</span>
            <small className="mut" style={{ display: 'block' }}>{s.parts.map(p => p.label || p.path).join(', ')}{s.contents.length ? ' · Inhalt: ' + s.contents.join(', ') : ''}</small>
            {s.is_self && <small className="warn-t">Das Programm läuft von diesem Stick. Starte es von der Festplatte, um ihn einzurichten.</small>}
          </span>
        </button>
      ))}
      <div className="row"><button className="btn" onClick={refresh}><Icon n="refresh" s={16} /> Aktualisieren</button>{onClose && <button className="btn" onClick={onClose}>Zurück</button>}</div>
    </div>
  )
}
