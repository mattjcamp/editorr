import { execSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import electronPath from 'electron'
import { _electron } from 'playwright-core'
import { spawn } from 'node-pty'
const sh = (c) => { try { return execSync(c, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) } catch (e) { return `(${e.message})` } }
const wait = (s) => new Promise((r) => setTimeout(r, s * 1000))
const dir = mkdtempSync(join(tmpdir(), 'diag-'))
const { HOME, USER, SHELL, TMPDIR } = process.env
const DISPLAY = sh('launchctl getenv DISPLAY').trim() || process.env.DISPLAY || ':0'
console.log('DISPLAY', DISPLAY)
const env = { HOME, USER, SHELL, TMPDIR, DISPLAY, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_US.UTF-8', TERM: 'xterm-256color' }
const click = `library(tcltk); .Tcl("proc all {w} {set r [list $w]; foreach c [winfo children $w] {lappend r {*}[all $c]}; return $r}"); .Tcl("proc choose {} {foreach w [all .] {if {[winfo class $w] eq {Listbox}} {$w selection set 0}}; foreach w [all .] {if {[winfo class $w] eq {TButton} && [$w cget -text] eq {OK}} {after idle [list $w invoke]; return}}; after 1000 choose}"); invisible(.Tcl("after 6000 choose"))`
const facts = 'Sys.getenv("DISPLAY"); capabilities(c("tcltk", "X11")); getOption("menu.graphics")'
const sample = (pid) => console.log(sh(`sample ${pid} 1 -mayDie 2>/dev/null | sed -n '/Call graph/,/Total number/p' | head -60`))

// As in Terminal, without the app.
let out = ''
const plain = spawn('/usr/local/bin/R', ['--quiet', '--no-save'], { name: 'xterm-256color', cols: 150, rows: 40, cwd: dir, env })
plain.onData((d) => (out += d))
await wait(3); plain.write(facts + '\r'); await wait(8); plain.write(click + '\r'); await wait(2); plain.write('install.packages("writexl")\r')
await wait(5); sh(`screencapture -x ${process.env.SHOTS}/plain.png`)
await wait(15); console.log('===== plain R\n' + out.slice(-2500)); sample(plain.pid); plain.kill()
sh(`/usr/local/bin/Rscript -e 'remove.packages("writexl")'`)

const app = await _electron.launch({ executablePath: electronPath, args: [new URL('../..', import.meta.url).pathname, `--user-data-dir=${dir}/s`], env: { ...env, EDITORR_PROJECT: dir } })
const page = await app.firstWindow()
const log = async (what) => console.log(`\n===== ${what} | ${await page.locator('.status').innerText()}\n` + (await page.locator('.xterm-rows').innerText()).replace(/\u00a0/g, ' ').replace(/\n{3,}/g, '\n\n'))
const type = async (t) => { await page.locator('.xterm-helper-textarea').focus(); await page.keyboard.type(t) }
await page.locator('.status.ready').waitFor({ timeout: 30000 })
await type(facts + '\n'); await wait(4); await log('facts')
await type(click + '\n'); await wait(2); await type('install.packages("writexl")\n')
await wait(4); sh(`screencapture -x ${process.env.SHOTS}/app.png`)
await wait(10); await log('chosen'); await wait(10); await log('later'); sh(`screencapture -x ${process.env.SHOTS}/app2.png`)
const pid = sh('pgrep -f no-restore-data').trim().split('\n')[0]; sample(pid)
await type('41 + 1\n'); await wait(2); await log('afterwards')
await app.evaluate(({ app }) => app.exit(0)).catch(() => {})
process.exit()
