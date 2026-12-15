import { useEffect, useState } from 'react'
import Icon from './Icon'
import { Meter } from './Screens'
import { api, ext, fmtSize, genPassword, tagsOf, totpCode, type Item } from './lib'

interface Props {
  item: Item
  reload: () => Promise<void>
  say: (m: string) => void
  copy: (v: string, what: string) => void
  onGone: () => void
  onBack: () => void
}

export default function Detail({ item, reload, say, copy, onGone, onBack }: Props) {
  const [f, setF] = useState(item)
  const [text, setText] = useState<string | null>(null)
  const [orig, setOrig] = useState('')
  const [show, setShow] = useState(false)
  const [len, setLen] = useState(22)
  const [sym, setSym] = useState(true)
  const set = <K extends keyof Item>(k: K, v: Item[K]) => setF(p => ({ ...p, [k]: v }))
  const src = `/api/blob/${item.id}`

  useEffect(() => {
    if (item.kind === 'text') api('GET', src).then(r => r.text()).then(t => { setText(t); setOrig(t) })
  }, [item.kind, src])

  const dirty = (['name', 'user', 'secret', 'url', 'note', 'tags', 'totp'] as const).some(k => f[k] !== item[k]) || (text !== null && text !== orig)

  async function save(patch: Partial<Item> = {}) {
    await api('PUT', `/api/item/${item.id}`, JSON.stringify({ ...f, ...patch }))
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
  const toggleFav = async () => { set('fav', !f.fav); await save({ fav: !f.fav }) }
  const meta = item.kind === 'password' ? 'Passwort' : item.kind === 'text' ? 'Text' : `Datei · ${fmtSize(item.size)}${item.stored && item.stored < item.size ? ` (auf dem Stick ${fmtSize(item.stored)})` : ''}`

  return (
    <div className="detail">
      <header className="dhead">
        <button className="btn icon back" onClick={onBack} aria-label="Zurück"><Icon n="back" /></button>
        <span className={`ico k-${item.kind}`}><Icon n={item.kind === 'password' ? 'key' : item.kind === 'text' ? 'note' : 'file'} /></span>
        <div className="grow"><h2>{item.name}</h2><small className="mut">{meta} · {new Date(item.ts * 1000).toLocaleDateString('de-DE')}</small></div>
        <button className={`btn icon ${f.fav ? 'on' : ''}`} onClick={toggleFav} aria-label="Favorit" aria-pressed={f.fav}><Icon n="star" fill={f.fav} /></button>
      </header>

      <label>Name<input value={f.name} onChange={e => set('name', e.target.value)} /></label>

      {item.kind === 'password' && <>
        <label>Benutzer
          <span className="inline"><input value={f.user} onChange={e => set('user', e.target.value)} />
            <button className="btn icon" onClick={() => copy(f.user, 'Benutzer')} aria-label="Benutzer kopieren"><Icon n="copy" /></button></span></label>
        <label>Passwort
          <span className="inline">
            <input className="mono" type={show ? 'text' : 'password'} value={f.secret} onChange={e => set('secret', e.target.value)} autoComplete="off" />
            <button className="btn icon" onClick={() => setShow(s => !s)} aria-label={show ? 'Verbergen' : 'Anzeigen'}><Icon n={show ? 'eyeoff' : 'eye'} /></button>
            <button className="btn icon" onClick={() => copy(f.secret, 'Passwort')} aria-label="Passwort kopieren"><Icon n="copy" /></button>
          </span></label>
        <Meter pw={f.secret} />
        <div className="gen">
          <button className="btn" onClick={() => { set('secret', genPassword(len, sym)); setShow(true) }}><Icon n="refresh" s={16} /> Generieren</button>
          <select value={len} onChange={e => setLen(+e.target.value)} aria-label="Länge">{[14, 18, 22, 32, 48].map(n => <option key={n} value={n}>{n} Zeichen</option>)}</select>
          <label className="check"><input type="checkbox" checked={sym} onChange={e => setSym(e.target.checked)} /> Sonderzeichen</label>
        </div>
        <label>Website
          <span className="inline"><input value={f.url} onChange={e => set('url', e.target.value)} placeholder="https://…" />
            {/^https?:\/\//.test(f.url) && <a className="btn icon" href={f.url} target="_blank" rel="noreferrer noopener" aria-label="Öffnen"><Icon n="ext" /></a>}</span></label>
        <Totp secret={f.totp} onChange={v => set('totp', v)} copy={copy} />
        <label>Notiz<textarea rows={4} value={f.note} onChange={e => set('note', e.target.value)} /></label>
      </>}

      {item.kind === 'text' && <label>Inhalt<textarea className="big mono" value={text ?? ''} onChange={e => setText(e.target.value)} disabled={text === null} /></label>}
      {item.kind === 'file' && <Preview name={item.name} src={src} />}

      <label>Tags (Komma-getrennt)<input value={f.tags} onChange={e => set('tags', e.target.value)} placeholder="arbeit, bank, privat" /></label>
      {tagsOf(f.tags).length > 0 && <div className="chips">{tagsOf(f.tags).map(t => <span key={t} className="chip">{t}</span>)}</div>}

      <div className="actions">
        <button className="btn primary" disabled={!dirty} onClick={() => save()}>{item.kind === 'file' ? 'Speichern' : 'Speichern'}</button>
        {item.kind === 'file' && <button className="btn" onClick={download}><Icon n="download" s={16} /> Herunterladen</button>}
        {item.kind === 'text' && <button className="btn" onClick={() => copy(text ?? '', 'Text')}><Icon n="copy" s={16} /> Text kopieren</button>}
        <span className="grow" />
        <button className="btn danger" onClick={del}><Icon n="trash" s={16} /> Löschen</button>
      </div>
    </div>
  )
}

function Totp({ secret, onChange, copy }: { secret: string; onChange: (v: string) => void; copy: (v: string, w: string) => void }) {
  const [code, setCode] = useState<string | null>(null)
  const [left, setLeft] = useState(30)
  useEffect(() => {
    let live = true
    const tick = async () => {
      setLeft(30 - (Math.floor(Date.now() / 1000) % 30))
      const c = secret.trim() ? await totpCode(secret).catch(() => null) : null
      if (live) setCode(c)
    }
    tick(); const t = setInterval(tick, 1000)
    return () => { live = false; clearInterval(t) }
  }, [secret])
  return (
    <label>2FA-Secret (Base32 oder otpauth://-Link)
      <input className="mono" value={secret} onChange={e => onChange(e.target.value)} placeholder="JBSWY3DPEHPK3PXP" autoComplete="off" spellCheck={false} />
      {code && (
        <button type="button" className="totp" onClick={() => copy(code, '2FA-Code')} aria-label="2FA-Code kopieren">
          <span className="code">{code.slice(0, 3)} {code.slice(3)}</span>
          <span className="timer"><i style={{ width: `${(left / 30) * 100}%`, background: left <= 5 ? 'var(--bad)' : 'var(--acc)' }} /></span>
          <small>{left}s</small>
        </button>
      )}
    </label>
  )
}

function Preview({ name, src }: { name: string; src: string }) {
  const e = ext(name)
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(e)) return <img className="preview" src={src} alt={name} />
  if (['mp4', 'webm'].includes(e)) return <video className="preview" controls src={src} />
  if (['mp3', 'ogg', 'wav'].includes(e)) return <audio className="preview" controls src={src} />
  return <p className="mut">Keine Vorschau für <code>.{e || 'datei'}</code>. Zum Öffnen herunterladen.</p>
}
