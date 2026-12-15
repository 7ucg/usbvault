import { useEffect, useMemo, useRef, useState } from 'react'
import Icon from './Icon'
import { decodeQr, scanVideo } from './qr'
import { parseImport, type Imp } from './importers'
import { b32encode, makeOtpauth } from './totp'
import { api, parseOtp, totpCode, type Item } from './lib'

interface Props { items: Item[]; reload: () => Promise<void>; say: (m: string) => void; copy: (v: string, what: string) => void; open: (id: string) => void }
type Tab = 'cam' | 'qr' | 'manual' | 'import'
type Res = { code: string; period: number }

const secretKey = (totp: string) => { const p = parseOtp(totp); return p ? b32encode(p.secret) : null }
const spaced = (c: string) => (c.length === 6 ? `${c.slice(0, 3)} ${c.slice(3)}` : c.length === 8 ? `${c.slice(0, 4)} ${c.slice(4)}` : c)

/** 2FA-Codes aller Einträge mit Secret, live. Neue Konten per QR-Bild, von Hand oder per Import. */
export default function Authenticator({ items, reload, say, copy, open }: Props) {
  const [q, setQ] = useState('')
  const [tab, setTab] = useState<Tab>(() => (matchMedia('(pointer: coarse)').matches && !!navigator.mediaDevices?.getUserMedia ? 'cam' : 'qr')) // Handy/Tablet: gleich die Kamera
  const [codes, setCodes] = useState<Map<string, Res>>(new Map())
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  const [busy, setBusy] = useState(false)

  const entries = useMemo(() => items.filter(i => !i.deleted && parseOtp(i.totp)).sort((a, b) => Number(b.fav) - Number(a.fav) || a.name.localeCompare(b.name, 'de')), [items])
  const shown = useMemo(() => { const t = q.toLowerCase().trim(); return t ? entries.filter(i => `${i.name} ${i.user}`.toLowerCase().includes(t)) : entries }, [entries, q])

  useEffect(() => {
    let live = true
    const tick = async () => {
      const ms = Date.now()
      const rs = await Promise.all(entries.map(async i => [i.id, await totpCode(i.totp, ms).catch(() => null)] as const))
      if (!live) return
      setCodes(new Map(rs.flatMap(([id, r]) => (r ? [[id, r] as const] : []))))
      setNow(Math.floor(ms / 1000))
    }
    tick(); const t = setInterval(tick, 1000)
    return () => { live = false; clearInterval(t) }
  }, [entries])

  /** Übernimmt fertige Einträge, überspringt Konten, deren Secret schon im Tresor liegt. */
  async function add(list: Imp[]) {
    const have = new Set(items.filter(i => !i.deleted).map(i => secretKey(i.totp)).filter(Boolean))
    const fresh = list.filter(i => { const k = secretKey(i.totp); if (!k || have.has(k)) return false; have.add(k); return true })
    if (fresh.length) { setBusy(true); try { await api('POST', '/api/items', JSON.stringify(fresh)); await reload() } finally { setBusy(false) } }
    const dup = list.length - fresh.length
    say(fresh.length ? `${fresh.length} Konto${fresh.length > 1 ? 'en' : ''} hinzugefügt${dup ? `, ${dup} schon vorhanden` : ''}` : dup ? 'Dieses Konto ist schon vorhanden' : 'Nichts hinzugefügt')
    return fresh.length > 0
  }

  /** Text aus QR, Datei oder Eingabe: otpauth-Link, Migrations-Link (Google Authenticator) oder Export von Aegis, 2FAS, Raivo, Bitwarden … */
  async function addText(text: string, filename?: string) {
    const p = parseImport(text, filename)
    const t = p.items.filter(i => i.kind === 'totp')
    if (t.length) return add(t)
    say(p.items.some(i => parseOtp(i.totp)) ? 'Die Datei enthält Logins mit 2FA. Nutze dafür „Import & Export".' : (p.warnings[0] ?? 'Kein 2FA-Konto gefunden.'))
    return false
  }

  const is2fa = (t: string) => /^(otpauth(-migration)?|steam):\/\//i.test(t.trim())

  async function fromImage(blob: Blob) {
    let text: string | null = null
    try { text = await decodeQr(blob) } catch { say('Das Bild konnte nicht gelesen werden.'); return }
    if (!text) { say('Kein QR-Code im Bild gefunden. Nimm den Code groß und ohne Spiegelung auf.'); return }
    if (!is2fa(text)) { say('Dieser QR-Code ist kein 2FA-Code.'); return }
    await addText(text)
  }

  // Strg+V mit einem Screenshot in der Zwischenablage
  useEffect(() => {
    const h = (e: ClipboardEvent) => {
      if (tab !== 'qr') return
      const f = [...(e.clipboardData?.files ?? [])].find(x => x.type.startsWith('image/'))
      if (f) { e.preventDefault(); fromImage(f) }
    }
    addEventListener('paste', h); return () => removeEventListener('paste', h)
  }) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="panel scroll">
      <h2>Authenticator</h2>

      <section className="card authadd">
        <h3>Konto hinzufügen</h3>
        <div className="tabs3 tabs4" role="tablist">
          {([['cam', 'Kamera'], ['qr', 'QR-Bild'], ['manual', 'Von Hand'], ['import', 'Import']] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
        </div>
        {tab === 'cam' && <CamTab is2fa={is2fa} onText={t => addText(t)} say={say} />}
        {tab === 'qr' && <QrTab busy={busy} onImage={fromImage} />}
        {tab === 'manual' && <Manual busy={busy} add={add} addText={addText} say={say} />}
        {tab === 'import' && <ImportTab busy={busy} addText={addText} />}
      </section>

      <div className="authbar">
        <h3>{entries.length} Konto{entries.length === 1 ? '' : 'en'}</h3>
        {entries.length > 6 && <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Konto suchen …" aria-label="Konto suchen" />}
      </div>
      {entries.length === 0
        ? <div className="empty small"><Icon n="clock" s={26} /><p>Noch keine 2FA-Konten.</p><small>Füge oben eines hinzu. Auch Logins mit eingetragenem 2FA-Secret erscheinen hier.</small></div>
        : <div className="authgrid">
          {shown.map(i => {
            const r = codes.get(i.id)
            const left = r ? r.period - (now % r.period) : 0
            return (
              <div key={i.id} className="acard">
                <div className="ahead"><b title={i.name}>{i.name}</b><button className="iconbtn" onClick={() => open(i.id)} aria-label={`${i.name} öffnen`} title="Eintrag öffnen"><Icon n="link" s={15} /></button></div>
                <small className="mut">{i.user || (i.kind === 'totp' ? '' : 'Login')}</small>
                {r && <button type="button" className="totp big" onClick={() => copy(r.code, '2FA-Code')} aria-label={`Code für ${i.name} kopieren`}>
                  <span className="code">{spaced(r.code)}</span>
                  <span className="timer"><i style={{ width: `${(left / r.period) * 100}%`, background: left <= 5 ? 'var(--bad)' : 'var(--acc)' }} /></span>
                  <small>{left}s</small>
                </button>}
              </div>
            )
          })}
        </div>}
    </div>
  )
}

function QrTab({ busy, onImage }: { busy: boolean; onImage: (b: Blob) => void }) {
  const [over, setOver] = useState(false)
  const pick = (fs?: FileList | File[] | null) => { const f = fs && [...fs].find(x => x.type.startsWith('image/')); if (f) onImage(f) }
  return (
    <label className={`qrdrop ${over ? 'over' : ''}`} onDragOver={e => { e.preventDefault(); e.stopPropagation(); setOver(true) }} onDragLeave={() => setOver(false)}
      onDrop={e => { e.preventDefault(); e.stopPropagation(); setOver(false); pick(e.dataTransfer.files) }}>
      <Icon n="upload" s={24} />
      <b>{busy ? 'Wird hinzugefügt …' : 'QR-Bild wählen oder hierher ziehen'}</b>
      <span className="mut small">Oder mit <kbd>Strg</kbd>+<kbd>V</kbd> einen Screenshot einfügen. Auch der „Konten übertragen"-Code von Google Authenticator funktioniert.</span>
      <input type="file" accept="image/*" hidden onChange={e => { pick(e.target.files); e.target.value = '' }} />
    </label>
  )
}

function Manual({ busy, add, addText, say }: { busy: boolean; add: (l: Imp[]) => Promise<boolean>; addText: (t: string) => Promise<boolean>; say: (m: string) => void }) {
  const [f, setF] = useState({ issuer: '', account: '', secret: '', alg: 'SHA1', digits: 6, period: 30 })
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF(s => ({ ...s, [k]: v }))
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const s = f.secret.trim()
    if (/^(otpauth|steam):\/\//i.test(s)) { if (await addText(s)) setF({ ...f, secret: '' }); return }
    if (!parseOtp(s)) { say('Das Secret ist ungültig. Erlaubt sind Buchstaben A–Z und Ziffern 2–7.'); return }
    if (!f.issuer.trim() && !f.account.trim()) { say('Gib einen Namen an.'); return }
    const totp = makeOtpauth({ issuer: f.issuer.trim(), account: f.account.trim(), secret: s, alg: f.alg, digits: f.digits, period: f.period })
    if (await add([{ kind: 'totp', name: f.issuer.trim() || f.account.trim(), user: f.issuer.trim() ? f.account.trim() : '', secret: '', url: '', note: '', tags: '', totp, fav: false }])) setF({ ...f, issuer: '', account: '', secret: '' })
  }
  return (
    <form className="authform" onSubmit={submit}>
      <label>Aussteller / Dienst<input value={f.issuer} onChange={e => set('issuer', e.target.value)} placeholder="GitHub" autoComplete="off" /></label>
      <label>Konto<input value={f.account} onChange={e => set('account', e.target.value)} placeholder="name@example.com" autoComplete="off" /></label>
      <label className="wide">Secret-Schlüssel (oder otpauth://-Link)<input className="mono" value={f.secret} onChange={e => set('secret', e.target.value)} placeholder="JBSWY3DPEHPK3PXP" autoComplete="off" spellCheck={false} /></label>
      <details className="wide"><summary>Erweitert</summary>
        <div className="authform">
          <label>Algorithmus<select value={f.alg} onChange={e => set('alg', e.target.value)}><option>SHA1</option><option>SHA256</option><option>SHA512</option></select></label>
          <label>Stellen<select value={f.digits} onChange={e => set('digits', Number(e.target.value))}><option>6</option><option>7</option><option>8</option></select></label>
          <label>Intervall (s)<input type="number" min={5} max={120} value={f.period} onChange={e => set('period', Number(e.target.value) || 30)} /></label>
        </div>
      </details>
      <div className="wide"><button className="btn primary" disabled={busy || !f.secret.trim()}><Icon n="plus" s={16} /> Hinzufügen</button></div>
    </form>
  )
}

function ImportTab({ busy, addText }: { busy: boolean; addText: (t: string, f?: string) => Promise<boolean> }) {
  const [text, setText] = useState('')
  async function file(f?: File) { if (f) await addText(await f.text(), f.name) }
  return (
    <div className="authform">
      <div className="wide">
        <p className="mut small" style={{ marginTop: 0 }}>Aegis, 2FAS, Raivo, Bitwarden Authenticator (JSON), Google Authenticator („Konten übertragen"-Link) oder eine Liste mit otpauth://-Links. Verschlüsselte Exporte werden nicht unterstützt.</p>
        <label className="btn" style={{ cursor: 'pointer' }}><Icon n="upload" s={16} /> Datei wählen
          <input type="file" hidden accept=".json,.2fas,.txt,.csv,.xml" onChange={e => { file(e.target.files?.[0]); e.target.value = '' }} /></label>
      </div>
      <label className="wide">Oder Links einfügen (einer pro Zeile)
        <textarea className="mono" rows={3} value={text} onChange={e => setText(e.target.value)} placeholder="otpauth://totp/GitHub:name?secret=…&issuer=GitHub" spellCheck={false} /></label>
      <div className="wide"><button className="btn primary" disabled={busy || !text.trim()} onClick={async () => { if (await addText(text)) setText('') }}>Hinzufügen</button></div>
    </div>
  )
}

/** QR-Code mit der Kamera scannen (Handy: Rückkamera). Läuft nur lokal im Browser; Bilder werden nicht gespeichert oder gesendet. */
function CamTab({ is2fa, onText, say }: { is2fa: (t: string) => boolean; onText: (t: string) => Promise<boolean>; say: (m: string) => void }) {
  const video = useRef<HTMLVideoElement>(null), canvas = useRef<HTMLCanvasElement>(null)
  const stream = useRef<MediaStream | null>(null), timer = useRef(0), busy = useRef(false), seen = useRef(new Set<string>())
  const [on, setOn] = useState(false), [err, setErr] = useState(''), [added, setAdded] = useState(0)

  const stop = () => { clearInterval(timer.current); stream.current?.getTracks().forEach(t => t.stop()); stream.current = null }
  useEffect(() => () => stop(), [])

  async function start() {
    setErr('')
    if (!navigator.mediaDevices?.getUserMedia) { setErr(window.isSecureContext ? 'Dieser Browser kann die Kamera nicht nutzen. Nimm „QR-Bild“ oder „Von Hand“.' : 'Die Kamera funktioniert nur über HTTPS oder auf diesem Rechner selbst (127.0.0.1). Öffne den Tresor über die https://-Adresse.'); return }
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
      stream.current = s
      const v = video.current!; v.srcObject = s; await v.play()
      setOn(true); seen.current.clear()
      timer.current = window.setInterval(tick, 200)
    } catch (e) {
      stop()
      const n = (e as DOMException).name
      setErr(n === 'NotAllowedError' ? 'Kamerazugriff abgelehnt. Erlaube ihn in den Browser-Einstellungen der Seite und versuche es erneut.' : n === 'NotFoundError' ? 'Keine Kamera gefunden.' : 'Die Kamera lässt sich nicht starten (belegt von einer anderen App?).')
    }
  }
  function end() { stop(); setOn(false) }

  async function tick() {
    if (busy.current || !video.current || !canvas.current) return
    const t = scanVideo(video.current, canvas.current)
    if (!t || seen.current.has(t)) return
    seen.current.add(t)
    if (!is2fa(t)) { say('Das ist kein 2FA-QR-Code.'); return }
    busy.current = true
    try { if (await onText(t)) setAdded(n => n + 1) } finally { busy.current = false }
  }

  return (
    <div className="camtab">
      <div className={`camview ${on ? 'on' : ''}`}>
        <video ref={video} playsInline muted aria-label="Kamerabild" />
        {on && <i className="camframe" aria-hidden="true" />}
        {!on && <div className="camidle"><Icon n="passkey" s={26} /><span className="mut small">Halte den QR-Code des Dienstes (oder Google Authenticator „Konten übertragen“) in das Bild.</span></div>}
      </div>
      <canvas ref={canvas} hidden />
      {err && <p className="warn-t small" role="alert"><Icon n="warn" s={14} /> {err}</p>}
      {on && <p className="small mut" style={{ margin: 0 }}>{added ? `${added} Code${added > 1 ? 's' : ''} hinzugefügt. ` : ''}Bei mehreren Codes (Google-Export) den nächsten einfach vorhalten.</p>}
      <div className="actions">
        {on ? <button className="btn" onClick={end}>Kamera beenden</button> : <button className="btn primary" onClick={start}><Icon n="passkey" s={16} /> Kamera starten</button>}
      </div>
    </div>
  )
}
