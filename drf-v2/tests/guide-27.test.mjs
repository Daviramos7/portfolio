// Fila 27: first-visit guide (3–4 short steps, PT/EN) and the approved EN caption of the tool belt.
// Browser part runs against the compiled preview on 5175 (override with DRF_GUIDE_URL). Set DRF_GUIDE_CAPTURE_DIR
// to keep the 1440×900 / 390 / 320 prints in PT and EN.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { guideAlreadySeen, guideLabels, guideStorageKey, guideSteps, markGuideSeen } from '../src/features/firstVisitGuide.ts'
import { showcaseItems } from '../src/scene/showcase/showcaseCatalog.ts'
import { openBrowser } from './cdpBrowser.mjs'

test('guide text: 3–4 short steps in PT and EN covering stations, objects, Coleção and Recruiter', () => {
  assert.ok(guideSteps.length >= 3 && guideSteps.length <= 4)
  for (const step of guideSteps) for (const locale of ['pt', 'en']) {
    assert.ok(step.title[locale].length > 3 && step.title[locale].length <= 32, `${step.id} ${locale} title`)
    assert.ok(step.body[locale].length > 40 && step.body[locale].length <= 200, `${step.id} ${locale} body stays short`)
  }
  const all = locale => guideSteps.map(step => step.body[locale]).join(' ')
  assert.match(all('pt'), /01–05/); assert.match(all('en'), /01–05/)
  assert.match(all('pt'), /Coleção/); assert.match(all('en'), /Collection/)
  assert.match(all('pt'), /Recruiter Mode/); assert.match(all('en'), /Recruiter Mode/)
  assert.match(all('pt'), /girar/); assert.match(all('en'), /turn/)
  assert.equal(guideLabels.pt.reopen, 'Como navegar'); assert.equal(guideLabels.en.reopen, 'How to navigate')
})

test('guide storage: seen flag persists, blocked storage shows once per page and never throws', () => {
  const map = new Map()
  const store = { getItem: key => map.get(key) ?? null, setItem: (key, value) => { map.set(key, String(value)) } }
  assert.equal(guideAlreadySeen(() => store), false)
  markGuideSeen(() => store)
  assert.equal(map.get(guideStorageKey), 'seen')
  assert.equal(guideAlreadySeen(() => store), true)
  const blocked = () => { throw new Error('storage denied') }
  const throwing = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') } }
  assert.doesNotThrow(() => markGuideSeen(blocked)); assert.doesNotThrow(() => markGuideSeen(() => throwing))
  // markGuideSeen already ran in this module: without storage the guide does not come back on the same page.
  assert.equal(guideAlreadySeen(blocked), true)
  assert.equal(guideAlreadySeen(() => throwing), true)
})

test('tool belt EN caption uses the approved wording; PT unchanged', () => {
  const belt = showcaseItems.find(item => item.id === 'cinto-ferramentas').caption
  assert.match(belt.en, /7 times in theaters\.$/)
  assert.doesNotMatch(belt.en, /at the cinema/)
  assert.match(belt.pt, /7 vezes no cinema\.$/)
})

test('guide in the browser: first visit only, ✕ / Esc / Pular, focus trap, reopen, PT/EN, 1440 / 390 / 320', { timeout: 240000 }, async () => {
  const base = process.env.DRF_GUIDE_URL ?? 'http://127.0.0.1:5175/'
  const dir = process.env.DRF_GUIDE_CAPTURE_DIR
  if (dir) await mkdir(dir, { recursive: true })
  const b = await openBrowser(base, { guide: true })
  const shot = async name => { if (!dir) return; await b.evaluate(`Promise.all(document.getAnimations().map(a => a.finished.catch(() => {}))).then(() => true)`); await b.frames(); await writeFile(`${dir}/${name}.png`, Buffer.from(await b.screenshot(), 'base64')) }
  const dialog = `document.querySelector('.drf-guide-dialog[role="dialog"][aria-modal="true"]')`
  const isOpen = () => b.evaluate(`!!${dialog}`)
  const waitOpen = () => b.waitFor(`!!${dialog}`, 50)
  const waitClosed = () => b.waitFor(`!${dialog}`, 50)
  const stays = async (expected, ms = 1500) => { await new Promise(done => setTimeout(done, ms)); assert.equal(await isOpen(), expected) }
  const forget = () => b.evaluate(`localStorage.removeItem('drf-engineering.guide.v1'); true`)
  const step = () => b.evaluate(`${dialog}?.dataset.guideStep ?? null`)
  const active = () => b.evaluate(`document.activeElement?.textContent?.trim() || document.activeElement?.getAttribute('aria-label')`)
  // Layout: dialog, ✕ and every button inside the viewport, no text cut sideways.
  const fits = () => b.evaluate(`(() => {
    const inside = el => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth + .5 && r.bottom <= innerHeight + .5 }
    const d = ${dialog}
    const text = [...d.querySelectorAll('h2, p, button')].every(el => el.scrollWidth <= el.clientWidth + 1)
    return { dialog: inside(d), close: inside(d.querySelector('.drf-guide-close')), buttons: [...d.querySelectorAll('button')].every(inside), text, page: document.documentElement.scrollWidth <= innerWidth }
  })()`)
  const allFit = { dialog: true, close: true, buttons: true, text: true, page: true }
  try {
    // 1440×900, PT, first visit.
    await b.viewport(1440, 900, false)
    await b.load('/?lang=pt&mode=immersive#garage')
    await forget()
    await b.load('/?lang=pt&mode=immersive#garage')
    await waitOpen()
    assert.equal(await b.evaluate(`${dialog}.getAttribute('aria-label')`), 'Como navegar')
    assert.equal(await step(), 'stations')
    assert.equal(await active(), 'Próximo', 'focus starts inside the dialog')
    assert.equal(await b.evaluate(`localStorage.getItem('drf-engineering.guide.v1')`), 'seen')
    assert.equal(await b.evaluate(`document.querySelector('.drf-guide-close').getAttribute('aria-label')`), 'Fechar guia')
    assert.deepEqual(await fits(), allFit)
    await shot('1440-pt-1')
    // Focus trap: Tab from the last button wraps to ✕, Shift+Tab from ✕ wraps back.
    await b.command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
    await b.command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
    assert.equal(await active(), 'Fechar guia')
    await b.command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 })
    await b.command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 })
    assert.equal(await active(), 'Próximo')
    // Next / Previous through all the steps.
    const ids = [await step()]
    for (let i = 1; i < 4; i++) { await b.click('.drf-guide-primary'); await b.frames(); ids.push(await step()) }
    assert.deepEqual(ids, guideSteps.map(item => item.id))
    assert.equal(await b.evaluate(`document.querySelector('.drf-guide-primary').textContent`), 'Começar')
    assert.equal(await b.evaluate(`!!document.querySelector('.drf-guide-skip')`), false)
    await shot('1440-pt-4')
    assert.ok(await b.click('.drf-guide-foot .drf-guide-step:not(.drf-guide-primary)'), 'Anterior')
    await b.frames(); assert.equal(await step(), 'objects')
    await b.key('Escape'); await waitClosed()
    // Second visit: no guide. Reopen from the toolbar "?" button; focus returns to it.
    await b.load('/?lang=pt&mode=immersive#garage')
    await stays(false)
    assert.ok(await b.click('.drf-hud-tools .drf-guide-switch'), 'Como navegar in the toolbar')
    await waitOpen(); assert.equal(await step(), 'stations')
    assert.ok(await b.click('.drf-guide-skip')); await waitClosed()
    await b.waitFor(`document.activeElement?.classList.contains('drf-guide-switch')`, 20)
    await b.click('.drf-hud-tools .drf-guide-switch'); await waitOpen()
    assert.ok(await b.click('.drf-guide-close')); await waitClosed()
    // EN: same guide, English text.
    await b.load('/?lang=en&mode=immersive#garage')
    await stays(false, 800)
    await b.click('.drf-hud-tools .drf-guide-switch'); await waitOpen()
    assert.equal(await b.evaluate(`${dialog}.getAttribute('aria-label')`), 'How to navigate')
    assert.equal(await b.evaluate(`document.querySelector('.drf-guide-title').textContent`), guideSteps[0].title.en)
    assert.equal(await active(), 'Next')
    await shot('1440-en-1')
    await b.key('Escape'); await waitClosed()
    // Recruiter Mode on a first visit: nothing on top of it.
    await forget()
    await b.load('/?lang=pt&mode=recruiter')
    await stays(false)
    // Reduced motion: the guide appears without animation.
    await forget()
    await b.load('/?lang=pt&mode=immersive#garage', { reduced: true })
    await waitOpen()
    assert.equal(await b.evaluate(`${dialog}.getAnimations().length`), 0)
    await b.key('Escape'); await waitClosed()

    // Phones: 390 and 320, PT and EN. First visit opens; reopen lives in the single menu.
    for (const [width, height] of [[390, 844], [320, 640]]) {
      await b.viewport(width, height, true)
      for (const locale of ['pt', 'en']) {
        await forget()
        await b.load(`/?lang=${locale}&mode=immersive#garage`)
        await waitOpen()
        assert.deepEqual(await fits(), allFit, `${width} ${locale} step 1`)
        await shot(`${width}-${locale}-1`)
        for (let i = 1; i < 4; i++) { await b.click('.drf-guide-primary'); await b.frames(); assert.deepEqual(await fits(), allFit, `${width} ${locale} step ${i + 1}`) }
        await shot(`${width}-${locale}-4`)
        await b.click('.drf-guide-primary'); await waitClosed()
      }
      assert.ok(await b.evaluate(`!!document.querySelector('.drf-hud-menu-panel .drf-guide-switch')`), 'reopen inside the mobile menu')
      assert.equal(await b.evaluate(`document.querySelector('.drf-hud-tools .drf-guide-switch')`), null)
      await b.evaluate(`document.querySelector('.drf-hud-menu').open = true; true`)
      await b.click('.drf-hud-menu-panel .drf-guide-switch'); await waitOpen()
      assert.equal(await b.evaluate(`document.querySelector('.drf-guide-title').textContent`), guideSteps[0].title.en)
      await b.key('Escape'); await waitClosed()
    }
    assert.deepEqual(b.errors, [])
  } finally { await b.close() }
})
