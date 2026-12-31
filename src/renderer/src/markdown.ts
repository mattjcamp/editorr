// Markdown that looks finished as you write it. The line with the cursor shows
// its plain text, and goes back to looking finished when the cursor leaves.
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { HighlightStyle, indentUnit, syntaxHighlighting, syntaxTree } from '@codemirror/language'
import { searchPanelOpen } from '@codemirror/search'
import { EditorSelection, EditorState, Prec, StateEffect, type Extension } from '@codemirror/state'
import { EditorView, keymap, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'
import { imageEvent, look, type Look } from './markdownLook'
import { github, rLanguage } from './rLanguage'
import { sqlLanguage } from './sqlLanguage'

export interface MarkdownHost {
  /** The file being edited, or null if it has no name yet. */
  path(): string | null
  openFile(path: string): void
}

const widths = new Map<string, number>()
let canvas: CanvasRenderingContext2D | null = null

function textWidth(text: string, font: 'text' | 'bold' | 'code'): number {
  const key = font + text
  let width = widths.get(key)
  if (width === undefined) {
    canvas ??= document.createElement('canvas').getContext('2d')!
    const css = getComputedStyle(document.documentElement)
    canvas.font = font === 'code' ? `13px ${css.getPropertyValue('--mono')}` : `${font === 'bold' ? '600 ' : ''}15px ${css.getPropertyValue('--ui')}`
    width = canvas.measureText(text).width
    if (widths.size > 20000) widths.clear()
    widths.set(key, width)
  }
  return width
}

const mouseDone = StateEffect.define<null>()

/** The lines to show as plain text: those with the cursor, or an end of the selection. */
function rawLines(view: EditorView): Set<number> {
  const raw = new Set<number>()
  // Elsewhere, such as in the console, nothing is being edited here. Searching is
  // the exception: what it finds may be in text that is otherwise hidden.
  if (view.root.activeElement !== view.contentDOM && !searchPanelOpen(view.state)) return raw
  for (const r of view.state.selection.ranges) {
    raw.add(view.state.doc.lineAt(r.anchor).from)
    raw.add(view.state.doc.lineAt(r.head).from)
  }
  return raw
}

const live = ViewPlugin.fromClass(
  class {
    look: Look
    raw: Set<number>
    /** While the mouse is down the text must not move, or a click would select some. */
    mouse = false

    constructor(readonly view: EditorView) {
      this.raw = rawLines(view)
      this.look = this.build(view)
      window.addEventListener('mouseup', this.release, true)
    }

    release = (): void => {
      if (!this.mouse) return
      this.mouse = false
      // Let the editor finish with the click first.
      setTimeout(() => this.view.dom.isConnected && this.view.dispatch({ effects: mouseDone.of(null) }))
    }

    build(view: EditorView): Look {
      const { from, to } = view.viewport
      return look(view.state, from, to, (line) => this.raw.has(line), textWidth)
    }

    update(u: ViewUpdate): void {
      let changed = u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)
      if (u.docChanged || !this.mouse) {
        const raw = rawLines(u.view)
        if (raw.size !== this.raw.size || [...raw].some((line) => !this.raw.has(line))) changed = true
        this.raw = raw
      }
      if (changed) this.look = this.build(u.view)
    }

    destroy(): void {
      window.removeEventListener('mouseup', this.release, true)
    }
  },
  {
    provide: (plugin) => [
      Prec.low(EditorView.decorations.of((view) => view.plugin(plugin)?.look.boxes ?? EMPTY)),
      EditorView.decorations.of((view) => view.plugin(plugin)?.look.marks ?? EMPTY)
    ],
    eventObservers: {
      mousedown(e) {
        if (e.button === 0) this.mouse = true
      }
    }
  }
)
const EMPTY = look(EditorState.create(), 0, 0, () => true, () => 0).marks

// --- Links and pictures ---------------------------------------------------------
/** A path in this project, for an address such as "../plots/sales.png". */
export function resolvePath(file: string | null, address: string): string | null {
  if (!file || /^[a-z][a-z\d+.-]*:|^\/|^#/i.test(address)) return null
  let path = address.replace(/[?#].*$/, '')
  try {
    path = decodeURIComponent(path)
  } catch {
    // A plain "%" in the name of a file.
  }
  const parts = file.split('/').slice(0, -1)
  for (const part of path.split('/')) {
    if (part === '..') parts.pop()
    else if (part && part !== '.') parts.push(part)
  }
  return parts.join('/')
}

/** What each picture looked like last time, so it doesn't flicker when scrolling back. */
const pictures = new Map<string, string>()

function fillImage(el: HTMLElement, host: MarkdownHost, view: () => EditorView | null): void {
  const { image = '', alt = '' } = el.dataset
  const path = resolvePath(host.path(), image)
  const show = (src: string): void => {
    let img = el.querySelector('img')
    if (img?.src === src) return
    if (!img) {
      img = document.createElement('img')
      img.alt = alt
      img.addEventListener('load', () => view()?.requestMeasure())
      img.addEventListener('error', () => {
        el.textContent = alt || image
        view()?.requestMeasure()
      })
      el.replaceChildren(img)
    }
    img.src = src
  }
  if (/^data:image\//i.test(image)) return show(image)
  if (!path) return
  const known = pictures.get(path)
  if (known) show(known)
  void window.api.image(path).catch(() => null).then((src) => {
    if (src) {
      if (pictures.size > 40) pictures.clear()
      pictures.set(path, src)
      show(src)
    } else {
      pictures.delete(path)
      el.textContent = alt || image
    }
  })
}

function linksAndPictures(host: MarkdownHost): Extension {
  return [
    ViewPlugin.define((view) => {
      const fill = (el: HTMLElement): void => fillImage(el, host, () => (view.dom.isConnected ? view : null))
      const onImage = (e: Event): void => fill((e as CustomEvent<HTMLElement>).detail)
      view.dom.addEventListener(imageEvent, onImage)
      // R may just have drawn the plot again.
      const off = window.api.onFilesChanged(() => view.contentDOM.querySelectorAll<HTMLElement>('.cm-md-image').forEach(fill))
      // Pictures drawn before this was listening.
      queueMicrotask(() => view.contentDOM.querySelectorAll<HTMLElement>('.cm-md-image').forEach(fill))
      return {
        destroy() {
          view.dom.removeEventListener(imageEvent, onImage)
          off()
        }
      }
    }),
    Prec.high(
      EditorView.domEventHandlers({
        mousedown(e) {
          if (e.button !== 0 || !(e.metaKey || (e.ctrlKey && !/Mac/.test(navigator.platform)))) return false
          const href = (e.target as HTMLElement).closest<HTMLElement>('[data-href]')?.dataset.href
          if (!href) return false
          e.preventDefault()
          const path = resolvePath(host.path(), href)
          if (path) host.openFile(path)
          else if (/^https?:/i.test(href)) window.open(href)
          return true
        }
      })
    )
  ]
}

// --- Keys -----------------------------------------------------------------------
/** Up and down go one line at a time, also past pictures and lines drawn very thin. */
const vertical = (forward: boolean, extend: boolean) => (view: EditorView): boolean => {
  const { state } = view
  const range = state.selection.main
  if (state.selection.ranges.length > 1 || (!extend && !range.empty)) return false
  const here = state.doc.lineAt(range.head)
  let next = view.moveVertically(range, forward)
  const step = state.doc.lineAt(next.head).number - here.number
  if (Math.abs(step) > 1) {
    const line = state.doc.line(here.number + Math.sign(step))
    next = EditorSelection.cursor(Math.min(line.to, line.from + range.head - here.from))
  }
  const moved = extend ? EditorSelection.range(range.anchor, next.head, next.goalColumn) : next
  view.dispatch({ selection: EditorSelection.create([moved]), scrollIntoView: true, userEvent: 'select' })
  return true
}

const ITEM = /^(\s*)([-*+]|\d+[.)])(?=\s|$)/

/** Tab makes a list item part of the one above it. Shift+Tab undoes that. */
export function indentItem(state: EditorState, less: boolean): { from: number; to?: number; insert?: string }[] | null {
  const changes: { from: number; to?: number; insert?: string }[] = []
  let any = false
  for (const r of state.selection.ranges) {
    for (let n = state.doc.lineAt(r.from).number; n <= state.doc.lineAt(r.to).number; n++) {
      const line = state.doc.line(n)
      const item = ITEM.exec(line.text)
      if (!item) continue
      any = true
      const size = item[2].length + 1
      if (!less) changes.push({ from: line.from, insert: ' '.repeat(size) })
      else if (item[1]) changes.push({ from: line.from, to: line.from + Math.min(size, item[1].length) })
    }
  }
  return any ? changes : null
}

const tab = (less: boolean) => (view: EditorView): boolean => {
  const changes = indentItem(view.state, less)
  if (!changes) return false
  view.dispatch({ changes, userEvent: less ? 'delete.dedent' : 'input.indent' })
  return true
}

// --- Style ----------------------------------------------------------------------
const plainMarks = HighlightStyle.define([
  { tag: t.processingInstruction, color: 'var(--faint)' },
  { tag: [t.url, t.labelName, t.contentSeparator], color: 'var(--muted)' }
])

const mono = { fontFamily: 'var(--mono)', fontSize: '13px' }
const theme = EditorView.theme({
  '.cm-scroller': { fontFamily: 'var(--ui)', fontSize: '15px', lineHeight: '1.65' },
  '.cm-content': { maxWidth: '820px', margin: '0 auto', paddingTop: '20px' },
  '.cm-line': { padding: '0 24px' },
  '.cm-md-h1': { fontSize: '27px', fontWeight: '600', lineHeight: '1.35', paddingTop: '14px', paddingBottom: '6px' },
  '.cm-md-h2': { fontSize: '21px', fontWeight: '600', lineHeight: '1.4', paddingTop: '14px', paddingBottom: '4px' },
  '.cm-md-h3': { fontSize: '17px', fontWeight: '600', paddingTop: '8px' },
  '.cm-md-h4, .cm-md-h5, .cm-md-h6': { fontWeight: '600', paddingTop: '6px' },
  '.cm-md-h6': { color: 'var(--muted)' },
  '.cm-md-strong': { fontWeight: '600' },
  '.cm-md-em': { fontStyle: 'italic' },
  '.cm-md-strike': { textDecoration: 'line-through', color: 'var(--muted)' },
  '.cm-md-code': { fontFamily: 'var(--mono)', fontSize: '0.87em', backgroundColor: 'var(--hover)', borderRadius: '4px', padding: '2px 5px' },
  '.cm-md-link, .cm-md-link *': { color: 'var(--accent)' },
  '.cm-md-plain *': { color: 'inherit' },
  '.cm-md-link:hover': { textDecoration: 'underline' },
  '.cm-md-faint': { color: 'var(--muted)' },
  '.cm-md-html': { ...mono, color: 'var(--muted)' },
  '.cm-md-settings': { ...mono, color: 'var(--muted)', backgroundColor: 'var(--quiet)' },
  '.cm-md-block': { ...mono, backgroundColor: 'var(--quiet)' },
  '.cm-md-fence': { fontSize: '11px', color: 'var(--muted)' },
  '.cm-md-quote': { color: 'var(--muted)', boxShadow: 'inset 24px 0 0 var(--surface), inset 27px 0 0 var(--line)' },
  '.cm-md-rule': { background: 'linear-gradient(var(--line), var(--line)) center / calc(100% - 48px) 2px no-repeat' },
  '.cm-md-thin': { fontSize: '0', lineHeight: '0', height: '1px' },
  '.cm-md-prefix': { color: 'var(--muted)', display: 'inline-block', textIndent: '0', textAlign: 'right', whiteSpace: 'pre' },
  '.cm-md-mark': { paddingRight: '9px' },
  '.cm-md-prefix input': { margin: '0', verticalAlign: '-1px', accentColor: 'var(--accent)' },
  '.cm-md-row, .cm-md-rowhead': { whiteSpace: 'nowrap' },
  '.cm-md-cell': {
    display: 'inline-block', verticalAlign: 'top', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
    padding: '5px 28px 5px 0', textIndent: '0'
  },
  '.cm-md-row .cm-md-cell': { borderTop: '1px solid var(--hairline)' },
  '.cm-md-thin + .cm-md-row .cm-md-cell': { borderTopColor: 'transparent' },
  '.cm-md-rowhead .cm-md-cell': { fontWeight: '600', borderBottom: '1px solid var(--faint)' },
  // As tall as a finished row, so the table stays still.
  '.cm-md-rowraw': { ...mono, paddingTop: '7px', paddingBottom: '7px' },
  '.cm-md-image': { color: 'var(--muted)' },
  '.cm-md-image img': { display: 'inline-block', maxWidth: '100%', verticalAlign: 'bottom', borderRadius: '4px' }
})

export function markdownSupport(host: MarkdownHost): Extension {
  return [
    // Quotes and backticks are too common in prose to type them in pairs.
    Prec.highest(EditorState.languageData.of(() => [{ closeBrackets: { brackets: ['(', '['] } }])),
    markdown({
      base: markdownLanguage,
      completeHTMLTags: false,
      codeLanguages: (name) => (/^\{?r\b/i.test(name) ? rLanguage : /^\{?sql\b/i.test(name) ? sqlLanguage : null)
    }),
    syntaxHighlighting(github),
    syntaxHighlighting(plainMarks),
    indentUnit.of('  '),
    EditorView.lineWrapping,
    live,
    linksAndPictures(host),
    Prec.high(
      keymap.of([
        { key: 'ArrowUp', run: vertical(false, false), shift: vertical(false, true) },
        { key: 'ArrowDown', run: vertical(true, false), shift: vertical(true, true) },
        { key: 'Tab', run: tab(false), shift: tab(true) }
      ])
    ),
    Prec.high(theme)
  ]
}
