import { useCallback, useEffect, useState } from 'react'
import type { FileEntry, Project, RObject } from '../../shared/types'
import { ChevronIcon, TableIcon } from './icons'

interface TreeProps {
  dir: string
  depth: number
  /** Changes when files on disk may have changed. */
  tick: number
  current: string | null
  onOpen(path: string): void
}

function Tree({ dir, depth, tick, current, onOpen }: TreeProps): React.JSX.Element {
  const [entries, setEntries] = useState<FileEntry[]>([])
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())

  const load = useCallback(() => {
    window.api.list(dir).then(setEntries, () => setEntries([]))
  }, [dir])
  useEffect(load, [load, tick])

  const toggle = (path: string): void =>
    setOpen((was) => {
      const now = new Set(was)
      if (!now.delete(path)) now.add(path)
      return now
    })

  return (
    <ul>
      {entries.map((e) => (
        <li key={e.path}>
          <button
            className="row"
            style={{ paddingLeft: 12 + depth * 14 }}
            aria-expanded={e.dir ? open.has(e.path) : undefined}
            aria-current={e.path === current || undefined}
            onClick={() => (e.dir ? toggle(e.path) : onOpen(e.path))}
          >
            <span className="twist">{e.dir && <ChevronIcon />}</span>
            <span className="name">{e.name}</span>
          </button>
          {e.dir && open.has(e.path) && (
            <Tree dir={e.path} depth={depth + 1} tick={tick} current={current} onOpen={onOpen} />
          )}
        </li>
      ))}
    </ul>
  )
}

interface Props {
  project: Project
  tick: number
  current: string | null
  objects: RObject[]
  onOpen(path: string): void
}

const ORDER = { table: 0, value: 1, other: 2, function: 3 }

export function Sidebar({ project, tick, current, objects, onOpen }: Props): React.JSX.Element {
  const sorted = [...objects].sort((a, b) => ORDER[a.kind] - ORDER[b.kind])
  return (
    <aside className="sidebar">
      <div className="titlebar" />
      <nav className="files" aria-label="Files">
        <h2>{project.name}</h2>
        <Tree dir={project.root} depth={0} tick={tick} current={current} onOpen={onOpen} />
      </nav>
      <section className="environment" aria-label="Environment">
        <h2>Environment</h2>
        {sorted.length === 0 && <p className="hint">Datasets and values you create in R appear here.</p>}
        <ul>
          {sorted.map((o) => (
            <li key={o.name}>
              {o.kind === 'table' ? (
                <button className="row object" title={`View ${o.name}`} onClick={() => void window.api.viewObject(o.name)}>
                  <span className="twist table"><TableIcon /></span>
                  <span className="name">{o.name}</span>
                  <span className="detail">{o.detail}</span>
                </button>
              ) : (
                <div className="row object" title={`${o.name}: ${o.detail}`}>
                  <span className="twist" />
                  <span className="name">{o.name}</span>
                  <span className="detail">{o.detail}</span>
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>
    </aside>
  )
}
