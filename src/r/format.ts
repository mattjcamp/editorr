/**
 * Matt's R style. The point of every rule is that code reads like an
 * explanation of what happened:
 *
 *   - each function in a pipeline is on its own line
 *   - when arguments are split over lines, the comma leads the line
 *   - verbs that make columns (summarise, mutate...) put each column on a line
 *
 * Only white space, the ";" between statements, and the place of comments ever
 * change. formatR() checks that before it returns.
 */
import { group, hard, hasHard, indent, line, print, soft, type Doc } from './doc'
import { RSyntaxError, tokenize, type Comment, type Token } from './lexer'
import { firstToken, lastToken, parse, precedence, type Arg, type Node, type Program } from './parser'

const WIDTH = 80
const PIPES = new Set(['%>%', '|>', '%<>%', '%T>%', '%$%', '%!>%'])
const ASSIGN = new Set(['<-', '<<-', '=', ':='])
const TIGHT = new Set(['$', '@', '::', ':::', ':', '^', '**'])
const COLUMN_VERBS = new Set([
  'summarise', 'summarize', 'reframe', 'mutate', 'transmute', 'tibble', 'data.frame', 'case_when'
])

/** `calm` code (conditions, subscripts) stays on one line for as long as it fits. */
interface Ctx {
  calm: boolean
}
const NORMAL: Ctx = { calm: false }
const CALM: Ctx = { calm: true }

const isPipe = (n: Node): boolean => n.k === 'binary' && PIPES.has(n.op.text)

function functionName(n: Node): string {
  if (n.k !== 'call' || n.open.text !== '(') return ''
  const fn = n.fn.k === 'binary' && n.fn.op.text.startsWith('::') ? n.fn.r : n.fn
  return fn.k === 'leaf' ? fn.t.text : ''
}

/** Does this build a ggplot, so that each "+" adds a layer? */
function isPlot(n: Node): boolean {
  if (n.k === 'binary' && n.op.text === '+') return isPlot(n.l)
  if (isPipe(n)) return isPlot((n as Extract<Node, { k: 'binary' }>).r)
  return functionName(n) === 'ggplot'
}

interface Step {
  op: Token
  node: Node
}

/** Split a pipeline (and the plot layers after it) into its steps. */
function chain(n: Node): { head: Node; steps: Step[] } | null {
  const steps: Step[] = []
  let cur = n
  while (cur.k === 'binary' && (isPipe(cur) || (cur.op.text === '+' && isPlot(cur.l)))) {
    steps.unshift({ op: cur.op, node: cur.r })
    cur = cur.l
  }
  return steps.length ? { head: cur, steps } : null
}

const comments = (list: Comment[]): Doc => list.map((c) => [c.text, hard])

function tok(t: Token): Doc {
  const doc: Doc[] = [comments(t.lead), t.text]
  if (t.trail) doc.push({ t: 'suffix', text: t.trail })
  return doc
}

/** Take a token's leading comments away so the caller can place them. */
function takeLead(t: Token): Comment[] {
  const lead = t.lead
  t.lead = []
  return lead
}

/** For tokens that must stay on the line they're on: hold their comments to its end. */
function leadToLineEnd(t: Token): Doc[] {
  return takeLead(t).map((c) => ({ t: 'suffix', text: c.text }))
}

const argFirst = (a: Arg): Token | undefined => a.name ?? (a.value && firstToken(a.value))
const argLast = (a: Arg): Token | undefined => (a.value ? lastToken(a.value) : (a.eq ?? a.name))

function argDoc(a: Arg, ctx: Ctx): Doc {
  if (!a.name) return a.value ? expr(a.value, ctx) : ''
  if (!a.value) return [tok(a.name), ' ', tok(a.eq!)]
  return [tok(a.name), ' ', tok(a.eq!), leadToLineEnd(firstToken(a.value)), ' ', expr(a.value, ctx)]
}

/** Did the person already spread these arguments over lines? Then keep them spread. */
function argsAreSplit(open: Token, args: Arg[], close: Token): boolean {
  return (
    !!open.trail ||
    close.lead.length > 0 ||
    args.some((a) => {
      const first = argFirst(a)
      return (a.comma?.nl ?? 0) > 0 || !!a.comma?.trail || (first?.nl ?? 0) > 0 || !!argLast(a)?.trail
    })
  )
}

function argList(open: Token, args: Arg[], close: Token[], by: number, force: boolean, ctx: Ctx): Doc {
  if (!args.length && !close[0].lead.length) return [tok(open), close.map(tok)]
  const inner: Doc[] = [soft]
  args.forEach((a, i) => {
    if (i > 0) {
      const comma = a.comma!
      if (comma.trail) inner.push({ t: 'suffix', text: comma.trail })
      // A comment between arguments sits above the comma, not after it.
      const first = argFirst(a)
      for (const c of [...comma.lead, ...(first ? takeLead(first) : [])]) inner.push(hard, c.text)
      inner.push(soft, ', ')
    }
    inner.push(argDoc(a, ctx))
  })
  for (const c of takeLead(close[0])) inner.push(hard, c.text)
  return group([tok(open), indent(by, inner), soft, close.map(tok)], force)
}

/** tribble() is a hand-drawn table: keep its rows as rows. */
function tribbleArgs(open: Token, args: Arg[], close: Token[]): Doc {
  const inner: Doc[] = [hard]
  args.forEach((a, i) => {
    if (i > 0) {
      const first = argFirst(a)
      const newRow = a.comma!.nl > 0 || (first?.nl ?? 0) > 0
      if (a.comma!.trail) inner.push({ t: 'suffix', text: a.comma!.trail })
      for (const c of [...a.comma!.lead, ...(first ? takeLead(first) : [])]) inner.push(hard, c.text)
      if (!a.value) return
      inner.push(newRow ? [hard, ', '] : ', ')
    }
    inner.push(argDoc(a, NORMAL))
  })
  for (const c of takeLead(close[0])) inner.push(hard, c.text)
  return [tok(open), indent(2, inner), hard, close.map(tok)]
}

const endsInBlock = (n?: Node): boolean =>
  !!n && (n.k === 'block' || (n.k === 'function' && n.body.k === 'block'))

function call(n: Extract<Node, { k: 'call' }>, ctx: Ctx): Doc {
  const fn = expr(n.fn, ctx)
  const inner = n.open.text === '(' ? ctx : CALM
  const split = argsAreSplit(n.open, n.args, n.close[0])
  const name = functionName(n)

  const lastArg = n.args[n.args.length - 1]
  if (name === 'tribble' && split && lastArg.value) return [fn, tribbleArgs(n.open, n.args, n.close)]
  if (!split && endsInBlock(lastArg?.value)) {
    // test_that("...", { and map(x, function(y) { read best hugging the call.
    const docs = n.args.map((a) => argDoc(a, inner))
    if (!docs.slice(0, -1).some(hasHard)) {
      const joined = docs.flatMap((d, i) => (i ? [', ', d] : [d]))
      const spread = docs.flatMap((d, i) => (i ? [hard, ', ', d] : [d]))
      return [
        fn,
        {
          t: 'choice',
          snug: [tok(n.open), joined, n.close.map(tok)],
          loose: [tok(n.open), indent(2, [hard, spread]), hard, n.close.map(tok)]
        }
      ]
    }
    return [fn, group([tok(n.open), indent(2, [soft, docs.map((d, i) => (i ? [soft, ', ', d] : d))]), soft, n.close.map(tok)], true)]
  }
  const force = split || (COLUMN_VERBS.has(name) && n.args.length > 1 && !ctx.calm)
  return [fn, argList(n.open, n.args, n.close, 2, force, inner)]
}

/** The part after if (...), for (...), function (...). */
function body(n: Node): Doc {
  if (n.k !== 'block' && firstToken(n).nl > 0) return indent(2, [hard, expr(n, NORMAL)])
  return [leadToLineEnd(firstToken(n)), ' ', expr(n, NORMAL)]
}

function condition(open: Token, cond: Doc, close: Token, split: boolean): Doc {
  return group([tok(open), indent(2, [soft, cond]), soft, tok(close)], split)
}

function binary(n: Extract<Node, { k: 'binary' }>, ctx: Ctx): Doc {
  const op = n.op.text
  if (TIGHT.has(op)) return [expr(n.l, ctx), tok(n.op), expr(n.r, ctx)]

  if (ASSIGN.has(op)) {
    const brk = firstToken(n.r).nl > 0
    const c = chain(n.r)
    if (c && !ctx.calm) {
      // The steps line up under the thing they start from.
      const steps = c.steps.map((s) => [' ', tok(s.op), line, expr(s.node, ctx)])
      return group(
        [expr(n.l, ctx), ' ', tok(n.op), indent(2, [line, expr(c.head, ctx), steps])],
        brk || chainIsSplit(c, ctx)
      )
    }
    const value = expr(n.r, ctx)
    return [expr(n.l, ctx), ' ', tok(n.op), brk ? indent(2, [hard, value]) : [' ', value]]
  }

  const c = chain(n)
  if (c) {
    const steps = c.steps.map((s) => [' ', tok(s.op), line, expr(s.node, ctx)])
    return group([expr(c.head, ctx), indent(2, steps)], chainIsSplit(c, ctx))
  }

  // a + b - c, x & y & z: one run of operators, broken where the person broke it.
  const steps: Step[] = []
  let cur: Node = n
  while (cur.k === 'binary' && precedence(cur.op.text) === precedence(op) && !chain(cur)) {
    steps.unshift({ op: cur.op, node: cur.r })
    cur = cur.l
  }
  const split = (s: Step): boolean => firstToken(s.node).nl > 0
  const anySplit = steps.some(split)
  const rest = steps.map((s) => [
    ' ',
    tok(s.op),
    anySplit ? (split(s) ? hard : ' ') : line,
    expr(s.node, ctx)
  ])
  const doc: Doc = [expr(cur, ctx), indent(2, rest)]
  // A multi-line operand (a function body, say) is no reason to break at the operators.
  return anySplit || hasHard(doc) ? [expr(cur, ctx), indent(2, steps.map((s, i) => (anySplit ? rest[i] : [' ', tok(s.op), ' ', expr(s.node, ctx)])))] : group(doc)
}

function chainIsSplit(c: { steps: Step[] }, ctx: Ctx): boolean {
  if (c.steps.some((s) => firstToken(s.node).nl > 0)) return true
  return !ctx.calm && (c.steps.length > 1 || c.steps[0].op.text === '+')
}

function blankLines(gap: number, max: number): Doc[] {
  return Array(Math.max(0, Math.min(gap - 1, max))).fill(hard)
}

/** Statements with their comments, keeping the blank lines between them. */
function statements(stmts: Node[], end: Token, max: number, first: boolean): Doc[] {
  const out: Doc[] = []
  const item = (doc: Doc, gap: number): void => {
    if (!(first && !out.length)) out.push(hard, ...blankLines(gap, max))
    out.push(doc)
  }
  for (const s of stmts) {
    const t = firstToken(s)
    for (const c of takeLead(t)) item(c.text, c.gap)
    item(expr(s, NORMAL), t.gap)
  }
  for (const c of takeLead(end)) item(c.text, c.gap)
  return out
}

function block(n: Extract<Node, { k: 'block' }>): Doc {
  const inner = n.stmts[0]
  if (n.stmts.length === 1 && inner.k === 'block' && inner.stmts.length === 1 && firstToken(inner).nl === 0) {
    const only = inner.stmts[0]
    if (only.k === 'leaf' && only.t.nl === 0 && !only.t.trail) {
      return [tok(n.open), tok(inner.open), ' ', tok(only.t), ' ', tok(inner.close), tok(n.close)]
    }
  }
  const gap = n.close.gap
  const stmts = statements(n.stmts, n.close, 1, false)
  if (!stmts.length && !n.open.trail) return [tok(n.open), tok(n.close)]
  return [tok(n.open), indent(2, stmts), hard, ...(stmts.length ? blankLines(gap, 1) : []), tok(n.close)]
}

function expr(n: Node, ctx: Ctx): Doc {
  switch (n.k) {
    case 'leaf':
      return tok(n.t)
    case 'unary': {
      const spaced = n.op.text === '~' && !(n.arg.k === 'leaf')
      return [tok(n.op), spaced ? ' ' : '', expr(n.arg, ctx)]
    }
    case 'binary':
      return binary(n, ctx)
    case 'call':
      return call(n, ctx)
    case 'function': {
      const split = argsAreSplit(n.open, n.args, n.close[0])
      return [tok(n.kw), argList(n.open, n.args, n.close, 4, split, NORMAL), body(n.body)]
    }
    case 'if': {
      const split = firstToken(n.cond).nl > 0
      const doc: Doc[] = [tok(n.kw), ' ', condition(n.open, expr(n.cond, CALM), n.close, split), body(n.then)]
      if (n.elseTok && n.other) {
        const ownLine = n.then.k !== 'block' && n.elseTok.nl > 0
        doc.push(leadToLineEnd(n.elseTok), ownLine ? hard : ' ', tok(n.elseTok), body(n.other))
      }
      return doc
    }
    case 'for':
      return [
        tok(n.kw), ' ', tok(n.open), tok(n.name), ' ', tok(n.inTok), ' ', expr(n.seq, CALM), tok(n.close),
        body(n.body)
      ]
    case 'while': {
      const split = firstToken(n.cond).nl > 0
      return [tok(n.kw), ' ', condition(n.open, expr(n.cond, CALM), n.close, split), body(n.body)]
    }
    case 'repeat':
      return [tok(n.kw), body(n.body)]
    case 'paren':
      return group([tok(n.open), indent(2, [soft, expr(n.expr, ctx)]), soft, tok(n.close)], firstToken(n.expr).nl > 0)
    case 'block':
      return block(n)
  }
}

function printProgram(p: Program): string {
  const text = print(statements(p.stmts, p.eof, 2, true), WIDTH)
  return text ? text + '\n' : ''
}

/** Everything R (or a reader) would notice: the code itself, and the comments in it. */
function essence(src: string): { code: string; notes: string } {
  const toks = tokenize(src)
  return {
    code: toks.filter((t) => t.text !== ';').map((t) => t.text).join('\u0000'),
    notes: toks.flatMap((t) => [...t.lead.map((c) => c.text), t.trail ?? '']).join('').replace(/\s/g, '')
  }
}

export function formatR(src: string): string {
  const unix = src.replace(/\r\n?/g, '\n')
  const out = printProgram(parse(unix))
  const before = essence(unix)
  const after = essence(out)
  if (before.code !== after.code || before.notes !== after.notes) {
    throw new Error('Formatting would have changed this code, so it was left alone')
  }
  parse(out)
  return out
}

/** Format only the top-level statements that a selection touches. */
export function formatRange(src: string, from: number, to: number): { from: number; to: number; text: string } | null {
  const stmts = parse(src).stmts.filter((s) => lastToken(s).end >= from && firstToken(s).start <= to)
  if (!stmts.length) return null
  const start = firstToken(stmts[0]).start
  const last = lastToken(stmts[stmts.length - 1])
  // Take the trailing comment along, or it would end up on the wrong line.
  const lineEnd = src.indexOf('\n', last.end)
  const end = last.trail ? (lineEnd < 0 ? src.length : lineEnd) : last.end
  return { from: start, to: end, text: formatR(src.slice(start, end)).trimEnd() }
}

export { RSyntaxError }
