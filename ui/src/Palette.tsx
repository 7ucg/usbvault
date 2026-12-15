import { useEffect, useMemo, useRef, useState } from 'react'
import Icon from './Icon'
import { changed, kindMeta, type Item } from './lib'

export interface Cmd { id: string; label: string; icon: string; run: () => void }

/** Schnellsuche (Strg/⌘+K): Befehle und Einträge mit einem Eingabefeld, Pfeiltasten und Enter. */
export default function Palette({ items, commands, onClose, onOpen }: { items: Item[]; commands: Cmd[]; onClose: () => void; onOpen: (id: string) => void }) {
  const [q, setQ] = useState('')
  const [idx, setIdx] = useState(0)
  const box = useRef<HTMLDivElement>(null)

  type Row = { key: string; label: string; sub?: string; icon: string; run: () => void }
  const rows: Row[] = useMemo(() => {
    const t = q.toLowerCase().split(/\s+/).filter(Boolean)
    const match = (s: string) => t.every(x => s.toLowerCase().includes(x))
    const cmds: Row[] = commands.filter(c => match(c.label)).map(c => ({ key: 'c:' + c.id, label: c.label, sub: 'Befehl', icon: c.icon, run: c.run }))
    const pool = items.filter(i => !i.deleted)
    const hits = (t.length ? pool.filter(i => match(`${i.name} ${i.user} ${i.url} ${i.tags} ${kindMeta(i.kind).label}`)) : [...pool].sort((a, b) => changed(b) - changed(a)).slice(0, 5))
      .slice(0, 8).map<Row>(i => ({ key: 'i:' + i.id, label: i.name, sub: i.user || i.url || kindMeta(i.kind).label, icon: kindMeta(i.kind).icon, run: () => onOpen(i.id) }))
    return t.length ? [...hits, ...cmds].slice(0, 12) : [...cmds.slice(0, 7), ...hits]
  }, [q, items, commands, onOpen])

  useEffect(() => { setIdx(0) }, [q])
  useEffect(() => { box.current?.querySelector('.prow.on')?.scrollIntoView({ block: 'nearest' }) }, [idx])

  const choose = (r?: Row) => { if (!r) return; onClose(); r.run() }
  function key(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setIdx(i => Math.min(rows.length - 1, i + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx(i => Math.max(0, i - 1)) }
    else if (e.key === 'Enter') { e.preventDefault(); choose(rows[idx]) }
    else if (e.key === 'Escape') { e.preventDefault(); onClose() }
  }

  return (
    <div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }} role="dialog" aria-modal="true" aria-label="Schnellsuche">
      <div className="palette">
        <div className="psearch"><Icon n="search" s={18} />
          <input autoFocus value={q} onChange={e => setQ(e.target.value)} onKeyDown={key} placeholder="Eintrag suchen oder Befehl eingeben …" autoComplete="off" spellCheck={false} /></div>
        <div className="plist" ref={box} role="listbox">
          {rows.length === 0 && <div className="empty small">Nichts gefunden.</div>}
          {rows.map((r, i) => (
            <button key={r.key} role="option" aria-selected={i === idx} className={`prow ${i === idx ? 'on' : ''}`} onMouseEnter={() => setIdx(i)} onClick={() => choose(r)}>
              <Icon n={r.icon} s={17} /><span className="grow"><b>{r.label}</b></span><small className="mut">{r.sub}</small>
            </button>
          ))}
        </div>
        <div className="pfoot mut small"><span><kbd>↑</kbd><kbd>↓</kbd> wählen</span><span><kbd>Enter</kbd> öffnen</span><span><kbd>Esc</kbd> schließen</span></div>
      </div>
    </div>
  )
}
