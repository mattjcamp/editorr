import { useEffect, useRef, useState } from 'react'

interface Props {
  path: string
  name: string
  active: boolean
  /** Changes when files on disk may have changed. */
  tick: number
}

/** A picture, shrunk to fit if it has to be. Follows the file, so a plot saved again from R updates. */
export function ImagePane({ path, name, active, tick }: Props): React.JSX.Element {
  const [src, setSrc] = useState<string | null>()
  const [broken, setBroken] = useState(false)
  const shown = useRef<number | null>(undefined)

  useEffect(() => {
    let stale = false
    void (async () => {
      const mtime = await window.api.mtime(path).catch(() => null)
      if (stale || mtime === shown.current) return
      const fresh = mtime === null ? null : await window.api.image(path).catch(() => null)
      if (stale) return
      shown.current = mtime
      setBroken(false)
      setSrc(fresh)
    })()
    return () => {
      stale = true
    }
  }, [path, tick])

  return (
    <div className="pane picture" hidden={!active}>
      {src && !broken && <img src={src} alt={name} onError={() => setBroken(true)} />}
      {(src === null || broken) && <p>{name} can't be shown. It may be missing, damaged or over 25 MB.</p>}
    </div>
  )
}
