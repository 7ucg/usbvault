import { useState } from 'react'
import Icon from './Icon'
import { SOURCES, TOPICS, type Src } from './guides'

export type GoView = 'import' | 'auth' | 'generator' | 'audit' | 'settings' | 'stick' | 'trash'

const GROUPS: Src['group'][] = ['Passwortmanager', 'Browser & System', 'Authenticator-Apps', 'VPN & Sonstiges']

/** „Woher kommen deine Daten?“: App wählen, dann die Schritte zum Export sehen. */
export function SourcePicker({ go, initial }: { go?: (v: GoView) => void; initial?: string }) {
  const [sel, setSel] = useState<string | null>(initial ?? null)
  const cur = SOURCES.find(s => s.id === sel)
  return (
    <section className="card">
      <h3><Icon n="book" s={16} /> Woher kommen deine Daten?</h3>
      <p className="mut small" style={{ margin: 0 }}>Wähle deine alte App und sieh, wie du die Daten dort herausbekommst. Die Menünamen können sich je nach Version etwas unterscheiden.</p>
      {GROUPS.map(g => (
        <div key={g}>
          <div className="sect" style={{ padding: '8px 0 6px' }}>{g}</div>
          <div className="chips">{SOURCES.filter(s => s.group === g).map(s => (
            <button key={s.id} type="button" className={`chip pick ${sel === s.id ? 'on' : ''}`} aria-pressed={sel === s.id} onClick={() => setSel(sel === s.id ? null : s.id)}>{s.name}</button>
          ))}</div>
        </div>
      ))}
      {cur && (
        <div className="srcsteps" role="region" aria-label={`Anleitung ${cur.name}`}>
          <h4>{cur.name} <span className="badge">{cur.format}</span></h4>
          <ol>{cur.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
          {cur.notes?.map((n, i) => <p key={i} className="small mut"><Icon n="warn" s={13} /> {n}</p>)}
          <div className="row">
            {cur.auth && go && <button className="btn primary" onClick={() => go('auth')}><Icon n="clock" s={16} /> Zum Authenticator</button>}
            {cur.link && <a className="btn" href={cur.link.url} target="_blank" rel="noopener noreferrer"><Icon n="ext" s={15} /> {cur.link.label}</a>}
          </div>
        </div>
      )}
      <p className="mut small" style={{ margin: 0 }}>Nicht lesbar sind verschlüsselte Exporte (Bitwarden, Aegis, passwortgeschützte 2FAS-Backups) sowie <code>.kdbx</code> und <code>.1pux</code>. Exportiere dort unverschlüsselt als CSV, JSON oder XML.</p>
    </section>
  )
}

/** Anleitung: was das Tool kann und wie man es benutzt. */
export default function Guide({ go }: { go: (v: GoView) => void }) {
  const [open, setOpen] = useState<string>('start')
  return (
    <div className="panel scroll">
      <h2>Anleitung</h2>
      <section className="card guide">
        <p className="mut small" style={{ margin: 0 }}>Kurz erklärt, was USB Vault kann. Alles läuft lokal auf deinem Stick. Die vollständige Anleitung steht in der README im Repository (Einstellungen → Über USB Vault).</p>
        {TOPICS.map(t => (
          <details key={t.id} open={open === t.id} onToggle={e => { if ((e.currentTarget as HTMLDetailsElement).open) setOpen(t.id); else setOpen(o => (o === t.id ? '' : o)) }}>
            <summary><Icon n={t.icon} s={16} /> <b>{t.title}</b></summary>
            {t.paras.map((p, i) => <p key={i}>{p}</p>)}
            {t.bullets && <ul>{t.bullets.map((b, i) => <li key={i}>{b}</li>)}</ul>}
            {t.go && <button className="btn" onClick={() => go(t.go!.view)}>{t.go.label}</button>}
          </details>
        ))}
      </section>
      <SourcePicker go={go} />
    </div>
  )
}
