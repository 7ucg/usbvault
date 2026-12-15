import { useEffect, useState } from 'react'
import qrcode from 'qrcode-generator'
import Icon from './Icon'
import { api, getJson } from './lib'

interface LanInfo { on: boolean; port: number | null; urls: string[]; fp: string | null; auto: boolean; ips: number; port_wanted: number }

function Qr({ text }: { text: string }) {
  let svg = ''
  try { const q = qrcode(0, 'M'); q.addData(text); q.make(); svg = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }) } catch { /* zu lang */ }
  return <div className="qr netqr" aria-label={`QR-Code für ${text}`} dangerouslySetInnerHTML={{ __html: svg }} />
}

/** Zugang aus dem lokalen Netzwerk (HTTPS). Nur am Gerät selbst einstellbar. */
export default function Net({ say }: { say: (m: string) => void }) {
  const [i, setI] = useState<LanInfo | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { getJson<LanInfo>('/api/lan').then(setI).catch(() => {}) }, [])

  async function act(path: string, body?: string, ok?: string) {
    setBusy(true)
    try { setI(await (await api('POST', path, body)).json()); if (ok) say(ok) }
    catch (e) { say('Netzwerk: ' + (e as Error).message) }
    setBusy(false)
  }
  const copy = (t: string) => navigator.clipboard?.writeText(t).then(() => say('Adresse kopiert'), () => say('Kopieren nicht möglich'))

  return (
    <section className="card">
      <h3><Icon n="globe" s={16} /> Zugriff im Netzwerk {i?.on && <span className="badge on">an</span>}</h3>
      <p className="mut small" style={{ margin: 0 }}>Öffne den Tresor von Handy, Tablet oder anderen Computern im selben WLAN oder LAN, solange dieses Programm hier läuft. Die Verbindung ist per HTTPS verschlüsselt. Der Tresor selbst bleibt auf dem Stick.</p>
      {!i ? <p className="mut small">…</p> : !i.on ? <>
        {i.ips === 0 && <p className="warn-t small"><Icon n="warn" s={14} /> Kein privates Netzwerk gefunden. Verbinde WLAN oder Kabel.</p>}
        <div><button className="btn primary" disabled={busy || i.ips === 0} onClick={() => act('/api/lan/enable', undefined, 'Netzwerk-Zugriff ist an')}>Im Netzwerk freigeben</button></div>
      </> : <>
        <div className="netlist">
          {i.urls.map(u => <div key={u} className="netrow"><code>{u}</code><button className="btn" onClick={() => copy(u)}><Icon n="copy" s={14} /> Kopieren</button></div>)}
        </div>
        {i.urls[0] && <div className="netqrbox"><Qr text={i.urls[0]} /><span className="mut small">Mit der Handy-Kamera scannen, um die erste Adresse zu öffnen.</span></div>}
        <div>
          <b className="small">Fingerabdruck des Zertifikats</b>
          <p className="mono small" style={{ margin: '4px 0', wordBreak: 'break-all' }}>{i.fp}</p>
          <p className="mut small" style={{ margin: 0 }}>Beim ersten Öffnen warnt der Browser vor dem Zertifikat, weil es nur für diesen Tresor erzeugt wurde. Vergleiche den Fingerabdruck in den Zertifikatdetails des Browsers mit diesem Wert und bestätige die Ausnahme nur, wenn er stimmt.</p>
        </div>
        <div className="actions"><button className="btn" disabled={busy} onClick={() => act('/api/lan/disable', undefined, 'Netzwerk-Zugriff ist aus')}>Ausschalten</button></div>
      </>}
      <label className="check"><input type="checkbox" checked={!!i?.auto} disabled={!i || busy} onChange={e => act('/api/lan/auto', JSON.stringify({ a: e.target.checked ? '1' : '0' }))} /> Nach dem Entsperren an diesem Gerät automatisch einschalten</label>
      <details>
        <summary>Sicherheit und Hinweise</summary>
        <ul className="small" style={{ paddingLeft: 18, display: 'grid', gap: 4 }}>
          <li>Jeder im selben Netzwerk sieht die Anmeldeseite. Schutz bieten das Master-Passwort und eine wachsende Wartezeit nach Fehlversuchen. Schalte das nie in öffentlichen WLANs (Café, Hotel) ein.</li>
          <li>Nur Geräte aus privaten Netzen werden angenommen. Stick einrichten, Beenden und Bitwarden-Anbindung gibt es über das Netzwerk nicht, und einen neuen Tresor kann man nur an diesem Gerät anlegen.</li>
          <li>„Sperren“ sperrt den Tresor für alle Geräte. Mit „Beenden“ oder dem Abziehen des Sticks ist der Zugang weg.</li>
          <li>Erreichen andere Geräte die Adresse nicht, blockiert meist die Firewall den Port {i?.port ?? i?.port_wanted ?? 47832}. Windows fragt beim ersten Mal („Zugriff zulassen“, nur private Netzwerke). Fedora: <code>sudo firewall-cmd --add-port={i?.port ?? i?.port_wanted ?? 47832}/tcp</code>.</li>
        </ul>
      </details>
    </section>
  )
}
