import qrcode from 'qrcode-generator'
import { useEffect, useState } from 'react'
import Icon from './Icon'
import { Meter } from './Screens'
import { lazy, Suspense } from 'react'
import { TextView, CsvView, isCsvExt, isPdfExt, isTextExt, MAX_EDIT } from './Viewer'
import { api, cardBrand, changed, ext, fmtDate, fmtSize, genPassword, groupCard, kindMeta, luhn, relTime, tagsOf, totpCode, type Item } from './lib'

interface Props {
  item: Item
  reload: () => Promise<void>
  say: (m: string, action?: { label: string; run: () => void }) => void
  copy: (v: string, what: string) => void
  onDelete: (id: string) => void
  onRestore: (id: string) => void
  onPurge: (id: string) => void
  onDirty: (dirty: boolean) => void
  onBack: () => void
}

/** Eingabefeld mit Beschriftung, optional verdeckt (Geheimnis) und Kopieren-Knopf. */
function Field({ label, value, onChange, copy, what, secret, mono, placeholder, open }: {
  label: string; value: string; onChange: (v: string) => void; copy?: (v: string, w: string) => void; what?: string
  secret?: boolean; mono?: boolean; placeholder?: string; open?: string
}) {
  const [show, setShow] = useState(false)
  useEffect(() => { // aufgedecktes Geheimnis nach 20 s wieder verbergen
    if (!show) return
    const t = setTimeout(() => setShow(false), 20_000)
    return () => clearTimeout(t)
  }, [show])
  return (
    <label>{label}
      <span className="inline">
        <input className={mono || secret ? 'mono' : ''} type={secret && !show ? 'password' : 'text'} value={value} placeholder={placeholder}
          onChange={e => onChange(e.target.value)} autoComplete="off" spellCheck={false} />
        {secret && <button type="button" className="btn icon" onClick={() => setShow(s => !s)} aria-label={show ? 'Verbergen' : 'Anzeigen'}><Icon n={show ? 'eyeoff' : 'eye'} /></button>}
        {copy && <button type="button" className="btn icon" onClick={() => copy(value, what ?? label)} aria-label={`${label} kopieren`}><Icon n="copy" /></button>}
        {open && /^https?:\/\//.test(open) && <a className="btn icon" href={open} target="_blank" rel="noreferrer noopener" aria-label="Öffnen"><Icon n="ext" /></a>}
      </span>
    </label>
  )
}

export default function Detail({ item, reload, say, copy, onDelete, onRestore, onPurge, onDirty, onBack }: Props) {
  const [f, setF] = useState(item)
  const [text, setText] = useState<string | null>(null)
  const [orig, setOrig] = useState('')
  const [edit, setEdit] = useState(item.kind === 'file' && item.size === 0) // neue, leere Datei: gleich bearbeiten
  const fe = ext(item.name)
  const textFile = item.kind === 'file' && (isTextExt(fe) || isCsvExt(fe)) && item.size <= MAX_EDIT
  const [len, setLen] = useState(22)
  const [sym, setSym] = useState(true)
  const set = <K extends keyof Item>(k: K, v: Item[K]) => setF(p => ({ ...p, [k]: v }))
  const ex = (k: string) => f.extra?.[k] ?? ''
  const setEx = (k: string, v: string) => setF(p => ({ ...p, extra: { ...p.extra, [k]: v } }))
  const meta = kindMeta(item.kind)
  const src = `/api/blob/${item.id}`

  useEffect(() => {
    if (meta.blob || textFile) api('GET', src).then(r => r.text()).then(t => { setText(t); setOrig(t) })
  }, [meta.blob, textFile, src])

  const dirty = (['name', 'user', 'secret', 'url', 'note', 'tags', 'totp'] as const).some(k => f[k] !== item[k])
    || JSON.stringify(f.extra ?? {}) !== JSON.stringify(item.extra ?? {}) || (text !== null && text !== orig)

  async function save(patch: Partial<Item> = {}) {
    await api('PUT', `/api/item/${item.id}`, JSON.stringify({ ...f, ...patch }))
    if (text !== null && text !== orig) { await api('PUT', src, text); setOrig(text) }
    await reload(); say('Gespeichert')
  }
  function download(blob: Blob, name: string) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  }
  const trashed = item.deleted > 0
  useEffect(() => { onDirty(dirty && !trashed) }, [dirty, trashed]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onDirty(false), []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // Strg/⌘+S speichert
    const h = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (dirty && !trashed) save() } }
    addEventListener('keydown', h); return () => removeEventListener('keydown', h)
  }) // eslint-disable-line react-hooks/exhaustive-deps
  const toggleFav = async () => { set('fav', !f.fav); await save({ fav: !f.fav }) }
  const vpnExt = ex('protocol') === 'openvpn' ? '.ovpn' : '.conf'

  const sub = item.kind === 'file' ? `Datei · ${fmtSize(item.size)}${item.stored && item.stored < item.size ? ` (auf dem Stick ${fmtSize(item.stored)})` : ''}` : meta.label
  const hasPw = item.kind === 'password'

  return (
    <div className="detail">
      <header className="dhead">
        <button className="btn icon back" onClick={onBack} aria-label="Zurück"><Icon n="back" /></button>
        <span className={`ico k-${item.kind}`}><Icon n={meta.icon} /></span>
        <div className="grow"><h2>{item.name}</h2><small className="mut" title={`erstellt ${fmtDate(item.ts)} · geändert ${fmtDate(changed(item))}`}>{sub} · geändert {relTime(changed(item))}</small></div>
        <button className={`btn icon ${f.fav ? 'on' : ''}`} onClick={toggleFav} aria-label="Favorit" aria-pressed={f.fav}><Icon n="star" fill={f.fav} /></button>
      </header>

      {trashed && (
        <div className="notice bad"><Icon n="trash" s={16} /><span><b>Dieser Eintrag liegt im Papierkorb</b> (gelöscht {fmtDate(item.deleted)}). Er wird am {fmtDate(item.deleted + 30 * 86400)} endgültig entfernt.</span></div>
      )}
      <fieldset disabled={trashed} className="plain">
      <label>Name<input value={f.name} onChange={e => set('name', e.target.value)} /></label>

      {(hasPw || item.kind === 'app') && <>
        <Field label={item.kind === 'app' ? 'Konto / E-Mail' : 'Benutzer'} value={f.user} onChange={v => set('user', v)} copy={copy} what="Benutzer" />
        <Field label={item.kind === 'app' ? 'Lizenzschlüssel / Passwort' : 'Passwort'} value={f.secret} onChange={v => set('secret', v)} copy={copy} what="Passwort" secret />
        {hasPw && <Meter pw={f.secret} />}
        {hasPw && (
          <div className="gen">
            <button className="btn" onClick={() => set('secret', genPassword(len, sym))}><Icon n="refresh" s={16} /> Generieren</button>
            <select value={len} onChange={e => setLen(+e.target.value)} aria-label="Länge">{[14, 18, 22, 32, 48].map(n => <option key={n} value={n}>{n} Zeichen</option>)}</select>
            <label className="check"><input type="checkbox" checked={sym} onChange={e => setSym(e.target.checked)} /> Sonderzeichen</label>
          </div>
        )}
        {item.kind === 'app' && <div className="grid2">
          <label>Hersteller<input value={ex('vendor')} onChange={e => setEx('vendor', e.target.value)} /></label>
          <label>Version<input value={ex('version')} onChange={e => setEx('version', e.target.value)} /></label>
        </div>}
        <Field label="Website" value={f.url} onChange={v => set('url', v)} placeholder="https://…" open={f.url} />
        <Totp secret={f.totp} onChange={v => set('totp', v)} copy={copy} />
        <label>Notiz<textarea rows={4} value={f.note} onChange={e => set('note', e.target.value)} /></label>
      </>}

      {item.kind === 'totp' && <>
        <Field label="Konto / E-Mail" value={f.user} onChange={v => set('user', v)} copy={copy} what="Konto" />
        <Field label="Dienst / Website" value={f.url} onChange={v => set('url', v)} placeholder="https://…" open={f.url} />
        <Totp secret={f.totp} onChange={v => set('totp', v)} copy={copy} big />
        <label>Notiz<textarea rows={3} value={f.note} onChange={e => set('note', e.target.value)} /></label>
      </>}

      {item.kind === 'passkey' && <>
        <div className="notice"><Icon n="warn" s={16} /><span>Hier werden Passkeys <b>gesichert</b>, nicht benutzt: Zum Anmelden braucht der Dienst weiterhin dein Gerät oder deinen Passwortmanager. Über <b>Importieren &amp; Exportieren</b> tauschst du sie mit Bitwarden aus.</span></div>
        <Field label="Website" value={f.url} onChange={v => set('url', v)} placeholder="https://…" open={f.url} />
        <div className="grid2">
          <Field label="Domain (rpId)" value={ex('rp_id')} onChange={v => setEx('rp_id', v)} copy={copy} what="Domain" />
          <Field label="Benutzername" value={f.user} onChange={v => set('user', v)} copy={copy} what="Benutzername" />
        </div>
        <Field label="Anzeigename" value={ex('user_display_name')} onChange={v => setEx('user_display_name', v)} />
        <Field label="Credential-ID" value={ex('credential_id')} onChange={v => setEx('credential_id', v)} copy={copy} what="Credential-ID" mono />
        <Field label="User-Handle" value={ex('user_handle')} onChange={v => setEx('user_handle', v)} copy={copy} what="User-Handle" mono />
        <Field label="Privater Schlüssel (PKCS#8, Base64)" value={ex('private_key')} onChange={v => setEx('private_key', v)} copy={copy} what="Schlüssel" secret />
        <div className="grid2">
          <Field label="Zähler" value={ex('counter')} onChange={v => setEx('counter', v)} />
          <Field label="Erstellt" value={ex('created')} onChange={v => setEx('created', v)} />
        </div>
        <label>Notiz<textarea rows={3} value={f.note} onChange={e => set('note', e.target.value)} /></label>
      </>}

      {item.kind === 'vpn' && <>
        <div className="grid2">
          <label>Protokoll
            <select value={ex('protocol') || 'other'} onChange={e => setEx('protocol', e.target.value)}>
              <option value="wireguard">WireGuard</option><option value="openvpn">OpenVPN</option><option value="other">Andere</option>
            </select></label>
          <Field label="Server / Endpoint" value={f.url} onChange={v => set('url', v)} copy={copy} what="Server" />
        </div>
        <div className="grid2">
          <Field label="Benutzer (falls nötig)" value={f.user} onChange={v => set('user', v)} copy={copy} what="Benutzer" />
          <Field label="Passwort (falls nötig)" value={f.secret} onChange={v => set('secret', v)} copy={copy} what="Passwort" secret />
        </div>
        <label>Konfiguration<textarea className="big mono" value={text ?? ''} onChange={e => setText(e.target.value)} disabled={text === null} spellCheck={false} /></label>
        <label>Notiz<textarea rows={2} value={f.note} onChange={e => set('note', e.target.value)} /></label>
      </>}

      {item.kind === 'bitwarden' && <>
        <div className="notice"><Icon n="warn" s={16} /><span>Gespeichert wird nur, was zum Anmelden an dein lokales <code>bw</code> nötig ist. Dein <b>Bitwarden-Master-Passwort und Zwei-Faktor-Codes werden nie gespeichert</b>. Die Karte „Bitwarden verbinden“ (Import &amp; Export) nutzt diesen Eintrag zum Anmelden.</span></div>
        <label>Anmeldeart
          <select value={ex('method') || 'apikey'} onChange={e => setEx('method', e.target.value)}>
            <option value="apikey">API-Schlüssel</option><option value="password">E-Mail + Passwort</option><option value="sso">SSO</option>
          </select></label>
        {(ex('method') || 'apikey') === 'apikey' && <>
          <Field label="client_id (user.…)" value={f.user} onChange={v => set('user', v)} copy={copy} what="client_id" mono />
          <Field label="client_secret" value={f.secret} onChange={v => set('secret', v)} copy={copy} what="client_secret" secret />
        </>}
        {ex('method') === 'password' && <>
          <Field label="E-Mail-Adresse" value={f.user} onChange={v => set('user', v)} copy={copy} what="E-Mail" />
          <label>Zwei-Faktor-Art
            <select value={ex('twofa')} onChange={e => setEx('twofa', e.target.value)}>
              <option value="">Keine</option><option value="0">Authenticator-App</option><option value="1">E-Mail-Code</option><option value="3">YubiKey (OTP)</option>
            </select></label>
        </>}
        {ex('method') === 'sso' && <Field label="Organisationskennung" value={ex('identifier')} onChange={v => setEx('identifier', v)} />}
        <Field label="Server (leer = Bitwarden-Cloud, EU: https://vault.bitwarden.eu)" value={f.url} onChange={v => set('url', v)} placeholder="https://…" />
        <label>Notiz<textarea rows={2} value={f.note} onChange={e => set('note', e.target.value)} /></label>
      </>}

      {item.kind === 'card' && <>
        <Field label="Karteninhaber" value={ex('holder')} onChange={v => setEx('holder', v)} copy={copy} what="Karteninhaber" />
        <Field label="Kartennummer" value={ex('number')} onChange={v => setEx('number', v)} copy={(v, w) => copy(v.replace(/\D/g, ''), w)} what="Kartennummer" secret mono />
        {ex('number') && (
          <p className="small" style={{ margin: '6px 0 0' }}>
            <span className="mono">{groupCard(ex('number'))}</span> · {cardBrand(ex('number')) || 'Marke unbekannt'} · {luhn(ex('number')) ? <span className="ok-t">Prüfziffer gültig</span> : <span className="warn-t" style={{ display: 'inline' }}>Prüfziffer ungültig (Tippfehler?)</span>}
          </p>
        )}
        <div className="grid2">
          <label>Ablauf Monat<input value={ex('exp_month')} onChange={e => setEx('exp_month', e.target.value.replace(/\D/g, '').slice(0, 2))} inputMode="numeric" placeholder="MM" /></label>
          <label>Ablauf Jahr<input value={ex('exp_year')} onChange={e => setEx('exp_year', e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" placeholder="JJJJ" /></label>
        </div>
        <div className="grid2">
          <Field label="Sicherheitscode (CVV)" value={ex('code')} onChange={v => setEx('code', v)} copy={copy} what="CVV" secret />
          <Field label="PIN" value={ex('pin')} onChange={v => setEx('pin', v)} copy={copy} what="PIN" secret />
        </div>
        <label>Notiz<textarea rows={3} value={f.note} onChange={e => set('note', e.target.value)} /></label>
      </>}

      {item.kind === 'wifi' && <>
        <Field label="Netzwerkname (SSID)" value={f.user} onChange={v => set('user', v)} copy={copy} what="SSID" />
        <Field label="WLAN-Passwort" value={f.secret} onChange={v => set('secret', v)} copy={copy} what="WLAN-Passwort" secret />
        <div className="grid2">
          <label>Sicherheit
            <select value={ex('security') || 'WPA'} onChange={e => setEx('security', e.target.value)}>
              <option value="WPA">WPA/WPA2/WPA3</option><option value="WEP">WEP</option><option value="nopass">Offen (kein Passwort)</option>
            </select></label>
          <label className="check" style={{ alignSelf: 'end' }}><input type="checkbox" checked={ex('hidden') === 'true'} onChange={e => setEx('hidden', String(e.target.checked))} /> Verstecktes Netzwerk</label>
        </div>
        {f.user && <WifiQr ssid={f.user} pw={f.secret} sec={ex('security') || 'WPA'} hidden={ex('hidden') === 'true'} />}
        <label>Notiz<textarea rows={2} value={f.note} onChange={e => set('note', e.target.value)} /></label>
      </>}

      {item.kind === 'text' && <label>Inhalt<textarea className="big mono" value={text ?? ''} onChange={e => setText(e.target.value)} disabled={text === null} /></label>}
      {textFile && (
        <>
          <div className="actions" style={{ marginTop: 0 }}>
            <button type="button" className={`btn ${edit ? 'primary' : ''}`} onClick={() => setEdit(v => !v)}>{edit ? 'Nur ansehen' : 'Bearbeiten'}</button>
            <span className="mut small">{isCsvExt(fe) ? 'Tabelle' : 'Text'} · {fmtSize(item.size)}</span>
          </div>
          {text === null ? <p className="mut small">Wird geladen …</p> : isCsvExt(fe) ? <CsvView key={item.id} text={text} setText={setText} edit={edit} /> : <TextView text={text} setText={setText} edit={edit} />}
        </>
      )}
      {item.kind === 'file' && !textFile && <Preview name={item.name} src={src} copy={copy} />}

      {['password', 'app', 'wifi'].includes(item.kind) && item.history?.length > 0 && <History item={item} copy={copy} restore={s => set('secret', s)} />}
      <label>Tags (Komma-getrennt)<input value={f.tags} onChange={e => set('tags', e.target.value)} placeholder="arbeit, bank, privat" /></label>
      {tagsOf(f.tags).length > 0 && <div className="chips">{tagsOf(f.tags).map(t => <span key={t} className="chip">{t}</span>)}</div>}

      </fieldset>

      {trashed ? (
        <div className="actions">
          <button className="btn primary" onClick={() => onRestore(item.id)}><Icon n="undo" s={16} /> Wiederherstellen</button>
          <span className="grow" />
          <button className="btn danger" onClick={() => { if (confirm(`„${item.name}“ endgültig löschen? Das lässt sich nicht rückgängig machen.`)) onPurge(item.id) }}><Icon n="trash" s={16} /> Endgültig löschen</button>
        </div>
      ) : (
        <div className="actions">
          <button className="btn primary" disabled={!dirty} onClick={() => save()} title="Strg/⌘ + S">Speichern</button>
          {item.kind === 'file' && <button className="btn" onClick={async () => download(await (await api('GET', src)).blob(), item.name)}><Icon n="download" s={16} /> Herunterladen</button>}
          {item.kind === 'vpn' && <button className="btn" onClick={() => download(new Blob([text ?? ''], { type: 'text/plain' }), item.name.replace(/\.[^.]+$/, '') + vpnExt)}><Icon n="download" s={16} /> Als Datei speichern</button>}
          {(item.kind === 'text' || item.kind === 'vpn') && <button className="btn" onClick={() => copy(text ?? '', item.kind === 'vpn' ? 'Konfiguration' : 'Text')}><Icon n="copy" s={16} /> Kopieren</button>}
          <span className="grow" />
          <button className="btn danger" onClick={() => onDelete(item.id)}><Icon n="trash" s={16} /> In den Papierkorb</button>
        </div>
      )}
    </div>
  )
}

function Totp({ secret, onChange, copy, big }: { secret: string; onChange: (v: string) => void; copy: (v: string, w: string) => void; big?: boolean }) {
  const [res, setRes] = useState<{ code: string; period: number } | null>(null)
  const [left, setLeft] = useState(30)
  useEffect(() => {
    let live = true
    const tick = async () => {
      const r = secret.trim() ? await totpCode(secret).catch(() => null) : null
      if (!live) return
      setRes(r); if (r) setLeft(r.period - (Math.floor(Date.now() / 1000) % r.period))
    }
    tick(); const t = setInterval(tick, 1000)
    return () => { live = false; clearInterval(t) }
  }, [secret])
  const shown = res ? (res.code.length === 6 ? `${res.code.slice(0, 3)} ${res.code.slice(3)}` : res.code.length === 8 ? `${res.code.slice(0, 4)} ${res.code.slice(4)}` : res.code) : ''
  return (
    <label>2FA-Secret (Base32, otpauth://- oder steam://-Link)
      <input className="mono" value={secret} onChange={e => onChange(e.target.value)} placeholder="JBSWY3DPEHPK3PXP" autoComplete="off" spellCheck={false} />
      {res && (
        <button type="button" className={`totp ${big ? 'big' : ''}`} onClick={() => copy(res.code, '2FA-Code')} aria-label="2FA-Code kopieren">
          <span className="code">{shown}</span>
          <span className="timer"><i style={{ width: `${(left / res.period) * 100}%`, background: left <= 5 ? 'var(--bad)' : 'var(--acc)' }} /></span>
          <small>{left}s</small>
        </button>
      )}
    </label>
  )
}

const Pdf = lazy(() => import('./Pdf'))

function Preview({ name, src, copy }: { name: string; src: string; copy: (v: string, what: string) => void }) {
  const e = ext(name)
  if (isPdfExt(e)) return <Suspense fallback={<p className="mut small">PDF wird geladen …</p>}><Pdf src={src} copy={copy} /></Suspense>
  if (isTextExt(e) || isCsvExt(e)) return <p className="mut">Datei zu groß für die Anzeige im Tresor (über 5 MB). Zum Öffnen herunterladen.</p>
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(e)) return <img className="preview" src={src} alt={name} />
  if (['mp4', 'webm'].includes(e)) return <video className="preview" controls src={src} />
  if (['mp3', 'ogg', 'wav'].includes(e)) return <audio className="preview" controls src={src} />
  return <p className="mut">Keine Vorschau für <code>.{e || 'datei'}</code>. Zum Öffnen herunterladen.</p>
}

/** QR-Code zum Teilen eines WLANs (Handy-Kamera → verbinden). Wird lokal im Browser erzeugt. */
function WifiQr({ ssid, pw, sec, hidden }: { ssid: string; pw: string; sec: string; hidden: boolean }) {
  const esc = (s: string) => s.replace(/([\\;,:"])/g, '\\$1')
  const payload = `WIFI:T:${sec};S:${esc(ssid)};${sec === 'nopass' ? '' : `P:${esc(pw)};`}H:${hidden};;`
  let svg = ''
  try { const q = qrcode(0, 'M'); q.addData(payload); q.make(); svg = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }) } catch { /* zu lang */ }
  return svg ? (
    <div className="qrbox">
      <div className="qr" aria-label={`QR-Code für WLAN ${ssid}`} dangerouslySetInnerHTML={{ __html: svg }} />
      <p className="mut small">Mit der Kamera-App scannen, um dem Netzwerk beizutreten. Der Code enthält das Passwort, zeige ihn nur Vertrauten.</p>
    </div>
  ) : <p className="mut small">QR-Code nicht möglich (Daten zu lang).</p>
}

/** Frühere Werte des Geheimnisses (neueste zuerst). */
function History({ item, copy, restore }: { item: Item; copy: (v: string, w: string) => void; restore: (s: string) => void }) {
  const [shown, setShown] = useState<number | null>(null)
  const list = [...item.history].reverse()
  return (
    <details className="hist">
      <summary><Icon n="history" s={15} /> Verlauf ({list.length})</summary>
      <ul>
        {list.map((h, i) => (
          <li key={h.ts + ':' + i}>
            <span className="mut small">{fmtDate(h.ts)}</span>
            <code className="mono">{shown === i ? h.secret : '••••••••••'}</code>
            <button type="button" className="btn icon" onClick={() => setShown(shown === i ? null : i)} aria-label="Anzeigen"><Icon n={shown === i ? 'eyeoff' : 'eye'} s={15} /></button>
            <button type="button" className="btn icon" onClick={() => copy(h.secret, 'Früheres Passwort')} aria-label="Kopieren"><Icon n="copy" s={15} /></button>
            <button type="button" className="btn" onClick={() => restore(h.secret)}>Wieder einsetzen</button>
          </li>
        ))}
      </ul>
      <p className="mut small">Zum Übernehmen „Wieder einsetzen“ und dann speichern.</p>
    </details>
  )
}
