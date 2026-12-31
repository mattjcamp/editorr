// Finishes what `npm install` leaves undone. Also runs before `npm start` and
// `npm run dev`, and does nothing when everything is already in place.
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const modules = new URL('../node_modules/', import.meta.url)

// node-pty ships its macOS helper without the executable bit, which makes every
// attempt to start R fail with "posix_spawnp failed". Put the bit back.
for (const arch of ['darwin-arm64', 'darwin-x64']) {
  const helper = new URL(`node-pty/prebuilds/${arch}/spawn-helper`, modules)
  if (existsSync(helper)) chmodSync(helper, 0o755)
}

// The electron package no longer downloads Electron when it is installed, and
// electron-vite stops with "Electron uninstall" if it isn't there.
if (!existsSync(new URL('electron/path.txt', modules))) console.log('Downloading Electron (only needed once)...')
execFileSync(process.execPath, [fileURLToPath(new URL('electron/install.js', modules))], { stdio: 'inherit' })
