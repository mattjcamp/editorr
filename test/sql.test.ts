import { describe, expect, it } from 'vitest'
import { formatSql, formatSqlRange, SqlSyntaxError } from '../src/sql/format'

const cases: [name: string, input: string, output: string][] = [
  [
    'each step, column and condition gets a line, with leading commas',
    `select s.region, count(*) as n, sum(amount) total from sales s left join regions r on r.id=s.region_id and r.year = s.year
     inner join x on x.id = s.id where s.year between 2020 and 2026 and (a = 1 or b=-2) group by s.region, r.name having count(*)>1 order by n desc limit 10 offset 5;`,
    `SELECT
  s.region
  , count(*) AS n
  , sum(amount) total
FROM sales s
LEFT JOIN regions r
  ON r.id = s.region_id
  AND r.year = s.year
INNER JOIN x ON x.id = s.id
WHERE s.year BETWEEN 2020 AND 2026
  AND (a = 1 OR b = -2)
GROUP BY s.region, r.name
HAVING count(*) > 1
ORDER BY n DESC
LIMIT 10 OFFSET 5;`
  ],
  ['a plain look at a table stays on one line', 'select top 100 * from DB.dbo.[My Table]', 'SELECT TOP 100 * FROM DB.dbo.[My Table]'],
  [
    'common table expressions and subqueries',
    'with a as (select id, x from t where x > 1), b as (select * from a) select id from b where id in (select id from c where d = 1) and e = 2',
    `WITH a AS (
  SELECT
    id
    , x
  FROM t
  WHERE x > 1
)
, b AS (SELECT * FROM a)
SELECT id
FROM b
WHERE id IN (
    SELECT id
    FROM c
    WHERE d = 1
  )
  AND e = 2`
  ],
  [
    'CASE and window functions',
    "select case when a>1 then 'x' when a>0 then 'y' else 'z' end as size, case when b then 1 else 0 end, row_number() over (partition by a order by b desc) from t",
    `SELECT
  CASE
    WHEN a > 1 THEN 'x'
    WHEN a > 0 THEN 'y'
    ELSE 'z'
  END AS size
  , CASE WHEN b THEN 1 ELSE 0 END
  , row_number() OVER (PARTITION BY a ORDER BY b DESC)
FROM t`
  ],
  [
    'AND and OR together show what belongs together',
    'select 1 from t where a = 1 and b = 2 or c = 3',
    `SELECT 1
FROM t
WHERE a = 1 AND b = 2
  OR c = 3`
  ],
  [
    'a long list of values goes in rows',
    `select * from t where code in (${Array.from({ length: 12 }, (_, i) => `'CODE-${100 + i}'`).join(',')})`,
    `SELECT *
FROM t
WHERE code IN (
  'CODE-100', 'CODE-101', 'CODE-102', 'CODE-103', 'CODE-104'
  , 'CODE-105', 'CODE-106', 'CODE-107', 'CODE-108', 'CODE-109'
  , 'CODE-110', 'CODE-111'
)`
  ],
  [
    'comments stay with what they describe',
    `-- top
select a, -- first
  b
  -- , c
from t
-- this year
where
  -- really
  x = 1 and
  -- also
  y = 2 -- end
`,
    `-- top
SELECT
  a -- first
  , b
  -- , c
FROM t
-- this year
WHERE
  -- really
  x = 1
  -- also
  AND y = 2 -- end`
  ],
  [
    'statements without a ; between them',
    'declare @y int = 2026\nselect * from a where y=@y\nselect * from b\ngo\nupdate t set a=1,b=2 where id=3',
    `declare @y int = 2026
SELECT *
FROM a
WHERE y = @y
SELECT * FROM b
go
UPDATE t
SET
  a = 1
  , b = 2
WHERE id = 3`
  ],
  [
    'adding rows and making tables',
    "insert into t (a,b) values (1,'x'),(2,'y');\n\ncreate table s (id integer primary key, amount numeric(10,2) not null);",
    `INSERT INTO t (a, b)
VALUES
  (1, 'x')
  , (2, 'y');

CREATE TABLE s (
  id integer PRIMARY KEY
  , amount numeric(10, 2) NOT NULL
);`
  ],
  [
    'glue and templates count as names',
    "select {cols}, x::int from {schema}.sales_{year} where region = {region} and term = :term",
    `SELECT
  {cols}
  , x::int
FROM {schema}.sales_{year}
WHERE region = {region}
  AND term = :term`
  ]
]

describe('formatSql', () => {
  it.each(cases)('%s', (_name, input, output) => {
    expect(formatSql(input)).toBe(output + '\n')
    expect(formatSql(output)).toBe(output + '\n')
  })

  it('keeps procedures exactly as written', () => {
    const src = 'create procedure p as\nbegin\n   select 1;\n   if x select   2\nend\n'
    expect(formatSql(src)).toBe(src)
  })

  it('keeps words that only look like keywords', () => {
    expect(formatSql('select t.order, "from", left(a, 2), limit from t')).toBe(
      'SELECT\n  t.order\n  , "from"\n  , left(a, 2)\n  , limit\nFROM t\n'
    )
  })

  it('leaves text alone', () => {
    expect(formatSql("select 'it''s  and from', '--no', $$ a  and b $$")).toBe(
      "SELECT\n  'it''s  and from'\n  , '--no'\n  , $$ a  and b $$\n"
    )
  })

  it('never joins or splits operators', () => {
    expect(formatSql("select a - -1, b<->c, d->>'x', e #- f")).toBe("SELECT\n  a - -1\n  , b<->c\n  , d->>'x'\n  , e #- f\n")
  })

  it('says where something is missing', () => {
    const error = (src: string): unknown => {
      try {
        return formatSql(src)
      } catch (e) {
        return e
      }
    }
    expect(error('select (a from t')).toMatchObject({ offset: 7 })
    expect(error("select 'a from t")).toBeInstanceOf(SqlSyntaxError)
    expect(error('select case when a then b from t')).toMatchObject({ message: 'This CASE has no END' })
  })

  it('formats only the selected statement', () => {
    const src = 'select a from b where c=1;\nselect d from e where f=1; -- note\nselect 3'
    const found = formatSqlRange(src, 30, 32)!
    expect(src.slice(found.from, found.to)).toBe('select d from e where f=1; -- note')
    expect(found.text).toBe('SELECT d\nFROM e\nWHERE f = 1; -- note')
  })
})
