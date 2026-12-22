import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Group, Mesh, BoxGeometry, MeshStandardMaterial } from 'three'
import { createEasterEggs, easterEggModels } from '../src/scene/garage/easterEggs.ts'
import { createResources } from '../src/scene/garage/resources.ts'
import { openBrowser } from './cdpBrowser.mjs'

// M36: easter egg files wait for the entry screen to close. Unit part with the scene's own queue, browser part on
// the preview build (same base URL as the other browser suites).
const base = process.env.DRF_TEST_URL ?? 'http://127.0.0.1:5175/'
const delay = ms => new Promise(done => setTimeout(done, ms))
const startDelayMs = 1200, restDelayMs = 1500 // the scene defaults, repeated on purpose: changing them must fail here
const selection = easterEggModels.filter(spec => spec.tier === 'all').map(spec => spec.url)

function fixture(...delays) {
  globalThis.document = { createElement: () => ({ getContext: () => null }), baseURI: 'http://local/' }
  const requested = [], parsed = [], resources = createResources()
  const eggs = createEasterEggs(resources, {
    bytes: async url => { requested.push(url.replace('http://local/', '')); return url },
    parse: async url => {
      parsed.push(url)
      const spec = easterEggModels.find(item => url.endsWith(item.url) || (item.lightUrl && url.endsWith(item.lightUrl)))
      const root = new Group(), edge = (spec.limits.longest[0] + spec.limits.longest[1]) / 2
      root.add(new Mesh(new BoxGeometry(edge, edge, edge), new MeshStandardMaterial())); return root
    },
  }, ...delays)
  return { eggs, requested, parsed, dispose() { eggs.dispose(); resources.dispose() } }
}

test('entry open: nothing is requested past the current delays, not even through setQuality or setZone; closing loads', async () => {
  const f = fixture()
  f.eggs.setHeld(true)
  await f.eggs.setQuality('balanced', 'auto')
  await f.eggs.load('http://local/')
  await f.eggs.setZone('pit-wall')
  await delay(startDelayMs + restDelayMs + 300)
  await f.eggs.setQuality('low', 'auto'); await f.eggs.setZone('strategy-room'); await f.eggs.setQuality('balanced', 'max')
  await delay(startDelayMs + 100)
  assert.deepEqual(f.requested, [], 'nothing requested while held')
  assert.deepEqual(f.parsed, [], 'nothing parsed while held')
  assert.ok(f.eggs.root.getObjectByName('easter-egg-post-it'), 'procedural details are still built with the scene')

  const loading = f.eggs.setHeld(false)
  await delay(startDelayMs - 300)
  assert.deepEqual(f.requested, [], 'the start-up pause runs after the release')
  await loading
  assert.deepEqual(f.requested.slice(0, selection.length), selection, 'selection first, same order')
  assert.deepEqual([...f.requested].sort(), easterEggModels.map(spec => spec.url).sort(), 'then the rest, each file once')
  assert.ok(Object.values(f.eggs.status).every(status => status === 'loaded'))
  f.dispose()
})

test('one file at a time after the release', async () => {
  globalThis.document = { createElement: () => ({ getContext: () => null }), baseURI: 'http://local/' }
  let open = 0, most = 0, count = 0
  const resources = createResources()
  const eggs = createEasterEggs(resources, { bytes: async () => { count++; most = Math.max(most, ++open); await delay(5); open--; throw new Error('404') }, parse: async () => new Group() }, 5, 5)
  eggs.setHeld(true); eggs.setQuality('balanced'); eggs.load('http://local/')
  await eggs.setHeld(false)
  assert.equal(most, 1)
  // A missing file goes back to "fallback" and is tried once more by the second pass: same as before M36.
  assert.equal(count, easterEggModels.length + selection.length)
  eggs.dispose(); resources.dispose()
})

test('dispose while held or during the pause after closing loads nothing and leaves no timer', async () => {
  const timers = () => process.getActiveResourcesInfo().filter(name => name === 'Timeout').length
  const before = timers()
  const held = fixture(60, 60)
  held.eggs.setHeld(true); held.eggs.setQuality('balanced'); held.eggs.load('http://local/')
  held.dispose()
  await held.eggs.setHeld(false)

  const pausing = fixture(60000, 60000)
  pausing.eggs.setHeld(true); pausing.eggs.setQuality('balanced'); pausing.eggs.load('http://local/')
  const loading = pausing.eggs.setHeld(false)
  await delay(20)
  assert.equal(timers(), before + 1, 'the start-up pause is pending')
  pausing.dispose()
  await loading // resolves at once instead of after 60 s
  assert.equal(timers(), before, 'pending pause cleared')

  await delay(200)
  assert.deepEqual([...held.requested, ...pausing.requested], [])
})

test('no entry screen: same delays and order as before', async () => {
  const f = fixture()
  f.eggs.setQuality('balanced')
  const loading = f.eggs.load('http://local/')
  await delay(startDelayMs - 300)
  assert.equal(f.requested.length, 0)
  await delay(700)
  assert.deepEqual(f.requested, selection, 'selection after the first pause, the rest still waiting')
  await loading
  assert.equal(f.requested.length, easterEggModels.length)
  f.dispose()
})

test('the hold is wired by props, never by reading the entry screen DOM', async () => {
  const read = path => readFile(new URL('../src/' + path, import.meta.url), 'utf8')
  assert.match(await read('App.tsx'), /<SceneRoot[^>]*entryOpen=\{entryOpen\}/)
  for (const path of ['scene/SceneRoot.tsx', 'scene/garageRenderer.ts', 'scene/garage/Garage.ts', 'scene/garage/easterEggs.ts'])
    assert.doesNotMatch(await read(path), /drf-entry|data-phase/, path)
})

test('browser: no easter egg request until the entry closes; summary never downloads them; direct link unchanged', { timeout: 180000 }, async () => {
  const eggFiles = easterEggModels.flatMap(spec => [spec.url, spec.lightUrl]).filter(Boolean).map(url => url.split('/').pop())
  const install = `(() => {
    const m = window.__entry = { launching: null, closed: null }; let seen = false
    performance.setResourceTimingBufferSize(1000)
    new MutationObserver(() => {
      const entry = document.querySelector('.drf-entry')
      if (entry) { seen = true; if (m.launching === null && entry.dataset.phase === 'launching') m.launching = performance.now() }
      else if (seen && m.closed === null) m.closed = performance.now()
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-phase'] })
  })()`
  const visit = async (path, action) => {
    const browser = await openBrowser(base)
    try {
      await browser.command('Page.addScriptToEvaluateOnNewDocument', { source: install })
      await browser.viewport(1440, 900, false)
      await browser.load(path)
      const glbs = async () => (await browser.evaluate(`performance.getEntriesByType('resource').filter(e => e.name.endsWith('.glb')).map(e => [e.name.split('/').pop(), e.startTime])`)).map(([file, at]) => ({ file, at }))
      const eggs = async () => (await glbs()).filter(item => eggFiles.includes(item.file))
      if (action) {
        // Past the point where the old code had already requested the selection (scene ready + 1.2 s + 1.5 s).
        await browser.waitFor(`document.querySelector('[data-scene-root]')?.dataset.sceneStatus === 'ready' && document.querySelector('.drf-entry')?.dataset.phase === 'ready'`, 300)
        await delay(startDelayMs + restDelayMs + 500)
        assert.deepEqual(await eggs(), [], 'arming/ready: no easter egg requested')
        await browser.click(`[data-entry-action="${action}"]`)
        await browser.waitFor('window.__entry.closed !== null')
      }
      const entry = await browser.evaluate('window.__entry')
      if (action === 'recruiter') await delay(startDelayMs + restDelayMs + 1500)
      else await browser.waitFor(`performance.getEntriesByType('resource').filter(e => ${JSON.stringify(eggFiles)}.includes(e.name.split('/').pop())).length >= ${easterEggModels.length}`, 200)
      return { entry, eggs: await eggs(), glbs: await glbs(), errors: [...browser.errors] }
    } finally { await browser.close() }
  }
  // Independent browsers, so they run side by side: nothing below asserts frame rate.
  const [garage, summary, direct] = await Promise.all([visit('/?lang=pt', 'immersive'), visit('/?lang=pt', 'recruiter'), visit('/?mode=immersive', null)])

  assert.ok(garage.entry.launching !== null && garage.entry.closed > garage.entry.launching)
  assert.equal(garage.eggs.length, easterEggModels.length)
  const first = Math.min(...garage.eggs.map(item => item.at))
  assert.ok(first >= garage.entry.closed + startDelayMs - 50, `first egg ${first} waits for the close ${garage.entry.closed} plus the start-up pause`)
  for (const file of ['drf01-show', 'handgrip.glb']) {
    const item = garage.glbs.find(entry => entry.file.startsWith(file))
    assert.ok(item && item.at < garage.entry.launching, file + ' still loads behind the entry screen')
  }
  assert.deepEqual(summary.eggs, [], 'summary: no easter egg downloaded')
  assert.equal(direct.entry.closed, null, 'direct link has no entry screen')
  assert.equal(direct.eggs.length, easterEggModels.length)
  assert.deepEqual([...garage.errors, ...summary.errors, ...direct.errors], [])
})
