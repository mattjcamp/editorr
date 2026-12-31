/**
 * Splits SQL into tokens. It reads the common ground of PostgreSQL, SQL Server
 * and SQLite, and marks which words are keywords, given the words around them.
 */
export type TokenType = 'word' | 'quoted' | 'str' | 'num' | 'op' | 'punct' | 'eof'

export interface Comment {
  text: string
  /** Line breaks between this comment and whatever came before it. */
  gap: number
  /** How far it is from the start of its line. */
  col: number
}

export interface Token {
  type: TokenType
  text: string
  start: number
  end: number
  /** Line breaks since the previous token, counting past any comments. */
  nl: number
  /** Line breaks directly before this token (after its last leading comment). */
  gap: number
  /** How far it is from the start of its line. */
  col: number
  /** Written right against the previous token. */
  tight: boolean
  /** The word in capitals if it is used as a keyword, otherwise ''. */
  kw: string
  /** Comments on their own lines above this token. */
  lead: Comment[]
  /** Comment at the end of this token's line. */
  trail?: string
}

export class SqlSyntaxError extends Error {
  constructor(message: string, readonly offset: number) {
    super(message)
  }
}

// Longest first.
const OPERATORS = [
  '!~~*', '-|-', '@-@', '<->', '<#>', '!~*', '!~~', '->>', '#>>', '<=>', '~~*', '#-', '&<', '&>', '->', '#>', '@>', '<@', '&&', '||', '<>', '!=', '<=', '>=', '!<',
  '!>', '!~', '~*', '~~', '::', ':=', '=>', '==', '**', '<<', '>>', '+=', '-=', '*=', '/=', '%=', '?|', '?&', '@@'
]

// Words, where a {glue} or {{ template }} part counts as a piece of the word.
const WORD = /(?:[\p{L}_]|(?:##?|@@?|[:$])(?=[\p{L}_]))[\p{L}\p{M}\p{N}_$@#]*/uy
const MORE = /[\p{L}\p{M}\p{N}_$@#]+/uy
const PARAM = /\$\d+/y
const NUM = /0[xX][\da-fA-F]+|(?:\d+(?:\.(?!\.)\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y
const DOLLAR = /\$(?:[\p{L}_][\p{L}\p{N}_]*)?\$/uy

function matchAt(re: RegExp, src: string, pos: number): string | null {
  re.lastIndex = pos
  const m = re.exec(src)
  return m && m[0] ? m[0] : null
}

export function tokenize(src: string): Token[] {
  const out: Token[] = []
  let pos = 0
  let nl = 0
  let gap = 0
  let lead: Comment[] = []

  const column = (): number => pos - (src.lastIndexOf('\n', pos - 1) + 1)
  const push = (type: TokenType, end: number): void => {
    const tight = pos > 0 && out.length > 0 && out[out.length - 1].end === pos
    out.push({ type, text: src.slice(pos, end), start: pos, end, nl, gap, col: column(), tight, kw: '', lead })
    pos = end
    nl = gap = 0
    lead = []
  }
  /** Find the end of something quoted. A doubled closing quote stands for itself. */
  const quoted = (from: number, close: string, escapes: boolean, what: string): number => {
    for (let i = from; i < src.length; i++) {
      if (escapes && src[i] === '\\') i++
      else if (src[i] === close) {
        if (src[i + 1] === close) i++
        else return i + 1
      }
    }
    throw new SqlSyntaxError(`${what} is never closed`, pos)
  }
  /** Find the end of a bracket that may hold more of the same. */
  const nested = (from: number, open: string, close: string): number => {
    let depth = 0
    for (let i = from; i < src.length; i++) {
      if (src[i] === open) depth++
      else if (src[i] === close && --depth === 0) return i + 1
    }
    throw new SqlSyntaxError(`${open} is never closed`, pos)
  }
  const onNewLine = (): boolean => /^[ \t]*$/.test(src.slice(src.lastIndexOf('\n', pos - 1) + 1, pos))

  while (pos < src.length) {
    const c = src[pos]
    if (c === '\n') {
      nl++
      gap++
      pos++
      continue
    }
    if (/[\s\uFEFF]/.test(c)) {
      pos++
      continue
    }

    const lineComment = src.startsWith('--', pos) || (c === '#' && /^#+(?:\s|$)/.test(src.slice(pos, pos + 9)) && onNewLine())
    if (lineComment || src.startsWith('/*', pos)) {
      let end: number
      if (lineComment) {
        end = src.indexOf('\n', pos)
        if (end < 0) end = src.length
      } else {
        let depth = 0
        end = pos
        do {
          if (src.startsWith('/*', end)) {
            depth++
            end += 2
          } else if (src.startsWith('*/', end)) {
            depth--
            end += 2
          } else end++
          if (end > src.length) throw new SqlSyntaxError('This comment is never closed', pos)
        } while (depth > 0)
      }
      const text = src.slice(pos, end).trimEnd()
      const prev = out[out.length - 1]
      const endsLine = /^[ \t\r]*(?:\n|$)/.test(src.slice(end, end + 200))
      if (nl === 0 && prev && endsLine && !isHint(text) && !lead.length && !prev.trail) prev.trail = text
      else lead.push({ text, gap, col: column() })
      gap = 0
      pos = end
      continue
    }

    const prev = out[out.length - 1]
    const attached = !!prev && prev.end === pos
    const dollar = c === '$' ? matchAt(DOLLAR, src, pos) : null
    if (dollar) {
      const close = src.indexOf(dollar, pos + dollar.length)
      if (close < 0) throw new SqlSyntaxError('This text is never closed', pos)
      push('str', close + dollar.length)
    } else if (c === "'") {
      push('str', quoted(pos + 1, "'", false, 'This text'))
    } else if (/[eEnNbBxX]/.test(c) && src[pos + 1] === "'") {
      push('str', quoted(pos + 2, "'", /[eE]/.test(c), 'This text'))
    } else if (c === '"' || c === '`') {
      push('quoted', quoted(pos + 1, c, false, 'This name'))
    } else if (c === '[') {
      // values[1] and ARRAY[1, 2] in PostgreSQL, but [a name] in SQL Server.
      const isIndex = attached && prev.text !== '.' && prev.type !== 'op' && prev.text !== '(' && prev.text !== ','
      push('quoted', isIndex ? nested(pos, '[', ']') : quoted(pos + 1, ']', false, 'This name'))
    } else if (matchAt(WORD, src, pos) || c === '{' || src.startsWith('$(', pos)) {
      let end = pos
      let plain = true
      for (;;) {
        if (src[end] === '{') {
          end = nested(end, '{', '}')
          plain = false
        } else if (src.startsWith('$(', end)) {
          end = nested(end, '(', ')')
          plain = false
        } else {
          const more = matchAt(end === pos ? WORD : MORE, src, end)
          if (!more) break
          end += more.length
          // Leave the "$" of a "$(name)" to the branch above.
          if (src[end] === '(' && more.endsWith('$')) end--
        }
      }
      push(plain ? 'word' : 'quoted', end)
    } else if (matchAt(PARAM, src, pos)) {
      push('quoted', pos + matchAt(PARAM, src, pos)!.length)
    } else if (/\d/.test(c) || (c === '.' && /\d/.test(src[pos + 1] ?? '') && !attached)) {
      push('num', pos + matchAt(NUM, src, pos)!.length)
    } else if ('(),;'.includes(c)) {
      push('punct', pos + 1)
    } else {
      const op = OPERATORS.find((o) => src.startsWith(o, pos)) ?? String.fromCodePoint(src.codePointAt(pos)!)
      push('op', pos + op.length)
    }
  }
  push('eof', pos)
  markKeywords(out)
  return out
}

/** Oracle and Spark take instructions from comments, which must stay where they are. */
export const isHint = (comment: string): boolean => comment.startsWith('/*+')

const words = (list: string): Set<string> => new Set(list.split(/\s+/))

/** Reserved nearly everywhere, so these can't be the name of a column. */
const RESERVED = words(`SELECT FROM WHERE GROUP HAVING ORDER UNION EXCEPT INTERSECT DISTINCT AS ON AND OR NOT IN IS NULL
  LIKE BETWEEN EXISTS CASE WHEN THEN ELSE END JOIN INNER CROSS INSERT INTO UPDATE SET DELETE CREATE WITH
  PRIMARY FOREIGN REFERENCES UNIQUE CONSTRAINT DEFAULT COLLATE`)

/** Can what ends with this token be a finished value or name? */
export function endsValue(t: Token | undefined): boolean {
  if (!t) return false
  if (t.type === 'op') return t.text === '*'
  if (t.type === 'punct') return t.text === ')'
  return !t.kw || /^(?:NULL|END|ASC|DESC|FIRST|LAST|ROW|ROWS|ONLY|TIES|DEFAULT|SET|VALUES)$/.test(t.kw)
}

function markKeywords(toks: Token[]): void {
  const upper = toks.map((t) => (t.type === 'word' ? t.text.toUpperCase() : t.text))
  let cases = 0
  toks.forEach((t, i) => {
    if (t.type !== 'word') return
    const word = upper[i]
    const prev = toks[i - 1]
    const before = upper[i - 1] ?? ''
    const after = upper[i + 1] ?? ''
    if (before === '.' || after === '.') return
    // After AS comes a name, unless it is a whole query.
    if (prev?.kw === 'AS' && !/^(?:SELECT|WITH|VALUES|NOT)$/.test(word)) return
    if (RESERVED.has(word) || isKeywordHere(word, prev, before, after, toks[i + 1])) t.kw = word
    // SQLite allows a column called "end".
    if (word === 'CASE') cases++
    else if (word === 'END' && --cases < 0) {
      cases = 0
      t.kw = ''
    }
  })
}

function isKeywordHere(word: string, prev: Token | undefined, before: string, after: string, next: Token): boolean {
  const value = endsValue(prev)
  // OFFSET 20 ROWS FETCH NEXT 10 ROWS ONLY
  const isCount = prev?.type === 'num' && /^(?:FETCH|ONLY)$/.test(after)
  switch (word) {
    case 'BY':
      return /^(?:GROUP|ORDER|PARTITION)$/.test(before)
    case 'VALUES':
      return after === '(' || prev?.kw === 'DEFAULT'
    case 'TABLE':
      return /^(?:CREATE|TEMP|TEMPORARY)$/.test(prev?.kw ?? '')
    case 'ALL':
      return /^(?:SELECT|UNION|EXCEPT|INTERSECT)$/.test(prev?.kw ?? '') || (prev?.type === 'op' && after === '(')
    case 'CHECK':
      return after === '(' || after === 'OPTION'
    case 'PARTITION':
      return after === 'BY'
    case 'LEFT':
    case 'RIGHT':
    case 'FULL':
      return /^(?:JOIN|OUTER)$/.test(after)
    case 'OUTER':
      return /^(?:JOIN|APPLY)$/.test(after)
    case 'NATURAL':
      return /^(?:JOIN|INNER|LEFT|RIGHT|FULL)$/.test(after)
    case 'APPLY':
      return prev?.kw === 'CROSS' || prev?.kw === 'OUTER'
    case 'LATERAL':
      return !!prev && /^(?:JOIN|FROM|APPLY|,)$/.test(prev.kw || before)
    case 'USING':
      return after === '(' && value
    case 'TOP':
      return /^(?:SELECT|DISTINCT|ALL|DELETE|UPDATE|INSERT)$/.test(before) && (next.type === 'num' || /^[(@{]/.test(after))
    case 'PERCENT':
    case 'TIES':
      return before === 'WITH' || prev?.type === 'num' || after === 'WITH'
    case 'ASC':
    case 'DESC':
      return value && /^(?:,|\)|;||LIMIT|OFFSET|NULLS|ROWS|RANGE|FETCH|FOR|UNION|OPTION)$/.test(after)
    case 'NULLS':
      return after === 'FIRST' || after === 'LAST'
    case 'FIRST':
    case 'LAST':
    case 'NEXT':
      return prev?.kw === 'NULLS' || prev?.kw === 'FETCH'
    case 'ONLY':
      return prev?.kw === 'ROWS' || prev?.kw === 'ROW'
    case 'OVER':
      return before === ')' || prev?.kw === 'NULLS'
    case 'FILTER':
    case 'WITHIN':
      return before === ')' && (after === '(' || after === 'GROUP')
    case 'RANGE':
    case 'ROWS':
      return /^(?:BETWEEN|UNBOUNDED|CURRENT)$/.test(after) || (value && next.type === 'num') || isCount
    case 'UNBOUNDED':
      return after === 'PRECEDING' || after === 'FOLLOWING'
    case 'CURRENT':
      return after === 'ROW'
    case 'ROW':
      return prev?.kw === 'CURRENT' || isCount
    case 'PRECEDING':
    case 'FOLLOWING':
      return prev?.kw === 'UNBOUNDED' || prev?.type === 'num'
    case 'LIMIT':
      return value && (/^(?:num|word|quoted)$/.test(next.type) || after === '(' || after === '?') && !/^(?:FROM|AS)$/.test(after)
    case 'OFFSET':
      return value && (/^(?:num|word|quoted)$/.test(next.type) || after === '(' || after === '?') && !/^(?:FROM|AS)$/.test(after)
    case 'FETCH':
      return after === 'NEXT' || after === 'FIRST'
    case 'WINDOW':
      return value && next.type === 'word' && !/^(?:FROM|AS)$/.test(after)
    case 'QUALIFY':
      return value && next.type === 'word' && !/^(?:FROM|AS)$/.test(after)
    case 'RETURNING':
      return value
    case 'ILIKE':
      return value || prev?.kw === 'NOT'
    case 'ESCAPE':
      return prev?.type === 'str'
    case 'FOR':
      return value && /^(?:UPDATE|SHARE|XML|JSON|NO|KEY)$/.test(after)
    case 'RECURSIVE':
      return prev?.kw === 'WITH'
    case 'CONFLICT':
      return prev?.kw === 'ON'
    case 'KEY':
      return prev?.kw === 'PRIMARY' || prev?.kw === 'FOREIGN'
    case 'TEMP':
    case 'TEMPORARY':
      return prev?.kw === 'CREATE' || prev?.kw === 'REPLACE'
    case 'REPLACE':
      return prev?.kw === 'OR'
    case 'MATERIALIZED':
      return after === 'VIEW'
    case 'VIEW':
      return /^(?:CREATE|REPLACE|TEMP|TEMPORARY|MATERIALIZED)$/.test(prev?.kw ?? '')
    case 'IF':
      return (after === 'NOT' || after === 'EXISTS') && /^(?:TABLE|VIEW)$/.test(prev?.kw ?? '')
    default:
      return false
  }
}
