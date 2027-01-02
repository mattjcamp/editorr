import {
  acceptCompletion, autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap
} from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentLess, indentMore, insertNewlineAndIndent } from '@codemirror/commands'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import { EditorState, Prec, type Extension } from '@codemirror/state'
import {
  drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers
} from '@codemirror/view'
import { formatR, formatRange, RSyntaxError } from '../../r/format'
import { statementAt } from '../../r/statements'
import { formatSql, formatSqlRange, SqlSyntaxError } from '../../sql/format'
import { sqlStatements, sqlStatementsAt } from '../../sql/statements'
import { complete, keepTypedName } from './completion'
import { placeCard } from './helpCard'
import { markdownSupport, type MarkdownHost } from './markdown'
import { rSupport } from './rLanguage'
import { sqlSupport } from './sqlLanguage'

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '13px', color: 'var(--text)', backgroundColor: 'var(--surface)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.6' },
  '.cm-content': { padding: '12px 0 40vh', caretColor: 'var(--accent)' },
  '.cm-line': { padding: '0 24px 0 8px' },
  '.cm-gutters': { backgroundColor: 'var(--surface)', color: 'var(--faint)', border: 'none', paddingLeft: '12px' },
  '.cm-activeLine': { backgroundColor: 'transparent' },
  '&.cm-focused .cm-activeLine': { backgroundColor: '#f6f8fa' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--text)' },
  '.cm-cursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': {
    backgroundColor: '#cfe5ff'
  },
  '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': { backgroundColor: '#dafbe1', outline: '1px solid #aceebb' },
  '.cm-selectionMatch': { backgroundColor: '#fff8c5' },
  '.cm-searchMatch': { backgroundColor: '#fff8c5' },
  '.cm-searchMatch-selected': { backgroundColor: '#fae17d' },
  '.cm-tooltip': {
    border: '1px solid var(--line)', borderRadius: '8px', backgroundColor: 'var(--surface)',
    boxShadow: '0 8px 24px rgba(31, 35, 40, 0.12)', overflow: 'hidden'
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--mono)', fontSize: '12px', maxHeight: '240px' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { padding: '4px 10px' },
  '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'var(--accent)', color: '#fff' },
  '.cm-completionDetail': { fontStyle: 'normal', opacity: '0.65', marginLeft: '12px' },
  // The preview hangs outside the list, so the list can't clip what it holds.
  '.cm-tooltip.cm-tooltip-autocomplete': { overflow: 'visible' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > completion-section': {
    display: 'block', padding: '6px 10px 2px', border: 'none', opacity: '1',
    fontFamily: 'var(--ui)', fontSize: '11px', fontWeight: '600', color: 'var(--muted)'
  },
  '.cm-tooltip.cm-completionInfo': {
    width: '380px', maxWidth: 'none', maxHeight: '320px', padding: '0', whiteSpace: 'normal', overflow: 'hidden auto'
  },
  '.cm-completionMatchedText': { textDecoration: 'none', fontWeight: '600' },
  '.cm-panels': { backgroundColor: 'var(--quiet)', color: 'var(--text)', borderColor: 'var(--line)' },
  '.cm-panel.cm-search': { fontFamily: 'var(--ui)', padding: '8px 12px' }
})

export const isR = (name: string): boolean => /\.r$/i.test(name) || name === '.Rprofile'

/** The languages this knows. Anything else is plain text. */
export type Language = 'r' | 'sql' | 'markdown' | null

export const languageOf = (name: string): Language => 
  isR(name) ? 'r' : /\.sql$/i.test(name) ? 'sql' : /\.(?:md|markdown|rmd|qmd)$/i.test(name) ? 'markdown' : null

export const canFormat = (language: Language): language is 'r' | 'sql' => language === 'r' || language === 'sql'

export function editorExtensions(language: Language, host: MarkdownHost, onChange: () => void): Extension {
  const rCode = language === 'r'
  return [
    // Markdown looks like a page, and pages have no line numbers.
    language === 'markdown' ? [] : [lineNumbers(), highlightActiveLineGutter()],
    highlightSpecialChars(),
    history(),
    drawSelection(),
    EditorState.allowMultipleSelections.of(true),
    closeBrackets(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    search({ top: true }),
    rCode ? [
      rSupport(),
      Prec.highest(keymap.of([{ key: 'Enter', run: keepTypedName }])),
      autocompletion({
        override: [complete],
        icons: false,
        positionInfo: (view, list, _option, card, space) =>
          placeCard(list, view.coordsAtPos(view.state.selection.main.head) ?? list, card, space)
      })
    ]
      : language === 'sql' ? sqlSupport()
      : language === 'markdown' ? markdownSupport(host)
      : EditorView.lineWrapping,
    keymap.of([
      { key: 'Tab', run: (v) => acceptCompletion(v) || insertTab(v), shift: indentLess },
      { key: 'Enter', run: insertNewlineAndIndent },
      ...closeBracketsKeymap,
      ...completionKeymap,
      // The app menu owns Cmd+Enter and the shortcuts below it.
      ...defaultKeymap.filter((k) => k.key !== 'Mod-Enter'),
      ...searchKeymap,
      ...historyKeymap
    ]),
    theme,
    EditorView.updateListener.of((u) => {
      if (u.docChanged) onChange()
    })
  ]
}

function insertTab(view: EditorView): boolean {
  if (view.state.selection.ranges.some((r) => !r.empty)) return indentMore(view)
  return insert(view, '  ')
}

export function insert(view: EditorView, text: string): boolean {
  // Don't double the space when there already is one.
  const { from } = view.state.selection.main
  const trimmed = text.startsWith(' ') && /\s/.test(view.state.sliceDoc(from - 1, from)) ? text.slice(1) : text
  view.dispatch(view.state.replaceSelection(trimmed), { userEvent: 'input', scrollIntoView: true })
  return true
}

/** The code Cmd+Enter should run. Moves the cursor on to the next statement. */
export function takeCodeToRun(view: EditorView, rCode: boolean): string | null {
  const { state } = view
  const sel = state.selection.main
  if (!sel.empty) return state.sliceDoc(sel.from, sel.to)
  const line = state.doc.lineAt(sel.head)
  if (!rCode) return null
  const found = statementAt(state.doc.toString(), line.from, line.to)
  if (!found) return null
  view.dispatch({ selection: { anchor: found.next }, scrollIntoView: true })
  return state.sliceDoc(found.run.from, found.run.to)
}

/**
 * The SQL statements Cmd+Enter should run, or all of them. Moves the cursor on
 * like takeCodeToRun. Throws SqlSyntaxError if it can't tell where they end.
 */
export function takeSqlToRun(view: EditorView, whole: boolean): string[] {
  const { state } = view
  const src = state.doc.toString()
  const sel = state.selection.main
  const texts = (code: string, ranges: { from: number; to: number }[]): string[] => ranges.map((r) => code.slice(r.from, r.to))
  if (whole) return texts(src, sqlStatements(src))
  if (!sel.empty) {
    const code = state.sliceDoc(sel.from, sel.to)
    return texts(code, sqlStatements(code))
  }
  const line = state.doc.lineAt(sel.head)
  const found = sqlStatementsAt(src, line.from, line.to)
  if (!found) return []
  view.dispatch({ selection: { anchor: found.next }, scrollIntoView: true })
  return texts(src, found.run)
}

/** Format the selected statements, or the whole file. Returns a message if it can't. */
export function format(view: EditorView, language: Language): string | null {
  if (!canFormat(language)) return 'Only R and SQL files can be formatted'
  const [whole, part] = language === 'r' ? [formatR, formatRange] : [formatSql, formatSqlRange]
  const { state } = view
  const src = state.doc.toString()
  const sel = state.selection.main
  try {
    const range = sel.empty ? { from: 0, to: src.length, text: whole(src) } : part(src, sel.from, sel.to)
    if (!range || src.slice(range.from, range.to) === range.text) return null
    // Keep the cursor on the same piece of code: count the characters that aren't space.
    const solid = src.slice(range.from, Math.max(range.from, sel.head)).replace(/\s/g, '').length
    let anchor = range.from
    for (let seen = 0; seen < solid && anchor < range.from + range.text.length; anchor++) {
      if (/\S/.test(range.text[anchor - range.from])) seen++
    }
    view.dispatch({
      changes: { from: range.from, to: range.to, insert: range.text },
      selection: { anchor },
      scrollIntoView: true,
      userEvent: 'format'
    })
    return null
  } catch (e) {
    if (!(e instanceof RSyntaxError || e instanceof SqlSyntaxError)) return (e as Error).message
    const line = state.doc.lineAt(Math.min(e.offset, src.length))
    return `Can't format yet. Line ${line.number}: ${e.message}`
  }
}
