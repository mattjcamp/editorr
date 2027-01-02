import { describe, expect, it } from 'vitest'
import { sqlCall, sqlStatements, sqlStatementsAt } from '../src/sql/statements'

const src = `-- Regions
select *
from regions;

select 1; select 2
/* the rest */
select ';' as x
from sales -- no end

update sales set amount = 0
where id = 1;
`

function runLine(n: number, code = src): [string[], string] | null {
  const lines = code.split('\n')
  const from = lines.slice(0, n - 1).join('\n').length + (n > 1 ? 1 : 0)
  const found = sqlStatementsAt(code, from, from + lines[n - 1].length)
  return found && [found.run.map((r) => code.slice(r.from, r.to)), code.slice(found.next).split('\n')[0]]
}
const all = (code: string): string[] => sqlStatements(code).map((r) => code.slice(r.from, r.to))

describe('sqlStatementsAt', () => {
  it('runs the next statement from a comment, and moves on', () =>
    expect(runLine(1)).toEqual([['select *\nfrom regions;'], 'select 1; select 2']))
  it('runs a whole statement from any line of it', () => expect(runLine(3)![0]).toEqual(['select *\nfrom regions;']))
  it('runs everything on a line with several statements', () =>
    expect(runLine(5)).toEqual([['select 1;', 'select 2'], "select ';' as x"]))
  it('ends a statement without a semicolon where the next one starts', () =>
    expect(runLine(8)).toEqual([["select ';' as x\nfrom sales"], 'update sales set amount = 0']))
  it('runs nothing after the last statement', () => expect(runLine(12)).toBeNull())
})

describe('sqlStatements', () => {
  it('finds all of them', () => expect(all(src)).toHaveLength(5))
  it('leaves out GO and stray semicolons', () => expect(all('select 1\nGO\n;\nselect 2\nGO')).toEqual(['select 1', 'select 2']))
  it('keeps SQL Server variables with the statements that use them', () =>
    expect(all('declare @y int = 2026;\nselect @y;\nselect @y + 1\ngo\nselect 3')).toEqual([
      'declare @y int = 2026;\nselect @y;\nselect @y + 1', 'select 3'
    ]))
})

describe('sqlCall', () => {
  it('is R code that reads like the SQL', () => {
    expect(sqlCall('con', ['select 1'])).toBe('editorr_sql(con, r"(select 1)")')
    expect(sqlCall('con', ['select 1\nfrom a', 'select 2'])).toBe('editorr_sql(con, r"(\nselect 1\nfrom a\n)", r"(select 2)")')
  })
  it('survives SQL that looks like the end of the text', () =>
    expect(sqlCall('con', ['select count(")") as ")-"'])).toBe('editorr_sql(con, r"--(select count(")") as ")-")--")'))
  it('quotes names that need it', () => {
    expect(sqlCall('my con', ['x'])).toBe('editorr_sql(`my con`, r"(x)")')
    expect(sqlCall('.con_2', ['x'])).toBe('editorr_sql(.con_2, r"(x)")')
    expect(sqlCall('simpler::active_conn()', ['x'])).toBe('editorr_sql(simpler::active_conn(), r"(x)")')
  })
})
