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

const app = await _electron.launch({ executablePath: electronPath, args: [new URL('../..', import.meta.url).pathname, `--user-data-dir=${dir}/s`], env: { ...env, EDITORR_PROJECT: dir } })
const page = await app.firstWindow()
const log = async (what) => console.log(`\n===== ${what} | ${await page.locator('.status').innerText()}\n` + (await page.locator('.xterm-rows').innerText()).replace(/\u00a0/g, ' ').replace(/\n{3,}/g, '\n\n'))
const type = async (t) => { await page.locator('.xterm-helper-textarea').focus(); await page.keyboard.type(t) }
await page.locator('.status.ready').waitFor({ timeout: 30000 })
await type(facts + '\n'); await wait(4); await log('facts')
await type('getOption("repos"); install.packages("writexl"); requireNamespace("writexl")\n'); await wait(25); await log('installed')
await app.evaluate(({ app }) => app.exit(0)).catch(() => {})
process.exit()
