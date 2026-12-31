import {
  bracketMatching, HighlightStyle, indentOnInput, indentService, indentUnit, LanguageSupport, StreamLanguage, syntaxHighlighting
} from '@codemirror/language'
import type { Extension } from '@codemirror/state'
import { tags as t } from '@lezer/highlight'
import { RSyntaxError, tokenize, type Token } from '../../r/lexer'

const KEYWORDS = /^(?:if|else|for|while|repeat|function|in|break|next)$/
const CONSTANTS = /^(?:TRUE|FALSE|T|F|NULL|NA|NA_integer_|NA_real_|NA_character_|Inf|NaN)$/

interface State {
  /** What ends the string we are inside, if any. */
  until: string | null
  depth: string[]
}

export const rLanguage = StreamLanguage.define<State>({
  name: 'r',
  startState: () => ({ until: null, depth: [] }),
  copyState: (s) => ({ until: s.until, depth: [...s.depth] }),
  token(stream, state) {
    if (state.until) {
      if (state.until.length > 1) {
        if (stream.skipTo(state.until)) {
          stream.match(state.until)
          state.until = null
        } else stream.skipToEnd()
        return 'string'
      }
      for (let c = stream.next(); c; c = stream.next()) {
        if (c === '\\') stream.next()
        else if (c === state.until) {
          state.until = null
          break
        }
      }
      return 'string'
    }
    if (stream.eatSpace()) return null
    if (stream.match(/^#.*/)) return 'comment'
    const raw = stream.match(/^[rR](["'])(-*)([([{])/) as RegExpMatchArray | null
    if (raw) {
      state.until = { '(': ')', '[': ']', '{': '}' }[raw[3]] + raw[2] + raw[1]
      return 'string'
    }
    if (stream.match(/^["']/)) {
      state.until = stream.current()
      return 'string'
    }
    if (stream.match(/^(?:0[xX][\da-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)[Li]?/)) return 'number'
    const word = stream.match(/^(?:`[^`]*`|[\p{L}._][\p{L}\p{N}._]*)/u) as RegExpMatchArray | null
    if (word) {
      if (KEYWORDS.test(word[0])) return 'keyword'
      if (CONSTANTS.test(word[0])) return 'atom'
      if (stream.match(/^:::?/, false)) return 'namespace'
      if (stream.match(/^\s*\(/, false)) return 'variableName.function'
      if (state.depth.at(-1) === '(' && stream.match(/^\s*=(?!=)/, false)) return 'propertyName'
      return 'variableName'
    }
    if (stream.match(/^%[^%\n]*%/) || stream.match(/^(?:<<-|->>|<-|->|\|>|:::?|[-+*/^<>=!&|~?:$@\\]+)/)) return 'operator'
    const c = stream.next()!
    if ('([{'.includes(c)) state.depth.push(c)
    else if (')]}'.includes(c)) state.depth.pop()
    return 'punctuation'
  },
  languageData: {
    commentTokens: { line: '#' },
    closeBrackets: { brackets: ['(', '[', '{', '"', "'", '`'] },
    indentOnInput: /^\s*[)\]}]$/,
    wordChars: '._'
  }
})

/** Colours from GitHub's light theme. */
export const github = HighlightStyle.define([
  { tag: t.comment, color: '#59636e' },
  { tag: t.string, color: '#0a3069' },
  { tag: [t.number, t.atom], color: '#0550ae' },
  { tag: [t.keyword, t.operator], color: '#cf222e' },
  { tag: t.function(t.variableName), color: '#6639ba' },
  { tag: t.propertyName, color: '#953800' },
  { tag: t.namespace, color: '#59636e' }
])

const CONTINUES = /^(?:%.*%|\|>|<<?-|[-+*/^~=&|<>!?]|&&|\|\||[=!<>]=|:=)$/

/** How far to indent a new line that starts after `before`, in Matt's style. */
export function indentAfter(before: string, after: string): number {
  let toks: Token[]
  try {
    toks = tokenize(before)
  } catch (e) {
    if (e instanceof RSyntaxError) return 0 // inside a string, where spaces matter
    throw e
  }
  toks.pop()
  if (!toks.length) return 0
  const lineIndent = (pos: number): number => {
    const start = before.lastIndexOf('\n', pos - 1) + 1
    return /^[ \t]*/.exec(before.slice(start))![0].replace(/\t/g, '  ').length
  }
  const open: number[] = []
  const partner = new Map<number, number>()
  toks.forEach((tok, i) => {
    if (tok.type !== 'punct') return
    if (/^[([{]/.test(tok.text)) for (const _ of tok.text) open.push(i)
    else if (/^[)\]}]$/.test(tok.text)) partner.set(i, open.pop() ?? i)
  })

  const top = open.at(-1)
  if (/^\s*[)\]}]/.test(after) && top !== undefined) return lineIndent(toks[top].start)

  const last = toks.length - 1
  if (last !== top && toks[last].type === 'op' && CONTINUES.test(toks[last].text)) {
    // Walk back to where this line of the pipeline began, jumping over (...).
    let i = last
    while (i > 0 && toks[i].nl === 0) i = Math.min(i - 1, partner.get(i - 1) ?? i)
    const here = lineIndent(toks[i].start)
    const previous = toks[i - 1]
    const already = previous && i - 1 !== top && previous.type === 'op' && CONTINUES.test(previous.text)
    return already ? here : here + 2
  }
  if (top === undefined) return 0
  const isParams = toks[top].text === '(' && ['function', '\\'].includes(toks[top - 1]?.text)
  return lineIndent(toks[top].start) + (isParams ? 4 : 2)
}

export function rSupport(): Extension {
  return [
    new LanguageSupport(rLanguage),
    syntaxHighlighting(github),
    bracketMatching(),
    indentOnInput(),
    indentUnit.of('  '),
    indentService.of((cx, pos) => indentAfter(cx.state.sliceDoc(0, pos), cx.textAfterPos(pos)))
  ]
}
