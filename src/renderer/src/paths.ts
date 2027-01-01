export const baseName = (path: string): string => path.split('/').pop()!

/** Whether `path` is `item`, or somewhere inside it. */
export const isWithin = (path: string, item: string): boolean => path === item || path.startsWith(`${item}/`)

/** Where `path` is now that `from` is called `to`. */
export const movedPath = (path: string, from: string, to: string): string =>
  isWithin(path, from) ? to + path.slice(from.length) : path
