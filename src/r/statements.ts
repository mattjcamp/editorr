import { children, firstToken, lastToken, parseTolerant, type Node } from './parser'

export interface Range {
  from: number
  to: number
}

const range = (n: Node): Range => ({ from: firstToken(n).start, to: lastToken(n).end })

/** Every statement you could run by itself: top-level ones and those inside { }. */
function runnable(stmts: Node[], out: Range[] = []): Range[] {
  const inside = (n: Node): void => {
    if (n.k === 'block') runnable(n.stmts, out)
    else children(n).forEach(inside)
  }
  for (const s of stmts) {
    out.push(range(s))
    inside(s)
  }
  return out
}

/**
 * What Cmd+Enter should run for a cursor on the line [lineFrom, lineTo]: the
 * whole statement around it, however many lines that takes. Inside a function
 * body that is the inner statement, as in RStudio. On a blank or comment line it
 * is the next statement. `next` is where the cursor goes afterwards.
 */
export function statementAt(src: string, lineFrom: number, lineTo: number): { run: Range; next: number } | null {
  const all = runnable(parseTolerant(src))
  const touching = all.filter((r) => r.from <= lineTo && r.to >= lineFrom)
  let run: Range | undefined
  if (touching.length) {
    // The smallest statement that covers all the code on this line...
    const code = codeOnLine(src, lineFrom, lineTo)
    const covering = touching.filter((r) => r.from <= code.from && r.to >= code.to)
    run = covering.sort((a, b) => a.to - a.from - (b.to - b.from))[0]
    // ...or, for "a; b", everything on the line.
    run ??= {
      from: Math.min(...touching.map((r) => r.from)),
      to: Math.max(...touching.map((r) => r.to))
    }
  } else if (!codeOnLine(src, lineFrom, lineTo).empty) {
    // This line doesn't parse. Send it as it is, and let R say what's wrong.
    run = { from: lineFrom, to: lineTo }
  } else {
    run = all.filter((r) => r.from > lineTo).sort((a, b) => a.from - b.from || b.to - a.to)[0]
  }
  if (!run) return null
  const chosen = run
  const after = all.filter((r) => r.from > chosen.to).sort((a, b) => a.from - b.from)[0]
  const lineEnd = src.indexOf('\n', chosen.to)
  return { run: chosen, next: after ? after.from : lineEnd < 0 ? src.length : lineEnd + 1 }
}

function codeOnLine(src: string, from: number, to: number): Range & { empty: boolean } {
  const text = src.slice(from, to)
  const start = text.search(/\S/)
  if (start < 0 || text[start] === '#') return { from, to: from, empty: true }
  // Ignore a trailing comment, which belongs to no statement.
  const stripped = text.replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`[^`]*`)|#.*$/g, (_, quoted) => quoted ?? '')
  return { from: from + start, to: from + stripped.trimEnd().replace(/;$/, '').length, empty: false }
}
