import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

type Kind = 'password' | 'text' | 'file'
interface Item {
  id: string; kind: Kind; name: string; user: string; secret: string
  url: string; note: string; size: number; ts: number
}

const IDLE_LOCK_MS = 10 * 60 * 1000
const ICON: Record<Kind, string> = { password: '🔑', text: '📝', file: '📄' }
const TABS: [string, Kind | 'all'][] = [['Alle', 'all'], ['Passwörter', 'password'], ['Texte', 'text'], ['Dateien', 'file']]

async function api(method: string, url: string, body?: BodyInit) {
  const r = await fetch(url, { method, body })
  if (r.status === 401) { location.reload(); throw new Error('gesperrt') }
  if (!r.ok) throw new Error(await r.text())
  return r
}
const fmtSize = (n: number) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`
const ext = (n: string) => n.split('.').pop()?.toLowerCase() ?? ''

function genPassword(len = 20) {
  const set = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%^&*-_=+'
  const max = 256 - (256 % set.length) // Rejection-Sampling, kein Modulo-Bias
  let out = ''
  while (out.length < len) {
    for (const b of crypto.getRandomValues(new Uint8Array(len * 2))) {
      if (b < max && out.length < len) out += set[b % set.length]
    }
  }
  return out
}
function strength(p: string) {
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z\d]/].filter(r => r.test(p)).length
  const score = Math.min(1, (p.length * Math.log2(Math.max(2, classes * 14))) / 90)
  return { score, color: score < 0.4 ? 'var(--bad)' : score < 0.7 ? '#d97706' : 'var(--ok)' }
}

export default function App() {
  const [phase, setPhase] = useState<'boot' | 'login' | 'app'>('boot')
  const [exists, setExists] = useState(true)
  useEffect(() => {
    fetch('/api/state').then(r => r.json()).then(s => {
      setExists(s.exists); setPhase(s.unlocked ? 'app' : 'login')
    })
  }, [])
  if (phase === 'boot') return null
  return phase === 'login'
    ? <Login creating={!exists} onDone={() => setPhase('app')} />
    : <Vault />
}

function Login({ creating, onDone }: { creating: boolean; onDone: () => void }) {
  const [pw, setPw] = useState(''); const [pw2, setPw2] = useState('')
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (creating && pw !== pw2) return setErr('Passwörter sind nicht gleich')
    if (creating && pw.length < 8) return setErr('Mindestens 8 Zeichen')
    setBusy(true); setErr('')
    try { await api('POST', '/api/unlock', pw); onDone() }
    catch { setErr('Falsches Passwort'); setBusy(false) }
  }
  return (
    <div className="login">
      <form onSubmit={submit}>
        <h1>🔐 USB Vault</h1>
        <p>{creating ? 'Neuen Tresor anlegen. Dieses Master-Passwort gibt es nirgends zur Wiederherstellung.' : 'Tresor entsperren'}</p>
        <input type="password" autoFocus placeholder="Master-Passwort" value={pw} onChange={e => setPw(e.target.value)} />
        {creating && <input type="password" placeholder="Wiederholen" value={pw2} onChange={e => setPw2(e.target.value)} />}
        <div className="err">{err}</div>
        <button className="primary" disabled={busy || !pw}>{busy ? 'Entschlüssele…' : creating ? 'Anlegen' : 'Entsperren'}</button>
      </form>
    </div>
  )
}

function Vault() {
  const [items, setItems] = useState<Item[]>([])
  const [sel, setSel] = useState<string | null>(null)
  const [q, setQ] = useState(''); const [tab, setTab] = useState<Kind | 'all'>('all')
  const [toast, setToast] = useState(''); const [dragging, setDragging] = useState(false)
  const fileIn = useRef<HTMLInputElement>(null)

  const say = useCallback((m: string) => { setToast(m); setTimeout(() => setToast(''), 1800) }, [])
  const load = useCallback(async () => setItems(await (await api('GET', '/api/items')).json()), [])
  useEffect(() => { load() }, [load])

  const lock = useCallback(async () => { await api('POST', '/api/lock').catch(() => {}); location.reload() }, [])
  // Auto-Sperre nach Inaktivität
  useEffect(() => {
    let t = setTimeout(lock, IDLE_LOCK_MS)
    const reset = () => { clearTimeout(t); t = setTimeout(lock, IDLE_LOCK_MS) }
    const ev = ['mousemove', 'keydown', 'click']
    ev.forEach(e => addEventListener(e, reset))
    return () => { clearTimeout(t); ev.forEach(e => removeEventListener(e, reset)) }
  }, [lock])

  async function create(it: Partial<Item>) {
    const made: Item = await (await api('POST', '/api/item', JSON.stringify(it))).json()
    await load(); setSel(made.id); return made
  }
  async function upload(files: FileList | File[]) {
    let last = ''
    for (const f of Array.from(files)) {
      const it: Item = await (await api('POST', '/api/item', JSON.stringify({ kind: 'file', name: f.name }))).json()
      await api('PUT', `/api/blob/${it.id}`, f); last = it.id
    }
    await load(); if (last) setSel(last); say('Hochgeladen & verschlüsselt')
  }

  const shown = useMemo(() => {
    const s = q.toLowerCase()
    return items.filter(i => (tab === 'all' || i.kind === tab) && `${i.name} ${i.user} ${i.url}`.toLowerCase().includes(s))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [items, q, tab])
  const cur = items.find(i => i.id === sel) ?? null

  return (
    <div className="app"
      onDragOver={e => { e.preventDefault(); setDragging(true) }}
      onDragLeave={e => { if (!e.relatedTarget) setDragging(false) }}
      onDrop={e => { e.preventDefault(); setDragging(false); upload(e.dataTransfer.files) }}>
      <aside className="side">
        <header>
          <div className="brand"><span>🔐 USB Vault</span><button onClick={lock}>Sperren</button></div>
          <input placeholder="Suchen…" value={q} onChange={e => setQ(e.target.value)} />
          <div className="tabs">{TABS.map(([l, k]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
        </header>
        <div className="list">
          {shown.length === 0 && <div className="empty">Nichts gefunden.<br />Unten etwas hinzufügen oder Dateien hierher ziehen.</div>}
          {shown.map(i => (
            <button key={i.id} className={`row ${i.id === sel ? 'on' : ''}`} onClick={() => setSel(i.id)}>
              <span className="ico">{ICON[i.kind]}</span>
              <span className="t"><b>{i.name}</b><small>{i.kind === 'password' ? i.user || i.url || '—' : fmtSize(i.size)}</small></span>
            </button>
          ))}
        </div>
        <div className="add">
          <button onClick={() => create({ kind: 'password', name: 'Neues Passwort' })}>+ Passwort</button>
          <button onClick={() => create({ kind: 'text', name: 'Neue Notiz.txt' })}>+ Text</button>
          <button onClick={() => fileIn.current?.click()}>+ Dateien</button>
          <input ref={fileIn} type="file" multiple hidden onChange={e => { if (e.target.files) upload(e.target.files); e.target.value = '' }} />
        </div>
      </aside>
      <main className="main">
        {cur
          ? <Detail key={cur.id} item={cur} reload={load} say={say} onGone={() => setSel(null)} />
          : <div className="placeholder"><div><div style={{ fontSize: 44 }}>🔐</div>Eintrag wählen oder neu anlegen.<br /><small>{items.length} Einträge · verschlüsselt (ChaCha20-Poly1305)</small></div></div>}
      </main>
      {dragging && <div className="drop">Dateien loslassen zum Verschlüsseln</div>}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  )
}

function Detail({ item, reload, say, onGone }: { item: Item; reload: () => Promise<void>; say: (m: string) => void; onGone: () => void }) {
  const [f, setF] = useState(item)
  const [text, setText] = useState<string | null>(null)
  const [orig, setOrig] = useState('')
  const [show, setShow] = useState(false)
  const set = (k: keyof Item, v: string) => setF(p => ({ ...p, [k]: v }))
  const src = `/api/blob/${item.id}`

  useEffect(() => {
    if (item.kind === 'text') api('GET', src).then(r => r.text()).then(t => { setText(t); setOrig(t) })
  }, [item.kind, src])

  const dirty = f.name !== item.name || f.user !== item.user || f.secret !== item.secret || f.url !== item.url || f.note !== item.note || (text !== null && text !== orig)
  async function save() {
    await api('PUT', `/api/item/${item.id}`, JSON.stringify(f))
    if (text !== null && text !== orig) { await api('PUT', src, text); setOrig(text) }
    await reload(); say('Gespeichert')
  }
  async function del() {
    if (!confirm(`„${item.name}“ endgültig löschen?`)) return
    await api('DELETE', `/api/item/${item.id}`); onGone(); await reload()
  }
  async function download() {
    const b = await (await api('GET', src)).blob()
    const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = item.name; a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  }
  const copy = (v: string, what: string) => navigator.clipboard.writeText(v).then(() => say(`${what} kopiert`))
  const st = strength(f.secret)

  return (
    <div className="detail">
      <h2>{ICON[item.kind]} {item.name}</h2>
      <div className="meta">{item.kind === 'password' ? 'Passwort' : item.kind === 'text' ? 'Text' : `Datei · ${fmtSize(item.size)}`} · {new Date(item.ts * 1000).toLocaleString('de-DE')}</div>

      <label>Name</label>
      <input value={f.name} onChange={e => set('name', e.target.value)} />

      {item.kind === 'password' && <>
        <label>Benutzer</label>
        <div className="inline"><input value={f.user} onChange={e => set('user', e.target.value)} /><button onClick={() => copy(f.user, 'Benutzer')}>Kopieren</button></div>
        <label>Passwort</label>
        <div className="inline">
          <input type={show ? 'text' : 'password'} value={f.secret} onChange={e => set('secret', e.target.value)} autoComplete="off" />
          <button onClick={() => setShow(s => !s)}>{show ? 'Verbergen' : 'Anzeigen'}</button>
          <button onClick={() => copy(f.secret, 'Passwort')}>Kopieren</button>
        </div>
        <div className="strength"><i style={{ width: `${st.score * 100}%`, background: st.color }} /></div>
        <div className="actions" style={{ marginTop: 8 }}><button onClick={() => { set('secret', genPassword()); setShow(true) }}>Zufällig generieren</button></div>
        <label>URL</label>
        <div className="inline"><input value={f.url} onChange={e => set('url', e.target.value)} />
          {/^https?:\/\//.test(f.url) && <a href={f.url} target="_blank" rel="noreferrer noopener"><button>Öffnen</button></a>}</div>
        <label>Notiz</label>
        <textarea rows={4} value={f.note} onChange={e => set('note', e.target.value)} />
      </>}

      {item.kind === 'text' && <>
        <label>Inhalt</label>
        <textarea className="big" value={text ?? ''} onChange={e => setText(e.target.value)} disabled={text === null} />
      </>}

      {item.kind === 'file' && <Preview name={item.name} src={src} />}

      <div className="actions">
        <button className="primary" disabled={!dirty} onClick={save}>{item.kind === 'file' ? 'Umbenennen' : 'Speichern'}</button>
        {item.kind === 'file' && <button onClick={download}>Herunterladen</button>}
        {item.kind === 'text' && <button onClick={() => copy(text ?? '', 'Text')}>Text kopieren</button>}
        <span className="sp" />
        <button className="danger" onClick={del}>Löschen</button>
      </div>
    </div>
  )
}

function Preview({ name, src }: { name: string; src: string }) {
  const e = ext(name)
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(e)) return <img className="preview" src={src} alt={name} />
  if (['mp4', 'webm'].includes(e)) return <video className="preview" controls src={src} />
  if (['mp3', 'ogg', 'wav'].includes(e)) return <audio style={{ width: '100%', marginTop: 14 }} controls src={src} />
  return <p className="meta" style={{ marginTop: 14 }}>Keine Vorschau für .{e || 'Datei'} – zum Öffnen herunterladen.</p>
}
