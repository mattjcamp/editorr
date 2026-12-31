import { describe, expect, it } from 'vitest'
import { formatR, formatRange } from '../src/r/format'

const cases: [name: string, input: string, output: string][] = [
  [
    'the sample Matt confirmed',
    'sales %>% filter(year == 2026) %>% group_by(region) %>% summarise(total = sum(amount), orders = n())',
    `sales %>%
  filter(year == 2026) %>%
  group_by(region) %>%
  summarise(
    total = sum(amount)
    , orders = n()
  )`
  ],
  [
    'an assigned pipeline starts on its own line, as in simpler',
    'd <- sql %>% str_trim() %>% dbr::pull_data(cn)',
    `d <-
  sql %>%
  str_trim() %>%
  dbr::pull_data(cn)`
  ],
  ['a single step may stay on one line', 'sql<-sql %>% str_replace_all("DB",database)', 'sql <- sql %>% str_replace_all("DB", database)'],
  [
    'plot layers count as steps',
    'sales |> filter(x > 1) |> ggplot(aes(x, y)) + geom_col() + theme_minimal()',
    `sales |>
  filter(x > 1) |>
  ggplot(aes(x, y)) +
  geom_col() +
  theme_minimal()`
  ],
  [
    'trailing commas become leading ones',
    'show <- function(\n  table_name,\n  filter = NULL) {\n  1 }',
    `show <- function(
    table_name
    , filter = NULL
) {
  1
}`
  ],
  [
    'comments stay with the argument they describe',
    'f(a, # first\n  # about b\n  b)',
    `f(
  a # first
  # about b
  , b
)`
  ],
  [
    'long calls are split',
    'filter <- ifelse(str_starts(filter, "WHERE"), str_remove(filter, "WHERE"), other_filter_value)',
    `filter <- ifelse(
  str_starts(filter, "WHERE")
  , str_remove(filter, "WHERE")
  , other_filter_value
)`
  ],
  ['functions hug the call they belong to', 'map(xs, function(x) { x+1 })', 'map(xs, function(x) {\n  x + 1\n})'],
  ['if and else', 'if(a){b}else{c}', 'if (a) {\n  b\n} else {\n  c\n}'],
  ['an else at the top level never moves to a new line', 'if (a) b else c', 'if (a) b else c'],
  ['text over several lines is left alone', 'q <- "SELECT *\n      FROM t"   %>% query(cn)', 'q <- "SELECT *\n      FROM t" %>% query(cn)'],
  ['subscripts', 'x[ ,1];y[[ z[1] ]]', 'x[, 1]\ny[[z[1]]]'],
  ['curly curly', 'group_by({{var}})', 'group_by({{ var }})'],
  ['a tribble keeps its rows', 'tribble(\n~a, ~b,\n1,2,\n3,4)', 'tribble(\n  ~a, ~b\n  , 1, 2\n  , 3, 4\n)'],
  ['minus, powers and ranges', '-1:n^2 - a%in%b', '-1:n^2 - a %in% b'],
  ['raw strings', 'x<-r"(a "b" # c)"', 'x <- r"(a "b" # c)"']
]

describe('formatR', () => {
  it.each(cases)('%s', (_name, input, output) => {
    expect(formatR(input)).toBe(output + '\n')
    expect(formatR(output)).toBe(output + '\n')
  })

  it('says where the code is broken', () => {
    expect(() => formatR('x <- (1 +')).toThrow('the end of the code')
    expect(() => formatR('x <- "oops')).toThrow('never closed')
  })
})

describe('formatRange', () => {
  it('only touches the selected statement', () => {
    const src = 'a<-1\nb<-2 # two\nc<-3'
    const r = formatRange(src, 6, 7)!
    expect(src.slice(0, r.from) + r.text + src.slice(r.to)).toBe('a<-1\nb <- 2 # two\nc<-3')
  })
})
