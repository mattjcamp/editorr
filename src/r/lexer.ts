export type TokenType = 'num' | 'str' | 'id' | 'kw' | 'op' | 'punct' | 'eof'

export interface Comment {
  text: string
  /** Line breaks between this comment and whatever came before it. */
  gap: number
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
  /** Comments on their own lines above this token. */
  lead: Comment[]
  /** Comment at the end of this token's line. */
  trail?: string
}

export class RSyntaxError extends Error {
  constructor(message: string, readonly offset: number) {
    super(message)
  }
}

const KEYWORDS = new Set(['if', 'else', 'for', 'while', 'repeat', 'function', 'in', 'break', 'next'])

// Longest first, so that "<<-" wins over "<-" and "<".
const OPERATORS = [
  '<<-', '->>', ':::', '<-', '->', '<=', '>=', '==', '!=', '&&', '||', '|>', '::', ':=', '**',
  '+', '-', '*', '/', '^', '<', '>', '=', '!', '&', '|', '~', '?', ':', '$', '@', '\\'
]

const ID_START = /[\p{L}\p{Nl}._]/u
const ID = /[\p{L}\p{Nl}._][\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}.]*/uy
const NUM = /(?:0[xX][0-9a-fA-F]*(?:\.[0-9a-fA-F]*)?(?:[pP][+-]?\d+)?|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)[Li]?/y
const RAW = /[rR](["'])(-*)([([{])/y
const CLOSER: Record<string, string> = { '(': ')', '[': ']', '{': '}' }

export function tokenize(src: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  let nl = 0
  let gap = 0
  let lead: Comment[] = []

  const push = (type: TokenType, end: number): void => {
    tokens.push({ type, text: src.slice(i, end), start: i, end, nl, gap, lead })
    i = end
    nl = 0
    gap = 0
    lead = []
  }
  const match = (re: RegExp): RegExpExecArray | null => {
    re.lastIndex = i
    return re.exec(src)
  }

  while (i < src.length) {
    const c = src[i]
    if (c === '\n') {
      nl++
      gap++
      i++
      continue
    }
    if (/\s/.test(c) || c === '\u200b' || c === '\ufeff') {
      i++
      continue
    }
    if (c === '#') {
      let end = src.indexOf('\n', i)
      if (end < 0) end = src.length
      const text = src.slice(i, end).trimEnd()
      const prev = tokens[tokens.length - 1]
      if (nl === 0 && prev) prev.trail = text
      else lead.push({ text, gap })
      gap = 0
      i = end
      continue
    }

    const raw = match(RAW)
    if (raw) {
      const close = CLOSER[raw[3]] + raw[2] + raw[1]
      const end = src.indexOf(close, i + raw[0].length)
      if (end < 0) throw new RSyntaxError('This raw string is never closed', i)
      push('str', end + close.length)
      continue
    }
    if (c === '"' || c === "'" || c === '`') {
      let end = i + 1
      while (end < src.length && src[end] !== c) end += src[end] === '\\' ? 2 : 1
      if (end >= src.length) throw new RSyntaxError('This quote is never closed', i)
      push(c === '`' ? 'id' : 'str', end + 1)
      continue
    }
    if (/\d/.test(c) || (c === '.' && /\d/.test(src[i + 1] ?? ''))) {
      push('num', i + match(NUM)![0].length)
      continue
    }
    if (ID_START.test(String.fromCodePoint(src.codePointAt(i)!))) {
      const word = match(ID)![0]
      push(KEYWORDS.has(word) ? 'kw' : 'id', i + word.length)
      continue
    }
    if (c === '%') {
      const end = src.indexOf('%', i + 1)
      const line = src.indexOf('\n', i)
      if (end < 0 || (line >= 0 && line < end)) throw new RSyntaxError('This % operator is never closed', i)
      push('op', end + 1)
      continue
    }
    if (src.startsWith('[[', i)) {
      push('punct', i + 2)
      continue
    }
    if ('()[]{},;'.includes(c)) {
      push('punct', i + 1)
      continue
    }
    const op = OPERATORS.find((o) => src.startsWith(o, i))
    if (!op) throw new RSyntaxError(`Unexpected "${c}"`, i)
    push('op', i + op.length)
  }
  push('eof', i)
  return tokens
}
