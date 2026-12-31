import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { EditorSelection, EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { indentItem, resolvePath } from '../src/renderer/src/markdown'
import { look } from '../src/renderer/src/markdownLook'

const open = (doc: string): EditorState => EditorState.create({ doc, extensions: markdown({ base: markdownLanguage }) })

/** What you would read on screen, with the cursor on line `cursor` (0 is nowhere). */
function shown(doc: string, cursor = 0): string {
  const state = open(doc)
  const raw = cursor ? state.doc.line(cursor).from : -1
  const { marks } = look(state, 0, doc.length, (line) => line === raw, (text) => text.length * 8)
  let out = ''
  let pos = 0
  for (const at = marks.iter(); at.value; at.next()) {
    const { from, to } = at
    const { spec } = at.value
    if (to === from || spec.class) continue
    expect(from, 'hidden parts must not overlap').toBeGreaterThanOrEqual(pos)
    const { text = '', checked = null } = spec.widget ?? {}
    out += doc.slice(pos, from) + (checked === null ? text && `${text} ` : checked ? '☑ ' : '☐ ')
    pos = to
  }
  return out + doc.slice(pos)
}

describe('Markdown', () => {
  it.each([
    ['# Title #', 'Title'],
    ['Title\n===', 'Title\n'],
    ['**a** *b* ~~c~~ `d` \\*e', 'a b c d *e'],
    ['[a **b**](https://x.y "t")', 'a b'],
    ['[a][b] [c]\n\n[b]: https://x.y', 'a [c]\n\n[b]: https://x.y'],
    ['<https://x.y>', 'https://x.y'],
    ['- a\n  - b\n    more\n10. c', '• a\n• b\nmore\n10. c'],
    ['- [ ] a\n- [x] b', '☐ a\n☑ b'],
    ['> a\n> - b\n>   c', 'a\n• b\nc'],
    ['- > a', '• a'],
    ['```r\nx <- "**a**"\n```', 'r\nx <- "**a**"\n'],
    ['| a | b |\n|---|---|\n| **c** | |', 'ab\n\nc']
  ])('shows %j as finished text', (doc, text) => expect(shown(doc)).toBe(text))

  it('leaves the line with the cursor alone, and only that line', () => {
    const doc = '# A\n- [x] **b**\n  **c\n  d**\n> e\n\n| f |\n|---|\n| *g* |'
    const lines = doc.split('\n')
    const finished = shown(doc).split('\n')
    lines.forEach((line, i) => {
      const now = shown(doc, i + 1).split('\n')
      expect(now).toEqual(finished.map((f, n) => (n === i ? line : f)))
    })
  })

  it('does not take the start of a list for a heading', () => expect(shown('text\n-')).toBe('text\n-'))

  it('leaves the settings of an R Markdown file alone', () => {
    const settings = '---\ntitle: "*Sales*"\n---\n'
    expect(shown(`${settings}# A`)).toBe(`${settings}A`)
    expect(shown('---\n# A')).toBe('\nA')
  })

  it('finds files next to this one', () => {
    expect(resolvePath('/p/docs/a.md', '../plots/my%20plot.png?raw=1')).toBe('/p/plots/my plot.png')
    expect(resolvePath('/p/a.md', 'https://x.y/z.png')).toBeNull()
    expect(resolvePath('/p/a.md', '#part')).toBeNull()
    expect(resolvePath(null, 'a.png')).toBeNull()
  })

  it('moves list items in and out', () => {
    const tab = (doc: string, less = false): string | null => {
      const state = open(doc).update({ selection: EditorSelection.cursor(doc.length) }).state
      const changes = indentItem(state, less)
      return changes && state.update({ changes }).state.doc.toString()
    }
    expect(tab('- a\n- b')).toBe('- a\n  - b')
    expect(tab('1. a\n2. b')).toBe('1. a\n   2. b')
    expect(tab('- a\n  - b', true)).toBe('- a\n- b')
    expect(tab('text')).toBeNull()
  })
})
