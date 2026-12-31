import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import { useEffect, useRef } from 'react'
import type { RStatus } from '../../shared/types'
import { StopIcon, RestartIcon } from './icons'

interface Props {
  status: RStatus
  version: string
  height: number
  onReady(terminal: Terminal): void
  onRestart(): void
}

const LABEL = { starting: 'Starting', ready: 'Ready', busy: 'Running', stopped: 'Not running' }

export function ConsolePane({ status, version, height, onReady, onRestart }: Props): React.JSX.Element {
  const host = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const css = getComputedStyle(document.documentElement)
    const term = new Terminal({
      fontFamily: css.getPropertyValue('--mono'),
      fontSize: 13,
      lineHeight: 1.35,
      scrollback: 20000,
      cursorStyle: 'bar',
      cursorWidth: 2,
      cursorInactiveStyle: 'none',
      macOptionIsMeta: false,
      minimumContrastRatio: 4.5,
      theme: {
        background: '#ffffff', foreground: '#1f2328', cursor: '#0969da', selectionBackground: '#cfe5ff',
        black: '#1f2328', red: '#cf222e', green: '#116329', yellow: '#7d4e00', blue: '#0969da',
        magenta: '#8250df', cyan: '#1b7c83', white: '#59636e',
        brightBlack: '#59636e', brightRed: '#a40e26', brightGreen: '#1a7f37', brightYellow: '#633c01',
        brightBlue: '#218bff', brightMagenta: '#a475f9', brightCyan: '#3192aa', brightWhite: '#8c959f'
      }
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(host.current!)
    fit.fit()
    const offOutput = window.api.onOutput((data) => term.write(data))
    const typing = term.onData((data) => window.api.type(data))
    const resized = term.onResize(({ cols, rows }) => window.api.resize(cols, rows))
    const observer = new ResizeObserver(() => {
      if (host.current?.clientHeight) fit.fit()
    })
    observer.observe(host.current!)
    onReady(term)
    void window.api.startR(term.cols, term.rows)
    return () => {
      offOutput()
      typing.dispose()
      resized.dispose()
      observer.disconnect()
      term.dispose()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <section className="console" style={{ height }} aria-label="R console">
      <header className="bar">
        <span className="bar-title">Console</span>
        {version && <span className="muted">R {version}</span>}
        <span className={`status ${status.state}`}>{LABEL[status.state]}</span>
        <span className="spacer" />
        <button className="icon" title="Stop (⌘.)" disabled={status.state !== 'busy'} onClick={() => window.api.interrupt()}>
          <StopIcon />
        </button>
        <button className="icon" title="Restart R (⇧⌘0)" onClick={onRestart}>
          <RestartIcon />
        </button>
      </header>
      {status.state === 'stopped' && (
        <div className="notice" role="alert">
          <span>{status.reason}</span>
          <button onClick={onRestart}>Start R</button>
        </div>
      )}
      <div className="console-text" ref={host} />
    </section>
  )
}
