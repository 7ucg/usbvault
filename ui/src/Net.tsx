import { useEffect, useState } from 'react'
import qrcode from 'qrcode-generator'
import Icon from './Icon'
import { api, getJson } from './lib'

interface LanInfo { on: boolean; port: number | null; urls: string[]; fp: string | null; auto: boolean; ips: number; port_wanted: number; failed: number; last_ip: string | null; seen: { ago: number; ip: string; what: string }[] | null; firewall: 'open' | 'closed' | 'ufw' | 'none' | 'unknown' | null }

function Qr({ text }: { text: string }) {
  let svg = ''
  try { const q = qrcode(0, 'M'); q.addData(text); q.make(); svg = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }) } catch { /* zu lang */ }
  return <div className="qr netqr" aria-label={`QR-Code für ${text}`} dangerouslySetInnerHTML={{ __html: svg }} />
}

/** Zugang aus dem lokalen Netzwerk (HTTPS). Nur am Gerät selbst einstellbar. */
export default function Net({ say }: { say: (m: string) => void }) {
  const [i, setI] = useState<LanInfo | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const load = () => getJson<LanInfo>('/api/lan').then(setI).catch(() => {})
    load(); const t = setInterval(load, 3000) // zeigt neue Verbindungen aus dem Netzwerk sofort
    return () => clearInterval(t)
  }, [])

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
      {!!i?.failed && (
        <div className="warn-box" role="alert">
          <b><Icon n="warn" s={14} /> {i.failed} fehlgeschlagene Anmeldung{i.failed > 1 ? 'en' : ''} aus dem Netzwerk{i.last_ip ? `, zuletzt von ${i.last_ip}` : ''}.</b>
          <span className="small">Kennst du das Gerät nicht, schalte den Zugriff aus und ändere dein Master-Passwort.</span>
          <div><button className="btn" disabled={busy} onClick={() => act('/api/lan/ack')}>Verstanden</button></div>
        </div>
      )}
      {!i ? <p className="mut small">…</p> : !i.on ? <>
        {i.ips === 0 && <p className="warn-t small"><Icon n="warn" s={14} /> Kein privates Netzwerk gefunden. Verbinde WLAN oder Kabel.</p>}
        <div><button className="btn primary" disabled={busy || i.ips === 0} onClick={() => act('/api/lan/enable', undefined, 'Netzwerk-Zugriff ist an')}>Im Netzwerk freigeben</button></div>
      </> : <>
        <div className="netlist">
          {i.urls.map(u => <div key={u} className="netrow"><code>{u}</code><button className="btn" onClick={() => copy(u)}><Icon n="copy" s={14} /> Kopieren</button></div>)}
        </div>
        {i.urls[0] && <div className="netqrbox"><Qr text={i.urls[0]} /><span className="mut small">Mit der Handy-Kamera scannen, um die erste Adresse zu öffnen.</span></div>}
        {(i.firewall === 'closed' || i.firewall === 'ufw') && (
          <div className="warn-box">
            <b><Icon n="warn" s={14} /> {i.firewall === 'ufw' ? `UFW ist auf diesem Rechner aktiv und blockiert Port ${i.port} wahrscheinlich.` : `Die Firewall blockiert wahrscheinlich Port ${i.port}.`}</b>
            <span className="small">Andere Geräte erreichen die Adresse dann nicht. {i.firewall === 'ufw' ? 'Ich kann den Port nur für dein Heimnetz freigeben (das Passwortfenster deines Systems fragt dich). Die Regel bleibt dauerhaft.' : 'Ich kann den Port bis zum nächsten Neustart des Rechners öffnen (das Passwortfenster deines Systems fragt dich).'}</span>
            <div><button className="btn primary" disabled={busy} onClick={() => act('/api/lan/firewall', undefined, 'Port ist in der Firewall geöffnet')}>Port in der Firewall öffnen</button></div>
          </div>
        )}
        {i.firewall === 'open' && <p className="small ok-t" style={{ margin: 0 }}><Icon n="check" s={14} /> Firewall: Port {i.port} ist offen, andere Geräte im Netzwerk kommen durch.</p>}
        <div>
          <b className="small">Letzte Verbindungen aus dem Netzwerk</b>
          {i.seen?.length
            ? <ul className="small" style={{ margin: '4px 0', paddingLeft: 18 }}>{i.seen.slice(0, 5).map((s, k) => <li key={k}><code>{s.ip}</code> · {s.what} · vor {s.ago} s</li>)}</ul>
            : <p className="mut small" style={{ margin: '4px 0' }}>Noch nichts angekommen. Öffne die Adresse jetzt auf dem anderen Gerät: Taucht es hier nicht auf, erreicht die Verbindung diesen Rechner nicht (Netzwerk oder Firewall), und es liegt nicht am Programm.</p>}
        </div>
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
          <li>Jeder im selben Netzwerk sieht die Anmeldeseite. Schutz bieten das Master-Passwort und eine wachsende Wartezeit nach Fehlversuchen (bis 17 Minuten). Schalte das nie in öffentlichen WLANs (Café, Hotel) ein.</li>
          <li>Nur Geräte aus privaten Netzen werden angenommen. Stick einrichten, Beenden und Bitwarden-Anbindung gibt es über das Netzwerk nicht, und einen neuen Tresor kann man nur an diesem Gerät anlegen.</li>
          <li>Handy nicht erreichbar? Es muss im selben WLAN/LAN sein wie dieser Rechner (nicht im Gastnetz, nicht über mobile Daten, ohne VPN). Manche Router (z. B. Fritz!Box-Gastzugang) trennen WLAN-Geräte voneinander. Tippst du die Adresse von Hand ein, wird auch ein fehlendes <code>https://</code> automatisch ergänzt.</li>
          <li>„Sperren“ sperrt den Tresor für alle Geräte. Mit „Beenden“ oder dem Abziehen des Sticks ist der Zugang weg.</li>
          <li>Das Programm lauscht auf allen Netzwerkschnittstellen. Erreichen andere Geräte die Adresse trotzdem nicht, blockiert die Firewall den Port {i?.port ?? i?.port_wanted ?? 47832}. Windows fragt beim ersten Mal („Zugriff zulassen“, nur private Netzwerke). Von Hand bei UFW: <code>sudo ufw allow from 192.168.0.0/16 to any port {i?.port ?? i?.port_wanted ?? 47832} proto tcp</code> (Adressbereich an dein Netz anpassen).</li>
        </ul>
      </details>
    </section>
  )
}
