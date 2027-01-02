/**
 * SQL in the same spirit as the R style: it should read like an explanation of
 * what happens to the data.
 *
 *   - each step (SELECT, FROM, a JOIN, WHERE...) is on its own line
 *   - when a list is split over lines, the comma leads the line
 *   - each column of a SELECT and each condition of a WHERE gets a line
 *
 * Only white space, the place of comments, and the capitals of keywords ever
 * change. formatSql() checks that before it returns. Statements it doesn't know,
 * such as stored procedures, are kept as they were written.
 */
import { group, hard, hasHard, indent, line, print, soft, type Doc } from '../r/doc'
import { endsValue, isHint, SqlSyntaxError, tokenize, type Comment, type Token } from './lexer'

const WIDTH = 80

// --- Statements ------------------------------------------------------------------

interface Statement {
  toks: Token[]
  /** Print it exactly as it was written. */
  raw: boolean
}

const STARTS_QUERY = /^(?:SELECT|WITH|INSERT|UPDATE|DELETE|VALUES)$/
const STARTS_OTHER = /^(?:CREATE|DROP|ALTER|TRUNCATE|DECLARE|EXEC|EXECUTE|USE|PRINT|GRANT|REVOKE|COMMIT|ROLLBACK|BEGIN|IF|MERGE)$/

/** Split a script into statements. SQL Server lets people leave out the ";". */
export function statements(toks: Token[]): Statement[] {
  const out: Statement[] = []
  const word = (i: number): string => (toks[i]?.type === 'word' ? toks[i].text.toUpperCase() : (toks[i]?.text ?? ''))
  const isGo = (i: number): boolean =>
    word(i) === 'GO' && (i === 0 || toks[i].nl > 0) && (toks[i + 1].type === 'eof' || toks[i + 1].nl > 0 || toks[i + 1].type === 'num')
  const isCte = (i: number): boolean =>
    word(i) === 'WITH' && toks[i + 1]?.text !== '(' && (word(i + 1) === 'RECURSIVE' || word(i + 2) === 'AS' || word(i + 2) === '(')

  let i = 0
  while (toks[i].type !== 'eof') {
    const start = i
    const first = word(i)
    if (isGo(i)) {
      i += toks[i + 1].type === 'num' && toks[i + 1].nl === 0 ? 2 : 1
      out.push({ toks: toks.slice(start, i), raw: true })
      continue
    }
    const opening = [0, 1, 2, 3, 4, 5].map((n) => word(i + n))
    const makes = opening.find((w) => /^(?:TABLE|VIEW|PROC|PROCEDURE|FUNCTION|TRIGGER|PACKAGE)$/.test(w)) ?? ''
    const program =
      /^(?:IF|WHILE)$/.test(first) ||
      (first === 'BEGIN' && !/^(?:;||TRAN|TRANSACTION|WORK|DEFERRED|IMMEDIATE|EXCLUSIVE|ISOLATION|READ)$/.test(opening[1])) ||
      (/^(?:CREATE|ALTER)$/.test(first) && /^(?:PROC|PROCEDURE|FUNCTION|TRIGGER|PACKAGE)$/.test(makes))
    const known =
      STARTS_QUERY.test(first) || first === '(' || (first === 'CREATE' && /^(?:TABLE|VIEW)$/.test(makes) && toks.slice(i, i + 6).some((t) => t.kw === makes))

    // A body in $$ is one token, so then the ";" is the end after all.
    let toGo = program
    let depth = 0
    /** The part that makes it a whole statement has begun, so the next SELECT is a new one. */
    let main = !/^(?:WITH|INSERT|CREATE)$/.test(first)
    const from = i
    for (; toks[i].type !== 'eof'; i++) {
      const t = toks[i]
      const w = word(i)
      if (t.text === '(' && t.type === 'punct') depth++
      else if (t.text === ')' && t.type === 'punct') {
        if (--depth < 0 && !program) throw new SqlSyntaxError('This ) has no matching (', t.start)
      }
      if (toGo && t.text.startsWith('$')) toGo = false
      if (depth > 0) continue
      if (t.text === ';' && !toGo) {
        i++
        break
      }
      if (i === from) continue
      if (isGo(i)) break
      if (program || first === 'MERGE') continue
      const prev = toks[i - 1]
      if (t.nl > 0 && (!known || endsValue(prev))) {
        if (known) {
          if (main && (w === 'SELECT' || w === 'INSERT' || w === 'DELETE' || isCte(i))) break
          if (main && w === 'UPDATE' && !/^(?:DO|KEY|FOR)$/.test(word(i - 1))) break
          if (w === 'SET' && first === 'SELECT') break
          if (STARTS_OTHER.test(w) && word(i + 1) !== ',' && !(first === 'INSERT' && !main)) break
        } else if (/^(?:SELECT|INSERT|CREATE|DECLARE)$/.test(w) || isCte(i)) break
      }
      if (/^(?:UNION|EXCEPT|INTERSECT)$/.test(t.kw)) main = false
      else if (/^(?:SELECT|VALUES|UPDATE|DELETE)$/.test(t.kw) || (first === 'WITH' && t.kw === 'INSERT')) main = true
      else if (first === 'CREATE' && t.text === ')') main = true
    }
    if (depth > 0 && !program) {
      const open: Token[] = []
      for (const t of toks.slice(from, i)) {
        if (t.type !== 'punct') continue
        if (t.text === '(') open.push(t)
        else if (t.text === ')') open.pop()
      }
      throw new SqlSyntaxError('This ( is never closed', open[open.length - 1].start)
    }
    out.push({ toks: toks.slice(start, i), raw: !known })
  }
  return out
}

// --- Tree --------------------------------------------------------------------------

type Node =
  | { k: 'leaf'; t: Token }
  | { k: 'paren'; open: Token; items: Node[]; close: Token }
  | { k: 'case'; open: Token; items: Node[]; close: Token }

/** Group what is inside (...) and CASE ... END. */
function tree(toks: Token[]): Node[] {
  let i = 0
  const level = (open?: Token): Node[] => {
    const out: Node[] = []
    for (; i < toks.length; i++) {
      const t = toks[i]
      if (t.type === 'punct' && t.text === ')') {
        if (open?.kw === 'CASE') break
        return out
      }
      if (t.kw === 'END' && open?.kw === 'CASE') return out
      const isParen = t.type === 'punct' && t.text === '('
      if (isParen || t.kw === 'CASE') {
        i++
        const items = level(t)
        out.push({ k: isParen ? 'paren' : 'case', open: t, items, close: toks[i] })
      } else out.push({ k: 'leaf', t })
    }
    if (open) throw new SqlSyntaxError(open.kw === 'CASE' ? 'This CASE has no END' : 'This ( is never closed', open.start)
    return out
  }
  return level()
}

const firstToken = (n: Node): Token => (n.k === 'leaf' ? n.t : n.open)
const lastToken = (n: Node): Token => (n.k === 'leaf' ? n.t : n.close)
const kw = (n: Node | undefined): string => (n?.k === 'leaf' ? n.t.kw : '')
const isText = (n: Node | undefined, text: string): boolean => n?.k === 'leaf' && n.t.type !== 'str' && n.t.text === text

function isQuery(items: Node[]): boolean {
  if (/^(?:SELECT|WITH|VALUES|INSERT|UPDATE|DELETE)$/.test(kw(items[0]))) return true
  return items[0]?.k === 'paren' && isQuery(items[0].items) && (items.length === 1 || /^(?:UNION|EXCEPT|INTERSECT)$/.test(kw(items[1])))
}

// --- Tokens and comments ---------------------------------------------------------------

/** A comment in the middle of a line, with code after it. */
const isInline = (c: Comment, gapAfter: number): boolean => isHint(c.text) || (c.text.startsWith('/*') && gapAfter === 0)

function tok(t: Token): Doc {
  const doc: Doc[] = t.lead.map((c, i) => [c.text, isInline(c, t.lead[i + 1]?.gap ?? t.gap) ? ' ' : hard])
  doc.push(t.kw || t.text)
  if (t.trail) doc.push({ t: 'suffix', text: t.trail })
  return doc
}

/** Take away the comments that sit on lines above a token, so the caller can place them. */
function above(t: Token): Comment[] {
  let n = t.lead.length
  while (n > 0 && isInline(t.lead[n - 1], t.lead[n]?.gap ?? t.gap)) n--
  const taken = t.lead.slice(0, n)
  t.lead = t.lead.slice(n)
  return taken
}

/** The comments above what these nodes start with, each on its own line. */
const notes = (items: Node[]): Doc[] => (items.length ? above(firstToken(items[0])).map((c) => [c.text, hard]) : [])

const hasComment = (n: Node): boolean =>
  [firstToken(n), lastToken(n)].some((t) => t.lead.length > 0 || !!t.trail) || (n.k !== 'leaf' && n.items.some(hasComment))

// --- Expressions --------------------------------------------------------------------------

const SPACED = new Set(['=', '==', '<>', '!=', '<', '>', '<=', '>=', '+', '-', '*', '/', '||', ':=', '+=', '-=', '*=', '/=', '=>', '<=>'])
const isOp = (t: Token): boolean => t.type === 'op'

/** The white space between two neighbours. `loose` keeps "name (" as it was typed. */
function space(before: Node[], next: Node, unary: boolean, loose: boolean): Doc {
  const prev = before[before.length - 1]
  const a = lastToken(prev)
  const b = firstToken(next)
  const typed = b.tight ? '' : ' '
  if (isText(next, ',')) return ''
  if (isText(prev, ',')) return ' '
  if ((isOp(a) && (a.text === '.' || a.text === '::')) || (isOp(b) && (b.text === '.' || b.text === '::'))) return ''
  if (unary) return a.text === b.text[0] ? ' ' : ''
  if (isOp(a) && isOp(b)) return /^[-+~]$/.test(b.text) ? ' ' : typed
  if (isOp(a) || isOp(b)) return (isOp(a) && !SPACED.has(a.text)) || (isOp(b) && !SPACED.has(b.text)) ? typed : ' '
  if (next.k === 'paren') {
    const beforeName = before[before.length - 2]
    if (a.kw || prev.k !== 'leaf' || beforeName?.k === 'paren') return ' '
    return loose || a.type === 'quoted' || kw(beforeName) === 'AS' ? typed : ''
  }
  // PostgreSQL joins two texts only when they are on different lines.
  if (a.type === 'str' && b.type === 'str' && b.nl > 0) return hard
  if (b.tight && !a.kw && !b.kw && (a.text !== ')' || b.text.startsWith('['))) return ''
  return ' '
}

function seq(items: Node[], loose = false): Doc {
  const docs = items.map((n) => node(n, loose))
  const wide = docs.some(hasHard)
  const out: Doc[] = []
  let unary = false
  items.forEach((n, i) => {
    const t = firstToken(n)
    const prev = items[i - 1]
    const isUnary = n.k === 'leaf' && isOp(t) && /^[-+~]$/.test(t.text) && (!prev || isText(prev, ',') || isOp(lastToken(prev)) || !endsValue(lastToken(prev)))
    if (prev) {
      const gap = space(items.slice(0, i), n, unary, loose)
      const canBreak = !wide && !isUnary && n.k === 'leaf' && isOp(t) && /^(?:\+|-|\|\|)$/.test(t.text)
      out.push(canBreak ? indent(2, line) : gap === '' && t.lead.length ? ' ' : gap)
    }
    out.push(docs[i])
    unary = isUnary
  })
  return wide ? out : group(out)
}

/** Split at AND or OR, leaving alone the AND of a BETWEEN. */
function splitAt(items: Node[], word: 'AND' | 'OR'): { by?: Token; items: Node[] }[] {
  const out: { by?: Token; items: Node[] }[] = [{ items: [] }]
  let between = 0
  for (const n of items) {
    if (kw(n) === 'BETWEEN') between++
    if (n.k === 'leaf' && n.t.kw === word && !(word === 'AND' && between-- > 0)) out.push({ by: n.t, items: [] })
    else {
      if (kw(n) === 'AND' && word === 'OR' && between > 0) between--
      out[out.length - 1].items.push(n)
    }
    between = Math.max(0, between)
  }
  return out
}

/** The parts of a condition. Every part after the first starts with its AND or OR. */
function terms(items: Node[]): Doc[] {
  const ors = splitAt(items, 'OR')
  if (ors.length === 1) {
    return splitAt(items, 'AND').map((p) => (p.by ? joined(p.by, p.items, seq) : seq(p.items)))
  }
  // a AND b OR c: the lines follow the ORs, so that you see what belongs together.
  return ors.map((p) => {
    const run = (x: Node[]): Doc => {
      const [first, ...rest] = terms(x)
      return group([first, indent(2, rest.map((r) => [line, r]))])
    }
    return p.by ? joined(p.by, p.items, run) : run(p.items)
  })
}

/** AND or OR with what follows it. A comment in between moves above both. */
function joined(by: Token, items: Node[], render: (items: Node[]) => Doc): Doc {
  const between = notes(items)
  if (!between.length) return [tok(by), ' ', render(items)]
  const before: Doc[] = above(by).map((c) => [c.text, hard])
  if (by.trail) before.push(by.trail, hard)
  by.trail = undefined
  return [before, between, tok(by), ' ', render(items)]
}

/** Did the person already put the parts of this condition on lines of their own? */
function isSplit(items: Node[]): boolean {
  return (['AND', 'OR'] as const).some((w) =>
    splitAt(items, w).some((p) => p.by && (p.by.nl > 0 || (p.items[0] && firstToken(p.items[0]).nl > 0)))
  )
}

function condition(items: Node[]): Doc {
  const [first, ...rest] = terms(items)
  return rest.length ? group([first, rest.map((r) => [line, r])], isSplit(items)) : first
}

interface Part {
  comma?: Token
  items: Node[]
}

function splitCommas(items: Node[]): Part[] {
  const out: Part[] = [{ items: [] }]
  for (const n of items) {
    if (n.k === 'leaf' && isText(n, ',')) out.push({ comma: n.t, items: [] })
    else out[out.length - 1].items.push(n)
  }
  return out
}

const partsAreSplit = (parts: Part[]): boolean =>
  parts.some((p) => p.comma && (p.comma.nl > 0 || (p.items[0] && firstToken(p.items[0]).nl > 0)))

/** Items with leading commas, to go in a group. */
function list(parts: Part[], render: (items: Node[]) => Doc): Doc {
  return parts.map((p) => {
    if (!p.comma) return render(p.items)
    const out: Doc[] = []
    if (p.comma.trail) out.push({ t: 'suffix', text: p.comma.trail })
    // A comment between items sits above the comma, not after it.
    for (const c of [...p.comma.lead, ...(p.items.length ? above(firstToken(p.items[0])) : [])]) out.push(hard, c.text)
    out.push(p.items.length ? [soft, ', ', indent(2, render(p.items))] : ',')
    return out
  })
}

const isPlain = (p: Part): boolean =>
  p.items.length > 0 &&
  p.items.every((n) => n.k === 'leaf' && (/^(?:str|num)$/.test(n.t.type) || n.t.kw === 'NULL' || /^[-+]$/.test(n.t.text)))

/** A long list of plain values reads better in rows than one to a line. */
function rows(parts: Part[]): Doc {
  const out: Doc[] = []
  let width = 0
  for (const p of parts) {
    const size = p.items.reduce((n, x) => n + firstToken(x).text.length, 2)
    const fresh = width > 0 && width + size > WIDTH - 16
    if (p.comma) out.push(fresh ? [soft, ', '] : ', ')
    width = (fresh ? 0 : width) + size
    out.push(seq(p.items))
  }
  return out
}

function paren(n: Extract<Node, { k: 'paren' }>, loose: boolean, force = false): Doc {
  const { open, items, close } = n
  const last = (): Doc[] => above(close).map((c) => [hard, c.text])
  const wrap = (inner: Doc, broken: boolean): Doc => {
    const end = last()
    return group([tok(open), indent(2, [soft, inner, end]), soft, tok(close)], broken)
  }
  if (!items.length) return close.lead.length ? wrap('', true) : [tok(open), tok(close)]
  if (isQuery(items)) return wrap(query(items), false)

  // OVER (PARTITION BY ... ORDER BY ...), or an ORDER BY inside a function
  const starts = items.flatMap((x, i) => (/^(?:PARTITION|ORDER|ROWS|RANGE)$/.test(kw(x)) ? [i] : []))
  if (starts.length) {
    const cuts = [...new Set([0, ...starts, items.length])]
    const parts = cuts.slice(1).map((end, i) => seq(items.slice(cuts[i], end)))
    return wrap(parts.map((p, i) => (i ? [line, p] : p)), false)
  }

  const parts = splitCommas(items)
  if (parts.length === 1) {
    return wrap(condition(items), isSplit(items))
  }
  if (!force && parts.every(isPlain) && !items.some(hasComment)) return wrap(rows(parts), false)
  return wrap(list(parts, (x) => (loose ? seq(x, true) : condition(x))), force || partsAreSplit(parts))
}

function caseWhen(n: Extract<Node, { k: 'case' }>): Doc {
  const parts: { by?: Token; items: Node[] }[] = [{ items: [] }]
  for (const x of n.items) {
    if (x.k === 'leaf' && /^(?:WHEN|THEN|ELSE)$/.test(x.t.kw)) parts.push({ by: x.t, items: [] })
    else parts[parts.length - 1].items.push(x)
  }
  const whens = parts.filter((p) => p.by?.kw === 'WHEN')
  const doc: Doc[] = [tok(n.open)]
  if (parts[0].items.length) doc.push(' ', seq(parts[0].items))
  const inner: Doc[] = []
  for (let i = 1; i < parts.length; i++) {
    const p = parts[i]
    const one: Doc[] = [tok(p.by!), ' ', indent(2, condition(p.items))]
    const then = parts[i + 1]
    if (p.by!.kw === 'WHEN' && then?.by?.kw === 'THEN') {
      one.push(indent(2, [line, tok(then.by), ' ', indent(2, condition(then.items))]))
      i++
    }
    inner.push(line, group(one))
  }
  doc.push(indent(2, [inner, above(n.close).map((c) => [hard, c.text])]), line, tok(n.close))
  return group(doc, whens.length > 1 || whens.some((w) => w.by!.nl > 0))
}

function node(n: Node, loose: boolean): Doc {
  if (n.k === 'leaf') return tok(n.t)
  return n.k === 'case' ? caseWhen(n) : paren(n, loose)
}

// --- Queries ---------------------------------------------------------------------------------

interface Clause {
  /** What it starts with, such as "SELECT" or "LEFT JOIN". */
  name: string
  head: Node[]
  body: Node[]
}

/** How many nodes make up the words that start a step here? 0 if none does. */
function headLength(items: Node[], i: number, current: string): number {
  const word = kw(items[i])
  const next = (n: number): string => kw(items[i + n])
  const prev = items[i - 1]
  const top = (at: number): number => {
    let n = at
    if (next(n) !== 'TOP') return n
    n += 2
    if (next(n) === 'PERCENT') n++
    if (next(n) === 'WITH' && next(n + 1) === 'TIES') n += 2
    return n
  }
  switch (word) {
    case 'SELECT': {
      let n = 1
      if (next(n) === 'DISTINCT' && next(n + 1) === 'ON') n += 3
      else if (next(n) === 'DISTINCT' || next(n) === 'ALL') n++
      return top(n)
    }
    case 'WITH': {
      const name = items[i + 1]
      if (name?.k !== 'leaf' || name.t.text.toUpperCase() === 'ORDINALITY') return 0
      if (name.t.kw === 'RECURSIVE') return 2
      return next(2) === 'AS' || items[i + 2]?.k === 'paren' ? 1 : 0
    }
    case 'INSERT': {
      let n = next(1) === 'OR' ? 3 : 1
      if (next(n) === 'INTO') n++
      return n
    }
    case 'DELETE': {
      const n = top(1)
      return next(n) === 'FROM' ? n + 1 : n
    }
    case 'UPDATE':
      return kw(prev) === 'FOR' || isText(prev, 'DO') || isText(prev, 'do') ? 0 : top(1)
    case 'FROM':
      return kw(prev) === 'DISTINCT' && i > 1 ? 0 : 1
    case 'VALUES':
      return kw(prev) === 'DEFAULT' || (prev?.k === 'leaf' && isOp(prev.t)) ? 0 : 1
    case 'OFFSET':
      return current === 'LIMIT' ? 0 : 1
    case 'WHERE':
    case 'HAVING':
    case 'QUALIFY':
    case 'WINDOW':
    case 'RETURNING':
    case 'LIMIT':
    case 'FETCH':
    case 'FOR':
    case 'SET':
    case 'INTO':
      return 1
    case 'GROUP':
    case 'ORDER':
      return next(1) === 'BY' ? 2 : 0
    case 'UNION':
    case 'EXCEPT':
    case 'INTERSECT':
      return next(1) === 'ALL' || next(1) === 'DISTINCT' ? 2 : 1
    case 'ON':
      return next(1) === 'CONFLICT' ? 2 : 0
    case 'JOIN':
      return 1
    case 'NATURAL':
    case 'INNER':
    case 'LEFT':
    case 'RIGHT':
    case 'FULL':
    case 'CROSS':
    case 'OUTER':
      // Up to the JOIN itself, past hints such as INNER HASH JOIN.
      for (let n = 1; n < 5; n++) {
        if (next(n) === 'JOIN' || next(n) === 'APPLY') return n + 1
        if (items[i + n]?.k !== 'leaf') return 0
      }
      return 0
    default:
      return 0
  }
}

function clauses(items: Node[]): Clause[] {
  const out: Clause[] = []
  let current: Clause = { name: '', head: [], body: [] }
  for (let i = 0; i < items.length; ) {
    const n = headLength(items, i, current.name)
    if (n) {
      if (current.name || current.body.length) out.push(current)
      const head = items.slice(i, i + n)
      const last = kw(head[n - 1])
      current = { name: last === 'JOIN' || last === 'APPLY' ? 'JOIN' : kw(head[0]), head, body: [] }
      i += n
    } else current.body.push(items[i++])
  }
  out.push(current)
  return out
}

function clause(c: Clause): Doc {
  const head = seq(c.head)
  if (!c.body.length) return head
  const comments = notes(c.body)
  const gap: Doc = comments.length ? indent(2, [hard, comments]) : ' '
  switch (c.name) {
    case '':
      return seq(c.body)
    case 'SELECT':
    case 'SET':
    case 'VALUES':
    case 'RETURNING': {
      const parts = splitCommas(c.body)
      const items = list(parts, condition)
      // A subquery or a row of values can start on the same line, but a long CASE can't.
      const snug = parts.length === 1 && c.body[0].k === 'paren'
      if (snug) return [head, gap, items]
      return group([head, indent(2, [line, comments, items])], c.name === 'RETURNING' ? partsAreSplit(parts) : parts.length > 1)
    }
    case 'WITH': {
      const ctes = splitCommas(c.body)
      return [
        head,
        gap,
        ctes.map((p) => {
          if (!p.comma) return seq(p.items)
          const between = [...p.comma.lead, ...(p.items.length ? above(firstToken(p.items[0])) : [])]
          const trail: Doc = p.comma.trail ? { t: 'suffix', text: p.comma.trail } : ''
          return [trail, between.map((x) => [hard, x.text]), hard, ', ', seq(p.items)]
        })
      ]
    }
    case 'WHERE':
    case 'HAVING':
    case 'QUALIFY': {
      const [first, ...rest] = terms(c.body)
      return [head, gap, rest.length ? indent(2, [first, rest.map((r) => [hard, r])]) : first]
    }
    case 'JOIN': {
      const at = c.body.findIndex((n) => kw(n) === 'ON')
      if (at < 0) return [head, gap, seq(c.body)]
      const [first, ...rest] = terms(c.body.slice(at + 1))
      const on = [line, node(c.body[at], false), ' ', first, rest.map((r) => [line, r])]
      return [head, gap, seq(c.body.slice(0, at)), group(indent(2, on), rest.length > 0)]
    }
    case 'FROM':
    case 'GROUP':
    case 'ORDER':
    case 'WINDOW': {
      const parts = splitCommas(c.body)
      if (parts.length === 1) return [head, gap, seq(c.body)]
      return group([head, indent(2, [line, comments, list(parts, (x) => seq(x))])], partsAreSplit(parts))
    }
    case 'INSERT':
      return [head, gap, c.body.map((n, i) => [i && !isText(n, '.') && !isText(c.body[i - 1], '.') ? ' ' : '', node(n, false)])]
    default:
      return [head, gap, seq(c.body)]
  }
}

function query(items: Node[]): Doc {
  const parts = clauses(items)
  const starts = parts.map((c) => firstToken(c.head[0] ?? c.body[0]))
  // SELECT * FROM a table is a single thought: it can stay on one line.
  const simple =
    parts.every((c) => /^(?:SELECT|FROM|LIMIT)$/.test(c.name) && splitCommas(c.body).length === 1) &&
    starts.every((t, i) => i === 0 || (t.nl === 0 && !t.lead.length))
  // A comment indented further than the next step is part of this one, such as
  // a column that was commented out.
  const after = starts.map((t, i): Doc => {
    if (i === 0) return ''
    let n = 0
    while (n < t.lead.length && t.lead[n].col > t.col) n++
    const own = t.lead.slice(0, n)
    t.lead = t.lead.slice(n)
    return indent(2, own.map((c) => [hard, c.text]))
  })
  const docs = parts.map(clause)
  if (simple && !docs.some(hasHard)) return group(docs.map((d, i) => (i ? [line, d] : d)))
  return docs.map((d, i) => (i ? [after[i], hard, d] : d))
}

function create(items: Node[]): Doc {
  const as = items.findIndex((n, i) => {
    const next = items[i + 1]
    return kw(n) === 'AS' && !!next && (next.k === 'paren' ? isQuery(next.items) : isQuery([next]))
  })
  if (as >= 0) {
    const rest = items.slice(as + 1)
    return [seq(items.slice(0, as + 1), true), rest[0].k === 'paren' ? ' ' : hard, query(rest)]
  }
  const at = items.findIndex((n) => n.k === 'paren')
  if (at < 0) return seq(items, true)
  const columns = items[at] as Extract<Node, { k: 'paren' }>
  const many = splitCommas(columns.items).length > 1
  const rest = items.slice(at + 1)
  return [seq(items.slice(0, at), true), ' ', paren(columns, true, many), rest.length ? [' ', seq(rest, true)] : '']
}

// --- Scripts -----------------------------------------------------------------------------------

function statement(s: Statement, src: string): Doc {
  const first = s.toks[0]
  const last = s.toks[s.toks.length - 1]
  if (s.raw) return [src.slice(first.start, last.end), last.trail ? { t: 'suffix', text: last.trail } : '']
  const end = last.type === 'punct' && last.text === ';' ? last : null
  const items = tree(end ? s.toks.slice(0, -1) : s.toks)
  const doc = first.kw === 'CREATE' ? create(items) : query(items)
  return end ? [doc, end.lead.length ? hard : '', tok(end)] : doc
}

function script(src: string): string {
  const toks = tokenize(src)
  const eof = toks[toks.length - 1]
  const out: Doc[] = []
  const item = (doc: Doc, gap: number): void => {
    if (out.length) out.push(hard, Array<Doc>(Math.max(0, Math.min(gap - 1, 2))).fill(hard))
    out.push(doc)
  }
  for (const s of statements(toks)) {
    const t = s.toks[0]
    for (const c of above(t)) item(c.text, c.gap)
    item(statement(s, src), t.gap)
  }
  for (const c of eof.lead) item(c.text, c.gap)
  const text = print(out, WIDTH)
  return text ? text + '\n' : ''
}

/** Everything a database (or a reader) would notice: the code itself, and the comments in it. */
function essence(src: string): { code: string; notes: string } {
  const toks = tokenize(src)
  const code = toks.map((t, i) => {
    const prev = toks[i - 1]
    // "< -1" and "<-1" are the same, but "<->" is an operator of its own.
    const joined = prev && isOp(prev) && isOp(t) && t.tight && !/^[-+~.]$/.test(t.text)
    return (joined ? '\u0001' : '\u0000') + (t.kw || t.text)
  })
  const notes = toks.flatMap((t) => [...t.lead.map((c) => c.text), t.trail ?? '']).join('').replace(/\s/g, '')
  return { code: code.join(''), notes }
}

export function formatSql(src: string): string {
  const unix = src.replace(/\r\n?/g, '\n')
  // Splitting one part can make room for another, so go on until it settles.
  let out = script(unix)
  for (let i = 0; i < 3; i++) {
    const again = script(out)
    if (again === out) break
    out = again
  }
  const before = essence(unix)
  const after = essence(out)
  if (before.code !== after.code || before.notes !== after.notes) {
    throw new Error('Formatting would have changed this code, so it was left alone')
  }
  return out
}

/** Format only the statements that a selection touches. */
export function formatSqlRange(src: string, from: number, to: number): { from: number; to: number; text: string } | null {
  const touched = statements(tokenize(src)).filter((s) => s.toks[s.toks.length - 1].end >= from && s.toks[0].start <= to)
  if (!touched.length) return null
  const start = touched[0].toks[0].start
  const lastToks = touched[touched.length - 1].toks
  const last = lastToks[lastToks.length - 1]
  // Take the trailing comment along, or it would end up on the wrong line.
  const end = last.trail ? src.indexOf(last.trail, last.end) + last.trail.length : last.end
  return { from: start, to: end, text: formatSql(src.slice(start, end)).trimEnd() }
}

export { SqlSyntaxError }
