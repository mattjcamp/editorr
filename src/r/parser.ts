import { RSyntaxError, tokenize, type Token } from './lexer'

export interface Arg {
  /** The comma in front of this argument (absent on the first one). */
  comma?: Token
  name?: Token
  eq?: Token
  value?: Node
}

export type Node =
  | { k: 'leaf'; t: Token }
  | { k: 'unary'; op: Token; arg: Node }
  | { k: 'binary'; op: Token; l: Node; r: Node }
  | { k: 'call'; fn: Node; open: Token; args: Arg[]; close: Token[] }
  | { k: 'function'; kw: Token; open: Token; args: Arg[]; close: Token[]; body: Node }
  | { k: 'if'; kw: Token; open: Token; cond: Node; close: Token; then: Node; elseTok?: Token; other?: Node }
  | { k: 'for'; kw: Token; open: Token; name: Token; inTok: Token; seq: Node; close: Token; body: Node }
  | { k: 'while'; kw: Token; open: Token; cond: Node; close: Token; body: Node }
  | { k: 'repeat'; kw: Token; body: Node }
  | { k: 'paren'; open: Token; expr: Node; close: Token }
  | { k: 'block'; open: Token; stmts: Node[]; close: Token }

export interface Program {
  stmts: Node[]
  eof: Token
}

/** [left, right] binding power. Right > left makes an operator left-associative. */
const BINARY: Record<string, [number, number]> = {
  '?': [1, 2],
  '=': [4, 3],
  '<-': [6, 5], '<<-': [6, 5], ':=': [6, 5],
  '->': [7, 8], '->>': [7, 8],
  '~': [9, 10],
  '||': [11, 12], '|': [11, 12],
  '&&': [13, 14], '&': [13, 14],
  '==': [17, 18], '!=': [17, 18], '<': [17, 18], '>': [17, 18], '<=': [17, 18], '>=': [17, 18],
  '+': [19, 20], '-': [19, 20],
  '*': [21, 22], '/': [21, 22],
  '|>': [23, 24],
  ':': [25, 26],
  '^': [30, 29], '**': [30, 29],
  '$': [33, 34], '@': [33, 34],
  '::': [37, 38], ':::': [37, 38]
}
const UNARY: Record<string, number> = { '?': 2, '~': 10, '!': 15, '-': 27, '+': 27 }
const CALL_POWER = 35

export function precedence(op: string): number {
  return op[0] === '%' ? 23 : (BINARY[op]?.[0] ?? 0)
}

/** Where the parser is decides whether a line break ends the expression. */
type Context = 'top' | 'block' | 'paren'

class Parser {
  pos = 0
  private ctx: Context = 'top'

  constructor(readonly toks: Token[]) {}

  peek(): Token {
    return this.toks[this.pos]
  }

  private next(): Token {
    return this.toks[this.pos++]
  }

  private fail(t: Token, wanted?: string): never {
    const got = t.type === 'eof' ? 'the end of the code' : `"${t.text.split('\n')[0]}"`
    throw new RSyntaxError(wanted ? `Expected ${wanted} but found ${got}` : `Unexpected ${got}`, t.start)
  }

  private expect(text: string): Token {
    const t = this.next()
    if (t.text !== text || t.type === 'str') this.fail(t, `"${text}"`)
    return t
  }

  private within<T>(ctx: Context, fn: () => T): T {
    const saved = this.ctx
    this.ctx = ctx
    try {
      return fn()
    } finally {
      this.ctx = saved
    }
  }

  statements(until: (t: Token) => boolean): Node[] {
    const out: Node[] = []
    for (;;) {
      while (this.peek().text === ';' && this.peek().type === 'punct') {
        // Each statement gets its own line, so ";" goes; its comments must not.
        const semi = this.next()
        const before = this.toks[this.pos - 2]
        if (semi.trail && before && !before.trail) before.trail = semi.trail
        else if (semi.trail) this.peek().lead.unshift({ text: semi.trail, gap: 1 })
        this.peek().lead.unshift(...semi.lead)
      }
      const t = this.peek()
      if (until(t)) return out
      if (out.length && t.nl === 0 && this.toks[this.pos - 1].text !== ';') this.fail(t)
      out.push(this.expr(0))
    }
  }

  expr(min: number): Node {
    let left = this.prefix()
    for (;;) {
      const t = this.peek()
      if (t.nl > 0 && this.ctx !== 'paren') return left
      if (t.type === 'punct' && (t.text === '(' || t.text === '[' || t.text === '[[')) {
        if (CALL_POWER < min) return left
        const open = this.next()
        const [args, close] = this.args(open)
        left = { k: 'call', fn: left, open, args, close }
        continue
      }
      if (t.type !== 'op') return left
      const power = t.text[0] === '%' ? ([23, 24] as const) : BINARY[t.text]
      if (!power || power[0] < min) return left
      const op = this.next()
      left = { k: 'binary', op, l: left, r: this.expr(power[1]) }
    }
  }

  private args(open: Token): [Arg[], Token[]] {
    return this.within('paren', () => {
      const end = open.text === '(' ? ')' : ']'
      const args: Arg[] = []
      const atEnd = (): boolean => this.peek().type === 'punct' && this.peek().text === end
      let comma: Token | undefined
      if (!atEnd()) {
        for (;;) {
          const arg: Arg = { comma }
          const t = this.peek()
          const isComma = t.type === 'punct' && t.text === ','
          if (!isComma && !atEnd()) {
            const after = this.toks[this.pos + 1]
            if (['id', 'str', 'kw'].includes(t.type) && after?.type === 'op' && after.text === '=') {
              arg.name = this.next()
              arg.eq = this.next()
              const v = this.peek()
              if (!atEnd() && !(v.type === 'punct' && v.text === ',')) arg.value = this.expr(5)
            } else {
              arg.value = this.expr(5)
            }
          }
          args.push(arg)
          if (atEnd()) break
          comma = this.next()
          if (comma.text !== ',' || comma.type !== 'punct') this.fail(comma, `"," or "${end}"`)
        }
      }
      const close = [this.expect(end)]
      if (open.text === '[[') close.push(this.expect(']'))
      return [args, close]
    })
  }

  private prefix(): Node {
    const t = this.next()
    if (t.type === 'num' || t.type === 'str' || t.type === 'id') return { k: 'leaf', t }
    if (t.type === 'op') {
      if (t.text === '\\') return this.func(t)
      const power = UNARY[t.text]
      if (power !== undefined) return { k: 'unary', op: t, arg: this.expr(power) }
      this.fail(t)
    }
    if (t.type === 'punct' && t.text === '(') {
      const expr = this.within('paren', () => this.expr(0))
      return { k: 'paren', open: t, expr, close: this.expect(')') }
    }
    if (t.type === 'punct' && t.text === '{') {
      return this.within('block', () => {
        const stmts = this.statements((x) => (x.type === 'punct' && x.text === '}') || x.type === 'eof')
        return { k: 'block', open: t, stmts, close: this.expect('}') }
      })
    }
    if (t.type !== 'kw') this.fail(t)
    switch (t.text) {
      case 'break':
      case 'next':
        return { k: 'leaf', t }
      case 'function':
        return this.func(t)
      case 'repeat':
        return { k: 'repeat', kw: t, body: this.expr(3) }
      case 'while': {
        const open = this.expect('(')
        const cond = this.within('paren', () => this.expr(0))
        const close = this.expect(')')
        return { k: 'while', kw: t, open, cond, close, body: this.expr(3) }
      }
      case 'for': {
        const open = this.expect('(')
        const name = this.next()
        if (name.type !== 'id') this.fail(name, 'a variable name')
        const inTok = this.expect('in')
        const seq = this.within('paren', () => this.expr(0))
        const close = this.expect(')')
        return { k: 'for', kw: t, open, name, inTok, seq, close, body: this.expr(3) }
      }
      case 'if': {
        const open = this.expect('(')
        const cond = this.within('paren', () => this.expr(0))
        const close = this.expect(')')
        const then = this.expr(3)
        const e = this.peek()
        if (e.type === 'kw' && e.text === 'else' && (e.nl === 0 || this.ctx !== 'top')) {
          this.next()
          return { k: 'if', kw: t, open, cond, close, then, elseTok: e, other: this.expr(3) }
        }
        return { k: 'if', kw: t, open, cond, close, then }
      }
    }
    this.fail(t)
  }

  private func(kw: Token): Node {
    const open = this.expect('(')
    const [args, close] = this.args(open)
    return { k: 'function', kw, open, args, close, body: this.expr(3) }
  }
}

export function parse(src: string): Program {
  const p = new Parser(tokenize(src))
  const stmts = p.statements((t) => t.type === 'eof')
  return { stmts, eof: p.peek() }
}

/**
 * Parse as much as possible of code that may be half-written: a statement that
 * doesn't parse is skipped a line at a time until the code makes sense again.
 */
export function parseTolerant(src: string): Node[] {
  const out: Node[] = []
  let offset = 0
  while (offset < src.length) {
    const rest = src.slice(offset)
    let toks: Token[]
    try {
      toks = tokenize(rest)
    } catch (e) {
      // An unclosed quote: only the code above it can be trusted.
      const bad = (e as RSyntaxError).offset
      const cut = rest.lastIndexOf('\n', bad)
      if (cut < 0) {
        const nextLine = rest.indexOf('\n')
        if (nextLine < 0) return out
        offset += nextLine + 1
        continue
      }
      toks = tokenize(rest.slice(0, cut))
    }
    const p = new Parser(toks)
    for (const t of toks) {
      t.start += offset
      t.end += offset
    }
    const limit = toks[toks.length - 1].end
    let resume = limit
    while (p.peek().type !== 'eof') {
      const from = p.pos
      if (p.peek().text === ';') {
        p.pos++
        continue
      }
      try {
        out.push(p.expr(0))
      } catch {
        p.pos = from + 1
        while (p.peek().type !== 'eof' && p.peek().nl === 0) p.pos++
      }
    }
    if (resume <= offset) resume = offset + 1
    const nextLine = src.indexOf('\n', resume)
    offset = nextLine < 0 ? src.length : nextLine + 1
  }
  return out
}

export function firstToken(n: Node): Token {
  switch (n.k) {
    case 'leaf': return n.t
    case 'unary': return n.op
    case 'binary': return firstToken(n.l)
    case 'call': return firstToken(n.fn)
    case 'paren':
    case 'block': return n.open
    default: return n.kw
  }
}

export function lastToken(n: Node): Token {
  switch (n.k) {
    case 'leaf': return n.t
    case 'unary': return lastToken(n.arg)
    case 'binary': return lastToken(n.r)
    case 'call': return n.close[n.close.length - 1]
    case 'paren':
    case 'block': return n.close
    case 'if': return lastToken(n.other ?? n.then)
    default: return lastToken(n.body)
  }
}

export function children(n: Node): Node[] {
  const values = (args: Arg[]): Node[] => args.flatMap((a) => (a.value ? [a.value] : []))
  switch (n.k) {
    case 'leaf': return []
    case 'unary': return [n.arg]
    case 'binary': return [n.l, n.r]
    case 'call': return [n.fn, ...values(n.args)]
    case 'function': return [...values(n.args), n.body]
    case 'if': return n.other ? [n.cond, n.then, n.other] : [n.cond, n.then]
    case 'for': return [n.seq, n.body]
    case 'while': return [n.cond, n.body]
    case 'repeat': return [n.body]
    case 'paren': return [n.expr]
    case 'block': return n.stmts
  }
}
