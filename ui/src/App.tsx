import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Detail from './Detail'
import Icon from './Icon'
import Import from './Import'
import StickSetup from './StickSetup'
import { Audit, Auth, Brand, Settings, type DriveInfo, type Prefs } from './Screens'
import { api, fmtSize, getJson, quitApp, store, tagsOf, type Item, type Kind } from './lib'

type View = 'all' | 'fav' | Kind | 'audit' | 'settings' | 'import' | 'stick' | `tag:${string}`
const KIND_ICON: Record<Kind, string> = { password: 'key', text: 'note', file: 'file' }
const NAV: [View, string, string][] = [
  ['all', 'Alle Einträge', 'all'], ['fav', 'Favoriten', 'star'], ['password', 'Passwörter', 'key'], ['text', 'Notizen', 'note'], ['file', 'Dateien', 'file'],
]

export default function App() {
  const [phase, setPhase] = useState<'boot' | 'auth' | 'app' | 'bye'>('boot')
  const [dir, setDir] = useState('')
  const [drive, setDrive] = useState<DriveInfo>({ ok: false, kind: '…', device: '' })
  const [exists, setExists] = useState(true)
  const [legacy, setLegacy] = useState(false)
  const [prefs, setPrefsState] = useState<Prefs>(() => store.get('prefs', { theme: 'auto', idle: 10, clip: 30 }))
  const setPrefs = (p: Prefs) => { setPrefsState(p); store.set('prefs', p) }

  useEffect(() => { // Design anwenden
    if (prefs.theme === 'auto') document.documentElement.removeAttribute('data-theme')
    else document.documentElement.setAttribute('data-theme', prefs.theme)
  }, [prefs.theme])

  useEffect(() => {
    fetch('/api/state').then(r => r.json()).then(s => { setExists(s.exists); setLegacy(s.legacy); setDir(s.dir ?? ''); setDrive(s.drive ?? { ok: false, kind: 'unbekannt', device: '' }); setPhase(s.unlocked ? 'app' : 'auth') })
  }, [])

  const quit = async () => { await quitApp(); setPhase('bye') }
  if (phase === 'boot') return null
  if (phase === 'bye') return <div className="auth"><div className="auth-card"><Brand size={44} /><h1>USB Vault beendet</h1><p className="mut">Du kannst dieses Browser-Tab jetzt schließen. Zum Weiterarbeiten starte das Programm erneut.</p></div></div>
  return phase === 'auth' ? <Auth exists={exists} legacy={legacy} dir={dir} drive={drive} onDone={() => setPhase('app')} onQuit={quit} /> : <Vault prefs={prefs} setPrefs={setPrefs} dir={dir} drive={drive} onQuit={quit} />
}

function Vault({ prefs, setPrefs, dir, drive, onQuit }: { prefs: Prefs; setPrefs: (p: Prefs) => void; dir: string; drive: DriveInfo; onQuit: () => void }) {
  const [items, setItems] = useState<Item[]>([])
  const [view, setView] = useState<View>('all')
  const [sel, setSel] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [toast, setToast] = useState('')
  const [dragging, setDragging] = useState(false)
  const fileIn = useRef<HTMLInputElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const clipTimer = useRef<number>(0)

  const say = useCallback((m: string) => { setToast(m); setTimeout(() => setToast(''), 1800) }, [])
  const load = useCallback(async () => setItems(await getJson<Item[]>('/api/items')), [])
  useEffect(() => { load() }, [load])

  const lock = useCallback(async () => { await api('POST', '/api/lock').catch(() => {}); location.reload() }, [])

  // Zwischenablage nach Wartezeit leeren
  const copy = useCallback((v: string, what: string) => {
    navigator.clipboard.writeText(v).then(() => {
      say(`${what} kopiert · wird in ${prefs.clip}s geleert`)
      clearTimeout(clipTimer.current)
      clipTimer.current = window.setTimeout(() => navigator.clipboard.writeText('').catch(() => {}), prefs.clip * 1000)
    })
  }, [prefs.clip, say])

  // Auto-Sperre bei Inaktivität
  useEffect(() => {
    const ms = prefs.idle * 60_000
    let t = setTimeout(lock, ms)
    const reset = () => { clearTimeout(t); t = setTimeout(lock, ms) }
    const ev = ['mousemove', 'keydown', 'click', 'touchstart']
    ev.forEach(e => addEventListener(e, reset))
    return () => { clearTimeout(t); ev.forEach(e => removeEventListener(e, reset)) }
  }, [lock, prefs.idle])

  // "/" fokussiert die Suche
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName)) { e.preventDefault(); search.current?.focus() }
    }
    addEventListener('keydown', h); return () => removeEventListener('keydown', h)
  }, [])

  async function create(it: Partial<Item>) {
    const made: Item = await (await api('POST', '/api/item', JSON.stringify(it))).json()
    await load(); setView(v => (v === 'audit' || v === 'settings' || v === 'import' || v === 'stick' ? 'all' : v)); setSel(made.id)
  }
  async function upload(files: FileList | File[]) {
    let last = ''
    for (const f of Array.from(files)) {
      const it: Item = await (await api('POST', '/api/item', JSON.stringify({ kind: 'file', name: f.name }))).json()
      await api('PUT', `/api/blob/${it.id}`, f); last = it.id
    }
    await load(); if (last) { setSel(last); setView(v => (v === 'audit' || v === 'settings' || v === 'import' || v === 'stick' ? 'all' : v)) }
    say('Verschlüsselt gespeichert')
  }

  const tags = useMemo(() => {
    const m = new Map<string, number>()
    items.forEach(i => tagsOf(i.tags).forEach(t => m.set(t, (m.get(t) ?? 0) + 1)))
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [items])

  const count = (v: View) => v === 'all' ? items.length : v === 'fav' ? items.filter(i => i.fav).length : items.filter(i => i.kind === v).length
  const shown = useMemo(() => {
    const s = q.toLowerCase()
    return items
      .filter(i => view === 'all' || (view === 'fav' ? i.fav : view.startsWith('tag:') ? tagsOf(i.tags).includes(view.slice(4)) : i.kind === view))
      .filter(i => `${i.name} ${i.user} ${i.url} ${i.tags}`.toLowerCase().includes(s))
      .sort((a, b) => Number(b.fav) - Number(a.fav) || a.name.localeCompare(b.name, 'de'))
  }, [items, q, view])
  const cur = items.find(i => i.id === sel) ?? null
  const wide = view === 'audit' || view === 'settings' || view === 'import' || view === 'stick'
  const go = (v: View) => { setView(v); if (v !== 'audit' && v !== 'settings' && v !== 'import' && v !== 'stick') setSel(null) }

  return (
    <div className={`shell ${sel && !wide ? 'has-sel' : ''}`}
      onDragOver={e => { e.preventDefault(); setDragging(true) }}
      onDragLeave={e => { if (!e.relatedTarget) setDragging(false) }}
      onDrop={e => { e.preventDefault(); setDragging(false); if (e.dataTransfer.files.length) upload(e.dataTransfer.files) }}>

      <nav className="rail" aria-label="Navigation">
        <div className="brand"><Brand size={32} /><b>USB Vault</b></div>
        <div className="navlist">
          {NAV.map(([v, label, icon]) => (
            <button key={v} className={`nav ${view === v ? 'on' : ''}`} onClick={() => go(v)}>
              <Icon n={icon} s={17} /><span>{label}</span><small>{count(v)}</small>
            </button>
          ))}
          {tags.length > 0 && <div className="sect">Tags</div>}
          {tags.map(([t, n]) => (
            <button key={t} className={`nav ${view === `tag:${t}` ? 'on' : ''}`} onClick={() => go(`tag:${t}`)}>
              <Icon n="tag" s={16} /><span>{t}</span><small>{n}</small>
            </button>
          ))}
        </div>
        <div className="navfoot">
          <button className={`nav ${view === 'stick' ? 'on' : ''}`} onClick={() => go('stick')}><Icon n="upload" s={17} /><span>Stick einrichten</span></button>
          <button className={`nav ${view === 'import' ? 'on' : ''}`} onClick={() => go('import')}><Icon n="download" s={17} /><span>Importieren</span></button>
          <button className={`nav ${view === 'audit' ? 'on' : ''}`} onClick={() => go('audit')}><Icon n="shield" s={17} /><span>Sicherheitscheck</span></button>
          <button className={`nav ${view === 'settings' ? 'on' : ''}`} onClick={() => go('settings')}><Icon n="gear" s={17} /><span>Einstellungen</span></button>
          <button className="nav lockbtn" onClick={lock}><Icon n="lock" s={17} /><span>Sperren</span></button>
          <button className="nav lockbtn" onClick={async () => { await api('POST', '/api/lock').catch(() => {}); onQuit() }}><Icon n="power" s={17} /><span>Beenden</span></button>
        </div>
      </nav>

      {view === 'audit' && <Audit items={items} open={id => { setView('all'); setSel(id) }} />}
      {view === 'import' && <Import items={items} reload={load} say={say} openAudit={() => setView('audit')} />}
      {view === 'stick' && <div className="panel scroll"><h2>USB-Stick einrichten</h2><section className="card"><StickSetup /></section></div>}
      {view === 'settings' && <Settings prefs={prefs} setPrefs={setPrefs} say={say} dir={dir} drive={drive} />}

      {!wide && <>
        <section className="listcol" aria-label="Einträge">
          <div className="searchbar">
            <Icon n="search" s={16} />
            <input ref={search} placeholder="Suchen   ( / )" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => e.key === 'Escape' && setQ('')} />
          </div>
          <div className="adds">
            <button className="btn primary" onClick={() => create({ kind: 'password', name: 'Neues Passwort' })}><Icon n="plus" s={15} /> Passwort</button>
            <button className="btn" onClick={() => create({ kind: 'text', name: 'Neue Notiz.txt' })}><Icon n="plus" s={15} /> Notiz</button>
            <button className="btn" onClick={() => fileIn.current?.click()}><Icon n="upload" s={15} /> Datei</button>
            <input ref={fileIn} type="file" multiple hidden onChange={e => { if (e.target.files) upload(e.target.files); e.target.value = '' }} />
          </div>
          <div className="list">
            {shown.length === 0 && <div className="empty"><Icon n="lock" s={28} /><p>{items.length ? 'Nichts gefunden.' : 'Dein Tresor ist leer.'}</p><small>Füge oben etwas hinzu oder ziehe Dateien hierher.</small></div>}
            {shown.map(i => (
              <button key={i.id} className={`li ${i.id === sel ? 'on' : ''}`} onClick={() => setSel(i.id)}>
                <span className={`ico k-${i.kind}`}><Icon n={KIND_ICON[i.kind]} s={17} /></span>
                <span className="t"><b>{i.name}</b><small>{i.kind === 'password' ? (i.user || i.url || '—') : fmtSize(i.size)}</small></span>
                {i.fav && <span className="star"><Icon n="star" s={14} fill /></span>}
              </button>
            ))}
          </div>
        </section>
        <main className="detailcol">
          {cur
            ? <Detail key={cur.id} item={cur} reload={load} say={say} copy={copy} onGone={() => setSel(null)} onBack={() => setSel(null)} />
            : <div className="placeholder"><Brand size={56} /><h2>Alles verschlüsselt, alles dabei</h2><p className="mut">Wähle einen Eintrag oder lege einen neuen an.<br />Dateien kannst du per Drag &amp; Drop hineinziehen.</p></div>}
        </main>
      </>}

      {dragging && <div className="drop"><Icon n="upload" s={34} /> Zum Verschlüsseln loslassen</div>}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  )
}
