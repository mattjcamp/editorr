import {
  closeCompletion, completionStatus, currentCompletions, selectedCompletionIndex,
  type Completion, type CompletionContext, type CompletionResult, type CompletionSection
} from '@codemirror/autocomplete'
import { insertNewlineAndIndent } from '@codemirror/commands'
import type { EditorView } from '@codemirror/view'
import { contextAt } from '../../r/context'
import type { CompletionGroup, Help, HelpQuery } from '../../shared/types'
import { helpCard } from './helpCard'

const SYNTACTIC = /^(?:[\p{L}]|\.(?!\d))[\p{L}\p{N}._]*$/u

/** How well a name that contains `word` fits it. Lower is better. */
export function fit(name: string, word: string): number {
  if (name === word) return 0
  if (name.startsWith(word)) return 1
  const at = name.toLowerCase().indexOf(word.toLowerCase())
  if (at < 0) return Infinity
  if (at === 0) return 2
  return /[\p{L}\p{N}]/u.test(name[at - 1]) ? 4 : 3
}

const title = ({ kind, name }: CompletionGroup): string =>
  kind === 'arguments' ? `Arguments of ${name}()` : kind === 'columns' ? 'Columns' : kind === 'objects' ? 'Environment' : name

function toOptions(group: CompletionGroup, rank: number): Completion[] {
  const { kind } = group
  const section: CompletionSection = { name: title(group), rank }
  return group.items.map((label, i) => {
    const name = (kind === 'columns' || kind === 'objects') && !SYNTACTIC.test(label) ? `\`${label}\`` : label
    return {
      label,
      type: kind,
      apply: kind === 'arguments' ? `${name} = ` : name,
      detail: group.from[i],
      section,
      info: kind !== 'other' ? () => preview({ kind, name: label, of: group.from[i] ?? group.name }) : undefined
    }
  })
}

async function preview(query: HelpQuery): Promise<Node | null> {
  const help: Help | null = await window.api.help(query).catch(() => null)
  return help && helpCard(query, help)
}

/** The options that contain `word`, with the best fit first in each group. */
export function narrow(groups: Completion[][], word: string): Completion[] {
  return groups.flatMap((options) =>
    options
      .map((option) => ({ option, fit: fit(option.label, word) }))
      .filter((o) => o.fit < Infinity)
      .sort((a, b) => a.fit - b.fit)
      .map((o) => o.option)
  )
}

/** After a name typed in full, Enter starts a new line. It shouldn't swap the name for the first suggestion. */
export function keepTypedName(view: EditorView): boolean {
  const { state } = view
  if (completionStatus(state) !== 'active' || selectedCompletionIndex(state) !== 0) return false
  const options = currentCompletions(state)
  const { head } = state.selection.main
  const word = /[\p{L}\p{N}._]*$/u.exec(state.sliceDoc(state.doc.lineAt(head).from, head))![0]
  const typed = options.filter((o) => o.label === word)
  if (!typed.length) return false
  // "rm" is a function, but where an argument goes it is more likely short for na.rm.
  // An argument typed in full still needs its " = ".
  const ownName = typed.some((o) => o.type === 'columns' || o.type === 'objects')
  if (options[0].type === 'arguments' && (options[0].label === word || !ownName)) return false
  closeCompletion(view)
  return insertNewlineAndIndent(view)
}

function result(groups: Completion[][], first: string, word: string, from: number): CompletionResult | null {
  const options = narrow(groups, word)
  if (!options.length) return null
  return {
    from,
    options,
    filter: false, // The order is our own.
    getMatch: ({ label }) => {
      const at = word ? label.toLowerCase().indexOf(word.toLowerCase()) : -1
      return at < 0 ? [] : [at, at + word.length]
    },
    update: (_result, start, end, cx) => {
      const now = cx.state.sliceDoc(start, end)
      // R only answered for names with `first` in them.
      if (!first || !now.startsWith(first) || !/^[\p{L}\p{N}._]*$/u.test(now)) return null
      return result(groups, first, now, start)
    }
  }
}

export async function complete(cx: CompletionContext): Promise<CompletionResult | null> {
  const line = cx.state.doc.lineAt(cx.pos)
  const before = line.text.slice(0, cx.pos - line.from)
  const word = /[\p{L}\p{N}._]*$/u.exec(before)![0]
  const from = cx.pos - word.length
  const afterMember = /(?:\$|@|::)$/.test(before.slice(0, before.length - word.length))
  if (!cx.explicit && !afterMember && (word.length < 2 || /^\d/.test(word))) return null
  if (/^[^"']*#/.test(before)) return null
  const { quoted, call, refs } = contextAt(cx.state.doc.toString(), from, cx.pos)
  const found = await window.api.complete({ line: before, word, quoted, call, refs }).catch(() => null)
  if (!found || cx.aborted) return null
  return result(found.groups.map(toOptions), word, word, from)
}
