import { execSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import electronPath from 'electron'
import { _electron } from 'playwright-core'
const dir = mkdtempSync(join(tmpdir(), 'diag-'))
const { HOME, USER, SHELL, TMPDIR } = process.env
const app = await _electron.launch({
  executablePath: electronPath, args: [new URL('../..', import.meta.url).pathname, `--user-data-dir=${dir}/s`],
  env: { HOME, USER, SHELL, TMPDIR, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', EDITORR_PROJECT: dir }
})
const page = await app.firstWindow()
const log = async (what) => {
  console.log(`\n===== ${what} | ${await page.locator('.status').innerText()}`)
  console.log((await page.locator('.xterm-rows').innerText()).replace(/\u00a0/g, ' ').replace(/\n{3,}/g, '\n\n'))
}
const type = async (t) => { await page.locator('.xterm-helper-textarea').focus(); await page.keyboard.type(t) }
await page.locator('.status.ready').waitFor({ timeout: 30000 })
await type('Sys.getenv("DISPLAY"); capabilities(c("tcltk", "X11")); getOption("menu.graphics"); getOption("repos"); .Platform$GUI; .Platform$pkgType; .libPaths(); getOption("browser")\n')
await page.waitForTimeout(3000); await log('facts')
await type('install.packages("writexl")\n')
for (const s of [2, 8]) { await page.waitForTimeout(s * 1000); await log(`asked, +${s}s`) }
execSync(`screencapture -x ${process.env.SHOTS}/menu.png || true`)
await type('1\n')
for (const s of [1, 4, 15, 30]) { await page.waitForTimeout(s * 1000); await log(`chose 1, +${s}s`) }
execSync(`screencapture -x ${process.env.SHOTS}/after.png || true`)
const ps = execSync('ps -axo pid,ppid,stat,command | grep -i "[R]\\.framework\\|[w]ish\\|[X]11\\|[X]quartz" || true').toString()
console.log(ps)
const pid = ps.split('\n').find((l) => /no-restore-data/.test(l))?.trim().split(/\s+/)[0]
if (pid) console.log(execSync(`sample ${pid} 2 -mayDie 2>/dev/null | sed -n '1,90p' || true`).toString())
await type('\nrequireNamespace("writexl"); 41 + 1\n'); await page.waitForTimeout(3000); await log('afterwards')
await app.evaluate(({ app }) => app.exit(0)).catch(() => {})
process.exit()
