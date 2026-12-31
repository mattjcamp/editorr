import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { extname, join, relative, isAbsolute } from 'node:path'
import type { FileContents, FileEntry } from '../shared/types'

const HIDDEN = new Set(['node_modules', '__pycache__'])
const DOTFILES = new Set(['.Rprofile', '.Renviron', '.gitignore', '.Rbuildignore', '.lintr'])
const MAX_SIZE = 5 << 20
const MAX_IMAGE = 25 << 20
const IMAGES: Record<string, string> = {
  '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.gif': 'gif', '.webp': 'webp', '.svg': 'svg+xml'
}

export function isInside(root: string, path: string): boolean {
  const rel = relative(root, path)
  return !rel.startsWith('..') && !isAbsolute(rel)
}

export async function list(dir: string): Promise<FileEntry[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const shown = entries.filter((e) => (e.name.startsWith('.') ? DOTFILES.has(e.name) : !HIDDEN.has(e.name)))
  const out = await Promise.all(
    shown.map(async (e) => {
      const path = join(dir, e.name)
      let isDir = e.isDirectory()
      if (e.isSymbolicLink()) isDir = await stat(path).then((s) => s.isDirectory(), () => false)
      return { name: e.name, path, dir: isDir }
    })
  )
  return out.sort(
    (a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
  )
}

export async function read(path: string): Promise<FileContents> {
  const info = await stat(path)
  if (info.size > MAX_SIZE) throw new Error('This file is too big to edit here (over 5 MB)')
  const bytes = await readFile(path)
  if (bytes.includes(0)) throw new Error("This isn't a text file, so editorr can't open it")
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    // Opening it anyway would damage the odd characters on the next save.
    throw new Error("This file isn't saved as UTF-8 text, so editorr can't open it safely")
  }
  return { path, text, mtime: info.mtimeMs }
}

export async function image(path: string): Promise<string | null> {
  const type = IMAGES[extname(path).toLowerCase()]
  const info = await stat(path).catch(() => null)
  if (!type || !info?.isFile() || info.size > MAX_IMAGE) return null
  return `data:image/${type};base64,${(await readFile(path)).toString('base64')}`
}

export async function mtime(path: string): Promise<number | null> {
  return stat(path).then((s) => s.mtimeMs, () => null)
}

export async function write(path: string, text: string): Promise<FileContents> {
  await writeFile(path, text)
  return { path, text, mtime: (await stat(path)).mtimeMs }
}
