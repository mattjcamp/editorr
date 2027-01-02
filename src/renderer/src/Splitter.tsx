import { useEffect, useState } from 'react'

/** Part of the layout that is the same the next time you open the app. */
export function useLayout<T>(name: string, initial: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => JSON.parse(localStorage.getItem(name) ?? 'null') ?? initial)
  useEffect(() => localStorage.setItem(name, JSON.stringify(value)), [name, value])
  return [value, setValue]
}

interface Props {
  /** The direction of the line itself. */
  orientation: 'horizontal' | 'vertical'
  label: string
  /** Where the line is, from 0 to 100. */
  percent: number
  /** Called with where the line should go, in pixels from the left or top of the window. */
  onMove(to: number): void
  onReset(): void
}

/** The line between two panes. Drag it, use the arrow keys, or double-click it to put it back. */
export function Splitter({ orientation, label, percent, onMove, onReset }: Props): React.JSX.Element {
  const upright = orientation === 'vertical'
  const middle = (handle: Element): number => {
    const box = handle.getBoundingClientRect()
    return upright ? box.left + box.width / 2 : box.top + box.height / 2
  }

  const start = (e: React.PointerEvent<HTMLElement>): void => {
    if (e.button !== 0) return
    e.preventDefault()
    const handle = e.currentTarget
    handle.setPointerCapture(e.pointerId)
    const offset = middle(handle) - (upright ? e.clientX : e.clientY)
    const move = (m: PointerEvent): void => onMove(offset + (upright ? m.clientX : m.clientY))
    handle.addEventListener('pointermove', move)
    handle.addEventListener('lostpointercapture', () => handle.removeEventListener('pointermove', move), { once: true })
  }

  const onKeyDown = (e: React.KeyboardEvent): void => {
    const by = { [upright ? 'ArrowLeft' : 'ArrowUp']: -16, [upright ? 'ArrowRight' : 'ArrowDown']: 16 }[e.key]
    if (!by) return
    e.preventDefault()
    onMove(middle(e.currentTarget) + by)
  }

  return (
    <div
      className={`splitter ${orientation}`}
      role="separator"
      aria-orientation={orientation}
      aria-label={label}
      aria-valuenow={Math.round(percent)}
      tabIndex={0}
      onPointerDown={start}
      onDoubleClick={onReset}
      onKeyDown={onKeyDown}
    />
  )
}
