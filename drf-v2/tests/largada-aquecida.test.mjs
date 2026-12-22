import test from 'node:test'
import assert from 'node:assert/strict'
import { openBrowser } from './cdpBrowser.mjs'

// M37 B: while the red lights come on, a nearly invisible copy of the launch layer makes Chrome compile its effects,
// so the click does not pay for them. It must never be mistaken for the real layer, nor outlive the red lights.
const base = process.env.DRF_TEST_URL ?? 'http://127.0.0.1:5175/'
const forbidden = '[data-entry-car], [data-entry-launch], [data-entry-road], [data-entry-trail]'

// Observes every DOM change from the first one, so a copy that shows up for a single frame is seen too.
const tracker = `(() => {
  const m = window.__warm = { copies: 0, steps: [], forbiddenBeforeLaunch: 0, withLaunch: 0, phasesWithCopy: [], phases: [], attributes: null, overflow: false }
  new MutationObserver(() => {
    const entry = document.querySelector('.drf-entry'); if (!entry) return
    const copies = entry.querySelectorAll('.drf-entry-warmup'), phase = entry.dataset.phase
    if (m.phases.at(-1) !== phase) m.phases.push(phase)
    m.copies = Math.max(m.copies, copies.length)
    if (phase !== 'launching' && entry.querySelector('${forbidden}')) m.forbiddenBeforeLaunch++
    if (!copies.length) return
    if (!m.phasesWithCopy.includes(phase)) m.phasesWithCopy.push(phase)
    if (entry.querySelector('[data-entry-launch]')) m.withLaunch++
    const copy = copies[0], style = getComputedStyle(copy)
    m.attributes = { hidden: copy.getAttribute('aria-hidden'), pointer: style.pointerEvents, opacity: Number(style.opacity), display: style.display, visibility: style.visibility,
      focusable: copy.querySelectorAll('a, button, input, [tabindex]').length }
    const step = ['.drf-entry-wash-green', '.drf-entry-road-stage', '.drf-entry-car', '.drf-entry-rear-trail'].filter(selector => copy.querySelector(selector)).length
    if (m.steps.at(-1) !== step) m.steps.push(step)
    if (document.documentElement.scrollWidth > innerWidth || entry.scrollWidth > entry.clientWidth) m.overflow = true
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-phase', 'data-red-lights'] })
})()`

async function visit({ width = 1440, height = 900, reduced = false, clickAt }, body) {
  const browser = await openBrowser(base)
  try {
    await browser.command('Page.addScriptToEvaluateOnNewDocument', { source: tracker })
    await browser.viewport(width, height, width < 500)
    await browser.command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }] })
    await browser.command('Page.navigate', { url: new URL('/?lang=pt', base).href })
    await browser.waitFor(clickAt, 300)
    const before = await browser.evaluate('window.__warm')
    // Same task as the click, right after React commits it.
    const atClick = await browser.evaluate(`(async () => { document.querySelector('[data-entry-action="immersive"]').click(); await new Promise(requestAnimationFrame)
      return { phase: document.querySelector('.drf-entry')?.dataset.phase, copies: document.querySelectorAll('.drf-entry-warmup').length, layers: document.querySelectorAll('[data-entry-launch]').length, car: document.querySelectorAll('[data-entry-car]').length } })()`)
    await browser.waitFor(`!document.querySelector('.drf-entry')`, 100)
    await body({ before, atClick, after: await browser.evaluate('window.__warm'), errors: browser.errors })
  } finally { await browser.close() }
}
const ready = `document.querySelector('.drf-entry')?.dataset.phase === 'ready'`

test('warm-up copy: only during the red lights, one group per light, inert, without the launch attributes', { timeout: 120000 }, () => Promise.all(
  [[1440, 900], [390, 844]].map(([width, height]) => visit({ width, height, clickAt: ready }, ({ before, atClick, after, errors }) => {
    assert.equal(before.copies, 1)
    assert.deepEqual(before.steps, [1, 2, 3, 4], 'one more group of effects per light')
    assert.deepEqual(before.phasesWithCopy, ['arming'], 'gone once the lights are ready')
    assert.equal(before.forbiddenBeforeLaunch, 0)
    const { opacity, ...attributes } = before.attributes
    assert.deepEqual(attributes, { hidden: 'true', pointer: 'none', display: 'block', visibility: 'visible', focusable: 0 })
    assert.ok(opacity > 0 && opacity < 1 / 510, 'rasterised, yet under half a colour level: ' + opacity)
    assert.equal(before.overflow, false)
    assert.deepEqual(atClick, { phase: 'launching', copies: 0, layers: 1, car: 1 })
    assert.equal(after.withLaunch, 0)
    assert.deepEqual(errors, [])
  }))))

test('warm-up copy: an early click removes it in the same commit that mounts the real layer', { timeout: 120000 }, () =>
  visit({ clickAt: `Number(document.querySelector('.drf-entry')?.dataset.redLights) >= 2 && !!document.querySelector('.drf-entry-warmup')` }, ({ atClick, after, errors }) => {
    assert.deepEqual(atClick, { phase: 'launching', copies: 0, layers: 1, car: 1 })
    assert.equal(after.withLaunch, 0)
    assert.deepEqual(errors, [])
  }))

test('warm-up copy: never mounted with reduced motion', { timeout: 120000 }, () => visit({ reduced: true, clickAt: ready }, ({ before, atClick, after, errors }) => {
  assert.equal(before.copies, 0)
  assert.deepEqual(atClick, { phase: 'launching', copies: 0, layers: 0, car: 0 })
  assert.equal(after.copies, 0)
  assert.deepEqual(errors, [])
}))
