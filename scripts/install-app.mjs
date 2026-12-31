// Builds editorr.app and puts it in Applications. Run it again to update.
import { execFileSync, spawnSync } from 'node:child_process'
import { accessSync, constants, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ID = 'com.mattjcamp.editorr'
const root = fileURLToPath(new URL('..', import.meta.url))
const stop = (message) => {
  console.error(`\n${message}`)
  process.exit(1)
}

if (process.platform !== 'darwin') stop('This only works on a Mac.')

let folder = '/Applications'
try {
  accessSync(folder, constants.W_OK)
} catch {
  // Some work Macs don't let you change the shared folder. Your own works too.
  folder = join(homedir(), 'Applications')
  mkdirSync(folder, { recursive: true })
}
const target = join(folder, 'editorr.app')

if (existsSync(target)) {
  const id = spawnSync('/usr/bin/defaults', ['read', join(target, 'Contents/Info'), 'CFBundleIdentifier'], { encoding: 'utf8' })
  if (id.stdout.trim() !== ID) stop(`${target} is a different app, so it was left alone.`)
}
const isRunning = () => spawnSync('/usr/bin/pgrep', ['-f', join(target, 'Contents/MacOS/editorr')]).status === 0
const quitFirst = 'editorr is open. Quit it (Cmd+Q), then run this again.'
if (isRunning()) stop(quitFirst)

const dist = join(root, 'dist')
for (const name of existsSync(dist) ? readdirSync(dist) : []) {
  if (name.startsWith('mac')) rmSync(join(dist, name), { recursive: true, force: true })
}
execFileSync('npm', ['run', 'dist'], { cwd: root, stdio: 'inherit' })
const built = readdirSync(dist).filter((name) => name.startsWith('mac')).map((name) => join(dist, name, 'editorr.app')).find(existsSync)
if (!built) stop('The app was not built. The messages above should say why.')

if (isRunning()) stop(quitFirst)
rmSync(target, { recursive: true, force: true })
execFileSync('/usr/bin/ditto', [built, target])
// Leave one copy, so Spotlight doesn't offer two.
rmSync(built, { recursive: true, force: true })

console.log(`\neditorr is now in ${folder}. Open it from there, Launchpad or Spotlight.`)
console.log('To keep it in the Dock, right-click its icon while it is open and choose Options > Keep in Dock.')
