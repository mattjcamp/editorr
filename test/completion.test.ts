import { expect, test } from 'vitest'
import { contextAt } from '../src/r/context'
import { fit, narrow } from '../src/renderer/src/completion'
import { placeCard, signature } from '../src/renderer/src/helpCard'

/** "|" marks the cursor, after the word being typed. */
const at = (code: string) => {
  const to = code.indexOf('|')
  const word = /[\w.]*$/.exec(code.slice(0, to))![0]
  return contextAt(code.replace('|', ''), to - word.length, to)
}

test('what the code refers to, nearest first', () => {
  expect(at('library(simpler)\nlibrary("dplyr")\nstarwars %>% filter(x)\nreadr::read_csv("a")\nda|\nlater()').refs)
    .toEqual(['readr::', 'filter', 'starwars', 'dplyr::', 'simpler::', 'later'])
})

test('not from comments, text, columns or the word being typed', () => {
  expect(at('# peek()\n"grab()"\nx$show()\nupload|()').refs).toEqual([])
})

test('which function an argument is for', () => {
  expect(at('peek(tab|').call).toBe('peek')
  expect(at('x %>%\n  dplyr::count(\n    a\n    , so|\n  )').call).toBe('dplyr::count')
  expect(at('peek(c(1, 2), da|').call).toBe('peek')
  expect(at('peek(table_name = da|').call).toBe(null)
  expect(at('summarise(n = sum(a) + da|').call).toBe(null)
  expect(at('f(function(x) { da|').call).toBe(null)
  expect(at('(da|').call).toBe(null)
  expect(at('peek(tab|)').call).toBe('peek')
})

test('inside quotes', () => {
  expect(at('read_csv("da|').quoted).toBe(true)
  expect(at('read_csv("da|")').quoted).toBe(true)
  expect(at('x %in da|').quoted).toBe(false)
  expect(at('f("a", da|').quoted).toBe(false)
})

test('the text can be anywhere in the name, and starts come first', () => {
  const names = ['metadata', 'this_is_a_dataset', 'Data', 'other', 'data_schools', 'data']
  const order = (word: string) => names.filter((n) => fit(n, word) < Infinity).sort((a, b) => fit(a, word) - fit(b, word))
  expect(order('data')).toEqual(['data', 'data_schools', 'Data', 'this_is_a_dataset', 'metadata'])
})

test('groups keep their order', () => {
  const groups = [['my_filter', 'filter_all', 'other'], ['filter']].map((labels) => labels.map((label) => ({ label })))
  expect(narrow(groups, 'filter').map((o) => o.label)).toEqual(['filter_all', 'my_filter', 'filter'])
})

test('long calls are laid out like formatted code', () => {
  const p = (name: string, value: string | null = null) => ({ name, value, text: '' })
  expect(signature('sum', [p('...'), p('na.rm', 'FALSE')])).toBe('sum(..., na.rm = FALSE)')
  expect(signature('peek', [p('table_name'), p('database', 'default_database'), p('filter', 'NULL')]))
    .toBe('peek(\n  table_name\n  , database = default_database\n  , filter = NULL\n)')
})

test('the help stays in the window, off the line being typed', () => {
  const box = (left: number, top: number, width: number, height: number) => ({ left, top, right: left + width, bottom: top + height })
  const card = box(0, 0, 380, 300)
  const space = box(0, 0, 1200, 800)
  const at = (list: ReturnType<typeof box>, room = space) =>
    placeCard(list, { ...list, top: list.top - 20, bottom: list.top }, card, room).style
  expect(at(box(300, 100, 250, 240))).toBe('left: calc(100% + 4px); top: 0px; width: 380px; max-height: 300px')
  expect(at(box(800, 100, 250, 240))).toBe('right: calc(100% + 4px); top: 0px; width: 380px; max-height: 300px')
  expect(at(box(300, 560, 250, 240))).toMatch(/top: -60px/)
  expect(at(box(200, 100, 250, 240), box(0, 0, 600, 800))).toMatch(/^left: 0px; top: 244px/)
  expect(at(box(200, 500, 250, 240), box(0, 0, 600, 800))).toMatch(/^left: 0px; bottom: 264px/)
})
