import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { staleAfterMs, sweepStaleRuns } from './chromeProcess.mjs'

// The browser tests once left 180 GB of Chrome profiles in the Temp folder. Each case here uses its own root.
const helper = new URL('./chromeProcess.mjs', import.meta.url).href, cdp = new URL('./cdpBrowser.mjs', import.meta.url).href
async function withRoot(body) {
  const root = await mkdtemp(join(tmpdir(), 'drf-limpeza-'))
  try { await body(root) } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
}
const run = (root, source) => new Promise((done, reject) => {
  const child = spawn(process.execPath, ['--input-type=module', '-e', source], { env: { ...process.env, DRF_CHROME_ROOT: root }, windowsHide: true })
  let output = ''
  child.stdout.on('data', data => { output += data }); child.stderr.on('data', data => { output += data })
  child.on('error', reject); child.on('exit', code => done({ code, output }))
})
const visit = `const { openBrowser } = await import(${JSON.stringify(cdp)}); const b = await openBrowser('about:blank'); await b.evaluate('1');
  const { readdirSync } = await import('node:fs'); console.log('during=' + readdirSync(process.env.DRF_CHROME_ROOT).length);`

test('Chrome files are removed after a normal close, a failure, a throw without close and process.exit', { timeout: 120000 }, async () => {
  const cases = {
    'normal close': [visit + 'await b.close()', 0],
    'failure with finally': [visit + `try { throw new Error('forced') } finally { await b.close() }`, 1],
    'throw without close': [visit + `throw new Error('forced')`, 1],
    'process.exit without close': [visit + 'process.exit(3)', 3],
    'two browsers side by side': [visit + `const c = await openBrowser('about:blank'); await Promise.all([b.close(), c.close(), c.close()])`, 0],
  }
  for (const [name, [source, code]] of Object.entries(cases)) await withRoot(async root => {
    const result = await run(root, source)
    assert.match(result.output, /during=1/, name + ': the run folder existed\n' + result.output)
    assert.equal(result.code, code, name + '\n' + result.output)
    assert.deepEqual(await readdir(root), [], name)
  })
})

test('a Chrome that cannot start leaves nothing', { timeout: 60000 }, () => withRoot(async root => {
  const result = await run(root, `const { launchChrome } = await import(${JSON.stringify(helper)}); await launchChrome({ chromePath: 'Z:/missing/chrome.exe' })`)
  assert.equal(result.code, 1); assert.deepEqual(await readdir(root), [])
}))

test('the sweep removes only our folders older than 24 h', () => withRoot(async root => {
  const now = Date.now(), at = age => new Date(now - age)
  for (const [name, age] of [['chrome-velho1', staleAfterMs + 60000], ['chrome-novo01', staleAfterMs - 60000], ['outra-pasta', staleAfterMs * 3]]) {
    await mkdir(join(root, name, 'perfil'), { recursive: true }); await writeFile(join(root, name, 'perfil', 'x'), 'x'); await utimes(join(root, name), at(age), at(age))
  }
  assert.deepEqual(await sweepStaleRuns(root, now), ['chrome-velho1'])
  assert.deepEqual((await readdir(root)).sort(), ['chrome-novo01', 'outra-pasta'])
  assert.deepEqual(await sweepStaleRuns(join(root, 'nao-existe')), [])
  assert.equal(existsSync(join(root, 'chrome-velho1')), false)
}))
