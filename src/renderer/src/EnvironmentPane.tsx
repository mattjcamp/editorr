import { useEffect, useState } from 'react'
import type { Details, RObject } from '../../shared/types'
import { ConnectionMark } from './ConnectionMark'
import { signature } from './helpCard'
import { ChevronIcon } from './icons'

const GROUPS: { kind: RObject['kind']; heading: string }[] = [
  { kind: 'connection', heading: 'Data connections' },
  { kind: 'table', heading: 'Datasets' },
  { kind: 'value', heading: 'Values' },
  { kind: 'other', heading: 'Other' },
  { kind: 'function', heading: 'Functions' }
]

/** What unfolds under an object. R is asked again whenever `version` changes. */
function ObjectDetails({ name, version }: { name: string; version: unknown }): React.JSX.Element {
  const [details, setDetails] = useState<Details | null>(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    let old = false
    window.api.details(name).then(
      (d) => {
        if (old) return
        setDetails(d)
        setError(false)
      },
      () => !old && setError(true)
    )
    return () => {
      old = true
    }
  }, [name, version])

  if (error) return <p className="details muted">R can't show this right now.</p>
  if (!details) return <p className="details muted">Asking R…</p>
  const { rows, tables, params, text, more } = details
  return (
    <div className="details">
      {rows.length > 0 && (
        <table>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <th scope="row">{r.name}</th>
                {r.type && <td className="muted">{r.type}</td>}
                <td>{r.text}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {tables.length > 0 && (
        <>
          <h3>Tables</h3>
          <ul className="table-names">{tables.map((t, i) => <li key={i}>{t}</li>)}</ul>
        </>
      )}
      {params && <pre>{signature(name, params)}</pre>}
      {text && <pre>{text}</pre>}
      {more > 0 && <p className="muted">and {more.toLocaleString()} more</p>}
    </div>
  )
}

interface Props {
  objects: RObject[]
  connection: string | null
  /** Goes up each time SQL has run. */
  sqlRuns: number
  active: boolean
  onUse(name: string): void
}

/** Everything in R's memory, with more about each thing when you unfold it. */
export function EnvironmentPane({ objects, connection, sqlRuns, active, onUse }: Props): React.JSX.Element {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const toggle = (name: string): void =>
    setOpen((was) => {
      const now = new Set(was)
      if (!now.delete(name)) now.add(name)
      return now
    })
  return (
    <div className="pane environment-pane" hidden={!active}>
      {!objects.length && <p className="muted">Datasets, values and data connections you create in R appear here.</p>}
      {GROUPS.map(({ kind, heading }) => {
        const found = objects.filter((o) => o.kind === kind)
        if (!found.length) return null
        return (
          <section key={kind} aria-label={heading}>
            <h2>{heading}</h2>
            {kind === 'connection' && !connection && (
              <p className="muted">Click the circle next to the one your SQL should run on.</p>
            )}
            <ul>
              {found.map((o) => (
                <li key={o.name}>
                  <div className="entry">
                    <button className="unfold" aria-expanded={open.has(o.name)} onClick={() => toggle(o.name)}>
                      <span className="twist"><ChevronIcon /></span>
                      <span className="name">{o.name}</span>
                      <span className="muted">{o.detail}</span>
                    </button>
                    {kind === 'connection' && o.name === connection && <span className="current">Used for SQL</span>}
                    {kind === 'connection' && <ConnectionMark name={o.name} current={o.name === connection} onUse={onUse} />}
                    {kind === 'table' && (
                      <button className="text" aria-label={`View ${o.name}`} onClick={() => void window.api.viewObject(o.name)}>View</button>
                    )}
                  </div>
                  {/* Listing a database's tables would end a query that R code is still reading from,
                      so for connections that only happens when you unfold one or run SQL. */}
                  {active && open.has(o.name) && (
                    <ObjectDetails name={o.name} version={kind === 'connection' ? `${o.detail} ${sqlRuns}` : objects} />
                  )}
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
