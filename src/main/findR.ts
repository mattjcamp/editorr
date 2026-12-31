import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { userInfo } from 'node:os'
import { delimiter, join } from 'node:path'

const MARK = '__editorr_env__'

/**
 * An app opened from the Dock gets almost none of the settings your terminal
 * has. Ask your shell for them, so R finds the same tools and variables.
 */
function shellEnv(): Promise<Record<string, string>> {
  if (process.platform === 'win32') return Promise.resolve({})
  const shell = process.env.SHELL || userInfo().shell || '/bin/zsh'
  return new Promise((resolve) => {
    execFile(
      shell,
      ['-ilc', `printf %s ${MARK}; env -0; printf %s ${MARK}`],
      { timeout: 5000, maxBuffer: 4 << 20 },
      (_error, stdout) => {
        const body = stdout?.split(MARK)[1]
        if (!body) return resolve({})
        const env: Record<string, string> = {}
        for (const pair of body.split('\0')) {
          const eq = pair.indexOf('=')
          if (eq > 0) env[pair.slice(0, eq)] = pair.slice(eq + 1)
        }
        resolve(env)
      }
    )
  })
}

let cached: Promise<Record<string, string>> | undefined

export function userEnv(): Promise<Record<string, string>> {
  cached ??= shellEnv().then((env) => {
    const merged: Record<string, string> = {}
    for (const [k, v] of Object.entries({ ...process.env, ...env })) if (v !== undefined) merged[k] = v
    delete merged.ELECTRON_RUN_AS_NODE
    // Without a language set, R can't handle anything but plain ASCII text.
    if (!merged.LANG && !merged.LC_ALL) merged.LANG = 'en_US.UTF-8'
    return merged
  })
  return cached
}

export function findR(env: Record<string, string>): string | null {
  const candidates = [
    env.EDITORR_R,
    ...(env.PATH ?? '').split(delimiter).map((dir) => join(dir, 'R')),
    '/usr/local/bin/R',
    '/opt/homebrew/bin/R',
    '/Library/Frameworks/R.framework/Resources/bin/R'
  ]
  return candidates.find((p) => p && existsSync(p)) ?? null
}
