import { useEffect, useMemo, useState } from 'react'
import Icon from './Icon'
import type { DriveInfo, Platform } from './Screens'
import { api, changed, fmtSize, getJson, healthMap, KINDS, kindMeta, relTime, type Item, type Kind } from './lib'

export interface Backup { name: string; ts: number; files: number; bytes: number }

interface Props {
  items: Item[]
  drive: DriveInfo
  platform: Platform
  go: (v: 'audit' | 'auth' | 'import' | 'generator' | 'settings' | 'trash') => void
  create: (k: Kind) => void
  open: (id: string) => void
  say: (m: string) => void
}

const greeting = () => { const h = new Date().getHours(); return h < 5 ? 'Gute Nacht' : h < 11 ? 'Guten Morgen' : h < 18 ? 'Guten Tag' : 'Guten Abend' }

/** Startseite: Überblick, Sicherheitswert, schnelle Aktionen, zuletzt geänderte Einträge, Sicherungsstatus. */
export default function Home({ items, drive, platform, go, create, open, say }: Props) {
  const active = useMemo(() => items.filter(i => !i.deleted), [items])
  const trashed = items.length - active.length
  const health = useMemo(() => healthMap(items), [items])
  const flags = [...health.values()]
  const weak = flags.filter(h => h.weak).length, reused = flags.filter(h => h.reused).length, old = flags.filter(h => h.old).length
  const bad = flags.filter(h => h.weak || h.reused).length
  const score = flags.length ? Math.max(0, Math.round(100 - (100 * bad) / flags.length)) : 100
  const recent = useMemo(() => [...active].sort((a, b) => changed(b) - changed(a)).slice(0, 6), [active])
  const stored = active.reduce((s, i) => s + (i.stored || 0), 0)
  const [backups, setBackups] = useState<Backup[] | null>(null)
  const loadBackups = () => getJson<Backup[]>('/api/backups').then(setBackups).catch(() => setBackups([]))
  useEffect(() => { loadBackups() }, [])
  const last = backups?.[0]
  const stale = !last || Date.now() / 1000 - last.ts > 14 * 86400

  async function backupNow() {
    try { const r = await (await api('POST', '/api/backup')).json(); say(`Sicherung erstellt (${r.files} Dateien, ${fmtSize(r.bytes)})`); loadBackups() }
    catch (e) { say('Sicherung fehlgeschlagen: ' + (e as Error).message) }
  }

  const count = (k: Kind) => active.filter(i => i.kind === k).length
  const stats: [string, number, string][] = [
    ['Logins', count('password'), 'key'], ['Authenticator', count('totp'), 'clock'], ['Passkeys', count('passkey'), 'passkey'],
    ['Karten & WLAN', count('card') + count('wifi'), 'card'], ['Notizen', count('text'), 'note'], ['Dateien', count('file'), 'file'],
  ]

  return (
    <div className="panel scroll home">
      <div className="hhead">
        <div><h2>{greeting()}</h2><p className="mut">{active.length === 0 ? 'Dein Tresor ist noch leer. Fang mit einer Aktion unten an.' : `${active.length} Einträge, verschlüsselt auf deinem Stick.`}</p></div>
      </div>

      <section className="card">
        <h3>Schnellstart</h3>
        <div className="quick">
          <button className="btn primary" onClick={() => create('password')}><Icon n="plus" s={16} /> Neues Login</button>
          <button className="btn" onClick={() => create('text')}><Icon n="note" s={16} /> Notiz</button>
          <button className="btn" onClick={() => create('card')}><Icon n="card" s={16} /> Karte</button>
          <button className="btn" onClick={() => create('wifi')}><Icon n="wifi" s={16} /> WLAN</button>
          <button className="btn" onClick={() => go('import')}><Icon n="download" s={16} /> Importieren</button>
          <button className="btn" onClick={() => go('auth')}><Icon n="clock" s={16} /> Authenticator</button>
          <button className="btn" onClick={() => go('generator')}><Icon n="wand" s={16} /> Generator</button>
        </div>
      </section>

      <div className="statgrid">
        {stats.map(([l, n, ic]) => <div key={l} className="stat"><Icon n={ic} s={18} /><b>{n}</b><span className="mut">{l}</span></div>)}
      </div>

      <div className="two">
        <section className="card">
          <h3><Icon n="shield" s={16} /> Sicherheit</h3>
          {flags.length === 0 ? <p className="mut small">Sobald du Passwörter speicherst, bewerte ich sie hier.</p> : (
            <div className="score">
              <div className="ring" style={{ ['--p' as string]: score }}><b>{score}</b></div>
              <div>
                <b>{score >= 80 ? 'Gut aufgestellt' : score >= 50 ? 'Verbesserungswürdig' : 'Handlungsbedarf'}</b>
                <div className="chips" style={{ marginTop: 6 }}>
                  <span className={`chip ${weak ? 'bad-chip' : ''}`}>{weak} schwach</span>
                  <span className={`chip ${reused ? 'bad-chip' : ''}`}>{reused} doppelt</span>
                  <span className="chip">{old} älter als 1 Jahr</span>
                </div>
              </div>
            </div>
          )}
          <div><button className="btn" onClick={() => go('audit')}>Sicherheitscheck öffnen</button></div>
        </section>

        <section className="card">
          <h3><Icon n="archive" s={16} /> Sicherung</h3>
          {backups === null ? <p className="mut small">…</p> : last
            ? <p className="small">Letzte Sicherung: <b>{relTime(last.ts)}</b> ({fmtSize(last.bytes)}){stale && <span className="warn-t" style={{ display: 'inline' }}> · schon länger her</span>}</p>
            : <p className="small warn-t" style={{ display: 'block' }}>Noch keine Sicherung. Mach eine, bevor du viel einträgst.</p>}
          <p className="mut small" style={{ margin: 0 }}>Sicherungen liegen auf demselben Stick. Kopiere den Ordner <code>backups</code> zusätzlich auf einen anderen Datenträger.</p>
          <div className="row"><button className="btn primary" onClick={backupNow}>Jetzt sichern</button><button className="btn" onClick={() => go('settings')}>Verwalten</button></div>
        </section>
      </div>

      <section className="card">
        <h3>Zuletzt geändert</h3>
        {recent.length === 0 ? <p className="mut small">Noch nichts da.</p> : recent.map(i => (
          <button key={i.id} className="line" onClick={() => open(i.id)}>
            <span className={`ico k-${i.kind}`} style={{ width: 28, height: 28 }}><Icon n={kindMeta(i.kind).icon} s={15} /></span>
            <b style={{ fontWeight: 600 }}>{i.name}</b><small>{relTime(changed(i))}</small>
          </button>
        ))}
      </section>

      <section className="card">
        <h3>Dein Tresor</h3>
        <dl>
          <dt>Verschlüsselung</dt><dd>XChaCha20-Poly1305 · Argon2id (quantenresistent)</dd>
          <dt>Laufwerk</dt><dd>{drive.kind}{drive.device ? ` (${drive.device})` : ''}</dd>
          <dt>Auf dem Stick</dt><dd>{fmtSize(stored)} in Dateien und Notizen</dd>
          <dt>Programm</dt><dd>{platform.os} · {platform.arch}</dd>
          <dt>Papierkorb</dt><dd>{trashed ? <button className="link" onClick={() => go('trash')}>{trashed} Einträge ansehen</button> : 'leer'}</dd>
        </dl>
        <p className="mut small" style={{ margin: 0 }}>Tipp: <kbd>Strg</kbd>+<kbd>K</kbd> öffnet die Schnellsuche, <kbd>?</kbd> zeigt alle Tastenkürzel. Typen: {KINDS.map(k => k.label).join(', ')}.</p>
      </section>
    </div>
  )
}
