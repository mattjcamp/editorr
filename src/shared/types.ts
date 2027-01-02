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
  /** A connection is to a database, and open. */
  kind: 'connection' | 'table' | 'function' | 'value' | 'other'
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
  /** The name of the connection that SQL runs on. */
  connection: string | null
  /** How many times SQL has run. */
  sqlRuns: number
  views: DataSet[]
}

/** Which rows of a dataset a tab shows, and in what order. */
export interface TableQuery {
  id: string
  /** 1-based column to sort by, or 0. */
  sort: number
  desc: boolean
  /** Filter text by 1-based column. */
  filters: Record<number, string>
}

export interface PageRequest extends TableQuery {
  /** 1-based and inclusive, like R. */
  from: number
  to: number
  colFrom: number
  colTo: number
}

export interface ExportRequest extends TableQuery {
  title: string
  format: 'csv' | 'xlsx'
}

export interface Page {
  /** Rows left after filtering. */
  total: number
  /** Original row numbers. */
  rows: number[]
  /** One array for each column. null is NA. */
  cells: (string | null)[][]
}

export interface CompletionQuery {
  /** The line up to the cursor. */
  line: string
  /** The part of it to complete. */
  word: string
  quoted: boolean
  call: string | null
  refs: string[]
}

export interface CompletionGroup {
  /** "other" has no preview: files, installed packages, words like "function". */
  kind: 'arguments' | 'columns' | 'objects' | 'package' | 'other'
  /** The function for arguments, the package for a package. */
  name: string
  items: string[]
  /** For columns, the dataset each one is in. */
  from: string[]
}

export interface Completions {
  /** In the order to show them. */
  groups: CompletionGroup[]
}

export interface HelpQuery {
  kind: CompletionGroup['kind']
  name: string
  /** The group's name, or for a column its dataset. */
  of: string
}

/** What R knows about a name. Text has `code` in backticks. */
export interface Help {
  title: string
  /** A few words on what it is, such as "1,200 × 3". */
  detail: string
  description: string
  /** null if it isn't a function. */
  params: { name: string; value: string | null; text: string }[] | null
  columns: { name: string; type: string; text: string }[]
  value: string
  details: string
}

/** What unfolds under an object in the Environment tab. */
export interface Details {
  /** Facts about a connection, or columns of a dataset. */
  rows: { name: string; type: string; text: string }[]
  /** The tables in a database. */
  tables: string[]
  params: Help['params']
  text: string
  /** How many rows or tables were left out. */
  more: number
}

export type RStatus =
  | { state: 'starting' | 'ready' | 'busy' }
  | { state: 'stopped'; reason: string }

export interface Project {
  root: string
  name: string
}

export type Command =
  | 'new-file' | 'save' | 'close-tab' | 'export-csv' | 'export-xlsx'
  | 'run' | 'run-file' | 'format' | 'insert-assign' | 'insert-pipe'
  | 'interrupt' | 'restart' | 'focus-editor' | 'focus-console' | 'environment'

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
  /** Run SQL on this connection from now on. */
  useConnection(name: string): Promise<void>
  details(name: string): Promise<Details>
  page(request: PageRequest): Promise<Page>
  /** Asks for a name. Returns null if there isn't one, or what it wrote. */
  exportTable(request: ExportRequest): Promise<{ path: string; rows: number } | null>
  /** Whether the tab in front is a dataset, so the File menu can offer to export it. */
  setTableShown(shown: boolean): void
  closeView(id: string): void
  complete(query: CompletionQuery): Promise<Completions | null>
  help(query: HelpQuery): Promise<Help | null>

  onOutput(fn: (data: string) => void): () => void
  onStatus(fn: (status: RStatus) => void): () => void
  onState(fn: (state: RState) => void): () => void
  onCommand(fn: (command: Command) => void): () => void
  onFileAction(fn: (choice: { action: FileAction; path: string }) => void): () => void
  onFilesChanged(fn: () => void): () => void
  onSaveAll(fn: () => Promise<boolean>): () => void
}
