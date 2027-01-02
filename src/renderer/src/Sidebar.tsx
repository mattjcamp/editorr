import { useCallback, useEffect, useRef, useState } from 'react'
import type { FileEntry, Project, RObject } from '../../shared/types'
import { ConnectionMark } from './ConnectionMark'
import { ChevronIcon, EnvironmentIcon, TableIcon } from './icons'
import { movedPath } from './paths'
import { Splitter, useLayout } from './Splitter'

interface TreeProps {
  dir: string
  depth: number
  /** Changes when files on disk may have changed. */
  tick: number
  current: string | null
  /** The folders that are unfolded, at any depth. */
  open: ReadonlySet<string>
  renaming: string | null
  onToggle(path: string): void
  onOpen(path: string): void
  /** Called without a name when nothing should change. Resolves to whether the editing is over. */
  onRename(path: string, name?: string): Promise<boolean>
}

/** The name of a file, being edited in the list. */
function NameInput({ name, dir, onDone }: { name: string; dir: boolean; onDone(name?: string): Promise<boolean> }): React.JSX.Element {
  const input = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  useEffect(() => {
    const dot = dir ? -1 : name.lastIndexOf('.')
    input.current?.focus()
    input.current?.setSelectionRange(0, dot > 0 ? dot : name.length)
    input.current?.scrollIntoView({ block: 'nearest' })
  }, [name, dir])

  const finish = async (keep: boolean, leaving = false): Promise<void> => {
    if (done.current) return
    done.current = true
    const to = input.current?.value.trim()
    const over = await onDone(keep && to && to !== name ? to : undefined)
    if (over) return
    // The name didn't work. Let you fix it, unless you are already doing something else.
    if (leaving) void onDone()
    else done.current = false
  }

  return (
    <input
      ref={input}
      className="name-input"
      aria-label={`New name for ${name}`}
      defaultValue={name}
      spellCheck={false}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Enter') void finish(true)
        if (e.key === 'Escape') void finish(false)
      }}
      // Going to another app and back shouldn't end it.
      onBlur={() => document.hasFocus() && void finish(true, true)}
    />
  )
}

function Tree(props: TreeProps): React.JSX.Element {
  const { dir, depth, tick, current, open, renaming, onToggle, onOpen, onRename } = props
  const [entries, setEntries] = useState<FileEntry[]>([])
  const [menuFor, setMenuFor] = useState<string | null>(null)

  const load = useCallback(() => {
    window.api.list(dir).then(setEntries, () => setEntries([]))
  }, [dir])
  useEffect(load, [load, tick])

  const showMenu = (e: React.MouseEvent, entry: FileEntry): void => {
    e.preventDefault()
    setMenuFor(entry.path)
    void window.api.fileMenu(entry.path, entry.dir).finally(() => setMenuFor(null))
  }

  return (
    <ul>
      {entries.map((e) => (
        <li key={e.path}>
          {e.path === renaming ? (
            <div className="row" style={{ paddingLeft: 12 + depth * 14 }}>
              <span className="twist" />
              <NameInput name={e.name} dir={e.dir} onDone={(name) => onRename(e.path, name)} />
            </div>
          ) : (
            <button
              className="row"
              style={{ paddingLeft: 12 + depth * 14 }}
              aria-expanded={e.dir ? open.has(e.path) : undefined}
              aria-current={e.path === current || undefined}
              data-menu={e.path === menuFor || undefined}
              onClick={() => (e.dir ? onToggle(e.path) : onOpen(e.path))}
              onContextMenu={(event) => showMenu(event, e)}
            >
              <span className="twist">{e.dir && <ChevronIcon />}</span>
              <span className="name">{e.name}</span>
            </button>
          )}
          {e.dir && open.has(e.path) && <Tree {...props} dir={e.path} depth={depth + 1} />}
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
  /** The name of the connection that SQL runs on. */
  connection: string | null
  /** The file or folder whose name is being edited. */
  renaming: string | null
  onOpen(path: string): void
  /** Resolves to the new path, or null if it didn't work. */
  onRename(path: string, name: string): Promise<string | null>
  onRenameEnd(): void
  onUseConnection(name: string): void
  onShowEnvironment(): void
}

const ORDER = { connection: 0, table: 1, value: 2, other: 3, function: 4 }

/** How much of the height the files get, and the least that either list can have. */
const FILES_SHARE = 0.6
const MIN_HEIGHT = 90

interface ListProps {
  className: string
  title: string
  /** Its part of the height, or null when it is folded. */
  share: number | null
  onToggle(): void
  /** Shown at the end of the heading. */
  action?: React.ReactNode
  children: React.ReactNode
}

/** A list with a heading that stays in view, and folds the list when you click it. */
function List({ className, title, share, onToggle, action, children }: ListProps): React.JSX.Element {
  const folded = share === null
  return (
    <section className={`list ${className}`} aria-label={title} style={folded ? undefined : { flex: `${share} 1 0`, minHeight: MIN_HEIGHT }}>
      <div className="heading">
        <h2>
          <button aria-expanded={!folded} onClick={onToggle}>
            <span className="twist"><ChevronIcon /></span>
            <span className="name">{title}</span>
          </button>
        </h2>
        {action}
      </div>
      <div className="list-body" hidden={folded}>{children}</div>
    </section>
  )
}

export function Sidebar(props: Props): React.JSX.Element {
  const { project, tick, current, objects, connection, renaming, onOpen, onRename, onRenameEnd } = props
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const toggle = (path: string): void =>
    setOpen((was) => {
      const now = new Set(was)
      if (!now.delete(path)) now.add(path)
      return now
    })
  const rename = async (path: string, name?: string): Promise<boolean> => {
    if (name) {
      const to = await onRename(path, name)
      if (!to) return false
      // A renamed folder stays unfolded.
      setOpen((was) => new Set([...was].map((p) => movedPath(p, path, to))))
    }
    onRenameEnd()
    return true
  }
  const [filesOpen, setFilesOpen] = useLayout('files-open', true)
  const [objectsOpen, setObjectsOpen] = useLayout('environment-open', true)
  const [filesShare, setFilesShare] = useLayout('files-share', FILES_SHARE)
  const lists = useRef<HTMLDivElement>(null)
  const both = filesOpen && objectsOpen
  const resize = (to: number): void => {
    if (!lists.current) return
    const { top, height } = lists.current.getBoundingClientRect()
    const least = Math.min(0.5, MIN_HEIGHT / height)
    setFilesShare(Math.min(1 - least, Math.max(least, (to - top) / height)))
  }

  const sorted = [...objects].sort((a, b) => ORDER[a.kind] - ORDER[b.kind])
  return (
    <aside className="sidebar">
      <div className="titlebar" />
      <div className="lists" ref={lists}>
        <List
          className="files"
          title={project.name}
          share={filesOpen ? (both ? filesShare : 1) : null}
          onToggle={() => setFilesOpen(!filesOpen)}
        >
          <Tree
            dir={project.root}
            depth={0}
            tick={tick}
            current={current}
            open={open}
            renaming={renaming}
            onToggle={toggle}
            onOpen={onOpen}
            onRename={rename}
          />
        </List>
        {both && (
          <Splitter
            orientation="horizontal"
            label="Space for the files and the environment"
            percent={filesShare * 100}
            onMove={resize}
            onReset={() => setFilesShare(FILES_SHARE)}
          />
        )}
        <List
          className="environment"
          title="Environment"
          share={objectsOpen ? (both ? 1 - filesShare : 1) : null}
          onToggle={() => setObjectsOpen(!objectsOpen)}
          action={
            <button className="icon" aria-label="Show the environment in a tab" title="Show in a tab, with details (⌃3)" onClick={props.onShowEnvironment}>
              <EnvironmentIcon />
            </button>
          }
        >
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
                    <span className="twist">
                      {o.kind === 'connection' && <ConnectionMark name={o.name} current={o.name === connection} onUse={props.onUseConnection} />}
                    </span>
                    <span className="name">{o.name}</span>
                    <span className="detail">{o.detail}</span>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </List>
      </div>
    </aside>
  )
}
