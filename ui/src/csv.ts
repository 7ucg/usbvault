// CSV lesen und wieder schreiben (Tabellen-Editor). Reine Funktionen, laufen auch in Node-Tests.
import { csvDelimiter, parseCsv } from './importers.ts'

export interface Csv { rows: string[][]; delim: string; eol: string; bom: boolean }

export function readCsv(text: string): Csv {
  return { rows: parseCsv(text), delim: csvDelimiter(text), eol: text.includes('\r\n') ? '\r\n' : '\n', bom: text.startsWith('﻿') }
}

const field = (s: string, d: string) => (s.includes(d) || /["\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)

/** Schreibt Zeilen mit dem Trennzeichen und Zeilenende der Quelle zurück (Anführungszeichen nur wo nötig). */
export function writeCsv({ rows, delim, eol, bom }: Csv): string {
  return (bom ? '﻿' : '') + rows.map(r => r.map(c => field(c, delim)).join(delim)).join(eol) + (rows.length ? eol : '')
}
