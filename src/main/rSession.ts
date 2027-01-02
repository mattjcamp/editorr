import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn, type IPty } from 'node-pty'
import type { CompletionQuery, Completions, Details, ExportRequest, Help, HelpQuery, Page, PageRequest, RState, RStatus, TableQuery } from '../shared/types'
import { findR, userEnv } from './findR'

const CLEAR_LINE = '\x05\x15' // to the end of the line, then delete back to its start
const PROMPT = /^(?:Browse\[\d+\])?[>+] $/
/** After cat("done"), the prompt follows the output on the same line. */
const MAYBE_PROMPT = /[>+] $/

/** The text on the line where the cursor is, without colours and other escapes. */
export function lastLine(output: string): string {
  // eslint-disable-next-line no-control-regex
  const plain = output.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[@-Z\\-_=>]|[\x00-\x07\x0e-\x1a]/g, '')
  return plain.slice(Math.max(plain.lastIndexOf('\n'), plain.lastIndexOf('\r')) + 1)
}

interface Listeners {
  output(data: string): void
  status(status: RStatus): void
  state(state: RState): void
}

const asked = ({ id, sort, desc, filters }: TableQuery): Record<string, string> => ({
  id,
  sort: String(sort),
  desc: desc ? '1' : '0',
  ...Object.fromEntries(Object.entries(filters).flatMap(([col, text]) => (text.trim() ? [[`f${col}`, text]] : [])))
})

/** One R process in a real terminal, and a side channel for asking it things. */
export class RSession {
  private pty?: IPty
  private tail = ''
  private ready = false
  private typed = false
  private queue: string[] = []
  private waiting: ((ok: boolean) => void)[] = []
  private token = ''
  private port = 0
  private doubt?: NodeJS.Timeout
  private dir = ''
  private cols = 80
  private rows = 24

  constructor(
    private readonly cwd: string,
    private readonly bridge: string,
    private readonly on: Listeners
  ) {}

  async start(cols = this.cols, rows = this.rows): Promise<void> {
    this.stop()
    this.cols = cols
    this.rows = rows
    this.on.status({ state: 'starting' })
    const env = await userEnv()
    const r = findR(env)
    if (!r) {
      this.on.status({
        state: 'stopped',
        reason: "R isn't installed where editorr looked. Install it from cran.r-project.org, then restart R here."
      })
      return
    }
    this.dir = mkdtempSync(join(tmpdir(), 'editorr-'))
    this.token = randomBytes(24).toString('hex')
    const handshake = join(this.dir, 'port')
    let pty: IPty
    try {
      pty = spawn(r, ['--quiet', '--no-save', '--no-restore-data'], {
        name: 'xterm-256color',
        cwd: this.cwd,
        cols,
        rows,
        env: {
          ...env,
          COLORTERM: 'truecolor',
          EDITORR: '1',
          EDITORR_TOKEN: this.token,
          EDITORR_HANDSHAKE: handshake,
          EDITORR_USER_PROFILE: env.R_PROFILE_USER ?? '',
          R_PROFILE_USER: this.bridge
        }
      })
    } catch (e) {
      this.on.status({ state: 'stopped', reason: `R couldn't start: ${(e as Error).message}` })
      return
    }
    this.pty = pty
    pty.onData((data) => {
      if (this.pty !== pty) return
      this.on.output(data)
      this.watchForPrompt(data, handshake)
    })
    pty.onExit(({ exitCode }) => {
      if (this.pty !== pty) return
      this.reset()
      this.on.status({ state: 'stopped', reason: exitCode ? `R stopped unexpectedly (code ${exitCode})` : 'R has ended' })
    })
  }

  private reset(): void {
    clearTimeout(this.doubt)
    this.pty = undefined
    this.ready = false
    this.typed = false
    this.queue = []
    this.tail = ''
    this.port = 0
    this.waiting.splice(0).forEach((fn) => fn(false))
    if (this.dir) rmSync(this.dir, { recursive: true, force: true })
    this.dir = ''
  }

  stop(): void {
    const pty = this.pty
    this.reset()
    try {
      pty?.kill()
    } catch {
      // It had already ended.
    }
  }

  private watchForPrompt(data: string, handshake: string): void {
    this.tail = (this.tail + data).slice(-2000)
    clearTimeout(this.doubt)
    if (this.ready) return
    const line = lastLine(this.tail)
    if (PROMPT.test(line)) this.prompted(handshake)
    // Output can end like this too, so only believe it if nothing follows.
    else if (MAYBE_PROMPT.test(line)) this.doubt = setTimeout(() => this.prompted(handshake), 60)
  }

  private prompted(handshake: string): void {
    this.ready = true
    this.typed = false
    if (this.queue.length) return this.pump()
    this.on.status({ state: 'ready' })
    void this.settled(handshake)
  }

  /** R has finished everything it was asked to do. */
  private async settled(handshake: string): Promise<void> {
    try {
      if (!this.port) this.port = Number(await readFile(handshake, 'utf8'))
      if (this.port && this.ready) this.on.state(await this.ask<RState>('state'))
    } catch {
      // The console still works without the side channel.
    }
    if (this.ready) this.waiting.splice(0).forEach((fn) => fn(true))
  }

  private sent(): void {
    clearTimeout(this.doubt)
    this.ready = false
    this.typed = false
    this.tail = ''
    this.on.status({ state: 'busy' })
  }

  /**
   * Send code one line at a time, each when R asks for it. Sending it all at once
   * loses lines while R is busy, because macOS only holds 1024 characters of input.
   */
  run(code: string): void {
    if (!this.pty) return
    this.queue.push(...code.replace(/^(?:[ \t]*\n)+|\s+$/g, '').split('\n'))
    this.pump()
  }

  private pump(): void {
    if (!this.ready || !this.queue.length) return
    const text = this.queue.shift()!
    const clear = this.typed ? CLEAR_LINE : ''
    this.sent()
    // A bare tab would ask R for completions. Ctrl+V makes it an ordinary tab.
    this.pty!.write(clear + text.replace(/\t/g, '\x16\t') + '\r')
  }

  /** Keys pressed in the console. */
  type(data: string): void {
    if (!this.pty) return
    if (data.includes('\x03')) this.queue = []
    // eslint-disable-next-line no-control-regex
    if (/[\r\n\x03\x04]/.test(data)) this.sent()
    else this.typed = true
    this.pty.write(data)
  }

  interrupt(): void {
    this.type('\x03')
  }

  resize(cols: number, rows: number): void {
    this.cols = cols
    this.rows = rows
    try {
      this.pty?.resize(cols, rows)
    } catch {
      // It had already ended.
    }
  }

  private async ask<T>(what: string, params: Record<string, string> = {}): Promise<T> {
    // In the body, because R only accepts addresses up to a certain length.
    const response = await fetch(`http://127.0.0.1:${this.port}/custom/editorr/${what}`, {
      method: 'POST',
      body: new URLSearchParams({ token: this.token, ...params })
    })
    const body = (await response.json()) as T & { error?: string }
    if (body.error) throw new Error(body.error)
    return body
  }

  private whenIdle(): Promise<boolean> {
    if (!this.pty) return Promise.resolve(false)
    if (this.ready && this.port) return Promise.resolve(true)
    return new Promise((resolve) => this.waiting.push(resolve))
  }

  async view(name: string): Promise<void> {
    if (await this.whenIdle()) this.on.state(await this.ask<RState>('open', { name }))
  }

  async useConnection(name: string): Promise<void> {
    if (await this.whenIdle()) this.on.state(await this.ask<RState>('use', { name }))
  }

  async details(name: string): Promise<Details> {
    if (!(await this.whenIdle())) throw new Error('R is not running')
    return this.ask<Details>('details', { name })
  }

  async page(q: PageRequest): Promise<Page> {
    if (!(await this.whenIdle())) throw new Error('R is not running')
    return this.ask<Page>('page', {
      ...asked(q),
      from: String(q.from),
      to: String(q.to),
      cfrom: String(q.colFrom),
      cto: String(q.colTo)
    })
  }

  /** Returns how many rows it wrote. */
  async export(q: ExportRequest, path: string): Promise<number> {
    if (!(await this.whenIdle())) throw new Error('R is not running')
    return (await this.ask<{ rows: number }>('export', { ...asked(q), title: q.title, format: q.format, path })).rows
  }

  async closeView(id: string): Promise<void> {
    if (await this.whenIdle()) await this.ask('close', { id })
  }

  async complete({ line, word, quoted, call, refs }: CompletionQuery): Promise<Completions | null> {
    // Suggestions that arrive after a long wait are no use, so don't wait.
    if (!this.ready || !this.port) return null
    return this.ask('complete', { line, word, quoted: quoted ? '1' : '0', call: call ?? '', refs: refs.join('\n') })
  }

  async help({ kind, name, of }: HelpQuery): Promise<Help | null> {
    if (!this.ready || !this.port) return null
    return this.ask('help', { kind, name, of })
  }
}
