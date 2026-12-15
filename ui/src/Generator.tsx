import { useMemo, useState } from 'react'
import Icon from './Icon'
import { Meter } from './Screens'
import { genFrom } from './lib'

type Mode = 'random' | 'syllables' | 'pin'
const SIM = /[0O1lI|]/g // leicht verwechselbare Zeichen

function make(mode: Mode, o: { len: number; lower: boolean; upper: boolean; digits: boolean; symbols: boolean; noSim: boolean; words: number }) {
  if (mode === 'pin') return { pw: genFrom('0123456789', o.len), bits: o.len * Math.log2(10) }
  if (mode === 'syllables') {
    // Merkbar und tippbar: Konsonant+Vokal-Silben, Gruppen mit Bindestrich, am Ende eine Ziffer
    const C = 'bdfgklmnprstvz', V = 'aeiou'
    const syl = () => genFrom(C, 1) + genFrom(V, 1)
    const word = () => Array.from({ length: 3 }, syl).join('')
    const words = Array.from({ length: o.words }, word)
    const pw = words.join('-') + genFrom('0123456789', 1)
    return { pw, bits: o.words * 3 * Math.log2(C.length * V.length) + Math.log2(10) }
  }
  let set = (o.lower ? 'abcdefghijklmnopqrstuvwxyz' : '') + (o.upper ? 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' : '') + (o.digits ? '0123456789' : '') + (o.symbols ? '!@#$%^&*-_=+?' : '')
  if (o.noSim) set = set.replace(SIM, '')
  if (!set) set = 'abcdefghijklmnopqrstuvwxyz'
  return { pw: genFrom(set, o.len), bits: o.len * Math.log2(set.length) }
}

export default function Generator({ copy }: { copy: (v: string, w: string) => void }) {
  const [mode, setMode] = useState<Mode>('random')
  const [len, setLen] = useState(24)
  const [opt, setOpt] = useState({ lower: true, upper: true, digits: true, symbols: true, noSim: false })
  const [words, setWords] = useState(4)
  const [n, setN] = useState(0) // zählt „Neu“-Klicks, löst neue Erzeugung aus
  const pinLen = Math.min(len, 12)
  const out = useMemo(() => make(mode, { ...opt, len: mode === 'pin' ? pinLen : len, words }), [mode, len, opt, words, n, pinLen]) // eslint-disable-line react-hooks/exhaustive-deps
  const tog = (k: keyof typeof opt) => setOpt(o => ({ ...o, [k]: !o[k] }))

  return (
    <div className="panel scroll">
      <h2>Passwort-Generator</h2>
      <section className="card">
        <div className="tabs3" role="tablist">
          {([['random', 'Zufällig'], ['syllables', 'Merkbar'], ['pin', 'PIN']] as const).map(([m, l]) => (
            <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>{l}</button>
          ))}
        </div>
        <div className="genout mono" aria-live="polite">{out.pw}</div>
        <Meter pw={mode === 'pin' ? out.pw + 'Aa1!' : out.pw} />
        <p className="mut small">Entropie ca. {Math.round(out.bits)} Bit{mode === 'pin' ? ' (PINs sind nur mit Sperre nach Fehlversuchen sicher)' : ''}. Wird nur lokal im Browser erzeugt (Web Crypto).</p>
        <div className="row">
          <button className="btn primary" onClick={() => copy(out.pw, 'Passwort')}><Icon n="copy" s={16} /> Kopieren</button>
          <button className="btn" onClick={() => setN(n + 1)}><Icon n="refresh" s={16} /> Neu erzeugen</button>
        </div>
      </section>
      <section className="card">
        {mode === 'syllables'
          ? <label>Wörter: {words}<input type="range" min={3} max={8} value={words} onChange={e => setWords(+e.target.value)} /></label>
          : <label>Länge: {mode === 'pin' ? pinLen : len}<input type="range" min={mode === 'pin' ? 4 : 8} max={mode === 'pin' ? 12 : 128} value={mode === 'pin' ? pinLen : len} onChange={e => setLen(+e.target.value)} /></label>}
        {mode === 'random' && <div className="grid2">
          <label className="check"><input type="checkbox" checked={opt.lower} onChange={() => tog('lower')} /> Kleinbuchstaben</label>
          <label className="check"><input type="checkbox" checked={opt.upper} onChange={() => tog('upper')} /> Großbuchstaben</label>
          <label className="check"><input type="checkbox" checked={opt.digits} onChange={() => tog('digits')} /> Ziffern</label>
          <label className="check"><input type="checkbox" checked={opt.symbols} onChange={() => tog('symbols')} /> Sonderzeichen</label>
          <label className="check"><input type="checkbox" checked={opt.noSim} onChange={() => tog('noSim')} /> Ähnliche Zeichen meiden (0 O 1 l I)</label>
        </div>}
      </section>
    </div>
  )
}
