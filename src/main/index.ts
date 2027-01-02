import { existsSync, mkdirSync, readFileSync, statSync, watch, writeFileSync, type FSWatcher } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, Menu, shell, type IpcMainInvokeEvent } from 'electron'
import type { CompletionQuery, ExportRequest, FileAction, HelpQuery, PageRequest, Project, SavedAs, SaveResult } from '../shared/types'
import * as files from './files'
import { buildMenu, showExport } from './menu'
import { RSession } from './rSession'

/** One project, in one window, with its own R. */
interface Workspace {
  window: BrowserWindow
  root: string | null
  r?: RSession
  watcher?: FSWatcher
  unsaved: string[]
  tableShown: boolean
  onSavedAll?: (ok: boolean) => void
}

const workspaces = new Map<number, Workspace>()
/** The window used last, which is the one the menu is about. */
let front: Workspace | undefined

const bridge = app.isPackaged
  ? join(process.resourcesPath, 'bridge.R')
  : join(app.getAppPath(), 'resources/bridge.R')

const project = (root: string): Project => ({ root, name: basename(root) })

// --- Recent projects ---------------------------------------------------------
const recentFile = (): string => join(app.getPath('userData'), 'recent.json')

function recent(): string[] {
  try {
    const list: unknown = JSON.parse(readFileSync(recentFile(), 'utf8'))
    return Array.isArray(list) ? list.filter((p): p is string => typeof p === 'string' && existsSync(p)) : []
  } catch {
    return []
  }
}

function remember(root: string): void {
  mkdirSync(app.getPath('userData'), { recursive: true })
  writeFileSync(recentFile(), JSON.stringify([root, ...recent().filter((p) => p !== root)].slice(0, 8)))
  // Also lists it when you right-click the Dock icon.
  app.addRecentDocument(root)
}

// --- Windows -------------------------------------------------------------------
function createWindow(root: string | null): void {
  const window = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 720,
    minHeight: 480,
    title: root ? basename(root) : 'editorr',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 16 },
    backgroundColor: '#ffffff',
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs') }
  })
  const id = window.webContents.id
  const ws: Workspace = { window, root: null, unsaved: [], tableShown: false }
  workspaces.set(id, ws)
  if (root) attach(ws, root)

  const toFront = (): void => {
    front = ws
    showExport(ws.tableShown)
  }
  toFront()
  window.on('focus', toFront)
  window.on('page-title-updated', (e) => e.preventDefault())
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (e) => e.preventDefault())
  window.on('close', (e) => {
    if (!ws.unsaved.length) return
    e.preventDefault()
    void closeWithUnsaved(ws)
  })
  window.on('closed', () => {
    ws.r?.stop()
    ws.watcher?.close()
    workspaces.delete(id)
    if (front === ws) showExport(false)
  })

  if (process.env.ELECTRON_RENDERER_URL) void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void window.loadFile(join(import.meta.dirname, '../renderer/index.html'))
}

let quitting = false

async function closeWithUnsaved(ws: Workspace): Promise<void> {
  const wasQuitting = quitting
  quitting = false
  const { response } = await dialog.showMessageBox(ws.window, {
    type: 'warning',
    message: ws.unsaved.length === 1 ? `Save changes to ${ws.unsaved[0]}?` : `Save changes to ${ws.unsaved.length} files?`,
    detail: `${ws.unsaved.length > 1 ? ws.unsaved.join(', ') + '\n\n' : ''}Your changes will be lost if you don't save them.`,
    buttons: ['Save', "Don't Save", 'Cancel'],
    defaultId: 0,
    cancelId: 2
  })
  if (response === 2) return
  if (response === 0) {
    const saved = new Promise<boolean>((done) => (ws.onSavedAll = done))
    ws.window.webContents.send('save-all')
    if (!(await saved)) return
  }
  ws.window.destroy()
  if (wasQuitting) app.quit()
}

function attach(ws: Workspace, root: string): void {
  ws.root = root
  remember(root)
  const send = (channel: string, data?: unknown): void => {
    if (!ws.window.isDestroyed()) ws.window.webContents.send(channel, data)
  }
  ws.r = new RSession(root, bridge, {
    output: (data) => send('r:output', data),
    status: (status) => send('r:status', status),
    state: (state) => send('r:state', state)
  })
  try {
    let timer: NodeJS.Timeout | undefined
    ws.watcher = watch(root, { recursive: true }, () => {
      clearTimeout(timer)
      timer = setTimeout(() => send('files:changed'), 200)
    })
    ws.watcher.on('error', () => ws.watcher?.close())
  } catch {
    // The file list still refreshes when the window gets focus.
  }
}

/** Opens in this window if it is empty, otherwise in a new one, so R keeps running here. */
async function openProject(from?: BrowserWindow, path?: string): Promise<void> {
  let root = path
  if (!root) {
    const options = { properties: ['openDirectory', 'createDirectory'] as const, buttonLabel: 'Open Project' }
    const picked = await (from
      ? dialog.showOpenDialog(from, { ...options, properties: [...options.properties] })
      : dialog.showOpenDialog({ ...options, properties: [...options.properties] }))
    root = picked.filePaths[0]
  }
  if (!root) return
  const open = [...workspaces.values()].find((w) => w.root === root)
  if (open) {
    if (open.window.isMinimized()) open.window.restore()
    return open.window.focus()
  }
  const ws = from && workspaces.get(from.webContents.id)
  if (ws && !ws.root && !ws.unsaved.length) {
    attach(ws, root)
    ws.window.setTitle(basename(root))
    ws.window.webContents.reload()
  } else {
    createWindow(root)
  }
}

// --- What the window can ask for ---------------------------------------------
function workspace(e: { sender: { id: number } }): Workspace {
  const ws = workspaces.get(e.sender.id)
  if (!ws) throw new Error('This window is closing')
  return ws
}

function inside(ws: Workspace, path: string): string {
  const full = resolve(path)
  if (!ws.root || !files.isInside(ws.root, full)) throw new Error('That file is outside this project')
  return full
}

/** The same, for things that would be a disaster to do to the project folder itself. */
function item(ws: Workspace, path: string): string {
  const full = inside(ws, path)
  if (full === ws.root) throw new Error('That is the project folder itself')
  return full
}

function handle<A extends unknown[], T>(channel: string, fn: (ws: Workspace, ...args: A) => T): void {
  ipcMain.handle(channel, (e: IpcMainInvokeEvent, ...args) => fn(workspace(e), ...(args as A)))
}

handle('project', (ws) => (ws.root ? project(ws.root) : null))
handle('recent', () => recent().map(project))
handle('open-project', (ws, path?: string) => openProject(ws.window, path))
handle('list', (ws, dir: string) => files.list(inside(ws, dir)))
handle('read', (ws, path: string) => files.read(inside(ws, path)))
handle('image', (ws, path: string) => files.image(inside(ws, path)))
handle('mtime', (ws, path: string) => files.mtime(inside(ws, path)))
handle('save', async (ws, path: string | null, text: string, mtime: number): Promise<SaveResult> => {
  let target = path
  if (target) {
    const onDisk = await files.mtime(inside(ws, target))
    if (onDisk !== null && onDisk !== mtime) {
      const { response } = await dialog.showMessageBox(ws.window, {
        type: 'warning',
        message: `${basename(target)} was changed by something else`,
        detail: 'Saving now replaces those changes with yours.',
        buttons: ['Replace', 'Cancel'],
        defaultId: 1,
        cancelId: 1
      })
      if (response === 1) return { saved: false }
    }
  } else {
    const picked = await dialog.showSaveDialog(ws.window, { defaultPath: join(ws.root ?? '', 'untitled.R') })
    if (picked.canceled || !picked.filePath) return { saved: false }
    target = picked.filePath
  }
  return { saved: true, file: await files.write(inside(ws, target), text) }
})
handle('file-menu', (ws, path: string, dir: boolean) => {
  const choice = (label: string, action: FileAction): Electron.MenuItemConstructorOptions => ({
    label,
    click: () => ws.window.webContents.send('file-action', { action, path })
  })
  const menu = Menu.buildFromTemplate([
    choice('Rename', 'rename'),
    ...(dir ? [] : [choice('Save As…', 'save-as')]),
    { type: 'separator' },
    choice('Delete', 'delete')
  ])
  return new Promise<void>((closed) => menu.popup({ window: ws.window, callback: closed }))
})
handle('rename', (ws, path: string, name: string) => files.rename(item(ws, path), name))
handle('save-as', async (ws, path: string, text: string | null): Promise<SavedAs | null> => {
  const from = item(ws, path)
  const picked = await dialog.showSaveDialog(ws.window, { defaultPath: from })
  if (picked.canceled || !picked.filePath) return null
  const target = resolve(picked.filePath)
  // You picked the place yourself, so a copy may also go outside the project.
  return { path: target, mtime: await files.saveAs(from, target, text), inProject: files.isInside(ws.root!, target) }
})
handle('trash', async (ws, path: string, unsaved: string[]) => {
  const target = item(ws, path)
  const { response } = await dialog.showMessageBox(ws.window, {
    type: 'warning',
    message: `Delete ${basename(target)}?`,
    detail: `It moves to the Trash, so you can still get it back.${
      unsaved.length ? `\n\nUnsaved changes will be lost: ${unsaved.join(', ')}` : ''
    }`,
    buttons: ['Move to Trash', 'Cancel'],
    defaultId: 0,
    cancelId: 1
  })
  if (response !== 0) return false
  await shell.trashItem(target)
  return true
})
handle('confirm-discard', async (ws, name: string) => {
  const { response } = await dialog.showMessageBox(ws.window, {
    type: 'warning',
    message: `Save changes to ${name}?`,
    detail: "Your changes will be lost if you don't save them.",
    buttons: ['Save', "Don't Save", 'Cancel'],
    defaultId: 0,
    cancelId: 2
  })
  return (['save', 'discard', 'cancel'] as const)[response]
})
handle('r:start', (ws, cols: number, rows: number) => ws.r?.start(cols, rows))
handle('r:restart', async (ws) => {
  await ws.r?.start()
})
handle('r:view', (ws, name: string) => ws.r?.view(name))
handle('r:use-connection', (ws, name: string) => ws.r?.useConnection(name))
handle('r:details', (ws, name: string) => ws.r?.details(name))
handle('r:page', (ws, request: PageRequest) => ws.r?.page(request))
handle('r:export', async (ws, request: ExportRequest) => {
  const { title, format } = request
  // The title can be a whole line of code.
  const name = title.replace(/[^\p{L}\p{N}._ -]+/gu, ' ').replace(/^[. ]+|[. ]+$/g, '') || 'data'
  const picked = await dialog.showSaveDialog(ws.window, {
    defaultPath: join(ws.root ?? '', `${name}.${format}`),
    filters: [format === 'csv' ? { name: 'CSV', extensions: ['csv'] } : { name: 'Excel', extensions: ['xlsx'] }]
  })
  if (picked.canceled || !picked.filePath || !ws.r) return null
  return { path: picked.filePath, rows: await ws.r.export(request, picked.filePath) }
})
handle('r:complete', (ws, query: CompletionQuery) => ws.r?.complete(query) ?? null)
handle('r:help', (ws, query: HelpQuery) => ws.r?.help(query) ?? null)

ipcMain.on('unsaved', (e, names: string[]) => {
  const ws = workspaces.get(e.sender.id)
  if (!ws) return
  ws.unsaved = names
  ws.window.setDocumentEdited(names.length > 0)
})
ipcMain.on('table-shown', (e, shown: boolean) => {
  const ws = workspaces.get(e.sender.id)
  if (!ws) return
  ws.tableShown = shown
  if (front === ws) showExport(shown)
})
ipcMain.on('saved-all', (e, ok: boolean) => workspaces.get(e.sender.id)?.onSavedAll?.(ok))
ipcMain.on('r:run', (e, code: string) => workspace(e).r?.run(code))
ipcMain.on('r:type', (e, data: string) => workspace(e).r?.type(data))
ipcMain.on('r:interrupt', (e) => workspace(e).r?.interrupt())
ipcMain.on('r:resize', (e, cols: number, rows: number) => workspace(e).r?.resize(cols, rows))
ipcMain.on('r:close-view', (e, id: string) => void workspace(e).r?.closeView(id).catch(() => {}))

// --- Start ---------------------------------------------------------------------
app.setName('editorr')
app.on('before-quit', () => (quitting = true))
app.on('window-all-closed', () => app.quit())
app.on('activate', () => {
  if (!workspaces.size) createWindow(recent()[0] ?? null)
})

// A folder dropped on the Dock icon, or picked from its recent projects. When that
// is what starts the app, it arrives before there can be a window.
let dropped: string | undefined
app.on('open-file', (e, path) => {
  e.preventDefault()
  if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) return
  if (!app.isReady()) dropped = path
  else {
    const empty = [...workspaces.values()].find((w) => !w.root)
    void openProject(empty?.window, path)
  }
})

void app.whenReady().then(() => {
  Menu.setApplicationMenu(buildMenu((from) => void openProject(from)))
  const asked = process.env.EDITORR_PROJECT ?? dropped
  createWindow(asked ? resolve(asked) : (recent()[0] ?? null))
})
