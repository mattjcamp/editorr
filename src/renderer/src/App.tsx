import type { Text } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import type { Terminal } from '@xterm/xterm'
import { useCallback, useEffect, useRef, useState } from 'react'
import { imageType } from '../../shared/images'
import type { Command, DataSet, FileAction, FileContents, Project, RObject, RStatus, TableQuery } from '../../shared/types'
import { ConsolePane } from './ConsolePane'
import { DataPane } from './DataPane'
import { sqlCall } from '../../sql/statements'
import { canFormat, format, insert, isR, languageOf, takeCodeToRun, takeSqlToRun } from './editor'
import { EnvironmentPane } from './EnvironmentPane'
import { FilePane } from './FilePane'
import { CloseIcon, EnvironmentIcon, PictureIcon, TableIcon } from './icons'
import { ImagePane } from './ImagePane'
import { baseName, isWithin, movedPath } from './paths'
import { Sidebar } from './Sidebar'
import { Splitter, useLayout } from './Splitter'

interface FileTab {
  kind: 'file'
  id: string
  name: string
  path: string | null
  text: string
  dirty: boolean
}
interface DataTab {
  kind: 'data'
  id: string
  name: string
  data: DataSet
}
interface ImageTab {
  kind: 'image'
  id: string
  name: string
  path: string
}
interface EnvironmentTab {
  kind: 'environment'
  id: string
  name: string
}
type Tab = FileTab | DataTab | ImageTab | EnvironmentTab

/** The file or picture a tab shows, if it has one. */
const pathOf = (t: Tab): string | null => ('path' in t ? t.path : null)

/** What we know about a file that React doesn't need to draw. */
interface OpenFile {
  view: EditorView | null
  saved: Text | null
  mtime: number
  crlf: boolean
}

const reason = (e: unknown): string => (e as Error).message.replace(/^Error invoking.*?Error: /, '')
const textOf = (doc: Text, file: OpenFile): string => (file.crlf ? doc.toString().replace(/\n/g, '\r\n') : doc.toString())
const inConsole = (): boolean => !!document.activeElement?.closest('.console-text')
const CONSOLE_HEIGHT = 280
const SIDEBAR = { width: 240, min: 180 }
let untitled = 0

export function App(): React.JSX.Element | null {
  const [project, setProject] = useState<Project | null>()
  useEffect(() => {
    void window.api.project().then(setProject)
  }, [])
  if (project === undefined) return null
  return project ? <Workspace project={project} /> : <Welcome />
}

function Welcome(): React.JSX.Element {
  const [recent, setRecent] = useState<Project[]>([])
  useEffect(() => {
    void window.api.recent().then(setRecent)
  }, [])
  return (
    <main className="welcome">
      <div className="titlebar" />
      <h1>editorr</h1>
      <p>A project is a folder with your R files in it.</p>
      <button className="primary" onClick={() => void window.api.openProject()}>Open a project folder</button>
      {recent.length > 0 && (
        <ul>
          {recent.map((p) => (
            <li key={p.root}>
              <button onClick={() => void window.api.openProject(p.root)}>
                {p.name} <span className="muted">{p.root}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}

function Workspace({ project }: { project: Project }): React.JSX.Element {
  const [tabs, setTabs] = useState<Tab[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [objects, setObjects] = useState<RObject[]>([])
  const [connection, setConnection] = useState<string | null>(null)
  const [sqlRuns, setSqlRuns] = useState(0)
  const [version, setVersion] = useState('')
  const [status, setStatus] = useState<RStatus>({ state: 'starting' })
  const [tick, setTick] = useState(0)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [consoleHeight, setConsoleHeight] = useLayout('console-height', CONSOLE_HEIGHT)
  const [sidebarWidth, setSidebarWidth] = useLayout('sidebar-width', SIDEBAR.width)
  const files = useRef(new Map<string, OpenFile>())
  const queries = useRef(new Map<string, TableQuery>())
  const terminal = useRef<Terminal>(null)
  const ref = useRef({ tabs, activeId, connection, objects })
  ref.current = { tabs, activeId, connection, objects }

  const active = tabs.find((t) => t.id === activeId)
  const patch = useCallback((id: string, change: Partial<FileTab>) => {
    setTabs((all) => all.map((t) => (t.id === id && t.kind === 'file' ? { ...t, ...change } : t)))
  }, [])

  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(null), 6000)
    return () => clearTimeout(timer)
  }, [message])

  // --- Files -----------------------------------------------------------------
  const openFile = useCallback(async (path: string, asText = false): Promise<void> => {
    const picture = !asText && !!imageType(path)
    const already = ref.current.tabs.find((t) => t.kind === (picture ? 'image' : 'file') && 'path' in t && t.path === path)
    if (already) return setActiveId(already.id)
    // An SVG can be open as a picture and as text at once, so they need their own ids.
    let id = picture ? `image:${path}` : path
    // A renamed file keeps its id, so another file can now have the path it came from.
    while (ref.current.tabs.some((t) => t.id === id)) id += '+'
    if (picture) {
      setTabs((all) => (all.some((t) => t.id === id) ? all : [...all, { kind: 'image', id, name: baseName(path), path }]))
      return setActiveId(id)
    }
    let file: FileContents
    try {
      file = await window.api.read(path)
    } catch (e) {
      return setMessage(`${baseName(path)}: ${reason(e)}`)
    }
    const crlf = file.text.includes('\r\n')
    if (!files.current.has(id)) files.current.set(id, { view: null, saved: null, mtime: file.mtime, crlf })
    setTabs((all) =>
      all.some((t) => t.id === id)
        ? all
        : [...all, { kind: 'file', id, name: baseName(path), path, text: file.text, dirty: false }]
    )
    setActiveId(id)
  }, [])

  const newFile = useCallback(() => {
    const id = `untitled:${++untitled}`
    files.current.set(id, { view: null, saved: null, mtime: 0, crlf: false })
    setTabs((all) => [...all, { kind: 'file', id, name: 'Untitled.R', path: null, text: '', dirty: false }])
    setActiveId(id)
  }, [])

  const save = useCallback(
    async (id: string): Promise<boolean> => {
      const tab = ref.current.tabs.find((t) => t.id === id)
      const file = files.current.get(id)
      if (tab?.kind !== 'file' || !file?.view) return false
      const doc = file.view.state.doc
      try {
        const result = await window.api.save(tab.path, textOf(doc, file), file.mtime)
        if (!result.saved) return false
        file.saved = doc
        file.mtime = result.file.mtime
        const path = result.file.path
        // The editor keeps running under its old id, even when the file gets a name.
        patch(id, { path, name: baseName(path), dirty: !file.view.state.doc.eq(doc) })
        return true
      } catch (e) {
        setMessage(`Couldn't save ${tab.name}: ${reason(e)}`)
        return false
      }
    },
    [patch]
  )

  const dropTabs = useCallback((gone: (t: Tab) => boolean) => {
    const all = ref.current.tabs
    const at = all.findIndex((t) => t.id === ref.current.activeId)
    if (at >= 0 && gone(all[at])) {
      const next = all.slice(at + 1).find((t) => !gone(t)) ?? all.slice(0, at).findLast((t) => !gone(t))
      setActiveId(next?.id ?? null)
    }
    setTabs((now) => now.filter((t) => !gone(t)))
    for (const t of all) if (gone(t)) [files, queries].forEach((known) => known.current.delete(t.id))
  }, [])

  const closeTab = useCallback(
    async (id: string): Promise<void> => {
      const tab = ref.current.tabs.find((t) => t.id === id)
      if (!tab) return
      if (tab.kind === 'file' && tab.dirty) {
        const choice = await window.api.confirmDiscard(tab.name)
        if (choice === 'cancel' || (choice === 'save' && !(await save(id)))) return
      }
      if (tab.kind === 'data') window.api.closeView(tab.data.id)
      dropTabs((t) => t.id === id)
    },
    [save, dropTabs]
  )

  /** Pick up edits made by git or another program, unless there are unsaved ones here. */
  const refreshFiles = useCallback(async () => {
    setTick((n) => n + 1)
    for (const tab of ref.current.tabs) {
      const file = files.current.get(tab.id)
      if (tab.kind !== 'file' || !tab.path || !file?.view) continue
      const onDisk = await window.api.mtime(tab.path).catch(() => null)
      if (onDisk === null || onDisk === file.mtime) continue
      const doc = file.view.state.doc
      if (file.saved && !doc.eq(file.saved)) continue
      const fresh = await window.api.read(tab.path).catch(() => null)
      if (!fresh || !file.view.state.doc.eq(doc)) continue
      file.mtime = fresh.mtime
      const text = fresh.text.replace(/\r\n?/g, '\n')
      if (text !== doc.toString()) file.view.dispatch({ changes: { from: 0, to: doc.length, insert: text } })
      file.saved = file.view.state.doc
      patch(tab.id, { dirty: false })
    }
  }, [patch])

  useEffect(() => {
    const onFocus = (): void => void refreshFiles()
    window.addEventListener('focus', onFocus)
    const off = window.api.onFilesChanged(onFocus)
    return () => {
      window.removeEventListener('focus', onFocus)
      off()
    }
  }, [refreshFiles])

  // --- Right-clicking in the file list -----------------------------------------
  const rename = async (path: string, name: string): Promise<string | null> => {
    try {
      const to = await window.api.rename(path, name)
      // Open files follow along, with their unsaved changes.
      setTabs((all) =>
        all.map((t) => {
          const was = pathOf(t)
          if (!was || !isWithin(was, path)) return t
          const now = movedPath(was, path, to)
          return { ...t, path: now, name: baseName(now) }
        })
      )
      setTick((n) => n + 1)
      return to
    } catch (e) {
      setMessage(`Couldn't rename ${baseName(path)}: ${reason(e)}`)
      return null
    }
  }

  const saveAs = useCallback(
    async (path: string): Promise<void> => {
      const tab = ref.current.tabs.find((t) => t.kind === 'file' && t.path === path)
      const file = tab && files.current.get(tab.id)
      const doc = file?.view?.state.doc
      try {
        const copy = await window.api.saveAs(path, file && doc ? textOf(doc, file) : null)
        if (!copy) return
        // As usual with Save As, an open file goes on under its new name. It can't
        // if that one is open too, or is outside the project.
        const taken = ref.current.tabs.some((t) => t.kind === 'file' && t.path === copy.path && t.id !== tab?.id)
        if (tab && file && doc && copy.inProject && !taken) {
          file.saved = doc
          file.mtime = copy.mtime
          patch(tab.id, { path: copy.path, name: baseName(copy.path), dirty: !!file.view && !file.view.state.doc.eq(doc) })
        }
        void refreshFiles()
      } catch (e) {
        setMessage(`Couldn't save a copy of ${baseName(path)}: ${reason(e)}`)
      }
    },
    [patch, refreshFiles]
  )

  const trash = useCallback(
    async (path: string): Promise<void> => {
      const affected = (t: Tab): boolean => isWithin(pathOf(t) ?? '', path)
      const unsaved = ref.current.tabs.flatMap((t) => (t.kind === 'file' && t.dirty && affected(t) ? [t.name] : []))
      try {
        if (!(await window.api.trash(path, unsaved))) return
        dropTabs(affected)
        setTick((n) => n + 1)
      } catch (e) {
        setMessage(`Couldn't delete ${baseName(path)}: ${reason(e)}`)
      }
    },
    [dropTabs]
  )

  useEffect(() => {
    const actions: Record<FileAction, (path: string) => unknown> = { rename: setRenaming, 'save-as': saveAs, delete: trash }
    return window.api.onFileAction(({ action, path }) => void actions[action](path))
  }, [saveAs, trash])

  useEffect(() => {
    window.api.setUnsaved(tabs.flatMap((t) => (t.kind === 'file' && t.dirty ? [t.name] : [])))
  }, [tabs])

  useEffect(
    () =>
      window.api.onSaveAll(async () => {
        for (const t of ref.current.tabs) {
          if (t.kind !== 'file' || !t.dirty) continue
          setActiveId(t.id)
          if (!(await save(t.id))) return false
        }
        return true
      }),
    [save]
  )

  // Come back to the files that were open last time.
  const memory = `open:${project.root}`
  const restored = useRef(false)
  useEffect(() => {
    if (restored.current) return
    restored.current = true
    const list = JSON.parse(localStorage.getItem(memory) ?? '[]') as string[]
    void (async () => {
      for (const path of list) if ((await window.api.mtime(path).catch(() => null)) !== null) await openFile(path)
    })()
  }, [memory, openFile])
  useEffect(() => {
    if (tabs.length || activeId) {
      localStorage.setItem(memory, JSON.stringify(tabs.flatMap((t) => pathOf(t) ?? [])))
    }
  }, [tabs, activeId, memory])

  // --- R ------------------------------------------------------------------------
  useEffect(() => {
    const offStatus = window.api.onStatus((s) => {
      setStatus(s)
      if (s.state !== 'starting' && s.state !== 'stopped') return
      setObjects([])
      setConnection(null)
    })
    const offState = window.api.onState((s) => {
      setVersion(s.version)
      setObjects(s.objects)
      setConnection(s.connection)
      setSqlRuns(s.sqlRuns)
      if (!s.views.length) return
      // Viewing the same thing again replaces its tab.
      const fresh = s.views.map((data): DataTab => ({ kind: 'data', id: `data:${data.title}`, name: data.title, data }))
      for (const old of ref.current.tabs) {
        if (old.kind === 'data' && fresh.some((f) => f.id === old.id)) window.api.closeView(old.data.id)
      }
      setTabs((all) => {
        const next = [...all]
        for (const f of fresh) {
          const at = next.findIndex((t) => t.id === f.id)
          if (at < 0) next.push(f)
          else next[at] = f
        }
        return next
      })
      setActiveId(fresh[fresh.length - 1].id)
    })
    return () => {
      offStatus()
      offState()
    }
  }, [])

  const showEnvironment = useCallback(() => {
    const tab: Tab = { kind: 'environment', id: 'environment', name: 'Environment' }
    setTabs((all) => (all.some((t) => t.id === tab.id) ? all : [...all, tab]))
    setActiveId(tab.id)
  }, [])

  const connect = useCallback((name: string) => {
    window.api.useConnection(name).catch((e: unknown) => setMessage(`Couldn't use ${name}: ${reason(e)}`))
  }, [])

  const runSql = useCallback((view: EditorView, whole: boolean) => {
    const { connection: on, objects: known } = ref.current
    if (!on) {
      return setMessage(
        known.some((o) => o.kind === 'connection')
          ? 'Choose the data connection to run this on, at the top right'
          : 'Connect to a database in R first, such as con <- simpler::get_default_connection()'
      )
    }
    try {
      const sql = takeSqlToRun(view, whole)
      if (sql.length) window.api.runCode(sqlCall(on, sql))
    } catch (e) {
      setMessage(`Can't run this yet: ${reason(e)}`)
    }
  }, [])

  const exportTable = useCallback(async (tab: DataTab, format: 'csv' | 'xlsx'): Promise<void> => {
    const query = queries.current.get(tab.id)
    if (!query) return
    try {
      const done = await window.api.exportTable({ ...query, title: tab.data.title, format })
      if (done) setMessage(`Exported ${done.rows.toLocaleString()} row${done.rows === 1 ? '' : 's'} to ${baseName(done.path)}`)
    } catch (e) {
      setMessage(`Couldn't export ${tab.name}: ${reason(e)}`)
    }
  }, [])

  const tableShown = active?.kind === 'data'
  useEffect(() => window.api.setTableShown(tableShown), [tableShown])

  const command = useCallback(
    (name: Command) => {
      const { tabs: all, activeId: id } = ref.current
      const tab = all.find((t) => t.id === id)
      const view = tab?.kind === 'file' ? files.current.get(tab.id)?.view : null
      const rCode = tab?.kind === 'file' && isR(tab.name)
      const sqlCode = tab?.kind === 'file' && languageOf(tab.name) === 'sql'
      switch (name) {
        case 'new-file': return newFile()
        case 'save': return void (tab?.kind === 'file' && save(tab.id))
        case 'close-tab': return void (tab && closeTab(tab.id))
        case 'export-csv': return void (tab?.kind === 'data' && exportTable(tab, 'csv'))
        case 'export-xlsx': return void (tab?.kind === 'data' && exportTable(tab, 'xlsx'))
        case 'run': {
          if (view && sqlCode) return runSql(view, false)
          const code = view && takeCodeToRun(view, rCode)
          if (code?.trim()) window.api.runCode(code)
          return
        }
        case 'run-file':
          if (view && sqlCode) return runSql(view, true)
          return void (view && rCode && window.api.runCode(view.state.doc.toString()))
        case 'format': return void (view && tab && setMessage(format(view, languageOf(tab.name))))
        case 'insert-assign':
        case 'insert-pipe': {
          const text = name === 'insert-pipe' ? ' %>% ' : ' <- '
          if (inConsole()) window.api.type(text)
          else if (view && rCode) insert(view, text)
          return
        }
        case 'interrupt': return window.api.interrupt()
        case 'restart': {
          terminal.current?.reset()
          return void window.api.restartR()
        }
        case 'focus-editor': return view?.focus()
        case 'focus-console': return terminal.current?.focus()
        case 'environment': return showEnvironment()
      }
    },
    [newFile, save, closeTab, exportTable, runSql, showEnvironment]
  )
  useEffect(() => window.api.onCommand(command), [command])

  // On a Mac, Option+- types a dash, and the editor and console would both take it
  // as one. Catch it before they do.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.code !== 'Minus' || !e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return
      const { tabs: all, activeId: id } = ref.current
      const inR = document.activeElement?.closest('.cm-content') && all.some((t) => t.id === id && t.kind === 'file' && isR(t.name))
      if (!inR && !inConsole()) return
      e.preventDefault()
      e.stopPropagation()
      command('insert-assign')
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [command])

  // --- Layout ---------------------------------------------------------------------
  const resizeConsole = (top: number): void =>
    setConsoleHeight(Math.round(Math.min(window.innerHeight - 200, Math.max(100, window.innerHeight - top))))
  const resizeSidebar = (right: number): void =>
    setSidebarWidth(Math.round(Math.max(SIDEBAR.min, Math.min(right, window.innerWidth / 2))))

  const changed = (id: string): void => {
    const file = files.current.get(id)
    if (!file?.view || !file.saved) return
    const dirty = !file.view.state.doc.eq(file.saved)
    const tab = ref.current.tabs.find((t) => t.id === id)
    if (tab?.kind === 'file' && tab.dirty !== dirty) patch(id, { dirty })
  }

  const connections = objects.filter((o) => o.kind === 'connection')

  return (
    <div className="app" style={{ gridTemplateColumns: `min(${sidebarWidth}px, 50vw) minmax(0, 1fr)` }}>
      <Sidebar
        project={project}
        tick={tick}
        current={active ? pathOf(active) : null}
        objects={objects}
        connection={connection}
        renaming={renaming}
        onOpen={(path) => void openFile(path)}
        onRename={rename}
        onRenameEnd={() => setRenaming(null)}
        onUseConnection={connect}
        onShowEnvironment={showEnvironment}
      />
      <main className="main">
        <Splitter
          orientation="vertical"
          label="Width of the lists on the left"
          percent={(sidebarWidth / window.innerWidth) * 100}
          onMove={resizeSidebar}
          onReset={() => setSidebarWidth(SIDEBAR.width)}
        />
        <div className="tabs" role="tablist">
          {tabs.map((t) => (
            <div key={t.id} className="tab" data-active={t.id === activeId || undefined}>
              <button role="tab" aria-selected={t.id === activeId} title={pathOf(t) ?? t.name} onClick={() => setActiveId(t.id)}>
                {t.kind === 'data' && <TableIcon />}
                {t.kind === 'image' && <PictureIcon />}
                {t.kind === 'environment' && <EnvironmentIcon />}
                {t.name}
              </button>
              <button
                className={`close${t.kind === 'file' && t.dirty ? ' dirty' : ''}`}
                aria-label={`Close ${t.name}${t.kind === 'file' && t.dirty ? ' (unsaved changes)' : ''}`}
                onClick={() => void closeTab(t.id)}
              >
                <CloseIcon />
              </button>
            </div>
          ))}
          <span className="spacer" />
          {active?.kind === 'file' && canFormat(languageOf(active.name)) && (
            <div className="actions">
              {languageOf(active.name) === 'sql' && (
                <select
                  className="connection"
                  aria-label="Data connection"
                  title="Where this SQL runs"
                  value={connection ?? ''}
                  disabled={!connections.length}
                  onChange={(e) => connect(e.target.value)}
                >
                  {!connection && <option value="" disabled>{connections.length ? 'Choose connection' : 'No data connection'}</option>}
                  {connections.map((o) => <option key={o.name} value={o.name}>{o.name} ({o.detail})</option>)}
                </select>
              )}
              <button className="text" title="Format (⇧⌘A)" onClick={() => command('format')}>Format</button>
              <button className="text" title={`Run ${isR(active.name) ? 'line' : 'statement'} or selection (⌘↩)`} onClick={() => command('run')}>Run</button>
            </div>
          )}
          {active?.kind === 'image' && imageType(active.path) === 'svg+xml' && (
            <div className="actions">
              <button className="text" title="Edit this picture's code" onClick={() => void openFile(active.path, true)}>Edit as text</button>
            </div>
          )}
        </div>
        <div className="panes">
          {tabs.map((t) =>
            t.kind === 'file' ? (
              <FilePane
                key={t.id}
                text={t.text}
                path={t.path}
                language={languageOf(t.name)}
                active={t.id === activeId}
                onReady={(view) => {
                  const file = files.current.get(t.id)
                  if (!file) return
                  file.view = view
                  if (view) file.saved ??= view.state.doc
                }}
                onChange={() => changed(t.id)}
                onOpenFile={(path) => void openFile(path)}
              />
            ) : t.kind === 'image' ? (
              <ImagePane key={t.id} path={t.path} name={t.name} active={t.id === activeId} tick={tick} />
            ) : t.kind === 'environment' ? (
              <EnvironmentPane
                key={t.id}
                objects={objects}
                connection={connection}
                sqlRuns={sqlRuns}
                active={t.id === activeId}
                onUse={connect}
              />
            ) : (
              <DataPane key={`${t.id}:${t.data.id}`} data={t.data} active={t.id === activeId} onQuery={(q) => queries.current.set(t.id, q)} />
            )
          )}
          {!tabs.length && (
            <div className="blank">
              <p>Open a file from the list, or press <kbd>⌘N</kbd> for a new one.</p>
              <p><kbd>⌘↩</kbd> runs the code under the cursor. <kbd>⇧⌘A</kbd> formats it.</p>
            </div>
          )}
          {message && <div className="toast" role="alert">{message}</div>}
        </div>
        <Splitter
          orientation="horizontal"
          label="Height of the console"
          percent={(1 - consoleHeight / window.innerHeight) * 100}
          onMove={resizeConsole}
          onReset={() => setConsoleHeight(CONSOLE_HEIGHT)}
        />
        <ConsolePane
          status={status}
          version={version}
          height={consoleHeight}
          onReady={(t) => (terminal.current = t)}
          onRestart={() => command('restart')}
        />
      </main>
    </div>
  )
}
