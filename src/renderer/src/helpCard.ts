import type { Help, HelpQuery } from '../../shared/types'

const WIDTH = 50
const MAX_PARAMS = 12

type Param = NonNullable<Help['params']>[number]

/** How to call a function, in the same style as formatted code. */
export function signature(name: string, params: Param[]): string {
  const parts = params.map((p) => (p.value === null ? p.name : `${p.name} = ${p.value}`))
  const line = `${name}(${parts.join(', ')})`
  if (line.length <= WIDTH) return line
  const shown = parts.slice(0, MAX_PARAMS)
  const more = parts.length - shown.length
  return `${name}(\n  ${shown.join('\n  , ')}${more ? `\n  # and ${more} more` : ''}\n)`
}

function element(tag: string, className: string, ...children: (Node | string)[]): HTMLElement {
  const el = document.createElement(tag)
  if (className) el.className = className
  el.append(...children)
  return el
}

/** Text in which `this` is code. */
const prose = (text: string): (Node | string)[] =>
  text.split(/`([^`]+)`/).map((part, i) => (i % 2 ? element('code', '', part) : part))

const same = (a: string, b: string): boolean => {
  const bare = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  return bare(a) === bare(b)
}

/** What shows next to the list of suggestions. null if there is nothing to tell. */
export function helpCard({ kind, name, of }: HelpQuery, help: Help): Node | null {
  const card = element('div', 'help-card')
  const list = (rows: { name: string; type?: string; text: string }[]): void => {
    if (!rows.length) return
    card.append(element('dl', '', ...rows.flatMap((row) => [
      element('dt', '', row.name, ...(row.type ? [element('span', 'type', row.type)] : [])),
      element('dd', '', ...prose(row.text))
    ])))
  }
  const section = (heading: string, text: string): void => {
    if (text) card.append(element('h4', '', heading), element('p', '', ...prose(text)))
  }

  if (kind === 'arguments') {
    const value = help.params?.find((p) => p.name === name)?.value
    card.append(element('h3', '', name))
    if (help.description) card.append(element('p', '', ...prose(help.description)))
    if (value) card.append(element('p', 'muted', 'Default: ', element('code', '', value)))
    if (help.params) card.append(element('pre', '', signature(of.replace(/^.*::/, ''), help.params)))
    return card
  }

  if (help.title) card.append(element('h3', '', ...prose(help.title)))
  if (help.detail) card.append(element('p', 'muted', help.detail))
  if (help.params) card.append(element('pre', '', signature(name, help.params)))
  if (help.description && !same(help.description, help.title)) card.append(element('p', '', ...prose(help.description)))
  list((help.params ?? []).filter((p) => p.text))
  list(help.columns)
  section('Returns', help.value)
  section('Details', help.details)
  return card.childNodes.length ? card : null
}

const CARD = { width: 380, height: 320, gap: 4, least: 220 }

interface Box { left: number; top: number; right: number; bottom: number }

/** Where the card goes: beside the list, or if that is too narrow, under or over it. Never on the line being typed. */
export function placeCard(list: Box, line: Box, card: Box, space: Box): { style: string } {
  const { gap, least } = CARD
  const right = space.right - list.right - gap
  const left = list.left - space.left - gap
  const beside = Math.max(right, left)
  if (beside >= least) {
    const width = Math.min(CARD.width, beside)
    // Narrower text is taller.
    const height = Math.min(CARD.height, space.bottom - space.top, ((card.bottom - card.top) * CARD.width) / width)
    const top = Math.max(space.top, Math.min(list.top, space.bottom - height)) - list.top
    const side = right >= Math.min(left, CARD.width) ? 'left' : 'right'
    return { style: `${side}: calc(100% + ${gap}px); top: ${top}px; width: ${width}px; max-height: ${height}px` }
  }
  const width = Math.min(CARD.width, space.right - space.left)
  const x = Math.min(list.left, space.right - width) - list.left
  const under = space.bottom - Math.max(list.bottom, line.bottom)
  const over = Math.min(list.top, line.top) - space.top
  const height = Math.min(CARD.height, Math.max(under, over) - gap)
  const y = under >= over
    ? `top: ${Math.max(list.bottom, line.bottom) - list.top + gap}px`
    : `bottom: ${list.bottom - Math.min(list.top, line.top) + gap}px`
  return { style: `left: ${x}px; ${y}; width: ${width}px; max-height: ${height}px` }
}
