import { bracketMatching, indentService, indentUnit, LanguageSupport, StreamLanguage, syntaxHighlighting } from '@codemirror/language'
import type { Extension } from '@codemirror/state'
import { github } from './rLanguage'

// Words that nearly always mean the keyword. Words that are just as often the
// name of a column, such as "first" or "range", are left uncoloured.
const KEYWORDS = new RegExp(
  `^(?:${`select from where group by having order union except intersect all distinct top limit offset fetch as on using and or
  not in is like ilike between exists any some case when then else end join inner left right full outer cross natural apply lateral
  over partition rows unbounded preceding following with recursive insert into values update set delete returning merge matched
  create alter drop truncate add column table view index database schema procedure proc function trigger temp temporary replace if
  primary foreign key references unique check constraint default collate asc desc nulls qualify begin commit rollback transaction
  declare exec execute return returns while go use print grant revoke to explain`
    .split(/\s+/)
    .join('|')})$`,
  'i'
)
const CONSTANTS = /^(?:null|true|false|current_date|current_time|current_timestamp)$/i

interface State {
  /** What ends the text or comment we are inside, if any. */
  until: string | null
  comment: boolean
}

export const sqlLanguage = StreamLanguage.define<State>({
  name: 'sql',
  startState: () => ({ until: null, comment: false }),
  copyState: (s) => ({ ...s }),
  token(stream, state) {
    if (state.until) {
      if (stream.skipTo(state.until)) {
        stream.match(state.until)
        state.until = null
      } else stream.skipToEnd()
      return state.comment ? 'comment' : 'string'
    }
    if (stream.eatSpace()) return null
    if (stream.match(/^--.*/)) return 'comment'
    if (stream.match('/*')) {
      state.until = '*/'
      state.comment = true
      return 'comment'
    }
    const text = stream.match(/^(?:[eEnNbBxX]?(')|(\$\w*\$))/) as RegExpMatchArray | null
    if (text) {
      state.until = text[1] ?? text[2]
      state.comment = false
      return 'string'
    }
    if (stream.match(/^(?:"[^"]*"|`[^`]*`|\[[^\]\n]*\])/)) return 'variableName'
    // Values filled in from elsewhere: @x, :x, $1, {x}
    if (stream.match(/^(?:@@?[\p{L}\p{N}_]+|:[\p{L}_][\p{L}\p{N}_]*|\$\d+|\{[^}\n]*\}+)/u)) return 'propertyName'
    if (stream.match(/^::/)) return 'operator'
    if (stream.match(/^(?:0[xX][\da-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/)) return 'number'
    const start = stream.pos
    const word = stream.match(/^[\p{L}_#][\p{L}\p{N}_$#]*/u) as RegExpMatchArray | null
    if (word) {
      const isPart = stream.string[start - 1] === '.' || stream.peek() === '.'
      const isCall = !!stream.match(/^\s*\(/, false)
      if (!isPart && CONSTANTS.test(word[0])) return 'atom'
      if (!isPart && KEYWORDS.test(word[0]) && !(isCall && /^(?:left|right|replace|if)$/i.test(word[0]))) return 'keyword'
      return isCall ? 'variableName.function' : 'variableName'
    }
    if (stream.match(/^[-+*/<>=~!@#%^&|?:]/)) return 'operator'
    stream.next()
    return 'punctuation'
  },
  languageData: {
    commentTokens: { line: '--', block: { open: '/*', close: '*/' } },
    closeBrackets: { brackets: ['(', '[', "'", '"'] },
    wordChars: '_'
  }
})

/** A new line keeps the indent of the last one, one step further after an open bracket. */
export function sqlIndent(before: string): number {
  const last = before.slice(before.lastIndexOf('\n') + 1)
  const depth = /^[ \t]*/.exec(last)![0].replace(/\t/g, '  ').length
  return /\(\s*$/.test(last) ? depth + 2 : depth
}

export function sqlSupport(): Extension {
  return [
    new LanguageSupport(sqlLanguage),
    syntaxHighlighting(github),
    bracketMatching(),
    indentUnit.of('  '),
    indentService.of((cx, pos) => {
      const line = cx.state.doc.lineAt(pos)
      // Asked about the line at `pos`: look at the one above, or at the part before a new break.
      const before = cx.simulatedBreak === pos || line.number === 1 ? cx.state.sliceDoc(line.from, pos) : cx.state.doc.line(line.number - 1).text
      const closes = /^\s*\)/.test(cx.textAfterPos(pos))
      return Math.max(0, sqlIndent(before) - (closes ? 2 : 0))
    })
  ]
}
