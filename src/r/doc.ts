/** A small Wadler-style pretty printer: describe the layout, let it pick the line breaks. */
export type Doc =
  | string
  | Doc[]
  | { t: 'line'; flat: string; hard: boolean }
  | { t: 'indent'; by: number; doc: Doc }
  | { t: 'group'; doc: Doc; broken: boolean }
  /** Use `snug` if its first line fits, otherwise `loose`. */
  | { t: 'choice'; snug: Doc; loose: Doc }
  /** Text held back until the end of the line (trailing comments). */
  | { t: 'suffix'; text: string }

export const hard: Doc = { t: 'line', flat: '', hard: true }
export const soft: Doc = { t: 'line', flat: '', hard: false }
export const line: Doc = { t: 'line', flat: ' ', hard: false }

const cache = new WeakMap<object, boolean>()

/** Whether a doc always spans lines. */
export function hasHard(d: Doc): boolean {
  if (typeof d === 'string') return false
  const known = cache.get(d)
  if (known !== undefined) return known
  let result: boolean
  if (Array.isArray(d)) result = d.some(hasHard)
  else if (d.t === 'line') result = d.hard
  else if (d.t === 'suffix') result = false
  else if (d.t === 'choice') result = hasHard(d.snug)
  else if (d.t === 'group') result = d.broken
  else result = hasHard(d.doc)
  cache.set(d, result)
  return result
}

export const indent = (by: number, doc: Doc): Doc => ({ t: 'indent', by, doc })
export const group = (doc: Doc, broken = false): Doc => ({ t: 'group', doc, broken: broken || hasHard(doc) })

type Cmd = [ind: number, broken: boolean, doc: Doc]

function fits(first: Cmd, rest: Cmd[], width: number): boolean {
  let restIdx = rest.length
  const stack: Cmd[] = [first]
  while (width >= 0) {
    if (!stack.length) {
      if (restIdx === 0) return true
      stack.push(rest[--restIdx])
      continue
    }
    const [ind, broken, d] = stack.pop()!
    if (typeof d === 'string') {
      const nl = d.indexOf('\n')
      if (nl >= 0) return width - nl >= 0
      width -= d.length
    } else if (Array.isArray(d)) {
      for (let i = d.length - 1; i >= 0; i--) stack.push([ind, broken, d[i]])
    } else if (d.t === 'line') {
      if (broken || d.hard) return true
      width -= d.flat.length
    } else if (d.t === 'indent') stack.push([ind, broken, d.doc])
    else if (d.t === 'group') stack.push([ind, d.broken, d.doc])
    else if (d.t === 'choice') stack.push([ind, false, d.snug])
  }
  return false
}

export function print(doc: Doc, width: number): string {
  let done = ''
  let cur = ''
  let col = 0
  let suffix = ''
  const stack: Cmd[] = [[0, true, doc]]
  const newline = (ind: number): void => {
    done += cur.trimEnd() + suffix + '\n'
    cur = ' '.repeat(ind)
    suffix = ''
    col = ind
  }
  while (stack.length) {
    const [ind, broken, d] = stack.pop()!
    if (typeof d === 'string') {
      cur += d
      const nl = d.lastIndexOf('\n')
      col = nl < 0 ? col + d.length : d.length - nl - 1
    } else if (Array.isArray(d)) {
      for (let i = d.length - 1; i >= 0; i--) stack.push([ind, broken, d[i]])
    } else if (d.t === 'line') {
      if (broken || d.hard) newline(ind)
      else {
        cur += d.flat
        col += d.flat.length
      }
    } else if (d.t === 'indent') stack.push([ind + d.by, broken, d.doc])
    else if (d.t === 'suffix') suffix += ' ' + d.text
    else if (d.t === 'group') {
      const flat: Cmd = [ind, false, d.doc]
      stack.push(!d.broken && fits(flat, stack, width - col) ? flat : [ind, true, d.doc])
    } else {
      const snug: Cmd = [ind, false, d.snug]
      stack.push(fits(snug, stack, width - col) ? snug : [ind, true, d.loose])
    }
  }
  return done + cur.trimEnd() + suffix
}
