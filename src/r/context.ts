import { RSyntaxError, tokenize, type Token } from './lexer'

export interface Context {
  /** Inside quotes that aren't closed yet. */
  quoted: boolean
  /** The function whose argument is about to be named, such as "filter" or "dplyr::filter". */
  call: string | null
  /** What the code refers to, nearest first: "dplyr::" for a package, or the name of a function or dataset. */
  refs: string[]
}

const MAX_REFS = 300
const LOADS = new Set(['library', 'require', 'requireNamespace', 'loadNamespace'])
const PIPE = /^(?:\|>|%.*>%)$/

/** The tokens up to the first thing that can't be read, and where that is. */
function readable(src: string): { toks: Token[]; stop: number | null } {
  try {
    return { toks: tokenize(src).slice(0, -1), stop: null }
  } catch (e) {
    if (!(e instanceof RSyntaxError)) throw e
    return { toks: tokenize(src.slice(0, e.offset)).slice(0, -1), stop: e.offset }
  }
}

const plain = (name: string): string => name.replace(/^[`"']|[`"']$/g, '')

function references(toks: Token[]): string[] {
  const refs: string[] = []
  toks.forEach((tok, i) => {
    if (tok.type !== 'id') return
    const next = toks[i + 1]?.text
    const previous = toks[i - 1]?.text
    if (next === '::' || next === ':::') refs.push(`${plain(tok.text)}::`)
    else if (previous === '::' || previous === ':::' || previous === '$' || previous === '@') return
    else if (next === '(' && LOADS.has(tok.text) && /^(?:id|str)$/.test(toks[i + 2]?.type ?? '')) {
      refs.push(`${plain(toks[i + 2].text)}::`)
    } else if (next === '(' || (next && PIPE.test(next))) refs.push(plain(tok.text))
  })
  return refs
}

function callAt(toks: Token[]): string | null {
  const open: number[] = []
  toks.forEach((tok, i) => {
    if (tok.type !== 'punct') return
    if (/^[([{]/.test(tok.text)) for (const _ of tok.text) open.push(i)
    else if (/^[)\]}]$/.test(tok.text)) open.pop()
  })
  const top = open.at(-1)
  if (!top || toks[top].text !== '(') return null
  // After "name =", or in the middle of an expression, a value comes next.
  const last = toks.length - 1
  if (last !== top && toks[last].text !== ',') return null
  const name = toks[top - 1]
  if (name.type !== 'id') return null
  const qualified = /^:::?$/.test(toks[top - 2]?.text ?? '') && toks[top - 3]
  return qualified ? `${plain(qualified.text)}::${plain(name.text)}` : plain(name.text)
}

/** What surrounds the word that runs from `from` to `to`. */
export function contextAt(src: string, from: number, to: number): Context {
  const { toks, stop } = readable(src.slice(0, from))
  const quoted = stop !== null && /^(?:["'`]|[rR]["'])/.test(src.slice(stop, stop + 2))
  const after = quoted ? [] : readable(src.slice(to)).toks
  const refs = [...new Set([...references(toks).reverse(), ...references(after)])].slice(0, MAX_REFS)
  return { quoted, call: quoted ? null : callAt(toks), refs }
}
