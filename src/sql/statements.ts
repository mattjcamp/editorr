import { statements } from './format'
import { tokenize } from './lexer'

export interface SqlRange {
  from: number
  to: number
}

/** The statements of a script that can be sent to a database, without comments in between. */
export function sqlStatements(src: string): SqlRange[] {
  const out: SqlRange[] = []
  let batch: SqlRange | null = null
  for (const { toks } of statements(tokenize(src))) {
    const first = toks[0]
    const range = { from: first.start, to: toks[toks.length - 1].end }
    // GO is for SQL Server's own tools. The server doesn't know it.
    if (/^GO$/i.test(first.text)) batch = null
    else if (toks.every((t) => t.text === ';')) continue
    // A variable in SQL Server only lives as long as what it was sent with.
    else if (batch) batch.to = range.to
    else {
      out.push(range)
      if (/^DECLARE$/i.test(first.text) && toks[1]?.text.startsWith('@')) batch = range
    }
  }
  return out
}

/**
 * What Cmd+Enter should run for a cursor on the line [lineFrom, lineTo]: the
 * statement there, or the next one if the line is blank or a comment. `next` is
 * where the cursor goes afterwards.
 */
export function sqlStatementsAt(src: string, lineFrom: number, lineTo: number): { run: SqlRange[]; next: number } | null {
  const all = sqlStatements(src)
  let run = all.filter((r) => r.from <= lineTo && r.to >= lineFrom)
  if (!run.length) run = all.filter((r) => r.from > lineTo).slice(0, 1)
  if (!run.length) return null
  const end = run[run.length - 1].to
  const after = all.find((r) => r.from >= end)
  const lineEnd = src.indexOf('\n', end)
  return { run, next: after ? after.from : lineEnd < 0 ? src.length : lineEnd + 1 }
}

/** The R code that runs these statements. It is what you see in the console. */
export function sqlCall(connection: string, sql: string[]): string {
  const name = connection.includes('::') || /^(?:\p{L}|\.(?!\d))[\p{L}\p{N}._]*$/u.test(connection)
    ? connection
    : `\`${connection.replace(/[\\`]/g, '\\$&')}\``
  const texts = sql.map((text) => {
    let dashes = ''
    while (text.includes(`)${dashes}"`)) dashes += '-'
    const around = text.includes('\n') ? '\n' : ''
    return `r"${dashes}(${around}${text}${around})${dashes}"`
  })
  return `editorr_sql(${[name, ...texts].join(', ')})`
}
