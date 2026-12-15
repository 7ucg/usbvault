import { useEffect, useMemo, useState } from 'react'
import Icon from './Icon'
import StickSetup from './StickSetup'
import Net from './Net'
import type { Backup } from './Home'
import { api, REPO, fmtDate, fmtSize, getJson, relTime, strength, type Device, type Info, type Item } from './lib'

export interface Prefs { theme: 'auto' | 'dark' | 'light'; idle: number; clip: number }

export function Brand({ size = 30 }: { size?: number }) {
  return <span className="mark" style={{ width: size, height: size }}><Icon n="lock" s={size * 0.55} /></span>
}

export function Meter({ pw }: { pw: string }) {
  const st = strength(pw)
  return (
    <div className="meter" aria-label={`Passwortstärke ${st.label}`}>
      <div><i style={{ width: `${st.score * 100}%`, background: st.color }} /></div>
      <small style={{ color: st.color }}>{st.label}</small>
    </div>
  )
}

type Mode = 'login' | 'create' | 'recover'

export interface DriveInfo { ok: boolean; kind: string; device: string }
export interface Platform { os: string; arch: string; version?: string; lan?: boolean }

export function Auth({ exists, legacy, dir, drive, lan, onDone, onQuit }: { exists: boolean; legacy: boolean; dir: string; drive: DriveInfo; lan?: boolean; onDone: () => void; onQuit: () => void }) {
  const [stick, setStick] = useState(false)
  const [mode, setMode] = useState<Mode>(exists ? 'login' : 'create')
  const [pw, setPw] = useState(''); const [pw2, setPw2] = useState(''); const [rk, setRk] = useState('')
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const [recovery, setRecovery] = useState<string | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr('')
    if (mode !== 'login' && pw !== pw2) return setErr('Die Passwörter sind nicht gleich.')
    if (mode !== 'login' && pw.length < 8) return setErr('Mindestens 8 Zeichen.')
    setBusy(true)
    try {
      if (mode === 'recover') {
        await api('POST', '/api/recover', JSON.stringify({ a: rk, b: pw })); onDone()
      } else {
        const r = await (await api('POST', '/api/unlock', pw)).json()
        if (r.recovery) setRecovery(r.recovery); else onDone()
      }
    } catch (x) {
      setErr(mode === 'recover' ? 'Recovery-Key ungültig.' : mode === 'login' ? 'Falsches Passwort.' : String((x as Error).message))
    }
    setBusy(false)
  }

  if (recovery) return <RecoveryKey rk={recovery} onDone={onDone} />
  if (stick) return <div className="auth"><div className="auth-card wide"><StickSetup onClose={() => setStick(false)} /></div></div>
  if (legacy) return (
    <div className="auth"><div className="auth-card">
      <Brand size={44} /><h1>Alter Tresor gefunden</h1>
      <p className="mut">Dieser Ordner enthält einen Tresor im alten Format (v1). Benenne den Ordner <code>vault</code> um (z. B. in <code>vault-alt</code>) und starte neu, dann wird ein neuer Tresor angelegt.</p>
    </div></div>
  )

  const title = mode === 'login' ? 'Tresor entsperren' : mode === 'create' ? 'Neuen Tresor anlegen' : 'Zugang wiederherstellen'
  return (
    <div className="auth">
      <form className="auth-card" onSubmit={submit}>
        <Brand size={44} />
        <h1>{title}</h1>
        <p className="mut">
          {mode === 'create' && 'Wähle ein starkes Master-Passwort. Es verlässt dieses Gerät nie.'}
          {mode === 'login' && 'Alles liegt komprimiert und verschlüsselt auf diesem Stick.'}
          {mode === 'recover' && 'Gib deinen Recovery-Key ein und lege ein neues Master-Passwort fest. Deine Daten bleiben erhalten.'}
        </p>
        {mode === 'create' && !drive.ok && (
          <div className="notice bad"><Icon n="warn" s={16} /><span><b>Hier kann kein Tresor angelegt werden.</b> Dieser Ordner liegt auf: {drive.kind}{drive.device ? ` (${drive.device})` : ''}. Ein Tresor darf nur auf einem USB-Stick entstehen, nie auf einer SSD oder Festplatte. Starte das Programm von deinem USB-Stick oder richte unten einen Stick ein.</span></div>
        )}
        {mode === 'create' && drive.ok && (
          <div className="notice ok"><Icon n="check" s={16} /><span>Laufwerk: {drive.kind}{drive.device ? ` (${drive.device})` : ''}. Hier darf ein Tresor angelegt werden.</span></div>
        )}
        {mode === 'create' && drive.ok && (
          <div className="notice"><Icon n="warn" s={16} /><span>Hier gibt es noch keinen Tresor. Hast du schon einen, starte das Programm von dem Ort, an dem er liegt (immer dieselbe Kopie auf dem Stick), sonst entsteht ein neuer, leerer Tresor.</span></div>
        )}
        {mode === 'recover' && <input placeholder="Recovery-Key (64 Zeichen, mit oder ohne Bindestriche)" value={rk} onChange={e => setRk(e.target.value)} autoComplete="off" spellCheck={false} />}
        <input type="password" autoFocus placeholder={mode === 'recover' ? 'Neues Master-Passwort' : 'Master-Passwort'} value={pw} onChange={e => setPw(e.target.value)} autoComplete="off" />
        {mode !== 'login' && <>
          <Meter pw={pw} />
          <input type="password" placeholder="Wiederholen" value={pw2} onChange={e => setPw2(e.target.value)} autoComplete="off" />
        </>}
        <div className="err" role="alert">{err}</div>
        <button className="btn primary big" disabled={busy || !pw || (mode === 'create' && !drive.ok)}>{busy ? 'Entschlüssele …' : mode === 'create' ? 'Tresor anlegen' : mode === 'login' ? 'Entsperren' : 'Wiederherstellen'}</button>
        {exists && <button type="button" className="link" onClick={() => { setMode(mode === 'recover' ? 'login' : 'recover'); setErr('') }}>
          {mode === 'recover' ? 'Zurück zur Anmeldung' : 'Passwort vergessen? Recovery-Key nutzen'}</button>}
        <div className="foot"><Icon n="shield" s={14} /> XChaCha20-Poly1305 · Argon2id · quantenresistent</div>
        {!lan && <div className="foot path" title={dir}>Tresor: {dir}</div>}
        {!lan && <div className="row" style={{ justifyContent: 'center' }}>
          <button type="button" className="link" onClick={() => setStick(true)}>USB-Stick einrichten</button>
          <button type="button" className="link" onClick={onQuit}>Beenden</button>
        </div>}
      </form>
    </div>
  )
}

export function RecoveryKey({ rk, onDone, renewed }: { rk: string; onDone: () => void; renewed?: boolean }) {
  const [ok, setOk] = useState(false)
  const grouped = rk.match(/.{8}/g)!.join('-')
  const download = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([`USB Vault Recovery-Key\n\n${grouped}\n\nOhne Master-Passwort kann dieser Schlüssel den Tresor öffnen. Sicher und getrennt vom Stick aufbewahren.\n`], { type: 'text/plain' }))
    a.download = 'usbvault-recovery-key.txt'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  }
  return (
    <div className="auth"><div className="auth-card wide">
      <Brand size={44} />
      <h1>{renewed ? 'Dein neuer Recovery-Key' : 'Dein Recovery-Key'}</h1>
      <p className="mut">Mit diesem Schlüssel kommst du in den Tresor, falls du das Master-Passwort vergisst. Er wird <b>nur jetzt einmal</b> angezeigt.{renewed && <> Der <b>alte Key ist ungültig</b> (auch in den Sicherungen auf dem Stick). Kopien des alten Keys oder von alten Tresor-Kopien außerhalb des Sticks lassen sich nicht zurückrufen.</>} Bewahre ihn getrennt vom Stick auf (Papier, anderer Passwortmanager).</p>
      <div className="rk">{grouped.split('-').map((g, i) => <span key={i}>{g}</span>)}</div>
      <div className="row">
        <button className="btn" onClick={() => navigator.clipboard.writeText(grouped)}><Icon n="copy" s={16} /> Kopieren</button>
        <button className="btn" onClick={download}><Icon n="download" s={16} /> Als Datei speichern</button>
      </div>
      <label className="check"><input type="checkbox" checked={ok} onChange={e => setOk(e.target.checked)} /> Ich habe den Recovery-Key sicher gespeichert.</label>
      <button className="btn primary big" disabled={!ok} onClick={onDone}>{renewed ? 'Fertig' : 'Weiter zum Tresor'}</button>
    </div></div>
  )
}

export function Settings({ prefs, setPrefs, say, dir, drive, platform, device, reload }: { prefs: Prefs; setPrefs: (p: Prefs) => void; say: (m: string) => void; dir: string; drive: DriveInfo; platform: Platform; device: Device; reload: () => Promise<void> }) {
  const [newKey, setNewKey] = useState<string | null>(null)
  const [rpw, setRpw] = useState(''); const [rerr, setRerr] = useState('')
  async function rotate(e: React.FormEvent) {
    e.preventDefault(); setRerr('')
    try { const r = await (await api('POST', '/api/recovery/rotate', JSON.stringify({ a: rpw }))).json(); setRpw(''); setNewKey(r.recovery) }
    catch { setRerr('Master-Passwort falsch.') }
  }
  const [info, setInfo] = useState<Info | null>(null)
  const [old, setOld] = useState(''); const [nw, setNw] = useState(''); const [nw2, setNw2] = useState(''); const [err, setErr] = useState('')
  useEffect(() => { getJson<Info>('/api/info').then(setInfo) }, [])
  async function change(e: React.FormEvent) {
    e.preventDefault(); setErr('')
    if (nw !== nw2) return setErr('Die neuen Passwörter sind nicht gleich.')
    try { await api('POST', '/api/passwd', JSON.stringify({ a: old, b: nw })); setOld(''); setNw(''); setNw2(''); say('Master-Passwort geändert') }
    catch { setErr('Altes Passwort falsch oder neues zu kurz (min. 8).') }
  }
  const saved = info && info.orig > 0 ? Math.max(0, Math.round((1 - info.stored / info.orig) * 100)) : 0
  const set = <K extends keyof Prefs>(k: K, v: Prefs[K]) => setPrefs({ ...prefs, [k]: v })
  return (
    <div className="panel scroll">
      <h2>Einstellungen</h2>
      <section className="card">
        <h3><Icon n="shield" s={16} /> Verschlüsselung</h3>
        <dl>
          <dt>Verfahren</dt><dd>{info?.cipher ?? '…'}</dd>
          <dt>Schlüsselableitung</dt><dd>{info?.kdf ?? '…'}</dd>
          {!platform.lan && <><dt>Tresor-Ordner</dt><dd className="mono" style={{ wordBreak: 'break-all' }}>{dir}</dd></>}
          <dt>Laufwerk</dt><dd>{drive.kind}{drive.device ? ` (${drive.device})` : ''}</dd>
          <dt>Einträge</dt><dd>{info?.items ?? '…'}</dd>
          <dt>Dateien</dt><dd>{info ? `${fmtSize(info.orig)} → ${fmtSize(info.stored)} auf dem Stick${saved ? ` (−${saved} %)` : ''}` : '…'}</dd>
        </dl>
        <p className="mut small">Quantenresistent: Es kommen nur symmetrische 256-Bit-Verfahren zum Einsatz. Ein Quantenrechner (Grover) halbiert deren Sicherheit nur auf 128 Bit, RSA/ECC gibt es hier nicht. Der Datenverkehr läuft nur über 127.0.0.1 und verlässt dieses Gerät nicht. Nur wenn du unten den Zugriff im Netzwerk einschaltest, ist der Tresor zusätzlich per HTTPS im lokalen Netz erreichbar.</p>
      </section>
      <section className="card">
        <h3><Icon n="globe" s={16} /> Geräte &amp; Plattformen</h3>
        <dl>
          <dt>Dieses Gerät</dt><dd>{device.label}{device.mobile ? ' (Mobilgerät)' : ''}</dd>
          <dt>Programm läuft auf</dt><dd>{platform.os} · {platform.arch}</dd>
        </dl>
        <p className="mut small">Auf dem Stick liegen Programme für <b>Windows</b> (<code>usbvault.exe</code>) und <b>Linux</b> (<code>usbvault-linux.com</code>). <b>macOS</b> ist noch nicht gebaut. Auf <b>Android</b> und <b>iOS</b> kann ein Programm nicht von einem Stick starten, dort erreichst du den Tresor im selben WLAN über den Rechner (Zugriff im Netzwerk, siehe unten) oder nimmst ihn über Bitwarden-Export/-Import mit. Die Oberfläche passt Wortwahl, Tastenkürzel und Bedienung an das jeweilige Gerät an ({device.mod}-Taste, {device.files}).</p>
      </section>
      {!platform.lan && <Net say={say} />}
      <section className="card">
        <h3><Icon n="link" s={16} /> Über USB Vault</h3>
        <dl>
          <dt>Version</dt><dd>{platform.version ?? '–'}</dd>
          <dt>Lizenz</dt><dd>MIT, freie Software</dd>
          <dt>Quellcode</dt><dd><a href={REPO} target="_blank" rel="noopener noreferrer">{REPO.replace('https://', '')}</a></dd>
        </dl>
        <div className="row">
          <a className="btn" href={`${REPO}#readme`} target="_blank" rel="noopener noreferrer">Anleitung</a>
          <a className="btn" href={`${REPO}/blob/main/CHANGELOG.md`} target="_blank" rel="noopener noreferrer">Änderungen</a>
          <a className="btn" href={`${REPO}/issues`} target="_blank" rel="noopener noreferrer">Fehler melden</a>
        </div>
        <p className="mut small">Diese Links öffnen GitHub in deinem Browser. Das Programm selbst sendet nichts ins Internet.</p>
      </section>
      <section className="card">
        <h3><Icon n="key" s={16} /> Master-Passwort ändern</h3>
        <form onSubmit={change} className="stack">
          <input type="password" placeholder="Aktuelles Passwort" value={old} onChange={e => setOld(e.target.value)} autoComplete="off" />
          <input type="password" placeholder="Neues Passwort" value={nw} onChange={e => setNw(e.target.value)} autoComplete="off" />
          <Meter pw={nw} />
          <input type="password" placeholder="Neues Passwort wiederholen" value={nw2} onChange={e => setNw2(e.target.value)} autoComplete="off" />
          <div className="err" role="alert">{err}</div>
          <div><button className="btn primary" disabled={!old || !nw}>Passwort ändern</button></div>
        </form>
        <p className="mut small">Deine Daten bleiben unverändert verschlüsselt. Nur der Schlüssel wird neu verpackt, der Recovery-Key bleibt gültig.</p>
      </section>
      <section className="card">
        <h3><Icon n="key" s={16} /> Recovery-Key erneuern</h3>
        <p className="mut small">Der Recovery-Key öffnet deinen Tresor, falls du das Master-Passwort vergisst. Er wird nur einmal angezeigt. Hast du ihn nicht gesichert oder ist er in falsche Hände geraten, erzeuge hier einen neuen. Der alte wird ungültig, auch in den Sicherungen auf dem Stick. Deine Daten bleiben unverändert.</p>
        <form onSubmit={rotate} className="stack">
          <input type="password" placeholder="Master-Passwort zur Bestätigung" value={rpw} onChange={e => setRpw(e.target.value)} autoComplete="off" />
          <div className="err" role="alert">{rerr}</div>
          <div><button className="btn" disabled={!rpw}>Neuen Recovery-Key erzeugen</button></div>
        </form>
      </section>
      <Backups say={say} reload={reload} />
      <section className="card">
        <h3><Icon n="gear" s={16} /> Darstellung & Sicherheit</h3>
        <div className="grid2">
          <label>Design
            <select value={prefs.theme} onChange={e => set('theme', e.target.value as Prefs['theme'])}>
              <option value="auto">Automatisch</option><option value="dark">Dunkel</option><option value="light">Hell</option>
            </select></label>
          <label>Automatisch sperren nach
            <select value={prefs.idle} onChange={e => set('idle', +e.target.value)}>
              {[1, 5, 10, 30, 60].map(m => <option key={m} value={m}>{m} Min.</option>)}
            </select></label>
          <label>Zwischenablage leeren nach
            <select value={prefs.clip} onChange={e => set('clip', +e.target.value)}>
              {[10, 20, 30, 60, 120].map(s => <option key={s} value={s}>{s} Sek.</option>)}
            </select></label>
        </div>
      </section>
      {newKey && <div className="overlay" style={{ alignContent: 'center', padding: 16 }}><RecoveryKey rk={newKey} renewed onDone={() => { setNewKey(null); say('Recovery-Key erneuert') }} /></div>}
    </div>
  )
}

/** Sicherungen: Kopien der verschlüsselten Tresor-Dateien auf dem Stick (Ordner backups/). */
function Backups({ say, reload }: { say: (m: string) => void; reload: () => Promise<void> }) {
  const [list, setList] = useState<Backup[] | null>(null)
  const [busy, setBusy] = useState(false)
  const refresh = () => getJson<Backup[]>('/api/backups').then(setList).catch(() => setList([]))
  useEffect(() => { refresh() }, [])
  async function run(f: () => Promise<void>) { setBusy(true); try { await f() } catch (e) { say('Fehlgeschlagen: ' + (e as Error).message) } setBusy(false); refresh() }
  const create = () => run(async () => { const r = await (await api('POST', '/api/backup')).json(); say(`Sicherung erstellt (${r.files} Dateien, ${fmtSize(r.bytes)})`) })
  const restore = (b: Backup) => confirm(`Sicherung vom ${fmtDate(b.ts)} zurückspielen? Der aktuelle Stand wird vorher selbst gesichert.`) && run(async () => { await api('POST', `/api/backups/${b.name}/restore`); await reload(); say('Sicherung zurückgespielt') })
  const del = (b: Backup) => confirm(`Sicherung vom ${fmtDate(b.ts)} löschen?`) && run(async () => { await api('DELETE', `/api/backups/${b.name}`) })
  return (
    <section className="card">
      <h3><Icon n="archive" s={16} /> Sicherungen</h3>
      <p className="mut small">Eine Sicherung kopiert die bereits verschlüsselten Tresor-Dateien in den Ordner <code>backups</code> neben dem Tresor. Sie schützt vor versehentlichem Löschen oder Beschädigung, <b>nicht vor dem Verlust des Sticks</b>. Kopiere den Ordner deshalb zusätzlich auf einen anderen Datenträger. Beim Zurückspielen bleibt dein Master-Passwort unverändert.</p>
      <div><button className="btn primary" disabled={busy} onClick={create}>{busy ? 'Bitte warten …' : 'Jetzt sichern'}</button></div>
      {list && list.length === 0 && <p className="mut small">Noch keine Sicherung.</p>}
      {list?.map(b => (
        <div key={b.name} className="line" style={{ cursor: 'default' }}>
          <Icon n="archive" s={15} /> <span><b style={{ fontWeight: 600 }}>{fmtDate(b.ts)}</b> <small className="mut">({relTime(b.ts)} · {b.files} Dateien · {fmtSize(b.bytes)})</small></span>
          <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
            <button className="btn" disabled={busy} onClick={() => restore(b)}>Zurückspielen</button>
            <button className="btn danger" disabled={busy} onClick={() => del(b)}>Löschen</button>
          </span>
        </div>
      ))}
    </section>
  )
}

export function Audit({ items, open }: { items: Item[]; open: (id: string) => void }) {
  const pw = useMemo(() => items.filter(i => i.kind === 'password'), [items])
  const weak = pw.filter(i => i.secret && strength(i.secret).score < 0.4)
  const counts = new Map<string, number>()
  pw.forEach(i => i.secret && counts.set(i.secret, (counts.get(i.secret) ?? 0) + 1))
  const reused = pw.filter(i => i.secret && (counts.get(i.secret) ?? 0) > 1)
  const empty = pw.filter(i => !i.secret)
  const old = pw.filter(i => i.secret && Date.now() / 1000 - i.ts > 365 * 86400)
  const noTotp = pw.filter(i => i.secret && !i.totp)
  const groups: [string, string, Item[]][] = [
    ['Schwache Passwörter', 'bad', weak], ['Mehrfach verwendet', 'bad', reused], ['Ohne Passwort', 'warn', empty],
    ['Älter als 1 Jahr', 'warn', old], ['Ohne 2FA-Code', 'mut', noTotp],
  ]
  const score = pw.length ? Math.max(0, Math.round(100 - (100 * (new Set([...weak, ...reused, ...empty]).size)) / pw.length)) : 100
  return (
    <div className="panel scroll">
      <h2>Sicherheitscheck</h2>
      <div className="card score">
        <div className="ring" style={{ ['--p' as string]: score }}><b>{score}</b></div>
        <div><b>{pw.length ? (score >= 80 ? 'Gut aufgestellt' : score >= 50 ? 'Verbesserungswürdig' : 'Handlungsbedarf') : 'Noch keine Passwörter'}</b>
          <p className="mut small">Geprüft wird nur lokal in deinem Browser. Nichts wird gesendet.</p></div>
      </div>
      {groups.map(([t, tone, list]) => (
        <section className="card" key={t}>
          <h3 className={tone}><Icon n={list.length && tone !== 'mut' ? 'warn' : 'check'} s={16} /> {t} <span className="badge">{list.length}</span></h3>
          {list.length === 0 ? <p className="mut small">Alles in Ordnung.</p> : list.map(i => (
            <button key={i.id} className="line" onClick={() => open(i.id)}><Icon n="key" s={15} /> {i.name}<small>{i.user}</small></button>
          ))}
        </section>
      ))}
    </div>
  )
}
