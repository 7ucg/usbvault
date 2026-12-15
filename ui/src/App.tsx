import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Detail from './Detail'
import Generator from './Generator'
import Authenticator from './Authenticator'
import Guide from './Guide'
import Home from './Home'
import Icon from './Icon'
import Import from './Import'
import { parseImport } from './importers'
import Palette, { type Cmd } from './Palette'
import StickSetup from './StickSetup'
import { Audit, Auth, Brand, Settings, type DriveInfo, type Platform, type Prefs } from './Screens'
import { api, changed, detectDevice, fmtSize, getJson, healthMap, KINDS, kindMeta, quitApp, relTime, store, tagsOf, type Item, type Kind } from './lib'

type View = 'home' | 'all' | 'fav' | Kind | 'trash' | 'audit' | 'settings' | 'import' | 'stick' | 'generator' | 'auth' | 'guide' | `tag:${string}`
const WIDE: View[] = ['home', 'audit', 'settings', 'import', 'stick', 'generator', 'auth', 'guide']
type Sort = 'name' | 'changed' | 'created'
const NEW_NAME: Record<Kind, string> = { password: 'Neues Login', totp: 'Neuer Authenticator', passkey: 'Neuer Passkey', vpn: 'Neue VPN-Konfiguration', app: 'Neue Anwendung', text: 'Neue Notiz', file: '', bitwarden: 'Bitwarden-Zugang', card: 'Neue Karte', wifi: 'Neues WLAN' }
const device = detectDevice()
type Toast = { msg: string; action?: { label: string; run: () => void } }

export default function App() {
  const [phase, setPhase] = useState<'boot' | 'auth' | 'app' | 'bye'>('boot')
  const [dir, setDir] = useState('')
  const [drive, setDrive] = useState<DriveInfo>({ ok: false, kind: '…', device: '' })
  const [platform, setPlatform] = useState<Platform>({ os: '?', arch: '?' })
  const [exists, setExists] = useState(true)
  const [legacy, setLegacy] = useState(false)
  const [prefs, setPrefsState] = useState<Prefs>(() => store.get('prefs', { theme: 'auto', idle: 10, clip: 30 }))
  const setPrefs = (p: Prefs) => { setPrefsState(p); store.set('prefs', p) }

  useEffect(() => { // Design und Gerät anwenden (data-os erlaubt gerätespezifisches CSS)
    if (prefs.theme === 'auto') document.documentElement.removeAttribute('data-theme')
    else document.documentElement.setAttribute('data-theme', prefs.theme)
    document.documentElement.dataset.os = device.os
  }, [prefs.theme])

  useEffect(() => {
    fetch('/api/state').then(r => r.json()).then(s => {
      setExists(s.exists); setLegacy(s.legacy); setDir(s.dir ?? '')
      setDrive(s.drive ?? { ok: false, kind: 'unbekannt', device: '' }); setPlatform({ ...(s.platform ?? { os: '?', arch: '?' }), lan: !!s.lan })
      setPhase(s.unlocked ? 'app' : 'auth')
    })
  }, [])

  const quit = async () => { await quitApp(); setPhase('bye') }
  if (phase === 'boot') return null
  if (phase === 'bye') return <div className="auth"><div className="auth-card"><Brand size={44} /><h1>USB Vault beendet</h1><p className="mut">Du kannst dieses Browser-Tab jetzt schließen. Zum Weiterarbeiten starte das Programm erneut.</p></div></div>
  return phase === 'auth'
    ? <Auth exists={exists} legacy={legacy} dir={dir} drive={drive} lan={platform.lan} onDone={() => setPhase('app')} onQuit={quit} />
    : <Vault prefs={prefs} setPrefs={setPrefs} dir={dir} drive={drive} platform={platform} onQuit={quit} />
}

const fmtClock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

function Vault({ prefs, setPrefs, dir, drive, platform, onQuit }: { prefs: Prefs; setPrefs: (p: Prefs) => void; dir: string; drive: DriveInfo; platform: Platform; onQuit: () => void }) {
  const [items, setItems] = useState<Item[]>([])
  const [view, setView] = useState<View>('home')
  const [sel, setSel] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [sort, setSortState] = useState<Sort>(() => store.get('sort', 'name'))
  const [toast, setToast] = useState<Toast | null>(null)
  const [dragging, setDragging] = useState(false)
  const [menu, setMenu] = useState(false)
  const [palette, setPalette] = useState(false)
  const [help, setHelp] = useState(false)
  const [left, setLeft] = useState(prefs.idle * 60)
  const fileIn = useRef<HTMLInputElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const clipTimer = useRef<number>(0)
  const toastTimer = useRef<number>(0)
  const dirty = useRef(false)
  const lastAct = useRef(Date.now())
  const setSort = (s: Sort) => { setSortState(s); store.set('sort', s) }

  const say = useCallback((msg: string, action?: Toast['action']) => {
    setToast({ msg, action }); clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), action ? 6000 : 1800)
  }, [])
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

  // Auto-Sperre bei Inaktivität, mit sichtbarem Countdown
  useEffect(() => {
    const ms = prefs.idle * 60_000
    lastAct.current = Date.now()
    const reset = () => { lastAct.current = Date.now() }
    const ev = ['mousemove', 'keydown', 'click', 'touchstart']
    ev.forEach(e => addEventListener(e, reset))
    const t = setInterval(() => {
      const rest = ms - (Date.now() - lastAct.current)
      setLeft(Math.max(0, Math.round(rest / 1000)))
      if (rest <= 0) lock()
    }, 1000)
    return () => { clearInterval(t); ev.forEach(e => removeEventListener(e, reset)) }
  }, [lock, prefs.idle])

  const active = useMemo(() => items.filter(i => !i.deleted), [items])
  const trashed = useMemo(() => items.filter(i => i.deleted), [items])
  const health = useMemo(() => healthMap(items), [items])
  const leaveWide = () => setView(v => (WIDE.includes(v) ? 'all' : v))

  // Ungespeicherte Änderungen nicht stillschweigend verwerfen
  const guard = (): boolean => !dirty.current || confirm('Es gibt ungespeicherte Änderungen. Verwerfen?')
  const trySel = (id: string | null) => { if (id !== sel && !guard()) return; dirty.current = false; setSel(id) }
  const go = (v: View) => { if (v !== view && !guard()) return; dirty.current = false; setView(v); if (!WIDE.includes(v)) setSel(null) }

  async function createFile(name: string) {
    setMenu(false)
    if (!guard()) return
    dirty.current = false
    const made: Item = await (await api('POST', '/api/item', JSON.stringify({ kind: 'file', name }))).json()
    await load(); setView(v => (WIDE.includes(v) || v === 'trash' ? 'all' : v)); setSel(made.id)
  }

  async function create(kind: Kind) {
    setMenu(false)
    if (kind === 'file') { fileIn.current?.click(); return }
    if (!guard()) return
    dirty.current = false
    const extra = kind === 'vpn' ? { protocol: 'wireguard' } : kind === 'bitwarden' ? { method: 'apikey' } : kind === 'wifi' ? { security: 'WPA' } : {}
    const made: Item = await (await api('POST', '/api/item', JSON.stringify({ kind, name: NEW_NAME[kind], extra }))).json()
    await load(); setView(v => (WIDE.includes(v) || v === 'trash' ? 'all' : v)); setSel(made.id)
  }

  // Dateien ablegen: VPN-Konfigurationen (.conf/.ovpn) werden als VPN-Eintrag gespeichert, alles andere als verschlüsselte Datei
  async function upload(files: FileList | File[]) {
    let last = ''
    for (const f of Array.from(files)) {
      if (/\.(conf|ovpn)$/i.test(f.name) && f.size < 256 * 1024) {
        const p = parseImport(await f.text(), f.name)
        if (p.items[0]?.kind === 'vpn') {
          const made: Item[] = await (await api('POST', '/api/items', JSON.stringify(p.items))).json()
          last = made[0]?.id ?? last; continue
        }
      }
      const it: Item = await (await api('POST', '/api/item', JSON.stringify({ kind: 'file', name: f.name }))).json()
      await api('PUT', `/api/blob/${it.id}`, f); last = it.id
    }
    await load(); if (last) { setSel(last); leaveWide() }
    say('Verschlüsselt gespeichert')
  }

  // Papierkorb mit „Rückgängig“
  async function toTrash(id: string) {
    const name = items.find(i => i.id === id)?.name ?? ''
    await api('DELETE', `/api/item/${id}`); dirty.current = false; setSel(null); await load()
    say(`„${name}“ in den Papierkorb verschoben`, { label: 'Rückgängig', run: async () => { await api('POST', `/api/item/${id}/restore`); await load(); setSel(id) } })
  }
  async function restore(id: string) { await api('POST', `/api/item/${id}/restore`); await load(); say('Wiederhergestellt') }
  async function purge(id: string) { await api('DELETE', `/api/item/${id}`); setSel(null); await load(); say('Endgültig gelöscht') }
  async function emptyTrash() {
    if (!confirm(`Papierkorb leeren? ${trashed.length} Einträge werden endgültig gelöscht.`)) return
    await api('POST', '/api/trash/empty'); setSel(null); await load(); say('Papierkorb geleert')
  }

  const tags = useMemo(() => {
    const m = new Map<string, number>()
    active.forEach(i => tagsOf(i.tags).forEach(t => m.set(t, (m.get(t) ?? 0) + 1)))
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [active])

  const count = (v: View) => v === 'all' ? active.length : v === 'fav' ? active.filter(i => i.fav).length : v === 'trash' ? trashed.length : active.filter(i => i.kind === v).length
  const shown = useMemo(() => {
    const s = q.toLowerCase()
    const pool = view === 'trash' ? trashed : active
    const by: Record<Sort, (a: Item, b: Item) => number> = {
      name: (a, b) => a.name.localeCompare(b.name, 'de'),
      changed: (a, b) => changed(b) - changed(a),
      created: (a, b) => b.ts - a.ts,
    }
    return pool
      .filter(i => view === 'trash' || view === 'all' || view === 'home' || (view === 'fav' ? i.fav : view.startsWith('tag:') ? tagsOf(i.tags).includes(view.slice(4)) : i.kind === view))
      .filter(i => `${i.name} ${i.user} ${i.url} ${i.tags}`.toLowerCase().includes(s))
      .sort((a, b) => (view === 'trash' ? b.deleted - a.deleted : Number(b.fav) - Number(a.fav) || by[sort](a, b)))
  }, [active, trashed, q, view, sort])
  const cur = items.find(i => i.id === sel) ?? null
  const wide = WIDE.includes(view)

  // Tastenkürzel
  const shownRef = useRef(shown); shownRef.current = shown
  const selRef = useRef(sel); selRef.current = sel
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(p => !p); return }
      if (e.key === 'Escape') { setPalette(false); setHelp(false); setMenu(false); return }
      const el = e.target as HTMLElement
      if (/INPUT|TEXTAREA|SELECT/.test(el.tagName) || el.isContentEditable || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === '/') { e.preventDefault(); search.current?.focus() }
      else if (e.key === '?') { e.preventDefault(); setHelp(true) }
      else if (e.key === 'n') { e.preventDefault(); create('password') }
      else if (e.key === 'j' || e.key === 'k') {
        const l = shownRef.current; if (!l.length) return
        const i = l.findIndex(x => x.id === selRef.current)
        const next = l[Math.max(0, Math.min(l.length - 1, i + (e.key === 'j' ? 1 : -1)))]
        if (next && next.id !== selRef.current) { e.preventDefault(); trySel(next.id) }
      }
    }
    addEventListener('keydown', h); return () => removeEventListener('keydown', h)
  }) // eslint-disable-line react-hooks/exhaustive-deps

  const commands: Cmd[] = [
    ...KINDS.filter(k => k.kind !== 'bitwarden').map(k => ({ id: 'new-' + k.kind, label: k.kind === 'file' ? 'Datei hochladen' : `Neu: ${k.label}`, icon: k.icon, run: () => create(k.kind) })),
    { id: 'new-txt', label: 'Neu: Textdatei (.txt)', icon: 'note', run: () => createFile('Neue Textdatei.txt') },
    { id: 'new-csv', label: 'Neu: Tabelle (.csv)', icon: 'all', run: () => createFile('Neue Tabelle.csv') },
    { id: 'home', label: 'Zur Übersicht', icon: 'home', run: () => go('home') },
    { id: 'auth', label: 'Authenticator (2FA-Codes)', icon: 'clock', run: () => go('auth') },
    { id: 'generator', label: 'Passwort-Generator', icon: 'wand', run: () => go('generator') },
    { id: 'import', label: 'Importieren / Exportieren', icon: 'download', run: () => go('import') },
    { id: 'audit', label: 'Sicherheitscheck', icon: 'shield', run: () => go('audit') },
    { id: 'trash', label: 'Papierkorb', icon: 'trash', run: () => go('trash') },
    { id: 'settings', label: 'Einstellungen', icon: 'gear', run: () => go('settings') },
    { id: 'backup', label: 'Sicherung erstellen', icon: 'archive', run: async () => { const r = await (await api('POST', '/api/backup')).json(); say(`Sicherung erstellt (${fmtSize(r.bytes)})`) } },
    { id: 'guide', label: 'Anleitung', icon: 'book', run: () => go('guide') },
    { id: 'help', label: 'Tastenkürzel anzeigen', icon: 'command', run: () => setHelp(true) },
    { id: 'lock', label: 'Tresor sperren', icon: 'lock', run: lock },
  ]

  const nav = (v: View, label: string, icon: string, n?: number) => (
    <button key={v} className={`nav ${view === v ? 'on' : ''}`} onClick={() => go(v)} aria-current={view === v ? 'page' : undefined}>
      <Icon n={icon} s={17} /><span>{label}</span>{n !== undefined && <small>{n}</small>}
    </button>
  )
  const sub = (i: Item) => i.deleted ? `gelöscht ${relTime(i.deleted)}` : i.kind === 'file' || i.kind === 'text' ? fmtSize(i.size) : i.kind === 'card' ? (i.extra?.number ? '•••• ' + i.extra.number.replace(/\D/g, '').slice(-4) : '—') : i.user || i.url || '—'
  const mod = device.mod

  return (
    <div className={`shell ${sel && !wide ? 'has-sel' : ''}`}
      onDragOver={e => { e.preventDefault(); setDragging(true) }}
      onDragLeave={e => { if (!e.relatedTarget) setDragging(false) }}
      onDrop={e => { e.preventDefault(); setDragging(false); if (e.dataTransfer.files.length) upload(e.dataTransfer.files) }}>

      <nav className="rail" aria-label="Navigation">
        <div className="brand"><Brand size={32} /><b>USB Vault</b></div>
        <button className="palbtn" onClick={() => setPalette(true)}><Icon n="search" s={15} /><span>Suchen & Befehle</span><kbd>{mod === '⌘' ? '⌘K' : 'Strg K'}</kbd></button>
        <div className="navlist">
          {nav('home', 'Übersicht', 'home')}
          {nav('all', 'Alle Einträge', 'all', count('all'))}
          {nav('fav', 'Favoriten', 'star', count('fav'))}
          <div className="sect">Typen</div>
          {KINDS.map(k => nav(k.kind, k.plural, k.icon, count(k.kind)))}
          {nav('trash', 'Papierkorb', 'trash', count('trash'))}
          {tags.length > 0 && <div className="sect">Tags</div>}
          {tags.map(([t, n]) => nav(`tag:${t}`, t, 'tag', n))}
        </div>
        <div className="navfoot">
          {nav('auth', 'Authenticator', 'clock')}
          {nav('generator', 'Generator', 'wand')}
          {nav('import', 'Import & Export', 'download')}
          {nav('audit', 'Sicherheitscheck', 'shield')}
          {!platform.lan && nav('stick', 'Stick einrichten', 'upload')}
          {nav('guide', 'Anleitung', 'book')}
          {nav('settings', 'Einstellungen', 'gear')}
          <button className="nav lockbtn" onClick={lock}><Icon n="lock" s={17} /><span>Sperren</span><small title="Automatische Sperre bei Inaktivität">{fmtClock(left)}</small></button>
          {!platform.lan && <button className="nav lockbtn" onClick={async () => { await api('POST', '/api/lock').catch(() => {}); onQuit() }}><Icon n="power" s={17} /><span>Beenden</span></button>}
        </div>
      </nav>

      {view === 'home' && <Home items={items} drive={drive} platform={platform} go={v => go(v)} create={create} open={id => { go('all'); trySel(id) }} say={say} />}
      {view === 'audit' && <Audit items={active} open={id => { go('all'); trySel(id) }} />}
      {view === 'import' && <Import items={active} reload={load} say={say} openAudit={() => go('audit')} openAuth={() => go('auth')} lan={platform.lan} />}
      {view === 'guide' && <Guide go={v => go(v)} />}
      {view === 'generator' && <Generator copy={copy} />}
      {view === 'auth' && <Authenticator items={items} reload={load} say={say} copy={copy} open={id => { go('all'); trySel(id) }} />}
      {view === 'stick' && <div className="panel scroll"><h2>USB-Stick einrichten</h2><section className="card"><StickSetup /></section></div>}
      {view === 'settings' && <Settings prefs={prefs} setPrefs={setPrefs} say={say} dir={dir} drive={drive} platform={platform} device={device} reload={load} />}

      {!wide && <>
        <section className="listcol" aria-label="Einträge">
          <div className="searchbar">
            <Icon n="search" s={16} />
            <input ref={search} placeholder={device.mobile ? 'Suchen' : 'Suchen   ( / )'} value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => e.key === 'Escape' && setQ('')} />
          </div>
          <div className="adds">
            {view === 'trash' ? (
              <button className="btn danger" disabled={!trashed.length} onClick={emptyTrash}><Icon n="trash" s={15} /> Papierkorb leeren</button>
            ) : (
              <div className="menuwrap">
                <button className="btn primary" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(m => !m)}><Icon n="plus" s={15} /> Neu</button>
                {menu && (
                  <div className="menu" role="menu" onMouseLeave={() => setMenu(false)}>
                    {KINDS.filter(k => k.kind !== 'bitwarden').map(k => <button key={k.kind} role="menuitem" onClick={() => create(k.kind)}><Icon n={k.icon} s={16} /> {k.kind === 'file' ? 'Datei hochladen' : k.label}</button>)}
                    <button role="menuitem" onClick={() => createFile('Neue Textdatei.txt')}><Icon n="note" s={16} /> Neue Textdatei</button>
                    <button role="menuitem" onClick={() => createFile('Neue Tabelle.csv')}><Icon n="all" s={16} /> Neue Tabelle (CSV)</button>
                  </div>
                )}
              </div>
            )}
            <select className="sortsel" value={sort} onChange={e => setSort(e.target.value as Sort)} aria-label="Sortierung" title="Sortierung">
              <option value="name">A–Z</option><option value="changed">Zuletzt geändert</option><option value="created">Zuletzt erstellt</option>
            </select>
            <input ref={fileIn} type="file" multiple hidden onChange={e => { if (e.target.files) upload(e.target.files); e.target.value = '' }} />
          </div>
          <div className="list" role="listbox" aria-label="Einträge">
            {shown.length === 0 && (
              <div className="empty"><Icon n={view === 'trash' ? 'trash' : 'lock'} s={28} />
                <p>{view === 'trash' ? 'Der Papierkorb ist leer.' : items.length ? 'Nichts gefunden.' : 'Dein Tresor ist leer.'}</p>
                <small>{view === 'trash' ? 'Gelöschte Einträge bleiben hier 30 Tage.' : 'Füge oben etwas hinzu oder ziehe Dateien hierher.'}</small>
              </div>
            )}
            {shown.map(i => {
              const h = health.get(i.id)
              return (
                <button key={i.id} role="option" aria-selected={i.id === sel} className={`li ${i.id === sel ? 'on' : ''}`} onClick={() => trySel(i.id)}>
                  <span className={`ico k-${i.kind}`}><Icon n={kindMeta(i.kind).icon} s={17} /></span>
                  <span className="t"><b>{i.name}</b><small>{sub(i)}</small></span>
                  {(h?.weak || h?.reused) && <span className="dot bad" title={h.weak ? 'Schwaches Passwort' : 'Passwort mehrfach verwendet'} />}
                  {h?.old && !h.weak && !h.reused && <span className="dot warn" title="Passwort seit über einem Jahr unverändert" />}
                  {i.fav && <span className="star"><Icon n="star" s={14} fill /></span>}
                </button>
              )
            })}
          </div>
        </section>
        <main className="detailcol">
          {cur
            ? <Detail key={cur.id} item={cur} reload={load} say={say} copy={copy} onDelete={toTrash} onRestore={restore} onPurge={purge} onDirty={d => { dirty.current = d }} onBack={() => trySel(null)} />
            : <div className="placeholder"><Brand size={56} /><h2>{view === 'trash' ? 'Papierkorb' : 'Wähle einen Eintrag'}</h2><p className="mut">{view === 'trash' ? 'Wiederherstellen oder endgültig löschen.' : <>Oder lege einen neuen an. Dateien und VPN-Konfigurationen kannst du per Drag &amp; Drop hineinziehen.<br /><kbd>{mod === '⌘' ? '⌘' : 'Strg'}</kbd>+<kbd>K</kbd> öffnet die Schnellsuche.</>}</p></div>}
        </main>
      </>}

      {palette && <Palette items={items} commands={commands} onClose={() => setPalette(false)} onOpen={id => { setView(v => (WIDE.includes(v) ? 'all' : v)); trySel(id) }} />}
      {help && <Help mod={mod} onClose={() => setHelp(false)} />}
      {dragging && <div className="drop"><Icon n="upload" s={34} /> Zum Verschlüsseln loslassen</div>}
      {toast && <div className="toast" role="status">{toast.msg}{toast.action && <button className="toastbtn" onClick={() => { toast.action!.run(); setToast(null) }}>{toast.action.label}</button>}</div>}
    </div>
  )
}

function Help({ mod, onClose }: { mod: string; onClose: () => void }) {
  const rows: [string, string][] = [
    [`${mod === '⌘' ? '⌘' : 'Strg'} + K`, 'Schnellsuche und Befehle'], ['/', 'Suche in der Liste'], ['n', 'Neues Login'], ['j / k', 'Nächster / vorheriger Eintrag'],
    [`${mod === '⌘' ? '⌘' : 'Strg'} + S`, 'Eintrag speichern'], ['?', 'Diese Hilfe'], ['Esc', 'Fenster schließen'],
  ]
  return (
    <div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }} role="dialog" aria-modal="true" aria-label="Tastenkürzel">
      <div className="palette helpbox">
        <h3 style={{ padding: '16px 18px 4px' }}><Icon n="command" s={16} /> Tastenkürzel</h3>
        <dl style={{ padding: '8px 18px 18px' }}>{rows.map(([k, v]) => <><dt key={k}><kbd>{k}</kbd></dt><dd key={v}>{v}</dd></>)}</dl>
      </div>
    </div>
  )
}
