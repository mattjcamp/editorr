import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { DataSet, Page, TableQuery } from '../../shared/types'
import { CloseIcon, FilterIcon } from './icons'

const ROW = 28
const CHUNK = 200
const COL_CHUNK = 25
/** Browsers can't scroll further than about 33 million pixels. */
const MAX_HEIGHT = 15_000_000
const NUMERIC = new Set(['int', 'dbl', 'cpl'])
const plural = (n: number, word: string): string => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`

interface Props {
  data: DataSet
  active: boolean
  /** Called with the rows on show, and again when sorting or filtering changes them. */
  onQuery: (query: TableQuery) => void
}

export function DataPane({ data, active, onQuery }: Props): React.JSX.Element {
  const scroller = useRef<HTMLDivElement>(null)
  const [scroll, setScroll] = useState({ top: 0, left: 0, width: 0, height: 0 })
  const [sort, setSort] = useState({ col: 0, desc: false })
  const [showFilters, setShowFilters] = useState(false)
  const [typed, setTyped] = useState<Record<number, string>>({})
  const [filters, setFilters] = useState<Record<number, string>>({})
  const [total, setTotal] = useState(data.rows)
  const [error, setError] = useState<string | null>(null)
  const [, redraw] = useState(0)
  const pages = useRef(new Map<string, Page | 'loading'>())
  const generation = useRef(0)

  // --- Column widths: fit the names and the first rows, then follow the mouse ---
  const [widths, setWidths] = useState<number[]>(() =>
    data.columns.map((c) => Math.round(Math.min(360, Math.max(84, Math.max(c.name.length * 8 + 34, c.chars * 8.6 + 28)))))
  )
  const numberWidth = Math.max(44, String(data.rows).length * 8 + 24)
  const lefts = useMemo(() => {
    const out = [numberWidth]
    for (const w of widths) out.push(out[out.length - 1] + w)
    return out
  }, [widths, numberWidth])
  const fullWidth = lefts[lefts.length - 1]

  // --- What is on screen ---
  const head = showFilters ? 84 : 48
  const viewHeight = Math.max(0, scroll.height - head)
  const natural = total * ROW
  const height = Math.min(natural, MAX_HEIGHT)
  const visible = Math.ceil(viewHeight / ROW) + 1
  const exact = natural <= MAX_HEIGHT
  const first = exact
    ? Math.floor(scroll.top / ROW)
    : Math.round((scroll.top / Math.max(1, height - viewHeight)) * Math.max(0, total - visible + 1))
  const last = Math.min(total, first + visible)
  const rowTop = (i: number): number => (exact ? i * ROW : scroll.top + (i - first) * ROW)
  let colFirst = 0
  while (colFirst < widths.length - 1 && lefts[colFirst + 1] < scroll.left + numberWidth) colFirst++
  let colLast = colFirst
  while (colLast < widths.length && lefts[colLast] < scroll.left + scroll.width) colLast++

  const key = (r: number, c: number): string => `${r}:${c}`

  const reset = useCallback(() => {
    generation.current++
    pages.current.clear()
    scroller.current?.scrollTo({ top: 0 })
  }, [])

  useEffect(() => {
    onQuery({ id: data.id, sort: sort.col, desc: sort.desc, filters: typed })
  })

  // Typing in a filter waits a moment, so R isn't asked on every key.
  useEffect(() => {
    if (typed === filters) return
    const timer = setTimeout(() => {
      reset()
      setFilters(typed)
    }, 250)
    return () => clearTimeout(timer)
  }, [typed, filters, reset])

  useEffect(() => {
    if (!active || !scroll.height) return
    const born = generation.current
    const lastRow = Math.max(last - 1, first)
    for (let r = Math.floor(first / CHUNK); r <= Math.floor(lastRow / CHUNK); r++) {
      for (let c = Math.floor(colFirst / COL_CHUNK); c <= Math.floor(Math.max(colLast - 1, colFirst) / COL_CHUNK); c++) {
        const k = key(r, c)
        if (pages.current.has(k)) continue
        pages.current.set(k, 'loading')
        window.api
          .page({
            id: data.id, sort: sort.col, desc: sort.desc, filters,
            from: r * CHUNK + 1, to: (r + 1) * CHUNK, colFrom: c * COL_CHUNK + 1, colTo: (c + 1) * COL_CHUNK
          })
          .then(
            (page) => {
              if (born !== generation.current) return
              pages.current.set(k, page)
              setTotal(page.total)
              setError(null)
              redraw((n) => n + 1)
            },
            () => {
              if (born !== generation.current) return
              pages.current.delete(k)
              setError('R was restarted, so this table is out of date. Run View() again to see it.')
            }
          )
      }
    }
  }, [active, data.id, sort, filters, first, last, colFirst, colLast, scroll.height])

  useLayoutEffect(() => {
    const el = scroller.current!
    const measure = (): void =>
      setScroll({ top: el.scrollTop, left: el.scrollLeft, width: el.clientWidth, height: el.clientHeight })
    measure()
    el.addEventListener('scroll', measure, { passive: true })
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => {
      el.removeEventListener('scroll', measure)
      observer.disconnect()
    }
  }, [])

  const cell = (r: number, c: number): string | null | undefined => {
    const page = pages.current.get(key(Math.floor(r / CHUNK), Math.floor(c / COL_CHUNK)))
    return !page || page === 'loading' ? undefined : page.cells[c % COL_CHUNK]?.[r % CHUNK]
  }
  const rowNumber = (r: number): number | undefined => {
    const page = pages.current.get(key(Math.floor(r / CHUNK), Math.floor(colFirst / COL_CHUNK)))
    return !page || page === 'loading' ? undefined : page.rows[r % CHUNK]
  }

  const sortBy = (col: number): void => {
    reset()
    setSort((s) => (s.col !== col ? { col, desc: false } : s.desc ? { col: 0, desc: false } : { col, desc: true }))
  }

  const startResize = (e: React.PointerEvent, col: number): void => {
    e.preventDefault()
    e.stopPropagation()
    const handle = e.currentTarget
    handle.setPointerCapture(e.pointerId)
    const from = e.clientX
    const was = widths[col]
    const move = (m: PointerEvent): void =>
      setWidths((w) => w.map((x, i) => (i === col ? Math.max(48, was + m.clientX - from) : x)))
    handle.addEventListener('pointermove', move as EventListener)
    handle.addEventListener('lostpointercapture', () => handle.removeEventListener('pointermove', move as EventListener), {
      once: true
    })
  }

  const filtering = Object.values(filters).some((f) => f.trim())
  const cols = Array.from({ length: colLast - colFirst }, (_, i) => colFirst + i)
  const rows = Array.from({ length: Math.max(0, last - first) }, (_, i) => first + i)

  return (
    <div className="pane data" hidden={!active}>
      <header className="bar data-bar">
        <span className="muted">
          {filtering ? `${total.toLocaleString()} of ${plural(data.rows, 'row')}` : plural(data.rows, 'row')}
          {' · '}
          {plural(data.columns.length, 'column')}
        </span>
        <span className="spacer" />
        {filtering && (
          <button className="text" onClick={() => setTyped({})}>
            <CloseIcon /> Clear filters
          </button>
        )}
        <button className="text" aria-pressed={showFilters} onClick={() => setShowFilters((s) => !s)}>
          <FilterIcon /> Filter
        </button>
      </header>
      {error && <div className="notice" role="alert">{error}</div>}
      <div className="grid" ref={scroller} tabIndex={0}>
        <div className="grid-size" style={{ width: fullWidth, height: height + head }}>
          <div className="grid-head" style={{ height: head }}>
            <div className="corner" style={{ width: numberWidth }} />
            {cols.map((c) => {
              const col = data.columns[c]
              const sorted = sort.col === c + 1
              return (
                <div key={c} className="column" style={{ left: lefts[c], width: widths[c] }}>
                  <button
                    className={NUMERIC.has(col.type) ? 'number' : ''}
                    title={col.label ? `${col.name}\n${col.label}` : col.name}
                    aria-label={`Sort by ${col.name}`}
                    onClick={() => sortBy(c + 1)}
                  >
                    <span className="column-name">{col.name}</span>
                    <span className="column-type">
                      {col.type}
                      {sorted && <b>{sort.desc ? ' ↓' : ' ↑'}</b>}
                    </span>
                  </button>
                  {showFilters && (
                    <input
                      aria-label={`Filter ${col.name}`}
                      placeholder={NUMERIC.has(col.type) ? '> 10' : col.type === 'date' ? '> 2026-01-31' : 'contains'}
                      spellCheck={false}
                      value={typed[c + 1] ?? ''}
                      onChange={(e) => setTyped((f) => ({ ...f, [c + 1]: e.target.value }))}
                    />
                  )}
                  <span className="resize" onPointerDown={(e) => startResize(e, c)} />
                </div>
              )
            })}
          </div>
          {rows.map((r) => (
            <div key={r} className="grid-row" style={{ top: rowTop(r) + head }}>
              <div className="row-number" style={{ width: numberWidth }}>{rowNumber(r)}</div>
              {cols.map((c) => {
                const v = cell(r, c)
                return (
                  <div
                    key={c}
                    className={`cell${NUMERIC.has(data.columns[c].type) ? ' number' : ''}${v === null ? ' na' : ''}`}
                    style={{ left: lefts[c], width: widths[c] }}
                    title={v && v.length * 7.4 > widths[c] - 20 ? v : undefined}
                  >
                    {v === null ? 'NA' : v}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
        {total === 0 && <p className="empty">{filtering ? 'No rows match these filters.' : 'This dataset has no rows.'}</p>}
      </div>
    </div>
  )
}
