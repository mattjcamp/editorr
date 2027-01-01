/** The picture files a window can show, by ending. */
const TYPES: Record<string, string> = {
  png: 'png', jpg: 'jpeg', jpeg: 'jpeg', gif: 'gif', webp: 'webp', svg: 'svg+xml', avif: 'avif', bmp: 'bmp', ico: 'x-icon'
}

/** The second half of its image/… type, or undefined if it isn't a picture. */
export const imageType = (path: string): string | undefined => TYPES[/\.(\w+)$/.exec(path)?.[1].toLowerCase() ?? '']
