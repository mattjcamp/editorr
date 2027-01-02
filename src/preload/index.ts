import { contextBridge, ipcRenderer } from 'electron'
import type { Api, Command, FileAction, RState, RStatus } from '../shared/types'

const listen = <T>(channel: string) => (fn: (data: T) => void) => {
  const wrapped = (_e: unknown, data: T): void => fn(data)
  ipcRenderer.on(channel, wrapped)
  return () => {
    ipcRenderer.off(channel, wrapped)
  }
}

const api: Api = {
  project: () => ipcRenderer.invoke('project'),
  recent: () => ipcRenderer.invoke('recent'),
  openProject: (path) => ipcRenderer.invoke('open-project', path),
  list: (dir) => ipcRenderer.invoke('list', dir),
  read: (path) => ipcRenderer.invoke('read', path),
  image: (path) => ipcRenderer.invoke('image', path),
  save: (path, text, mtime) => ipcRenderer.invoke('save', path, text, mtime),
  mtime: (path) => ipcRenderer.invoke('mtime', path),
  fileMenu: (path, dir) => ipcRenderer.invoke('file-menu', path, dir),
  rename: (path, name) => ipcRenderer.invoke('rename', path, name),
  saveAs: (path, text) => ipcRenderer.invoke('save-as', path, text),
  trash: (path, unsaved) => ipcRenderer.invoke('trash', path, unsaved),
  confirmDiscard: (name) => ipcRenderer.invoke('confirm-discard', name),
  setUnsaved: (names) => ipcRenderer.send('unsaved', names),

  startR: (cols, rows) => ipcRenderer.invoke('r:start', cols, rows),
  restartR: () => ipcRenderer.invoke('r:restart'),
  runCode: (code) => ipcRenderer.send('r:run', code),
  type: (data) => ipcRenderer.send('r:type', data),
  resize: (cols, rows) => ipcRenderer.send('r:resize', cols, rows),
  interrupt: () => ipcRenderer.send('r:interrupt'),
  viewObject: (name) => ipcRenderer.invoke('r:view', name),
  useConnection: (name) => ipcRenderer.invoke('r:use-connection', name),
  details: (name) => ipcRenderer.invoke('r:details', name),
  page: (request) => ipcRenderer.invoke('r:page', request),
  exportTable: (request) => ipcRenderer.invoke('r:export', request),
  setTableShown: (shown) => ipcRenderer.send('table-shown', shown),
  closeView: (id) => ipcRenderer.send('r:close-view', id),
  complete: (query) => ipcRenderer.invoke('r:complete', query),
  help: (query) => ipcRenderer.invoke('r:help', query),

  onOutput: listen<string>('r:output'),
  onStatus: listen<RStatus>('r:status'),
  onState: listen<RState>('r:state'),
  onCommand: listen<Command>('command'),
  onFileAction: listen<{ action: FileAction; path: string }>('file-action'),
  onFilesChanged: listen<void>('files:changed'),
  onSaveAll: (fn) => {
    const wrapped = async (): Promise<void> => {
      const ok = await fn().catch(() => false)
      ipcRenderer.send('saved-all', ok)
    }
    ipcRenderer.on('save-all', wrapped)
    return () => {
      ipcRenderer.off('save-all', wrapped)
    }
  }
}

contextBridge.exposeInMainWorld('api', api)
