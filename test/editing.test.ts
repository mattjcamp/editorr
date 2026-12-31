import { describe, expect, it, vi } from 'vitest'
import { statementAt } from '../src/r/statements'
import { indentAfter } from '../src/renderer/src/rLanguage'

vi.mock('node-pty', () => ({ spawn: vi.fn() }))
const { lastLine } = await import('../src/main/rSession')

const src = `x <- 1

# a note
d <-
  x %>%
  add(1)
f <- function(a) {
  b <- a +
    1
  b
}
broken <- (
y <- 2
z <- 3; w <- 4 # both`

function runLine(n: number): [string, string] | null {
  const lines = src.split('\n')
  const from = lines.slice(0, n - 1).join('\n').length + (n > 1 ? 1 : 0)
  const found = statementAt(src, from, from + lines[n - 1].length)
  return found && [src.slice(found.run.from, found.run.to), src.slice(found.next).split('\n')[0]]
}

describe('statementAt', () => {
  it('runs a line and moves to the next statement', () => expect(runLine(1)).toEqual(['x <- 1', 'd <-']))
  it('skips blank lines and comments', () => expect(runLine(3)![0]).toMatch(/^d <-/))
  it('runs a whole pipeline from any line of it', () => expect(runLine(5)![0]).toBe('d <-\n  x %>%\n  add(1)'))
  it('runs a whole function from its first or last line', () => {
    expect(runLine(7)![0]).toMatch(/^f <- [^]*}$/)
    expect(runLine(11)![0]).toMatch(/^f <- [^]*}$/)
  })
  it('runs one statement inside a function', () => expect(runLine(9)).toEqual(['b <- a +\n    1', 'b']))
  it('sends a line that makes no sense as it is', () => expect(runLine(12)![0]).toBe('broken <- ('))
  it('still finds statements after broken code', () => expect(runLine(13)![0]).toBe('y <- 2'))
  it('runs everything on a line with several statements', () => expect(runLine(14)![0]).toBe('z <- 3; w <- 4'))
})

describe('indentAfter', () => {
  const cases: [string, string, number][] = [
    ['sales %>%', '', 2],
    ['sales %>%\n  filter(x) %>%', '', 2],
    ['d <-', '', 2],
    ['d <-\n  sales %>%', '', 2],
    ['sales %>%\n  mutate(\n    a = 1\n  ) %>%', '', 2],
    ['sales %>%\n  filter(x)', '', 0],
    ['f <- function(', '', 4],
    ['f <- function(x) {', '', 2],
    ['f <- function(x) {', '}', 0],
    ['f <- function(x) {\n  x %>%', '', 4],
    ['summarise(\n  a = 1', '', 2],
    ['summarise(\n  a = 1\n', ')', 0],
    ['x <- "text', '', 0]
  ]
  it.each(cases)('%j then %j', (before, after, want) => expect(indentAfter(before, after)).toBe(want))
})

describe('lastLine', () => {
  it('finds the prompt under colours and terminal codes', () => {
    expect(lastLine('ok\r\n\x1b[?2004h\x1b[31m> \x1b[0m')).toBe('> ')
    expect(lastLine('done\r\n\x1b]0;title\x07+ ')).toBe('+ ')
    expect(lastLine('> x <- 1')).toBe('> x <- 1')
  })
})
