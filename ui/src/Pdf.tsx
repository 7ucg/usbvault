import { useEffect, useRef, useState } from 'react'
import * as pdfjs from 'pdfjs-dist'
import PdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker&inline'
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFWorker, RenderTask } from 'pdfjs-dist'
import Icon from './Icon'
import { api } from './lib'

/** PDF-Anzeige mit pdf.js: Seite für Seite, Zoom, Seitentext kopieren. Läuft vollständig im Browser, nichts wird gesendet. */
export default function Pdf({ src, copy }: { src: string; copy: (v: string, what: string) => void }) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [err, setErr] = useState('')
  const [page, setPage] = useState(1)
  const [zoom, setZoom] = useState(1)
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), task = useRef<RenderTask | null>(null)
  const [width, setWidth] = useState(0)

  useEffect(() => {
    let dead = false, loading: PDFDocumentLoadingTask | null = null, worker: PDFWorker | null = null
    ;(async () => {
      try {
        const buf = await (await api('GET', src)).arrayBuffer()
        worker = new pdfjs.PDFWorker({ port: new PdfWorker() as never }) // Typ in pdfjs-dist 6 zu eng (null), zur Laufzeit ist ein Worker erlaubt // eigener Worker je Dokument, wird beim Schließen beendet
        loading = pdfjs.getDocument({ data: new Uint8Array(buf), worker, enableXfa: false })
        const d = await loading.promise
        if (!dead) setDoc(d)
      } catch (e) {
        if (!dead) setErr((e as Error).name === 'PasswordException' ? 'Dieses PDF ist passwortgeschützt. Lade es herunter und öffne es mit einem PDF-Programm.' : 'Das PDF konnte nicht angezeigt werden. Lade es herunter und öffne es mit einem PDF-Programm.')
      }
    })()
    return () => { dead = true; loading?.destroy(); worker?.destroy() }
  }, [src])

  useEffect(() => {
    const el = box.current; if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth)); ro.observe(el); setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [doc])

  useEffect(() => {
    if (!doc || !canvas.current || !width) return
    let dead = false
    ;(async () => {
      const p = await doc.getPage(page)
      const fit = (width - 2) / p.getViewport({ scale: 1 }).width
      const dpr = window.devicePixelRatio || 1
      const vp = p.getViewport({ scale: fit * zoom * dpr })
      const c = canvas.current!
      if (dead) return
      task.current?.cancel()
      c.width = Math.floor(vp.width); c.height = Math.floor(vp.height)
      c.style.width = `${Math.floor(vp.width / dpr)}px`; c.style.height = `${Math.floor(vp.height / dpr)}px`
      const t = p.render({ canvas: c, viewport: vp }); task.current = t
      await t.promise.catch(() => {}) // abgebrochen, wenn schon die nächste Seite kommt
    })()
    return () => { dead = true; task.current?.cancel() }
  }, [doc, page, zoom, width])

  async function pageText() {
    if (!doc) return
    const t = await (await doc.getPage(page)).getTextContent()
    const s = t.items.map(i => ('str' in i ? i.str + (i.hasEOL ? '\n' : ' ') : '')).join('').replace(/ +\n/g, '\n').trim()
    s ? copy(s, `Text von Seite ${page}`) : copy('', '')
  }

  if (err) return <p className="warn-t small"><Icon n="warn" s={14} /> {err}</p>
  if (!doc) return <p className="mut small">PDF wird geladen …</p>
  const n = doc.numPages
  return (
    <div className="fileview pdfview">
      <div className="pdfbar">
        <button className="btn" disabled={page <= 1} onClick={() => setPage(p => p - 1)} aria-label="Vorherige Seite">‹</button>
        <span className="small">Seite <input className="pg" type="number" min={1} max={n} value={page} onChange={e => setPage(Math.min(n, Math.max(1, Number(e.target.value) || 1)))} aria-label="Seitennummer" /> / {n}</span>
        <button className="btn" disabled={page >= n} onClick={() => setPage(p => p + 1)} aria-label="Nächste Seite">›</button>
        <span className="grow" />
        <button className="btn" onClick={() => setZoom(z => Math.max(0.5, +(z - 0.25).toFixed(2)))} aria-label="Verkleinern">−</button>
        <span className="small mut">{Math.round(zoom * 100)} %</span>
        <button className="btn" onClick={() => setZoom(z => Math.min(4, +(z + 0.25).toFixed(2)))} aria-label="Vergrößern">+</button>
        <button className="btn" onClick={pageText} title="Text dieser Seite kopieren"><Icon n="copy" s={14} /> Text</button>
      </div>
      <div className="pdfpage" ref={box}><canvas ref={canvas} aria-label={`PDF-Seite ${page} von ${n}`} /></div>
    </div>
  )
}
