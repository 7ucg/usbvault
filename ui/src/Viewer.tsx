import { useMemo, useState } from 'react'
import Icon from './Icon'
import { readCsv, writeCsv, type Csv } from './csv.ts'

const TEXT = ['txt', 'md', 'log', 'json', 'xml', 'yml', 'yaml', 'ini', 'conf', 'cfg', 'toml', 'env', 'sh', 'bat', 'ps1', 'py', 'js', 'ts', 'css', 'html', 'htm', 'sql', 'tex', 'rtf', 'srt', 'vtt', 'ovpn', 'gitignore']
export const isCsvExt = (e: string) => e === 'csv' || e === 'tsv'
export const isTextExt = (e: string) => TEXT.includes(e)
export const isPdfExt = (e: string) => e === 'pdf'
/** Obergrenze für Anzeige/Bearbeitung im Browser; größere Dateien nur herunterladen. */
export const MAX_EDIT = 5 << 20

/** Text anzeigen und bearbeiten. Änderungen laufen über `setText`; gespeichert wird im Eintrag (Speichern / Strg+S). */
export function TextView({ text, setText, edit }: { text: string; setText: (t: string) => void; edit: boolean }) {
  const [wrap, setWrap] = useState(true)
  const lines = useMemo(() => text.split('\n').length, [text])
  return (
    <div className="fileview">
      <textarea className="big mono filetext" value={text} readOnly={!edit} wrap={wrap ? 'soft' : 'off'} onChange={e => setText(e.target.value)} spellCheck={false} aria-label="Dateiinhalt" />
      <div className="filebar small mut">
        <span>{lines.toLocaleString('de-DE')} Zeilen · {text.length.toLocaleString('de-DE')} Zeichen{edit ? '' : ' · nur Ansicht'}</span>
        <label className="check"><input type="checkbox" checked={wrap} onChange={e => setWrap(e.target.checked)} /> Zeilenumbruch</label>
      </div>
    </div>
  )
}

const PAGE = 500
const cmp = (a: string, b: string) => {
  const x = parseFloat(a.replace(',', '.')), y = parseFloat(b.replace(',', '.'))
  return !isNaN(x) && !isNaN(y) && /^[\s\d.,+-]+$/.test(a + b) ? x - y : a.localeCompare(b, 'de', { numeric: true })
}

/** CSV als Tabelle: sortieren, filtern, bei „Bearbeiten“ Zellen ändern sowie Zeilen und Spalten hinzufügen oder löschen. */
export function CsvView({ text, setText, edit }: { text: string; setText: (t: string) => void; edit: boolean }) {
  const [csv, setCsv] = useState<Csv>(() => readCsv(text)) // Start-Inhalt; danach ist die Tabelle die Quelle
  const [header, setHeader] = useState(true)
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null)
  const [shown, setShown] = useState(PAGE)
  const cols = Math.max(0, ...csv.rows.map(r => r.length))
  const head = header ? csv.rows[0] : undefined

  const change = (rows: string[][]) => { const n = { ...csv, rows }; setCsv(n); setText(writeCsv(n)) }
  const setCell = (r: number, c: number, v: string) => change(csv.rows.map((row, i) => (i === r ? Object.assign([...row.concat(Array(Math.max(0, cols - row.length)).fill(''))], { [c]: v }) : row)))

  const body = useMemo(() => {
    const t = q.toLowerCase()
    let v = csv.rows.map((r, i) => ({ r, i })).slice(header ? 1 : 0).filter(x => !t || x.r.some(c => c.toLowerCase().includes(t)))
    if (sort) v = [...v].sort((a, b) => sort.dir * cmp(a.r[sort.col] ?? '', b.r[sort.col] ?? ''))
    return v
  }, [csv.rows, q, sort, header])

  const th = (c: number) => (
    <th key={c} onClick={() => !edit && setSort(s => (s?.col === c ? (s.dir === 1 ? { col: c, dir: -1 } : null) : { col: c, dir: 1 }))} className={edit ? '' : 'sortable'} aria-sort={sort?.col === c ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
      {edit ? <input value={head?.[c] ?? ''} onChange={e => setCell(0, c, e.target.value)} aria-label={`Spaltenname ${c + 1}`} /> : <>{head?.[c] || `Spalte ${c + 1}`}{sort?.col === c ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}</>}
      {edit && <button className="x" onClick={() => change(csv.rows.map(r => r.filter((_, k) => k !== c)))} title="Spalte löschen" aria-label={`Spalte ${c + 1} löschen`}>×</button>}
    </th>
  )

  return (
    <div className="fileview">
      <div className="csvtools">
        <input type="search" value={q} onChange={e => { setQ(e.target.value); setShown(PAGE) }} placeholder="In der Tabelle suchen …" aria-label="Tabelle durchsuchen" />
        <label className="check"><input type="checkbox" checked={header} onChange={e => setHeader(e.target.checked)} /> Erste Zeile ist Kopfzeile</label>
        {edit && <>
          <button className="btn" onClick={() => change([...csv.rows, Array(Math.max(cols, 1)).fill('')])}><Icon n="plus" s={14} /> Zeile</button>
          <button className="btn" onClick={() => change(csv.rows.length ? csv.rows.map(r => [...r.concat(Array(cols - r.length).fill('')), '']) : [['']])}><Icon n="plus" s={14} /> Spalte</button>
        </>}
      </div>
      <div className="csvwrap">
        <table className="csvtable">
          {header && head && <thead><tr><th className="rn">#</th>{Array.from({ length: cols }, (_, c) => th(c))}{edit && <th className="rn" />}</tr></thead>}
          <tbody>
            {body.slice(0, shown).map(({ r, i }) => (
              <tr key={i}>
                <td className="rn">{header ? i : i + 1}</td>
                {Array.from({ length: cols }, (_, c) => <td key={c}>{edit ? <input value={r[c] ?? ''} onChange={e => setCell(i, c, e.target.value)} aria-label={`Zeile ${i + 1}, Spalte ${c + 1}`} /> : (r[c] ?? '')}</td>)}
                {edit && <td className="rn"><button className="x" onClick={() => change(csv.rows.filter((_, k) => k !== i))} title="Zeile löschen" aria-label={`Zeile ${i + 1} löschen`}>×</button></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="filebar small mut">
        <span>{body.length.toLocaleString('de-DE')}{q ? ` von ${csv.rows.length - (header ? 1 : 0)}` : ''} Zeilen · {cols} Spalten · Trennzeichen {csv.delim === '\t' ? 'Tab' : `„${csv.delim}“`}{edit ? '' : ' · nur Ansicht'}</span>
        {body.length > shown && <button className="link" onClick={() => setShown(s => s + PAGE)}>Weitere {PAGE} anzeigen</button>}
      </div>
    </div>
  )
}
