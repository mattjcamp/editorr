// node-pty ships its macOS helper without the executable bit, which makes every
// attempt to start R fail with "posix_spawnp failed". Put the bit back.
import { chmodSync, existsSync } from 'node:fs'

for (const arch of ['darwin-arm64', 'darwin-x64']) {
  const helper = new URL(`../node_modules/node-pty/prebuilds/${arch}/spawn-helper`, import.meta.url)
  if (existsSync(helper)) chmodSync(helper, 0o755)
}
