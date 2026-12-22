import test from 'node:test'
import assert from 'node:assert/strict'
import { createFirstFrameGate, firstFrameCompileLimitMs } from '../src/scene/garageRenderer.ts'
import { openBrowser } from './cdpBrowser.mjs'

// M37 A: the first frame is drawn only after every shader program linked in parallel. Unit part on the gate itself,
// browser part on the preview build (same base URL as the other browser suites) with the driver's answers under control.
const base = process.env.DRF_TEST_URL ?? 'http://127.0.0.1:5175/'
const delay = ms => new Promise(done => setTimeout(done, ms))
const timers = () => process.getActiveResourcesInfo().filter(name => name === 'Timeout').length

function fixture({ limitMs = 60000, compile } = {}) {
  const f = { compiles: 0, frames: 0, linked: false, settle: [], state: 'first', compiled: [] }
  f.gate = createFirstFrameGate({
    compile: compile ?? (() => { f.compiles++; f.compiled.push(f.state); return new Promise((resolve, reject) => f.settle.push({ resolve, reject })) }),
    linked: () => f.linked, requestFrame: () => { f.frames++ }, limitMs,
  })
  return f
}

test('gate: compile, wait, then draw in the very frame that checked; no timer left', async () => {
  const before = timers(), f = fixture()
  assert.equal(f.gate.pass(), false)
  assert.equal(f.gate.pass(), false, 'other frames requested meanwhile neither draw nor compile again')
  assert.equal(f.compiles, 1)
  assert.equal(timers(), before + 1)
  f.linked = true; f.settle[0].resolve(); await delay(0)
  assert.equal(f.frames, 1, 'the end of the wait asks for a frame')
  assert.equal(f.gate.pass(), true)
  assert.equal(f.compiles, 2, 'checked against the scene as it is now')
  assert.equal(timers(), before)
  f.settle[1].resolve(); await delay(0)
  assert.equal(f.frames, 1)
  assert.equal(f.gate.pass(), true); assert.equal(f.compiles, 2, 'open for good')
})

test('gate: a change during the wait is compiled too, and three.js saying "ready" with a program pending is not enough', async () => {
  const f = fixture()
  f.gate.pass(); f.state = 'last'
  f.settle[0].resolve(); await delay(0)
  assert.equal(f.gate.pass(), false, 'still linking')
  assert.deepEqual(f.compiled, ['first', 'last'])
  f.linked = true; f.settle[1].resolve(); await delay(0)
  assert.equal(f.gate.pass(), true)
  assert.equal(f.compiled.at(-1), 'last')
})

test('gate: rejection, throw, no parallel linking and the time limit all fall back to drawing', async () => {
  const before = timers()
  const rejected = fixture(); rejected.gate.pass(); rejected.settle[0].reject(new Error('lost')); await delay(0)
  assert.equal(rejected.frames, 1); assert.equal(rejected.gate.pass(), true); assert.equal(rejected.compiles, 1)
  assert.equal(fixture({ compile: () => { throw new Error('compile') } }).gate.pass(), true)
  assert.equal(fixture({ compile: () => null }).gate.pass(), true)
  assert.equal(timers(), before)

  const late = fixture({ limitMs: 40 }); late.gate.pass()
  late.settle[0].resolve(); await delay(0); assert.equal(late.gate.pass(), false, 'the retry keeps the first deadline')
  await delay(80)
  assert.equal(late.frames, 2); assert.equal(late.gate.pass(), true)
  late.settle[1].resolve(); await delay(0)
  assert.equal(late.frames, 2, 'a late answer asks for nothing')
  assert.equal(timers(), before)
})

test('gate: dispose during the wait asks for no frame and leaves no timer', async () => {
  const before = timers()
  for (const end of ['resolve', 'reject']) {
    const f = fixture({ limitMs: 30 }); f.gate.pass(); f.gate.dispose()
    assert.equal(timers(), before)
    f.settle[0][end](new Error('gone')); await delay(60)
    assert.equal(f.frames, 0)
  }
})

// Records links and draws to the visible canvas; `hold` answers "still linking" until window.__gl.hold is cleared.
const instrument = ({ hold = false, noExtension = false, throwAt = 0 } = {}) => `(() => {
  const m = window.__gl = { hold: ${hold}, polls: 0, links: [], draws: 0, firstDraw: null, ready: null, status: [], rejections: 0, thrown: 0, created: 0, lastDraw: null, armed: null }
  addEventListener('unhandledrejection', () => { m.rejections++ })
  new MutationObserver(() => {
    const s = document.querySelector('[data-scene-root]')?.dataset.sceneStatus
    if (s && s !== m.status.at(-1)) { m.status.push(s); if (s === 'ready') { m.ready = performance.now(); m.linksAtReady = m.links.length; m.drawsAtReady = m.draws } }
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-scene-status'] })
  const P = WebGL2RenderingContext.prototype, scene = gl => gl.canvas.className?.includes?.('drf-scene__canvas')
  const wrap = (name, f) => { const original = P[name]; P[name] = function (...a) { return f.call(this, () => original.apply(this, a), a) } }
  // The page's own clock for the time limit: under load the test process hears about the wait seconds late.
  const later = window.setTimeout
  window.setTimeout = (f, ms, ...a) => { if (ms === ${firstFrameCompileLimitMs} && document.querySelector('.drf-scene__canvas')) m.armed ??= performance.now(); return later(f, ms, ...a) }
  let target = null
  wrap('bindFramebuffer', function (call, a) { if (scene(this) && a[0] !== this.READ_FRAMEBUFFER) target = a[1]; return call() })
  wrap('linkProgram', function (call) { if (scene(this)) m.links.push(performance.now()); return call() })
  wrap('createProgram', function (call) { if (scene(this) && ++m.created === ${throwAt}) { m.thrown++; throw new Error('test: createProgram') } return call() })
  wrap('getProgramParameter', function (call, a) { if (a[1] === 0x91B1 && scene(this)) { m.polls++; window.__glContext = this; if (m.hold) return false } return call() })
  for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced'])
    wrap(name, function (call) { if (scene(this) && target === null) { m.draws++; m.lastDraw = performance.now(); if (m.firstDraw === null) { m.firstDraw = m.lastDraw; m.linksAtFirstDraw = m.links.length } } return call() })
  if (${noExtension}) {
    wrap('getExtension', function (call, a) { return a[0] === 'KHR_parallel_shader_compile' ? null : call() })
    wrap('getSupportedExtensions', function (call) { return call().filter(name => name !== 'KHR_parallel_shader_compile') })
  }
})()`

async function visit(options, body) {
  const browser = await openBrowser(base)
  try {
    await browser.command('Page.addScriptToEvaluateOnNewDocument', { source: instrument(options) })
    await browser.viewport(1440, 900, false)
    await browser.command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })
    await browser.command('Page.navigate', { url: new URL('/?mode=immersive', base).href })
    const gl = () => browser.evaluate('window.__gl')
    const waiting = () => browser.waitFor('window.__gl?.polls > 0', 300)
    const ready = () => browser.waitFor(`document.querySelector('[data-scene-root]')?.dataset.sceneStatus === 'ready'`, 300)
    const report = await body({ browser, gl, waiting, ready })
    assert.equal((await gl()).rejections, 0, 'no unhandled rejection')
    return report
  } finally { await browser.close() }
}

test('browser: compile, then draw, then ready; nothing links inside or right after the first draw', { timeout: 120000 }, () => visit({}, async ({ browser, gl, ready }) => {
  await ready()
  const m = await gl()
  assert.ok(m.polls > 0 && m.links.length > 0)
  assert.ok(m.links[0] < m.firstDraw && m.firstDraw < m.ready, 'compile -> draw -> ready')
  assert.equal(m.linksAtReady, m.linksAtFirstDraw, 'no program variant was missed by the wait')
  assert.deepEqual(m.status.slice(-2), ['loading', 'ready'])
  assert.deepEqual(browser.errors, [])
}))

test('browser: without the extension, or when compiling throws, the scene is drawn as before', { timeout: 120000 }, () => Promise.all([
  visit({ noExtension: true }, async ({ browser, gl, ready }) => { await ready(); assert.equal((await gl()).polls, 0); assert.deepEqual(browser.errors, []) }),
  // The first four programs belong to the environment capture; the eighth is well inside the scene's compile.
  visit({ throwAt: 8 }, async ({ browser, gl, ready }) => { await ready(); assert.equal((await gl()).thrown, 1); assert.deepEqual(browser.errors, []) }),
]))

test('browser: a driver that never answers holds the first frame only up to the limit', { timeout: 120000 }, () => visit({ hold: true }, async ({ browser, gl, waiting, ready }) => {
  await waiting()
  assert.equal((await gl()).draws, 0)
  await ready()
  const m = await gl()
  assert.ok(m.armed !== null, 'the limit was armed')
  const waited = m.firstDraw - m.armed
  assert.ok(waited > firstFrameCompileLimitMs - 50, 'waited: ' + waited)
  assert.ok(waited < firstFrameCompileLimitMs + 3000, 'did not hang: ' + waited)
  assert.deepEqual(browser.errors, [])
}))

test('browser: leaving the garage or losing the context during the wait never draws', { timeout: 120000 }, () => Promise.all([
  visit({ hold: true }, async ({ browser, gl, waiting }) => {
    await waiting()
    await browser.evaluate(`document.querySelector('.drf-recruiter-switch').click()`)
    await browser.waitFor(`!document.querySelector('.drf-scene__canvas')`)
    await browser.evaluate('window.__gl.hold = false'); const polls = (await gl()).polls
    await delay(firstFrameCompileLimitMs + 500)
    const m = await gl()
    assert.equal(m.draws, 0); assert.ok(m.polls - polls <= 60, 'polling stopped'); assert.deepEqual(browser.errors, [])
  }),
  visit({ hold: true }, async ({ browser, gl, waiting }) => {
    await waiting()
    await browser.evaluate(`window.__glContext.getExtension('WEBGL_lose_context').loseContext()`)
    await browser.waitFor(`window.__gl.status.at(-1) === 'unavailable'`)
    await delay(firstFrameCompileLimitMs + 500)
    assert.equal((await gl()).draws, 0); assert.equal((await gl()).status.at(-1), 'unavailable')
  }),
]))

test('browser: quality, zone, resize and a hidden tab during the wait: the last state is the one drawn', { timeout: 120000 }, () => visit({ hold: true }, async ({ browser, gl, waiting, ready }) => {
  await waiting()
  const visible = value => browser.evaluate(`Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => '${value}' }); document.dispatchEvent(new Event('visibilitychange'))`)
  await browser.evaluate(`document.querySelector('[data-scene-hotspot="telemetry"]').click()`)
  await browser.evaluate(`document.querySelector('input[name="drf-quality"][value="light"]').click()`)
  await browser.viewport(1200, 800, false)
  await visible('hidden')
  await browser.evaluate('window.__gl.hold = false')
  await delay(700)
  assert.equal((await gl()).draws, 0, 'hidden: linked, but not drawn')
  await visible('visible')
  await ready()
  const m = await gl(), canvas = await browser.evaluate(`(() => { const c = document.querySelector('.drf-scene__canvas'); return { ...c.dataset, w: c.width, h: c.height, cw: c.clientWidth, ch: c.clientHeight, zone: document.querySelector('[data-scene-root]').dataset.sceneZone } })()`)
  assert.equal(m.linksAtReady, m.linksAtFirstDraw, 'the light variants were compiled during the wait')
  assert.equal(canvas.sceneQuality, 'low'); assert.equal(canvas.sceneQualityLevel, 'light')
  assert.deepEqual([canvas.w, canvas.h], [canvas.cw, canvas.ch].map(edge => Math.floor(edge * Number(canvas.sceneDpr))))
  assert.equal(canvas.zone, 'telemetry')
  assert.deepEqual(browser.errors, [])
}))
