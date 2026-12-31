// Decides how Markdown looks: which marks to hide, and what to show instead.
// The text itself never changes. A line with the cursor on it keeps its marks.
import { syntaxTree } from '@codemirror/language'
import type { EditorState, Range, Text } from '@codemirror/state'
import { Decoration, type DecorationSet, type EditorView, WidgetType } from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'

export interface Look {
  /** Boxes around part of a line, such as a table cell. These go around `marks`. */
  boxes: DecorationSet
  marks: DecorationSet
}

const QUOTE = 18
const LIST = 28
const CELL_PADDING = 28

interface LineLook {
  classes: Set<string>
  quotes: number
  lists: number
  /** Where the text starts, after any ">", spaces and list mark. */
  start: number
  /** How far to look for spaces that only line this up with the list item above. */
  spaces: number
  mark: string
  box: { end: number; checked: boolean } | null
}

/** The settings at the top of an R Markdown or Quarto file, between two "---" lines. */
export function settingsEnd(doc: Text): number {
  if (doc.line(1).text.trimEnd() !== '---') return 0
  for (let n = 2; n <= Math.min(doc.lines, 500); n++) {
    const line = doc.line(n)
    if (/^(?:---|\.\.\.)\s*$/.test(line.text)) return line.to
  }
  return 0
}

export const cleanUrl = (raw: string): string => raw.replace(/^<|>$/g, '').replace(/\\([!-/:-@[-`{-~])/g, '$1')

const definitions = new WeakMap<Text, Map<string, string>>()
const labelKey = (label: string): string => label.trim().replace(/\s+/g, ' ').toLowerCase()

/** Links written as [text][name], with "[name]: address" somewhere else. */
function defined(doc: Text, label: string): string | null {
  let map = definitions.get(doc)
  if (!map) {
    map = new Map()
    for (const m of doc.toString().matchAll(/^ {0,3}\[([^\]\n]+)\]:[ \t]*(<[^>\n]*>|\S+)/gm)) {
      if (!map.has(labelKey(m[1]))) map.set(labelKey(m[1]), cleanUrl(m[2]))
    }
    definitions.set(doc, map)
  }
  return map.get(labelKey(label)) ?? null
}

/** The address of a link or image, and where its text is. Null if it isn't really one. */
function target(state: EditorState, node: SyntaxNode): { url: string; from: number; to: number } | null {
  const [open, close] = node.getChildren('LinkMark')
  if (!open || !close) return null
  const text = { from: open.to, to: close.from }
  const address = node.getChild('URL')
  if (address) return { ...text, url: cleanUrl(state.sliceDoc(address.from, address.to)) }
  if (state.sliceDoc(close.to, close.to + 1) === '(') return null
  const label = node.getChild('LinkLabel')
  const name = label ? state.sliceDoc(label.from + 1, label.to - 1) : ''
  const url = defined(state.doc, name || state.sliceDoc(text.from, text.to))
  return url === null ? null : { ...text, url }
}

export function look(
  state: EditorState,
  from: number,
  to: number,
  isRaw: (lineFrom: number) => boolean,
  textWidth: (text: string, font: 'text' | 'bold' | 'code') => number
): Look {
  const { doc } = state
  const marks: Range<Decoration>[] = []
  const boxes: Range<Decoration>[] = []
  const lines = new Map<number, LineLook>()
  const first = doc.lineAt(from).number
  const last = doc.lineAt(to).number
  const settings = settingsEnd(doc)

  const lineLook = (n: number): LineLook => {
    let l = lines.get(n)
    if (!l) {
      l = { classes: new Set(), quotes: 0, lists: 0, start: doc.line(n).from, spaces: 0, mark: '', box: null }
      lines.set(n, l)
    }
    return l
  }
  const eachLine = (a: number, b: number, fn: (l: LineLook, n: number) => void): void => {
    const end = Math.min(last, doc.lineAt(b).number)
    for (let n = Math.max(first, doc.lineAt(a).number); n <= end; n++) fn(lineLook(n), n)
  }
  const addClass = (a: number, b: number, name: string): void => eachLine(a, b, (l) => l.classes.add(name))
  const mark = (a: number, b: number, cls: string, attributes?: Record<string, string>): void => {
    if (b > a) marks.push(Decoration.mark({ class: cls, attributes }).range(a, b))
  }
  /** Hide this text, except where it is on a line that is being edited. */
  const hide = (a: number, b: number): void => {
    for (let pos = a; pos < b; ) {
      const line = doc.lineAt(pos)
      const end = Math.min(b, line.to)
      if (end > pos && !isRaw(line.from)) marks.push(Decoration.replace({}).range(pos, end))
      pos = line.to + 1
    }
  }
  const spaceAt = (pos: number): boolean => /[ \t]/.test(state.sliceDoc(pos, pos + 1))

  if (settings) addClass(0, settings, 'cm-md-settings')

  syntaxTree(state).iterate({
    from: doc.line(first).from,
    to: doc.line(last).to,
    enter(ref) {
      if (ref.name !== 'Document' && ref.from < settings) return ref.to > settings
      const heading = /^(ATX|Setext)Heading(\d)$/.exec(ref.name)
      if (heading) {
        const node = ref.node
        const found = node.getChildren('HeaderMark')
        const under = heading[1] === 'Setext' ? found[0] : null
        // One dash under some text is nearly always the start of a list.
        if (under && under.to - under.from < 2) return
        addClass(node.from, under ? under.from - 1 : node.to, `cm-md-h${heading[2]}`)
        if (under) {
          const line = doc.lineAt(under.from)
          if (!isRaw(line.from)) addClass(under.from, under.to, 'cm-md-thin')
          hide(under.from, line.to)
          return
        }
        found.forEach((m, i) => {
          if (i === 0) hide(m.from, spaceAt(m.to) ? m.to + /^[ \t]*/.exec(state.sliceDoc(m.to, node.to))![0].length : m.to)
          else hide(m.from - /[ \t]*$/.exec(state.sliceDoc(node.from, m.from))![0].length, m.to)
        })
        return
      }
      switch (ref.name) {
        case 'StrongEmphasis': return mark(ref.from, ref.to, 'cm-md-strong')
        case 'Emphasis': return mark(ref.from, ref.to, 'cm-md-em')
        case 'Strikethrough': return mark(ref.from, ref.to, 'cm-md-strike')
        case 'InlineCode': return mark(ref.from, ref.to, 'cm-md-code')
        case 'EmphasisMark':
        case 'StrikethroughMark': return hide(ref.from, ref.to)
        case 'CodeMark': {
          if (ref.node.parent?.name === 'InlineCode') hide(ref.from, ref.to)
          return
        }
        case 'Escape': return hide(ref.from, ref.from + 1)
        case 'HTMLTag':
        case 'Comment': return mark(ref.from, ref.to, 'cm-md-html')
        case 'HTMLBlock':
        case 'CommentBlock':
        case 'ProcessingInstructionBlock': return addClass(ref.from, ref.to, 'cm-md-html')
        case 'HorizontalRule': {
          const line = doc.lineAt(ref.from)
          if (!isRaw(line.from)) addClass(ref.from, ref.to, 'cm-md-rule')
          return hide(ref.from, line.to)
        }
        case 'FencedCode':
        case 'CodeBlock': {
          const node = ref.node
          addClass(node.from, node.to, 'cm-md-block')
          const fences = node.getChildren('CodeMark')
          if (fences[0]) addClass(fences[0].from, fences[0].to, 'cm-md-fence')
          if (fences[1]) addClass(fences[1].from, fences[1].to, 'cm-md-fence')
          for (const f of fences) hide(f.from, f.to)
          return
        }
        case 'Blockquote': return eachLine(ref.from, ref.to, (l) => l.quotes++)
        case 'QuoteMark': {
          const n = doc.lineAt(ref.from).number
          if (n < first || n > last) return
          const l = lineLook(n)
          l.start = Math.max(l.start, spaceAt(ref.to) ? ref.to + 1 : ref.to)
          return
        }
        case 'ListItem': {
          const item = ref.node.getChild('ListMark')
          if (!item) return
          const top = doc.lineAt(item.from)
          const gap = /^[ \t]*/.exec(doc.sliceString(item.to, top.to))![0].length
          const text = item.to + (gap > 4 ? 1 : gap)
          eachLine(ref.from, ref.to, (l, n) => {
            l.lists++
            l.spaces = text - top.from
            if (n !== top.number) return
            l.start = text
            l.mark = state.sliceDoc(item.from, item.to)
          })
          return
        }
        case 'TaskMarker': {
          const line = doc.lineAt(ref.from)
          if (line.number < first || line.number > last) return
          lineLook(line.number).box = {
            end: spaceAt(ref.to) ? ref.to + 1 : ref.to,
            checked: /x/i.test(state.sliceDoc(ref.from, ref.to))
          }
          return
        }
        case 'Link': {
          const link = target(state, ref.node)
          // Text in brackets, such as [1], also looks like a link to the parser.
          if (!link || !state.sliceDoc(link.from, link.to).trim()) return mark(ref.from, ref.to, 'cm-md-plain')
          mark(link.from, link.to, 'cm-md-link', { 'data-href': link.url, title: `${link.url}\n⌘-click to open` })
          hide(ref.from, link.from)
          hide(link.to, ref.to)
          return
        }
        case 'Autolink': {
          hide(ref.from, ref.from + 1)
          hide(ref.to - 1, ref.to)
          return
        }
        case 'URL': {
          if (/^(?:Link|Image|LinkReference)$/.test(ref.node.parent?.name ?? '')) return
          const url = state.sliceDoc(ref.from, ref.to)
          mark(ref.from, ref.to, 'cm-md-link', { 'data-href': /^www\./i.test(url) ? `https://${url}` : url, title: '⌘-click to open' })
          return
        }
        case 'LinkReference': return mark(ref.from, ref.to, 'cm-md-faint')
        case 'Image': {
          const image = target(state, ref.node)
          if (!image) return false
          const line = doc.lineAt(ref.from)
          const widget = new ImageWidget(image.url, state.sliceDoc(image.from, image.to))
          // While editing the line, the picture stays, so the page doesn't jump.
          if (isRaw(line.from) || ref.to > line.to) marks.push(Decoration.widget({ widget, side: 1 }).range(ref.to))
          else marks.push(Decoration.replace({ widget }).range(ref.from, ref.to))
          return false
        }
        case 'Table': return table(ref.node)
      }
    }
  })

  /** Each row stays a line of its own. Fixed widths make the columns line up. */
  function table(node: SyntaxNode): void {
    const rows = [...node.getChildren('TableHeader'), ...node.getChildren('TableRow')].map((row) => {
      const cells: ({ from: number; to: number } | null)[] = [null]
      for (let c = row.firstChild; c; c = c.nextSibling) {
        if (c.name === 'TableCell') cells[cells.length - 1] = { from: c.from, to: c.to }
        else if (c.name === 'TableDelimiter' && c.from > row.from) cells.push(null)
      }
      // The last "|" ends the row. It doesn't start another cell.
      if (row.lastChild?.name === 'TableDelimiter' && cells.length > 1) cells.pop()
      return { from: row.from, to: row.to, head: row.name === 'TableHeader', cells }
    })
    const divider = node.getChild('TableDelimiter')
    const align = divider
      ? state.sliceDoc(divider.from, divider.to).trim().replace(/^\||\|$/g, '').split('|').map((s) =>
          /:\s*$/.test(s) ? (/^\s*:/.test(s) ? 'center' : 'right') : 'left')
      : []
    const widths: number[] = []
    for (const row of rows) {
      row.cells.forEach((cell, i) => {
        const text = cell ? state.sliceDoc(cell.from, cell.to) : ''
        widths[i] = Math.max(widths[i] ?? 0, 24, Math.min(360, cellWidth(text, row.head)))
      })
    }
    const total = widths.reduce((sum, w) => sum + w + CELL_PADDING, 0)
    const styles = widths.map((w, i) => {
      const full = Math.ceil(w + CELL_PADDING)
      // Shrink all columns alike when the table is wider than the page.
      return `width:min(${full}px,${((100 * full) / (total + widths.length)).toFixed(3)}%);text-align:${align[i] ?? 'left'}`
    })

    if (divider) {
      const line = doc.lineAt(divider.from)
      if (isRaw(line.from)) addClass(line.from, line.from, 'cm-md-rowraw')
      else {
        addClass(line.from, line.from, 'cm-md-thin')
        hide(divider.from, line.to)
      }
    }
    for (const row of rows) {
      const line = doc.lineAt(row.from)
      if (line.number < first || line.number > last) continue
      if (isRaw(line.from)) {
        addClass(line.from, line.from, 'cm-md-rowraw')
        continue
      }
      addClass(line.from, line.from, row.head ? 'cm-md-rowhead' : 'cm-md-row')
      let pos = row.from
      let empty: string[] = []
      const gap = (end: number): void => {
        if (end > pos) marks.push(Decoration.replace({ widget: empty.length ? new EmptyCells(empty) : undefined }).range(pos, end))
        empty = []
      }
      row.cells.forEach((cell, i) => {
        if (!cell) return void empty.push(styles[i])
        gap(cell.from)
        boxes.push(Decoration.mark({ class: 'cm-md-cell', attributes: { style: styles[i] } }).range(cell.from, cell.to))
        pos = cell.to
      })
      gap(line.to)
    }
  }

  function cellWidth(text: string, head: boolean): number {
    let width = 0
    const plain = text
      .replace(/(`+)(.+?)\1/g, (_all, _ticks, code: string) => {
        width += textWidth(code, 'code') + 10
        return ''
      })
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\\([^\w\s])/g, '$1')
    const bold = head || /\*\*|__/.test(plain)
    return width + textWidth(plain.replace(/\*\*|__|~~/g, ''), bold ? 'bold' : 'text')
  }

  for (const [n, l] of lines) {
    const line = doc.line(n)
    const raw = isRaw(line.from)
    let start = l.start
    if (!l.mark) while (start < line.to && start - line.from < l.spaces && spaceAt(start)) start++
    const indent = l.quotes * QUOTE + l.lists * LIST
    if (l.quotes) l.classes.add('cm-md-quote')
    // Text always starts in the same place, with or without its marks in front.
    const prefixed = start > line.from
    if (indent || l.classes.size) {
      marks.push(
        Decoration.line({
          class: [...l.classes].join(' '),
          attributes: indent ? { style: `padding-left:${24 + indent}px;text-indent:${prefixed ? -indent : 0}px` } : undefined
        }).range(line.from)
      )
    }
    if (!prefixed) continue
    if (raw) {
      boxes.push(Decoration.mark({ class: 'cm-md-prefix', attributes: { style: `min-width:${indent}px` } }).range(line.from, start))
    } else {
      const shown = /^\d/.test(l.mark) ? l.mark : l.mark ? '•' : ''
      const box = l.mark ? l.box : null
      marks.push(
        Decoration.replace({ widget: new PrefixWidget(indent, shown, box ? box.checked : null) }).range(line.from, box ? box.end : start)
      )
    }
  }

  return { boxes: Decoration.set(boxes, true), marks: Decoration.set(marks, true) }
}

/** The bullet, number or checkbox in front of a list item, or just its space. */
class PrefixWidget extends WidgetType {
  constructor(readonly width: number, readonly text: string, readonly checked: boolean | null) {
    super()
  }
  eq(o: PrefixWidget): boolean {
    return o.width === this.width && o.text === this.text && o.checked === this.checked
  }
  toDOM(view: EditorView): HTMLElement {
    const el = document.createElement('span')
    el.className = this.text || this.checked !== null ? 'cm-md-prefix cm-md-mark' : 'cm-md-prefix'
    el.style.minWidth = `${this.width}px`
    if (this.checked === null) {
      el.textContent = this.text
      return el
    }
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.checked = this.checked
    input.tabIndex = -1
    input.setAttribute('aria-label', 'Done')
    input.addEventListener('mousedown', (e) => e.preventDefault())
    input.addEventListener('click', (e) => {
      e.preventDefault()
      const line = view.state.doc.lineAt(view.posAtDOM(el))
      const found = /^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)+\[([ xX])\]/.exec(line.text)
      if (!found) return
      const at = line.from + found[0].length - 2
      view.dispatch({ changes: { from: at, to: at + 1, insert: found[1] === ' ' ? 'x' : ' ' }, userEvent: 'input' })
    })
    el.append(input)
    return el
  }
  ignoreEvent(e: Event): boolean {
    return e.target instanceof HTMLInputElement
  }
}

class EmptyCells extends WidgetType {
  constructor(readonly styles: string[]) {
    super()
  }
  eq(o: EmptyCells): boolean {
    return o.styles.join() === this.styles.join()
  }
  toDOM(): HTMLElement {
    const el = document.createElement('span')
    el.style.display = 'contents'
    for (const style of this.styles) {
      const cell = document.createElement('span')
      cell.className = 'cm-md-cell'
      cell.style.cssText = style
      cell.textContent = '\u00a0'
      el.append(cell)
    }
    return el
  }
  ignoreEvent(): boolean {
    return false
  }
}

/** The page fills in the picture afterwards, because it knows where the file is. */
export const imageEvent = 'editorr-image'

class ImageWidget extends WidgetType {
  constructor(readonly url: string, readonly alt: string) {
    super()
  }
  eq(o: ImageWidget): boolean {
    return o.url === this.url && o.alt === this.alt
  }
  toDOM(view: EditorView): HTMLElement {
    const el = document.createElement('span')
    el.className = 'cm-md-image'
    el.dataset.image = this.url
    el.dataset.alt = this.alt
    el.textContent = this.alt || this.url
    view.dom.dispatchEvent(new CustomEvent(imageEvent, { detail: el }))
    return el
  }
  ignoreEvent(): boolean {
    return false
  }
}
