// The only place that starts and stops the Chrome used by the browser tests (not a test itself).
// Everything Chrome writes (profile and its own TEMP) lives in <tmp>/drf-testes/<run>, removed when it closes.
import { spawn } from 'node:child_process'
import { rmSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const chromeRoot = () => process.env.DRF_CHROME_ROOT ?? join(tmpdir(), 'drf-testes')
export const staleAfterMs = 24 * 60 * 60 * 1000
const runPrefix = 'chrome-'
// Windows keeps files locked for a moment after the process ends. Node waits retryDelay longer on each try: ~12 s.
const removal = { recursive: true, force: true, maxRetries: 12, retryDelay: 150 }

/** Leftovers of runs that were killed. Only older than 24 h, so a parallel run is never touched. */
export async function sweepStaleRuns(root = chromeRoot(), now = Date.now()) {
  const removed = []
  for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory() || !entry.name.startsWith(runPrefix)) continue // links are not directories here
    const path = join(root, entry.name)
    try {
      if (now - (await stat(path)).mtimeMs <= staleAfterMs) continue
      await rm(path, { recursive: true, force: true }); removed.push(entry.name)
    } catch { /* still in use or already gone */ }
  }
  return removed
}

const open = new Set()
let hooked = false, swept
// A test that throws outside its finally, or calls process.exit, still leaves nothing behind.
function hookExit() {
  if (hooked) return
  hooked = true
  process.on('exit', () => {
    for (const run of open) run.chrome.kill()
    for (const run of open) {
      for (let attempt = 0; attempt < 40; attempt++) {
        try { rmSync(run.directory, { recursive: true, force: true }); break } catch { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250) }
      }
    }
  })
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) process.once(signal, () => process.exit(code))
}

/** Starts headless Chrome with a new profile. Always `await close()`: it waits for the process, then removes the files. */
export async function launchChrome({ args = [], chromePath = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe' } = {}) {
  const root = chromeRoot()
  await mkdir(root, { recursive: true })
  await (swept ??= sweepStaleRuns(root))
  const directory = await mkdtemp(join(root, runPrefix)), profile = join(directory, 'perfil'), temp = join(directory, 'tmp')
  await mkdir(profile); await mkdir(temp)
  const chrome = spawn(chromePath, [
    '--headless=new', '--no-first-run', '--no-default-browser-check',
    // Extensions registered on the machine (antivirus, PDF) were installed in every new profile: ~100 MB each.
    '--disable-extensions', '--disable-component-update', '--disable-background-networking', '--disable-sync',
    ...args, '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, TEMP: temp, TMP: temp } })
  const run = { chrome, directory }
  open.add(run); hookExit()
  const exited = new Promise(done => { chrome.once('exit', done); chrome.once('error', done) })
  let closing
  const close = () => closing ??= (async () => {
    if (chrome.exitCode === null && chrome.signalCode === null) chrome.kill()
    await exited
    try { await rm(directory, removal); open.delete(run) }
    catch (error) { console.error('Chrome test files left behind: ' + directory + ' (' + error.message + ')') } // retried on exit
  })()
  try {
    const endpoint = await new Promise((done, reject) => {
      const timeout = setTimeout(() => reject(new Error('Chrome startup timed out')), 10000)
      let output = ''
      chrome.on('error', error => { clearTimeout(timeout); reject(error) })
      chrome.stderr.on('data', data => {
        output += data
        const match = output.match(/DevTools listening on (ws:\/\/[^\s]+)/)
        if (match) { clearTimeout(timeout); done(match[1]) }
      })
    })
    return { endpoint, profile, directory, chrome, close }
  } catch (error) { await close(); throw error }
}
