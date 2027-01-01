export interface FileEntry {
  name: string
  path: string
  dir: boolean
}

export interface FileContents {
  path: string
  text: string
  /** When the file last changed on disk, to notice edits made elsewhere. */
  mtime: number
}

export interface RObject {
  name: string
  kind: 'table' | 'function' | 'value' | 'other'
  detail: string
}

export interface Column {
  name: string
  type: string
  label: string | null
  /** Widest value among the first rows, in characters. */
  chars: number
}

export interface DataSet {
  id: string
  title: string
  rows: number
  columns: Column[]
}

export interface RState {
  version: string
  objects: RObject[]
  views: DataSet[]
}

export interface PageRequest {
  id: string
  /** 1-based and inclusive, like R. */
  from: number
  to: number
  colFrom: number
  colTo: number
  /** 1-based column to sort by, or 0. */
  sort: number
  desc: boolean
  /** Filter text by 1-based column. */
  filters: Record<number, string>
}

export interface Page {
  /** Rows left after filtering. */
  total: number
  /** Original row numbers. */
  rows: number[]
  /** One array for each column. null is NA. */
  cells: (string | null)[][]
}

export interface Completions {
  token: string
  items: string[]
  columns: string[]
  from: string[]
}

export type RStatus =
  | { state: 'starting' | 'ready' | 'busy' }
  | { state: 'stopped'; reason: string }

export interface Project {
  root: string
  name: string
}

export type Command =
  | 'new-file' | 'save' | 'close-tab'
  | 'run' | 'run-file' | 'format' | 'insert-assign' | 'insert-pipe'
  | 'interrupt' | 'restart' | 'focus-editor' | 'focus-console'

/** What you can pick after right-clicking something in the file list. */
export type FileAction = 'rename' | 'save-as' | 'delete'

/** Where Save As put the file. */
export interface SavedAs {
  path: string
  mtime: number
  inProject: boolean
}

export type SaveResult = { saved: true; file: FileContents } | { saved: false }

export interface Api {
  project(): Promise<Project | null>
  recent(): Promise<Project[]>
  openProject(path?: string): Promise<void>
  list(dir: string): Promise<FileEntry[]>
  read(path: string): Promise<FileContents>
  /** A picture as a data: address, or null if it can't be shown. */
  image(path: string): Promise<string | null>
  /** `path` null asks for a name. `mtime` guards against overwriting newer edits. */
  save(path: string | null, text: string, mtime: number): Promise<SaveResult>
  mtime(path: string): Promise<number | null>
  /** Shows the right-click menu. Resolves when it closes; a choice arrives in onFileAction. */
  fileMenu(path: string, dir: boolean): Promise<void>
  /** Returns the new path. */
  rename(path: string, name: string): Promise<string>
  /** Asks for a name. `text` is what the editor holds, or null to copy the file as it is. */
  saveAs(path: string, text: string | null): Promise<SavedAs | null>
  /** Asks first. `unsaved` names open files whose changes would go too. */
  trash(path: string, unsaved: string[]): Promise<boolean>
  confirmDiscard(name: string): Promise<'save' | 'discard' | 'cancel'>
  setUnsaved(names: string[]): void

  startR(cols: number, rows: number): Promise<void>
  restartR(): Promise<void>
  runCode(code: string): void
  type(data: string): void
  resize(cols: number, rows: number): void
  interrupt(): void
  viewObject(name: string): Promise<void>
  page(request: PageRequest): Promise<Page>
  closeView(id: string): void
  complete(line: string, word: string): Promise<Completions | null>

  onOutput(fn: (data: string) => void): () => void
  onStatus(fn: (status: RStatus) => void): () => void
  onState(fn: (state: RState) => void): () => void
  onCommand(fn: (command: Command) => void): () => void
  onFileAction(fn: (choice: { action: FileAction; path: string }) => void): () => void
  onFilesChanged(fn: () => void): () => void
  onSaveAll(fn: () => Promise<boolean>): () => void
}
